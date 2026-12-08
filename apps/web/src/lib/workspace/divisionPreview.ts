// Echte Teilung je Variante eines Hausabschnitts für die Vorschaubilder im Gebäude-Panel: die Engine legt den
// Abschnitt mit genau der Typologie/Variante aus, die ein Klick übernehmen würde (planBlock, dieselbe Funktion wie
// in regenerateBuilding), und die Vorschau zeigt Wohnungen, Kerne und Wände eines Wohngeschosses maßstäblich.
// Die Engine wird erst beim ersten Bedarf nachgeladen (eigener Chunk); Ergebnisse werden je Abschnitt zwischengespeichert.
import type { BlockPlanConfig } from '@plotra/engine/types';
import { getVariant } from '@plotra/engine/typologies';
import type { Block, BuildingObject, MeshData } from '../types';
import { extractFloor } from './floorPlan';
import { emptyShape, type ThumbShape } from './planThumbs';

type Engine = typeof import('@plotra/engine');
let enginePromise: Promise<Engine> | null = null;
const loadEngine = () => (enginePromise ??= import('@plotra/engine'));

export interface DivisionPreviewInput {
  block: Pick<Block, 'centerline' | 'numberOfFloors' | 'firstFloorHeight' | 'floorHeight' | 'floorFunctionIds' | 'isFlipped' | 'zOffset'> & { coveredSides?: unknown; widths?: number[] };
  blockIndex: number;
  width: number;
  startGable: boolean;
  endGable: boolean;
  cfg: BlockPlanConfig;
  variants: { typologyId: string; variantId: string }[];
}

const cache = new Map<string, ThumbShape>();
const CACHE_MAX = 400;

export const variantKey = (v: { typologyId: string; variantId: string }) => `${v.typologyId}/${v.variantId}`;

function sectionKey(i: DivisionPreviewInput): string {
  const b = i.block;
  return JSON.stringify([
    b.centerline.map((p) => [Math.round(p.x * 100), Math.round(p.y * 100)]),
    b.numberOfFloors,
    b.firstFloorHeight,
    b.floorHeight,
    b.isFlipped,
    b.coveredSides ?? null,
    b.widths ?? null,
    i.width,
    i.startGable,
    i.endGable,
    i.cfg
  ]);
}

/** erstes Wohngeschoss einer Abschnittsauslegung (über einem gewerblichen Erdgeschoss das erste Obergeschoss) */
function firstUnitFloor(meshDatas: MeshData[]): number {
  const fl = new Set<number>();
  for (const m of meshDatas) if (m.properties.type === 'apartment' && typeof m.properties.floorIndex === 'number') fl.add(m.properties.floorIndex);
  const s = [...fl].sort((a, b) => a - b);
  return s.find((f) => f >= 1) ?? s[0] ?? 1;
}

/** Zeichnung (gebäudelokale Meter) eines Wohngeschosses aus den meshDatas einer Abschnittsauslegung */
export function shapeFromMeshDatas(meshDatas: MeshData[]): ThumbShape {
  const fake = { detailing: { type: 'detailed', blocks: [], facadeAlignment: 'center', meshDatas } } as unknown as BuildingObject;
  const fp = extractFloor(fake, firstUnitFloor(meshDatas));
  if (!fp) return emptyShape();
  return { outline: fp.outline, units: fp.units.map((u) => ({ ring: u.ring, type: u.type })), cores: fp.cores, walls: [] };
}

/** Zeichnungen aller Varianten eines Abschnitts (Schlüssel: variantKey) */
export async function divisionShapes(input: DivisionPreviewInput): Promise<Map<string, ThumbShape>> {
  const eng = await loadEngine();
  const sk = sectionKey(input);
  const out = new Map<string, ThumbShape>();
  const b = input.block;
  for (const v of input.variants) {
    const key = `${sk}|${variantKey(v)}`;
    let shape = cache.get(key);
    if (!shape) {
      try {
        const units = getVariant(v.typologyId, v.variantId).units;
        const plan = eng.planBlock({
          centerline: b.centerline.map((p) => ({ x: p.x, y: p.y })),
          width: b.widths?.[0] ?? input.width,
          ...(b.widths?.length ? { widths: b.widths } : {}),
          typologyId: v.typologyId,
          variantId: v.variantId,
          units,
          numberOfFloors: Math.max(2, b.numberOfFloors),
          firstFloorHeight: b.firstFloorHeight,
          floorHeight: b.floorHeight,
          floorFunctionIds: b.floorFunctionIds?.length ? b.floorFunctionIds : ['apartments'],
          startGable: input.startGable,
          endGable: input.endGable,
          blockIndex: input.blockIndex,
          buildingId: 'preview',
          cfg: { ...eng.DEFAULT_BLOCK_PLAN_CONFIG, ...input.cfg },
          zOffset: 0,
          flipped: b.isFlipped ?? undefined,
          covered: (b.coveredSides as never) ?? undefined
        });
        shape = shapeFromMeshDatas(plan.meshDatas as unknown as MeshData[]);
      } catch {
        shape = emptyShape();
      }
      if (cache.size > CACHE_MAX) cache.clear();
      cache.set(key, shape);
    }
    out.set(variantKey(v), shape);
  }
  return out;
}
