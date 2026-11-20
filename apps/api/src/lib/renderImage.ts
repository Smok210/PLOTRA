/**
 * KI-Rendering über Google Gemini (Bildmodell, „Nano Banana“): Das farbcodierte Segmentierungsbild der Szene
 * geht als Strukturvorlage mit einem Prompt an das Modell, zurück kommt ein fertiges Architekturbild.
 * Der Schlüssel bleibt serverseitig (GEMINI_API_KEY); ohne Schlüssel ist die Funktion aus.
 */
import { HttpError } from './errors.js';

export interface RenderPromptInput {
  style?: string;
  weather?: string;
  timeOfDayMinutes?: number;
  dayOfYear?: number;
  showPeopleAndCars?: boolean;
  facadeMaterial?: string;
  notes?: string;
  floorCounts?: number[];
  buildingFunctions?: Record<string, unknown>[];
  cameraPitchDeg?: number;
  /** true: zusätzlich eine echte Ansicht mit Google-3D-Umgebung als erstes Bild */
  withPhoto?: boolean;
}

const STYLE: Record<string, string> = {
  photorealistic:
    'a photorealistic architectural visualisation, as if photographed with a full-frame camera; realistic materials, glazing with reflections, soft global illumination',
  lineAndWash: 'an architectural line-and-wash illustration: fine black ink outlines with light, transparent watercolour washes on white paper',
  physicalModel:
    'a photograph of a physical architectural massing model: buildings in white card/foam board, context in light wood, landscaping as model trees, studio lighting',
  collage: 'an architectural competition collage: flat cut-out textures, photographic people and trees, muted pastel sky, slightly graphic look',
};

const MATERIAL: Record<string, string> = {
  mixed: 'a mix of contemporary facade materials (render, brick, timber accents) that varies between buildings',
  redBrick: 'red clinker brick facades',
  lightBrick: 'light, sand-coloured brick facades',
  whiteRender: 'white rendered (plaster) facades',
  woodCladding: 'timber cladding facades',
  glassAndSteel: 'glass and steel curtain-wall facades',
  zinc: 'standing-seam zinc facades',
  concrete: 'fair-faced concrete facades',
};

const WEATHER: Record<string, string> = {
  clear: 'clear blue sky',
  partlyCloudy: 'partly cloudy sky',
  overcast: 'overcast sky with soft diffuse light',
  rain: 'rainy weather with wet, reflective ground',
  snow: 'light snow on roofs and ground',
};

function timeText(minutes?: number, day?: number): string {
  const parts: string[] = [];
  if (minutes !== undefined) {
    const h = Math.floor(minutes / 60);
    parts.push(
      `around ${String(h).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')} local time` +
        (h < 7 || h >= 20 ? ' (dusk/night, warm lit windows)' : h < 9 || h >= 18 ? ' (low, warm sun)' : ''),
    );
  }
  if (day !== undefined) {
    const season = day < 80 || day >= 355 ? 'winter' : day < 172 ? 'spring' : day < 266 ? 'summer' : 'autumn';
    parts.push(`in ${season}${season === 'winter' ? ' (bare deciduous trees)' : ''}`);
  }
  return parts.join(', ');
}

