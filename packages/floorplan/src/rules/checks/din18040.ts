/**
 * Barrierefreiheit nach DIN 18040-2:2011-09 (Wohnungen) – Prüfung der barrierefrei (BF) und rollstuhlgerecht (R) geplanten
 * Wohnungen und ihrer Erschließung am fertigen Grundriss. Die Zahl der geforderten BF-Wohnungen prüft LBO-BARRIEREFREI.
 *
 * Werte aus `law.din18040` (common.din18040_2), Einführung je Land aus `law.din18040.adoption` (Landes-VV TB:
 * ausgenommene Abschnitte, „R“ meist nicht eingeführt). Was das Land nicht als Technische Baubestimmung eingeführt hat,
 * wird nicht hart geprüft, sondern als Empfehlung (BF-EMPFEHLUNG, Warnung) gemeldet. Was am Grundriss nicht messbar ist
 * (Schwellen, Bedienhöhen, Sanitärobjekte), nennt BF-NACHWEIS als offenen Nachweis.
 */
import { mm } from '@/core';
import { passageBottleneck, passageCheck } from '@/core/passage';
import type { CirculationSpace, DetailedUnit, Mode, ProfileView, Rect, RuleInput } from '@/model';
import { unitPassageQuery } from './circulation';
import type { CheckFn, RuleOutcome } from './types';
import { fm, liftPresent, sortedRooms, sortedUnits, toMeter } from './util';

const pass = (message_de: string, extra: Partial<RuleOutcome> = {}): RuleOutcome => ({ status: 'pass', message_de, ...extra });
const fail = (message_de: string, extra: Partial<RuleOutcome> = {}): RuleOutcome => ({ status: 'fail', message_de, ...extra });

type Pair = [number, number];
interface Din {
  base: {
    roomManoeuvre: Pair; corridorInUnit: number; innerDoorClearWidth: number; entryDoorClearWidth: number;
    bathManoeuvre: Pair; bathDoorNotOpeningInwards: boolean; freisitzManoeuvre: Pair;
  };
  R: { roomManoeuvre: Pair; innerDoorClearWidth: number; bathManoeuvre: Pair; freisitzManoeuvre: Pair };
  buildingAccess: { corridor: number; corridorWithPassingAreaEvery15m: number; passage: number; liftFront: Pair; downStairFromLiftMin: number };
}
/**
 * Einführung im Land (Landes-VV TB). corridorRelief5_2: HH Anl. A 4.2/3 – Flur 1,00 m genügt mit 1,20 × 1,20 m vor den Türen.
 * rAppliesTo/rApplies/rRequiredFor: „R“ gilt für die rollstuhlgerechten Wohnungen (NI, RP, SL, HB). bfValues + rOnly: BE – DIN
 * 18040-2 nur für R-Wohnungen, die BF-Wohnungen nach der BWoV (eigene Maße).
 */
interface Adoption {
  excluded?: string[]; freisitz5_6Included?: boolean; corridorRelief5_2?: { minWidth: number; turningAreaBeforeDoors?: Pair };
  rAppliesTo?: string; rApplies?: string; rRequiredFor?: string; rOnly?: boolean;
  bfValues?: Partial<Din['base']> & { freisitzManoeuvre?: Pair | null };
  /** TH Anl. A 4.2/3 ThürVVTB: Teile von „R“, die auch für BF-Wohnungen gelten (Türmaße Tab. 1 an Türen zu den Räumen nach § 53) */
  rExceptionsIncluded?: string[];
  /** BE: Maße der BWoV für die Erschließung (buildingCorridor u. a.) */
  bwov?: { buildingCorridor?: number };
}

const adoption = (P: ProfileView): Adoption => (P.tryGet('law.din18040.adoption') ?? {}) as Adoption;
/**
 * Normwerte für eine Wohnung im Modus `mode`: die BF-Werte ersetzt das Land, wo es eigene Maße vorgibt (BE: BWoV – nicht für
 * R-Wohnungen, für die DIN 18040-2 gilt); TH: R-Türbreite auch in BF-Wohnungen.
 */
