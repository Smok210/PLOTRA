<script lang="ts">
  import { PAL } from '../lib/palette.gen';
  // Fassade gestalten, einfache Ansicht (Dok. 76 §18): für die frühe Planung nur Entscheidungen über das Erscheinungsbild –
  // Stil, Material, abgesetzte Geschosse, Rahmenfarbe, Fensterform, Sonnenschutz, Geländer, Gliederung. Keine Maße; die
  // Bauteile mit Zentimetern liegen in den Feinheiten (FacadeEditor.svelte).
  import {
    DEFAULT_FACADE_GRID, DIVISIONS, DIVISION_LABEL, FACADE_GRIDS, FACADE_GRID_LABEL, FACADE_STYLES, FRAME_MATS, MAIN_STYLES, PITCHED_ROOF_MATS, WINDOW_FORMATS, WINDOW_FORMAT_LABEL, finishParts, RAILINGS, ROOF_MATS, SHADE_KINDS, TRIM_DEFAULT, TRIM_KINDS, TRIM_LABEL, WALL_MATS, matOf, partMat, resolveParts, styleOf,
    type Division, type FacadeDesign, type FacadeGrid, type FacadeStyle, type Railing, type WindowFormat, type ResolvedDesign, type Scope, type ShadeKind, type TrimKind,
  } from '../lib/scene/facadeDesign';
  import { decimalSeparator, t } from '../lib/i18n/index.svelte';
  import { TIMBER_STYLES, TIMBER_WALLS } from '../lib/workspace/highRiseFacade';
  import { FACADE_ORDERS, ORDER_FIELDS, apartWall, orderMisses, orderOf, roofFormFor, type FacadeOrderPreset } from '../lib/scene/facadeOrders';
  import { ruleActionAt } from '../lib/scene/facadeRules';
  import { cornerMatFor } from '../lib/scene/facadeDesign';
  import Button from '../components/ui/Button.svelte';
  import Checkbox from '../components/ui/Checkbox.svelte';
  import SegmentedControl from '../components/ui/SegmentedControl.svelte';
  import Select from '../components/ui/Select.svelte';
  import { tooltip } from '../lib/actions/tooltip';

  let {
    design,
    raw,
    readOnly = false,
    hasStreets = false,
    hasNoise = false,
    write,
    thumbOf,
    suggested = [],
    noPlans = false,
    note = '',
    insight = null,
    highRise = false,
    marks = false,
    onMarks,
    onStreetView,
    onRender,
    plansStale = false,
    hasPlans = false,
    plansRunning = false,
    onRecalc,
    roofType = 'flat',
    onRoofForm,
    hasStaffel = false,
    groundHeight = null,
    onStaffel,
    onTallBase, office = false }: {
    design: ResolvedDesign;
    raw: FacadeDesign;
    readOnly?: boolean;
    /** das Grundstück hat eine Straßenkante: „Straßenseite“ lässt sich absetzen */
    hasStreets?: boolean;
    /** für das Gebäude liegen Lärmdaten vor */
    hasNoise?: boolean;
    write: (next: FacadeDesign) => void;
    /** das Gebäude im jeweiligen Stil als kleines Bild (Dok. 76 §23); leer, solange es keine Ansicht gibt */
    thumbOf?: (id: string) => string;
    /** drei Stile passend zum Ort (Dok. 76 §21), stehen vorn und tragen ein Zeichen */
    suggested?: string[];
    /** noch keine Grundrisse: Fenster und Balkone fehlen im 3D */
    noPlans?: boolean;
    /** was der Vorschlag über den Ort weiß */
    note?: string;
    /** was die Fassade über den Entwurf sagt: Räume unter dem Mindestwert, Fensteranteil nach Süden und Westen */
    insight?: { dim: number; rooms: number; swShare: number; withPlans: boolean; shops: number; parapet?: { short: number; pairs: number; min: number | null } | null; order?: { widths: number; minPier: number | null; pierRatio: number | null; rhythm: number | null; openings: number } | null; share?: number } | null;
    /** Hochhaus (Dok. 81 Phase E): Außenwände nichtbrennbar – Holzstile und Holzwände werden nicht angeboten */
    highRise?: boolean;
    marks?: boolean;
    onMarks?: (v: boolean) => void;
    onStreetView?: () => void;
    onRender?: () => void;
    /** Grundrisse passen nicht mehr zur Gestaltung (Fassadenraster geändert) */
    plansStale?: boolean;
    /** es gibt Grundrisse, die sich neu berechnen lassen */
    hasPlans?: boolean;
    plansRunning?: boolean;
    onRecalc?: () => void;
    /** Dachform des Gebäudes (flat, gable, hip …) */
    roofType?: string;
    /** Dachform des Gebäudes ändern (Vorschlag passend zur Fassade) */
    onRoofForm?: (type: 'flat' | 'gable') => void;
    /** das Gebäude hat schon ein Staffelgeschoss */
    hasStaffel?: boolean;
    /** Höhe des Erdgeschosses (m); null = unbekannt */
    groundHeight?: number | null;
    onStaffel?: () => void;
    onTallBase?: () => void;
    /** Bürobau (Dok. 121): Büro-Ordnungen statt der Wohnordnungen */
    office?: boolean;
  } = $props();

  const patch = (p: Partial<FacadeDesign>) => write({ ...raw, style: design.style, ...p });

  /**
   * neuer Stil: seine Wand, sein Dach und seine Rahmen gelten. Bringt der Stil eine eigene Ordnung mit (abgesetzte Geschosse,
   * Gliederung, Bogenfenster), gilt sie; sonst bleiben die bisherigen abgesetzten Flächen und die Gliederung. Regeln bleiben.
   */
  function pickStyle(id: string) {
    const st = styleOf(id);
    const scopes = Object.fromEntries(Object.entries(raw.scopes ?? {}).flatMap(([k, v]) => (v?.wall ? [[k, { wall: v.wall }]] : [])));
    const order: FacadeDesign = st.preset
      ? structuredClone(st.preset)
      : { ...(Object.keys(scopes).length ? { scopes } : {}), ...(raw.trims ? { trims: $state.snapshot(raw.trims) } : {}), ...(raw.arched ? { arched: true } : {}) };
    // mit einer Fassadenordnung bleibt deren Gliederung (der Stil liefert dann nur Material), eigene Gliederung bleibt eigen
    if (raw.order && !raw.trims) delete order.trims;
    const keep = Object.fromEntries((['shade', 'noise', 'pv', 'terrace', 'corner', 'entrance', 'grid', 'order', 'rules'] as const).flatMap((k) => (raw[k] ? [[k, $state.snapshot(raw[k])]] : [])));
    write({ style: id, ...order, ...keep });
  }
  /** zurück auf den reinen Stil: eigene Wand, Rahmen, abgesetzte Flächen, Gliederung und Bauteile entfallen; die Schalter bleiben */
  function resetStyle() {
    write(styleBase(design.style, raw.order));
  }
  /** reiner Stil (mit Ordnung: ohne die Gliederung des Stils, die der Ordnung gilt) samt den Schaltern */
  function styleBase(id: string, order: string | undefined): FacadeDesign {
    const st = styleOf(id);
    const pre: FacadeDesign = st.preset ? structuredClone(st.preset) : {};
    if (order) delete pre.trims;
    const keep = Object.fromEntries((['shade', 'noise', 'pv', 'terrace', 'corner', 'entrance', 'grid', 'order'] as const).flatMap((k) => (raw[k] ? [[k, $state.snapshot(raw[k])]] : [])));
    return { style: st.id, ...pre, ...keep };
  }
  /**
   * Fassadenordnung wählen (Dok. 94 §7 Schritt 5): Format, Teilung, Muster und Gliederung der Ordnung gelten (eigene Werte dieser
   * Felder entfallen); Material und Stil bleiben. Ohne Ordnung gilt wieder der Stil. Das Raster übernimmt die Ordnung nicht
   * selbsttätig – es verändert die Grundrisse.
   */
  function pickOrder(id: string | null) {
    const next: FacadeDesign = { ...$state.snapshot(raw), style: design.style };
    for (const k of ORDER_FIELDS) delete next[k];
    if (id) next.order = id;
    else {
      delete next.order;
      const pre = styleOf(design.style).preset;
      if (pre?.trims) next.trims = structuredClone(pre.trims);
    }
    write(next);
  }
  // Stile als Bilder (Dok. 76 §23): die Vorschläge zum Ort vorn, dann die Hauptstile; die übrigen auf Wunsch
  let more = $state(false);
  const ordered = $derived([...suggested.map((id) => styleOf(id)), ...FACADE_STYLES.filter((x) => !suggested.includes(x.id))].filter((x) => !highRise || !TIMBER_STYLES.has(x.id) || x.id === design.style));
  const base = $derived(ordered.filter((x) => suggested.includes(x.id) || FACADE_STYLES.indexOf(x) < MAIN_STYLES));
  const inMore = $derived(!base.some((x) => x.id === design.style));
  const shown = $derived(more || inMore ? ordered : base);

  // kleines Bild je Stil: ein Fenster des Stils auf seiner Wand
  const PX = 15;
  function thumb(st: FacadeStyle) {
    const W = 1.26, H = 1.38;
    const x0 = 32 - (W * PX) / 2, zb = 36;
    return resolveParts(finishParts(st.groups['window:m'] ?? [], 'window', W, H, st.division ?? 'phi', null), W, H, st.reveal, { guard: false, sill: true })
      .filter((b) => !b.part.shape)
      .sort((a, b) => Math.max(a.y1, a.yt1) - Math.max(b.y1, b.yt1))
      .map((b) => ({ x: x0 + b.x0 * PX, y: zb - b.z1 * PX, w: (b.x1 - b.x0) * PX, h: (b.z1 - b.z0) * PX, fill: matOf(partMat(b.part.mat, st.wall)).color }));
  }

  // abgesetzte Flächen: eigenes Wandmaterial für Erdgeschoss, oberstes Geschoss und Straßenseite
  const APART: [Scope, string][] = [['base', 'Ground floor'], ['top', 'Top floor'], ['street', 'Street side']];
  /** abgesetzte Fläche: ein Material, das sich von der Wand abhebt (Sockel dunkel, Dachgeschoss leicht, Straßenseite warm) */
  function contrastWall(sc: Scope, wall: string): string {
    const lum = (m: string) => { const c = matOf(m).color; const v = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); return (0.3 * v[0]! + 0.59 * v[1]! + 0.11 * v[2]!) / 255; };
    const light = lum(wall) > 0.6;
    const pick = (sc === 'base' ? (light ? ['brick_dark', 'concrete'] : ['plaster_white', 'stone']) : sc === 'top' ? (light ? ['metal_dark', 'timber_grey'] : ['metal_light', 'plaster_white']) : (light ? ['brick_red', 'brick_light'] : ['plaster_warm', 'stone'])).filter((m) => !highRise || !TIMBER_WALLS.has(m));
    return pick.find((m) => m !== wall) ?? pick[0]!;
  }
  function setApart(sc: Scope, wall: string) {
    const scopes = { ...(raw.scopes ?? {}) };
    const cur = { ...(scopes[sc] ?? {}) };
    if (wall) cur.wall = wall;
    else delete cur.wall;
    if (Object.keys(cur).length) scopes[sc] = cur;
    else delete scopes[sc];
    patch({ scopes });
  }

  // Sonnenschutz: wie im Stil, keiner, oder eine Art – dann an Ost-, Süd- und Westseite
  type Shade = 'style' | 'none' | ShadeKind;
  const shade = $derived<Shade>(!design.shade.sides.length ? 'none' : (design.shade.add ?? 'style'));
  const SHADE_SHORT: Record<Shade, string> = { style: 'As in the style', none: 'None', awning: 'Awnings', blind: 'Blinds', shutters: 'Shutters', fins: 'Vertical fins' };
  function setShade(v: Shade) {
    if (v === 'style') {
      const { shade: _drop, ...rest } = raw;
      return write({ ...rest, style: design.style });
    }
    patch({ shade: v === 'none' ? { sides: [] } : { sides: ['E', 'S', 'W'], add: v } });
  }

  const RAIL_LABEL: Record<Railing, string> = { glass: 'Glass', bars: 'Bars', solid: 'Solid parapet' };

  /** Gliederung ein- und ausschalten; das Material hebt sich von der Wand ab */
  function toggleTrim(k: TrimKind) {
    const trims = { ...(raw.trims ?? $state.snapshot(design.trims)) };
    if (trims[k]) delete trims[k];
    else {
      const def = TRIM_DEFAULT[k];
      trims[k] = { ...def, mat: def.mat === design.wall ? (design.wall === 'plaster_white' ? 'plaster_warm' : 'plaster_white') : def.mat };
    }
    patch({ trims });
  }
  /** Fensterformat und Teilung (Dok. 94): der Wert des Stils wird nicht gespeichert */
  function setWin<K extends 'format' | 'division'>(k: K, v: K extends 'format' ? WindowFormat : Division) {
    const st = styleOf(design.style);
    const ord = orderOf(raw.order);
    const own = k === 'format' ? (ord?.format ?? st.format ?? 'plan') : (ord?.division ?? st.division ?? 'phi');
    const { [k]: _drop, ...rest } = raw;
    write(v === own ? { ...rest, style: design.style } : { ...rest, style: design.style, [k]: v });
  }
  // Besonderheiten (Dok. 94 §15 Ideen): der Wert der Ordnung wird nicht gespeichert, nur die Abweichung
  type Feature = 'stagger' | 'cornerWindows' | 'patchwork' | 'deepReveals' | 'baseLarge';
  const FEATURES: [Feature, string][] = [['stagger', 'Offset per floor'], ['cornerWindows', 'Corner windows'], ['deepReveals', 'Deep reveals south/west'], ['baseLarge', 'Glazed ground floor'], ['patchwork', 'Patchwork']];
  function setFeature(k: Feature, v: boolean) {
    const own = !!orderOf(raw.order)?.[k];
    const { [k]: _drop, ...rest } = raw;
    write(v === own ? { ...rest, style: design.style } : { ...rest, style: design.style, [k]: v });
  }
  /** Fensterbänder: der Wert der Ordnung wird nicht gespeichert */
  function setRibbon(v: boolean) {
    const own = !!orderOf(raw.order)?.ribbon;
    const { ribbon: _drop, ...rest } = raw;
    write(v === own ? { ...rest, style: design.style } : { ...rest, style: design.style, ribbon: v });
  }
  const FORMAT_HINT: Readonly<Record<WindowFormat, string>> = {
    plan: '',
    low: 'Living and bedroom windows get a 50 cm sill; a transom at 90 cm (or the higher guard height of the state) with fixed glazing below.',
    floor: 'Living and bedroom windows reach the floor; a railing in front where the fall height requires it.',
    floorTransom: 'Living and bedroom windows reach the floor; a transom at the guard height with fixed glazing below, no railing.',
  };
  function setFrame(m: string) {
    if (m) return patch({ frame: m });
    const { frame: _drop, ...rest } = raw;
    write({ ...rest, style: design.style });
  }
  /** Schalter der Gestaltung (Dach, Ecken, Eingänge): an = true, aus = Feld entfernen */
  function flag(k: 'pv' | 'terrace' | 'corner' | 'entrance', on: boolean) {
    const next: FacadeDesign = { ...raw, style: design.style };
    if (on) next[k] = true;
    else delete next[k];
    write(next);
  }
  /** eigene Änderungen gegenüber dem reinen Stil (ohne die Schalter für Ort, Dach, Ecken, Eingänge) */
  /** Fassade ohne Ordnung (Dok. 94 P1/P2): mehr als drei Fensterbreiten oder Achsabstände unter 70 % gleichmäßig */
  const unruly = $derived(!!insight?.order && insight.order.openings >= 6 && (insight.order.widths > 3 || (insight.order.rhythm ?? 1) < 0.7));
  const customised = $derived.by(() => {
    const st = styleOf(design.style);
    const base: Record<string, unknown> = { style: st.id, ...(st.preset ? structuredClone(st.preset) : {}) };
    if (raw.order) delete base.trims;
    const own: Record<string, unknown> = Object.fromEntries(Object.entries($state.snapshot(raw) as Record<string, unknown>).filter(([k, v]) => v !== undefined && !['shade', 'noise', 'pv', 'terrace', 'corner', 'entrance', 'grid', 'order'].includes(k)));
    own.style = st.id;
    const norm = (o: Record<string, unknown>) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
    return norm(own) !== norm(base);
  });
  // ---- Fassadenordnung (Dok. 94 §6): Karten mit einer kleinen Ansicht, Zielwerte, empfohlenes Raster ----
  const order = $derived(orderOf(design.order));
  /** Ansicht 4 Geschosse × 5 Achsen: Fenster nach Format und Muster der Ordnung, Loggien, Balkone, Gliederung */
  /** Ordnungen zur Nutzung: Bürobau nur Büro-Ordnungen, sonst die Wohnordnungen */
  const orders = $derived(FACADE_ORDERS.filter((o) => (o.use === 'office') === office));
  function orderThumb(o: FacadeOrderPreset, wall: string) {
    const M = 3.4, bay = 2.5, sh = 3, rows = 4, axes = 5;
    const x0 = (64 - axes * bay * M) / 2, zb = 43;
    const glass = PAL.graphite75, deep = PAL.graphite100;
    const contrast = matOf(cornerMatFor(wall)).color;
    // Büro-Ordnung: Glasfelder je Modul, Bänder vor den Decken, senkrechte Glieder auf jeder bzw. jeder zweiten Modulfuge
    if (o.use === 'office') {
      const mod = 1.35 * M, n = 10, ox = (64 - n * mod) / 2, fh = 3.75 * M * 0.8, top = 43 - 4 * fh;
      const r: { x: number; y: number; w: number; h: number; fill: string; op?: number }[] = [];
      const bandH = (o.trims.band?.size ?? 0.4) * M * 0.8;
      const bandFill = o.trims.band ? (o.trims.band.mat === 'metal_dark' ? deep : contrast) : matOf(o.wall ?? 'glass_spandrel').color;
      for (let row = 0; row < 4; row++) {
        const fz = 43 - row * fh;
        r.push({ x: ox, y: fz - fh, w: n * mod, h: fh, fill: glass, op: 0.85 });
        r.push({ x: ox, y: fz - fh, w: n * mod, h: bandH, fill: bandFill });
      }
      const mu = o.mullions;
      if (mu) {
        const w = Math.max(0.5, mu.size * M * (mu.out > 0.3 ? 1.6 : 1));
        const fill = mu.mat === 'frame' ? deep : mu.mat === 'metal_light' ? PAL.fog50 : contrast;
        for (let k = 0; k <= n; k += Math.max(1, mu.every)) r.push({ x: ox + k * mod - w / 2, y: top, w, h: 43 - top, fill });
      }
      return { x0: ox, w: n * mod, top, rects: r };
    }
    const ww = (o.grid === 'wide' ? 1.6 : 1.135) * M;
    const rects: { x: number; y: number; w: number; h: number; fill: string; op?: number }[] = [];
    const sill = o.format === 'low' ? 0.5 : o.format === 'plan' ? 0.9 : 0;
    // Dreiteilung: abgesetztes Erdgeschoss bzw. oberstes Geschoss
    for (const sc of o.apart ?? []) rects.push({ x: x0, y: sc === 'base' ? zb - sh * M : zb - rows * sh * M, w: axes * bay * M, h: sh * M, fill: matOf(apartWall(sc, wall, cornerMatFor(wall))).color });
    // Patchwork: Wandfelder in zwei weiteren Tönen (feste Streuung wie in der Fassade)
    if (o.patchwork) {
      const tones = [matOf(cornerMatFor(wall)).color, contrast];
      for (let row = 1; row < rows; row++)
        for (let c = 0; c < axes * 2; c++)
          for (let r = 0; r < 2; r++) {
            const q = ((c * 7 + row * 13 + r * 5) % 10) / 10;
            if (q < 0.5) continue;
            rects.push({ x: x0 + c * bay * M * 0.5, y: zb - row * sh * M - (r + 1) * sh * M * 0.5, w: bay * M * 0.5, h: sh * M * 0.5, fill: tones[q < 0.8 ? 0 : 1]!, op: 0.55 });
          }
    }
    for (let row = 0; row < rows; row++) {
      const fz = zb - row * sh * M;
      for (let axis = 0; axis < axes; axis++) {
        // Versatz je Geschoss: abwechselnd ein Achtelfeld nach links bzw. rechts
        const cx = x0 + (axis + 0.5) * bay * M + (o.stagger && row > 0 ? (row % 2 ? 0.32 : -0.32) * M : 0);
        const act = ruleActionAt(o.rules, { axis, axes, row, rows, line: 't' });
        if (act === 'none') continue;
        if (act === 'winterGarden') {
          // Wintergarten: Glasschicht über die ganze Feldbreite, Platte unten
          rects.push({ x: cx - 1.2 * M, y: fz - (sh - 0.2) * M, w: 2.4 * M, h: (sh - 0.2) * M, fill: PAL.fog75, op: 0.9 });
          rects.push({ x: cx - 1.2 * M, y: fz - 0.2 * M, w: 2.4 * M, h: 0.2 * M, fill: contrast });
          continue;
        }
        if (act === 'bay') {
          // Erker: heller Vorbau, Brüstung unten, Glas
          rects.push({ x: cx - 1.0 * M, y: fz - sh * M, w: 2.0 * M, h: sh * M, fill: contrast });
          rects.push({ x: cx - 0.8 * M, y: fz - (sh - 0.35) * M, w: 1.6 * M, h: (sh - 0.85) * M, fill: glass });
          continue;
        }
        if (act === 'loggia') {
          rects.push({ x: cx - 1.05 * M, y: fz - 2.6 * M, w: 2.1 * M, h: 2.6 * M, fill: deep, op: 0.85 });
          rects.push({ x: cx - 1.05 * M, y: fz - 1.0 * M, w: 2.1 * M, h: 1.0 * M, fill: matOf(wall).color });
          continue;
        }
        const s0 = row === 0 ? 0.9 : act === 'french' || act === 'balcony' ? 0 : sill;
        // bodentief (Fenstertür, Balkon) dunkler: das Muster der Ordnung soll in der kleinen Ansicht lesbar sein
        rects.push({ x: cx - ww / 2, y: fz - 2.285 * M, w: ww, h: (2.285 - s0) * M, fill: s0 < 0.05 && row > 0 && o.format !== 'floor' && o.format !== 'floorTransom' ? deep : glass });
        if (row > 0 && (o.format === 'low' || o.format === 'floorTransom') && act !== 'french' && act !== 'balcony') rects.push({ x: cx - ww / 2, y: fz - 0.95 * M, w: ww, h: 0.12 * M, fill: matOf(wall).color });
        if (act === 'balcony') rects.push({ x: cx - 1.0 * M, y: fz - 1.0 * M, w: 2.0 * M, h: 1.0 * M, fill: contrast, op: 0.9 });
        // Eckfenster: an den Enden bis an die Ecke
        if (o.cornerWindows && row > 0 && (axis === 0 || axis === axes - 1)) rects.push({ x: axis === 0 ? x0 : cx, y: fz - 2.285 * M, w: (axis === 0 ? cx - x0 : x0 + axes * bay * M - cx), h: (2.285 - s0) * M, fill: glass });
        // Schiebeläden neben den Fenstern
        if (o.shade?.add === 'shutters' && row > 0 && act === null) rects.push({ x: cx + ww / 2, y: fz - 2.285 * M, w: ww * 0.5, h: (2.285 - s0) * M, fill: matOf('timber').color });
      }
    }
    const tr = o.trims;
    const W = axes * bay * M;
    if (tr.band) for (let row = 1; row < rows; row++) rects.push({ x: x0, y: zb - row * sh * M - tr.band.size * M, w: W, h: Math.max(1, tr.band.size * M), fill: contrast });
    if (tr.pilaster) for (let a = 0; a <= axes; a++) rects.push({ x: x0 + a * bay * M - (tr.pilaster.size * M) / 2, y: zb - rows * sh * M, w: Math.max(1, tr.pilaster.size * M), h: rows * sh * M, fill: contrast });
    if (tr.plinth) rects.push({ x: x0, y: zb - tr.plinth.size * M, w: W, h: tr.plinth.size * M, fill: contrast });
    if (tr.cornice) rects.push({ x: x0 - 1, y: zb - rows * sh * M - 1.2, w: W + 2, h: 1.6, fill: contrast });
    return { rects, x0, w: W, top: zb - rows * sh * M };
  }
  /** verfehlte Zielwerte der Ordnung an der Fassade (nur mit Grundrissen) */
  const misses = $derived(order && insight?.order && insight.share !== undefined ? orderMisses(order.target, { ...insight.order, share: insight.share }) : []);
  const MISS_TEXT: Record<string, string> = {
    widths: 'more window widths than the order allows ({n})',
    rhythm: 'bays less even than the order asks ({p} %)',
    shareLow: 'opening share (windows and loggias) below the target ({s} %)',
    shareHigh: 'opening share (windows and loggias) above the target ({s} %)',
  };
  const gridAdvice = $derived(!!order && order.grid !== 'plan' && (raw.grid ?? DEFAULT_FACADE_GRID) !== order.grid);
  // Dach passend zur Fassade (Nutzer 29.11.2026): Deckung bei geneigtem Dach, Vorschlag der Dachform zur Ordnung bzw. zum Stil
  const pitched = $derived(roofType !== 'flat');
  const roofAdvice = $derived.by(() => {
    const want = roofFormFor(design.order, design.style);
    if (!want) return null;
    return (want === 'flat') === !pitched ? null : want;
  });
  const styleFrame = $derived(styleOf(design.style).groups['window:m']?.find((p) => (FRAME_MATS as readonly string[]).includes(p.mat))?.mat ?? 'frame');
