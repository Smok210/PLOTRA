/**
 * KI-Rendering Stufe 2 (Dok. 64 §5): Qwen-Image-Edit-2511 (Apache 2.0) über fal.ai als Modell „Standard“ neben Gemini („Premium“).
 * Eingaben: Render-Capture als Hauptbild, Linienzeichnung derselben Ansicht als zweites Bild (harte Vorgabe der Kanten), Prompt aus der
 * Bausteinbibliothek. Synchroner Aufruf `POST https://fal.run/<modell>` mit `Authorization: Key <FAL_KEY>`; Bilder als data-URI,
 * Ergebnis als data-URI (sync_mode) oder URL. Der Schlüssel bleibt serverseitig; ohne Schlüssel ist das Modell nicht wählbar.
 */
import { HttpError } from './errors.js';

export interface QwenOptions {
  falKey: string;
  model: string;
  steps: number;
  guidance: number;
  timeoutMs?: number;
}

export interface QwenInput {
  images: Buffer[];
  prompt: string;
  width: number;
  height: number;
  seed?: number;
  negativePrompt?: string;
}

const mimeOf = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : 'image/png');
const dataUri = (b: Buffer) => `data:${mimeOf(b)};base64,${b.toString('base64')}`;

/** Qwen bleibt sonst nah am Modell-Look des Eingabebilds (Vergleich 20.11.: Illustration statt Foto) */
export const QWEN_PHOTO_PREFIX = 'A real photograph, not an illustration, not a 3D render, not a physical model.';
export const QWEN_NEGATIVE =
  'illustration, drawing, sketch, cartoon, 3d render, cgi, clay model, white model, architectural model, flat shading, flat white ground, plain grey surfaces, low detail, blurry, text, watermark';

/** Zusatz zum Prompt, wenn die Linienzeichnung als zweites Bild mitgeht */
export const QWEN_LINES_NOTE =
  'Image 2 is a line drawing of the exact edges of the new buildings from the same camera: the result must follow these lines – same outlines, storeys and openings.';

/** Ausgabegröße für Qwen: lange Kante 1024 (1K) bzw. 2048 (2K), Vielfache von 16 */
export function qwenSize(aspectRatio: string, size: '1K' | '2K'): { width: number; height: number } {
  const [w, h] = aspectRatio.split(':').map(Number) as [number, number];
  const long = size === '2K' ? 2048 : 1024;
  const r16 = (v: number) => Math.max(256, Math.round(v / 16) * 16);
  return w >= h ? { width: long, height: r16((long * h) / w) } : { width: r16((long * w) / h), height: long };
}

/** geschätzte Kosten bei fal.ai (0,03 $ je Megapixel) */
export const qwenCostUsd = (width: number, height: number) => Math.round(((width * height) / 1e6) * 0.03 * 10000) / 10000;

type FalResponse = { images?: { url?: string; content_type?: string }[]; has_nsfw_concepts?: boolean[]; detail?: unknown };

export async function generateQwenImage(opts: QwenOptions, input: QwenInput): Promise<{ data: Buffer; mimeType: string; attempts: number }> {
  let res: Response;
  try {
    res = await fetch(`https://fal.run/${opts.model}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Key ${opts.falKey}` },
      body: JSON.stringify({
        prompt: input.prompt,
        ...(input.negativePrompt ? { negative_prompt: input.negativePrompt } : {}),
        image_urls: input.images.map(dataUri),
        image_size: { width: input.width, height: input.height },
        num_inference_steps: opts.steps,
        guidance_scale: opts.guidance,
        ...(input.seed !== undefined ? { seed: input.seed } : {}),
        num_images: 1,
        output_format: 'png',
        sync_mode: true,
        enable_safety_checker: true,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 150_000),
    });
  } catch (e) {
    const timeout = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError';
    console.warn('[render] fal.ai nicht erreichbar:', (e as Error).name);
    throw new HttpError(502, timeout ? 'The image service took too long. Please try again.' : 'Failed to generate the render.');
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 600);
    console.warn(`[render] fal.ai HTTP ${res.status}: ${detail}`);
    if (res.status === 401 || res.status === 403) throw new HttpError(503, 'The standard render model is not available right now.');
    if (res.status === 429) throw new HttpError(503, 'The image service is busy right now. Please try again in a minute.');
    if (res.status === 422 && /nsfw|safety|content/i.test(detail))
      throw new HttpError(422, 'The image service declined this request. Please change the notes and try again.');
    throw new HttpError(502, 'Failed to generate the render.');
  }
  const json = (await res.json()) as FalResponse;
  if (json.has_nsfw_concepts?.[0]) throw new HttpError(422, 'The image service declined this request. Please change the notes and try again.');
  const url = json.images?.[0]?.url;
  if (!url) {
    console.warn('[render] fal.ai ohne Bild');
    throw new HttpError(502, 'Failed to generate the render.');
  }
  const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  if (m) return { data: Buffer.from(m[2]!, 'base64'), mimeType: m[1]!, attempts: 1 };
  // ohne sync_mode: Ergebnis-URL von fal.media laden
  if (!/^https:\/\/([a-z0-9-]+\.)*fal\.(media|ai|run)\//i.test(url)) throw new HttpError(502, 'Failed to generate the render.');
  const img = await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!img?.ok) throw new HttpError(502, 'Failed to generate the render.');
  return {
    data: Buffer.from(await img.arrayBuffer()),
    mimeType: img.headers.get('content-type') ?? json.images?.[0]?.content_type ?? 'image/png',
    attempts: 1,
  };
}
