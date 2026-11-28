/**
 * Ort aus der Projektbeschreibung (Dok. 88 §14, Einstieg per Chat): „Wohnhaus mit 40 WE, Wilsdruffer Str. 10, Dresden“ →
 * Suchtext für den Geocoder und, falls genannt, die Flurstücksnummer. Die Karte im Browser sucht damit, fährt hin und schlägt
 * das Flurstück vor; der Nutzer bestätigt. Erst Claude (kleines Modell, strukturierte Ausgabe), ohne Schlüssel oder bei einem
 * Fehler die Erkennung über Muster. Gesendet wird nur der Beschreibungstext.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

export interface LocateResult {
  /** Suchtext für den Geocoder (Adresse, Ort, Platz), null wenn die Beschreibung keinen Ort nennt */
  query: string | null;
  /** Flurstücksnummer („2523/19“), wenn genannt */
  parcel: string | null;
  /** Gemarkung, wenn genannt */
  district: string | null;
  source: 'model' | 'pattern' | 'none';
}

const OUTPUT = z.object({
  query: z.string().max(200).nullable().describe('Geocoder search text: street with house number, postcode and town, or a named place with its town. null if the text names no location.'),
  parcel: z.string().max(40).nullable().describe('Cadastral parcel number (Flurstück), e.g. "2523/19", or null'),
  district: z.string().max(80).nullable().describe('Cadastral district (Gemarkung), or null'),
});

const SYSTEM =
  'You extract the location of a planned building project from the user\'s description (usually German). Return only what the text states; never invent a town or house number. Keep the original spelling of street and place names. If only a town or district is named, return that.';

/** Straßenendungen, klein oder groß („…straße“, „Straße“) */
const STREET = `(?:${['stra(?:ß|ss)e', 'str\\.', 'weg', 'platz', 'allee', 'gasse', 'ring', 'damm', 'ufer', 'markt', 'chaussee', 'steig', 'pfad', 'promenade', 'zeile', 'berg', 'hof'].map((w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`).join('|')})`;

/** Erkennung über Muster (ohne Modell): Straße mit Hausnummer, PLZ und Ort, Flurstück, „in <Ort>“ */
export function locateByPattern(text: string): LocateResult {
  const t = text.replace(/\s+/g, ' ');
  const parcelM = t.match(/Flurst(?:ück|\.)\s*(?:Nr\.?\s*)?(\d+(?:\/\d+)?)/i);
  const districtM = t.match(/Gemarkung\s+([A-ZÄÖÜ][\wäöüß-]*(?:\s+(?:[IVX]+|[A-ZÄÖÜ][\wäöüß-]*))?)/);
  const street = new RegExp(`((?:[A-ZÄÖÜ][\\wäöüß.-]*[ -])*(?:[A-ZÄÖÜa-zäöüß][\\wäöüß-]*?)?${STREET})\\s+(\\d+\\s?[a-zA-Z]?(?:\\s?-\\s?\\d+)?)\\b(?!\\s*(?:Geschoss|Etage|Stock|Vollgeschoss|WE\\b|Wohnung|Häuser|m\\b|m²|%))`);
  const streetM = t.match(street);
  const plzM = t.match(/\b(\d{5})\s+([A-ZÄÖÜ][\wäöüß-]+(?:\s(?:an der|am|im)\s[A-ZÄÖÜ][\wäöüß-]+)?)/);
  const inM = t.match(/\b(?:in|im|bei|nahe)\s+(?:der\s+|dem\s+)?([A-ZÄÖÜ][\wäöüß-]+(?:[ -][A-ZÄÖÜ][\wäöüß-]+)?)/);
  const town = plzM ? `${plzM[1]} ${plzM[2]}` : inM && !/^(Dachgeschoss|Erdgeschoss|Hof|Innenhof|Ecke)$/i.test(inM[1]) ? inM[1] : null;
  let query: string | null = null;
  if (streetM) query = [`${streetM[1].trim()} ${streetM[2].replace(/\s/g, '')}`, town].filter(Boolean).join(', ');
  else if (town) query = town;
  if (!query && districtM) query = districtM[1];
  const parcel = parcelM?.[1] ?? null;
  const district = districtM?.[1] ?? null;
  return { query, parcel, district, source: query || parcel ? 'pattern' : 'none' };
}

export async function locateWithModel(opts: { apiKey: string; model: string; text: string; signal?: AbortSignal; client?: Anthropic }): Promise<LocateResult> {
  const client = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
  const msg = await client.beta.messages.parse(
    {
      model: opts.model,
      max_tokens: 400,
      system: SYSTEM,
      messages: [{ role: 'user', content: opts.text.slice(0, 2000) }],
      output_config: { format: betaZodOutputFormat(OUTPUT) },
    },
    { signal: opts.signal },
  );
  const out = msg.parsed_output;
  if (!out) throw new Error('no-output');
  const clean = (v: string | null) => (v && v.trim() ? v.trim() : null);
  const query = clean(out.query);
  const parcel = clean(out.parcel);
  return { query, parcel, district: clean(out.district), source: query || parcel ? 'model' : 'none' };
}

/** Modell zuerst, Muster als Rückfall (kein Schlüssel, Fehler, Zeitüberschreitung nach 8 s) */
export async function locate(text: string, opts: { apiKey: string | null; model: string }): Promise<LocateResult> {
  const fallback = locateByPattern(text);
  if (!opts.apiKey) return fallback;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await locateWithModel({ apiKey: opts.apiKey, model: opts.model, text, signal: ctrl.signal });
    // das Modell findet nichts, die Muster schon: Muster nehmen
    return r.source === 'none' && fallback.source !== 'none' ? fallback : r;
  } catch (e) {
    console.log(`[locate] Rückfall auf Muster: ${(e as Error).name}`);
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
