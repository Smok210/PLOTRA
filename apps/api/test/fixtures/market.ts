// Echte Antworten des Zensusatlas-WMS (Dresden-Neustadt, 13.7358/51.0638), abgefragt 19.11.2026 – für market.test.ts und suitability.test.ts
import type { SiteDeps } from '../../src/lib/site/types.js';

export const ZENSUS_MARKET_100M = [
  '@Durchschnittliche_Nettokaltmiete_100mdurchschnMieteQM;DurchschnMieteQM_ZW_MWKS;OBJECTID_1;6,36;Null;1469368;',
  '@Leerstandsquote_100mLeerstQuote;LeerstQuote_ZW_VZKS;OBJECTID_1;0;Null;1469368;',
  '@Marktaktive_Leerstandsquote_100mMALeerstQoute;MALeerstQoute_ZW_VZKS;OBJECTID_1;0;Null;1469368;',
  '@Eigentuemerquote_100mEigentuemerquote;Eigentuemerquote_ZW_VZKS;OBJECTID_1;0;Null;1469368;',
  '@Wohnfläche_je_Wohnung_100mDurchschnFlaechejeWohn;DurchschnFlaechejeWohn_ZW_MWKS;OBJECTID_1;73,2;Null;1469368;',
].join('\n');
export const ZENSUS_MARKET_1KM = [
  '@Durchschnittliche_Nettokaltmiete_1kmDurchschnMieteQM;DurchschnMieteQM_ZW_MWKS;OBJECTID_1;10,66;Null;111778;',
  '@Leerstandsquote_1kmLeerstQuote;LeerstQuote_ZW_VZKS;OBJECTID_1;10,91;Null;111778;',
  '@Marktaktive_Leerstandsquote_1kmMALeerstQoute;MALeerstQoute_ZW_VZKS;OBJECTID_1;6,1;Null;111778;',
  '@Eigentuemerquote_1kmEigentuemerquote;Eigentuemerquote_ZW_VZKS;OBJECTID_1;8,52;Null;111778;',
  '@Wohnfläche_je_Wohnung_1kmDurchschnFlaechejeWohn;DurchschnFlaechejeWohn_ZW_MWKS;OBJECTID_1;54,2;Null;111778;',
].join('\n');
/** 10-km-Ebene: OBJECTID steht hier zuerst */
export const ZENSUS_MARKET_10KM = [
  '@Durchschnittliche_Nettokaltmiete_10kmOBJECTID;DurchschnMieteQM;DurchschnMieteQM_ZW_MWKS;1925;7,2;Null;',
  '@Leerstandsquote_10kmOBJECTID;LeerstQuote;LeerstQuote_ZW_VZKS;1925;3,83;Null;',
  '@Marktaktive_Leerstandsquote_10kmOBJECTID;MALeerstQoute;MALeerstQoute_ZW_VZKS;1925;2,4;Null;',
  '@Eigentuemerquote_10kmOBJECTID;Eigentuemerquote;Eigentuemerquote_ZW_VZKS;1925;12,21;Null;',
  '@Wohnfläche_je_Wohnung_10kmOBJECTID;DurchschnFlaechejeWohn;DurchschnFlaechejeWohn_ZW_MWKS;1925;70,5;Null;',
].join('\n');

/** Ersatzdienst: Antwort je Zellgröße (aus den Layernamen der Anfrage) */
export const fakeMarketFetch: SiteDeps['fetch'] = async (url) => {
  const text = /_10km/.test(url) ? ZENSUS_MARKET_10KM : /_1km/.test(url) ? ZENSUS_MARKET_1KM : /_100m/.test(url) ? ZENSUS_MARKET_100M : '';
  return { ok: !!text, status: text ? 200 : 404, text: async () => text };
};