const din = (P: ProfileView, mode?: Mode): Din => {
  const d = P.get('law.din18040') as unknown as Din;
  const a = adoption(P);
  const base = { ...d.base } as Record<string, unknown>;
  if (a.bfValues && !(a.rOnly && mode === 'R')) for (const [k, v] of Object.entries(a.bfValues)) if (v !== undefined && v !== null && k in base) base[k] = v;
  if (mode === 'BF' && (a.rExceptionsIncluded ?? []).some((x) => x.includes('4.3.3.2'))) base['innerDoorClearWidth'] = d.R.innerDoorClearWidth;
  return { ...d, base: base as unknown as Din['base'] };
};
/** gilt „R“ als Technische Baubestimmung – für die rollstuhlgerecht geplanten Wohnungen? */
const rIsLaw = (P: ProfileView): boolean => {
  const a = adoption(P);
  return !(a.excluded ?? []).includes('R') || !!(a.rAppliesTo || a.rApplies || a.rRequiredFor);
};
/** Teilausnahmen eines Abschnitts (NW: „4.3.1 S. 1 (units in buildings without lift)“) */
const partlyExcluded = (P: ProfileView, section: string): string[] => (adoption(P).excluded ?? []).filter((x) => x.startsWith(`${section} `));
/** Ist ein Abschnitt (oder die R-Anforderungen, `'R'`) im Land als Technische Baubestimmung eingeführt? */
function adopted(P: ProfileView, section: string): boolean {
  const a = adoption(P);
  if (section === '5.6' && a.freisitz5_6Included === false) return false;
  return !(a.excluded ?? []).some((x) => x === section || section.startsWith(`${x}.`));
}
const dinRef = (P: ProfileView, sec: string): string => `${adoption(P).bfValues ? 'BF-Maße nach Landesverordnung; ' : ''}DIN 18040-2 ${sec}${adopted(P, sec) ? '' : ', im Land nicht eingeführt'}`;

const bfUnits = (ri: RuleInput): DetailedUnit[] => sortedUnits(ri).filter((u) => u.mode !== 'standard');
const NONE = 'Keine barrierefrei geplante Wohnung im Geschoss – DIN 18040-2 hier nicht maßgebend.';
const short = (r: Rect): number => Math.min(r.x1 - r.x0, r.y1 - r.y0);
const long = (r: Rect): number => Math.max(r.x1 - r.x0, r.y1 - r.y0);
const fitsSquare = (r: Rect, side: number): boolean => short(r) >= side;
const touches = (a: Rect, b: Rect, tol = 5): boolean =>
  a.x0 <= b.x1 + tol && b.x0 <= a.x1 + tol && a.y0 <= b.y1 + tol && b.y0 <= a.y1 + tol;
const modeName = (m: Mode): string => (m === 'R' ? 'rollstuhlgerecht (R)' : 'barrierefrei');

// ---------------------------------------------------------------------------------------------------------------------
// Wohnung
// ---------------------------------------------------------------------------------------------------------------------

/** 4.3.3.2 Tab. 1, 5.3.1.1: Wohnungseingangstür lichte Breite ≥ 0,90 m */
const wohnungstuer: CheckFn = (ri, P) => {
  const units = bfUnits(ri);
  if (!units.length) return [pass(NONE)];
  return units.map((u) => {
    const min = din(P, u.mode).base.entryDoorClearWidth;
    const d = u.doors.find((x) => x.id === u.entranceDoorId) ?? u.doors.find((x) => x.kind === 'entrance');
    if (!d) return { status: 'notCheckable', message_de: `Wohnung ${u.id}: keine Wohnungseingangstür gefunden.`, elementIds: [u.id], idSuffix: u.id } satisfies RuleOutcome;
    const ok = d.clearWidth >= mm(min);
    return (ok ? pass : fail)(`Wohnung ${u.id} (${modeName(u.mode)}): Wohnungseingangstür lichte Breite ${fm(d.clearWidth / 1000)} ${ok ? '≥' : '<'} ${fm(min)} (${dinRef(P, '5.3.1.1')}, 4.3.3.2 Tab. 1).`,
      { elementIds: [u.id, d.id], measured: toMeter(d.clearWidth), required: min, unit: 'm', idSuffix: u.id });
  });
};

