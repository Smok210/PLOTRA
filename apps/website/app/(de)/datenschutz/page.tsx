import type { Metadata } from 'next';
import { Rechtstext } from '@/komponenten/Rechtstext';
import { ANBIETER, STAND_RECHTSTEXTE } from '@/inhalt/recht';

export const metadata: Metadata = { title: 'Datenschutz' };

export default function Seite() {
  const a = ANBIETER;
  return (
    <Rechtstext titel="Datenschutz" stand={STAND_RECHTSTEXTE}>
      <p>
        Diese Erklärung gilt für die Website plotra.ai. Für die Anwendung unter app.plotra.ai gilt eine eigene
        Datenschutzerklärung, die dort abrufbar ist.
      </p>

      <h2>1. Verantwortlicher</h2>
      <p>
        {a.name}, {a.strasse}, {a.ort}, {a.land}
        <br />
        E-Mail: {a.email ? <a href={`mailto:${a.email}`}>{a.email}</a> : 'E-Mail-Adresse folgt'}
      </p>

      <h2>2. Was diese Website nicht tut</h2>
      <p>
        Die Website setzt keine Cookies, verwendet keine Analyse- oder Werbedienste und bindet keine Inhalte von
        Drittanbietern ein. Daten werden nur übertragen, wenn Sie selbst etwas absenden (Newsletter-Anmeldung, siehe
        Abschnitt 5). Schriften werden von unserem eigenen Server geladen, nicht von externen Diensten.
      </p>

      <h2>3. Bereitstellung der Website und Server-Protokolle</h2>
      <p>
        Die Website wird bei der IONOS SE, Elgendorfer Str. 57, 56410 Montabaur, gehostet. Beim Aufruf der Seiten
        verarbeitet der Server technisch notwendige Daten, die Ihr Browser übermittelt: IP-Adresse, Datum und Uhrzeit
        des Abrufs, aufgerufene Seite, übertragene Datenmenge, Referrer-URL sowie Browser und Betriebssystem. Diese
        Daten werden benötigt, um die Website auszuliefern und ihre Sicherheit zu gewährleisten (z. B. zur Abwehr von
        Angriffen). Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO; unser berechtigtes Interesse liegt im sicheren
        und stabilen Betrieb der Website. Die Protokolle werden vom Hoster nach kurzer Zeit gelöscht oder anonymisiert.
        Mit dem Hoster besteht ein Vertrag zur Auftragsverarbeitung nach Art. 28 DSGVO.
      </p>

      <h2>4. Kontakt per E-Mail</h2>
      <p>
        Wenn Sie uns per E-Mail schreiben, verarbeiten wir Ihre Angaben, um Ihre Anfrage zu beantworten.
        Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO, soweit die Anfrage einen Vertrag betrifft, sonst Art. 6 Abs. 1
        lit. f DSGVO. Die Daten werden gelöscht, sobald sie für die Bearbeitung nicht mehr erforderlich sind und keine
        gesetzlichen Aufbewahrungspflichten bestehen.
      </p>

      <h2 id="newsletter">5. Newsletter</h2>
      <p>
        Wenn Sie sich für den Newsletter anmelden, schicken wir Ihnen gelegentlich Neuigkeiten zu PLOTRA und Fachartikel
        per E-Mail. Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO). Die Anmeldung sendet Ihre
        E-Mail-Adresse und die Sprache der Seite an unseren App-Server (Hosting bei der netcup GmbH, Daimlerstraße 25,
        76185 Karlsruhe, Auftragsverarbeitung nach Art. 28 DSGVO); Ihre IP-Adresse wird dabei nur kurzzeitig zur
        Begrenzung von Missbrauch verwendet und nicht gespeichert.
      </p>
      <p>
        Wir nutzen das Double-Opt-in-Verfahren: Sie erhalten zunächst eine E-Mail mit einem Bestätigungslink, erst danach
        sind Sie angemeldet. Zum Nachweis speichern wir den Zeitpunkt der Anmeldung und der Bestätigung. Unbestätigte
        Anmeldungen löschen wir nach 30 Tagen.
      </p>
      <p>
        Sie können die Einwilligung jederzeit widerrufen, über den Abmeldelink in jeder Ausgabe oder per E-Mail. Nach
        einer Abmeldung bewahren wir Ihre Adresse mit den Zeitpunkten von Anmeldung und Abmeldung auf, um die frühere
        Einwilligung belegen zu können (Art. 6 Abs. 1 lit. f DSGVO). Setzen wir für den Versand einen Dienstleister ein,
        geschieht das auf Grundlage eines Vertrags zur Auftragsverarbeitung (Art. 28 DSGVO); er wird dann hier genannt.
      </p>

      <h2>6. Ihre Rechte</h2>
      <p>
        Sie haben das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung
        der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) und Widerspruch gegen Verarbeitungen auf Grundlage
        von Art. 6 Abs. 1 lit. f DSGVO (Art. 21). Wenden Sie sich dazu an die oben genannte E-Mail-Adresse.
      </p>
      <p>
        Sie können sich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel bei der Sächsischen
        Datenschutz- und Transparenzbeauftragten, Devrientstraße 5, 01067 Dresden.
      </p>

      <h2>7. Änderungen</h2>
      <p>Wir passen diese Erklärung an, wenn sich die Website oder die Rechtslage ändert.</p>
    </Rechtstext>
  );
}
