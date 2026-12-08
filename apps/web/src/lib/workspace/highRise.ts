import { HIGH_RISE_LEVEL, maxStoreysBelowHighRise, topFloorLevel } from '@plotra/engine';
import type { BuildingObject } from '../types';

/** Abschnitt über der Hochhausgrenze (oberster Fußboden > 22 m, § 2 Abs. 4 Nr. 1 MBO): dafür rechnet der Generator keinen Grundriss */
export interface HighRiseBlock {
  blockIndex: number;
  floors: number;
  /** Fußboden des obersten Geschosses über Gelände in m */
  level: number;
  /** meiste Geschosse, mit denen der Abschnitt unter der Grenze bleibt */
  maxFloors: number;
}

export const HIGH_RISE_LIMIT = HIGH_RISE_LEVEL;

/** Abschnitte eines detaillierten Gebäudes, die mit ihrer Geschosszahl Hochhaus sind (Nutzer 23.11.2026: Hinweis statt stiller Lücke) */
export function highRiseBlocks(b: BuildingObject): HighRiseBlock[] {
  if (b.detailing.type !== 'detailed') return [];
  return (b.detailing.blocks ?? []).flatMap((bl, blockIndex) => {
    const level = topFloorLevel(bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight);
    return level > HIGH_RISE_LEVEL + 1e-6 ? [{ blockIndex, floors: bl.numberOfFloors, level, maxFloors: maxStoreysBelowHighRise(bl.firstFloorHeight, bl.floorHeight) }] : [];
  });
}
