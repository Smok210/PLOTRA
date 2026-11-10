// Quellenangaben der ausgelieferten Datenableitungen (AP-12, design/datensaetze-integration.md §2.5).
// Text aus research/derived/ATTRIBUTION.txt (erzeugt von datapipeline/cli.py priors); ein Test vergleicht beide.
import type { ExportDataSource } from '@/export';
import type { TraceSource, Variant } from '@/model';

export interface DataSourceInfo extends ExportDataSource {
  /** Artefakte, in die die Quelle eingeht */
  usedIn: string[];
}

export const SWISS_DWELLINGS_V3: DataSourceInfo = {
  id: 'SDv3',
  title: 'Swiss Dwellings v3.0.0, Version 3.0.0',
  creator: 'Archilyse AG / Standfest et al.',
  doi: '10.5281/zenodo.7788422',
  url: 'https://zenodo.org/records/7788422',
  licence: 'CC BY 4.0',
  licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
  modified_de:
    'Raumtypen auf BKG-H abgebildet (datapipeline/config/mapping.yaml), gefiltert (M1–M3), zu Quantilen/Häufigkeiten über ≥ 10 Belege aus ≥ 3 Sites verdichtet (auch je Kategorie einer Häufigkeitsverteilung; seltene Kategorien als „andere“). Für pattern-candidates.json zusätzlich Zugangsgraphen DE-normalisiert und mit den Regeln der App zertifiziert, Wohnungen auf Wandachsen im 125-mm-Raster guillotiniert (Slicing-Bäume) und zu parametrischen Raumgrammatiken mit Größenspannen aus Quantilen über ≥ 10 verschiedene Wohnungen aus ≥ 3 Sites verdichtet (keine Koordinaten oder Ids einzelner Pläne).',
  attribution_de:
    'Swiss Dwellings v3.0.0, Archilyse AG / Standfest et al., doi:10.5281/zenodo.7788422, Lizenz CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); verändert: Raumtypen auf BKG-H abgebildet (datapipeline/config/mapping.yaml), gefiltert (M1–M3), zu Quantilen/Häufigkeiten über ≥ 10 Belege aus ≥ 3 Sites verdichtet (auch je Kategorie einer Häufigkeitsverteilung; seltene Kategorien als „andere“). Für pattern-candidates.json zusätzlich Zugangsgraphen DE-normalisiert und mit den Regeln der App zertifiziert, Wohnungen auf Wandachsen im 125-mm-Raster guillotiniert (Slicing-Bäume) und zu parametrischen Raumgrammatiken mit Größenspannen aus Quantilen über ≥ 10 verschiedene Wohnungen aus ≥ 3 Sites verdichtet (keine Koordinaten oder Ids einzelner Pläne).',
  usedIn: ['access-priors.json', 'floor-priors.json', 'pattern-candidates.json', 'priors.json'],
};

export const THREE_C_SD: DataSourceInfo = {
  id: '3CSD',
  title:
    '3C-SD: From overlapping layers with gaps to geometrically and topologically consistent, correct and complete floor plans, demonstrated on the Swiss Dwellings Dataset, Version 1.0',
  creator: 'Carlone, Antonio; Albrecht, Lenz; Huhnt, Wolfgang (TU Berlin)',
  doi: '10.14279/depositonce-26718',
  url: 'https://depositonce.tu-berlin.de/items/f10c99ea-71a9-4765-8b8e-f2aeb58f46a9',
  licence: 'CC BY 4.0',
  licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
  modified_de:
    'Raumzerlegung gelesen (eigener Leser, sd-plan 1.0), Flächen über `origin` den Swiss-Dwellings-Flächen und Raumtypen zugeordnet (dominanter Ursprung nach Fläche), Wände, Öffnungen, Fassade und öffentliche Erschließung als Geschossgraph ausgewertet und zu Quantilen/Häufigkeiten über ≥ 10 Belege aus ≥ 3 Sites verdichtet. Für pattern-candidates.json zusätzlich Zugangsgraphen DE-normalisiert und mit den Regeln der App zertifiziert, Wohnungen auf Wandachsen im 125-mm-Raster guillotiniert (Slicing-Bäume) und zu parametrischen Raumgrammatiken mit Größenspannen aus Quantilen über ≥ 10 verschiedene Wohnungen aus ≥ 3 Sites verdichtet (keine Koordinaten oder Ids einzelner Pläne).',
  attribution_de:
    '3C-SD, Carlone, Albrecht, Huhnt (TU Berlin), doi:10.14279/depositonce-26718, Lizenz CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); auf Basis von Swiss Dwellings v3.0.0 (Archilyse AG, CC BY 4.0); verändert: Raumzerlegung gelesen (eigener Leser, sd-plan 1.0), Flächen über `origin` den Swiss-Dwellings-Flächen und Raumtypen zugeordnet (dominanter Ursprung nach Fläche), Wände, Öffnungen, Fassade und öffentliche Erschließung als Geschossgraph ausgewertet und zu Quantilen/Häufigkeiten über ≥ 10 Belege aus ≥ 3 Sites verdichtet. Für pattern-candidates.json zusätzlich Zugangsgraphen DE-normalisiert und mit den Regeln der App zertifiziert, Wohnungen auf Wandachsen im 125-mm-Raster guillotiniert (Slicing-Bäume) und zu parametrischen Raumgrammatiken mit Größenspannen aus Quantilen über ≥ 10 verschiedene Wohnungen aus ≥ 3 Sites verdichtet (keine Koordinaten oder Ids einzelner Pläne).',
  usedIn: ['floor-priors.json', 'pattern-candidates.json'],
};

