import type { GlobalInputs } from './types';

import { PAL } from './palette.gen';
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

/** Farben für Gebäudefunktionen: Stufen von Frost, Fog, French Gray und Graphite (Markenpalette, Stufe 4). */
export const FUNCTION_SWATCHES = [
  PAL.white, PAL.frost25, PAL.frost50, PAL.frost75, PAL.frost100, PAL.fog10, PAL.fog25, PAL.fog50, PAL.fog75, PAL.fog100, PAL.mist, PAL.frenchgray10,
  PAL.frenchgray25, PAL.frenchgray50, PAL.frenchgray75, PAL.frenchgray100, PAL.steel, PAL.graphite10, PAL.graphite25, PAL.graphite50, PAL.frost10, PAL.fog25, PAL.white
];

export const DEFAULT_BUILDING_FUNCTIONS = [
  // Designsystem D: Gebäude neutral – Wohnen weiß, Gewerbe Flieder-hell, Sonstiges hellgrau
  { id: 'apartments', name: 'Apartments', color: PAL.white },
  { id: 'commercial', name: 'Commercial', color: PAL.frenchgray50 },
  { id: 'other', name: 'Other', color: PAL.fog25 }
];
