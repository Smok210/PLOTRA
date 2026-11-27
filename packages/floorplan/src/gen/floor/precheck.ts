/**
 * S2 – Vorprüfung (architektur-generator §4.3): unsolvable inputs are explained, never silently dropped.
 *
 * fatal : Hochhaus (FFB oben > law.hochhausAbove), D-11 (Σ min WoFlV > 0,95 · NUF), keine Typologie passt
 * warn  : Förderdeckel je Typologie überschritten (+ suggestedTypologies), N1-Näherung, Tiefe > 14 m ohne Mittelzone,
 *         lichte Höhe unter law.clearHeight
 * info  : Gebäudeklasse, Aufzugspflicht, Tiefe > 18 m (A-14), Hochhaus-Nähe
 */
import type { Arm, Finding, GenInput, HochhausAssessment, M2, PlateContext, PrecheckResult, ProfileView, Typology } from '@/model';
import { cmpStr, fmtM, fmtM2, fmtNum, mm, resolveProjectOptions, roundScore, toM } from '@/core';
import { areaMm2, polygonArea } from '@/geom';
import { buildCoreBaustein, liftPlannedFor, liftRequiredFor, topFloorFFL } from './coreBaustein';
import { floorFinding } from './findings';
import { assessHochhaus, ROUTE_A_FORMS, ROUTE_LABEL_DE, tierLabel, tierLowerLimit } from './hochhaus';
import { fixedJointCore, typologyRestriction } from './plate';
import { capFor, mixMeanMin, mixMeanTarget, mixShares, unitBand, roomsOf, minUnitWidth } from './util';

/** Default WoFlV / axis-area ratios per typology (architektur-generator §4.5, §4.20: 143 m² axis ≈ 115 m² WoFlV). */
export const PRECHECK_KNET: Readonly<Record<Typology, number>> = {
  Einspaenner: 0.8, Zweispaenner: 0.8, Dreispaenner: 0.8, Vierspaenner: 0.78, Punkthaus: 0.78, Laubengang: 0.82, Mittelgang: 0.78,
};

/** Max. unit width along the bar used for core-count estimates (Zweispänner) [ANNAHME BKG-H]. */
export const MAX_UNIT_WIDTH_MM = 14_000;

/**
 * RFC 022 T1 (Nutzer 04.11.2026: „Gesamt-BGF messen → Anzahl Kerne → Eingänge je Kern → mit Wohnungsgrößen abgleichen“):
 * a skeleton whose estimated mean unit (WoFlV) lies more than VORBEMESSUNG_TOL above the office target of the largest
 * type (5 Zi: 125 m², `score/deviations.ts` UNIT_DEVIATION_M2) is not enumerated – the units would only grow larger
 * rooms, not more of them (G9 Dreispänner: 3 × ≈ 190 m²). [ANNAHME BKG-H]
 */
export const VORBEMESSUNG_MAX_UNIT_M2 = 125;
export const VORBEMESSUNG_TOL = 0.25;

type Gk = PrecheckResult['gk'];

function gkOf(P: ProfileView, ffl: number): Gk {
  const hh = mm(P.get('law.hochhausAbove'));
  if (ffl > hh) return 'Hochhaus';
  const gk = P.tryGet('law.gk') as Record<string, { maxHeight?: number }> | undefined;
  const h3 = mm(gk?.['GK3']?.maxHeight ?? 7);
  const h4 = mm(gk?.['GK4']?.maxHeight ?? 13);
  // Mehrfamilienhaus (> 2 Wohnungen) ⇒ nie GK 1/2
  if (ffl <= h3) return 'GK3';
  if (ffl <= h4) return 'GK4';
  return 'GK5';
}

export interface TypologyEstimate {
  typology: Typology;
  armId: string;
  cores: number;
  unitsPerFloor: number;
  meanUnitWoFlV: M2;
  capsExceeded: boolean;
}

