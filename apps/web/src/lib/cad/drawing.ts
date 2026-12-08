// Gemeinsames Zwischenformat der CAD-/GIS-Importe (DXF, KML, KMZ): Linienzüge je Ebene in den Koordinaten der Datei.
// Alles läuft im Browser – die Datei verlässt den Rechner nicht.

export interface CadLayer {
  name: string;
  /** Farbe als #rrggbb */
  color: string;
  /** beim Import sichtbar (DXF: Ebene ein und nicht gefroren) */
  visible: boolean;
}

export interface CadPath {
  /** Index in `layers` */
  layer: number;
  closed: boolean;
  /** flache Koordinatenliste [x0, y0, x1, y1, …] in Dateieinheiten (DXF) bzw. [lon, lat, …] (KML) */
  pts: number[];
}

export interface CadDrawing {
  format: 'dxf' | 'kml' | 'kmz';
  layers: CadLayer[];
  paths: CadPath[];
  /** Meter je Dateieinheit; null = unbekannt ($INSUNITS fehlt oder 0) */
  unitToMetre: number | null;
  /** 'wgs84': Koordinaten sind [lon, lat] (KML) */
  crs: 'wgs84' | null;
  /** Hinweise beim Lesen (übersprungene Objekte o. Ä.), englische i18n-Schlüssel */
  skipped: Record<string, number>;
}

/** Ebenen-Sammlung: Name → Index, Reihenfolge des ersten Auftretens */
export class LayerSet {
  layers: CadLayer[] = [];
  private index = new Map<string, number>();
  constructor(private colorFor: (name: string, i: number) => string) {}
  get(name: string, init?: Partial<CadLayer>): number {
    let i = this.index.get(name);
    if (i === undefined) {
      i = this.layers.length;
      this.layers.push({ name, color: init?.color ?? this.colorFor(name, i), visible: init?.visible ?? true });
      this.index.set(name, i);
    }
    return i;
  }
  has(name: string) {
    return this.index.has(name);
  }
}

/** Kräftige Farben für Ebenen ohne eigene Farbe (KML-Ordner) – gut lesbar auf der hellen Karte */
export const LAYER_PALETTE = ['#d9480f', '#1971c2', '#2b8a3e', '#ae3ec9', '#e67700', '#0c8599', '#c2255c', '#5f3dc4', '#495057', '#a61e4d'];
