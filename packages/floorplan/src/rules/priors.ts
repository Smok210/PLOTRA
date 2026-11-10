/**
 * AP-3 (RFC 010, datensaetze-integration §1.1, §2.4): resolves the data priors (research/derived/priors.json, SD v3)
 * for one profile (state, funding, mode) into plain data `ResolvedProfileData.priors` – the two-step DE scaling of
 * core/deScaling.ts (port of datapipeline/bkgh_data/de_scaling.py) applied to the profile's own values:
 *
 *   WoFlV-Ziel(z)  = min(design.unit.defaultTarget[z].target + Rollstuhlzuschlag (nur Modus R), Förderdeckel(z, Personen))
 *                    – Förderdeckel aus funding.caps (core.fundingCap; frei finanziert: kein Deckel), R8: an
 *                    Förderband/Modus gebunden; deCorrection.unitFactorInfo bleibt Info (kein Profil verlangt es)
 *   Raumprogramm   = rules.json unitTemplates[z].rooms (Pflichträume; ESSEN in WOHNEN, KOCHNISCHE in KUECHE)
 *   Mindestflächen = design.rooms im Profilmodus (minAreaBF für BF/R), Kochnische für die Gruppe KUECHE bei 1 Zi
 *   Ziel/Deckel    = core.deScaleFromPriors (Stufe 1 Individualräume fest, Stufe 2 Rest normiert)
 *   harte Obergrenze (RFC 011, D3): Ziel und Deckel ≤ roomTypes.<T>.maxArea (WC 3,8 m²)
 *   Breite         = max(Mindestbreite im Modus, CH widthM.p25)  (Breiten werden nicht skaliert, §1.1 Nr. 4)
 *   sigmaLn        = max(0,05; (ln p75 − ln p25) / 1,349) der CH-Fläche (Stufe 1: Nachträume, Stufe 2: Gruppenfläche)
 *
 * Group → room type: WOHNEN (Wohnen + Essen) → WOHNEN, KUECHE (inkl. Kochnische) → KUECHE; the 1-Zi Kochnische gets
 * NO prior of its own (the group value 6,0 m² is a small closed kitchen, BERICHT-priors §5 – AP-5 decides).
 * Population: per unique plan (`areaM2`), like the reference function (BERICHT-priors §4.1, open point).
 */
import { deScaleFromPriors, deProgrammeFromTemplate, deProgrammeMinArea, deSigmaLn, fmtNum, fundingCap, hashHex, type FundingCapsExt } from '@/core';
import type { Mode, PriorQuantiles, PriorsFile, ResolvedProfileData, ResolvedRoomPrior, RoomSpec, RoomType, RulesJson, UnitTypeKey } from '@/model';
import type { LoadedPriors } from './loader';

/** Room types that receive a prior (others: generator keeps its built-in values). */
const PRIOR_TYPES: ReadonlySet<string> = new Set(['WOHNEN', 'KUECHE', 'SCHLAFEN', 'ZIMMER', 'DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL']);
const ZI = [1, 2, 3, 4, 5] as const;

const SOURCE_LABEL: Readonly<Record<string, string>> = { SDv3: 'SD v3', own: 'eigene Daten', MSD: 'MSD' };
const LICENCE_LABEL: Readonly<Record<string, string>> = { 'CC-BY-4.0': 'CC BY 4.0', 'CC-BY-SA-4.0': 'CC BY-SA 4.0', 'proprietary-own': 'eigene Daten' };

/** "Kalibrierung SD v3 (CC BY 4.0, Archilyse AG)" – short provenance label of a priors artefact (report, UI). */
export function priorsProvenanceLabel(file: Pick<PriorsFile, 'source' | 'licence' | 'attribution_de'>): string {
  const src = SOURCE_LABEL[file.source] ?? file.source;
  const lic = LICENCE_LABEL[file.licence] ?? file.licence;
  const creator = /Archilyse AG/.test(file.attribution_de) ? 'Archilyse AG' : '';
  return `Kalibrierung ${src} (${[lic, creator].filter(Boolean).join(', ')})`;
}

export interface PriorsProfileInput {
  rules: RulesJson;
  mode: Mode;
  /** resolved design.rooms (project overrides applied) */
  rooms: Record<RoomType, RoomSpec>;
  /** resolved design.unit */
  unit: { defaultTarget: Record<string, [number, number, number]>; personsByRooms: Record<string, number> };
  /** resolved funding.caps (null = no funding cap) */
  caps: FundingCapsExt | null;
  /** label for the provenance text, e.g. 'SN, Förderung SN, Modus standard' */
  profileLabel: string;
}

const effMinArea = (s: RoomSpec | undefined, mode: Mode): number => (!s ? 0 : mode !== 'standard' && s.minAreaBF !== undefined ? s.minAreaBF : s.minArea);
const effMinWidth = (s: RoomSpec | undefined, mode: Mode): number => (!s ? 0 : mode !== 'standard' && s.minWidthBF !== undefined ? s.minWidthBF : s.minWidth);
const r4 = (x: number): number => Math.round(x * 1e4) / 1e4;

