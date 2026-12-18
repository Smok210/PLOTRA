<script lang="ts">
  // Nutzung der Zimmer- und Büromodule (Dok. 121 §18)
  const USE_DE: Record<string, string> = { apartments: 'Wohnen', hotel: 'Hotel', student: 'Wohnheim', office: 'Büro' };
  const MODULE_DE: Record<string, string> = {
    hotel: 'Zimmer', 'hotel-bf': 'Zimmer barrierefrei', 'hotel-suite': 'Suite', student: 'Zimmer', 'student-bf': 'Zimmer barrierefrei', 'student-double': 'Zweier-Apartment',
    'office-cell': 'Einzelbüro', 'office-double': 'Doppelbüro', 'office-meeting': 'Besprechung', 'office-middle': 'Mittelzone',
  };
  // Verwaltung · Wohnungsmuster aus Plänen (Dok. 131): Büros schlagen Muster vor, die sie aus bearbeiteten Grundrissen gespeichert
  // haben. Freigeben legt eine anonyme Kopie (PLOTRA-…) in die allgemeine Bibliothek – sie gilt dann für alle Büros, die sie nicht
  // abwählen; Ablehnen (mit Grund) lässt das Muster beim Büro; „Zurück ans Büro“ (mit Notiz) bittet um Überarbeitung. Ähnliche
  // Vorschläge mehrerer Büros stehen gebündelt (Dok. 131 §6.3), die Nutzung je Muster daneben (Stufe 5). Allgemeine Muster lassen
  // sich aus- und einschalten oder löschen.
  import Button from '../../components/ui/Button.svelte';
  import Badge from '../../components/ui/Badge.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import PatternPlan from '../../workspace/agent/PatternPlan.svelte';
  import { adminApi } from '../../lib/api/admin';
  import { notify } from '../../lib/stores/ui';
  import { usageText, type PlanPattern } from '../../lib/workspace/patternLibrary';
  import { t } from '../../lib/i18n/index.svelte';

  let queue = $state<PlanPattern[] | null>(null);
  let general = $state<PlanPattern[] | null>(null);
  let busy = $state<string | null>(null);
  /** Freigabe bzw. Ablehnung im Dialog: Name bzw. Grund */
  let dlg = $state<{ kind: 'release' | 'reject' | 'return' | 'merge'; p: PlanPattern; text: string } | null>(null);
  /** Fehler der letzten Zusammenführung (Gründe aus der Nachprüfung) */
  let mergeErrors = $state<string[]>([]);
  let dlgOpen = $state(false);
  let confirmDelete = $state<PlanPattern | null>(null);

  const err = (e: unknown) => notify.error(e instanceof Error ? e.message : String(e));
  async function load() {
    try {
      const [q, g] = await Promise.all([adminApi.patternQueue(), adminApi.generalPatterns()]);
      queue = q.patterns;
      general = g.patterns;
    } catch (e) {
      err(e);
    }
  }
  $effect(() => {
    void load();
  });
  // Dok. 131 §18: solange eine Wirkung berechnet wird, alle 20 s neu laden
  const anyRunning = $derived([...(queue ?? []), ...(general ?? [])].some((p) => p.impact?.status === 'running'));
  $effect(() => {
    if (!anyRunning) return;
    const h = setInterval(() => void load(), 20_000);
    return () => clearInterval(h);
  });
  async function impact(p: PlanPattern) {
    busy = p.id;
    try {
      const r = await adminApi.patternImpact(p.scope === 'general' ? '*' : (p.officeKey ?? ''), p.id);
      if (r.started) notify.success('Wirkung wird berechnet – drei Prüfgebäude mit und ohne das Muster, einige Minuten');
      await load();
    } catch (e) {
      err(e);
    } finally {
      busy = null;
    }
  }
  const fmtS = (x: number | null) => (x === null ? '–' : x.toFixed(3).replace('.', ','));

  const STRENGTH: Record<string, { label: string; tone: 'dark' | 'blue' | 'grey' }> = { kern: { label: 'Kern', tone: 'dark' }, ziel: { label: 'Ziel', tone: 'blue' }, ausweg: { label: 'Ausweg', tone: 'grey' } };
  const date = (s: string) => new Date(s).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

  function open(kind: 'release' | 'reject' | 'return' | 'merge', p: PlanPattern) {
    mergeErrors = [];
    dlg = { kind, p, text: kind === 'release' || kind === 'merge' ? p.label : '' };
    dlgOpen = true;
  }
  async function confirm() {
    if (!dlg) return;
    const { kind, p, text } = dlg;
    const office = p.officeKey ?? '';
    busy = p.id;
    try {
      if (kind === 'merge') {
        const items = [{ office: p.scope === 'general' ? '*' : (p.officeKey ?? ''), id: p.id }, ...(p.similar?.items ?? [])];
        try {
          const r = await adminApi.mergePatterns(items, text.trim() && text.trim() !== p.label ? text.trim() : undefined);
          notify.success(`Zusammengeführt als ${r.pattern?.id} – gilt jetzt für alle Büros`);
        } catch (e) {
          const b = (e as { body?: { errors?: string[] } }).body;
          if (b?.errors?.length) {
            mergeErrors = b.errors;
            return;
          }
          throw e;
        }
      } else if (kind === 'release') {
        const r = await adminApi.releasePattern(office, p.id, text.trim() && text.trim() !== p.label ? text.trim() : undefined);
        notify.success(`Freigegeben als ${r.pattern.id} – gilt jetzt für alle Büros`);
      } else if (kind === 'return') {
        await adminApi.returnPattern(office, p.id, text.trim());
        notify.success('Zurück ans Büro – es kann das Muster überarbeiten und erneut vorschlagen');
      } else {
        await adminApi.rejectPattern(office, p.id, text.trim() || undefined);
        notify.success('Abgelehnt – das Muster bleibt beim Büro');
      }
      dlgOpen = false;
      dlg = null;
      await load();
    } catch (e) {
      err(e);
    } finally {
      busy = null;
    }
  }
  async function setActive(p: PlanPattern, on: boolean) {
    busy = p.id;
    try {
      const r = await adminApi.setGeneralPattern(p.id, on ? 'active' : 'off');
      general = (general ?? []).map((x) => (x.id === p.id ? r.pattern : x));
    } catch (e) {
      err(e);
    } finally {
      busy = null;
    }
  }
  async function remove() {
    const p = confirmDelete;
    if (!p) return;
    busy = p.id;
    try {
      await adminApi.deleteGeneralPattern(p.id);
      notify.success('Gelöscht');
      confirmDelete = null;
      await load();
    } catch (e) {
      err(e);
    } finally {
      busy = null;
    }
  }
