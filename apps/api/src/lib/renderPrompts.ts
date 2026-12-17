/**
 * Bausteinbibliothek der KI-Renderings (Dok. 64 Stufe 1). Der Prompt entsteht aus Voreinstellungen und Projektdaten:
 *
 *   Sperre (vorn) → Stil (Augenhöhe/Luftbild) → Eingabebild → Geometrie → Fassade/Fenster/Dach/Erdgeschoss
 *   → Hintergrund → Vegetation → Atmosphäre → Personen → Notizen → Sperre (hinten)
 *
 * Grundsätze (aus der Analyse von Vorform übernommen, eigene Formulierungen):
 * - Das Eingabebild trägt Form, Licht und Materialverteilung; das Modell soll nur Oberflächen veredeln, nichts erfinden.
 * - Die Geometrie-Sperre steht am Anfang und am Ende.
 * - „Automatisch“ erzeugt keine Zeile (oder eine aus den Projektdaten abgeleitete), damit der Prompt kurz bleibt.
 * - Bauteile aus dem Eingabebild (Fenster, Balkone) werden als „wie im Eingabebild – nichts hinzufügen oder verschieben“ formuliert.
 */

import { partTableText, type PartRegion } from './renderParts.js';

export const RENDER_STYLES = ['photorealistic', 'lineAndWash', 'physicalModel', 'workingModel', 'collage', 'pencilSketch', 'gouache', 'diagram'] as const;
type RenderStyle = (typeof RENDER_STYLES)[number];
/** Stile mit echten Fassadenmaterialien (Dach, Begrünung, Vegetation, Beläge, Bauteiltabelle) */
const MATERIAL_STYLES = new Set<RenderStyle>(['photorealistic', 'collage', 'gouache']);
/** Modellstile: keine Materialien, keine Atmosphäre, keine Menschen – das Modell spricht für sich */
const MODEL_STYLES = new Set<RenderStyle>(['physicalModel', 'workingModel', 'diagram']);
export const isModelStyle = (s: RenderStyle) => MODEL_STYLES.has(s);
/** `asModelled`: Gebäude mit eigener Fassadengestaltung (Dok. 76) – Materialien stehen im Eingabebild und in der Materialkarte */
export const FACADE_MATERIALS = ['mixed', 'redBrick', 'lightBrick', 'whiteRender', 'woodCladding', 'glassAndSteel', 'zinc', 'concrete', 'asModelled'] as const;

/**
 * Materialkarte (Dok. 76 §15): zweites Eingabebild derselben Ansicht, in dem jede Fläche eines gestalteten Gebäudes in einer
 * reinen Farbe für ihr Material steht (schwarz = keine Angabe). Die Legende ordnet die Farben in dieser Reihenfolge zu.
 * Gleiche Liste und Reihenfolge wie apps/web/src/lib/scene/renderMask.ts (dort gegen diese Datei geprüft).
 */
export const MASK_COLOURS = [
  ['#ff0000', 'red'],
  ['#00ff00', 'green'],
  ['#0000ff', 'blue'],
  ['#ffff00', 'yellow'],
  ['#ff00ff', 'magenta'],
  ['#00ffff', 'cyan'],
  ['#ff8000', 'orange'],
  ['#8000ff', 'violet'],
] as const;
/** Materialien, die in der Karte stehen können: Kennung der Fassadengestaltung → Beschreibung fürs Modell */
export const MASK_MATERIALS = {
  plaster_white: 'smooth white mineral render',
  plaster_warm: 'warm grey fine-grained render',
  plaster_sage: 'sage green mineral render',
  brick_red: 'red clinker brick in stretcher bond',
  brick_light: 'sand-coloured facing brick',
  brick_dark: 'dark anthracite clinker brick',
  concrete: 'fair-faced concrete with fine formwork joints',
  timber: 'vertical larch timber cladding',
  timber_grey: 'silver-grey weathered timber cladding',
  metal_dark: 'dark standing-seam metal',
  metal_light: 'light anodised aluminium panels',
  stone: 'light limestone cladding',
  textile_green: 'green fabric awnings',
  textile_sand: 'sand-coloured fabric awnings',
  textile_terracotta: 'terracotta fabric awnings',
  roof_gravel: 'gravel-covered flat roof',
  roof_green: 'extensive green roof with sedum',
  roof_membrane: 'grey roofing membrane',
  roof_tile_red: 'red clay roof tiles',
  roof_tile_dark: 'dark anthracite clay roof tiles',
  roof_slate: 'natural slate roofing',
  roof_seam: 'grey standing-seam zinc roofing',
} as const;
export const MASK_MATERIAL_IDS = Object.keys(MASK_MATERIALS) as [keyof typeof MASK_MATERIALS, ...(keyof typeof MASK_MATERIALS)[]];
export const ROOFS = ['auto', 'gravel', 'green', 'solar', 'clayTile', 'standingSeam'] as const;
export const WINDOW_FRAMES = ['auto', 'anthracite', 'white', 'timber', 'aluminium'] as const;
export const GROUND_FLOORS = ['auto', 'shops', 'residential', 'office'] as const;
export const BACKGROUNDS = ['auto', 'urban', 'suburban', 'rural', 'studio'] as const;
export const VEGETATIONS = ['auto', 'streetTrees', 'meadow', 'lawn', 'none'] as const;
export const WEATHERS = ['clear', 'partlyCloudy', 'overcast', 'rain', 'snow', 'fog'] as const;
/** Tageszeit (Wert `light` aus Kompatibilitätsgründen): evening = goldene Stunde, dusk = blaue Stunde */
export const LIGHTS = ['auto', 'morning', 'noon', 'afternoon', 'evening', 'dusk', 'night'] as const;
export const SEASONS = ['auto', 'spring', 'summer', 'autumn', 'winter'] as const;
export const MOODS = ['natural', 'warm', 'crisp', 'soft', 'dramatic', 'hazy'] as const;
/**
 * Art der Materialkarte (Nutzer 02.12.2026: die farbige Karte färbte das Ergebnis ein – Magenta-Lisenen, gelbe Bänder):
 * `outline` = nur schwarze Grenzlinien zwischen den Materialien auf Weiß (keine Farbe, die durchschlagen kann; Lage der Grenzen bleibt),
 * `off` = keine Karte, Materialien nur als Text, `colour` = alte Karte mit reinen Farben (ältere Clients, gespeicherte Renderings).
 */
