/**
 * Bewegungsflächen und Mindestabstände von Möbeln (Dok. 58) – Normwerte als Daten, Geometrie und Prüfung.
 *
 * Rein, ohne Zustand: läuft im Browser (Live-Einblendung und Live-Befunde im Grundriss-Editor) und auf dem Server (Prüfung
 * bearbeiteter Grundrisse). Hier stehen nur Werte aus Norm und Fachliteratur (DIN 18022, VDI 6000-1, Raumpilot Grundlagen,
 * DIN 18040-2) mit Fundstelle. PLOTRA-eigene Annahmen und Verschärfungen (z. B. Couchtisch 40 cm vor dem Sofa) gehören nicht
 * hierher, sondern in die Server-Prüfung (apps/api/src/lib/planCheck.ts) – Nutzerfestlegung 16.11.2026.
 *
 * Rahmen eines Möbels wie im Bauteilmodell: Ursprung Mitte der Rückseite, x längs (Breite w), y in die Tiefe (d); die Vorderseite
 * liegt bei y = d. Bewegungsflächen beziehen sich auf eine Kante: vorn (y = d), hinten (y = 0), links (x = −w/2), rechts (x = +w/2).
 * Gemessen wird ab der Stellfläche (Möbelrechteck des Katalogs bzw. des Generators) bis zur fertigen Wandoberfläche (Achse ± halbe
 * Stärke, Vorsatzschalen) bzw. zur Stellfläche eines anderen Möbels. Bewegungsflächen dürfen sich überlagern (VDI 6000-1, 111:14;
 * DIN 18040-2 5.2/5.4/5.5.2); Glieder einer Gruppe (Esstisch + Stühle, Sofa + Couchtisch, Schreibtisch + Stuhl) prüfen nicht
 * gegeneinander.
 */

export type CPt = [number, number];
export type ClearanceMode = 'standard' | 'BF' | 'R';
export type ClearanceSeverity = 'error' | 'hint';
export type ZoneEdge = 'front' | 'back' | 'left' | 'right';

/* ---------------- Modell (Ausschnitt des Bauteilmodells, floorPlanDto.ts FpModel) ---------------- */

export interface CWall { id: string; a: CPt; b: CPt; thickness: number; kind: string; roomLeft?: string; roomRight?: string }
export interface CDoor { id: string; wallId: string; t: number; width: number; clearWidth?: number; hinge?: 'a' | 'b'; swing?: 'in' | 'out' | 'sliding'; swingInto?: string | null; kind?: string }
export interface CWindow { id: string; wallId: string; t: number; width: number; sill?: number; frenchDoor?: boolean }
export interface COpening { id: string; wallId: string; t: number; width: number }
export interface CFurniture { id: string; type: string; roomId?: string; refWallId: string | null; t: number; offset: number; rotation: number; w: number; d: number; group?: string }
export interface CRoom { id: string; type: string; at: CPt }
export interface CLining { id: string; poly: CPt[] }
export interface CPart { walls: CWall[]; doors: CDoor[]; windows: CWindow[]; openings?: COpening[]; furniture: CFurniture[]; rooms: CRoom[]; linings?: CLining[] }

/* ---------------- Daten (Dok. 58 §1–2) ---------------- */

export interface ZoneRule {
  /** Mindesttiefe (Fehler bei Unterschreitung) */
  min: number;
  /** empfohlene Tiefe (Hinweis bei Unterschreitung) */
  rec?: number;
  /** feste Breite mittig zur Kante (WC 0,80 m bei 0,40 m Becken); fehlt = ganze Kante */
  width?: number;
  /**
   * Fläche mit fester Breite darf längs der Kante seitlich versetzt liegen, solange sie mindestens so viel (m) der Kante erreicht –
   * Einstieg in Dusche und Wanne auch schräg vor dem Objekt (Nutzer 11.12.2026: Dusche in der Ecke, WC bzw. Waschtisch mit 20 cm
   * Abstand an der Seitenwand davor – die gängige Anordnung kleiner Bäder, sonst immer ein Befund)
   */
  slide?: number;
  /** Mindesttiefe bis zur Wand, wenn sie von `min` (bis zu Möbeln) abweicht (Esstisch: 0,30 zur Wand, 0,70 zum Möbel) */
  wall?: number;
}
export interface ZoneDef {
  id: string;
  edge: ZoneEdge;
  rule: { standard: ZoneRule } & Partial<Record<Exclude<ClearanceMode, 'standard'>, ZoneRule>>;
  src: string;
  srcBF?: string;
}
export interface SideDef {
  /** seitlicher Mindestabstand Stellfläche – Wand; `wallBoth` bei Wänden auf beiden Seiten */
  wall: number;
  wallBoth?: number;
  /** seitlicher Mindestabstand zu anderen Sanitärobjekten je Familie */
  obj: Partial<Record<ClearanceFamily, number>>;
  src: string;
}
export type ClearanceFamily = 'bed' | 'wardrobe' | 'desk' | 'dining' | 'sofa' | 'armchair' | 'coffee' | 'chair' | 'kitchen' | 'island' | 'wc' | 'basin' | 'shower' | 'tub' | 'washer';
export interface ClearanceDef {
  family: ClearanceFamily;
  /** Name für Meldungen (deutsch, mit Artikel im Dativ: „vor dem Bett“) */
  dat_de: string;
  zones: ZoneDef[];
  /** Bett: Längsseiten links/rechts; die größere Anforderung gilt für die Seite mit mehr Platz (eine Seite darf an der Wand stehen) */
  bedSides?: { standard: { min: [number, number]; rec?: [number, number] } } & Partial<Record<Exclude<ClearanceMode, 'standard'>, { min: [number, number]; rec?: [number, number] }>>;
  bedSrc?: string;
  /**
   * Esstisch: Bewegungsfläche nur an den Stuhlseiten, hinter der Stuhlzone (`chair` ab Tischkante, Raumpilot 50–55 cm):
   * `wall` bis zur Wand, `obj` bis zu anderen Möbeln. Stirnseiten ohne Stühle dürfen an der Wand stehen (Nutzervorgabe 18.11.2026).
   */
  dining?: { wall: number; obj: number; chair: number; src: string };
  side?: SideDef;
  /** Abstand der Stellfläche zur Türleibung (Küche, Bad, WC) */
  doorReveal?: { min: number; src: string };
}

const RP_ALLG = 'Raumpilot G 45:308';
const BF_MOEBEL = 'DIN 18040-2 5.4';
const BF_BAD = 'DIN 18040-2 5.5.2';
const VDI_T4 = 'VDI 6000-1 Tab. 4';
const SIDE_SRC = 'DIN 18022 Tab. 3, VDI 6000-1 Tab. 5';
const REVEAL = { min: 0.1, src: 'DIN 18022 3.5/4.3' };
const SAN_OBJ = (v: number, wet: number): Partial<Record<ClearanceFamily, number>> => ({ wc: v, basin: v, shower: wet, tub: wet, washer: wet });

const front = (rule: ZoneDef['rule'], src: string, srcBF?: string, id = 'vorn'): ZoneDef => ({ id, edge: 'front', rule, src, ...(srcBF ? { srcBF } : {}) });
const MOEBEL_VORN = (src: string): ZoneDef => front({ standard: { min: 0.7, rec: 0.9 }, BF: { min: 0.9 }, R: { min: 1.5 } }, src, BF_MOEBEL);
const BAD_VORN = (std: ZoneRule, src: string): ZoneDef => front({ standard: std, BF: { min: 1.2, width: 1.2 }, R: { min: 1.5, width: 1.5 } }, src, BF_BAD);

const wardrobe: ClearanceDef = { family: 'wardrobe', dat_de: 'dem Schrank', zones: [MOEBEL_VORN(RP_ALLG)] };
const basin = (dat: string, width: number): ClearanceDef => ({
  family: 'basin', dat_de: dat, zones: [BAD_VORN({ min: 0.6, rec: 0.75, width }, VDI_T4)],
  side: { wall: 0.2, obj: { wc: 0.2, basin: 0.2, shower: 0.2, tub: 0.2, washer: 0.2 }, src: SIDE_SRC }, doorReveal: REVEAL
});