</script>

{#snippet card(p: PlanPattern, actions: import('svelte').Snippet)}
  <li class="card" data-testid="admin-pattern">
    <div class="plan">{#if p.preview}<PatternPlan preview={p.preview} label={p.label} />{:else}<span class="muted">ohne Vorschau</span>{/if}</div>
    <div class="info">
      <div class="head">
        <strong>{p.label}</strong>
        {#if p.kind === 'module'}<Badge tone="grey">{USE_DE[p.use ?? 'hotel']} · {MODULE_DE[p.unitType] ?? p.unitType}</Badge>{:else}<Badge tone="grey">{p.unitType.replace('Zi', ' Zi')}</Badge>{/if}
        {#if p.scope === 'general'}<Badge tone={p.status === 'active' ? 'green' : 'grey'}>{p.status === 'active' ? 'aktiv' : 'aus'}</Badge>{/if}
      </div>
      <p class="meta"><code>{p.id}</code> · {p.originOffice ?? p.officeKey ?? 'PLOTRA'} · {date(p.createdAt)}</p>
      {#if p.similar?.count}<p class="meta similar">Ähnlich: {p.similar.count} weitere{p.similar.count === 1 ? 'r' : ''} Vorschlag{p.similar.count === 1 ? '' : 'e'} · {p.similar.offices === 1 ? '1 Büro' : `${p.similar.offices} Büros`} mit diesem Muster</p>{/if}
      {#if usageText(p.usage, t)}<p class="meta">{usageText(p.usage, t)}</p>{/if}
      {#if p.rework?.length}
        <p class="meta warn">Wiederkehrende Nacharbeit: {p.rework.map((r) => r.text_de).join(' · ')}</p>
      {/if}
      {#if p.kind !== 'module'}
      <div class="impact" data-testid="pattern-impact">
        {#if p.impact?.status === 'running'}
          <p class="meta">Wirkung an den Prüfgebäuden wird berechnet …</p>
        {:else if p.impact?.status === 'done' && p.impact.result}
          {@const r = p.impact.result}
          <p class="meta" class:warn={(r.buildingsWorse ?? 0) > 0}>
            <strong class="lbl">Wirkung:</strong>
            {#if (r.buildingsWorse ?? 0) > 0}{r.buildingsWorse} von {r.buildings?.length ?? 0} Prüfgebäuden schlechter{:else}steht in {r.buildingsUsed ?? 0} von {r.buildings?.length ?? 0} Prüfgebäuden im besten Grundriss, keines schlechter{/if}
          </p>
          {#if r.buildings?.length}
            <ul class="bld">
              {#each r.buildings as b (b.label_de)}
                <li class:warn={b.worse}>{b.label_de}: {b.units} Wohnung{b.units === 1 ? '' : 'en'} aus dem Muster · Bewertung {fmtS(b.sBefore)} → {fmtS(b.sAfter)}</li>
              {/each}
            </ul>
          {/if}
        {:else if p.impact?.status === 'failed'}
          <p class="meta warn">Wirkung nicht berechnet: {p.impact.error}</p>
        {/if}
        {#if p.impact?.status !== 'running'}
          <Button size="small" variant="ghost" disabled={busy === p.id} onclick={() => impact(p)}>{p.impact ? 'Wirkung neu berechnen' : 'Wirkung berechnen'}</Button>
        {/if}
      </div>
      {/if}
      {#if p.check}
        <p class="meta">
          {p.check.reproduced ? `Rücktest bestanden (≤ ${Math.round((p.check.maxDevMm ?? 0) / 10)} cm)` : 'Rücktest nicht bestanden'} · Probefelder
          {p.check.probes.filter((x) => x.derived).length}/{p.check.probes.length}
        </p>
        {#if p.check.changes.length}
          <ul class="changes">
            {#each p.check.changes as c (c.no)}
              <li><span class="no">{c.no}</span> {c.text_de} {#if c.strength && STRENGTH[c.strength]}<Badge tone={STRENGTH[c.strength]!.tone}>{STRENGTH[c.strength]!.label}</Badge>{/if}</li>
            {/each}
          </ul>
        {/if}
      {/if}
      <div class="actions">{@render actions()}</div>
    </div>
  </li>
{/snippet}

<section>
  <h3>Zur Prüfung {#if queue}<span class="muted">{queue.length}</span>{/if}</h3>
  {#if !queue}<p class="muted">Lädt …</p>
  {:else if !queue.length}<p class="muted">Kein Muster wartet auf Prüfung.</p>
  {:else}
    <ul class="list">
      {#each queue as p (p.officeKey + p.id)}
        {#snippet qa()}
          <Button size="small" variant="primary" loading={busy === p.id} onclick={() => open('release', p)}>Für alle freigeben</Button>
          <Button size="small" variant="secondary" disabled={busy === p.id} onclick={() => open('return', p)}>Zurück ans Büro</Button>
          {#if p.similar?.items?.length && p.kind !== 'module'}<Button size="small" variant="secondary" disabled={busy === p.id} onclick={() => open('merge', p)}>Mit {p.similar.items.length} ähnlichen zusammenführen</Button>{/if}
          <Button size="small" variant="ghost" disabled={busy === p.id} onclick={() => open('reject', p)}>Ablehnen</Button>
        {/snippet}
        {@render card(p, qa)}
      {/each}
    </ul>
  {/if}
</section>

<section>
  <h3>Allgemeine Muster {#if general}<span class="muted">{general.length}</span>{/if}</h3>
  <p class="muted lead">Gelten für alle Büros, die sie nicht abwählen. Ausgeschaltete Muster nutzt der Generator nicht mehr.</p>
  {#if !general}<p class="muted">Lädt …</p>
  {:else if !general.length}<p class="muted">Noch keine allgemeinen Muster.</p>
  {:else}
    <ul class="list">
      {#each general as p (p.id)}
        {#snippet ga()}
          <Toggle checked={p.status === 'active'} label="Aktiv" disabled={busy === p.id} onchange={(v) => setActive(p, v)} />
          {#if p.similar?.items?.length && p.kind !== 'module'}<Button size="small" variant="secondary" disabled={busy === p.id} onclick={() => open('merge', p)}>Mit {p.similar.items.length} ähnlichen zusammenführen</Button>{/if}
          <Button size="small" variant="ghost" icon="trash" disabled={busy === p.id} onclick={() => (confirmDelete = p)}>Löschen</Button>
        {/snippet}
        {@render card(p, ga)}
      {/each}
    </ul>
  {/if}
</section>

{#if dlg}
  <Modal
    bind:open={dlgOpen}
    title={dlg.kind === 'release' ? 'Für alle freigeben' : dlg.kind === 'merge' ? 'Ähnliche Muster zusammenführen' : dlg.kind === 'return' ? 'Zurück ans Büro' : 'Muster ablehnen'}
    description={dlg.kind === 'merge'
      ? 'Die Muster haben denselben Aufbau, nur die Maße weichen ab. Das neue allgemeine Muster übernimmt Türen und Raumfolge von diesem Muster und umfasst die Spannen aller; es muss im Feld jeder Vorlage wieder entstehen. Vorschläge gelten danach als freigegeben, allgemeine Vorlagen werden ausgeschaltet.'
      : dlg.kind === 'release'
      ? 'Eine anonyme Kopie geht in die allgemeine Bibliothek und gilt sofort für alle Büros. Das Büro sieht, dass sein Vorschlag freigegeben wurde.'
      : dlg.kind === 'return'
        ? 'Das Büro sieht die Notiz an seinem Muster, kann es überarbeiten und erneut vorschlagen. Es gilt dort weiter, wenn es eingeschaltet ist.'
        : 'Das Muster bleibt beim Büro und gilt dort weiter, wenn es eingeschaltet ist.'}
    width="30rem"
  >
    {#if dlg.kind === 'release' || dlg.kind === 'merge'}
      <TextInput bind:value={dlg.text} label="Name in der Bibliothek" hint="10 bis 120 Zeichen; ohne Hinweis auf das Büro" />
      {#if mergeErrors.length}<ul class="changes warn">{#each mergeErrors as m (m)}<li>{m}</li>{/each}</ul>{/if}
    {:else if dlg.kind === 'return'}
      <TextInput bind:value={dlg.text} label="Notiz für das Büro" hint="Was soll das Büro ändern?" />
    {:else}
      <TextInput bind:value={dlg.text} label="Grund (für das Büro, freiwillig)" />
    {/if}
    {#snippet footer()}
      <Button onclick={() => (dlgOpen = false)}>Abbrechen</Button>
      <Button variant={dlg?.kind === 'release' || dlg?.kind === 'return' || dlg?.kind === 'merge' ? 'primary' : 'danger'} loading={!!busy} disabled={((dlg?.kind === 'release' || dlg?.kind === 'merge') && (dlg.text.trim().length < 10 || dlg.text.trim().length > 120)) || (dlg?.kind === 'return' && !dlg.text.trim())} onclick={confirm}>{dlg?.kind === 'release' ? 'Freigeben' : dlg?.kind === 'merge' ? 'Zusammenführen' : dlg?.kind === 'return' ? 'Zurückgeben' : 'Ablehnen'}</Button>
    {/snippet}
  </Modal>
{/if}

<Modal open={!!confirmDelete} title="Allgemeines Muster löschen" width="28rem" onclose={() => (confirmDelete = null)}>
  <p>„{confirmDelete?.label}“ wird für alle Büros entfernt. Das lässt sich nicht rückgängig machen; das Büro, von dem es stammt, behält sein eigenes Muster.</p>
  {#snippet footer()}
    <Button onclick={() => (confirmDelete = null)}>Abbrechen</Button>
    <Button variant="danger" loading={!!busy} onclick={remove}>Löschen</Button>
  {/snippet}
</Modal>

<style>
  section {
    display: grid;
    gap: 10px;
    margin-bottom: 28px;
  }
  h3 {
    margin: 0;
    font-size: var(--p-schrift-15, 15px);
    font-weight: var(--p-gewicht-betont);
  }
  .lead {
    margin: -4px 0 0;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 10px;
  }
  .card {
    display: grid;
    grid-template-columns: 14rem 1fr;
    gap: 16px;
    padding: 14px 16px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
  }
  .plan {
    align-self: start;
  }
  .info {
    display: grid;
    gap: 6px;
    align-content: start;
  }
  .head {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  strong {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
  }
  .meta,
  p {
    margin: 0;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  code {
    font: var(--p-schrift-12) var(--font-family-mono);
  }
  .changes {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 3px;
    font-size: var(--p-schrift-13);
  }
  .no {
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .actions {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 4px;
  }
  .muted {
    color: var(--tinte-2);
  }
  .impact {
    display: grid;
    gap: 3px;
    justify-items: start;
  }
  .lbl {
    font-size: inherit;
  }
  .bld {
    list-style: none;
    margin: 0;
    padding: 0;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .warn {
    color: var(--ui-warn-text);
  }
</style>
