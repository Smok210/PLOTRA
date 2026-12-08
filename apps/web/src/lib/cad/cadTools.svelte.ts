// Zustand der Werkzeuge für importierte Zeichnungen: „Als Grundstücksgrenze übernehmen“ wartet auf einen Klick in einen
// geschlossenen Linienzug der Zeichnung (Viewport).
class CadTools {
  /** Zeichnung, aus der gerade ein Umriss gewählt wird */
  outlinePick = $state<string | null>(null);
}

export const cadTools = new CadTools();
