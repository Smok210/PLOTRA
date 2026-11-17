import { Boegen, Vergleichsstreifen } from '@/komponenten/Boegen';
import { Assistentchat } from '@/komponenten/Assistentchat';
import { Einladung } from '@/komponenten/Einladung';
import { Ic } from '@/komponenten/Ic';
import { Szene } from '@/komponenten/Szene';

/* Startseite nach Entwurf H „Szene in vier Schritten“ (17.11.2026): eine ruhige Szene aus der App im Einstieg, die vier Schritte schalten ihre Zustände. */

export default function Startseite() {
  return (
    <div className="start">

      <Szene />

      <section className="start-abschnitt">
        <div className="rahmen start-geteilt start-geteilt--bild">
          {/* Rahmen mit vier Grenzpunkten: so zeigt das Designsystem etwas Ausgewähltes */}
          <div className="eckrahmen">
            <img className="start-bild" src="/img/start/grundriss.jpg" width={1040} height={790} loading="lazy" alt="PLOTRA: Grundriss eines Blockrands mit Wänden, Türen, Fenstern, Möbeln, Treppenhäusern und Raumflächen" />
            <i aria-hidden="true"></i><i aria-hidden="true"></i><i aria-hidden="true"></i><i aria-hidden="true"></i>
          </div>
          <div className="start-text">
            <h2 className="titel">108 Wohnungen. Jede Wand lässt sich verschieben.</h2>
            <ul className="punkte">
              <li>Flächen und Wohnungsmix rechnen sofort mit</li>
              <li>Geprüft nach Landesbauordnung</li>
              <li>Geprüft nach Förderrichtlinien</li>
            </ul>
            <a className="textlink" href="/produkt/grundrisse/">Grundrisse ansehen <Ic n="pfeil" k="ic--klein" /></a>
          </div>
        </div>
      </section>

      <section className="assistentband">
        {/* Netz aus Knoten und Kanten: nur an dieser Stelle der Website, die Masche ist ein Grundstück */}
        <svg className="assistentband__netz" viewBox="0 0 620 200" aria-hidden="true">
          <path d="M300 90L420 50L520 110L470 170L340 160Z" fill="#9C8AD0" fillOpacity="0.18" />
          <path d="M-10 140L90 90L190 130L300 90L420 50L520 110L600 80M90 90L130 170L190 130M190 130L340 160L300 90M340 160L470 170L520 110" fill="none" stroke="#9C8AD0" strokeWidth="2.5" />
          <g fill="#16332F" stroke="#FFFFFF" strokeWidth="3.5">
            <circle cx="90" cy="90" r="7" /><circle cx="130" cy="170" r="7" /><circle cx="190" cy="130" r="7" /><circle cx="420" cy="50" r="7" />
            <circle cx="520" cy="110" r="7" /><circle cx="470" cy="170" r="7" /><circle cx="340" cy="160" r="7" /><circle cx="600" cy="80" r="7" />
          </g>
          <circle cx="300" cy="90" r="10" fill="#9C8AD0" />
        </svg>
        <div className="rahmen start-geteilt start-geteilt--chat">
          <div className="start-text">
            <h2 className="assistentband__titel">Fragen Sie das Projekt.</h2>
            <p className="assistentband__satz">Der KI-Assistent rechnet am Modell nach und antwortet mit Zahlen. Ändern darf er nur, was Sie freigeben.</p>
          </div>
          <Assistentchat />
        </div>
      </section>

      <section className="start-abschnitt start-abschnitt--blaetter">
        <div className="rahmen">
          <div className="blaetter__kopf">
            <h2 className="titel">Vier Blätter je Variante</h2>
          </div>
          <Boegen />
          <Vergleichsstreifen />
          <a className="textlink" href="/produkt/export/">Export ansehen <Ic n="pfeil" k="ic--klein" /></a>
        </div>
      </section>

      <Einladung titel="Probieren Sie es an Ihrem Grundstück aus." satz="Kostenlos und im Browser." />
    </div>
  );
}
