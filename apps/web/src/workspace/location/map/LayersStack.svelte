<script lang="ts">
  // Standort-Tool (Dok. 59), Ansicht „Schichten“ – seit 04.12.2026 „auf dem Gelände“ (Form C der Vorschläge, Nutzer 04.12.):
  // die aktiven Ebenen übereinander (oberste zuerst genannt, von unten nach oben gezeichnet), jede auf die 10-Minuten-Fläche
  // zu Fuß beschnitten und auf das überhöhte Relief gelegt (Höhenmodell aus siteMapContext; ohne Höhenmodell eben). Jede Ebene
  // folgt mit Umriss und Inhalt dem Gelände und hat eine leichte Hangschattierung – ohne Schnittkante darunter (Nutzer 04.12.:
  // „mit Topografie, aber ohne Schnittkante“), die Ebenen bleiben dünne Häute. Das Grundstück läuft
  // als zarte Säule durch alle Ebenen; links Titel und Untertitel mit Führungslinie. Fährt der Zeiger über eine Ebene, treten
  // die übrigen zurück. Zusätzliche Ebenen (Gebäudehöhen als Körper, ÖPNV, Erreichbarkeit, Versorgung, Wasser, Barrieren)
  // speisen sich aus dem Plan selbst. Alles in Vektoren (Blattexport, PDF): Pfade werden Punkt für Punkt abgebildet
  // (siteMapRelief.warpPath), Kartenbilder in Dreieckskacheln.
  // Überhöhung: so stark, dass das Relief höchstens gut zwei Fünftel des Ebenenabstands einnimmt (höchstens fünffach); der
  // Faktor steht im Untertitel von „Gelände und Wasser“.
  // Umriss: die 10-Minuten-Fläche geglättet (layerClipRings: ohne Straßenfinger und Inseln), damit der Stapel ruhig liest und
  // die Führungslinien an einem echten Rand ansetzen.
  // `avoid`: Bildschirmfläche, die der Stapel freilassen muss (Legende unten rechts) – erst verschieben, dann verkleinern.
  // Fehlende Daten (kein Geländemodell, keine Planungsgeometrie) stehen als Hinweis auf der Ebene selbst, nicht nur im Titel –
  // rechts neben der Grundstückssäule, damit sie keine Verbindungslinie kreuzen; ist dort kein Platz, unter dem Titel.
  // Titelspalte: Untertitel umbrochen (≈ 170 px), ihre Breite bestimmt, wo der Stapel frühestens beginnt (≥ 16 px Luft).
  import type { BuildingUse, SiteMap, StructAxis } from '../../../lib/workspace/siteMapTypes';
  import { siteMapContext, TERRAIN_CREDIT, type PlanningRaster, type TerrainState } from '../../../lib/workspace/siteMapContext.svelte';
  import { sheetLabel, type LayerSheet } from '../../../lib/workspace/siteMap.svelte';
  import { t } from '../../../lib/i18n/index.svelte';
  import {
    basePaths,
    cleanIsochrones,
    flatPath,
    isoBounds,
    isoProject,
    layerClipRings,
    largestRing,
    lodTolerance,
    mergeParallel,
    ringsPath,
    pointInRing,
    simplifyFlat,
    textWidth,
    topUses,
    wrapText,
    MAP_GROUP_COLOR,
    type Box,
    type Pt
  } from '../../../lib/workspace/siteMapDraw';
  import { affineFrom, growTri, heightRange, heightSampler, hillshade, inRing, signedArea, warpPath } from '../../../lib/workspace/siteMapRelief';
  import { formatNumber } from '../../../lib/util/math';
  import { onMount } from 'svelte';
  import { Tween } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';

  let {
    map,
    sheets,
    axes,
    w,
    h,
    uid,
    top = 28,
    planningNote,
    planningPara,
    avoid = undefined,
    planning = [],
    terrainCredit = undefined,
    animate = false,
    spread = 50
  }: {
    map: SiteMap;
    sheets: LayerSheet[];
    axes: StructAxis[];
    w: number;
    h: number;
    uid: string;
    top?: number;
    planningNote?: string;
    /** Einordnung nach BauGB aus der Standortanalyse – § 30/34 ergibt eine orientierende Schraffur auf „Planungsrecht“ */
    planningPara?: '30' | '34' | '35';
    /** freizuhaltende Fläche in Bildpunkten (z. B. die Legende) */
    avoid?: Box;
    /** Kartenbilder der Planungsebenen (Bebauungspläne, FNP, Regionalplan) des Projekts */
    planning?: PlanningRaster[];
    /** Quelle der Höhenlinien, wenn sie nicht aus dem Plan stammen */
    terrainCredit?: string;
    /** beim Öffnen aus einem dichten Stapel gerade nach oben auffächern (nicht im Blatt, nicht bei reduzierter Bewegung) */
    animate?: boolean;
    /** Fächer 0–100: Ebenenabstand von 0,4- bis 1,6-fach des Grundabstands (50 = Grundabstand) */
    spread?: number;
  } = $props();

  const C30 = Math.cos(Math.PI / 6);
  /**
   * Ebenenabstand als Anteil der Ebenenhöhe: bis fünf Ebenen 0,78 (jede gut lesbar), darüber enger (bei elf Ebenen 0,45), damit
   * der Stapel nicht schmal und klein wird – verdeckte Teile zeigt das Hervorheben beim Zeigen
   */
  const gapFor = (n: number) => (n <= 5 ? 0.78 : Math.max(0.45, (0.78 * 4) / (n - 1)));
  const spreadF = $derived(0.4 + 1.2 * Math.max(0, Math.min(100, spread)) / 100);
  const USES: BuildingUse[] = ['residential', 'mixed', 'commercial', 'public', 'other'];
  /** höchste Überhöhung des Reliefs */
  const EXAG_MAX = 5;
  /** Anteil des Ebenenabstands, den das Relief höchstens einnimmt */
  const RELIEF_SHARE = 0.42;
  /** Luft unter der untersten Ebene (px) */
  const SKIRT_PX = 2;

  const clip = $derived(layerClipRings(map.reach));
  const clipD = $derived(ringsPath(clip));
  const outer = $derived(largestRing(clip));

  /** Höhenraster des Höhenmodells (auch wenn die Höhenlinien aus dem Plan stammen) – ohne Raster liegen die Ebenen eben */
  const reliefGrid = $derived(siteMapContext.terrainFor(map.base.origin)?.grid);
  const hAt = $derived(reliefGrid ? heightSampler(reliefGrid) : undefined);
  const zRange = $derived(hAt ? heightRange(hAt, outer) : { min: 0, max: 0 });
  /**
   * Überhöhung: das Relief nimmt höchstens RELIEF_SHARE des Ebenenabstands ein (Abstand 0,78 der Ebenenhöhe), höchstens
   * fünffach. Mit fester Stauchung 0,45 gerechnet – unabhängig vom Einpassen, weil der Faktor im Untertitel steht und die
   * Titelspalte das Einpassen mitbestimmt.
   */
  const exagOf = $derived.by(() => {
    const span = zRange.max - zRange.min;
    if (!hAt || span <= 0.3) return 0;
    const f = 0.45;
    const vz = Math.sqrt(1 - (f / C30) ** 2);
    const bh = isoBounds(outer, 1, 1, 0, f).h;
    return Math.min(EXAG_MAX, (RELIEF_SHARE * gapFor(sheets.length) * spreadF * bh) / (span * vz));
  });

  /**
   * Aufteilung: links Spalte für Titel, rechts der Stapel. Die Ebenen liegen gerade übereinander (Nutzer 26.11.2026), je Ebene
   * um gapF der Ebenenhöhe versetzt (weiter als früher, damit jede Ebene lesbar bleibt; Vergrößern per Zoom im Plan). Oben
   * 24 px Luft, damit die oberste Ebene nie anstößt.
   */
  const layout = $derived.by(() => {
    const n = Math.max(1, sheets.length);
    const pad = 28;
    // Stapel beginnt frühestens 16 px (plus Führungslinie) nach der breitesten Zeile der Titelspalte
    const labelW = Math.max(150, Math.min(w * 0.45, labelCol.right + LEAD - pad));
    const topPad = top + 24;
    const gapF = gapFor(n) * spreadF;
    const fanF = 0;
    const availW = Math.max(80, w - labelW - pad * 2);
    const availH = Math.max(80, h - topPad - pad - 20);
    const spanW = 1 + fanF * (n - 1);
    const spanH = 1 + gapF * (n - 1);
    // Stauchung: so flach, dass der Stapel gut neun Zehntel der Breite nutzen kann (die Höhe wächst linear mit f), 0,32–0,56
    const b5 = isoBounds(outer, 1, 1, 0, 0.5);
    const want = (0.92 * availW) / (b5.w * spanW);
    const f = Math.max(0.32, Math.min(0.56, (0.5 * availH) / (b5.h * spanH * want)));
    const b1 = isoBounds(outer, 1, 1, 0, f);
    // Relief: Überhöhung so, dass es höchstens RELIEF_SHARE des Ebenenabstands einnimmt; rr = Reliefhöhe / Ebenenhöhe
    const vz = Math.sqrt(Math.max(0.05, 1 - (f / C30) ** 2));
    const span = zRange.max - zRange.min;
    const exag = exagOf;
    const rr = (span * exag * vz) / b1.h;
    const spanH2 = spanH + rr;
    const s = Math.max(0.01, Math.min(availW / (b1.w * spanW), (availH - SKIRT_PX) / (b1.h * spanH2)));
    const base = { labelW, pad, topPad, f, vz, exag, labelRight: labelCol.right };
    // Stapel rechts in seinem Feld mittig; trifft er die freizuhaltende Fläche: nach links/oben rücken, sonst schrittweise kleiner
    let best: { s: number; gap: number; fx: number; at: Pt } | null = null;
    for (const shrink of avoid ? [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64] : [1]) {
      const ss = s * shrink;
      const gap = b1.h * ss * gapF;
      const fx = -b1.w * ss * fanF;
      const bs = isoBounds(outer, n, ss, gap, f, fx);
      const lift = rr * b1.h * ss;
      const x0 = labelW + pad - bs.x;
      const y0 = topPad - bs.y + lift;
      const cx = x0 + (availW - bs.w) / 2;
      const cy = y0 + (availH - bs.h - lift - SKIRT_PX) / 2;
      const cands: Pt[] = [
        [cx, cy],
        [cx, y0],
        [x0, cy],
        [x0, y0]
      ];
      if (!best) best = { s: ss, gap, fx, at: cands[0] };
      if (!avoid) break;
      const free = cands.find((at) => !stackHits(avoid, n, ss, gap, at, f, fx));
      if (free) {
        best = { s: ss, gap, fx, at: free };
        break;
      }
      if (shrink === 0.64) best = { s: ss, gap, fx, at: cands[3] };
    }
    return { ...best!, ...base };
  });

  /**
   * Aufklappen beim Öffnen: alle Ebenen liegen zuerst auf der untersten und steigen gerade nach oben in ihre Lage (die unterste
   * bleibt stehen). `open` 0 → 1; gezeichnet wird mit `L` (Abstand und Lage je nach Fortschritt).
   */
  // 02.12.2026: 400 ms (--p-dauer-flaeche) statt 900 ms; Start erst, wenn der Browser nach dem Einhängen Luft hat
  // (requestIdleCallback, sonst setTimeout), damit die Bewegung nicht mit dem Aufbau des Plans um Bilder ringt
  const open = new Tween(animate ? 0 : 1, { duration: 400, easing: cubicOut });
  onMount(() => {
    if (!animate) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      void open.set(1, { duration: 0 });
      return;
    }
    const los = () => void open.set(1);
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(los, { timeout: 300 });
      return () => cancelIdleCallback(id);
    }
    const id = setTimeout(los, 80);
    return () => clearTimeout(id);
  });
  const L = $derived.by(() => {
    const o = open.current;
    const n = Math.max(1, sheets.length);
    return { ...layout, gap: layout.gap * o, at: [layout.at[0], layout.at[1] + (n - 1) * layout.gap * (1 - o)] as Pt };
  });

  /** trifft eine der Ebenen (projizierter Umriss) die Fläche b? Umrisspunkte in b oder Ecken von b im Umriss */
  function stackHits(b: Box, n: number, s: number, gap: number, at: Pt, f: number, fx: number): boolean {
    const m = 6;
    const bx = { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m };
    const corners: Pt[] = [
      [bx.x, bx.y],
      [bx.x + bx.w, bx.y],
      [bx.x, bx.y + bx.h],
      [bx.x + bx.w, bx.y + bx.h]
    ];
    for (let i = 0; i < n; i++) {
      const ring: number[] = [];
      for (let j = 0; j + 1 < outer.length; j += 2) {
        const p = isoProject([outer[j], outer[j + 1]], s, i, gap, at, f, fx);
        if (p[0] >= bx.x && p[0] <= bx.x + bx.w && p[1] >= bx.y && p[1] <= bx.y + bx.h) return true;
        ring.push(p[0], p[1]);
      }
      if (corners.some((c) => pointInRing(c[0], c[1], ring))) return true;
    }
    return false;
  }

  /** Höhenlinien: aus dem Plan, sonst aus dem Höhenmodell der App (siteMapContext) */
  const terrainExtra = $derived(map.base.contours.length ? undefined : siteMapContext.terrainFor(map.base.origin));
  const terrain = $derived.by((): { state: TerrainState; range?: number; credit?: string } => {
    if (map.base.contours.length) return { state: 'ready', range: map.layers.terrainRange, credit: terrainCredit };
    const state = siteMapContext.terrainState(map.base.origin);
    const range = map.layers.terrainRange ?? (terrainExtra ? Math.round(terrainExtra.range * 10) / 10 : undefined);
    return { state, range, credit: terrainExtra ? (terrainCredit ?? TERRAIN_CREDIT) : undefined };
  });
  const base = $derived(terrainExtra?.contours.length ? { ...map.base, contours: terrainExtra.contours } : map.base);
  const paths = $derived(basePaths(base, lodTolerance(layout.s)));
  const hatch = $derived(planningPara === '30' || planningPara === '34');

  /**
   * Abbildung auf die Ebene 0 in ihrer Endlage: P3(x, y, z) für lokale Meter (Nord oben) und Höhe z (m über dem tiefsten
   * Punkt, bereits überhöht), P(X, Y) für SVG-Planmeter (Y = −Nord) auf dem Gelände. Jede weitere Ebene ist dasselbe Bild,
   * nur um i · Abstand nach unten verschoben (eine Verschiebung je Gruppe – das Aufklappen rechnet nichts neu).
   */
  const geo = $derived.by(() => {
    void map;
    const { s, f, at, vz, exag } = layout;
    const zmin = zRange.min;
    const h = hAt;
    const zf = h && exag > 0 ? (x: number, y: number) => (h(x, y) - zmin) * exag : () => 0;
    const P3 = (x: number, y: number, z: number): Pt => {
      const p = isoProject([x, y], s, 0, 0, at, f);
      return [p[0], p[1] - z * s * vz];
    };
    const P = (X: number, Y: number): Pt => P3(X, -Y, zf(X, -Y));
    return { s, f, vz, exag, zf, P3, P, memo: new Map<string, unknown>() };
  });
  /** einmal je Abbildung rechnen (Ebenen schalten oder Zeiger bewegen rechnet nichts neu) */
  function once<T>(key: string, fn: () => T): T {
    const m = geo.memo;
    if (!m.has(key)) m.set(key, fn());
    return m.get(key) as T;
  }
  /** Pfad abbilden, je Schlüssel zwischengespeichert, solange Abbildung und Pfad gleich bleiben (nachgeladene Höhenlinien) */
  function warp(key: string, d: string, seg = 20): string {
    const m = geo.memo;
    const hit = m.get('w:' + key) as { d: string; out: string } | undefined;
    if (hit && hit.d === d) return hit.out;
    const out = warpPath(d, geo.P, seg);
    m.set('w:' + key, { d, out });
    return out;
  }

  /** Ebenenfläche: Umriss auf dem Gelände und Hangschattierung (ohne Schnittkante) */
  const surface = $derived.by(() => {
    const g = geo;
    const clipD = warpPath(ringsPath(clip), g.P, 12);
    let ext = 0;
    for (let i = 0; i + 1 < outer.length; i += 2) ext = Math.max(ext, Math.abs(outer[i]), Math.abs(outer[i + 1]));
    const shade = g.exag > 0 ? hillshade(outer, g.zf, g.P3, Math.max(10, ext / 48)) : { dark: [], light: [] };
    return { clipD, shade };
  });

  /** Gebäudehöhen: Körper auf dem Gelände (Höhe maßstäblich, nicht überhöht), von hinten nach vorn */
  const volumes = $derived.by(() =>
    once('volumes', () => {
      const g = geo;
      const tol = Math.max(0.5, lodTolerance(g.s));
      const out: { walls: string; side: string; roof: string; k: number; depth: number }[] = [];
      for (const b of map.base.buildings) {
        const r = simplifyFlat(b.ring, tol, true);
        if (r.length < 6) continue;
        const area = Math.abs(signedArea(r));
        if (area < 25) continue;
        let cx = 0;
        let cy = 0;
        for (let i = 0; i + 1 < r.length; i += 2) {
          cx += r[i];
          cy += r[i + 1];
        }
        cx /= r.length / 2;
        cy /= r.length / 2;
        if (!inRing(cx, cy, outer)) continue;
        const lv = Math.max(1, b.levels ?? 2);
        const zg = g.zf(cx, cy);
        const H = lv * 3;
        const ccw = signedArea(r) > 0;
        const n = r.length / 2;
        let walls = '';
        let side = '';
        let roof = '';
        for (let i = 0; i < n; i++) {
          const ax = r[2 * i];
          const ay = r[2 * i + 1];
          const bx = r[2 * ((i + 1) % n)];
          const by = r[2 * ((i + 1) % n) + 1];
          const tp = g.P3(ax, ay, zg + H);
          roof += `${i ? 'L' : 'M'}${tp[0].toFixed(1)} ${tp[1].toFixed(1)}`;
          let nx = by - ay;
          let ny = -(bx - ax);
          if (!ccw) {
            nx = -nx;
            ny = -ny;
          }
          if (nx - ny <= 0) continue;
          const p1 = g.P3(ax, ay, zg + H);
          const p2 = g.P3(bx, by, zg + H);
          const p3 = g.P3(bx, by, zg);
          const p4 = g.P3(ax, ay, zg);
          const q = `M${p1[0].toFixed(1)} ${p1[1].toFixed(1)}L${p2[0].toFixed(1)} ${p2[1].toFixed(1)}L${p3[0].toFixed(1)} ${p3[1].toFixed(1)}L${p4[0].toFixed(1)} ${p4[1].toFixed(1)}Z`;
          // nach Osten gewandte Wände heller als die nach Süden
          if (nx > -ny) walls += q;
          else side += q;
        }
        const k = lv <= 2 ? 1 : lv <= 4 ? 2 : lv <= 6 ? 3 : lv <= 9 ? 4 : 5;
        out.push({ walls, side, roof: roof + 'Z', k, depth: g.P3(cx, cy, 0)[1] });
      }
      return out.sort((a, b) => a.depth - b.depth);
    })
  );

  /** Erschließung: Straßenbahn dunkel gestrichelt, Eisenbahn dünn grau; parallele Gleise gebündelt (wie Netz & Struktur) */
  const transit = $derived.by(() => {
    const lines = map.structure.transit.lines;
    const pick = (kinds: string[]) => {
      const sel = lines.filter((l) => kinds.includes(l.kind));
      return mergeParallel(sel.map((l) => l.pts), 25).map((i) => flatPath(sel[i].pts, false)).join('');
    };
    return {
      tram: warp('tram', pick(['tram', 'light_rail', 'subway'])),
      rail: warp('rail', pick(['rail'])),
      bus: warp('bus', pick(['bus']))
    };
  });
  /** Haltestellen in der 10-Minuten-Fläche (ÖPNV-Ebene: alle, mit 300-m-Einzugskreis; Erschließung: nur Schiene) */
  const stops = $derived(
    once('stops', () =>
      map.structure.transit.stops
        .filter((st) => inRing(st.at[0], st.at[1], outer))
        .map((st) => ({ ...st, p: geo.P3(st.at[0], st.at[1], geo.zf(st.at[0], st.at[1])) }))
    )
  );
  const catchment = $derived(
    once('catch', () => {
      let d = '';
      for (const st of map.structure.transit.stops) {
        if (!inRing(st.at[0], st.at[1], outer)) continue;
        const c: number[] = [];
        for (let i = 0; i < 40; i++) c.push(st.at[0] + Math.cos((i / 40) * 2 * Math.PI) * 300, st.at[1] + Math.sin((i / 40) * 2 * Math.PI) * 300);
        d += flatPath(c, true);
      }
      return warpPath(d, geo.P, 30);
    })
  );
  /** Erreichbarkeit zu Fuß: 15, 10, 5 Minuten (unten nach oben) */
  const reachBands = $derived(
    once('reach', () =>
      cleanIsochrones(map.reach.walk)
        .slice()
        .sort((a, b) => b.minutes - a.minutes)
        .map((i) => ({ minutes: i.minutes, d: warpPath(ringsPath(i.rings), geo.P, 20) }))
    )
  );
  /** Ziele der Versorgung in der 10-Minuten-Fläche, je Thema gefärbt */
  const poiDots = $derived(
    once('pois', () =>
      map.pois.filter((p) => inRing(p.at[0], p.at[1], outer)).map((p) => ({ id: p.id, color: MAP_GROUP_COLOR[p.group], p: geo.P3(p.at[0], p.at[1], geo.zf(p.at[0], p.at[1])) }))
    )
  );
  const barriers = $derived(once('barriers', () => warpPath(map.structure.barriers.map((b) => flatPath(b.pts, false)).join(''), geo.P, 20)));
  const bridges = $derived(once('bridges', () => map.structure.bridges.filter((b) => inRing(b.at[0], b.at[1], outer)).map((b) => geo.P3(b.at[0], b.at[1], geo.zf(b.at[0], b.at[1])))));
  const trees = $derived(
    once('trees', () => {
      const tr = map.base.trees;
      const R = Math.max(0.8, 3.2 * geo.s);
      let d = '';
      for (let i = 0; i + 1 < tr.length; i += 2) {
        if (!inRing(tr[i], tr[i + 1], outer)) continue;
        const p = geo.P3(tr[i], tr[i + 1], geo.zf(tr[i], tr[i + 1]));
        d += `M${(p[0] - R).toFixed(1)} ${p[1].toFixed(1)}a${R.toFixed(1)} ${R.toFixed(1)} 0 1 0 ${(2 * R).toFixed(1)} 0a${R.toFixed(1)} ${R.toFixed(1)} 0 1 0 ${(-2 * R).toFixed(1)} 0`;
      }
      return d;
    })
  );

  /**
   * Kartenbilder der Planungsebenen: in Dreieckskacheln auf das Relief gelegt (je Kachel eine affine Abbildung, beschnitten auf
   * das Dreieck); bei ebenem Gelände genügen zwei Dreiecke.
   */
  const rasterTiles = $derived.by(
    (() => {
      const g = geo;
      const out: { id: string; k: number; clip: string; m: string }[] = [];
      let bx0 = Infinity;
      let by0 = Infinity;
      let bx1 = -Infinity;
      let by1 = -Infinity;
      for (let i = 0; i + 1 < outer.length; i += 2) {
        bx0 = Math.min(bx0, outer[i]);
        bx1 = Math.max(bx1, outer[i]);
        by0 = Math.min(by0, outer[i + 1]);
        by1 = Math.max(by1, outer[i + 1]);
      }
      const N = g.exag > 0 ? 10 : 1;
      planning.forEach((r, k) => {
        const x0 = Math.max(r.rect.x0, bx0);
        const x1 = Math.min(r.rect.x1, bx1);
        const y0 = Math.max(r.rect.y0, by0);
        const y1 = Math.min(r.rect.y1, by1);
        if (x1 <= x0 || y1 <= y0) return;
        const q = (x: number, y: number): Pt => g.P3(x, y, g.zf(x, y));
        for (let j = 0; j < N; j++)
          for (let i = 0; i < N; i++) {
            const xa = x0 + ((x1 - x0) * i) / N;
            const xb = x0 + ((x1 - x0) * (i + 1)) / N;
            const ya = y0 + ((y1 - y0) * j) / N;
            const yb = y0 + ((y1 - y0) * (j + 1)) / N;
            const tris: [Pt, Pt, Pt][] = [
              [[xa, ya], [xb, ya], [xb, yb]],
              [[xa, ya], [xb, yb], [xa, yb]]
            ];
            tris.forEach((tri, ti) => {
              const src = tri.map(([x, y]) => [x, -y] as Pt) as [Pt, Pt, Pt];
              const dst = tri.map(([x, y]) => q(x, y)) as [Pt, Pt, Pt];
              const m = affineFrom(src, dst);
              if (!m) return;
              const cl = growTri(dst, N > 1 ? 0.4 : 0);
              out.push({
                id: `${uid}-pt${k}-${j}-${i}-${ti}`,
                k,
                clip: `M${cl.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}Z`,
                m: `matrix(${m.map((v) => +v.toFixed(5)).join(' ')})`
              });
            });
          }
      });
      return out;
    })
  );

  /** Grundstücksecken: die vier äußersten Punkte (Summe/Differenz der Koordinaten), im Umlauf NO, SO, SW, NW */
  const corners = $derived.by((): Pt[] => {
    const r = simplifyFlat(map.base.plot, 2, true);
    const pts: Pt[] = [];
    for (let i = 0; i + 1 < r.length; i += 2) pts.push([r[i], r[i + 1]]);
    if (pts.length <= 4) return pts;
    const pick = (f: (p: Pt) => number) => pts.reduce((a, b) => (f(b) > f(a) ? b : a));
    const out = [pick((p) => p[0] + p[1]), pick((p) => p[0] - p[1]), pick((p) => -p[0] - p[1]), pick((p) => p[1] - p[0])];
    return out.filter((p, i) => out.indexOf(p) === i);
  });
  /** Ecke auf Ebene 0 (Endlage) */
  const cornerAt = (c: Pt): Pt => geo.P3(c[0], c[1], geo.zf(c[0], c[1]));

  /** linkester Punkt des Rings (Ziel der Führungslinie), auf dem Gelände der Ebene 0 */
  const leftPoint = $derived.by((): Pt => {
    let best: Pt = [0, 0];
    let bx = Infinity;
    for (let i = 0; i + 1 < outer.length; i += 2) {
      const p = geo.P3(outer[i], outer[i + 1], geo.zf(outer[i], outer[i + 1]));
      if (p[0] < bx) {
        bx = p[0];
        best = p;
      }
    }
    return best;
  });

  // geschütztes Leerzeichen: Zahl und Einheit trennt der Umbruch nie
  const pct = (v: number) => `${formatNumber(v * 100, 0)}\u00a0%`;
  const USE_NAME: Record<BuildingUse, () => string> = {
    residential: () => t('Residential'),
    mixed: () => t('Mixed use'),
    commercial: () => t('Commercial'),
    public: () => t('Public'),
    other: () => t('Other')
  };
  const hasPlanning = $derived(planning.length > 0);
  /** Zahlen für die Untertitel – unabhängig vom Einpassen (die Titelspalte bestimmt die Lage des Stapels mit) */
  const counts = $derived.by(() => {
    let buildings = 0;
    for (const b of map.base.buildings) {
      if ((b.levels ?? 0) < 1 || b.ring.length < 6) continue;
      let cx = 0;
      let cy = 0;
      for (let i = 0; i + 1 < b.ring.length; i += 2) {
        cx += b.ring[i];
        cy += b.ring[i + 1];
      }
      if (inRing(cx / (b.ring.length / 2), cy / (b.ring.length / 2), outer)) buildings++;
    }
    return {
      buildings,
      stops: map.structure.transit.stops.filter((st) => inRing(st.at[0], st.at[1], outer)).length,
      pois: map.pois.filter((p) => inRing(p.at[0], p.at[1], outer)).length
    };
  });
  /** Überhöhung als Text: „Relief 3-fach überhöht“ (nur mit Höhenmodell und nennenswertem Relief) */
  const reliefNote = $derived.by(() => {
    const e = exagOf;
    if (!(e > 0) || zRange.max - zRange.min < 1) return '';
    if (Math.abs(e - 1) < 0.15) return t('relief true to scale');
    return e > 1 ? t('relief {a}× exaggerated', { a: formatNumber(e, e < 3 ? 1 : 0) }) : t('relief flattened to {a}×', { a: formatNumber(e, 1) });
  });
  const sub = $derived.by((): Record<LayerSheet, string> => {
    const u = map.layers.useShare500;
    const { buildings: nB, stops: stopsIn, pois: nP } = counts;
    return {
      planning: planningNote ?? t('Site and planning context'),
      heights: nB
        ? t('{n} building(s) as volumes, true to scale', { n: nB })
        : t('No storey data for the surroundings'),
      use: t('{a} within 500 m', { a: topUses(u).map(([k, v]) => `${USE_NAME[k]()} ${pct(v)}`).join(', ') }),
      access: t('Main roads, rail, stops'),
      transit: stopsIn ? t('{n} stop(s), catchment 300 m', { n: stopsIn }) : t('No stops in the 10-minute area'),
      reach: t('On foot in 5, 10 and 15 minutes'),
      supply: t('{n} destination(s) in the 10-minute area', { n: nP }),
      green: t('Green share {a} within 500 m', { a: pct(map.layers.greenShare500) }),
      water: map.base.water.length || map.base.waterLines.length ? t('Water bodies and watercourses') : t('No water in the 10-minute area'),
      barriers: t('Rail lines, wide waters, motorways'),
      ground:
        (terrain.state === 'ready'
          ? terrain.range !== undefined
            ? t('Contours, height difference {a}', { a: `${formatNumber(terrain.range, 1)}\u00a0m` })
            : t('Contours and water')
          : terrain.state === 'flat'
            ? t('Water; nearly flat terrain (height difference {a})', { a: `${formatNumber(terrain.range ?? 0, 1)}\u00a0m` })
            : terrain.state === 'loading'
              ? t('Water; terrain model is loading')
              : t('Water; no terrain model')) + (reliefNote ? `, ${reliefNote}` : '')
    };
  });
  /** Quellenzeile unter dem Untertitel, wo die Ebene fremde Daten zeigt (Kartenbilder, Höhenmodell) */
  const credit = $derived.by((): Partial<Record<LayerSheet, string>> => ({
    // Kartenbilder mit Quelle (Dienst/Lizenz), soweit der Katalog sie nennt
    planning: hasPlanning ? t('Map layers: {a}', { a: planning.map((r) => (r.attribution ? `${r.name} (${r.attribution})` : r.name)).join(', ') }) : undefined,
    ground: (terrain.state === 'ready' || terrain.state === 'flat') && terrain.credit ? t('Elevation data: {a}', { a: terrain.credit }) : undefined
  }));

  /** Hinweis, wenn Daten der Ebene fehlen (statt einer leeren Fläche, die wie „nichts vorhanden“ liest) */
  const missing = $derived.by((): Partial<Record<LayerSheet, string>> => ({
    // Bebauungspläne liegen dem Plan nicht als Geometrie bei; Kartenbilder gibt es nur, wo ein Planungsdienst den Ort abdeckt
    planning: hasPlanning ? undefined : hatch ? t('No planning geometry – hatch is indicative') : t('No planning data available'),
    // nur, wenn das Höhenmodell fehlt: nicht während des Ladens, nicht bei ebenem Gelände
    ground: terrain.state === 'none' || terrain.state === 'idle' ? t('No terrain model available') : undefined
  }));

  /* ---------------- Titelspalte ---------------- */
  const TITLE_PX = 15;
  const SUB_PX = 12;
  const NOTE_PX = 11.5;
  const CREDIT_PX = 10.5;
  /** Umbruchbreite der Untertitel (px) */
  const SUB_MAX = 170;
  /** Abstand Titelspalte → Stapel: 16 px Luft plus Führungslinie */
  const LEAD = 30;
  /** Hinweis auf der Ebene: höchstens so breit (px), und nur, wenn rechts der Grundstückssäule so viel Platz ist */
  const NOTE_MAX = 190;
  const NOTE_MIN = 96;

  /** Zeilen je Ebene ohne die Hinweise (die kommen erst nach dem Einpassen dazu, falls auf der Ebene kein Platz ist) */
  const labelCol = $derived.by(() => {
    const x = 20; // = pad − 8
    let wMax = 0;
    for (const s of sheets) {
      wMax = Math.max(wMax, textWidth(sheetLabel(s), TITLE_PX) * 1.06);
      for (const l of wrapText(sub[s], SUB_MAX, SUB_PX)) wMax = Math.max(wMax, textWidth(l, SUB_PX));
      const c = credit[s];
      if (c) for (const l of wrapText(c, SUB_MAX, CREDIT_PX, 2)) wMax = Math.max(wMax, textWidth(l, CREDIT_PX));
      const m = missing[s];
      if (m) for (const l of wrapText(m, SUB_MAX, NOTE_PX)) wMax = Math.max(wMax, textWidth(l, NOTE_PX));
    }
    return { x, right: x + Math.min(wMax, SUB_MAX + 12) };
  });

  /** rechter Rand des Rings und Grundstücksecken in Bildschirm-x (je Ebene gleich, nur y verschoben) */
  const sheetXs = $derived.by(() => {
    let right = -Infinity;
    for (let i = 0; i + 1 < outer.length; i += 2) right = Math.max(right, isoProject([outer[i], outer[i + 1]], layout.s, 0, 0, layout.at, layout.f)[0]);
    let plotRight = isoProject([0, 0], layout.s, 0, 0, layout.at, layout.f)[0];
    for (const c of corners) plotRight = Math.max(plotRight, isoProject(c, layout.s, 0, 0, layout.at, layout.f)[0]);
    return { right, plotRight };
  });
  /** Verschiebung der Ebene i gegenüber Ebene 0 in Endlage (mit Aufklappen) */
  const dy = (i: number) => L.at[1] - layout.at[1] + i * L.gap;
  /** Grundstückssäule: zwischen je zwei Ebenen die Flächen zwischen den Grundstückskanten (ein Pfad – keine Doppeldeckung) */
  const pillar = $derived.by(() => {
    if (corners.length < 3) return '';
    const cs = corners.map(cornerAt);
    let d = '';
    for (let i = 0; i + 1 < sheets.length; i++)
      for (let k = 0; k < cs.length; k++) {
        const a = cs[k];
        const b = cs[(k + 1) % cs.length];
        const p = [
          [a[0], a[1] + dy(i)],
          [b[0], b[1] + dy(i)],
          [b[0], b[1] + dy(i + 1)],
          [a[0], a[1] + dy(i + 1)]
        ];
        d += `M${p.map((q) => `${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join('L')}Z`;
      }
    return d;
  });

  /** Hinweise: rechts der Grundstückssäule auf der Ebene, sonst als Zeilen in der Titelspalte */
  const notes = $derived.by(() => {
    const out: Partial<Record<LayerSheet, { onSheet: boolean; x: number; y: number; lines: string[] }>> = {};
    const x0 = sheetXs.plotRight + 14;
    const avail = sheetXs.right - 14 - x0;
    sheets.forEach((s, i) => {
      const m = missing[s];
      if (!m) return;
      if (avail >= NOTE_MIN && layout.gap >= 34) {
        const c = geo.P3(0, 0, geo.zf(0, 0));
        const x = x0 + i * layout.fx;
        out[s] = { onSheet: true, x, y: c[1] + dy(i) + 5, lines: wrapText(m, Math.min(NOTE_MAX, avail), NOTE_PX, 2) };
      } else out[s] = { onSheet: false, x: 0, y: 0, lines: wrapText(m, SUB_MAX, NOTE_PX, 2) };
    });
    return out;
  });

  /**
   * Zeilen der Titelspalte je Ebene; reicht der Ebenenabstand nicht, entfallen erst Quellenzeile, dann Hinweis, dann wird der
   * Untertitel einzeilig (gekürzt) – zwei Ebenen-Titel überdecken sich nie.
   */
  /** Abstand zwischen zwei Titelblöcken (Unterkante → Oberkante des nächsten Titels) */
  const ROW_GAP = 8;
  /** Titelblock: Titel (Oberkante 15 px über y) plus Zeilen; nötiger Abstand bis zum nächsten y */
  const rowStep = (r: { subL: string[]; noteL: string[]; creditL: string[] }) =>
    18 + ROW_GAP + r.subL.length * 14 + r.noteL.length * 13 + r.creditL.length * 12;
  /**
   * Zeilen der Titelspalte je Ebene und ihre Lage. Jeder Titel möchte auf Höhe seiner Ebene stehen (linkester Punkt); reicht
   * der Platz nicht (enger Fächer, viele Ebenen), entfallen erst Quellenzeile, dann Hinweis, dann wird der Untertitel kürzer
   * (bis einzeilig, dann ganz ohne). Danach werden die Blöcke von oben nach unten geschoben, bis keiner den nächsten berührt,
   * und – falls sie unten über den Rahmen liefen – von unten wieder hoch. Die Führungslinien laufen dann schräg zur Ebene;
   * da die Reihenfolge gleich bleibt, kreuzen sie sich nie. Zwei Titel überdecken sich damit nie (Nutzer 04.12.2026).
   */
  const rows = $derived.by(() => {
    const n = sheets.length;
    const yTop = layout.topPad + 4;
    // unten links liegt der Knopf „Zum Grundstück“: Titelspalte endet darüber
    const yBot = h - 52;
    const want = sheets.map((_, i) => leftPoint[1] + i * layout.gap);
    // Platz je Block: der Ebenenabstand, mindestens der gleichmäßig verteilte Rahmen
    const span = Math.max(want[n - 1] ?? yTop, yBot) - Math.min(want[0] ?? yTop, yTop);
    const per = Math.max(layout.gap, n > 1 ? span / n : span);
    const out = sheets.map((s) => {
      const room = per - 18 - ROW_GAP;
      let subL = wrapText(sub[s], SUB_MAX, SUB_PX, 3);
      let creditL = credit[s] ? wrapText(credit[s]!, SUB_MAX, CREDIT_PX, 2) : [];
      const nt = notes[s];
      let noteL = nt && !nt.onSheet ? nt.lines : [];
      const hgt = () => subL.length * 14 + noteL.length * 13 + creditL.length * 12;
      if (hgt() > room) subL = wrapText(sub[s], SUB_MAX, SUB_PX, 2);
      if (hgt() > room) creditL = creditL.slice(0, 1);
      if (hgt() > room) creditL = [];
      if (hgt() > room) noteL = noteL.slice(0, 1);
      if (hgt() > room) subL = wrapText(sub[s], SUB_MAX, SUB_PX, 1);
      if (hgt() > room) noteL = [];
      if (hgt() > room) subL = [];
      return { s, subL, noteL, creditL, y: 0 };
    });
    // nach unten schieben, dann von unten begrenzen
    for (let i = 0; i < n; i++) out[i].y = Math.max(i ? out[i - 1].y + rowStep(out[i - 1]) : yTop, want[i]);
    const lastBottom = (i: number) => out[i].y + rowStep(out[i]) - ROW_GAP;
    if (n && lastBottom(n - 1) > yBot) {
      out[n - 1].y -= lastBottom(n - 1) - yBot;
      for (let i = n - 2; i >= 0; i--) out[i].y = Math.min(out[i].y, out[i + 1].y - rowStep(out[i]));
    }
    return out;
  });

  // Zeichenreihenfolge: unterste Ebene zuerst
  const order = $derived(sheets.map((s, i) => ({ s, i })).reverse());
</script>

<g class="layers">
  <defs>
    <clipPath id="{uid}-clip"><path d={surface.clipD} /></clipPath>
    <!-- Schraffur in Bildpunkten (die Ebenen sind bereits abgebildet): etwa 6 px Abstand -->
    <pattern id="{uid}-lhatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="6" class="plan-hatch" stroke-width="0.9" />
    </pattern>
    {#each planning as r, k (r.id)}
      <image id="{uid}-pr{k}" href={r.href} x={r.rect.x0} y={-r.rect.y1} width={r.rect.x1 - r.rect.x0} height={r.rect.y1 - r.rect.y0} preserveAspectRatio="none" />
    {/each}
    {#if sheets.includes('planning')}
      {#each rasterTiles as tl (tl.id)}<clipPath id={tl.id}><path d={tl.clip} /></clipPath>{/each}
    {/if}
  </defs>
  {#each order as { s, i } (s)}
    <g class="lay-g" transform="translate(0 {dy(i).toFixed(1)})" data-sheet={s}>
      <path d={surface.clipD} class="sheet-bg" vector-effect="non-scaling-stroke" />
      <g clip-path="url(#{uid}-clip)">
        <!-- Hangschattierung: auf „Gelände“ kräftig, sonst zart -->
        <g class="hs" class:hs-strong={s === 'ground'}>
          {#each surface.shade.dark as d, k (k)}{#if d}<path {d} class="hs-d hs-d{k}" vector-effect="non-scaling-stroke" />{/if}{/each}
          {#each surface.shade.light as d, k (k)}{#if d}<path {d} class="hs-l hs-l{k}" vector-effect="non-scaling-stroke" />{/if}{/each}
        </g>
        {#if s === 'planning'}
          {#if hatch && !hasPlanning}
            <!-- orientierend: im Zusammenhang bebauter Ortsteil (§ 34) bzw. Bebauungsplan (§ 30) – bis Planungsdaten vorliegen -->
            <path d={surface.clipD} fill="url(#{uid}-lhatch)" class="plan-area" vector-effect="non-scaling-stroke" />
          {/if}
          {#if hasPlanning}
            <!-- Kartenbild des Planungsdienstes in dessen Farben, in Dreieckskacheln auf das Relief gelegt -->
            <g class="plan-raster">
              {#each rasterTiles as tl (tl.id)}
                <g clip-path="url(#{tl.id})"><use href="#{uid}-pr{tl.k}" transform={tl.m} /></g>
              {/each}
            </g>
          {/if}
          <path d={warp('ghost', paths.buildings)} class="u-ghost" vector-effect="non-scaling-stroke" />
          <path d={warp('plot', paths.plot, 10)} class="m-plot" vector-effect="non-scaling-stroke" />
          <path d={warp('plot', paths.plot, 10)} class="m-plot-l" vector-effect="non-scaling-stroke" />
        {:else if s === 'heights'}
          <path d={warp('ghost', paths.buildings)} class="u-ghost" vector-effect="non-scaling-stroke" />
          <path d={warp('plot', paths.plot, 10)} class="m-plot" vector-effect="non-scaling-stroke" />
        {:else if s === 'use'}
          {#each USES as u (u)}
            <path d={warp('use-' + u, paths.buildingsByUse[u])} class="u-b u-{u}" vector-effect="non-scaling-stroke" />
          {/each}
          <path d={warp('plot', paths.plot, 10)} class="m-plot" vector-effect="non-scaling-stroke" />
        {:else if s === 'access'}
          {#each paths.streets as st (st.cls)}
            <path d={warp('st-' + st.cls, st.d)} class="m-st m-st-access" stroke-width={['primary', 'secondary', 'motorway'].includes(st.cls) ? 2.2 : 1.2} vector-effect="non-scaling-stroke" />
          {/each}
          <path d={warp('axes', axes.map((a) => flatPath(a.pts, false)).join(''))} class="axis" stroke-width="3" vector-effect="non-scaling-stroke" />
          <path d={transit.rail} class="rail-l" stroke-width="1" vector-effect="non-scaling-stroke" />
          <path d={transit.tram} class="tram" stroke-width="1.6" vector-effect="non-scaling-stroke" />
          {#each stops as st (st.id)}
            {#if st.kind !== 'bus'}<circle cx={st.p[0]} cy={st.p[1]} r="4.5" class="stop" vector-effect="non-scaling-stroke" />{/if}
          {/each}
          <!-- Trefferflächen wie auf der ÖPNV-Ebene (nur die hier gezeichneten Bahn-/Straßenbahnhalte) -->
          {#each stops as st (st.id)}
            {#if st.kind !== 'bus'}<circle cx={st.p[0]} cy={st.p[1]} r="9" class="stop-hit" data-stop={st.id} data-x={st.at[0]} data-y={st.at[1]} data-kind={st.kind} data-name={st.name ?? ''}><title>{st.name ?? ''}</title></circle>{/if}
          {/each}
          <path d={warp('plot', paths.plot, 10)} class="m-plot" vector-effect="non-scaling-stroke" />
        {:else if s === 'transit'}
          <path d={catchment} class="catch" vector-effect="non-scaling-stroke" />
          <path d={transit.bus} class="bus-l" stroke-width="1" vector-effect="non-scaling-stroke" />
          <path d={transit.rail} class="rail-l" stroke-width="1" vector-effect="non-scaling-stroke" />
          <path d={transit.tram} class="tram" stroke-width="1.6" vector-effect="non-scaling-stroke" />
          {#each stops as st (st.id)}
            <circle cx={st.p[0]} cy={st.p[1]} r={st.kind === 'bus' ? 3 : 4.5} class="stop" class:stop-bus={st.kind === 'bus'} vector-effect="non-scaling-stroke" />
          {/each}
          <!-- Trefferflächen: Klick zeigt Linien und Takt (LocationMap → TransitStopCard) -->
          {#each stops as st (st.id)}
            <circle cx={st.p[0]} cy={st.p[1]} r="9" class="stop-hit" data-stop={st.id} data-x={st.at[0]} data-y={st.at[1]} data-kind={st.kind} data-name={st.name ?? ''}><title>{st.name ?? ''}</title></circle>
          {/each}
          <path d={warp('plot', paths.plot, 10)} class="m-plot" vector-effect="non-scaling-stroke" />
        {:else if s === 'reach'}
          {#each reachBands as b (b.minutes)}
            <path d={b.d} class="reach-band reach-{b.minutes}" vector-effect="non-scaling-stroke" />
          {/each}
          <path d={warp('plot', paths.plot, 10)} class="m-plot" vector-effect="non-scaling-stroke" />
        {:else if s === 'supply'}
          <path d={warp('ghost', paths.buildings)} class="u-ghost" vector-effect="non-scaling-stroke" />
          {#each poiDots as p (p.id)}
            <circle cx={p.p[0]} cy={p.p[1]} r="3.2" class="poi-dot" style:fill={p.color} vector-effect="non-scaling-stroke" />
          {/each}
          <path d={warp('plot', paths.plot, 10)} class="m-plot" vector-effect="non-scaling-stroke" />
        {:else if s === 'green'}
          <path d={warp('water', paths.water)} class="m-water" vector-effect="non-scaling-stroke" />
          <path d={warp('green', paths.green)} class="m-green" vector-effect="non-scaling-stroke" />
          <path d={trees} class="m-tree" vector-effect="non-scaling-stroke" />
          <path d={warp('plot', paths.plot, 10)} class="m-plot-l" vector-effect="non-scaling-stroke" />
        {:else if s === 'water'}
          <path d={warp('water', paths.water)} class="m-water" vector-effect="non-scaling-stroke" />
          {#each paths.waterLines as wl (wl.width)}
            <path d={warp('wl-' + wl.width, wl.d)} class="m-water-l" stroke-width={Math.max(1, wl.width * layout.s)} vector-effect="non-scaling-stroke" />
          {/each}
          <path d={warp('plot', paths.plot, 10)} class="m-plot-l" vector-effect="non-scaling-stroke" />
        {:else if s === 'barriers'}
          <path d={barriers} class="barrier-l" vector-effect="non-scaling-stroke" />
          {#each bridges as b, k (k)}<circle cx={b[0]} cy={b[1]} r="3.5" class="bridge-pt" vector-effect="non-scaling-stroke" />{/each}
          <path d={warp('plot', paths.plot, 10)} class="m-plot-l" vector-effect="non-scaling-stroke" />
        {:else if s === 'ground'}
          <path d={warp('contours', paths.contours)} class="contour" vector-effect="non-scaling-stroke" />
          <path d={warp('contoursMajor', paths.contoursMajor)} class="contour major" vector-effect="non-scaling-stroke" />
          <path d={warp('water', paths.water)} class="m-water" vector-effect="non-scaling-stroke" />
          {#each paths.waterLines as wl (wl.width)}
            <path d={warp('wl-' + wl.width, wl.d)} class="m-water-l" stroke-width={Math.max(1, wl.width * layout.s)} vector-effect="non-scaling-stroke" />
          {/each}
          <path d={warp('plot', paths.plot, 10)} class="m-plot-l" vector-effect="non-scaling-stroke" />
        {/if}
      </g>
      {#if s === 'heights'}
        <!-- Körper ragen über den Rand der Ebene hinaus nach oben: nicht beschnitten, nur Gebäude mit Mitte in der Fläche -->
        <g class="hb">
          {#each volumes as v, k (k)}
            <path d={v.side} class="hb-s hb{v.k}" vector-effect="non-scaling-stroke" /><path d={v.walls} class="hb-w hb{v.k}" vector-effect="non-scaling-stroke" /><path d={v.roof} class="hb-r hb{v.k}" vector-effect="non-scaling-stroke" />
          {/each}
        </g>
      {/if}
      <path d={surface.clipD} class="sheet-l" vector-effect="non-scaling-stroke" />
    </g>
    {#if notes[s]?.onSheet}
      {@const nt = notes[s]!}
      <text x={nt.x} y={nt.y} class="note-t lay-note">
        {#each nt.lines as ln, li (li)}<tspan x={nt.x} dy={li ? 13 : 0}>{ln}</tspan>{/each}
      </text>
    {/if}
  {/each}

  <!-- Grundstückssäule und Verbindungen durch die Grundstücksecken -->
  <path d={pillar} class="pillar" vector-effect="non-scaling-stroke" />
  {#each corners as c, ci (ci)}
    {@const p = cornerAt(c)}
    {#each sheets.slice(0, -1) as _s, i (i)}
      <line x1={p[0]} y1={p[1] + dy(i)} x2={p[0]} y2={p[1] + dy(i + 1)} class="conn" vector-effect="non-scaling-stroke" />
    {/each}
  {/each}

  <!-- Titel links mit Führungslinie (an der Endlage; blenden gegen Ende des Aufklappens ein) -->
  <g opacity={Math.max(0, Math.min(1, (open.current - 0.55) / 0.45))}>
  {#each rows as row, i (row.s)}
    {@const LP = [leftPoint[0], leftPoint[1] + i * layout.gap]}
    {@const y = row.y}
    {@const x = labelCol.x}
    <line x1={layout.labelRight + 6} y1={y} x2={LP[0] - 6} y2={LP[1]} class="lay-ln" vector-effect="non-scaling-stroke" />
    <text {x} y={y - 3} class="lay-t">{sheetLabel(row.s)}</text>
    {#each row.subL as ln, li (li)}<text {x} y={y + 13 + li * 14} class="lay-s">{ln}</text>{/each}
    {#each row.noteL as ln, li (li)}<text {x} y={y + 13 + row.subL.length * 14 + li * 13} class="note-t lay-note off">{ln}</text>{/each}
    {#each row.creditL as ln, li (li)}<text {x} y={y + 12 + row.subL.length * 14 + row.noteL.length * 13 + li * 12} class="lay-c">{ln}</text>{/each}
  {/each}
  </g>
</g>
