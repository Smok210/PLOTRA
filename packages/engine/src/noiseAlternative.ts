/**
 * Laubengang an der Lärmseite als bewertete Alternative bei sehr hohem Lärm (Regel UMW-L12, Nutzer 16.11.2026: „Sollte der Lärm
 * enorm sein, sollten Dinge wie Laubengangerschließung auf der Lärmseite mit kleinen Wohnungen zumindest in Betracht gezogen werden,
 * die alle ihre Schlafräume zum Hof hin haben“).
 *
 * Für jede Seite des Umrisses, an der ein Abschnitt mit sehr hohem Lärm (noiseDivision.ts: Lnight ≥ 60 dB(A) bzw. La ≥ 76 dB(A))
 * liegt, wird der Laubengang eingeschaltet (Tiefe höchstens 12 m, Laubengang-Familien 1–3 Zi). Die Galerie liegt ab 11 m Tiefe an
 * der Straße (Regel LG-1/LG-7: im Blockrand je Gebäude einheitlich), Küche, Bad und Diele an der Galerie, Wohn- und Schlafräume und
 * die Freisitze am Hof (UMW-L11). Ecken bleiben ab 11 m Tiefe Spänner-Eckmodule und bekommen die Eckteilung nach UMW-L12.
 * Unter 11 m sind die Ecken Stöße zweier gerader Laubengang-Abschnitte bzw. Laubengang-Eckabschnitte (Regel LG-2): dort wird die
 * Galerieseite je Umrissseite vorgegeben und neu segmentiert (Galerie an der Lärmseite, Eckarme und durchlaufende Arme gehen mit,
 * an jedem Stoß behält ein Arm die Galerie am Hof); lässt die Vorgabe keine Belegung zu, bleibt die Galerieseite der Segmentierung
 * (Prüfung 18.11.2026, Dok. 56 §1.1: vorher drehte die Regel nur die geraden Abschnitte, die Galerie wechselte im Schenkel die Seite).
 *
 * Bewertet werden beide Fassungen mit denselben Maßen wie die Teilung: Wohnungen, Wohnungsmix (Abweichung vom Ziel), Wohnfläche
 * (NUF der Teilung), Felder nur an der lauten Seite und geschätzte Schlafräume ohne Fenster zur ruhigen Seite. Die Alternative wird
 * nur dann automatisch gewählt, wenn sie den Baukörper nicht ändert (Tiefe schon im Laubengang-Band), die Lärmregel besser erfüllt,
 * den Wohnungsmix hält (±10 % bzw. nicht schlechter als die Spänner-Fassung), mindestens 97 % der Wohnfläche erreicht und nicht mehr
 * Blöcke ohne planbaren Feldsatz hat als die Spänner-Fassung (NoiseVariantMetrics.atRisk); sonst bleibt
 * sie ein Vorschlag (ComputeResult.alternatives).
 */
import { mixDeviation } from './building.js';
import { carryNoise, noiseSourceBlock } from './generate.js';
import { blockNoisePlan, mergeSideNoise, type SideNoiseMap } from './noiseDivision.js';
import { LG_W, THROUGH_MIN_DEPTH, isLaubengangId, targetShares } from './typologies.js';
import type { Block, Building, DetailedDetailing, PolylineFootprint, RegenerateBuildingRequest } from './types.js';
import type { Teilung } from './floorplan.js';
import { galleryLegConflicts } from './teilungCheck.js';
import { dist, dot, norm, signedArea, sub, type V } from './geometry.js';

/** Kennzahlen einer Fassung für den Vergleich */
export interface NoiseVariantMetrics {
  /** Wohnungen im Gebäude (Felder je Wohngeschoss mal Wohngeschosse) */
  units: number;
  /** Wohnfläche der Teilung (NUF der Wohnungen, m²) */
  nia: number;
  /** größte Abweichung des Wohnungsmix vom Ziel (Prozentpunkte) */
  mixDeviationPp: number;
  /** Felder je Wohngeschoss, deren Fassaden alle an der lauten Seite liegen (Summe der Blöcke) */
  loudOnly: number;
  /** geschätzte Schlafräume je Wohngeschoss ohne Fenster zur ruhigen Seite (Summe der Blöcke) */
  loudBedrooms: number;
  /** Laubengang-Abschnitte mit der Galerie an der lauten Seite / alle Laubengang-Abschnitte */
  galleryAtLoud: [number, number];
  /**
   * Blöcke mit Wohnungen, deren Teilung samt Ersatzteilungen (Teilung.alt …) keinen Feldsatz ohne rote Ampel hat (Feld außerhalb der
   * gemessenen Spannen, verletzte Eckregeln, Laubengang-Messung) oder keine Felder – Vorhersage „Block ohne Grundriss“ der Engine
   */
  atRisk: number;
}

