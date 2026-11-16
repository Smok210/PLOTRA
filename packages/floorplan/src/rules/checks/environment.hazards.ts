/**
 * Regelwerk Umweltfaktoren, Standortgefahren (rules/environment.hazards.ts, Paket U3): Prüfungen im Regelbericht.
 * Ohne GenInput.environment.hazards (bzw. ohne die jeweilige Angabe) liefern alle Prüfungen nichts. Die Befunde gelten
 * dem Baukörper (Block); UMW-H3 prüft im Erdgeschoss-Plan die Schlafräume.
 */
import type { SiteHazardsInput } from '@/model';
import {
  FLOOD_FREEBOARD_M, HEAVY_RAIN_ENTRANCE_M, HEAVY_RAIN_HINT_M, RADON_POTENTIAL_HINT, SEVESO_GUIDANCE_MAX_M, SEVESO_GUIDANCE_MIN_M,
  floodAffected, isGroundStorey, noSleepingRequired, requiredGroundFloorM,
} from '../environment.hazards';
import type { CheckFn, RuleOutcome } from './types';
import { SLEEPING, sortedRooms, sortedUnits } from './util';

const ORIENT = ' (orientierend, ersetzt kein Gutachten)';
const m2 = (v: number) => v.toFixed(2).replace('.', ',');
const hz = (ri: Parameters<CheckFn>[0]): SiteHazardsInput | undefined => ri.input.environment?.hazards;

function floorText(h: SiteHazardsInput): string {
  const req = requiredGroundFloorM(h);
  return req !== undefined
    ? `Fertigfußboden EG mind. ${m2(req)} m über Gelände (Wassertiefe ${m2(h.floodDepthM!)} m + ${m2(FLOOD_FREEBOARD_M)} m Freibord)`
    : `Fertigfußboden EG über Bemessungswasserstand + ${m2(FLOOD_FREEBOARD_M)} m Freibord`;
}

/** UMW-H1: Überschwemmungsgebiet (HQ100) am Baukörper */
export const umwH1: CheckFn = (ri) => {
  const h = hz(ri);
  if (!h?.floodHQ100) return [];
  return [{
    status: 'fail',
    message_de: h.floodDesignated
      ? `Baukörper im festgesetzten Überschwemmungsgebiet (HQ100): Bauen nur ausnahmsweise (§ 78 Abs. 5 WHG), hochwasserangepasste Ausführung nachweisen${ORIENT}.`
      : `Baukörper in der Hochwassergefahrenfläche HQ100: Festsetzung als Überschwemmungsgebiet bei der Wasserbehörde prüfen (§ 76, § 78 WHG)${ORIENT}.`,
    idSuffix: 'flood',
  }];
};

/** UMW-H2: Risikogebiet HQextrem (ohne HQ100) */
export const umwH2: CheckFn = (ri) => {
  const h = hz(ri);
  if (!h?.floodHQextrem || h.floodHQ100) return [];
  return [{ status: 'fail', message_de: `Baukörper im Risikogebiet HQextrem bzw. überschwemmungsgefährdet: hochwasserangepasst bauen (§ 78b WHG)${ORIENT}.`, idSuffix: 'flood' }];
};

/**
 * UMW-H3: im Erdgeschoss-Plan keine Schlafräume (Warnung je Schlafraum, sonst bestanden); im Regelgeschoss ein Hinweis für
 * EG und UG (der Plan gilt dort nicht unverändert).
 */
export const umwH3: CheckFn = (ri) => {
  const h = hz(ri);
  if (!floodAffected(h)) return [];
  const ug = 'keine Aufenthaltsräume im UG, keine Tiefgarage ohne Hochwasserschutz, Haustechnik/HAR nicht im UG';
  if (!isGroundStorey(ri.input)) {
    return [{
      status: 'fail', severityCap: 'info', idSuffix: 'regel',
      message_de: `Hochwasser am Baukörper: der Grundriss gilt für die Obergeschosse – im EG keine Schlafräume (${floorText(h!)}), ${ug}${ORIENT}.`,
    }];
  }
  if (!noSleepingRequired(ri.input)) {
    return [{ status: 'pass', message_de: `Erdgeschoss über dem Hochwasser: ${floorText(h!)} eingehalten – Schlafräume zulässig; ${ug}.`, idSuffix: 'eg' }];
  }
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    for (const r of sortedRooms(u)) {
      if (!SLEEPING.has(r.type)) continue;
      out.push({
        status: 'fail', elementIds: [r.id], idSuffix: r.id, measured: r.label_de, required: 'kein Schlafraum',
        message_de: `${r.label_de} im Erdgeschoss am Hochwasser – Schlafräume in die Obergeschosse, im EG Wohnungen ohne Schlafraum oder andere Nutzung (${floorText(h!)})${ORIENT}.`,
      });
    }
  }
  if (!out.length) out.push({ status: 'pass', message_de: `Erdgeschoss am Hochwasser ohne Schlafräume; ${ug}.`, idSuffix: 'eg' });
  return out;
};

