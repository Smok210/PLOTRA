// Bebauungsplan lesen (Dok. 75 §3.3, Stufe 2): Claude liest Nutzungsschablonen und Textteil aus den Planunterlagen und liefert
// Baugebiete als Vorschlag (origin 'read', nicht bestätigt). Der Nutzer prüft jeden Wert gegen den Plan, bevor er gilt.
//
// Große Planblätter (A0, A1) werden in überlappende Kacheln zerlegt: in einer Gesamtansicht ist die Schrift der Schablonen
// nicht lesbar. Je Datei gehen eine Übersicht und die Kacheln an das Modell. Der API-Schlüssel kommt nur aus der Konfiguration
// und wird nie protokolliert oder zurückgegeben.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { BetaContentBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { z } from 'zod';
import { BPLAN_BUILDING_MODES, BPLAN_HEIGHT_REFS, BPLAN_HOUSE_TYPES, BPLAN_LAND_USES, BPLAN_LIMITS, BPLAN_ROOFS, BPLAN_STOREY_KINDS, type BplanRecord, type BplanZone } from './bplanTypes.js';

/** Kantenlänge einer Kachel bzw. der Übersicht (px) – in dieser Größe liest das Modell Schrift zuverlässig */
/** Fassung von Auftrag und Ausgabeformat: bei Änderungen erhöhen, dann wird neu gelesen statt aus bplan_reads geliefert */
export const READ_REVISION = 4;
export const TILE_PX = 1568;
/** Auflösung, in der große Blätter gerendert werden (px je Zoll): 6-pt-Schrift bleibt lesbar */
export const SHEET_DPI = 110;
/** Überlappung der Kacheln (px), damit keine Schablone zerschnitten wird */
export const TILE_OVERLAP = 180;
/** Grenzen je Lesevorgang */
export const READ_LIMITS = { pages: 6, tilesPerPage: 20, images: 60 } as const;

