// Ablauf „Datei abgelegt → Als Raumprogramm verwenden?“ (Dok. 121 §8.1): kein eigener Import-Knopf. Tabellen (XLSX/CSV) liest der
// Browser; erkennt PLOTRA eine Raumtabelle, fragt der Dialog nach. Andere Dateien gehen wie bisher in den Upload-Dialog.
import { isTableFile } from './readTable';
import { programFromFile, type ProgramImport } from './importProgram';

class ProgramImportState {
  /** erkannte Raumtabelle, wartet auf „Als Raumprogramm verwenden?“ */
  pending = $state<(ProgramImport & { fileName: string }) | null>(null);
  /** auf die Arbeitsfläche abgelegte Datei, die der Upload-Dialog übernimmt */
  dropped = $state<File | null>(null);
  reading = $state(false);

  /** Tabelle prüfen; true, wenn sie als Raumprogramm angeboten wird */
  async offer(file: File): Promise<boolean> {
    if (!isTableFile(file.name)) return false;
    this.reading = true;
    try {
      const imp = await programFromFile(file);
      if (!imp) return false;
      this.pending = { ...imp, fileName: file.name };
      return true;
    } catch (e) {
      console.error('Failed to read table:', e);
      return false;
    } finally {
      this.reading = false;
    }
  }

  /** PDF-Ergebnis vom Server (Text- oder KI-Lesung) anbieten */
  offerParsed(imp: ProgramImport, fileName: string) {
    this.pending = { ...imp, fileName };
  }

  dismiss() {
    this.pending = null;
  }
}

export const programImport = new ProgramImportState();
