import { Boegen } from '@/komponenten/Boegen';
import { Assistentchat } from '@/komponenten/Assistentchat';
import { Einladung } from '@/komponenten/Einladung';
import { Ic } from '@/komponenten/Ic';
import { Einstieg } from '@/komponenten/Einstieg';
import { Grundrisse } from '@/komponenten/start/Grundrisse';
import { Baurecht } from '@/komponenten/start/Baurecht';
import { Varianten } from '@/komponenten/start/Varianten';
import { LOESUNGSSEITEN } from '@/inhalt/loesungen';

/*
 * Startseite (Neugestaltung 17.11.2026, „klassisch SaaS, starkes UI“): nach dem Einstieg tragen Grundriss und Baurecht
 * die Seite, dann Varianten, Assistent, Blätter, für wen, Abschluss. Rhythmus: weiß, Salbei, weiß, dunkle Bühne, weiß, Salbei.
 */

const FORMATE: [string, string][] = [['PDF', '4 Blätter je Variante'], ['DXF', 'Baukörper und Lageplan'], ['3DM', 'für Rhino'], ['XLSX', 'Kennzahlen und Flächen']];

export default function Startseite() {
  return (
    <div className="start start--neu">

      <Einstieg />

      <Grundrisse />

      <Baurecht />

      <Varianten />

      <section className="st st--buehne" aria-labelledby="st-assistent">
        <div className="as">
          <div className="as-text">
            <h2 className="st-titel" id="st-assistent">Fragen Sie das Projekt.</h2>
            <p className="st-satz">Der Assistent liest Varianten, Kennzahlen und Prüfungen aus dem Modell und antwortet mit Zahlen. Im Modus „Nur lesen“ ändert er nichts.</p>
          </div>
          <Assistentchat />
        </div>
      </section>

      <section className="st st--weiss" aria-labelledby="st-blaetter">
        <div className="st-kopf">
          <h2 className="st-titel" id="st-blaetter">Vier Blätter je Variante, fertig zum Erstgespräch.</h2>
          <div className="st-rechts">
            <p className="st-satz">Lageplan, Flächen und Wohnungen, Visualisierung, Grundriss: aus der Geometrie der Variante berechnet, ohne Nacharbeit im Layout.</p>
            <a className="st-link" href="/produkt/export/">Export ansehen <Ic n="pfeil" k="ic--klein" /></a>
          </div>
        </div>
        <div className="bl">
          <Boegen />
          <ul className="bl-formate" aria-label="Exportformate">
            {FORMATE.map(([f, z]) => <li key={f}><b>{f}</b><span>{z}</span></li>)}
          </ul>
        </div>
      </section>

      <section className="st st--salbei st--kurz" aria-labelledby="st-fuerwen">
        <div className="fw">
          <h2 className="st-titel" id="st-fuerwen">Zuerst für Architekturbüros.</h2>
          <ul className="fw-liste">
            {LOESUNGSSEITEN.map((l) => (
              <li key={l.slug}>
                <a href={`/loesungen/${l.slug}/`}>
                  <span className="fw-name">{l.titel.replace(/^Für /, '')}</span>
                  <span className="fw-satz">{l.satz}</span>
                  <Ic n="pfeil" k="fw-pfeil" />
                </a>
              </li>
            ))}
            <li className="fw-preise">
              <a href="/preise/">
                <span className="fw-name">Preise</span>
                <span className="fw-satz">Free mit einem Projekt für 0 €, Grundrisse ab Pro mit 99 € im Monat.</span>
                <Ic n="pfeil" k="fw-pfeil" />
              </a>
            </li>
          </ul>
        </div>
      </section>

      <Einladung titel="Laden Sie Ihr Grundstück. Das erste Projekt ist kostenlos." />
    </div>
  );
}
