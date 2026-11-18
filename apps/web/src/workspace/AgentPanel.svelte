<script lang="ts">
  // PLOTRA Agent (Beta): Chat mit SSE-Streaming, Modi Read-only / Ask for approval / Accept edits, Freigaben.
  // SSE-Fehler werden sichtbar angezeigt.
  import { onMount, tick } from 'svelte';
  import { marked } from 'marked';
  import IconButton from '../components/ui/IconButton.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import Badge from '../components/ui/Badge.svelte';
  import Button from '../components/ui/Button.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { chatApi, userApi } from '../lib/api/endpoints';
  import { streamSSE, ApiError, Status } from '../lib/api/http';
  import { userSettings, spendCredits } from '../lib/stores/session';
  import { notify, openUpgrade } from '../lib/stores/ui';
  import { tooltip, clickOutside } from '../lib/actions/tooltip';
  import type { AgentMode } from '../lib/types';
  import { t, tServer } from '../lib/i18n/index.svelte';

  interface Part {
    type: 'text' | 'tool' | 'approval' | 'error';
    text?: string;
    id?: string;
    name?: string;
    status?: string;
    approvalId?: string;
    changes?: unknown;
    /** approval: what exactly will change (sent by the server, in the UI language) */
    description?: string;
  }
  interface Msg {
    _id?: string;
    role: 'user' | 'assistant';
    parts: Part[];
    pending?: boolean;
  }

  interface Props {
    dock: 'left' | 'right';
    width: number;
    onDock: (d: 'left' | 'right') => void;
    onMinimize: () => void;
    onResize: (w: number) => void;
    floating?: boolean;
    onFloat?: () => void;
  }
  let { dock, width, onDock, onMinimize, onResize, floating = false, onFloat }: Props = $props();

  const ws = getWorkspace();
  /** readable names of the agent's tools (English source texts, translated at render) */
  const TOOL_LABELS: Record<string, string> = {
    get_scenario: 'Read the scenario',
    get_statistics: 'Read the statistics',
    read_statistics: 'Read the statistics',
    check_setbacks: 'Check the setback areas',
    list_scenarios: 'List the scenarios',
    rename_scenario: 'Rename the scenario',
    update_building: 'Change the building',
    generate_zone: 'Generate buildings on the zone',
    delete_objects: 'Delete objects'
  };
  const toolLabel = (name?: string) => (name && TOOL_LABELS[name] ? t(TOOL_LABELS[name]) : (name ?? t('Tool')));
  const MODES: { value: AgentMode; label: string; desc: string }[] = [
    { value: 'read-only', label: 'Read-only', desc: 'Only read the project' },
    { value: 'ask-for-approval', label: 'Ask for approval', desc: 'Ask before each change' },
    { value: 'accept-edits', label: 'Accept edits', desc: 'Make changes right away' }
  ];
  let mode = $state<AgentMode>($userSettings.aiChatMode ?? 'ask-for-approval');
  let modeMenu = $state(false);
  let messages = $state<Msg[]>([]);
  let input = $state('');
  let streaming = $state(false);
  let abort: AbortController | null = null;
  let list: HTMLDivElement | undefined = $state();
  let atBottom = $state(true);
  let elapsed = $state(0);
  let timer: ReturnType<typeof setInterval> | undefined;

  function normalize(raw: any): Msg[] {
    const arr: any[] = Array.isArray(raw) ? raw : (raw?.messages ?? raw?.chat?.messages ?? []);
    return arr.map((m) => ({
      _id: m._id,
      role: m.role === 'user' ? 'user' : 'assistant',
      parts: Array.isArray(m.parts) ? m.parts : [{ type: 'text', text: String(m.content ?? m.text ?? '') }]
    }));
  }

  onMount(async () => {
    try {
      messages = normalize(await chatApi.history(ws.projectId));
      await scrollDown();
    } catch {
      /* kein Verlauf */
    }
  });

  async function scrollDown() {
    await tick();
    if (list) list.scrollTop = list.scrollHeight;
  }

  function current(): Msg {
    let last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant' || !last.pending) {
      last = { role: 'assistant', parts: [], pending: true };
      messages.push(last);
    }
    return messages[messages.length - 1];
  }

  let changedSomething = false;
  function handleEvent(ev: Record<string, any>) {
    const m = current();
    switch (ev.type) {
      case 'delta': {
        const lastPart = m.parts[m.parts.length - 1];
        if (lastPart?.type === 'text') lastPart.text = (lastPart.text ?? '') + String(ev.text ?? '');
        else m.parts.push({ type: 'text', text: String(ev.text ?? '') });
        break;
      }
      case 'tool': {
        const part = ev.tool ?? ev.part ?? ev;
        const id = part.id ?? part.approvalId;
        const idx = m.parts.findIndex((p) => (p.id ?? p.approvalId) === id);
        const np: Part = { type: part.type === 'approval' ? 'approval' : 'tool', id, name: part.name, status: part.status, approvalId: part.approvalId, changes: part.changes, ...(part.description ? { description: String(part.description) } : {}) };
        if (idx >= 0) m.parts[idx] = { ...m.parts[idx], ...np };
        else m.parts.push(np);
        if (np.type === 'tool' && np.status === 'finished' && /update|create|generate|delete|rename|set|add|remove|draw|import/i.test(np.name ?? '')) changedSomething = true;
        break;
      }
      case 'done': {
        const fin = ev.message;
        if (fin && Array.isArray(fin.parts)) {
          messages[messages.length - 1] = { _id: fin._id, role: 'assistant', parts: fin.parts };
        } else m.pending = false;
        break;
      }
      case 'error':
        m.parts.push({ type: 'error', text: ev.message ? tServer(String(ev.message)) : t('The assistant could not answer. Please try again.') });
        m.pending = false;
        break;
    }
    if (atBottom) void scrollDown();
  }

  async function runStream(path: string, body: Record<string, unknown>) {
    streaming = true;
    elapsed = 0;
    timer = setInterval(() => elapsed++, 1000);
    abort = new AbortController();
    changedSomething = false;
    try {
      await streamSSE(path, body, handleEvent, abort.signal);
    } catch (e) {
      const err = e as ApiError;
      if ((e as Error).name === 'AbortError') {
        /* gestoppt */
      } else if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else {
        const msg = err.name === 'EmptyStream' ? t('The assistant sent no answer') : tServer(err.message) || t('The assistant could not answer. Please try again.');
        current().parts.push({ type: 'error', text: msg });
      }
    } finally {
      const last = messages[messages.length - 1];
      if (last?.pending) last.pending = false;
      streaming = false;
      clearInterval(timer);
      abort = null;
      if (changedSomething) await ws.reloadEvaluation();
    }
  }

  async function send() {
    const content = input.trim();
    if (!content || streaming) return;
    if (content.length > 2000) return void notify.error(t('Messages can be at most 2000 characters.'));
    messages.push({ role: 'user', parts: [{ type: 'text', text: content }] });
    input = '';
    atBottom = true;
    void scrollDown();
    spendCredits(1);
    // the agent works on the saved scenario → save pending edits first
    if (ws.saveState === 'dirty') await ws.flush();
    await runStream(chatApi.messagesPath(ws.projectId), {
      content,
      context: { evaluationId: ws.evaluationId, selection: ws.selectedId ? [{ id: ws.selectedId, type: ws.selected?.type }] : [] },
      mode
    });
  }

  async function approve(p: Part, always: boolean) {
    p.status = 'approved';
    if (always) {
      mode = 'accept-edits';
      userApi.updateSettings({ aiChatMode: 'accept-edits' }).catch(() => undefined);
    }
    await runStream(chatApi.approvePath(ws.projectId), { approvalId: p.approvalId, mode: always ? 'accept-edits' : 'ask-for-approval', context: { evaluationId: ws.evaluationId } });
  }
  async function deny(p: Part) {
    p.status = 'denied';
    try {
      await chatApi.deny(ws.projectId, p.approvalId!);
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }

  async function clear() {
    try {
      await chatApi.clear(ws.projectId);
      messages = [];
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }

  function setMode(m: AgentMode) {
    mode = m;
    modeMenu = false;
    userSettings.update((s) => ({ ...s, aiChatMode: m }));
    userApi.updateSettings({ aiChatMode: m }).catch(() => undefined);
  }

  function onModeKey(e: KeyboardEvent) {
    const idx = MODES.findIndex((m) => m.value === mode);
    if (['1', '2', '3'].includes(e.key)) setMode(MODES[Number(e.key) - 1].value);
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      mode = MODES[(idx + 1) % 3].value;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      mode = MODES[(idx + 2) % 3].value;
    } else if (e.key === 'Home') mode = MODES[0].value;
    else if (e.key === 'End') mode = MODES[2].value;
    else if (e.key === 'Enter') setMode(mode);
    else if (e.key === 'Escape') {
      e.stopPropagation();
      modeMenu = false;
    }
  }

  const md = (s: string) => marked.parse(s.replace(/</g, '&lt;'), { async: false }) as string;
  const modeLabel = $derived(t(MODES.find((m) => m.value === mode)!.label));

  // Größe ändern
  function startResize(e: PointerEvent) {
    const startX = e.clientX;
    const startW = width;
    const move = (ev: PointerEvent) => onResize(Math.max(260, Math.min(560, startW + (dock === 'left' ? ev.clientX - startX : startX - ev.clientX))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
</script>

<aside class="dock {dock}" class:floating style:width="{width}px" aria-label={t('AI assistant')}>
  <header class="head">
    <Icon name="chat" size={18} />
    <h2>{t('AI assistant')}</h2>
    <Badge>Beta</Badge>
    <span class="spacer"></span>
    <IconButton size="small" icon="eraser" label={t('Clear history')} onclick={clear} disabled={!messages.length || streaming} />
    <IconButton size="small" icon="swap" label={t('Swap dock side')} onclick={() => onDock(dock === 'left' ? 'right' : 'left')} />
    <IconButton size="small" icon="external" label={floating ? t('Dock panel') : t('Pop out')} onclick={() => onFloat?.()} />
    <IconButton size="small" icon={dock === 'right' && !floating ? 'chevron-right' : 'chevron-left'} label={t('Collapse panel')} onclick={onMinimize} />
  </header>

  <div class="messages" bind:this={list} onscroll={() => list && (atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40)}>
    {#if !messages.length}
      <div class="empty-state intro">
        <p class="intro-title">{t('Ask PLOTRA to explore your site.')}</p>
        <p class="muted">{t('Example requests')}</p>
        <div class="examples">
          {#each [t('See what fits on the site'), t('Explore program options'), t('Analyse the site')] as ex (ex)}
            <button class="example" onclick={() => (input = ex)}>{ex}</button>
          {/each}
        </div>
      </div>
    {/if}
    {#each messages as m, i (i)}
      <div class="message {m.role}">
        {#each m.parts as p, j (j)}
          {#if p.type === 'text' && p.text}
            {#if m.role === 'user'}<div class="user-text">{p.text}</div>{:else}<div class="markdown-body">{@html md(p.text)}</div>{/if}
          {:else if p.type === 'tool'}
            <div class="tool-call"><Icon name={p.status === 'failed' ? 'alert' : p.status === 'finished' ? 'check' : 'refresh'} size={12} /> <span class="detail">{toolLabel(p.name)}{p.status === 'failed' ? ` – ${t('failed')}` : p.status === 'started' ? ' …' : ''}</span></div>
          {:else if p.type === 'approval'}
            <div class="approval {p.status ?? 'pending'}">
              <p>{t('PLOTRA wants to change the project.')}</p>
              {#if p.description}<p class="change">{p.description}</p>{/if}
              {#if (p.status ?? 'pending') === 'pending'}
                <div class="actions">
                  <Button size="small" onclick={() => deny(p)}>{t('Deny')}</Button>
                  <Button size="small" onclick={() => approve(p, false)}>{t('Allow')}</Button>
                  <Button size="small" variant="primary" onclick={() => approve(p, true)}>{t('Always allow')}</Button>
                </div>
              {:else}
                <span class="muted">{p.status === 'approved' ? t('Approved') : t('Denied')}</span>
              {/if}
            </div>
          {:else if p.type === 'error'}
            <div class="error-part" role="alert"><Icon name="alert" size={14} /> {p.text}</div>
          {/if}
        {/each}
        {#if m.pending && !m.parts.length}<div class="progress-indicator-wrapper"><span class="dots"></span> {t('Thinking…')} <span class="elapsed">{elapsed}s</span></div>{/if}
      </div>
    {/each}
  </div>
  {#if !atBottom}
    <button class="jump" onclick={() => { atBottom = true; void scrollDown(); }}>{t('Jump to latest')}</button>
  {/if}

  <div class="composer" class:read-only={mode === 'read-only'}>
    <textarea
      aria-label={t('Message to PLOTRA Agent')}
      placeholder={t("Tell PLOTRA what you'd like to do…")}
      maxlength="2000"
      rows="3"
      bind:value={input}
      disabled={ws.readOnly}
      onkeydown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          void send();
        }
      }}
    ></textarea>
    <div class="composer-bar">
      <div class="mode" use:clickOutside={() => (modeMenu = false)}>
        <button
          class="mode-pill"
          aria-label={t('Agent mode: {mode}', { mode: modeLabel })}
          aria-haspopup="listbox"
          aria-expanded={modeMenu}
          use:tooltip={{ text: t('Choose whether PLOTRA Agent may change the project'), placement: 'top' }}
          onclick={() => (modeMenu = !modeMenu)}
          onkeydown={(e) => modeMenu && onModeKey(e)}
        >
          <span class="dot {mode}"></span>{modeLabel}<Icon name="chevron-down" size={12} />
        </button>
        {#if modeMenu}
          <ul class="mode-menu" role="listbox" aria-label={t('Agent mode')} tabindex="-1" onkeydown={onModeKey}>
            {#each MODES as m, i (m.value)}
              <li role="option" aria-selected={mode === m.value}>
                <button class:active={mode === m.value} onclick={() => setMode(m.value)}>
                  <span class="dot {m.value}"></span>
                  <span><strong>{t(m.label)}</strong><br /><span class="muted">{t(m.desc)}</span></span>
                  <kbd>{i + 1}</kbd>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
      <span class="count muted">{input.length > 1800 ? `${input.length}/2000` : ''}</span>
      {#if streaming}
        <IconButton icon="stop" label={t('Stop the answer')} variant="secondary" size="small" placement="top" onclick={() => abort?.abort()} />
      {:else}
        <IconButton icon="send" label={t('Send (Enter)')} variant={input.trim() ? 'primary' : 'secondary'} size="small" placement="top" disabled={!input.trim()} onclick={send} />
      {/if}
    </div>
  </div>
  {#if !floating}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="resize-handle" onpointerdown={startResize}></div>
  {/if}
</aside>

<style>
  .dock {
    position: relative;
    display: flex;
    flex-direction: column;
    background: var(--white);
    border-right: 1px solid var(--grey-200);
    min-height: 0;
    height: 100%;
    flex-shrink: 0;
  }
  .dock.right {
    border-right: none;
    border-left: 1px solid var(--grey-200);
  }
  .floating {
    position: absolute;
    top: 1rem;
    bottom: 5rem;
    left: 5rem;
    height: auto;
    z-index: 40;
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-md);
    border: 1px solid var(--grey-200);
  }
  @media (max-width: 640px) {
    .floating {
      left: 0.5rem;
      right: 0.5rem;
      width: auto !important;
    }
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 1rem 0.75rem 0.5rem 1rem;
    color: var(--grey-600);
  }
  h2 {
    white-space: nowrap;
    font-size: var(--fs-base);
    font-weight: 500;
    color: var(--grey-600);
    letter-spacing: 0;
  }
  .spacer {
    flex: 1;
  }
  .messages {
    flex: 1;
    overflow-y: auto;
    padding: 0.5rem 1rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
  }
  .intro {
    margin-top: 2rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .intro-title {
    color: var(--grey-700);
    font-weight: 500;
  }
  .examples {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .example {
    text-align: left;
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-md);
    padding: 0.5rem 0.75rem;
    font-size: var(--fs-xs);
  }
  .example:hover {
    background: var(--green-50);
    border-color: var(--green-300);
  }
  .message.user {
    align-self: flex-end;
    max-width: 90%;
  }
  .user-text {
    background: var(--white);
    border: 1px solid var(--grey-200);
    color: var(--grey-700);
    padding: 0.6rem 0.8rem;
    border-radius: var(--radius-md);
    font-size: var(--fs-xs);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .markdown-body {
    font-size: var(--fs-xs);
    color: var(--grey-700);
    overflow-wrap: anywhere;
  }
  .markdown-body :global(p) {
    font-size: var(--fs-xs);
    margin-bottom: 0.4rem;
  }
  .tool-call {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    font-size: var(--ui-fs-1);
    color: var(--grey-500);
    background: var(--grey-100);
    border-radius: var(--radius-xs);
    padding: 2px 6px;
    width: max-content;
    max-width: 100%;
  }
  .approval {
    background: var(--white);
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-md);
    padding: 0.6rem;
    font-size: var(--fs-xs);
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .approval p {
    margin: 0;
  }
  .approval .change {
    font-weight: 600;
    color: var(--grey-900, inherit);
    padding: 0.4rem 0.5rem;
    background: var(--grey-50, #f6f6f4);
    border-radius: var(--radius-sm, 4px);
  }
  .approval.approved .change,
  .approval.denied .change {
    font-weight: 400;
    color: var(--grey-500, inherit);
  }
  .approval .actions {
    display: flex;
    gap: 0.35rem;
    flex-wrap: wrap;
  }
  .error-part {
    display: flex;
    gap: 0.4rem;
    align-items: flex-start;
    color: var(--ui-danger);
    background: var(--ui-danger-soft);
    border-radius: var(--radius-md);
    padding: 0.5rem 0.6rem;
    font-size: var(--fs-xs);
  }
  .progress-indicator-wrapper {
    font-size: var(--fs-xs);
    color: var(--grey-400);
    display: flex;
    gap: 0.4rem;
    align-items: center;
  }
  .dots {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--green-300);
    animation: dotPulse 1.5s infinite;
  }
  @keyframes dotPulse {
    50% {
      opacity: 0.3;
    }
  }
  .jump {
    position: absolute;
    bottom: 9.5rem;
    left: 50%;
    transform: translateX(-50%);
    background: var(--white);
    border: 1px solid var(--grey-200);
    border-radius: var(--ui-r-sm);
    font-size: var(--ui-fs-1);
    padding: 4px 10px;
    box-shadow: var(--shadow-sm);
  }
  .composer {
    margin: 0 1rem 1rem;
    background: var(--white);
    border: 1px solid var(--grey-200);
    border-radius: var(--control-radius);
    box-shadow: var(--shadow-sm);
    transition: border-color var(--transition-control);
  }
  .composer:hover {
    border-color: var(--grey-300);
  }
  .composer:focus-within {
    border-color: var(--green-300);
  }
  .composer.read-only:focus-within {
    border-color: var(--grey-400);
  }
  textarea {
    width: 100%;
    border: none;
    resize: none;
    padding: 0.6rem 0.75rem;
    font-size: var(--fs-sm);
    background: transparent;
    color: var(--grey-700);
  }
  textarea:focus {
    outline: none;
  }
  textarea::placeholder {
    color: var(--grey-400);
  }
  .composer-bar {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0 0.5rem 0.5rem;
  }
  .count {
    flex: 1;
    font-size: var(--ui-fs-1);
  }
  .mode {
    position: relative;
  }
  .mode-pill {
    display: inline-flex;
    gap: 0.35rem;
    align-items: center;
    font-size: var(--ui-fs-1);
    font-weight: 600;
    color: var(--ui-text);
    background: var(--green-100);
    border: 1px solid transparent;
    border-radius: var(--ui-r-sm);
    padding: 3px 8px;
  }
  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--grey-700);
    flex-shrink: 0;
  }
  .dot.read-only {
    background: var(--grey-400);
  }
  .dot.accept-edits {
    background: var(--blue-400);
  }
  .mode-menu {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 0;
    list-style: none;
    padding: 4px;
    background: var(--white);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
    width: 15rem;
    z-index: 5;
  }
  .mode-menu button {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    width: 100%;
    min-height: 36px;
    padding: 0.4rem 0.5rem;
    border-radius: var(--radius-sm);
    text-align: left;
    font-size: var(--fs-sm);
  }
  .mode-menu button > span:nth-child(2) {
    flex: 1;
  }
  .mode-menu button:hover,
  .mode-menu button:focus-visible,
  .mode-menu button.active {
    background: var(--grey-100);
  }
  .mode-menu .muted {
    font-size: var(--ui-fs-1);
  }
  kbd {
    font-size: var(--ui-fs-1);
    color: var(--grey-400);
    border: 1px solid var(--grey-300);
    border-radius: 3px;
    padding: 0 4px;
  }
  .resize-handle {
    position: absolute;
    top: 0;
    bottom: 0;
    right: -3px;
    width: 6px;
    cursor: col-resize;
    z-index: 2;
  }
  .right .resize-handle {
    right: auto;
    left: -3px;
  }
  /* PLOTRA: Antworten des Assistenten stehen wie auf der Website auf hellem Flieder. */
  .message:not(.user) .markdown-body {
    background: #f4f1fa;
    border: 1px solid #e6e0f4;
    border-radius: var(--ui-r);
    padding: 0.6rem 0.75rem;
  }
</style>
