/**
 * Storage rooms of a detailed unit (RFC 011, D1; Fixer round 1 of the Phase-B review):
 *
 *  1. HWR: the template extension node 'hwr' is labelled HWR (Room.variant = 'HWR'), unless the option says 'never'.
 *     A separate ABSTELL room becomes the HWR when it sits at the water supply and holds washing machine + dryer with
 *     the clear depth of the mode: option 'prefer' – at the own shaft or Wand an Wand with Bad/WC/Küche; option 'auto'
 *     – only directly at the own shaft and only if the storage target stays met with the HWR's counted area (area minus
 *     the appliance footprint, core.storageBalance).
 *  2. Niche (type limits, Phase C Fixer 2): an ABSTELL with a door at most 0,65 m deep is an „Einbauschrank“; one
 *     without a door at most 1,5 m² or 0,80 m deep is an „Abstellnische“ – both recorded as a 'storageNiche' probe of
 *     their own room, so that the storage balance (core.storageBalance) counts them as niche, never as room. A deeper
 *     room with a door is an Abstellraum; a larger open alcove is a „Dielennische (offen)“ – part of the Diele,
 *     counted as circulation and not towards the storage target.
 *
 * Room type and tag stay ABSTELL / the template tag (graph extraction and WL hash unchanged, GED = 0).
 */
import type { DetailedUnit, FurnitureProbe, ProfileView, ProjectOptions, Rect, Room, TraceStep } from '@/model';
import { ANKLEIDE_TAG, HWR_TAG } from '@/model';
import {
  STORAGE_CUPBOARD_LABEL_DE, STORAGE_CUPBOARD_MAX_DEPTH_MM, STORAGE_NICHE_LABEL_DE, STORAGE_NICHE_MAX_AREA_M2, STORAGE_NICHE_MAX_DEPTH_MM,
  STORAGE_OPEN_BAY_LABEL_DE, fmtM, fmtM2, hwrApplianceM2, mm, nicheAreaM2, storageBalance, storageNicheRoomIds, trace,
} from '@/core';
import { areaMm2, maxRectDecomposition } from '@/geom';
import { hwrWetWall } from '@/rules';

/** HWR „am Schacht“: axis-rect gap to an own shaft ≤ one wall (mm) – same as rules EV-HWR [ANNAHME BKG-H]. */
const AT_SHAFT_MM = 300;

const gap = (a: Rect, b: Rect): number => Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);

function netRects(r: Room): Rect[] {
  try {
    return [...maxRectDecomposition(r.polygonNet)].sort((a, b) => areaMm2(b) - areaMm2(a) || a.x0 - b.x0 || a.y0 - b.y0);
  } catch {
    return [];
  }
}

/** Net rect that holds the appliances side by side (w) with the clear depth in front (d), in either orientation. */
function holdsAppliances(r: Room, w: number, d: number): boolean {
  return netRects(r).some((n) => {
    const W = n.x1 - n.x0;
    const H = n.y1 - n.y0;
    return (W >= w && H >= d) || (H >= w && W >= d);
  });
}

export interface StorageClassification {
  /** 'storageNiche' probes of the ABSTELL rooms classified as niche (appended to DetailedUnit.probes) */
  probes: FurnitureProbe[];
  trace: TraceStep[];
}

/**
 * Classifies the ABSTELL rooms of `u` (mutates Room.variant / label_de, see module header). Call after the doors
 * (doorless = niche) and the furniture probes (the niche probes are appended by the caller). Deterministic.
 */
