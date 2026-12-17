/**
 * S15 – Detaillierung eines Geschosses (architektur-generator §4.14). Order per unit:
 * walls (floor) → net rooms → Freisitz → windows (incl. French door, rescue window) → doors / openings (contract
 * edges only) → furniture probes. Graphs and metrics are attached later (graph/, score/).
 */
import type {
  CertifiedInstance, CirculationSpace, CoreLayout, DetailedFloor, DetailedUnit, Door, FacadeEdge, FloorAssembly, Id,
  FloorPlan, FurnitureProbe, LibraryCertification, Mm, Polygon, ProfileView, Rect, Wall, Window,
} from '@/model';
import { AXIS_GRID_MM } from '@/model';
import { InvariantError, fmtM, hashHex, makeId, mm, resolveProjectOptions, trace } from '@/core';
import { applyD4Point, applyD4Rect, axisPositions, nearestOf, polygonArea, rectsToPolygons } from '@/geom';
import { buildWalls, unitIdOf } from './walls';
import { netRooms } from './rooms';
import { attachRoom, freisitzLabel, loggiaFacades, loggiaFromLeaf, placeFreisitz } from './freisitz';
import { placeWindows, rescueTraces } from './windows';
import { placeDoors } from './doors';
import { runDetailProbes } from './probes';
import { classifyStorage } from './storage';
import { cmpStr, facadeContacts, roomForTag, roughDoorWidth, wallAt, wallThicknesses } from './util';

/** Pseudo facade edges for the unit side of gallery / corridor spaces (Laubengang windows, C-H7). */
export function galleryFacades(circulation: readonly CirculationSpace[], facades: readonly FacadeEdge[], wallOuter: Mm): FacadeEdge[] {
  const out: FacadeEdge[] = [];
  for (const c of circulation) {
    if (c.kind !== 'GALLERY') continue;
    // the gallery lies against a real facade; the unit side is the opposite long side
    const contacts = facadeContacts(c.rect, facades, wallOuter);
    const real = contacts.sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo))[0];
    if (!real) continue;
    const r = c.rect;
    const opp = { S: 'N', N: 'S', W: 'E', E: 'W' } as const;
    const side = opp[real.side];
    const segOf = (lo: Mm, hi: Mm) => side === 'S' ? { a: { x: lo, y: r.y0 }, b: { x: hi, y: r.y0 } }
      : side === 'N' ? { a: { x: lo, y: r.y1 }, b: { x: hi, y: r.y1 } }
        : side === 'W' ? { a: { x: r.x0, y: lo }, b: { x: r.x0, y: hi } }
          : { a: { x: r.x1, y: lo }, b: { x: r.x1, y: hi } };
    const horiz = side === 'S' || side === 'N';
    const pseudo = (f: FacadeEdge, id: Id, seg: { a: { x: Mm; y: Mm }; b: { x: Mm; y: Mm } }): FacadeEdge =>
      ({ ...f, id, seg, tags: [...new Set([...f.tags, 'gallery' as const])].sort(), kind: 'facade', approximated: false });
    // Paket G2: liegt die Galerie vor einer geteilten Kante (Stoßspanne 'noWindows' + offenes Reststück, FacadeEdge.cut), bekommt jedes
    // Stück seine eigene Galerie-Pseudofassade – sonst übertrug das längste Stück sein 'noWindows' auf die ganze Galerie (Bench
    // lg-block-t10.5 b2: Küche hinter dem offenen Galerieteil ohne Fenster). Ohne Teilung wie bisher eine Fassade über die ganze Galerie.
    const pieces = contacts.filter((k) => k.side === real.side && k.line === real.line && k.facade.sourceEdgeIndex === real.facade.sourceEdgeIndex);
    if (pieces.length < 2 || !pieces.some((k) => k.facade.cut)) {
      out.push(pseudo(real.facade, makeId('galfac', c.id), segOf(horiz ? r.x0 : r.y0, horiz ? r.x1 : r.y1)));
      continue;
    }
    pieces.sort((a, b) => a.lo - b.lo);
    const open = pieces.filter((k) => !k.facade.tags.includes('noWindows'));
    const keep = [...(open.length ? open : pieces)].sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo) || a.lo - b.lo)[0]!;
    const rlo = horiz ? r.x0 : r.y0;
    const rhi = horiz ? r.x1 : r.y1;
    let k = 0;
    pieces.forEach((pc, i) => {
      // Stücke lückenlos über die Galerie: das erste ab Galerieanfang, das letzte bis Galerieende
      const lo = i === 0 ? rlo : pc.lo;
      const hi = i === pieces.length - 1 ? rhi : pieces[i + 1]!.lo;
      if (hi <= lo) return;
      out.push(pseudo(pc.facade, pc === keep ? makeId('galfac', c.id) : makeId('galfac', c.id, k++), segOf(lo, hi)));
    });
  }
  return out;
}