/** Werte je Möbeltyp des Katalogs bzw. des Generators (Dok. 58 §1 Tabellen 1.1–1.3, §2) */
export const CLEARANCES: Readonly<Record<string, ClearanceDef>> = {
  'bett-einzel': {
    family: 'bed', dat_de: 'dem Bett', zones: [{ id: 'fuss', edge: 'front', rule: { standard: { min: 0.7, rec: 0.9 } }, src: 'Raumpilot G 45:237' }],
    bedSides: { standard: { min: [0.7, 0], rec: [0.9, 0] }, BF: { min: [1.2, 0.9] }, R: { min: [1.5, 1.2] } }, bedSrc: 'Raumpilot G 45:236–237'
  },
  'bett-doppel': {
    family: 'bed', dat_de: 'dem Bett', zones: [{ id: 'fuss', edge: 'front', rule: { standard: { min: 0.7, rec: 0.9 } }, src: 'Raumpilot G 45:237' }],
    bedSides: { standard: { min: [0.7, 0.7], rec: [0.9, 0.9] }, BF: { min: [1.2, 0.9] }, R: { min: [1.5, 1.2] } }, bedSrc: 'Raumpilot G 45:237, 45:308'
  },
  kleiderschrank: wardrobe,
  einbauschrank: wardrobe,
  schreibtisch: { family: 'desk', dat_de: 'dem Schreibtisch', zones: [front({ standard: { min: 0.7, rec: 1.0 }, BF: { min: 0.9 }, R: { min: 1.5 } }, 'Raumpilot G 45:236, 45:381', BF_MOEBEL)] },
  sofa: { family: 'sofa', dat_de: 'dem Sofa', zones: [MOEBEL_VORN(RP_ALLG)] },
  sessel: { family: 'armchair', dat_de: 'dem Sessel', zones: [MOEBEL_VORN(RP_ALLG)] },
  couchtisch: { family: 'coffee', dat_de: 'dem Couchtisch', zones: [] },
  // neue Katalogmöbel (Nutzer 13.12.2026): Ecksofa wie Sofa; Sitzgruppe mit Wegen innen ohne eigene Fläche; Sideboard, Kommode, Regal
  // wie Schränke; Nachttisch ohne Fläche; Bartresen mit Hockern: 0,70 m hinter den Hockern (wie Stühle am Esstisch, Raumpilot G 45:219)
  ecksofa: { family: 'sofa', dat_de: 'dem Ecksofa', zones: [MOEBEL_VORN(RP_ALLG)] },
  sitzgruppe: { family: 'sofa', dat_de: 'der Sitzgruppe', zones: [] },
  sideboard: { ...wardrobe, dat_de: 'dem Sideboard' },
  kommode: { ...wardrobe, dat_de: 'der Kommode' },
  regal: { ...wardrobe, dat_de: 'dem Regal' },
  nachttisch: { family: 'coffee', dat_de: 'dem Nachttisch', zones: [] },
  bartresen: { family: 'desk', dat_de: 'dem Bartresen', zones: [front({ standard: { min: 0.7 } }, 'Raumpilot G 45:219–220')] },
  stuhl: { family: 'chair', dat_de: 'dem Stuhl', zones: [] },
  esstisch: { family: 'dining', dat_de: 'dem Esstisch', zones: [], dining: { wall: 0.3, obj: 0.7, chair: 0.5, src: 'Raumpilot G 45:219–220' } },
  // Küche: 1,20 m vor der Zeile (DIN 18022 Tab. 1); keine Empfehlung 1,50 – Nutzer 11.12.2026: Bewegungsfläche vor Küchen 120 cm
  kuechenzeile: { family: 'kitchen', dat_de: 'der Küchenzeile', zones: [front({ standard: { min: 1.2 }, BF: { min: 1.2 }, R: { min: 1.5 } }, 'DIN 18022 Tab. 1', 'DIN 18040-2 5.4')], doorReveal: REVEAL },
  kochinsel: {
    family: 'island', dat_de: 'der Kochinsel',
    zones: [
      front({ standard: { min: 1.2 }, R: { min: 1.5 } }, 'DIN 18022 3.5, Raumpilot G 45:209', 'DIN 18040-2 5.4'),
      { id: 'hinten', edge: 'back', rule: { standard: { min: 1.2 }, R: { min: 1.5 } }, src: 'DIN 18022 3.5, Raumpilot G 45:209', srcBF: 'DIN 18040-2 5.4' }
    ]
  },
  wc: { family: 'wc', dat_de: 'dem WC', zones: [BAD_VORN({ min: 0.6, rec: 0.75, width: 0.8 }, VDI_T4)], side: { wall: 0.2, wallBoth: 0.25, obj: SAN_OBJ(0.2, 0.2), src: SIDE_SRC }, doorReveal: REVEAL },
  waschtisch: basin('dem Waschtisch', 0.8),
  handwaschbecken: basin('dem Handwaschbecken', 0.7),
  dusche: { family: 'shower', dat_de: 'der Dusche', zones: [BAD_VORN({ min: 0.75, width: 0.8, slide: 0.3 }, VDI_T4)], side: { wall: 0, obj: SAN_OBJ(0.2, 0), src: SIDE_SRC }, doorReveal: REVEAL },
  badewanne: { family: 'tub', dat_de: 'der Badewanne', zones: [BAD_VORN({ min: 0.75, width: 0.8, slide: 0.3 }, VDI_T4)], side: { wall: 0, obj: SAN_OBJ(0.2, 0), src: SIDE_SRC }, doorReveal: REVEAL },
  waschmaschine: { family: 'washer', dat_de: 'der Waschmaschine', zones: [front({ standard: { min: 0.9, width: 0.8 } }, 'VDI 6000-1 Tab. 4, Raumpilot G 45:268')], side: { wall: 0, obj: SAN_OBJ(0.2, 0), src: SIDE_SRC }, doorReveal: REVEAL }
};

/**
 * Stellflächen (Möbelmaße b × t in m) nach Dok. 58 §1 – gemeinsame Quelle für den Möblierungsgenerator
 * (packages/floorplan/src/export/furnish.ts) und den Katalog des Editors (apps/web planFurniture.ts).
 */
export const STELLMASSE = {
  /** Betten: Länge ca. 2,05–2,20 m, Einzelbett 0,90 m, Doppelbett 1,60–1,80 m (Raumpilot G 45:236) */
  bett: { laenge: 2.05, einzel: 0.9, doppel: 1.8, doppelMin: 1.6, src: 'Raumpilot G 45:236' },
  /** Kleiderschrank: je Person ≥ 1,10 m breit, 0,60–0,65 m tief (Raumpilot G 45:236) */
  schrank: { tiefe: 0.6, jePerson: 1.1, src: 'Raumpilot G 45:236' },
  /** Arbeitstisch ≥ 0,80 × 0,55 m (Raumpilot G 45:236); Büro-Stuhl 0,40 m */
  schreibtisch: { tiefe: 0.6, src: 'Raumpilot G 45:236' },
  /**
   * Esstisch: Tischtiefe 0,80 m, Stuhl 0,40 m mit 0,10 m Abstand (Stuhlzone 0,50 m ab Tischkante, Raumpilot 50–55 cm);
   * Tischlänge je Platzzahl aus den Mindeststellflächen Tisch + Stühle (4 P. 1,30 × 1,80, 5–6 P. 1,80 × 1,80 m); 2 P. 0,80 m.
   */
  esstisch: { tiefe: 0.8, stuhl: 0.4, stuhlAbstand: 0.1, laenge: { 2: 0.8, 4: 1.3, 6: 1.8 } as Readonly<Record<2 | 4 | 6, number>>, src: 'Raumpilot G 45:219' },
  /** Sanitärobjekte b × t (DIN 18022 Tab. 2): Einzelwaschtisch ≥ 0,60 × 0,55 m, Handwaschbecken ≥ 0,45 × 0,35 m */
  wc: [0.4, 0.6] as const,
  waschtisch: [0.6, 0.55] as const,
  handwaschbecken: [0.45, 0.35] as const,
  dusche: [0.9, 0.9] as const,
  duscheMin: [0.8, 0.8] as const,
  badewanne: [1.7, 0.75] as const,
  waschmaschine: [0.6, 0.6] as const,
  /** Küchenzeile 0,60 m tief (DIN 18022 Tab. 1) */
  kueche: { tiefe: 0.6 },
  sanitaerSrc: 'DIN 18022 Tab. 2'
} as const;
/** Tiefe eines Katalog-Essplatzes (Tisch samt Stühlen auf beiden Längsseiten), ab der die Stühle im Rechteck liegen */
const DINING_SET_DEPTH = 1.6;

/** Wendefläche je Raum (nur barrierefrei): DIN 18040-2 5.4 */
export const TURNING: Record<Exclude<ClearanceMode, 'standard'>, number> = { BF: 1.2, R: 1.5 };
/** Räume, in denen die Wendefläche verlangt ist (Wohnen, Schlafen, Küche; Bäder über die Flächen vor den Objekten) */
/**
 * Bewegungsflächen an Türen (nur rollstuhlgerecht R: DIN 18040-2 5.3.1.1/5.3.1.2 verweisen für Wohnungseingangs- und Wohnungstüren
 * auf 4.3.3.4, Bild 4 und 5; barrierefrei BF und Standard verlangen keine). Drehflügeltür: 1,50 m breit, auf der Aufschlagseite
 * 1,50 m, auf der Gegenseite 1,20 m tief, beginnend 0,50 m seitlich vom Drücker; Schiebetür: beidseitig 1,20 m tief, je 0,50 m
 * seitlich über die Öffnung hinaus (Leitfaden Barrierefreies Bauen Bd. 2, Abb. 17 a/18 a nach Bild 4/5). Die größere Tiefe 1,50 m
 * bei gegenüberliegender Wand (4.3.3.4 Absatz 2) betrifft Wände, nicht Möbel – hier zählen nur Möbel in der Fläche.
 */
