/**
 * Regelwerk Umweltfaktoren (rules/environment.ts): Prüfungen im Regelbericht. Die Lärmregeln werten nur, wenn das
 * Geschoss eine lärmbelastete (mäßig, laut, sehr laut – wie die Tagseite nach UMW-L2) UND eine ruhige Fassade hat
 * (Lärmdaten oder Blockrand-Tags) – ohne Lärmunterschied gibt es keine
 * lärmabgewandte Seite und damit nichts zu bewerten. UMW-L5 nur für Fassaden mit Pegelangabe.
 */
import type { FacadeEdge, NoiseClass, Rect, Room, RuleInput } from '@/model';
import { NOISE_RANK, isNoisy, lpbOfDbA, noiseClassOf, requiredRwGes } from '../environment';
import type { CheckFn, RuleOutcome } from './types';
import { KITCHEN, SLEEPING, isHabitable, roomCount, roomHasType, sortedRooms, sortedUnits } from './util';

const NOISE_DE: Readonly<Record<NoiseClass, string>> = { quiet: 'ruhig', moderate: 'mäßig laut', loud: 'laut', very_loud: 'sehr laut' };

interface NoiseView { cls: (id: string) => NoiseClass | null; usable: (id: string) => boolean }

/** Lärmsicht des Geschosses, null ohne Lärmunterschied (keine lärmbelastete oder keine ruhige Fassade). */
function noiseView(ri: RuleInput): NoiseView | null {
  const byId = new Map<string, FacadeEdge>(ri.plate.facades.map((f) => [f.id, f]));
  const cls = (id: string): NoiseClass | null => {
    const f = byId.get(id);
    return f ? noiseClassOf(f.tags, f.noise) : null;
  };
  const usable = (id: string): boolean => {
    const f = byId.get(id);
    return !!f && !f.tags.includes('noWindows') && !f.tags.includes('gallery');
  };
  const cs = ri.plate.facades.filter((f) => usable(f.id)).map((f) => cls(f.id));
  if (!cs.some(isNoisy) || !cs.includes('quiet')) return null;
  return { cls, usable };
}

const roomFacades = (r: Room, v: NoiseView): string[] => r.facadeIds.filter(v.usable);

/**
 * UMW-L1: Schlafraum nur an lärmbelasteter Fassade (mäßig, laut, sehr laut), während die ruhige Fassade derselben Wohnung anders belegt ist.
 * Abweichung (Warnung), wenn dort ein Wohn- oder Kochraum liegt – ein direkter Tausch ist möglich. Liegen dort nur
 * Neben- oder Nassräume (Bad, WC, HWR, Abstell, Diele, Flur), folgt die Lage Schacht und Erschließung: Hinweis ohne
 * Score-Abzug (Prüfung 15.11.2026: in Leipziger 1, Mittelblöcke, war „Schlafraum zur ruhigen Seite tauschen“ neben dem Bad
 * irreführend – die Zonen-Suche findet dort auch mit 20-facher Lärmgewichtung keine Lage am Hof).
 */
