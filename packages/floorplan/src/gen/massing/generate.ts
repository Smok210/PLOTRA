/**
 * Massengenerator (RFC 026, A5): deterministische Aufzählung von Baukörpern je Typologie auf dem 1,25-m-Raster.
 * Harte Bedingungen schon bei der Erzeugung (Nutzervorgabe 06.11.2026):
 *  - eigene Abstandsflächen auf dem Grundstück bzw. bis zur Straßenmitte (Erosion der zulässigen Fläche um T);
 *  - keine Überdeckung mit Abstandsflächen der Nachbarn (aus LoD2-Traufhöhen), Abbruch-Bestand zählt nicht;
 *  - Abstände eigener Baukörper ≥ T₁ + T₂ (gegenüberliegende Wände), Innenecken > 75° frei;
 *  - Geschosse ≤ Baurecht und ≤ Traufe (Höhenprofil, Staffel darüber), GR ≤ GRZ · A, Vollgeschossfläche ≤ GFZ · A;
 *  - Vorzone zur Straße (faktische Bauflucht, mindestens 3 m; Nutzer 06.11.2026: nicht automatisch bis an den Rand);
 *  - Stellplätze nach Satzung: ebenerdig oder Tiefgarage (parking.ts), § 19 Abs. 4 BauNVO.
 * Danach exakte Prüfung (Polygone) und Bewertung; Rangfolge mit Begründung.
 */
import type {
  Ampel, MassingBuilding, MassingFinding, MassingMetrics, MassingTypology, MassingVariant, MassingVolume, PlanningLaw, SiteHazardsInput, SiteModel, XY,
} from '@/model';
import { stateLaw } from '@/core';
import { hazardMassFindings } from '../../rules/environment.hazards';
import {
  absArea, setbackAreas, heightProfile, intersect, longestEdge, neighbourSetbacks, offset, overlapArea, outsideArea, parkingDemand, potential,
  subtract, sumArea, union, unitsFromMix, unitsFromWf, wallSetbacks, ccw, COST_EUR_PER_BGF, PARAPET_M, STACKED_SHARE, STOREY_HEIGHT_M, UNIT_SIZE_M2,
  WF_PER_BGF, setbackDepthM, setbackRuleFor, type ParkingUnit, type SetbackRule,
} from '@/site';
import { layoutParking } from './parking';
import { coresFor } from './cores';
import { frontageCandidates, onSideBoundary, sideEdges } from './frontage';
import { bandRuns, blockFree, buildRaster, cellRect, CELL_M, type Raster } from './raster';

export interface MassingOptions {
  typologies: MassingTypology[];
  depthsM: number[];
  storeyHeightM: number;
  parapetM: number;
  /** halbe Straßenbreite, wenn ALKIS kein Verkehrsflurstück liefert (ANNAHME); gesetzt ⇒ gilt für alle Straßenkanten */
  halfStreetM: number;
  /** halbe Straßenbreite von Hand für alle Straßenkanten (überschreibt ALKIS) */
  halfStreetOverrideM?: number;
  /** Büro-Option „Aufzug ab n Geschossen“ (null = nur gesetzlich) */
  liftFromStoreys?: number | null;
  minLengthM: number;
  maxResults: number;
  /** Staffelgeschoss als Nicht-Vollgeschoss oben (Rücksprung je Seite) */
  stackedSetbackM: number;
  /** Diagnose: Ablehnungsgründe sammeln */
  debug?: string[];
  /** Standortgefahren aus öffentlichen Karten (Dok. 49, UMW-H1/H2/H4/R1/S1) für die Massenbefunde */
  hazards?: SiteHazardsInput;
}

export const DEFAULT_MASSING_OPTIONS: MassingOptions = {
  typologies: ['riegel', 'zeilen', 'winkel', 'u', 'blockrand', 'punkt'],
  depthsM: [11.25, 12.5, 13.75],
  storeyHeightM: STOREY_HEIGHT_M,
  parapetM: PARAPET_M,
  halfStreetM: 6,
  minLengthM: 12.5,
  maxResults: 8,
  stackedSetbackM: 1.5,
};

export const TYPOLOGY_LABEL_DE: Record<MassingTypology, string> = {
  riegel: 'Riegel', zeilen: 'Zeilen', winkel: 'Winkel', u: 'U-Form', blockrand: 'Blockrand', punkt: 'Punkthäuser', kombi: 'Kombination',
};

interface CellRect { i0: number; i1: number; j0: number; j1: number; vertical: boolean }
interface Shape { typology: MassingTypology; buildings: CellRect[][] }