export const MATERIAL_MAP_KINDS = ['outline', 'off', 'colour'] as const;
/** Geometrietreue: wie frei das Modell Details ergänzen darf */
export const ADHERENCES = ['strict', 'balanced', 'creative'] as const;
/** Belebung mit Menschen und Autos (ersetzt `showPeopleAndCars`, das für ältere Clients weiter gilt) */
export const CROWDS = ['none', 'few', 'lively'] as const;
/** Belag von Wegen und Plätzen */
export const PAVINGS = ['auto', 'concretePavers', 'naturalStone', 'asphalt', 'gravel'] as const;
/** Fassadenbegrünung */
export const GREENINGS = ['none', 'climbers', 'balconyPlants'] as const;
/** Seitenverhältnisse, die das Bildmodell kennt (Gemini 3 Pro Image) */
export const ASPECT_RATIOS = ['1:1', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5', '16:9', '9:16', '21:9'] as const;

type Of<T extends readonly string[]> = T[number];

export interface BuildingMaterial {
  material: Of<typeof FACADE_MATERIALS>;
  /** Bildposition der Gebäudemitte im Eingabebild, −1 (links/oben) … 1 (rechts/unten) */
  x: number;
  y: number;
}

export interface RenderPromptInput {
  style?: Of<typeof RENDER_STYLES>;
  facadeMaterial?: Of<typeof FACADE_MATERIALS>;
  /** Material je Gebäude (Dok. 64): mit Bildposition, damit das Modell die Gebäude zuordnen kann */
  buildingMaterials?: BuildingMaterial[];
  roof?: Of<typeof ROOFS>;
  windowFrames?: Of<typeof WINDOW_FRAMES>;
  groundFloor?: Of<typeof GROUND_FLOORS>;
  background?: Of<typeof BACKGROUNDS>;
  vegetation?: Of<typeof VEGETATIONS>;
  weather?: Of<typeof WEATHERS>;
  light?: Of<typeof LIGHTS>;
  season?: Of<typeof SEASONS>;
  mood?: Of<typeof MOODS>;
  timeOfDayMinutes?: number;
  dayOfYear?: number;
  showPeopleAndCars?: boolean;
  notes?: string;
  floorCounts?: number[];
  buildingFunctions?: Record<string, unknown>[];
  cameraPitchDeg?: number;
  /** Fassade aus dem Grundriss im Eingabebild (Fenster, Türen, Balkone sichtbar) */
  hasFacades?: boolean;
  /** Eingabebild ist die Ansicht mit Google-3D-Umgebung (Photogrammetrie) statt des schattierten Modells */
  withPhoto?: boolean;
  /** Ortsname für den Hintergrund (optional) */
  locationName?: string;
  /** Materialien der Materialkarte in der Reihenfolge der Kartenfarben (Dok. 76 §15) */
  materialLegend?: (keyof typeof MASK_MATERIALS)[];
  /** die Materialkarte geht als zweites Bild ans Modell (sonst nennt der Prompt die Materialien nur als Text) */
  withMaterialMap?: boolean;
  /** Art der Karte, siehe MATERIAL_MAP_KINDS; fehlt = `colour` (ältere Clients) */
  materialMapKind?: Of<typeof MATERIAL_MAP_KINDS>;
  adherence?: Of<typeof ADHERENCES>;
  crowd?: Of<typeof CROWDS>;
  paving?: Of<typeof PAVINGS>;
  greening?: Of<typeof GREENINGS>;
  /**
   * Referenzbild des Nutzers als letztes Bild (Nutzer 29.11.2026): 'surroundings' = Anhalt für Bestand und Straßenraum,
   * 'mood' = Anhalt für Licht, Farben und Bildstimmung. Nur Vorlage, wird nie kopiert.
   */
  reference?: Of<typeof REFERENCE_PURPOSES>;
  /** Mehrere Referenzbilder (Nutzer 03.12.2026), in Reihenfolge – die letzten Bilder der Anfrage; ersetzt `reference` */
  references?: Of<typeof REFERENCE_PURPOSES>[];
  /**
   * Bauteiltabelle (Dok. 115 Stufe A): ausgewertete Bauteilkarte – je Gebäude Bauteil, Material und Bildbereiche. Ersetzt die
   * Materialzeilen (Fassade je Gebäude, Legende der Materialkarte); die Karte selbst geht nie ans Modell.
   */
  partRegions?: PartRegion[];
  /**
   * Ebenen (Dok. 115 Stufe B): `insert` = zweiter Schritt, die Neubauten werden per Maske in die schon fertige Umgebungsplatte gesetzt –
   * kein Satz zu Umgebung, Bäumen, Belebung und Wetter, dafür Angleichen an das Foto rundum.
   */
  layerStep?: 'insert';
  /**
   * Erdgeschoss je Gebäude (Dok. 115 Stufe D §6.1) mit Bildposition (−1…1) aus der Geschossnutzung; nur auf Augenhöhe ausgeschrieben,
   * ersetzt dort die allgemeine EG-Zeile
   */
  groundFloors?: { x: number; y: number; use: 'shops' | 'homes' | 'offices' }[];
  /** Stadtmöbel im Eingabebild (Laternen, Bänke, Fahrradbügel, Pflanzkübel) */
  streetFurniture?: boolean;
  /** Innenansicht (Dok. 115 Stufe D): Raum aus dem Grundriss, Eingabe = Lehmmodell des Raums mit echtem Ausblick */
  interior?: InteriorInput;
}

export const INTERIOR_FLOORS = ['oak', 'lightOak', 'tiles', 'screed'] as const;
export const INTERIOR_WALLS = ['white', 'lime', 'concrete'] as const;
export const INTERIOR_LIGHTS = ['daylight', 'evening'] as const;
export interface InteriorInput {
  roomType: string;
  roomLabel?: string;
  areaM2?: number;
  clearHeightM?: number;
  floorIndex?: number;
  viewDirection?: string;
  windowFacings?: string[];
  furniture?: string[];
  hasView?: boolean;
  floor?: Of<typeof INTERIOR_FLOORS>;
  walls?: Of<typeof INTERIOR_WALLS>;
  light?: Of<typeof INTERIOR_LIGHTS>;
}

const ROOM_EN: Record<string, string> = {
  WOHNEN: 'living room',
  WOHNKUECHE: 'open-plan living room with kitchen',
  KUECHE: 'kitchen',
  ESSEN: 'dining room',
  SCHLAFEN: 'main bedroom',
  ZIMMER: 'bedroom or study',
  BAD: 'bathroom',
  WC: 'guest toilet',
  DIELE: 'entrance hall',
  FLUR: 'hallway',
  ABSTELL: 'storage room',
  HWR: 'utility room',
};
const FURNITURE_EN: Record<string, string> = {
  'bett-doppel': 'double bed',
  'bett-einzel': 'single bed',
  kleiderschrank: 'wardrobe',
  einbauschrank: 'built-in floor-to-ceiling wardrobe',
  schreibtisch: 'desk',
  esstisch: 'dining table',
  stuhl: 'chair',
  sofa: 'sofa',
  sessel: 'armchair',
  couchtisch: 'coffee table',
  ecksofa: 'L-shaped corner sofa',
  sitzgruppe: 'seating group: sofa, coffee table and two armchairs',
  bartresen: 'bar counter with bar stools',
  sideboard: 'low sideboard',
  kommode: 'chest of drawers',
  regal: 'bookshelf',
  nachttisch: 'bedside table',
  kuechenzeile: 'kitchen run with wall cabinets, worktop, hob and sink',
  kochinsel: 'kitchen island',
  wc: 'wall-hung toilet',
  waschtisch: 'washbasin with mirror',
  handwaschbecken: 'small hand basin',
  dusche: 'level walk-in shower with a glass screen',
  badewanne: 'bathtub',
  waschmaschine: 'washing machine',
};
const FLOOR_EN: Record<Of<typeof INTERIOR_FLOORS>, string> = {
  oak: 'natural oak parquet',
  lightOak: 'pale white-oiled oak floorboards',
  tiles: 'large light grey stone-look tiles',
  screed: 'polished light grey screed',
};
const WALL_EN: Record<Of<typeof INTERIOR_WALLS>, string> = {
  white: 'smooth white plaster walls',
  lime: 'warm off-white lime plaster walls with a soft texture',
  concrete: 'smooth fair-faced concrete walls',
};
const WET = new Set(['BAD', 'WC']);

/** Prompt der Innenansicht (Dok. 115 Stufe D) */
export function buildInteriorPrompt(p: RenderPromptInput & { interior: InteriorInput }): string {
  const i = p.interior;
  const style = p.style ?? 'photorealistic';
  const room = ROOM_EN[i.roomType] ?? 'room';
  const counts = new Map<string, number>();
  for (const f of i.furniture ?? []) {
    const n = FURNITURE_EN[f];
    if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const furniture = [...counts].map(([n, c]) => (c > 1 ? `${c} × ${n}` : n));
  const floorName = i.floorIndex == null ? '' : i.floorIndex <= 0 ? ' on the ground floor' : ` on the ${ordinal(i.floorIndex)} floor`;
  const wet = WET.has(i.roomType);
  const head: Record<RenderStyle, string> = {
    photorealistic: 'Interior architectural photograph of a newly built apartment, full-frame camera with a 20 mm lens at 1.5 m eye height, verticals perfectly vertical (two-point perspective), natural true colours, crisp detail.',
    lineAndWash: 'Interior architectural illustration of a newly built apartment at eye height: fine black ink lines with light, transparent watercolour washes on white paper, verticals vertical.',
    physicalModel: 'Photograph into an architectural interior model: walls, floor and furniture in matt white card and light birch wood, soft studio light, verticals vertical.',
    workingModel: 'Photograph into a rough architectural working model of an interior: walls cut from grey chipboard with slightly uneven hand-cut edges, furniture as simple blocks of pale foam and card, pencil marks and glue seams visible, flat desk-lamp light, verticals vertical.',
    collage: 'Interior architectural collage at eye height, assembled from flat cut-out pieces: walls and floor as flat photographic material textures without shading gradients, furniture as cut-out photographs with crisp cut edges, flat translucent grey shadows, visible paper grain and a subtle print texture, muted pastel palette with one strong accent, verticals vertical.',
    pencilSketch: 'Freehand interior sketch in graphite on off-white sketch paper at eye height: loose confident lines, a few construction lines and overshooting corners, hatching for shade, no colour, verticals vertical.',
    gouache: 'Interior painting in opaque gouache on paper at eye height: flat matt areas of colour with soft visible brush strokes, simplified details, calm warm palette, verticals vertical.',
    diagram: 'Clean interior diagram: walls, floor and ceiling as smooth plain white surfaces with soft ambient occlusion, furniture as simple solid volumes in one muted petrol blue-green, no textures, soft even light, verticals vertical.',
  };
  const lines = [
    head[style],
    'The first image is a 3D clay model of exactly this room from exactly this camera. Keep the exact camera angle and framing, the room geometry, every wall, wall opening, window and door with its position and size, the ceiling height and every piece of furniture where it is, with its size and shape. Change nothing of the layout and add no windows, doors, columns or beams. Replace the plain clay surfaces with real materials and furnishings.',
    `The room: ${i.roomLabel ? `${i.roomLabel}, a ` : 'a '}${room}${i.areaM2 ? ` of about ${Math.round(i.areaM2)} m²` : ''}${i.clearHeightM ? `, clear ceiling height ${i.clearHeightM.toFixed(2)} m` : ''}${floorName}.`,
  ];
  if (furniture.length) lines.push(`Furniture in view (keep each as modelled): ${furniture.join(', ')}.`);
  if (MATERIAL_STYLES.has(style)) {
    const floor = wet ? 'large light grey stone-look floor tiles' : FLOOR_EN[i.floor ?? 'oak'];
    const walls = wet ? 'light wall tiles to 1.20 m and in the shower to the ceiling, white plaster above' : WALL_EN[i.walls ?? 'white'];
    const frames = p.windowFrames && p.windowFrames !== 'auto' ? `${p.windowFrames} window frames` : 'white window frames';
    lines.push(`Materials: ${floor}, ${walls}, a smooth white ceiling, ${frames}, white interior doors with slim frames, simple white skirting boards.`);
  }
  if (i.hasView) {
    lines.push(
      `The windows face ${i.windowFacings?.length ? i.windowFacings.join(' and ') : 'outside'}. What appears through the windows in the first image is the real view from this flat: keep those buildings, trees and sky where they are and make them photographic, brighter than the room as seen through real glass.`,
    );
  }
  if (i.light === 'evening') {
    lines.push('Light: early evening. The only light sources are two or three warm table and floor lamps standing on the furniture and the deep blue dusk outside the windows. No ceiling lights, no spotlights.');
  } else {
    lines.push(
      `Light: daylight only, entering through the windows${i.windowFacings?.length ? ` from the ${i.windowFacings[0]}` : ''}, soft shadows on the floor; all lamps switched off, no ceiling lights, no spotlights.`,
    );
  }
  lines.push(
    wet
      ? 'Styling: clean and calm, towels, a plant, a few bathroom items. '
      : 'Styling: lived-in but tidy – a rug, cushions, a few books, plants and a bowl; curtains or blinds only where they do not cover the windows. ',
  );
  if (p.notes) lines.push(`Note from the user: ${p.notes}`);
  lines.push('No people, no text, labels, logos or watermarks, no fisheye distortion. Keep the framing of the first image exactly: the same content at all four image edges.');
  return lines.join('\n');
}

const ordinal = (n: number) => (n === 1 ? 'first' : n === 2 ? 'second' : n === 3 ? 'third' : `${n}th`);

/** Möbel entfernen (Stufe D, wie die Bäume der Stufe C) */
export function buildFurnitureRemovalPrompt(): string {
  return [
    'Edit only the white area of the mask (the second image): remove every piece of furniture inside it from the first image, including its shadow and reflection.',
    'Fill the gaps with exactly what is behind and below it – floor, skirting boards, walls, sockets, radiators – continuing the surrounding surfaces, perspective and light.',
    'Do not add anything. Everything outside the mask stays exactly as it is. No text, labels or watermarks.',
  ].join('\n');
}

export function buildFurnitureBlendPrompt(): string {
  return [
    'Edit only the white area of the mask (the second image). It contains pieces of furniture that were moved to a new place in this room.',
    'Blend them in: match light, colour and sharpness to the photograph, give them natural contact shadows on the floor and remove any halo or cut edge around them.',
    'Keep every piece where it is, with its shape and size. Everything outside the mask stays exactly as it is. No text, labels or watermarks.',
  ].join('\n');
}

/** Bis zu so viele Referenzbilder je Rendering */
export const MAX_REFERENCES = 4;

/** Zweck des Referenzbilds */
export const REFERENCE_PURPOSES = ['surroundings', 'mood'] as const;
const REFERENCE: Record<Of<typeof REFERENCE_PURPOSES>, string> = {
  surroundings:
    'The last image is a reference photo of the real site surroundings supplied by the designer. Use it only as guidance for the character of the existing neighbouring buildings and the street space – facade materials, colours, window rhythm, roof forms, trees. ' +
    'Do not copy it or its composition: the camera, perspective, framing and all building volumes come from the first image. The proposed new buildings keep the materials given here.',
  mood:
    'The last image is a mood reference supplied by the designer. Use it only for light, colour palette, atmosphere and rendering character. ' +
    'Do not copy its content, buildings or composition: the camera, perspective, framing and all volumes come from the first image.',
};

/** Teilsätze je Zweck, wenn mehrere Referenzbilder mitgehen */
const REFERENCE_PART: Record<Of<typeof REFERENCE_PURPOSES>, string> = {
  surroundings:
    'a photo of the real site surroundings – use it only as guidance for the character of the existing neighbouring buildings and the street space (facade materials, colours, window rhythm, roof forms, trees).',
  mood: 'a mood reference – use it only for light, colour palette, atmosphere and rendering character.',
};

/** Satz zu den Referenzbildern: eins wie bisher („the last image“), mehrere einzeln nummeriert */
export function referenceText(refs: readonly Of<typeof REFERENCE_PURPOSES>[]): string | null {
  if (!refs.length) return null;
  if (refs.length === 1) return REFERENCE[refs[0]!];
  const n = refs.length;
  return [
    `The last ${n} images are references supplied by the designer, in this order:`,
    ...refs.map((r, i) => `Reference ${i + 1} of ${n} is ${REFERENCE_PART[r]}`),
    'Do not copy any of them or their composition: the camera, perspective, framing and all building volumes come from the first image. ' +
      (refs.includes('surroundings') ? 'The proposed new buildings keep the materials given here.' : ''),
  ]
    .join(' ')
    .trim();
}

const LOCK =
  'Keep the camera, perspective and framing of the input image exactly – same zoom, no closer crop, no reframing, no change of viewpoint: the four image edges must show the same content as the input. Change only surfaces, light and surroundings.';
const LOCK_END =
  'Keep the framing of the input exactly: same zoom and the same content at all four image edges. Match the geometry of the input: do not extend the buildings, do not add storeys and do not add new buildings. No text, labels, logos or watermarks.';

/** Stil je Blickhöhe (Augenhöhe unter 35° Neigung, sonst Luftbild) */
const STYLE: Record<RenderStyle, { eye: string; aerial: string }> = {
  photorealistic: {
    eye: 'Architectural photograph at eye level of a newly completed residential scheme. Natural light, true colours, crisp detail, as if taken with a full-frame camera.',
    aerial:
      'Aerial architectural photograph of a newly completed residential scheme, taken from exactly this drone position. Natural light, true colours, crisp detail.',
  },
  lineAndWash: {
    eye: 'Architectural line-and-wash illustration at eye level: fine black ink lines with light, transparent watercolour washes on white paper.',
    aerial:
      'Architectural line-and-wash illustration seen from above: fine black ink lines with light, transparent watercolour washes on white paper.',
  },
  physicalModel: {
    eye: 'Photograph of a physical architectural model, camera at model eye level: new buildings in matt white foam board with crisp edges, context in light birch wood, small abstract model trees, soft studio light.',
    aerial:
      'Photograph of a physical architectural model on a table, seen from above: new buildings in matt white foam board with crisp edges, context in light birch wood, small abstract model trees, soft studio light.',
  },
  workingModel: {
    eye: 'Photograph of a rough architectural working model, camera at model eye level: new buildings cut from grey chipboard and pale blue extruded foam with slightly uneven hand-cut edges, visible glue seams and pencil marks, window openings roughly cut or only drawn in pencil; neighbouring buildings as plain blocks of grey card without any details; streets and paths drawn in pencil on the grey board base; trees as small tufts of wire or dried twigs; a few loose card offcuts on the base; flat, slightly harsh desk-lamp light. It must look like a quick study model on the studio desk, not a polished presentation model. No people and no cars.',
    aerial:
      'Photograph of a rough architectural working model on a studio desk, seen from above: new buildings cut from grey chipboard and pale blue extruded foam with slightly uneven hand-cut edges, visible glue seams and pencil marks, window openings roughly cut or only drawn in pencil; neighbouring buildings as plain blocks of grey card without any details; streets and paths drawn in pencil on the grey board base; trees as small tufts of wire or dried twigs; a few loose card offcuts on the base; flat, slightly harsh desk-lamp light. It must look like a quick study model, not a polished presentation model. No people and no cars.',
  },
  collage: {
    eye: 'Architectural collage at eye level, assembled from flat cut-out pieces of paper and photographs. The new buildings are covered with flat photographic textures of their materials, pasted on without shading gradients; the sky is a single flat pale colour field with a faint old-paper texture; trees and people are cut-out photographs with crisp cut edges, some slightly out of scale; shadows are flat translucent grey shapes; neighbouring buildings are simplified flat paper planes in pale tones; visible paper grain, a subtle risograph print texture and slightly misregistered edges; a restrained palette of muted pastels with one or two strong accents. It must clearly read as a hand-made collage, not as a photograph or a rendering.',
    aerial:
      'Architectural collage seen from above, assembled from flat cut-out pieces of paper and photographs. The new buildings are covered with flat photographic textures of their materials, pasted on without shading gradients; the sky is a single flat pale colour field with a faint old-paper texture; trees and people are cut-out photographs with crisp cut edges, some slightly out of scale; shadows are flat translucent grey shapes; neighbouring buildings are simplified flat paper planes in pale tones; visible paper grain, a subtle risograph print texture and slightly misregistered edges; a restrained palette of muted pastels with one or two strong accents. It must clearly read as a hand-made collage, not as a photograph or a rendering.',
  },
  pencilSketch: {
    eye: 'Freehand architectural pencil sketch at eye level on off-white sketch paper: loose, confident graphite lines, some construction lines and overshooting corners, hatching for shade and cast shadows, no colour at all. The new buildings are drawn with firmer lines, the surroundings lighter and sparser, the drawing gets lighter toward the image edges. A few sketched people and trees as quick outlines.',
    aerial:
      'Freehand architectural pencil sketch seen from above on off-white sketch paper: loose, confident graphite lines, some construction lines and overshooting corners, hatching for shade and cast shadows, no colour at all. The new buildings are drawn with firmer lines, the surroundings lighter and sparser, the drawing gets lighter toward the image edges. Trees as quick scribbled circles.',
  },
  gouache: {
    eye: 'Architectural painting at eye level in opaque gouache on paper: flat, matt areas of colour with soft visible brush strokes, simplified details, calm harmonious palette and warm light, slightly graphic like a picture-book illustration. Facades keep the colours of their real materials.',
    aerial:
      'Architectural painting seen from above in opaque gouache on paper: flat, matt areas of colour with soft visible brush strokes, simplified details, calm harmonious palette and warm light, slightly graphic like a picture-book illustration. Facades keep the colours of their real materials.',
  },
  diagram: {
    eye: 'Clean urban design diagram rendered in 3D at eye level: the new buildings as smooth solid volumes in one single muted petrol blue-green, with their windows and balconies as modelled in the same colour; neighbouring buildings as plain white volumes without windows; the ground in very light grey, streets a shade lighter, green areas in a pale sage tint; trees as simple white spheres on thin stems; no textures anywhere, soft overcast light with gentle ambient-occlusion shadows. No people and no cars.',
    aerial:
      'Clean urban design diagram rendered in 3D seen from above: the new buildings as smooth solid volumes in one single muted petrol blue-green, with their windows and balconies as modelled in the same colour; neighbouring buildings as plain white volumes without windows; the ground in very light grey, streets a shade lighter, green areas in a pale sage tint; trees as simple white spheres on thin stems; no textures anywhere, soft overcast light with gentle ambient-occlusion shadows. No people and no cars.',
  },
};

const FACADE: Record<Of<typeof FACADE_MATERIALS>, string> = {
  mixed: 'Facades: calm contemporary materials that vary slightly between buildings – light render, brick and some timber accents.',
  redBrick: 'Facades: red clinker brick with fine light mortar joints, matt.',
  lightBrick: 'Facades: light sand-coloured brick with matching joints, matt.',
  whiteRender: 'Facades: smooth white mineral render, matt, clean edges.',
  woodCladding: 'Facades: vertical timber cladding, untreated larch, fresh and evenly toned.',
  glassAndSteel: 'Facades: glass curtain wall with slim dark steel mullions and transoms.',
  zinc: 'Facades: standing-seam zinc in dark blue-grey, regular vertical seams, matt.',
  concrete: 'Facades: smooth fair-faced concrete with a regular formwork pattern, light grey.',
  asModelled: 'Facades: keep the facade materials exactly as modelled in the input – every material stays on the surfaces where the input shows it.',
};

const ROOF: Record<Of<typeof ROOFS>, string> = {
  auto: '',
  gravel: 'Flat roofs: light grey gravel with a slim parapet.',
  green: 'Flat roofs: extensive green roof with low sedum planting.',
  solar: 'Flat roofs: rows of dark solar panels on a light roof membrane.',
  clayTile: 'Pitched roofs: red clay tiles.',
  standingSeam: 'Roofs: dark grey standing-seam metal.',
};

const FRAMES: Record<Of<typeof WINDOW_FRAMES>, string> = {
  auto: '',
  anthracite: 'window frames in dark anthracite metal',
  white: 'window frames in white',
  timber: 'window frames in natural oak',
  aluminium: 'window frames in light anodised aluminium',
};

const GROUND_FLOOR: Record<Exclude<Of<typeof GROUND_FLOORS>, 'auto'>, string> = {
  shops: 'Ground floors: shops and cafés with large shopfront windows and slim canopies.',
  residential: 'Ground floors: apartments with private front gardens behind low hedges.',
  office: 'Ground floors: offices with tall glazed fronts.',
};

const BACKGROUND: Record<Exclude<Of<typeof BACKGROUNDS>, 'auto'>, string> = {
  urban:
    'Surroundings: an existing European city quarter – neighbouring facades with windows and roofs, streets and pavements, a few street trees, photographically real, no landmarks.',
  suburban: 'Surroundings: a calm suburban neighbourhood with detached houses, gardens and mature trees.',
  rural: 'Surroundings: open fields, hedgerows and a small village edge.',
  studio: 'Background: a plain light grey studio backdrop without landscape or horizon.',
};

const VEGETATION: Record<Exclude<Of<typeof VEGETATIONS>, 'auto'>, string> = {
  streetTrees: 'Planting: street trees and small groups of trees in the open spaces, neatly kept.',
  meadow: 'Planting: wild flower meadow in the open spaces, tall grasses, unmown.',
  lawn: 'Planting: mown lawns and low shrubs in the open spaces.',
  none: 'No added planting beyond what the input shows.',
};

const WEATHER: Record<Of<typeof WEATHERS>, string> = {
  clear: 'clear blue sky',
  partlyCloudy: 'partly cloudy sky',
  overcast: 'overcast sky with soft, diffuse light',
  rain: 'light rain, wet reflective ground',
  snow: 'light snow on roofs and ground',
  fog: 'light morning fog softening the distance',
};

const LIGHT: Record<Exclude<Of<typeof LIGHTS>, 'auto'>, string> = {
  morning: 'low, cool morning sun',
  noon: 'high midday sun with crisp shadows',
  afternoon: 'warm afternoon sun from the side, soft long shadows',
  evening: 'golden hour – low, warm evening sun with long shadows and glowing facades',
  dusk: 'blue hour at dusk – deep blue sky, warm light in the windows and street lamps just on',
  night: 'night – dark blue sky, warmly lit windows, street lamps and facade lighting, no daylight',
};

/** kurz für die Atmosphäre-Zeile; ausführlich als eigene Zeile, weil die Jahreszeit sonst kaum umgesetzt wurde (Probe 21.11.: Winter mit grünen Wiesen) */
const SEASON: Record<Exclude<Of<typeof SEASONS>, 'auto'>, string> = {
  spring: 'spring',
  summer: 'summer',
  autumn: 'autumn',
  winter: 'winter',
};
const SEASON_LINE: Record<Exclude<Of<typeof SEASONS>, 'auto'>, string> = {
  spring: 'Season: spring – trees in fresh light-green leaf, some blossoming fruit trees, bright green lawns, first flowers in the beds.',
  summer: 'Season: summer – trees in full dark-green foliage, lush lawns and planting, strong daylight.',
  autumn: 'Season: autumn – deciduous trees in yellow, orange and red leaves, some fallen leaves on lawns and pavements, evergreens stay green.',
  winter:
    'Season: winter – every deciduous tree and shrub is completely bare, only branches and twigs, no leaves at all; lawns are dormant, dull brown-green or faded; no flowers, no fresh green; evergreen conifers and hedges stay dark green; cold, low winter light.',
};

const ADHERENCE: Record<Exclude<Of<typeof ADHERENCES>, 'balanced'>, string> = {
  strict:
    'Treat the input as a strict template: change only surface texture, light, sky and planting. Add no facade elements, canopies, signs or objects that the input does not show.',
  creative:
    'You may add small, plausible facade details – reveals, sills, drainpipes, slim canopies – and richer landscaping, as long as every volume, storey and opening stays as in the input.',
};

const CROWD: Record<Exclude<Of<typeof CROWDS>, 'none'>, string> = {
  few: 'A few people on the paths and some parked or passing cars, to scale.',
  lively: 'A lively everyday scene: people walking, cycling and sitting outside, some parked and passing cars – all to scale and never hiding the buildings.',
};

const PAVING: Record<Exclude<Of<typeof PAVINGS>, 'auto'>, string> = {
  concretePavers: 'Paths and squares: light grey concrete pavers in a regular bond.',
  naturalStone: 'Paths and squares: natural stone paving in warm grey granite.',
  asphalt: 'Paths and squares: smooth dark asphalt with light kerbs.',
  gravel: 'Paths and squares: water-bound gravel surfaces in sand colour.',
};

const GREENING: Record<Exclude<Of<typeof GREENINGS>, 'none'>, string> = {
  climbers: 'Facade greening: some climbing plants on steel cables on the closed wall areas, never over windows.',
  balconyPlants: 'Facade greening: planters with shrubs and flowers on balconies and roof terraces.',
};

const MOOD: Record<Exclude<Of<typeof MOODS>, 'natural'>, string> = {
  warm: 'Light mood: warm and inviting, golden tones, gentle contrast.',
  crisp: 'Light mood: bright and crisp, clean whites, high clarity, saturated but true colours.',
  soft: 'Light mood: soft and calm, low contrast, pale airy tones, open shadows.',
  dramatic: 'Light mood: dramatic, strong contrast between sunlit facades and deep shadows, sculpted clouds.',
  hazy: 'Light mood: hazy and atmospheric, slight haze in the distance, muted colours.',
};

function lightFromTime(minutes?: number): string {
  if (minutes === undefined) return '';
  const h = minutes / 60;
  if (h < 6.5 || h >= 20.5) return LIGHT.dusk;
  if (h < 9.5) return LIGHT.morning;
  if (h >= 17.5) return LIGHT.evening;
  return LIGHT.noon;
}

function seasonOf(day?: number, chosen?: Of<typeof SEASONS>): Exclude<Of<typeof SEASONS>, 'auto'> | null {
  if (chosen && chosen !== 'auto') return chosen;
  if (day === undefined) return null;
  if (day < 80 || day >= 355) return 'winter';
  if (day < 172) return 'spring';
  if (day < 266) return 'summer';
  return 'autumn';
}

/** „links“, „vorn rechts“, „in der Mitte“ … aus der Bildposition */
const GF_EYE: Record<'shops' | 'homes' | 'offices', string> = {
  shops: 'shops and cafés with large shopfront windows, glazed entrance doors, slim canopies and a few café tables, no brand names',
  homes: 'apartments raised half a storey, with small front gardens behind low hedges, a recessed house entrance with canopy, letterboxes and bicycles',
  offices: 'offices with tall glazed fronts and a clear main entrance',
};
/** Erdgeschoss je Gebäude auf Augenhöhe: gleiche Nutzung zusammengefasst, sonst mit Bildposition */
function groundFloorLines(list: { x: number; y: number; use: 'shops' | 'homes' | 'offices' }[]): string {
  const uses = new Set(list.map((g) => g.use));
  if (uses.size === 1) return `Ground floors of the new buildings: ${GF_EYE[list[0]!.use]}.`;
  return `Ground floors of the new buildings: ${list
    .slice(0, 8)
    .map((g) => `the building ${where(g.x, g.y)} has ${GF_EYE[g.use]}`)
    .join('; ')}.`;
}

function where(x: number, y: number): string {
  const h = x < -0.33 ? 'left' : x > 0.33 ? 'right' : '';
  const v = y > 0.33 ? 'front' : y < -0.33 ? 'back' : '';
  if (!h && !v) return 'in the centre';
  if (!v) return `on the ${h}`;
  if (!h) return v === 'front' ? 'in the foreground' : 'in the background';
  return `${v} ${h}`;
}

/**
 * Fassaden je Gebäude; null, wenn alle gleich (dann gilt die allgemeine Fassadenzeile). Die Gebäude werden von links nach rechts
 * gezählt (bei gleicher Lage von hinten nach vorn) – grobe Lagewörter allein unterschieden Häuser in einer Reihe nicht (Probe Cotta 21.11.).
 */
function facadesPerBuilding(list?: BuildingMaterial[]): string | null {
  if (!list?.length || new Set(list.map((b) => b.material)).size < 2) return null;
  const sorted = [...list].sort((a, b) => a.x - b.x || a.y - b.y);
  const groups = new Map<string, number[]>();
  sorted.forEach((b, i) => groups.set(b.material, [...(groups.get(b.material) ?? []), i + 1]));
  const join = (n: number[]) => (n.length === 1 ? `building ${n[0]}` : `buildings ${n.slice(0, -1).join(', ')} and ${n.at(-1)}`);
  const parts = [...groups].map(
    ([mat, nums]) => `${join(nums)} – ${FACADE[mat as Of<typeof FACADE_MATERIALS>].replace(/^Facades: /, '').replace(/\.$/, '')}`,
  );
  const hint = sorted.length > 1 ? ` (${sorted.map((b, i) => `building ${i + 1} ${where(b.x, b.y)}`).join(', ')})` : '';
  return `Facades differ per building – each volume is tinted in its material colour in the input. Counting the new buildings from left to right${hint}: ${parts.join('; ')}.`;
}

function storeysLine(floorCounts?: number[]): string {
  const floors = (floorCounts ?? []).filter((n) => Number.isFinite(n) && n > 0);
  if (!floors.length) return '';
  const min = Math.min(...floors);
  const max = Math.max(...floors);
  return `The new buildings have ${min === max ? `${min}` : `${min} to ${max}`} storeys – keep exactly the storeys of the input.`;
}

function hasCommercialGround(fns?: Record<string, unknown>[]): boolean {
  for (const b of fns ?? []) {
    const floors = (Array.isArray(b.floors) ? b.floors : []) as { name?: unknown }[];
    const first = floors[0]?.name;
    if (typeof first === 'string' && /retail|shop|commerc|gewerbe|laden|handel|gastro|café|cafe|office|büro/i.test(first)) return true;
  }
  return false;
}

/** Baut den Prompt. Leere Bausteine fallen weg; Reihenfolge siehe Dateikopf. */
export function buildRenderPrompt(p: RenderPromptInput): string {
  if (p.interior) return buildInteriorPrompt(p as RenderPromptInput & { interior: InteriorInput });
  const style = p.style ?? 'photorealistic';
  const aerial = (p.cameraPitchDeg ?? 30) >= 35;
  const realistic = MATERIAL_STYLES.has(style);
  const model = MODEL_STYLES.has(style);
  const insert = p.layerStep === 'insert';
  const lines: string[] = insert ? [] : [LOCK, STYLE[style][aerial ? 'aerial' : 'eye']];

  if (insert) {
    lines.push(
      'Edit only the white area of the mask (the second image); everything outside it must stay exactly as it is in the first image. ' +
        'The first image is a finished photograph of a real place. Inside the mask it shows the proposed new buildings as plain coloured 3D volumes with simple shading, and a rough darkening where their shadows fall. ' +
        'Turn the volumes into finished, real buildings that sit naturally in this photograph: same light direction, colour temperature, sharpness, depth of field and grain as the rest of the image. ' +
        'Draw their cast shadows and contact shadows on the ground within the mask, consistent with the shadows in the photograph. ' +
        'The volumes are the exact geometry: keep every window, balcony, storey line, recess and roof edge at its position and size; only change surfaces, never shapes.',
    );
  } else if (p.withPhoto) {
    lines.push(
      'The input image has two layers. Foreground: the proposed new buildings, shown as plain untextured volumes – they are the subject; apply the materials and details below to them. ' +
        `Backdrop: a photogrammetric 3D scan of the real neighbourhood${p.locationName ? ` of ${p.locationName}` : ''} with typical artefacts (blobby trees, blurry textures, melted cars). ` +
        'Keep the backdrop recognisable and in place, but make it read as a real photograph; match the light of the new buildings to it.',
    );
  } else {
    lines.push(
      'The input is a shaded 3D model view: the new buildings are the coloured volumes with dark outlines, neighbouring buildings are pale grey. ' +
        'The ground is a pale map: white bands are streets – make them asphalt roads with pavements and kerbs; pale green areas are lawns and planting; the light grey-green rest is a mix of paving, gardens and grass. ' +
        'Replace every flat model surface with real materials; keep every volume where it is.',
    );
  }
  lines.push('Keep every building with its exact outline, height and roof shape.');
  const storeys = storeysLine(p.floorCounts);
  if (storeys) lines.push(storeys);

  const perBuilding = facadesPerBuilding(p.buildingMaterials);
  const single = p.buildingMaterials?.length && !perBuilding ? p.buildingMaterials[0]!.material : (p.facadeMaterial ?? 'mixed');
  // Bauteiltabelle (Dok. 115): sagt je Gebäude, welches Material wo sitzt; die allgemeine Fassadenzeile bleibt nur für Gebäude ohne
  // Wandangabe (Material „gemischt“) und ist dann ausdrücklich auf diese beschränkt
  const parts = realistic ? partTableText(p.partRegions ?? []) : null;
  const tableWalls = parts ? new Set((p.partRegions ?? []).filter((r) => r.part === 'walls').map((r) => r.building)) : null;
  if (realistic && tableWalls?.size) {
    if ((p.facadeMaterial ?? 'mixed') === 'mixed')
      lines.push(`${FACADE.mixed.replace(/\.$/, '')} – only for new buildings without walls in the table below.`);
  } else if (realistic) lines.push(perBuilding ?? FACADE[single]);
  else if ((style === 'lineAndWash' || style === 'pencilSketch') && p.facadeMaterial && p.facadeMaterial !== 'mixed')
    lines.push(`${style === 'pencilSketch' ? 'Hatching hints' : 'Washes hint'} at the facade material: ${FACADE[p.facadeMaterial].replace(/^Facades: /, '')}`);

  // gestaltete Gebäude: Materialkarte als zweites Bild mit Legende, sonst die Materialien als Text
  const legend = (p.materialLegend ?? []).filter((id) => id in MASK_MATERIALS).slice(0, MASK_COLOURS.length);
  if (parts) {
    lines.push(parts);
    if (p.withMaterialMap && (p.materialMapKind ?? 'colour') === 'outline')
      lines.push(
        'The second image is a black-and-white boundary map of the same view, not a picture to reproduce: thin black lines on white mark exactly where one material ends and the next begins. ' +
          'It carries no colour. Keep every change of material exactly on these lines, and never draw the lines themselves.',
      );
    lines.push('Every surface shows the true colour of its real material. No flat signal colours such as magenta, violet, cyan, neon green or bright yellow on the buildings.');
  } else if (legend.length && !model) {
    const kind = p.materialMapKind ?? 'colour';
    const names = legend.map((id) => MASK_MATERIALS[id]).join('; ');
    if (p.withMaterialMap && kind === 'outline')
      lines.push(
        `The second image is a black-and-white boundary map of the same view, not a picture to reproduce: thin black lines on white mark exactly where one facade material ends and the next begins on the modelled buildings. ` +
          `It carries no colour. Take each material from the first image and from this list: ${names}. Keep every change of material exactly on these lines, and never draw the lines themselves.`,
      );
    else if (p.withMaterialMap && kind === 'colour')
      lines.push(
        `The second image is a material map of the same view, not a picture to reproduce: on the modelled buildings each flat colour marks one material – ${legend
          .map((id, i) => `${MASK_COLOURS[i]![1]}: ${MASK_MATERIALS[id]}`)
          .join('; ')}. Apply each material exactly within its coloured area and keep the boundaries between materials where the map shows them. Black areas carry no material instruction. Never show the map colours in the result.`,
      );
    else lines.push(`Materials of the modelled facades, placed as the input shows them: ${names}.`);
    // Einfärben durch die Karte verhindern (Nutzer 02.12.2026): echte Materialfarben, keine Signalfarben
    if (p.withMaterialMap && realistic)
      lines.push('Every surface shows the true colour of its real material. No flat signal colours such as magenta, violet, cyan, neon green or bright yellow on the buildings.');
  }

  const frames = FRAMES[p.windowFrames ?? 'auto'];
  if (p.hasFacades) {
    lines.push(
      `Match the input – windows, doors and balconies: keep their number, size and position${frames ? `, ${frames}` : ''}; don't add, invent or move any.`,
    );
  } else if (!model) {
    lines.push(
      `Windows: a calm, regular window pattern that follows the storey heights${frames ? `, ${frames}` : ''}; no balconies unless the input shows them.`,
    );
  }
  if (realistic && ROOF[p.roof ?? 'auto']) lines.push(ROOF[p.roof ?? 'auto']);
  if (realistic && p.greening && p.greening !== 'none') lines.push(GREENING[p.greening]);

  if (!model) {
    const gf = p.groundFloor ?? 'auto';
    if (gf !== 'auto') lines.push(GROUND_FLOOR[gf]);
    else if (!aerial && p.groundFloors?.length) lines.push(groundFloorLines(p.groundFloors));
    else if (hasCommercialGround(p.buildingFunctions)) lines.push(GROUND_FLOOR.shops);
  }
  if (realistic && !aerial && p.streetFurniture)
    lines.push('The small grey objects on the pavements are street furniture: slim street lamps, wooden benches, steel bicycle stands and planters with shrubs – keep each one where it is, at its size.');

  if (!model && !p.withPhoto && !insert) {
    const bg = p.background ?? 'auto';
    if (bg !== 'auto') lines.push(BACKGROUND[bg]);
    else
      lines.push(
        'Surroundings: turn the grey neighbouring volumes into plausible, calm existing buildings with windows and roofs; streets and pavements in real materials.',
      );
  }
  if (realistic && !insert) {
    const veg = p.vegetation ?? 'auto';
    if (veg !== 'auto') lines.push(VEGETATION[veg]);
    if (p.paving && p.paving !== 'auto') lines.push(PAVING[p.paving]);
  }

  if (!model && !insert) {
    const chosenLight = p.light && p.light !== 'auto';
    const light = chosenLight ? LIGHT[p.light as Exclude<Of<typeof LIGHTS>, 'auto'>] : lightFromTime(p.timeOfDayMinutes);
    const se = seasonOf(p.dayOfYear, p.season);
    const atmo = [WEATHER[p.weather ?? 'partlyCloudy'], light, se ? SEASON[se] : ''].filter(Boolean).join(', ');
    lines.push(`Atmosphere: ${atmo}.`);
    if (se && realistic) lines.push(SEASON_LINE[se]);
    // gewählte Tageszeit weicht oft vom Sonnenstand der Szene ab: Schatten im Eingabebild nur als Anhalt
    if (chosenLight) lines.push('Relight the whole scene for this time of day; the shadows in the input are only a rough guide.');
    if (p.mood && p.mood !== 'natural') lines.push(MOOD[p.mood]);
    const crowd = p.crowd ?? (p.showPeopleAndCars === false ? 'none' : 'few');
    lines.push(crowd === 'none' ? 'No people and no cars.' : CROWD[crowd]);
  }
  if (p.adherence && p.adherence !== 'balanced') lines.push(ADHERENCE[p.adherence]);

  const refText = referenceText(p.references ?? (p.reference ? [p.reference] : []));
  if (refText) lines.push(refText);
  if (p.notes?.trim()) lines.push(`Designer notes (follow them unless they contradict the geometry): ${p.notes.trim()}`);
  lines.push(
    insert
      ? 'Keep the outline of every new building exactly as the volumes inside the mask show it: no extra storeys, no extensions, no new buildings. Do not change anything outside the mask. No text, labels, logos or watermarks.'
      : LOCK_END,
  );
  return lines.join('\n');
}

/**
 * Umgebungsplatte (Dok. 115 Stufe B, Schritt 1): die Umgebung ohne Neubauten als hochaufgelöstes Foto neu zeichnen. Grundlage ist das
 * saubere Modell (LoD2-Nachbarn, Gelände, Straßen); eine Google-3D-Ansicht derselben Kamera dient – falls dabei – nur als Vorlage für
 * Charakter und Farben, nie für ihre Pixel.
 */
/**
 * Bodenkarte (Nutzer 16.12.): Kennfarben der Bodenarten – muss mit GROUND_CLASS_COLORS in apps/web/src/lib/scene/vectorBasemap.ts
 * übereinstimmen. Schwarz = Gebäude und alles ohne Aussage.
 */
export const GROUND_CLASSES: readonly (readonly [colour: string, name: string, meaning: string])[] = [
  ['#ff0000', 'red', 'railway tracks – steel rails on sleepers in a grey ballast bed, one strip per track'],
  ['#ffff00', 'yellow', 'roads – asphalt carriageways'],
  ['#ff8000', 'orange', 'footpaths, pavements and pedestrian areas'],
  ['#ff00ff', 'magenta', 'car parks'],
  ['#00ff00', 'green', 'lawns, parks, planting and woodland'],
  ['#0000ff', 'blue', 'water'],
  ['#00ffff', 'cyan', 'trees – each cyan blob is one tree with that crown size'],
  ['#ffffff', 'white', 'other open ground – take its surface from the first image'],
];

export function groundMapText(ordinal: string): string {
  return (
    `The ${ordinal} image is a ground map of exactly the same view, not a picture to reproduce: each flat colour marks what the ground really is – ` +
    GROUND_CLASSES.map(([, n, m]) => `${n}: ${m}`).join('; ') +
    '; black: buildings, carries no instruction about the ground. ' +
    'The ground map decides the type of every ground area: where it is red there are railway tracks, even if the scan looks like a road or a field; never turn tracks, roads, paths or green areas into something else, and keep their edges where the map shows them. ' +
    'Never show the map colours in the result.'
  );
}

export function buildPlatePrompt(p: RenderPromptInput & { withScanReference?: boolean; withModelReference?: boolean; baseIsScan?: boolean; groundMapOrdinal?: string }): string {
  const aerial = (p.cameraPitchDeg ?? 30) >= 35;
  const lines: string[] = [LOCK, STYLE.photorealistic[aerial ? 'aerial' : 'eye'].replace('of a newly completed residential scheme', `of an existing neighbourhood${p.locationName ? ` in ${p.locationName}` : ''}`)];
  if (p.baseIsScan)
    lines.push(
      'The input image is a photogrammetric 3D scan of a real place with typical artefacts (blobby trees, blurry and smeared textures, melted cars, jagged roof edges). ' +
        'Redraw it as a new, sharp, high-resolution photograph: keep every building, street and tree where it is, with the same outline and height, but draw every surface anew instead of copying the scan pixels. ' +
        'Keep what the ground really is: railway tracks stay railway tracks with rails, sleepers and ballast, roads stay roads, green areas stay green, open lots stay open; never turn one into another. ' +
        'Each blobby tree in the scan stays one tree at that spot with that crown size and height – do not add, remove, move or reshape trees.',
    );
  else
    lines.push(
      'The input image is a plain 3D model of a real place: pale volumes are the existing buildings, the ground is a pale map where white bands are streets and pale green areas are lawns and planting. ' +
        'Render it as a high-resolution photograph of this place: every volume becomes a plausible existing building with windows, facade materials and its roof; streets get asphalt, pavements and kerbs. Keep every volume where it is, with its exact outline, height and roof shape.',
    );
  if (p.withModelReference)
    lines.push(
      'The second image is a clean 3D model of exactly the same view (pale volumes = existing buildings, coloured shapes = trees). Use it only for the exact outlines, heights and roof shapes of the buildings, which the scan blurs; take colours, materials and the look of trees and ground from the first image. Never copy its pale colours.',
    );
  if (p.groundMapOrdinal) lines.push(groundMapText(p.groundMapOrdinal));
  if (p.withScanReference)
    lines.push(
      'The second image is a photogrammetric scan of exactly the same view. Use it only as a reference for the real character of the place – facade colours and materials, roof colours, trees, hedges, street furniture – never copy its blurry pixels or its artefacts.',
    );
  lines.push('There are empty plots where new buildings will be added later: keep them as plain, calm open ground (paving, grass or a construction-free site) and do not add any building there.');
  const veg = p.vegetation ?? 'auto';
  if (veg !== 'auto') lines.push(VEGETATION[veg]);
  if (p.paving && p.paving !== 'auto') lines.push(PAVING[p.paving]);
  if (p.streetFurniture && !aerial)
    lines.push('The small grey objects on the pavements are street furniture: slim street lamps, wooden benches, steel bicycle stands and planters with shrubs – keep each one where it is, at its size.');
  const chosenLight = p.light && p.light !== 'auto';
  const light = chosenLight ? LIGHT[p.light as Exclude<Of<typeof LIGHTS>, 'auto'>] : lightFromTime(p.timeOfDayMinutes);
  const se = seasonOf(p.dayOfYear, p.season);
  lines.push(`Atmosphere: ${[WEATHER[p.weather ?? 'partlyCloudy'], light, se ? SEASON[se] : ''].filter(Boolean).join(', ')}.`);
  if (se) lines.push(SEASON_LINE[se]);
  if (chosenLight) lines.push('Relight the whole scene for this time of day; the shadows in the input are only a rough guide.');
  if (p.mood && p.mood !== 'natural') lines.push(MOOD[p.mood]);
  const crowd = p.crowd ?? (p.showPeopleAndCars === false ? 'none' : 'few');
  lines.push(crowd === 'none' ? 'No people and no cars.' : CROWD[crowd]);
  lines.push('Keep the framing of the input exactly: same zoom and the same content at all four image edges. No text, labels, logos or watermarks.');
  return lines.join('\n');
}

const PART_LABEL: Record<string, string> = {
  walls: 'facade walls',
  trim: 'facade trim (bands, plinth, parapets)',
  roof: 'roof surface',
  awnings: 'awnings',
  terrace: 'roof terrace decking',
  pv: 'solar panels',
  slabs: 'balcony slabs',
  frames: 'window frames',
  glazing: 'windows',
  railings: 'railings',
  sills: 'window sills',
  doors: 'doors',
};

/** Nachbesserung einer Fläche (Dok. 115 §4.4): nur das Material in der Maske ändern */
export function buildFixPrompt(part: string, material: string): string {
  return [
    `Edit only the white area of the mask (the second image): it covers the ${PART_LABEL[part] ?? part} of a building in the first image.`,
    `Make this surface ${material}.`,
    'Keep its exact shape, perspective, openings, joints direction, light, shadows and reflections; it must blend seamlessly into the photograph. Everything outside the mask stays exactly as it is. No text, labels or watermarks.',
  ].join('\n');
}

/** nächstes Seitenverhältnis des Bildmodells zu Breite/Höhe */
export function nearestAspectRatio(width: number, height: number): Of<typeof ASPECT_RATIOS> {
  const r = width / Math.max(1, height);
  let best: Of<typeof ASPECT_RATIOS> = '4:3';
  let diff = Infinity;
  for (const a of ASPECT_RATIOS) {
    const [w, h] = a.split(':').map(Number) as [number, number];
    const d = Math.abs(Math.log(r / (w / h)));
    if (d < diff) {
      diff = d;
      best = a;
    }
  }
  return best;
}

/** Bäume entfernen (Dok. 115 Stufe C): baumfreie Platte, aus der die Bäume als Ebenen freigestellt werden */
export function buildTreeRemovalPrompt(withStreet = false): string {
  return [
    withStreet
      ? 'Edit only the white area of the mask (the second image): remove every tree, shrub crown, street lamp, bench, bicycle stand and planter inside it from the first image, together with their shadows.'
      : 'Edit only the white area of the mask (the second image): remove every tree, shrub crown and tree shadow inside it from the first image.',
    'Fill the gaps with exactly what would be behind and below them – ground, lawn, paving, pavement, road markings, facades, windows or sky – continuing the surrounding surfaces, perspective, light and shadows.',
    'Do not add any new object, person, car or plant. Everything outside the mask stays exactly as it is. No text, labels or watermarks.',
  ].join('\n');
}

/** verschobene Bäume angleichen: Licht, Schatten, Kontakt zum Boden, ohne Form und Ort zu ändern */
export function buildTreeBlendPrompt(withStreet = false): string {
  return [
    `Edit only the white area of the mask (the second image). It contains ${withStreet ? 'trees and street furniture' : 'trees'} that were moved to a new place in this photograph.`,
    'Blend them in: match their light, colour and sharpness to the photograph, give them a natural contact with the ground and draw their cast shadows in the same direction and softness as the other shadows in the image. Remove any leftover halo or cut edge around them.',
    'Keep every tree where it is, with its shape and size. Everything outside the mask stays exactly as it is. No text, labels or watermarks.',
  ].join('\n');
}

/* ---------------- Dok. 117: vollständige Objekte als Sprites ---------------- */

const STREET_EN: Record<string, string> = { lamp: 'a street lamp', bench: 'a bench', bikeRack: 'a bicycle stand', planter: 'a planter with shrubs' };
const TREE_SPECIES_EN: Record<string, string> = {
  lime: 'a mature lime tree',
  maple: 'a mature maple tree',
  oak: 'a mature oak tree',
  plane: 'a mature plane tree',
  birch: 'a birch tree',
  cherry: 'an ornamental cherry tree',
  pine: 'a pine tree',
};
export const TREE_SPECIES = Object.keys(TREE_SPECIES_EN) as [string, ...string[]];
export const treeSpeciesWord = (k: string) => TREE_SPECIES_EN[k] ?? 'a mature deciduous street tree';

/** Wort für ein Objekt der Baumkarte (Baum, Stadtmöbel, Möbel) */
export function objectWord(o: { kind: string; type?: string }): string {
  if (o.kind === 'street') return STREET_EN[o.type ?? ''] ?? 'a piece of street furniture';
  if (o.kind === 'furniture') return FURNITURE_EN[o.type ?? ''] ? `the ${FURNITURE_EN[o.type ?? '']}` : 'a piece of furniture';
  return 'a tree';
}

/** Freistellen mit Ergänzen (E2): Bild 1 = Rendering, Bild 2 = dasselbe mit rotem Kasten um das Objekt */
export function buildSpriteCutPrompt(word: string): string {
  return [
    `Image 2 is Image 1 with a red box around one object: ${word}.`,
    'Output ONLY that object from Image 1, on a transparent background, on a full canvas the same size as Image 1, at exactly its original position and scale, with its lighting, colours and edge detail.',
    'Complete the parts of the object that are hidden behind other things in Image 1 (branches behind other trees, a trunk behind a car or a fence, a leg behind a table), so the object is whole.',
    'Do not include its shadow, the ground, other objects, people or the red box. No text.',
  ].join('\n');
}

/** Neues Objekt pflanzen (E4): Bild 1 = Rendering, Bild 2 = dasselbe mit rotem Kasten an der Pflanzstelle */
export function buildPlantPrompt(word: string, season?: string, indoor = false): string {
  return [
    `Image 2 is Image 1 with a red box. Create ${word}${season ? ` in ${season}` : ''} that stands on the ${indoor ? 'floor' : 'ground'} at the red box: its base at the bottom centre of the box, its top touching the top of the box.`,
    'Match the camera perspective, scale, sunlight direction, colours and sharpness of Image 1 exactly, as if it had been photographed there.',
    'Output ONLY the new object, on a transparent background, on a full canvas the same size as Image 1, so it can be laid directly over Image 1. No ground, no shadow, no red box, no text.',
  ].join('\n');
}

/** Schattenschritt (E3): Maske = Bodenflächen um die Füße der versetzten Objekte und ihre alten Plätze, ohne die Objekte selbst */
export function buildShadowPrompt(furnitureOnly = false): string {
  return [
    `Edit only the white area of the mask (the second image). ${furnitureOnly ? 'Pieces of furniture' : 'Trees and objects'} were placed into this ${furnitureOnly ? 'room' : 'photograph'} and still lack contact with the ${furnitureOnly ? 'floor' : 'ground'}.`,
    `Paint their natural cast shadows and contact shadows on the ${furnitureOnly ? 'floor' : 'ground'}, in the same direction, length, colour and softness as the other shadows in the image.`,
    'Where an object was removed, the ground must look untouched: no trace, no old shadow, no seam.',
    'Do not change the objects themselves, the buildings or anything outside the mask. No text, labels or watermarks.',
  ].join('\n');
}

/**
 * Objektkatalog zum Setzen (Dok. 117 E4/E5/E8): Wort für den Prompt, Höhe in m (für die Bildhöhe an der Pflanzstelle), Breite/Höhe des
 * roten Kastens, Ebenenart. Bäume, Personen, Autos und Stadtmöbel draußen; Möbel aus `planFurnish` drinnen.
 */
export interface PlantObject {
  word: string;
  height: number;
  aspect: number;
  kind: 'scenario' | 'street' | 'person' | 'car' | 'furniture';
}
const tree = (word: string, height = 10, aspect = 0.75): PlantObject => ({ word, height, aspect, kind: 'scenario' });
const furn = (key: string, height: number, aspect: number): PlantObject => ({ word: `a ${FURNITURE_EN[key] ?? key}`, height, aspect, kind: 'furniture' });
export const PLANT_CATALOG: Record<string, PlantObject> = {
  lime: tree(TREE_SPECIES_EN.lime!),
  maple: tree(TREE_SPECIES_EN.maple!),
  oak: tree(TREE_SPECIES_EN.oak!, 12, 0.85),
  plane: tree(TREE_SPECIES_EN.plane!, 14, 0.8),
  birch: tree(TREE_SPECIES_EN.birch!, 9, 0.5),
  cherry: tree(TREE_SPECIES_EN.cherry!, 6, 0.9),
  pine: tree(TREE_SPECIES_EN.pine!, 12, 0.5),
  person: { word: 'one person walking, everyday clothes', height: 1.75, aspect: 0.4, kind: 'person' },
  couple: { word: 'two people walking side by side, everyday clothes', height: 1.75, aspect: 0.75, kind: 'person' },
  family: { word: 'a parent walking with a small child', height: 1.75, aspect: 0.7, kind: 'person' },
  cyclist: { word: 'a person riding a bicycle', height: 1.8, aspect: 1, kind: 'person' },
  car: { word: 'a parked mid-size car in a muted colour', height: 1.5, aspect: 2.6, kind: 'car' },
  lamp: { word: STREET_EN.lamp!, height: 4.8, aspect: 0.25, kind: 'street' },
  bench: { word: STREET_EN.bench!, height: 0.85, aspect: 2.2, kind: 'street' },
  bikeRack: { word: STREET_EN.bikeRack!, height: 0.8, aspect: 2.5, kind: 'street' },
  planter: { word: STREET_EN.planter!, height: 1.1, aspect: 1.2, kind: 'street' },
  sofa: furn('sofa', 0.85, 2.6),
  sessel: furn('sessel', 0.9, 1),
  couchtisch: furn('couchtisch', 0.45, 2.2),
  esstisch: { word: 'a dining table with four chairs', height: 0.9, aspect: 2, kind: 'furniture' },
  stuhl: furn('stuhl', 0.9, 0.55),
  schreibtisch: furn('schreibtisch', 0.75, 1.8),
  'bett-doppel': furn('bett-doppel', 0.9, 2.2),
  'bett-einzel': furn('bett-einzel', 0.9, 1.6),
  kleiderschrank: furn('kleiderschrank', 2.2, 0.9),
  regal: { word: 'a bookshelf with books', height: 2, aspect: 0.8, kind: 'furniture' },
  stehlampe: { word: 'a floor lamp', height: 1.6, aspect: 0.3, kind: 'furniture' },
  zimmerpflanze: { word: 'a large potted indoor plant', height: 1.4, aspect: 0.7, kind: 'furniture' },
  teppich: { word: 'a rug lying flat on the floor', height: 0.05, aspect: 12, kind: 'furniture' },
};
export const PLANT_OBJECTS = Object.keys(PLANT_CATALOG) as [string, ...string[]];

/** Zerlegung (E6) für Bilder ohne Baumkarte: hochgeladene Fotos, ältere Renderings */
export function buildDecomposePrompt(interior = false): string {
  return interior
    ? 'Decompose the layers in this image. Layer 0: the empty room (floor, walls, ceiling, windows, doors, built-in kitchen and bathroom fittings) with all movable furniture, rugs, lamps, plants and people removed and filled in. Then one separate full-canvas transparent layer for each piece of movable furniture or group of chairs around a table, in order from back to front, each object complete including parts hidden behind other objects, at its original position and scale.'
    : 'Decompose the layers in this image. Layer 0: the background (ground, streets, buildings, sky) with all trees, street lamps, benches, cars and people removed and filled in. Then one separate full-canvas transparent layer for each tree or tight group of trees, for each car, and for each group of people, in order from back to front, each object complete including parts hidden behind other objects, at its original position and scale. Finally one layer with all street lamps, benches and bicycle stands.';
}

/** Neubelichtung (E7, Tag bis Nacht): dasselbe Bild in anderer Lichtstimmung, Geometrie pixelgenau */
export function buildRelightPrompt(light: Exclude<Of<typeof LIGHTS>, 'auto'>, sun?: { azimuthDeg: number; elevationDeg: number }): string {
  return [
    `Relight this exact photograph to ${LIGHT[light]}.`,
    ...(sun && sun.elevationDeg > 0 && light !== 'night' && light !== 'dusk'
      ? [`The sun stands ${Math.round(sun.elevationDeg)}° above the horizon, coming from ${compass(sun.azimuthDeg)}; cast shadows must match.`]
      : []),
    ...(light === 'night' || light === 'dusk'
      ? ['Windows glow according to their use: apartments warm and dim, shops and lobbies on the ground floor bright, offices cool white; some windows stay dark. Street lamps are on.']
      : []),
    'Keep every building, window, tree, object, person and the camera exactly where they are, pixel-aligned with the original. Change only light, shadows, sky and reflections. No text, labels or watermarks.',
  ].join('\n');
}
const compass = (az: number) => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round((((az % 360) + 360) % 360) / 45) % 8];

/** Bauablauf (E8): Maske = die noch nicht gebauten Geschosse samt Kante darunter */
export function buildConstructionPrompt(floorsBuilt: number, floorsTotal: number): string {
  return [
    `Edit only the white area of the mask (the second image). This is a construction site: the new building is finished up to and including floor ${floorsBuilt} of ${floorsTotal}; the floors above do not exist yet.`,
    floorsBuilt >= floorsTotal
      ? 'The shell is complete; scaffolding still stands around the facade.'
      : 'Show the top of the built part as a raw concrete floor slab edge with formwork, protruding rebar and a safety railing, scaffolding around the top storey, and the sky or the surroundings where the upper floors will be. A tower crane may stand next to the building.',
    'Keep everything outside the mask exactly as it is. Match the light, perspective and colours of the image. No text, labels or watermarks.',
  ].join('\n');
}

/** Schnitt (E8, „Dollhouse“): Bild 2 = Maske der Neubauten, Bild 3 = Rendering mit roten Geschosslinien */
export function buildCutawayPrompt(floors: number, interiorHint: string): string {
  return [
    'Edit only the white area of the mask (the second image): turn the new building into an architectural cutaway (dollhouse view).',
    `Remove the facade facing the camera and reveal the ${floors} storeys behind it. The third image marks the floor slabs as red lines: place each concrete floor slab exactly on its red line, with the cut edges of slabs and walls shown in a light solid colour.`,
    `Inside each storey show ${interiorHint}, lit naturally, seen from this exact camera.`,
    'Keep the roof outline, the building silhouette and everything outside the mask unchanged. No red lines, text, labels or watermarks in the result.',
  ].join('\n');
}

/** Vergrößertes Objekt neu zeichnen (Schärfe): Bild 1 = Rendering, Bild 2 = mit rotem Kasten am neuen Platz, Bild 3 = das Objekt als Vorlage */
export function buildRedrawPrompt(word: string): string {
  return [
    `Image 3 shows ${word} cut out from Image 1, at low resolution. Image 2 is Image 1 with a red box where this object now stands, larger and closer to the camera.`,
    'Draw exactly this object again – same kind, shape, branches or parts, colours and lighting – but sharp and with the full detail of something this close to the camera, standing at the red box: its base at the bottom centre of the box, its top touching the top of the box.',
    'Output ONLY the object, on a transparent background, on a full canvas the same size as Image 1. No ground, no shadow, no red box, no text.',
  ].join('\n');
}
