import type { Metadata } from 'next';
import { Einladung } from '@/komponenten/Einladung';
import { Abschnitt, Aktion, Ausschnitt, Feld, Fenster, Kopfband, Pruef, Segment, Titel, Werte } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { BLOCK_GENERATOR, flaeche } from '@/komponenten/seiten/bilder';

export const metadata: Metadata = { title: 'Baukörper', description: 'Baukörper in PLOTRA: Ziel-GFZ vorgeben, Blockrand, Zeilen oder Punkthaus generieren, Abstandsflächen gleich mitgerechnet, Varianten nebeneinander.' };

/* Varianten des Beispielprojekts (PRODUCT.md, inhalt/beispiel.ts) */
const VARIANTEN = [
  { name: 'Variante 1', form: 'Blockrand', werte: [['Geschosse', '5'], ['GFZ', '3,08'], ['BGF', '10.965 m²'], ['Wohnungen', '108']] as [string, string][], gewaehlt: true },
  { name: 'Variante 2', form: 'Zeilen', werte: [['Geschosse', '6'], ['GFZ', '2,50'], ['BGF', '8.897 m²'], ['Wohnungen', '90']] as [string, string][] },
];

/* Grundriss der Bauform als kleines Piktogramm wie in der Variantenliste der App */
function Form({ zeilen }: { zeilen?: boolean }) {
  return (
    <svg className="s-vl-form" viewBox="0 0 80 64" aria-hidden="true">
      <path d="M8 10 70 4l4 50-62 6z" fill="#F3F5F4" stroke="#9DB8B0" strokeDasharray="3 3" />
      {zeilen
        ? <path d="M18 14h14v38H18zM40 12h14v38H40z" fill="#E6E0F4" stroke="#16332F" strokeWidth="1.6" />
        : <path d="M16 13 64 9l3 40-48 4zM28 22l2 22 25-2-2-22z" fill="#E6E0F4" fillRule="evenodd" stroke="#16332F" strokeWidth="1.6" />}
    </svg>
  );
}

export default function Baukoerper() {
  return (
    <>
      <Kopfband titel="Ziel-GFZ 3,0 vorgegeben, 3,08 erreicht." satz="Der Generator setzt Baukörper samt Abstandsflächen auf das Grundstück. Danach sind es normale Baukörper: verschieben, aufstocken, neu zeichnen.">
        <Fenster
          aktiv="baukoerper"
          panel={
            <>
              <Titel>Generator</Titel>
              <Segment namen={['Blockrand', 'Zeilen', 'Punkthaus']} an={0} />
              <Werte zeilen={[['Ziel-GFZ', '3,0'], ['Erreicht', '3,08'], ['Geschosse', '5'], ['BGF', '10.965 m²'], ['Abstandsflächen', '0,4 H, mind. 3 m']]} />
              <Aktion>Generieren</Aktion>
            </>
          }
        >
          <Ausschnitt eager c={flaeche('generator')} alt="PLOTRA im Schritt Baukörper: der generierte Blockrand mit fünf Geschossen auf dem Grundstück in Dresden, ringsum die Nachbarbebauung" />
        </Fenster>
      </Kopfband>

      <Abschnitt titel="Abstandsflächen rechnet der Generator gleich mit." satz="0,4 H, mindestens 3 m, nach SächsBO. Was er setzt, hält die Abstände schon ein, bevor Sie auswerten.">
        <Feld
          panel={
            <>
              <Titel>Variante 1, Blockrand</Titel>
              <Werte zeilen={[['Geschosse', '5'], ['GRZ', '0,62'], ['Abstandsflächen', '24'], ['Konfliktfläche', '0 m²']]} />
              <Pruef>Abstände eingehalten</Pruef>
            </>
          }
        >
          <Ausschnitt c={BLOCK_GENERATOR} alt="Ausschnitt aus PLOTRA: der generierte Blockrand mit Innenhof, violett umrandet die Abstandsfläche auf dem Grundstück" />
        </Feld>
      </Abschnitt>

      <Abschnitt titel="Blockrand: 108 Wohnungen. Zeilen: 90." satz="Dasselbe Grundstück, zweite Bauform. Jede Variante behält ihre Baukörper und Zahlen, Auswerten stellt sie nebeneinander.">
        <ul className="s-vl">
          {VARIANTEN.map((v) => (
            <li key={v.name} className={v.gewaehlt ? 's-vl-eintrag s-vl-eintrag--an' : 's-vl-eintrag'}>
              {v.gewaehlt ? <><i className="s-griff" aria-hidden="true"></i><i className="s-griff" aria-hidden="true"></i><i className="s-griff" aria-hidden="true"></i><i className="s-griff" aria-hidden="true"></i></> : null}
              <Form zeilen={!v.gewaehlt} />
              <div>
                <p className="s-vl-name">{v.name}<span>{v.form}</span></p>
                <dl>{v.werte.map(([n, w]) => <div key={n}><dt>{n}</dt><dd>{w}</dd></div>)}</dl>
              </div>
            </li>
          ))}
        </ul>
      </Abschnitt>

      <Weiter hier="baukoerper" />
      <Einladung titel="Setzen Sie die ersten Baukörper auf Ihr Grundstück." satz="Im Beispiel: Ziel-GFZ 3,0, erreicht 3,08." />
    </>
  );
}
