import { APP_URL } from '@/inhalt/seiten';
import { Werkbank } from './Werkbank';

/* Einstieg der Startseite: dunkelgrüne Bühne, Hauptzeile und Adressfeld, darunter das App-Fenster als Hauptdarsteller. */
export function Einstieg() {
  return (
    <section className="ein">
      <div className="ein-kopf">
        <h1 className="ein-titel">Sehen, was ein Grundstück kann.</h1>
        <div className="ein-rechts">
          <p className="ein-satz">Von der Adresse bis zum möblierten Grundriss, geprüft nach Landesbauordnung. Im Browser.</p>
          {/* Die Adresse geht als ?adresse= an „Neues Projekt“ der App. */}
          <form className="ein-form" action={`${APP_URL}project/new`} method="get">
            <label className="nur-vorlesen" htmlFor="adresse">Adresse oder Flurstück Ihres Grundstücks</label>
            <input id="adresse" name="adresse" type="text" placeholder="Leipziger Straße 1, Dresden" autoComplete="street-address" />
            <button type="submit">Grundstück laden</button>
          </form>
        </div>
      </div>
      <div className="ein-buehne">
        <Werkbank />
      </div>
    </section>
  );
}
