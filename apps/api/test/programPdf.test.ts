import { describe, expect, it } from 'vitest';
import { parseProgramTable } from '@plotra/engine/program';
import { estimateProgramPdfUsd, ProgramPdfRefused, readProgramPdf } from '../src/lib/agent/programPdf.js';

/** Ersatz für den Anthropic-Client: gibt eine feste Antwort zurück und merkt sich die Anfrage */
const fake = (reply: Record<string, unknown>) => {
  const calls: unknown[] = [];
  const client = { beta: { messages: { parse: async (body: unknown) => (calls.push(body), reply) } } };
  return { client: client as never, calls };
};

describe('Raumprogramm aus PDF mit KI', () => {
  it('Zeilen werden zur Tabelle mit Kopf, Kosten aus den Tokens, PDF als Dokument mit Ersatzmodell', async () => {
    const { client, calls } = fake({
      model: 'claude-sonnet-5-5',
      stop_reason: 'end_turn',
      usage: { input_tokens: 10_000, output_tokens: 2_000 },
      parsed_output: {
        rooms: [
          { nr: '1.01', bereich: 'Leitung', name: 'Büro Amtsleitung', anzahl: 1, flaeche: 24, notiz: 'direkt an 1.02' },
          { nr: '1.02', bereich: 'Leitung', name: 'Sekretariat', anzahl: 1, flaeche: 18.5, notiz: '' },
          { nr: '2.01', bereich: 'Service', name: 'Teeküche', anzahl: 2, flaeche: null, notiz: '' },
        ],
      },
    });
    const out = await readProgramPdf({ apiKey: 'x', model: 'claude-sonnet-5-5', pdf: Buffer.from('%PDF-1.4'), client });
    expect(out.costUsd).toBeCloseTo((10_000 * 2 + 2_000 * 10) / 1e6, 6);
    const body = calls[0] as { messages: { content: { type: string }[] }[]; fallbacks: string; betas: string[] };
    expect(body.messages[0]!.content[0]!.type).toBe('document');
    expect(body.fallbacks).toBe('default');
    const { program, report } = parseProgramTable(out.rows);
    expect(program.rooms.map((r) => [r.name, r.anzahl, r.flaecheM2])).toEqual([
      ['Büro Amtsleitung', 1, 24],
      ['Sekretariat', 1, 18.5],
      ['Teeküche', 2, 0],
    ]);
    expect(report.unclear).toBe(1); // Fläche fehlt → gelb
    expect(program.edges.some((e) => e.staerke === 'muss')).toBe(true);
  });

  it('Ablehnung wird gemeldet, nicht als leeres Programm', async () => {
    const { client } = fake({ model: 'claude-sonnet-5-5', stop_reason: 'refusal', usage: { input_tokens: 100, output_tokens: 0 }, parsed_output: null });
    await expect(readProgramPdf({ apiKey: 'x', model: 'claude-sonnet-5-5', pdf: Buffer.from('%PDF'), client })).rejects.toBeInstanceOf(ProgramPdfRefused);
  });

  it('Schätzung wächst mit den Seiten', () => {
    expect(estimateProgramPdfUsd(10, 'claude-sonnet-5-5')).toBeCloseTo(10 * estimateProgramPdfUsd(1, 'claude-sonnet-5-5'), 6);
  });
});
