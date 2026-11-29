import { PRIVACY_POLICY_DE, TERMS_OF_USE_DE } from './legal.js';
/** Default values for new projects, scenarios and settings. */

export const DEFAULT_GLOBAL_INPUTS = {
  blockPlanConfig: {
    outerWallThickness: 0.5,
    coreSeparatingWallThickness: 0.3,
    shaftWallThickness: 0.3,
    unitSeparatingWallThickness: 0.2,
    landingDepth: 2,
  },
  parkingConfig: {
    standardParkingDepth: 5,
    standardParkingWidth: 2.5,
    standardDrivewayDepth: 6,
    parkingSizeGround: 25,
    parkingSizeUnderGround: 30,
    parkingSizeParkingHouse: 30,
    maxParkingRatio: 0.5,
  },
};

export const DEFAULT_BUILDING_FUNCTIONS = [
  { id: 'commercial', name: 'Commercial', color: '#9c8ad0' },
  { id: 'apartments', name: 'Apartments', color: '#e6e0f4' },
];

export const DEFAULT_UNIT_DISTRIBUTION_SETTINGS = {
  areaSpans: [
    { name: 'Studio', areaSpan: { t0: 20, t1: 35 } },
    { name: '1-bed', areaSpan: { t0: 35, t1: 50 } },
    { name: '2-bed', areaSpan: { t0: 50, t1: 75 } },
    { name: '3-bed', areaSpan: { t0: 75, t1: 95 } },
    { name: '4-bed', areaSpan: { t0: 95, t1: 130 } },
  ],
  unitTypeOrder: ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'],
};

export const DEFAULT_USER_SETTINGS = {
  language: 'EN',
  projectDefaults: DEFAULT_GLOBAL_INPUTS,
  onboarding: { firstBuildingGuideCompleted: false },
  aiChatMode: 'ask-for-approval',
  /** Kartenebenen im Hintergrund vorladen (Dok. 56 §3) */
  preloadLayers: 'all',
};

export const DEFAULT_MARKETING_CONSENT = {
  newsletterOptIn: false,
  personalizedEmailsOptIn: false,
  partnerOptIn: false,
};

export const CONTRACTS = {
  'terms-of-use': {
    type: 'terms-of-use',
    version: '2026-11-29',
    title: 'Nutzungsbedingungen',
    url: 'https://app.plotra.ai/terms-and-conditions',
    content: TERMS_OF_USE_DE,
  },
  'privacy-policy': {
    type: 'privacy-policy',
    version: '2026-11-29',
    title: 'Datenschutzerklärung',
    url: 'https://app.plotra.ai/privacy-policy',
    content: PRIVACY_POLICY_DE,
  },
} as const;
