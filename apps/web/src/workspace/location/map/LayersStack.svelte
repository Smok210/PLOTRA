<script lang="ts">
  // Standort-Tool (Dok. 59), Ansicht „Schichten“: die aktiven Ebenen als Explosionsdarstellung übereinander (isometrisch,
  // oberste zuerst genannt, von unten nach oben gezeichnet), jede auf die 10-Minuten-Fläche zu Fuß beschnitten. Gestrichelte
  // Verbindungen durch die Grundstücksecken führen das Grundstück durch alle Ebenen; links Titel und Untertitel mit
  // Führungslinie. Eingepasst ohne Beschnitt (meet), unabhängig von Verschieben und Zoomen des Plans.
  // Umriss: die 10-Minuten-Fläche geglättet (layerClipRings: ohne Straßenfinger und Inseln), damit der Stapel ruhig liest und
  // die Führungslinien an einem echten Rand ansetzen. Die Ebenen überdecken sich nur zu gut einem Drittel.
  // `avoid`: Bildschirmfläche, die der Stapel freilassen muss (Legende unten rechts) – erst verschieben, dann verkleinern.
  // Fehlende Daten (kein Geländemodell, keine Planungsgeometrie) stehen als Hinweis auf der Ebene selbst, nicht nur im Titel –
  // rechts neben der Grundstückssäule, damit sie keine Verbindungslinie kreuzen; ist dort kein Platz, unter dem Titel.
  // Titelspalte: Untertitel umbrochen (≈ 170 px), ihre Breite bestimmt, wo der Stapel frühestens beginnt (≥ 16 px Luft).
  // Inhalte, die der Plan nicht mitbringt (siteMapContext): Höhenlinien aus map.base.contours, sonst aus dem nachgeladenen
  // Höhenmodell (auch ohne Ergänzung durch LocationMap); Kartenbilder der Planungsebenen als Maske in einem Ton der Karte
  // (`planning`). „Kein Geländemodell“ steht nur, wenn das Höhenmodell wirklich fehlt – nicht während es lädt und nicht bei
  // ebenem Gelände (dann ohne Linien, aber mit Höhenunterschied).
  import type { BuildingUse, SiteMap, StructAxis } from '../../../lib/workspace/siteMapTypes';
  import { siteMapContext, TERRAIN_CREDIT, type PlanningRaster, type TerrainState } from '../../../lib/workspace/siteMapContext.svelte';
  import { sheetLabel, type LayerSheet } from '../../../lib/workspace/siteMap.svelte';
  import { t } from '../../../lib/i18n/index.svelte';
  import {
    basePaths,
    flatPath,
    isoBounds,
    isoProject,
    isoTransform,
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
    type Box,
    type Pt
  } from '../../../lib/workspace/siteMapDraw';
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
    animate = false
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
  } = $props();

  const clip = $derived(layerClipRings(map.reach));
  const clipD = $derived(ringsPath(clip));
  const outer = $derived(largestRing(clip));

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
    const gapF = 0.78;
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
    const s = Math.max(0.01, Math.min(availW / (b1.w * spanW), availH / (b1.h * spanH)));
    const base = { labelW, pad, topPad, f, labelRight: labelCol.right };
    // Stapel rechts in seinem Feld mittig; trifft er die freizuhaltende Fläche: nach links/oben rücken, sonst schrittweise kleiner
    let best: { s: number; gap: number; fx: number; at: Pt } | null = null;
    for (const shrink of avoid ? [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64] : [1]) {
      const ss = s * shrink;
      const gap = b1.h * ss * gapF;
      const fx = -b1.w * ss * fanF;
      const bs = isoBounds(outer, n, ss, gap, f, fx);
      const x0 = labelW + pad - bs.x;
      const y0 = topPad - bs.y;
      const cx = x0 + (availW - bs.w) / 2;
      const cy = y0 + (availH - bs.h) / 2;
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
  const axisD = $derived(axes.map((a) => flatPath(a.pts, false)).join(''));
  /** Erschließung: Straßenbahn dunkel gestrichelt, Eisenbahn dünn grau; parallele Gleise gebündelt (wie Netz & Struktur) */
  const transit = $derived.by(() => {
    const lines = map.structure.transit.lines;
    const pick = (kinds: string[]) => {
      const sel = lines.filter((l) => kinds.includes(l.kind));
      return mergeParallel(sel.map((l) => l.pts), 25).map((i) => flatPath(sel[i].pts, false)).join('');
    };
    return { tram: pick(['tram', 'light_rail', 'subway']), rail: pick(['rail']) };
  });
  const hatch = $derived(planningPara === '30' || planningPara === '34');

  /** Grundstücksecken: die vier äußersten Punkte (Summe/Differenz der Koordinaten) */
  const corners = $derived.by((): Pt[] => {
    const r = simplifyFlat(map.base.plot, 2, true);
    const pts: Pt[] = [];
    for (let i = 0; i + 1 < r.length; i += 2) pts.push([r[i], r[i + 1]]);
    if (pts.length <= 4) return pts;
    const pick = (f: (p: Pt) => number) => pts.reduce((a, b) => (f(b) > f(a) ? b : a));
    const out = [pick((p) => p[0] + p[1]), pick((p) => p[0] - p[1]), pick((p) => -p[0] - p[1]), pick((p) => p[1] - p[0])];
    return out.filter((p, i) => out.indexOf(p) === i);
  });

  /** linkester Punkt des Rings je Ebene (Ziel der Führungslinie) */
  const leftPoint = $derived.by((): Pt => {
    let best: Pt = [0, 0];
    let bx = Infinity;
    for (let i = 0; i + 1 < outer.length; i += 2) {
      const p = isoProject([outer[i], outer[i + 1]], layout.s, 0, 0, [0, 0], layout.f);
      if (p[0] < bx) {
        bx = p[0];
        best = [outer[i], outer[i + 1]];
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
  const sub = $derived.by((): Record<LayerSheet, string> => {
    const u = map.layers.useShare500;
    return {
      planning: planningNote ?? t('Site and planning context'),
      use: t('{a} within 500 m', { a: topUses(u).map(([k, v]) => `${USE_NAME[k]()} ${pct(v)}`).join(', ') }),
      access: t('Main roads, rail, stops'),
      green: t('Green share {a} within 500 m', { a: pct(map.layers.greenShare500) }),
      ground:
        terrain.state === 'ready'
          ? terrain.range !== undefined
            ? t('Contours, height difference {a}', { a: `${formatNumber(terrain.range, 1)}\u00a0m` })
            : t('Contours and water')
          : terrain.state === 'flat'
            ? t('Water; nearly flat terrain (height difference {a})', { a: `${formatNumber(terrain.range ?? 0, 1)}\u00a0m` })
            : terrain.state === 'loading'
              ? t('Water; terrain model is loading')
              : t('Water; no terrain model')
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

  /** Hinweise: rechts der Grundstückssäule auf der Ebene, sonst als Zeilen in der Titelspalte */
  const notes = $derived.by(() => {
    const out: Partial<Record<LayerSheet, { onSheet: boolean; x: number; y: number; lines: string[] }>> = {};
    const x0 = sheetXs.plotRight + 14;
    const avail = sheetXs.right - 14 - x0;
    sheets.forEach((s, i) => {
      const m = missing[s];
      if (!m) return;
      if (avail >= NOTE_MIN) {
        const c = isoProject([0, 0], L.s, i, L.gap, L.at, L.f, L.fx);
        const x = x0 + i * layout.fx;
        out[s] = { onSheet: true, x, y: c[1] + 5, lines: wrapText(m, Math.min(NOTE_MAX, avail), NOTE_PX, 2) };
      } else out[s] = { onSheet: false, x: 0, y: 0, lines: wrapText(m, SUB_MAX, NOTE_PX, 2) };
    });
    return out;
  });

  /**
   * Zeilen der Titelspalte je Ebene; reicht der Ebenenabstand nicht, entfallen erst Quellenzeile, dann Hinweis, dann wird der
   * Untertitel einzeilig (gekürzt) – zwei Ebenen-Titel überdecken sich nie.
   */
  const rows = $derived.by(() =>
    sheets.map((s) => {
      const room = layout.gap - 22; // Platz unter dem Titel bis zum nächsten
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
      return { s, subL, noteL, creditL };
    })
  );

  // Zeichenreihenfolge: unterste Ebene zuerst
  const order = $derived(sheets.map((s, i) => ({ s, i })).reverse());
</script>

<g class="layers">
  <defs>
    <clipPath id="{uid}-clip"><path d={clipD} /></clipPath>
    <!-- Schraffur in Planmetern, so bemessen, dass sie nach der Skalierung etwa 6 px Abstand hat -->
    <pattern id="{uid}-lhatch" patternUnits="userSpaceOnUse" width={6 / layout.s} height={6 / layout.s} patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2={6 / layout.s} class="plan-hatch" stroke-width={0.9 / layout.s} />
    </pattern>
  </defs>
  {#each order as { s, i } (s)}
    <g transform={isoTransform(L.s, i, L.gap, L.at, L.f, L.fx)} data-sheet={s}>
      <path d={clipD} class="sheet-bg" />
      <g clip-path="url(#{uid}-clip)">
        {#if s === 'planning'}
          {#if hatch && !hasPlanning}
            <!-- orientierend: im Zusammenhang bebauter Ortsteil (§ 34) bzw. Bebauungsplan (§ 30) – bis Planungsdaten vorliegen -->
            <path d={clipD} fill="url(#{uid}-lhatch)" class="plan-area" />
          {/if}
          {#each planning as r (r.id)}
            <!-- Kartenbild des Planungsdienstes in dessen Farben, wie die Ebene in der 3D-Ansicht (z. B. Dresden: rot in Kraft, blau im Verfahren) -->
            <image href={r.href} x={r.rect.x0} y={-r.rect.y1} width={r.rect.x1 - r.rect.x0} height={r.rect.y1 - r.rect.y0} preserveAspectRatio="none" class="plan-raster" />
          {/each}
          <path d={paths.buildings} class="u-ghost" vector-effect="non-scaling-stroke" />
          <path d={paths.plot} class="m-plot" />
          <path d={paths.plot} class="m-plot-l" vector-effect="non-scaling-stroke" />
        {:else if s === 'use'}
          <path d={paths.buildingsByUse.residential} class="u-b u-residential" vector-effect="non-scaling-stroke" />
          <path d={paths.buildingsByUse.mixed} class="u-b u-mixed" vector-effect="non-scaling-stroke" />
          <path d={paths.buildingsByUse.commercial} class="u-b u-commercial" vector-effect="non-scaling-stroke" />
          <path d={paths.buildingsByUse.public} class="u-b u-public" vector-effect="non-scaling-stroke" />
          <path d={paths.buildingsByUse.other} class="u-b u-other" vector-effect="non-scaling-stroke" />
          <path d={paths.plot} class="m-plot" />
        {:else if s === 'access'}
          {#each paths.streets as st (st.cls)}
            <path d={st.d} class="m-st m-st-access" stroke-width={['primary', 'secondary', 'motorway'].includes(st.cls) ? 2.2 : 1.2} vector-effect="non-scaling-stroke" />
          {/each}
          <path d={axisD} class="axis" stroke-width="3" vector-effect="non-scaling-stroke" />
          <path d={transit.rail} class="rail-l" stroke-width="1" vector-effect="non-scaling-stroke" />
          <path d={transit.tram} class="tram" stroke-width="1.6" vector-effect="non-scaling-stroke" />
          {#each map.structure.transit.stops as st (st.id)}
            {#if st.kind !== 'bus'}
              <circle cx={st.at[0]} cy={-st.at[1]} r={4.5 / layout.s} class="stop" vector-effect="non-scaling-stroke" />
            {/if}
          {/each}
          <path d={paths.plot} class="m-plot" />
        {:else if s === 'green'}
          <path d={paths.water} class="m-water" vector-effect="non-scaling-stroke" />
          <path d={paths.green} class="m-green" />
          <path d={paths.trees} class="m-tree" />
          <path d={paths.plot} class="m-plot-l" vector-effect="non-scaling-stroke" />
        {:else if s === 'ground'}
          <path d={paths.contours} class="contour" vector-effect="non-scaling-stroke" />
          <path d={paths.contoursMajor} class="contour major" vector-effect="non-scaling-stroke" />
          <path d={paths.water} class="m-water" vector-effect="non-scaling-stroke" />
          {#each paths.waterLines as wl (wl.width)}
            <path d={wl.d} class="m-water-l" stroke-width={Math.max(1, wl.width * layout.s)} vector-effect="non-scaling-stroke" />
          {/each}
          <path d={paths.plot} class="m-plot-l" vector-effect="non-scaling-stroke" />
        {/if}
      </g>
      <path d={clipD} class="sheet-l" vector-effect="non-scaling-stroke" />
    </g>
    {#if notes[s]?.onSheet}
      {@const nt = notes[s]!}
      <text x={nt.x} y={nt.y} class="note-t lay-note">
        {#each nt.lines as ln, li (li)}<tspan x={nt.x} dy={li ? 13 : 0}>{ln}</tspan>{/each}
      </text>
    {/if}
  {/each}

  <!-- Verbindungen durch die Grundstücksecken -->
  {#each corners as c, ci (ci)}
    {#each sheets.slice(0, -1) as _s, i (i)}
      {@const a = isoProject(c, L.s, i, L.gap, L.at, L.f, L.fx)}
      {@const b = isoProject(c, L.s, i + 1, L.gap, L.at, L.f, L.fx)}
      <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} class="conn" />
    {/each}
  {/each}

  <!-- Titel links mit Führungslinie (an der Endlage; blenden gegen Ende des Aufklappens ein) -->
  <g opacity={Math.max(0, Math.min(1, (open.current - 0.55) / 0.45))}>
  {#each rows as row, i (row.s)}
    {@const LP = isoProject(leftPoint, layout.s, i, layout.gap, layout.at, layout.f, layout.fx)}
    {@const y = Math.max(layout.topPad + 4, LP[1])}
    {@const x = labelCol.x}
    <line x1={layout.labelRight + 6} y1={y} x2={LP[0] - 6} y2={LP[1]} class="lay-ln" />
    <text {x} y={y - 3} class="lay-t">{sheetLabel(row.s)}</text>
    {#each row.subL as ln, li (li)}<text {x} y={y + 13 + li * 14} class="lay-s">{ln}</text>{/each}
    {#each row.noteL as ln, li (li)}<text {x} y={y + 13 + row.subL.length * 14 + li * 13} class="note-t lay-note off">{ln}</text>{/each}
    {#each row.creditL as ln, li (li)}<text {x} y={y + 12 + row.subL.length * 14 + row.noteL.length * 13 + li * 12} class="lay-c">{ln}</text>{/each}
  {/each}
  </g>
</g>