/** 5.3.1.2: Türen innerhalb der Wohnung (auch zum Freisitz) lichte Breite ≥ 0,80 m */
const tueren: CheckFn = (ri, P) => {
  const units = bfUnits(ri);
  if (!units.length) return [pass(NONE)];
  return units.map((u) => {
    const min = din(P, u.mode).base.innerDoorClearWidth;
    const doors = u.doors.filter((d) => d.kind !== 'entrance').sort((a, b) => (a.id < b.id ? -1 : 1));
    if (!doors.length) return pass(`Wohnung ${u.id}: keine Innentüren.`, { elementIds: [u.id], idSuffix: u.id });
    const narrow = doors.filter((d) => d.clearWidth < mm(min));
    const minW = Math.min(...doors.map((d) => d.clearWidth));
    return narrow.length
      ? fail(`Wohnung ${u.id} (${modeName(u.mode)}): ${narrow.length} von ${doors.length} Türen schmaler als ${fm(min)} licht, schmalste ${fm(minW / 1000)} (${dinRef(P, '5.3.1.2')}).`,
        { elementIds: [u.id, ...narrow.map((d) => d.id)], measured: toMeter(minW), required: min, unit: 'm', idSuffix: u.id })
      : pass(`Wohnung ${u.id} (${modeName(u.mode)}): alle ${doors.length} Türen mindestens ${fm(min)} licht, schmalste ${fm(minW / 1000)} (${dinRef(P, '5.3.1.2')}).`,
        { elementIds: [u.id], measured: toMeter(minW), required: min, unit: 'm', idSuffix: u.id });
  });
};

/** 5.5.1: Drehflügeltüren dürfen nicht in Sanitärräume schlagen */
const sanitaerTuer: CheckFn = (ri, P) => {
  const units = bfUnits(ri);
  if (!units.length) return [pass(NONE)];
  const out: RuleOutcome[] = [];
  for (const u of units) {
    if (!din(P, u.mode).base.bathDoorNotOpeningInwards) { out.push(pass(`Wohnung ${u.id}: Aufschlagrichtung der Sanitärraumtüren im Land nicht gefordert (nur Soll-Vorschrift).`, { elementIds: [u.id], idSuffix: u.id })); continue; }
    for (const room of sortedRooms(u)) {
      if (room.type !== 'BAD' && room.type !== 'WC') continue;
      const doors = u.doors.filter((d) => d.between.includes(room.id));
      const inward = doors.filter((d) => d.swing !== 'sliding' && d.swingInto === room.id);
      out.push(inward.length
        ? fail(`${room.label_de} (Wohnung ${u.id}): Drehflügeltür schlägt in den Sanitärraum – nach außen schlagen lassen oder Schiebetür (${dinRef(P, '5.5.1')}).`, { elementIds: [room.id, ...inward.map((d) => d.id)], idSuffix: room.id })
        : pass(`${room.label_de} (Wohnung ${u.id}): Tür ${doors.some((d) => d.swing === 'sliding') ? 'als Schiebetür' : 'schlägt nach außen'} (${dinRef(P, '5.5.1')}).`, { elementIds: [room.id], idSuffix: room.id }));
    }
  }
  return out.length ? out : [pass('Keine Sanitärräume in barrierefreien Wohnungen gefunden.')];
};

/** 5.2: Flure innerhalb der Wohnung nutzbare Breite ≥ 1,20 m – gemessen als freier Weg vom Eingang zu jeder Tür */
const flur: CheckFn = (ri, P) => {
  const units = bfUnits(ri);
  if (!units.length) return [pass(NONE)];
  const relief = adoption(P).corridorRelief5_2;
  const why = relief ? `, Landeserleichterung: ${fm(relief.minWidth)} genügen mit ${fm(relief.turningAreaBeforeDoors?.[0] ?? 1.2)} × ${fm(relief.turningAreaBeforeDoors?.[1] ?? 1.2)} vor den Türen – Flächen vor den Türen am Grundriss nachzuweisen` : '';
  return units.map((u) => {
    // hart geprüft wird das BF-Maß (auch in R-Wohnungen, mit BF-Stellflächen); die R-Werte meldet BF-EMPFEHLUNG
    const min = relief ? Math.min(relief.minWidth, din(P, u.mode).base.corridorInUnit) : din(P, u.mode).base.corridorInUnit;
    const q = unitPassageQuery(u, 'BF');
    if (!q) return pass(`Wohnung ${u.id}: keine Diele oder Flur – Erschließung über Räume.`, { elementIds: [u.id], idSuffix: u.id });
    const { clear: _c, ...rest } = q;
    const ok = passageCheck({ ...rest, clear: mm(min) }).ok;
    const width = passageBottleneck(rest, mm(1.5));
    return (ok ? pass : fail)(`Wohnung ${u.id} (${modeName(u.mode)}): nutzbare Flurbreite an der engsten Stelle ${fm(width / 1000)} ${ok ? '≥' : '<'} ${fm(min)} (${dinRef(P, '5.2')}${why}).`,
      { elementIds: [u.id], measured: toMeter(width), required: min, unit: 'm', idSuffix: u.id });
  });
};

