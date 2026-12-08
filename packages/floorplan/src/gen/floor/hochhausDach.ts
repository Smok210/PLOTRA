/**
 * Dok. 81 Phase F, Stufe 3: Dach des Hochhauses aus dem Regelgeschoss. Je Hochhauskern stehen auf dem Dach:
 *
 * - der Kopf des Treppenraums mit der Öffnung zur Rauchableitung an oberster Stelle, mindestens 1 m² (Landesbauordnung,
 *   notwendige Treppenräume in Gebäuden über 13 m); bei Weg B ist sie zugleich die Abströmöffnung der Druckbelüftung (Nr. 6.2) und öffnet gesteuert,
 * - die Köpfe der Fahrschächte (Feuerwehraufzug, zweiter Aufzug) mit Öffnung zur Rauchableitung, 2,5 % der Schachtgrundfläche,
 *   mindestens 0,10 m² (Landesbauordnung, Fahrschächte),
 * - die Köpfe der Installationsschächte, die entraucht werden können müssen (Nr. 7.2.2; Elektroschacht je Abschnitt 0,05 m²,
 *   Nr. 7.2.3 Nr. 3).
 *
 * Die Zuluftgeräte der Druckbelüftung (Weg B, Nr. 6.2.1: getrennt für Treppenraum und Feuerwehraufzug, Ersatzgeräte bei nur einem
 * innenliegenden Sicherheitstreppenraum) reserviert das Untergeschoss (Engine, basement.ts); das Dach trägt die Abströmung.
 *
 * Höhen der Aufbauten über Oberkante Dach sind Annahmen des Büros (HH_DACH). Alles im LOCAL-Rahmen des Geschosses (mm).
 */
import type { CoreLayout, HochhausCoreParts, Mm, Rect, Vec2 } from '@/model';
import type { HochhausGroundCheck } from './hochhausEG';

export type RoofItemKind = 'treppe' | 'aufzug' | 'schacht';

export interface HochhausRoof {
  items: { kind: RoofItemKind; outline: Vec2[]; area: number; /** über Oberkante Dach, mm */ height: Mm; /** Öffnung zur Rauchableitung, m² */ vent: number; label_de: string }[];
  /** Oberkante Dach (Rohdecke) über Gelände, mm */
  roofTop: Mm;
  /** höchster Punkt der Aufbauten über Gelände, mm */
  top: Mm;
  checks: HochhausGroundCheck[];
}

/** Höhen der Aufbauten über Oberkante Dach (mm) und Öffnungen (m²); Annahmen des Büros zu bestätigen */
export const HH_DACH = {
  /** Treppenraum bis aufs Dach mit Austritt (lichte Höhe 2,50 m + Decke) */
  treppe: 3000,
  /** Schachtkopf des Aufzugs: rund 4,20 m über oberster Haltestelle, bei 3,0 m Geschosshöhe 1,50 m über Dach */
  aufzug: 1500,
  schacht: 500,
  ventStair: 1,
  ventShaftShare: 0.025,
  ventShaftMin: 0.1,
  ventElektro: 0.05,
};

const outline = (r: Rect): Vec2[] => [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];
const area = (r: Rect) => ((r.x1 - r.x0) * (r.y1 - r.y0)) / 1e6;
const r2 = (x: number) => Math.round(x * 100) / 100;
const fm = (x: number) => x.toFixed(2).replace('.', ',');
const USE_DE: Record<HochhausCoreParts['shaftUses'][number], string> = { druck: 'Druckbelüftung', elektro: 'Elektro', sprinkler: 'Sprinkler', steigleitung: 'Steigleitung' };