export interface NoiseAlternative {
  kind: 'laubengang';
  rule: 'UMW-L12';
  /** Gebäude mit Laubengang an der Lärmseite (nicht übernommen, solange `selected` false ist) */
  building: Building;
  /** Werte des Umweltdienstes je Block der Alternative (für die Grundrisse; nicht am Gebäude gespeichert) */
  serviceNoise: (SideNoiseMap | undefined)[];
  /**
   * je Block der Alternative der Block des übergebenen Gebäudes, dessen Umweltwerte gelten (`reversed`: umgekehrter Lauf, Seiten
   * tauschen), oder null – der Server trägt die Umweltwerte danach ein, wenn die Alternative gewählt ist (andere Abschnitte)
   */
  sourceBlocks: ({ i: number; reversed: boolean } | null)[];
  base: NoiseVariantMetrics;
  alt: NoiseVariantMetrics;
  /** Gebäudetiefe für den Laubengang verringert (m), 0 = Baukörper unverändert */
  depthReducedM: number;
  /** automatisch gewählt (siehe Kopf) */
  selected: boolean;
  /**
   * zum Übernehmen angeboten: nur, wenn die Fassung den Wohnungsmix hält (±10 % bzw. nicht schlechter als die Spänner-Fassung,
   * Nutzervorgabe) – sonst bleibt sie eine Bewertung ohne Übernehmen (Prüfung 16.11.2026: Leipziger 1 mit 23,9 Prozentpunkten)
   */
  adoptable: boolean;
  summary_de: string;
}

const MIX_TOL = 10;
const NIA_MIN = 0.97;

function metricsOf(b: Building): NoiseVariantMetrics {
  const det = b.detailing as DetailedDetailing;
  const blocks = det.blocks ?? [];
  let units = 0;
  let loudOnly = 0;
  let loudBedrooms = 0;
  let gal = 0;
  let galLoud = 0;
  let atRisk = 0;
  for (const bl of blocks) {
    const floors = bl.floorFunctionIds.filter((f) => f === 'apartments').length;
    if (floors > 0) {
      let ok = false;
      for (let t: Teilung | undefined = bl.teilung; t && !ok; t = t.alt) ok = t.fields.length > 0 && t.fields.every((f) => !f.fit || f.fit.ok);
      if (!ok) atRisk++;
    }
    const t = bl.teilung?.fields.length ? bl.teilung : bl.teilung?.alt;
    units += (t?.fields.length ?? 0) * floors;
    const n = bl.teilung?.noise ?? bl.teilung?.alt?.noise;
    if (n) {
      loudOnly += n.loudOnly;
      loudBedrooms += n.loudBedrooms;
    }
    if (isLaubengangId(bl.typologyId)) {
      gal++;
      if (n?.stage === 'core') galLoud++;
    }
  }
  const nia = (det.meshDatas ?? []).filter((m) => m.properties.type === 'apartment').reduce((s, m) => s + m.properties.netInternalArea, 0);
  return { units, nia: Math.round(nia), mixDeviationPp: Math.round(mixDeviation(blocks, targetShares(b.targets?.targetUnitDistribution)) * 10) / 10, loudOnly, loudBedrooms, galleryAtLoud: [galLoud, gal], atRisk };
}

/**
 * Auswahl der Laubengang-Fassung (siehe Kopf): automatisch nur, wenn der Baukörper bleibt (`reducedM` 0), die Lärmregel besser erfüllt
 * ist (weniger Schlafräume ohne Fenster zur ruhigen Seite, bei Gleichstand weniger Wohnungen nur an der lauten Seite), der Mix hält
 * (±10 % bzw. nicht schlechter als die Spänner-Fassung) und mindestens 97 % der Wohnfläche bleiben; sonst Vorschlag mit Grund.
 */
