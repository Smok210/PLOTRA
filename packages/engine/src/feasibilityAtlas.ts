// ERZEUGT von scripts/atlas-to-engine.mjs aus packages/floorplan/out/atlas – nicht von Hand ändern.
// Vergröberte Machbarkeit des Grundrissgenerators: je Feldart, Wohnungstyp und Feldtiefe die kleinste und größte
// Fassadenbreite (m), bei der ein Grundriss ableitbar ist (null = in keiner Breite). Raster der Messung: 0,625 m.
import type { UnitType } from './typologies.js';

export type AtlasKind = 'dual' | 'head' | 'L-dual' | 'L-head' | 'corner' | 'single';
export interface AtlasRow { depth: number; range: [min: number, max: number] | null }
export const ATLAS_GRID = 0.625;
export const FEASIBILITY_ATLAS: Record<AtlasKind, Record<UnitType, AtlasRow[]>> = {
  dual: {
    Studio: [
      { depth: 10, range: [4.375, 7.5] },
      { depth: 11.25, range: [3.75, 6.25] },
      { depth: 12.25, range: [3.75, 6.25] },
      { depth: 13, range: [3.75, 5.625] },
      { depth: 14, range: [3.75, 5] },
    ],
    '1-bed': [
      { depth: 10, range: [5, 12.5] },
      { depth: 11.25, range: [5, 11.25] },
      { depth: 12.25, range: [4.375, 10.625] },
      { depth: 13, range: [4.375, 10] },
      { depth: 14, range: [3.75, 9.375] },
    ],
    '2-bed': [
      { depth: 10, range: [6.875, 14.375] },
      { depth: 11.25, range: [6.25, 13.75] },
      { depth: 12.25, range: [6.25, 11.875] },
      { depth: 13, range: [6.25, 11.875] },
      { depth: 14, range: [6.25, 10.625] },
    ],
    '3-bed': [
      { depth: 10, range: [9.375, 14.375] },
      { depth: 11.25, range: [9.375, 14.375] },
      { depth: 12.25, range: [8.75, 14.375] },
      { depth: 13, range: [8.75, 13.125] },
      { depth: 14, range: [8.75, 11.875] },
    ],
    '4-bed': [
      { depth: 10, range: null },
      { depth: 11.25, range: null },
      { depth: 12.25, range: [11.25, 13.125] },
      { depth: 13, range: [11.25, 12.5] },
      { depth: 14, range: [11.25, 11.875] },
    ],
  },
  head: {
    Studio: [
      { depth: 10, range: [4.375, 8.75] },
      { depth: 11.25, range: [3.75, 7.5] },
      { depth: 12.25, range: [3.75, 6.875] },
      { depth: 13, range: [3.75, 5.625] },
      { depth: 14, range: [3.75, 4.375] },
    ],
    '1-bed': [
      { depth: 10, range: [5, 11.875] },
      { depth: 11.25, range: [5, 10.625] },
      { depth: 12.25, range: [4.375, 10] },
      { depth: 13, range: [4.375, 9.375] },
      { depth: 14, range: [3.75, 9.375] },
    ],
    '2-bed': [
      { depth: 10, range: [6.875, 14.375] },
      { depth: 11.25, range: [6.25, 13.125] },
      { depth: 12.25, range: [6.25, 11.875] },
      { depth: 13, range: [5.625, 10] },
      { depth: 14, range: [5.625, 10] },
    ],
    '3-bed': [
      { depth: 10, range: [10, 14.375] },
      { depth: 11.25, range: [8.75, 14.375] },
      { depth: 12.25, range: [8.75, 14.375] },
      { depth: 13, range: [8.75, 13.125] },
      { depth: 14, range: [8.75, 11.875] },
    ],
    '4-bed': [
      { depth: 10, range: null },
      { depth: 11.25, range: [11.25, 13.75] },
      { depth: 12.25, range: [11.25, 13.125] },
      { depth: 13, range: [11.25, 12.5] },
      { depth: 14, range: [11.25, 11.875] },
    ],
  },
  'L-dual': {
    Studio: [
      { depth: 10, range: [5, 8.75] },
      { depth: 11.25, range: [5, 7.5] },
      { depth: 12.25, range: [5, 7.5] },
      { depth: 13, range: [5, 6.875] },
      { depth: 14, range: [5, 6.875] },
    ],
    '1-bed': [
      { depth: 10, range: [6.25, 13.125] },
      { depth: 11.25, range: [6.25, 11.25] },
      { depth: 12.25, range: [5.625, 10] },
      { depth: 13, range: [6.25, 8.75] },
      { depth: 14, range: [6.25, 8.75] },
    ],
    '2-bed': [
      { depth: 10, range: [7.5, 14.375] },
      { depth: 11.25, range: [7.5, 13.75] },
      { depth: 12.25, range: [7.5, 13.125] },
      { depth: 13, range: [7.5, 11.875] },
      { depth: 14, range: [7.5, 9.375] },
    ],
    '3-bed': [
      { depth: 10, range: [10.625, 14.375] },
      { depth: 11.25, range: [9.375, 14.375] },
      { depth: 12.25, range: [9.375, 12.5] },
      { depth: 13, range: [9.375, 12.5] },
      { depth: 14, range: [9.375, 11.875] },
    ],
    '4-bed': [
      { depth: 10, range: null },
      { depth: 11.25, range: [11.25, 13.125] },
      { depth: 12.25, range: [11.25, 12.5] },
      { depth: 13, range: [11.25, 11.875] },
      { depth: 14, range: [11.25, 11.875] },
    ],
  },
  'L-head': {
    Studio: [
      { depth: 10, range: [5, 8.75] },
      { depth: 11.25, range: [5, 7.5] },
      { depth: 12.25, range: [5, 7.5] },
      { depth: 13, range: [5, 6.875] },
      { depth: 14, range: [5, 6.875] },
    ],
    '1-bed': [
      { depth: 10, range: [6.25, 12.5] },
      { depth: 11.25, range: [6.25, 11.25] },
      { depth: 12.25, range: [5.625, 10] },
      { depth: 13, range: [5.625, 8.75] },
      { depth: 14, range: [5.625, 8.75] },
    ],
    '2-bed': [
      { depth: 10, range: [7.5, 14.375] },
      { depth: 11.25, range: [7.5, 13.75] },
      { depth: 12.25, range: [6.875, 13.125] },
      { depth: 13, range: [6.875, 11.875] },
      { depth: 14, range: [6.875, 9.375] },
    ],
    '3-bed': [
      { depth: 10, range: [10.625, 14.375] },
      { depth: 11.25, range: [9.375, 14.375] },
      { depth: 12.25, range: [9.375, 12.5] },
      { depth: 13, range: [9.375, 12.5] },
      { depth: 14, range: [9.375, 11.25] },
    ],
    '4-bed': [
      { depth: 10, range: null },
      { depth: 11.25, range: [11.25, 14.375] },
      { depth: 12.25, range: [11.25, 14.375] },
      { depth: 13, range: [11.25, 11.875] },
      { depth: 14, range: [11.25, 11.25] },
    ],
  },
  corner: {
    Studio: [
      { depth: 10, range: [3.75, 8.75] },
      { depth: 11.25, range: [3.75, 7.5] },
      { depth: 12.25, range: [3.75, 6.875] },
      { depth: 13, range: [3.75, 6.25] },
      { depth: 14, range: [3.75, 5] },
    ],
    '1-bed': [
      { depth: 10, range: [6.25, 12.5] },
      { depth: 11.25, range: [6.25, 10.625] },
      { depth: 12.25, range: [6.25, 10] },
      { depth: 13, range: [5.625, 9.375] },
      { depth: 14, range: [5, 8.125] },
    ],
    '2-bed': [
      { depth: 10, range: [8.125, 13.125] },
      { depth: 11.25, range: [7.5, 12.5] },
      { depth: 12.25, range: [7.5, 11.25] },
      { depth: 13, range: [7.5, 10.625] },
      { depth: 14, range: null },
    ],
    '3-bed': [
      { depth: 10, range: [10.625, 13.75] },
      { depth: 11.25, range: [8.75, 14.375] },
      { depth: 12.25, range: [8.75, 13.75] },
      { depth: 13, range: [8.75, 12.5] },
      { depth: 14, range: [8.75, 8.75] },
    ],
    '4-bed': [
      { depth: 10, range: null },
      { depth: 11.25, range: null },
      { depth: 12.25, range: null },
      { depth: 13, range: null },
      { depth: 14, range: null },
    ],
  },
  single: {
    Studio: [
      { depth: 10, range: [5, 7.5] },
      { depth: 11.25, range: [5, 6.25] },
      { depth: 12.25, range: [5, 6.25] },
      { depth: 13, range: [5, 6.25] },
      { depth: 14, range: [5.625, 6.25] },
    ],
    '1-bed': [
      { depth: 10, range: [6.25, 11.875] },
      { depth: 11.25, range: [6.25, 10.625] },
      { depth: 12.25, range: [6.25, 10] },
      { depth: 13, range: [6.25, 8.75] },
      { depth: 14, range: null },
    ],
    '2-bed': [
      { depth: 10, range: [9.375, 13.125] },
      { depth: 11.25, range: [8.75, 11.875] },
      { depth: 12.25, range: [9.375, 11.25] },
      { depth: 13, range: null },
      { depth: 14, range: null },
    ],
    '3-bed': [
      { depth: 10, range: null },
      { depth: 11.25, range: null },
      { depth: 12.25, range: null },
      { depth: 13, range: null },
      { depth: 14, range: null },
    ],
    '4-bed': [
      { depth: 10, range: null },
      { depth: 11.25, range: null },
      { depth: 12.25, range: null },
      { depth: 13, range: null },
      { depth: 14, range: null },
    ],
  },
};