export const umwL1: CheckFn = (ri) => {
  const v = noiseView(ri);
  if (!v) return [];
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const rooms = sortedRooms(u);
    const atQuiet = (r: Room) => roomFacades(r, v).some((id) => v.cls(id) === 'quiet');
    const quietOthers = rooms.filter((r) => !SLEEPING.has(r.type) && r.type !== 'FREISITZ' && atQuiet(r));
    /** Tagräume (Wohnen, Wohnküche, Essen, Küche, Kochnische): mit einem Schlafraum tauschbar */
    const quietDay = quietOthers.filter((r) => isHabitable(u, r) || roomHasType(u, r, KITCHEN));
    const hasQuiet = rooms.some(atQuiet);
    for (const r of rooms) {
      if (!SLEEPING.has(r.type)) continue;
      const ids = roomFacades(r, v);
      if (!ids.length) continue;
      const loudest = ids.map(v.cls).reduce<NoiseClass | null>((m, c) => (c && (m === null || NOISE_RANK[c] > NOISE_RANK[m]) ? c : m), null);
      const onlyLoud = ids.every((id) => isNoisy(v.cls(id)));
      if (!onlyLoud) {
        if (hasQuiet) out.push({ status: 'pass', message_de: `${r.label_de}: an der ruhigen Seite.`, elementIds: [r.id], idSuffix: r.id });
        continue;
      }
      const lvl = NOISE_DE[loudest ?? 'loud'];
      const names = (xs: readonly Room[]) => [...new Set(xs.map((q) => q.label_de))].join(', ');
      if (quietDay.length) {
        out.push({
          status: 'fail',
          message_de: `${r.label_de} nur zur ${lvl}en Fassade, an der ruhigen Fassade der Wohnung liegt ${names(quietDay)} – Schlafraum zur ruhigen Seite tauschen.`,
          elementIds: [r.id, ...quietDay.map((q) => q.id)], measured: lvl, required: 'ruhig', idSuffix: r.id,
        });
      } else if (quietOthers.length) {
        out.push({
          status: 'fail',
          message_de: `${r.label_de} nur zur ${lvl}en Fassade; an der ruhigen Fassade der Wohnung liegen nur Neben- oder Nassräume (${names(quietOthers)}) – ein Tausch verlangt eine andere Lage von Schacht oder Erschließung.`,
          elementIds: [r.id, ...quietOthers.map((q) => q.id)], measured: lvl, required: 'ruhig', idSuffix: r.id, severityCap: 'info',
        });
      } else {
        out.push({
          status: 'pass',
          message_de: hasQuiet
            ? `${r.label_de} zur ${lvl}en Fassade; die ruhige Fassade der Wohnung ist schon mit Schlafräumen belegt.`
            : `${r.label_de} zur ${lvl}en Fassade; die Wohnung hat keine ruhige Fassade (Lage im Baukörper).`,
          elementIds: [r.id], measured: lvl, idSuffix: r.id,
        });
      }
    }
  }
  return out;
};

/** Fassade, an der ein Freisitz (außerhalb der Außenwand) anliegt: größte Überdeckung, kleinster Abstand. */
export function freisitzFacade(rect: Rect, facades: readonly FacadeEdge[]): FacadeEdge | null {
  let best: { f: FacadeEdge; gap: number } | null = null;
  for (const f of facades) {
    const h = f.seg.a.y === f.seg.b.y;
    const lo = h ? Math.min(f.seg.a.x, f.seg.b.x) : Math.min(f.seg.a.y, f.seg.b.y);
    const hi = h ? Math.max(f.seg.a.x, f.seg.b.x) : Math.max(f.seg.a.y, f.seg.b.y);
    const ov = h ? Math.min(rect.x1, hi) - Math.max(rect.x0, lo) : Math.min(rect.y1, hi) - Math.max(rect.y0, lo);
    if (ov <= 0) continue;
    const c = h ? f.seg.a.y : f.seg.a.x;
    const gap = h ? Math.max(0, rect.y0 - c, c - rect.y1) : Math.max(0, rect.x0 - c, c - rect.x1);
    if (gap > 600) continue;
    if (!best || gap < best.gap) best = { f, gap };
  }
  return best?.f ?? null;
}

/** UMW-L3: Freisitz an lärmbelasteter Fassade, obwohl der Wohnraum eine ruhigere Fassade hat. */
export const umwL3: CheckFn = (ri) => {
  const v = noiseView(ri);
  if (!v) return [];
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const fs = u.freisitz[0];
    if (!fs) continue;
    const f = freisitzFacade(fs.axisRect ?? fs.rect, ri.plate.facades);
    if (!f) continue;
    const c = v.cls(f.id);
    const room = u.rooms.find((r) => r.id === fs.attachedRoomId);
    const better = room ? roomFacades(room, v).filter((id) => id !== f.id && c !== null && (v.cls(id) === 'quiet' || (v.cls(id) !== null && NOISE_RANK[v.cls(id)!] < NOISE_RANK[c]))) : [];
    const name = fs.kind === 'balcony' ? 'Balkon' : 'Loggia';
    if (isNoisy(c) && better.length) {
      out.push({ status: 'fail', message_de: `${name} an der ${NOISE_DE[c!]}en Fassade, der ${room?.label_de ?? 'Wohnraum'} hat eine ruhigere Fassade.`, elementIds: [fs.id, ...(room ? [room.id] : [])], measured: NOISE_DE[c!], required: 'ruhig', idSuffix: u.id });
    } else if (c !== null) {
      out.push({ status: 'pass', message_de: `${name} an der ${NOISE_DE[c]}en Fassade${isNoisy(c) ? ' (keine ruhigere Fassade am Wohnraum)' : ''}.`, elementIds: [fs.id], measured: NOISE_DE[c], idSuffix: u.id });
    }
  }
  return out;
};