/** Facade axis grid keyed by facade id (positions of the arm the facade belongs to). */
function gridByFacade(asm: FloorAssembly, facades: readonly FacadeEdge[]): Record<Id, Mm[]> {
  const out: Record<Id, Mm[]> = {};
  const grid = asm.shaftPlan.facadeAxisGrid;
  const armIds = Object.keys(grid).sort();
  for (const f of facades) {
    const arm = asm.plate.arms.find((a) => [...a.facades.lo, ...a.facades.hi, ...a.facades.endLo, ...a.facades.endHi].includes(f.id));
    const horizontal = f.seg.a.y === f.seg.b.y;
    let pos = arm ? grid[arm.id] : undefined;
    if (!pos && armIds.length === 1) pos = grid[armIds[0] as string];
    // the arm grid runs along the arm's long axis; a facade across it (gable) gets an own grid
    if (arm && ((arm.longAxis === 'x') !== horizontal)) pos = undefined;
    if (!pos || !pos.length) {
      const lo = Math.min(horizontal ? f.seg.a.x : f.seg.a.y, horizontal ? f.seg.b.x : f.seg.b.y);
      const hi = Math.max(horizontal ? f.seg.a.x : f.seg.a.y, horizontal ? f.seg.b.x : f.seg.b.y);
      pos = axisPositions(lo, hi, lo, AXIS_GRID_MM);
    }
    out[f.id] = [...pos];
  }
  return out;
}

/** Strecke einer Kern-Fassade für das Treppenhausfenster: ohne Aufzug und Schächte, die an der Fassade liegen; die längste freie
 *  Strecke (≥ Fensterbreite); null, wenn Aufzug und Schächte die Fassade des Kerns ganz belegen (dann kein Fenster) */
const CORE_WINDOW_MM = 1260;
const CORE_WINDOW_DEPTH_MM = 1500;
function windowSpan(k: { side: 'S' | 'N' | 'W' | 'E'; lo: Mm; hi: Mm; edge: Mm }, blocks: readonly (Rect | undefined)[]): [Mm, Mm] | null {
  const horizontal = k.side === 'S' || k.side === 'N';
  const cut: [Mm, Mm][] = [];
  for (const r of blocks) {
    if (!r) continue;
    // Abstand der Fläche zur Fassade (Innenseite der Außenwand bzw. Kante des Kerns)
    const gapTo = k.side === 'S' ? r.y0 - k.edge : k.side === 'N' ? k.edge - r.y1 : k.side === 'W' ? r.x0 - k.edge : k.edge - r.x1;
    if (gapTo > CORE_WINDOW_DEPTH_MM) continue;
    const a = horizontal ? r.x0 : r.y0, b = horizontal ? r.x1 : r.y1;
    if (b <= k.lo || a >= k.hi) continue;
    cut.push([a, b]);
  }
  if (!cut.length) return [k.lo, k.hi];
  cut.sort((x, y) => x[0] - y[0]);
  let best: [Mm, Mm] | null = null;
  let cur = k.lo;
  for (const [a, b] of [...cut, [k.hi, k.hi] as [Mm, Mm]]) {
    if (a - cur >= CORE_WINDOW_MM && (!best || a - cur > best[1] - best[0])) best = [cur, a];
    cur = Math.max(cur, b);
  }
  return best;
}