export function chooseNoiseAlternative(mb: NoiseVariantMetrics, ma: NoiseVariantMetrics, reducedM: number): { selected: boolean; adoptable: boolean; why: string } {
  const better = ma.loudBedrooms < mb.loudBedrooms || (ma.loudBedrooms === mb.loudBedrooms && ma.loudOnly < mb.loudOnly);
  const mixOk = ma.mixDeviationPp <= Math.max(MIX_TOL, mb.mixDeviationPp) + 1e-9;
  const areaOk = ma.nia >= NIA_MIN * mb.nia;
  // Nutzervorgabe „kein Block ohne Plan“: nicht mehr Blöcke ohne planbaren Feldsatz als die Spänner-Fassung (Vorhersage der Engine; ob
  // der Generator jeden Block plant, zeigt erst die Grundrissberechnung – dort greift die Rückfallkette der Teilung)
  const planOk = ma.atRisk <= mb.atRisk;
  const selected = reducedM < 1e-6 && better && mixOk && areaOk && planOk;
  const why = selected
    ? 'gewählt: erfüllt die Lärmregel besser und hält Mix und Fläche'
    : reducedM > 1e-6
      ? `Vorschlag: die Laubengang-Fassung braucht ${reducedM.toFixed(1).replace('.', ',')} m weniger Gebäudetiefe (Laubengang bis 12 m) – Baukörper und Fläche ändern sich`
      : !better
        ? 'Vorschlag: die Laubengang-Fassung verbessert die Lärmregel nicht'
        : !mixOk
          ? 'Vorschlag: die Laubengang-Fassung verlässt den Wohnungsmix (±10 %)'
          : !areaOk
            ? 'Vorschlag: die Laubengang-Fassung hat weniger als 97 % der Wohnfläche'
            : `Vorschlag: in der Laubengang-Fassung haben ${ma.atRisk} Block/Blöcke keinen planbaren Feldsatz (Spänner: ${mb.atRisk})`;
  return { selected, adoptable: mixOk, why };
}

/** wirksame Lärmwerte je Block (eigene Angabe vor Umweltdienst) */
function effectiveNoise(blocks: readonly Block[], req: RegenerateBuildingRequest): (SideNoiseMap | undefined)[] {
  return blocks.map((bl, i) => mergeSideNoise(bl.sideNoise, req.environment?.blocks?.find((e) => e.blockIndex === i)?.sideNoise));
}

/** Seiten des Umrisses mit sehr hohem Lärm (Abschnitt mit paralleler Mittellinie höchstens eine halbe Tiefe entfernt) */
function veryHighSides(fp: PolylineFootprint, blocks: readonly Block[], noise: readonly (SideNoiseMap | undefined)[]): boolean[] {
  const pts = fp.points.map((p) => ({ x: p.x, y: p.y }));
  const sides = Math.max(0, pts.length - 1);
  const out = Array.from({ length: sides }, () => false);
  blocks.forEach((bl, i) => {
    if (!blockNoisePlan(noise[i])?.veryHigh) return;
    // Mittellinien der Blöcke sind gebäude-lokal, der Umriss ebenso (Lage der Transformation, siehe relayoutBuilding)
    for (let j = 0; j + 1 < bl.centerline.length; j++) {
      const a = bl.centerline[j]!;
      const b = bl.centerline[j + 1]!;
      if (dist(a, b) < 1e-6) continue;
      const d = norm(sub(b, a));
      const m: V = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      let best = -1;
      let bd = Infinity;
      for (let k = 0; k < sides; k++) {
        const p = pts[k]!;
        const q = pts[k + 1]!;
        const e = norm(sub(q, p));
        if (Math.abs(dot(d, e)) < 0.9) continue;
        const lq = dist(p, q);
        const u = Math.max(0, Math.min(lq, dot(sub(m, p), e)));
        const dd = dist(m, { x: p.x + e.x * u, y: p.y + e.y * u });
        if (dd < bd) {
          bd = dd;
          best = k;
        }
      }
      if (best >= 0 && bd <= Math.max(fp.width, 8)) out[best] = true;
    }
  });
  return out;
}