const DOOR_AREA_R = { width: 1.5, swing: 1.5, other: 1.2, beside: 0.5, src: 'DIN 18040-2 4.3.3.4, 5.3.1' } as const;
const TURN_ROOMS = new Set(['WOHNEN', 'WOHNKUECHE', 'KUECHE', 'KOCHNISCHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER']);
/** Räume, in denen der Türaufschlag die Bewegungsfläche höchstens zur Hälfte überdecken darf (VDI 6000-1 9.2) */
const SANITARY_ROOMS = new Set(['BAD', 'WC']);
/** Arbeitshöhe der Küche (DIN 18022 3.4): Fensterbrüstungen darüber */
const WORKTOP_M = 0.92;
/** Rechentoleranz (Modell auf Millimeter gerundet, Dok. 58 §3.2) */
export const CLEARANCE_EPS = 0.005;
/** seitlicher Spielraum beim Messen: Wände und Möbel bündig neben einer Kante zählen nicht als Hindernis vor ihr */
const LAT_EPS = 0.01;

export const clearanceDef = (type: string): ClearanceDef | null => CLEARANCES[type] ?? null;
/** Arbeitsräume (Büro): Schreibtische nach ASR A1.2 */
const WORK_ROOMS = new Set(['BUERO', 'KOMBIZONE']);
/**
 * Schreibtisch im Büro (Dok. 121/123, ASR A1.2 Nr. 5.3): freie Bewegungsfläche am Arbeitsplatz ≥ 1,5 m² bei ≥ 1,0 m Tiefe
 * (an einem Tisch ≥ 1,5 m Breite also 1,0 m davor) – statt der Wohnwerte 0,70/1,00 m
 */
const ASR_DESK: ClearanceDef = { family: 'desk', dat_de: 'dem Arbeitsplatz', zones: [front({ standard: { min: 1.0 }, BF: { min: 1.5 }, R: { min: 1.5 } }, 'ASR A1.2 Nr. 5.3', BF_MOEBEL)] };
/** Möbel des Büro- und Beherbergungsgenerators ohne Wohn-Gegenstück */
const WORK_CLEARANCES: Readonly<Record<string, ClearanceDef>> = {
  // Besprechung: Stühle wie am Esstisch, dahinter 1,0 m Verkehrsweg (ASR A1.8 Nr. 4.2: Wege ≥ 0,875 m; Raumpilot G 45:381)
  konferenztisch: { family: 'dining', dat_de: 'dem Besprechungstisch', zones: [], dining: { wall: 0.3, obj: 0.75, chair: 0.5, src: 'ASR A1.8, Raumpilot G 45:381' } },
  stehtisch: { family: 'coffee', dat_de: 'dem Stehtisch', zones: [] },
  urinal: { family: 'wc', dat_de: 'dem Urinal', zones: [BAD_VORN({ min: 0.6, rec: 0.75, width: 0.6 }, 'ASR A4.1 Nr. 5.2, VDI 6000-2')], side: { wall: 0.2, obj: SAN_OBJ(0.2, 0.2), src: SIDE_SRC }, doorReveal: REVEAL },
  empfang: { family: 'desk', dat_de: 'dem Empfangstresen', zones: [front({ standard: { min: 1.0 } }, 'ASR A1.2 Nr. 5.3')] }
};
/** Regel eines Möbels im Raum: Schreibtische in Büroräumen nach ASR, sonst Katalog */
export const clearanceDefIn = (type: string, roomType: string | null | undefined): ClearanceDef | null =>
  type === 'schreibtisch' && roomType && WORK_ROOMS.has(roomType) ? ASR_DESK : (CLEARANCES[type] ?? WORK_CLEARANCES[type] ?? null);

/* ---------------- Geometrie ---------------- */

const wallPoint = (w: Pick<CWall, 'a' | 'b'>, t: number, off = 0): CPt => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const l = Math.hypot(dx, dy) || 1;
  const ex = dx / l, ey = dy / l;
  return [w.a[0] + ex * t - ey * off, w.a[1] + ey * t + ex * off];
};

export interface FurnitureFrame { o: CPt; u: CPt; v: CPt; w: number; d: number }
/** Rahmen eines Möbels im Modellrahmen (Mitte der Rückseite, Längs- und Tiefenrichtung); ohne Bezugswand null */
export function furnitureFrame(part: Pick<CPart, 'walls'>, f: CFurniture): FurnitureFrame | null {
  const w = f.refWallId ? part.walls.find((x) => x.id === f.refWallId) : undefined;
  if (!w || !(f.w > 0) || !(f.d > 0) || ![f.t, f.offset, f.rotation, f.w, f.d].every(Number.isFinite)) return null;
  const rad = (f.rotation * Math.PI) / 180;
  return { o: wallPoint(w, f.t, f.offset), u: [Math.cos(rad), Math.sin(rad)], v: [-Math.sin(rad), Math.cos(rad)], w: f.w, d: f.d };
}
/** Punkt im Möbelrahmen (x längs, y Tiefe) → Modellrahmen */
export const frameToModel = (fr: FurnitureFrame, x: number, y: number): CPt => [fr.o[0] + fr.u[0] * x + fr.v[0] * y, fr.o[1] + fr.u[1] * x + fr.v[1] * y];
const toFrame = (fr: FurnitureFrame, p: CPt): CPt => { const dx = p[0] - fr.o[0], dy = p[1] - fr.o[1]; return [dx * fr.u[0] + dy * fr.u[1], dx * fr.v[0] + dy * fr.v[1]]; };
const box = (fr: FurnitureFrame, x0: number, y0: number, x1: number, y1: number): CPt[] => [frameToModel(fr, x0, y0), frameToModel(fr, x1, y0), frameToModel(fr, x1, y1), frameToModel(fr, x0, y1)];
export const frameRect = (fr: FurnitureFrame): CPt[] => box(fr, -fr.w / 2, 0, fr.w / 2, fr.d);

/** Überdeckung zweier konvexer Ringe (Trennachsen): kleinste Eindringtiefe, ≤ 0 ohne Überdeckung */
export function convexOverlap(a: readonly CPt[], b: readonly CPt[]): number {
  let best = Infinity;
  for (const ring of [a, b]) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
      const nx = -(q[1] - p[1]), ny = q[0] - p[0];
      const l = Math.hypot(nx, ny);
      if (l < 1e-12) continue;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of a) { const s = (v[0] * nx + v[1] * ny) / l; a0 = Math.min(a0, s); a1 = Math.max(a1, s); }
      for (const v of b) { const s = (v[0] * nx + v[1] * ny) / l; b0 = Math.min(b0, s); b1 = Math.max(b1, s); }
      best = Math.min(best, Math.min(a1, b1) - Math.max(a0, b0));
      if (best <= 0) return best;
    }
  }
  return best;
}
const segDist = (p: CPt, a: CPt, b: CPt): number => {
  const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
  const k = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - ex * k, p[1] - a[1] - ey * k);
};
/** Abstand zweier konvexer Ringe (0 bei Überdeckung) */
export function convexDist(a: readonly CPt[], b: readonly CPt[]): number {
  if (convexOverlap(a, b) > 0) return 0;
  let best = Infinity;
  for (const [r, s] of [[a, b], [b, a]] as const) for (const p of r) for (let i = 0; i < s.length; i++) best = Math.min(best, segDist(p, s[i]!, s[(i + 1) % s.length]!));
  return best;
}
/** Ring an der Halbebene n·p ≥ c abschneiden (Sutherland–Hodgman) */
function clipHalf(poly: readonly CPt[], nx: number, ny: number, c: number): CPt[] {
  const out: CPt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
    const sp = p[0] * nx + p[1] * ny - c, sq = q[0] * nx + q[1] * ny - c;
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) { const k = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); }
  }
  return out;
}
const polyArea = (r: readonly CPt[]): number => { let s = 0; for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!; s += p[0] * q[1] - q[0] * p[1]; } return Math.abs(s) / 2; };
function inPoly(p: CPt, ring: readonly CPt[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/* ---------------- vorbereitete Hindernisse je Teilstück ---------------- */

interface Obstacle { kind: 'wall' | 'lining' | 'furniture'; id: string; ring: CPt[]; group?: string; family?: ClearanceFamily | null }
interface Swing { door: CDoor; ring: CPt[]; room: string | null }
/** Bewegungsfläche an einer Tür (DOOR_AREA_R) */
interface DoorArea { door: CDoor; ring: CPt[]; depth: number }
interface Prepared {
  walls: Obstacle[];
  bodies: Map<string, { f: CFurniture; fr: FurnitureFrame; ring: CPt[]; group: string; def: ClearanceDef | null }>;
  swings: Swing[];
  doorAreas: DoorArea[];
  roomType: Map<string, string>;
}
const SOLID = (w: CWall): boolean => w.kind !== 'virtuell' && w.thickness > 0;
/**
 * Überstand eines Wandendes über die Achse hinaus: nur wo das Ende an eine quer laufende massive Wand stößt (Ecke, T-Stoß), damit der
 * Eckwürfel gefüllt ist – bis zur Außenfläche der anderen Wand (deren halbe Dicke; wie die Nettoflächen des Generators). Ein freies
 * Wandende (z. B. Badwand neben einer Schranknische) endet an der Achse, ebenso ein Ende, an dem die Wand nur in gleicher Flucht weiter-
 * läuft (Kernwand 0,25 m → Schachtwand 0,10 m): sonst ragte ein bündig anschließendes Möbel scheinbar in die Wand.
 */
const capAt = (w: CWall, p: CPt, solid: readonly CWall[]): number => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], l = Math.hypot(dx, dy);
  let cap = 0;
  for (const o of solid) {
    if (o === w || segDist(p, o.a, o.b) > o.thickness / 2 + 1e-3) continue;
    const ox = o.b[0] - o.a[0], oy = o.b[1] - o.a[1], ol = Math.hypot(ox, oy);
    if (!(l > 0) || !(ol > 0) || Math.abs(dx * oy - dy * ox) / (l * ol) < 0.2) continue; // gleiche Flucht: kein Eckwürfel
    cap = Math.max(cap, o.thickness / 2);
  }
  return cap;
};
const groupOf = (f: Pick<CFurniture, 'id' | 'group'>): string => f.group ?? f.id;

