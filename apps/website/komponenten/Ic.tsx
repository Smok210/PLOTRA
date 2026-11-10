/* Piktogramme: 24er-Raster, Strich 1,6 px, runde Enden. Die vier Schritte teilen eine Grundstücksform. */

const PLOT = '<path d="M4 6.5 18 4.5l2 12.5-14 3z"/>';

const PIKTOGRAMME: Record<string, string> = {
  grundstueck: '<path d="M4 6.5 18 4.5l2 12.5-14 3z" stroke-dasharray="2.2 2.7"/><circle cx="12" cy="12" r="1.7"/>',
  baukoerper: PLOT + '<path d="M9 9h6v2.5h-3.2V16H9z"/>',
  grundrisse: PLOT + '<path d="M8.5 8.5h7v7h-7zM12 8.5V12M8.5 12h7"/>',
  auswerten: PLOT + '<path d="M9 15.5v-3M12 15.5V9M15 15.5V11"/>',
  export: '<path d="M6 3.5h8l4 4v13H6zM14 3.5v4h4M12 11v6M9.5 14.5 12 17l2.5-2.5"/>',
  buero: '<path d="M4.5 19.5v-14l14 14zM8 16v-3.2l3.2 3.2z"/>',
  entwicklung: '<path d="M4 19.5h16M6.5 19.5v-5H10M10 19.5v-9h3.5M13.5 19.5V6h4v13.5"/>',
  stadt: '<path d="M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z"/>',
  gfz: '<path d="m12 4 8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4"/>',
  we: '<path d="M7 20V4.5h10V20M4.5 20h15M14 12.5v.5"/>',
  stp: '<path d="M5 4.5h14v15H5zM10 16V8h3a2.5 2.5 0 0 1 0 5h-3"/>',
  abstand: '<path d="M4.5 4.5h15v15h-15z" stroke-dasharray="2.2 2.7"/><path d="M9 9h6v6H9z"/>',
  varianten: '<path d="M4 6.5h7v11H4zM13 6.5h7v11h-7zM6.5 14.5v-3M8.5 14.5v-5M15.5 14.5v-5M17.5 14.5v-2"/>',
  blatt: '<path d="M3.5 6h17v12h-17zM6.5 9h6v6h-6zM15 9h3M15 12h3M15 15h3"/>',
  zeile: '<path d="M3.5 9.5h17v5h-17z"/>',
  winkelform: '<path d="M4.5 5.5h15v5h-10v8h-5z"/>',
  punkthaus: '<path d="M7.5 7.5h9v9h-9z"/>',
  uform: '<path d="M4.5 5.5h15v13h-5v-8h-5v8h-5z"/>',
  flachdach: '<path d="M4.5 19.5v-11h15v11M3 8.5h18M4.5 14h15"/>',
  satteldach: '<path d="M4.5 19.5V11h15v8.5M3 11l9-6 9 6M4.5 15.5h15"/>',
  pultdach: '<path d="M4.5 19.5V11h15v8.5M3 11l18-5v5M4.5 15.5h15"/>',
  walmdach: '<path d="M4.5 19.5V11h15v8.5M3 11l5-5h8l5 5M4.5 15.5h15"/>',
  ort: '<path d="M12 21s6-5.6 6-10.5a6 6 0 0 0-12 0C6 15.4 12 21 12 21z"/><circle cx="12" cy="10.5" r="2"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M6 12h12M12 6v12"/>',
  funke: '<path d="M12 3.5c.6 4.6 3.4 7.4 8 8-4.6.6-7.4 3.4-8 8-.6-4.6-3.4-7.4-8-8 4.6-.6 7.4-3.4 8-8z"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  menue: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  zu: '<path d="m6 6 12 12M18 6 6 18"/>',
  pfeil: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  haken: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
};

/** Einmal je Seite: die Symbole, auf die <Ic> verweist. */
export function Piktogramme() {
  const symbole = Object.entries(PIKTOGRAMME)
    .map(([name, pfad]) => `<symbol id="i-${name}" viewBox="0 0 24 24">${pfad}</symbol>`)
    .join('');
  return <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: symbole }} />;
}

/** n: Name des Piktogramms, k: zusätzliche Klassen, label: macht es für Vorleseprogramme sichtbar. */
export function Ic({ n, k, label }: { n: string; k?: string; label?: string }) {
  const klasse = k ? `ic ${k}` : 'ic';
  return label ? (
    <svg className={klasse} role="img" aria-label={label}><use href={`#i-${n}`} /></svg>
  ) : (
    <svg className={klasse} aria-hidden="true"><use href={`#i-${n}`} /></svg>
  );
}
