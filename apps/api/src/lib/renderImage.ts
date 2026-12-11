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
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    candidatesTokensDetails?: { modality?: string; tokenCount?: number }[];
  };
};

/**
 * Google-Preisliste (aistudio.google.com/docs/pricing, Stand 11.12.2026), USD je 1 Mio. Tokens: Eingabe (Text/Bild), Ausgabe Text und
 * Denken, Ausgabe Bild. Unbekannte Modelle mit den teuersten Sätzen (lieber zu viel als zu wenig abrechnen).
 */
const PRICES: { match: RegExp; input: number; text: number; image: number; tokens: Record<string, number> }[] = [
  { match: /nano-banana-3/, input: 1.5, text: 7.5, image: 30, tokens: { '1K': 1120, '2K': 1680, '4K': 3780 } },
  { match: /gemini-3-pro-image/, input: 2, text: 12, image: 120, tokens: { '1K': 1120, '2K': 1120, '4K': 2000 } },
];
const FALLBACK = PRICES[1]!;

/** echte Kosten eines Aufrufs aus der Token-Zählung der Antwort (USD); ohne Zählung aus Bildzahl und Bildgröße geschätzt */
export function callCostUsd(model: string, usage: GeminiResponse['usageMetadata'], fallback: { images: number; imageSize?: string; inputImages: number }): number {
  const p = PRICES.find((x) => x.match.test(model)) ?? FALLBACK;
  if (usage && (usage.promptTokenCount || usage.candidatesTokenCount)) {
    const details = usage.candidatesTokensDetails ?? [];
    const image = details.filter((d) => /IMAGE/i.test(d.modality ?? '')).reduce((a, d) => a + (d.tokenCount ?? 0), 0);
    const cand = usage.candidatesTokenCount ?? 0;
    const text = Math.max(0, cand - image) + (usage.thoughtsTokenCount ?? 0);
    // ohne Aufschlüsselung: alle Ausgabe-Tokens zum Bildpreis (der höhere)
    const imageTokens = details.length ? image : cand;
    return ((usage.promptTokenCount ?? 0) * p.input + imageTokens * p.image + (details.length ? text : usage.thoughtsTokenCount ?? 0) * p.text) / 1e6;
  }
  // Gemini meldet die Zählung immer; ohne sie (Tests, Störung) der Listenpreis je Bild
  return (fallback.images * (p.tokens[fallback.imageSize ?? '2K'] ?? 1680) * p.image) / 1e6;
}

const mimeOf = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : 'image/png');

/**
 * Ruft Gemini auf; antwortet das Modell ohne Bild (z. B. finishReason RECITATION oder nur Text), wird einmal neu versucht.
 * Wirft HttpError mit einer für Nutzer lesbaren Meldung, nie mit Schlüssel oder Rohantwort. `attempts` = Zahl der Aufrufe.
 */
export async function generateRenderImage(opts: RenderModelOptions, input: RenderModelInput): Promise<RenderImagesResult & { attempts: number; costUsd: number }> {
  let costUsd = 0;
  for (let attempt = 1; ; attempt++) {
    const json = await callGemini(opts, input, attempt);
    const cand = json.candidates?.[0];
    const images = (cand?.content?.parts ?? [])
      .filter((p) => p.inlineData?.data)
      .map((p) => ({ data: Buffer.from(p.inlineData!.data!, 'base64'), mimeType: p.inlineData!.mimeType ?? 'image/png' }));
    // jede beantwortete Anfrage kostet, auch eine ohne Bild
    costUsd += callCostUsd(opts.model, json.usageMetadata, { images: Math.max(1, images.length), imageSize: input.imageSize, inputImages: input.images.length });
    if (images.length) return { ...images[0]!, images, attempts: attempt, costUsd };
    const blocked = !!json.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCK/i.test(cand?.finishReason ?? '');
    console.warn(
      `[render] Gemini ohne Bild (Versuch ${attempt}): finish=${cand?.finishReason ?? '-'} block=${json.promptFeedback?.blockReason ?? '-'}`,
    );
    if (blocked) throw Object.assign(new HttpError(422, 'The image service declined this request. Please change the notes and try again.'), { costUsd });
    if (attempt >= 2) throw Object.assign(new HttpError(502, 'Failed to generate the render.'), { costUsd });
  }
}