/** Seite des Umrisses, an der ein Stück der Mittellinie liegt (parallel, nächste; −1: keine), wie veryHighSides */
function sideOfSegment(pts: readonly V[], a: V, b: V, maxDist: number): number {
  const d = norm(sub(b, a));
  const m: V = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  let best = -1;
  let bd = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const p = pts[k]!;
    const q = pts[k + 1]!;
    if (dist(p, q) < 1e-6) continue;
    const e = norm(sub(q, p));
    if (Math.abs(dot(d, e)) < 0.9) continue;
    const u = Math.max(0, Math.min(dist(p, q), dot(sub(m, p), e)));
    const dd = dist(m, { x: p.x + e.x * u, y: p.y + e.y * u });
    if (dd < bd) {
      bd = dd;
      best = k;
    }
  }
  return bd <= maxDist ? best : -1;
}

/**
 * Galerieseite je Umrissseite für „Galerie an der Lärmseite“ (Regel LG-1, UMW-L12): je Seite die laute Seite der geraden
 * Laubengang-Abschnitte mit Lärmlage (true = Hof, false = Straße); null, wenn dort keiner liegt oder sie sich widersprechen.
 */
export function noisyGallerySides(fp: PolylineFootprint, blocks: readonly Block[], noise: readonly (SideNoiseMap | undefined)[]): (boolean | null)[] {
  const pts = fp.points.map((p) => ({ x: p.x, y: p.y }));
  const sides = Math.max(0, pts.length - 1);
  const out: (boolean | null | undefined)[] = new Array(sides).fill(undefined);
  const ts = Math.sign(signedArea(pts)) || 1;
  blocks.forEach((bl, i) => {
    if (!isLaubengangId(bl.typologyId) || bl.centerline.length !== 2) return;
    const plan = blockNoisePlan(noise[i]);
    if (!plan) return;
    const a = bl.centerline[0]!;
    const b = bl.centerline[1]!;
    if (dist(a, b) < 1e-6) return;
    const k = sideOfSegment(pts, a, b, Math.max(fp.width, 8));
    if (k < 0) return;
    const d = norm(sub(b, a));
    const e = norm(sub(pts[k + 1]!, pts[k]!));
    // Hofnormale der Seite (Innenseite der Drehung, wie assignGalleries) und laute Seite des Blocks
    const nc = { x: -e.y * ts, y: e.x * ts };
    const nl = plan.loud === 'left' ? { x: -d.y, y: d.x } : { x: d.y, y: -d.x };
    const court = dot(nc, nl) > 0;
    out[k] = out[k] === undefined ? court : out[k] === court ? court : null;
  });
  return out.map((x) => x ?? null);
}

/**
 * Laubengang-Alternative für ein Gebäude mit sehr hohem Lärm an einer Seite, oder null (kein sehr hoher Lärm, kein Polylinien-Umriss,
 * Laubengang an allen betroffenen Seiten schon gewählt oder vom Nutzer abgeschaltet, keine Teilung möglich). `regen`: regenerateBuilding
 * (ohne eigene Alternative), `base`: das Ergebnis der Spänner-Fassung.
 */
