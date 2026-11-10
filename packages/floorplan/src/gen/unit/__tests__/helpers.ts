/**
 * Test builders for gen/unit (test-only; never imported by production code).
 * - makeCtx: synthetic SlotContexts (identity canonical transform) for typical slot situations.
 * - makeCertFromLibrary: LibraryCertification stand-in that binds every pattern to an instance built from its own
 *   contract (until graph.certifyLibrary of A3 is wired in; the real binding is tested there).
 */
import type {
  GTreeNode,
  UnitDerivation,
  BoundaryLabel,
  BoxSide,
  CertifiedInstance,
  FacadeTag,
  GraphInstanceEdge,
  GraphInstanceNode,
  LibraryCertification,
  Mode,
  Rect,
  SlotContext,
  SlotKind,
  Typology,
  UnitPattern,
  UnitTypeKey,
} from '@/model';
import { GRID_MM } from '@/model';
import { deriveSeed, hashHex, stableStringify } from '@/core';
import { applyD4Rect, areaMm2, intersection, overlapsAny, rectEquals } from '@/geom';
import { computeSyntax, makeProfileData } from '../../../../test/fixtures/builders';

export interface CtxSpec {
  W: number;
  D: number;
  unitType: UnitTypeKey;
  facades: { side: BoxSide; lo?: number; hi?: number; tags?: FacadeTag[]; best?: boolean }[];
  entry: { side: BoxSide; lo: number; hi: number };
  shafts?: Rect[];
  voids?: Rect[];
  party?: { side: BoxSide; lo: number; hi: number }[];
  core?: { side: BoxSide; lo: number; hi: number; kind?: 'CORE_STAIR' | 'CORE_LIFT' }[];
  daySide?: BoxSide;
  nightSide?: BoxSide;
  typology?: Typology;
  kind?: SlotKind;
  mode?: Mode;
  seed?: number;
}

const ROOMS: Record<UnitTypeKey, number> = { '1Zi': 1, '2Zi': 2, '3Zi': 3, '4Zi': 4, '5Zi': 5 };
const TARGET: Record<UnitTypeKey, [number, number, number]> = { '1Zi': [35, 45, 42], '2Zi': [50, 60, 56], '3Zi': [65, 75, 72], '4Zi': [80, 90, 85], '5Zi': [90, 100, 95] };
const AZ: Record<BoxSide, number> = { S: 180, N: 0, W: 270, E: 90 };

