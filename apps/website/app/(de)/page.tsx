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
          <img className="start-bild" src="/img/start/grundriss.jpg" width={1040} height={790} loading="lazy" alt="PLOTRA: Grundriss eines Blockrands mit Wänden, Türen, Fenstern, Möbeln, Treppenhäusern und Raumflächen" />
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