</script>

<div class="fq">
  {#if noPlans}<p class="info">{t('No floor plans yet: windows and balconies appear after the “Floor plans” step. Style and materials already apply.')}</p>{/if}
  <section>
    <h3>{t('Facade order')}</h3>
    <p class="hint">{t('The order sets window format, division, the pattern of loggias and balconies, plinth and bands; the style below sets the material.')}</p>
    <div class="cards">
      <!-- Bürobau: ohne eigene Wahl gilt die Glasfassade, „wie im Stil“ gibt es nicht -->
      {#if !office}
      <button type="button" class="card" class:on={!design.order} disabled={readOnly} onclick={() => pickOrder(null)} use:tooltip={t('As in the style')}>
        <svg viewBox="0 0 64 44" aria-hidden="true"><rect width="64" height="44" fill={matOf(design.wall).color} opacity="0.55" /></svg>
        <span>{t('As in the style')}</span>
      </button>
      {/if}
      {#each orders as o (o.id)}
        {@const th = orderThumb(o, design.wall)}
        <button type="button" class="card" class:on={design.order === o.id} disabled={readOnly} onclick={() => pickOrder(o.id)} use:tooltip={t(o.note)}>
          <svg viewBox="0 0 64 44" aria-hidden="true">
            <rect width="64" height="44" fill={PAL.fog10} />
            <rect x={th.x0} y={th.top} width={th.w} height={43 - th.top} fill={matOf(design.wall).color} />
            {#each th.rects as r, i (i)}<rect x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} opacity={r.op ?? 1} />{/each}
          </svg>
          <span>{t(o.label)}</span>
        </button>
      {/each}
    </div>
    {#if order}
      <p class="hint">{t(order.note)}</p>
      {#if order.suggest?.includes('staffel') && !hasStaffel && onStaffel && !readOnly}
        <p class="hint">{t('A set-back top floor completes this order.')}</p>
        <button type="button" class="more" onclick={onStaffel}>{t('Add a set-back top floor')}</button>
      {/if}
      {#if order.suggest?.includes('tallBase') && groundHeight !== null && groundHeight < 4 && onTallBase && !readOnly}
        <p class="hint">{t('A taller ground floor (4.50 m) makes the base read as its own zone, e.g. for shops.')}</p>
        <button type="button" class="more" onclick={onTallBase}>{t('Raise the ground floor to 4.50 m')}</button>
      {/if}
      {#if hasStreets}
        <div class="line">
          <span class="k">{t('Courtyard side')}</span>
          <div class="sel"><Select stretch size="small" ariaLabel={t('Courtyard side')} value={raw.orderCourt ?? ''} disabled={readOnly} options={[{ value: '', label: t('Like the street side') }, ...orders.map((o) => ({ value: o.id, label: t(o.label) }))]} onchange={(v) => { const { orderCourt: _c, ...rest } = raw; write(v ? { ...rest, style: design.style, orderCourt: v } : { ...rest, style: design.style }); }} /></div>
        </div>
      {/if}
      {#if gridAdvice}
        <p class="hint">{t('This order places windows on bays of {m} m. The floor plans follow once the grid is set and they are recalculated.', { m: (order.grid === 'wide' ? '3.75' : '2.50').replace('.', decimalSeparator()) })}</p>
        {#if !readOnly}<button type="button" class="more" onclick={() => patch({ grid: order.grid })}>{t('Use the grid of the order')}</button>{/if}
      {/if}
    {/if}
  </section>

  <section>
    <h3>{t('Style')}</h3>
    {#if suggested.length && note}<p class="hint">{note}</p>{/if}
    {#if highRise}<p class="hint">{t('High-rise: outer walls must be non-combustible – timber facades are not offered.')}</p>{/if}
    <div class="cards">
      {#each shown as st (st.id)}
        {@const img = thumbOf?.(st.id) ?? ''}
        <button type="button" class="card" class:on={design.style === st.id} disabled={readOnly} onclick={() => pickStyle(st.id)} use:tooltip={t(st.label)}>
          {#if img}<span class="vimg">{@html img}</span>{:else}
          <svg viewBox="0 0 64 44" aria-hidden="true">
            <rect width="64" height="44" fill={matOf(st.wall).color} />
            {#if st.preset?.scopes?.top?.wall}<rect width="64" height="9" fill={matOf(st.preset.scopes.top.wall).color} />{/if}
            {#if st.preset?.scopes?.base?.wall}<rect y="36" width="64" height="8" fill={matOf(st.preset.scopes.base.wall).color} />{/if}
            {#if st.preset?.trims?.cornice}<rect width="64" height="3" fill={matOf(st.preset.trims.cornice.mat).color} />{/if}
            {#if st.preset?.trims?.band}<rect y="8" width="64" height="2.5" fill={matOf(st.preset.trims.band.mat).color} />{/if}
            {#if st.preset?.trims?.plinth}<rect y="38" width="64" height="6" fill={matOf(st.preset.trims.plinth.mat).color} />{/if}
            <rect x={32 - (1.26 * PX) / 2} y={36 - 1.38 * PX} width={1.26 * PX} height={1.38 * PX} fill={PAL.graphite75} />
            {#each thumb(st) as r, i (i)}<rect x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />{/each}
            {#if st.preset?.arched}<path d={`M${32 - (1.26 * PX) / 2 - 0.5} ${36 - 1.38 * PX - 0.5}h${1.26 * PX + 1}v${0.63 * PX}a${0.63 * PX + 0.5} ${0.63 * PX} 0 0 0 ${-(1.26 * PX + 1)} 0z`} fill={matOf(st.wall).color} />{/if}
          </svg>{/if}
          <span>{t(st.label)}</span>
          {#if suggested.includes(st.id)}<span class="badge">{t('Suits the location')}</span>{/if}
        </button>
      {/each}
    </div>
    {#if !inMore}
      <button type="button" class="more" aria-expanded={more} onclick={() => (more = !more)}>{more ? t('Fewer styles') : t('More styles')} <span aria-hidden="true">{more ? '▴' : '▾'}</span></button>
    {/if}
  </section>

  <section>
    <h3>{t('Wall')}</h3>
    <div class="swatches">
      {#each WALL_MATS as m (m)}
        <button type="button" class="sw" class:on={design.wall === m} style:background={matOf(m).color} disabled={readOnly || (highRise && TIMBER_WALLS.has(m) && design.wall !== m)} use:tooltip={highRise && TIMBER_WALLS.has(m) ? `${t(matOf(m).label)} – ${t('not permitted on a high-rise')}` : t(matOf(m).label)} aria-label={t(matOf(m).label)} aria-pressed={design.wall === m} onclick={() => patch({ wall: m })}></button>
      {/each}
    </div>
    <p class="name">{t(matOf(design.wall).label)}</p>
    <p class="k sub">{t('Set apart')}</p>
    <div class="chips">
      {#each APART.filter(([sc]) => sc !== 'street' || hasStreets) as [sc, label] (sc)}
        {@const on = !!design.scopes[sc]?.wall}
        <button type="button" class:on disabled={readOnly} aria-pressed={on} onclick={() => setApart(sc, on ? '' : contrastWall(sc, design.wall))}>{t(label)}</button>
      {/each}
    </div>
    <div class="apart">
      {#each APART.filter(([sc]) => (sc !== 'street' || hasStreets) && design.scopes[sc]?.wall) as [sc, label] (sc)}
        {@const cur = design.scopes[sc]?.wall ?? ''}
        <label>
          <span>{t(label)}</span>
          <span class="swsel"><i style:background={matOf(cur).color}></i>
            <div class="sel"><Select stretch size="small" ariaLabel={t(label)} value={cur} disabled={readOnly} options={WALL_MATS.map((m) => ({ value: m, label: t(matOf(m).label), disabled: !!highRise && TIMBER_WALLS.has(m) && cur !== m }))} onchange={(v) => setApart(sc, v)} /></div></span>
        </label>
      {/each}
    </div>
  </section>

  <section>
    <h3>{t('Windows')}</h3>
    <div class="line">
      <span class="k">{t('Frame')}</span>
      <div class="swatches small">
        {#each FRAME_MATS as m (m)}
          {@const on = (design.frame ?? styleFrame) === m}
          <button type="button" class="sw" class:on style:background={matOf(m).color} disabled={readOnly} use:tooltip={t(matOf(m).label)} aria-label={t(matOf(m).label)} aria-pressed={on} onclick={() => setFrame(m === styleFrame ? '' : m)}></button>
        {/each}
      </div>
    </div>
    <div class="line">
      <span class="k">{t('Shape')}</span>
      <div class="dis">
        <SegmentedControl stretch disabled={readOnly} label={t('Shape')} value={design.arched ? 'arched' : 'straight'} options={[{ value: 'straight', label: t('Straight') }, { value: 'arched', label: t('Arched') }]} onchange={(v) => { if (v === 'straight') { const { arched: _a, ...rest } = raw; write({ ...rest, style: design.style }); } else patch({ arched: true }); }} />
      </div>
    </div>
    <div class="line">
      <span class="k">{t('Format')}</span>
      <div class="sel"><Select stretch size="small" ariaLabel={t('Format')} value={design.format} disabled={readOnly} options={WINDOW_FORMATS.map((f) => ({ value: f, label: t(WINDOW_FORMAT_LABEL[f]) }))} onchange={(v) => setWin('format', v as WindowFormat)} /></div>
    </div>
    {#if FORMAT_HINT[design.format]}<p class="hint">{t(FORMAT_HINT[design.format])}</p>{/if}
    <div class="line">
      <span class="k">{t('Grid')}</span>
      <div class="sel"><Select stretch size="small" ariaLabel={t('Grid')} value={raw.grid ?? DEFAULT_FACADE_GRID} disabled={readOnly} options={FACADE_GRIDS.map((g) => ({ value: g, label: t(FACADE_GRID_LABEL[g]) }))} onchange={(v) => { const { grid: _g, ...rest } = raw; write(v === DEFAULT_FACADE_GRID ? { ...rest, style: design.style } : { ...rest, style: design.style, grid: v as FacadeGrid }); }} /></div>
    </div>
    {#if (raw.grid ?? DEFAULT_FACADE_GRID) !== 'plan'}<p class="hint">{t('Windows of one width sit on the centres of equal bays, one per bay of a room. Takes effect when the floor plans are calculated.')}</p>{/if}
    {#if plansStale}
      <p class="hint warn-line">{t('The floor plans no longer match the building or its facade grid.')}</p>
    {/if}
    {#if (plansStale || (hasPlans && (raw.grid ?? DEFAULT_FACADE_GRID) !== 'plan') || plansRunning) && !readOnly && onRecalc}
      <button type="button" class="more" disabled={plansRunning} onclick={onRecalc}>{plansRunning ? t('Calculating …') : t('Recalculate floor plans')}</button>
    {/if}
    <p class="k sub">{t('Special features')}</p>
    <div class="chips">
      {#each FEATURES as [k, label] (k)}
        <button type="button" class:on={design[k]} disabled={readOnly} aria-pressed={design[k]} onclick={() => setFeature(k, !design[k])}>{t(label)}</button>
      {/each}
    </div>
    <div class="line">
      <span class="k">{t('Ribbon windows')}</span>
      <div class="dis">
        <SegmentedControl stretch disabled={readOnly} label={t('Ribbon windows')} value={design.ribbon ? 'bands' : 'single'} options={[{ value: 'single', label: t('Single') }, { value: 'bands', label: t('As bands') }]} onchange={(v) => setRibbon(v === 'bands')} />
      </div>
    </div>
    {#if design.ribbon}<p class="hint">{t('Neighbouring windows of the same height join into bands of up to 9 m, with mullions at even spacing.')}</p>{/if}
    <div class="line">
      <span class="k">{t('Division')}</span>
      <div class="sel"><Select stretch size="small" ariaLabel={t('Division')} value={design.division} disabled={readOnly} options={DIVISIONS.map((d) => ({ value: d, label: t(DIVISION_LABEL[d]) }))} onchange={(v) => setWin('division', v as Division)} /></div>
    </div>
    <div class="line">
      <span class="k">{t('Sun protection')}</span>
      <div class="sel"><Select stretch size="small" ariaLabel={t('Sun protection')} value={shade} disabled={readOnly} options={[{ value: 'style', label: t(SHADE_SHORT.style) }, { value: 'none', label: t(SHADE_SHORT.none) }, ...SHADE_KINDS.map((k) => ({ value: k, label: t(SHADE_SHORT[k]) }))]} onchange={(v) => setShade(v as Shade)} /></div>
    </div>
    {#if shade !== 'none' && !design.ownShade || (design.ownShade && shade !== 'none' && shade !== 'style')}<p class="hint">{t('Sun protection sits on the east, south and west sides.')}</p>{/if}
    {#if hasNoise && design.noise}<p class="hint">{t('Very loud facades get sound-control glazing.')}</p>{/if}
    {#if insight?.shops}<p class="hint">{t('Commercial ground floor: shopfronts to the street, windows to the courtyard.')}</p>{/if}
  </section>

  <section>
    <h3>{t('Balconies and roof')}</h3>
    <div class="line">
      <span class="k">{t('Railing')}</span>
      <div class="dis">
        <Select stretch size="small" ariaLabel={t('Railing')} value={design.railing} disabled={readOnly} options={RAILINGS.map((r) => ({ value: r, label: t(RAIL_LABEL[r]) }))} onchange={(v) => patch({ railing: v })} />
      </div>
    </div>
    <div class="line">
      <span class="k">{t('Roof')}</span>
      <div class="swatches small">
        {#if pitched}
          {#each PITCHED_ROOF_MATS as m (m)}
            <button type="button" class="sw" class:on={design.pitchedRoof === m} style:background={matOf(m).color} disabled={readOnly} use:tooltip={t(matOf(m).label)} aria-label={t(matOf(m).label)} aria-pressed={design.pitchedRoof === m} onclick={() => patch({ pitchedRoof: m })}></button>
          {/each}
        {:else}
          {#each ROOF_MATS as m (m)}
            <button type="button" class="sw" class:on={design.roof === m} style:background={matOf(m).color} disabled={readOnly} use:tooltip={t(matOf(m).label)} aria-label={t(matOf(m).label)} aria-pressed={design.roof === m} onclick={() => patch({ roof: m })}></button>
          {/each}
        {/if}
      </div>
    </div>
    {#if roofAdvice && onRoofForm}
      <p class="hint">{t(roofAdvice === 'gable' ? 'A pitched roof suits this facade.' : 'A flat roof with a parapet suits this facade.')}</p>
      {#if !readOnly}<button type="button" class="more" onclick={() => onRoofForm(roofAdvice!)}>{t(roofAdvice === 'gable' ? 'Give the building a gable roof' : 'Give the building a flat roof')}</button>{/if}
    {/if}
    {#if !pitched}
      <div class="chips">
        <button type="button" class:on={design.pv} disabled={readOnly} aria-pressed={design.pv} onclick={() => flag('pv', !design.pv)}>{t('Photovoltaics')}</button>
        <button type="button" class:on={design.terrace} disabled={readOnly} aria-pressed={design.terrace} onclick={() => flag('terrace', !design.terrace)}>{t('Roof terrace')}</button>
      </div>
    {/if}
  </section>

  <section>
    <h3>{t('Articulation')}</h3>
    <div class="chips">
      {#each TRIM_KINDS as k (k)}
        <button type="button" class:on={!!design.trims[k]} disabled={readOnly} aria-pressed={!!design.trims[k]} onclick={() => toggleTrim(k)}>{t(TRIM_LABEL[k])}</button>
      {/each}
      <button type="button" class:on={!!design.corner} disabled={readOnly} aria-pressed={!!design.corner} onclick={() => flag('corner', !design.corner)}>{t('Corner emphasis')}</button>
      <button type="button" class:on={design.entrance} disabled={readOnly} aria-pressed={design.entrance} onclick={() => flag('entrance', !design.entrance)}>{t('Entrances')}</button>
    </div>
  </section>

  {#if insight && (insight.dim > 0 || insight.swShare > 0.35 || !!insight.parapet?.short || unruly || misses.length > 0)}
    <section class="notes">
      <h3>{t('What the facade says')}</h3>
      {#if insight.parapet?.short}
        <p class="warn">{t('High-rise without sprinkler: {n} of {total} openings have less than 1 m of wall below the opening above ({min} m) and no balcony over them (fire cells, no. 8.1).', { n: insight.parapet.short, total: insight.parapet.pairs, min: (insight.parapet.min ?? 0).toFixed(2) })}</p>
      {/if}
      {#if insight.dim > 0}
        <p class="warn">{t('{n} of {total} habitable rooms get too little daylight.', { n: insight.dim, total: insight.rooms })}</p>
        <Checkbox checked={marks} label={t('Mark their windows in 3D')} onchange={(v) => onMarks?.(v)} />
      {/if}
      {#if insight.swShare > 0.35}
        <p class="warn">{t('High window share to the south and west ({p} %): check summer heat protection (DIN 4108-2).', { p: Math.round(insight.swShare * 100) })}{#if shade === 'none'}{' '}{t('No sun protection chosen.')}{/if}</p>
        {#if shade === 'none' && !readOnly}<button type="button" class="more" onclick={() => setShade('blind')}>{t('Add blinds to the east, south and west')}</button>{/if}
      {/if}
      {#if unruly && insight.order && !misses.length}
        <p class="warn">{t('Restless facade: {n} window widths, bays {p} % even.', { n: insight.order.widths, p: Math.round((insight.order.rhythm ?? 1) * 100) })}{#if insight.order.pierRatio !== null && insight.order.pierRatio < 0.6}{' '}{t('Narrowest pier {m} m.', { m: (insight.order.minPier ?? 0).toFixed(2).replace('.', decimalSeparator()) })}{/if}</p>
        {#if (raw.grid ?? DEFAULT_FACADE_GRID) === 'plan' && !order && !readOnly}<button type="button" class="more" onclick={() => patch({ grid: 'narrow' })}>{t('Order the windows on a 2.50 m grid')}</button>{/if}
      {/if}
      {#if misses.length && order && insight.order}
        <p class="warn">{t('Misses the targets of “{order}”:', { order: t(order.label) })} {misses.map((k) => t(MISS_TEXT[k]!, { n: order.target.widths, p: Math.round(order.target.rhythm * 100), s: Math.round((insight.share ?? 0) * 100) })).join('; ')}.</p>
        {#if gridAdvice && !readOnly}<button type="button" class="more" onclick={() => patch({ grid: order.grid })}>{t('Use the grid of the order')}</button>{/if}
      {/if}
    </section>
  {/if}

  {#if customised && !readOnly}
    <p class="reset"><span>{t('Changed from the style')}</span><button type="button" class="more" onclick={resetStyle}>{t('Back to the style')}</button></p>
  {/if}
  <section class="go">
    <Button variant="secondary" size="small" stretch onclick={() => onStreetView?.()}>{t('Street view')}</Button>
    <Button variant="primary" size="small" stretch disabled={readOnly} onclick={() => onRender?.()}>{t('Render like this')}</Button>
  </section>
</div>

<style>
  .vimg { display: block; aspect-ratio: 150 / 96; background: var(--fog-10); border-radius: var(--r-kasten); overflow: hidden; }
  .card { position: relative; }
  .card span.badge { align-self: flex-start; margin: 0 2px; padding: 1px 6px; border-radius: var(--r-marke); background: var(--green-100, var(--frost-50)); color: var(--green-900, var(--graphite-100)); font-size: 10px; font-weight: var(--p-gewicht-betont); }
  .info { margin: 0; padding: 8px 8px; border-radius: var(--r-kasten); background: var(--grey-100, var(--fog-10)); font-size: var(--p-schrift-12); color: var(--grey-600, var(--graphite-100)); }
  .vimg :global(svg) { display: block; }
  .reset { display: flex; align-items: center; gap: 8px; margin: 0; padding: 6px 8px; border-radius: var(--r-kasten); background: var(--blue-100, var(--frost-50)); font-size: var(--p-schrift-12); }
  .reset span { flex: 1; }
  .sub { margin: 2px 0 0; font-size: var(--p-schrift-12); }
  .notes .warn { margin: 0; font-size: var(--p-schrift-12); color: var(--ui-danger, var(--graphite-100)); }
  .go { flex-direction: row; gap: 8px; }
  .fq { display: flex; flex-direction: column; gap: 12px; }
  section { display: flex; flex-direction: column; gap: 8px; }
  h3 { margin: 0; font-size: var(--p-schrift-11); font-weight: var(--p-gewicht-betont); letter-spacing: 0.02em; color: var(--grey-500, var(--graphite-75)); }
  .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  /* Kachel: gewählt = weiß mit 2-px-Petrol-Kante (--wahl-kante) */
  .card { display: flex; flex-direction: column; gap: 4px; padding: 4px 4px 8px; border: 1px solid var(--grey-200, var(--fog-50)); border-radius: var(--r-kasten); background: var(--white, var(--white)); color: inherit; font: inherit; font-size: var(--p-schrift-12); line-height: var(--p-zeile-eng); text-align: left; cursor: pointer; }
  .card svg { display: block; width: 100%; border-radius: var(--r-kasten); }
  .card span { padding: 0 2px; }
  .card.on { border-color: transparent; box-shadow: var(--wahl-kante); }
  .card:active, .chips button:active, .sw:active { transform: scale(0.97); }
  .card:focus-visible, .sw:focus-visible, .chips button:focus-visible { outline: 2px solid var(--fokus); outline-offset: 2px; }
  .card:disabled, .sw:disabled, .chips button:disabled { cursor: default; opacity: 0.6; }
  /* Gruppe mit Bedienelementen, die bei Nur-Lesen gesperrt sind (inert) */
  .more { align-self: flex-start; border: 0; background: none; padding: 0; color: var(--blue-400, var(--graphite-100)); font: inherit; font-size: var(--p-schrift-12); font-weight: var(--p-gewicht-betont); cursor: pointer; }
  .swatches { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; }
  .swatches.small { display: flex; gap: 8px; }
  .sw { aspect-ratio: 1.6; min-width: 0; border: 1px solid color-mix(in srgb, var(--graphite-100) 22%, transparent); border-radius: var(--r-knopf-s); cursor: pointer; padding: 0; }
  .swatches.small .sw { width: 32px; height: 24px; aspect-ratio: auto; }
  .sw.on { outline: 2px solid var(--zustand); outline-offset: 2px; }
  .name, .hint { margin: 0; font-size: var(--p-schrift-11); color: var(--grey-500, var(--graphite-75)); }
  .apart { display: flex; flex-direction: column; gap: 4px; padding-top: 2px; }
  .apart label, .line { display: grid; grid-template-columns: 104px minmax(0, 1fr); align-items: center; gap: 8px; font-size: var(--p-schrift-12); }
  .k, .apart label > span:first-child { color: var(--grey-600, var(--graphite-100)); }
  .swsel { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .swsel i { flex: none; width: 16px; height: 16px; border-radius: var(--r-balken); border: 1px solid color-mix(in srgb, var(--graphite-100) 25%, transparent); }
  .sel { min-width: 0; }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  /* Chip 24: gewählt = Kachel-Form */
  .chips button { height: var(--h-mini); padding: 0 10px; border: 1px solid var(--grey-300, var(--fog-75)); border-radius: var(--p-radius-bedien); background: var(--white, var(--white)); color: inherit; font: inherit; font-size: var(--p-schrift-12); cursor: pointer; }
  .chips button.on { background: var(--white); border-color: transparent; box-shadow: var(--wahl-kante); font-weight: var(--p-gewicht-betont); }
</style>
