<script lang="ts">
  import { PAL } from '../lib/palette.gen';
  // Plan-Blatt eines Untergeschosses im Schritt „Grundrisse“ (Nutzer 20.11.2026). Nur Anzeige: vereinfachter, regelbasierter
  // UG-Plan aus lib/workspace/basementPlan.ts – Kerne aus den Obergeschossen, Tiefgarage aus der Engine, Keller/Technik/Fahrrad.
  // Gleiche Blattsprache wie PlanSheet (Umriss weiß mit dunkler Kontur, Kerne schraffiert, Nordpfeil, Maßstab), ohne Editor.
  // Überarbeitung (Nutzer 02.12.2026): Kerne wie in den Obergeschossen – vor dem Generieren schraffiert, danach der Treppenraum aus
  // dem Grundriss; Restflächen und die Zufahrt vor der Rampe bleiben weiß wie die Fahrgassen; Nebenräume, Schleusen und Flure als
  // einfache Flächen, nach dem Generieren mit Wänden (Kellerräume: Wand ringsum, die Abteile nur mit Linien getrennt); Rampe mit
  // Steigungskeil (Spitze bergauf) und Höhenkoten statt Pfeil, Zufahrt an der Außenwand.
  import Icon from '../components/ui/Icon.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { objectLabel } from '../lib/workspace/factory';
  import { plan } from '../lib/workspace/planState.svelte';
  import { effectivePlans } from '../lib/workspace/effectivePlans.svelte';
  import { basementOverview, basementPlan, type BasementRoom } from '../lib/workspace/basementPlan';
  import { garageColumns } from '../lib/workspace/groundFloorOf';
  import { floorName } from '../lib/workspace/floorName';
  import { hasPlanDivision, pointInRing, ringArea, type Ring } from '../lib/workspace/floorPlan';
  import polygonClipping from 'polygon-clipping';
  import { CELLAR_SPOT_SHARE, centroidOf } from '@plotra/engine/basement';
  import { sheetAngle } from '../lib/workspace/planOrientation';
  import { overviewFrameRings, sheetFrame } from '../lib/workspace/sheetFrame';
  import { floorPlanEntries, floorPlanEnv } from '../lib/export/dxfPlan';
  import { makeZip } from '../lib/export/zip';
  import { downloadBlob, safeName } from '../lib/scene/exporters';
  import { formatNumber } from '../lib/util/math';
  import { rotationToRad } from '../lib/util/geo';
  import { GARAGE_LEVEL_HEIGHT, RAMP_SLOPE } from '@plotra/engine/garage';
  import { rampLaneMarks } from '../lib/workspace/rampCover';
  import type { BuildingObject } from '../lib/types';
  import { t } from '../lib/i18n/index.svelte';
  import { PanZoom } from '../lib/workspace/panZoom.svelte';
  import { untrack } from 'svelte';
  import SheetViewControls from './SheetViewControls.svelte';
  import { outerWallInner, outerWallThickness, OUTER_WALL_M } from '../lib/workspace/outerWall';

  const ws = getWorkspace();
  const building = $derived(ws.objects.find((o) => o.id === plan.buildingId && o.type === 'building') as BuildingObject | undefined);
  // Übersicht aller Häuser (kein Haus gewählt): alle UG in Weltlage, genordet – wie die Übersicht der Obergeschosse (PlanSheet)
  const allBuildings = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed'));
  const overview = $derived(!building && allBuildings.length > 1);
  const bp = $derived(building ? basementPlan(building, ws.objects, effectivePlans(building), (o) => effectivePlans(o)) : null);
  const lv = $derived(overview ? basementOverview(allBuildings, ws.objects, -plan.floor, (b) => effectivePlans(b)) : (bp?.levels.find((l) => l.level === -plan.floor) ?? null));
  const wallT = $derived(building ? outerWallThickness(effectivePlans(building)) : OUTER_WALL_M);
  const wallInner = $derived(lv ? outerWallInner(lv.outline, wallT) : []);

  // derselbe Rahmen wie die Geschosspläne (sheetFrame.ts): Ausrichtung und Ausschnitt gleich, das Gebäude bleibt an seiner Stelle
  const frame = $derived(building ? sheetFrame(building, ws.objects) : null);
  const ang = $derived(building && lv ? sheetAngle(frame?.angleRing ?? lv.above[0], building.transformation.rotation) : 0);
  const rot = (x: number, y: number): [number, number] => {
    if (overview) return [x, -y];
    const c = Math.cos(-ang), s = Math.sin(-ang);
    return [x * c - y * s, -(x * s + y * c)];
  };
  const d = (r: Ring) => r.map(([x, y], i) => { const [X, Y] = rot(x, y); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + 'Z';
  const rp = (rings: Ring[]) => rings.map(d).join(' ');
  const centroid = (r: Ring): [number, number] => {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i];
      const [x1, y1] = r[(i + 1) % r.length];
      const f = x0 * y1 - x1 * y0;
      a += f;
      cx += (x0 + x1) * f;
      cy += (y0 + y1) * f;
    }
    return a ? rot(cx / (3 * a), cy / (3 * a)) : rot(r[0][0], r[0][1]);
  };
  const span = (r: Ring): [number, number] => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of r) {
      const [X, Y] = rot(x, y);
      minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
    }
    return [maxX - minX, maxY - minY];
  };
  const box = $derived.by(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    // Übersicht: derselbe Ausschnitt wie die Geschosse darüber (sheetFrame.ts overviewFrameRings, Nutzer 09.12.2026)
    const frameHouses = ws.objects.filter((o): o is BuildingObject => o.type === 'building' && hasPlanDivision(o as BuildingObject));
    const ov = overview ? overviewFrameRings(frameHouses, ws.objects) : [];
    for (const r of lv ? (overview ? (ov.length ? ov : [...lv.outline, ...lv.above]) : frame?.rings.length ? frame.rings : [...lv.outline, ...lv.above]) : [])
      for (const [x, y] of r) {
        const [X, Y] = rot(x, y);
        minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
      }
    return { minX, minY, maxX, maxY };
  });
  const base = $derived.by(() => {
    if (!lv || !Number.isFinite(box.minX)) return { x: 0, y: 0, w: 10, h: 10 };
    const pad = Math.max(box.maxX - box.minX, box.maxY - box.minY) * 0.05 + 1.5;
    return { x: box.minX - pad, y: box.minY - pad, w: box.maxX - box.minX + 2 * pad, h: box.maxY - box.minY + 2 * pad + 3 };
  });
  // Zoomen und Verschieben wie im Regelgeschoss (Nutzer 04.12.2026); der Export nimmt das ganze Blatt
  const pz = new PanZoom(() => base);
  const vb = $derived(pz.vb);
  const baseVb = $derived(`${base.x} ${base.y} ${base.w} ${base.h}`);
  // Ausschnitt wie im zuletzt gezeigten Geschoss (gleiches Blatt, auch in der Übersicht aller Häuser): kein Sprung beim
  // Geschosswechsel (Nutzer 09.12.2026)
  $effect(() => {
    void plan.buildingId;
    void plan.floor;
    const k = baseVb;
    untrack(() => pz.restore(k));
  });
  $effect(() => {
    if (Number.isFinite(box.minX)) pz.save(baseVb);
  });
  // Schrift wächst beim Zoomen langsamer als der Plan (wie im Regelgeschoss)
  const fs = $derived(Math.max(0.5, Math.min(1.2, (box.maxX - box.minX) / 40)) / Math.pow(pz.zoom, 0.6));
  /** passt eine Beschriftung in den Raum (Geist ≈ 0,54 em je Zeichen) */
  const fits = (text: string, size: number, r: Ring, lines = 1) => {
    const [w, h] = span(r);
    return text.length * size * 0.54 + size * 0.4 <= w && lines * size * 1.3 <= h;
  };
  const north = $derived.by(() => {
    if (!building || overview) return 0;
    const r = -rotationToRad(building.transformation.rotation);
    const [X, Y] = rot(-Math.sin(r), Math.cos(r));
    return (Math.atan2(X, -Y) * 180) / Math.PI;
  });

  /** Restflächen (Engine: übrige Fläche als Lager bzw. Installationsfläche) – kein Raum, bleiben weiß wie die Fahrgassen */
  const REST: ReadonlySet<BasementRoom['kind']> = new Set(['storage', 'installation']);
  /** Räume dieses Hauses und der Nachbarhäuser in derselben Tiefgarage – alle gleich gezeichnet, mit Wänden nach dem Generieren */
  const allRooms = $derived([...(lv?.rooms ?? []), ...(lv?.otherRooms ?? [])]);
  /**
   * Abteile außerhalb eines Abteilraums (auf weichenden Stellplätzen): je Gruppe nahe beieinander liegender Abteile ein Kellerraum
   * (konvexe Hülle), der nach dem Generieren eine Wand ringsum bekommt; die Abteile darin trennen nur Linien
   */
  const looseBlocks = $derived.by((): BasementRoom[] => {
    const encl = allRooms.filter((r) => r.kind === 'cellarRoom');
    const loose = allRooms.filter((r) => r.kind === 'cellar' && !encl.some((e) => pointInRing(centroidOf(r.ring), e.ring)));
    if (!loose.length) return [];
    // Gruppen: Abteile, die einander berühren (die Abteile eines weichenden Stellplatzes und der Nachbarplätze)
    const near = (a: Ring, b: Ring) => a.some(([x, y]) => b.some(([u, v]) => Math.hypot(x - u, y - v) < 0.3));
    const group = loose.map((_, i) => i);
    const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]!)));
    for (let i = 0; i < loose.length; i++) for (let j = i + 1; j < loose.length; j++) if (near(loose[i]!.ring, loose[j]!.ring)) group[find(i)] = find(j);
    const sets = new Map<number, Ring[]>();
    loose.forEach((c, i) => sets.set(find(i), [...(sets.get(find(i)) ?? []), c.ring]));
    return [...sets.values()].flatMap((rings) => {
      // Hülle, wenn sie kaum größer ist als die Abteile (gerader Block), sonst der genaue Umriss der Vereinigung
      const h = hull(rings.flat());
      const sum = rings.reduce((a, r) => a + Math.abs(ringArea(r)), 0);
      let outs: Ring[] = [h];
      if (Math.abs(ringArea(h)) > sum * 1.1) {
        const close = (r: Ring): [number, number][] => [...r.map((p) => [p[0], p[1]] as [number, number]), [r[0][0], r[0][1]]];
        try {
          outs = (polygonClipping.union(...(rings.map((r) => [close(r)]) as [[[number, number][]], ...[[number, number][]][]])) as [number, number][][][]).map((pg) => pg[0]!.slice(0, -1) as Ring);
        } catch {
          outs = rings;
        }
      }
      return outs.map((ring): BasementRoom => ({ kind: 'cellarRoom', ring, area: Math.round(Math.abs(ringArea(ring)) * 10) / 10, label: 'Cellar compartments' }));
    });
  });
  /** konvexe Hülle (gegen den Uhrzeigersinn) */
  const hull = (pts: [number, number][]): Ring => {
    const q = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo: [number, number][] = [], up: [number, number][] = [];
    for (const p of q) { while (lo.length >= 2 && cr(lo[lo.length - 2]!, lo[lo.length - 1]!, p) <= 1e-9) lo.pop(); lo.push(p); }
    for (const p of [...q].reverse()) { while (up.length >= 2 && cr(up[up.length - 2]!, up[up.length - 1]!, p) <= 1e-9) up.pop(); up.push(p); }
    return [...lo.slice(0, -1), ...up.slice(0, -1)] as Ring;
  };
  /** Nebenräume, Schleusen, Flure und die Kellerräume: einfache Flächen; die einzelnen Abteile erst nach dem Generieren */
  const areas = $derived([...allRooms.filter((r) => !REST.has(r.kind) && r.kind !== 'cellar'), ...looseBlocks]);
  const generated = $derived(!!lv?.generated);
  const cellars = $derived(allRooms.filter((r) => r.kind === 'cellar'));
  /** Kern aus dem generierten Grundriss (wie DetailedPlanLayer): Treppenraum und Kern hell, Öffnungen weiß, Schächte Nebel */
  const CORE_FILL: Record<string, string> = { coreBase: PAL.graphite10, core: PAL.graphite10, escape: PAL.graphite10, gap: PAL.white, shaft: PAL.fog10, wallCore: PAL.graphite100, coreWall: PAL.graphite100 };
  const coreDraw = $derived(generated ? (lv?.coreDraw ?? []) : []);
  // Kerne der Nachbarhäuser: gezeichnet, sobald deren Grundrisse generiert sind (unabhängig vom eigenen Stand)
  const otherCoreDraw = $derived(lv?.otherCoreDraw ?? []);
  /** liegt Kernzeichnung in diesem Kern? Dann weiß mit Treppe, Aufzug usw., sonst schraffiert */
  const drawnIn = (items: readonly { pts: Ring }[], r: Ring) => items.some((x) => pointInRing(centroidOf(x.pts), r));
  /** Kerne ohne Grundriss (schraffiert), obwohl dieses Gebäude generiert ist: Treppe und Podest fehlen dort noch */
  const undrawn = $derived(generated && lv ? lv.cores.filter((r) => !drawnIn(coreDraw, r)).length + lv.otherCores.filter((r) => !drawnIn(otherCoreDraw, r)).length : 0);
  /** Beschriftung einer Fläche: der Abteilraum vor dem Generieren mit der Zahl der Abteile */
  const areaName = (r: BasementRoom) => (r.kind === 'cellarRoom' ? (generated ? '' : `${t('Cellar compartments')} (${cellars.filter((c) => pointInRing(centroidOf(c.ring), r.ring)).length})`) : t(r.label));
  /** Wandstärke der Kellerinnenwände (m, Annahme 20 cm) */
  // Türen (Nutzer 02.12.2026: „alle Abstellabteile müssen erreichbar sein“): Öffnung in der Wand, Türblatt am Anschlag a in den
  // Raum, Viertelkreis bis b
  const doors = $derived(
    generated
      ? // Kellerabteile ohne Türsymbol (Nutzer 02.12.2026) – ihr Zugang steht im Raumgraphen
        allRooms.filter((r) => r.kind !== 'cellar').flatMap((r) =>
          (r.doors ?? []).map((dr) => {
            const [a, b] = dr.at;
            const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
            let n: [number, number] = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
            const m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            if (!pointInRing([m[0] + n[0] * 0.1, m[1] + n[1] * 0.1], r.ring)) n = [-n[0], -n[1]];
            const A = rot(a[0], a[1]), B = rot(b[0], b[1]), T = rot(a[0] + n[0] * L, a[1] + n[1] * L);
            const sweep = (T[0] - A[0]) * (B[1] - A[1]) - (T[1] - A[1]) * (B[0] - A[0]) > 0 ? 1 : 0;
            return { gap: `M${A[0].toFixed(2)} ${A[1].toFixed(2)} L${B[0].toFixed(2)} ${B[1].toFixed(2)}`, leaf: `M${A[0].toFixed(2)} ${A[1].toFixed(2)} L${T[0].toFixed(2)} ${T[1].toFixed(2)} A${L.toFixed(2)} ${L.toFixed(2)} 0 0 ${sweep} ${B[0].toFixed(2)} ${B[1].toFixed(2)}` };
          })
        )
      : []
  );
  const WALL = 0.2;
  /** dunkle Kontur je Wandseite (m) – Wände wie in den Obergeschossen: weiß mit dunkler Kontur */
  const WALL_EDGE = 0.06;
  /** einfache Fläche der Nebenräume (eine Farbe für alle, die Beschriftung nennt die Nutzung) */
  const AREA_FILL = PAL.frost25;
  const removed = $derived((lv?.garages ?? []).reduce((s, g) => s + g.displaced, 0));
  const ramps = $derived((lv?.garages ?? []).flatMap((g) => (g.ramp ? [g.ramp] : [])));
  // Mittellinie und Richtungspfeile je Rampe (ein- oder zweispurig, Nutzer 13.12.2026) statt Querstrichen
  const laneMarks = $derived((lv?.garages ?? []).flatMap((g) => (g.ramp ? [rampLaneMarks({ ramp: g.ramp, bend: g.bend ?? null })] : [])));
  const polyD = (ps: readonly (readonly [number, number])[], close = false) => ps.map(([x, y], i) => { const [X, Y] = rot(x, y); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + (close ? 'Z' : '');
  // Stützen aus der Aufstellung der Garage (Nutzer 05.12.2026): in der Mitte der Doppelreihen, alle drei Plätze – nie in Gassen oder
  // auf Plätzen. Das Gewerbe-EG übernimmt sie (groundFloorOf).
  const egColumns = $derived(lv?.garages.length ? garageColumns((lv?.garages ?? []).flatMap((g) => g.spots)) : []);
  /**
   * Steigung der Rampe (statt Pfeil, Nutzer 02.12.2026): Keil von der Mündung (Punkte 2–3, tief) zur Einfahrtskante (Punkte 0–1, hoch)
   * – Spitze am hohen Ende –, Querstriche je Meter Höhe, Höhenkoten an beiden Enden und die Zufahrt an der Außenwand (1. UG)
   */
  const gateLabel = (top: [number, number], u: [number, number]) => {
    const a = rot(top[0], top[1]), b = rot(top[0] - u[0], top[1] - u[1]);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const size = fs * 0.6, tw = t('Ramp access').length * size * 0.54;
    const off = 0.8 + Math.abs(dx) * (tw / 2) + Math.abs(dy) * size * 0.8;
    return [a[0] + dx * off, a[1] + dy * off] as [number, number];
  };
  const rampSlope = (r: Ring) => {
    if (r.length !== 4) return null;
    const mid = (p: [number, number], q: [number, number]): [number, number] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const top = mid(r[0], r[1]), low = mid(r[2], r[3]);
    const L = Math.hypot(low[0] - top[0], low[1] - top[1]) || 1;
    const u: [number, number] = [(low[0] - top[0]) / L, (low[1] - top[1]) / L];
    const w = Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]);
    const n: [number, number] = [(r[1][0] - r[0][0]) / (w || 1), (r[1][1] - r[0][1]) / (w || 1)];
    const at = (p: [number, number], s: number, k = 0) => rot(p[0] + u[0] * s + n[0] * k, p[1] + u[1] * s + n[1] * k);
    // Keil (Nutzer 02.12.2026): die Spitze zeigt bergauf zum hohen Ende, die Basis (ein Drittel der Rampenbreite) liegt an der Mündung
    const hw = w / 6;
    const wedge = [at(low, -0.6, -hw), at(low, -0.6, hw), at(top, 0.6)];
    // Querstriche je Meter Höhenunterschied (wie Stufen): bei 1:7 alle 7 m
    const ticks: [[number, number], [number, number]][] = [];
    for (let s = RAMP_SLOPE; s < L - 0.5; s += RAMP_SLOPE) ticks.push([at(top, s, -w / 2), at(top, s, w / 2)]);
    const lvl = -plan.floor;
    const zHigh = -(lvl - 1) * GARAGE_LEVEL_HEIGHT, zLow = -lvl * GARAGE_LEVEL_HEIGHT;
    const kote = (z: number) => `${z === 0 ? '±' : z > 0 ? '+' : '−'}${formatNumber(Math.abs(z), 2)}`;
    return {
      wedge,
      ticks,
      high: { at: at(top, 1.1), text: kote(zHigh) },
      low: { at: at(low, -1.1), text: kote(zLow) },
      mid: at(top, L / 2),
      // Zufahrt von außen nur im 1. UG: Öffnung in der Außenwand und Beschriftung vor der Einfahrtskante – so weit außen, dass die
      // waagrechte Schrift die Wand nicht berührt (halbe Textbreite in Richtung der Zufahrt)
      gate: lvl === 1 ? { a: at(top, 0, -w / 2), b: at(top, 0, w / 2), label: gateLabel(top, u) } : null
    };
  };

  const label = $derived(floorName(plan.floor));
  function exportSvg() {
    if (!pz.svg) return;
    const clone = pz.svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('viewBox', baseVb);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(building ? objectLabel(building) : 'plan').replace(/[^\w-]+/g, '_')}_${label.replace(/\W+/g, '')}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function exportDxf() {
    if (!building) return;
    const b = building;
    const env = await floorPlanEnv();
    // eine DXF-Datei je Geschoss (Nutzer 15.12.2026: in Vectorworks je Geschoss eine Konstruktionsebene)
    const prefix = `${safeName(objectLabel(b))}-${safeName(t('Floor plans'))}`;
    downloadBlob(new Blob([makeZip(floorPlanEntries(b, prefix, { label: (x) => t(x), env })) as BlobPart], { type: 'application/zip' }), `${prefix}-DXF.zip`);
  }
