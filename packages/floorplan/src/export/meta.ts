/**
 * Data-source attribution in export files (design/datensaetze-integration.md §2.5, AP-12): `meta.dataSources` in
 * the JSON export, comment lines at the top of CSV ('# …') and DXF (group 999). The caller (UI) passes the sources
 * via ExportContext.dataSources; without them every export is byte-identical to before.
 */

/** One shipped data source with its mandatory CC BY 4.0 attribution (research/derived/ATTRIBUTION.txt). */
export interface ExportDataSource {
  id: string;
  title: string;
  creator: string;
  doi: string;
  url: string;
  licence: string;
  licenceUrl: string;
  /** "verändert: …" (CC BY 4.0 §3(a)(1)(B)) */
  modified_de: string;
  /** short form for file headers: creator, title, DOI, licence, modification */
  attribution_de: string;
}

/** Header comment text per source (one line each, without the comment marker). */
export function dataSourceLines(sources: readonly ExportDataSource[] | undefined): string[] {
  return (sources ?? []).map((s) => `Datenquelle: ${s.attribution_de}`);
}

/** Splits a comment into chunks of at most `max` characters at spaces (DXF strings are limited to 255). */
export function wrapComment(text: string, max = 240): string[] {
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (next.length <= max) {
      cur = next;
      continue;
    }
    if (cur) out.push(cur);
    cur = word;
    while (cur.length > max) {
      out.push(cur.slice(0, max));
      cur = cur.slice(max);
    }
  }
  if (cur) out.push(cur);
  return out;
}