const cache = new WeakMap<object, Prepared>();
function prepare(part: CPart): Prepared {
  const hit = cache.get(part);
  if (hit) return hit;
  const typeOfRoom = new Map(part.rooms.map((r) => [r.id, r.type] as const));
  const walls: Obstacle[] = [];
  const gapsOf = new Map<string, [number, number][]>();
  for (const g of [...part.doors, ...(part.openings ?? [])]) {
    if (!gapsOf.has(g.wallId)) gapsOf.set(g.wallId, []);
    gapsOf.get(g.wallId)!.push([g.t - g.width / 2, g.t + g.width / 2]);
  }
  const solid = part.walls.filter(SOLID);
  for (const w of solid) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (!(len > 0)) continue;
    const e = w.thickness / 2;
    const capA = capAt(w, w.a, solid), capB = capAt(w, w.b, solid);
    // Wandband ohne Türen und Wandöffnungen (dort ist die Wand nicht gebaut)
    const gaps = (gapsOf.get(w.id) ?? []).slice().sort((p, q) => p[0] - q[0]);
    let t0 = -capA;
    const pieces: [number, number][] = [];
    for (const [g0, g1] of gaps) { if (g0 > t0) pieces.push([t0, g0]); t0 = Math.max(t0, g1); }
    if (len + capB > t0) pieces.push([t0, len + capB]);
    for (const [s0, s1] of pieces) if (s1 - s0 > 1e-6) walls.push({ kind: 'wall', id: w.id, ring: [wallPoint(w, s0, -e), wallPoint(w, s1, -e), wallPoint(w, s1, e), wallPoint(w, s0, e)] });
  }
  for (const l of part.linings ?? []) if (l.poly.length >= 3) walls.push({ kind: 'lining', id: l.id, ring: l.poly });
  const bodies: Prepared['bodies'] = new Map();
  for (const f of part.furniture) {
    // WC-Kabine (Trennwände um das Becken, Bürogeschoss 16.12.2026) ist eine Umfassung, kein Stellmöbel: das Becken darin prüft sich selbst
    if (f.type === 'wc-kabine' || f.type === 'vorwand') continue;
    const fr = furnitureFrame(part, f);
    if (fr) bodies.set(f.id, { f, fr, ring: frameRect(fr), group: groupOf(f), def: clearanceDefIn(f.type, f.roomId ? typeOfRoom.get(f.roomId) : null) });
  }
  // Übereck-Küche: aneinanderstoßende Küchenzeilen sind eine Einrichtung (L- und U-Form); parallele Zeilen bleiben getrennt
  const runs = [...bodies.values()].filter((b) => b.def?.family === 'kitchen' || b.def?.family === 'island');
  for (let changed = true; changed;) {
    changed = false;
    for (const a of runs) for (const b of runs) {
      if (a === b || a.group === b.group || convexDist(a.ring, b.ring) > 0.01) continue;
      const g = a.group < b.group ? a.group : b.group;
      for (const r of runs) if (r.group === a.group || r.group === b.group) r.group = g;
      changed = true;
    }
  }
  const roomType = new Map(part.rooms.map((r) => [r.id, r.type]));
  const roomAt = new Map(part.rooms.map((r) => [r.id, r.at]));
  const swings: Swing[] = [];
  const doorAreas: DoorArea[] = [];
  for (const d of part.doors) {
    if (d.kind === 'freisitz') continue;
    const w = part.walls.find((x) => x.id === d.wallId);
    if (!w) continue;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
    const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
    // Seite des Aufschlags wie die Zeichnung (planModelDraw.ts sideOf)
    let side: 1 | -1 = 1;
    if (d.swingInto) {
      if (w.roomLeft === d.swingInto && w.roomRight !== d.swingInto) side = 1;
      else if (w.roomRight === d.swingInto && w.roomLeft !== d.swingInto) side = -1;
      else {
        const p = roomAt.get(d.swingInto), c = wallPoint(w, d.t);
        if (p) side = (p[0] - c[0]) * -ey + (p[1] - c[1]) * ex >= 0 ? 1 : -1;
      }
    }
    const cw = d.clearWidth && d.clearWidth > 0 ? d.clearWidth : d.width;
    const s = d.hinge === 'b' ? 1 : -1;
    const e = w.thickness / 2;
    const area = (t0: number, t1: number, sd: 1 | -1, depth: number): DoorArea => ({ door: d, depth, ring: [wallPoint(w, t0, sd * e), wallPoint(w, t1, sd * e), wallPoint(w, t1, sd * (e + depth)), wallPoint(w, t0, sd * (e + depth))] });
    if (d.swing === 'sliding') {
      const t0 = d.t - cw / 2 - DOOR_AREA_R.beside, t1 = d.t + cw / 2 + DOOR_AREA_R.beside;
      doorAreas.push(area(t0, t1, 1, DOOR_AREA_R.other), area(t0, t1, -1, DOOR_AREA_R.other));
      continue;
    }
    {
      // vom Drücker (Gegenseite des Bands) 0,50 m nach außen, dann 1,50 m zum Band hin
      const t0 = d.t - s * (cw / 2 + DOOR_AREA_R.beside), t1 = t0 + s * DOOR_AREA_R.width;
      doorAreas.push(area(Math.min(t0, t1), Math.max(t0, t1), side, DOOR_AREA_R.swing), area(Math.min(t0, t1), Math.max(t0, t1), side === 1 ? -1 : 1, DOOR_AREA_R.other));
    }
    const face = side * (w.thickness / 2);
    const hingeT = d.t + s * (cw / 2);
    // Viertelkreis um das Band: geschlossene Lage längs der Wand → offene Lage quer zur Wand
    const ring: CPt[] = [wallPoint(w, hingeT, face)];
    const N = 8;
    for (let k = 0; k <= N; k++) {
      const a = ((Math.PI / 2) * k) / N;
      ring.push(wallPoint(w, hingeT - s * cw * Math.cos(a), face + side * cw * Math.sin(a)));
    }
    swings.push({ door: d, ring, room: d.swingInto ?? null });
  }
  const out = { walls, bodies, swings, doorAreas, roomType };
  cache.set(part, out);
  return out;
}

/* ---------------- Bewegungsflächen eines Möbels ---------------- */

export type ZoneStatus = 'ok' | 'hint' | 'error';
export interface ZoneState {
  /** Möbel, dem die Fläche gehört */
  owner: string;
  id: string;
  edge: ZoneEdge;
  /** Fläche mit Mindesttiefe (Modellrahmen) */
  ring: CPt[];
  /** Kante mit empfohlener Tiefe (Modellrahmen), falls größer als die Mindesttiefe */
  recRing: CPt[] | null;
  /** Mindesttiefe bis zu Möbeln bzw. bis zur Wand (m) */
  min: number;
  minWall: number;
  rec: number | null;
  /** freie Tiefe bis zum nächsten Möbel bzw. zur nächsten Wand (m; Infinity = frei) */
  freeObj: number;
  freeWall: number;
  status: ZoneStatus;
  /** fehlendes Maß (m) bei Fehler bzw. Hinweis (bis zur Empfehlung) */
  missing: number;
  /** Hindernis, das die Fläche verkürzt (Möbel- oder Wand-Id) */
  blocker: string | null;
  blockerKind: Obstacle['kind'] | null;
  src: string;
}

interface ZoneSpec { id: string; edge: ZoneEdge; base: number; lat: [number, number]; showLat: [number, number]; min: number; minWall: number; rec: number | null; src: string }

/**
 * Versetzbare Fläche (ZoneRule.slide): die freie Lage längs der Kante, die der Mitte am nächsten liegt; ohne freie Lage die mit dem
 * kleinsten Fehlmaß (bei Gleichstand die mittige)
 */