/** Usable arm area (m²) after subtracting cores (and the gallery for Laubengang). */
function armUnitArea(arm: Arm, typology: Typology, cores: number, coreArea: number, galleryMm: number): number {
  let a = areaMm2(arm.rect) - cores * coreArea;
  if (typology === 'Laubengang') a -= arm.length * galleryMm;
  return Math.max(0, a) / 1e6;
}

/** Number of cores a typology needs at least on an arm (unit width ≤ MAX_UNIT_WIDTH, 35-m-Rettungsweg grob). */
export function minCores(arm: Arm, typology: Typology, coreW: number): number {
  switch (typology) {
    case 'Zweispaenner':
      return Math.max(1, Math.ceil(arm.length / (2 * MAX_UNIT_WIDTH_MM + coreW)));
    case 'Dreispaenner':
      return Math.max(1, Math.ceil(arm.length / (2 * MAX_UNIT_WIDTH_MM + 3 * coreW)));
    case 'Vierspaenner':
      return Math.max(1, Math.ceil(arm.length / (2 * MAX_UNIT_WIDTH_MM + 2 * coreW)));
    case 'Laubengang':
      // one core per 2 · 30 m of gallery (35-m-Rettungsweg minus unit depth)
      return Math.max(1, Math.ceil(arm.length / 60_000));
    default:
      return 1;
  }
}

/** Units served by `cores` cores of a typology on an arm (Laubengang: by mean unit width). */
export function unitsFor(arm: Arm, typology: Typology, cores: number, meanTargetM2: number, gallery: number): number {
  switch (typology) {
    case 'Zweispaenner':
      return 2 * cores;
    case 'Dreispaenner':
      return 3 * cores;
    case 'Laubengang': {
      const depth = arm.depth - gallery;
      const w = Math.max(4500, (meanTargetM2 / PRECHECK_KNET.Laubengang) * 1e6 / Math.max(1, depth));
      return Math.max(1, Math.round(arm.length / w));
    }
    default:
      return 4 * cores;
  }
}

/** Text zu LBO-HOCHHAUS: Stufe, Weg und warum (noch) kein Grundriss entsteht. */
function hochhausMessage(P: ProfileView, ffl: number, hh: number, hoch: HochhausAssessment | null, mittelgang = false): string {
  const head = `Fußboden des obersten Geschosses ${fmtM(ffl)} über Gelände > ${fmtM(hh)}: Hochhaus`;
  if (!hoch) return `${head} – Hochhausrichtlinie im Landesprofil fehlt, außerhalb des Anwendungsbereichs.`;
  const law = P.get('law.hochhaus');
  const stufe = `Stufe ${tierLabel(hoch.tier, law)}`;
  if (hoch.tier === 'ueber60') return `${head}, ${stufe}. Über 60 m plant PLOTRA noch keine Grundrisse (zwei Sicherheitstreppenräume nötig, Nr. 4.2.2).`;
  if (!hoch.route) return `${head}, ${stufe}. Kein zulässiger Brandschutzweg.`;
  const req = hoch.requested !== 'auto' && hoch.requested !== hoch.route
    ? ` Gewünscht war „${ROUTE_LABEL_DE[hoch.requested]}“; das ist hier nicht zulässig.` : '';
  const weg = `Brandschutzweg „${ROUTE_LABEL_DE[hoch.route]}“.${req}`;
  if (hoch.built && hoch.route === 'A') {
    return `${head}, ${stufe}, ${weg} Geplant mit ${mittelgang ? 'Kern K1-M im Mittelgang: offener Gang als Nische an der Fassade, Sicherheitstreppenraum und Feuerwehraufzug am Gang, Durchgang vom Mittelgang zum Gang' : 'Kern K1-G am Laubengang: Sicherheitstreppenraum und Feuerwehraufzug am offenen Gang'}, zweiter Aufzug mit Vorraum, ohne Druckbelüftung; Wohnungen als Brandzellen mit 1 m Brüstung je Geschoss.`;
  }
  if (hoch.built) {
    return `${head}, ${stufe}, ${weg} Geplant mit Hochhauskern (Sicherheitstreppenraum mit Vorraum, Feuerwehraufzug, zweiter Aufzug) am notwendigen Flur; Erschließung Mittelgang.`;
  }
  if (hoch.preview) {
    return `${head}, ${stufe}, ${weg} Vorschau: geplant mit dem Kern eines Gebäudes unter der Grenze – Sicherheitstreppenraum, Feuerwehraufzug und notwendiger Flur fehlen noch.`;
  }
  return `${head}, ${stufe}, ${weg} Hochhausgrundrisse plant PLOTRA noch nicht: es fehlen Kerne mit Sicherheitstreppenraum, Feuerwehraufzug, zweitem Aufzug und notwendigem Flur.`;
}