/** UMW-L5: erforderliches R′w,ges je Fassade mit Pegelangabe (DIN 4109-1 Gl. 6, Tab. 7). */
export const umwL5: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  const seen = new Set<number>();
  for (const f of [...ri.plate.facades].sort((a, b) => a.sourceEdgeIndex - b.sourceEdgeIndex || (a.id < b.id ? -1 : 1))) {
    if (typeof f.noiseDbA !== 'number' || f.tags.includes('noWindows') || seen.has(f.sourceEdgeIndex)) continue;
    seen.add(f.sourceEdgeIndex);
    const req = requiredRwGes(f.noiseDbA);
    const lpb = lpbOfDbA(f.noiseDbA);
    out.push({
      status: req.local ? 'fail' : 'pass',
      message_de: req.local
        ? `Fassade ${f.sourceEdgeIndex + 1}: maßgeblicher Außenlärmpegel ${Math.round(f.noiseDbA)} dB (Lärmpegelbereich ${lpb}) – R′w,ges über 50 dB, Anforderung nach örtlichen Gegebenheiten festlegen; Schlafräume dort vermeiden.`
        : `Fassade ${f.sourceEdgeIndex + 1}: maßgeblicher Außenlärmpegel ${Math.round(f.noiseDbA)} dB (Lärmpegelbereich ${lpb}) – Außenbauteile der Aufenthaltsräume R′w,ges ≥ ${req.db} dB.`,
      elementIds: [f.id], measured: Math.round(f.noiseDbA), required: req.db, idSuffix: `e${f.sourceEdgeIndex}`,
    });
  }
  return out;
};

function inSector(az: number, sector: readonly [number, number]): boolean {
  const a = ((az % 360) + 360) % 360;
  const [lo, hi] = sector;
  return lo <= hi ? a >= lo && a <= hi : a >= lo || a <= hi;
}

/** UMW-B3: Wohnung ab 3 Zimmern ohne Aufenthaltsraum-Fenster außerhalb des Nordsektors. Nur Verstöße (keine Pass-Einträge). */
export const umwB3: CheckFn = (ri, P) => {
  // mit Werten der Sonnenrechnung prüft UMW-B6 (checks/environment.sun.ts); UMW-B3 ist der Rückfall ohne sie
  if (ri.plate.facades.some((f) => f.sunMeasured)) return [];
  const sector = ((P.tryGet('design.orientation')?.northSector ?? [315, 45]) as [number, number]);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    if (roomCount(u.unitType) < 3) continue;
    const hab = new Set(u.rooms.filter((r) => isHabitable(u, r)).map((r) => r.id));
    const ws = u.windows.filter((w) => hab.has(w.roomId) && !w.onGallery);
    if (!ws.length || ws.some((w) => !inSector(w.azimuth, sector))) continue;
    out.push({ status: 'fail', message_de: `${u.unitType.replace('Zi', ' Zi')}: alle Fenster der Aufenthaltsräume im Nordsektor (${sector[0]}°–${sector[1]}°) – keine Mindestbesonnung (DIN 5034-1).`, elementIds: [u.id], idSuffix: u.id });
  }
  return out;
};

const documented: CheckFn = () => [];

export const ENVIRONMENT_CHECKS: Readonly<Record<string, CheckFn>> = {
  'UMW-L1': umwL1,
  'UMW-L2': documented,
  'UMW-L3': umwL3,
  'UMW-L4': documented,
  'UMW-L5': umwL5,
  'UMW-B1': documented,
  'UMW-B2': documented,
  'UMW-B3': umwB3,
  'UMW-B4': documented,
  'UMW-W1': documented,
};