function slidZone(prep: Prepared, f: CFurniture, fr: FurnitureFrame, spec: ZoneSpec, full: [number, number], wdt: number, reach: number): ZoneSpec {
  const at = (c: number): ZoneSpec => {
    // mittig: wie bisher auf die Kante begrenzt gemessen; versetzt: die ganze Breite
    const lat: [number, number] = Math.abs(c) < 1e-9 ? spec.lat : [c - wdt / 2, c + wdt / 2];
    return { ...spec, lat, showLat: [c - wdt / 2, c + wdt / 2] };
  };
  const mid = (full[0] + full[1]) / 2;
  const lo = full[0] + reach - wdt / 2, hi = full[1] - reach + wdt / 2;
  let best = at(0);
  const s0 = zoneState(prep, f, fr, best);
  if (s0.status !== 'error') return best;
  let bestMiss = s0.missing;
  const shifts: number[] = [];
  for (let k = 1; k <= 40; k++) for (const sgn of [-1, 1]) { const c = mid + sgn * k * 0.025; if (c >= lo - 1e-9 && c <= hi + 1e-9) shifts.push(c); }
  for (const c of shifts) {
    const z = at(c);
    const st = zoneState(prep, f, fr, z);
    if (st.status !== 'error') return z;
    if (st.missing < bestMiss - 1e-6) { best = z; bestMiss = st.missing; }
  }
  return best;
}

/**
 * Länge, die eine Bewegungsfläche über die ganze Kante (ohne feste Breite) mindestens frei haben muss: Schräge Wände, Vorsprünge und
 * Möbelecken, die nur wenige Zentimeter der Länge berühren, sind kein Befund (Nutzer 13.12.2026). Die Fläche darf dazu längs der Kante
 * wandern. Bett-Langseiten: die Fläche muss nicht über die ganze Bettlänge reichen, sie liegt frei vor der Langseite (Nutzer 13.12.2026).
 */
export const ZONE_END_TOL = 0.15;
export const BED_SIDE_LEN = 1.2;
const SLIDE_STEP = 0.025;

/**
 * Fläche über die ganze Kante: wenn sie nicht frei ist, die kürzere Lage `len` längs der Kante, die frei ist (der Mitte am nächsten);
 * sonst die mit dem kleinsten Fehlmaß. Ganz frei bleibt die volle Kante.
 */
function windowZone(prep: Prepared, f: CFurniture, fr: FurnitureFrame, spec: ZoneSpec, len: number): ZoneSpec {
  const [a, b] = spec.lat;
  const span = b - a;
  if (!(len > 0) || len >= span - 1e-6) return spec;
  const s0 = zoneState(prep, f, fr, spec);
  if (s0.status === 'ok') return spec;
  // Rang: frei > Hinweis (kleineres Fehlmaß besser) > Fehler (kleineres Fehlmaß besser)
  const rank = (st: ZoneState): number => (st.status === 'ok' ? Infinity : st.status === 'hint' ? 100 - st.missing : -st.missing);
  let best = spec, bestRank = rank(s0);
  const mid = (a + b) / 2;
  const n = Math.max(1, Math.ceil((span - len) / SLIDE_STEP));
  const centers = Array.from({ length: n + 1 }, (_, k) => a + len / 2 + ((span - len) * k) / n).sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid));
  for (const c of centers) {
    const lat: [number, number] = [c - len / 2, c + len / 2];
    const z: ZoneSpec = { ...spec, lat, showLat: lat };
    const r = rank(zoneState(prep, f, fr, z));
    if (r === Infinity) return z;
    if (r > bestRank + 1e-6) { best = z; bestRank = r; }
  }
  return best;
}

/** Zonen eines Möbels im gewählten Modus (ohne Messung) */
function zoneSpecs(prep: Prepared, f: CFurniture, fr: FurnitureFrame, def: ClearanceDef, mode: ClearanceMode): ZoneSpec[] {
  const out: ZoneSpec[] = [];
  const h = fr.w / 2;
  const latOf = (edge: ZoneEdge): [number, number] => (edge === 'front' || edge === 'back' ? [-h, h] : [0, fr.d]);
  for (const z of def.zones) {
    const r = (mode !== 'standard' ? z.rule[mode] : undefined) ?? z.rule.standard;
    const full = latOf(z.edge);
    const wdt = r.width;
    // feste Breite (WC 0,80): gemessen wird vor der Stellfläche, gezeigt in voller Breite; die Breite daneben sichern die Seitenabstände
    const showLat: [number, number] = wdt ? [-wdt / 2, wdt / 2] : full;
    const lat: [number, number] = wdt ? [Math.max(full[0], -wdt / 2), Math.min(full[1], wdt / 2)] : full;
    const spec: ZoneSpec = { id: z.id, edge: z.edge, base: 0, lat, showLat, min: r.min, minWall: r.wall ?? r.min, rec: mode === 'standard' && r.rec && r.rec > r.min ? r.rec : null, src: mode !== 'standard' && z.rule[mode] ? (z.srcBF ?? z.src) : z.src };
    out.push(wdt ? (r.slide ? slidZone(prep, f, fr, spec, full, wdt, r.slide) : spec) : windowZone(prep, f, fr, spec, full[1] - full[0] - ZONE_END_TOL));
  }
  if (def.bedSides) {
    const s = (mode !== 'standard' ? def.bedSides[mode] : undefined) ?? def.bedSides.standard;
    const src = mode !== 'standard' && def.bedSides[mode] ? BF_MOEBEL : (def.bedSrc ?? RP_ALLG);
    // größere Anforderung an die Seite mit mehr Platz
    const free = (edge: ZoneEdge) => measure(prep, f, fr, { id: edge, edge, base: 0, lat: [0, fr.d], showLat: [0, fr.d], min: 2, minWall: 2, rec: null, src }, 2.5);
    const fl = free('left'), fr2 = free('right');
    const l = Math.min(fl.obj, fl.wall), r = Math.min(fr2.obj, fr2.wall);
    const [big, small] = s.min[0] >= s.min[1] ? [0, 1] : [1, 0];
    const leftGetsBig = l >= r;
    for (const [edge, k] of [['left', leftGetsBig ? big : small], ['right', leftGetsBig ? small : big]] as const) {
      const min = s.min[k]!;
      if (!(min > 0)) continue;
      const rec = s.rec?.[k];
      const spec: ZoneSpec = { id: edge === 'left' ? 'links' : 'rechts', edge, base: 0, lat: [0, fr.d], showLat: [0, fr.d], min, minWall: min, rec: rec && rec > min ? rec : null, src };
      out.push(windowZone(prep, f, fr, spec, Math.min(BED_SIDE_LEN, fr.d - ZONE_END_TOL)));
    }
  }
  if (def.dining) {
    // Stuhlseiten: aus den Gliedern der Gruppe (Stuhlzone mindestens `chair` ab Tischkante, auch bei untergeschobenen Stühlen);
    // ein Katalog-Essplatz (Tisch samt Stühlen, Tiefe ≥ 1,60) hat die Stühle im Rechteck auf beiden Längsseiten (vorn/hinten);
    // ein Tisch ohne bekannte Stühle hat sie an den Längsseiten, ein quadratischer an allen Seiten.
    // Stirnseiten ohne Stühle bekommen keine Fläche: sie dürfen an der Wand stehen (Nutzervorgabe 18.11.2026).
    const sides = new Map<ZoneEdge, number>();
    const chairs = [...prep.bodies.values()].filter((b) => b.f.id !== f.id && b.group === groupOf(f));
    for (const c of chairs) {
      const pts = c.ring.map((p) => toFrame(fr, p));
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      // Seite, über die der Stuhl am weitesten hinausragt (auch halb unter den Tisch geschoben)
      const out4: [ZoneEdge, number][] = [['front', Math.max(...ys) - fr.d], ['back', -Math.min(...ys)], ['left', -h - Math.min(...xs)], ['right', Math.max(...xs) - h]];
      const [edge, ext] = out4.reduce((a, b) => (b[1] > a[1] ? b : a));
      if (!(ext > 0.01)) continue;
      sides.set(edge, Math.max(sides.get(edge) ?? 0, ext, def.dining.chair));
    }
    if (!chairs.length) {
      const c = def.dining.chair;
      if (fr.d >= DINING_SET_DEPTH - 1e-6) { sides.set('front', 0); sides.set('back', 0); }
      else {
        const square = Math.abs(fr.w - fr.d) <= 0.05;
        if (square || fr.w > fr.d) { sides.set('front', c); sides.set('back', c); }
        if (square || fr.d > fr.w) { sides.set('left', c); sides.set('right', c); }
      }
    }
    for (const [edge, base] of sides) {
      const lat = latOf(edge);
      const spec: ZoneSpec = { id: `stuehle-${edge}`, edge, base, lat, showLat: lat, min: def.dining.obj, minWall: def.dining.wall, rec: null, src: def.dining.src };
      out.push(windowZone(prep, f, fr, spec, lat[1] - lat[0] - ZONE_END_TOL));
    }
  }
  return out;
}