/** 5.4, 5.5.2: Bewegungsfläche je Raum (1,20 × 1,20; Bad am Probenachweis, Schlafraum mit Bett nach 5.4) */
const bewegung: CheckFn = (ri, P) => {
  const units = bfUnits(ri);
  if (!units.length) return [pass(NONE)];
  const out: RuleOutcome[] = [];
  for (const u of units) {
    const d = din(P, u.mode);
    const side = mm(d.base.roomManoeuvre[0]);
    for (const room of sortedRooms(u)) {
      const base = { elementIds: [room.id], idSuffix: room.id };
      if (room.type === 'BAD') {
        const probe = u.probes.find((p) => p.roomId === room.id && p.kind === 'turningCircle');
        const [a, b] = u.mode === 'R' ? d.R.bathManoeuvre : d.base.bathManoeuvre;
        if (!probe) { out.push({ status: 'notCheckable', message_de: `${room.label_de} (Wohnung ${u.id}): kein Nachweis der Bewegungsfläche ${fm(a)} × ${fm(b)} vorhanden.`, ...base }); continue; }
        // R-Probe (1,50 m) nicht bestanden: das BF-Maß (1,20 m) ist damit nicht widerlegt – R-Wert siehe BF-EMPFEHLUNG
        if (!probe.pass && u.mode === 'R') { out.push({ status: 'notCheckable', message_de: `${room.label_de} (Wohnung ${u.id}): R-Bewegungsfläche ${fm(a)} × ${fm(b)} fehlt (BF-EMPFEHLUNG); das Maß ${fm(d.base.bathManoeuvre[0])} × ${fm(d.base.bathManoeuvre[1])} ist mit den Sanitärobjekten nachzuweisen (${dinRef(P, '5.5.2')}).`, ...base }); continue; }
        out.push((probe.pass ? pass : fail)(`${room.label_de} (Wohnung ${u.id}): freie Bewegungsfläche ${fm(a)} × ${fm(b)} ${probe.pass ? 'vorhanden' : 'fehlt'} (${dinRef(P, '5.5.2')}).`, base));
        continue;
      }
      if (!room.habitable && room.type !== 'KUECHE' && room.type !== 'KOCHNISCHE' && room.type !== 'DIELE') continue;
      const okWidth = room.minWidth >= side;
      // die Bettprobe misst die Werte des Modus: in R-Wohnungen die R-Werte – deren Fehlen meldet BF-EMPFEHLUNG
      const bed = room.type === 'SCHLAFEN' && u.mode === 'BF' ? u.probes.find((p) => p.roomId === room.id && p.kind === 'bed') : undefined;
      const okBed = !bed || bed.pass;
      const ok = okWidth && okBed;
      const why = !okWidth
        ? `lichte Breite ${fm(room.minWidth / 1000)} < ${fm(d.base.roomManoeuvre[0])} – keine Wendefläche möglich`
        : !okBed ? 'kein Bettplatz mit den Bewegungsflächen 1,20 m / 0,90 m an den Längsseiten' : `Wendefläche ${fm(d.base.roomManoeuvre[0])} × ${fm(d.base.roomManoeuvre[1])} unterzubringen${bed ? ', Bett mit seitlichen Bewegungsflächen gestellt' : ''}`;
      out.push((ok ? pass : fail)(`${room.label_de} (Wohnung ${u.id}): ${why} (${dinRef(P, '5.4')}).`, { ...base, measured: toMeter(room.minWidth), required: d.base.roomManoeuvre[0], unit: 'm' }));
    }
  }
  return out;
};

