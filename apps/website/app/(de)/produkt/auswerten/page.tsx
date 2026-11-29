import type { Metadata } from 'next';
import { Abschnitt, Kapitel, Kopfband, KopfBuehne } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { SonneSchatten, Variantenvergleich } from '@/komponenten/seiten/Stuecke';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';
import { KENNZAHLEN } from '@/inhalt/beispiel';

export const metadata: Metadata = { title: 'Auswerten', description: 'Auswerten in PLOTRA: BGF und NUF nach DIN 277, GFZ, GRZ, Stellplätze, Abstandsflächen 0,4 H, Sonne und Schatten, Variantenvergleich.' };

/* Auswerten im Stil der Startseite (29.11.2026): das Modell nach Wohnungsgröße eingefärbt, die Zahlen als Tabelle. */
export default function Auswerten() {
  return (
    <>
      <Kopfband titel="GFZ, BGF und Stellplätze" grau="am Modell." satz={`Nach DIN 277: ${KENNZAHLEN.bgf} BGF, ${KENNZAHLEN.nuf} Nutzfläche, GFZ ${KENNZAHLEN.gfz}, GRZ ${KENNZAHLEN.grz}. Jede Änderung am Baukörper rechnet PLOTRA neu.`}>
        <KopfBuehne><SzenenBild art="wohnungen" dauer={3600} label="Die U-Form baut sich auf, die Fassaden nach Wohnungsgröße eingefärbt wie im Schritt Auswerten der App" /></KopfBuehne>
      </Kopfband>

      <Kapitel titel="Jede Zahl" grau="in einer Tabelle."
        satz="Von der BGF bis zur Nutzfläche, dazu Wohnungsmix und Stellplätze. Die Tabelle geht als XLSX an Bauherrn und Amt."
        merkmale={[
          { titel: 'Flächen nach DIN 277', text: `${KENNZAHLEN.bgf} BGF, davon ${KENNZAHLEN.nuf} Nutzfläche, ${KENNZAHLEN.nufAnteil}.` },
          { titel: 'Stellplätze nach Satzung', text: `Bedarf ${KENNZAHLEN.stellplatzBedarf} nach Dresdner Satzung, ${KENNZAHLEN.stellplaetze} in der Tiefgarage.` },
          { titel: 'Abstandsflächen', text: `Alle ${KENNZAHLEN.abstandsflaechen} Flächen eingehalten, Überschneidungen zeigt die Szene als Konflikt.` },
        ]}>
        <SzenenBild art="tabelle" label="Tabellenblatt mit Wohnungsmix, Summe, BGF, NUF, GFZ, GRZ und Stellplätzen" />
      </Kapitel>

      <SonneSchatten titel="Schatten zu jeder Stunde." satz="Im Bild der 21. Juni, 18 Uhr, mit der echten Nachbarbebauung. Dazu die direkten Sonnenstunden je Fassade." />

      <Abschnitt titel="Varianten gegen eine Referenz." satz="Zeilen gegen U-Form: 9 % weniger BGF, 9 Prozentpunkte mehr Einzimmerwohnungen. Abweichungen über 5 % sind hervorgehoben.">
        <Variantenvergleich />
      </Abschnitt>

      <Weiter hier="auswerten" />
    </>
  );
}