/** Zone → Rahmen der Zone: lat längs der Kante, s ab der Kante nach außen */
function zoneMap(fr: FurnitureFrame, edge: ZoneEdge, base: number): { toZone: (p: CPt) => CPt; toModel: (lat: number, s: number) => CPt } {
  const h = fr.w / 2, d = fr.d;
  switch (edge) {
    case 'front': return { toZone: (p) => { const [x, y] = toFrame(fr, p); return [x, y - d - base]; }, toModel: (l, s) => frameToModel(fr, l, d + base + s) };
    case 'back': return { toZone: (p) => { const [x, y] = toFrame(fr, p); return [x, -y - base]; }, toModel: (l, s) => frameToModel(fr, l, -base - s) };
    case 'left': return { toZone: (p) => { const [x, y] = toFrame(fr, p); return [y, -h - x - base]; }, toModel: (l, s) => frameToModel(fr, -h - base - s, l) };
    case 'right': return { toZone: (p) => { const [x, y] = toFrame(fr, p); return [y, x - h - base]; }, toModel: (l, s) => frameToModel(fr, h + base + s, l) };
  }
}

/** freie Tiefe einer Zone bis zu Möbeln und Wänden (je kleinste), mit dem jeweiligen Hindernis */
function measure(prep: Prepared, f: CFurniture, fr: FurnitureFrame, z: ZoneSpec, reach: number): { obj: number; wall: number; objId: string | null; wallId: string | null; wallKind: Obstacle['kind'] | null } {
  const m = zoneMap(fr, z.edge, z.base);
  const l0 = z.lat[0] + LAT_EPS, l1 = z.lat[1] - LAT_EPS;
  const res = { obj: Infinity, wall: Infinity, objId: null as string | null, wallId: null as string | null, wallKind: null as Obstacle['kind'] | null };
  if (l1 <= l0) return res;
  // Suchrechteck im Modellrahmen für eine schnelle Vorauswahl
  const zr = [m.toModel(l0, -0.001), m.toModel(l1, -0.001), m.toModel(l1, reach), m.toModel(l0, reach)];
  const depth = (ring: readonly CPt[]): number => {
    if (convexOverlap(zr, ring) <= 0 && !ring.some((p) => inPoly(p, zr))) return Infinity;
    let poly = ring.map(m.toZone);
    poly = clipHalf(poly, 1, 0, l0);
    poly = clipHalf(poly, -1, 0, -l1);
    poly = clipHalf(poly, 0, -1, -reach);
    // Hindernisse hinter der Kante zählen nicht; ragt eines über die Kante, ist die Tiefe 0
    const behind = poly.length >= 3 && poly.every((p) => p[1] < -CLEARANCE_EPS);
    if (poly.length < 3 || behind) return Infinity;
    poly = clipHalf(poly, 0, 1, -CLEARANCE_EPS);
    if (poly.length < 3 || polyArea(poly) < 1e-7) return Infinity;
    return Math.max(0, Math.min(...poly.map((p) => p[1])));
  };
  for (const o of prep.walls) {
    const s = depth(o.ring);
    if (s < res.wall) { res.wall = s; res.wallId = o.id; res.wallKind = o.kind; }
  }
  // Gruppe nach dem Zusammenlegen (Übereck-Küche: der Schenkel steht vor der Zeile und begrenzt ihre Fläche nicht)
  const g = prep.bodies.get(f.id)?.group ?? groupOf(f);
  const asrDesk = prep.bodies.get(f.id)?.def === ASR_DESK;
  for (const b of prep.bodies.values()) {
    if (b.f.id === f.id || b.group === g) continue;
    // Stühle am Esstisch stehen in dessen Bewegungsfläche: Bewegungsflächen dürfen sich überlagern, solange die größere ganz frei
    // bleibt (Nutzerfestlegung 26.11.2026) – gemessen wird bis zur Tischkante, die Stuhlzone prüft der Esstisch selbst
    if (b.def?.family === 'chair' && b.group !== b.f.id && prep.bodies.get(b.group)?.def?.family === 'dining') continue;
    // Bürostuhl vor dem Schreibtisch: steht in der Bewegungsfläche des Arbeitsplatzes (ASR A1.2 Nr. 5.3 zählt die Sitzfläche mit)
    if (b.def?.family === 'chair' && asrDesk) continue;
    const s = depth(b.ring);
    // Möbel hinter der nächsten Wand (Nachbarraum) verkürzen die Fläche nicht: sie endet ohnehin an der Wand
    if (s < res.obj && s < res.wall - CLEARANCE_EPS) { res.obj = s; res.objId = b.f.id; }
  }
  return res;
}

function zoneState(prep: Prepared, f: CFurniture, fr: FurnitureFrame, z: ZoneSpec): ZoneState {
  const reach = Math.max(z.min, z.minWall, z.rec ?? 0) + 0.05;
  const m = measure(prep, f, fr, z, reach);
  const map = zoneMap(fr, z.edge, z.base);
  const missObj = z.min - m.obj, missWall = z.minWall - m.wall;
  let status: ZoneStatus = 'ok', missing = 0, blocker: string | null = null, blockerKind: Obstacle['kind'] | null = null;
  if (Math.max(missObj, missWall) > CLEARANCE_EPS) {
    status = 'error';
    if (missObj >= missWall) { missing = missObj; blocker = m.objId; blockerKind = 'furniture'; } else { missing = missWall; blocker = m.wallId; blockerKind = m.wallKind; }
  } else if (z.rec !== null) {
    const free = Math.min(m.obj, m.wall);
    if (z.rec - free > CLEARANCE_EPS) { status = 'hint'; missing = z.rec - free; const byObj = m.obj <= m.wall; blocker = byObj ? m.objId : m.wallId; blockerKind = byObj ? 'furniture' : m.wallKind; }
  }
  // gezeigte Tiefe: Mindesttiefe; reicht die Wand näher heran als bis zu Möbeln nötig (Esstisch), nur bis zur Wand
  const showDepth = status === 'ok' && z.minWall < z.min ? Math.min(z.min, Math.max(z.minWall, m.wall)) : z.min;
  const ring = [map.toModel(z.showLat[0], 0), map.toModel(z.showLat[1], 0), map.toModel(z.showLat[1], showDepth), map.toModel(z.showLat[0], showDepth)];
  const recRing = z.rec !== null ? [map.toModel(z.showLat[0], 0), map.toModel(z.showLat[1], 0), map.toModel(z.showLat[1], z.rec), map.toModel(z.showLat[0], z.rec)] : null;
  return { owner: f.id, id: z.id, edge: z.edge, ring, recRing, min: z.min, minWall: z.minWall, rec: z.rec, freeObj: m.obj, freeWall: m.wall, status, missing, blocker, blockerKind, src: z.src };
}

/** Bewegungsflächen eines Möbels mit Messung (leer: Typ ohne Bewegungsfläche oder Möbel ohne Bezugswand) */
export function clearanceZones(part: CPart, id: string, mode: ClearanceMode = 'standard'): ZoneState[] {
  const prep = prepare(part);
  const b = prep.bodies.get(id);
  if (!b?.def) return [];
  // Glieder einer Gruppe (Stühle, Couchtisch) haben keine eigene Bewegungsfläche
  if (b.f.group !== undefined && b.f.group !== b.f.id) return [];
  return zoneSpecs(prep, b.f, b.fr, b.def, mode).map((z) => zoneState(prep, b.f, b.fr, z));
}

/**
 * Bewegungsflächen anderer Möbel nahe bei einem Möbel (Einblendung beim Ziehen): Möbel, deren Stellfläche oder Bewegungsfläche
 * höchstens `radius` von der Stellfläche oder einer Bewegungsfläche des Möbels entfernt ist.
 */
export function nearbyZones(part: CPart, id: string, mode: ClearanceMode = 'standard', radius = 0.5): ZoneState[] {
  const prep = prepare(part);
  const me = prep.bodies.get(id);
  if (!me) return [];
  const mine = [me.ring, ...clearanceZones(part, id, mode).map((z) => z.ring)];
  // Glieder der eigenen Gruppe mitnehmen (Stühle am gezogenen Tisch)
  for (const b of prep.bodies.values()) if (b.group === me.group && b.f.id !== id) mine.push(b.ring);
  const out: ZoneState[] = [];
  for (const b of prep.bodies.values()) {
    if (b.group === me.group || !b.def) continue;
    const zones = clearanceZones(part, b.f.id, mode);
    if (!zones.length) continue;
    const theirs = [b.ring, ...zones.map((z) => z.ring)];
    if (mine.some((a) => theirs.some((c) => convexDist(a, c) <= radius))) out.push(...zones);
  }
  return out;
}

/* ---------------- Prüfung ---------------- */

export type ClearanceCode = 'MOEBEL-STELLFLAECHE' | 'MOEBEL-TUER' | 'MOEBEL-BEWEGUNG' | 'MOEBEL-BEWEGUNG-EMPF' | 'MOEBEL-SEITE' | 'MOEBEL-TUERSCHWENK' | 'MOEBEL-FENSTER' | 'MOEBEL-WENDEN';
export interface ClearanceFinding {
  code: ClearanceCode;
  severity: ClearanceSeverity;
  /** Hauptbauteil (Möbel bzw. Raum bei MOEBEL-WENDEN) */
  id: string;
  /** Hindernis (Möbel, Wand, Tür, Fenster) */
  other?: string;
  zone?: string;
  /** verlangtes und vorhandenes Maß, fehlendes Maß (m) */
  need?: number;
  have?: number;
  missing?: number;
  src: string;
  /** Meldung (deutsch, ohne Fundstelle – die steht in `src`) */
  message_de: string;
  /** Text für die Oberfläche: englischer Schlüssel der Übersetzung und Werte dazu */
  text: string;
  params: Record<string, string | number>;
}

