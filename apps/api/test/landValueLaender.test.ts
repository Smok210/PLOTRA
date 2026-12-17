// Bodenrichtwerte der Länder NI, HB, HH, HE, BB, TH, MV, ST (Dok. 128 §C1): Antwortformate nach echten Abfragen vom 17.12.2026.
import { describe, expect, it } from 'vitest';
import { parseGml, parsePlain } from '../src/lib/site/featureInfo.js';
import { landValueFromAdv, landValueFromHh, landValueFromMv, landValueFromTh, landValueRegions, landValuesAt, parseThPlain } from '../src/lib/site/landValue.js';

const NI_GML = `<gmlx:FeatureCollection xmlns:boris="x" xmlns:gmlx="http://www.opengis.net/gml"><gmlx:featureMember><boris:BR_BodenrichtwertZonal>
<boris:bodenrichtwertNummer>04305004</boris:bodenrichtwertNummer><boris:bodenrichtwert>4800.0</boris:bodenrichtwert><boris:stichtag>2026-01-01</boris:stichtag>
<boris:entwicklungszustand>B</boris:entwicklungszustand><boris:beitragsAbgabenrechtlicherZustand>1</boris:beitragsAbgabenrechtlicherZustand>
<boris:art>MK</boris:art><boris:bodenrichtwertzoneName>Schmiedestr.</boris:bodenrichtwertzoneName></boris:BR_BodenrichtwertZonal></gmlx:featureMember></gmlx:FeatureCollection>`;

const BB_GML = `<gml:FeatureCollection xmlns:br="x" xmlns:gml="http://www.opengis.net/gml/3.2"><gml:featureMember><br:BR_Bodenrichtwert>
<br:beitragsrechtlicherZustand>1000</br:beitragsrechtlicherZustand><br:bodenrichtwert>1000.0</br:bodenrichtwert><br:bodenrichtwertNummer>00401003</br:bodenrichtwertNummer>
<br:bodenrichtwertzoneName>Potsdam, Holländisches Viertel</br:bodenrichtwertzoneName><br:entwicklungszustand>1000</br:entwicklungszustand>
<br:geschossflaechenzahl>1.6</br:geschossflaechenzahl><br:stichtag>2026-01-01</br:stichtag></br:BR_Bodenrichtwert></gml:featureMember>
<gml:featureMember><br:BR_Bodenrichtwert><br:bodenrichtwert>0.4</br:bodenrichtwert><br:entwicklungszustand>4000</br:entwicklungszustand><br:stichtag>2026-01-01</br:stichtag></br:BR_Bodenrichtwert></gml:featureMember></gml:FeatureCollection>`;