export function classifyStorage(u: DetailedUnit, ownShafts: readonly Rect[], P: ProfileView, options: ProjectOptions): StorageClassification {
  const sr = P.tryGet('design.storage');
  const opt = options.storage;
  const probes: FurnitureProbe[] = [];
  const steps: TraceStep[] = [];
  const unitId = u.id;
  const store = u.rooms.filter((r) => r.type === 'ABSTELL').sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!store.length) return { probes, trace: steps };
  const hasDoor = (r: Room) => u.doors.some((d) => d.between.includes(r.id));

  // RFC 021: the Ankleide extension node ('ak', door from the bedroom) is a dressing room, not an Abstellraum
  for (const r of store) {
    if (r.tag !== ANKLEIDE_TAG && !r.mergedTags.includes(ANKLEIDE_TAG)) continue;
    r.variant = 'ANKLEIDE';
    r.label_de = 'Ankleide';
  }

  // 1. template HWR node
  for (const r of store) {
    if (r.variant === 'ANKLEIDE') continue;
    const isHwrTag = r.tag === HWR_TAG || r.mergedTags.includes(HWR_TAG);
    if (!isHwrTag || opt.hwr === 'never' || !hasDoor(r)) continue;
    r.variant = 'HWR';
    r.label_de = 'HWR';
  }

  // 2. niches (Phase C Fixer 2, type limits): with a door, an Einbauschrank is ≤ 0,65 m deep – a deeper room with a
  //    door is an Abstellraum (a 6-m² „Einbauschrank“ with its own door was one); without a door, a niche is
  //    ≤ 1,5 m² or ≤ 0,80 m deep – a larger open alcove belongs to the Diele and counts as circulation, not storage
  for (const r of store) {
    if (r.variant === 'HWR' || r.variant === 'ANKLEIDE') continue;
    const door = hasDoor(r);
    if (door) {
      if (r.minWidth > STORAGE_CUPBOARD_MAX_DEPTH_MM + 10) continue; // Abstellraum (room)
    } else if (r.areaNet > STORAGE_NICHE_MAX_AREA_M2 + 0.005 && r.minWidth > STORAGE_NICHE_MAX_DEPTH_MM + 10) {
      r.label_de = STORAGE_OPEN_BAY_LABEL_DE;
      // a storageNiche probe without placements: the room is excluded from the storage rooms of the balance
      // (core.storageBalance nicheRoomIds) and adds no niche area – no storage credit at all
      probes.push({ roomId: r.id, kind: 'storageNiche', placements: [], pass: true, count: 0 });
      steps.push(trace('detail', 'STORAGE_OPEN_BAY',
        `${r.label_de}: ${fmtM2(r.areaNet)} ohne Tür bei ${fmtM(r.minWidth)} Tiefe – offener Teil der Diele (über ${fmtM2(STORAGE_NICHE_MAX_AREA_M2)} und tiefer als ${fmtM(STORAGE_NICHE_MAX_DEPTH_MM)}), zählt als Verkehrsfläche, nicht als Abstellfläche`,
        ['EV-STORAGE', 'RFC-011'], { unitId, roomId: r.id }));
      continue;
    }
    r.label_de = door ? STORAGE_CUPBOARD_LABEL_DE : STORAGE_NICHE_LABEL_DE;
    // the niche counts with its largest net rect (maximal rects overlap; an L-shaped alcove counts conservatively)
    const placements = netRects(r).slice(0, 1);
    probes.push({ roomId: r.id, kind: 'storageNiche', placements, pass: placements.length > 0, count: placements.length });
    steps.push(trace('detail', 'STORAGE_NICHE',
      door
        ? `${r.label_de}: ${fmtM2(r.areaNet)} bei ${fmtM(r.minWidth)} Tiefe (≤ ${fmtM(STORAGE_CUPBOARD_MAX_DEPTH_MM)}) – Einbauschrank, zählt als Nische`
        : `${r.label_de}: ${fmtM2(r.areaNet)} ohne Tür zur Diele (≤ ${fmtM2(STORAGE_NICHE_MAX_AREA_M2)} oder ≤ ${fmtM(STORAGE_NICHE_MAX_DEPTH_MM)} tief) – offene Nische, zählt nicht als separater Abstellraum`,
      ['EV-STORAGE', 'RFC-011'], { unitId, roomId: r.id }));
  }

  // 3. separate ABSTELL at the water supply → HWR (option on, not 'never', no HWR yet)
  if (sr && opt.enabled && opt.hwr !== 'never' && !store.some((r) => r.variant === 'HWR')) {
    const niches = new Set([...storageNicheRoomIds(u.probes), ...probes.map((p) => p.roomId)]);
    const clear = sr.hwr.clearDepth[P.mode] ?? sr.hwr.clearDepth.standard;
    const needW = mm(sr.hwr.appliance[0] * sr.hwr.appliances);
    const needD = mm(sr.hwr.appliance[1] + clear);
    const nicheM2 = nicheAreaM2([...u.probes, ...probes]);
    const threshold = sr.warnBelowShare * opt.targetM2;
    for (const r of store) {
      if (niches.has(r.id) || r.variant === 'HWR' || !hasDoor(r)) continue;
      if (r.areaNet + 0.005 < sr.hwr.minArea || r.minWidth + 10 < mm(sr.hwr.minWidth) || r.areaNet > sr.hwr.capM2 + 0.005) continue;
      if (!holdsAppliances(r, needW, needD)) continue;
      const atShaft = ownShafts.some((s) => r.axisRects.some((q) => gap(q, s) <= AT_SHAFT_MM));
      // Fixer round 2: the same test as EV-HWR (a kitchen counts only with its kitchen run behind the shared wall)
      const wetWall = hwrWetWall(u, r);
      let ok = false;
      if (opt.hwr === 'prefer') ok = atShaft || wetWall;
      else if (atShaft) {
        // 'auto': only when the storage target stays met with the HWR's counted area (area − appliances, D1)
        const asHwr = u.rooms.map((x) => ({ id: x.id, type: x.type, variant: x.id === r.id ? 'HWR' : x.variant, areaNet: x.areaNet }));
        const b = storageBalance(asHwr, nicheM2, opt, sr.countFactors, niches, hwrApplianceM2(sr));
        ok = b.countedM2 + 1e-9 >= threshold;
      }
      if (!ok) continue;
      r.variant = 'HWR';
      r.label_de = 'HWR';
      steps.push(trace('detail', 'STORAGE_HWR',
        `Abstellraum ${fmtM2(r.areaNet)} ${atShaft ? 'am Schacht' : 'Wand an Wand mit dem Nassraum'} als HWR (Waschmaschine und Trockner) ausgewiesen`,
        ['EV-HWR', 'RFC-011'], { unitId, roomId: r.id }));
      break;
    }
  }
  return { probes, trace: steps };
}