export interface ClearanceOptions {
  mode?: ClearanceMode;
  /**
   * Nur diese Möbel prüfen (bewegte, hinzugefügte); Nachbarn nur, soweit diese Möbel sie stören. Fehlt: alle Möbel des Teilstücks.
   */
  subjects?: ReadonlySet<string>;
  /** Raumpolygone im Modellrahmen je Raum-Id (für die Wendefläche, nur BF/R) */
  roomPolys?: ReadonlyMap<string, readonly CPt[]>;
  /** Räume, deren Wendefläche zu prüfen ist (fehlt: alle mit Polygon) */
  turnRooms?: ReadonlySet<string>;
}

const cm = (m: number): number => Math.max(1, Math.round(m * 100));
const deM = (m: number): string => (Math.round(m * 100) / 100).toFixed(2).replace('.', ',');
const EDGE_DE: Record<ZoneEdge, string> = { front: 'Vor', back: 'Hinter', left: 'Neben', right: 'Neben' };

/** Prüfung der Bewegungsflächen und Abstände eines Teilstücks (Befunde je Paar, ohne Doppelungen) */
export function checkClearances(part: CPart, opts: ClearanceOptions = {}): ClearanceFinding[] {
  const prep = prepare(part);
  const mode = opts.mode ?? 'standard';
  const subj = opts.subjects;
  const isSubj = (id: string | null | undefined): boolean => !subj || (!!id && subj.has(id));
  // Gruppen der geprüften Möbel: Glieder zählen mit ihrem Hauptmöbel
  const subjGroups = new Set([...prep.bodies.values()].filter((b) => isSubj(b.f.id)).map((b) => b.group));
  const touches = (id: string | null): boolean => !subj || (!!id && (subj.has(id) || subjGroups.has(prep.bodies.get(id)?.group ?? '')));
  const out: ClearanceFinding[] = [];
  const seen = new Set<string>();
  const push = (key: string, f: ClearanceFinding) => { if (!seen.has(key)) { seen.add(key); out.push(f); } };
  const datOf = (id: string): string => prep.bodies.get(id)?.def?.dat_de ?? 'dem Möbel';
  const nameOf = (id: string): string => { const d = datOf(id).replace(/^(dem|der) /, ''); return d.charAt(0).toUpperCase() + d.slice(1); };

  for (const b of prep.bodies.values()) {
    const own = touches(b.f.id);
    // 1. Stellfläche: Möbel ↔ Möbel (außerhalb der Gruppe), Möbel ↔ Wand
    if (own) {
      for (const o of prep.bodies.values()) {
        if (o.f.id === b.f.id || o.group === b.group) continue;
        if (convexOverlap(b.ring, o.ring) > CLEARANCE_EPS) {
          const key = `S|${[b.f.id, o.f.id].sort().join('|')}`;
          push(key, { code: 'MOEBEL-STELLFLAECHE', severity: 'error', id: b.f.id, other: o.f.id, src: '', message_de: `${nameOf(b.f.id)} und ${datOf(o.f.id).replace(/^dem /, 'das ').replace(/^der /, 'die ')} überschneiden sich.`, text: 'The furniture overlaps other furniture.', params: {} });
        }
      }
      for (const w of prep.walls) {
        if (convexOverlap(b.ring, w.ring) > 0.01) {
          push(`W|${b.f.id}`, { code: 'MOEBEL-STELLFLAECHE', severity: 'error', id: b.f.id, other: w.id, src: '', message_de: `${nameOf(b.f.id)} ragt in eine Wand.`, text: 'The furniture extends into a wall.', params: {} });
          break;
        }
      }
      // 2. Türaufschlag: Stellfläche im Schwenkbereich; Abstand zur Türleibung (Küche, Bad)
      for (const s of prep.swings) {
        if (convexOverlap(b.ring, s.ring) > 0.01) push(`D|${b.f.id}|${s.door.id}`, { code: 'MOEBEL-TUER', severity: 'error', id: b.f.id, other: s.door.id, src: '', message_de: `${nameOf(b.f.id)} steht im Aufschlag einer Tür.`, text: 'The furniture stands in a door swing.', params: {} });
      }
      const rv = b.def?.doorReveal;
      if (rv) {
        for (const d of part.doors) {
          const w = part.walls.find((x) => x.id === d.wallId);
          if (!w || d.kind === 'freisitz') continue;
          if (prep.swings.some((s) => s.door.id === d.id && convexOverlap(b.ring, s.ring) > 0.01)) continue;
          const e = w.thickness / 2;
          let dist = Infinity;
          for (const tt of [d.t - d.width / 2, d.t + d.width / 2]) {
            const a = wallPoint(w, tt, -e), c = wallPoint(w, tt, e);
            for (let i = 0; i < 4; i++) dist = Math.min(dist, segDist(b.ring[i]!, a, c));
            for (const p of [a, c]) for (let i = 0; i < 4; i++) dist = Math.min(dist, segDist(p, b.ring[i]!, b.ring[(i + 1) % 4]!));
          }
          if (rv.min - dist > CLEARANCE_EPS && convexOverlap(b.ring, [wallPoint(w, d.t - d.width / 2, -e), wallPoint(w, d.t + d.width / 2, -e), wallPoint(w, d.t + d.width / 2, e), wallPoint(w, d.t - d.width / 2, e)]) <= 0) {
            push(`R|${b.f.id}|${d.id}`, { code: 'MOEBEL-TUER', severity: 'error', id: b.f.id, other: d.id, need: rv.min, have: dist, missing: rv.min - dist, src: rv.src, message_de: `${nameOf(b.f.id)}: ${deM(dist)} m bis zur Türleibung, nötig ${deM(rv.min)} m – fehlen ${cm(rv.min - dist)} cm.`, text: 'Too close to the door reveal: {missing} cm missing ({src}).', params: { missing: cm(rv.min - dist), src: rv.src } });
          }
        }
      }
      // Bewegungsflächen an Türen (nur R, DOOR_AREA_R): Möbel darin, außer es steht schon im Aufschlag derselben Tür
      if (mode === 'R') {
        for (const a of prep.doorAreas) {
          if (convexOverlap(b.ring, a.ring) <= 0.01) continue;
          if (prep.swings.some((x) => x.door.id === a.door.id && convexOverlap(b.ring, x.ring) > 0.01)) continue;
          push(`RB|${b.f.id}|${a.door.id}`, { code: 'MOEBEL-TUER', severity: 'error', id: b.f.id, other: a.door.id, need: a.depth, src: DOOR_AREA_R.src, message_de: `${nameOf(b.f.id)} steht in der Bewegungsfläche vor einer Tür.`, text: 'The furniture stands in the clearance area at a door ({src}).', params: { src: DOOR_AREA_R.src } });
        }
      }
      // 3. Küche: Fensterbrüstung unter der Arbeitshöhe
      if (b.def?.family === 'kitchen' || b.def?.family === 'island') {
        for (const win of part.windows) {
          const w = part.walls.find((x) => x.id === win.wallId);
          if (!w) continue;
          const sill = win.frenchDoor ? 0 : (win.sill ?? 1);
          if (sill >= WORKTOP_M - 1e-6) continue;
          const e = w.thickness / 2 + 0.15;
          const zone = [wallPoint(w, win.t - win.width / 2, -e), wallPoint(w, win.t + win.width / 2, -e), wallPoint(w, win.t + win.width / 2, e), wallPoint(w, win.t - win.width / 2, e)];
          if (convexOverlap(b.ring, zone) > 0.01) push(`F|${b.f.id}|${win.id}`, { code: 'MOEBEL-FENSTER', severity: 'hint', id: b.f.id, other: win.id, need: WORKTOP_M, have: sill, src: 'DIN 18022 3.4', message_de: `Fensterbrüstung ${deM(sill)} m liegt unter der Arbeitshöhe ${deM(WORKTOP_M)} m ${datOf(b.f.id)}.`, text: 'Window sill below the worktop height of 92 cm ({src}).', params: { src: 'DIN 18022 3.4' } });
        }
      }
    }
    // 4. Bewegungsflächen (eigene; bei Nachbarn nur, wenn ein geprüftes Möbel sie verkürzt)
    if (!b.def || (b.f.group !== undefined && b.f.group !== b.f.id)) continue;
    const zones = clearanceZones(part, b.f.id, mode);
    for (const z of zones) {
      if (z.status === 'ok') continue;
      if (!own && !(z.blockerKind === 'furniture' && touches(z.blocker))) continue;
      const where = `${EDGE_DE[z.edge]} ${datOf(b.f.id)}`;
      const need = z.status === 'error' ? (z.blockerKind === 'furniture' ? z.min : z.minWall) : z.rec!;
      const have = Math.max(0, need - z.missing);
      if (z.status === 'error') {
        push(`B|${b.f.id}|${z.id}`, { code: 'MOEBEL-BEWEGUNG', severity: 'error', id: b.f.id, ...(z.blocker ? { other: z.blocker } : {}), zone: z.id, need, have, missing: z.missing, src: z.src, message_de: `${where} bleiben ${deM(have)} m, nötig ${deM(need)} m – fehlen ${cm(z.missing)} cm.`, text: 'Clearance zone too small: {missing} cm missing (needs {need} cm, {src}).', params: { missing: cm(z.missing), need: cm(need), src: z.src } });
      } else {
        push(`E|${b.f.id}|${z.id}`, { code: 'MOEBEL-BEWEGUNG-EMPF', severity: 'hint', id: b.f.id, ...(z.blocker ? { other: z.blocker } : {}), zone: z.id, need, have, missing: z.missing, src: z.src, message_de: `${where} bleiben ${deM(have)} m, empfohlen ${deM(need)} m.`, text: 'Clearance zone below the recommended {need} cm ({src}).', params: { need: cm(need), src: z.src } });
      }
    }
    // 5. Türaufschlag über der Bewegungsfläche (Bad/WC: höchstens zur Hälfte der Breite oder Tiefe – VDI 6000-1 9.2). Vor dem
    // Waschtisch darf die Tür aufschlagen (Nutzerfestlegung 26.11.2026: man steht dort nicht, während die Tür aufgeht)
    if (own && b.def.family !== 'basin') {
      for (const z of zones) {
        for (const s of prep.swings) {
          const m = zoneMap(b.fr, z.edge, 0);
          const zr = z.ring.map(m.toZone);
          const lat0 = Math.min(...zr.map((p) => p[0])), lat1 = Math.max(...zr.map((p) => p[0])), dep = Math.max(...zr.map((p) => p[1]));
          let poly = s.ring.map(m.toZone);
          poly = clipHalf(poly, 1, 0, lat0); poly = clipHalf(poly, -1, 0, -lat1); poly = clipHalf(poly, 0, 1, 0); poly = clipHalf(poly, 0, -1, -dep);
          if (poly.length < 3 || polyArea(poly) < 1e-4) continue;
          const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
          const fw = (Math.max(...xs) - Math.min(...xs)) / (lat1 - lat0 || 1), fd = (Math.max(...ys) - Math.min(...ys)) / (dep || 1);
          if (fw <= 0.5 + 1e-6 || fd <= 0.5 + 1e-6) continue;
          const san = SANITARY_ROOMS.has(prep.roomType.get(s.room ?? '') ?? '') || SANITARY_ROOMS.has(prep.roomType.get(b.f.roomId ?? '') ?? '');
          push(`T|${b.f.id}|${z.id}|${s.door.id}`, { code: 'MOEBEL-TUERSCHWENK', severity: san ? 'error' : 'hint', id: b.f.id, other: s.door.id, zone: z.id, src: 'VDI 6000-1 9.2', message_de: `Der Türaufschlag überdeckt mehr als die Hälfte der Bewegungsfläche ${EDGE_DE[z.edge].toLowerCase()} ${datOf(b.f.id)}.`, text: 'The door swing covers more than half of the clearance zone ({src}).', params: { src: 'VDI 6000-1 9.2' } });
        }
      }
    }
    // 6. Seitenabstände der Sanitärobjekte (DIN 18022 Tab. 3, VDI 6000-1 Tab. 5)
    const sd = b.def.side;
    if (sd) {
      const sideFree = (edge: 'left' | 'right') => measure(prep, b.f, b.fr, { id: edge, edge, base: 0, lat: [0, b.fr.d], showLat: [0, b.fr.d], min: 0.3, minWall: 0.3, rec: null, src: sd.src }, 0.35);
      const L = sideFree('left'), R = sideFree('right');
      const both = L.wall < 0.3 && R.wall < 0.3;
      for (const [edge, m] of [['left', L], ['right', R]] as const) {
        const needW = both && sd.wallBoth ? sd.wallBoth : sd.wall;
        if (own && needW - m.wall > CLEARANCE_EPS) {
          push(`L|${b.f.id}|${edge}`, { code: 'MOEBEL-SEITE', severity: 'error', id: b.f.id, ...(m.wallId ? { other: m.wallId } : {}), zone: edge, need: needW, have: m.wall, missing: needW - m.wall, src: sd.src, message_de: `${nameOf(b.f.id)}: seitlich ${deM(m.wall)} m bis zur Wand, nötig ${deM(needW)} m – fehlen ${cm(needW - m.wall)} cm.`, text: 'Side clearance too small: {missing} cm missing (needs {need} cm, {src}).', params: { missing: cm(needW - m.wall), need: cm(needW), src: sd.src } });
        }
        // andere Sanitärobjekte daneben: alle im Seitenstreifen, je Paar das größere der beiden verlangten Maße
        for (const o of prep.bodies.values()) {
          if (o.f.id === b.f.id || o.group === b.group || !o.def?.side) continue;
          if (!own && !touches(o.f.id)) continue;
          const z: ZoneSpec = { id: edge, edge, base: 0, lat: [0, b.fr.d], showLat: [0, b.fr.d], min: 0.3, minWall: 0.3, rec: null, src: sd.src };
          const map = zoneMap(b.fr, edge, 0);
          let poly = o.ring.map(map.toZone);
          poly = clipHalf(poly, 1, 0, z.lat[0] + LAT_EPS); poly = clipHalf(poly, -1, 0, -(z.lat[1] - LAT_EPS)); poly = clipHalf(poly, 0, -1, -0.35); poly = clipHalf(poly, 0, 1, -CLEARANCE_EPS);
          if (poly.length < 3 || polyArea(poly) < 1e-7) continue;
          const gap = Math.max(0, Math.min(...poly.map((p) => p[1])));
          const need = Math.max(sd.obj[o.def.family] ?? 0, o.def.side.obj[b.def.family] ?? 0);
          if (need - gap > CLEARANCE_EPS) {
            push(`P|${[b.f.id, o.f.id].sort().join('|')}`, { code: 'MOEBEL-SEITE', severity: 'error', id: b.f.id, other: o.f.id, zone: edge, need, have: gap, missing: need - gap, src: sd.src, message_de: `${nameOf(b.f.id)}: seitlich ${deM(gap)} m bis ${datOf(o.f.id).replace(/^dem /, 'zum ').replace(/^der /, 'zur ')}, nötig ${deM(need)} m – fehlen ${cm(need - gap)} cm.`, text: 'Side clearance too small: {missing} cm missing (needs {need} cm, {src}).', params: { missing: cm(need - gap), need: cm(need), src: sd.src } });
          }
        }
      }
    }
  }

  // 7. Wendefläche (nur barrierefrei): ein freies Quadrat je Raum, das Bewegungsflächen überlagern darf
  if (mode !== 'standard' && opts.roomPolys) {
    const size = TURNING[mode];
    for (const [roomId, poly] of opts.roomPolys) {
      if (poly.length < 3 || !TURN_ROOMS.has(prep.roomType.get(roomId) ?? '')) continue;
      if (opts.turnRooms && !opts.turnRooms.has(roomId)) continue;
      if (!turningFits(prep, poly, size)) {
        const src = 'DIN 18040-2 5.4';
        push(`WE|${roomId}`, { code: 'MOEBEL-WENDEN', severity: 'error', id: roomId, need: size, src, message_de: `Im Raum fehlt eine freie Wendefläche ${deM(size)} × ${deM(size)} m.`, text: 'No free turning space of {size} × {size} cm in the room ({src}).', params: { size: cm(size), src } });
      }
    }
  }
  return out;
}