function coreLayouts(asm: FloorAssembly, P: ProfileView, grid: Record<Id, Mm[]>): CoreLayout[] {
  const T = wallThicknesses(P);
  const win = P.get('design.window');
  return asm.skeleton.cores.map((c) => {
    const b = c.baustein;
    const layout: CoreLayout = {
      id: c.id,
      placement: c,
      stairRect: applyD4Rect(c.transform, b.stair),
      flightWidth: b.flightWidth,
      landing: { ...c.landing },
      shafts: b.shafts.map((s) => applyD4Rect(c.transform, s)),
      smokeVent: b.smokeVentTop || !b.needsFacade,
    };
    if (b.lift) layout.liftRect = applyD4Rect(c.transform, b.lift);
    if (b.hochhaus) {
      const hh = b.hochhaus;
      const tf = (r: Rect) => applyD4Rect(c.transform, r);
      const stair = layout.stairRect;
      const alongY = stair.y1 - stair.y0 >= stair.x1 - stair.x0;
      const t = hh.doors.find((d) => d.kind === 'treppe');
      const tm = t ? applyD4Point(c.transform, { x: (t.seg.a.x + t.seg.b.x) / 2, y: (t.seg.a.y + t.seg.b.y) / 2 }) : null;
      layout.hochhaus = {
        lobbies: hh.lobbies.map((l) => tf(l.rect)),
        ...(hh.lift2 ? { lift2: tf(hh.lift2) } : {}),
        technik: hh.technik.map(tf),
        doors: hh.doors.map((d) => ({ id: d.id, kind: d.kind, seg: { a: applyD4Point(c.transform, d.seg.a), b: applyD4Point(c.transform, d.seg.b) } })),
        stairEntryLow: !tm || (alongY ? tm.y < (stair.y0 + stair.y1) / 2 : tm.x < (stair.x0 + stair.x1) / 2),
        shaftUses: [...hh.shaftUses],
      };
    }
    if (b.needsFacade) {
      const contacts = facadeContacts(c.rect, asm.plate.facades.filter((f) => !f.tags.includes('noWindows')), T.outer)
        .sort((x, y) => (y.hi - y.lo) - (x.hi - x.lo) || cmpStr(x.facade.id, y.facade.id));
      const k = contacts[0];
      if (k) {
        // nicht vor Aufzug und Schächten (Nutzer 26.11.2026): nur die Strecke, hinter der Treppe bzw. Podest an der Fassade liegen
        const span = windowSpan(k, [layout.liftRect, ...layout.shafts, ...(layout.hochhaus ? [layout.hochhaus.lift2, ...layout.hochhaus.technik] : [])]);
        if (!span) return layout;
        const [lo, hi] = span;
        const mid = Math.round((lo + hi) / 2);
        const g = (grid[k.facade.id] ?? []).filter((p) => p - 630 >= lo && p + 630 <= hi);
        const t = g.length ? nearestOf(mid, g) : mid;
        const sill = mm(win.sill);
        const w: Window = {
          id: makeId('win', 'core', c.id),
          wallId: `wall:outer:${k.facade.id}`,
          roomId: c.id,
          center: k.side === 'S' || k.side === 'N' ? { x: t, y: k.line } : { x: k.line, y: t },
          roughWidth: 1260,
          roughHeight: mm(win.head) - sill,
          sill,
          azimuth: k.facade.outwardAzimuth,
          isRescue: false,
          isFrenchDoor: false,
          onGallery: false,
        };
        layout.window = w;
      }
    }
    return layout;
  });
}

function instanceFor(cert: LibraryCertification, unitType: DetailedUnit['unitType'], instanceId: string): CertifiedInstance {
  const inst = (cert.instancesByType[unitType] ?? []).find((i) => i.id === instanceId)
    ?? Object.keys(cert.instancesByType).sort().flatMap((k) => cert.instancesByType[k as DetailedUnit['unitType']] ?? []).find((i) => i.id === instanceId);
  if (!inst) throw new InvariantError(`detailFloor: zertifizierte Instanz ${instanceId} (${unitType}) fehlt in der Bibliothekszertifizierung`);
  return inst;
}

