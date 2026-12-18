<script lang="ts" module>
  import type { FpModel } from '@plotra/planedit/floorPlanDto';
  import type { LockReason as LR } from '../lib/workspace/planLock';
  type WallHit = { id: string; lock: LR | null; ring: { x: number; y: number }[] };
  const HITS = new WeakMap<object, WallHit[]>();
  const HITS_UG = new WeakMap<object, WallHit[]>();
</script>

<script lang="ts">
  import { loggiaDrawings, variantLoggias } from '../lib/workspace/loggiaDraw';
  import { balconyEditable, balconyPolygon, isRecess, loggiaFloorArea } from '@plotra/planedit/planBalcony';
  import { alignRoomPolygons } from '@plotra/planedit/planGraph/align';
  import { PAL } from '../lib/palette.gen';
  // Detaillierter Grundriss (Ergebnis des Grundrissgenerators auf dem Server) im Plan-Blatt.
  // Koordinaten: gebäudelokale Meter; `tf` bildet sie auf das (gedrehte) Blatt ab, wie im übrigen PlanSheet.
  import { formatNumber } from '../lib/util/math';
  import { labelPoint } from '../lib/workspace/floorPlan';
  import { roomLabelBaselines, roomLabelLayout } from '../lib/workspace/planRoomLabel';
  import { unitTypeColor } from '../lib/scene/SceneView';
  import { roomFill } from '../lib/workspace/roomColors';
  import { t } from '../lib/i18n/index.svelte';
  import { ZI_TO_UNIT, fpModelToBuilding, fpWallPoint, parseFpModel, type FpDraw, type FpVariant, type PtM } from '../lib/workspace/floorPlanDto';
  import PlanSelection from './PlanSelection.svelte';
  import PlanCoreShapes from './PlanCoreShapes.svelte';
  import { CORE_STYLES, drawFromModel, wallFills, type PlanModelEdit, type PmDoor, type PmSymbol } from '../lib/workspace/planModelDraw';
  import { isEditableWall } from '../lib/workspace/planWall';
  import { dtoRoomOf, partOfRoom } from '../lib/workspace/planEdit';
  import { wallLock, type LockReason } from '../lib/workspace/planLock';

  interface Props {
    items: { blockIndex: number; variant: FpVariant }[];
    tf: (x: number, y: number) => [number, number];
    /** Schriftgröße in Planeinheiten */
    fs: number;
    labels: boolean;
    /** Möblierung zeichnen */
    furniture?: boolean;
    /** Schema (Bericht, Nutzer 18.12.2026): nur Außen-, Kern- und Wohnungstrennwände, ohne Innenwände, Innentüren und Ausstattung */
    schematic?: boolean;
    /** Räume nach Raumart einfärben; aus = alle Räume weiß */
    roomColors?: boolean;
    /** Räume in der Farbe ihrer Wohnung (Wohnungsgröße), z. B. im Bericht; geht vor roomColors */
    unitFill?: boolean;
    /**
     * Beschriftung je Wohnung statt je Raum (Bericht, Nutzer 26.11.2026): im größten Raum Zimmerzahl und Wohnfläche, in den
     * übrigen Räumen nur die Fläche, wo sie hineinpasst; keine Raumnamen
     */
    unitLabels?: boolean;
    order: string[];
    selectedKey: string | null;
    onselect: (key: string | null) => void;
    /** Bearbeitungen je Abschnitt (Dok. 52): Ausgangsfassung und bearbeitetes Modell; `variant` des Abschnitts ist dann die bearbeitete */
    edits?: Record<number, { base: FpVariant; edit: PlanModelEdit } | undefined>;
    /** Bearbeitungsmodus: Möbel und Türen sind greifbar (Trefferflächen), Wohnungen nicht wählbar */
    editing?: boolean;
    /** im Bearbeitungsmodus gewähltes Bauteil (Kennung des Modells) */
    selectedFp?: string | null;
    /** Abschnitt der Auswahl: Kennungen (r5, w3 …) wiederholen sich je Abschnitt – nur dort markieren */
    selectedBlock?: number | null;
    /** UG: Außenwände wählbar (Garagenaußenwand verschieben, PlanSheet ugEdge) */
    ugOuter?: boolean;
    /** übrige Stücke der gewählten Wandlinie (werden mit verschoben; schwächer hervorgehoben) */
    selectedLine?: ReadonlySet<string> | null;
    /** Bauteile mit Hinweis aus der schnellen Prüfung */
    flagged?: ReadonlySet<string>;
    /** Blatt-Einheiten je Bildschirmpixel (Auswahlrahmen) */
    px?: number;
  }
  let { items: rawItems, tf, fs, labels, furniture = true, schematic = false, roomColors = false, unitFill = false, unitLabels = false, order, selectedKey, onselect, edits, editing = false, selectedFp = null, selectedBlock = null, ugOuter = false, selectedLine = null, flagged, px }: Props = $props();
  // Raumgrenzen auf die Wände des Modells (schiefe Ecken, Nutzer 13.12.2026; zwischengespeichert je Variante)
  const items = $derived(rawItems.map((x) => ({ ...x, variant: alignRoomPolygons(x.variant) })));

  const P = (p: PtM) => tf(p.x, p.y);
  const d = (ring: PtM[]) => ring.map((p, i) => { const [X, Y] = P(p); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ') + 'Z';
  const centroid = (ring: PtM[]): [number, number] => {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const f = p.x * q.y - q.x * p.y;
      a += f; cx += (p.x + q.x) * f; cy += (p.y + q.y) * f;
    }
    if (!a) return P(ring[0]);
    const x = cx / (3 * a), y = cy / (3 * a);
    // L-förmige Räume: liegt der Schwerpunkt außerhalb (z. B. auf dem Kern), in die Fläche ziehen (Nutzer 16.12.2026)
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const u = ring[i], v = ring[j];
      if (u.y > y !== v.y > y && x < ((v.x - u.x) * (y - u.y)) / (v.y - u.y) + u.x) inside = !inside;
    }
    if (inside) return tf(x, y);
    const [lx, ly] = labelPoint(ring.map((q) => [q.x, q.y] as [number, number]));
    return tf(lx, ly);
  };
  const span = (ring: PtM[]): [number, number] => {
    const pts = ring.map(P);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  };
  const fits = (text: string, size: number, ring: PtM[], lines = 1) => {
    const [w, h] = span(ring);
    return text.length * size * 0.54 + size * 0.6 <= w && lines * size * 1.3 <= h;
  };
  /** Wandachse a–b mit Stärke th als Rechteck */
  const wallPath = (a: PtM, b: PtM, th: number) => {
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * (th / 2), ny = (dx / l) * (th / 2);
    // Enden um die halbe Stärke verlängern, damit Ecken geschlossen sind
    const ex = (dx / l) * (th / 2), ey = (dy / l) * (th / 2);
    return d([
      { x: a.x - ex + nx, y: a.y - ey + ny },
      { x: b.x + ex + nx, y: b.y + ey + ny },
      { x: b.x + ex - nx, y: b.y + ey - ny },
      { x: a.x - ex - nx, y: a.y - ey - ny }
    ]);
  };
  const HEAVY = new Set(['outer', 'party', 'core', 'gallery']);
  const WET = new Set(['BAD', 'WC']);
  const CIRC = new Set(['DIELE', 'FLUR']);
  const unitKey = (blockIndex: number, index: number) => `fp:${blockIndex}:${index}`;
  const line = (pts: PtM[]) => pts.map((p, i) => { const [X, Y] = P(p); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ');
  const DARK = new Set(['wallOuter', 'wallParty', 'wallCore']);
  /** Freisitze hellgrau (Nutzer 13.12.2026: Loggien und Balkone heben sich vom Innenraum ab, „Nicht grün! Entweder hellgrau, liniert
   *  oder kariert“) – Fog 25, heller als Kerne/Treppen, dunkler als die Erschließung (Fog 10) */
  const OUTDOOR_FILL = PAL.fog25;
  /** Zeichnung nach Ebenen (Reihenfolge = Zeichenreihenfolge) */
  const layersOf = (dr: FpDraw[]) => ({
    core: dr.filter((x) => CORE_STYLES.has(x.s)),
    furniture: dr.filter((x) => x.s === 'furniture'),
    // Ausbauwände zuerst, tragende Wände (Außen-, Trenn-, Kernwände) obenauf
    walls: [...(schematic ? [] : dr.filter((x) => x.k === 'poly' && x.s === 'wallInner')), ...dr.filter((x) => x.k === 'poly' && x.s.startsWith('wall') && x.s !== 'wallInner' && (!schematic || DARK.has(x.s)))],
    windows: dr.filter((x) => x.s === 'window'),
    doors: schematic ? [] : dr.filter((x) => x.s === 'door' || x.s === 'doorSwing')
  });

  // Zeichnen aus dem Bauteilmodell (Dok. 53 E4); null = ohne Modell bzw. Modell im rechtwinkligen Rahmen einer schiefen Ecke
  const models = $derived(items.map(({ blockIndex, variant }) => { const e = edits?.[blockIndex]; const M = e ? drawFromModel(e.base, e.edit) : drawFromModel(variant); return schematic && M ? schemaOf(M) : M; }));
  /** Schema: tragende Wände (außen, Kern, Wohnungstrennung, Brüstung), ohne Vorsatzschalen, Innentüren und Ausstattung; Wandflächen neu vereint */
  function schemaOf(M: NonNullable<ReturnType<typeof drawFromModel>>) {
    const walls = M.walls.filter((w) => w.dark && !w.lining);
    const extraWalls = M.extraWalls.filter((x) => DARK.has(x.s));
    return { ...M, walls, extraWalls, doors: M.doors.filter((d) => d.kind !== 'innen'), symbols: [], looseFurniture: [], fills: wallFills([...walls.map((w) => w.ring), ...extraWalls.filter((x) => x.k === 'poly' && x.p.length >= 3).map((x) => x.p)]) };
  }
  /**
   * Wandflächen an der Gebäudefuge: jeder Abschnitt zeichnet seine halbe Wand mit Kontur, der nächste Abschnitt legt seine Kontur
   * über die Fläche des vorigen – die Brandwand erschiene zerschnitten. Diese Flächen kommen nach allen Abschnitten noch einmal weiß
   * darüber (Nutzer 26.11.2026: eine Wand, keine Linie in der Fuge).
   */
  const jointRings = $derived.by(() => {
    const per = models.map((M) => (M ? [...M.walls.map((w) => w.ring), ...M.extraWalls.filter((x) => x.p.length >= 3).map((x) => x.p)] : []));
    if (per.filter((r) => r.length).length < 2) return [] as PtM[][];
    const box = (r: readonly PtM[]) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const q of r) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } return [x0, y0, x1, y1] as const; };
    const boxes = per.map((rs) => rs.map(box));
    const TOL = 0.03;
    const near = (a: readonly number[], b: readonly number[]) => a[0]! <= b[2]! + TOL && b[0]! <= a[2]! + TOL && a[1]! <= b[3]! + TOL && b[1]! <= a[3]! + TOL;
    const out: PtM[][] = [];
    per.forEach((rs, i) => rs.forEach((r, k) => {
      const a = boxes[i]![k]!;
      if (boxes.some((bs, j) => j !== i && bs.some((b) => near(a, b)))) out.push(r as PtM[]);
    }));
    return out;
  });
  /** Greifflächen der verschiebbaren Innenwände (Bearbeitungsmodus): das Wandband aus dem (bearbeiteten) Modell */
  /** Greifflächen je Teilstück gemerkt (Messung 14.12.2026: wallLock aller Wände lief bei jedem Zugschritt, ~3 ms je Bild) */
  const hitsOf = (p: FpModel, ug: boolean) => {
    const memo = ug ? HITS_UG : HITS;
    let h = memo.get(p);
    if (!h) memo.set(p, (h = p.walls.filter((w) => isEditableWall(w) || (w.kind === 'schacht' && w.thickness > 0) || (ug && w.kind === 'aussen')).map((w) => {
              const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
              const h = w.thickness / 2;
              // nicht verschiebbar (Kette über eine feste Wand, kein Spielraum): wählbar (löschen, Tür), mit Hinweis beim Überfahren
              // UG-Außenwand (Nutzer 13.12.2026: „Außenwände im UG lassen sich immer noch nicht bearbeiten“): wählbar, die Leiste zeigt das
              // Verschieben über die Garage
              return { id: w.id, lock: ug && w.kind === 'aussen' && /^w\d+$/.test(w.id) ? null : wallLock(p, w), ring: [fpWallPoint(w, 0, -h), fpWallPoint(w, len, -h), fpWallPoint(w, len, h), fpWallPoint(w, 0, h)].map((q) => fpModelToBuilding(p.frame, q)) };
            })));
    return h;
  };
  const wallHits = $derived(
    !editing
      ? items.map(() => [])
      : items.map(({ variant }) =>
          (parseFpModel(variant) ?? [])
            .filter((p) => !p.skew?.rectified)
            .flatMap((p) => hitsOf(p, ugOuter))
        )
  );
  /**
   * Bearbeitungsmodus (E0): Grund, warum ein Wandstück fest ist – nach Wandart des Bauteils; Stücke ohne Bauteil sind Aufzugswände.
   * Kernwände des Treppenhauses sind verschiebbar (22.11.) und stehen oben bei den bearbeitbaren Wänden
   */
  const FIXED_KINDS: ReadonlySet<string> = new Set(['aussen', 'schacht', 'bruestung']);
  const kindsOf = $derived(!editing ? [] : items.map(({ variant }) => new Map((parseFpModel(variant) ?? []).flatMap((p) => p.walls.map((w) => [w.id, w.kind] as const)))));
  const pieceLock = (kind: string | undefined): LockReason | undefined => (editing && kind && FIXED_KINDS.has(kind) ? (kind as LockReason) : undefined);
  const extraLock = (itemIndex: number, e: string | undefined): LockReason | undefined => (!editing ? undefined : e ? pieceLock(kindsOf[itemIndex]?.get(e)) : 'kern');
  /** Abschnitt im rechtwinkligen Rahmen einer schiefen Ecke (Stufe 3): nicht bearbeitbar */
  const rectified = $derived(!editing ? [] : items.map(({ variant }) => !!parseFpModel(variant)?.some((p) => p.skew?.rectified)));
  /** gewählte Kennung in diesem Abschnitt (sonst keine) */
  const selIn = (blockIndex: number): string | null => (selectedBlock == null || selectedBlock === blockIndex ? selectedFp : null);
  const lineIn = (blockIndex: number): ReadonlySet<string> | null => (selectedBlock == null || selectedBlock === blockIndex ? selectedLine : null);
  /** Bearbeitungsmodus: gewählter Raum und Räume mit Hinweis (zu klein, ohne Tür) als Umriss */
  const roomMarks = $derived(
    !editing
      ? items.map(() => [])
      : items.map(({ blockIndex, variant }) => {
          const parts = parseFpModel(variant);
          if (!parts) return [];
          const sf = selIn(blockIndex);
          // Mehrfachauswahl von Räumen (⌘ + Klick): alle gewählten als Umriss
          const sl = lineIn(blockIndex);
          // der einzeln gewählte Raum bekommt den Auswahlrahmen mit Marke (roomPick), hier nur die Mehrfachauswahl
          const chosen = new Set([...(sf && sl?.size ? [sf] : []), ...(sl ?? [])]);
          const ids = [...chosen, ...[...(flagged ?? [])].filter((id) => !chosen.has(id))];
          return ids.flatMap((id) => {
            const part = partOfRoom(parts, id);
            const hit = part ? dtoRoomOf(variant, part, id) : null;
            return hit ? [{ id, polygon: hit.room.polygon, sel: chosen.has(id) }] : [];
          });
        })
  );
  /** gewählter Balkon bzw. Loggia im Bearbeitungsmodus: Auswahlrahmen mit Marke wie ein Raum (Nutzer 13.12.2026) */
  const balconyPick = $derived.by(() => {
    if (!editing) return null;
    for (const { blockIndex, variant } of items) {
      const id = selIn(blockIndex);
      if (!id) continue;
      for (const part of parseFpModel(variant) ?? []) {
        const b = part.balconies.find((x) => x.id === id);
        const poly = b ? balconyPolygon(part, b) : null;
        if (b && poly) return { polygon: poly, label: t(b.kind === 'loggia' ? 'Loggia' : 'Balcony'), area: isRecess(b) ? loggiaFloorArea(b) : b.width * b.depth };
      }
    }
    return null;
  });
  /** Wohnungstyp kurz für die Marke: „2 Zi“ (Nutzer 10.12.2026: „W2 · 2 Zi · 61 m²“) */
  const typeShort = (u: { unitType: keyof typeof ZI_TO_UNIT; name?: string }): string => u.name ?? t(ZI_TO_UNIT[u.unitType]).replace(/\.$/, '').replace('-', ' ');
  /** einzeln gewählter Raum im Bearbeitungsmodus: Auswahlrahmen mit Marke „R 2.1 · Bad · 6 m²“ */
  const roomPick = $derived.by(() => {
    if (!editing) return null;
    for (const { blockIndex, variant } of items) {
      const id = selIn(blockIndex);
      const sl = lineIn(blockIndex);
      if (!id || sl?.size) continue;
      const parts = parseFpModel(variant);
      const part = parts ? partOfRoom(parts, id) : null;
      const hit = part ? dtoRoomOf(variant, part, id) : null;
      if (!hit) continue;
      const u = variant.units[hit.ui]!;
      return { polygon: hit.room.polygon, name: `R ${u.no ?? u.index}.${hit.ri + 1}`, label: hit.room.label, area: hit.room.areaM2 };
    }
    return null;
  });
  /** Stellplätze der Tiefgarage im (bearbeiteten) Modell (basementModel.ts: Möbelart STELLPLATZ) */
  const spotCount = (v: FpVariant): number => (parseFpModel(v) ?? []).reduce((s, p) => s + p.furniture.filter((f) => f.type === 'STELLPLATZ').length, 0);
  const SEL = 'var(--ui-select)';
  const WARN = 'var(--ui-warn)';
  /** Strichfarbe eines Bauteils: gewählt vor Hinweis vor Standard */
  const tone = (id: string, normal: string, sf: string | null) => (sf === id ? SEL : flagged?.has(id) ? WARN : normal);
  /** Greiffläche: Rechteck um alle Formen des Symbols (Esstisch = Tisch + Stühle, nicht nur die erste geschlossene Form) */
  const symbolHit = (sy: PmSymbol) => {
    const pts = sy.shapes.flatMap((x) => x.p);
    if (!pts.length) return '';
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return symbolPath(sy, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true);
  };
  const seg = (a: PtM, b: PtM) => { const [x1, y1] = P(a), [x2, y2] = P(b); return `M${x1.toFixed(3)} ${y1.toFixed(3)}L${x2.toFixed(3)} ${y2.toFixed(3)}`; };
  /** Türbogen als echter Kreisbogen um die Angel: vom Blattende zur geschlossenen Lage */
  const doorArc = (dr: PmDoor) => {
    const [hx, hy] = P(dr.hinge), [lx, ly] = P(dr.leafEnd), [cx, cy] = P(dr.closedEnd);
    const r = Math.hypot(lx - hx, ly - hy);
    const sweep = (lx - hx) * (cy - hy) - (ly - hy) * (cx - hx) > 0 ? 1 : 0;
    return `M${lx.toFixed(3)} ${ly.toFixed(3)}A${r.toFixed(3)} ${r.toFixed(3)} 0 0 ${sweep} ${cx.toFixed(3)} ${cy.toFixed(3)}`;
  };
  /** Greiffläche einer Drehtür: geschlossener Kreissektor Angel → Blattende → Bogen → geschlossene Lage (getrennte Teilpfade füllten
   *  nur das Segment zwischen Bogen und Sehne – ein Klick mitten auf den Aufschlag traf den Raum darunter) */
  const doorSector = (dr: PmDoor) => {
    const [hx, hy] = P(dr.hinge);
    return `M${hx.toFixed(3)} ${hy.toFixed(3)}L${doorArc(dr).slice(1)}Z`;
  };
  /** Möbelsymbol: Linien in Metern im Rahmen des Objekts (Ursprung, Länge, Tiefe) → Blatt */
  const symbolPath = (sy: PmSymbol, p: [number, number][], closed: boolean) =>
    p.map(([x, y], i) => { const [X, Y] = tf(sy.o.x + sy.ux.x * x + sy.uy.x * y, sy.o.y + sy.ux.y * x + sy.uy.y * y); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ') + (closed ? 'Z' : '');
  /** Wände weiß mit Kontur in der Wandstärke: erst alle Wandflächen mit doppelt breitem Strich, dann alle weiß gefüllt darüber –
   *  sichtbar bleibt die äußere Hälfte des Strichs, Stöße der Stücke untereinander zeigen keine Linie */
  const WALL_STROKE = PAL.graphite100;
  const wallOutline = (dark: boolean) => (dark ? 1.6 : 1.1);

  /** Öffnung: weiße Lücke über der Wand (Breite = Wandstärke + Zugabe) */
  const gap = (a: PtM, b: PtM) => wallPath(a, b, 0.42);
</script>

<!-- Kern: Treppe, Aufzug, Rettungsweg im Hochhauskern (Dok. 81: Sicherheitstreppenraum und Vorräume abgesetzt), Türöffnungen, Schächte, Beschriftung – PlanCoreShapes, wie im EG -->

{#each items as { blockIndex, variant: v }, itemIndex (blockIndex)}
  {@const M = models[itemIndex]}
  {@const sf = selIn(blockIndex)}
  {@const sl = lineIn(blockIndex)}
  <g class="detailed" data-fp-lock={editing && rectified[itemIndex] ? 'stage3' : undefined}>
    <!-- Grundfläche weiß: Tür- und Fensteröffnungen in den Wänden zeigen Weiß, nicht die Wohnungsfarbe -->
    {#if v.drawing?.length}<path d={d(v.outline)} fill={PAL.white} stroke="none" />{/if}
    <!-- Wohnungen (Fläche, Klick zur Auswahl) -->
    {#each v.units as u (u.index)}
      {@const key = unitKey(blockIndex, u.index)}
      <g class="unit" class:sel={selectedKey === key} class:still={editing} role="button" tabindex={editing ? -1 : 0} aria-label={`${u.name ?? `W${u.index} ${t(ZI_TO_UNIT[u.unitType])}`} ${formatNumber(u.woflvM2, 1)} m²`}
        onclick={() => !editing && onselect(selectedKey === key ? null : key)} onkeydown={(e) => !editing && e.key === 'Enter' && onselect(key)}>
        {#if !v.drawing?.length}<path d={d(u.polygon)} fill={unitTypeColor(ZI_TO_UNIT[u.unitType], order)} fill-opacity="1" stroke="none" />{/if}
        {#if schematic && !roomColors}
          <!-- Schema (Nutzer 18.12.2026): Wohnung als eine Fläche, ohne Raumgrenzen und ohne Fugen der weggelassenen Innenwände -->
          <path d={d(u.polygon)} fill={unitFill ? (u.name ? PAL.fog25 : unitTypeColor(ZI_TO_UNIT[u.unitType], order)) : PAL.white} stroke="none" />
        {:else}
          {#each u.rooms as r, k (k)}
            <path d={d(r.polygon)} fill={unitFill ? (u.name ? PAL.fog25 : unitTypeColor(ZI_TO_UNIT[u.unitType], order)) : roomColors ? roomFill(r.type) : PAL.white} fill-opacity={roomColors && !unitFill ? 0.92 : 1} stroke={schematic ? 'none' : PAL.graphite50} stroke-width="0.5" vector-effect="non-scaling-stroke" />
          {/each}
        {/if}
        {#each u.freisitze as f, k (k)}
          <!-- Freisitz (Balkon, Loggia) im Außenton: hebt sich vom Innenraum ab (Nutzer 13.12.2026) -->
          <path d={d(f.polygon)} fill={OUTDOOR_FILL} stroke={PAL.graphite100} stroke-width="0.9" vector-effect="non-scaling-stroke" />
        {/each}
        <path class="unit-outline" d={d(u.polygon)} fill="none" stroke="transparent" stroke-width="1" vector-effect="non-scaling-stroke" />
      </g>
    {/each}

    <!-- Erschließung -->
    {#each v.circulation as c, i (i)}
      <path d={d(c.polygon)} fill={PAL.fog10} stroke="none" />
    {/each}

    {#if M}
      <!-- aus dem Bauteilmodell (Dok. 53 E4): Treppe und Aufzug weiter aus der Zeichnung -->
      <PlanCoreShapes shapes={M.core} {tf} {fs} {labels} />
      {#if furniture}
        {#each M.symbols as sy (sy.id)}
          <g class="fp-symbol" class:pick={editing} data-fp={sy.id} data-fp-kind="furniture" data-block={blockIndex} data-type={sy.type}>
            <!-- Trefferfläche nur die Fläche: mit pointer-events="all" zählte der (unsichtbare) Strich von 1 m Planbreite mit, kleine Glieder (Stühle) verdeckten das Hauptmöbel -->
            {#if editing}<path d={symbolHit(sy)} fill={sf === sy.id || sl?.has(sy.id) ? 'var(--ui-select)' : 'transparent'} fill-opacity={sf === sy.id || sl?.has(sy.id) ? 0.1 : 0} stroke="none" pointer-events="fill" />{/if}
            {#each sy.shapes as sh, i (i)}
              <path d={symbolPath(sy, sh.p, sh.closed)} fill="none" stroke={sl?.has(sy.id) ? SEL : tone(sy.id, PAL.graphite50, sf)} stroke-width={sf === sy.id || sl?.has(sy.id) || flagged?.has(sy.id) ? 1.2 : 0.4} vector-effect="non-scaling-stroke" />
            {/each}
          </g>
        {/each}
        {#each M.looseFurniture as x, i (i)}
          <path d={x.k === 'poly' ? d(x.p) : line(x.p)} fill="none" stroke={PAL.graphite50} stroke-width="0.4" vector-effect="non-scaling-stroke" />
          <!-- ohne sichere Lage im Modell (keine Bezugswand): nicht greifbar, Hinweis beim Überfahren -->
          {#if editing}<path data-fp-lock="noref" d={x.k === 'poly' ? d(x.p) : line(x.p)} fill="none" stroke="transparent" stroke-width="6" vector-effect="non-scaling-stroke" pointer-events="stroke" />{/if}
        {/each}
      {/if}
      <!-- Wände: weiß mit Kontur (erst Konturen aller Stücke, dann die weißen Flächen); Stücke je Bauteil mit Kennung. Gehrung bis 2:
           rechte Winkel bleiben scharf, an spitzen Ecken (schräg endende Wand) ragte die Spitze der Kontur sichtbar aus der Wand -->
      {#each M.walls as w, i (i)}<path d={d(w.ring)} fill="none" stroke={WALL_STROKE} stroke-width={wallOutline(w.dark)} stroke-linejoin="miter" stroke-miterlimit="2" vector-effect="non-scaling-stroke" pointer-events="none" />{/each}
      {#each M.extraWalls as x, i (i)}<path d={d(x.p)} fill="none" stroke={WALL_STROKE} stroke-width={wallOutline(DARK.has(x.s))} stroke-linejoin="miter" stroke-miterlimit="2" vector-effect="non-scaling-stroke" pointer-events="none" />{/each}
      {#each M.fills ?? [] as f, i (i)}<path d={f.map(d).join(' ')} fill={PAL.white} fill-rule="evenodd" stroke="none" pointer-events="none" />{/each}
      {#each M.walls as w, i (i)}<path data-fp={w.id} data-fp-lock={pieceLock(w.kind)} d={d(w.ring)} fill={PAL.white} stroke="none" />{/each}
      {#each M.extraWalls as x, i (i)}<path data-fp={x.e} data-fp-lock={extraLock(itemIndex, x.e)} d={d(x.p)} fill={PAL.white} stroke="none" />{/each}
      {#if editing}
        <!-- Innenwände greifbar (Dok. 52 E2a); Türen und Fenster liegen darüber und bleiben greifbar -->
        {#each wallHits[itemIndex] ?? [] as w (w.id)}
          <path class="wall-hit" class:pick={editing && !w.lock} data-fp={w.id} data-fp-kind="wall" data-fp-lock={w.lock ?? undefined} data-block={blockIndex} d={d(w.ring)} fill={sf === w.id || sl?.has(w.id) ? SEL : 'transparent'} fill-opacity={sf === w.id ? 0.55 : sl?.has(w.id) ? 0.28 : 0} stroke="transparent" stroke-width="6" vector-effect="non-scaling-stroke" pointer-events="all" />
        {/each}
      {/if}
      {#each M.windows as w (w.id)}
        <!-- Fenster greifbar (verschieben längs der Außenwand); die Freisitztür nicht – das deckungsgleiche Fenster steht für sie -->
        {@const pick = editing && !w.door}
        <g class="fp-window" class:pick data-fp={w.id} data-fp-kind={pick ? 'window' : undefined} data-fp-lock={editing && w.door ? 'freisitz' : undefined} data-block={pick ? blockIndex : undefined}>
          {#if w.frame}<path d={d(w.frame)} fill={PAL.white} stroke="none" />{/if}
          {#if pick && w.lines[0]}<path d={seg(w.lines[0][0], w.lines[0][1])} fill="none" stroke={sf === w.id ? SEL : 'transparent'} stroke-opacity={sf === w.id ? 0.25 : 0} stroke-width="12" vector-effect="non-scaling-stroke" pointer-events="all" />{/if}
          {#each w.lines as l, i (i)}
            <path d={seg(l[0], l[1])} fill="none" stroke={w.door ? PAL.graphite100 : tone(w.id, PAL.graphite100, sf)} stroke-width={!w.door && (sf === w.id || flagged?.has(w.id)) ? 1.3 : 0.6} vector-effect="non-scaling-stroke" />
          {/each}
        </g>
      {/each}
      {#each M.doors as dr (dr.id)}
        <g class="fp-door" class:pick={editing && dr.kind !== 'freisitz'} data-fp={dr.id} data-fp-kind="door" data-fp-lock={editing && dr.kind === 'freisitz' ? 'freisitz' : undefined} data-block={blockIndex}>
          {#if editing}<path d={dr.sliding ? seg(dr.sliding[0][0], dr.sliding[0][1]) : doorSector(dr)} fill={sf === dr.id ? 'var(--ui-select)' : 'transparent'} fill-opacity={sf === dr.id ? 0.1 : 0} stroke="transparent" stroke-width="10" vector-effect="non-scaling-stroke" pointer-events="all" />{/if}
          {#if dr.sliding}
            <path d={seg(dr.sliding[0][0], dr.sliding[0][1])} fill="none" stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />
            <path d={seg(dr.sliding[1][0], dr.sliding[1][1])} fill="none" stroke={PAL.graphite75} stroke-width="0.5" vector-effect="non-scaling-stroke" />
          {:else}
            <path d={seg(dr.hinge, dr.leafEnd)} fill="none" stroke={tone(dr.id, PAL.graphite100, sf)} stroke-width={sf === dr.id ? 1.4 : 0.8} vector-effect="non-scaling-stroke" />
            <path class="fp-door-arc" d={doorArc(dr)} fill="none" stroke={tone(dr.id, PAL.graphite75, sf)} stroke-width={sf === dr.id ? 1 : 0.5} vector-effect="non-scaling-stroke" />
          {/if}
        </g>
      {/each}
    {:else if v.drawing?.length}
      {@const L = layersOf(v.drawing)}
      <!-- Treppe (Läufe, Stufen, Podeste) und Aufzug (Kreuz) -->
      <PlanCoreShapes shapes={L.core} {tf} {fs} {labels} />
      {#if furniture}
        {#each L.furniture as x, i (i)}
          <path d={x.k === 'poly' ? d(x.p) : line(x.p)} fill="none" stroke={PAL.graphite50} stroke-width="0.4" vector-effect="non-scaling-stroke" />
        {/each}
      {/if}
      <!-- Wände mit Aussparungen für Türen und Fenster -->
      {#each L.walls as x, i (i)}
        <path d={d(x.p)} fill="none" stroke={WALL_STROKE} stroke-width={wallOutline(DARK.has(x.s))} vector-effect="non-scaling-stroke" />
      {/each}
      {#each L.walls as x, i (i)}
        <path d={d(x.p)} fill={PAL.white} stroke="none" />
      {/each}
      {#each L.windows as x, i (i)}
        {#if x.k === 'poly'}
          <path d={d(x.p)} fill={PAL.white} stroke="none" />
        {:else}
          <path d={line(x.p)} fill="none" stroke={PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke" />
        {/if}
      {/each}
      {#each L.doors as x, i (i)}
        <path d={line(x.p)} fill="none" stroke={x.s === 'door' ? PAL.graphite100 : PAL.graphite75} stroke-width={x.s === 'door' ? 0.8 : 0.5} vector-effect="non-scaling-stroke" />
      {/each}
    {:else}
      <!-- ältere Ergebnisse (vor DTO-Revision 3): vereinfachte Zeichnung -->
      {#each v.cores as c, i (i)}
        <path d={d(c.stair)} fill="url(#core-hatch)" stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />
        {#if c.lift}<path d={d(c.lift)} fill={PAL.fog50} stroke={PAL.graphite100} stroke-width="0.8" vector-effect="non-scaling-stroke" />{/if}
      {/each}
      {#each v.walls as w, i (i)}
        {#if w.kind !== 'shaft' && (!schematic || HEAVY.has(w.kind))}<path d={wallPath(w.a, w.b, w.thicknessM)} fill="none" stroke={WALL_STROKE} stroke-width={wallOutline(HEAVY.has(w.kind))} vector-effect="non-scaling-stroke" />{/if}
      {/each}
      {#each v.walls as w, i (i)}
        {#if w.kind !== 'shaft' && (!schematic || HEAVY.has(w.kind))}<path d={wallPath(w.a, w.b, w.thicknessM)} fill={PAL.white} stroke="none" />{/if}
      {/each}
      {#each v.windows as w, i (i)}
        {@const [a0, a1] = P(w.a)}
        {@const [b0, b1] = P(w.b)}
        <path d={gap(w.a, w.b)} fill={PAL.white} stroke="none" />
        <line x1={a0} y1={a1} x2={b0} y2={b1} stroke={PAL.graphite100} stroke-width="0.9" vector-effect="non-scaling-stroke" />
      {/each}
      {#each v.doors as dr, i (i)}
        <path d={gap(dr.a, dr.b)} fill={PAL.white} stroke="none" />
      {/each}
    {/if}

    <!-- Balkone und eingezogene Loggien greifbar (Nutzer 13.12.2026): in die Wohnung ziehen → Loggia, hinaus → Balkon, längs → verschieben -->
    {#if editing}
      {#each parseFpModel(v) ?? [] as part, pi (pi)}
        {#each part.balconies.filter(balconyEditable) as b (b.id)}
          {@const poly = balconyPolygon(part, b)}
          {#if poly}<path class="fp-balcony pick" data-fp={b.id} data-fp-kind="balcony" data-block={blockIndex} d={d(poly)} fill="transparent" stroke="none" pointer-events="all" />{/if}
        {/each}
        <!-- Wände und Fenstertüren der eingezogenen Loggia greifbar wie die eines Raums (Nutzer 13.12.2026): Rückwand → Tiefe,
             Seitenwand → Breite, Fenstertür längs der Rückwand -->
        {#each loggiaDrawings(part) as lg (lg.id)}
          {#each lg.edges as e (e.edge)}
            <path class="wall-hit pick fp-loggia-wall" data-fp={lg.id} data-fp-kind="loggiaWall" data-fp-edge={e.edge} data-block={blockIndex} d={d(e.ring)} fill={sf === lg.id && !e.grip ? SEL : 'transparent'} fill-opacity={sf === lg.id && !e.grip ? 0.28 : 0} stroke="transparent" stroke-width="6" vector-effect="non-scaling-stroke" pointer-events="all"><title>{e.edge === 'back' ? t('Drag to change the depth of the loggia') : e.edge === 'front' ? t('Drag outwards to let the loggia project beyond the facade like a balcony') : e.edge === 'ca' || e.edge === 'cb' ? t('Drag the corner to slant the loggia') : t('Drag to change the width of the loggia')}</title></path>
          {/each}
          <!-- hintere Ecken der gewählten Loggia: Griffpunkte zum Schrägstellen (Nutzer 13.12.2026) -->
          {#if sf === lg.id}
            {#each lg.corners as c (c.edge)}
              {@const [cx, cy] = P(c.at)}
              <circle class="fp-loggia-corner" cx={cx} cy={cy} r={fs * 0.18} fill={PAL.white} stroke={SEL} stroke-width="1.5" vector-effect="non-scaling-stroke" pointer-events="none" />
            {/each}
          {/if}
          {#each lg.doors as dr (dr.windowId)}
            <path class="fp-window pick" data-fp={dr.windowId} data-fp-kind="window" data-block={blockIndex} d={d(dr.gap)} fill={sf === dr.windowId ? SEL : 'transparent'} fill-opacity={sf === dr.windowId ? 0.25 : 0} stroke="transparent" stroke-width="8" vector-effect="non-scaling-stroke" pointer-events="all" />
          {/each}
        {/each}
      {/each}
    {/if}

    <!-- Beschriftung -->
    {#if labels}
      <!-- Schilder fangen keine Klicks: ein Möbel unter einem Schild muss sich greifen lassen (Editor), sonst zählt die Wohnung darunter -->
      <g pointer-events="none">
      {#if unitLabels}
        {#each v.units as u (u.index)}
          {@const main = u.rooms.reduce((a, b) => (b.areaM2 > a.areaM2 ? b : a), u.rooms[0])}
          {#each u.rooms as r, k (k)}
            {#if r !== main}
              {@const c = centroid(r.polygon)}
              {@const txt = formatNumber(r.areaM2, 1)}
              {#if fits(txt, fs * 0.44, r.polygon)}<text x={c[0]} y={c[1] + fs * 0.16} font-size={fs * 0.44} text-anchor="middle" fill={PAL.graphite75}>{txt}</text>{/if}
            {/if}
          {/each}
          {#if main}
            {@const c = centroid(main.polygon)}
            <!-- benannte Einheiten (Gewerbe, Allgemeinflächen) mit Namen statt Zimmerzahl (Nutzer 17.12.2026: „beim Gewerbe steht überall 1 Zi“) -->
            <text x={c[0]} y={c[1] - fs * 0.08} font-size={fs * 0.78} font-weight="600" text-anchor="middle" fill={PAL.graphite100}>{u.name ?? t(ZI_TO_UNIT[u.unitType])}</text>
            <text x={c[0]} y={c[1] + fs * 0.78} font-size={fs * 0.62} text-anchor="middle" fill={PAL.graphite100}>{formatNumber(u.woflvM2, 1)} m²</text>
          {/if}
        {/each}
      {:else}
      {#each v.units as u (u.index)}
        {#each u.rooms as r, k (k)}
          {@const c = centroid(r.polygon)}
          {@const area = `${formatNumber(r.areaM2, 1)} m²`}
          <!-- schmale bzw. kleine Räume: zweizeilig, kurzer Name („Wohnen“), kleiner, Kürzel – erst zuletzt nur die Fläche (planRoomLabel.ts) -->
          {@const lay = roomLabelLayout(r.label, r.type, area, (text, size, lines) => fits(text, size, r.polygon, lines), { name: fs * 0.62, area: fs * 0.52 })}
          {#if lay}
            {@const y = roomLabelBaselines(lay)}
            {#each lay.lines as ln, i (i)}
              <text x={c[0]} y={c[1] + y.names[i]} font-size={lay.size} text-anchor="middle" fill={PAL.graphite100}>{ln}</text>
            {/each}
            <text x={c[0]} y={c[1] + y.area} font-size={lay.areaSize} text-anchor="middle" fill={PAL.graphite75}>{area}</text>
          {/if}
        {/each}
      {/each}
      {/if}
      </g>
    {/if}
    {#each roomMarks[itemIndex] ?? [] as m (m.id)}
      <path class="room-mark" d={d(m.polygon)} fill={m.sel ? SEL : 'none'} fill-opacity={m.sel ? 0.08 : 0} stroke={m.sel ? SEL : WARN} stroke-width={m.sel ? 2.4 : 1.6} stroke-dasharray={m.sel ? undefined : '4 3'} vector-effect="non-scaling-stroke" pointer-events="none" />
    {/each}
  </g>
{/each}
<!-- Brandwand an der Gebäudefuge: Flächen beider Abschnitte zuletzt weiß, ohne Kontur in der Fuge -->
{#if jointRings.length}
  <g pointer-events="none">{#each jointRings as r, i (i)}<path d={d(r)} fill={PAL.white} stroke="none" />{/each}</g>
{/if}
<!-- eingezogene Loggien nach der Gebäudefuge: deren weiße Flächen deckten sonst eine Loggia an der Fuge ab -->
{#each items as { variant: v } (v)}
<!-- eingezogene Loggien (Fassadenwerkzeug): über Fassadenwand und Raum, mit Rück- und Seitenwänden, Brüstung und Tür -->
{#each variantLoggias(v) as lg (lg.id)}
  <g class="fp-loggia" pointer-events="none" data-fp-loggia={lg.id}>
    <path d={d(lg.floor)} fill={OUTDOOR_FILL} stroke="none" />
    {#if lg.cover}<path d={d(lg.cover)} fill={PAL.white} stroke="none" />{/if}
    {#each lg.cuts as c, k (k)}<path d={`M${P(c[0]).map((n) => n.toFixed(3)).join(' ')}L${P(c[1]).map((n) => n.toFixed(3)).join(' ')}`} fill="none" stroke={WALL_STROKE} stroke-width={wallOutline(true)} vector-effect="non-scaling-stroke" />{/each}
    {#each lg.walls as ring, k (k)}<path d={d(ring)} fill={PAL.white} stroke={PAL.graphite100} stroke-width="0.9" vector-effect="non-scaling-stroke" />{/each}
    {#each lg.doors as dr, k (k)}
      <path d={d(dr.gap)} fill={PAL.white} stroke="none" />
      {#each dr.jambs as j, q (q)}<path d={`M${P(j[0]).map((n) => n.toFixed(3)).join(' ')}L${P(j[1]).map((n) => n.toFixed(3)).join(' ')}`} fill="none" stroke={PAL.graphite100} stroke-width="0.9" vector-effect="non-scaling-stroke" />{/each}
      <path d={`M${P(dr.glass[0]).map((n) => n.toFixed(3)).join(' ')}L${P(dr.glass[1]).map((n) => n.toFixed(3)).join(' ')}`} fill="none" stroke={PAL.graphite100} stroke-width="0.9" vector-effect="non-scaling-stroke" />
    {/each}
    <path d={lg.parapet.map((q, k) => `${k ? 'L' : 'M'}${P(q).map((n) => n.toFixed(3)).join(' ')}`).join('')} fill="none" stroke={PAL.graphite100} stroke-width="1.4" vector-effect="non-scaling-stroke" />
    {#if labels}
      {@const [lx, ly] = P(lg.at)}
      <text x={lx} y={ly} text-anchor="middle" dominant-baseline="middle" font-size={fs * 0.5} fill={PAL.graphite75}>{t('Loggia')} {formatNumber(lg.areaM2, 1)} m²</text>
    {/if}
  </g>
{/each}
{/each}
<!-- Auswahlrahmen wie auf plotra.ai (violette Kante, Ringgriffe, Wertmarke) zuletzt, damit kein Abschnitt darüber liegt -->
{#if balconyPick}
  <PlanSelection rings={[balconyPick.polygon.map(P)]} name={balconyPick.label} value={`${formatNumber(balconyPick.area, 1)} m²`} px={px ?? fs * 0.1} />
{/if}
{#if roomPick}
  <PlanSelection rings={[roomPick.polygon.map(P)]} name={`${roomPick.name} · ${roomPick.label}`} value={`${formatNumber(roomPick.area, 1)} m²`} px={px ?? fs * 0.1} />
{/if}
{#each items as { blockIndex, variant: v } (blockIndex)}
  {#each v.units as u (u.index)}
    {#if selectedKey === unitKey(blockIndex, u.index)}
      {@const spots = u.name ? spotCount(v) : 0}
      <PlanSelection rings={[u.polygon.map(P)]} name={u.name ? (spots && u.rooms.some((r) => r.type === 'GARAGE') ? `${u.name} · ${spots} ${t('parking spaces')}` : u.name) : `W${u.index} · ${typeShort(u)}`} value={`${formatNumber(u.woflvM2, 0)} m²`} px={px ?? fs * 0.1} />
    {/if}
  {/each}
{/each}

<style>
  .unit {
    cursor: pointer;
    outline: none;
  }
  .unit.still {
    cursor: inherit;
  }
  .pick {
    cursor: grab;
  }
  /* Hover: Kante Flieder 1 px (der Auswahlrahmen selbst ist violett) */
  .wall-hit.pick {
    cursor: move;
  }
  .unit:not(.still):focus-visible .unit-outline {
    stroke: var(--v-300);
    stroke-width: 1.5;
    fill: color-mix(in srgb, var(--graphite-100) 5%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
  .unit:not(.still):hover .unit-outline {
    stroke: var(--v-300);
    stroke-width: 1.5;
    fill: color-mix(in srgb, var(--graphite-100) 5%, transparent);
  }
}
</style>
