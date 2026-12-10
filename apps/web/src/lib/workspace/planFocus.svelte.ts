// Plan-Blatt → Assistent (Dok. 113): welcher Abschnitt offen ist und was darin gewählt ist. Das Plan-Blatt schreibt, der Chat liest
// es beim Senden („dieser Raum“, „diese Wand“ ohne Rückfrage). Kurznamen wie in der Planbeschreibung des Assistenten (r5, w28, d3, f1).
export interface PlanFocusItem {
  kind: 'room' | 'wall' | 'door' | 'window' | 'furniture';
  id: string;
  label?: string;
}
export interface PlanFocus {
  buildingId: string;
  blockIndex: number;
  variantKey?: string;
  selection: PlanFocusItem[];
}

class PlanFocusState {
  current = $state.raw<PlanFocus | null>(null);
}

export const planFocus = new PlanFocusState();
