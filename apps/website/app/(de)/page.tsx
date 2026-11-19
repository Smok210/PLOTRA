import { Boegen } from '@/komponenten/Boegen';
import { Assistentchat } from '@/komponenten/Assistentchat';
import { Ic } from '@/komponenten/Ic';
import { Netz } from '@/komponenten/Netz';
import { Einstieg } from '@/komponenten/Einstieg';
import { Grundrisse } from '@/komponenten/start/Grundrisse';
import { Baurecht } from '@/komponenten/start/Baurecht';
import { Varianten } from '@/komponenten/start/Varianten';

/*
 * Startseite (Neugestaltung 17.11.2026, „klassisch SaaS, starkes UI“): nach dem Einstieg tragen Grundriss und Baurecht
 * die Seite, dann Varianten, Assistent, Blätter; der Fuß trägt den Abschluss mit dem Adressfeld.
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
            <Netz k="as-netz" />
          </div>
          <Assistentchat />
        </div>
      </section>

      <section className="st st--weiss bl" aria-labelledby="st-blaetter">
        <h2 className="st-titel bl-titel" id="st-blaetter">Fertig fürs Erstgespräch.</h2>
        {/* Seitenreihe: natives Querscrollen mit Einrasten, kein Scroll-Kapern */}
        <div className="bl-reihe" tabIndex={0} role="region" aria-label="Die vier Blätter der Variante 1, quer scrollbar">
          <Boegen />
        </div>
        <div className="bl-fuss">
          <p className="st-satz">Vier Blätter je Variante – Lageplan, Flächen und Wohnungen, Visualisierung, Grundriss –, aus der Geometrie berechnet, ohne Nacharbeit im Layout. <a className="st-link" href="/produkt/export/">Export ansehen <Ic n="pfeil" k="ic--klein" /></a></p>
          <ul className="bl-formate" aria-label="Exportformate">
            {FORMATE.map(([f, z]) => <li key={f}><b>{f}</b><span>{z}</span></li>)}
          </ul>
        </div>
      </section>

    </div>
  );
}
