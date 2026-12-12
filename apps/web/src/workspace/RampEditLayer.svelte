<script lang="ts">
  // Rampe im UG-Grundriss ziehen (Nutzer 11.12.2026: „Mache die Rampe beweglich, sodass sie auch selber platziert werden kann im
  // Editor“). Griff in der Rampenmitte; beim Ziehen legt die Engine die Rampe an die nächste Garagenkante – nahe der Wand längs, weiter
  // innen quer (rampFollow), geprüft gegen die Treppenräume aus den Grundrissen. Loslassen übernimmt eine zulässige Lage (oncommit).
  // Koordinaten: Blatt = gebäudelokal über `rot`; Zeiger über `toPlan` → `unrot`; Rampe und Garage in Welt.
  import { PAL } from '../lib/palette.gen';
  import type { BuildingObject, ParkingObject, Point2, PlotraObject } from '../lib/types';
  import type { BasementGarage } from '../lib/workspace/basementPlan';
  import { localOf, worldOf } from '@plotra/engine/basement';
  import { followRamp, nearestSnap, rampSiteOf, rampSnapsOf, type RampSite, type RampSnap } from '../lib/workspace/garageRamp';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  let {
    building,
    objects,
    garages,
    rot,
    unrot,
    toPlan,
    px,
    fs,
    oncommit
  }: {
    building: BuildingObject;
    objects: readonly PlotraObject[];
    garages: readonly BasementGarage[];
    rot: (x: number, y: number) => [number, number];
    unrot: (X: number, Y: number) => Point2;
    toPlan: (clientX: number, clientY: number) => Point2 | null;
    px: number;
    fs: number;
    oncommit: (parkingId: string, ramp: Point2[]) => void;
  } = $props();

  const W = $derived(worldOf(building as never));
  const L = $derived(localOf(building as never));
  const sheet = (p: Point2): [number, number] => { const [x, y] = L(p); return rot(x, y); };
  const pathOf = (r: readonly [number, number][]) => r.map(([X, Y], i) => `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`).join(' ') + 'Z';
  const items = $derived(garages.filter((g) => g.ramp && g.ramp.length === 4).map((g) => ({ id: g.id, ring: g.ramp!.map(([x, y]) => rot(x, y)) })));

  // `snaps`: zulässige Lagen rund um die Garage (Nutzer 13.12.2026: „an anderen Stellen einrasten“) – beim Ziehen als feine Umrisse
  // sichtbar; liegt der Zeiger an einer unzulässigen Stelle, springt die Rampe an die nächste davon
  let drag = $state<{ id: string; pointer: number; site: RampSite; snaps: RampSnap[] } | null>(null);
  let preview = $state<{ ring: [number, number][]; ramp: Point2[]; ok: boolean; label: string; at: [number, number] } | null>(null);

  function begin(e: PointerEvent, id: string) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const o = objects.find((x) => x.id === id) as ParkingObject | undefined;
    const site = o ? rampSiteOf(o, objects) : null;
    if (!site) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag = { id, pointer: e.pointerId, site, snaps: rampSnapsOf(site) };
    preview = null;
  }
  function moveTo(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointer) return;
    e.stopPropagation();
    const q = toPlan(e.clientX, e.clientY);
    if (!q) return;
    const loc = unrot(q.x, q.y);
    const w = W(loc);
    const fr = followRamp(drag.site, w);
    if (!fr) return;
    const hint = (under: number, parallel: boolean) => (under > 0.02 && under < 0.9 ? t('Ramp partly under the building ({p} %)', { p: formatNumber(under * 100, 0) }) : parallel ? t('Ramp along the wall') : t('Ramp across the wall'));
    if (!fr.problem) {
      preview = { ring: fr.ramp.map(sheet), ramp: fr.ramp, ok: true, label: hint(fr.under, fr.parallel), at: [q.x, q.y] };
      return;
    }
    // unzulässig am Zeiger: an die nächste zulässige Lage einrasten
    const sn = nearestSnap(drag.snaps, w);
    if (sn) {
      preview = { ring: sn.ramp.map(sheet), ramp: sn.ramp, ok: true, label: t('Snapped: {hint}', { hint: hint(sn.under, sn.parallel) }), at: [q.x, q.y] };
      return;
    }
    const label = fr.problem === 'core' ? t('Ramp collides with a core') : fr.problem === 'street' ? t('The ramp must start at a street, not at a neighbouring plot') : t('Ramp leaves the garage');
    preview = { ring: fr.ramp.map(sheet), ramp: fr.ramp, ok: false, label, at: [q.x, q.y] };
  }
  function end(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointer) return;
    e.stopPropagation();
    const d = drag, p = preview;
    drag = null;
    preview = null;
    if (p?.ok) oncommit(d.id, p.ramp);
  }
</script>

<g class="ramp-edit" role="group" aria-label={t('Move the garage ramp')}>
  {#if drag}
    <!-- zulässige Lagen als feine Umrisse -->
    {#each drag.snaps as sn, i (i)}
      <path d={pathOf(sn.ramp.map(sheet))} fill="none" stroke={PAL.petrol100} stroke-opacity="0.35" stroke-width={px} stroke-dasharray={`${px * 4} ${px * 3}`} pointer-events="none" data-testid="ramp-snap" />
    {/each}
  {/if}
  {#if preview}
    <path d={pathOf(preview.ring)} fill={preview.ok ? PAL.petrol100 : PAL.orange500} fill-opacity="0.18" stroke={preview.ok ? PAL.petrol100 : PAL.orange500} stroke-width={px * 2} pointer-events="none" />
    <g pointer-events="none">
      <rect x={preview.at[0] + px * 12} y={preview.at[1] - fs * 1.1} width={fs * (0.6 + preview.label.length * 0.4)} height={fs * 1.25} rx={fs * 0.25} fill={preview.ok ? PAL.graphite100 : PAL.orange500} fill-opacity="0.9" />
      <text x={preview.at[0] + px * 12 + fs * 0.25} y={preview.at[1] - fs * 0.2} font-size={fs * 0.7} fill={preview.ok ? PAL.white : PAL.graphite100}>{preview.label}</text>
    </g>
  {/if}
  {#each items as it (it.id)}
    {@const c = it.ring.reduce((s, q) => [s[0] + q[0] / 4, s[1] + q[1] / 4], [0, 0])}
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <path
      class="ramp-hit"
      d={pathOf(it.ring)}
      fill="transparent"
      stroke={drag?.id === it.id ? PAL.petrol100 : 'transparent'}
      stroke-width={px * 2}
      style:cursor="move"
      data-testid="ramp-drag"
      onpointerdown={(e) => begin(e, it.id)}
      onpointermove={moveTo}
      onpointerup={end}
      onpointercancel={end}
      onclick={(e) => e.stopPropagation()}
    ><title>{t('Drag to move the garage ramp')}</title></path>
    <circle cx={c[0]} cy={c[1]} r={px * 7} fill={PAL.white} stroke={PAL.petrol100} stroke-width={px * 2} pointer-events="none" />
    <path d={`M${c[0] - px * 3.5} ${c[1]}H${c[0] + px * 3.5}M${c[0]} ${c[1] - px * 3.5}V${c[1] + px * 3.5}`} stroke={PAL.petrol100} stroke-width={px * 1.5} pointer-events="none" />
  {/each}
</g>

<style>
  .ramp-hit:hover {
    stroke: var(--petrol-100, #2f6f73);
  }
</style>
