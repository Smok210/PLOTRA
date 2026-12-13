// Bearbeitungen eines Grundrisses (Dok. 52, Etappe E0): Vertrag zwischen Web und API (nur Typen).
// Server: apps/api/src/lib/planEdits.ts (Prüfung) und apps/api/src/routes/planEdits.ts (Routen).

/**
 * eine Bearbeitungsoperation; der Server prüft Form und Größe, nicht die Geometrie. `group`: Kennung eines Rückgängig-Schritts aus
 * mehreren Operationen (gezeichneter Wandzug, Rechteck, Polygon) – aufeinanderfolgende Operationen mit derselben Kennung nimmt
 * Rückgängig zusammen zurück, auch nach dem Neuladen (optional, ältere Bearbeitungen haben keine)
 */
export type PlanOp = PlanOpBody & { group?: string };

/** die Operationen ohne gemeinsame Felder */
export type PlanOpBody =
  | { op: 'furniture.move'; id: string; t: number; offset: number; rotation: number; refWallId?: string | null }
  | { op: 'furniture.remove'; id: string }
  | { op: 'door.move'; id: string; t: number }
  | { op: 'door.flip'; id: string; hinge?: 'a' | 'b'; swingInto?: string | null }
  | { op: 'room.rename'; id: string; label?: string; type?: string }
  /**
   * Innen- oder (E2c) Wohnungstrennwand mit ihrer Kette senkrecht verschieben: Versatz in m längs der linken Normalen a→b (Dok. 52
   * E2a). `line`: die ganze gerade Wandlinie in der Wohnung (Stücke, die nur durch seitlich anstoßende Wände getrennt sind; diese werden
   * gestreckt bzw. gekürzt – planWall.ts wallChain); ohne nur die Kette wie bisher
   */
  | { op: 'wall.move'; id: string; delta: number; line?: boolean; /** Lage, an der eine angeschlossene Wand entfällt (planWall.ts wallCollapses): ihre Türen gedreht in die Kette bzw. entfernt */ collapse?: 'rotate' | 'remove' }
  /** Treppenhaus als Ganzes verschieben (Nutzer 27.11.2026): Kern der Kernwand `id` um `delta` längs ihrer Normalen (links positiv) */
  | { op: 'core.move'; id: string; delta: number }
  /** Installationsschacht am Punkt p (Modellrahmen) um d verschieben – wandert mit dem Bad, auf allen Geschossen (planShaft.ts) */
  | { op: 'shaft.move'; id: string; p: [number, number]; d: [number, number] }
  /**
   * Innenwand zwischen zwei Räumen derselben Wohnung löschen; die Räume werden einer (E2b). Auch ein Wandrest (derselbe Raum auf
   * beiden Seiten). `clean`: Wandreste, die danach nichts mehr trennen und nichts tragen, gleich mit entfernen (nach der letzten
   * Operation einer Gruppe; „Raum löschen“ = Gruppe solcher Operationen)
   */
  | { op: 'wall.remove'; id: string; clean?: boolean }
  /**
   * Raum mit einer neuen Innenwand teilen (E2b): Kennung der neuen Wand (daraus `<id>.r` neuer Raum, `<id>.d` Tür), Punkt auf der
   * Achse und Richtung in Grad im Modellrahmen; Typ und Name des neuen Raums (Standard ZIMMER bzw. ABSTELL unter 4 m²), optional mit Tür
   */
  | { op: 'wall.add'; id: string; roomId: string; p: [number, number]; angle: number; type?: string; label?: string; door?: boolean }
  /** Innentür in eine Innenwand setzen: Lage t (m ab a), Rohbaumaß (Standard 0,885 m nach DIN 18100) */
  | { op: 'door.add'; id: string; wallId: string; t: number; width?: number }
  | { op: 'door.remove'; id: string }
  /** Möbel aus dem Katalog hinzufügen: Art, Länge w und Tiefe d (m), Lage wie furniture.move */
  | { op: 'furniture.add'; id: string; type: string; w: number; d: number; t: number; offset: number; rotation: number; refWallId: string | null }
  /** Möbel tauschen (andere Art bzw. Größe aus dem Katalog), mit neuer Lage; eine Gruppe (Stühle am Tisch) entfällt */
  | { op: 'furniture.swap'; id: string; type: string; w: number; d: number; t: number; offset: number; rotation: number; refWallId?: string | null }
  // ---- Fenster und Türen (planOpening.ts) ----
  /** Fenster längs seiner Außenwand verschieben: Mitte t (m ab a); eine deckungsgleiche Freisitztür wandert mit */
  | { op: 'window.move'; id: string; t: number }
  /** Rohbaubreite eines Fensters (Raster 0,25 m, 0,5–4 m), mit neuer Mitte, wenn es sonst nicht passt */
  | { op: 'window.resize'; id: string; width: number; t?: number }
  /** neues Fenster in einer Außenwand; der Raum ergibt sich aus der Lage (Innenseite der Wand) */
  | { op: 'window.add'; id: string; wallId: string; t: number; width: number; sill?: number; frenchDoor?: boolean }
  | { op: 'window.remove'; id: string }
  /** Fenster ↔ Fenstertür (Brüstung 0) und Brüstungshöhe (m); die Sturzhöhe bleibt */
  | { op: 'window.set'; id: string; frenchDoor?: boolean; sill?: number }
  // ---- Balkone und Loggien (planBalcony.ts, Fassadenwerkzeug) ----
  /** Balkon bzw. eingezogene Loggia längs der Fassadenwand verschieben: Mitte t (m ab a); Fenstertür und Freisitztür wandern mit */
  | { op: 'balcony.move'; id: string; t: number }
  /**
   * Balkon in die Wohnung ziehen → Loggia (Einschnitt in den Raum dahinter: Mitte t, Breite und Tiefe ab Außenkante) bzw. zurück
   * zum Balkon. Raumfläche, Freisitz und Wohnfläche der Wohnung folgen
   */
  | { op: 'balcony.set'; id: string; kind: 'balcony' | 'loggia'; t?: number; width?: number; depth?: number; /** Loggia: Auskragung vor die Außenkante (m), fehlt = bleibt */ project?: number; /** Loggia: Versatz der hinteren Ecken (FpModelBalcony.skew), fehlt = bleibt, null = rechtwinklig */ skew?: [number, number, number, number] | null }
  /** Tür: Rohbaubreite aus dem Katalog (DIN 18100, lichte Breite = Rohbau − 0,075 m) und Art (Drehtür ↔ Schiebetür) */
  | { op: 'door.set'; id: string; width?: number; swing?: 'in' | 'out' | 'sliding' }
  /** Innentür auf eine andere Innenwand eines ihrer Räume setzen (Dok. 52 §2.2), Lage t auf der neuen Wand */
  | { op: 'door.rehost'; id: string; wallId: string; t: number }
  // ---- Wandgraph (Dok. 57 E2): Grundoperationen; Räume werden aus den Wänden abgeleitet (lib/planGraph) ----
  /**
   * Knoten des Wandgraphen verschieben: das Ende der Wand `id` nahe p (Modellrahmen) nach `to`; angeschlossene Wände drehen bzw.
   * strecken sich, T-Anschlüsse bleiben auf ihrer Wand
   */
  | { op: 'node.move'; id: string; p: [number, number]; to: [number, number] }
  /**
   * Mehrere Knoten gemeinsam um `d` verschieben (Mehrfachauswahl von Wänden; `id` nur Kennung des Schritts): die Knoten nahe `pts` (Modellrahmen); die Wände zwischen
   * ihnen wandern mit, angeschlossene Wände drehen bzw. strecken sich, die Verbindungen bleiben
   */
  | { op: 'nodes.move'; id: string; pts: [number, number][]; d: [number, number] }
  /**
   * freie Wand von a nach b (Modellrahmen, beliebiger Winkel): Enden fangen an Knoten bzw. als T-Stoß an Wänden, sonst freies Ende.
   * Teilt sie einen Raum, entsteht `<id>.r` (Typ/Name optional, sonst Vorschlag), optional mit Tür `<id>.d`
   */
  | { op: 'wall.draw'; id: string; a: [number, number]; b: [number, number]; thickness?: number; type?: string; label?: string; door?: boolean }
  /** Wand an Lage t (m ab a) teilen: `<id>.1` und `<id>.2` (Eltern-ID `id`); Türen, Fenster und Möbel gehen nach Lage an die Teile */
  | { op: 'wall.split'; id: string; t: number }
  /**
   * Wand kürzen bzw. verlängern (Innenwand): das Ende `end` rückt längs der Achse, bis die Wand `len` m lang ist (Achse von Knoten zu
   * Knoten, das andere Ende bleibt). Kürzen endet an einem Anschluss (T-Stoß) bzw. frei, nie über einen hinweg; hebt es eine Raumgrenze
   * auf, verschmelzen die Räume (der größere bleibt). Verlängern nur an einem freien Ende, bis zur nächsten Wand. Türen auf dem
   * entfallenden Stück entfallen (Statuszeile), die übrigen werden nachgeführt
   */
  | { op: 'wall.trim'; id: string; end: 'a' | 'b'; len: number }
  /** Raum: Art und Name setzen (wie room.rename; der Wohnungstyp wird nachgezählt) */
  | { op: 'room.set'; id: string; label?: string; type?: string };

export type PlanOpName = PlanOp['op'];

export interface PlanEdit {
  schema: 'plotra-plan-edit/1';
  buildingId: string;
  blockIndex: number;
  /** Schlüssel der bearbeiteten Variante (FpVariant.key) */
  variantKey: string;
  /** Generatorstand der Ausgangsfassung (generatorVersion des Grundrissdienstes), null wenn unbekannt */
  generatorVersion: string | null;
  /** SHA-256 (hex) der eingefrorenen Ausgangsfassung, vom Server berechnet */
  baseHash: string;
  ops: PlanOp[];
  /** fortlaufende Fassung, vom Server bei jedem Speichern erhöht (für Konflikterkennung) */
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** Nutzer-Id */
  updatedBy: string;
}
