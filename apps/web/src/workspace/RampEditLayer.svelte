<script lang="ts">
  // Rampe im UG-Grundriss ziehen (Nutzer 11.12.2026: „Mache die Rampe beweglich, sodass sie auch selber platziert werden kann im
  // Editor“). Griff in der Rampenmitte; beim Ziehen legt die Engine die Rampe an die nächste Garagenkante – nahe der Wand längs, weiter
  // innen quer (rampFollow), geprüft gegen die Treppenräume aus den Grundrissen. Loslassen übernimmt eine zulässige Lage (oncommit).
  // Koordinaten: Blatt = gebäudelokal über `rot`; Zeiger über `toPlan` → `unrot`; Rampe und Garage in Welt.
  import { PAL } from '../lib/palette.gen';
  import type { BuildingObject, ParkingObject, Point2, PlotraObject } from '../lib/types';
  import type { BasementGarage } from '../lib/workspace/basementPlan';
  import { localOf, worldOf } from '@plotra/engine/basement';
  import { followBentRamp, followRamp, rampSiteOf, type RampSite } from '../lib/workspace/garageRamp';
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
    oncommit: (parkingId: string, ramp: Point2[], bend: Point2[] | null) => void;
  } = $props();

  const W = $derived(worldOf(building as never));
  const L = $derived(localOf(building as never));
  const sheet = (p: Point2): [number, number] => { const [x, y] = L(p); return rot(x, y); };
  const pathOf = (r: readonly [number, number][]) => r.map(([X, Y], i) => `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`).join(' ') + 'Z';
  const items = $derived(garages.filter((g) => g.ramp && g.ramp.length === 4).map((g) => {
    const ring = g.ramp!.map(([x, y]) => rot(x, y));
    const bend = g.bend ? g.bend.map(([x, y]) => rot(x, y)) : null;
    // Griff in der Mitte der ganzen Rampe (mit Bogen), Schalter gerade/gebogen daneben
    const all = [...ring, ...(bend ?? [])];
    const c = all.reduce((s0, q) => [s0[0] + q[0] / all.length, s0[1] + q[1] / all.length], [0, 0]) as [number, number];
    return { id: g.id, ring, bend, c, local: [...g.ramp!, ...(g.bend ?? [])] };
  }));

  let drag = $state<{ id: string; pointer: number; site: RampSite; bent: boolean } | null>(null);
  let preview = $state<{ ring: [number, number][]; bendRing: [number, number][] | null; ramp: Point2[]; bend: Point2[] | null; ok: boolean; label: string; at: [number, number] } | null>(null);

  /** gerade ↔ gebogen (Nutzer 13.12.2026): neue Lage an derselben Stelle, Drehrichtung wie die Engine sie am nächsten findet */
  function toggleBend(e: MouseEvent, id: string) {
    e.stopPropagation();
    const it = items.find((x) => x.id === id);
    const o = objects.find((x) => x.id === id) as ParkingObject | undefined;
    const site = o ? rampSiteOf(o, objects) : null;
    if (!it || !site) return;
    const n = it.local.length;
    const cl = it.local.reduce((s0, q) => ({ x: s0.x + q[0] / n, y: s0.y + q[1] / n }), { x: 0, y: 0 });
    const p = W(cl);
    if (it.bend) {
      const fr = followRamp(site, p);
      if (fr && !fr.problem) oncommit(id, fr.ramp, null);
    } else {
      const fr = followBentRamp(site, p);
      if (fr && !fr.problem) oncommit(id, fr.ramp, fr.bend);
    }
  }

  function begin(e: PointerEvent, id: string) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const o = objects.find((x) => x.id === id) as ParkingObject | undefined;
    const site = o ? rampSiteOf(o, objects) : null;
    if (!site) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag = { id, pointer: e.pointerId, site, bent: !!items.find((x) => x.id === id)?.bend };
    preview = null;
  }
  function moveTo(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointer) return;
    e.stopPropagation();
    const q = toPlan(e.clientX, e.clientY);
    if (!q) return;
    const loc = unrot(q.x, q.y);
    const why = (p: 'outside' | 'core' | 'street' | null) => (p === 'core' ? t('Ramp collides with a core') : p === 'street' ? t('The ramp must start at a street, not at a neighbouring plot') : p ? t('Ramp leaves the garage') : null);
    if (drag.bent) {
      const fb = followBentRamp(drag.site, W(loc));
      if (!fb) return;
      preview = { ring: fb.ramp.map(sheet), bendRing: fb.bend.map(sheet), ramp: fb.ramp, bend: fb.bend, ok: !fb.problem, label: why(fb.problem) ?? t('Curved ramp'), at: [q.x, q.y] };
      return;
    }
    const fr = followRamp(drag.site, W(loc));
    if (!fr) return;
    const label = why(fr.problem) ?? (fr.under > 0.02 && fr.under < 0.9 ? t('Ramp partly under the building ({p} %)', { p: formatNumber(fr.under * 100, 0) }) : fr.parallel ? t('Ramp along the wall') : t('Ramp across the wall'));
    preview = { ring: fr.ramp.map(sheet), bendRing: null, ramp: fr.ramp, bend: null, ok: !fr.problem, label, at: [q.x, q.y] };
  }
  function end(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.pointer) return;
    e.stopPropagation();
    const d = drag, p = preview;
    drag = null;
    preview = null;
    if (p?.ok) oncommit(d.id, p.ramp, p.bend);
  }
