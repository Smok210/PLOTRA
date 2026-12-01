<script lang="ts">
  // Standort-Tool (Dok. 59), Ansicht „Wege“: kürzester Weg entlang des Netzes zum nächsten Ziel je Kategorie der aktiven
  // Themen – Linie in Themenfarbe mit Halo, Luftlinie gepunktet zum Vergleich, am Ziel „6 min · 480 m“ ohne Überlappung.
  // Ist ein Ziel gewählt, tritt sein Weg hervor und die übrigen treten zurück. Beschriftungen bleiben im sichtbaren Ausschnitt
  // (bounds) und meiden Pins, Punkte und Grundstück; was keinen Platz findet, entfällt (die Zahl steht in der rechten Spalte).
  // Bildschirmebene, Koordinaten mit k skaliert.
  import type { MapPoi, MapRoute, Reach } from '../../../lib/workspace/siteMapTypes';
  import type { PoiGroup } from '../../../lib/workspace/siteAnalysis.svelte';
  import { GROUP_CLASS, flatPath, routeFor, formatRoute, placeLabels, textWidth, type Box } from '../../../lib/workspace/siteMapDraw';
  import { formatNumber } from '../../../lib/util/math';

  let {
    reach,
    pois,
    groups,
    k,
    selected = null,
    obstacles = [],
    bounds = undefined,
    anchors = undefined
  }: {
    reach: Reach;
    pois: Map<string, MapPoi>;
    groups: PoiGroup[];
    k: number;
    selected?: string | null;
    obstacles?: Box[];
    /** sichtbarer Ausschnitt (Bildschirmebene) – Beschriftungen bleiben darin */
    bounds?: Box;
    /** Lage des Pinkopfs je Ziel (Bildschirmebene), falls LocationMap ihn seitlich gerückt hat; ohne Pin keine Beschriftung */
    anchors?: Map<string, [number, number]>;
  } = $props();

  type Item = { r: MapRoute; poi: MapPoi; d: string; text: string };
  const items = $derived.by((): Item[] => {
    const out: Item[] = [];
    for (const r of reach.routes) {
      const poi = pois.get(r.poiId);
      if (!poi || !groups.includes(poi.group)) continue;
      out.push({ r, poi, d: flatPath(r.pts, false, k), text: formatRoute(r.minutes, r.length, formatNumber) });
    }
    // gewähltes Ziel, das nicht das nächste seiner Kategorie ist: eigener Weg (Revision 2), auch bei ausgeblendetem Thema
    const sp = selected ? pois.get(selected) : undefined;
    if (sp && !out.some((i) => i.poi.id === sp.id)) {
      const r = routeFor(reach, sp);
      if (r) out.push({ r, poi: sp, d: flatPath(r.pts, false, k), text: formatRoute(r.minutes, r.length, formatNumber) });
    }
    // lange Wege zuerst zeichnen, kurze liegen oben; der gewählte ganz oben
    const sel = (i: Item) => (i.poi.id === selected ? 1 : 0);
    return out.sort((a, b) => sel(a) - sel(b) || b.r.length - a.r.length);
  });

  const labels = $derived.by(() => {
    const shown = anchors ? items.filter((it) => anchors.has(it.poi.id)) : items;
    const pl = placeLabels(
      shown.map((it) => ({
        id: it.poi.id,
        x: anchors?.get(it.poi.id)?.[0] ?? it.poi.at[0] * k,
        y: anchors?.get(it.poi.id)?.[1] ?? -it.poi.at[1] * k,
        w: textWidth(it.text, 12, true),
        h: 13,
        prio: it.poi.id === selected ? -1 : it.r.length,
        candidates: [
          { dx: 14, dy: -14, anchor: 'start' as const },
          { dx: -14, dy: -14, anchor: 'end' as const },
          { dx: 14, dy: 4, anchor: 'start' as const },
          { dx: -14, dy: 4, anchor: 'end' as const },
          { dx: 0, dy: -36, anchor: 'middle' as const },
          { dx: 0, dy: 16, anchor: 'middle' as const }
        ]
      })),
      obstacles,
      bounds
    );
    const txt = new Map(items.map((i) => [i.poi.id, i.text]));
    return pl.map((p) => ({ ...p, text: txt.get(p.id)! }));
  });
</script>

<g class="routes" class:has-sel={!!selected && items.some((i) => i.poi.id === selected)}>
  {#each items as it (it.poi.id)}
    <path d="M0 0L{it.poi.at[0] * k} {-it.poi.at[1] * k}" class="air {GROUP_CLASS[it.poi.group]}" class:sel={it.poi.id === selected} />
  {/each}
  {#each items as it (it.poi.id)}
    <path d={it.d} class="route-c" class:sel={it.poi.id === selected} />
  {/each}
  <!-- Weg zum Grün: schmale Einfassung in Nahversorgungsgrün unter dem hellen Strich (statt Strichelung, die „Reichweite“ heißt) -->
  {#each items.filter((i) => i.poi.group === 'green') as it (it.poi.id)}
    <path d={it.d} class="route-k" class:sel={it.poi.id === selected} />
  {/each}
  {#each items as it (it.poi.id)}
    <path d={it.d} class="route {GROUP_CLASS[it.poi.group]}" class:sel={it.poi.id === selected} />
  {/each}
  {#each labels as l (l.id)}
    <text x={l.x} y={l.y} text-anchor={l.anchor} class="t-lab" class:sel={l.id === selected}>{l.text}</text>
  {/each}
</g>