/** UMW-H4: Starkregen (Wassertiefe am Baukörper) */
export const umwH4: CheckFn = (ri) => {
  const d = hz(ri)?.heavyRainDepthM;
  if (typeof d !== 'number' || d < HEAVY_RAIN_HINT_M) return [];
  return [{
    status: 'fail', idSuffix: 'rain', measured: d, required: HEAVY_RAIN_HINT_M, unit: 'm',
    message_de: `Starkregen (Szenario extrem) bis ${m2(d)} m Wassertiefe am Baukörper: keine ebenerdigen Lichtschächte oder Kellerabgänge an der betroffenen Seite${d >= HEAVY_RAIN_ENTRANCE_M ? '; EG-Eingang an der höheren Seite, Schwellen und Rückstauschutz' : ''}${ORIENT}.`,
  }];
};

/** UMW-R1: Radon */
export const umwR1: CheckFn = (ri) => {
  const r = hz(ri)?.radon;
  if (!r) return [];
  if (r.precautionArea) {
    return [{ status: 'fail', idSuffix: 'radon', message_de: `Radonvorsorgegebiet: radondichte Bodenplatte/Abdichtung, keine Aufenthaltsräume im UG ohne Maßnahmen (§ 123 StrlSchG, § 154 StrlSchV)${ORIENT}.` }];
  }
  if (typeof r.potential === 'number' && r.potential >= RADON_POTENTIAL_HINT) {
    return [{ status: 'fail', idSuffix: 'radon', measured: r.potential, required: RADON_POTENTIAL_HINT, message_de: `Erhöhtes Radonpotenzial (BfS ${String(r.potential).replace('.', ',')}), kein Radonvorsorgegebiet: Abdichtung gegen Bodenluft sorgfältig planen (§ 123 StrlSchG)${ORIENT}.` }];
  }
  return [];
};

/** UMW-S1: Abstand zum nächsten Störfall-Betriebsbereich */
export const umwS1: CheckFn = (ri) => {
  const sv = hz(ri)?.seveso;
  if (!sv) return [];
  const g = sv.guidanceDistanceM;
  const d = Math.round(sv.distanceM);
  if (g !== undefined ? sv.distanceM < g : sv.distanceM < SEVESO_GUIDANCE_MIN_M) {
    return [{ status: 'fail', idSuffix: 'seveso', measured: d, required: g ?? SEVESO_GUIDANCE_MIN_M, unit: 'm', message_de: `Störfall-Betriebsbereich in ${d} m – innerhalb des Achtungsabstands: Einzelfallprüfung (KAS-18, § 50 BImSchG); Freisitze an der abgewandten Seite${ORIENT}.` }];
  }
  if (g === undefined && sv.distanceM < SEVESO_GUIDANCE_MAX_M) {
    return [{ status: 'fail', severityCap: 'info', idSuffix: 'seveso', measured: d, required: SEVESO_GUIDANCE_MAX_M, unit: 'm', message_de: `Störfall-Betriebsbereich in ${d} m – je nach Klasse innerhalb des Achtungsabstands (KAS-18 bis 1.500 m): Einzelfallprüfung${ORIENT}.` }];
  }
  return [{ status: 'pass', idSuffix: 'seveso', measured: d, unit: 'm', message_de: `Nächster Störfall-Betriebsbereich in ${d} m – außerhalb ${g !== undefined ? 'seines' : 'des größten'} Achtungsabstands.` }];
};

export const HAZARD_CHECKS: Readonly<Record<string, CheckFn>> = {
  'UMW-H1': umwH1,
  'UMW-H2': umwH2,
  'UMW-H3': umwH3,
  'UMW-H4': umwH4,
  'UMW-R1': umwR1,
  'UMW-S1': umwS1,
};
