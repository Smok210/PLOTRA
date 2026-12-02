import type { Metadata } from 'next';
import { Abschnitt, Kapitel, Karten, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Laermregel } from '@/komponenten/seiten/Stuecke';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';
import { RaumAusschnitte } from '@/komponenten/seiten/RaumAusschnitte';
import { GESCHOSS } from '@/komponenten/neu/grundriss-daten';

export const metadata: Metadata = { title: 'Grundrisse', description: 'Grundrisse in PLOTRA: generierte, möblierte Typengrundrisse je Hausabschnitt, Rettungswege gemessen, Schlafräume zur ruhigen Seite, vorgeprüft nach Landesbauordnung.' };

const MAX_WEG = Math.max(...GESCHOSS.map((w) => w.l)).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });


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
            <p className="s-ab-satz">Ausschnitte aus Bauteil 1 im 1. Obergeschoss, alle im gleichen Maßstab: Wohnküche, Bad und Zimmer, Treppenhaus mit Aufzug, zwei Schlafzimmer.</p>
          </div>
          <RaumAusschnitte />
        </div>
      </section>

      <Abschnitt titel="Schlafen auf der ruhigen Seite." satz="Landesrecht und Straßenlärm liest PLOTRA aus dem Standort, hier Sächsische Bauordnung und Lärmkarte. Schlafräume liegen zur ruhigen Seite, Wohnräume dürfen zur Straße.">
        <Laermregel />
      </Abschnitt>

      <Weiter hier="grundrisse" />
    </>
  );
}