/** 5.6: Freisitz Bewegungsfläche ≥ 1,20 × 1,20 (eingeführt nur, wo das Land 5.6 nicht ausnimmt) */
const freisitz: CheckFn = (ri, P) => {
  const units = bfUnits(ri);
  if (!units.length) return [pass(NONE)];
  if (!adopted(P, '5.6')) return [pass(`Freisitz (DIN 18040-2 5.6) im Land nicht als Technische Baubestimmung eingeführt – Empfehlung siehe BF-EMPFEHLUNG.`)];
  const out: RuleOutcome[] = [];
  for (const u of units) for (const f of [...u.freisitz].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    const fm2 = din(P, u.mode).base.freisitzManoeuvre;
    if (!fm2) { out.push(pass(`Freisitz ${f.id} (Wohnung ${u.id}): Landesrecht verlangt nur einen barrierefreien Zugang, keine Bewegungsfläche.`, { elementIds: [f.id], idSuffix: f.id })); continue; }
    const [a] = fm2;
    const ok = fitsSquare(f.rect, mm(a));
    out.push((ok ? pass : fail)(`Freisitz ${f.id} (Wohnung ${u.id}): ${fm(short(f.rect) / 1000)} × ${fm(long(f.rect) / 1000)}, Bewegungsfläche ${fm(a)} × ${fm(a)} ${ok ? 'möglich' : 'nicht möglich'} (${dinRef(P, '5.6')}).`,
      { elementIds: [f.id], measured: toMeter(short(f.rect)), required: a, unit: 'm', idSuffix: f.id }));
  }
  return out.length ? out : [pass('Barrierefreie Wohnungen ohne Freisitz – 5.6 gilt nur für zugeordnete Freisitze.')];
};

// ---------------------------------------------------------------------------------------------------------------------
// Erschließung
// ---------------------------------------------------------------------------------------------------------------------

/** 4.3.1: Ebenen mit BF-Wohnungen stufenlos erreichbar – Obergeschosse nur mit Aufzug */
const stufenlos: CheckFn = (ri, P) => {
  const units = bfUnits(ri);
  if (!units.length) return [pass(NONE)];
  const storeys = Math.max(1, ri.input.building.storeys);
  if (storeys === 1) return [pass(`Eingeschossig: ${units.length} barrierefreie Wohnung(en) stufenlos erreichbar, sofern der Hauseingang schwellenlos ist (${dinRef(P, '4.3.1')}, 4.2.3).`)];
  if (liftPresent(ri)) return [pass(`Aufzug vorhanden: barrierefreie Wohnungen in allen ${storeys} Geschossen stufenlos erreichbar (${dinRef(P, '4.3.1')}, 4.3.5).`)];
  const part = partlyExcluded(P, '4.3.1');
  if (part.length) return [pass(`Kein Aufzug: stufenlose Erreichbarkeit der Obergeschosse im Land nicht gefordert (Landes-VV TB nimmt DIN 18040-2 ${part.join('; ')} aus).`, { elementIds: units.map((u) => u.id) })];
  return [fail(`${units.length} barrierefrei geplante Wohnung(en) im Regelgeschoss, aber kein Aufzug: in den ${storeys - 1} Obergeschossen nicht stufenlos erreichbar, barrierefrei nur im Erdgeschoss (${dinRef(P, '4.3.1')}).`,
    { elementIds: units.map((u) => u.id), measured: 0, required: 1, unit: 'count' })];
};

/** 4.3.5: Bewegungs- und Wartefläche ≥ 1,50 × 1,50 vor der Aufzugstür */
const aufzug: CheckFn = (ri, P) => {
  if (!bfUnits(ri).length) return [pass(NONE)];
  const cores = ri.floor.cores.filter((c) => c.liftRect).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!cores.length) return [pass('Kein Aufzug im Geschoss – Erreichbarkeit siehe BF-STUFENLOS.')];
  const [a] = din(P).buildingAccess.liftFront;
  const side = mm(a);
  return cores.map((c) => {
    const lift = c.liftRect!;
    const candidates: Rect[] = [c.landing, ...ri.floor.circulation.map((s) => s.rect)].filter((r) => touches(r, lift));
    const best = candidates.reduce((m, r) => Math.max(m, short(r)), 0);
    const ok = best >= side;
    return (ok ? pass : fail)(`Aufzug ${c.id}: Fläche vor der Aufzugstür ${fm(best / 1000)} tief ${ok ? '≥' : '<'} ${fm(a)} (Bewegungs- und Wartefläche ${fm(a)} × ${fm(a)}, ${dinRef(P, '4.3.5')}).`,
      { elementIds: [c.id], measured: toMeter(best), required: a, unit: 'm', idSuffix: c.id });
  });
};