export function laubengangNoiseAlternative(
  req: RegenerateBuildingRequest,
  base: Building,
  regen: (r: RegenerateBuildingRequest) => { plotraObjects: unknown[]; success: boolean },
): NoiseAlternative | null {
  const src = req.building;
  const fp0 = (req.options?.editedFootprint ?? src.footprint) as PolylineFootprint;
  if (!fp0 || fp0.type !== 'polyline' || src.detailing?.type !== 'detailed') return null;
  const blocks = (src.detailing as DetailedDetailing).blocks ?? [];
  if (!blocks.length) return null;
  const noise = effectiveNoise(blocks, req);
  if (!noise.some((n) => blockNoisePlan(n)?.veryHigh)) return null;
  const sides = veryHighSides(fp0, blocks, noise);
  const own = fp0.laubengang ?? [];
  const lg = sides.map((v, k) => (own[k] === false ? false : v || own[k] === true ? true : own[k] ?? null));
  // schon Laubengang an allen sehr lauten Seiten (oder dort abgeschaltet): keine Alternative
  if (!sides.some((v, k) => v && own[k] !== true && own[k] !== false)) return null;
  const depth = (w: number): number => Math.min(w, LG_W[1]);
  const width = depth(fp0.width > 0 ? fp0.width : 13);
  const widths = fp0.widths?.map((w, k) => (lg[k] ? depth(w) : w));
  const reduced = Math.max(0, (fp0.width > 0 ? fp0.width : 13) - width, ...(fp0.widths ?? []).map((w, k) => (lg[k] ? w - depth(w) : 0)));
  const editedFootprint: PolylineFootprint = { ...fp0, width, ...(widths ? { widths } : {}), laubengang: lg };
  // Werte des Umweltdienstes und eigene Angaben gehen als Umweltwerte mit (die neuen Abschnitte haben andere Grenzen; eigene Angaben
  // bleiben am Gebäude der Spänner-Fassung)
  const bare: Building = { ...src, detailing: { ...(src.detailing as DetailedDetailing), blocks: blocks.map((bl) => { const { sideNoise: _s, ...rest } = bl; void _s; return rest as Block; }) } };
  const altReq: RegenerateBuildingRequest = {
    ...req,
    building: bare,
    options: { ...(req.options ?? {}), editedFootprint, changedParameter: 'width', ...(req.options?.targetUnitDistribution ? {} : src.targets?.targetUnitDistribution ? { targetUnitDistribution: src.targets.targetUnitDistribution } : {}) },
    environment: { blocks: noise.map((n, i) => ({ blockIndex: i, ...(n ? { sideNoise: n } : {}) })) },
  };
  const res = regen(altReq);
  let altB = res.success ? (res.plotraObjects.find((o) => (o as { type?: string }).type === 'building') as Building | undefined) : undefined;
  if (!altB || altB.detailing.type !== 'detailed') return null;
  let altBlocks = (altB.detailing as DetailedDetailing).blocks;
  if (!altBlocks.some((bl) => isLaubengangId(bl.typologyId))) return null;
  const bareBlocks = blocks.map((b) => ({ ...b, sideNoise: undefined }) as Block);
  const serviceOf = (bls: readonly Block[]) => bls.map((bl) => carryNoise(bareBlocks, noise, bl.centerline).serviceNoise);
  let serviceNoise = serviceOf(altBlocks);
  // Galerie an die Lärmseite (Prüfung 16.11.2026): außerhalb des geschlossenen Blockrands wählt die Segmentierung die Galerieseite nach
  // der Lage (Riegel: Hofseite) – gerade Laubengang-Abschnitte mit Lärmlage, deren Galerie an der ruhigen Seite liegt, wechseln die
  // Seite (gleiche Abschnitte, Lärmwerte je neuem Abschnitt)
  // (Laubengang: die Felder stehen mitunter erst in der Ersatzteilung hinter der freien Suche, wie metricsOf)
  const stageOf = (bl: Block) => (bl.teilung?.noise ?? bl.teilung?.alt?.noise)?.stage;
  const wrongSide = altBlocks.map((bl, i) => isLaubengangId(bl.typologyId) && bl.centerline.length === 2 && !!blockNoisePlan(serviceNoise[i]) && !!stageOf(bl) && stageOf(bl) !== 'core');
  // Laubengang-Lauf unter 11 m mit einer Tiefe (segmentation.ts segmentRunUniform): Ecken sind Stöße bzw. Laubengang-Eckabschnitte,
  // die Galerieseite je Seite bindet die Segmentierung (Regel LG-2/LG-7a). Drehen je Abschnitt ließe die Eckarme am Hof (Dok. 56
  // §1.1) – statt dessen Galerieseite je Umrissseite vorgeben und neu segmentieren (Regel LG-1: eine Galerieseite je Schenkel)
  // (ohne Drehung – gerader Riegel – gibt es weder Stoß noch Eckarm: dort bleibt das Drehen je Abschnitt)
  const turns = Math.abs(signedArea(fp0.points.map((p) => ({ x: p.x, y: p.y })))) > 1e-6;
  const lgRun = turns && width >= LG_W[0] - 1e-6 && width < THROUGH_MIN_DEPTH - 1e-6 && !(widths ?? []).some((w) => Math.abs(w - width) > 1e-6) && lg.every((v) => v !== false);
  /** Galerie nicht an die Lärmseite gelegt, weil keine Belegung nach Regel LG-1/LG-2 zulässig ist */
  let galleryKept = false;
  if (wrongSide.some(Boolean) && lgRun) {
    const galleryCourt = noisyGallerySides(altB.footprint as PolylineFootprint, altBlocks, serviceNoise);
    const res2 = galleryCourt.some((x) => x !== null) ? regen({ ...altReq, options: { ...altReq.options, galleryCourt } }) : null;
    const b2 = res2?.success ? (res2.plotraObjects.find((o) => (o as { type?: string }).type === 'building') as Building | undefined) : undefined;
    const bl2 = b2?.detailing.type === 'detailed' ? (b2.detailing as DetailedDetailing).blocks : null;
    const lgBlocks = (bls: readonly Block[]) => bls.map((bl) => ({ centerline: bl.centerline, laubengang: isLaubengangId(bl.typologyId), ...(bl.teilung ? { teilung: bl.teilung } : {}) }));
    if (b2 && bl2 && bl2.some((bl) => isLaubengangId(bl.typologyId)) && galleryLegConflicts(lgBlocks(bl2)).length === 0) {
      altB = b2;
      altBlocks = bl2;
      serviceNoise = serviceOf(altBlocks);
    } else galleryKept = true;
  } else if (wrongSide.some(Boolean)) {
    const flippedB: Building = { ...altB, detailing: { ...(altB.detailing as DetailedDetailing), blocks: altBlocks.map((bl, i) => (wrongSide[i] ? { ...bl, isFlipped: !bl.isFlipped } : bl)) } };
    const res2 = regen({
      ...req,
      building: flippedB,
      options: { targetUnitDistribution: altReq.options?.targetUnitDistribution ?? src.targets?.targetUnitDistribution },
      environment: { blocks: serviceNoise.map((n, i) => ({ blockIndex: i, ...(n ? { sideNoise: n } : {}) })) },
    });
    const b2 = res2.success ? (res2.plotraObjects.find((o) => (o as { type?: string }).type === 'building') as Building | undefined) : undefined;
    const bl2 = b2?.detailing.type === 'detailed' ? (b2.detailing as DetailedDetailing).blocks : null;
    if (b2 && bl2 && bl2.length === altBlocks.length) {
      altB = b2;
      altBlocks = bl2;
    }
  }
  const sourceBlocks = altBlocks.map((bl) => {
    const h = noiseSourceBlock(bareBlocks, noise, bl.centerline);
    return h ? { i: h.i, reversed: h.reversed } : null;
  });
  const mb = metricsOf(base);
  const ma = metricsOf(altB);
  const { selected, adoptable, why } = chooseNoiseAlternative(mb, ma, reduced);
  const f = (m: NoiseVariantMetrics) => `${m.units} Wohnungen, ${m.nia} m² Wohnfläche, Mixabweichung ${m.mixDeviationPp.toFixed(1).replace('.', ',')} %-Punkte, ${m.loudOnly} Wohnung(en) je Geschoss nur an der lauten Seite, etwa ${m.loudBedrooms} Schlafräume je Geschoss ohne Fenster zur ruhigen Seite${m.atRisk ? `, ${m.atRisk} Block/Blöcke ohne planbaren Feldsatz (Vorhersage)` : ''}`;
  return {
    kind: 'laubengang',
    rule: 'UMW-L12',
    building: altB,
    serviceNoise,
    sourceBlocks,
    base: mb,
    alt: ma,
    depthReducedM: Math.round(reduced * 100) / 100,
    selected,
    adoptable,
    summary_de: `Regel UMW-L12, sehr hoher Lärm (Lnight ≥ 60 dB(A) bzw. La ≥ 76 dB(A)): Laubengang an der Lärmseite geprüft – ${why}. Spänner: ${f(mb)}. Laubengang: ${f(ma)}. Galerie an der lauten Seite in ${ma.galleryAtLoud[0]} von ${ma.galleryAtLoud[1]} Laubengang-Abschnitten, Freisitze dann zum Hof (UMW-L11); ${lgRun ? `eine Galerieseite je Schenkel, auch in den Laubengang-Ecken (Regel LG-1)${galleryKept ? ' – die Galerie bleibt an der Seite der Segmentierung, weil keine Belegung mit der Galerie an der Lärmseite die Stoßregel LG-2 erfüllt' : ''}` : 'die Ecken bleiben Spänner-Eckmodule'}. Die Kennzahlen stammen aus der Teilung – ob jeder Block der Laubengang-Fassung einen Grundriss bekommt, zeigt erst die Grundrissberechnung nach der Übernahme.${adoptable || selected ? '' : ' Nicht zum Übernehmen angeboten: die Fassung verlässt den Wohnungsmix (±10 %).'}`,
  };
}
