<script lang="ts">
  // PLOTRA Agent (Beta): Chat mit SSE-Streaming, Modi Read-only / Ask for approval / Accept edits, Freigaben.
  // SSE-Fehler werden sichtbar angezeigt.
  import { onMount, tick, untrack } from 'svelte';
  import { marked } from 'marked';
  import IconButton from '../components/ui/IconButton.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import Badge from '../components/ui/Badge.svelte';
  import Button from '../components/ui/Button.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { projectLoad } from '../lib/workspace/projectLoad.svelte';
  import { chatApi, userApi } from '../lib/api/endpoints';
  import { streamSSE, ApiError, Status } from '../lib/api/http';
  import { userSettings, spendCredits } from '../lib/stores/session';
  import { notify, openUpgrade } from '../lib/stores/ui';
  import { tooltip, clickOutside } from '../lib/actions/tooltip';
  import type { AgentMode } from '../lib/types';
  import { locale, t, tServer } from '../lib/i18n/index.svelte';
  import { modePreset } from '../lib/modes/presets';
  import { navigate } from '../lib/router';
  import { variantName } from '../lib/workspace/variants';
  import { objectLabel } from '../lib/workspace/factory';
  import { agentAsk, type AgentAskRequest } from '../lib/workspace/agentAsk.svelte';
  import { startAgentFloorPlans } from '../lib/workspace/agentFloorPlans';
  import { intakeFiles, isPlanFile, PLAN_ACCEPT, readPlansFor } from '../lib/workspace/intake';
  import QuestionCard from './agent/QuestionCard.svelte';
  import BriefCard from './agent/BriefCard.svelte';
  import IterationCard from './agent/IterationCard.svelte';
  import PlanSketch from './agent/PlanSketch.svelte';
  import PatternCard from './agent/PatternCard.svelte';
  import AccessVariantCard from './agent/AccessVariantCard.svelte';
  import type { Answers, Brief, IterationInfo, Preview, Question } from './agent/types';
  import { planEditor } from '../lib/workspace/planEditor.svelte';
  import { planFocus } from '../lib/workspace/planFocus.svelte';

  interface Part extends Partial<IterationInfo> {
    type: 'text' | 'tool' | 'approval' | 'error' | 'question' | 'brief' | 'variant' | 'iteration' | 'suggestions' | 'pattern';
    /** Wohnungsmuster des Büros (design_unit_pattern) */
    pattern?: import('../lib/workspace/patternLibrary').OfficePattern;
    text?: string;
    id?: string;
    name?: string;
    status?: string;
    approvalId?: string;
    changes?: unknown;
    /** approval: what exactly will change (sent by the server, in the UI language) */
    description?: string;
    /** approval of a script: dry run with sketch and figures (Dok. 88) */
    preview?: Preview;
    /** question cards (ask_user) */
    intro?: string;
    questions?: Question[];
    answers?: Answers;
    /** project brief (set_brief) */
    brief?: Brief;
    /** new variant (create_variant): name, evaluationId */
    basis?: string;
    /** next steps as buttons (suggest_next_steps) */
    suggestions?: { label: string; prompt: string }[];
  }
  /** Teile, die der Server vollständig schickt (Karten der Chat-gesteuerten Generierung) */
  const CARD_TYPES = new Set(['question', 'brief', 'variant', 'iteration', 'suggestions', 'pattern']);
  interface Msg {
    _id?: string;
    role: 'user' | 'assistant';
    parts: Part[];
    pending?: boolean;
    /** Bezug aus „Assistent fragen“ (nur in dieser Sitzung angezeigt; der Server bekommt ihn als Auswahl) */
    ref?: string;
  }

  interface Props {
    dock: 'left' | 'right';
    width: number;
    onDock: (d: 'left' | 'right') => void;
    onMinimize: () => void;
    onResize: (w: number) => void;
    floating?: boolean;
    onFloat?: () => void;
    /** Projektbeschreibung aus der Grundstücksauswahl: wird nach dem Laden einmal als erste Nachricht gesendet (Dok. 88) */
    initialPrompt?: string | null;
    /** Einstieg über die Adresse: fragen, was gebaut werden soll; die erste Nachricht gilt als Projektbeschreibung */
    intakeAsk?: boolean;
    onInitialConsumed?: () => void;
    /** Varianten nebeneinander vergleichen */
    onCompare?: (ids: string[]) => void;
  }
  let { dock, width, onDock, onMinimize, onResize, floating = false, onFloat, initialPrompt = null, intakeAsk = false, onInitialConsumed, onCompare }: Props = $props();
  /** Vorschläge für die Projektbeschreibung (Einstieg über die Adresse) */
  const INTAKE_EXAMPLES = [
    'Residential block with a green courtyard, 5 to 7 storeys, underground garage',
    'Three point houses with 8 storeys each and a shared garden',
    'Terraced houses with gardens, 2 storeys plus attic',
    'Mixed use: shops on the ground floor, flats above, a high point on the corner'
  ];

  const ws = getWorkspace();
  /** per Taste 6 geöffnet oder unter dem Projekt-Ladebild: ohne Einblendung (02.12.2026); beim Einhängen festgelegt */
  const instant = untrack(() => ws.lastInputKeyboard || projectLoad.open);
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
    set_floor_use: 'Assign a use to floors',
    set_scenario_use: 'Set the main use',
    add_roof_volume: 'Add a volume on the roof',
    set_facade_design: 'Design the facade',
    generate_zone: 'Generate buildings on the zone',
    section_to_tower: 'Turn a section into a point house',
    create_custom_building: 'Create a building',
    delete_objects: 'Delete objects',
    run_script: 'Run a planning script',
    'run_script:preview': 'Dry run of the script',
    read_api_types: 'Read the planning API',
    set_brief: 'Write the project brief',
    create_variant: 'Create a variant',
    ask_user: 'Ask questions',
    plan_units: 'Generate unit plans',
    get_site_analysis: 'Read the location analysis',
    get_site_map: 'Read the site map',
    get_zoning_plan: 'Read the zoning plan',
    remove_existing_buildings: 'Demolish existing buildings',
    start_floor_plans: 'Start the floor plans',
    get_floor_plans: 'Read the floor plans',
    get_floor_plan_patterns: 'Read the floor plan patterns',
    design_unit_pattern: 'Design and test a unit pattern',
    set_unit_pattern_status: 'Change a unit pattern',
    design_access_variant: 'Design and test an access variant',
    set_access_variant_status: 'Change an access variant',
    set_building_access: 'Change the access of a building',
    get_floor_plan_detail: 'Read the floor plan',
    edit_floor_plan: 'Change the floor plan',
    'edit_floor_plan:preview': 'Preview of the floor plan change',
    revert_floor_plan_edit: 'Undo floor plan changes',
  };
  const toolLabel = (name?: string) => (name && TOOL_LABELS[name] ? t(TOOL_LABELS[name]) : (name ?? t('Tool')));
  const MODES: { value: AgentMode; label: string; desc: string }[] = [
    { value: 'read-only', label: 'Read-only', desc: 'Only read the project' },
    { value: 'ask-for-approval', label: 'Ask for approval', desc: 'Ask before each change' },
    { value: 'accept-edits', label: 'Accept edits', desc: 'Make changes right away' }
  ];
  // Agentenmodus steht seit Dok. 74 §12 in Einstellungen › Konto (kein Menü mehr im Eingabefeld); „Immer erlauben“ in der
  // Freigabeanfrage setzt ihn weiterhin auf „Änderungen zulassen“
  let mode = $derived<AgentMode>($userSettings.aiChatMode ?? 'ask-for-approval');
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
    // Projektbeschreibung aus der Grundstücksauswahl: als erste Nachricht senden (Dok. 88); angehängte Pläne vorher lesen lassen
    // und im Steckbrief bestätigen – so plant der Assistent gleich mit den Festsetzungen (Dok. 88 §14)
    if (intakeAsk && !ws.readOnly && !messages.length) void tick().then(() => composerEl?.focus());
    if (initialPrompt && !ws.readOnly) {
      const p = initialPrompt;
      onInitialConsumed?.();
      const files = intakeFiles.take(ws.projectId);
      if (files.length) {
        reading = true;
        try {
          await readPlansFor(ws.projectId, files);
        } finally {
          reading = false;
        }
      }
      input = p;
      await send({ intake: true });
    }
    ready = true;
  });

  // Anfragen aus der App (Auswahl „Assistent fragen“, Warnung „Beheben lassen“): übernehmen, sobald der Chat bereit ist
  let ready = $state(false);
  let composerEl: HTMLTextAreaElement | undefined = $state();
  /** Objekt, auf das sich die nächste Nachricht bezieht (aus „Assistent fragen“) */
  let focus = $state<AgentAskRequest['focus'] | null>(null);
  $effect(() => {
    if (!ready || streaming || !agentAsk.request || ws.readOnly) return;
    const req = untrack(() => agentAsk.take());
    if (!req) return;
    // außerhalb der Abhängigkeiten ausführen: send() liest und schreibt den Verlauf
    untrack(() => {
      focus = req.focus ?? null;
      // leerer Vorschlag (Auswahl fragen): angefangenen Text behalten, nur den Bezug setzen
      input = req.prompt || input;
      if (req.send) void send();
      else
        void tick().then(() => {
          composerEl?.focus();
          composerEl?.setSelectionRange(input.length, input.length);
        });
    });
  });

  // Planunterlagen im Chat (Büroklammer oder Ablegen): hochladen, im Steckbrief lesen lassen und bestätigen (Dok. 88 §14)
  let reading = $state(false);
  let attachInput: HTMLInputElement | undefined = $state();
  let dragOver = $state(false);
  async function attachPlans(list: File[]) {
    if (reading || ws.readOnly) return;
    const files = list.filter(isPlanFile).slice(0, 4);
    if (files.length < list.length) notify.warning(t('Only PDF, PNG or JPEG files can be read.'));
    if (!files.length) return;
    reading = true;
    try {
      const zones = await readPlansFor(ws.projectId, files);
      if (zones && !input.trim()) {
        input = t('I have added the zoning plan. Check the open scenario against its provisions and tell me what to change.');
        await tick();
        composerEl?.focus();
      }
    } finally {
      reading = false;
    }
  }
  function onAttachPick(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const list = [...(el.files ?? [])];
    el.value = '';
    void attachPlans(list);
  }
  function onDrop(e: DragEvent) {
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    dragOver = false;
    void attachPlans([...e.dataTransfer.files]);
  }

  // Am Ende bleiben (Live-Test 28.11.2026): eigenes Scrollen zählt nicht als „Nutzer hat hochgescrollt“, und Inhalt, der
  // nachwächst (Skizzen, Karten, Bilder), hält den Chat unten, solange der Nutzer nicht selbst weggescrollt hat
  // Nur der Nutzer löst den Chat vom Ende (Rad, Touch, Scrollleiste, Tasten); Layoutsprünge und eigenes Scrollen nicht
  let userIntent = 0;
  const markIntent = () => (userIntent = performance.now());
  async function scrollDown() {
    await tick();
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }
  function onListScroll() {
    if (!list) return;
    const near = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    if (near) atBottom = true;
    else if (performance.now() - userIntent < 1200) atBottom = false;
    else if (atBottom) void scrollDown();
  }
  $effect(() => {
    if (!list) return;
    const ro = new ResizeObserver(() => {
      if (atBottom) void scrollDown();
    });
    const watch = () => {
      ro.disconnect();
      ro.observe(list!);
      for (const el of list!.children) ro.observe(el);
    };
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(list, { childList: true });
    const el = list;
    const intents = ['wheel', 'touchstart', 'pointerdown'] as const;
    for (const ev of intents) el.addEventListener(ev, markIntent, { passive: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      for (const ev of intents) el.removeEventListener(ev, markIntent);
    };
  });

  function current(): Msg {
    let last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant' || !last.pending) {
      last = { role: 'assistant', parts: [], pending: true };
      messages.push(last);
    }
    return messages[messages.length - 1];
  }

  let changedSomething = false;
  let pendingNav: string | null = null;
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  function scheduleReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(async () => {
      // die Suche des Generators erst zu Ende zeigen, dann das Ergebnis laden
      if (ws.genPlaying) await ws.genPlaying;
      void ws.reloadEvaluation();
    }, 400);
  }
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
        // Freigabe aus einer früheren Nachricht (Erlauben): dort aktualisieren statt neu anhängen
        if (part.type === 'approval' && part.approvalId) {
          const owner = messages.find((x) => x.parts.some((p) => p.type === 'approval' && p.approvalId === part.approvalId));
          if (owner && owner !== messages[messages.length - 1]) {
            for (const p of owner.parts) if (p.type === 'approval' && p.approvalId === part.approvalId) p.status = part.status;
            break;
          }
        }
        const idx = m.parts.findIndex((p) => (p.id ?? p.approvalId) === id);
        const np: Part = CARD_TYPES.has(part.type)
          ? (part as Part)
          : { type: part.type === 'approval' ? 'approval' : 'tool', id, name: part.name, status: part.status, approvalId: part.approvalId, changes: part.changes, ...(part.description ? { description: String(part.description) } : {}), ...(part.preview ? { preview: part.preview } : {}) };
        if (idx >= 0) m.parts[idx] = { ...m.parts[idx], ...np };
        else m.parts.push(np);
        if (np.type === 'iteration') {
          changedSomething = true;
          // die Szene zeigt jede Iteration sofort (nicht erst am Ende der Antwort)
          if (np.evaluationId === ws.evaluationId) scheduleReload();
        }
        if (np.type === 'tool' && np.status === 'finished' && /update|create|generate|delete|rename|set|add|remove|draw|import/i.test(np.name ?? '') && np.name !== 'set_brief') changedSomething = true;
        break;
      }
      case 'genTrace':
        if (ev.trace) void ws.playAgentTrace(ev as never);
        break;
      case 'floorPlans':
        // Grundrisse starten wie mit dem Knopf im Gebäudepanel (der Assistent liest das Ergebnis danach selbst)
        if (Array.isArray(ev.buildingIds)) void startAgentFloorPlans(ws as never, { evaluationId: String(ev.evaluationId ?? ''), buildingIds: ev.buildingIds.map(String), effort: ev.effort === 'fast' ? 'fast' : 'normal' });
        break;
      case 'planEdit':
        // Grundriss vom Assistenten gespeichert (Dok. 113): Plan-Blatt lädt den Abschnitt neu
        if (String(ev.evaluationId ?? '') === ws.evaluationId && ev.buildingId) void planEditor.reload(String(ev.buildingId), Number(ev.blockIndex) || 0, Number(ev.revision) || 0);
        break;
      case 'navigate':
        // neue Variante: erst nach dem Ende der Antwort öffnen (der Wechsel lädt den Arbeitsbereich neu)
        pendingNav = String(ev.evaluationId ?? '') || null;
        break;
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
    pendingNav = null;
    try {
      await streamSSE(path, body, handleEvent, abort.signal);
    } catch (e) {
      const err = e as ApiError;
      if ((e as Error).name === 'AbortError') {
        /* gestoppt */
      } else if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else {
        const msg = err.name === 'EmptyStream' ? t('The assistant sent no answer') : err.name === 'StreamLost' ? err.message : tServer(err.message) || t('The assistant could not answer. Please try again.');
        current().parts.push({ type: 'error', text: msg });
      }
    } finally {
      const last = messages[messages.length - 1];
      if (last?.pending) last.pending = false;
      streaming = false;
      clearInterval(timer);
      abort = null;
      if (pendingNav && pendingNav !== ws.evaluationId) navigate(`/project/${ws.projectId}/scenario/${pendingNav}`);
      else if (changedSomething) {
        if (ws.genPlaying) await ws.genPlaying;
        await ws.reloadEvaluation();
      }
    }
  }

  async function send(extra: { intake?: boolean; answers?: Answers; questionId?: string } = {}) {
    const content = input.trim();
    if (!content || streaming) return;
    if (content.length > 4000) return void notify.error(t('Messages can be at most 4000 characters.'));
    messages.push({ role: 'user', parts: [{ type: 'text', text: content }], ...(focus ? { ref: focus.name } : {}) });
    input = '';
    // Bezug: das Objekt aus „Assistent fragen“, sonst die aktuelle Auswahl (mit Namen, damit das Modell es zuordnen kann)
    const sel = focus
      ? [focus]
      : ws.selected
        ? [{ id: ws.selected.id, type: ws.selected.type, name: objectLabel(ws.selected) }]
        : [];
    focus = null;
    atBottom = true;
    void scrollDown();
    spendCredits(1);
    // the agent works on the saved scenario → save pending edits first
    if (ws.saveState === 'dirty') await ws.flush();
    // ungespeicherte Schritte im Plan-Blatt ebenso (der Assistent liest und speichert den Grundriss auf dem Server)
    await planEditor.flush();
    // erste Nachricht aus der Grundstücksauswahl: Straßenkanten und -namen bestimmen und speichern (Dok. 88)
    // erste Nachricht nach dem Einstieg über die Adresse: als Projektbeschreibung planen lassen
    if (intakeAsk && !extra.intake && !messages.some((m, k) => m.role === 'user' && k < messages.length - 1)) {
      extra = { ...extra, intake: true };
      onInitialConsumed?.();
    }
    if (extra.intake) await ws.prepareForAgent();
    await runStream(chatApi.messagesPath(ws.projectId), {
      content,
      context: { evaluationId: ws.evaluationId, selection: sel, plan: planFocus.current },
      mode,
      lang: locale.current,
      ...extra
    });
  }

  /** Vorschlag für den nächsten Schritt senden (suggest_next_steps) */
  async function suggest(prompt: string) {
    if (streaming) return;
    input = prompt;
    await send();
  }

  /** Antworten auf die Rückfrage-Karten senden */
  async function answer(p: Part, answers: Answers, summary: string) {
    p.status = 'answered';
    p.answers = answers;
    input = summary;
    await send({ answers, questionId: p.id });
  }

  /** Iteration wiederherstellen (Stand davor oder dieser Stand) */
  async function restore(it: IterationInfo, which: 'before' | 'after') {
    try {
      if (ws.saveState === 'dirty') await ws.flush();
      await chatApi.restoreIteration(ws.projectId, it.iterationId, which);
      for (const m of messages) for (const p of m.parts) if (p.type === 'iteration' && p.iterationId === it.iterationId) p.restored = which;
      if (it.evaluationId === ws.evaluationId) await ws.reloadEvaluation();
      else navigate(`/project/${ws.projectId}/scenario/${it.evaluationId}`);
      notify.success(which === 'before' ? t('Change undone') : t('State restored'));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
  const openVariant = (id: string) => id !== ws.evaluationId && navigate(`/project/${ws.projectId}/scenario/${id}`);

  // Verlauf: alle Iterationen des Chats (Skizzen als Leiste), Varianten zum Vergleichen
  const iterations = $derived(messages.flatMap((m) => m.parts.filter((p) => p.type === 'iteration' && p.plan)) as (Part & IterationInfo)[]);
  const variantIds = $derived([...new Set([...iterations.map((i) => i.evaluationId), ...messages.flatMap((m) => m.parts.filter((p) => p.type === 'variant').map((p) => p.evaluationId as string))])].filter(Boolean));
  const latestBrief = $derived([...messages].reverse().flatMap((m) => [...m.parts].reverse()).find((p) => p.type === 'brief')?.brief ?? null);
  let historyOpen = $state(true);
  // Beschriftung der Skizzen (02.12.2026): Nummer zuerst, gemeinsamen Anfang aller Variantennamen weglassen, damit das
  // Unterscheidende sichtbar bleibt (vorher neun gleiche Anfänge, Nummer abgeschnitten); nur eine Variante → „Iteration n“
  const iterLabel = $derived.by(() => {
    const names = [...new Set(iterations.map((i) => variantName(i.evaluationName)))];
    if (names.length < 2) return (_name: string | undefined) => '';
    let pre = names.reduce((a, b) => {
      let k = 0;
      while (k < a.length && a[k] === b[k]) k++;
      return a.slice(0, k);
    });
    pre = pre.slice(0, pre.search(/[^\s–·:-]*$/)); // nur bis zur letzten Wortgrenze
    return (name: string | undefined) => {
      const n = variantName(name);
      const rest = (pre ? n.slice(pre.length) : n).replace(/^(Variante|Variant|Scenario)\s*/i, '').trim();
      return rest.length > 14 ? `${rest.slice(0, 13)}…` : rest;
    };
  });
  function jumpTo(id: string) {
    document.getElementById(`iter-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function approve(p: Part, always: boolean) {
    p.status = 'approved';
    if (always) setMode('accept-edits');
    await runStream(chatApi.approvePath(ws.projectId), { approvalId: p.approvalId, mode: always ? 'accept-edits' : 'ask-for-approval', context: { evaluationId: ws.evaluationId, plan: planFocus.current }, lang: locale.current });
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
    userSettings.update((s) => ({ ...s, aiChatMode: m }));
    userApi.updateSettings({ aiChatMode: m }).catch(() => undefined);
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

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside
  class="dock {dock}"
  class:floating
  class:instant
  class:drag-over={dragOver}
  style:width="{width}px"
  aria-label={t('AI assistant')}
  ondragover={(e) => {
    if (ws.readOnly || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    dragOver = true;
  }}
  ondragleave={(e) => {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) dragOver = false;
  }}
  ondrop={onDrop}
>
  <header class="head">
    <Icon name="plotra" size={18} />
    <h2>{t('AI assistant')}</h2>
    <Badge>Beta</Badge>
    <span class="spacer"></span>
    <IconButton size="small" icon="eraser" label={t('Clear history')} onclick={clear} disabled={!messages.length || streaming} />
    <IconButton size="small" icon={dock === 'right' && !floating ? 'chevron-right' : 'chevron-left'} label={t('Collapse panel')} onclick={onMinimize} />
  </header>

  {#if iterations.length}
    <!-- Verlauf (Dok. 88): jede gespeicherte Änderung als kleine Skizze; Klick springt zur Karte -->
    <div class="history" aria-label={t('History')}>
      <div class="history-head">
        <button class="history-toggle" aria-expanded={historyOpen} onclick={() => (historyOpen = !historyOpen)}>
          <Icon name="clock" size={13} />
          <span>{t('History')} · {t('{n} iterations', { n: iterations.length })}{variantIds.length > 1 ? ` · ${t('{n} variants', { n: variantIds.length })}` : ''}</span>
          <Icon name={historyOpen ? 'chevron-up' : 'chevron-down'} size={13} />
        </button>
        {#if variantIds.length > 1 && onCompare}
          <button class="compare" onclick={() => onCompare?.(variantIds.slice(0, 4))}>{t('Compare variants')}</button>
        {/if}
      </div>
      {#if historyOpen}
        <ol class="strip">
          {#each iterations as it (it.iterationId)}
            <li>
              <button class="thumb" class:here={it.evaluationId === ws.evaluationId} onclick={() => jumpTo(it.iterationId!)} use:tooltip={{ text: `${variantName(it.evaluationName)} · ${t('Iteration {n}', { n: it.index })}`, description: it.title, placement: 'bottom' }}>
                <PlanSketch plan={it.plan!} height={46} mini labels={false} />
                <span class="thumb-label">{#if iterLabel(it.evaluationName)}{it.index} · {iterLabel(it.evaluationName)}{:else}{t('Iteration {n}', { n: it.index })}{/if}</span>
              </button>
            </li>
          {/each}
        </ol>
      {/if}
    </div>
  {/if}

  <div class="messages" bind:this={list} onscroll={onListScroll}>
    {#if !messages.length}
      {#if intakeAsk && !ws.readOnly}
        <!-- Einstieg über die Adresse (Nutzer 28.11.2026): Grundstück steht, die Umgebung lädt – jetzt das Vorhaben beschreiben -->
        <div class="empty-state intro intake-ask">
          <p class="intro-title">{t('What do you want to build on this site?')}</p>
          <p class="muted">{t('Describe the project – number of units or density, storeys, building form, parking. The assistant asks what is still open and designs the first variants. A zoning plan can be attached with the paperclip.')}</p>
          <div class="examples">
            {#each INTAKE_EXAMPLES as ex (ex)}
              <button class="example" onclick={() => { input = t(ex); composerEl?.focus(); }}>{t(ex)}</button>
            {/each}
          </div>
        </div>
      {:else}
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
    {/if}
    {#each messages as m, i (i)}
      <div class="message {m.role}">
        {#if m.ref}<div class="user-ref"><Icon name="target" size={11} />{t('About {name}', { name: m.ref })}</div>{/if}
        {#each m.parts as p, j (j)}
          {#if p.type === 'text' && p.text}
            {#if m.role === 'user'}<div class="user-text">{p.text}</div>{:else}<div class="markdown-body">{@html md(p.text)}</div>{/if}
          {:else if p.type === 'question' && p.questions}
            <QuestionCard intro={p.intro} questions={p.questions} status={(p.status as 'pending' | 'answered' | 'skipped') ?? 'pending'} answers={p.answers} disabled={streaming || ws.readOnly || i !== messages.length - 1} onSubmit={(a, sum) => answer(p, a, sum)} />
          {:else if p.type === 'brief' && p.brief}
            <BriefCard brief={p.brief} compact={p.brief !== latestBrief} />
          {:else if p.type === 'variant'}
            <div class="variant-card">
              <Icon name="scenarios" size={16} />
              <span class="vtext"><span class="kicker">{t('New variant')}</span><b>{variantName(p.name)}</b></span>
              {#if p.evaluationId !== ws.evaluationId}<Button size="small" onclick={() => openVariant(p.evaluationId!)}>{t('Open')}</Button>{:else}<span class="muted">{t('open')}</span>{/if}
            </div>
          {:else if p.type === 'pattern' && p.pattern && (p.pattern as { kind?: string }).kind === 'access'}
            <AccessVariantCard variant={p.pattern as never} readOnly={ws.readOnly} />
          {:else if p.type === 'pattern' && p.pattern}
            <PatternCard pattern={p.pattern} readOnly={ws.readOnly} />
          {:else if p.type === 'iteration' && p.plan}
            <IterationCard it={p as IterationInfo} current={p.evaluationId === ws.evaluationId} readOnly={ws.readOnly} onOpen={openVariant} onRestore={restore} />
          {:else if p.type === 'tool' && p.name !== 'suggest_next_steps'}
            <div class="tool-call"><Icon name={p.status === 'failed' ? 'alert' : p.status === 'finished' ? 'check' : 'refresh'} size={12} /> <span class="detail">{toolLabel(p.name)}{p.status === 'failed' ? ` – ${t('failed')}` : p.status === 'started' ? ' …' : ''}</span></div>
          {:else if p.type === 'approval'}
            <div class="approval {p.status ?? 'pending'}">
              <p>{t('PLOTRA wants to change the project.')}</p>
              {#if p.description}<p class="change">{p.description}</p>{/if}
              {#if p.preview}
                <!-- Skript: Probelauf (nichts gespeichert) mit Skizze und Folgen -->
                <p class="preview-sum"><span class="kicker">{t('Dry run')}</span> {p.preview.summary}</p>
                {#if p.preview.plan && (p.status ?? 'pending') === 'pending'}<PlanSketch plan={p.preview.plan} height={150} />{/if}
                {#if p.preview.image && (p.status ?? 'pending') === 'pending'}<img class="preview-img" src={p.preview.image} alt={t('Floor plan before and after')} />{/if}
                {#if p.preview.lines?.length}<ul class="preview-lines">{#each p.preview.lines as l, k (k)}<li>{l}</li>{/each}</ul>{/if}
                {#if p.preview.findings?.length}<ul class="preview-lines warn">{#each p.preview.findings as l, k (k)}<li>{l}</li>{/each}</ul>{/if}
              {/if}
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
        {#if m.role === 'assistant' && i === messages.length - 1 && !streaming && !ws.readOnly}
          {@const next = m.parts.filter((p) => p.type === 'suggestions').at(-1)?.suggestions ?? []}
          {#if next.length}
            <div class="next-steps" role="group" aria-label={t('Suggested next steps')}>
              {#each next as s (s.label)}
                <button class="next-step" title={s.prompt} onclick={() => suggest(s.prompt)}>{s.label}</button>
              {/each}
            </div>
          {/if}
        {/if}
        {#if m.pending && !m.parts.length}<div class="progress-indicator-wrapper"><span class="dots"></span> {t('Thinking…')} <span class="elapsed">{elapsed}s</span></div>{/if}
      </div>
    {/each}
  </div>
  {#if !atBottom}
    <button class="jump" onclick={() => { atBottom = true; void scrollDown(); }}>{t('Jump to latest')}</button>
  {/if}

  <div class="composer" class:read-only={mode === 'read-only'}>
    {#if focus}
      <div class="focus-chip"><Icon name="target" size={12} /><span>{t('About {name}', { name: focus.name })}</span><button type="button" aria-label={t('Remove reference')} onclick={() => (focus = null)}><Icon name="x" size={11} /></button></div>
    {/if}
    {#if reading}
      <div class="focus-chip reading" role="status"><Icon name="file" size={12} /><span>{t('Reading the zoning plan – check the values in the dialog and save them.')}</span></div>
    {/if}
    <textarea
      bind:this={composerEl}
      aria-label={t('Message to PLOTRA Agent')}
      placeholder={t("Tell PLOTRA what you'd like to do…")}
      maxlength="4000"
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
      <!-- Modus nur als leise Anzeige; ändern in Einstellungen › Konto -->
      <a class="mode-pill" href="/settings/account" use:tooltip={{ text: t('Choose whether PLOTRA Agent may change the project'), description: t('Settings'), placement: 'top' }}><span class="dot {mode}"></span>{modeLabel}</a>
      <IconButton icon="paperclip" label={t('Attach zoning plan')} description={t('PDF, PNG or JPEG – the assistant reads the provisions, you confirm them')} size="small" placement="top" disabled={ws.readOnly || reading} onclick={() => attachInput?.click()} />
      <input class="file-input" type="file" accept={PLAN_ACCEPT} multiple bind:this={attachInput} onchange={onAttachPick} tabindex="-1" aria-hidden="true" />
      <span class="count muted">{input.length > 3600 ? `${input.length}/4000` : ''}</span>
      {#if streaming}
        <IconButton icon="stop" label={t('Stop the answer')} variant="secondary" size="small" placement="top" onclick={() => abort?.abort()} />
      {:else}
        <IconButton icon="send" label={t('Send (Enter)')} variant={input.trim() ? 'primary' : 'secondary'} size="small" placement="top" disabled={!input.trim()} onclick={() => send()} />
      {/if}
    </div>
  </div>
  {#if !floating}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="resize-handle" onpointerdown={startResize}></div>
  {/if}
</aside>

<style>
  /* Chat-Spalte links (Lovable-Mockup `.project-assistant`): weiße Spalte mit Nebel-Kante, Kopf 50 px wie das Schrittpanel. */
  .dock {
    --panel: var(--white);
    position: relative;
    border-right: 1px solid var(--fog);
    display: flex;
    flex-direction: column;
    background: var(--panel);
    color: var(--tinte);
    min-height: 0;
    height: 100%;
    flex-shrink: 0;
  }
  .floating {
    --panel: var(--white);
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
    .floating:not(.instant) {
      animation: agent-in var(--p-dauer-wechsel) var(--p-kurve-aus) both;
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
    gap: var(--p-abstand-bedien); /* 02.12.2026: Kopf wie StepPanel, 16 vorn / 12 hinten */
    min-height: 50px;
    padding: 0 var(--p-abstand-zeile) 0 var(--p-abstand-gruppe);
    border-bottom: 1px solid var(--fog);
    color: var(--tinte-2);
  }
  h2 {
    white-space: nowrap;
    font-size: var(--ui-fs-titel);
    font-weight: var(--p-gewicht-betont);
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
    gap: 12px;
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
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
  }
  .examples {
    display: flex;
    flex-direction: column;
  }
  /* Beispiele als Zeilen zwischen Haarlinien, nicht als Kästen */
  .example {
    text-align: left;
    padding: 8px 8px;
    border-bottom: 1px solid var(--linie-2);
    border-radius: var(--r-knopf-s);
    font-size: var(--fs-ui);
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .example:hover {
    background: var(--salbei-2);
  }
}
  .example:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .message.user {
    align-self: flex-end;
    max-width: 90%;
  }
  .user-ref {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
    font-size: var(--ui-fs-1, 11px);
    color: var(--grey-500);
    margin-bottom: 2px;
  }
  .user-text {
    background: var(--white);
    border: 1px solid var(--linie);
    color: var(--tinte);
    padding: 8px 12px;
    border-radius: var(--r-kasten);
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-klein);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .markdown-body {
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-text);
    color: var(--tinte);
    overflow-wrap: anywhere;
  }
  .markdown-body :global(p) {
    font-size: var(--fs-ui);
    margin-bottom: 8px;
  }
  .markdown-body :global(a) {
    color: var(--tinte);
    text-decoration: underline;
    font-weight: var(--p-gewicht-betont);
  }
  .markdown-body :global(code) {
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
    background: var(--salbei);
    padding: 1px 4px;
    border-radius: var(--r-marke);
  }
  .tool-call {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    background: var(--segment);
    border-radius: var(--r-marke);
    padding: 2px 6px;
    width: max-content;
    max-width: 100%;
  }
  .approval {
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 12px 12px;
    font-size: var(--fs-ui);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .approval p {
    margin: 0;
  }
  .approval .change {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    padding: 8px 12px;
    background: var(--salbei-2);
    border-radius: var(--r-kasten);
  }
  .approval.approved .change,
  .approval.denied .change {
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
  }
  .preview-img {
    display: block;
    width: 100%;
    margin: 6px 0;
    border-radius: 8px;
    background: #fff;
  }
  .preview-lines {
    margin: 4px 0;
    padding-left: 16px;
    font-size: 0.75rem;
  }
  .preview-lines.warn { color: var(--warn, #b25d00); }
  .preview-sum {
    font-size: var(--ui-fs-1);
    color: var(--tinte);
  }
  .kicker {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    margin-right: 4px;
  }
  .variant-card {
    display: flex;
    align-items: center;
    gap: 8px;
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 8px 12px;
    color: var(--tinte);
    font-size: var(--fs-ui);
  }
  .variant-card .vtext {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  .variant-card .muted {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .history {
    border-bottom: 1px solid var(--fog);
    padding: 8px 12px 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .history-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .history-toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    flex: 1;
    min-width: 0;
    text-align: left;
  }
  .history-toggle span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .compare {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    background: var(--segment);
    border-radius: var(--r-knopf-s);
    padding: 2px 8px;
    white-space: nowrap;
  }
  @media (hover: hover) and (pointer: fine) {
  .compare:hover {
    background: var(--hover);
  }
}
  .strip {
    list-style: none;
    margin: 0;
    padding: 0 0 2px;
    display: flex;
    gap: 8px;
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .thumb {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 64px;
    border-radius: var(--r-marke);
    border: 1px solid transparent;
    padding: 2px;
    opacity: 0.75;
  }
  .thumb.here {
    opacity: 1;
  }
  .thumb:focus-visible {
    border-color: var(--linie-knopf);
    opacity: 1;
  }
  @media (hover: hover) and (pointer: fine) {
  .thumb:hover {
    border-color: var(--linie-knopf);
    opacity: 1;
  }
}
  .thumb-label {
    font: var(--p-gewicht-betont) 10px var(--font-family-mono);
    color: var(--tinte-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .approval .actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .error-part {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    color: var(--ui-danger);
    background: var(--ui-danger-soft);
    border-radius: var(--r-kasten);
    padding: 8px 12px;
    font-size: var(--ui-fs-1);
  }
  .progress-indicator-wrapper {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    display: flex;
    gap: 8px;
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
    background: var(--white);
    box-shadow: var(--ui-float-shadow);
    border-radius: var(--r-pill);
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    padding: 4px 10px;
    box-shadow: var(--ui-float-shadow);
  }
  .composer {
    box-shadow: var(--ui-float-shadow);
    margin: 0 16px 16px;
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--r-panel);
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .composer:hover {
    border-color: var(--linie-knopf);
  }
}
  .composer:focus-within {
    border-color: var(--fog);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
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
  /* Bezug der nächsten Nachricht („Assistent fragen“) und laufendes Planlesen (Dok. 88 §14) */
  .focus-chip {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 8px 8px 0;
    padding: 4px 4px 4px 8px;
    border-radius: var(--p-radius-bedien);
    background: var(--nebel, var(--grey-100));
    font-size: var(--ui-fs-1);
    color: var(--tinte);
  }
  .focus-chip span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .focus-chip.reading span {
    white-space: normal;
  }
  .focus-chip button {
    display: inline-flex;
    padding: 2px;
    border-radius: var(--p-radius-bedien);
    color: var(--tinte-2);
  }
  @media (hover: hover) and (pointer: fine) {
  .focus-chip button:hover {
    background: var(--white);
  }
}
  .file-input {
    display: none;
  }
  .dock.drag-over {
    outline: 2px dashed var(--fokus);
    outline-offset: -6px;
  }
  .composer-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px 8px;
  }
  .count {
    flex: 1;
    font: var(--p-gewicht-normal) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
  }
  .mode {
    position: relative;
  }
  .mode-pill {
    display: inline-flex;
    gap: 8px;
    align-items: center;
    height: var(--h-mini);
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    background: var(--segment);
    border-radius: var(--r-knopf-s);
    padding: 0 8px;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .mode-pill:hover {
    background: var(--hover);
  }
}
  .mode-pill:focus-visible {
    outline: 2px solid var(--fokus);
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
    padding: 8px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    width: 15rem;
    z-index: 5;
  }
  .mode-menu button {
    display: flex;
    gap: 8px;
    align-items: center;
    width: 100%;
    min-height: 32px;
    padding: 6px 8px;
    border-radius: var(--r-knopf-s);
    text-align: left;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .mode-menu button:focus-visible {
    background: var(--hover);
    outline: none;
  }
  @media (hover: hover) and (pointer: fine) {
  .mode-menu button:hover {
    background: var(--hover);
    outline: none;
  }
}
  .mode-menu .muted {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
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
  .dock :global(.ib:focus-visible),
  .dock :global(.btn:focus-visible) {
    outline-color: var(--fokus);
  }
  .next-steps {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 2px;
  }
  .next-step {
    font: inherit;
    font-size: var(--ui-fs-1);
    color: var(--tinte);
    background: var(--white);
    border: 1px solid var(--linie);
    /* Knopf, keine Pille (02.12.2026): 8 px Radius, Bedienhöhe 32; lange Vorschläge dürfen umbrechen */
    border-radius: var(--r-knopf);
    min-height: var(--h-bedien);
    display: inline-flex;
    align-items: center;
    padding: 2px 12px;
    cursor: pointer;
    text-align: left;
    transition: border-color var(--p-dauer-bedien), background var(--p-dauer-bedien);
  }
  @media (hover: hover) and (pointer: fine) {
  .next-step:hover {
    border-color: var(--tinte-2);
    background: var(--salbei-2);
  }
}
  .next-step:focus-visible {
    outline: 2px solid var(--tinte);
    outline-offset: 1px;
  }
</style>