/** HH-W-RESERVE (Dok. 78 § 6.1): bis ein Geschoss über einer Stufengrenze spart ein Geschoss weniger die Stufe. */
function hochhausReserveFindings(P: ProfileView, ffl: number, hh: number, hoch: HochhausAssessment, storeyHeight: number): Finding[] {
  const law = P.get('law.hochhaus');
  const lower = tierLowerLimit(hoch.tier, hh, law);
  const over = ffl - mm(lower);
  if (over > storeyHeight) return [];
  const what = lower === hh ? 'entfällt die Einstufung als Hochhaus' : `gilt die Stufe bis ${fmtNum(lower, 0)} m`;
  return [
    floorFinding(P, 'HH-W-RESERVE', {
      status: 'fail',
      message_de: `Oberster Fußboden ${fmtM(ffl)} liegt nur ${fmtM(over)} über der Grenze ${fmtM(mm(lower))}: mit einem Geschoss weniger ${what}.`,
      measured: toM(ffl),
      required: lower,
      unit: 'm',
      idSuffix: 'precheck',
    }),
  ];
}

/** S2: precheck. */
export function precheck(plate: PlateContext, input: GenInput, P: ProfileView): PrecheckResult {
  const fatal: Finding[] = [];
  const warnings: Finding[] = [...plate.warnings.filter((f) => f.severity !== 'info')];
  const info: Finding[] = [...plate.warnings.filter((f) => f.severity === 'info')];
  const b = input.building;
  const ffl = topFloorFFL(b);

  // --- GK, Hochhaus, Aufzug -----------------------------------------------------------------------------------------
  const gk = gkOf(P, ffl);
  const hh = mm(P.get('law.hochhausAbove'));
  const opts = resolveProjectOptions(input.options);
  // Dok. 81 Phase E: Weg A baut der Generator am Laubengang (Kern K1-G); Voreinstellung dort A, sonst B
  const restr = typologyRestriction(input);
  // (die Galerieseite der Teilung – Fassadenmarke 'gallery' – lässt nur den Laubengang zu, typologiesForDepth)
  const galleryTagged = (input.facadeTags ?? []).some((f) => f.tags.includes('gallery'));
  // Mittelgang (Dok. 81 §11): die Teilung der Engine ist ein Mittelgang – Kern K1-M mit offenem Gang an der Nordfassade
  // (nur mit Teilung der Engine, die den Kern K1-M reserviert: hochhausRoute 'A'; reicht der Stichflur durch den Durchgang nicht,
  // reserviert sie K2-F2 = 'B'; ältere Teilungen ohne Angabe und die freie Suche bleiben bei Weg B)
  const mgA = input.anchoredDivision?.access === 'Mittelgang' && input.anchoredDivision.hochhausRoute === 'A';
  // Weg C (Dok. 81 Phase G, §18): die Teilung der Engine reserviert zwei Treppenräume im Mittelgang bzw. an der Galerie des Laubengangs
  // (hochhausRoute 'C', zwei feste Kerne) – dann nicht Weg A, auch wenn die Galerie ihn trüge
  // Dok. 81 §21–22: auch das Punkthaus (Flurring, access 'Flur'): ein Kern K3-S mit Scherentreppenhaus (oder K3-F + K3-T)
  const formsC = (input.anchoredDivision?.access === 'Mittelgang' || input.anchoredDivision?.access === 'Flur' || (!input.anchoredDivision?.access && galleryTagged)) && input.anchoredDivision?.hochhausRoute === 'C'
    && ((input.fixedCores?.length ?? 0) === 2 || (input.anchoredDivision?.access === 'Flur' && (input.fixedCores?.length ?? 0) === 1)
      // Dok. 81 §24: Laubengang mit drei Kernen (K3-GT, K1-G, K3-GT)
      || (input.anchoredDivision?.access !== 'Mittelgang' && input.anchoredDivision?.access !== 'Flur' && (input.fixedCores?.length ?? 0) === 3));
  const formsA = !formsC && (galleryTagged || mgA || (!!restr?.length && restr.every((t) => ROUTE_A_FORMS.includes(t))));
  const hoch = gk === 'Hochhaus' ? assessHochhaus(P, ffl, opts.fireRoute ?? 'auto', opts.highRisePreview === true, formsA, formsC) : null;
  if (hoch) hoch.storeyHeight = input.building.storeyHeight;
  if (gk === 'Hochhaus') {
    const blocking = !hoch || hoch.tier === 'ueber60' || !hoch.route || (!hoch.built && !hoch.preview);
    (blocking ? fatal : hoch?.built ? info : warnings).push(
      floorFinding(P, 'LBO-HOCHHAUS', {
        status: 'fail',
        message_de: hochhausMessage(P, ffl, hh, hoch, !galleryTagged && (mgA || !!restr?.includes('Mittelgang'))),
        measured: toM(ffl),
        required: toM(hh),
        unit: 'm',
        idSuffix: 'precheck',
      }),
    );
    if (hoch) info.push(...hochhausReserveFindings(P, ffl, hh, hoch, b.storeyHeight));
  } else {
    if (ffl > hh - 1000) {
      info.push(
        floorFinding(P, 'LBO-HOCHHAUS', {
          status: 'pass',
          message_de: `FFB oben ${fmtM(ffl)} liegt nahe der Hochhausgrenze ${fmtM(hh)} (eigene Marge 1 m).`,
          measured: toM(ffl),
          required: toM(hh),
          unit: 'm',
          idSuffix: 'margin',
        }),
      );
    }
    info.push(
      floorFinding(P, 'LBO-GK', {
        status: 'pass',
        message_de: `Gebäudeklasse ${gk.replace('GK', '')} (FFB oben ${fmtM(ffl)}).`,
        measured: toM(ffl),
        unit: 'm',
        idSuffix: 'precheck',
      }),
    );
  }
  const liftRequired = liftRequiredFor(P, b);
  if (liftRequired) {
    info.push(
      floorFinding(P, 'LBO-AUFZUG', {
        status: 'pass',
        message_de: `FFB oben ${fmtM(ffl)} > ${fmtM(mm(P.get('law.elevator.requiredAbove')))}: Aufzug mit Krankentragenmaß wird in jedem Kern vorgesehen.`,
        measured: toM(ffl),
        required: P.get('law.elevator.requiredAbove'),
        unit: 'm',
        idSuffix: 'precheck',
      }),
    );
  }
  // RFC 017 (E3): office option „Aufzug ab n Geschossen“ – a lift in every core without Aufzugspflicht
  const liftFrom = opts.liftFromStoreys;
  const liftPlanned = liftPlannedFor(P, b, liftFrom);
  if (liftPlanned && !liftRequired) {
    info.push(
      floorFinding(P, 'BUERO-AUFZUG', {
        status: 'pass',
        message_de: `Aufzug nach Büroregel „ab ${liftFrom} Geschossen“ (${b.storeys} Geschosse); gesetzlich erst bei FFB oben > ${fmtM(mm(P.get('law.elevator.requiredAbove')))} (hier ${fmtM(ffl)}).`,
        measured: b.storeys,
        required: liftFrom ?? undefined,
        idSuffix: 'precheck',
      }),
    );
  }

  // --- lichte Höhe ----------------------------------------------------------------------------------------------------
  const ch = P.tryGet('law.clearHeight');
  if (ch) {
    const clear = b.storeyHeight - b.slabThickness;
    if (clear < mm(ch.height)) {
      warnings.push(
        floorFinding(P, 'LBO-LICHTE-HOEHE', {
          status: 'fail',
          message_de: `Lichte Höhe ${fmtM(clear)} (Geschosshöhe − Decke) < ${fmtM(mm(ch.height))}.`,
          measured: toM(clear),
          required: ch.height,
          unit: 'm',
          idSuffix: 'precheck',
        }),
      );
    }
  }

  // --- Tiefe (A-14) -----------------------------------------------------------------------------------------------------
  for (const arm of plate.arms) {
    const d = toM(arm.depth);
    if (d > 18) {
      info.push(
        floorFinding(P, 'A-14', {
          status: 'fail',
          message_de: `Gebäudetiefe ${fmtM(arm.depth)} > 18,00 m (${arm.id}): nur mit Lichthof, Versatz oder Mittelzone sinnvoll; Grundrisse werden abgewertet.`,
          measured: d,
          required: 18,
          unit: 'm',
          elementIds: [arm.id],
          idSuffix: `${arm.id}:18`,
        }),
      );
    } else if (d > 14) {
      warnings.push(
        floorFinding(P, 'A-14', {
          status: 'fail',
          message_de: `Gebäudetiefe ${fmtM(arm.depth)} > 14,00 m ohne Mittelzone (${arm.id}): Mittelzone ist Phase 2, Raumtiefen werden abgewertet.`,
          measured: d,
          required: 14,
          unit: 'm',
          elementIds: [arm.id],
          idSuffix: `${arm.id}:14`,
        }),
      );
    }
  }

  // --- Typologie-Schätzungen und Förderdeckel ---------------------------------------------------------------------------
  const nuf = plate.nufEstimate;
  const meanTarget = mixMeanTarget(P, input.mix);
  const meanMin = mixMeanMin(P, input.mix);
  const gallery = mm(P.tryGet('design.gallery')?.width ?? 1.5);
  const allowed = typologyRestriction(input);
  const restrict = allowed ? new Set(allowed) : null;
  const shares = mixShares(input.mix);
  const caps = P.tryGet('funding.caps');
  const tol = P.tryGet('funding.bandTolerance') ?? 0.15;
  // largest cap of the mix types (a unit may become the largest type)
  const capMax = shares.reduce<number | null>((m, s) => {
    const ub = unitBand(s.type, P, input.mix);
    const c = capFor(caps, roomsOf(s.type), ub.persons);
    return c === null ? m : Math.max(m ?? 0, c);
  }, null);
  const mode = input.mode;
  const z2Core = buildCoreBaustein(liftPlanned ? 'stair2+lift' : 'stair2', P, b, mode);
  const lgCore = buildCoreBaustein('stairLaubengang', P, b, mode, liftPlanned);
  const ptCore = buildCoreBaustein('stairPunkthaus', P, b, mode, liftPlanned);
  const estimates: TypologyEstimate[] = [];
  const minW = minUnitWidth(P);
  for (const arm of plate.arms) {
    for (const t of arm.typologyCandidates) {
      if (restrict && !restrict.has(t)) continue;
      const core = t === 'Laubengang' ? lgCore : z2Core;
      const n0 = minCores(arm, t, core.w);
      for (const n of [n0, n0 + 1]) {
        const units = unitsFor(arm, t, n, meanTarget, gallery);
        // too many cores: units narrower than the minimum width
        if (t !== 'Laubengang' && (arm.length - n * core.w) / units < minW) continue;
        const area = armUnitArea(arm, t, n, core.w * core.d, gallery);
        const mean = roundScore((area * PRECHECK_KNET[t]) / units);
        const exceeded = capMax !== null && mean > capMax * (1 + tol);
        estimates.push({ typology: t, armId: arm.id, cores: n, unitsPerFloor: units, meanUnitWoFlV: Math.round(mean * 10) / 10, capsExceeded: exceeded });
        if (t === 'Laubengang') break;
      }
    }
  }
  // Eckabschnitt der Teilung (v2): beide Arme sind kurze Schenkel, die Wohnungen liegen im L um den festen Kern im Gelenk –
  // die Schätzung kommt aus den Feldern der Teilung (Wohnungen je Kern), nicht aus den Tiefen der Schenkel
  const fj = fixedJointCore(plate, input);
  if (fj && (!restrict || restrict.has(fj.typology))) {
    const c = fj.core.rect;
    const area = Math.max(0, polygonArea(plate.innerLocal) - (c.x1 - c.x0) * (c.y1 - c.y0)) / 1e6;
    const mean = roundScore((area * PRECHECK_KNET[fj.typology]) / fj.units);
    estimates.push({ typology: fj.typology, armId: (plate.arms[0] as Arm).id, cores: 1, unitsPerFloor: fj.units, meanUnitWoFlV: Math.round(mean * 10) / 10, capsExceeded: capMax !== null && mean > capMax * (1 + tol) });
  }
  if (plate.shapeClass === 'point' && (!restrict || restrict.has('Punkthaus'))) {
    const area = Math.max(0, polygonArea(plate.innerLocal) - ptCore.w * ptCore.d) / 1e6;
    const mean = roundScore((area * PRECHECK_KNET.Punkthaus) / 4);
    estimates.push({ typology: 'Punkthaus', armId: '', cores: 1, unitsPerFloor: 4, meanUnitWoFlV: Math.round(mean * 10) / 10, capsExceeded: capMax !== null && mean > capMax * (1 + tol) });
  }

  // first (minimal-core) estimate per typology decides warnings and suggestions
  const firstOf = new Map<Typology, TypologyEstimate>();
  for (const e of estimates) if (!firstOf.has(e.typology)) firstOf.set(e.typology, e);
  const fitting = [...firstOf.values()].filter((e) => !e.capsExceeded).map((e) => e.typology);
  const suggested = new Set<Typology>();
  for (const e of firstOf.values()) {
    if (!e.capsExceeded || capMax === null) continue;
    const alt = fitting.filter((t) => t !== e.typology);
    for (const t of alt) suggested.add(t);
    const capText = fmtM2(capMax, 0);
    warnings.push(
      floorFinding(P, 'FOE-FLAECHE', {
        status: 'fail',
        message_de:
          `${e.typology} mit ${e.cores} Kern${e.cores > 1 ? 'en' : ''}: ${e.unitsPerFloor} WE à ≈ ${fmtM2(e.meanUnitWoFlV, 0)} WoFlV > Förderdeckel ${capText} (+ ${fmtNum(tol * 100, 0)} %)` +
          (alt.length ? ` – ${alt.join(' oder ')} bzw. mehr Kerne prüfen.` : ' – mehr Kerne prüfen.'),
        measured: e.meanUnitWoFlV,
        required: capMax,
        unit: 'm2',
        elementIds: e.armId ? [e.armId] : [],
        idSuffix: `${e.typology}:${e.cores}`,
      }),
    );
  }

  // --- keine Typologie --------------------------------------------------------------------------------------------------
  const anyTypology = estimates.length > 0;
  // Knotenmodul (Dok. 70): Stück ohne eigenen Kern, erschlossen vom Kern jenseits der Trennwand – die Wohnungen stehen als Felder der
  // Teilung fest (Fugenwohnung, Eckwohnung im Keil), eine Typologie aus der Tiefe braucht es nicht
  const externalOnly = input.pipeline === 'v2' && !!input.anchoredDivision?.fields.length && !!input.fixedCores?.length && input.fixedCores.every((c) => c.external);
  if (!anyTypology && !externalOnly) {
    fatal.push(
      floorFinding(P, 'A-14', {
        status: 'fail',
        message_de:
          plate.arms.length === 0 && plate.shapeClass !== 'point'
            ? 'Keine Typologie passt: Die Platte enthält keinen Riegel (Länge ≥ 1,5 · Tiefe) und ist kein Punkthaus.'
            : `Keine Typologie passt zu den Tiefen ${plate.arms.map((a) => fmtM(a.depth)).join(', ')}${restrict ? ' und der Typologie-Vorgabe' : ''}.`,
        idSuffix: 'none',
      }),
    );
  }

  // --- D-11 Σ min WoFlV ≤ 0,95 · NUF ---------------------------------------------------------------------------------
  if (anyTypology) {
    // Feste Teilung (v2, Eck- und gerade Abschnitte): die Wohnungen stehen mit ihren Typen fest – Σ min WoFlV je Feld statt
    // Mix-Mittel · Anzahl (die Typologie-Schätzung kennt nur 2/3/4 WE je Kern, die Teilung hat so viele Felder wie die Engine setzt)
    const divFields = input.pipeline === 'v2' ? (input.anchoredDivision?.fields ?? []) : [];
    const fixedMin = divFields.length ? divFields.reduce((a, f) => a + unitBand(f.unitType, P, input.mix).band[0], 0) : null;
    const isFixed = (e: TypologyEstimate): boolean => fixedMin !== null && (fj ? e.armId === (plate.arms[0] as Arm).id && e.unitsPerFloor === fj.units && e.typology === fj.typology : true);
    const minSum = (e: TypologyEstimate): number => (isFixed(e) ? (fixedMin as number) : e.unitsPerFloor * meanMin);
    // Rechenbasis bei fester Teilung: die Fläche der Felder (Kern und Flur liegen schon außerhalb). Die Platten-NUF (· NUF_FACTOR)
    // rechnet Kern, Flur und Wandanteil ab und liegt damit unter der Summe der Felder – bei schiefen, rechtwinklig angenäherten
    // Eckstücken (Feld 233 m², NUF 192 m²) scheiterte D-11 sonst vor jeder Ableitung (4 WE × min. 50 m² > 0,95 · NUF).
    const fieldArea = divFields.reduce((a, f) => a + (f.rects ?? [f.rect]).reduce((b, r) => b + polygonArea(r), 0), 0) / 1e6;
    const baseOf = (e: TypologyEstimate): number => (isFixed(e) ? Math.max(nuf, fieldArea) : nuf);
    const feasible = estimates.filter((e) => minSum(e) <= 0.95 * baseOf(e));
    if (!feasible.length) {
      const e = [...estimates].sort((x, y) => x.unitsPerFloor - y.unitsPerFloor || cmpStr(x.typology, y.typology))[0] as TypologyEstimate;
      fatal.push(
        floorFinding(P, 'D-11', {
          status: 'fail',
          message_de: `Wohnungen passen nicht: ${isFixed(e) ? divFields.length : e.unitsPerFloor} WE × min. ${fmtM2(isFixed(e) ? minSum(e) / divFields.length : meanMin, 0)} = ${fmtM2(minSum(e), 0)} > 0,95 · NUF ${fmtM2(baseOf(e), 0)}.`,
          measured: Math.round(minSum(e) * 10) / 10,
          required: Math.round(0.95 * baseOf(e) * 10) / 10,
          unit: 'm2',
          idSuffix: 'precheck',
        }),
      );
    }
  }

  const sortF = (fs: Finding[]) => fs.sort((a, b) => cmpStr(a.ruleId, b.ruleId) || cmpStr(a.id, b.id));
  return {
    ok: fatal.length === 0,
    ...(hoch ? { hochhaus: hoch } : {}),
    fatal: sortF(fatal),
    warnings: sortF(warnings),
    info: sortF(info),
    suggestedTypologies: [...suggested].sort(cmpStr),
    estimates: estimates.map(({ typology, unitsPerFloor, meanUnitWoFlV, capsExceeded }) => ({ typology, unitsPerFloor, meanUnitWoFlV, capsExceeded })),
    gk,
    liftRequired,
    liftPlanned,
  };
}