/** Detailed floor of an assembly (LOCAL frame). */
export function detailFloor(asm: FloorAssembly, cert: LibraryCertification, P: ProfileView): DetailedFloor {
  const input = asm.plate.input;
  const b = input.building;
  const T = wallThicknesses(P);
  const storeyFFL: Mm = b.storeyFFL ?? b.topFloorFFL ?? Math.max(0, b.storeys - 1) * b.storeyHeight;
  const clearHeight = b.storeyHeight - b.slabThickness;
  const { floorWalls, unitWalls } = buildWalls(asm, P);
  const outerWalls = floorWalls.filter((w) => w.kind === 'outer');
  const circulation = asm.skeleton.circulation;
  // RFC 023: the input tag 'gallery' marks the whole plate edge; the gallery itself is the pseudo facade of its
  // circulation space (galleryFacades). A real facade piece a unit touches directly – the end unit beyond the end of a
  // shortened gallery – is an ordinary facade (bedroom windows, no raised sill, no parapet)
  const plateFacades = asm.plate.facades.map((f) => (f.tags.includes('gallery') ? { ...f, tags: f.tags.filter((t) => t !== 'gallery') } : f));
  const facadesAll = [...plateFacades, ...galleryFacades(circulation, asm.plate.facades, T.outer)];
  const grid = gridByFacade(asm, facadesAll);
  const liftPresent = asm.skeleton.cores.some((c) => !!c.baustein.lift);
  // RFC 024 § 4a: stair landings (a lift tower is no stair) for the entrance position at a gallery
  const stairLandings = asm.skeleton.cores.filter((c) => c.baustein.kind !== 'liftOutside').map((c) => c.landing);
  const sortedCoreIds = new Set(asm.skeleton.cores.map((c) => c.id));
  const slotById = new Map(asm.slots.map((s) => [s.id, s]));
  const ctxBySlot = new Map(asm.contexts.map((c) => [c.slotId, c]));
  const instanceByUnit: Record<Id, CertifiedInstance> = {};
  const options = resolveProjectOptions(input.options);
  const typologyOf = (armId: Id | null) => (armId ? asm.skeleton.typologyByArm[armId] : undefined) ?? asm.skeleton.floorGraphTemplate.typology;

  const units: DetailedUnit[] = asm.placed.map((p, i) => {
    const unitId = unitIdOf(i);
    const slot = slotById.get(p.slotId);
    const ctx = ctxBySlot.get(p.slotId);
    if (!slot || !ctx) throw new InvariantError(`detailFloor: Slot/Kontext ${p.slotId} fehlt in der Geschosskombination`);
    const typ = typologyOf(slot.armId);
    const typology = typ === 'mixed' ? ctx.typology : typ;
    const inst = instanceFor(cert, slot.unitType, p.derivation.instanceId);
    instanceByUnit[unitId] = inst;
    const uWalls = unitWalls[unitId] ?? [];
    const allWalls: Wall[] = [...uWalls, ...floorWalls];
    // RFC 017: a FREISITZ leaf of the derivation is the loggia of the unit, not a room
    const loggiaLeaf = p.roomsLocal.find((rr) => rr.type === 'FREISITZ');
    // the walls onto the loggia are facades of the rooms (facadeLength, s_light): pseudo edges before the net rooms
    let unitFacades = loggiaLeaf ? [...facadesAll, ...loggiaFacades({ id: makeId('fs', unitId) }, loggiaLeaf, asm.plate.facades, T.outer)] : facadesAll;
    const rooms = netRooms(p.roomsLocal.filter((rr) => rr.type !== 'FREISITZ'), allWalls, P, { unitId, facades: unitFacades, clearHeight });
    const polys = rectsToPolygons(slot.rects);
    const u: DetailedUnit = {
      id: unitId,
      slotId: slot.id,
      unitType: slot.unitType,
      persons: ctx.persons,
      mode: ctx.mode,
      polygon: polys[0] ?? { outer: [] },
      rooms,
      walls: uWalls,
      doors: [],
      openings: [],
      windows: [],
      freisitz: [],
      probes: [],
      entranceDoorId: '',
      shaftIds: asm.shaftPlan.shafts.filter((s) => s.servesSlotIds.includes(slot.id)).map((s) => s.id).sort(),
      patternId: p.derivation.patternId,
      instanceId: p.derivation.instanceId,
      synthesizer: p.derivation.synthesizer,
      derivationId: p.derivation.id,
      mirrored: p.mirrored,
      // RFC 012 (Phase C Fixer 2): a unit derived from a data pattern carries the PATTERN_APPLIED step with its
      // provenance (params.dataPattern, source_de) – the UI badge and the exports read it from the unit trace. Hand
      // patterns keep an empty unit trace here (golden result hashes unchanged). RFC 013: the template variant of the
      // instance (TEMPLATE_VARIANT, only with the option „Vorlagenvarianten“) is kept the same way.
      trace: p.derivation.trace
        // RFC 014 U4: the reference source (Vorbild, attribution, sketch) of a unit adapted from a Swiss unit as well
        .filter((t) => (t.code === 'PATTERN_APPLIED' && t.params?.['dataPattern'] !== undefined) || t.code === 'TEMPLATE_VARIANT' || t.code === 'REFERENCE_APPLIED')
        .map((t) => ({ ...t, params: { ...t.params, unitId } })),
    };
    // Freisitz only if the certified graph has a FREISITZ node (otherwise GED ≠ 0)
    const fNode = inst.nodes.find((n) => n.type === 'FREISITZ');
    if (fNode) {
      const edge = inst.accessEdges.find((e) => e.a === fNode.id || e.b === fNode.id);
      const attachTag = edge ? (edge.a === fNode.id ? edge.b : edge.a) : undefined;
      if (loggiaLeaf) {
        // RFC 017: loggia from the leaf; the rooms beside it get pseudo facades on the loggia walls for their windows
        const att = attachRoom(u, attachTag);
        const fs = loggiaFromLeaf(unitId, loggiaLeaf, allWalls, asm.plate.facades, P, att?.id ?? '', options.freisitzShare);
        u.freisitz = [fs];
        unitFacades = [...facadesAll, ...loggiaFacades(fs, loggiaLeaf, asm.plate.facades, T.outer)];
        // (same edges as before the net rooms: the Freisitz id is makeId('fs', unitId))
        u.trace.push(trace('detail', 'FREISITZ_PLACED', `${freisitzLabel(fs)} im Umriss an ${att?.label_de ?? 'Wohnen'}, Tiefe ${fmtM(fs.depth)}, offene Seiten ${fs.openSides.join('/')}`, ['B-10', 'C-S9'], { unitId, kind: fs.kind, openSides: fs.openSides.length }));
      } else {
        // Nutzer 03.11.2026: no balcony in the inner corner in front of another unit
        const neighbours = asm.slots.filter((s) => s.id !== p.slotId).flatMap((s) => s.rects);
        u.freisitz = placeFreisitz(u, plateFacades, P, { ...(attachTag ? { attachTag } : {}), neighbours, ...(options.freisitzShare ? { share: options.freisitzShare } : {}) });
        const att = u.freisitz[0] ? u.rooms.find((r) => r.id === u.freisitz[0]?.attachedRoomId) : undefined;
        u.trace.push(u.freisitz.length
          ? trace('detail', 'FREISITZ_PLACED', `Freisitz (Balkon) an ${att?.label_de ?? 'Wohnen'}, Tiefe ${fmtM(u.freisitz[0]!.depth)}`, ['C-S9'], { unitId })
          : trace('detail', 'FREISITZ_MISSING', 'Kein Freisitz unterzubringen: keine Tagfassade mit ausreichender Breite', ['C-S9'], { unitId }));
      }
    }
    u.windows = placeWindows(u, unitFacades, grid, P, storeyFFL, typology, options.facadeGrid ? { facadeGrid: options.facadeGrid } : {});
    // gallery pseudo facades: resolve the real gallery wall
    for (const w of u.windows) {
      if (w.wallId.startsWith('wall:outer:galfac')) w.wallId = wallAt(w.center, floorWalls)?.id ?? w.wallId;
      // a facade may be split into several outer walls (gallery parapet): the piece that carries the window
      else if (w.wallId.startsWith('wall:outer:')) w.wallId = wallAt(w.center, outerWalls)?.id ?? w.wallId;
    }
    // RFC 022 Giebelspänner: the entrance stays in the slot's entrance window (end of the corridor contact nearer the core)
    const entryWindow = ctx.typology === 'Mittelgang' ? slot.entry.local : undefined;
    const { doors, openings } = placeDoors(u, allWalls, p.derivation.intents, ctx, P, { liftPresent, circulation, stairLandings, ...(entryWindow ? { entryWindow } : {}) });
    u.doors = doors;
    u.openings = openings;
    u.entranceDoorId = doors.find((d) => d.kind === 'entrance')?.id ?? '';
    const ownShaftRects = asm.shaftPlan.shafts.filter((s) => u.shaftIds.includes(s.id)).map((s) => s.rect);
    u.probes = runDetailProbes(u, P, ownShaftRects, p.derivation.furniture ?? []);
    raiseKitchenSills(u);
    // D1 (Fixer round 1): HWR label, doorless / narrow storage rooms as niches (after doors and probes)
    const st = classifyStorage(u, ownShaftRects, P, options);
    u.probes.push(...st.probes);
    u.trace.push(...st.trace);
    const missing = p.derivation.intents.filter((it) => it.kind === 'door' || it.kind === 'entrance' || it.kind === 'open')
      .filter((it) => !doors.some((d) => d.accessEdge && ((d.accessEdge.a === it.a && d.accessEdge.b === it.b) || (it.kind === 'entrance' && d.kind === 'entrance')))
        && !openings.some((o) => o.accessEdge && o.accessEdge.a === it.a && o.accessEdge.b === it.b)
        && !(roomForTag(rooms, it.a) && roomForTag(rooms, String(it.b)) && roomForTag(rooms, it.a) === roomForTag(rooms, String(it.b))));
    u.trace.push(trace('detail', 'UNIT_DETAILED',
      `Wohnung ${i + 1} (${slot.unitType}): ${doors.length} Türen und ${openings.length} Öffnungen auf Vertragskanten, ${u.windows.length} Fenster, ${uWalls.length} Innenwände`,
      ['B-01', 'C-H1'], { unitId, doors: doors.length, openings: openings.length, windows: u.windows.length }));
    for (const it of missing) {
      u.trace.push(trace('detail', 'CONTRACT_EDGE_UNPLACED', `Vertragskante ${it.a}–${String(it.b)} (${it.kind}) ohne gemeinsame Wand – Tür nicht gesetzt`, ['C-H1'], { unitId }));
    }
    u.trace.push(...rescueTraces(u, P, storeyFFL));
    return u;
  });

  // register openings on their walls
  const wallsById = new Map<Id, Wall>();
  for (const w of floorWalls) wallsById.set(w.id, w);
  for (const u of units) for (const w of u.walls) wallsById.set(w.id, w);
  for (const u of units) {
    for (const d of u.doors) wallsById.get(d.wallId)?.openingIds.push(d.id);
    for (const w of u.windows) wallsById.get(w.wallId)?.openingIds.push(w.id);
  }
  // RFC 022 (Nutzer 04.11.2026): door between Treppenraum and notwendigem Flur, centred in its wall, opening into the
  // Treppenraum (escape direction); clear width as a unit entrance door
  const circulationDoors: Door[] = [];
  const hhCores = new Set(asm.skeleton.cores.filter((c) => !!c.baustein.hochhaus).map((c) => c.id));
  const dcl = P.get('design.doorClear');
  const stairClear = Math.max(mm(dcl.entrance), liftPresent ? mm(P.tryGet('law.unitEntryDoor.withElevator') ?? dcl.entrance) : 0);
  for (const w of floorWalls.filter((x) => x.id.includes('stair-corridor')).sort((a, b) => cmpStr(a.id, b.id))) {
    const rough = roughDoorWidth(stairClear);
    const len = Math.abs(w.b.x - w.a.x) + Math.abs(w.b.y - w.a.y);
    if (len < rough) continue;
    const coreId = w.sides.find((x) => x !== null && sortedCoreIds.has(x)) ?? null;
    const corrId = w.sides.find((x) => x !== null && x !== coreId) ?? null;
    if (!coreId || !corrId) continue;
    // Dok. 78 G3: Hochhauskern – die Türen der Vorräume zum notwendigen Flur stehen an ihren festen Stellen (Türabstände)
    if (hhCores.has(coreId)) continue;
    const landing = circulation.find((c) => c.kind === 'LANDING' && c.coreId === coreId);
    const door: Door = {
      id: makeId('door', 'stair', coreId, corrId), wallId: w.id, between: [landing?.id ?? coreId, corrId],
      center: { x: Math.round((w.a.x + w.b.x) / 2), y: Math.round((w.a.y + w.b.y) / 2) },
      clearWidth: stairClear, roughWidth: rough, hinge: 'a', swing: 'in', swingInto: landing?.id ?? coreId,
      kind: 'interior', accessEdge: null,
    };
    circulationDoors.push(door);
    wallsById.get(w.id)?.openingIds.push(door.id);
  }
  // Dok. 78 G3: Flurtüren der Hochhauskerne (Vorraum → notwendiger Flur) an den Stellen des Kernplans, auf der Wand, die sie trifft
  for (const c of asm.skeleton.cores) {
    const hh = c.baustein.hochhaus;
    if (!hh) continue;
    // Weg A (K1-G): auch Treppenraum- und Fahrschachttür am offenen Gang stehen in der Wand Kern | Galerie
    // K3-S (Dok. 81 §22): Treppenraumtüren unmittelbar am notwendigen Flur (lobby −1) in der Kernaußenwand
    for (const d of hh.doors.filter((x) => x.kind === 'flur' || hh.lobbies[x.lobby]?.open || (x.kind === 'treppe' && x.lobby === -1))) {
      const a = applyD4Point(c.transform, d.seg.a);
      const b = applyD4Point(c.transform, d.seg.b);
      const m = { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) };
      const w = [...floorWalls].sort((p, q) => cmpStr(p.id, q.id)).find((x) => {
        const horiz = x.a.y === x.b.y;
        const [lo, hi] = horiz ? [Math.min(x.a.x, x.b.x), Math.max(x.a.x, x.b.x)] : [Math.min(x.a.y, x.b.y), Math.max(x.a.y, x.b.y)];
        const along = horiz ? m.x : m.y;
        const off = horiz ? Math.abs(m.y - x.a.y) : Math.abs(m.x - x.a.x);
        return off <= 200 && along - 500 >= lo - 1 && along + 500 <= hi + 1;
      });
      if (!w) continue;
      const corrId = w.sides.find((x) => x !== null && x !== c.id) ?? c.id;
      const clear = Math.round(Math.hypot(b.x - a.x, b.y - a.y));
      // Fluchtrichtung (Nr. 4.4.1): Tür des Treppen-Vorraums schlägt in den Vorraum (zur Treppe), die des Aufzugs-Vorraums in den Flur
      const lob = hh.lobbies[d.lobby];
      const landingCirc = circulation.find((x) => x.kind === 'LANDING' && x.coreId === c.id);
      // offener Gang: Treppenraumtür schlägt in den Treppenraum (Fluchtrichtung), Fahrschachttür ist eine Schiebetür, die Tür des
      // Aufzugs-Vorraums schlägt auf den Gang
      const gangDoor = !!lob?.open;
      // K1-M (Dok. 81 §11): Durchgang vom Mittelgang zum offenen Gang – die Tür am Mittelgang schlägt in den Durchgang, die am Gang
      // auf den Gang (Fluchtrichtung); Türen am Mittelgang schlagen in den Mittelgang (das Podest ist hier der Gang)
      const nische = hh.lobbies.some((l) => l.recessed);
      const direct = d.kind === 'treppe' && d.lobby === -1;
      // K3-S (Nutzer 26.11.2026): die Flurtür des Aufzugs-Vorraums schlägt in den Vorraum (er liegt nicht am Fluchtweg)
      const intoLobby = hh.variant === 'K3-S' && d.kind === 'flur' && !!lob?.fireLift;
      const into = direct ? `${c.id}:treppe` : intoLobby ? `${c.id}:vorraum${d.lobby}` : lob?.passage
        ? (d.onGang ? corrId : `${c.id}:vorraum${d.lobby}`)
        : gangDoor ? (d.kind === 'treppe' ? `${c.id}:treppe` : (landingCirc?.id ?? corrId)) : lob?.stair ? `${c.id}:vorraum${d.lobby}` : nische ? corrId : (landingCirc?.id ?? corrId);
      const swing: Door['swing'] = direct || intoLobby ? 'in' : lob?.passage ? (d.onGang ? 'out' : 'in') : gangDoor ? (d.kind === 'fwa' || d.kind === 'aufzug' ? 'sliding' : 'in') : lob?.stair ? 'in' : 'out';
      // Schiebetür: das Blatt läuft zu der Seite, auf der es vor der Kernwand bleibt (im gespiegelten Kern sonst ins Nachbarzimmer)
      let hinge: Door['hinge'] = 'a';
      if (swing === 'sliding') {
        const horiz = w.a.y === w.b.y;
        const dir = horiz ? Math.sign(w.b.x - w.a.x) : Math.sign(w.b.y - w.a.y);
        const tA = (horiz ? m.x : m.y) - dir * clear * 1.5;
        const [lo, hi] = horiz ? [c.rect.x0, c.rect.x1] : [c.rect.y0, c.rect.y1];
        if (tA < lo - 1 || tA > hi + 1) hinge = 'b';
      }
      const door: Door = {
        id: makeId('door', 'hh', c.id, d.id), wallId: w.id, between: [c.id, corrId],
        center: { x: w.a.y === w.b.y ? m.x : w.a.x, y: w.a.y === w.b.y ? w.a.y : m.y },
        clearWidth: clear, roughWidth: roughDoorWidth(clear), hinge, swing, swingInto: into,
        kind: 'interior', accessEdge: null,
      };
      circulationDoors.push(door);
      wallsById.get(w.id)?.openingIds.push(door.id);
    }
  }
  for (const w of wallsById.values()) w.openingIds.sort();

  const key = [asm.partition.id, asm.shaftPlan.id, ...asm.placed.map((p) => `${p.slotId}=${p.derivation.id}`)];
  const shafts = asm.shaftPlan.shafts.map((s) => ({ ...s, rect: { ...s.rect } as Rect, servesSlotIds: [...s.servesSlotIds] }));
  return {
    id: makeId('floor', hashHex(key)),
    frameRotationDeg: asm.plate.frameRotationDeg,
    frameOrigin: { ...asm.plate.frameOrigin },
    outline: asm.plate.outlineLocal,
    cores: coreLayouts(asm, P, grid).map((c) => (c.window && c.window.wallId.startsWith('wall:outer:')
      ? { ...c, window: { ...c.window, wallId: wallAt(c.window.center, outerWalls)?.id ?? c.window.wallId } } : c)),
    circulation: circulation.map((c) => ({ ...c })),
    ...(circulationDoors.length ? { circulationDoors } : {}),
    units,
    walls: floorWalls,
    shafts,
    facades: asm.plate.facades,
    facadeAxisGrid: { ...asm.shaftPlan.facadeAxisGrid },
    storeyFFL,
    ...(asm.plate.residualLocal?.length ? { residual: residualOf(asm.plate.residualLocal) } : {}),
    instanceByUnit,
  };
}