</script>

<g class="ramp-edit" role="group" aria-label={t('Move the garage ramp')}>
  {#if preview}
    <path d={pathOf(preview.ring)} fill={preview.ok ? PAL.petrol100 : PAL.orange500} fill-opacity="0.18" stroke={preview.ok ? PAL.petrol100 : PAL.orange500} stroke-width={px * 2} pointer-events="none" />
    {#if preview.bendRing}<path d={pathOf(preview.bendRing)} fill={preview.ok ? PAL.petrol100 : PAL.orange500} fill-opacity="0.18" stroke={preview.ok ? PAL.petrol100 : PAL.orange500} stroke-width={px * 2} pointer-events="none" />{/if}
    <g pointer-events="none">
      <rect x={preview.at[0] + px * 12} y={preview.at[1] - fs * 1.1} width={fs * (0.6 + preview.label.length * 0.4)} height={fs * 1.25} rx={fs * 0.25} fill={preview.ok ? PAL.graphite100 : PAL.orange500} fill-opacity="0.9" />
      <text x={preview.at[0] + px * 12 + fs * 0.25} y={preview.at[1] - fs * 0.2} font-size={fs * 0.7} fill={preview.ok ? PAL.white : PAL.graphite100}>{preview.label}</text>
    </g>
  {/if}
  {#each items as it (it.id)}
    {@const c = it.c}
    {#if it.bend}
      <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
      <path class="ramp-hit" d={pathOf(it.bend)} fill="transparent" stroke={drag?.id === it.id ? PAL.petrol100 : 'transparent'} stroke-width={px * 2} style:cursor="move" onpointerdown={(e) => begin(e, it.id)} onpointermove={moveTo} onpointerup={end} onpointercancel={end} onclick={(e) => e.stopPropagation()}><title>{t('Drag to move the garage ramp')}</title></path>
    {/if}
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
    <!-- gerade ↔ gebogen -->
    <g class="ramp-toggle" role="button" tabindex="0" aria-label={it.bend ? t('Make the ramp straight') : t('Make the ramp curved (90°)')} style:cursor="pointer" onclick={(e) => toggleBend(e, it.id)} onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && toggleBend(e as unknown as MouseEvent, it.id)} onpointerdown={(e) => e.stopPropagation()}>
      <title>{it.bend ? t('Make the ramp straight') : t('Make the ramp curved (90°)')}</title>
      <circle cx={c[0] + px * 20} cy={c[1]} r={px * 7} fill={PAL.white} stroke={PAL.petrol100} stroke-width={px * 2} />
      {#if it.bend}
        <path d={`M${c[0] + px * 20} ${c[1] + px * 3.5}V${c[1] - px * 3.5}`} stroke={PAL.petrol100} stroke-width={px * 1.5} fill="none" />
      {:else}
        <path d={`M${c[0] + px * 17} ${c[1] + px * 3.5}V${c[1]}A${px * 3} ${px * 3} 0 0 1 ${c[0] + px * 20} ${c[1] - px * 3}H${c[0] + px * 23.5}`} stroke={PAL.petrol100} stroke-width={px * 1.5} fill="none" />
      {/if}
    </g>
  {/each}
</g>

<style>
  .ramp-hit:hover {
    stroke: var(--petrol-100, #2f6f73);
  }
</style>
