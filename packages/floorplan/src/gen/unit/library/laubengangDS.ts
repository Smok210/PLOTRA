import type { UnitPattern } from '@/model';
import { C2_KE_W } from './contracts';
import { S, anchor, room, split } from './dsl';

/**
 * Durchgesteckte 2 Zi am Laubengang für tiefere Wohnungsstreifen (Laubengang der Engine, 14.11.2026): Gebäudetiefe 11,5–12 m,
 * Streifen unter der Galerie 9,3–9,8 m (ab 9,0 m: die Golden-Platte G3 mit 8,8 m bleibt unberührt). Gemessen (lgAtlas, Feld 7,5 × 9,3 m): LG-2Zi-DS-a scheitert dort knapp am Bad
 * (3,78 < 3,80 m²: Nassraumzone 2,25–3,25 m mit Diele davor), LG-2Zi-a lässt den Dielengang über die letzte Tür hinauslaufen
 * (EV-FLUR-STICH), es blieben Zonen-Layouts. Aufbau wie LG-2Zi-DS-a – Kochen/Essen an der Galerie über dem Wohnen, daneben
 * Diele und Tageslichtbad an der Galerie, Dielengang mit Abstellraum in der Mittelzone, Schlafen am Garten –, aber mit
 * tieferer Nassraumzone und schmalerer Diele (Bad ≥ 4 m²). Schlafraumfenster nur zum Garten (C-H7).
 */
const MODES: UnitPattern['modes'] = ['standard', 'BF', 'R'];

export const LG_2ZI_DS_B: UnitPattern = {
  id: 'LG-2Zi-DS-b',
  label_de: '2 Zi durchgesteckt am Laubengang, tiefer Streifen: Küche und Bad an der Galerie, Abstellraum in der Mittelzone, Wohnen und Schlafen zum Garten',
  family: 'LAUBENGANG',
  unitTypes: ['2Zi'],
  typologies: ['Laubengang'],
  slotKinds: [],
  modes: MODES,
  requires: "ctx.entrySide == 'N' && ctx.depth >= 9.0 && ctx.depth <= 10.25 && ctx.width >= 6.5 && ctx.width <= 8.5",
  axiom: 'U',
  rules: [
    split('U', 'along', 'mirrorable', [['CA', { min: 3.375, pref: 3.75, max: 4.5 }], ['CB', S.rest(3.0)]], 'Spalte Kochen/Wohnen und Spalte Diele/Bad/Schlafen', ['C-H7']),
    split('CA', 'across', 'fixed', [['W', S.rest(3.6)], ['KE', { min: 2.75, pref: 3.25, max: 3.75 }]], 'Kochen/Essen an der Galerie, Wohnen zum Garten (C-S9)', ['C-S9']),
    split('CB', 'across', 'fixed', [['SL', S.rest(3.0)], ['MB', { min: 1.25, pref: 1.375, max: 2.0 }], ['NB', { min: 2.75, pref: 3.0, max: 3.5 }]], 'Schlafen zum Garten, Mittelzone, Nassraum an der Galerie', ['C-H7']),
    anchor('NB', 'entry', 'D', { min: 1.25, pref: 1.375, max: 1.875 }, S.rest(0), ['BA'], 'Diele am Eingang, Tageslichtbad an der Galerie (C-H1, C-H8)', ['C-H1', 'C-H8'], { id: 'NB:one' }),
    split('MB', 'along', 'mirrorable', [['DC', S.rest(1.25)], ['AB', { min: 0.75, pref: 1.25, max: 2.0 }]], 'Dielengang vor dem Schlafen, Abstellraum in der Mittelzone (B-09)', ['C-H1', 'B-09']),
    room('D', 'DIELE', 'd', 'Diele am Eingang (C-H1)', ['C-H1']),
    room('DC', 'DIELE', 'd', 'Dielengang vor dem Schlafen', ['C-H1']),
    room('W', 'WOHNEN', 'w', 'Wohnen zum Garten (C-S9)', ['C-S9']),
    room('KE', 'KUECHE', 'k+e', 'Kochen/Essen an der Galerie'),
    room('SL', 'SCHLAFEN', 's', 'Schlafen zum Garten (C-H7)', ['C-H7']),
    room('BA', 'BAD', 'b', 'Tageslichtbad an der Galerie (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum in der Mittelzone (B-09)', ['B-09']),
  ],
  contract: C2_KE_W,
  prior: 0,
  refs: ['C-H7', 'C-H1'],
  source_de: 'BKG-H Entwurfsmuster (Abwandlung von LG-2Zi-DS-a für den tieferen Laubengang der Engine, 14.11.2026)',
};
