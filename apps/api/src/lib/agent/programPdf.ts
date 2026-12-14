// Raumprogramm aus einer PDF mit KI lesen (Dok. 121 §8.1): nur wenn die kostenlose Textlesung (lib/pdfTable.ts) nicht reicht –
// gescannte Programme, verschachtelte Tabellen, Fließtext. Das Modell gibt Zeilen zurück; daraus wird eine Tabelle mit festem Kopf,
// die der Browser wie jede andere Tabelle prüft (parseProgramTable). Abgerechnet wird nach echten Token-Kosten (Festlegung E).
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';

const ROW = z.object({
  nr: z.string().describe('Raumnummer wie in der Vorlage, sonst leer'),
  bereich: z.string().describe('Funktionsbereich bzw. Zwischenüberschrift, zu der der Raum gehört'),
  name: z.string().describe('Raumbezeichnung'),
  anzahl: z.number().describe('Anzahl gleicher Räume, 1 wenn nicht angegeben'),
  flaeche: z.number().nullable().describe('Fläche je Raum in m² (NUF); null, wenn die Vorlage keine nennt'),
  notiz: z.string().describe('Bemerkung, Nachbarschaft, Ausstattung – wörtlich, sonst leer'),
});
const OUTPUT = z.object({ rooms: z.array(ROW) });

const SYSTEM = [
  'Du liest Raumprogramme (Raumbedarfspläne) aus PDF-Dokumenten für die Architekturplanung.',
  'Gib jeden Raum genau einmal zurück, in der Reihenfolge der Vorlage. Zwischenüberschriften und Summenzeilen sind keine Räume:',
  'Zwischenüberschriften werden zum Bereich der folgenden Räume, Summen entfallen.',
  'Steht eine Gesamtfläche für mehrere gleiche Räume da, teile sie durch die Anzahl. Steht „2 x 15 m²“, ist die Anzahl 2 und die Fläche 15.',
  'Erfinde nichts: fehlt eine Fläche, ist sie null. Zahlen im deutschen Format (1.250,5) als Zahl zurückgeben.',
].join('\n');

/** Preise je 1 Mio. Tokens (Eingang, Ausgang) in USD; unbekannte Modelle wie Sonnet */
const PRICE: Record<string, [number, number]> = {
  'claude-sonnet-5-5': [2, 10],
  'claude-sonnet-5': [2, 10],
  'claude-opus-5-5': [4, 20],
  'claude-haiku-5-5': [0.1, 0.5],
};
export const priceOf = (model: string): [number, number] => PRICE[model] ?? PRICE[Object.keys(PRICE).find((k) => model.startsWith(k)) ?? ''] ?? [2, 10];

/** grobe Schätzung vor dem Lauf: je Seite ≈ 2 500 Eingangs- und 1 200 Ausgangstokens (Denken eingerechnet) */
export const estimateProgramPdfUsd = (pages: number, model: string): number => {
  const [i, o] = priceOf(model);
  return (Math.max(1, pages) * (2500 * i + 1200 * o)) / 1e6;
};

export class ProgramPdfRefused extends Error {}

export interface ProgramPdfResult {
  /** Tabelle mit Kopfzeile, für parseProgramTable */
  rows: string[][];
  costUsd: number;
  model: string;
}

export async function readProgramPdf(opts: { apiKey: string; model: string; pdf: Buffer; signal?: AbortSignal; client?: Anthropic }): Promise<ProgramPdfResult> {
  const client = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
  const msg = await client.beta.messages.parse(
    {
      model: opts.model,
      max_tokens: 16000,
      system: SYSTEM,
      // Ablehnung eines Sicherheitsfilters: der Server versucht es selbst mit dem passenden Ersatzmodell
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: opts.pdf.toString('base64') } },
            { type: 'text', text: 'Lies alle Räume dieses Raumprogramms als Zeilen.' },
          ],
        },
      ],
      output_config: { format: betaZodOutputFormat(OUTPUT) },
    },
    { signal: opts.signal },
  );
  const [pi, po] = priceOf(msg.model);
  const costUsd = (msg.usage.input_tokens * pi + msg.usage.output_tokens * po) / 1e6;
  if (msg.stop_reason === 'refusal') throw new ProgramPdfRefused('refused');
  const out = msg.parsed_output;
  if (!out) throw new Error(msg.stop_reason === 'max_tokens' ? 'too-long' : 'no-output');
  const fmt = (n: number | null) => (n === null || !Number.isFinite(n) ? '' : String(n).replace('.', ','));
  const rows: string[][] = [['Nr.', 'Bereich', 'Raum', 'Anzahl', 'Fläche je Raum m²', 'Bemerkung']];
  for (const r of out.rooms) rows.push([r.nr, r.bereich, r.name, fmt(r.anzahl), fmt(r.flaeche), r.notiz]);
  return { rows, costUsd, model: msg.model };
}
