// Ansicht des Schritts „Programm“ (Dok. 121 §9): Organigramm oder Prüftabelle, aufgeklappte Bereiche, Auswahl. Panel und Blatt teilen
// sich diesen Zustand; er gehört nicht zum Programm (kein Rückgängig-Schritt).
import { PAL as MARKE } from '../palette.gen';

class ProgramView {
  mode = $state<'graph' | 'table' | 'stack' | 'check'>('graph');
  /** aufgeklappte Bereiche (Doppelklick im Organigramm) */
  open = $state<Set<string>>(new Set());
  /** gewählte Knoten (Raum-IDs oder `b:<Bereich>`) */
  selected = $state<string[]>([]);
  /** nur unklare Zeilen in der Tabelle */
  onlyUnclear = $state(false);

  toggleOpen(bereich: string, on?: boolean) {
    const next = new Set(this.open);
    if (on ?? !next.has(bereich)) next.add(bereich);
    else next.delete(bereich);
    this.open = next;
  }
}

export const programView = new ProgramView();

// Bereichsfarben: Modellbau-Pastell der Nutzungen aus der Marke, der Reihe nach (Dok. Datenfarben)
const PALETTE = [MARKE.useOffice, MARKE.useResidential, MARKE.useDatacenter, MARKE.useCivic, MARKE.useHouse, MARKE.useHotel, MARKE.useRetail, MARKE.useSpecial, MARKE.useStudent, MARKE.useLogistics, MARKE.useGastro, MARKE.useProduction];
export const bereichColor = (bereiche: readonly string[], b: string) => PALETTE[Math.max(0, bereiche.indexOf(b)) % PALETTE.length]!;