/** passt ein freies, achsparalleles Quadrat der Seite `size` in den Raum (ohne Stellflächen, ohne Wände)? Raster 5 cm */
function turningFits(prep: Prepared, poly: readonly CPt[], size: number): boolean {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const obstacles = [...[...prep.bodies.values()].map((b) => b.ring), ...prep.walls.map((w) => w.ring)].filter((r) => r.some((p) => p[0] > x0 - 0.5 && p[0] < x1 + 0.5 && p[1] > y0 - 0.5 && p[1] < y1 + 0.5));
  const step = 0.05;
  for (let x = x0; x + size <= x1 + 1e-6; x += step) {
    for (let y = y0; y + size <= y1 + 1e-6; y += step) {
      const sq: CPt[] = [[x + 0.002, y + 0.002], [x + size - 0.002, y + 0.002], [x + size - 0.002, y + size - 0.002], [x + 0.002, y + size - 0.002]];
      const probes: CPt[] = [...sq, [x + size / 2, y + size / 2], [x + size / 2, y + 0.002], [x + size / 2, y + size - 0.002], [x + 0.002, y + size / 2], [x + size - 0.002, y + size / 2]];
      if (!probes.every((p) => inPoly(p, poly))) continue;
      if (poly.some((p) => p[0] > x + 0.01 && p[0] < x + size - 0.01 && p[1] > y + 0.01 && p[1] < y + size - 0.01)) continue;
      if (obstacles.some((r) => convexOverlap(sq, r) > CLEARANCE_EPS)) continue;
      return true;
    }
  }
  return false;
}
