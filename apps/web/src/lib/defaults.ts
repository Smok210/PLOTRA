import type { GlobalInputs } from './types';

import { PAL } from './palette.gen';
import { USES, USE_ORDER } from '@plotra/engine/uses';
import type { BuildingFunction } from './types';
/** Standard-Projektparameter. */
export const DEFAULT_GLOBAL_INPUTS: GlobalInputs = {
  blockPlanConfig: {
    outerWallThickness: 0.5,
    coreSeparatingWallThickness: 0.3,
    shaftWallThickness: 0.3,
    unitSeparatingWallThickness: 0.2,
    landingDepth: 2,
    // Typologie-Tiefen des Generators als Bürostandard (Dok. 74 §12; vorher je Zone im Generator)
    slabDepth: 13,
    lDepth: 13,
    uDepth: 13,
    oDepth: 13,
    pointHouseSize: 18
  },
  parkingConfig: {
    standardParkingDepth: 5,
    standardParkingWidth: 2.5,
    standardDrivewayDepth: 6,
    parkingSizeGround: 25,
    parkingSizeUnderGround: 30,
    parkingSizeParkingHouse: 30,
    maxParkingRatio: 0.5
  }
};

export interface ParamDef {
  group: 'blockPlanConfig' | 'parkingConfig';
  key: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
}

export const PROJECT_DEFAULT_PARAMS: { title: string; params: ParamDef[] }[] = [
  {
    title: 'Type plan configuration',
    params: [
      { group: 'blockPlanConfig', key: 'outerWallThickness', label: 'Outer wall thickness', unit: 'm', min: 0.2, max: 1, step: 0.05 },
      { group: 'blockPlanConfig', key: 'shaftWallThickness', label: 'Shaft wall thickness', unit: 'm', min: 0.1, max: 0.6, step: 0.05 },
      { group: 'blockPlanConfig', key: 'coreSeparatingWallThickness', label: 'Core separating wall thickness', unit: 'm', min: 0.1, max: 0.6, step: 0.05 },
      { group: 'blockPlanConfig', key: 'unitSeparatingWallThickness', label: 'Unit separating wall thickness', unit: 'm', min: 0.1, max: 0.6, step: 0.05 },
      { group: 'blockPlanConfig', key: 'landingDepth', label: 'Landing depth', unit: 'm', min: 1, max: 4, step: 0.1 }
    ]
  },
  {
    title: 'Building depths for generating',
    params: [
      { group: 'blockPlanConfig', key: 'slabDepth', label: 'Slab depth', unit: 'm', min: 6, max: 30, step: 0.5 },
      { group: 'blockPlanConfig', key: 'lDepth', label: 'L depth', unit: 'm', min: 6, max: 30, step: 0.5 },
      { group: 'blockPlanConfig', key: 'uDepth', label: 'U depth', unit: 'm', min: 6, max: 30, step: 0.5 },
      { group: 'blockPlanConfig', key: 'oDepth', label: 'O depth', unit: 'm', min: 6, max: 30, step: 0.5 },
      { group: 'blockPlanConfig', key: 'pointHouseSize', label: 'Point house size', unit: 'm', min: 16, max: 18, step: 1 }
    ]
  },
  {
    title: 'Parking configuration',
    params: [
      { group: 'parkingConfig', key: 'standardParkingDepth', label: 'Parking spot length', unit: 'm', min: 4, max: 7, step: 0.1 },
      { group: 'parkingConfig', key: 'standardParkingWidth', label: 'Parking spot width', unit: 'm', min: 2, max: 4, step: 0.1 },
      { group: 'parkingConfig', key: 'standardDrivewayDepth', label: 'Driveway width', unit: 'm', min: 3, max: 10, step: 0.1 },
      { group: 'parkingConfig', key: 'parkingSizeGround', label: 'Area per parking spot: Surface', unit: 'm²', min: 10, max: 50, step: 1 },
      { group: 'parkingConfig', key: 'parkingSizeUnderGround', label: 'Area per parking spot: Underground', unit: 'm²', min: 10, max: 60, step: 1 },
      { group: 'parkingConfig', key: 'parkingSizeParkingHouse', label: 'Area per parking spot: Underground garage', unit: 'm²', min: 10, max: 60, step: 1 }
    ]
  }
];