/** Anfrage für generateContent (auch einzeln im Stapelbetrieb) */
export function geminiRequest(opts: RenderModelOptions, input: RenderModelInput, attempt = 1): Record<string, unknown> {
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
  return {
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
  };
}

/** Bilder und Kosten aus einer generateContent-Antwort (auch aus dem Stapelbetrieb, dort zum halben Preis) */
export function readGeminiResponse(model: string, json: unknown, fallback: { imageSize?: string; inputImages: number }, priceFactor = 1): { images: RenderImageResult[]; costUsd: number } {
  const r = (json ?? {}) as GeminiResponse;
  const images = (r.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => p.inlineData?.data)
    .map((p) => ({ data: Buffer.from(p.inlineData!.data!, 'base64'), mimeType: p.inlineData!.mimeType ?? 'image/png' }));
  return { images, costUsd: callCostUsd(model, r.usageMetadata, { images: Math.max(1, images.length), ...fallback }) * priceFactor };
}

async function callGemini(opts: RenderModelOptions, input: RenderModelInput, attempt: number): Promise<GeminiResponse> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify(geminiRequest(opts, input, attempt)),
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

/**
 * Hochskalieren mit Nano Banana 3 (Dok. 117 §5.8): eigene Aufgabe `upscale` über die Interactions-API (Api-Revision 2026-05-20).
 * Nur Bilder, kein Text (sonst 400), kein Seitenverhältnis (bleibt erhalten). 8K braucht eine Vorlage ab 2K (mehr als 2048 Felder
 * à 32 × 32 px) – kleinere werden erst auf 2K gebracht. Kosten nach Preisliste: Eingabe 1120 Tokens, Ausgabe je Stufe.
 */
export async function upscaleImage(
  opts: RenderModelOptions,
  input: { image: Buffer; size: '4K' | '8K'; width: number; height: number },
): Promise<RenderImageResult & { costUsd: number }> {
  const p = PRICES.find((x) => x.match.test(opts.model)) ?? FALLBACK;
  const out: Record<string, number> = { '2K': 1680, '4K': 3780, '8K': 11340 };
  const once = async (image: Buffer, size: '2K' | '4K' | '8K') => {
    let res: Response;
    try {
      res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey, 'Api-Revision': '2026-05-20' },
        body: JSON.stringify({
          model: opts.model,
          input: [{ type: 'image', mime_type: mimeOf(image), data: image.toString('base64') }],
          generation_config: { image_config: { task: 'upscale' } },
          response_format: { type: 'image', image_size: size, mime_type: 'image/jpeg' },
        }),
        signal: AbortSignal.timeout(Math.max(opts.timeoutMs ?? 0, 400_000)),
      });
    } catch (e) {
      console.warn('[render] Hochskalieren nicht erreichbar:', (e as Error).name);
      throw new HttpError(502, 'The image service took too long. Please try again.');
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 900);
      console.warn(`[render] Hochskalieren HTTP ${res.status}: ${detail}`);
      if (res.status === 429) throw new HttpError(503, 'The image service is busy right now. Please try again in a minute.');
      throw new HttpError(502, 'Failed to upscale the image.');
    }
    const json = (await res.json()) as { steps?: { type?: string; content?: { type?: string; data?: string; mime_type?: string }[] }[]; usage?: Record<string, number> };
    const img = (json.steps ?? []).filter((s) => s.type === 'model_output').flatMap((s) => s.content ?? []).find((c) => c.type === 'image' && c.data);
    const costUsd = (1120 * p.input + (out[size] ?? 3780) * p.image) / 1e6;
    if (!img) throw Object.assign(new HttpError(502, 'Failed to upscale the image.'), { costUsd });
    return { data: Buffer.from(img.data!, 'base64'), mimeType: img.mime_type ?? 'image/jpeg', costUsd };
  };
  const patches = Math.ceil(input.width / 32) * Math.ceil(input.height / 32);
  if (input.size === '8K' && patches <= 2048) {
    const mid = await once(input.image, '2K');
    const fin = await once(mid.data, '8K');
    return { ...fin, costUsd: mid.costUsd + fin.costUsd };
  }
  return once(input.image, input.size);
}
