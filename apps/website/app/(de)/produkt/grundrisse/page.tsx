import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Abschnitt, Ausschnitt, Feld, Fenster, Kopfband, Pruef, Segment, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { Laermregel, Wohnungsmix } from '@/komponenten/seiten/Stuecke';
import { TYPEN_KACHELN, TYPEN_PLAN, flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Grundrisse', description: 'Grundrisse in PLOTRA: Wohnungen mit Wänden, Türen, Fenstern und Möbeln, Typengrundrisse je Hausabschnitt, Schlafräume zur ruhigen Seite, geprüft nach Landesbauordnung.' };


export default function Grundrisse() {
  return (
    <>
      <Kopfband titel="108 Wohnungen mit Wänden, Türen und Möbeln." satz="Je Hausabschnitt ein Typengrundriss, geprüft nach SächsBO. Wände lassen sich verschieben, Flächen und Wohnungsmix rechnen mit.">
        <Fenster
          aktiv="grundrisse"
          panel={
            <>
              <Titel>Grundrisse</Titel>
              <Segment namen={['EG', '1. OG', '2. OG', '3. OG']} an={3} />
              <Werte zeilen={[['Landesrecht', 'SächsBO'], ['Straßenlärm', 'aus der Lärmkarte'], ['Wohnungen', '108'], ['Mittlere Größe', '62 m²']]} />
              <Pruef>Schlafräume zur ruhigen Seite</Pruef>
            </>
          }
        >
          <Ausschnitt eager k="s-as--plan" c={flaeche('grundrisse')} alt="PLOTRA im Schritt Grundrisse: Geschossgrundriss des Blockrands im 3. Obergeschoss mit Wohnungen, Treppenhäusern, Wänden, Türen und Möbeln" />
        </Fenster>
      </Kopfband>

      <Abschnitt titel="Schlafräume zur ruhigen Seite, Wohnräume zur Straße." satz="Landesrecht erkennt PLOTRA aus dem Standort, den Straßenlärm aus der Lärmkarte. Beides steuert, wohin die Räume kommen.">
        <Laermregel />
      </Abschnitt>

      <Abschnitt titel="Vier Typengrundrisse je Abschnitt, einer ist gewählt." satz="Für jeden Hausabschnitt schlägt PLOTRA passende Grundrisse aus seiner Bibliothek mit 61 Typen vor. Ein Klick tauscht ihn aus.">
        <Feld panel={<><Titel>Typengrundrisse</Titel><Ausschnitt c={TYPEN_KACHELN} alt="Panel aus PLOTRA: vier Typengrundrisse für Abschnitt 1 mit je 5 Wohnungen auf 292 m², der vierte ist gewählt" /></>}>
          <Ausschnitt k="s-as--plan" c={TYPEN_PLAN} alt="Ausschnitt des Geschossgrundrisses in PLOTRA: die Wohnungen eines Blockrandflügels mit Räumen, Türen und Treppenhaus" />
        </Feld>
      </Abschnitt>

      <Abschnitt titel="44 Wohnungen mit zwei Zimmern, 4 mit vier." satz="Der Mix steht neben dem Plan und zählt bei jeder Änderung mit. Im Mittel hat eine Wohnung 62 m².">
        <Wohnungsmix />
      </Abschnitt>

      <Weiter hier="grundrisse" />
      <Einladung titel="Teilen Sie Ihre Baukörper in Wohnungen." satz="Grundrisse sind ab dem Tarif Pro enthalten." />
    </>
  );
}
