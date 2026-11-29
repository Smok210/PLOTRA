import type { Metadata } from 'next';
import { Abschnitt, Ausschnitt, Kapitel, Karten, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Laermregel } from '@/komponenten/seiten/Stuecke';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';
import { RAUM_BAD_SCHLAFEN, RAUM_TREPPE, RAUM_WOHNKUECHE, RAUM_ZIMMER } from '@/komponenten/seiten/bilder';
import { GESCHOSS } from '@/komponenten/neu/grundriss-daten';

export const metadata: Metadata = { title: 'Grundrisse', description: 'Grundrisse in PLOTRA: generierte, möblierte Typengrundrisse je Hausabschnitt, Rettungswege gemessen, Schlafräume zur ruhigen Seite, vorgeprüft nach Landesbauordnung.' };

const MAX_WEG = Math.max(...GESCHOSS.map((w) => w.l)).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const RAEUME = [
  { c: RAUM_WOHNKUECHE, name: 'Wohnküche', wert: '26,0 m²', alt: 'Grundrissausschnitt: Wohnküche mit 26,0 m², Küchenzeile und Esstisch' },
  { c: RAUM_BAD_SCHLAFEN, name: 'Bad und Zimmer', wert: '5,4 m² · 10,4 m²', alt: 'Grundrissausschnitt: Bad mit 5,4 m² und Zimmer mit 10,4 m², daneben die Diele' },
  { c: RAUM_TREPPE, name: 'Treppenhaus', wert: 'mit Aufzug', alt: 'Grundrissausschnitt: Treppenhaus mit Treppe und Aufzug' },
  { c: RAUM_ZIMMER, name: 'Zwei Schlafzimmer', wert: '16,0 m² · 17,3 m²', alt: 'Grundrissausschnitt: zwei Schlafzimmer mit 16,0 m² und 17,3 m², Türen zum Flur' },
];

/* Grundrisse im Stil der Startseite (29.11.2026): Live-Szenen statt App-Aufnahmen, jedes Bild sofort ganz zu sehen. */
export default function Grundrisse() {
  return (
    <>
      <Kopfband titel="Möblierte Grundrisse" grau="für jede Wohnung." satz="PLOTRA generiert je Hausabschnitt einen Typengrundriss mit Wänden, Türen, Fenstern und Möbeln und prüft ihn nach Landesbauordnung vor. Im Beispiel 100 Wohnungen, im Mittel 67 m².">
        <KopfBuehne><SzenenBild art="grundriss" label="Grundriss von Bauteil 1 im 1. Obergeschoss zeichnet sich: vier Wohnungen mit zwei und drei Zimmern, möbliert und beschriftet" /></KopfBuehne>
      </Kopfband>

      <Kapitel titel="Jedes Geschoss" grau="mit Rettungswegen geprüft."
        satz="Im 1. Obergeschoss 24 Wohnungen: eine mit einem Zimmer, elf mit zwei, zehn mit drei, zwei mit vier. Für jede misst PLOTRA den Rettungsweg bis zum Treppenraum."
        merkmale={[
          { titel: 'Rettungswege gemessen', text: `Der längste Weg im Beispiel misst ${MAX_WEG} m bei zulässigen 35 m.` },
          { titel: 'Wohnungsmix je Geschoss', text: 'Teilen Sie das Geschoss neu auf, folgen die Grundrisse.' },
          { titel: 'Landesrecht vom Standort', text: 'Geprüft nach der Bauordnung des Landes, in dem das Grundstück liegt, hier der Sächsischen.' },
        ]}>
        <SzenenBild art="geschoss" label="1. Obergeschoss der U-Form mit 24 Wohnungen nach Zimmerzahl; die Rettungswege zeichnen sich bis zu den Treppenräumen" />
      </Kapitel>

      <Karten titel="Wählen und ändern." grau="Direkt im Plan." ruhig karten={[
        { titel: 'Wohnung wählen', satz: 'Ein Klick zeigt Zimmer, Wohnfläche und jeden Raum.', bild: <SzenenBild art="wohnung" label="Wohnung 1 wird gewählt: 3 Zimmer, 75,5 m² Wohnfläche, Räume mit Flächen" /> },
        { titel: 'Per Drag & Drop ändern', satz: 'Türen, Wände und Möbel verschieben. Flächen und Bewegungsflächen rechnen mit.', bild: <SzenenBild art="editor" verzoegerung={300} label="Im Editor wird eine Tür versetzt und ein Bett verschoben; die Bewegungsflächen erscheinen" /> },
      ]} />

      <section className="s-rd" aria-labelledby="s-rd-titel">
        <div className="s-rd-innen">
          <div className="s-rd-kopf">
            <h2 className="s-rd-titel" id="s-rd-titel">Jeder Raum mit Fläche.</h2>
            <p className="s-ab-satz">Wohnküche 26,0 m², Bad 5,4 m², Schlafen 16,0 m², Treppenhaus mit Aufzug. Ausschnitte aus dem 1. Obergeschoss, Westflügel.</p>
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

      <Abschnitt titel="Schlafen auf der ruhigen Seite." satz="Landesrecht und Straßenlärm liest PLOTRA aus dem Standort, hier Sächsische Bauordnung und Lärmkarte. Schlafräume liegen zur ruhigen Seite, Wohnräume dürfen zur Straße.">
        <Laermregel />
      </Abschnitt>

      <Weiter hier="grundrisse" />
    </>
  );
}
