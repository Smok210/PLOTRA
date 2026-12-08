// Angewählter Hausabschnitt (Block) eines Gebäudes – gemeinsamer Zustand für Viewport (Klick, Hervorhebung),
// Gebäude-Panel (Eigenschaften und Teilungsvarianten des Abschnitts) und Schritt „Grundrisse“ (Typengrundrisse
// je Abschnitt). Gilt nur, solange das zugehörige Gebäude gewählt bzw. geöffnet ist.

class SectionFocus {
  buildingId = $state<string | null>(null);
  index = $state<number | null>(null);

  /** angewählter Abschnitt dieses Gebäudes (null = ganzes Gebäude / kein Abschnitt) */
  of(buildingId: string | null | undefined, blockCount?: number): number | null {
    if (!buildingId || this.buildingId !== buildingId || this.index === null) return null;
    if (blockCount !== undefined && (this.index < 0 || this.index >= blockCount)) return null;
    return this.index;
  }

  set(buildingId: string | null, index: number | null) {
    this.buildingId = index === null ? null : buildingId;
    this.index = buildingId === null ? null : index;
  }

  clear() {
    this.buildingId = null;
    this.index = null;
  }
}

export const sectionFocus = new SectionFocus();

/**
 * Nächster Abschnitt nach einem Klick auf ein Gebäude: der erste Klick wählt das Gebäude (ganzes Gebäude), ein
 * weiterer Klick auf das bereits gewählte Gebäude wählt den Abschnitt unter dem Mauszeiger (vgl. Gruppen im CAD).
 * Ein Klick auf den schon angewählten Abschnitt bleibt dabei. Gebäude mit nur einem Abschnitt brauchen keine
 * Abschnittswahl (Gebäude = Abschnitt).
 */
export function nextSectionOnClick(o: {
  prevSelectedId: string | null;
  clickedId: string | null;
  hitBlock: number | null | undefined;
  blockCount: number;
}): number | null {
  if (!o.clickedId || o.prevSelectedId !== o.clickedId) return null;
  if (o.blockCount < 2 || o.hitBlock === null || o.hitBlock === undefined) return null;
  return o.hitBlock >= 0 && o.hitBlock < o.blockCount ? o.hitBlock : null;
}
