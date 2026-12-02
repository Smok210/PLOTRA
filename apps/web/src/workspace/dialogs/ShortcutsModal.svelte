<script lang="ts">
  import Modal from '../../components/ui/Modal.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  // per Taste `?` geöffnet: ohne Einblendung (02.12.2026)
  // step (02.12.2026): die Gruppe des aktuellen Schritts steht zuerst; zwei Spalten statt drei Bildschirme lang
  let { open = $bindable(), instant = false, step }: { open: boolean; instant?: boolean; step?: string } = $props();
  const MOD = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const ALL = $derived<[string, [string, string][]][]>([
    [t('Workflow'), [['1–5', t('Choose a step; again: show or hide the panel')], ['6', t('AI assistant')], ['F', t('Hide hints, key figures and legends over the scene')]]],
    [t('Navigation'), [[t('Right mouse drag / {mod} + drag', { mod: MOD }), t('Orbit')], [t('Left or middle mouse drag'), t('Pan')], [t('Scroll'), t('Zoom to cursor')], ['← / → · ↑ / ↓', t('Rotate · Tilt')], ['Shift + ← ↑ → ↓', t('Pan')], ['+ / −', t('Zoom')], ['N · H', t('North up · Home view')], ['X', t('Exploded axonometry')]]],
    [t('Pedestrian view'), [[t('Click on the ground'), t('Stand there (eye level 1.7 m)')], [t('Drag'), t('Look around')], ['W A S D · ↑ ↓', t('Walk')], ['← / →', t('Turn')], ['Shift', t('Faster')], [t('Scroll'), t('Step')], ['Esc', t('End')]]],
    [t('General'), [[MOD + ' + S', t('Save scenario')], [MOD + ' + Z · ' + MOD + ' + Y / ' + MOD + ' + Shift + Z', t('Undo · Redo')], [MOD + ' + C · ' + MOD + ' + V', t('Copy · Paste selection')], [t('Esc · Del / ⌫'), t('Deselect · Delete selection')], ['?', t('Toggle this sheet')]]],
    [t('Tools'), [['B', t('Building tool')], ['Esc · ↵', t('Cancel tool · Reactivate last tool')], ['⌫', t('Remove last point')], ['← / ↑ / →', t('Building alignment left/center/right')], ['0–9', t('Type building width / height')], [t('Enter / Double-click'), t('Finish drawing')], ['P / L', t('Polygon / Line footprint')]]],
    [t('Selection'), [['M · R · Esc', t('Move · Rotate · Deselect')], ['0–9 · ↵', t('Type distance (move) or angle (rotate) · Confirm')], ['D', t('Measure distance')]]],
    // Schritt „Standort“: Analyseplan, Skizzen und Bearbeiten der vorgeschlagenen Achsen und Grünzüge
    [t('Location analysis plan'), [[t('Drag · Scroll'), t('Pan · Zoom')], ['← ↑ → ↓', t('Pan')], ['+ / − · 0', t('Zoom · Fit plan')], [t('Enter / Double-click'), t('Finish line or area')], ['⌫', t('Remove last point')], ['Shift', t('Snap direction to 15°')], ['Esc', t('End tool · Deselect')], [t('Del / ⌫'), t('Remove selected sketch or suggestion')], [MOD + ' + Z · ' + MOD + ' + Shift + Z', t('Undo · Redo')]]],
    [t('Floor plan editor'), [[t('Drag'), t('Move furniture, door or interior wall')], [MOD + ' + Z · ' + MOD + ' + Shift + Z', t('Undo · Redo')], ['R', t('Rotate furniture 90°')], [MOD + ' + D', t('Duplicate furniture')], [t('Del / ⌫'), t('Delete selection')], ['← ↑ → ↓ · Shift', t('Move wall by 62.5 mm · by 0.25 m')], ['← ↑ → ↓ · Shift', t('Move furniture, door or window by 5 cm · by 25 cm')], ['Esc', t('Deselect')]]]
  ]);
  /** Gruppe je Schritt (Index in ALL): Grundstück/Baukörper zeichnen, Standort hat den Analyseplan, Grundrisse den Editor */
  const FIRST: Record<string, number> = { site: 4, design: 4, location: 6, plans: 7, review: 1 };
  const GROUPS = $derived.by(() => {
    const i = step ? FIRST[step] : undefined;
    return i === undefined ? ALL : [ALL[i]!, ...ALL.filter((_, k) => k !== i)];
  });
  // Nur echte Tasten stehen als Taste (Geist Mono Variable, Haarlinie); Mausgesten und Wörter bleiben Text in Geist.
  const SEP = /^\s[+/·]\s$/;
  const NAMED = /^(Shift|Enter|Esc|Ctrl|Strg|Alt|Tab|Del|Entf|Supr|Suppr|Canc|Space)$/i;
  const isKey = (p: string) => NAMED.test(p) || ([...p].length === 1 && !/\p{Ll}/u.test(p)) || /^\d–\d$/.test(p);
  const parts = (k: string) => k.split(/(\s\+\s|\s\/\s|\s·\s|\s)/).filter((p) => p !== '');
</script>

<Modal bind:open {instant} title={t('Keyboard shortcuts')} width="56rem">
  <div class="keyboard-shortcuts-modal">
    {#each GROUPS as [title, rows] (title)}
      <section class="gruppe">
      <h6>{title}</h6>
      {#each rows as [k, a] (k + a)}
        <div class="shortcut-row">
          <span class="keys">
            {#each parts(k) as p, i (i)}
              {#if SEP.test(p)}<span class="sep">{p.trim()}</span>{:else if /^\s$/.test(p)}{' '}{:else if isKey(p)}<kbd>{p}</kbd>{:else}{p}{/if}
            {/each}
          </span>
          <span class="action">{a}</span>
        </div>
      {/each}
      </section>
    {/each}
  </div>
</Modal>

<style>
  /* Tasten als Kürzel-Marke (Salbei, Geist Mono Variable, Radius 4), Beschreibung Geist; Zeilen zwischen leisen Haarlinien */
  /* zwei Spalten, Gruppen bleiben ganz (02.12.2026) */
  .keyboard-shortcuts-modal {
    columns: 2;
    column-gap: var(--p-abstand-flaeche);
  }
  .gruppe {
    break-inside: avoid;
    padding-bottom: var(--p-abstand-block);
  }
  @media (max-width: 720px) {
    .keyboard-shortcuts-modal {
      columns: 1;
    }
  }
  h6 {
    margin: 0 0 4px;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .shortcut-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    font-size: var(--fs-ui);
    padding: 8px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .keys {
    color: var(--tinte-2);
  }
  .action {
    color: var(--tinte);
    text-align: right;
  }
  .sep {
    margin: 0 4px;
    color: var(--ui-text-3);
  }
  kbd {
    display: inline-block;
    min-width: 20px;
    padding: 1px 6px;
    border-radius: calc(var(--p-radius-bedien) / 2);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-klein) var(--font-family-mono);
    text-align: center;
    color: var(--tinte);
    background: var(--salbei);
  }
</style>