/** 4.3.2: Flure und Gänge des Gebäudes ≥ 1,50 m; 1,20 m genügen mit Wendefläche 1,50 × 1,50 mindestens alle 15 m */
const erschliessung: CheckFn = (ri, P) => {
  if (!bfUnits(ri).length) return [pass(NONE)];
  const ba = din(P).buildingAccess;
  const spaces = ri.floor.circulation.filter((s) => s.kind !== 'LANDING').sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!spaces.length) return [pass('Keine Flure oder offenen Gänge – Wohnungen am Treppenpodest.')];
  // 4.3.2 nicht eingeführt (BE): die Landesverordnung nennt eine Flurbreite (BWoV) – sonst kein Maß
  if (!adopted(P, '4.3.2')) {
    const own = adoption(P).bwov?.buildingCorridor;
    if (own === undefined) return [pass(`Flure des Gebäudes: DIN 18040-2 4.3.2 im Land nicht eingeführt.`)];
    return spaces.map((s) => {
      const w = short(s.rect);
      const ok = w >= mm(own);
      return (ok ? pass : fail)(`${s.kind === 'GALLERY' ? 'Offener Gang' : 'Flur'} ${s.id}: nutzbare Breite ${fm(w / 1000)} ${ok ? '≥' : '<'} ${fm(own)} (Landesverordnung statt DIN 18040-2 4.3.2).`, { elementIds: [s.id], measured: toMeter(w), required: own, unit: 'm', idSuffix: s.id });
    });
  }
  const wide = (s: CirculationSpace) => short(s.rect) >= mm(ba.corridor);
  const turnAreas: Rect[] = [...ri.floor.cores.map((c) => c.landing), ...ri.floor.circulation.map((s) => s.rect)].filter((r) => fitsSquare(r, mm(ba.corridor)));
  return spaces.map((s) => {
    const w = short(s.rect);
    const len = long(s.rect);
    const name = s.kind === 'GALLERY' ? 'Offener Gang' : 'Flur';
    const base = { elementIds: [s.id], measured: toMeter(w), unit: 'm' as const, idSuffix: s.id };
    if (wide(s)) return pass(`${name} ${s.id}: nutzbare Breite ${fm(w / 1000)} ≥ ${fm(ba.corridor)} (${dinRef(P, '4.3.2')}).`, { ...base, required: ba.corridor });
    if (w < mm(ba.corridorWithPassingAreaEvery15m)) return fail(`${name} ${s.id}: nutzbare Breite ${fm(w / 1000)} < ${fm(ba.corridorWithPassingAreaEvery15m)} (${dinRef(P, '4.3.2')}).`, { ...base, required: ba.corridorWithPassingAreaEvery15m });
    // 1,20–1,50 m: Wendeflächen an den Enden (Podest, breiter Flur) müssen jeden Punkt in höchstens 15 m erreichen
    const ends = turnAreas.filter((r) => r !== s.rect && touches(r, s.rect)).length;
    const ok = ends > 0 && len <= mm(15) * Math.max(1, ends);
    return (ok ? pass : fail)(`${name} ${s.id}: Breite ${fm(w / 1000)} (1,20–1,50 m), Länge ${fm(len / 1000)}, ${ends} Wendefläche(n) ${fm(ba.corridor)} × ${fm(ba.corridor)} angrenzend – ${ok ? 'Abstand höchstens 15 m eingehalten' : 'Wendefläche mindestens alle 15 m fehlt'} (${dinRef(P, '4.3.2')}).`,
      { ...base, required: ba.corridorWithPassingAreaEvery15m });
  });
};

