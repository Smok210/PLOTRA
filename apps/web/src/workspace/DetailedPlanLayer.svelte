<script lang="ts">
  // Detaillierter Grundriss (Ergebnis des Grundrissgenerators auf dem Server) im Plan-Blatt.
  // Koordinaten: gebäudelokale Meter; `tf` bildet sie auf das (gedrehte) Blatt ab, wie im übrigen PlanSheet.
  import { formatNumber } from '../lib/util/math';
  import { roomLabelBaselines, roomLabelLayout } from '../lib/workspace/planRoomLabel';
  import { unitTypeColor } from '../lib/scene/SceneView';
  import { t } from '../lib/i18n/index.svelte';
  import { ZI_TO_UNIT, fpModelToBuilding, fpWallPoint, parseFpModel, type FpDraw, type FpVariant, type PtM } from '../lib/workspace/floorPlanDto';
  import PlanSelection from './PlanSelection.svelte';
  import { drawFromModel, type PlanModelEdit, type PmDoor, type PmSymbol } from '../lib/workspace/planModelDraw';
  import { axisWalls, onAxisWall, wallNodes } from '../lib/workspace/wallNodes';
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
    order: string[];
    selectedKey: string | null;
    onselect: (key: string | null) => void;
    /** Bearbeitungen je Abschnitt (Dok. 52): Ausgangsfassung und bearbeitetes Modell; `variant` des Abschnitts ist dann die bearbeitete */
    edits?: Record<number, { base: FpVariant; edit: PlanModelEdit } | undefined>;
    /** Bearbeitungsmodus: Möbel und Türen sind greifbar (Trefferflächen), Wohnungen nicht wählbar */
    editing?: boolean;
    /** im Bearbeitungsmodus gewähltes Bauteil (Kennung des Modells) */
    selectedFp?: string | null;
    /** übrige Stücke der gewählten Wandlinie (werden mit verschoben; schwächer hervorgehoben) */
    selectedLine?: ReadonlySet<string> | null;
    /** Bauteile mit Hinweis aus der schnellen Prüfung */
    flagged?: ReadonlySet<string>;
    /** Blatt-Einheiten je Bildschirmpixel (Auswahlrahmen) */
    px?: number;
  }
  let { items, tf, fs, labels, furniture = true, order, selectedKey, onselect, edits, editing = false, selectedFp = null, selectedLine = null, flagged, px }: Props = $props();

  const P = (p: PtM) => tf(p.x, p.y);
  const d = (ring: PtM[]) => ring.map((p, i) => { const [X, Y] = P(p); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ') + 'Z';
  const centroid = (ring: PtM[]): [number, number] => {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const f = p.x * q.y - q.x * p.y;
      a += f; cx += (p.x + q.x) * f; cy += (p.y + q.y) * f;
    }
    return a ? tf(cx / (3 * a), cy / (3 * a)) : P(ring[0]);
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
  const roomFill = (type: string) => (WET.has(type) ? '#f0e9ff' : CIRC.has(type) ? '#f2f4f3' : type === 'ABSTELL' ? '#eceeed' : type === 'FREISITZ' ? 'none' : '#ffffff');
  const unitKey = (blockIndex: number, index: number) => `fp:${blockIndex}:${index}`;
  const line = (pts: PtM[]) => pts.map((p, i) => { const [X, Y] = P(p); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ');
  const DARK = new Set(['wallOuter', 'wallParty', 'wallCore']);
  /** Zeichnung nach Ebenen (Reihenfolge = Zeichenreihenfolge) */
  const layersOf = (dr: FpDraw[]) => ({
    core: dr.filter((x) => x.s === 'core'),
    furniture: dr.filter((x) => x.s === 'furniture'),
    // Ausbauwände zuerst, tragende Wände (Außen-, Trenn-, Kernwände) obenauf
    walls: [...dr.filter((x) => x.k === 'poly' && x.s === 'wallInner'), ...dr.filter((x) => x.k === 'poly' && x.s.startsWith('wall') && x.s !== 'wallInner')],
    windows: dr.filter((x) => x.s === 'window'),
    doors: dr.filter((x) => x.s === 'door' || x.s === 'doorSwing')
  });

  // Zeichnen aus dem Bauteilmodell (Dok. 53 E4); null = ohne Modell bzw. Modell im rechtwinkligen Rahmen einer schiefen Ecke
  /** Wandknoten je Plan (Dok. 82): Wände enden exakt am Knoten und verschneiden sich auf Gehrung */
  const heavyOf = (v: FpVariant) => [...v.walls.filter((w) => !(v.shells?.length && w.kind === 'outer')), ...(v.shells ?? [])];
  const nodes = $derived(items.map(({ variant: v }) => (v.skin?.length ? wallNodes(heavyOf(v), [...v.windows, ...v.doors]) : [])));
  /** tragende Wände aus den Achsen (Dok. 82): exakt auf der Achse, an Knoten auf Gehrung; ersetzt die übernommenen Stücke */
  const axes = $derived(items.map(({ variant: v }, i) => (v.skin?.length ? axisWalls(heavyOf(v), [...v.windows, ...v.doors], nodes[i] ?? []) : null)));
  const models = $derived(items.map(({ blockIndex, variant }) => { const e = edits?.[blockIndex]; return e ? drawFromModel(e.base, e.edit) : drawFromModel(variant); }));
  /** Greifflächen der verschiebbaren Innenwände (Bearbeitungsmodus): das Wandband aus dem (bearbeiteten) Modell */
  const wallHits = $derived(
    !editing
      ? items.map(() => [])
      : items.map(({ variant }) =>
          (parseFpModel(variant) ?? [])
            .filter((p) => !p.skew?.rectified)
            .flatMap((p) => p.walls.filter(isEditableWall).map((w) => {
              const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
              const h = w.thickness / 2;
              // nicht verschiebbar (Kette über eine feste Wand, kein Spielraum): wählbar (löschen, Tür), mit Hinweis beim Überfahren
              return { id: w.id, lock: wallLock(p, w), ring: [fpWallPoint(w, 0, -h), fpWallPoint(w, len, -h), fpWallPoint(w, len, h), fpWallPoint(w, 0, h)].map((q) => fpModelToBuilding(p.frame, q)) };
            }))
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
  /** Bearbeitungsmodus: gewählter Raum und Räume mit Hinweis (zu klein, ohne Tür) als Umriss */
  const roomMarks = $derived(
    !editing
      ? items.map(() => [])
      : items.map(({ variant }) => {
          const parts = parseFpModel(variant);
          if (!parts) return [];
          const ids = [...(selectedFp ? [selectedFp] : []), ...[...(flagged ?? [])].filter((id) => id !== selectedFp)];
          return ids.flatMap((id) => {
            const part = partOfRoom(parts, id);
            const hit = part ? dtoRoomOf(variant, part, id) : null;
            return hit ? [{ id, polygon: hit.room.polygon, sel: id === selectedFp }] : [];
          });
        })
  );
  const SEL = 'var(--ui-select)';
  const WARN = 'var(--ui-warn)';
  /** Strichfarbe eines Bauteils: gewählt vor Hinweis vor Standard */
  const tone = (id: string, normal: string) => (selectedFp === id ? SEL : flagged?.has(id) ? WARN : normal);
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
  const wallColor = (dark: boolean) => (dark ? '#16332d' : '#5c706a');

  /** Öffnung: weiße Lücke über der Wand (Breite = Wandstärke + Zugabe) */
  const gap = (a: PtM, b: PtM) => wallPath(a, b, 0.42);
</script>

{#each items as { blockIndex, variant: v }, itemIndex (blockIndex)}
  {@const M = models[itemIndex]}
  <g class="detailed" data-fp-lock={editing && rectified[itemIndex] ? 'stage3' : undefined}>
    <!-- Grundfläche weiß: Tür- und Fensteröffnungen in den Wänden zeigen Weiß, nicht die Wohnungsfarbe -->
    {#if v.drawing?.length}<path d={d(v.outline)} fill="#ffffff" stroke="none" />{/if}
    <!-- Wohnungen (Fläche, Klick zur Auswahl) -->
    {#each v.units as u (u.index)}
      {@const key = unitKey(blockIndex, u.index)}
      <g class="unit" class:sel={selectedKey === key} class:still={editing} role="button" tabindex={editing ? -1 : 0} aria-label={`${t(ZI_TO_UNIT[u.unitType])} ${formatNumber(u.woflvM2, 1)} m²`}
        onclick={() => !editing && onselect(selectedKey === key ? null : key)} onkeydown={(e) => !editing && e.key === 'Enter' && onselect(key)}>
        {#if !v.drawing?.length}<path d={d(u.polygon)} fill={unitTypeColor(ZI_TO_UNIT[u.unitType], order)} fill-opacity="0.22" stroke="none" />{/if}
        {#each u.rooms as r, k (k)}
          <path d={d(r.polygon)} fill={roomFill(r.type)} fill-opacity={r.type === 'FREISITZ' ? 0 : 0.92} stroke="#8a9a94" stroke-width="0.5" vector-effect="non-scaling-stroke" />
        {/each}
        {#each u.freisitze as f, k (k)}
          <path d={d(f.polygon)} fill="#ffffff" stroke="#16332d" stroke-width="0.9" vector-effect="non-scaling-stroke" />
        {/each}
        <path class="unit-outline" d={d(u.polygon)} fill="none" stroke="transparent" stroke-width="1" vector-effect="non-scaling-stroke" />
      </g>
    {/each}

    <!-- Erschließung -->
    {#each v.circulation as c, i (i)}
      <path d={d(c.polygon)} fill="#f2f4f3" stroke="none" />
    {/each}

    {#if M}
      <!-- aus dem Bauteilmodell (Dok. 53 E4): Treppe und Aufzug weiter aus der Zeichnung -->
      {#each M.core as x, i (i)}
        {#if x.k === 'poly'}
          <path d={d(x.p)} fill="#ffffff" stroke="#16332d" stroke-width="0.6" vector-effect="non-scaling-stroke" />
        {:else}
          <path d={line(x.p)} fill="none" stroke="#16332d" stroke-width="0.45" vector-effect="non-scaling-stroke" />
        {/if}
      {/each}
      {#if furniture}
        {#each M.symbols as sy (sy.id)}
          <g class="fp-symbol" class:pick={editing} data-fp={sy.id} data-fp-kind="furniture" data-block={blockIndex} data-type={sy.type}>
            <!-- Trefferfläche nur die Fläche: mit pointer-events="all" zählte der (unsichtbare) Strich von 1 m Planbreite mit, kleine Glieder (Stühle) verdeckten das Hauptmöbel -->
            {#if editing}<path d={symbolHit(sy)} fill={selectedFp === sy.id ? 'var(--ui-select)' : 'transparent'} fill-opacity={selectedFp === sy.id ? 0.1 : 0} stroke="none" pointer-events="fill" />{/if}
            {#each sy.shapes as sh, i (i)}
              <path d={symbolPath(sy, sh.p, sh.closed)} fill="none" stroke={tone(sy.id, '#9aa8a3')} stroke-width={selectedFp === sy.id || flagged?.has(sy.id) ? 1.2 : 0.4} vector-effect="non-scaling-stroke" />
            {/each}
          </g>
        {/each}
        {#each M.looseFurniture as x, i (i)}
          <path d={x.k === 'poly' ? d(x.p) : line(x.p)} fill="none" stroke="#9aa8a3" stroke-width="0.4" vector-effect="non-scaling-stroke" />
          <!-- ohne sichere Lage im Modell (keine Bezugswand): nicht greifbar, Hinweis beim Überfahren -->
          {#if editing}<path data-fp-lock="noref" d={x.k === 'poly' ? d(x.p) : line(x.p)} fill="none" stroke="transparent" stroke-width="6" vector-effect="non-scaling-stroke" pointer-events="stroke" />{/if}
        {/each}
      {/if}
      <!-- Wände: Ausbauwände zuerst, tragende obenauf; Stücke je Bauteil mit Kennung -->
      {#each [false, true] as dark (dark)}
        {#each M.walls as w, i (i)}
          {#if w.dark === dark && !(dark && axes[itemIndex] && onAxisWall(w.ring, axes[itemIndex].walls))}<path data-fp={w.id} data-fp-lock={pieceLock(w.kind)} d={d(w.ring)} fill={wallColor(dark)} stroke={wallColor(dark)} stroke-width="0.3" vector-effect="non-scaling-stroke" />{/if}
        {/each}
        {#each M.extraWalls as x, i (i)}
          {#if DARK.has(x.s) === dark && !(dark && axes[itemIndex] && onAxisWall(x.p, axes[itemIndex].walls))}<path data-fp={x.e} data-fp-lock={extraLock(itemIndex, x.e)} d={d(x.p)} fill={wallColor(dark)} stroke={wallColor(dark)} stroke-width="0.3" vector-effect="non-scaling-stroke" />{/if}
        {/each}
      {/each}
      <!-- tragende Wände aus den Achsen und Wandknoten (Dok. 82): exakt auf der Achse, an Knoten auf Gehrung verschnitten -->
      {#each axes[itemIndex]?.rings ?? [] as r, k (k)}<path d={d(r)} fill="#16332d" stroke="#16332d" stroke-width="0.3" vector-effect="non-scaling-stroke" />{/each}
      {#each nodes[itemIndex] ?? [] as nd, k (k)}
        {#each nd.fills.slice(0, 1) as r, j (j)}<path d={d(r)} fill="#16332d" stroke="#16332d" stroke-width="0.3" vector-effect="non-scaling-stroke" />{/each}
      {/each}
      <!-- Dämm- und Fassadenebene (Dok. 82): helles Band vor der tragenden Schale, Außenkante = Umriss -->
      {#each v.skin ?? [] as r, i (i)}
        <path d={d(r)} fill="#e4ebe7" stroke="none" />
      {/each}
      {#if v.skin?.length}<path d={d(v.outline)} fill="none" stroke="#16332d" stroke-width="0.5" vector-effect="non-scaling-stroke" />{/if}
      {#if editing}
        <!-- Innenwände greifbar (Dok. 52 E2a); Türen und Fenster liegen darüber und bleiben greifbar -->
        {#each wallHits[itemIndex] ?? [] as w (w.id)}
          <path class="wall-hit" class:pick={editing && !w.lock} data-fp={w.id} data-fp-kind="wall" data-fp-lock={w.lock ?? undefined} data-block={blockIndex} d={d(w.ring)} fill={selectedFp === w.id || selectedLine?.has(w.id) ? SEL : 'transparent'} fill-opacity={selectedFp === w.id ? 0.55 : selectedLine?.has(w.id) ? 0.28 : 0} stroke="transparent" stroke-width="6" vector-effect="non-scaling-stroke" pointer-events="all" />
        {/each}
      {/if}
      {#each M.windows as w (w.id)}
        <!-- Fenster greifbar (verschieben längs der Außenwand); die Freisitztür nicht – das deckungsgleiche Fenster steht für sie -->
        {@const pick = editing && !w.door}
        <g class="fp-window" class:pick data-fp={w.id} data-fp-kind={pick ? 'window' : undefined} data-fp-lock={editing && w.door ? 'freisitz' : undefined} data-block={pick ? blockIndex : undefined}>
          {#if w.frame}<path d={d(w.frame)} fill="#ffffff" stroke="none" />{/if}
          {#if pick && w.lines[0]}<path d={seg(w.lines[0][0], w.lines[0][1])} fill="none" stroke={selectedFp === w.id ? SEL : 'transparent'} stroke-opacity={selectedFp === w.id ? 0.25 : 0} stroke-width="12" vector-effect="non-scaling-stroke" pointer-events="all" />{/if}
          {#each w.lines as l, i (i)}
            <path d={seg(l[0], l[1])} fill="none" stroke={w.door ? '#16332d' : tone(w.id, '#16332d')} stroke-width={!w.door && (selectedFp === w.id || flagged?.has(w.id)) ? 1.3 : 0.6} vector-effect="non-scaling-stroke" />
          {/each}
        </g>
      {/each}
      {#each M.doors as dr (dr.id)}
        <g class="fp-door" class:pick={editing && dr.kind !== 'freisitz'} data-fp={dr.id} data-fp-kind="door" data-fp-lock={editing && dr.kind === 'freisitz' ? 'freisitz' : undefined} data-block={blockIndex}>
          {#if editing}<path d={dr.sliding ? seg(dr.sliding[0][0], dr.sliding[0][1]) : doorSector(dr)} fill={selectedFp === dr.id ? 'var(--ui-select)' : 'transparent'} fill-opacity={selectedFp === dr.id ? 0.1 : 0} stroke="transparent" stroke-width="10" vector-effect="non-scaling-stroke" pointer-events="all" />{/if}
          {#if dr.sliding}
            <path d={seg(dr.sliding[0][0], dr.sliding[0][1])} fill="none" stroke="#16332d" stroke-width="0.8" vector-effect="non-scaling-stroke" />
            <path d={seg(dr.sliding[1][0], dr.sliding[1][1])} fill="none" stroke="#5c706a" stroke-width="0.5" vector-effect="non-scaling-stroke" />
          {:else}
            <path d={seg(dr.hinge, dr.leafEnd)} fill="none" stroke={tone(dr.id, '#16332d')} stroke-width={selectedFp === dr.id ? 1.4 : 0.8} vector-effect="non-scaling-stroke" />
            <path class="fp-door-arc" d={doorArc(dr)} fill="none" stroke={tone(dr.id, '#5c706a')} stroke-width={selectedFp === dr.id ? 1 : 0.5} vector-effect="non-scaling-stroke" />
          {/if}
        </g>
      {/each}
    {:else if v.drawing?.length}
      {@const L = layersOf(v.drawing)}
      <!-- Treppe (Läufe, Stufen, Podeste) und Aufzug (Kreuz) -->
      {#each L.core as x, i (i)}
        {#if x.k === 'poly'}
          <path d={d(x.p)} fill="#ffffff" stroke="#16332d" stroke-width="0.6" vector-effect="non-scaling-stroke" />
        {:else}
          <path d={line(x.p)} fill="none" stroke="#16332d" stroke-width="0.45" vector-effect="non-scaling-stroke" />
        {/if}
      {/each}
      {#if furniture}
        {#each L.furniture as x, i (i)}
          <path d={x.k === 'poly' ? d(x.p) : line(x.p)} fill="none" stroke="#9aa8a3" stroke-width="0.4" vector-effect="non-scaling-stroke" />
        {/each}
      {/if}
      <!-- Wände mit Aussparungen für Türen und Fenster -->
      {#each L.walls as x, i (i)}
        {#if !(DARK.has(x.s) && axes[itemIndex] && onAxisWall(x.p, axes[itemIndex].walls))}
          <path d={d(x.p)} fill={DARK.has(x.s) ? '#16332d' : '#5c706a'} stroke={DARK.has(x.s) ? '#16332d' : '#5c706a'} stroke-width="0.3" vector-effect="non-scaling-stroke" />
        {/if}
      {/each}
      <!-- tragende Wände aus den Achsen und Wandknoten (Dok. 82): exakt auf der Achse, an Knoten auf Gehrung verschnitten -->
      {#each axes[itemIndex]?.rings ?? [] as r, k (k)}<path d={d(r)} fill="#16332d" stroke="#16332d" stroke-width="0.3" vector-effect="non-scaling-stroke" />{/each}
      {#each nodes[itemIndex] ?? [] as nd, k (k)}
        {#each nd.fills.slice(0, 1) as r, j (j)}<path d={d(r)} fill="#16332d" stroke="#16332d" stroke-width="0.3" vector-effect="non-scaling-stroke" />{/each}
      {/each}
      <!-- Dämm- und Fassadenebene (Dok. 82): helles Band vor der tragenden Schale, Außenkante = Umriss -->
      {#each v.skin ?? [] as r, i (i)}
        <path d={d(r)} fill="#e4ebe7" stroke="none" />
      {/each}
      {#if v.skin?.length}<path d={d(v.outline)} fill="none" stroke="#16332d" stroke-width="0.5" vector-effect="non-scaling-stroke" />{/if}
      {#each L.windows as x, i (i)}
        {#if x.k === 'poly'}
          <path d={d(x.p)} fill="#ffffff" stroke="none" />
        {:else}
          <path d={line(x.p)} fill="none" stroke="#16332d" stroke-width="0.6" vector-effect="non-scaling-stroke" />
        {/if}
      {/each}
      {#each L.doors as x, i (i)}
        <path d={line(x.p)} fill="none" stroke={x.s === 'door' ? '#16332d' : '#5c706a'} stroke-width={x.s === 'door' ? 0.8 : 0.5} vector-effect="non-scaling-stroke" />
      {/each}
    {:else}
      <!-- ältere Ergebnisse (vor DTO-Revision 3): vereinfachte Zeichnung -->
      {#each v.cores as c, i (i)}
        <path d={d(c.stair)} fill="url(#core-hatch)" stroke="#16332d" stroke-width="0.8" vector-effect="non-scaling-stroke" />
        {#if c.lift}<path d={d(c.lift)} fill="#dee5e0" stroke="#16332d" stroke-width="0.8" vector-effect="non-scaling-stroke" />{/if}
      {/each}
      {#each v.walls as w, i (i)}
        {#if w.kind !== 'shaft'}<path d={wallPath(w.a, w.b, w.thicknessM)} fill={HEAVY.has(w.kind) ? '#16332d' : '#5c706a'} stroke="none" />{/if}
      {/each}
      {#each v.windows as w, i (i)}
        {@const [a0, a1] = P(w.a)}
        {@const [b0, b1] = P(w.b)}
        <path d={gap(w.a, w.b)} fill="#ffffff" stroke="none" />
        <line x1={a0} y1={a1} x2={b0} y2={b1} stroke="#16332d" stroke-width="0.9" vector-effect="non-scaling-stroke" />
      {/each}
      {#each v.doors as dr, i (i)}
        <path d={gap(dr.a, dr.b)} fill="#ffffff" stroke="none" />
      {/each}
    {/if}

    <!-- Beschriftung -->
    {#if labels}
      <!-- Schilder fangen keine Klicks: ein Möbel unter einem Schild muss sich greifen lassen (Editor), sonst zählt die Wohnung darunter -->
      <g pointer-events="none">
      {#each v.units as u (u.index)}
        {#each u.rooms as r, k (k)}
          {@const c = centroid(r.polygon)}
          {@const area = `${formatNumber(r.areaM2, 1)} m²`}
          <!-- schmale bzw. kleine Räume: zweizeilig, kurzer Name („Wohnen“), kleiner, Kürzel – erst zuletzt nur die Fläche (planRoomLabel.ts) -->
          {@const lay = roomLabelLayout(r.label, r.type, area, (text, size, lines) => fits(text, size, r.polygon, lines), { name: fs * 0.62, area: fs * 0.52 })}
          {#if lay}
            {@const y = roomLabelBaselines(lay)}
            {#each lay.lines as ln, i (i)}
              <text x={c[0]} y={c[1] + y.names[i]} font-size={lay.size} text-anchor="middle" fill="#16332d">{ln}</text>
            {/each}
            <text x={c[0]} y={c[1] + y.area} font-size={lay.areaSize} text-anchor="middle" fill="#5c706a">{area}</text>
          {/if}
        {/each}
      {/each}
      </g>
    {/if}
    {#each roomMarks[itemIndex] ?? [] as m (m.id)}
      <path class="room-mark" d={d(m.polygon)} fill={m.sel ? SEL : 'none'} fill-opacity={m.sel ? 0.08 : 0} stroke={m.sel ? SEL : WARN} stroke-width={m.sel ? 2.4 : 1.6} stroke-dasharray={m.sel ? undefined : '4 3'} vector-effect="non-scaling-stroke" pointer-events="none" />
    {/each}
  </g>
{/each}
<!-- Auswahlrahmen wie auf plotra.ai (violette Kante, Ringgriffe, Wertmarke) zuletzt, damit kein Abschnitt darüber liegt -->
{#each items as { blockIndex, variant: v } (blockIndex)}
  {#each v.units as u (u.index)}
    {#if selectedKey === unitKey(blockIndex, u.index)}
      <PlanSelection rings={[u.polygon.map(P)]} name={t(ZI_TO_UNIT[u.unitType])} value={`${formatNumber(u.woflvM2, 0)} m²`} px={px ?? fs * 0.1} />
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
  .unit:not(.still):hover .unit-outline,
  .unit:not(.still):focus-visible .unit-outline {
    stroke: var(--v-300);
    stroke-width: 1.5;
    fill: rgba(116, 77, 190, 0.05);
  }
</style>