/** Nutzungsarten (30.11.2026, aus dem Farbkonzept): Wohnen Sunrise 50, Büro Indigo 50, Handel/Gewerbe Petrol 100,
 * Gemeinbedarf Kartengrün, Sonderbau Indigo 25, Technik/Garage Graphit 50. Wohnen und Gewerbe unterscheiden sich in Farbton
 * und Helligkeit. Ältere gespeicherte Farben ordnet normalizeFunctionColors nach Namen neu zu. */
export const USE_COLORS = {
  residential: PAL.useResidential,
  office: PAL.useOffice,
  retail: PAL.useRetail,
  civic: PAL.useCivic,
  special: PAL.useSpecial,
  technical: PAL.useTechnical
} as const;

/**
 * Nutzungskatalog (Dok. 121 §4, packages/engine/src/uses.ts) als Nutzungsliste der App: feste Kennung, Name und Farbe aus der Marke.
 * Wohnen behält den bisherigen Namen „Apartments“.
 */
export const CATALOG_FUNCTIONS: BuildingFunction[] = USE_ORDER.map((id) => ({
  id,
  name: id === 'apartments' ? 'Apartments' : USES[id].name,
  color: (PAL as Record<string, string>)[USES[id].colorToken] ?? PAL.useSpecial,
  catalog: true
}));

/**
 * Nutzungsliste des Projekts: Katalog zuerst (ein Eintrag des Projekts mit derselben Kennung ersetzt ihn – umbenannt, umgefärbt),
 * danach die übrigen Nutzungen des Projekts (Gewerbe, Sonstige, eigene) in ihrer Reihenfolge.
 */
export function mergeBuildingFunctions(project: BuildingFunction[]): BuildingFunction[] {
  const own = new Map(project.map((f) => [f.id, f]));
  const cat = CATALOG_FUNCTIONS.map((c) => (own.has(c.id) ? { ...own.get(c.id)!, catalog: false } : c));
  const ids = new Set(cat.map((c) => c.id));
  return [...cat, ...project.filter((f) => !ids.has(f.id))];
}

/** Auswahl im Projektdialog: die sechs Nutzungsfarben */
export const FUNCTION_SWATCHES = Object.values(USE_COLORS);

export const DEFAULT_BUILDING_FUNCTIONS = [
  { id: 'apartments', name: 'Apartments', color: USE_COLORS.residential },
  { id: 'commercial', name: 'Commercial', color: USE_COLORS.retail },
  { id: 'other', name: 'Other', color: USE_COLORS.technical }
];

const USE_SET = new Set<string>(FUNCTION_SWATCHES.map((c) => c.toUpperCase()));
const USE_BY_HINT: [RegExp, string][] = [
  [/apart|wohn|resid|living/i, USE_COLORS.residential],
  [/office|büro|buero|dienst|service/i, USE_COLORS.office],
  [/commerc|retail|gewerbe|handel|shop|laden|gastro/i, USE_COLORS.retail],
  [/civic|social|sozial|kita|schule|school|gemein|public|öffentl/i, USE_COLORS.civic],
  [/hotel|sonder|special|kultur|culture/i, USE_COLORS.special],
  [/garage|park|technik|tech|other|sonstig|neben/i, USE_COLORS.technical]
];

/**
 * Gespeicherte Nutzungsfarben aus älteren Farbständen (Weiß, Frost, French Gray …) auf die Nutzungsfarben abbilden.
 * Bereits gewählte Nutzungsfarben bleiben; sonst nach Kennung/Name, zuletzt der Reihe nach.
 */
export function normalizeFunctionColors<T extends { id: string; name: string; color: string }>(list: T[]): T[] {
  const pool = FUNCTION_SWATCHES;
  return list.map((f, i) => {
    if (f.color && USE_SET.has(f.color.toUpperCase())) return f;
    const hint = USE_BY_HINT.find(([re]) => re.test(f.id) || re.test(f.name));
    return { ...f, color: hint ? hint[1] : pool[i % pool.length] };
  });
}
