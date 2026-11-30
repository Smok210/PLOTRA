/**
 * Stil aus einem Referenzfoto (Dok. 76 §16): Claude sieht ein Fassadenfoto und wählt aus den Kennungen der Fassadengestaltung
 * den nächstliegenden Stil, die Materialien und die Gliederung. Das Ergebnis ist ein Vorschlag – der Nutzer übernimmt ihn im
 * Editor oder verwirft ihn. Es werden nur Kennungen zurückgegeben, keine freien Geometrien.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { DIVISION_IDS, FACADE_ORDER_IDS, FACADE_STYLE_IDS, FRAME_MAT_IDS, WINDOW_FORMAT_IDS, RAILING_IDS, ROOF_MAT_IDS, SHADE_KINDS, TRIM_MAT_IDS, WALL_MAT_IDS, applyDesignPatch, type DesignPatch } from './facadeDesign.js';

export class FacadePhotoError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

const wall = z.enum(WALL_MAT_IDS);
const PHOTO_OUTPUT = z.object({
  isFacade: z.boolean().describe('true only if the image shows the facade of a building well enough to judge materials and windows'),
  style: z.enum(FACADE_STYLE_IDS).describe(
    'closest base style: render = rendered wall with punched windows and dark frames; surround = render with projecting window surrounds and white frames; brick = brick with deep reveals; timber = timber cladding, possibly sliding shutters; awning = render with fabric awnings; concrete = fair-faced concrete with flush glazing; brick_light = sand-coloured brick with white frames; brick_dark = dark clinker with bronze frames; timber_grey = greyed timber cladding; render_sage = sage green render with white frames; stone = natural stone with deep reveals; metal = metal panels with flush glazing; brick_tall, timber_floor, brick_low and render_low are brick/render/timber with tall or low-sill windows – prefer brick, render or timber and report the window format in its own field; classic, brick_arched, base_brick, top_metal are variants of render and brick – prefer render, surround or brick and report plinth, bands, arches and differing storeys in their own fields',
  ),
  wall: wall.describe('main wall material of the regular storeys'),
  roof: z.enum(ROOF_MAT_IDS).describe('flat roof covering if visible, otherwise roof_gravel'),
  railing: z.enum(RAILING_IDS).describe('balcony or French-window guard: glass, vertical bars, or solid parapet'),
  revealCm: z.number().describe('depth of the window reveals in cm, 4–50; flush glazing about 8, ordinary render 14–18, deep brick reveals 25–35'),
  baseWall: wall.nullable().describe('wall material of the ground floor if it clearly differs from the storeys above, otherwise null'),
  topWall: wall.nullable().describe('wall material of the top storey if it clearly differs, otherwise null'),
  plinth: z.enum(TRIM_MAT_IDS).nullable().describe('material of a visible plinth strip at the foot of the wall, otherwise null'),
  band: z.enum(TRIM_MAT_IDS).nullable().describe('material of horizontal bands at the floor levels, otherwise null'),
  pilaster: z.enum(TRIM_MAT_IDS).nullable().describe('material of vertical pilaster strips between the windows, otherwise null'),
  cornice: z.enum(TRIM_MAT_IDS).nullable().describe('material of a projecting cornice at the roof edge, otherwise null'),
  frame: z.enum(FRAME_MAT_IDS).nullable().describe('colour of the window frames if clearly visible: frame = dark anthracite, frame_white, frame_wood = natural timber, frame_bronze; otherwise null'),
  arched: z.boolean().describe('true only if most windows have an arched (round or segmental) top'),
  format: z.enum(WINDOW_FORMAT_IDS).describe('window format of the living rooms: plan = ordinary windows with a sill around 90 cm; low = sill about 50 cm, often with a transom and fixed glass below; floor = floor-to-ceiling with a railing or glass guard in front (French balcony); floorTransom = floor-to-ceiling with a transom at guard height and fixed glass below, no railing'),
  division: z.enum(DIVISION_IDS).describe('window division: phi = one narrow opening sash beside a wide fixed pane (asymmetric, modern); even = equal fields; classic = two equal sashes, tall windows with a fanlight; none = undivided panes'),
  order: z.enum(FACADE_ORDER_IDS).nullable().describe('facade order, only if the facade clearly follows one, otherwise null: calm = one window size strictly stacked, low sills; tallLow = floor-to-ceiling and low-sill windows alternating like a checkerboard; loggias = recessed loggias on every other axis over all storeys; framework = storey bands and pilasters forming a frame around tall windows; modules = room-high glazing with loggias in a checkerboard; bands = continuous horizontal bands at every floor; classic = plinth, storey band, cornice, French windows on the first floor; balconies = balconies shifting one axis per floor; pilasters = continuous vertical pilasters with tall windows between; layered = a balcony on every axis of every floor; openCorners = loggias at the corners; baseCrown = ground floor and top floor in different materials; bays = projecting glazed bay windows alternating with loggias; fineBands = narrow horizontal bands at every floor'),
  shade: z.enum(SHADE_KINDS).nullable().describe('visible sun protection: awning, blind (external blind box), shutters (sliding or folding), otherwise null'),
  summary: z.string().describe('one or two plain German sentences naming what was recognised (materials, window character, articulation) and what could not be matched'),
});
type PhotoOutput = z.infer<typeof PHOTO_OUTPUT>;

const SYSTEM =
  'You read one photograph of a building facade for an architecture tool. Pick the closest values from the given lists; never invent values. ' +
  'Judge only what the image shows. When a feature is not clearly visible, choose null (or the stated default). Colours matter less than material: choose the material family first, then the closest tone.';

export interface FacadePhotoResult {
  design: Record<string, unknown>;
  summary: string;
}

/** Vorschlag als Gestaltung (auf dem Stil aufgesetzt, ohne eigene Symbole) */
export function designFromPhoto(o: PhotoOutput): Record<string, unknown> {
  const clampCm = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number.isFinite(v) ? v : lo)));
  const trims: NonNullable<DesignPatch['trims']> = {};
  if (o.plinth) trims.plinth = { mat: o.plinth };
  if (o.band) trims.band = { mat: o.band };
  if (o.pilaster) trims.pilaster = { mat: o.pilaster };
  if (o.cornice) trims.cornice = { mat: o.cornice };
  const scopes: NonNullable<DesignPatch['scopes']> = {};
  if (o.baseWall && o.baseWall !== o.wall) scopes.base = o.baseWall;
  if (o.topWall && o.topWall !== o.wall) scopes.top = o.topWall;
  return applyDesignPatch(
    {},
    {
      style: o.style,
      // Ordnung zuerst (applyDesignPatch), Format, Teilung und Gliederung des Fotos gelten danach als eigene Werte
      ...(o.order ? { order: o.order } : {}),
      ...(o.format && o.format !== 'plan' ? { format: o.format } : {}),
      ...(o.division && o.division !== 'phi' ? { division: o.division } : {}),
      wall: o.wall,
      roof: o.roof,
      railing: o.railing,
      revealCm: clampCm(o.revealCm, 4, 50),
      ...(o.frame ? { frame: o.frame } : {}),
      ...(o.arched ? { arched: true } : {}),
      ...(Object.keys(scopes).length ? { scopes } : {}),
      ...(Object.keys(trims).length ? { trims } : {}),
      // Sonnenschutz, den der Stil nicht schon mitbringt: an allen Seiten ergänzen
      ...(o.shade && !(o.shade === 'awning' && o.style === 'awning') && !(o.shade === 'shutters' && o.style === 'timber') && !(o.shade === 'blind' && o.style === 'brick')
        ? { shade: { sides: ['N', 'E', 'S', 'W'] as ('N' | 'E' | 'S' | 'W')[], add: o.shade } }
        : {}),
    },
  );
}

