<script lang="ts">
  // Rampe im UG-Grundriss ziehen (Nutzer 11.12.2026: „Mache die Rampe beweglich, sodass sie auch selber platziert werden kann im
  // Editor“). Griff in der Rampenmitte; beim Ziehen legt die Engine die Rampe an die nächste Garagenkante – nahe der Wand längs, weiter
  // innen quer (rampFollow), geprüft gegen die Treppenräume aus den Grundrissen. Loslassen übernimmt eine zulässige Lage (oncommit).
  // Koordinaten: Blatt = gebäudelokal über `rot`; Zeiger über `toPlan` → `unrot`; Rampe und Garage in Welt.
  import { PAL } from '../lib/palette.gen';
  import type { BuildingObject, ParkingObject, Point2, PlotraObject } from '../lib/types';
  import type { BasementGarage } from '../lib/workspace/basementPlan';
  import { localOf, worldOf } from '@plotra/engine/basement';
  import { followBentRamp, followRamp, nearestSnap, rampSiteOf, rampSnapsOf, type RampSite, type RampSnap } from '../lib/workspace/garageRamp';
  import { bendAngleToFrame, bendShape, garageFrame, mouthAisle, rampBentAt, rampBentProblem, rampMouthBent, RAMP_BEND_INNER_R } from '@plotra/engine/garage';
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
    // Formgriffe (Nutzer 13.12.2026: „die Rampenform sollte sich im Editor anpassen lassen“): Winkel am Bogenende, Radius in der Bogenmitte
    const bw = g.bend ? g.bend.map(([x, y]) => W({ x, y })) : null;
    const sh = bw ? bendShape(bw) : null;
    const n = g.bend ? g.bend.length / 2 : 0;
    const midOf = (k: number): [number, number] => { const a = bend![k]!, b = bend![bend!.length - 1 - k]!; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
    const handles = bend && sh ? { angle: midOf(n - 1), radius: midOf(sh.midIndex) } : null;
    return { id: g.id, ring, bend, c, local: [...g.ramp!, ...(g.bend ?? [])], shape: sh, handles };
  }));

  let shapeDrag = $state<{ id: string; pointer: number; kind: 'angle' | 'radius'; site: RampSite; shape: NonNullable<ReturnType<typeof bendShape>> } | null>(null);
  function beginShape(e: PointerEvent, id: string, kind: 'angle' | 'radius') {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const it = items.find((x) => x.id === id);
    const o = objects.find((x) => x.id === id) as ParkingObject | undefined;
    const site = o ? rampSiteOf(o, objects) : null;
    if (!it?.shape || !site) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    shapeDrag = { id, pointer: e.pointerId, kind, site, shape: it.shape };
    preview = null;
  }
  function moveShape(e: PointerEvent) {
    const sd = shapeDrag;
    if (!sd || e.pointerId !== sd.pointer) return;
    e.stopPropagation();
    const q = toPlan(e.clientX, e.clientY);
    if (!q) return;
    const w = W(unrot(q.x, q.y));
    const { p, u, width, turn, centre, arcStart: A } = sd.shape;
    let spec = { ...sd.shape.spec };
    const ut = { x: u.x * turn, y: u.y * turn }, nn = { x: -u.y, y: u.x };
    const dx = w.x - A.x, dy = w.y - A.y;
    if (sd.kind === 'angle') {
      // Winkel um den Bogenmittelpunkt, ab der Einfahrt gemessen, auf 15° gerastet
      const a0 = Math.atan2(A.y - centre.y, A.x - centre.x), a1 = Math.atan2(w.y - centre.y, w.x - centre.x);
      let da = ((a1 - a0) * 180) / Math.PI;
      // Drehsinn des Bogens: positiv in Fahrtrichtung
      const sgn = (ut.x * nn.y - ut.y * nn.x) > 0 ? -1 : 1;
      da = (((da * sgn) % 360) + 360) % 360;
      spec.angle = Math.max(30, Math.min(180, Math.round(da / 15) * 15));
    } else {
      // Radius aus dem Zeiger an der Bogenmitte (kleinste Quadrate), Innenradius ab 5 m auf 0,25 m gerastet
      const ph = ((spec.angle / 2) * Math.PI) / 180;
      const a = 1 - Math.cos(ph), b = Math.sin(ph);
      const rc = ((dx * ut.x + dy * ut.y) * a + (dx * nn.x + dy * nn.y) * b) / (a * a + b * b);
      spec.radius = Math.max(RAMP_BEND_INNER_R, Math.min(30, Math.round((rc - width / 2) * 4) / 4));
    }
    const r = rampBentAt(p, u, width, turn, spec);
    const pr = rampBentProblem(sd.site.outline, sd.site.cores, r, width);
    const label = pr === 'core' ? t('Ramp collides with a core') : pr ? t('Ramp leaves the garage') : `${formatNumber(spec.angle, 0)}° · R ${formatNumber(spec.radius, 2)} m`;
    preview = { ring: r.ramp.map(sheet), bendRing: r.bend.map(sheet), ramp: r.ramp, bend: r.bend, ok: !pr, label, at: [q.x, q.y] };
  }
  function endShape(e: PointerEvent) {
    const sd = shapeDrag;
    if (!sd || e.pointerId !== sd.pointer) return;
    e.stopPropagation();
    const p = preview;
    shapeDrag = null;
    preview = null;
    if (p?.ok && p.bend) oncommit(sd.id, p.ramp, p.bend);
  }

  // `snaps`: zulässige Lagen rund um die Garage (Nutzer 13.12.2026: „an anderen Stellen einrasten“) – beim Ziehen als feine Umrisse
  // sichtbar; liegt der Zeiger an einer unzulässigen Stelle, springt die Rampe an die nächste davon
  let drag = $state<{ id: string; pointer: number; site: RampSite; snaps: RampSnap[]; bent: boolean; spec?: { angle: number; radius: number } } | null>(null);
  let preview = $state<{ ring: [number, number][]; bendRing: [number, number][] | null; ramp: Point2[]; bend: Point2[] | null; ok: boolean; label: string; at: [number, number] } | null>(null);

  /**
   * Form umschalten: gerade → Bogen unten (Vorgabe, Nutzer 13.12.2026: die Längsrampe führt unten um die Ecke in die Fahrgasse) → Bogen
   * an der Einfahrt → gerade. Der Bogen unten behält Portal und Richtung der geraden Rampe und dreht von der Wand weg.
   */
  function toggleBend(e: MouseEvent, id: string) {
    e.stopPropagation();
    const it = items.find((x) => x.id === id);
    const o = objects.find((x) => x.id === id) as ParkingObject | undefined;
    const site = o ? rampSiteOf(o, objects) : null;
    if (!it || !site) return;
    const n = it.local.length;
    const cl = it.local.reduce((s0, q) => ({ x: s0.x + q[0] / n, y: s0.y + q[1] / n }), { x: 0, y: 0 });
    const p = W(cl);
    if (!it.bend) {
      const straight = it.local.slice(0, 4).map(([x, y]) => W({ x, y }));
      const m0 = { x: (straight[0]!.x + straight[1]!.x) / 2, y: (straight[0]!.y + straight[1]!.y) / 2 };
      const m1 = { x: (straight[2]!.x + straight[3]!.x) / 2, y: (straight[2]!.y + straight[3]!.y) / 2 };
      const L = Math.hypot(m1.x - m0.x, m1.y - m0.y) || 1;
      const d0 = { x: (m1.x - m0.x) / L, y: (m1.y - m0.y) / L };
      const frame = garageFrame(site.outline);
      // zulässige Drehrichtung mit Mündung in eine Fahrgasse (längs vor quer)
      const ok = ([1, -1] as const)
        .map((turn) => rampMouthBent(straight, turn, { angle: bendAngleToFrame(d0, turn, frame), radius: RAMP_BEND_INNER_R }))
        .filter((r) => !rampBentProblem(site.outline, site.cores, r, site.width))
        .sort((x, y) => mouthAisle(y.ramp, site.drives, site.props.aisleWidth ?? 6.5) - mouthAisle(x.ramp, site.drives, site.props.aisleWidth ?? 6.5));
      if (ok[0] && mouthAisle(ok[0].ramp, site.drives, site.props.aisleWidth ?? 6.5) > 0) return oncommit(id, ok[0].ramp, ok[0].bend);
      const fb = followBentRamp(site, p, { angle: 0, radius: RAMP_BEND_INNER_R, at: 'mouth' });
      if (fb && !fb.problem && fb.aisle) return oncommit(id, fb.ramp, fb.bend);
      if (ok[0]) return oncommit(id, ok[0].ramp, ok[0].bend);
      const fp = followBentRamp(site, p);
      if (fp && !fp.problem) oncommit(id, fp.ramp, fp.bend);
    } else if (it.shape?.spec.at === 'mouth') {
      const fp = followBentRamp(site, p);
      if (fp && !fp.problem) return oncommit(id, fp.ramp, fp.bend);
      const fr = followRamp(site, p);
      if (fr && !fr.problem) oncommit(id, fr.ramp, null);
    } else {
      const fr = followRamp(site, p);
      if (fr && !fr.problem) oncommit(id, fr.ramp, null);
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
    const it0 = items.find((x) => x.id === id);
    drag = { id, pointer: e.pointerId, site, snaps: it0?.bend ? [] : rampSnapsOf(site), bent: !!it0?.bend, spec: it0?.shape?.spec };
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
      const fb = followBentRamp(drag.site, W(loc), drag.spec);
      if (!fb) return;
      // Mündung ohne Fahrgasse davor: nur als Hinweis (die Aufstellung richtet sich nach dem Loslassen neu)
      const hint = !fb.problem && drag.site.drives.length && !fb.aisle ? ` – ${t('the mouth does not lead into an aisle')}` : '';
      preview = { ring: fb.ramp.map(sheet), bendRing: fb.bend.map(sheet), ramp: fb.ramp, bend: fb.bend, ok: !fb.problem, label: (why(fb.problem) ?? `${t('Curved ramp')} ${formatNumber(drag.spec?.angle ?? 90, 0)}°`) + hint, at: [q.x, q.y] };
      return;
    }
    const w = W(loc);
    const fr = followRamp(drag.site, w);
    if (!fr) return;
    const hint = (under: number, parallel: boolean) => (under > 0.02 && under < 0.9 ? t('Ramp partly under the building ({p} %)', { p: formatNumber(under * 100, 0) }) : parallel ? t('Ramp along the wall') : t('Ramp across the wall'));
    if (!fr.problem) {
      preview = { ring: fr.ramp.map(sheet), bendRing: null, bend: null, ramp: fr.ramp, ok: true, label: hint(fr.under, fr.parallel), at: [q.x, q.y] };
      return;
    }
    // unzulässig am Zeiger: an die nächste zulässige Lage einrasten
    const sn = nearestSnap(drag.snaps, w);
    if (sn) {
      preview = { ring: sn.ramp.map(sheet), bendRing: null, bend: null, ramp: sn.ramp, ok: true, label: t('Snapped: {hint}', { hint: hint(sn.under, sn.parallel) }), at: [q.x, q.y] };
      return;
    }
    const label = fr.problem === 'core' ? t('Ramp collides with a core') : fr.problem === 'street' ? t('The ramp must start at a street, not at a neighbouring plot') : t('Ramp leaves the garage');
    preview = { ring: fr.ramp.map(sheet), bendRing: null, bend: null, ramp: fr.ramp, ok: false, label, at: [q.x, q.y] };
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
  {#if drag}
    <!-- zulässige Lagen als feine Umrisse -->
    {#each drag.snaps as sn, i (i)}
      <path d={pathOf(sn.ramp.map(sheet))} fill="none" stroke={PAL.petrol100} stroke-opacity="0.35" stroke-width={px} stroke-dasharray={`${px * 4} ${px * 3}`} pointer-events="none" data-testid="ramp-snap" />
    {/each}
  {/if}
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
    <g class="ramp-toggle" role="button" tabindex="0" aria-label={!it.bend ? t('Curve the ramp at the bottom into the aisle') : it.shape?.spec.at === 'mouth' ? t('Curve the ramp at the entrance instead') : t('Make the ramp straight')} style:cursor="pointer" onclick={(e) => toggleBend(e, it.id)} onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && toggleBend(e as unknown as MouseEvent, it.id)} onpointerdown={(e) => e.stopPropagation()}>
      <title>{!it.bend ? t('Curve the ramp at the bottom into the aisle') : it.shape?.spec.at === 'mouth' ? t('Curve the ramp at the entrance instead') : t('Make the ramp straight')}</title>
      <circle cx={c[0] + px * 20} cy={c[1]} r={px * 7} fill={PAL.white} stroke={PAL.petrol100} stroke-width={px * 2} />
      {#if it.bend}
        <path d={`M${c[0] + px * 20} ${c[1] + px * 3.5}V${c[1] - px * 3.5}`} stroke={PAL.petrol100} stroke-width={px * 1.5} fill="none" />
      {:else}
        <path d={`M${c[0] + px * 17} ${c[1] + px * 3.5}V${c[1]}A${px * 3} ${px * 3} 0 0 1 ${c[0] + px * 20} ${c[1] - px * 3}H${c[0] + px * 23.5}`} stroke={PAL.petrol100} stroke-width={px * 1.5} fill="none" />
      {/if}
    </g>
    {#if it.handles}
      {#each [['angle', it.handles.angle], ['radius', it.handles.radius]] as const as [kind, at] (kind)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <rect
          x={at[0] - px * 5}
          y={at[1] - px * 5}
          width={px * 10}
          height={px * 10}
          rx={kind === 'radius' ? px * 5 : px * 1.5}
          fill={PAL.white}
          stroke={PAL.petrol100}
          stroke-width={px * 2}
          style:cursor={kind === 'angle' ? 'grab' : 'ew-resize'}
          data-testid={`ramp-${kind}`}
          onpointerdown={(e) => beginShape(e, it.id, kind)}
          onpointermove={moveShape}
          onpointerup={endShape}
          onpointercancel={endShape}
        ><title>{kind === 'angle' ? t('Drag to change the bend angle') : t('Drag to change the bend radius')} ({formatNumber(it.shape!.spec.angle, 0)}° · R {formatNumber(it.shape!.spec.radius, 2)} m)</title></rect>
      {/each}
    {/if}
  {/each}
</g>

<style>
  .ramp-hit:hover {
    stroke: var(--petrol-100, #2f6f73);
  }
</style>