// ---------------------------------------------------------------------------------------------------------------------
// nicht eingeführte Anforderungen (R, ausgenommene Abschnitte) und offene Nachweise
// ---------------------------------------------------------------------------------------------------------------------

/** R-Wohnungen nach den R-Werten; Abschnitte, die das Land nicht eingeführt hat – Warnung statt harter Prüfung */
/** Abweichungen einer R-Wohnung von den R-Werten (5.2, 5.3.1, 5.4, 5.5.2, 5.6), soweit am Grundriss prüfbar */
function rProblems(u: DetailedUnit, d: Din): string[] {
  const probs: string[] = [];
  const door = u.doors.filter((x) => x.kind !== 'entrance' && x.clearWidth < mm(d.R.innerDoorClearWidth));
  if (door.length) probs.push(`${door.length} Tür(en) schmaler als ${fm(d.R.innerDoorClearWidth)} (Tab. 1)`);
  const rooms = sortedRooms(u).filter((r) => r.habitable && r.minWidth < mm(d.R.roomManoeuvre[0]));
  if (rooms.length) probs.push(`${rooms.map((r) => r.label_de).join(', ')} ohne Wendefläche ${fm(d.R.roomManoeuvre[0])} × ${fm(d.R.roomManoeuvre[1])} (5.4)`);
  const beds = sortedRooms(u).filter((r) => r.type === 'SCHLAFEN' && u.probes.some((p) => p.roomId === r.id && p.kind === 'bed' && !p.pass));
  if (beds.length) probs.push(`${beds.map((r) => r.label_de).join(', ')}: kein Bettplatz mit ${fm(1.5)} / ${fm(1.2)} an den Längsseiten (5.4)`);
  const baths = sortedRooms(u).filter((r) => r.type === 'BAD' && u.probes.some((p) => p.roomId === r.id && p.kind === 'turningCircle' && !p.pass));
  if (baths.length) probs.push(`Bad ohne Bewegungsfläche ${fm(d.R.bathManoeuvre[0])} × ${fm(d.R.bathManoeuvre[1])} (5.5.2)`);
  const qR = unitPassageQuery(u, 'R');
  if (qR && !passageCheck({ ...qR, clear: mm(d.base.corridorInUnit) }).ok) probs.push(`Flur mit R-Stellflächen schmaler als ${fm(d.base.corridorInUnit)} (5.2, 5.4)`);
  const diele = u.probes.find((p) => p.kind === 'dieleFree');
  if (diele && !diele.pass) probs.push(`Diele ohne Bewegungsfläche ${fm(d.R.roomManoeuvre[0])} × ${fm(d.R.roomManoeuvre[1])} (5.2)`);
  const fs = u.freisitz.filter((f) => !fitsSquare(f.rect, mm(d.R.freisitzManoeuvre[0])));
  if (fs.length) probs.push(`Freisitz ohne Bewegungsfläche ${fm(d.R.freisitzManoeuvre[0])} × ${fm(d.R.freisitzManoeuvre[1])} (5.6)`);
  return probs;
}

/** R-Werte für rollstuhlgerecht (R) geplante Wohnungen – hart, wo das Land „R“ eingeführt hat (RP; NI, SL, HB, BE für die R-Wohnungen) */
const rWerte: CheckFn = (ri, P) => {
  const units = bfUnits(ri).filter((u) => u.mode === 'R');
  if (!units.length) return [pass('Keine rollstuhlgerecht (R) geplante Wohnung im Geschoss – R-Werte hier nicht maßgebend.')];
  if (!rIsLaw(P)) return [pass('„R“ ist im Land nicht als Technische Baubestimmung eingeführt – R-Werte siehe BF-EMPFEHLUNG.')];
  const d = din(P);
  return units.map((u) => {
    const probs = rProblems(u, d);
    return probs.length
      ? fail(`Wohnung ${u.id} (rollstuhlgerecht): ${probs.join('; ')} – DIN 18040-2 „R“, im Land eingeführt.`, { elementIds: [u.id], idSuffix: u.id })
      : pass(`Wohnung ${u.id} (rollstuhlgerecht): R-Werte für Türen, Wendeflächen, Bett, Bad, Flur und Freisitz eingehalten, soweit am Grundriss prüfbar (DIN 18040-2 „R“).`, { elementIds: [u.id], idSuffix: u.id });
  });
};