/** Dach über den Hochhauskernen; null ohne Hochhauskern. */
export function hochhausRoof(floor: { cores: readonly CoreLayout[] }, opts: { route: string | null; topFFL: Mm; storeyHeight: Mm }): HochhausRoof | null {
  const cores = floor.cores.filter((c) => c.hochhaus && c.placement.baustein.hochhaus);
  if (!cores.length) return null;
  const items: HochhausRoof['items'] = [];
  const shaftVent = (r: Rect) => r2(Math.max(HH_DACH.ventShaftMin, HH_DACH.ventShaftShare * area(r)));
  let elektro = 0;
  for (const c of cores) {
    items.push({ kind: 'treppe', outline: outline(c.stairRect), area: r2(area(c.stairRect)), height: HH_DACH.treppe, vent: HH_DACH.ventStair, label_de: 'Treppenraum' });
    if (c.liftRect) items.push({ kind: 'aufzug', outline: outline(c.liftRect), area: r2(area(c.liftRect)), height: HH_DACH.aufzug, vent: shaftVent(c.liftRect), label_de: 'Feuerwehraufzug' });
    const l2 = c.hochhaus!.lift2;
    if (l2) items.push({ kind: 'aufzug', outline: outline(l2), area: r2(area(l2)), height: HH_DACH.aufzug, vent: shaftVent(l2), label_de: 'Aufzug' });
    const uses = c.placement.baustein.hochhaus!.shaftUses;
    c.shafts.forEach((s, i) => {
      const u = uses[i];
      if (u === 'elektro') elektro++;
      items.push({ kind: 'schacht', outline: outline(s), area: r2(area(s)), height: HH_DACH.schacht, vent: u === 'elektro' ? HH_DACH.ventElektro : 0, label_de: u ? `Schacht ${USE_DE[u]}` : 'Schacht' });
    });
  }
  const roofTop = opts.topFFL + opts.storeyHeight;
  const top = roofTop + Math.max(...items.map((x) => x.height));
  const B = opts.route === 'B' || opts.route === 'D';
  const lifts = items.filter((x) => x.kind === 'aufzug');
  const n = cores.length;
  const checks: HochhausGroundCheck[] = [
    {
      id: 'HH-DACH-TREPPE', title_de: 'Rauchableitung des Treppenraums', status: 'pass', severity: 'info', measured: HH_DACH.ventStair, unit: 'm²',
      message_de: `${n === 1 ? 'Der Treppenraum' : `Jeder der ${n} Treppenräume`} führt aufs Dach und hat an oberster Stelle eine Öffnung zur Rauchableitung von ${fm(HH_DACH.ventStair)} m² (Landesbauordnung: notwendige Treppenräume in Gebäuden über 13 m).`
        + (B ? ' Sie ist zugleich die Abströmöffnung der Druckbelüftung und öffnet nur gesteuert (Nr. 6.2.2).' : ''),
    },
    {
      id: 'HH-DACH-AUFZUG', title_de: 'Rauchableitung der Fahrschächte', status: lifts.length ? 'pass' : 'notCheckable', severity: 'info',
      ...(lifts.length ? { measured: r2(Math.max(...lifts.map((x) => x.vent))), unit: 'm²' } : {}),
      message_de: lifts.length
        ? `${lifts.length} Fahrschächte enden mit Schachtkopf ${fm(HH_DACH.aufzug / 1000)} m über Dach; je Schacht eine Öffnung zur Rauchableitung von ${[...new Set(lifts.map((x) => fm(x.vent)))].join(' bzw. ')} m² (2,5 % der Grundfläche, mindestens 0,10 m², Landesbauordnung: Fahrschächte).`
          + (B ? ' Der Schacht des Feuerwehraufzugs ist druckbelüftet (Nr. 6.2.1); seine Öffnung mit der Druckbelüftung abstimmen.' : '')
        : 'Kein Fahrschacht im Hochhauskern gefunden.',
    },
    {
      id: 'HH-DACH-SCHAECHTE', title_de: 'Entrauchung der Installationsschächte', status: 'pass', severity: 'info', measured: items.filter((x) => x.kind === 'schacht').length, unit: 'Schächte',
      message_de: `Die Installationsschächte führen über Dach und können entraucht werden (Nr. 7.2.2).`
        + (elektro ? ` ${elektro === 1 ? 'Der Elektroschacht hat' : `Die ${elektro} Elektroschächte haben`} je Abschnitt eine Rauchableitung von ${fm(HH_DACH.ventElektro)} m², wenn er nur alle 22 m abgeschottet wird (Nr. 7.2.3).` : ''),
    },
    ...(B ? [{
      id: 'HH-DACH-DRUCK', title_de: 'Druckbelüftung: zwei getrennte Anlagen', status: 'pass' as const, severity: 'info' as const, measured: 2 * n, unit: 'Anlagen',
      message_de: `Je Hochhauskern zwei Anlagen: Sicherheitstreppenraum mit Vorraum und Feuerwehraufzug mit Vorraum, getrennt (Nr. 6.2.1). Mit nur einem innenliegenden Sicherheitstreppenraum braucht die Anlage des Treppenraums Ersatzgeräte. Zuluftgeräte im Untergeschoss, Abströmung über Dach.`,
    }] : []),
    {
      id: 'HH-DACH-HOEHE', title_de: 'Höchster Punkt der Dachaufbauten', status: 'pass', severity: 'info', measured: r2(top / 1000), unit: 'm',
      message_de: `Oberkante Dach ${fm(roofTop / 1000)} m, Aufbauten bis ${fm(top / 1000)} m über Gelände (Treppenraum ${fm(HH_DACH.treppe / 1000)} m über Dach, Annahme). Ob Aufbauten bei einer Höhenbegrenzung mitzählen, regelt der Bebauungsplan.`,
    },
  ];
  return { items, roofTop, top, checks };
}