export interface MassingResult {
  variants: MassingVariant[];
  /** Begründung, falls weniger als gewünscht */
  notes_de: string[];
  /** Nachbar-Abstandsflächen (für die Darstellung) */
  neighbourSetbacks: XY[][];
  /** Baufenster bei maximaler Geschosszahl (Darstellung) */
  envelope: XY[][];
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Wandhöhe H und Abstandsflächentiefe T für n Vollgeschosse (+ Staffel). */
function depthsFor(n: number, stacked: boolean, o: MassingOptions, rule: SetbackRule): { H: number; T: number; Hs: number; Teff: number } {
  const H = n * o.storeyHeightM + o.parapetM;
  const T = setbackDepthM(rule, H);
  const Hs = (n + 1) * o.storeyHeightM + o.parapetM;
  const Ts = setbackDepthM(rule, Hs) - o.stackedSetbackM;
  return { H, T, Hs, Teff: stacked ? Math.max(T, Ts) : T };
}

export function generateMassings(site: SiteModel, law: PlanningLaw, opt: Partial<MassingOptions> = {}): MassingResult {
  const o = { ...DEFAULT_MASSING_OPTIONS, ...opt };
  // feste Tiefe je Gebäudeklasse (MV) nur, solange Faktor und Mindestmaß die des Landes sind (nicht von Hand geändert)
  const own = setbackRuleFor(site.state);
  const byGK = own.depthByGK && law.setbackFactor.value === own.factor && law.setbackMinM.value === own.minM ? { depthByGK: own.depthByGK } : {};
  const rule: SetbackRule = { factor: law.setbackFactor.value, minM: law.setbackMinM.value, ref: law.setbackFactor.source.label_de, ...byGK };
  const A = absArea(site.boundary);
  const areas = setbackAreas(site, law, o.halfStreetM, o.halfStreetOverrideM);
  // Erzeugung bis zur beantragten Abweichung; die Prüfung weist den Teil über der Straßenmitte gelb aus
  const allowed = areas.withDeviation;
  const nAF = neighbourSetbacks(site.buildings, site.boundary, rule, 40, law.buildingMode.value === 'geschlossen' ? 3 : 1.5);
  const nAFrings = nAF.map((s) => s.ring);
  const grMax = law.grz.value * A;
  const gfMax = law.gfz.value != null ? law.gfz.value * A : Infinity;
  const hp = heightProfile(law);
  const nMax = hp.storeysFull;
  const stacked = hp.stacked;
  // Vorzone: Streifen entlang der Straßenkanten nach innen (Bauflucht)
  const front = law.frontSetbackM?.value ?? 3;
  const frontStrips = front > 0.01 ? frontZone(site.boundary, site.streetEdges ?? [], front) : [];
  const notes: string[] = [];

  // Ausrichtungen: längste Grundstückskante, Straßenkanten, je ± 90°
  const thetas: number[] = [];
  const addTheta = (d: number) => {
    const t = ((d % 180) + 180) % 180;
    if (!thetas.some((q) => Math.abs(q - t) < 2 || Math.abs(q - t) > 178)) thetas.push(t);
  };
  addTheta(longestEdge(site.boundary).deg);
  for (const i of site.streetEdges ?? []) {
    const a = site.boundary[i] as XY, b = site.boundary[(i + 1) % site.boundary.length] as XY;
    addTheta((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
  }
  for (const t of [...thetas]) addTheta(t + 90);

  const candidates: MassingVariant[] = [];
  let envelope: XY[][] = [];
  const nMin = Math.max(2, nMax - 2);
  for (let n = nMax; n >= nMin; n--) {
    const d = depthsFor(n, stacked, o, rule);
    // zulässige Fläche: (Grundstück + halbe Straße) − Nachbar-AF, um T erodiert; Gebäude zusätzlich im Grundstück
    const eroded = allowed.flatMap((r) => offset(r, -d.Teff)).filter((r) => absArea(r) > 1);
    const inside0 = eroded.flatMap((r) => intersect(r, site.boundary)).filter((r) => absArea(r) > 1);
    const inside1 = frontStrips.length ? inside0.flatMap((r) => subtract(r, frontStrips)).filter((r) => absArea(r) > 1) : inside0;
    // Baugrenzen/Baufenster (B-Plan, XPlanung oder gezeichnet, § 23 BauNVO): hart
    const inside = clipBuildable(inside1, law);
    const forbidden = nAFrings.flatMap((r) => offset(r, d.Teff)); // eigene AF darf Nachbar-AF nicht berühren
    if (n === nMax) envelope = inside.flatMap((r) => (forbidden.length ? subtract(r, forbidden) : [r])).filter((r) => absArea(r) > 1);
    // Randbebauung an der Bauflucht (schräge Kanten, Blockrand, Grenzbebauung bei geschlossener Bauweise); Nachbar-AF
    // selbst bleibt frei, die Überdeckung eigener mit Nachbar-AF prüft evaluateMassing je Wand (Grenzwände ausgenommen)
    const fOpt = { depthsM: o.depthsM, storeys: n, storeyHeightM: o.storeyHeightM, stackedSetbackM: stacked ? o.stackedSetbackM : 0, Teff: d.Teff, front, forbidden: nAFrings, minLengthM: o.minLengthM };
    const fcs = [...frontageCandidates(site, law, fOpt), ...(law.buildingMode.value === 'geschlossen' ? frontageCandidates(site, law, { ...fOpt, grenz: false }) : [])];
    for (const fc of fcs) {
      const v = realiseFrontage(fc, n, site, law, o, allowed, areas.legal, nAFrings, grMax, gfMax, stacked);
      if (v) candidates.push(v);
    }
    for (const th of thetas) {
      const ras = buildRaster(th, inside, forbidden);
      for (const shape of enumerate(ras, o, d.T)) {
        const v = realise(shape, ras, n, d, site, law, o, rule, allowed, nAFrings, grMax, gfMax, A, stacked, areas.legal);
        if (v) candidates.push(v);
      }
    }
  }
  if (!candidates.length) notes.push(`Keine zulässige Masse: Das Baufenster nach Abzug der Abstandsflächen${front > 0.01 ? ` und der Vorzone (${front.toLocaleString('de-DE')} m)` : ''} ist zu klein (oder Nachbar-Abstandsflächen überdecken das Grundstück).`);

  // Rangfolge, Dubletten entfernen, Vielfalt je Typologie
  candidates.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  const uniq = candidates.filter((v) => {
    const key = `${v.buildings[0]?.typology}|${Math.round(v.metrics.bgfM2 / 100)}|${v.metrics.storeysMax}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const out: MassingVariant[] = [];
  const perType = new Map<string, number>();
  for (const v of uniq) {
    const t = v.buildings[0]?.typology ?? 'riegel';
    if ((perType.get(t) ?? 0) >= 2) continue;
    perType.set(t, (perType.get(t) ?? 0) + 1);
    out.push(v);
    if (out.length >= o.maxResults) break;
  }
  for (const v of uniq) if (out.length < o.maxResults && !out.includes(v)) out.push(v);
  // Stellplätze nur für die ausgewählten Varianten (Geometrie kostet)
  for (const v of out) {
    v.buildings = withCores(site, law, v.buildings, o.liftFromStoreys);
    v.findings = [...v.findings.filter((f) => f.ruleId !== 'MASS-KERNE'), ...v.buildings.map((b) => coreFinding(site, law, b, o.liftFromStoreys))];
    Object.assign(v, withParking(site, law, v));
  }
  out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  out.forEach((v, k) => {
    v.id = `M${k + 1}`;
    v.label_de = `M${k + 1} · ${v.label_de}`;
  });
  if (out.length && out.length < 5) notes.push(`Nur ${out.length} zulässige Massen auf diesem Grundstück.`);
  return { variants: out, notes_de: notes, neighbourSetbacks: nAFrings, envelope };
}

/**
 * Baufenster für die Anzeige (Grenze zeichnen, Baurecht): Grundstück + halbe Straße, um die Abstandsflächentiefe der
 * höchsten zulässigen Masse erodiert, ohne Vorzone und ohne Flächen, deren Abstandsfläche Nachbar-Abstandsflächen
 * überdecken würde. Liefert auch T und die Nachbar-Abstandsflächen.
 */
export function buildableEnvelope(site: SiteModel, law: PlanningLaw, opt: Partial<MassingOptions> = {}): { envelope: XY[][]; neighbourSetbacks: XY[][]; depthM: number; frontM: number } {
  const o = { ...DEFAULT_MASSING_OPTIONS, ...opt };
  // feste Tiefe je Gebäudeklasse (MV) nur, solange Faktor und Mindestmaß die des Landes sind (nicht von Hand geändert)
  const own = setbackRuleFor(site.state);
  const byGK = own.depthByGK && law.setbackFactor.value === own.factor && law.setbackMinM.value === own.minM ? { depthByGK: own.depthByGK } : {};
  const rule: SetbackRule = { factor: law.setbackFactor.value, minM: law.setbackMinM.value, ref: law.setbackFactor.source.label_de, ...byGK };
  const hp = heightProfile(law);
  const d = depthsFor(hp.storeysFull, hp.stacked, o, rule);
  const allowed = setbackAreas(site, law, o.halfStreetM, o.halfStreetOverrideM).withDeviation;
  const nAF = neighbourSetbacks(site.buildings, site.boundary, rule, 40, law.buildingMode.value === 'geschlossen' ? 3 : 1.5).map((x) => x.ring);
  const front = law.frontSetbackM?.value ?? 3;
  const strips = front > 0.01 ? frontZone(site.boundary, site.streetEdges ?? [], front) : [];
  const forbidden = nAF.flatMap((r) => offset(r, d.Teff));
  const env = allowed.flatMap((r) => offset(r, -d.Teff)).flatMap((r) => intersect(r, site.boundary))
    .flatMap((r) => (strips.length ? subtract(r, strips) : [r]))
    .flatMap((r) => (forbidden.length ? subtract(r, forbidden) : [r]))
    .filter((r) => absArea(r) > 1);
  return { envelope: clipBuildable(env, law), neighbourSetbacks: nAF, depthM: d.Teff, frontM: front };
}

// ---------------------------------------------------------------------------------------------------------------
// Aufzählung je Typologie auf dem Raster
// ---------------------------------------------------------------------------------------------------------------

function* enumerate(r: Raster, o: MassingOptions, T: number): Generator<Shape> {
  const g = CELL_M;
  const minL = Math.ceil(o.minLengthM / g);
  const gap = Math.ceil((2 * T) / g); // gegenüberliegende Wände eigener Baukörper
  for (const dM of o.depthsM) {
    const k = Math.round(dM / g);
    // Bänder: je Zeile j0 die längsten Läufe
    const bands: { j0: number; run: [number, number] }[] = [];
    for (let j0 = 0; j0 + k <= r.ny; j0++) for (const run of bandRuns(r, j0, k)) if (run[1] - run[0] >= minL) bands.push({ j0, run });
    bands.sort((a, b) => b.run[1] - b.run[0] - (a.run[1] - a.run[0]) || a.j0 - b.j0);
    const top = bands.slice(0, 6);
    if (o.typologies.includes('riegel')) for (const b of top.slice(0, 3)) yield { typology: 'riegel', buildings: [[{ i0: b.run[0], i1: b.run[1], j0: b.j0, j1: b.j0 + k, vertical: false }]] };
    if (o.typologies.includes('zeilen')) {
      for (const a of top.slice(0, 3)) {
        let best: { j0: number; run: [number, number] } | null = null;
        for (const b of bands) {
          if (b.j0 < a.j0 + k + gap) continue;
          if (!best || b.run[1] - b.run[0] > best.run[1] - best.run[0]) best = b;
        }
        if (best) yield { typology: 'zeilen', buildings: [[{ i0: a.run[0], i1: a.run[1], j0: a.j0, j1: a.j0 + k, vertical: false }], [{ i0: best.run[0], i1: best.run[1], j0: best.j0, j1: best.j0 + k, vertical: false }]] };
      }
    }
    // Winkel / U / Blockrand aus dem längsten Band
    for (const b of top.slice(0, 2)) {
      const [i0, i1] = b.run;
      const j0 = b.j0, j1 = b.j0 + k;
      const armDown = (ia: number) => { let j = j0; while (j - 1 >= 0 && blockFree(r, ia, ia + k, j - 1, j)) j--; return j; };
      const armUp = (ia: number) => { let j = j1; while (j + 1 <= r.ny && blockFree(r, ia, ia + k, j, j + 1)) j++; return j; };
      for (const dir of ['up', 'down'] as const) {
        const ends = [i0, i1 - k];
        const arms = ends.map((ia) => (dir === 'up' ? { ia, lo: j1, hi: armUp(ia) } : { ia, lo: armDown(ia), hi: j0 }));
        const lens = arms.map((a) => a.hi - a.lo);
        const main = { i0, i1, j0, j1, vertical: false };
        if (o.typologies.includes('winkel')) {
          const bi = (lens[0] as number) >= (lens[1] as number) ? 0 : 1;
          const a = arms[bi]!;
          if (a.hi - a.lo >= Math.ceil(6 / g)) yield { typology: 'winkel', buildings: [[main, { i0: a.ia, i1: a.ia + k, j0: a.lo, j1: a.hi, vertical: true }]] };
        }
        const both = Math.min(lens[0] as number, lens[1] as number);
        const court = i1 - i0 - 2 * k;
        if (o.typologies.includes('u') && both >= Math.ceil(6 / g) && court >= gap) {
          yield {
            typology: 'u',
            buildings: [[main, ...arms.map((a) => ({ i0: a.ia, i1: a.ia + k, j0: dir === 'up' ? a.lo : a.hi - both, j1: dir === 'up' ? a.lo + both : a.hi, vertical: true }))]],
          };
        }
        // Blockrand: gegenüberliegender Riegel schließt den Hof
        if (o.typologies.includes('blockrand') && both >= gap + k && court >= gap) {
          const jo = dir === 'up' ? j1 + both - k : j0 - both;
          if (blockFree(r, i0, i1, jo, jo + k)) {
            const side = arms.map((a) => ({ i0: a.ia, i1: a.ia + k, j0: dir === 'up' ? j1 : jo + k, j1: dir === 'up' ? jo : j0, vertical: true }));
            yield { typology: 'blockrand', buildings: [[main, ...side, { i0, i1, j0: jo, j1: jo + k, vertical: false }]] };
          }
        }
      }
    }
  }
  // Punkthäuser: Quadrate, gierig mit Abstand ≥ 2T
  if (o.typologies.includes('punkt')) {
    for (const sM of [16.25, 18.75, 21.25]) {
      const s = Math.round(sM / g);
      const placed: CellRect[] = [];
      for (let j = 0; j + s <= r.ny; j++) for (let i = 0; i + s <= r.nx; i++) {
        if (!blockFree(r, i, i + s, j, j + s)) continue;
        const clash = placed.some((p) => i < p.i1 + gap && i + s > p.i0 - gap && j < p.j1 + gap && j + s > p.j0 - gap);
        if (clash) continue;
        placed.push({ i0: i, i1: i + s, j0: j, j1: j + s, vertical: false });
      }
      if (placed.length) yield { typology: 'punkt', buildings: placed.slice(0, 4).map((p) => [p]) };
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Umsetzung, Prüfung, Kennzahlen, Bewertung
// ---------------------------------------------------------------------------------------------------------------

function realise(
  shape: Shape, r: Raster, n0: number, d0: { H: number; T: number }, site: SiteModel, law: PlanningLaw, o: MassingOptions, rule: SetbackRule,
  allowed: XY[][], nAF: XY[][], grMax: number, gfMax: number, A: number, stacked: boolean, legal?: XY[][],
): MassingVariant | null {
  const g = CELL_M;
  // GRZ: Riegel/Zeilen kürzen, sonst verwerfen
  let bs = shape.buildings.map((b) => b.map((c) => ({ ...c })));
  const area = (x: CellRect[][]) => x.flat().reduce((s, c) => s + (c.i1 - c.i0) * (c.j1 - c.j0), 0) * g * g - overlapCells(x) * g * g;
  if (area(bs) > grMax) {
    if (shape.typology === 'riegel' || shape.typology === 'zeilen') {
      const k = bs.length;
      for (const b of bs) {
        const c = b[0]!;
        const maxCells = Math.floor(grMax / k / ((c.j1 - c.j0) * g * g));
        if (maxCells * g < o.minLengthM) { o.debug?.push('grz-kurz'); return null; }
        const cut = c.i1 - c.i0 - maxCells;
        if (cut > 0) { c.i0 += Math.floor(cut / 2); c.i1 = c.i0 + maxCells; }
      }
    } else if (shape.typology === 'punkt') {
      while (bs.length > 1 && area(bs) > grMax) bs = bs.slice(0, -1);
      if (area(bs) > grMax) return null;
    } else { o.debug?.push(`grz-${shape.typology}`); return null; }
  }
  const fp = area(bs);
  // GFZ: Geschosse reduzieren
  let n = n0;
  while (n > 1 && fp * n > gfMax + 1e-6) n--;
  if (n < 2) { o.debug?.push('gfz'); return null; }
  const H = n * o.storeyHeightM + o.parapetM;
  if (law.eavesMaxM?.value != null && H > law.eavesMaxM.value + 0.01) { o.debug?.push('traufe'); return null; }
  const withStack = stacked && (law.heightMaxM?.value == null || H + o.storeyHeightM <= law.heightMaxM.value + 0.01);
  const stackOf = (b: CellRect[]) => (withStack ? stackedSetbackFor(b.map((c) => ({ w: (c.i1 - c.i0) * g, h: (c.j1 - c.j0) * g })), o.stackedSetbackM) : 0);

  const volumes: MassingVolume[][] = bs.map((b, bi) => b.map((c, ci) => ({
    id: `b${bi + 1}v${ci + 1}`,
    footprint: cellRect(r, c.i0, c.i1, c.j0, c.j1),
    axisDeg: c.vertical ? r.thetaDeg + 90 : r.thetaDeg,
    depthM: (c.vertical ? c.i1 - c.i0 : c.j1 - c.j0) * g,
    storeys: n,
    storeyHeightM: o.storeyHeightM,
    stackedSetbackM: stackOf(bs[bi]!),
  })));
  const buildings: MassingBuilding[] = volumes.map((vs, bi) => ({ id: `b${bi + 1}`, typology: shape.typology, volumes: vs }));

  const ev = evaluateMassing(site, law, buildings, { ...o, allowed, legal, nAF, typology: shape.typology, skipParking: true });
  if (ev.conflicts) { o.debug?.push('af'); return null; } // hart: nur zulässige Massen (Raster konservativ, exakte Prüfung entscheidet)
  const label = `${TYPOLOGY_LABEL_DE[shape.typology]}${buildings.length > 1 ? ` (${buildings.length})` : ''} · ${n}${withStack ? '+S' : ''} G`;
  return {
    id: `${shape.typology}-${r.thetaDeg.toFixed(1)}-${n}-${bs.flat().map((c) => `${c.i0}.${c.j0}.${c.i1}.${c.j1}`).join('_')}`,
    label_de: label,
    origin: 'auto',
    buildings,
    metrics: ev.metrics,
    findings: ev.findings,
    setbacks: ev.setbacks,
    score: ev.score,
    scoreParts: ev.scoreParts,
  };
}

/** Randbebauung umsetzen: GR prüfen, Geschosse nach GF, Staffel-Rücksprung, Prüfung wie alle Massen. */
function realiseFrontage(
  fc: ReturnType<typeof frontageCandidates>[number], n0: number, site: SiteModel, law: PlanningLaw, o: MassingOptions,
  allowed: XY[][], legal: XY[][], nAF: XY[][], grMax: number, gfMax: number, stacked: boolean,
): MassingVariant | null {
  const fp = union(fc.buildings.flatMap((b) => b.volumes.map((v) => v.footprint))).reduce((a, r) => a + absArea(r), 0);
  if (fp > grMax * 1.001) { o.debug?.push('rand-grz'); return null; }
  let n = n0;
  while (n > 1 && fp * n > gfMax + 1e-6) n--;
  if (n < 2) return null;
  const H = n * o.storeyHeightM + o.parapetM;
  const withStack = stacked && (law.heightMaxM?.value == null || H + o.storeyHeightM <= law.heightMaxM.value + 0.01);
  const buildings: MassingBuilding[] = fc.buildings.map((b) => ({
    ...b,
    volumes: b.volumes.map((v) => ({ ...v, storeys: n, stackedSetbackM: withStack ? Math.max(o.stackedSetbackM, stackedSetbackFor([{ w: Math.sqrt(absArea(v.footprint) * 3), h: v.depthM }], o.stackedSetbackM)) : 0 })),
  }));
  const ev = evaluateMassing(site, law, buildings, { ...o, allowed, legal, nAF, typology: fc.typology, skipParking: true });
  if (ev.conflicts) { o.debug?.push('rand-af'); return null; }
  const grenze = ev.findings.some((f) => f.ruleId === 'MASS-GRENZBEBAUUNG');
  const label = `${TYPOLOGY_LABEL_DE[fc.typology]} an der Bauflucht${grenze ? ' · Grenzbebauung' : ''} · ${n}${withStack ? '+S' : ''} G`;
  // geschlossene Bauweise (§ 22 Abs. 3 BauNVO, § 34-Rahmen): ohne seitlichen Grenzabstand fügt sich ein (+0,05);
  // Randbebauung mit seitlichem Abstand in geschlossener Umgebung ist eine Abweichung zum Prüfen
  const closedMode = law.buildingMode.value === 'geschlossen';
  const bonus = closedMode && grenze ? 0.05 : 0;
  const findings = closedMode && !grenze
    ? [...ev.findings, { id: 'MASS-BAUWEISE', ruleId: 'MASS-BAUWEISE', ampel: 'gelb' as const, message_de: 'Geschlossene Bauweise in der Umgebung, Baukörper hält seitlichen Abstand – Einfügen nach § 34 BauGB prüfen.', elementIds: [] }]
    : ev.findings;
  return {
    id: `rand-${fc.typology}-${fc.edges.join('.')}-${buildings[0]!.volumes[0]!.depthM}-${n}${grenze ? '-g' : ''}`,
    label_de: label, origin: 'auto', buildings, metrics: ev.metrics, findings, setbacks: ev.setbacks, score: r2(ev.score + bonus),
    scoreParts: bonus ? [...ev.scoreParts, { key: 'bauweise', label_de: 'Bauweise (geschlossen)', value: 1, weight: 0.05 }] : ev.scoreParts,
  };
}

export interface EvalContext {
  /** zulässige Fläche inkl. beantragter Abweichung (Konflikt außerhalb) */
  allowed?: XY[][];
  /** Fläche bis zur Straßenmitte (darüber: Abweichung, gelb) */
  legal?: XY[][];
  halfStreetOverrideM?: number;
  nAF?: XY[][];
  typology?: MassingTypology;
  halfStreetM?: number;
  parapetM?: number;
  /** Stellplatzgeometrie weglassen (Kandidatensuche); withParking ergänzt sie danach */
  skipParking?: boolean;
  liftFromStoreys?: number | null;
  /** Standortgefahren (Dok. 49): MASS-HOCHWASSER rot/gelb, MASS-STARKREGEN, MASS-RADON, MASS-STOERFALL */
  hazards?: SiteHazardsInput;
}

/**
 * Prüfung und Bewertung einer Masse (erzeugt oder vom Nutzer bearbeitet): Abstandsflächen je Gebäude (Vereinigung
 * der Volumen, Wandhöhe aus der Geschosszahl), Kennzahlen, Befunde mit Ampel, Bewertung mit Begründung.
 */
export function evaluateMassing(site: SiteModel, law: PlanningLaw, buildings: MassingBuilding[], ctx: EvalContext = {}): {
  metrics: MassingMetrics; findings: MassingFinding[]; setbacks: MassingVariant['setbacks']; score: number; conflicts: number;
  scoreParts: NonNullable<MassingVariant['scoreParts']>;
  /** mit Kernen ergänzte Gebäude (ohne skipParking) */
  buildings?: MassingBuilding[];
  parking?: MassingVariant['parking'];
} {
  // feste Tiefe je Gebäudeklasse (MV) nur, solange Faktor und Mindestmaß die des Landes sind (nicht von Hand geändert)
  const own = setbackRuleFor(site.state);
  const byGK = own.depthByGK && law.setbackFactor.value === own.factor && law.setbackMinM.value === own.minM ? { depthByGK: own.depthByGK } : {};
  const rule: SetbackRule = { factor: law.setbackFactor.value, minM: law.setbackMinM.value, ref: law.setbackFactor.source.label_de, ...byGK };
  const A = absArea(site.boundary);
  const areas = ctx.allowed ? null : setbackAreas(site, law, ctx.halfStreetM ?? DEFAULT_MASSING_OPTIONS.halfStreetM, ctx.halfStreetOverrideM);
  const allowed = ctx.allowed ?? areas!.withDeviation;
  const legal = ctx.legal ?? areas?.legal ?? allowed;
  let deviationM2 = 0;
  const nAF = ctx.nAF ?? neighbourSetbacks(site.buildings, site.boundary, rule, 40, law.buildingMode.value === 'geschlossen' ? 3 : 1.5).map((x) => x.ring);
  const parapet = ctx.parapetM ?? DEFAULT_MASSING_OPTIONS.parapetM;
  const grMax = law.grz.value * A;
  const gfMax = law.gfz.value != null ? law.gfz.value * A : Infinity;
  const typology = ctx.typology ?? buildings[0]?.typology ?? 'riegel';
  const findings: MassingFinding[] = [];
  const setbacks: MassingVariant['setbacks'] = [];
  const bUnions = buildings.map((b) => union(b.volumes.map((v) => v.footprint)));
  // maßgebende Wandhöhe je Gebäude: Attika der Vollgeschosse oder – falls tiefer reichend – Staffelgeschoss mit
  // eigener, um den Rücksprung zurückgesetzter Wand: T = max(f·H, min) bzw. max(f·Hs, min) − Rücksprung
  const bH = buildings.map((b) => {
    const H = Math.max(...b.volumes.map((v) => v.storeys * v.storeyHeightM)) + parapet;
    const v0 = b.volumes[0]!;
    if (!(v0.stackedSetbackM > 0)) return H;
    const Hs = H + v0.storeyHeightM;
    const T = setbackDepthM(rule, H), Ts = setbackDepthM(rule, Hs) - v0.stackedSetbackM;
    return Ts > T ? (rule.depthByGK ? Hs : Ts / rule.factor) : H;
  });
  // Grenzbebauung (geschlossene Bauweise): Wände auf seitlichen Nachbargrenzen ohne Abstandsfläche
  const sidesB = law.buildingMode.value === 'geschlossen' ? sideEdges(site.boundary, site.streetEdges ?? []) : [];
  let boundaryWalls = 0;
  // Nutzer 06.11.2026: Abstandsflächen Neubau und Bestand dürfen sich nie überschneiden – keine Lockerung
  const nAFeval = nAF;
  const bAF = bUnions.map((u, bi) => u.flatMap((ring) => wallSetbacks(ring, bH[bi] as number, rule)).filter((w) => {
    // nur Wände genau auf der seitlichen Grenze (≤ 0,2 m) brauchen keine Abstandsfläche (§ 6 Abs. 1 S. 3)
    if (sidesB.length && onSideBoundary(w.a, w.b, site.boundary, sidesB, 0.2)) { boundaryWalls++; return false; }
    return true;
  }));
  let conflicts = 0;
  const conflictText: string[] = [];
  bAF.forEach((afs, bi) => {
    for (const w of afs) {
      const out = outsideArea(w.ring, allowed);
      const nb = overlapArea([w.ring], nAFeval);
      // eigene Abstandsflächen: anderer Baukörper, oder im selben Baukörper gegenüberliegende Wand (Hof; Winkel ≤ 75°)
      const own = bAF.some((o2, bj) => bj !== bi && overlapArea([w.ring], o2.map((x) => x.ring)) > 0.5)
        || afs.some((w2) => w2 !== w && facing(w, w2) && overlapArea([w.ring], [w2.ring]) > 0.5);
      const conflict = out > 0.5 || nb > 0.5 || own;
      if (!conflict && legal !== allowed) deviationM2 += outsideArea(w.ring, legal);
      if (conflict) {
        conflicts++;
        conflictText.push(out > 0.5 ? `außerhalb des Grundstücks ${out.toFixed(1)} m²` : nb > 0.5 ? `Überdeckung mit Nachbar-Abstandsfläche ${nb.toFixed(1)} m²` : 'Überdeckung eigener Abstandsflächen');
      }
      setbacks.push({ volumeId: buildings[bi]!.id, ring: w.ring, conflict });
    }
  });

  const footprint = bUnions.reduce((s, u) => s + sumArea(u), 0);
  let bgfFull = 0, bgfStack = 0, nMaxB = 0, hMax = 0, facade = 0, southish = 0, bgfCommercial = 0;
  buildings.forEach((b, bi) => {
    const fpB = sumArea(bUnions[bi]!);
    const n = Math.max(...b.volumes.map((v) => v.storeys));
    const sh = b.volumes[0]!.storeyHeightM;
    const st = b.volumes[0]!.stackedSetbackM;
    nMaxB = Math.max(nMaxB, n);
    bgfFull += fpB * n;
    if (b.groundUse === 'gewerbe') bgfCommercial += fpB;
    if (st > 0) {
      const inner = bUnions[bi]!.reduce((a, ring) => a + Math.max(0, absArea(offset(ring, -st)[0] ?? [])), 0);
      bgfStack += Math.min(inner, fpB * STACKED_SHARE); // Nicht-Vollgeschoss ≤ 2/3
    }
    hMax = Math.max(hMax, (bH[bi] as number) + (st > 0 ? sh : 0));
    for (const ring of bUnions[bi]!) for (let i = 0; i < ring.length; i++) {
      const a = ring[i] as XY, c = ring[(i + 1) % ring.length] as XY;
      const len = Math.hypot(c.x - a.x, c.y - a.y);
      facade += len * (bH[bi] as number);
      const nxv = (c.y - a.y) / (len || 1), nyv = -(c.x - a.x) / (len || 1);
      const az = ((((Math.atan2(nxv, nyv) * 180) / Math.PI + site.convergenceDeg) % 360) + 360) % 360;
      if (az >= 90 && az <= 270) southish += len * (bH[bi] as number);
    }
  });
  const bgf = bgfFull + bgfStack;
  // Erdgeschoss als Gewerbe/Nebenräume zählt zur BGF, nicht zur Wohnfläche (RFC 026 §8)
  const wf = Math.max(0, bgf - bgfCommercial) * WF_PER_BGF * law.housingShare.value;
  const u = unitsFromWf(wf);
  const pot = potential(site, law);
  const demand = parkingDemand(law, site.state, unitsFromMix(u.mix, UNIT_SIZE_M2));
  const metrics: MassingMetrics = {
    siteAreaM2: r2(A),
    footprintM2: r2(footprint),
    bgfM2: r2(bgf),
    grz: r2(footprint / A),
    gfz: r2(bgfFull / A),
    grzUse: r2(footprint / Math.max(1, grMax)),
    gfzUse: r2(bgfFull / Math.max(1, Number.isFinite(gfMax) ? gfMax : pot.bgfMaxM2)),
    storeysMax: nMaxB,
    heightMaxM: r2(hMax),
    facadeM2: r2(facade),
    facadePerBgf: r2(facade / Math.max(1, bgf)),
    wfM2: r2(wf),
    units: u.units,
    unitMix: u.mix,
    parking: demand.car,
    landValueEur: law.landValueEurM2?.value != null ? Math.round(law.landValueEurM2.value * A) : null,
    costEur: Math.round(bgf * COST_EUR_PER_BGF),
    sunShare: r2(southish / Math.max(1, facade)),
    setbackConflicts: conflicts,
  };
  const use = Math.min(1, metrics.gfzUse);
  const compact = clamp01(1 - (metrics.facadePerBgf - 0.35) / 0.6);
  const d0 = buildings[0]?.volumes[0]?.depthM ?? 12.5;
  const depthFit = typology === 'punkt' ? 0.85 : clamp01(1 - Math.abs(d0 - 12.5) / 5);
  const open = clamp01(1 - footprint / A / 0.6);
  const sun = metrics.sunShare ?? 0.5;
  const penalty = conflicts ? 0.3 : 0;
  const score = r2(Math.max(0, 0.4 * use + 0.2 * compact + 0.15 * sun + 0.15 * depthFit + 0.1 * open - penalty));
  const T = setbackDepthM(rule, Math.max(...bH));
  findings.push(conflicts
    ? af('MASS-AF', 'rot', `Abstandsflächen verletzt (${conflicts} Wände): ${[...new Set(conflictText)].join('; ')} – ${rule.ref}`)
    : af('MASS-AF', 'gruen', `Abstandsflächen eingehalten (T bis ${T.toFixed(2)} m, ${rule.ref}); Nachbar-Abstandsflächen aus LoD2 berücksichtigt.`));
  if (deviationM2 > 0.5) {
    const ref = stateLaw(site.state).texts.deviation;
    findings.push(af('MASS-AF-ABWEICHUNG', 'gelb', `Abweichung nötig: Abstandsflächen reichen ${Math.round(deviationM2)} m² über die Straßenmitte (${ref}; beantragt bis ${law.setbackDeviationM?.value ?? 0} m).`));
  }
  findings.push(af('MASS-GRZ', metrics.grzUse > 1.001 ? 'rot' : metrics.grzUse > 0.95 ? 'gelb' : 'gruen', `GRZ ${metrics.grz.toFixed(2)} von ${law.grz.value.toFixed(2)} (${pct(metrics.grzUse)})`));
  if (Number.isFinite(gfMax)) findings.push(af('MASS-GFZ', metrics.gfzUse > 1.001 ? 'rot' : 'gruen', `GFZ ${metrics.gfz.toFixed(2)} von ${law.gfz.value?.toFixed(2)} (${pct(metrics.gfzUse)})`));
  findings.push(af('MASS-GESCHOSSE', nMaxB > law.storeysMax.value ? 'rot' : 'gruen', `${nMaxB} Vollgeschosse ≤ ${law.storeysMax.value}`));
  if (law.eavesMaxM?.value != null) findings.push(af('MASS-HOEHE', Math.max(...bH) > law.eavesMaxM.value + 0.01 ? 'rot' : 'gruen', `Traufe/Attika ${Math.max(...bH).toFixed(1)} m ≤ ${law.eavesMaxM.value.toFixed(1)} m`));
  const bfa = law.buildableArea?.value;
  if (bfa?.length) {
    const outside = bUnions.flat().reduce((a, r) => a + sumArea(subtract(r, bfa)), 0);
    findings.push(af('MASS-BAUFENSTER', outside > 0.5 ? 'rot' : 'gruen', outside > 0.5
      ? `Baukörper ${Math.round(outside)} m² außerhalb der Baugrenzen (§ 23 BauNVO; ${law.buildableArea!.source.label_de})`
      : `Baukörper innerhalb der Baugrenzen (${law.buildableArea!.source.label_de})`));
  }
  if (boundaryWalls) findings.push(af('MASS-GRENZBEBAUUNG', 'grau', `Geschlossene Bauweise: ${boundaryWalls} Wand/Wände auf der seitlichen Nachbargrenze ohne Abstandsfläche (${stateLaw(site.state).texts.setbackBoundaryWall}) – als Brandwand ausbilden.`));
  for (const h of hazardMassFindings(law.floodZone?.value, ctx.hazards)) findings.push(af(h.ruleId, h.ampel, h.message_de));
  if (law.monument?.value) findings.push(af('MASS-DENKMAL', 'gelb', 'Denkmalschutz: Abstimmung mit der Denkmalbehörde.'));
  if (typology === 'blockrand' || typology === 'u' || typology === 'winkel') findings.push(af('MASS-INNENECKE', 'grau', `Innenecken: Brandwand/Abstand an der Innenecke im Grundriss prüfen (${stateLaw(site.state).texts.innerCornerFirewall}).`));
  const reasons = [
    `Ausnutzung ${pct(use)} (Gewicht 40 %)`,
    `Kompaktheit ${metrics.facadePerBgf.toFixed(2)} m² Fassade je m² BGF (20 %)`,
    `Fassaden nach Ost–Süd–West ${pct(sun)} (15 %)`,
    `Gebäudetiefe ${typology === 'punkt' ? 'Punkthaus' : `${d0.toFixed(2)} m`} (15 %)`,
    `Freifläche ${pct(1 - footprint / A)} (10 %)`,
  ];
  findings.push(af('MASS-WARUM', 'grau', `Bewertung ${score.toFixed(2)}: ${reasons.join(' · ')}${penalty ? ' · Abzug 0,30 für Abstandsflächen-Konflikte' : ''}`));
  const scoreParts = [
    { key: 'use', label_de: 'Ausnutzung', value: r2(use), weight: 0.4 },
    { key: 'compact', label_de: 'Kompaktheit', value: r2(compact), weight: 0.2 },
    { key: 'sun', label_de: 'Besonnung', value: r2(sun), weight: 0.15 },
    { key: 'depth', label_de: 'Gebäudetiefe', value: r2(depthFit), weight: 0.15 },
    { key: 'open', label_de: 'Freifläche', value: r2(open), weight: 0.1 },
  ];
  const base = { metrics, findings, setbacks, score, conflicts, scoreParts };
  if (ctx.skipParking) return base;
  const withK = withCores(site, law, buildings, ctx.liftFromStoreys);
  const f2 = [...findings, ...withK.map((b) => coreFinding(site, law, b, ctx.liftFromStoreys))];
  return { ...base, buildings: withK, ...withParking(site, law, { ...base, buildings: withK, findings: f2 }) };
}

/** Fläche auf das Baufenster (Baugrenzen) beschneiden, falls festgesetzt. */
function clipBuildable(rs: XY[][], law: PlanningLaw): XY[][] {
  const b = law.buildableArea?.value;
  if (!b?.length) return rs;
  return rs.flatMap((r) => b.flatMap((q) => intersect(r, q))).filter((r) => absArea(r) > 1);
}

/**
 * Kerne aus dem Volumen ergänzen (RFC 026 §8). Kerne, die aus einem Grundriss übernommen wurden (source 'grundriss'),
 * bleiben stehen, solange sich das Volumen nicht ändert.
 */
export function withCores(site: SiteModel, law: PlanningLaw, buildings: MassingBuilding[], liftFromStoreys?: number | null): MassingBuilding[] {
  return buildings.map((b) => (b.cores?.some((c) => c.source === 'grundriss') ? b : { ...b, cores: coresFor(site, law, b, { liftFromStoreys }).cores }));
}
function coreFinding(site: SiteModel, law: PlanningLaw, b: MassingBuilding, liftFromStoreys?: number | null): MassingFinding {
  const f = coresFor(site, law, b, { liftFromStoreys }).finding;
  if (b.cores?.some((c) => c.source === 'grundriss')) return { ...f, ampel: 'gruen', message_de: `${b.cores.length} Kern(e) aus dem Regelgeschoss übernommen` };
  return f;
}

/**
 * Stellplätze ergänzen (Bedarf steht schon in metrics.parking): Geometrie, Kosten, Befund, Abzug in der Bewertung,
 * wenn der Bedarf nicht gedeckt ist.
 */
export function withParking(site: SiteModel, law: PlanningLaw, v: Pick<MassingVariant, 'buildings' | 'metrics' | 'findings' | 'score' | 'scoreParts'> & { parking?: MassingVariant['parking'] }, manual?: { mode?: 'ebenerdig' | 'tiefgarage'; garageOffset?: XY }, planUnits?: ParkingUnit[]): Pick<MassingVariant, 'parking' | 'metrics' | 'findings' | 'score' | 'scoreParts'> {
  // Bedarf aus den Wohnungen der übernommenen Grundrisse, sonst aus dem geschätzten Mix
  const demand = parkingDemand(law, site.state, planUnits?.length ? planUnits : unitsFromMix(v.metrics.unitMix, UNIT_SIZE_M2));
  const man = manual ?? v.parking?.manual;
  const baseCost = v.metrics.costEur - (v.parking?.costEur ?? 0);
  const p = layoutParking(site, law, v.buildings, demand, { mode: man?.mode, garageOffset: man?.garageOffset });
  const short = Math.max(0, p.required.car - p.provided);
  const metrics: MassingMetrics = { ...v.metrics, parking: p.required.car, parkingProvided: p.provided, costEur: Math.round(baseCost + p.costEur) };
  const label = p.mode === 'tiefgarage' ? `Tiefgarage (${p.garage?.levels ?? 1} Ebene${(p.garage?.levels ?? 1) > 1 ? 'n' : ''})` : p.mode === 'gemischt' ? 'Tiefgarage + ebenerdig' : p.mode === 'ebenerdig' ? 'ebenerdig' : 'keine';
  const f = af('MASS-STELLPLATZ', short ? 'rot' : p.notes_de.some((n) => n.startsWith('§ 19')) || p.access?.ok === false ? 'gelb' : 'gruen',
    `Stellplätze ${p.provided} von ${p.required.car} (${label}; ${p.required.statute_de})${p.notes_de.length ? ` – ${p.notes_de.join(' ')}` : ''}`);
  const findings = [...v.findings.filter((x) => x.ruleId !== 'MASS-STELLPLATZ'), f];
  const cover = p.required.car ? Math.min(1, p.provided / p.required.car) : 1;
  const score = r2(Math.max(0, v.score - 0.15 * (1 - cover)));
  const scoreParts = [...(v.scoreParts ?? []).filter((x) => x.key !== 'parking'), { key: 'parking', label_de: 'Stellplätze', value: r2(cover), weight: 0 }];
  return { parking: p, metrics, findings, score, scoreParts };
}

/**
 * Rücksprung des Staffelgeschosses je Seite, damit seine Fläche ≤ 2/3 des Geschosses darunter bleibt: Rechtecke
 * w × h ⇒ (w − 2s)(h − 2s) ≤ 2/3 · w · h, gerundet auf 0,25 m, mindestens `minM`.
 */
export function stackedSetbackFor(rects: { w: number; h: number }[], minM: number): number {
  const A = rects.reduce((a, r) => a + r.w * r.h, 0);
  const inner = (s: number) => rects.reduce((a, r) => a + Math.max(0, r.w - 2 * s) * Math.max(0, r.h - 2 * s), 0);
  let s = minM;
  while (inner(s) > STACKED_SHARE * A + 1e-6 && s < 6) s += 0.25;
  return s;
}

/** Vorzone: Streifen der Tiefe d entlang der Straßenkanten, nach innen (CCW: links der Kante). */
function frontZone(boundary: readonly XY[], edges: readonly number[], d: number): XY[][] {
  const r = ccw(boundary);
  const out: XY[][] = [];
  for (const i of edges) {
    const a = r[i % r.length] as XY, b = r[(i + 1) % r.length] as XY;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.01) continue;
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len; // links = innen
    const ext = 0.5; // Ecken mitnehmen
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const a2 = { x: a.x - ux * ext, y: a.y - uy * ext }, b2 = { x: b.x + ux * ext, y: b.y + uy * ext };
    out.push([a2, b2, { x: b2.x + nx * d, y: b2.y + ny * d }, { x: a2.x + nx * d, y: a2.y + ny * d }]);
  }
  return out;
}

/** Zwei Wände stehen sich gegenüber (Außennormalen in einem Winkel > 105°, d. h. Wände ≤ 75° zueinander). */
function facing(w1: { a: XY; b: XY }, w2: { a: XY; b: XY }): boolean {
  const n = (w: { a: XY; b: XY }) => { const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1; return { x: (w.b.y - w.a.y) / l, y: -(w.b.x - w.a.x) / l }; };
  const p = n(w1), q = n(w2);
  return p.x * q.x + p.y * q.y < -Math.cos((75 * Math.PI) / 180);
}

function overlapCells(bs: CellRect[][]): number {
  // Volumen eines Gebäudes überlappen sich in den Ecken (Winkel/U/Block): doppelt gezählte Zellen abziehen
  let s = 0;
  for (const b of bs) for (let a = 0; a < b.length; a++) for (let c = a + 1; c < b.length; c++) {
    const p = b[a]!, q = b[c]!;
    const w = Math.min(p.i1, q.i1) - Math.max(p.i0, q.i0), h = Math.min(p.j1, q.j1) - Math.max(p.j0, q.j0);
    if (w > 0 && h > 0) s += w * h;
  }
  return s;
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const pct = (x: number) => `${Math.round(x * 100)} %`;
const af = (ruleId: string, ampel: Ampel, message_de: string): MassingFinding => ({ id: ruleId, ruleId, ampel, message_de, elementIds: [] });