/** R-Werte, wo „R“ nicht eingeführt ist, und Abschnitte, die das Land nicht eingeführt hat – Warnung statt harter Prüfung */
const empfehlung: CheckFn = (ri, P) => {
  const units = bfUnits(ri);
  if (!units.length) return [pass(NONE)];
  const d = din(P);
  const out: RuleOutcome[] = [];
  const rLaw = rIsLaw(P);
  for (const u of units) {
    const probs: string[] = u.mode === 'R' && !rLaw ? rProblems(u, d) : [];
    if (!adopted(P, '5.6')) {
      const fs = u.freisitz.filter((f) => !fitsSquare(f.rect, mm(d.base.freisitzManoeuvre[0])));
      if (fs.length) probs.push(`Freisitz ohne Bewegungsfläche ${fm(d.base.freisitzManoeuvre[0])} × ${fm(d.base.freisitzManoeuvre[1])} (5.6, im Land nicht eingeführt)`);
    }
    if (!probs.length) continue;
    const scope = u.mode === 'R' && !rLaw ? 'R-Anforderungen (im Land nicht als Technische Baubestimmung eingeführt – Planungsziel)' : 'Empfehlung';
    out.push(fail(`Wohnung ${u.id} (${modeName(u.mode)}), ${scope}: ${probs.join('; ')} – DIN 18040-2.`, { elementIds: [u.id], idSuffix: u.id }));
  }
  return out.length ? out : [pass(`Barrierefreie Wohnungen erfüllen auch ${units.some((u) => u.mode === 'R') && !rLaw ? 'die R-Werte und ' : ''}die im Land nicht eingeführten Abschnitte, soweit am Grundriss prüfbar.`)];
};

/** Was der Grundriss nicht zeigt: als offener Nachweis für die Ausführungsplanung */
const nachweis: CheckFn = (ri, P) => {
  const units = bfUnits(ri);
  if (!units.length) return [pass(NONE)];
  const r = units.some((u) => u.mode === 'R');
  const items = [
    'Schwellen und untere Türanschläge höchstens 2 cm (4.3.3.1)',
    'Bedienhöhen von Drückern, Schaltern und Fenstergriffen (4.3.3.2, 4.5.2, 5.3.2)',
    'Durchsicht der Fensterbrüstungen ab 60 cm (5.3.2)',
    'bodengleiche Dusche höchstens 2 cm abgesenkt, Gefälle höchstens 2 % (5.5.5)',
    'Wassertemperatur an der Armatur höchstens 45 °C, Sanitärraumtür von außen entriegelbar (5.5.1)',
    'Hauseingang stufen- und schwellenlos, Neigung der Zugangsfläche höchstens 3 % (4.2.3)',
    'keine abwärts führende Treppe gegenüber der Aufzugstür, sonst ≥ 3,00 m Abstand (4.3.5)',
    ...(r ? ['R: WC-Höhe, seitliche Bewegungsflächen am WC, unterfahrbarer Waschtisch (5.5.3, 5.5.4)', 'R: Rollstuhlabstellplatz 1,80 × 1,50 m (4.3.8)'] : []),
  ];
  return [pass(`${units.length} barrierefrei geplante Wohnung(en): am Grundriss nicht prüfbar, in der Ausführungsplanung nachzuweisen – ${items.join('; ')} (DIN 18040-2:2011-09${rIsLaw(P) ? '' : '; R nicht als Technische Baubestimmung eingeführt'}).`, { elementIds: units.map((u) => u.id) })];
};

export const DIN18040_CHECKS: Record<string, CheckFn> = {
  'BF-WOHNUNGSTUER': wohnungstuer,
  'BF-TUEREN': tueren,
  'BF-SANITAER-TUER': sanitaerTuer,
  'BF-FLUR': flur,
  'BF-BEWEGUNG': bewegung,
  'BF-FREISITZ': freisitz,
  'BF-STUFENLOS': stufenlos,
  'BF-AUFZUG': aufzug,
  'BF-ERSCHLIESSUNG': erschliessung,
  'BF-R': rWerte,
  'BF-EMPFEHLUNG': empfehlung,
  'BF-NACHWEIS': nachweis,
};
