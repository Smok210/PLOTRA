import type { Metadata } from 'next';
import { Abschnitt, Ausschnitt, Feld, Fenster, Kopfband, Pruef, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Laermregel } from '@/komponenten/seiten/Stuecke';
import { RAUM_BAD_SCHLAFEN, RAUM_TREPPE, RAUM_WOHNKUECHE, RAUM_ZIMMER, TYPEN_KACHELN, TYPEN_PLAN, flaeche } from '@/komponenten/seiten/bilder';
import { WOHNUNGSMIX } from '@/inhalt/beispiel';

export const metadata: Metadata = { title: 'Grundrisse', description: 'Grundrisse in PLOTRA: Typengrundrisse je Hausabschnitt mit Wänden, Türen, Fenstern und Möbeln, Schlafräume zur ruhigen Seite, geprüft nach SächsBO, BayBO oder MBO.' };

const RAEUME = [
  { c: RAUM_WOHNKUECHE, name: 'Wohnküche', wert: '26,0 m²', alt: 'Grundrissausschnitt: Wohnküche mit 26,0 m², Küchenzeile und Esstisch' },
  { c: RAUM_BAD_SCHLAFEN, name: 'Bad und Zimmer', wert: '5,4 m² · 10,4 m²', alt: 'Grundrissausschnitt: Bad mit 5,4 m² und Zimmer mit 10,4 m², daneben die Diele' },
  { c: RAUM_TREPPE, name: 'Treppenhaus', wert: 'mit Aufzug', alt: 'Grundrissausschnitt: Treppenhaus mit Treppe und Aufzug' },
  { c: RAUM_ZIMMER, name: 'Zwei Schlafzimmer', wert: '16,0 m² · 17,3 m²', alt: 'Grundrissausschnitt: zwei Schlafzimmer mit 16,0 m² und 17,3 m², Türen zum Flur' },
];

export default function Grundrisse() {
  return (
    <>
      <Kopfband titel="Wohnungen, Raum für Raum." satz="Je Hausabschnitt ein Typengrundriss mit Wänden, Türen, Fenstern und Möbeln, geprüft nach Sächsischer Bauordnung. Im Beispiel 100 Wohnungen, im Mittel 67 m²; Flächen und Mix rechnen bei jeder Änderung mit.">
        <Fenster
          aktiv="grundrisse"
          panel={
            <>
              <Titel>Grundrisse</Titel>
              <Werte zeilen={[['Geschoss', '1. OG, 24 Wohnungen'], ['Landesrecht', 'SächsBO'], ['Straßenlärm', 'aus der Lärmkarte'], ['Wohnungen', '100'], ['Mittlere Größe', '67 m²']]} />
              <div className="wb-mix" role="img" aria-label="Wohnungsmix: 22 % 1 Zimmer, 41 % 2 Zimmer, 33 % 3 Zimmer, 4 % 4 Zimmer">
                <div className="wb-mix__balken">{WOHNUNGSMIX.map(([n, , p], i) => <span key={n} style={{ flexGrow: p, ['--i' as string]: i }}></span>)}</div>
                <div className="wb-mix__namen">{WOHNUNGSMIX.map(([n, , p]) => <span key={n}>{n.replace(' Zimmer', ' Zi')} <b>{p} %</b></span>)}</div>
              </div>
              <Pruef>Rechtsprüfung bestanden</Pruef>
            </>
          }
        >
          <Ausschnitt eager k="s-as--plan" c={flaeche('grundrisse')} alt="PLOTRA im Schritt Grundrisse: das 1. Obergeschoss der U-Form mit 24 Wohnungen, eingefärbt nach Zimmerzahl, links die Wohnungsteilung" />
        </Fenster>
      </Kopfband>

      <section className="s-rd" aria-labelledby="s-rd-titel">
        <div className="s-rd-innen">
          <div className="s-rd-kopf">
            <h2 className="s-rd-titel" id="s-rd-titel">Jeder Raum mit Fläche.</h2>
            <p className="s-ab-satz">Wohnküche 26,0 m², Bad 5,4 m², Schlafen 16,0 m², Treppenhaus mit Aufzug: Ausschnitte aus dem 1. Obergeschoss des Westflügels.</p>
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

      <Abschnitt titel="Jedes Geschoss aufgeteilt." satz="Das 1. Obergeschoss trägt 24 Wohnungen: eine mit einem Zimmer, elf mit zwei, zehn mit drei, zwei mit vier. Neu aufteilen tauscht die Teilung, die Grundrisse folgen.">
        <Feld panel={<><Titel>Wohnungsteilung</Titel><Ausschnitt c={TYPEN_KACHELN} alt="Panel aus PLOTRA: Wohnungsteilung im 1. Obergeschoss, 24 Wohnungen auf 1.588 m², nach Zimmerzahl" /></>}>
          <Ausschnitt k="s-as--plan" c={TYPEN_PLAN} alt="Geschoss der U-Form in PLOTRA: Wohnungsumrisse nach Zimmerzahl eingefärbt, Treppenhäuser grau" />
        </Feld>
      </Abschnitt>

      <Weiter hier="grundrisse" />
    </>
  );
}
