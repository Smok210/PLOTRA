<script lang="ts" module>
  import type { P } from '../../lib/workspace/siteMapSketch';

  // Tastenkürzel im Tooltip: ⌘ auf dem Mac, sonst Strg (wie ShortcutsModal)
  const MOD = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';
  /** Ziehen eines Griffs oder einer ganzen Form (Vorschau bis zum Loslassen, dann ein einziger Eintrag im Verlauf) */
  interface Drag {
    id: string;
    kind: 'vertex' | 'mid' | 'body';
    index: number;
    pointerId: number;
    start: P;
    orig: number[];
    pts: number[];
    closed: boolean;
    moved: boolean;
  }
  /** gemeinsamer Zustand der beiden Teile (SVG im Plan, HTML darüber) – es gibt nur einen Live-Plan */
  const ui = $state<{ pts: P[]; hover: P | null; text: { at: P; value: string; editId?: string } | null; drag: Drag | null }>({
    pts: [],
    hover: null,
    text: null,
    drag: null
  });
</script>

<script lang="ts">
  // Standort-Tool (Dok. 59): Skizzieren und Bearbeiten auf dem 2D-Analyseplan. Hängt über die Ausgänge `overlay` (SVG in der
  // Bildschirmebene, Koordinaten x·k / −y·k) und `hud` (HTML) in LocationMap; zwei Instanzen (part = 'svg' | 'hud') teilen
  // sich den Entwurf. Die Darstellung gespeicherter Skizzen macht map/SketchLayer, hier nur Eingabe, Griffe und Vorschau.
  //   – Pfeil/Linie/Fläche: Punkte anklicken (Ziehen verschiebt weiter den Plan), Doppelklick oder Enter beendet, Esc bricht ab,
  //     Rücktaste nimmt den letzten Punkt; Umschalttaste rastet auf 15°. Pfeil endet nach dem zweiten Punkt.
  //   – Text: Klick setzt ein Eingabefeld; Enter übernimmt, Esc verwirft. Doppelklick auf einen Text ändert ihn.
  //   – Auswahl (Werkzeug „Auswahl“): Skizze anklicken; Griffe an den Punkten ziehen, Mittelgriffe fügen Punkte ein,
  //     Doppelklick auf einen Punkt entfernt ihn, die Form selbst ziehen verschiebt sie. Entf löscht (Workspace).
  //   – Bearbeiten (Werkzeug „edit“, Netz & Struktur): gewählte Achse/Grünzug genauso verschieben (siteMap.moveShape).
  //   – Strg/⌘+Z nimmt die letzte Änderung zurück, Strg/⌘+Umschalt+Z bzw. Strg+Y stellt sie wieder her.
  // Nur mit Schreibrecht; Leser sehen die Skizzen, können aber nichts ändern.
  import { untrack } from 'svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap } from '../../lib/workspace/siteMap.svelte';
  import { applyEdits, flatPath } from '../../lib/workspace/siteMapDraw';
  import {
    MAX_POINTS,
    MIN_POINTS,
    SKETCH_TONES,
    canFinish,
    changedSuggestions,
    finishSketch,
    insertVertex,
    isDoubleClick,
    midpoints,
    moveVertex,
    pointsOf,
    removeVertex,
    snapAngle,
    textBoxWidth,
    translate,
    type Tone
  } from '../../lib/workspace/siteMapSketch';
  import type { Sketch, SketchKind } from '../../lib/workspace/siteMapTypes';
  import type { LocationMapApi } from './LocationMap.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  let { api, part }: { api: LocationMapApi; part: 'svg' | 'hud' } = $props();

  const ws = getWorkspace();
  const canEdit = $derived(siteMap.canEdit && !ws?.readOnly);
  const tool = $derived(siteMap.tool);
  const drawKind = $derived<SketchKind | null>(tool === 'arrow' || tool === 'line' || tool === 'area' || tool === 'text' ? tool : null);
  const view = $derived(siteMap.view);
  const k = $derived(api.k);
  /** Toleranzen in Metern aus Bildschirmpixeln */
  const tolM = (px: number) => px / Math.max(k, 1e-9);

  const sketches = $derived(siteMap.edits.sketches);
  const selSketch = $derived(siteMap.selectedShape ? (sketches.find((s) => s.id === siteMap.selectedShape) ?? null) : null);
  /** gewählte automatische Achse / gewählter Grünzug (nur im Werkzeug „Bearbeiten“ in Netz & Struktur) */
  const selAuto = $derived.by(() => {
    const id = siteMap.selectedShape;
    const m = siteMap.map;
    if (!id || !m || tool !== 'edit' || view !== 'network') return null;
    const e = applyEdits(m.structure, siteMap.edits);
    const a = e.axes.find((x) => x.id === id);
    if (a) return { id, pts: a.pts, closed: false, min: 2 };
    const c = e.corridors.find((x) => x.id === id);
    return c ? { id, pts: c.pts, closed: false, min: 2 } : null;
  });
  /** Form mit Griffen: gewählte Skizze (Auswahl/Bearbeiten, nicht in den Schichten) oder gewähltes automatisches Element */
  const editable = $derived.by(() => {
    if (!canEdit || drawKind) return null;
    if (selSketch && view !== 'layers') return { id: selSketch.id, pts: selSketch.pts, closed: selSketch.kind === 'area', min: MIN_POINTS[selSketch.kind], text: selSketch.kind === 'text' };
    return selAuto ? { ...selAuto, text: false } : null;
  });
  /** Skizzen sind anklickbar (Auswahl), solange nicht gezeichnet wird */
  const pickable = $derived(canEdit && !drawKind && view !== 'layers' && (tool === 'select' || tool === 'edit'));

  const L = (x: number, y: number) => api.toLayer(x, y);
  const layerPath = (pts: number[], closed: boolean) => flatPath(pts, closed, k);

  /* ---------------- Werkzeugwechsel: Entwurf verwerfen ---------------- */
  $effect(() => {
    void tool;
    if (part !== 'svg') return;
    untrack(() => {
      ui.pts = [];
      ui.hover = null;
      ui.drag = null;
      ui.text = null;
    });
  });

  /* ---------------- Zeichnen ---------------- */
  let down: { id: number; x: number; y: number } | null = null;
  let lastClick: { t: number; x: number; y: number } | null = null;

  function mapPt(e: PointerEvent | MouseEvent, snapFrom?: P): P {
    const p = api.toMap(e.clientX, e.clientY);
    return snapFrom && e.shiftKey ? snapAngle(snapFrom, p) : p;
  }
  function onCaptureDown(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // nicht verhindern: Ziehen verschiebt weiter den Plan; ein Klick (kaum Bewegung) setzt beim Loslassen einen Punkt
    down = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function onCaptureMove(e: PointerEvent) {
    if (!drawKind || drawKind === 'text') return;
    ui.hover = mapPt(e, ui.pts[ui.pts.length - 1]);
  }
  // Klick ins Leere hebt die Auswahl einer Skizze auf (Treffer auf Skizzen und Griffe halten das Ereignis an)
  // Svelte delegiert onpointerdown an die Wurzel: dieser Listener am SVG läuft vor pickSketch/onHandleDown. Daher erst beim
  // Loslassen prüfen, ob ein Treffer das Ereignis verhindert hat (ev.defaultPrevented).
  let downSel: { id: number; x: number; y: number; ev: PointerEvent } | null = null;
  $effect(() => {
    const el = api.svg();
    if (part !== 'svg' || !el) return;
    const h = (e: PointerEvent) => {
      downSel = e.defaultPrevented ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, ev: e };
    };
    el.addEventListener('pointerdown', h);
    return () => el.removeEventListener('pointerdown', h);
  });

  function onWindowUp(e: PointerEvent) {
    if (downSel && downSel.id === e.pointerId) {
      const still = !downSel.ev.defaultPrevented && Math.hypot(e.clientX - downSel.x, e.clientY - downSel.y) <= 3;
      downSel = null;
      if (still && !drawKind && siteMap.selectedShape && sketches.some((s) => s.id === siteMap.selectedShape)) siteMap.selectedShape = null;
    }
    if (!down || down.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 5 || !drawKind || !canEdit) return;
    const now = { t: performance.now(), x: e.clientX, y: e.clientY };
    const dbl = isDoubleClick(lastClick, now);
    lastClick = dbl ? null : now;
    if (drawKind === 'text') {
      ui.text = { at: mapPt(e), value: '' };
      return;
    }
    if (dbl) {
      finishDraft();
      return;
    }
    // Fläche: Klick auf den Startpunkt schließt sie
    if (drawKind === 'area' && ui.pts.length >= 3) {
      const [sx, sy] = api.toScreen(ui.pts[0][0], ui.pts[0][1]);
      const r = api.svg()?.getBoundingClientRect();
      if (r && Math.hypot(e.clientX - r.left - sx, e.clientY - r.top - sy) < 9) {
        finishDraft();
        return;
      }
    }
    ui.pts = [...ui.pts, mapPt(e, ui.pts[ui.pts.length - 1])];
    if (MAX_POINTS[drawKind] && ui.pts.length >= MAX_POINTS[drawKind]!) finishDraft();
  }
  function finishDraft() {
    if (!drawKind || drawKind === 'text') return;
    const s = finishSketch(drawKind, ui.pts, siteMap.sketchTone, tolM(3));
    ui.pts = [];
    ui.hover = null;
    if (!s) return;
    siteMap.addSketch(s);
    // weiterzeichnen mit demselben Werkzeug; die neue Skizze ist gewählt (Farbton änderbar, Entf löscht)
    siteMap.selectedShape = s.id;
  }
  function commitText() {
    const tx = ui.text;
    if (!tx) return;
    ui.text = null;
    const value = tx.value.trim();
    if (tx.editId) {
      if (!value) siteMap.removeShape(tx.editId);
      else siteMap.updateSketch(tx.editId, { text: value.slice(0, 120) });
      return;
    }
    const s = finishSketch('text', [tx.at], siteMap.sketchTone, 0, value);
    if (s) {
      siteMap.addSketch(s);
      siteMap.selectedShape = s.id;
    }
  }
  function cancelText() {
    ui.text = null;
  }

  /* ---------------- Auswählen und Ziehen ---------------- */
  let lastHandle: { t: number; x: number; y: number; key: string } | null = null;

  function pickSketch(e: PointerEvent, s: Sketch) {
    if (!pickable || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    e.stopPropagation();
    const now = { t: performance.now(), x: e.clientX, y: e.clientY };
    // Doppelklick auf einen Text: ändern
    if (s.kind === 'text' && lastHandle?.key === `body-1${s.id}` && isDoubleClick(lastHandle, now)) {
      lastHandle = null;
      ui.text = { at: [s.pts[0], s.pts[1]], value: s.text ?? '', editId: s.id };
      return;
    }
    lastHandle = { ...now, key: `body-1${s.id}` };
    siteMap.selectedShape = s.id;
    siteMap.selectPoi(null);
    startDrag(e, { id: s.id, pts: s.pts, closed: s.kind === 'area' }, 'body', -1);
  }

  function startDrag(e: PointerEvent, shape: { id: string; pts: number[]; closed: boolean }, kind: Drag['kind'], index: number) {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    ui.drag = { id: shape.id, kind, index, pointerId: e.pointerId, start: api.toMap(e.clientX, e.clientY), orig: shape.pts, pts: shape.pts, closed: shape.closed, moved: false };
  }
  function onHandleDown(e: PointerEvent, kind: 'vertex' | 'mid' | 'body', index: number) {
    if (!editable || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    e.stopPropagation();
    const now = { t: performance.now(), x: e.clientX, y: e.clientY };
    const key = `${kind}${index}${editable.id}`;
    if (kind === 'body' && editable.text && lastHandle?.key === key && isDoubleClick(lastHandle, now)) {
      // Doppelklick auf den gewählten Text: ändern
      lastHandle = null;
      const s = sketches.find((x) => x.id === editable.id);
      if (s) ui.text = { at: [s.pts[0], s.pts[1]], value: s.text ?? '', editId: s.id };
      return;
    }
    if (kind === 'vertex' && lastHandle?.key === key && isDoubleClick(lastHandle, now)) {
      // Doppelklick auf einen Punkt entfernt ihn (Mindestzahl bleibt)
      lastHandle = null;
      const next = removeVertex(editable.pts, index, editable.min);
      if (next !== editable.pts) siteMap.moveShape(editable.id, next);
      return;
    }
    lastHandle = { ...now, key };
    startDrag(e, editable, kind, index);
  }
  function onDragMove(e: PointerEvent) {
    const d = ui.drag;
    if (!d || d.pointerId !== e.pointerId) return;
    const p = api.toMap(e.clientX, e.clientY);
    const dx = p[0] - d.start[0];
    const dy = p[1] - d.start[1];
    if (!d.moved && Math.hypot(dx, dy) * k < 3) return;
    d.moved = true;
    if (d.kind === 'body') d.pts = translate(d.orig, dx, dy);
    else if (d.kind === 'vertex') d.pts = moveVertex(d.orig, d.index, p);
    else d.pts = insertVertex(d.orig, d.index, p);
  }
  function onDragUp(e: PointerEvent) {
    const d = ui.drag;
    if (!d || d.pointerId !== e.pointerId) return;
    ui.drag = null;
    if (d.moved) siteMap.moveShape(d.id, $state.snapshot(d.pts));
  }

  /* ---------------- Tastatur ---------------- */
  function typingIn(e: KeyboardEvent) {
    const el = e.target as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  }
  function consume(e: KeyboardEvent) {
    e.preventDefault();
    e.stopPropagation();
  }
  function onKey(e: KeyboardEvent) {
    if (part !== 'svg' || typingIn(e) || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key;
    if (ui.drag && key === 'Escape') {
      ui.drag = null;
      return consume(e);
    }
    if (ui.pts.length) {
      if (key === 'Escape') {
        ui.pts = [];
        ui.hover = null;
        return consume(e);
      }
      if (key === 'Enter' && drawKind && canFinish(drawKind, ui.pts)) {
        finishDraft();
        return consume(e);
      }
      if (key === 'Backspace' || key === 'Delete' || (mod && (key === 'z' || key === 'Z') && !e.shiftKey)) {
        ui.pts = ui.pts.slice(0, -1);
        return consume(e);
      }
    }
    if (!canEdit || !mod) return;
    if ((key === 'z' || key === 'Z') && !e.shiftKey) {
      siteMap.undoEdits();
      return consume(e);
    }
    if (key === 'y' || key === 'Y' || ((key === 'z' || key === 'Z') && e.shiftKey)) {
      siteMap.redoEdits();
      return consume(e);
    }
  }

  /* ---------------- HUD ---------------- */
  const TONE_LABEL: Record<Tone, () => string> = { accent: () => t('Violet'), green: () => t('Green'), ink: () => t('Dark') };
  const toneTarget = $derived(selSketch && !drawKind ? selSketch : null);
  const activeTone = $derived(toneTarget?.tone ?? siteMap.sketchTone);
  function pickTone(tone: Tone) {
    siteMap.sketchTone = tone;
    if (toneTarget && toneTarget.tone !== tone) siteMap.updateSketch(toneTarget.id, { tone });
  }
  const showBar = $derived(canEdit && (!!drawKind || !!selSketch || tool === 'edit'));
  const status = $derived.by(() => {
    if (drawKind && view === 'layers') return t('Sketches are hidden in the layer stack. Switch to another view to draw.');
    if (drawKind === 'arrow') return ui.pts.length ? t('Click the end point.') : t('Click the start point.');
    if (drawKind === 'line' || drawKind === 'area') {
      const n = ui.pts.length;
      if (!n) return drawKind === 'line' ? t('Click the first point of the line.') : t('Click the first corner of the area.');
      return canFinish(drawKind, ui.pts) ? t('{n} points · double-click or Enter finishes', { n }) : t('{n} points · keep clicking', { n });
    }
    if (drawKind === 'text') return t('Click where the note should go.');
    if (tool === 'edit' && view !== 'network') return t('Suggested axes and green corridors are edited in the view Network & structure.');
    if (tool === 'edit' && !siteMap.selectedShape) return t('Click an axis or a green corridor.');
    if (editable && !editable.text) return t('Drag points or the whole line. Double-click a point removes it.');
    if (editable?.text) return t('Drag to move. Double-click to change the text.');
    return '';
  });
  const textPos = $derived(ui.text ? api.toScreen(ui.text.at[0], ui.text.at[1]) : null);

  /* ---------------- geänderte Vorschläge einzeln wiederherstellen ---------------- */
  // ausgeblendete Achsen/Grünzüge sind auf dem Plan nicht mehr zu sehen – hier lassen sie sich einzeln zurückholen, ohne
  // alle Änderungen zurückzusetzen („Vorschläge zurücksetzen“) und unabhängig vom Rückgängig-Verlauf der Sitzung
  const changed = $derived(siteMap.map && tool === 'edit' && view === 'network' ? changedSuggestions(siteMap.map.structure, siteMap.edits) : []);
  let changedOpen = $state(false);
  $effect(() => {
    if (!changed.length) changedOpen = false;
  });
  const changedName = (c: (typeof changed)[number]) =>
    c.name ?? (c.kind === 'axis' ? t('Main axis without name') : t('Green corridor without name'));
  function restore(id: string) {
    siteMap.restoreShape(id);
    // wiederhergestellt: gleich wählen, damit man sieht, welches Element zurück ist
    siteMap.selectedShape = id;
  }

  function focusInput(el: HTMLInputElement) {
    queueMicrotask(() => {
      el.focus();
      el.select();
    });
  }
  function onTextKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      commitText();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelText();
    }
  }
</script>

<svelte:window onkeydowncapture={part === 'svg' ? onKey : undefined} onpointerup={part === 'svg' ? onWindowUp : undefined} />

{#if part === 'svg'}
  <g class="sk-edit" aria-hidden={!canEdit}>
    {#if canEdit && drawKind && view !== 'layers'}
      <!-- Fangfläche über dem ganzen Plan: Klicks setzen Punkte, Ziehen verschiebt weiter den Plan -->
      <rect x="-100000" y="-100000" width="200000" height="200000" class="sk-capture" role="presentation" onpointerdown={onCaptureDown} onpointermove={onCaptureMove} onpointerleave={() => (ui.hover = null)} />
    {/if}

    {#if pickable}
      {#each sketches as s (s.id)}
        {#if s.kind === 'text'}
          {@const [x, y] = L(s.pts[0], s.pts[1])}
          <rect x={x - 4} y={y - 14} width={textBoxWidth(s.text ?? '') + 8} height="20" class="sk-hit-box" role="presentation" onpointerdown={(e) => pickSketch(e, s)} onpointermove={onDragMove} onpointerup={onDragUp} onpointercancel={onDragUp} />
        {:else}
          <path d={layerPath(s.pts, s.kind === 'area')} class="sk-hit" class:fill={s.kind === 'area' && siteMap.selectedShape === s.id} role="presentation" onpointerdown={(e) => pickSketch(e, s)} onpointermove={onDragMove} onpointerup={onDragUp} onpointercancel={onDragUp} />
        {/if}
      {/each}
    {/if}

    {#if editable}
      {@const pts = ui.drag?.id === editable.id ? ui.drag.pts : editable.pts}
      {#if ui.drag?.id === editable.id && ui.drag.moved}
        <!-- Vorschau der neuen Lage -->
        {#if editable.text}
          {@const [x, y] = L(pts[0], pts[1])}
          <rect x={x - 4} y={y - 14} width={textBoxWidth(selSketch?.text ?? '') + 8} height="20" class="sk-ghost" />
        {:else}
          <path d={layerPath(pts, editable.closed)} class="sk-ghost" />
        {/if}
      {/if}
      {#if !editable.text}
        <!-- Form ziehen (verschieben); liegt unter den Griffen -->
        <path d={layerPath(pts, editable.closed)} class="sk-hit body" role="presentation" onpointerdown={(e) => onHandleDown(e, 'body', -1)} onpointermove={onDragMove} onpointerup={onDragUp} onpointercancel={onDragUp} />
        {#if !ui.drag?.moved}
          {#each midpoints(pts, editable.closed) as m, i (i)}
            {@const [x, y] = L(m[0], m[1])}
            <circle cx={x} cy={y} r="4" class="sk-mid" role="presentation" onpointerdown={(e) => onHandleDown(e, 'mid', i)} onpointermove={onDragMove} onpointerup={onDragUp} onpointercancel={onDragUp} />
          {/each}
        {/if}
        {#each pointsOf(pts) as p, i (i)}
          {@const [x, y] = L(p[0], p[1])}
          <rect x={x - 5} y={y - 5} width="10" height="10" rx="2" class="sk-handle" role="presentation" onpointerdown={(e) => onHandleDown(e, 'vertex', i)} onpointermove={onDragMove} onpointerup={onDragUp} onpointercancel={onDragUp} />
        {/each}
      {:else}
        {@const [x, y] = L(pts[0], pts[1])}
        <rect x={x - 4} y={y - 14} width={textBoxWidth(selSketch?.text ?? '') + 8} height="20" class="sk-hit-box body" role="presentation" onpointerdown={(e) => onHandleDown(e, 'body', -1)} onpointermove={onDragMove} onpointerup={onDragUp} onpointercancel={onDragUp} />
      {/if}
    {/if}

    {#if ui.pts.length && drawKind && drawKind !== 'text'}
      {@const all = ui.hover ? [...ui.pts, ui.hover] : ui.pts}
      {@const flat = all.flat()}
      {#if drawKind === 'area' && all.length >= 3}
        <path d={layerPath(flat, true)} class="sk-draft-area tone-{siteMap.sketchTone}" />
      {/if}
      <path d={layerPath(flat, false)} class="sk-draft tone-{siteMap.sketchTone}" />
      {#each ui.pts as p, i (i)}
        {@const [x, y] = L(p[0], p[1])}
        <circle cx={x} cy={y} r={i === 0 && drawKind === 'area' && ui.pts.length >= 3 ? 6 : 3.5} class="sk-draft-pt tone-{siteMap.sketchTone}" class:close={i === 0 && drawKind === 'area' && ui.pts.length >= 3} />
      {/each}
    {/if}
  </g>
{:else}
  {#if showBar}
    <div class="sk-bar hk-float" role="toolbar" aria-label={t('Sketch')}>
      {#if drawKind || selSketch}
        <div class="tones" role="radiogroup" aria-label={t('Colour')}>
          {#each SKETCH_TONES as tone (tone)}
            <button type="button" class="tone tone-{tone}" role="radio" aria-checked={activeTone === tone} aria-label={TONE_LABEL[tone]()} title={TONE_LABEL[tone]()} onclick={() => pickTone(tone)}><i></i></button>
          {/each}
        </div>
        <span class="sep" aria-hidden="true"></span>
      {/if}
      <IconButton size="small" icon="undo" label={t('Undo')} description={MOD + '+Z'} placement="bottom" disabled={!siteMap.canUndo && !ui.pts.length} onclick={() => (ui.pts.length ? (ui.pts = ui.pts.slice(0, -1)) : siteMap.undoEdits())} />
      <IconButton size="small" icon="redo" label={t('Redo')} description={MOD + '+Shift+Z'} placement="bottom" disabled={!siteMap.canRedo || !!ui.pts.length} onclick={() => siteMap.redoEdits()} />
      {#if siteMap.selectedShape && !drawKind}
        <IconButton size="small" icon="trash" label={t('Remove selected element')} description={t('Delete key')} placement="bottom" onclick={() => {
          if (siteMap.selectedShape) siteMap.removeShape(siteMap.selectedShape);
          siteMap.selectedShape = null;
        }} />
      {/if}
      {#if (drawKind === 'line' || drawKind === 'area') && ui.pts.length}
        <Button size="small" variant="primary" icon="check" disabled={!canFinish(drawKind, ui.pts)} onclick={finishDraft}>{t('Finish')}</Button>
      {/if}
      {#if changed.length}
        <span class="sep" aria-hidden="true"></span>
        <Button size="small" variant="ghost" icon={changedOpen ? 'chevron-up' : 'chevron-down'} aria-expanded={changedOpen} aria-controls="sk-changed-list" onclick={() => (changedOpen = !changedOpen)}>{t('Changed suggestions ({n})', { n: changed.length })}</Button>
      {/if}
      {#if status}<span class="sk-status" aria-live="polite">{status}</span>{/if}
    </div>
    {#if changedOpen && changed.length}
      <div class="sk-changed hk-float" id="sk-changed-list" role="region" aria-label={t('Changed suggestions ({n})', { n: changed.length })}>
        <ul>
          {#each changed as c (c.id)}
            <li>
              <svg viewBox="0 0 22 14" aria-hidden="true">
                {#if c.kind === 'axis'}<path d="M1 7h20" class="g-axis" />{:else}<path d="M2 7h18" class="g-corridor" />{/if}
              </svg>
              <span class="c-name">{changedName(c)}<small>{c.hidden ? t('hidden') : t('moved')}</small></span>
              <IconButton size="small" icon={c.hidden ? 'eye' : 'undo'} label={c.hidden ? t('Show again') : t('Restore original course')} placement="left" onclick={() => restore(c.id)} />
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  {/if}

  {#if ui.text && textPos}
    <div class="sk-text-in hk-float" style:left="{textPos[0]}px" style:top="{textPos[1]}px">
      <input
        type="text"
        maxlength="120"
        bind:value={ui.text.value}
        placeholder={t('Note')}
        aria-label={t('Note text')}
        use:focusInput
        onkeydown={onTextKey}
        onblur={commitText}
      />
    </div>
  {/if}
{/if}

<style>
  /* Farben aus den Plan-Variablen von LocationMap (--m-accent, --c-grn, --m-ink …), die dort aus den Tokens kommen */
  .sk-capture {
    fill: transparent;
    pointer-events: all;
    cursor: crosshair;
  }
  .sk-hit {
    fill: none;
    stroke: transparent;
    stroke-width: 16;
    stroke-linecap: round;
    stroke-linejoin: round;
    pointer-events: stroke;
    cursor: pointer;
  }
  .sk-hit.fill {
    pointer-events: all;
    fill: transparent;
  }
  .sk-hit.body {
    cursor: move;
  }
  .sk-hit-box {
    fill: transparent;
    pointer-events: all;
    cursor: pointer;
  }
  .sk-hit-box.body {
    cursor: move;
    stroke: var(--m-accent);
    stroke-width: 1;
    stroke-dasharray: 3 3;
  }
  .sk-handle {
    fill: var(--m-halo);
    stroke: var(--m-accent);
    stroke-width: 2;
    cursor: grab;
  }
  .sk-handle:active {
    cursor: grabbing;
  }
  .sk-mid {
    fill: var(--m-accent);
    fill-opacity: 0.35;
    stroke: var(--m-halo);
    stroke-width: 1.5;
    cursor: copy;
  }
  .sk-ghost {
    fill: none;
    stroke: var(--m-accent);
    stroke-width: 2;
    stroke-dasharray: 5 4;
    stroke-linejoin: round;
    pointer-events: none;
  }
  .tone-accent {
    --t: var(--m-accent);
  }
  .tone-green {
    --t: var(--c-grn);
  }
  .tone-ink {
    --t: var(--m-ink);
  }
  .sk-draft {
    fill: none;
    stroke: var(--t);
    stroke-width: 2.4;
    stroke-dasharray: 6 4;
    stroke-linecap: round;
    stroke-linejoin: round;
    pointer-events: none;
  }
  .sk-draft-area {
    fill: var(--t);
    fill-opacity: 0.1;
    stroke: none;
    pointer-events: none;
  }
  .sk-draft-pt {
    fill: var(--m-halo);
    stroke: var(--t);
    stroke-width: 2;
    pointer-events: none;
  }
  .sk-draft-pt.close {
    fill: var(--t);
    fill-opacity: 0.25;
  }

  /* ---------- HTML über dem Plan ---------- */
  .sk-bar {
    position: absolute;
    left: 12px;
    top: 12px;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    max-width: calc(100% - 80px);
    flex-wrap: wrap;
  }
  .tones {
    display: flex;
    gap: 2px;
  }
  .tone {
    width: 26px;
    height: 26px;
    border-radius: var(--r-knopf);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color 160ms var(--kurve);
  }
  .tone:hover {
    background: var(--hover);
  }
  .tone i {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--t);
    box-shadow: 0 0 0 2px var(--ui-surface);
  }
  .tone[aria-checked='true'] i {
    box-shadow:
      0 0 0 2px var(--ui-surface),
      0 0 0 3.5px var(--t);
  }
  .tone:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 1px;
  }
  /* die Töne im HTML: dieselben Tokens wie im Plan */
  .sk-bar .tone-accent {
    --t: var(--v-500);
  }
  .sk-bar .tone-green {
    --t: var(--green-400);
  }
  .sk-bar .tone-ink {
    --t: var(--tinte);
  }
  /* Liste der geänderten Vorschläge unter der Werkzeugleiste */
  .sk-changed {
    position: absolute;
    left: 12px;
    top: 58px;
    z-index: 3;
    width: min(320px, calc(100% - 24px));
    max-height: min(320px, calc(100% - 80px));
    overflow: auto;
    padding: 4px;
  }
  .sk-changed ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .sk-changed li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 2px 2px 8px;
    border-radius: var(--radius-sm);
  }
  .sk-changed li:hover {
    background: var(--grey-50);
  }
  .sk-changed svg {
    width: 22px;
    height: 14px;
    flex: none;
  }
  .g-axis {
    stroke: var(--v-500);
    stroke-width: 3;
    stroke-linecap: round;
    fill: none;
  }
  .g-corridor {
    stroke: var(--green-500);
    stroke-width: 3;
    stroke-linecap: round;
    stroke-dasharray: 0.1 5;
    fill: none;
  }
  .c-name {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    font-size: var(--ui-fs-1);
    color: var(--tinte);
    line-height: 1.25;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .c-name small {
    color: var(--ui-text-3);
    font-size: var(--ui-fs-1);
  }
  .sep {
    width: 1px;
    height: 18px;
    background: var(--linie);
    margin: 0 4px;
  }
  .sk-status {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    padding: 0 6px 0 4px;
    line-height: 1.3;
  }
  .sk-text-in {
    position: absolute;
    z-index: 4;
    transform: translate(-4px, -70%);
    padding: 3px;
  }
  .sk-text-in input {
    width: 200px;
    height: 26px;
    padding: 0 8px;
    border: 1px solid var(--v-500);
    border-radius: var(--r-knopf);
    font: 600 12.5px/1 var(--font-family-sans);
    color: var(--tinte);
    background: var(--ui-surface);
    outline: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .tone {
      transition: none;
    }
  }
</style>