/** Fixer 1: Restfläche of the plate (N1 / PLATTE-FORM) with its m² for the plan label. */
function residualOf(polys: readonly Polygon[]): NonNullable<FloorPlan['residual']> {
  const a = polys.reduce((sum, q) => sum + polygonArea(q), 0) / 1e6;
  const areaM2 = Math.round(a * 100) / 100;
  return { polygons: polys.map((q) => ({ ...q, outer: q.outer.map((v) => ({ ...v })) })), areaM2, label_de: `Restfläche ${areaM2.toFixed(1).replace('.', ',')} m²\n(PLATTE-FORM: Freisitz/Loggia oder Sonderlösung)` };
}

/** Arbeitshöhe der Küchenzeile (DIN 18022 3.4, Prüfung MOEBEL-FENSTER) und Brüstung eines Küchenfensters darüber (mit Aufkantung) */
const WORKTOP_MM = 920;
const KITCHEN_SILL_MM = 1050;
/**
 * Fenster hinter einer Küchenzeile: Brüstung über die Arbeitshöhe heben, Sturz bleibt (Befundzählung 13.12.2026: Küchenzeilen vor
 * Fenstern mit 0,90 m Brüstung). Fenstertüren und Fenster, die schon hoch genug sitzen, bleiben.
 */
