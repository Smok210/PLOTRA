<script lang="ts">
  // Stellplatzbedarf nach Ortsrecht im Parken-Feld der generativen Zone: Regel am Standort (Satzung der Gemeinde, Landesrecht oder
  // eigener Schlüssel), Gebietszone, Minderungen und Anteil geförderter Wohnungen. Schreibt inputs.parkingDemand (Regel-Id und Wahl)
  // und inputs.garageLand; der Generator rechnet damit (packages/engine parkingDemand.ts). Die Vorschau rechnet mit dem Wohnungsmix.
  import { parkingDemand, chosenPct, type ParkingReduction, type ParkingRule } from '@plotra/engine/parkingDemand';
  import Select from '../../components/ui/Select.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import NumberStepper from '../../components/ui/NumberStepper.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { parkingSite, sampleUnits } from '../../lib/workspace/parkingSite.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { GenerateOnParcelInputs } from '../../lib/types';
  import { t } from '../../lib/i18n/index.svelte';

  let { inputs = $bindable(), locked = false }: { inputs: GenerateOnParcelInputs; locked?: boolean } = $props();
  const ws = getWorkspace();

  $effect(() => {
    void parkingSite.load(ws.projectId, ws.evaluationId || undefined);
  });
  const site = $derived(parkingSite.data);
  // das Land des Standorts für die Prüfung gegen die Garagenverordnung
  $effect(() => {
    if (site && !locked && (inputs.garageLand ?? null) !== (site.land ?? null)) inputs.garageLand = site.land ?? undefined;
  });

  const rules = $derived(site?.rules ?? []);
  const rule = $derived<ParkingRule | undefined>(rules.find((r) => r.id === inputs.parkingDemand?.ruleId));
  const choices = $derived(inputs.parkingDemand?.choices ?? {});
  const local = $derived(rules.find((r) => r.scope !== 'model'));
  const sample = $derived(sampleUnits(inputs.targetUnitDistribution.targetDistribution, ws.unitAreaSpans));
  const demand = $derived(rule ? parkingDemand(sample, rule, choices) : null);
  // der Schlüssel der Regel bleibt als Zielwert der Variante sichtbar (Kennzahlen, Bericht)
  $effect(() => {
    if (!demand || locked || !demand.units) return;
    const r = Math.round((demand.required / demand.units) * 100) / 100;
    if (Math.abs(r - inputs.targetParkingRatio) > 0.004) inputs.targetParkingRatio = r;
  });

  function pick(id: string) {
    if (!id) {
      inputs.parkingDemand = undefined;
      inputs.parkingOwnRatio = true;
      return;
    }
    inputs.parkingOwnRatio = undefined;
    // beim Wählen der Regel den Vorschlag aus dem Standort übernehmen (erfüllte Zone, Minderungen mit Anspruch); die ÖPNV-Erschließung
    // wird nach den Haltestellen am Standort voreingestellt, auch wo sie im Ermessen der Behörde liegt (Nutzer 27.11.2026)
    const base = { ...(site?.suggestions[id]?.choices ?? {}) };
    const r = rules.find((x) => x.id === id);
    const met = site?.suggestions[id]?.met ?? {};
    const transit = (r?.reductions ?? []).filter((x) => x.kind === 'publicTransport' && met[x.id]).sort((a, b) => topPct(b) - topPct(a))[0];
    if (transit && !(r?.reductions ?? []).some((x) => x.kind === 'publicTransport' && base.reductions?.[x.id])) base.reductions = { ...(base.reductions ?? {}), [transit.id]: true };
    inputs.parkingDemand = { ruleId: id, choices: base };
  }
  // Voreinstellung (Nutzer 27.11.2026): die örtlichste Regel des Standorts (Satzung der Gemeinde vor Landesrecht vor Planungswert), solange
  // der Nutzer nicht selbst gewählt hat
  $effect(() => {
    if (locked || inputs.parkingDemand || inputs.parkingOwnRatio || !rules.length) return;
    pick(rules[0]!.id);
  });
  function setChoices(patch: Partial<NonNullable<NonNullable<GenerateOnParcelInputs['parkingDemand']>['choices']>>) {
    if (!inputs.parkingDemand) return;
    inputs.parkingDemand = { ...inputs.parkingDemand, choices: { ...choices, ...patch } };
  }
  function setReduction(r: ParkingReduction, v: boolean | number) {
    const next = { ...(choices.reductions ?? {}) };
    if (v === false) delete next[r.id];
    else next[r.id] = v;
    setChoices({ reductions: next });
  }

  // Anzeige: Stufen einer Minderung (gleiche Gruppe, z. B. ÖPNV nach Entfernung) als eine Zeile mit Auswahl der Stufe
  interface Item {
    key: string;
    title: string;
    members: ParkingReduction[];
    /** gewählte Stufe, sonst die am Standort erfüllte, sonst die kleinste */
    current: ParkingReduction;
    on: boolean;
    /** beste am Standort erfüllte Stufe */
    met: ParkingReduction | null;
    maxPct: number;
  }
  const isOn = (r: ParkingReduction) => choices.reductions?.[r.id] !== undefined && choices.reductions?.[r.id] !== false;
  const topPct = (r: ParkingReduction) => r.pct ?? r.pctRange?.[1] ?? 0;
  const items = $derived.by<Item[]>(() => {
    if (!rule) return [];
    const met = site?.suggestions[rule.id]?.met ?? {};
    const groups = new Map<string, ParkingReduction[]>();
    for (const r of rule.reductions) {
      const k = r.group ? `g:${r.group}` : r.id;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    return [...groups].map(([key, members]) => {
      const byPct = [...members].sort((a, b) => topPct(b) - topPct(a));
      const chosen = byPct.find(isOn);
      const best = byPct.find((m) => met[m.id]) ?? null;
      const kind = members[0]!.kind;
      return {
        key,
        title: kind === 'publicTransport' ? t('Public transport access') : members[0]!.label,
        members,
        current: chosen ?? best ?? byPct[byPct.length - 1]!,
        on: !!chosen,
        met: best,
        maxPct: topPct(byPct[0]!)
      };
    });
  });
  function toggle(it: Item, v: boolean) {
    const next = { ...(choices.reductions ?? {}) };
    for (const m of it.members) delete next[m.id];
    if (v) next[it.current.id] = true;
    setChoices({ reductions: next });
  }
  function chooseMember(it: Item, id: string) {
    const next = { ...(choices.reductions ?? {}) };
    for (const m of it.members) delete next[m.id];
    next[id] = true;
    setChoices({ reductions: next });
  }

  const ruleLabel = (r: ParkingRule) => (r.scope === 'model' ? t('Planning value (1 per unit)') : r.scope === 'state' ? `${r.name} – ${t('state law')}` : `${r.name} – ${t('municipal statute')}`);
  const pctText = (r: ParkingReduction) => (r.pctRange ? `${formatNumber(r.pctRange[0], 0)}–${formatNumber(r.pctRange[1], 0)} %` : r.pct !== undefined ? `${formatNumber(r.pct, 0)} %` : '');
  const metText = (key: string) => {
    const m = rule ? site?.suggestions[rule.id]?.met[key] : undefined;
    return m ? t('Met at the site: {stop}, {m} m', { stop: m.name ?? t('stop'), m: m.distM }) : '';
  };
</script>

<div class="pd">
  {#if parkingSite.loading}
    <p class="hint">{t('Looking up the parking rule of the location…')}</p>
  {:else if rules.length}
    <Select
      size="small"
      label={t('Parking demand by')}
      stretch
      value={rule?.id ?? ''}
      options={[...rules.map((r) => ({ value: r.id, label: ruleLabel(r) })), { value: '', label: t('Own ratio') }]}
      disabled={locked}
      onchange={(v) => pick(String(v ?? ''))}
    />
    {#if !rule && local && !local.obligation}
      <p class="hint">{local.name}: {local.note ?? t('No obligation to build car parking for dwellings here; the figure is a planning value.')}</p>
    {:else if !rule && local}
      <div class="offer">
        <span>{t('At this location: {name}', { name: local.source.title })}</span>
        <Button size="small" variant="secondary" disabled={locked} onclick={() => pick(local.id)}>{t('Apply')}</Button>
      </div>
    {/if}
  {/if}

  {#if rule && demand}
    <p class="src">
      {#if rule.source.url}<a href={rule.source.url} target="_blank" rel="noreferrer">{rule.source.title}</a>{:else}{rule.source.title}{/if}{#if rule.source.date}, {rule.source.date}{/if}
      {#if !rule.verified}<span class="tag">{t('not checked against the legal text')}</span>{/if}
    </p>
    {#if !rule.obligation && rule.scope !== 'model'}<p class="hint">{t('No obligation to build car parking for dwellings here; the figure is a planning value.')}</p>{/if}

    {#if rule.zones?.length}
      <Select
        size="small"
        label={t('Zone of the statute')}
        stretch
        value={choices.zone ?? ''}
        options={[{ value: '', label: t('No zone (full figure)') }, ...rule.zones.map((z) => ({ value: z.id, label: `${z.label} (${formatNumber(z.factor * 100, 0)} %)` }))]}
        disabled={locked}
        onchange={(v) => setChoices({ zone: v ? String(v) : undefined })}
      />
    {/if}

    {#if rule.subsidized}
      <Slider label={t('Subsidised dwellings')} unit="%" value={Math.round((choices.subsidizedShare ?? 0) * 100)} min={0} max={100} step={5} decimals={0} disabled={locked} onchange={(v) => setChoices({ subsidizedShare: v / 100 })} />
    {/if}

    {#if items.length}
      <div class="reds">
        <span class="lbl">{t('Reductions')}</span>
        {#each items as it (it.key)}
          {@const r = it.current}
          {@const tip = { text: r.label, description: `${r.condition}${r.ref ? ` (${r.ref})` : ''}${r.byRight ? '' : ` – ${t('at the authority’s discretion')}`}${it.met ? ` · ${metText(it.met.id)}` : ''}` }}
          <div class="red">
            {#if r.replaces !== undefined}
              <div class="count">
                <span use:tooltip={tip}>{r.label} <small>· {t('1 replaces {n}', { n: formatNumber(r.replaces, 0) })}</small></span>
                <NumberStepper value={typeof choices.reductions?.[r.id] === 'number' ? (choices.reductions[r.id] as number) : 0} min={0} max={r.maxCount ?? 50} size="sm" label={r.label} onchange={(v) => setReduction(r, v > 0 ? v : false)} />
              </div>
            {:else}
              <Checkbox checked={it.on} disabled={locked} onchange={(v) => toggle(it, v)}>
                <span use:tooltip={tip}>{it.members.length > 1 && !it.on ? it.title : r.label} <small>· {it.members.length > 1 && !it.on ? t('up to {p} %', { p: formatNumber(it.maxPct, 0) }) : pctText(r)}{r.byRight ? '' : ` · ${t('discretionary')}`}</small></span>
              </Checkbox>
              {#if it.on && it.members.length > 1}
                <Select ariaLabel={it.title} stretch size="small" value={r.id} options={it.members.map((m) => ({ value: m.id, label: `${m.label} · ${pctText(m)}` }))} disabled={locked} onchange={(v) => chooseMember(it, String(v))} />
              {/if}
              {#if it.on && r.pctRange}
                <Slider value={chosenPct(r, choices.reductions?.[r.id])} unit="%" min={r.pctRange[0]} max={r.pctRange[1]} step={1} decimals={0} disabled={locked} onchange={(v) => setReduction(r, v)} />
              {/if}
            {/if}
          </div>
        {/each}
      </div>
    {/if}

    <div class="sum" role="status">
      <strong>{formatNumber(demand.units ? demand.required / demand.units : 0, 2)} {t('spots/unit')}</strong>
      <span>
        {t('{n} spots per {u} dwellings of the unit mix', { n: demand.required, u: demand.units })}{#if demand.reductionPct > 0.5}, {t('{p} % below the base figure', { p: formatNumber(demand.reductionPct, 0) })}{/if}
      </span>
      {#if demand.capped}<span class="hint">{t('The maximum reduction of the rule applies ({p} %).', { p: formatNumber(rule.maxReductionPct ?? 0, 0) })}</span>{/if}
      {#if demand.maxSpots !== undefined}<span class="hint">{t('At most {n} spots may be built in this zone.', { n: demand.maxSpots })}</span>{/if}
      {#if demand.carSharingSpots}<span class="hint">{t('Plus {n} car-sharing spots', { n: demand.carSharingSpots })}</span>{/if}
      {#if demand.bikes}<span class="hint">{t('Bicycle parking by the rule: {n}', { n: demand.bikes })}</span>{/if}
    </div>
  {/if}
</div>

<style>
  .pd {
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-zeile); /* 02.12.2026: unter Disclosure-Inhalt 16 */
  }
  .hint,
  .src {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
    margin: 0;
  }
  .src a {
    color: inherit;
    text-decoration: underline;
  }
  .red small {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .tag {
    display: inline-block;
    align-self: flex-start;
    margin-left: 4px;
    padding: 1px 6px;
    border: 1px solid var(--linie, currentColor);
    border-radius: var(--r-marke);
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
    white-space: nowrap;
  }
  .offer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--ui-fs-1);
    color: var(--tinte);
  }
  .reds {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .lbl {
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  .red {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--fs-ui);
  }
  .count {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .sum {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-top: 8px;
    border-top: 1px solid var(--linie, color-mix(in srgb, var(--graphite-100) 12%, transparent));
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .sum strong {
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
</style>
