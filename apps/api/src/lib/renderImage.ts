/**
 * KI-Rendering über Google Gemini (Bildmodell, „Nano Banana Pro“): das schattierte Render-Capture der Szene (bzw. die Ansicht mit
 * Google-3D-Umgebung) geht mit dem Prompt aus der Bausteinbibliothek (renderPrompts.ts) an das Modell, zurück kommt das fertige Bild.
 * Der Schlüssel bleibt serverseitig (GEMINI_API_KEY); ohne Schlüssel ist die Funktion aus.
 */
import { HttpError } from './errors.js';

export { buildRenderPrompt, type RenderPromptInput } from './renderPrompts.js';

export interface RenderImageResult {
  data: Buffer;
  mimeType: string;
}

/** alle Bilder einer Antwort (Dok. 117 E1: Zerlegen liefert mehrere Ebenen in einer Antwort); `data` = das erste */
export interface RenderImagesResult extends RenderImageResult {
  images: RenderImageResult[];
}

export interface RenderModelOptions {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  temperature?: number;
  topP?: number;
}

export interface RenderModelInput {
  /** Eingabebilder in Reihenfolge (PNG oder JPEG) */
  images: Buffer[];
  /**
   * Rolle je Eingabebild für die Maskenbearbeitung (Nano Banana 3, Dok. 115 Stufe B): `BASE_IMAGE` = zu bearbeitendes Bild (deckend,
   * höchstens 2K), `MASK` = verlustfreies PNG gleicher Größe, weiß = ändern, schwarz = behalten. Je Aufruf höchstens eins von beiden.
   */
  roles?: ('BASE_IMAGE' | 'MASK' | undefined)[];
  /** Denktiefe (Nano Banana 3); Maskenarbeit mit HIGH sitzt genauer */
  thinking?: 'MINIMAL' | 'MEDIUM' | 'HIGH';
  prompt: string;
  imageSize?: '1K' | '2K' | '4K';
  aspectRatio?: string;
  seed?: number;
  /** Nano Banana 3: `TRANSPARENT` = RGBA-PNG mit Transparenz (Freisteller, Dok. 117) */
  background?: 'TRANSPARENT';
}

type GeminiResponse = {
  candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string }; text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
};

const mimeOf = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : 'image/png');

/**
 * Ruft Gemini auf; antwortet das Modell ohne Bild (z. B. finishReason RECITATION oder nur Text), wird einmal neu versucht.
 * Wirft HttpError mit einer für Nutzer lesbaren Meldung, nie mit Schlüssel oder Rohantwort. `attempts` = Zahl der Aufrufe.
 */
export async function generateRenderImage(opts: RenderModelOptions, input: RenderModelInput): Promise<RenderImagesResult & { attempts: number }> {
  for (let attempt = 1; ; attempt++) {
    const json = await callGemini(opts, input, attempt);
    const cand = json.candidates?.[0];
    const images = (cand?.content?.parts ?? [])
      .filter((p) => p.inlineData?.data)
      .map((p) => ({ data: Buffer.from(p.inlineData!.data!, 'base64'), mimeType: p.inlineData!.mimeType ?? 'image/png' }));
    if (images.length) return { ...images[0]!, images, attempts: attempt };
    const blocked = !!json.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCK/i.test(cand?.finishReason ?? '');
    console.warn(
      `[render] Gemini ohne Bild (Versuch ${attempt}): finish=${cand?.finishReason ?? '-'} block=${json.promptFeedback?.blockReason ?? '-'}`,
    );
    if (blocked) throw new HttpError(422, 'The image service declined this request. Please change the notes and try again.');
    if (attempt >= 2) throw new HttpError(502, 'Failed to generate the render.');
  }
}

async function callGemini(opts: RenderModelOptions, input: RenderModelInput, attempt: number): Promise<GeminiResponse> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`;
  const imageConfig: Record<string, string> = { aspectRatio: input.aspectRatio ?? '4:3' };
  if (input.imageSize) imageConfig.imageSize = input.imageSize;
  if (input.background) imageConfig.background = input.background;
  const generationConfig: Record<string, unknown> = { responseModalities: ['IMAGE'], imageConfig };
  // Nano Banana 3 kennt keine Temperatur/topP-Steuerung (Google-Leitfaden: HTTP 400) – nur für die älteren Modelle senden
  const nb3 = /nano-banana-3/.test(opts.model);
  if (opts.temperature !== undefined && !nb3) generationConfig.temperature = opts.temperature;
  if (opts.topP !== undefined && !nb3) generationConfig.topP = opts.topP;
  if (input.thinking && nb3) generationConfig.thinkingConfig = { thinkingLevel: input.thinking };
  // zweiter Versuch mit anderem Seed, sonst kommt dieselbe Antwort
  if (input.seed !== undefined) generationConfig.seed = input.seed + (attempt - 1);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: input.prompt },
              ...input.images.map((b, i) => {
                const role = input.roles?.[i];
                return { inlineData: { mimeType: mimeOf(b), data: b.toString('base64') }, ...(role ? { imageMetadata: { referenceType: role } } : {}) };
              }),
            ],
          },
        ],
        generationConfig,
      }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 150_000),
    });
  } catch (e) {
    const timeout = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError';
    console.warn('[render] Gemini nicht erreichbar:', (e as Error).name);
    throw new HttpError(502, timeout ? 'The image service took too long. Please try again.' : 'Failed to generate the render.');
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 900);
    console.warn(`[render] Gemini HTTP ${res.status}: ${detail}`);
    // 429 mit „quota/billing“ = Kontingent des Schlüssels erschöpft oder keine Abrechnung (Bildmodelle haben kein Freikontingent)
    if (res.status === 429 && /quota|billing/i.test(detail))
      throw new HttpError(503, 'AI rendering is currently unavailable: the image service quota is used up.');
    if (res.status === 429) throw new HttpError(503, 'The image service is busy right now. Please try again in a minute.');
    throw new HttpError(502, 'Failed to generate the render.');
  }
  return (await res.json()) as GeminiResponse;
}