export function raiseKitchenSills(u: { windows: Window[]; probes: readonly FurnitureProbe[] }): void {
  const runs = u.probes.filter((p) => p.kind === 'kitchenRun' && p.pass);
  if (!runs.length) return;
  for (const w of u.windows) {
    if (w.isFrenchDoor || w.sill >= WORKTOP_MM) continue;
    const behind = runs.some((p) => p.roomId === w.roomId && p.placements.some((r) => {
      const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
      const half = w.roughWidth / 2;
      // Fenstermitte auf der Wandachse: längs der Zeile im Bereich (± halbe Fensterbreite, Überlappung > 0), quer höchstens 0,60 m hinter der Rückseite
      return horiz
        ? w.center.x > r.x0 - half + 50 && w.center.x < r.x1 + half - 50 && w.center.y > r.y0 - 600 && w.center.y < r.y1 + 600
        : w.center.y > r.y0 - half + 50 && w.center.y < r.y1 + half - 50 && w.center.x > r.x0 - 600 && w.center.x < r.x1 + 600;
    }));
    if (!behind) continue;
    const head = w.sill + w.roughHeight;
    if (head - KITCHEN_SILL_MM < 500) continue;
    w.sill = KITCHEN_SILL_MM;
    w.roughHeight = head - KITCHEN_SILL_MM;
  }
}
