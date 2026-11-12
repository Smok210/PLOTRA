import type { BlockPlanConfig, GenerateOnParcelInputs, GlobalInputs, ParkingConfig, TargetUnitDistribution } from './types.js';

export const DEFAULT_BLOCK_PLAN_CONFIG: BlockPlanConfig = {
  outerWallThickness: 0.5,
  coreSeparatingWallThickness: 0.3,
  shaftWallThickness: 0.3,
  unitSeparatingWallThickness: 0.2,
  landingDepth: 2,
};

export const DEFAULT_PARKING_CONFIG: ParkingConfig = {
  standardParkingDepth: 5,
  standardParkingWidth: 2.5,
  standardDrivewayDepth: 6,
  parkingSizeGround: 25,
  parkingSizeUnderGround: 30,
  parkingSizeParkingHouse: 30,
  maxParkingRatio: 0.5,
};

export const DEFAULT_UNIT_DISTRIBUTION: TargetUnitDistribution = {
  targetDistribution: [
    { name: 'Studio', percentage: 0 },
    { name: '1-bed', percentage: 40 },
    { name: '2-bed', percentage: 40 },
    { name: '3-bed', percentage: 20 },
    { name: '4-bed', percentage: 0 },
  ],
};

export const DEFAULT_INPUTS: GenerateOnParcelInputs = {
  volumePriority: 'targets',
  targetFloorAreaRatio: 3,
  averageNumberOfFloorsMin: 5,
  averageNumberOfFloorsMax: 12,
  maxHeight: 100,
  targetParkingRatio: 0.3,
  siteDivisionActive: false,
  streetWidth: 15,
  typicalBlockSideLengthTop: 120,
  typicalBlockSideLengthBot: 60,
  parkingSolution: ['underCourtyardParking', 'undergroundParking'],
  firstFloorHeight: 4,
  floorHeight: 3.2,
  pointHouseBuildings: false,
  slabBuildings: false,
  lShapedBuildings: false,
  uShapedBuildings: false,
  oShapedBuildings: false,
  slabDepth: 13,
  lDepth: 13,
  uDepth: 13,
  oDepth: 13,
  pointHouseVariant: 'pointHouse18m',
  targetUnitDistribution: DEFAULT_UNIT_DISTRIBUTION,
};

export function resolveInputs(inputs: Partial<GenerateOnParcelInputs> | undefined): GenerateOnParcelInputs {
  const r = { ...DEFAULT_INPUTS, ...(inputs ?? {}) } as GenerateOnParcelInputs;
  if (!r.targetUnitDistribution?.targetDistribution?.length) r.targetUnitDistribution = DEFAULT_UNIT_DISTRIBUTION;
  if (!Array.isArray(r.parkingSolution)) r.parkingSolution = DEFAULT_INPUTS.parkingSolution;
  return r;
}

export function resolveGlobalInputs(g: Partial<GlobalInputs> | undefined): GlobalInputs {
  return {
    blockPlanConfig: { ...DEFAULT_BLOCK_PLAN_CONFIG, ...(g?.blockPlanConfig ?? {}) },
    parkingConfig: { ...DEFAULT_PARKING_CONFIG, ...(g?.parkingConfig ?? {}) },
  };
}

/** Planning constants of the generator. */
export const PLAN = {
  /** Minimum straight block length (m). */
  minBlock: 15,
  /** Absolute minimum when a run cannot be split otherwise. */
  minBlockRelaxed: 14,
  maxBlock: 28,
  preferredBlock: 21,
  /** Total centreline length of a corner block (two legs of 11.35 m). */
  cornerBlockLength: 22.7,
  /** Clear gap between a building end and the face of a neighbouring building (4.5 m). */
  minGap: 4.5,
  /** Facing distance between parallel facades of different buildings / courtyard minimum. */
  minFacing: 12,
  /** Minimum clear distance between two point houses. */
  minPointGap: 14,
  /**
   * Core (staircase + lift) length along the block. Gemeinsamer querliegender Kern von Engine und Grundrissgenerator
   * (Büro-Vorgabe 12.11.2026, Kernart 'stairQuer+lift' in packages/floorplan/src/gen/floor/coreBaustein.ts): 5,125 m an
   * der Fassade = coreLength + 2 × shaftWallThickness (0,3).
   */
  coreLength: 4.525,
  /**
   * Stair flight depth (core depth = landing + flight + shaft wall). Gemeinsamer Kern: 6,0 m tief ab Wandachse der
   * Fassade = 5,85 m ab Innenkante der 0,5-m-Außenwand (2,0 Podest + 3,55 + 0,3).
   * Wert für den Aufzug für Krankentragen (oberster Fußboden > stretcherLiftAboveM).
   */
  stairFlightDepth: 3.55,
  /** wie stairFlightDepth, mit dem kleineren barrierefreien Aufzug (Kerntiefe 5,75 m ab Wandachse = 5,6 m ab Innenkante) */
  stairFlightDepthSmallLift: 3.3,
  /**
   * Längskern für Zweispänner (Büro-Vorgabe 12.11.2026, Kernart 'stairLaengs+lift'): 3,125 m an der Fassade
   * = laengsCoreLength + 2 × shaftWallThickness; Tiefe ab Innenkante der Außenwand 7,85 m (barrierefreier Aufzug)
   * bzw. 8,475 m (Krankentrage) = landingDepth (2,0) + laengsFlightDepth… + shaftWallThickness (0,3).
   */
  laengsCoreLength: 2.525,
  laengsFlightDepthSmallLift: 5.55,
  laengsFlightDepth: 6.175,
  /** Aufzug für Krankentragen, wenn der Fußboden des obersten Geschosses höher liegt (m; § 39 Abs. 4 SächsBO, Art. 37 Abs. 4 BayBO) */
  stretcherLiftAboveM: 13,
  /** Der Längskern braucht hinter sich mindestens so viel Tiefe (m) bis zur Gegenfassade; sonst bleibt der Querkern */
  laengsMinRest: 2.5,
  /** Generic_straight block lengths. */
  genericBlock: 11,
  /** Tree spacing and free-area per tree. */
  treeAreaPerTree: 600,
  treeSpacing: 7,
};