export function buildRenderPrompt(p: RenderPromptInput): string {
  const lines: string[] = [];
  const target = STYLE[p.style ?? 'photorealistic'] ?? STYLE.photorealistic;
  const code =
    'RED = the proposed new buildings (the subject of the image), BLUE = existing neighbouring buildings, ' +
    'DARK GREY = roads, MID GREY = ground / plazas, BRIGHT GREEN = parks and lawns, DARK GREEN = trees, YELLOW = parking, WHITE = everything else.';
  if (p.withPhoto) {
    lines.push(`Create ${target} of an urban design scheme from the two attached images, which share exactly the same camera.`);
    lines.push(
      'IMAGE 1 is a view of the real site: the surroundings are photogrammetric Google 3D city tiles of the actual neighbourhood, ' +
        'the proposed new buildings are shown as plain, untextured massing volumes. ' +
        'IMAGE 2 is a colour-coded mask of the same view in which ' +
        code,
    );
    lines.push(
      'Keep the real surroundings from image 1 (existing buildings, streets, trees, terrain) recognisable and in place, only clean up mesh artefacts, ' +
        'blurry textures and melted shapes. Replace the RED massing volumes of image 2 with fully designed new buildings.',
    );
  } else {
    lines.push(`Turn the attached colour-coded segmentation image of an urban design scheme into ${target}.`);
    lines.push(`Colour code of the input: ${code}`);
  }
  const floors = (p.floorCounts ?? []).filter((n) => n > 0);
  if (floors.length) {
    const min = Math.min(...floors);
    const max = Math.max(...floors);
    lines.push(`The new buildings have ${min === max ? `${min}` : `${min} to ${max}`} storeys; show floor levels consistently with that.`);
  }
  const uses = new Set<string>();
  for (const b of p.buildingFunctions ?? []) {
    for (const f of (Array.isArray(b.floors) ? b.floors : []) as { name?: unknown }[]) if (typeof f?.name === 'string') uses.add(f.name);
  }
  if (uses.size) lines.push(`Uses of the new buildings: ${[...uses].slice(0, 8).join(', ')} (ground floors with commercial use get shopfronts).`);
  lines.push(`New buildings: ${MATERIAL[p.facadeMaterial ?? 'mixed'] ?? MATERIAL.mixed}. Neighbouring buildings: plausible, calm existing city fabric.`);
  const when = timeText(p.timeOfDayMinutes, p.dayOfYear);
  lines.push(`Atmosphere: ${WEATHER[p.weather ?? 'partlyCloudy'] ?? WEATHER.partlyCloudy}${when ? `, ${when}` : ''}.`);
  lines.push(p.showPeopleAndCars === false ? 'No people and no cars.' : 'Add a few people on the paths and some parked or passing cars, to scale.');
  if (p.notes?.trim()) lines.push(`Designer notes (follow them): ${p.notes.trim()}`);
  lines.push(
    'IMPORTANT: the colours are only a code. The result must not contain any of the flat code colours: no pure red, blue, green, yellow or grey ' +
      'shapes, dots or blobs may remain – every coded area becomes a real material (blue areas = realistic existing buildings with windows and roofs, ' +
      'green dots = real trees, grey = real paving or asphalt).',
  );
  lines.push('No text, labels, logos or watermarks in the image.');
  return lines.join('\n');
}

export interface RenderImageResult {
  data: Buffer;
  mimeType: string;
}

/** Ruft Gemini auf; wirft HttpError mit einer für Nutzer lesbaren Meldung, nie mit Schlüssel oder Rohantwort. */
export async function generateRenderImage(
  opts: { apiKey: string; model: string; timeoutMs?: number },
  input: { png: Buffer; photo?: Buffer; prompt: string; imageSize?: '1K' | '2K' | '4K' },
): Promise<RenderImageResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`;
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
              ...(input.photo ? [{ inlineData: { mimeType: 'image/png', data: input.photo.toString('base64') } }] : []),
              { inlineData: { mimeType: 'image/png', data: input.png.toString('base64') } },
            ],
          },
        ],
        generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '4:3', ...(input.imageSize ? { imageSize: input.imageSize } : {}) } },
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
    if (res.status === 429 && /quota|billing/i.test(detail)) throw new HttpError(503, 'AI rendering is currently unavailable: the image service quota is used up.');
    if (res.status === 429) throw new HttpError(503, 'The image service is busy right now. Please try again in a minute.');
    throw new HttpError(502, 'Failed to generate the render.');
  }
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string }; text?: string }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  };
  const cand = json.candidates?.[0];
  const img = cand?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!img?.data) {
    console.warn(`[render] Gemini ohne Bild: finish=${cand?.finishReason ?? '-'} block=${json.promptFeedback?.blockReason ?? '-'}`);
    if (json.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCK/i.test(cand?.finishReason ?? ''))
      throw new HttpError(422, 'The image service declined this request. Please change the notes and try again.');
    throw new HttpError(502, 'Failed to generate the render.');
  }
  return { data: Buffer.from(img.data, 'base64'), mimeType: img.mimeType ?? 'image/png' };
}