export interface Tile {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Kacheln für ein Blatt der Größe w × h (px); kleine Blätter bleiben ein Bild */
export function tileLayout(w: number, h: number, tile = TILE_PX, overlap = TILE_OVERLAP, max = READ_LIMITS.tilesPerPage): Tile[] {
  if (w <= tile * 1.15 && h <= tile * 1.15) return [{ x: 0, y: 0, w, h }];
  const axis = (len: number): number[] => {
    if (len <= tile) return [0];
    const n = Math.ceil((len - overlap) / (tile - overlap));
    const step = (len - tile) / (n - 1);
    return Array.from({ length: n }, (_, i) => Math.round(i * step));
  };
  const xs = axis(w);
  const ys = axis(h);
  const out: Tile[] = [];
  for (const y of ys) for (const x of xs) out.push({ x, y, w: Math.min(tile, w), h: Math.min(tile, h) });
  return out.slice(0, max);
}

export interface SheetImage {
  /** 'overview' = verkleinertes ganzes Blatt, 'tile' = Ausschnitt in Lesegröße */
  kind: 'overview' | 'tile';
  page: number;
  /** Lage der Kachel im Blatt (Reihe, Spalte ab 1) */
  row?: number;
  col?: number;
  /** Lage des Bildes im Blatt in PDF-Punkten (1/72 Zoll, Ursprung oben links) – für die Lageangaben der Baugebiete */
  rect: { x: number; y: number; w: number; h: number };
  /** Bild als JPEG (Name aus der PNG-Zeit) */
  png: Buffer;
}

/** PDF-Seiten bzw. ein Bild in Übersicht und Kacheln zerlegen */
export async function sheetImages(data: Buffer, mime: string): Promise<SheetImage[]> {
  const out: SheetImage[] = [];
  const push = (page: number, canvasW: number, canvasH: number, ptPerPx: number, draw: (ctx: ReturnType<ReturnType<typeof createCanvas>['getContext']>, sx: number, sy: number, scale: number) => void | Promise<void>) => ({ page, canvasW, canvasH, ptPerPx, draw });
  type Job = ReturnType<typeof push>;
  const jobs: Job[] = [];
  let cleanup: (() => Promise<void>) | null = null;

  if (mime === 'application/pdf') {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false, verbosity: 0 }).promise;
    cleanup = () => doc.destroy();
    for (let n = 1; n <= Math.min(doc.numPages, READ_LIMITS.pages); n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      // PDF-Punkt = 1/72 Zoll; Blätter bis A3 passen in ein Bild, größere in SHEET_DPI
      const full = Math.max(SHEET_DPI / 72, TILE_PX / Math.max(base.width, base.height));
      const scale = Math.min(full, 8192 / Math.max(base.width, base.height));
      jobs.push(
        push(n, Math.round(base.width * scale), Math.round(base.height * scale), 1 / scale, async (ctx, sx, sy, k) => {
          const vp = page.getViewport({ scale: scale * k, offsetX: -sx * k, offsetY: -sy * k });
          await page.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
        }),
      );
    }
  } else {
    const img = await loadImage(data);
    const k = Math.min(1, 8192 / Math.max(img.width, img.height));
    jobs.push(push(1, Math.round(img.width * k), Math.round(img.height * k), 1, (ctx, sx, sy, s) => void ctx.drawImage(img, -sx * s, -sy * s, img.width * k * s, img.height * k * s)));
  }

  try {
    for (const j of jobs) {
      // Laufzeit 14.12.2026: die Seite einmal in Leseauflösung zeichnen und Übersicht wie Kacheln daraus ausschneiden – vorher wurde
      // sie für jede Kachel neu gezeichnet (Scan 107 MB, 19 Bilder: 17,8 s lokal, auf staging ≈ 45 s vor dem eigentlichen Lesen)
      const tilesFirst = tileLayout(j.canvasW, j.canvasH);
      let full: Canvas | null = null;
      if (tilesFirst.length > 1) {
        const c = createCanvas(Math.max(1, j.canvasW), Math.max(1, j.canvasH));
        const fctx = c.getContext('2d');
        fctx.fillStyle = '#ffffff';
        fctx.fillRect(0, 0, c.width, c.height);
        await j.draw(fctx, 0, 0, 1);
        full = c;
      }
      const render = async (sx: number, sy: number, w: number, h: number, k: number): Promise<Buffer> => {
        const canvas = createCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (full) {
          if (k < 1) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
          }
          ctx.drawImage(full, sx, sy, w, h, 0, 0, canvas.width, canvas.height);
        } else await j.draw(ctx, sx, sy, k);
        // JPEG statt PNG: Scans und farbige Pläne werden rund viermal kleiner, Schrift bleibt bei Güte 88 lesbar
        return canvas.toBuffer('image/jpeg', 88);
      };
      const tiles = tilesFirst;
      if (tiles.length === 1) {
        out.push({ kind: 'tile', page: j.page, row: 1, col: 1, rect: { x: 0, y: 0, w: j.canvasW * j.ptPerPx, h: j.canvasH * j.ptPerPx }, png: await render(0, 0, j.canvasW, j.canvasH, Math.min(1, TILE_PX / Math.max(j.canvasW, j.canvasH))) });
        continue;
      }
      out.push({ kind: 'overview', page: j.page, rect: { x: 0, y: 0, w: j.canvasW * j.ptPerPx, h: j.canvasH * j.ptPerPx }, png: await render(0, 0, j.canvasW, j.canvasH, TILE_PX / Math.max(j.canvasW, j.canvasH)) });
      const xs = [...new Set(tiles.map((t) => t.x))].sort((a, b) => a - b);
      const ys = [...new Set(tiles.map((t) => t.y))].sort((a, b) => a - b);
      for (const t of tiles) out.push({ kind: 'tile', page: j.page, row: ys.indexOf(t.y) + 1, col: xs.indexOf(t.x) + 1, rect: { x: t.x * j.ptPerPx, y: t.y * j.ptPerPx, w: t.w * j.ptPerPx, h: t.h * j.ptPerPx }, png: await render(t.x, t.y, t.w, t.h, 1) });
    }
  } finally {
    await cleanup?.();
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Ausgabeformat des Modells                                           */
/* ------------------------------------------------------------------ */

const num = z.number().nullable();
const zoneOut = z.object({
  name: z.string().describe('Bezeichnung des Baugebiets wie im Plan, z. B. "WA 1", "MU 02", "MK"'),
  landUse: z.enum(BPLAN_LAND_USES).nullable().describe('Art der baulichen Nutzung nach BauNVO; null wenn nicht eindeutig'),
  grz: num.describe('Grundflächenzahl als Dezimalzahl (0,4 → 0.4); null wenn nicht festgesetzt'),
  gr: num.describe('zulässige Grundfläche in m² (GR); null wenn nicht festgesetzt'),
  gfz: num.describe('Geschossflächenzahl als Dezimalzahl; null wenn nicht festgesetzt'),
  gf: num.describe('zulässige Geschossfläche in m² (GF); null wenn nicht festgesetzt'),
  bmz: num.describe('Baumassenzahl; null wenn nicht festgesetzt'),
  storeys: num.describe('Zahl der Vollgeschosse als arabische Zahl (IV → 4): Höchstmaß bzw. zwingender Wert; null wenn nicht festgesetzt'),
  storeysKind: z.enum(BPLAN_STOREY_KINDS).nullable().describe('max = Höchstmaß, mandatory = zwingend (Zahl im Kreis), range = Mindest- und Höchstmaß (z. B. III–V)'),
  storeysMin: num.describe('Mindestzahl der Vollgeschosse, nur bei range'),
  eavesM: num.describe('Traufhöhe (TH) als Höchstmaß in Metern; bei Spanne der obere Wert'),
  ridgeM: num.describe('Firsthöhe (FH) als Höchstmaß in Metern'),
  heightM: num.describe('Gebäudehöhe / Oberkante (GH, OK, HbA) als Höchstmaß in Metern; bei einer Spanne oder mehreren Baufenstern der höchste Wert'),
  heightMinM: num.describe('kleinste festgesetzte Gebäudehöhe in Metern – nur wenn der Plan eine Spanne nennt (GH 13,5–14,0) oder im Baugebiet je Baufenster verschiedene Höhen festsetzt; sonst null'),
  heightRef: z.enum(BPLAN_HEIGHT_REFS).nullable().describe('Bezug der Höhen: terrain = über Gelände, street = über Straße/Gehweg, nhn = absolute Höhe über NHN/NN/HN, other = anderer Bezugspunkt'),
  buildingMode: z.enum(BPLAN_BUILDING_MODES).nullable().describe('open = offene (o), closed = geschlossene (g), deviating = abweichende (a) Bauweise'),
  houseTypes: z.enum(BPLAN_HOUSE_TYPES).nullable().describe('Hausform nach § 22 Abs. 2 BauNVO: single = nur Einzelhäuser (E), double = nur Doppelhäuser (D), group = nur Hausgruppen (H), single-double = ED, double-group = DH; null wenn nicht festgesetzt'),
  roof: z.enum(BPLAN_ROOFS).nullable().describe('festgesetzte Dachform: flat FD, gable SD, hip WD, mono PD, mansard MD'),
  roofPitch: z.string().nullable().describe('festgesetzte Dachneigung in Grad, z. B. "40–50"'),
  buildingLines: z.boolean().describe('true, wenn in diesem Baugebiet Baulinien oder Baugrenzen gezeichnet sind'),
  note: z.string().nullable().describe('weitere Festsetzungen für dieses Baugebiet in Stichworten (Stellplätze/Tiefgarage, Begrünung, Lärmschutz, geförderter Wohnungsbau, Wohnungszahl), höchstens 400 Zeichen'),
  anchor: z
    .object({
      sheet: z.number().describe('Nummer des Blatts wie in der Bildunterschrift'),
      row: z.number().describe('Reihe des Ausschnitts'),
      col: z.number().describe('Spalte des Ausschnitts'),
      x: z.number().describe('Lage im Ausschnitt von links, 0 bis 1'),
      y: z.number().describe('Lage im Ausschnitt von oben, 0 bis 1'),
    })
    .nullable()
    .describe('ein Punkt mitten in der Fläche dieses Baugebiets in der Planzeichnung (nicht in der Zeichenerklärung, nicht in einer Schablonensammlung am Rand), angegeben in dem Ausschnitt, in dem die Fläche am besten zu sehen ist; null, wenn die Fläche nicht sicher zu finden ist'),
  evidence: z.string().describe('wo die Werte stehen: Blatt und Stelle, z. B. "Blatt 1, Nutzungsschablone oben rechts"'),
});
export const READ_OUTPUT = z.object({
  planName: z.string().nullable().describe('Name und Nummer des Plans laut Plankopf'),
  stage: z.string().nullable().describe('Stand laut Plankopf, z. B. "Entwurf zur öffentlichen Auslegung", "Satzung"'),
  date: z.string().nullable().describe('Datum der Fassung bzw. des Inkrafttretens als TT.MM.JJJJ'),
  baunvo: z.string().nullable().describe('nur die Jahreszahl der maßgeblichen BauNVO-Fassung (z. B. "1990"), falls im Plan genannt'),
  scale: z.string().nullable().describe('Maßstab der Planzeichnung, z. B. "1:500"'),
  zones: z.array(zoneOut).describe('ein Eintrag je Nutzungsschablone bzw. Baugebiet mit eigenen Festsetzungen'),
  remarks: z.string().describe('was nicht lesbar oder nicht eindeutig war; leer, wenn nichts'),
});
export type ReadOutput = z.infer<typeof READ_OUTPUT>;

export const READ_SYSTEM = `Du liest deutsche Bebauungspläne für ein Planungswerkzeug. Die Bilder zeigen Planzeichnung, Zeichenerklärung und textliche Festsetzungen: je Blatt eine verkleinerte Übersicht und danach Ausschnitte in Lesegröße (Reihe und Spalte geben die Lage im Blatt an; die Ausschnitte überlappen).

Aufgabe: Gib je Baugebiet mit eigener Nutzungsschablone die Festsetzungen zum Maß der baulichen Nutzung wieder.

So gehst du vor:
- Suche zuerst die Nutzungsschablonen. Sie stehen in der Planzeichnung im Baugebiet oder gesammelt am Rand („Nutzungsschablonen“), als kleine Tabelle oder Kreis mit Feldern. Die Zeichenerklärung zeigt mit einem Füllschema, welches Feld was bedeutet – lies es und wende es an.
- Beispielwerte in der Zeichenerklärung („z. B. GRZ 0,4“) sind keine Festsetzungen. Übernimm nur Werte, die in einer Schablone oder im Baugebiet selbst stehen oder die der Textteil für ein Baugebiet festsetzt.
- Steht ein Wert mehrfach in überlappenden Ausschnitten, ist es derselbe Wert. Gleiche Bezeichnung = ein Baugebiet.
- Haben Teilflächen desselben Gebietstyps verschiedene Werte, sind es verschiedene Baugebiete. Fehlt eine Nummer, unterscheide sie in der Bezeichnung durch die Lage (z. B. „WA Nord“).
- Römische Geschosszahlen in arabische umrechnen. Eine Zahl im Kreis ist zwingend. Ein Zusatz wie „+ D“ oder „+ Staffelgeschoss“ gehört in note.
- Sind in einem Baugebiet Teilflächen mit verschiedenen Geschosszahlen abgegrenzt, ohne eigene Schablone: storeys = die höchste Zahl als Höchstmaß, die Staffelung (z. B. „VI, V und I je Teilfläche“) in note.
- Höhen als Höchstmaß in Metern. Bei absoluten Höhen (über NHN, NN, HN) heightRef = nhn und den Wert unverändert übernehmen.
- Nennt der Plan für die Gebäudehöhe eine Spanne oder im selben Baugebiet je Baufenster verschiedene Höhen: heightM = der höchste, heightMinM = der niedrigste Wert. Gilt überall derselbe Wert, bleibt heightMinM null.
- Ein Dreieck oder Kürzel mit E, D, H, ED oder DH in der Schablone setzt die Hausform fest (houseTypes).
- Was nicht festgesetzt oder nicht sicher lesbar ist, bleibt null. Rate nicht. Nenne Unsicheres in remarks.
- Flächen ohne Baugebiet (Verkehr, Grün, Gemeinbedarf ohne Maßfestsetzung) sind keine Einträge.
- Gib zu jedem Baugebiet mit anchor an, wo seine Fläche in der Planzeichnung liegt: einen Punkt im Inneren der Fläche. Stehen die Schablonen gesammelt am Rand, suche die zugehörige Fläche über die Bezeichnung oder die Nummer im Plan.

Die Werte werden einem Menschen als Vorschlag gezeigt, der sie gegen den Plan prüft. Ein fehlender Wert ist besser als ein falscher.`;

/** Zahlen des Modells auf den Wertebereich des Steckbriefs bringen; Unplausibles fällt weg */
const within = (v: number | null, min: number, max: number, int = false): number | undefined => (v !== null && Number.isFinite(v) && v >= min && v <= max && (!int || Number.isInteger(v)) ? v : undefined);
const text = (v: string | null, max: number): string | undefined => {
  const s = (v ?? '').trim();
  return s ? s.slice(0, max) : undefined;
};

/** Ausgabe des Modells → Baugebiete des Steckbriefs (origin 'read', nicht bestätigt) */
export function zonesFromOutput(out: ReadOutput, idOf: (i: number) => string): BplanZone[] {
  const seen = new Set<string>();
  const zones: BplanZone[] = [];
  for (const z of out.zones) {
    const name = text(z.name, BPLAN_LIMITS.name);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const storeys = within(z.storeys, 1, 80, true);
    const kind = storeys === undefined ? undefined : (z.storeysKind ?? 'max');
    const storeysMin = kind === 'range' ? within(z.storeysMin, 1, storeys ?? 80, true) : undefined;
    const heightM = within(z.heightM, 0, 400);
    const heightMin = within(z.heightMinM, 0, 400);
    const zone: BplanZone = {
      id: idOf(zones.length),
      name,
      origin: 'read',
      confirmed: false,
      landUse: z.landUse ?? undefined,
      grz: within(z.grz, 0, 1),
      gr: within(z.gr, 0, 1e6),
      gfz: within(z.gfz, 0, 20),
      gf: within(z.gf, 0, 1e7),
      bmz: within(z.bmz, 0, 60),
      storeys,
      storeysKind: kind === 'range' && storeysMin === undefined ? 'max' : kind,
      storeysMin,
      eavesM: within(z.eavesM, 0, 400),
      ridgeM: within(z.ridgeM, 0, 400),
      heightM,
      // nur als echte Spanne unter dem Höchstmaß
      heightMinM: heightM !== undefined && heightMin !== undefined && heightMin < heightM ? heightMin : undefined,
      heightRef: z.heightRef ?? undefined,
      buildingMode: z.buildingMode ?? undefined,
      houseTypes: z.houseTypes ?? undefined,
      roof: z.roof ?? undefined,
      roofPitch: text(z.roofPitch, 20),
      buildingLines: z.buildingLines || undefined,
      note: text(z.note, BPLAN_LIMITS.note),
    };
    zones.push(Object.fromEntries(Object.entries(zone).filter(([, v]) => v !== undefined)) as unknown as BplanZone);
    if (zones.length >= BPLAN_LIMITS.zones) break;
  }
  return zones;
}

export interface BplanReadResult {
  /** Vorschlag für den Steckbrief: Kopfangaben und Baugebiete */
  record: Pick<BplanRecord, 'planName' | 'stage' | 'date' | 'baunvo'> & { zones: BplanZone[] };
  /** Fundstelle je Baugebiet (gleiche Reihenfolge wie zones) und Hinweise des Modells */
  evidence: string[];
  /** Lage je Baugebiet im Blatt (gleiche Reihenfolge wie zones); null = nicht gefunden */
  anchors?: (ZoneAnchor | null)[];
  /** Größe der Seiten in PDF-Punkten je Datei und Seite, für die Einpassung */
  sheets?: Pick<SheetRef, 'file' | 'page' | 'size'>[];
  remarks: string;
  scale?: string;
  model: string;
  usage: { input: number; output: number; images: number };
}

export class BplanReadError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export interface ReadFile {
  name: string;
  mime: string;
  data: Buffer;
}

/** Blatt in der Reihenfolge, in der das Modell es sieht: Datei, Seite und Lage der Ausschnitte (PDF-Punkte) */
export interface SheetRef {
  sheet: number;
  file: number;
  page: number;
  /** ganze Seite in PDF-Punkten */
  size: { w: number; h: number };
  tiles: { row: number; col: number; rect: SheetImage['rect'] }[];
}

/** Bilder der Unterlagen in der Reihenfolge, in der das Modell sie liest; Blätter sind über alle Dateien durchnummeriert */
export async function contentFor(files: ReadFile[]): Promise<{ content: BetaContentBlockParam[]; images: number; sheets: SheetRef[] }> {
  const content: BetaContentBlockParam[] = [];
  const refs: SheetRef[] = [];
  let images = 0;
  for (const [fi, f] of files.entries()) {
    const sheets = await sheetImages(f.data, f.mime);
    content.push({ type: 'text', text: `Unterlage „${f.name}“` });
    for (const s of sheets) {
      if (images >= READ_LIMITS.images) break;
      let ref = refs.find((r) => r.file === fi && r.page === s.page);
      if (!ref) refs.push((ref = { sheet: refs.length + 1, file: fi, page: s.page, size: { w: s.rect.w, h: s.rect.h }, tiles: [] }));
      if (s.kind === 'overview') ref.size = { w: s.rect.w, h: s.rect.h };
      else {
        ref.tiles.push({ row: s.row ?? 1, col: s.col ?? 1, rect: s.rect });
        ref.size = { w: Math.max(ref.size.w, s.rect.x + s.rect.w), h: Math.max(ref.size.h, s.rect.y + s.rect.h) };
      }
      content.push({ type: 'text', text: s.kind === 'overview' ? `Blatt ${ref.sheet}, Übersicht (verkleinert):` : `Blatt ${ref.sheet}, Ausschnitt Reihe ${s.row}, Spalte ${s.col}:` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: s.png.toString('base64') } });
      images++;
    }
  }
  content.push({ type: 'text', text: 'Gib die Festsetzungen je Baugebiet wieder.' });
  return { content, images, sheets: refs };
}