</script>

{#if (building || overview) && lv}
  <section class="sheet" class:with-panel={ws.panelOpen} class:with-inspector={!!ws.selected} aria-label={t('Basement plan')}>
    <header class="bar">
      <Icon name="basement" size={16} />
      <span class="title">{building ? objectLabel(building) : t('All houses')}</span>
      <span class="floor">{label}</span>
      <span class="mode">{t('Simplified basement plan')}</span>
      <span class="spacer"></span>
      <span class="legend">
        <span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill="url(#ug-lg-core)" stroke={PAL.graphite100} /></svg>{t('Core')}</span>
        {#if areas.length}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={AREA_FILL} stroke={PAL.graphite75} /></svg>{t('Ancillary rooms')}</span>{/if}
        {#if lv.garages.length}<span class="lg"><svg width="14" height="12" aria-hidden="true"><rect x="1" y="1" width="12" height="10" fill={PAL.white} stroke={PAL.graphite50} /></svg>{t('Parking space')}</span>{/if}
        <span class="lg"><svg width="18" height="12" aria-hidden="true"><path d="M1 6H17" stroke={PAL.graphite100} stroke-width="1.2" stroke-dasharray="4 2" /></svg>{t('Building above')}</span>
        <svg width="0" height="0" aria-hidden="true" style="position:absolute">
          <defs>
            <pattern id="ug-lg-core" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="3" fill={PAL.fog25} /><line x1="0" y1="0" x2="0" y2="3" stroke={PAL.graphite25} stroke-width="1" /></pattern>
          </defs>
        </svg>
      </span>
      <IconButton size="small" icon="download" label={t('Export floor as SVG')} placement="bottom" onclick={exportSvg} />
      <IconButton size="small" icon="cad" label={t('Export all floors as DXF (CAD)')} placement="bottom" onclick={exportDxf} />
      <IconButton size="small" icon="cube" label={t('Show 3D model')} placement="bottom" onclick={() => plan.setSheet(false)} />
    </header>
    <!-- Planfläche bleibt Papier: auch im dunklen Modus hell (Farbkonzept B) -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="canvas"
      data-theme="light"
      class:dragging={pz.dragging}
      class:zoomed={pz.zoom > 1}
      bind:clientWidth={pz.canvasW}
      bind:clientHeight={pz.canvasH}
      role="application"
      aria-label={t('Floor plan, zoom with the mouse wheel, drag to move')}
      tabindex="0"
      use:pz.wheel
      onpointerdown={pz.down}
      onpointermove={pz.move}
      onpointerup={pz.up}
      onpointercancel={pz.up}
      ondblclick={pz.dbl}
      onkeydown={pz.key}
    >
      <svg bind:this={pz.svg} viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${t('Basement plan')} ${label}`} font-family="Geist Variable, Geist, sans-serif">
        <defs>
          <!-- Kerne wie in den Obergeschossen (PlanSheet core-hatch) -->
          <pattern id="ug-core-hatch" width="0.6" height="0.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="0.6" height="0.6" fill={PAL.fog25} />
            <line x1="0" y1="0" x2="0" y2="0.6" stroke={PAL.graphite25} stroke-width="0.12" />
          </pattern>
          <!-- Kerne wie in EG und Obergeschossen (Nutzer 09.12.2026: „keine Verbreiterung, doppelte Linien oder Wände“): die Wände der
               Nebenräume und Schleusen laufen nicht an der Kernkante entlang – dort steht die Kernwand aus dem Grundriss -->
          <mask id="ug-no-core-walls" maskUnits="userSpaceOnUse" x={box.minX - 100} y={box.minY - 100} width={box.maxX - box.minX + 200} height={box.maxY - box.minY + 200}>
            <rect x={box.minX - 100} y={box.minY - 100} width={box.maxX - box.minX + 200} height={box.maxY - box.minY + 200} fill="white" />
            {#each [...lv.cores, ...lv.otherCores] as r, i (i)}
              <path d={d(r)} fill="black" stroke="black" stroke-width={WALL + 2 * WALL_EDGE + 0.1} stroke-linejoin="miter" stroke-miterlimit="2" />
            {/each}
          </mask>
        </defs>
        <!-- Umriss des Untergeschosses -->
        <path d={rp(lv.outline)} fill={PAL.white} fill-rule="evenodd" stroke={PAL.graphite100} stroke-width="1.6" vector-effect="non-scaling-stroke" />
        <!-- Außenwand in der Stärke der Außenwände darüber (weiß, Innenkante dunkel wie in den Obergeschossen) -->
        {#if wallInner.length}<path d={rp(wallInner)} fill="none" stroke={PAL.graphite100} stroke-width="1.6" vector-effect="non-scaling-stroke" />{/if}
        <!-- Tiefgarage: Stellplätze aus der Engine (garageLayout, ein Raster je Garage) -->
        {#each lv.garages as g (g.id)}
          {#each g.aisles as r, i (i)}
            <path d={d(r)} fill="none" stroke={PAL.fog75} stroke-width="0.6" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" />
          {/each}
          {#each g.spots as s, i (i)}
            {#if g.accessible?.includes(i)}
              <path d={d(s)} fill={PAL.fog25} stroke={PAL.graphite100} stroke-width="0.9" vector-effect="non-scaling-stroke"><title>{t('Accessible parking spot')}</title></path>
            {:else}
              <path d={d(s)} fill="none" stroke={PAL.graphite50} stroke-width="0.7" vector-effect="non-scaling-stroke" />
            {/if}
          {/each}
          <!-- Abfangungen (Dok. 116 Stufe E): Trennwände darüber ohne Stützenachse -->
          {#each g.transfer?.segs ?? [] as s, i (i)}
            <path d={`M${s.map((q) => `${q[0].toFixed(2)} ${q[1].toFixed(2)}`).join('L')}`} fill="none" stroke={PAL.graphite75} stroke-width="1.2" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"><title>{t('Wall above without column axis (transfer needed)')}</title></path>
          {/each}
          <!-- Stützen (Stützenraster, Dok. 116 Stufe D) -->
          {#each g.columns ?? [] as s, i (i)}
            <path d={d(s)} fill={PAL.graphite100} stroke="none"><title>{t('Column')}</title></path>
          {/each}
          <!-- schmale Restflächen: Garagenboden, blass wie die Stellplätze (keine Nebenräume) -->
          {#each g.rests ?? [] as s, i (i)}
            <path d={d(s)} fill="none" stroke={PAL.graphite50} stroke-width="0.7" vector-effect="non-scaling-stroke" />
          {/each}
        {/each}
        <!-- Bogen gebogener Rampen (Nutzer 13.12.2026) -->
        {#each lv.garages as g (g.id)}
          {#if g.bend}
            <path d={d(g.bend)} fill={PAL.white} stroke={PAL.graphite100} stroke-width="0.9" vector-effect="non-scaling-stroke"><title>{t('Curved ramp')}</title></path>
          {/if}
        {/each}
        <!-- Rampe: Mittellinie, Richtungspfeile, Höhenkoten -->
        {#each ramps as r, i (i)}
          {@const sl = rampSlope(r)}
          <path d={d(r)} fill={PAL.white} stroke={PAL.graphite100} stroke-width="0.9" vector-effect="non-scaling-stroke" />
          {#if sl}
            <text x={sl.mid[0]} y={sl.mid[1] + fs * 0.22} font-size={fs * 0.62} text-anchor="middle" fill={PAL.graphite100} paint-order="stroke" stroke={PAL.white} stroke-width={fs * 0.25}>{t('Ramp')} {formatNumber(100 / RAMP_SLOPE, 0)} %</text>
            <text x={sl.high.at[0]} y={sl.high.at[1] + fs * 0.18} font-size={fs * 0.5} text-anchor="middle" fill={PAL.graphite100} paint-order="stroke" stroke={PAL.white} stroke-width={fs * 0.2}>{sl.high.text}</text>
            <text x={sl.low.at[0]} y={sl.low.at[1] + fs * 0.18} font-size={fs * 0.5} text-anchor="middle" fill={PAL.graphite100} paint-order="stroke" stroke={PAL.white} stroke-width={fs * 0.2}>{sl.low.text}</text>
          {:else}
            {@const c = centroid(r)}
            <text x={c[0]} y={c[1]} font-size={fs * 0.7} text-anchor="middle" fill={PAL.graphite100}>{t('Ramp')}</text>
          {/if}
        {/each}
        {#each laneMarks as m, i (i)}
          <path d={polyD(m.centre)} fill="none" stroke={PAL.graphite75} stroke-width="0.7" stroke-dasharray={m.twoLane ? '6 4' : '10 3 2 3'} vector-effect="non-scaling-stroke" pointer-events="none" />
          {#each m.arrows as a, k (k)}
            {#if a.shaft.length}<path d={polyD(a.shaft)} fill="none" stroke={PAL.graphite100} stroke-width="0.6" stroke-opacity="0.35" vector-effect="non-scaling-stroke" pointer-events="none" />{/if}
            <path d={polyD(a.head, true)} fill={PAL.graphite100} fill-opacity="0.35" stroke="none" pointer-events="none" />
          {/each}
        {/each}
        <!-- Nebenräume, Schleusen, Flure: einfache Flächen; nach dem Generieren mit Wänden und den einzelnen Kellerabteilen -->
        {#each areas as r, i (i)}
          <path d={d(r.ring)} fill={AREA_FILL} stroke={generated ? 'none' : PAL.graphite75} stroke-width="0.8" vector-effect="non-scaling-stroke" />
        {/each}
        {#if generated}
          {#each cellars as r, i (i)}
            <path d={d(r.ring)} fill="none" stroke={PAL.graphite50} stroke-width="0.5" vector-effect="non-scaling-stroke" />
          {/each}
          <g mask="url(#ug-no-core-walls)">
            {#each areas as r, i (i)}
              <path d={d(r.ring)} fill="none" stroke={PAL.graphite100} stroke-width={WALL + 2 * WALL_EDGE} stroke-linejoin="miter" stroke-miterlimit="2" />
            {/each}
            {#each areas as r, i (i)}
              <path d={d(r.ring)} fill="none" stroke={PAL.white} stroke-width={WALL} stroke-linejoin="miter" stroke-miterlimit="2" />
            {/each}
          </g>
          {#each doors as dr, i (i)}
            <path class="ug-door" d={dr.gap} fill="none" stroke={PAL.white} stroke-width={WALL + 2 * WALL_EDGE + 0.04} />
            <path d={dr.leaf} fill="none" stroke={PAL.graphite75} stroke-width="0.5" vector-effect="non-scaling-stroke" />
          {/each}
          {#each cellars as r, i (i)}
            {@const c = centroid(r.ring)}
            {#if fits(String(r.no), fs * 0.5, r.ring)}
              <text x={c[0]} y={c[1] + fs * 0.18} font-size={fs * 0.5} text-anchor="middle" fill={PAL.graphite75}>{r.no}</text>
            {/if}
          {/each}
        {/if}
        {#each areas as r, i (i)}
          {@const c = centroid(r.ring)}
          {@const name = areaName(r)}
          {@const area = `${formatNumber(r.area, 1)} m²`}
          {#if name}
            {#if fits(name, fs * 0.62, r.ring, 2)}
              <text x={c[0]} y={c[1] - fs * 0.1} font-size={fs * 0.62} text-anchor="middle" fill={PAL.graphite100}>{name}</text>
              <text x={c[0]} y={c[1] + fs * 0.62} font-size={fs * 0.54} text-anchor="middle" fill={PAL.graphite75}>{area}</text>
            {:else if fits(area, fs * 0.5, r.ring)}
              <text x={c[0]} y={c[1] + fs * 0.18} font-size={fs * 0.5} text-anchor="middle" fill={PAL.graphite75}><title>{name}</title>{area}</text>
            {/if}
          {/if}
        {/each}
        <!-- Stützen des Gewerbe-EG (Dok. 96) -->
        {#each egColumns as c, i (i)}
          <path d={d(c)} fill={PAL.graphite100} stroke="none"><title>{t('Column')}</title></path>
        {/each}
        <!-- Zufahrt an der Außenwand (1. UG): Öffnung und Beschriftung -->
        {#each ramps as r, i (i)}
          {@const gate = rampSlope(r)?.gate}
          {#if gate}
            <line x1={gate.a[0]} y1={gate.a[1]} x2={gate.b[0]} y2={gate.b[1]} stroke={PAL.white} stroke-width="3" vector-effect="non-scaling-stroke" />
            <text x={gate.label[0]} y={gate.label[1] + fs * 0.2} font-size={fs * 0.6} text-anchor="middle" fill={PAL.graphite100} paint-order="stroke" stroke={PAL.white} stroke-width={fs * 0.25}>{t('Ramp access')}</text>
          {/if}
        {/each}
        <!-- Gebäude darüber -->
        <path d={rp(lv.above)} fill="none" stroke={PAL.graphite100} stroke-width="1" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" pointer-events="none" />
        <!-- Kerne aus den Obergeschossen (gleiche Lage): einfache schraffierte Fläche wie in den Obergeschossen -->
        {#each lv.otherCores as r, i (i)}
          {#if drawnIn(otherCoreDraw, r)}
            <path d={d(r)} fill={PAL.white} stroke="none" />
          {:else}
            <path d={d(r)} fill="url(#ug-core-hatch)" fill-opacity="0.6" stroke={PAL.graphite75} stroke-width="1" vector-effect="non-scaling-stroke" />
          {/if}
        {/each}
        {#each lv.cores as r, i (i)}
          {#if drawnIn(coreDraw, r)}
            <!-- generiert: Treppenraum aus dem Grundriss über einer weißen Kernfläche – ohne eigenen Umriss (die Kernwände zeichnet der
                 Grundriss, wie in EG und Obergeschossen) -->
            <path d={d(r)} fill={PAL.white} stroke="none" />
          {:else}
            <path d={d(r)} fill="url(#ug-core-hatch)" stroke={PAL.graphite100} stroke-width="1.2" vector-effect="non-scaling-stroke" />
          {/if}
        {/each}
        {#each [...coreDraw, ...otherCoreDraw] as x, i (i)}
          {#if x.kind === 'poly'}
            <path d={d(x.pts)} fill={CORE_FILL[x.style] ?? PAL.white} stroke={x.style === 'gap' || x.style === 'coreBase' ? 'none' : PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke" />
          {:else}
            <path d={x.pts.map(([px, py], k) => { const [X, Y] = rot(px, py); return `${k ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ')} fill="none" stroke={PAL.graphite100} stroke-width="0.45" vector-effect="non-scaling-stroke" />
          {/if}
        {/each}
        <g class="export-scale" transform="translate({box.minX} {box.maxY + 1.8})">
          <rect width="5" height="0.35" fill={PAL.graphite100} />
          <rect x="5" width="5" height="0.35" fill="none" stroke={PAL.graphite100} stroke-width="0.08" />
          <text x="0" y="1.4" font-size={fs * 0.65} fill={PAL.graphite75}>0</text>
          <text x="10" y="1.4" font-size={fs * 0.65} fill={PAL.graphite75} text-anchor="middle">10 m</text>
        </g>
      </svg>
      <div class="north" title={t('North')} aria-label={t('North')}>
        <svg viewBox="0 0 24 24" width="30" height="30" style:transform="rotate({north}deg)" aria-hidden="true">
          <path d="M12 3 17.5 19 12 15.6 6.5 19Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
          <path d="M12 3 12 15.6 6.5 19Z" fill="currentColor" />
        </svg>
        <span>N</span>
      </div>
      <SheetViewControls {pz} />
    </div>
    <footer class="note">
      {t('Simplified, rule-based basement plan: cores carried down from the upper floors, parking from the garage layout, one cellar compartment of {a} m² per apartment (house rule), plant and bicycle rooms. Not calculated by the floor plan generator.', { a: formatNumber(bp?.cellars.areaEach ?? 4, 1) })}
      {#if lv.rooms.length && !generated}<span class="hint">{t('Ancillary rooms are shown as simple areas; walls and individual cellar compartments follow once the floor plans are generated.')}</span>{/if}
      {#each lv?.garages.filter((g) => g.transfer && g.transfer.unsupported > 0) ?? [] as g (g.id)}<span class="warn">{t('{n} of {w} load-bearing walls above stand off the column axes ({m} m): transfer beams needed.', { n: g.transfer!.unsupported, w: g.transfer!.walls, m: formatNumber(g.transfer!.lengthM, 0) })}</span>{/each}
      {#each lv?.garages.filter((g) => g.escape && g.escape.over > 0) ?? [] as g (g.id)}<span class="warn">{t('{n} parking space(s) more than {limit} m from the nearest stair core (escape route); longest route {m} m.', { n: g.escape!.over, limit: g.escape!.limit, m: Number.isFinite(g.escape!.maxM) ? formatNumber(g.escape!.maxM, 0) : '–' })}</span>{/each}
      {#if undrawn}<span class="hint">{t('Hatched stair cores: the floor plans of these houses are not generated yet. Stairs, lift and the landing – the only access to airlocks and ancillary rooms – follow from them.')}</span>{/if}
      {#if !overview && bp && bp.cellars.placed < bp.cellars.needed && lv.level === 1}<span class="warn">{t('{n} cellar compartment(s) not placed: the garage gives up at most {p} % of its parking spaces for them. Plan a storage room in these apartments.', { n: bp.cellars.needed - bp.cellars.placed, p: Math.round(CELLAR_SPOT_SHARE * 100) })}</span>{/if}
      {#if bp && bp.airlocks.placed < bp.airlocks.needed && -plan.floor === 1}<span class="warn">{t('{n} stair core(s) still without an airlock to the garage – no room next to the core is free.', { n: bp.airlocks.needed - bp.airlocks.placed })}</span>{/if}
      {#if removed}<span class="warn">{t('{n} parking spaces of the garage layout give way to the cellar zone here.', { n: removed })}</span>{/if}
    </footer>
  </section>
{/if}

<style>
  /* Blatt füllt die Szene ganz wie PlanSheet (Nutzer 30.11.) */
  .sheet {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 19;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--white);
    border-left: 1px solid var(--hairline);
  }
  .sheet:not(.with-panel) {
    top: 52px;
  }
  /* links beginnt das Blatt hinter allem, was die Szene links belegt (Panel, Fassaden-Panel; --ws-left misst Workspace) */
  .sheet {
    left: var(--ws-left, 0px);
  }
  .sheet.with-inspector {
    right: var(--ws-right, 272px);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    container-type: inline-size;
    white-space: nowrap;
    padding: 0 8px 0 16px;
    border-bottom: 1px solid var(--fog);
    background: var(--white);
    color: var(--tinte-2);
    min-height: 44px;
    flex: none;
  }
  .title {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .floor {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .mode {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .spacer {
    flex: 1;
  }
  .legend {
    display: flex;
    gap: 12px;
    margin-right: 8px;
    min-width: 0;
    overflow: hidden;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .lg {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .canvas {
    flex: 1;
    min-height: 0;
    position: relative;
    padding: 16px;
    background: var(--flaeche-plan);
  }
  .canvas {
    cursor: default;
    touch-action: none;
    outline: none;
    user-select: none;
  }
  .canvas.zoomed {
    cursor: grab;
  }
  .canvas.dragging {
    cursor: grabbing;
  }
  .canvas:focus-visible {
    box-shadow: inset 0 0 0 2px var(--zustand);
  }
  /* Maßstabsleiste im Blatt nur für den Export; auf dem Bildschirm steht sie am Rand (SheetViewControls) */
  .export-scale {
    display: none;
  }
  .canvas svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .north {
    position: absolute;
    top: 14px;
    right: 16px;
    display: grid;
    justify-items: center;
    color: var(--tinte-2);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/1 var(--font-family-mono);
    pointer-events: none;
  }
  .note {
    font-size: var(--fs-wert);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
    padding: 12px 16px;
    border-top: 1px solid var(--linie);
    background: var(--white);
    flex: none;
  }
  .hint {
    margin-left: 8px; /* Leiter (Werteprüfung 02.12.2026) */
  }
  .warn {
    margin-left: 4px;
    color: var(--ui-warn);
  }
  @container (max-width: 640px) {
    .legend,
    .mode {
      display: none;
    }
  }
</style>