export type FacadePhotoMedia = 'image/png' | 'image/jpeg' | 'image/webp';

/** Bildart aus den ersten Bytes; null bei unbekanntem Format */
export function photoMediaType(b: Buffer): FacadePhotoMedia | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

export async function readFacadePhoto(opts: { apiKey: string; model: string; image: Buffer; mediaType: FacadePhotoMedia; signal?: AbortSignal; client?: Anthropic }): Promise<FacadePhotoResult> {
  const client = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
  // Rückfall bei einer Ablehnung durch die Schutzfilter – wie beim Lesen der Planunterlagen (lib/site/bplanRead.ts)
  const fallback = /^claude-(opus|sonnet|fable)-/.test(opts.model);
  let msg;
  try {
    msg = await client.beta.messages
      .stream(
        {
          model: opts.model,
          max_tokens: 16000,
          system: SYSTEM,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: opts.mediaType, data: opts.image.toString('base64') } },
                { type: 'text', text: 'Describe this facade with the fields of the output format.' },
              ],
            },
          ],
          output_config: { effort: 'medium', format: betaZodOutputFormat(PHOTO_OUTPUT) },
          ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        },
        { signal: opts.signal },
      )
      .finalMessage();
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new FacadePhotoError('The Claude API key is invalid or not authorised.', 503);
    if (err instanceof Anthropic.RateLimitError) throw new FacadePhotoError('Claude is busy right now. Please try again in a moment.', 503);
    if (err instanceof Anthropic.BadRequestError) throw new FacadePhotoError('The photo could not be processed.', 400);
    if (err instanceof Anthropic.APIConnectionError) throw new FacadePhotoError('Claude could not be reached. Please check the internet connection.', 503);
    if (err instanceof Anthropic.APIError) throw new FacadePhotoError('Claude is temporarily unavailable. Please try again.', 503);
    throw err;
  }
  const u = msg.usage;
  console.log(`[facade-photo] ${msg.model} in=${u.input_tokens} out=${u.output_tokens} stop=${msg.stop_reason}`);
  if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') throw new FacadePhotoError('The photo could not be read.', 422);
  const raw = msg.content.find((b) => b.type === 'text');
  let out: PhotoOutput;
  try {
    out = PHOTO_OUTPUT.parse(JSON.parse(raw && raw.type === 'text' ? raw.text : ''));
  } catch {
    throw new FacadePhotoError('The photo could not be read.', 422);
  }
  if (!out.isFacade) throw new FacadePhotoError('The photo does not show a building facade clearly enough.', 422);
  return { design: designFromPhoto(out), summary: out.summary.trim().slice(0, 400) };
}
