import type { Metadata } from 'next';
import { Abschnitt, Ausschnitt, Feld, Fenster, Kopfband, Pruef, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Laermregel } from '@/komponenten/seiten/Stuecke';
import { RAUM_BAD_SCHLAFEN, RAUM_TREPPE, RAUM_WOHNKUECHE, RAUM_ZIMMER, TYPEN_KACHELN, TYPEN_PLAN, flaeche } from '@/komponenten/seiten/bilder';
import { WOHNUNGSMIX } from '@/inhalt/beispiel';

export const metadata: Metadata = { title: 'Grundrisse', description: 'Grundrisse in PLOTRA: Typengrundrisse je Hausabschnitt mit Wänden, Türen, Fenstern und Möbeln, Schlafräume zur ruhigen Seite, geprüft nach Landesbauordnung.' };

const RAEUME = [
  { c: RAUM_WOHNKUECHE, name: 'Wohnküche', wert: '35,2 m²', alt: 'Grundrissausschnitt: Wohnküche mit 35,2 m², Esstisch, Küchenzeile, Sofa und Balkon' },
  { c: RAUM_BAD_SCHLAFEN, name: 'Bad und Schlafen', wert: '4,3 m² · 15,2 m²', alt: 'Grundrissausschnitt: Bad mit 4,3 m² und Schlafzimmer mit 15,2 m² und Doppelbett' },
  { c: RAUM_TREPPE, name: 'Treppenhaus', wert: 'mit Aufzug', alt: 'Grundrissausschnitt: Treppenhaus mit Treppe und Aufzug' },
  { c: RAUM_ZIMMER, name: 'Zimmer und Schlafen', wert: '11,4 m² · 15,4 m²', alt: 'Grundrissausschnitt: Zimmer mit 11,4 m² und Schlafzimmer mit 15,4 m², Türen zur Diele' },
];

export default function Grundrisse() {
  return (
    <>
      <Kopfband titel="Wohnungen, Raum für Raum." satz="Je Hausabschnitt ein Typengrundriss mit Wänden, Türen, Fenstern und Möbeln, geprüft nach Sächsischer Bauordnung. Im Beispiel 108 Wohnungen, im Mittel 62 m²; Flächen und Mix rechnen bei jeder Änderung mit.">
        <Fenster
          aktiv="grundrisse"
          panel={
            <>
              <Titel>Grundrisse</Titel>
              <Werte zeilen={[['Geschoss', '3. OG'], ['Landesrecht', 'SächsBO'], ['Straßenlärm', 'aus der Lärmkarte'], ['Wohnungen', '108'], ['Mittlere Größe', '62 m²']]} />
              <div className="wb-mix" role="img" aria-label="Wohnungsmix: 22 % 1 Zimmer, 41 % 2 Zimmer, 33 % 3 Zimmer, 4 % 4 Zimmer">
                <div className="wb-mix__balken">{WOHNUNGSMIX.map(([n, , p], i) => <span key={n} style={{ flexGrow: p, ['--i' as string]: i }}></span>)}</div>
                <div className="wb-mix__namen">{WOHNUNGSMIX.map(([n, , p]) => <span key={n}>{n.replace(' Zimmer', ' Zi')} <b>{p} %</b></span>)}</div>
              </div>
              <Pruef>Rechtsprüfung bestanden</Pruef>
            </>
          }
        >
          <Ausschnitt eager k="s-as--plan" c={flaeche('grundrisse')} alt="PLOTRA im Schritt Grundrisse: Geschossgrundriss des Blockrands im 3. Obergeschoss mit Wohnungen, Treppenhäusern, Wänden, Türen und Möbeln" />
        </Fenster>
      </Kopfband>

      <section className="s-rd" aria-labelledby="s-rd-titel">
        <div className="s-rd-innen">
          <div className="s-rd-kopf">
            <h2 className="s-rd-titel" id="s-rd-titel">Jeder Raum mit Fläche.</h2>
            <p className="s-ab-satz">Wohnküche 35,2 m², Bad 4,3 m², Schlafen 15,2 m², Treppenhaus mit Aufzug: Ausschnitte aus dem Regelgeschoss des Beispiels.</p>
          </div>
          <ul className="s-rd-reihe">
            {RAEUME.map((r) => (
              <li key={r.name} style={{ flexGrow: r.c.cw / r.c.ch }}>
                <Ausschnitt k="s-as--plan" c={r.c} alt={r.alt} />
                <p><span>{r.name}</span><b>{r.wert}</b></p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <Abschnitt titel="Schlafen auf der ruhigen Seite." satz="Das Landesrecht nimmt PLOTRA aus dem Standort, hier die Sächsische Bauordnung, den Straßenlärm aus der Lärmkarte. Schlafräume kommen zur ruhigen Seite, Wohnräume dürfen zur Straße.">
        <Laermregel />
      </Abschnitt>

      <Abschnitt titel="Typengrundrisse zur Wahl." satz="Vier Vorschläge für Abschnitt 1, je 5 Wohnungen auf 292 m², aus einer Bibliothek mit 61 Typen. Ein Klick tauscht den Grundriss aus.">
        <Feld panel={<><Titel>Typengrundrisse</Titel><Ausschnitt c={TYPEN_KACHELN} alt="Panel aus PLOTRA: vier Typengrundrisse für Abschnitt 1 mit je 5 Wohnungen auf 292 m², der vierte ist gewählt" /></>}>
          <Ausschnitt k="s-as--plan" c={TYPEN_PLAN} alt="Ausschnitt des Geschossgrundrisses in PLOTRA: die Wohnungen eines Blockrandflügels mit Räumen, Türen und Treppenhaus" />
        </Feld>
      </Abschnitt>

      <Weiter hier="grundrisse" />
    </>
  );
}