export function makeCtx(s: CtxSpec): SlotContext {
  const labels: BoundaryLabel[] = [];
  const len = (side: BoxSide) => (side === 'S' || side === 'N' ? s.W : s.D);
  for (const f of s.facades) {
    const gallery = (f.tags ?? []).includes('gallery');
    labels.push({
      id: `lbl:fac:${f.side}`,
      kind: 'FACADE',
      side: f.side,
      interval: { lo: f.lo ?? 0, hi: f.hi ?? len(f.side) },
      facadeId: `fac:${f.side}`,
      azimuth: AZ[f.side],
      sector: f.side,
      tags: f.tags ?? [],
      weight: f.side === 'S' ? 1 : f.side === 'N' ? 0.4 : 0.6,
      sunHours: f.side === 'S' ? 8 : f.side === 'N' ? 0 : 5,
      best: f.best ?? f.side === (s.daySide ?? 'S'),
    });
    if (gallery) labels.push({ id: `lbl:gal:${f.side}`, kind: 'GALLERY', side: f.side, interval: { lo: f.lo ?? 0, hi: f.hi ?? len(f.side) } });
  }
  labels.push({ id: 'lbl:entry', kind: 'ENTRY', side: s.entry.side, interval: { lo: s.entry.lo, hi: s.entry.hi } });
  for (const [i, p] of (s.party ?? []).entries()) labels.push({ id: `lbl:party:${i}`, kind: 'PARTY', side: p.side, interval: { lo: p.lo, hi: p.hi }, neighbourSlotId: `slot:n${i}`, acousticWeight: 1 });
  for (const [i, c] of (s.core ?? []).entries()) labels.push({ id: `lbl:core:${i}`, kind: c.kind ?? 'CORE_STAIR', side: c.side, interval: { lo: c.lo, hi: c.hi }, acousticWeight: c.kind === 'CORE_LIFT' ? 2 : 1.5 });
  for (const [i, sh] of (s.shafts ?? []).entries()) labels.push({ id: `lbl:shaft:${i}`, kind: 'SHAFT', side: null, interval: { lo: sh.x0, hi: sh.x1 }, rect: sh });
  const voids = [...(s.voids ?? []), ...(s.shafts ?? []).filter((sh) => sh.x0 >= 0 && sh.y0 >= 0 && sh.x1 <= s.W && sh.y1 <= s.D)];
  for (const [i, v] of voids.entries()) labels.push({ id: `lbl:void:${i}`, kind: 'VOID', side: null, interval: { lo: v.x0, hi: v.x1 }, rect: v });
  const rank: Record<BoxSide, number> = { S: 0, W: 1, N: 2, E: 3 };
  labels.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || (a.side === null ? -1 : rank[a.side]) - (b.side === null ? -1 : rank[b.side]) || a.interval.lo - b.interval.lo);
  const unitType = s.unitType;
  const t = TARGET[unitType];
  const base = {
    unitType,
    persons: ROOMS[unitType],
    rooms: ROOMS[unitType],
    mode: s.mode ?? ('standard' as Mode),
    kind: s.kind ?? ('dual' as SlotKind),
    typology: s.typology ?? ('Zweispaenner' as Typology),
    box: { x0: 0, y0: 0, x1: s.W, y1: s.D },
    voids,
    labels,
    entry: { side: s.entry.side, interval: { lo: s.entry.lo, hi: s.entry.hi }, from: 'circ:landing:0' },
    daySide: s.daySide ?? ('S' as BoxSide),
    nightSide: s.nightSide ?? ('N' as BoxSide),
  };
  const cacheKey = `ctx:test:${hashHex(stableStringify(base))}`;
  return {
    slotId: 'slot:test',
    ...base,
    facadeAxisGrid: [],
    targetArea: t[2],
    areaBand: [t[0], t[1]],
    toFloor: { d4: 0, tx: 0, ty: 0 },
    cacheKey,
    toCanonical: { d4: 0, tx: 0, ty: 0 },
    seed: deriveSeed(s.seed ?? 20261030, cacheKey),
  };
}

/** Certified instance built from a pattern contract (stand-in for graph.graphFromContract + certify). */
export function instanceFromContract(p: UnitPattern): CertifiedInstance {
  const nodes: GraphInstanceNode[] = [{ id: 'ext', type: 'EXT', members: ['ext'] }];
  for (const tg of p.contract.tags) nodes.push({ id: tg.tag, type: tg.type, members: tg.tag.split('+') });
  nodes.sort((a, b) => (a.id < b.id ? -1 : 1));
  const accessEdges: GraphInstanceEdge[] = [];
  const shaftAdjacent: string[] = [];
  for (const it of p.contract.intents) {
    if (it.kind === 'adjShaft') shaftAdjacent.push(it.a);
    else if (it.kind === 'entrance') accessEdges.push({ a: 'ext', b: it.a, kind: 'entrance' });
    else accessEdges.push({ a: it.a, b: it.b, kind: it.kind === 'open' ? 'open' : 'door' });
  }
  const signature = accessEdges
    .map((e) => (e.a < e.b ? `${e.a}-${e.b}:${e.kind}` : `${e.b}-${e.a}:${e.kind}`))
    .sort()
    .join('|');
  const wlHash = hashHex(stableStringify({ n: nodes.map((n) => [n.id, n.type]), e: signature }));
  const syntax = computeSyntax(nodes, accessEdges, 'ext');
  const depthByNode: Record<string, number> = {};
  for (const n of nodes) depthByNode[n.id] = syntax.perNode[n.id]?.depth ?? -1;
  const merge = p.contract.tags
    .filter((t) => ['k', 'e', 'w', 'k+e', 'e+w', 'k+e+w', 'k+w'].includes(t.tag))
    .map((t) => t.tag)
    .sort()
    .join('|');
  return {
    id: `${p.contract.template}#${wlHash}`,
    unitType: p.contract.template,
    nodes,
    accessEdges,
    shaftAdjacent: shaftAdjacent.sort(),
    choices: {},
    mergePattern: merge,
    wlHash,
    graphSoft: 0.8,
    certified: true,
    depthByNode,
    edgeSignature: signature,
    profileHash: makeProfileData('SN').hash,
    baselineSyntax: syntax,
  };
}