/** Alle auslieferbaren Datenquellen (Reihenfolge = Anzeige im Dialog und in den Exportköpfen = ATTRIBUTION.txt). */
export const DATA_SOURCES: readonly DataSourceInfo[] = [SWISS_DWELLINGS_V3, THREE_C_SD];

/** Für die Exportköpfe nur die Felder von ExportDataSource (ohne UI-Zusatz). */
export function exportDataSources(): ExportDataSource[] {
  return DATA_SOURCES.map((s) => ({
    id: s.id,
    title: s.title,
    creator: s.creator,
    doi: s.doi,
    url: s.url,
    licence: s.licence,
    licenceUrl: s.licenceUrl,
    modified_de: s.modified_de,
    attribution_de: s.attribution_de,
  }));
}

export const DATA_SOURCE_NOTES_DE: readonly string[] = [
  'Die Lizenz deckt keine Rechte Dritter an den zugrunde liegenden Plänen ab. Ausgeliefert werden deshalb nur verdichtete Statistiken (Quantile, Häufigkeiten, anonymisierte Graphklassen) und daraus gebildete parametrische Raumgrammatiken, keine Pläne.',
  'Die Daten werden ohne Gewähr bereitgestellt (CC BY 4.0, Abschnitt 5).',
];

/**
 * Fixer 1 (U4): per-site CC BY attribution of the Swiss Vorbilder used by the exported variant(s). Without reference
 * units the list is empty and the export is unchanged. With them, every used site gets its own source line (rules.json
 * referenceMode.attribution_de with the site id, the actual adaptation and the internal-only/legal note), and the
 * static SD v3 / 3C-SD statements no longer claim that no single plans were used.
 */
export const REFERENCE_EXPORT_NOTE_DE =
  'Nur interner Testgenerator (Referenzmodus, Nutzerentscheidung U4): Wohnungen nach Schweizer Vorbild sind Bearbeitungen einzelner Grundrisse. Vor jeder Veröffentlichung Urheberrecht der Verfasser (§ 2 Abs. 1 Nr. 4/7, § 23 UrhG) und einschlägige Patente (FTO) prüfen.';

export function referenceSourcesOf(vs: readonly Pick<Variant, 'floor'>[]): TraceSource[] {
  const bySite = new Map<string, TraceSource>();
  for (const v of vs) {
    for (const u of v.floor.units) {
      for (const t of u.trace ?? []) {
        const src = t.source;
        if (src?.kind !== 'reference') continue;
        const key = `${src.dataset ?? ''}:${src.siteId ?? src.id}`;
        if (!bySite.has(key)) bySite.set(key, src);
      }
    }
  }
  return [...bySite.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, s]) => s);
}

/** Export sources for the given variant(s): the static sources plus one entry per used Vorbild site. */
export function exportDataSourcesFor(vs: readonly Pick<Variant, 'floor'>[]): ExportDataSource[] {
  const refs = referenceSourcesOf(vs);
  const base = exportDataSources();
  if (!refs.length) return base;
  const extra = ' Zusätzlich (Referenzmodus, nur interner Testgenerator): einzelne Wohnungen nach Vorbild adaptiert – siehe die Vorbild-Zeilen.';
  return [
    ...base.map((s) => ({ ...s, modified_de: s.modified_de + extra, attribution_de: s.attribution_de + extra })),
    ...refs.map((r) => {
      const site = r.siteId !== undefined ? String(r.siteId) : r.id;
      const how = (r.adaptation_de ?? []).slice(0, 2).join('; ');
      const modified = `verändert (gespiegelt/gedreht/gestreckt, auf 125-mm-Raster und DE-Regeln angepasst)${how ? `: ${how}` : ''}`;
      return {
        id: `REF:${site}`,
        title: `Vorbild: Swiss Dwellings v3 / 3C-SD, Site ${site}`,
        creator: r.dataset === '3CSD' ? 'Carlone, Albrecht, Huhnt (TU Berlin); Archilyse AG / Standfest et al.' : 'Archilyse AG / Standfest et al.',
        doi: r.dataset === '3CSD' ? '10.14279/depositonce-26718' : '10.5281/zenodo.7788422',
        url: r.dataset === '3CSD' ? THREE_C_SD.url : SWISS_DWELLINGS_V3.url,
        licence: 'CC BY 4.0',
        licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
        modified_de: modified,
        attribution_de: `${r.attribution_de ?? r.label_de} ${REFERENCE_EXPORT_NOTE_DE}`,
      };
    }),
  ];
}
