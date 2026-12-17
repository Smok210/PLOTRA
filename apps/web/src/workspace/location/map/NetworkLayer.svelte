<script lang="ts">
  // Standort-Tool (Dok. 59), Ansicht „Netz & Struktur“: über dem blassen Schwarzplan Barrieren (zart), Grünzüge gepunktet mit
  // Pfeil, Bahn- und Buslinien gestrichelt mit Haltestellen, Hauptachsen kräftig violett mit Richtungspfeil, wo sie den
  // Ausschnitt verlassen, Knoten als Ring, Brücken, kurze Beschriftungen. Achsen und Grünzüge kommen schon mit den Änderungen
  // des Nutzers (applyEdits); im Werkzeug „Bearbeiten“ sind sie anklickbar (Auswahl → siteMap.selectedShape).
  // Linienarten: Straßenbahn/Stadtbahn/U-Bahn dunkel gestrichelt, Eisenbahn zurückhaltend grau mit Schwellen; parallele
  // Gleise (< 25 m) werden zu einer Linie gebündelt, damit Gleisfelder nicht als schwarzes Band die Achsen überdecken.
  // Beschriftungen nur mit Aussage (Liniennummer, Name), gekürzt, frei von Knoten, Haltestellen und Pins, im Ausschnitt.
  // Gewichtung (networkEmphasis): kräftig mit Pfeil nur Haupt- und Fernstraßenachsen sowie Nebenachsen, die die 10-Minuten-
  // Fläche berühren; übrige Nebenachsen zart ohne Pfeil, Erschließungsachsen erst beim Hineinzoomen (oder beim Bearbeiten).
  // Knotenringe nur im Nahbereich; Haltestellen als kleine Punkte auf der Linie (Ring heißt „Knoten“), die nächsten mit Namen.
  import type { Flat, StructAxis, StructCorridor, Structure } from '../../../lib/workspace/siteMapTypes';
  import {
    flatPath,
    mergeParallel,
    networkEmphasis,
    placeLabels,
    pointAlong,
    smoothPath,
    textWidth,
    truncateLabel,
    type Box,
    type LabelItem
  } from '../../../lib/workspace/siteMapDraw';
  import { t } from '../../../lib/i18n/index.svelte';

  let {
    structure,
    axes,
    corridors,
    k,
    uid,
    selectedShape = null,
    editable = false,
    onselectshape,
    obstacles = [],
    bounds = undefined,
    area = undefined,
    zoom = 1,
    pinned = []
  }: {
    structure: Structure;
    axes: StructAxis[];
    corridors: StructCorridor[];
    k: number;
    uid: string;
    selectedShape?: string | null;
    editable?: boolean;
    onselectshape?: (id: string | null) => void;
    obstacles?: Box[];
    /** sichtbarer Ausschnitt (Bildschirmebene) – Beschriftungen bleiben darin */
    bounds?: Box;
    /** Bezugsfläche für die Gewichtung der Nebenachsen (10-Minuten-Fläche zu Fuß) */
    area?: Flat[];
    /** Zoom relativ zum Einpassen */
    zoom?: number;
    /** vom Nutzer bearbeitete Achsen – nie ausblenden */
    pinned?: string[];
  } = $props();

  /** kräftige Achsen bleiben das stärkste Element; zarte treten als Netzandeutung zurück */
  const MAJOR_W: Record<StructAxis['cls'], number> = { motorway: 7.5, primary: 6.5, secondary: 6.5, tertiary: 5 };
  const MINOR_W = 2.5;
  const emph = $derived.by(() => {
    const pin = new Set(pinned);
    return networkEmphasis(structure, axes, { area, zoom, stopLabels: 6, keep: (id) => editable || id === selectedShape || pin.has(id) });
  });
  const axisD = $derived(emph.axes.map(({ a, tier }) => ({ a, tier, d: flatPath(a.pts, false, k) })));
  const stops = $derived(structure.transit.stops.map((s) => ({ s, label: emph.stopLabels.has(s.id) })));
  const corrD = $derived(corridors.map((c) => ({ c, d: smoothPath(c.pts, k) })));
  /** Linien je Art gebündelt (unabhängig vom Maßstab, daher eigener Zwischenschritt) */
  const merged = $derived.by(() => {
    const all = structure.transit.lines;
    const keep = new Set<number>();
    for (const kinds of [['rail'], ['tram', 'light_rail', 'subway'], ['bus']]) {
      const idx = all.map((l, i) => ({ l, i })).filter((x) => kinds.includes(x.l.kind));
      for (const j of mergeParallel(idx.map((x) => x.l.pts), kinds[0] === 'bus' ? 12 : 25)) keep.add(idx[j].i);
    }
    return all.filter((_, i) => keep.has(i));
  });
  const lines = $derived(merged.map((l) => ({ l, d: flatPath(l.pts, false, k) })));
  /** Liniennummern, die an einer Haltestelle vorbeiführen (gleiche Verkehrsart, bis 50 m) – für die Beschriftung am Halt */
  const STOP_LINE_M = 50;
  const modeOf = (kind: string) => (kind === 'bus' ? 'bus' : kind === 'rail' ? 'rail' : 'tram');
  function refsAt(st: Structure['transit']['stops'][number]): string[] {
    const out = new Set<string>();
    for (const l of structure.transit.lines) {
      if (!l.ref || modeOf(l.kind) !== modeOf(st.kind)) continue;
      // pts: flach [x0, y0, x1, y1, …]
      let near = false;
      for (let i = 2; i + 1 < l.pts.length && !near; i += 2) near = segDist(st.at, [l.pts[i - 2]!, l.pts[i - 1]!], [l.pts[i]!, l.pts[i + 1]!]) <= STOP_LINE_M;
      if (near) for (const r of l.ref.split(',')) if (r.trim() && !r.includes('…')) out.add(r.trim());
    }
    return [...out].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  }
  function segDist(p: [number, number], a: [number, number], b: [number, number]): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }
  /** beschriftete Haltestellen: Name + Linien; Linien, die so schon genannt sind, brauchen keine eigene Beschriftung */
  const stopTexts = $derived.by(() => {
    const m = new Map<string, string>();
    const covered = new Set<string>();
    for (const { s: st, label } of stops) {
      if (!label) continue;
      // Linien aus dem Fahrplan (Revision 6), sonst die OSM-Linien in der Nähe
      const refs = st.lines?.length ? st.lines : refsAt(st);
      for (const r of refs) covered.add(`${modeOf(st.kind)}|${r}`);
      const shown = refs.slice(0, 4).join(', ') + (refs.length > 4 ? ' …' : '');
      // Ortsvorsatz („Leipzig, …“) und Klammerzusatz weglassen; Art vor die Nummern („Straßenbahn 4, 9“)
      const name = st.name!.replace(/^[^,]{2,20},\s+/, '').replace(/\s*\(.*\)\s*$/, '');
      m.set(st.id, truncateLabel(name, 20) + (refs.length ? ` · ${transitName(st.kind)} ${shown}` : ''));
    }
    return { m, covered };
  });
  const lineClass = (kind: string) => (kind === 'bus' ? 'bus' : kind === 'rail' ? 'rail-l' : 'tram');
  const barriers = $derived(structure.barriers.map((b) => ({ b, d: flatPath(b.pts, false, k) })));

  const transitName = (kind: string) =>
    ({ tram: t('Tram'), rail: t('Rail'), subway: t('Subway'), light_rail: t('Light rail'), bus: t('Bus') })[kind] ?? kind;

  const labels = $derived.by(() => {
    const items: (LabelItem & { text: string; cls: string })[] = [];
    const add = (id: string, text: string, at: [number, number], prio: number, cls: string, off = 14) => {
      const x = at[0] * k;
      const y = -at[1] * k;
      const fs = cls.startsWith('b') ? 12.5 : 11.5;
      items.push({
        id,
        text,
        cls,
        x,
        y,
        w: textWidth(text, fs),
        h: fs + 1,
        prio,
        candidates: [
          { dx: 0, dy: off + 8, anchor: 'middle' },
          { dx: 0, dy: -off, anchor: 'middle' },
          { dx: off, dy: 4, anchor: 'start' },
          { dx: -off, dy: 4, anchor: 'end' },
          { dx: off, dy: off + 8, anchor: 'start' },
          { dx: -off, dy: -off, anchor: 'end' }
        ]
      });
    };
    // Linien: nur mit Liniennummer beschriften – „Bahn“ allein in der Mitte sagt nichts (die Art zeigt die Legende)
    const seen = new Set<string>();
    for (const { l } of lines) {
      if (!l.ref) continue;
      const name = `${transitName(l.kind)} ${l.ref}`;
      if (seen.has(name)) continue;
      seen.add(name);
      // Straßenbahn/Bus: schon an einer beschrifteten Haltestelle genannt → keine Beschriftung mitten auf der Strecke
      const parts = l.ref.split(',').map((r) => r.trim()).filter((r) => r && !r.includes('…'));
      if (l.kind !== 'rail' && parts.length && parts.every((r) => stopTexts.covered.has(`${modeOf(l.kind)}|${r}`))) continue;
      add(`tl-${name}`, name, pointAlong(l.pts, 0.5).at, l.kind === 'bus' ? 4 : 1, l.kind === 'rail' ? 'b' : 'b bt');
    }
    // Grünzüge: eigener Name oder „Grünzug“ + erste verbundene Fläche, gekürzt (voller Name im Tooltip der Trefferfläche)
    for (const { c } of corrD) {
      const text = corridorLabel(c);
      if (text) add(`c-${c.id}`, text, pointAlong(c.pts, 0.45).at, 2, 's', 12);
    }
    for (const { a, tier } of axisD) if (a.name && tier === 'major') add(`a-${a.id}`, truncateLabel(a.name), pointAlong(a.pts, 0.62).at, 3, 's', 12);
    // die nächsten Haltestellen mit Namen (kleiner Abstand zum Punkt)
    for (const { s: st, label } of stops) if (label) add(`st-${st.id}`, stopTexts.m.get(st.id) ?? truncateLabel(st.name!, 24), st.at, 2, 'st', 9);
    // Knoten, Haltestellen und Brücken freihalten
    const fixed: Box[] = [...obstacles];
    for (const n of emph.nodes) {
      const r = knotR(n.degree) + 3;
      fixed.push({ x: n.at[0] * k - r, y: -n.at[1] * k - r, w: 2 * r, h: 2 * r });
    }
    for (const st of structure.transit.stops) fixed.push({ x: st.at[0] * k - 6, y: -st.at[1] * k - 6, w: 12, h: 12 });
    for (const b of structure.bridges) fixed.push({ x: b.at[0] * k - 8, y: -b.at[1] * k - 7, w: 16, h: 14 });
    return placeLabels(items, fixed, bounds).map((p) => {
      const it = items.find((i) => i.id === p.id)!;
      return { ...p, text: it.text, cls: it.cls };
    });
  });

  function corridorLabel(c: StructCorridor): string | null {
    if (c.label) return truncateLabel(c.label);
    const first = c.links.find((n) => n && n.trim());
    return first ? truncateLabel(t('Green corridor {name}', { name: first })) : null;
  }
  const corridorTitle = (c: StructCorridor) => c.label ?? (c.links.length ? `${t('Green corridor')}: ${c.links.join(' – ')}` : t('Green corridor'));
  /** Knoten (Achsenkreuzung): kleine Raute, halbe Diagonale nach Zahl der Achsarme – tritt hinter die Haltestellen zurück */
  const knotR = (degree: number) => 4 + Math.min(6, degree) * 0.35;
  const diamond = (x: number, y: number, r: number) => `M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`;

  function pick(e: MouseEvent | KeyboardEvent, id: string) {
    if (!editable) return;
    e.stopPropagation();
    onselectshape?.(selectedShape === id ? null : id);
  }
  function key(e: KeyboardEvent, id: string) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(e, id);
    }
  }