export function makeCertFromLibrary(lib: readonly UnitPattern[]): LibraryCertification {
  const byType: Record<UnitTypeKey, CertifiedInstance[]> = { '1Zi': [], '2Zi': [], '3Zi': [], '4Zi': [], '5Zi': [] };
  const bindings: LibraryCertification['bindings'] = [];
  for (const p of lib) {
    const inst = instanceFromContract(p);
    const list = byType[inst.unitType];
    if (!list.some((i) => i.id === inst.id)) list.push(inst);
    bindings.push({ patternId: p.id, template: p.contract.template, instanceId: inst.id, wlHash: inst.wlHash, ok: true });
  }
  for (const k of Object.keys(byType) as UnitTypeKey[]) byType[k].sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    profileHash: makeProfileData('SN').hash,
    instancesByType: byType,
    bindings,
    coverage: [],
    errors: [],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// typical contexts (slot-local mm, S = day facade)
// ---------------------------------------------------------------------------------------------------------------------

/** Zweispänner half, entry from the landing on the E side at mid depth, shaft next to the entry. */
export function ctxZ2(unitType: UnitTypeKey, W = 10800, D = 12300, mode: Mode = 'standard', partyShaft = false): SlotContext {
  // partyShaft: additional pair shaft at the party wall (gen/floor/shafts) – large units need two shafts for the hard
  // C-H8 reach of WC at the Diele and Bad at the end of the Nachtflur
  const extra = partyShaft ? [{ x0: 0, y0: 5200, x1: 600, y1: 6200 }] : [];
  return makeCtx({
    W,
    D,
    unitType,
    mode,
    facades: [{ side: 'S' }, { side: 'N', tags: ['noisy'] }],
    entry: { side: 'E', lo: 6500, hi: 8000 },
    party: [{ side: 'W', lo: 0, hi: D }],
    core: [{ side: 'E', lo: 8000, hi: D }],
    shafts: [{ x0: W - 2600, y0: 5200, x1: W - 2000, y1: 6200 }, ...extra],
  });
}

/** Dreispänner middle unit: one facade (S), entry from the landing on N. */
export function ctxZ3(unitType: UnitTypeKey, W = 7500, D = 12300): SlotContext {
  return makeCtx({
    W,
    D,
    unitType,
    typology: 'Dreispaenner',
    kind: 'single',
    facades: [{ side: 'S' }],
    entry: { side: 'N', lo: Math.round(W / 2 / 125) * 125 - 625, hi: Math.round(W / 2 / 125) * 125 + 625 },
    party: [
      { side: 'W', lo: 0, hi: D },
      { side: 'E', lo: 0, hi: D },
    ],
    shafts: [{ x0: Math.round(W / 2 / 125) * 125 + 750, y0: D - 600, x1: Math.round(W / 2 / 125) * 125 + 1750, y1: D }],
  });
}

/** Laubengang unit: S facade, N facade on the gallery (tag gallery), entry from the gallery. */
export function ctxLG(unitType: UnitTypeKey, W = 7500, D = 9500): SlotContext {
  return makeCtx({
    W,
    D,
    unitType,
    typology: 'Laubengang',
    kind: 'dual',
    facades: [{ side: 'S' }, { side: 'N', tags: ['gallery'] }],
    entry: { side: 'N', lo: 1250, hi: 2500 },
    party: [
      { side: 'W', lo: 0, hi: D },
      { side: 'E', lo: 0, hi: D },
    ],
    shafts: [{ x0: 3000, y0: D - 600, x1: 4000, y1: D }],
  });
}

/** Laubengang unit with the entrance in the middle of the gallery side and the shaft at the E party wall (G3, 03.11.2026). */
export function ctxLGMid(unitType: UnitTypeKey, W = 7500, D = 9300): SlotContext {
  const lo = Math.floor(W / 2 / 1250) * 1250 - 1250;
  return makeCtx({
    W,
    D,
    unitType,
    typology: 'Laubengang',
    kind: 'dual',
    facades: [{ side: 'S' }, { side: 'N', tags: ['gallery'] }],
    entry: { side: 'N', lo, hi: lo + 1250 },
    party: [
      { side: 'W', lo: 0, hi: D },
      { side: 'E', lo: 0, hi: D },
    ],
    shafts: [{ x0: W - 1000, y0: D - 600, x1: W, y1: D }],
  });
}

/** Eckkern corner column (G4): facades S and E, entrance at the top of the core side W, shaft at the core wall. */
export function ctxEK(unitType: UnitTypeKey, W = 7425, D = 11800, entry: [number, number] = [D - 1500, D], shaft: Rect = { x0: 0, y0: 5275, x1: 250, y1: 6525 }): SlotContext {
  return makeCtx({
    W,
    D,
    unitType,
    typology: 'Punkthaus',
    kind: 'corner',
    facades: [{ side: 'S' }, { side: 'E' }],
    entry: { side: 'W', lo: entry[0], hi: entry[1] },
    party: [
      { side: 'W', lo: 0, hi: entry[0] },
      { side: 'N', lo: 0, hi: W },
    ],
    shafts: [shaft],
  });
}

/** Punkthaus corner unit: facades S and W, core in the NE corner (entry on N near E). */
export function ctxPH(unitType: UnitTypeKey, W = 10500, D = 10500, shafts?: Rect[]): SlotContext {
  return makeCtx({
    W,
    D,
    unitType,
    typology: 'Punkthaus',
    kind: 'corner',
    facades: [{ side: 'S' }, { side: 'W' }],
    entry: { side: 'N', lo: W - 3000, hi: W - 1500 },
    party: [{ side: 'E', lo: 0, hi: D - 2500 }],
    core: [{ side: 'N', lo: W - 4500, hi: W }],
    shafts: shafts ?? [{ x0: W - 1200, y0: D - 3000, x1: W - 600, y1: D - 2000 }],
    nightSide: 'W',
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// invariants of a derivation (module-contracts §4.7.1)
// ---------------------------------------------------------------------------------------------------------------------

/** Returns a list of violated invariants (empty = ok). Geometry in the canonical frame of ctx. */
export function derivationProblems(d: UnitDerivation, ctx: SlotContext): string[] {
  const out: string[] = [];
  const box = applyD4Rect(ctx.toCanonical, ctx.box);
  const voids = ctx.voids.map((v) => applyD4Rect(ctx.toCanonical, v));
  const nodes = d.tree.nodes;
  const root = nodes[d.tree.rootId];
  if (!root) return ['Wurzel fehlt'];
  if (!rectEquals(root.rect, box)) out.push(`Wurzel ${JSON.stringify(root.rect)} ≠ Box ${JSON.stringify(box)}`);
  const cutById = new Map(d.cuts.map((c) => [c.id, c]));
  const leaves: GTreeNode[] = [];
  const walk = (n: GTreeNode): void => {
    if (n.kind === 'leaf') {
      leaves.push(n);
      return;
    }
    const [a, b] = (n.children ?? []).map((id) => nodes[id]);
    const cv = cutById.get(n.cutVarId ?? '');
    if (!a || !b || !cv || !n.axis) {
      out.push(`Schnitt ${n.id} unvollständig`);
      return;
    }
    const v = cv.value;
    const expA = n.axis === 'x' ? { ...n.rect, x1: v } : { ...n.rect, y1: v };
    const expB = n.axis === 'x' ? { ...n.rect, x0: v } : { ...n.rect, y0: v };
    if (!rectEquals(a.rect, expA) || !rectEquals(b.rect, expB)) out.push(`Schnitt ${n.id}: Kinder passen nicht zu ${n.axis}=${v}`);
    walk(a);
    walk(b);
  };
  walk(root);
  const rects = leaves.map((l) => l.rect);
  if (overlapsAny(rects)) out.push('Blätter überlappen');
  let area = 0;
  for (const r of rects) area += areaMm2(r);
  if (area !== areaMm2(box)) out.push(`Blätter decken die Box nicht exakt (${area} ≠ ${areaMm2(box)})`);
  for (const l of leaves) {
    let va = 0;
    for (const v of voids) {
      const i = intersection(l.rect, v);
      if (i) va += areaMm2(i);
    }
    if (l.tag === '' && va !== areaMm2(l.rect)) out.push(`Leerblatt ${l.id} nicht vollständig in Kerbe/Schacht`);
    if (l.tag !== '' && va > 0) out.push(`Raumblatt ${l.id} (${l.tag}) überdeckt Kerbe/Schacht`);
  }
  const voidEdges = new Set<number>();
  for (const v of voids) for (const e of [v.x0, v.x1, v.y0, v.y1]) voidEdges.add(e);
  for (const c of d.cuts) if (c.value % GRID_MM !== 0 && !voidEdges.has(c.value)) out.push(`Schnitt ${c.id}=${c.value} nicht auf 125-mm-Raster`);
  // rooms = union of the leaves per tag
  const byTag = new Map<string, number>();
  for (const l of leaves) if (l.tag) byTag.set(l.tag, (byTag.get(l.tag) ?? 0) + areaMm2(l.rect));
  for (const r of d.rooms) {
    let a = 0;
    for (const rc of r.rects) a += areaMm2(rc);
    if (a !== byTag.get(r.tag)) out.push(`Raum ${r.tag}: Fläche ${a} ≠ Blätter ${byTag.get(r.tag)}`);
  }
  if (byTag.size !== d.rooms.length) out.push('Räume und Blätter passen nicht zusammen');
  return out;
}

/** Zweispänner half with the shaft in the core (outside the slot, at the entry side). */
export function ctxZ2Core(unitType: UnitTypeKey, W = 10800, D = 12300): SlotContext {
  return makeCtx({
    W,
    D,
    unitType,
    facades: [{ side: 'S' }, { side: 'N', tags: ['noisy'] }],
    entry: { side: 'E', lo: 6500, hi: 7750 },
    party: [{ side: 'W', lo: 0, hi: D }],
    core: [{ side: 'E', lo: 7750, hi: D }],
    shafts: [{ x0: W, y0: 7750, x1: W + 600, y1: 9000 }],
  });
}

/** Reference contexts of the library coverage test (each pattern must derive in at least one). */
export function referenceContexts(): SlotContext[] {
  return [
    ctxZ2('2Zi', 7500),
    ctxZ2('3Zi'),
    ctxZ2('3Zi', 8500),
    ctxZ2Core('3Zi'),
    ctxZ2('4Zi', 12000),
    ctxZ2('5Zi', 13500),
    ctxZ2('4Zi', 12000, 12300, 'standard', true),
    ctxZ2('5Zi', 13500, 12300, 'standard', true),
    ctxZ3('2Zi'),
    ctxZ3('2Zi', 7000, 10000),
    ctxZ3('2Zi', 11000, 8000),
    ctxLG('1Zi', 5000),
    ctxLG('2Zi'),
    ctxLG('3Zi', 9000),
    ctxLG('3Zi', 10000, 10000),
    // durchgesteckte Laubengangwohnung (LG-2Zi-DS-a/LG-3Zi-DS-a, Nutzer 03.11.2026): G3-Tiefe ohne Galerie, Tür mittig
    ctxLGMid('2Zi', 7500),
    ctxLGMid('3Zi', 10000),
    // Eckwohnung neben dem Eckkern (EK-3Zi-SPALTE-a, RFC 018 §4.6): Gelenkspalte, Eingang oben an der Kernseite
    ctxEK('3Zi'),
    // Eingang mittig an der Kernseite (EK-3Zi-MITTE-a, Laubengang über dem Kern ins Gelenk)
    ctxEK('3Zi', 6800, 11800, [5925, 10300], { x0: 0, y0: 4400, x1: 250, y1: 5650 }),
    ctxPH('3Zi'),
    // shaft at the inner corner zone (C-H8 reach of Bad ≤ 4 m and Küche ≤ 6 m is hard)
    ctxPH('3Zi', 10500, 10500, [{ x0: 2000, y0: 6000, x1: 2600, y1: 6600 }]),
    ctxPH('4Zi', 11000, 11000),
    ctxPH('4Zi', 11000, 11000, [{ x0: 4000, y0: 8000, x1: 4600, y1: 8600 }]),
    // Phase D (integration B/C): deep end units with a side entry at the core (Z2-4Zi-ENDE-*, Z2-5Zi-ENDE-a)
    ctxZ2Core('4Zi', 12150),
    ctxZ2Core('5Zi', 13500),
    // NUTZER 05.11.2026 (harte Höchstfläche je Raum): slots sized for the office targets (3 Zi ≤ 85 m², 2 Zi ≤ 65 m²)
    // – the contexts above are generous; on them the patterns derived only with oversized rooms
    ctxZ2('3Zi', 9000, 11000),
    ctxZ2('3Zi', 10400, 12300),
    ctxZ2('2Zi', 6500, 11000),
    ctxZ3('2Zi', 6000, 10000),
    ctxZ3('2Zi', 6500, 11000),
    ctxLG('2Zi', 6500, 9500),
    ctxLG('2Zi', 7000, 8500),
    ctxPH('3Zi', 9000, 9000),
    ctxPH('3Zi', 9500, 9500),
  ];
}