describe('Bodenrichtwerte weiterer Länder', () => {
  it('AdV-GML: BORIS 2.0 (Buchstaben) und BRM 3.0 (Zahlen) in ein Format', () => {
    const ni = landValueFromAdv(parseGml(NI_GML)![0]!)!;
    expect(ni).toMatchObject({ value: 4800, year: 2026, stand: '01.01.2026', use: 'MK – Kerngebiet', development: 'Baureifes Land', contribution: 'beitragsfrei', zone: '04305004 (Schmiedestr.)' });
    const [bb, forst] = parseGml(BB_GML)!.map((f) => landValueFromAdv(f));
    expect(bb).toMatchObject({ value: 1000, wgfz: '1,6', development: 'Baureifes Land', contribution: 'beitragsfrei' });
    expect(forst).toMatchObject({ value: 0.4, development: 'Fläche der Land- oder Forstwirtschaft' });
  });

  it('Thüringen: eigenes text/plain mit $#$-Trennern', () => {
    const text = '<xml version="1.0">\n_featuremember_$#$BODENRICHTWERT=2700$#$BODENRICHTWERTNUMMER=182278$#$STICHTAG=2026-01-01$#$ENTWICKLUNGSZUSTAND=Baureifes Land (B)$#$BEITRAGSRECHTLICHERZUSTAND=beitragsfrei (frei)$#$NUTZUNG_ART=besonderes Wohngebiet (WB)$#$BODENRICHTWERTZONENAME=Fischmarkt$#$GUTACHTERAUSSCHUSSBEZEICHNUNG=Gutachterausschuss Erfurt\n';
    const th = landValueFromTh(parseThPlain(text)![0]!)!;
    expect(th).toMatchObject({ value: 2700, stand: '01.01.2026', development: 'Baureifes Land', contribution: 'beitragsfrei', zone: '182278 (Fischmarkt)', committee: 'Gutachterausschuss Erfurt' });
    expect(parseThPlain('<xml version="1.0">\n\n')).toEqual([]);
    expect(parseThPlain('<html>Wartung</html>')).toBeNull();
  });

  it('Mecklenburg-Vorpommern: MapServer mit Kurzfeldern', () => {
    const plain = "GetFeatureInfo results:\n\nLayer 'gemischte_bauflaeche'\n  Feature 46010: \n    brwkon = '1450'\n    stag = '01.01.2026'\n    class = 'gemischte Bauflächen '\n    otn = 'Stadtmitte'\n    ewzkuerzel = 'B'\n    anukuerzel = 'MK'\n    bazkuerzel = 'frei'\n    wgfkon = 'WGF4,3'\n";
    expect(landValueFromMv(parsePlain(plain)![0]!)).toMatchObject({ value: 1450, year: 2026, use: 'gemischte Bauflächen, MK – Kerngebiet', development: 'Baureifes Land', wgfz: '4,3', contribution: 'beitragsfrei', zone: 'Stadtmitte' });
  });

  it('Hamburg: Euro mit Dezimalpunkt, Gruppe und Jahrgang', () => {
    const hh = landValueFromHh({ layer: '', properties: { jahrgang: '2026', richtwertnummer: '01258224', richtwert_euro: '10184.64', nutzung: 'M', nutzung_ergaenzung: 'MFH', nutzung_kombiniert: 'MFH Mehrfamilienhäuser', geschossfl_zahl: '6.00', entwicklungszustand: 'B Baureifes Land', beitragszustand: 'erschließungsbeitrags-/kostenerstattungsbeitragsfrei und abgabenfrei' } })!;
    expect(hh).toMatchObject({ value: 10185, year: 2026, group: 'MFH', wgfz: '6', development: 'Baureifes Land', contribution: 'beitragsfrei' });
  });

  it('Land am Punkt entscheidet; ohne offenen Dienst der Link aufs Portal', async () => {
    expect(landValueRegions([9.735, 52.375])).toEqual(['NI']);
    expect(landValueRegions([8.8075, 53.079])[0]).toBe('HB');
    expect(landValueRegions([11.03, 50.978])).toEqual(['TH']);
    const deps = { fetch: async () => { throw new Error('kein Netz'); }, timeoutMs: 10 };
    for (const [at, id] of [[[11.576, 48.137], 'boris-by'], [[9.437, 54.79], 'boris-sh'], [[9.18, 48.78], 'boris-bw'], [[6.99, 49.23], 'boris-sl']] as const) {
      const r = await landValuesAt(deps, [at[0], at[1]]);
      expect(r).toMatchObject({ unavailable: true, series: [], source: { id } });
      expect(r.portal?.url).toMatch(/^https:\/\//);
      expect(r.viewUrl).toMatch(/bodenrichtwerte-boris\.de/);
    }
    // Rheinland-Pfalz kommt über BORIS-D (Dienst nicht erreichbar → Fehler, kein Portal-Ersatz)
    await expect(landValuesAt(deps, [8.27, 49.999])).rejects.toThrow(/BORIS-D/);
    await expect(landValuesAt(deps, [9.735, 52.375])).rejects.toThrow(/Niedersachsen nicht erreichbar/);
  });
});

describe('GML mit Punkten im Namensraum (Hamburg deegree, de.hh.up:)', () => {
  it('liest die Felder', async () => {
    const { parseGml: pg } = await import('../src/lib/site/featureInfo.js');
    const xml = `<FeatureCollection xmlns="http://www.opengis.net/wfs" xmlns:gml="http://www.opengis.net/gml"><gml:featureMember><de.hh.up:ueberschwemmungsgebiete xmlns:de.hh.up="x" fid="1"><de.hh.up:name>ÜSG Alster</de.hh.up:name><de.hh.up:status>festgesetzt</de.hh.up:status></de.hh.up:ueberschwemmungsgebiete></gml:featureMember></FeatureCollection>`;
    expect(pg(xml)).toEqual([{ layer: '', properties: { name: 'ÜSG Alster', status: 'festgesetzt' } }]);
  });
});