/** Lage eines Baugebiets im Blatt: Datei, Seite und Punkt in PDF-Punkten (Ursprung oben links) */
export interface ZoneAnchor {
  file: number;
  page: number;
  x: number;
  y: number;
}

/** Lageangabe des Modells (Blatt, Ausschnitt, Anteil) → Punkt im Blatt; null, wenn Blatt oder Ausschnitt nicht existieren */
export function anchorPoint(a: { sheet: number; row: number; col: number; x: number; y: number } | null | undefined, sheets: SheetRef[]): ZoneAnchor | null {
  if (!a) return null;
  const ref = sheets.find((r) => r.sheet === Math.round(a.sheet));
  const tile = ref?.tiles.find((t) => t.row === Math.round(a.row) && t.col === Math.round(a.col));
  if (!ref || !tile || ![a.x, a.y].every((v) => Number.isFinite(v) && v >= -0.05 && v <= 1.05)) return null;
  const c = (v: number) => Math.max(0, Math.min(1, v));
  return { file: ref.file, page: ref.page, x: tile.rect.x + c(a.x) * tile.rect.w, y: tile.rect.y + c(a.y) * tile.rect.h };
}

/** Planunterlagen von Claude lesen lassen. `idOf` vergibt die Kennungen der neuen Baugebiete. */
export async function readBplan(opts: { apiKey: string; model: string; files: ReadFile[]; idOf: (i: number) => string; signal?: AbortSignal; client?: Anthropic }): Promise<BplanReadResult> {
  const client = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
  const { content, images, sheets } = await contentFor(opts.files);
  if (!images) throw new BplanReadError('The plan documents contain no readable page.', 400);
  // Rückfall bei einer Ablehnung durch die Schutzfilter – wie im Assistenten (lib/agent/llm.ts)
  const fallback = /^claude-(opus|sonnet|fable)-/.test(opts.model);
  let msg;
  try {
    // viele Bilder: als Stream, damit die Anfrage nicht in eine Zeitgrenze läuft
    msg = await client.beta.messages
      .stream(
        {
          model: opts.model,
          max_tokens: 32000,
          system: READ_SYSTEM,
          messages: [{ role: 'user', content }],
          // Lesen kleiner Schrift und Zuordnen der Felder: gründlich statt schnell
          output_config: { effort: 'high', format: betaZodOutputFormat(READ_OUTPUT) },
          ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        },
        { signal: opts.signal },
      )
      .finalMessage();
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new BplanReadError('The Claude API key is invalid or not authorised.', 503);
    if (err instanceof Anthropic.RateLimitError) throw new BplanReadError('Claude is busy right now. Please try again in a moment.', 503);
    if (err instanceof Anthropic.BadRequestError) throw new BplanReadError('The plan documents could not be processed.', 400);
    if (err instanceof Anthropic.APIConnectionError) throw new BplanReadError('Claude could not be reached. Please check the internet connection.', 503);
    if (err instanceof Anthropic.APIError) throw new BplanReadError('Claude is temporarily unavailable. Please try again.', 503);
    throw err;
  }
  const u = msg.usage;
  console.log(`[bplan-read] ${msg.model} bilder=${images} in=${u.input_tokens} out=${u.output_tokens} stop=${msg.stop_reason}`);
  if (msg.stop_reason === 'refusal') throw new BplanReadError('The plan could not be read.', 422);
  if (msg.stop_reason === 'max_tokens') throw new BplanReadError('The plan has too many zones to read in one pass.', 422);
  const raw = msg.content.find((b) => b.type === 'text');
  let out: ReadOutput;
  try {
    out = READ_OUTPUT.parse(JSON.parse(raw && raw.type === 'text' ? raw.text : ''));
  } catch {
    throw new BplanReadError('The plan could not be read.', 422);
  }
  const zones = zonesFromOutput(out, opts.idOf);
  const byName = new Map(out.zones.map((z) => [z.name.trim().toLowerCase(), z.evidence]));
  const anchorByName = new Map(out.zones.map((z) => [z.name.trim().toLowerCase(), anchorPoint(z.anchor, sheets)]));
  return {
    record: { planName: text(out.planName, 200), stage: text(out.stage, 120), date: text(out.date, 20), baunvo: text(out.baunvo, 20), zones },
    evidence: zones.map((z) => (byName.get(z.name.toLowerCase()) ?? '').slice(0, 200)),
    anchors: zones.map((z) => anchorByName.get(z.name.toLowerCase()) ?? null),
    sheets: sheets.map(({ file, page, size }) => ({ file, page, size })),
    remarks: out.remarks.trim().slice(0, 1000),
    scale: text(out.scale, 20),
    model: msg.model,
    usage: { input: u.input_tokens, output: u.output_tokens, images },
  };
}