</script>

<g class="network" class:editable>
  {#each barriers as { b, d }, i (i)}
    <path {d} class="barrier barrier-{b.kind}" />
  {/each}

  {#each corrD as { c, d } (c.id)}
    {#if selectedShape === c.id}<path {d} class="sel-halo" />{/if}
    <!-- Grünzug = Band ohne Richtung: kein Pfeil -->
    <path {d} class="corr"><title>{corridorTitle(c)}</title></path>
  {/each}

  {#each axisD as { a, tier, d } (a.id)}
    {#if selectedShape === a.id}<path {d} class="sel-halo" />{/if}
    <path
      {d}
      class="axis axis-{a.cls}"
      class:axis-minor={tier === 'minor'}
      stroke-width={tier === 'major' ? MAJOR_W[a.cls] : MINOR_W}
      marker-start={tier === 'major' && a.cutStart ? `url(#${uid}-arr-accent)` : undefined}
      marker-end={tier === 'major' && a.cutEnd ? `url(#${uid}-arr-accent)` : undefined}
    />
  {/each}

  {#each lines as { l, d }, i (i)}
    {#if l.kind === 'rail'}<path {d} class="rail-t" />{/if}
    <path {d} class={lineClass(l.kind)} />
  {/each}

  {#each structure.bridges as b, i (i)}
    <g transform="translate({b.at[0] * k} {-b.at[1] * k})" class="bridge">
      <path d="M-7 -6q7 4 14 0M-7 6q7 -4 14 0" />
    </g>
  {/each}

  {#each emph.nodes as n (n.id)}
    <path d={diamond(n.at[0] * k, -n.at[1] * k, knotR(n.degree))} class="knot"><title>{t('Node: main axes cross here')}</title></path>
  {/each}

  {#each stops as { s, label } (s.id)}
    <circle cx={s.at[0] * k} cy={-s.at[1] * k} r={s.kind === 'bus' ? 3.2 : 5} class="stop stop-{s.kind}" class:named={label}><title>{s.name ?? transitName(s.kind)}</title></circle>
  {/each}
  <!-- über den Knoten, damit Haltestellen sichtbar und anklickbar bleiben. Trefferflächen der Haltestellen: Klick zeigt Linien und Takt (LocationMap → TransitStopCard) -->
  {#each stops as { s } (s.id)}
    <circle cx={s.at[0] * k} cy={-s.at[1] * k} r="8" class="stop-hit" data-stop={s.id} data-x={s.at[0]} data-y={s.at[1]} data-kind={s.kind} data-name={s.name ?? ''}><title>{s.name ?? transitName(s.kind)}</title></circle>
  {/each}

  {#if editable}
    <!-- Trefferflächen zum Auswählen (breit, unsichtbar) -->
    {#each corrD as { c, d } (c.id)}
      <path
        {d}
        class="hit"
        role="button"
        tabindex="0"
        aria-label={corridorTitle(c)}
        aria-pressed={selectedShape === c.id}
        onclick={(e) => pick(e, c.id)}
        onkeydown={(e) => key(e, c.id)}
        onpointerdown={(e) => e.stopPropagation()}
      />
    {/each}
    {#each axisD as { a, d } (a.id)}
      <path
        {d}
        class="hit"
        role="button"
        tabindex="0"
        aria-label={a.name ?? t('Main axis')}
        aria-pressed={selectedShape === a.id}
        onclick={(e) => pick(e, a.id)}
        onkeydown={(e) => key(e, a.id)}
        onpointerdown={(e) => e.stopPropagation()}
      />
    {/each}
  {/if}

  {#each labels as l (l.id)}
    <text x={l.x} y={l.y} text-anchor={l.anchor} class="t-lab {l.cls}">{l.text}</text>
  {/each}
</g>