/** WoFlV target of a z-room unit for the profile (m²) and a German note on its origin. */
export function priorsWoflvTarget(p: Pick<PriorsProfileInput, 'unit' | 'caps' | 'mode'>, zi: number): { m2: number; note_de: string } | null {
  const band = p.unit.defaultTarget[String(zi)];
  if (!band) return null;
  const persons = p.unit.personsByRooms[String(zi)] ?? zi;
  const bonus = p.mode === 'R' ? (p.caps?.wheelchairBonus ?? 0) : 0;
  const base = band[2] + bonus;
  const cap = fundingCap(p.caps, zi, persons);
  if (cap !== null && cap < base) return { m2: cap, note_de: `Förderdeckel ${fmtNum(cap, 1)} m²` };
  return { m2: base, note_de: `Zielfläche ${fmtNum(base, 1)} m²${bonus ? ` inkl. Rollstuhlzuschlag ${fmtNum(bonus, 0)} m²` : ''}` };
}

function quant(q: unknown): PriorQuantiles | undefined {
  return q && typeof q === 'object' && typeof (q as PriorQuantiles).p25 === 'number' && typeof (q as PriorQuantiles).p75 === 'number' ? (q as PriorQuantiles) : undefined;
}

/** CH area and width quantiles behind a scaled key (stage 1: night rooms, stage 2: group area). */
function sources(file: PriorsFile, key: string, zi: number, stage: 1 | 2): { area?: PriorQuantiles; width?: PriorQuantiles } {
  const z = String(zi) as '1';
  const cell = file.rooms[key as RoomType]?.[z];
  if (stage === 1) {
    const nr = file.nightRooms?.[z];
    const night = key === 'SCHLAFEN' ? nr?.main : key === 'ZIMMER' ? nr?.other : undefined;
    const area = quant(night?.areaM2) ?? quant(cell?.areaM2);
    const width = quant(night?.widthM) ?? quant(cell?.widthM);
    return { ...(area ? { area } : {}), ...(width ? { width } : {}) };
  }
  const grp = (file.deCorrection['remainderAreaM2'] as Record<string, Record<string, unknown>> | undefined)?.[z]?.[key];
  const area = quant(grp) ?? quant(cell?.areaM2);
  const width = quant(cell?.widthM);
  return { ...(area ? { area } : {}), ...(width ? { width } : {}) };
}

/**
 * Resolves the priors for a profile. Sorted by (type, zi). `undefined` if the artefact yields nothing (then the
 * generator keeps its built-in targets).
 */
export function resolvePriors(loaded: LoadedPriors, p: PriorsProfileInput): ResolvedProfileData['priors'] {
  const file = loaded.file;
  const label = priorsProvenanceLabel(file);
  const minAreas: Record<string, number> = {};
  for (const t of Object.keys(p.rooms).sort()) minAreas[t] = effMinArea(p.rooms[t as RoomType], p.mode);
  const out: ResolvedRoomPrior[] = [];
  for (const zi of ZI) {
    const tpl = p.rules.unitTemplates[`${zi}Zi` as UnitTypeKey];
    const woflv = priorsWoflvTarget(p, zi);
    if (!tpl || !woflv) continue;
    const programme = deProgrammeFromTemplate(tpl.rooms);
    const mins = deProgrammeMinArea(tpl.rooms, minAreas);
    const res = deScaleFromPriors(file as unknown as Parameters<typeof deScaleFromPriors>[0], zi, programme, woflv.m2, mins);
    for (const key of Object.keys(res.rooms).sort()) {
      if (!PRIOR_TYPES.has(key)) continue;
      const s = res.rooms[key];
      if (!s) continue;
      const type = key as RoomType;
      const spec = p.rooms[type];
      const src = sources(file, key, zi, s.stage);
      let target = s.targetM2;
      let cap = s.capM2 ?? target * (file.deCorrection.capFactorMin ?? 1.2);
      const hardMax = spec?.maxArea;
      const clamped = hardMax !== undefined && cap > hardMax;
      if (hardMax !== undefined) {
        target = Math.min(target, hardMax);
        cap = Math.min(cap, hardMax);
      }
      const width = Math.max(effMinWidth(spec, p.mode), src.width?.p25 ?? 0);
      const parts = [
        s.stage === 1 ? 'Stufe 1 (Individualraum, CH-Median)' : `Stufe 2 (Rest, Gewicht ${fmtNum(s.weight ?? 0, 3)})`,
        `${zi} Zi, WoFlV-Ziel aus ${woflv.note_de}`,
        p.profileLabel,
      ];
      if (s.minBinding) parts.push('Mindestfläche greift');
      if (clamped) parts.push(`harte Obergrenze ${fmtNum(hardMax as number, 2)} m²`);
      out.push({
        type,
        zi,
        targetM2: r4(target),
        capM2: r4(Math.max(cap, target)),
        widthM: r4(width),
        sigmaLn: r4(deSigmaLn(src.area?.p25, src.area?.p75)),
        provenance_de: `${label}, zweistufig DE-skaliert: ${parts.join(', ')}`,
      });
    }
  }
  if (!out.length) return undefined;
  out.sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : a.zi - b.zi));
  return { hash: hashHex({ file: loaded.hash, rooms: out }), provenance_de: label, attribution_de: file.attribution_de, rooms: out };
}
