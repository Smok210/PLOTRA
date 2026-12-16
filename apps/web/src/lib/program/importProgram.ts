// Raumprogramm aus einer Datei (Dok. 121 §8.1): Blätter lesen, das Blatt mit dem besten Ergebnis wählen, Regel-Vorschläge für
// Nachbarschaften ergänzen. Ein Blatt zählt als Raumprogramm, wenn es mindestens 3 Räume mit Fläche hat.
import { parseProgramTable, suggestEdges, type Program, type ProgramImportReport } from '@plotra/engine/program';
import { readTableFile, type TableSheet } from './readTable';

export interface ProgramImport {
  program: Program;
  report: ProgramImportReport;
  sheet: string;
}

/** bestes Blatt (Räume × Erkennungsrate); null, wenn keines wie ein Raumprogramm aussieht */
export function programFromSheets(sheets: TableSheet[], quelle: string, nutzung?: string): ProgramImport | null {
  let best: (ProgramImport & { score: number }) | null = null;
  for (const s of sheets) {
    const { program, report } = parseProgramTable(s.rows, { quelle, ...(nutzung ? { nutzung } : {}) });
    const withArea = program.rooms.filter((r) => r.flaecheM2 > 0).length;
    if (withArea < 3) continue;
    const score = withArea * (0.5 + report.recognition);
    if (!best || score > best.score) best = { program, report, sheet: s.name, score };
  }
  if (!best) return null;
  const { score: _s, ...rest } = best;
  return { ...rest, program: suggestEdges(rest.program) };
}

export async function programFromFile(file: File, nutzung?: string): Promise<ProgramImport | null> {
  return programFromSheets(await readTableFile(file), file.name, nutzung);
}
