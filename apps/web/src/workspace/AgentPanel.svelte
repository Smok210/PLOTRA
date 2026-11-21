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
  import { modePreset } from '../lib/modes/presets';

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
  // Begrüßung und Vorschläge je Arbeitsmodus des Projekts (Dok. 61 §5.5); der Server nennt dem Modell den Modus ebenfalls
  const assistant = $derived(modePreset(ws.project?.effectiveMode).assistant);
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
    section_to_tower: 'Turn a section into a point house',
    create_custom_building: 'Create a building',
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
        <p class="intro-title">{assistant.greeting()}</p>
        <p class="muted">{t('Example requests')}</p>
        <div class="examples">
          {#each assistant.prompts() as ex (ex)}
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
  /* Der Assistent ist das eine dunkle Panel der App (Nutzerentscheidung 19.11.2026), wie das Chatfenster der Website:
     Tiefgrün, Frage auf hellerem Grün, Antwort als Text, Eingabe als Feld auf Bühnengrün (Fokus Flieder).
     Die Farbnamen der hellen Oberfläche werden hier nur für dieses Panel umgedeutet, damit Knöpfe, Marken und
     Symbole darin mitgehen; Violett #5B4BA3 bleibt die Füllung des Hauptknopfs, Flieder ist Violett auf Grün. */
  .dock {
    --panel: var(--g-900);
    --tinte: var(--g-text);
    --tinte-2: var(--g-text-2);
    --ui-text-3: var(--g-text-2);
    --linie: var(--g-linie-stark);
    --linie-2: var(--g-linie);
    --linie-knopf: rgba(228, 240, 236, 0.4);
    --salbei: var(--g-700);
    --salbei-2: var(--g-hover);
    --segment: var(--g-800);
    --hover: var(--g-700);
    --v-50: rgba(156, 138, 208, 0.18);
    --v-100: rgba(156, 138, 208, 0.28);
    --ui-danger: #ffa38c;
    --ui-danger-soft: rgba(196, 50, 10, 0.22);
    --ui-float-shadow: 0 0 0 1px var(--g-linie-stark), 0 22px 44px -30px rgba(4, 16, 14, 0.75);
    color-scheme: dark;
    position: relative;
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border-right: 1px solid var(--linie);
    color: var(--tinte);
    min-height: 0;
    height: 100%;
    flex-shrink: 0;
  }
  .dock.right {
    border-right: none;
    border-left: 1px solid var(--linie);
  }
  .floating {
    position: absolute;
    top: var(--ws-gap, 12px);
    bottom: 5rem;
    left: calc(var(--ws-left, 0px) + var(--ws-gap, 12px));
    height: auto;
    z-index: 40;
    background: var(--panel);
    border: 0;
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    overflow: hidden;
  }
  @media (prefers-reduced-motion: no-preference) {
    .floating {
      animation: agent-in 240ms var(--kurve) both;
    }
  }
  @keyframes agent-in {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.985);
    }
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
    gap: 6px;
    min-height: 44px;
    padding: 0 8px 0 16px;
    border-bottom: 1px solid var(--linie);
    color: var(--tinte-2);
  }
  h2 {
    white-space: nowrap;
    font-size: var(--ui-fs-titel);
    font-weight: 600;
    color: var(--tinte);
    letter-spacing: -0.01em;
  }
  .spacer {
    flex: 1;
  }
  .messages {
    flex: 1;
    overflow-y: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-height: 0;
    scrollbar-width: thin;
    scrollbar-color: var(--linie-knopf) transparent;
  }
  .intro {
    margin-top: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .intro-title {
    color: var(--tinte);
    font-size: var(--ui-fs-titel);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .examples {
    display: flex;
    flex-direction: column;
  }
  /* Beispiele als Zeilen zwischen Haarlinien, nicht als Kästen */
  .example {
    text-align: left;
    padding: 9px 6px;
    border-bottom: 1px solid var(--linie-2);
    border-radius: var(--r-knopf-s);
    font-size: var(--fs-ui);
    color: var(--tinte);
    transition: background-color 160ms var(--kurve), color 160ms var(--kurve);
  }
  .example:hover {
    background: var(--salbei-2);
  }
  .example:focus-visible {
    outline: 2px solid var(--v-300);
    outline-offset: 1px;
  }
  .message.user {
    align-self: flex-end;
    max-width: 90%;
  }
  .user-text {
    background: var(--salbei);
    color: var(--tinte);
    padding: 9px 12px;
    border-radius: var(--r-kasten);
    font-size: var(--fs-ui);
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .markdown-body {
    font-size: var(--fs-ui);
    line-height: 1.5;
    color: var(--tinte);
    overflow-wrap: anywhere;
  }
  .markdown-body :global(p) {
    font-size: var(--fs-ui);
    margin-bottom: 6px;
  }
  .markdown-body :global(a) {
    color: var(--v-300);
    font-weight: 600;
  }
  .markdown-body :global(code) {
    font: 500 11.5px var(--font-family-mono);
    background: var(--salbei);
    padding: 1px 5px;
    border-radius: var(--r-marke);
  }
  .tool-call {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    background: var(--segment);
    border-radius: var(--r-marke);
    padding: 2px 7px;
    width: max-content;
    max-width: 100%;
  }
  .approval {
    background: var(--g-800);
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 12px 14px;
    font-size: var(--fs-ui);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .approval p {
    margin: 0;
  }
  .approval .change {
    font-weight: 600;
    color: var(--tinte);
    padding: 7px 10px;
    background: var(--salbei-2);
    border-radius: var(--r-knopf-s);
  }
  .approval.approved .change,
  .approval.denied .change {
    font-weight: 400;
    color: var(--tinte-2);
  }
  .approval .actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .error-part {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    color: var(--ui-danger);
    background: var(--ui-danger-soft);
    border-radius: var(--r-knopf-s);
    padding: 8px 10px;
    font-size: var(--ui-fs-1);
  }
  .progress-indicator-wrapper {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .dots {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--v-300);
    animation: dotPulse 1.5s infinite;
  }
  @keyframes dotPulse {
    50% {
      opacity: 0.3;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dots {
      animation: none;
    }
  }
  .jump {
    position: absolute;
    bottom: 9.5rem;
    left: 50%;
    transform: translateX(-50%);
    background: var(--g-700);
    border-radius: var(--r-knopf-s);
    font-size: var(--ui-fs-1);
    font-weight: 600;
    color: var(--tinte);
    padding: 5px 10px;
    box-shadow: var(--ui-float-shadow);
  }
  .composer {
    margin: 0 16px 16px;
    background: var(--g-800);
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf);
    transition: border-color 160ms var(--kurve), box-shadow 160ms var(--kurve);
  }
  .composer:hover {
    border-color: var(--linie-knopf);
  }
  .composer:focus-within {
    border-color: var(--v-300);
    box-shadow: 0 0 0 3px var(--v-100);
  }
  .composer.read-only:focus-within {
    border-color: var(--linie-knopf);
    box-shadow: none;
  }
  textarea {
    width: 100%;
    border: none;
    resize: none;
    padding: 10px 12px;
    font-size: var(--fs-ui);
    background: transparent;
    color: var(--tinte);
  }
  textarea:focus {
    outline: none;
  }
  textarea::placeholder {
    color: var(--ui-text-3);
  }
  .composer-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px 8px;
  }
  .count {
    flex: 1;
    font: 400 11px var(--font-family-mono);
    color: var(--tinte-2);
  }
  .mode {
    position: relative;
  }
  .mode-pill {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    height: 26px;
    font-size: var(--ui-fs-1);
    font-weight: 600;
    color: var(--tinte);
    background: var(--segment);
    border-radius: var(--r-knopf-s);
    padding: 0 9px;
    transition: background-color 160ms var(--kurve);
  }
  .mode-pill:hover {
    background: var(--hover);
  }
  .mode-pill:focus-visible {
    outline: 2px solid var(--v-300);
    outline-offset: 2px;
  }
  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--tinte);
    flex-shrink: 0;
  }
  .dot.read-only {
    background: var(--ui-text-3);
  }
  .dot.accept-edits {
    background: var(--v-300);
  }
  .mode-menu {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 0;
    list-style: none;
    padding: 6px;
    background: var(--g-800);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    width: 15rem;
    z-index: 5;
  }
  .mode-menu button {
    display: flex;
    gap: 10px;
    align-items: center;
    width: 100%;
    min-height: 32px;
    padding: 6px 8px;
    border-radius: var(--r-knopf-s);
    text-align: left;
    font-size: var(--fs-ui);
    font-weight: 500;
    color: var(--tinte);
  }
  .mode-menu button > span:nth-child(2) {
    flex: 1;
  }
  .mode-menu button:hover,
  .mode-menu button:focus-visible {
    background: var(--hover);
    outline: none;
  }
  .mode-menu button.active {
    background: var(--v-50);
  }
  .mode-menu .muted {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  kbd {
    font: 500 11px var(--font-family-mono);
    color: var(--tinte);
    background: var(--salbei);
    border-radius: var(--r-marke);
    padding: 1px 6px;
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
  /* Bausteine im dunklen Panel: Zweitknöpfe ohne weiße Füllung, Fokus in Flieder */
  .dock :global(.btn:not(.primary):not(.danger)) {
    --btn-bg: transparent;
    --btn-bg-hover: var(--g-700);
  }
  .dock :global(.ib.secondary),
  .dock :global(.ib.secondary:hover:not(:disabled)) {
    background: transparent;
  }
  .dock :global(.ib:focus-visible),
  .dock :global(.btn:focus-visible) {
    outline-color: var(--v-300);
  }
</style>
