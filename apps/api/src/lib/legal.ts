/**
 * Rechtstexte der App (Markdown, ausgeliefert über /api/contract/…, angezeigt unter /privacy-policy und
 * /terms-and-conditions). Bei inhaltlichen Änderungen die Version in lib/defaults.ts (CONTRACTS) erhöhen –
 * eine neue Version der Nutzungsbedingungen muss beim nächsten Login erneut bestätigt werden.
 */

export const PRIVACY_POLICY_DE = `# Datenschutzerklärung der App PLOTRA

Stand: 29. November 2026

Diese Erklärung gilt für die Anwendung PLOTRA unter app.plotra.ai (und die Testumgebung staging.plotra.ai). Für die
Website plotra.ai gilt eine eigene Erklärung.

## 1. Verantwortlicher

Nicolai Scheinhardt, Sebnitzer Str. 35, 01099 Dresden, Deutschland\\
E-Mail: hello@plotra.ai

## 2. Überblick

PLOTRA ist ein Werkzeug für Bebauungsstudien. Wir verarbeiten nur die Daten, die für Ihr Konto und Ihre Projekte
nötig sind. Es gibt keine Werbung, keine Analyse- oder Tracking-Dienste und keine Weitergabe an Datenhändler.
Schriften und Programmcode werden von unserem eigenen Server geladen.

## 3. Hosting

Die App und ihre Datenbank laufen auf einem Server der netcup GmbH, Daimlerstraße 25, 76185 Karlsruhe, in einem
Rechenzentrum in der EU. Mit netcup besteht ein Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO).

Beim Aufruf verarbeitet der Server technisch notwendige Verbindungsdaten (IP-Adresse, Zeitpunkt, aufgerufene
Adresse, Browserkennung), um die App auszuliefern und vor Missbrauch zu schützen, etwa durch Begrenzung von
Anmeldeversuchen. Diese Daten werden nur im Arbeitsspeicher oder in kurzlebigen Betriebsprotokollen gehalten.
Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO (sicherer Betrieb).

## 4. Konto

Für ein Konto speichern wir E-Mail-Adresse, Vor- und Nachname, Land sowie freiwillige Angaben (Unternehmen,
Einsatzzweck), Ihr Passwort nur als sicheren Hash, Ihre Einstellungen, Tarif und Guthaben sowie den Zeitpunkt, zu
dem Sie Nutzungsbedingungen und Datenschutzerklärung bestätigt haben. Zu jeder Anmeldung speichern wir eine
Sitzung mit IP-Adresse und Browserkennung, damit Sie angemeldete Geräte erkennen und abmelden können; abgelaufene
oder beendete Sitzungen löschen wir nach 30 Tagen.

Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO (Nutzungsvertrag). Die Daten bleiben gespeichert, bis Sie Ihr Konto
löschen. Das können Sie jederzeit selbst in den Einstellungen tun; dabei werden auch Ihre Projekte und deren Dateien
gelöscht. Gesetzliche Aufbewahrungspflichten (z. B. für Rechnungen) bleiben unberührt.

## 5. Projekte und hochgeladene Dateien

Ihre Projekte (Grundstücke, Szenarien, Gebäude, Grundrisse, Kommentare) und hochgeladene Dateien (Pläne als PNG,
JPEG oder PDF) speichern wir, um Ihnen die App bereitzustellen (Art. 6 Abs. 1 lit. b DSGVO). Laden Sie andere
Personen in ein Projekt ein, sehen diese die Projektinhalte und Ihren Namen. Geteilte Links können Sie jederzeit
widerrufen.

## 6. E-Mails

Bestätigungscodes, Passwort-Zurücksetzungen und Projekteinladungen versenden wir über den E-Mail-Dienst der
IONOS SE, Elgendorfer Str. 57, 56410 Montabaur (Auftragsverarbeitung nach Art. 28 DSGVO). Wenn Sie uns schreiben
oder auf eine E-Mail antworten, verarbeiten wir Ihre Nachricht, um sie zu beantworten (Art. 6 Abs. 1 lit. b bzw. f
DSGVO).

**Newsletter.** Wenn Sie bei der Registrierung oder in den Einstellungen zustimmen, schicken wir Ihnen gelegentlich
Neuigkeiten zu PLOTRA und Fachartikel per E-Mail (Art. 6 Abs. 1 lit. a DSGVO). Wirksam wird die Anmeldung erst, wenn
Ihre E-Mail-Adresse bestätigt ist. Zum Nachweis speichern wir, wann und wo Sie zugestimmt und wann Sie bestätigt
haben. Sie können die Einwilligung jederzeit widerrufen: über den Abmeldelink in jeder Ausgabe, in den Einstellungen
oder per E-Mail. Nach einer Abmeldung bewahren wir Adresse und Zeitpunkte auf, um die frühere Einwilligung belegen zu
können (Art. 6 Abs. 1 lit. f DSGVO). Setzen wir für den Versand einen Dienstleister ein, geschieht das auf Grundlage
eines Vertrags zur Auftragsverarbeitung (Art. 28 DSGVO); er wird dann hier genannt.

## 7. Karten, Gelände und Geodaten

Damit Karte und 3D-Ansicht funktionieren, lädt Ihr Browser Daten direkt von folgenden Anbietern. Diese erhalten
dabei technisch bedingt Ihre IP-Adresse, Browserkennung und den angezeigten Kartenausschnitt:

- **Mapbox** (Mapbox, Inc., 740 15th Street NW, Washington, DC 20005, USA): Grundkarte, Satellitenbilder,
  Ortssuche. Mapbox erhebt dabei zusätzlich Nutzungsdaten der Karte zur Abrechnung.
- **Amazon Web Services** (Amazon Web Services, Inc., USA): Höhendaten für das Gelände (öffentlicher
  Datensatz „Terrain Tiles“).
- **Google** (Google Ireland Limited, Gordon House, Barrow Street, Dublin 4, Irland): fotorealistische 3D-Kacheln –
  nur, wenn Sie „Google 3D“ einschalten.

Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO, weil die Kartendarstellung Kern der App ist. Für Übermittlungen in
die USA stützen sich diese Anbieter auf das EU-US Data Privacy Framework bzw. auf Standardvertragsklauseln der
EU-Kommission.

Gebäude, Bäume, Flurstücke und Fachkarten für Ihr Projektgebiet ruft unser Server bei öffentlichen Stellen und
Diensten ab (z. B. Geobasisdaten der Länder, Umweltbundesamt, OpenStreetMap). Dabei wird nur der Kartenausschnitt
übermittelt, keine Angaben zu Ihrer Person.

## 8. KI-Assistent

Wenn Sie den KI-Assistenten nutzen, senden wir Ihre Nachricht und die dafür nötigen Projektdaten (z. B.
Grundstück, Gebäude, Kennzahlen) an Anthropic, den Anbieter des Sprachmodells Claude. Anthropic verarbeitet die
Daten als Auftragsverarbeiter, nutzt sie nicht zum Training seiner Modelle und speichert sie nur für eine begrenzte
Zeit. Dabei kann eine Übermittlung in die USA stattfinden, abgesichert durch Standardvertragsklauseln der
EU-Kommission. Den Verlauf des Assistenten speichern wir in Ihrem Projekt. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b
DSGVO. Wenn Sie den Assistenten nicht nutzen, werden keine Daten an Anthropic übermittelt. Bitte geben Sie im
Assistenten keine sensiblen personenbezogenen Daten ein.

## 9. KI-Visualisierung

Wenn Sie eine KI-Visualisierung erzeugen, senden wir die gewählte Ansicht Ihres Projekts, die Einstellungen und – falls
Sie eines hochladen – Ihr Referenzbild an den Anbieter des Bildmodells: Google (Gemini) für „Premium“, fal.ai (USA)
für „Standard“. Referenzbilder gehen nur an Google. Wir verkleinern Referenzbilder vor dem Versand und entfernen dabei
eingebettete Metadaten (z. B. GPS-Position). Ansicht, Referenzbild und Ergebnis speichern wir in Ihrem Projekt, bis Sie
die Visualisierung löschen. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO. Für Übermittlungen in die USA stützen
sich die Anbieter auf das EU-US Data Privacy Framework bzw. auf Standardvertragsklauseln der EU-Kommission. Bitte laden
Sie keine Bilder hoch, auf denen Personen erkennbar sind.

## 10. Cookies und lokaler Speicher

Wir setzen nur ein technisch notwendiges Cookie: ein sicheres Sitzungs-Cookie (httpOnly), das Sie angemeldet hält.
Im lokalen Speicher Ihres Browsers legen wir Einstellungen der Oberfläche ab (z. B. Sprache, Ansicht). Dafür ist
keine Einwilligung nötig (§ 25 Abs. 2 Nr. 2 TDDDG).

## 11. Ihre Rechte

Sie haben das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der
Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) und Widerspruch gegen Verarbeitungen auf Grundlage von
Art. 6 Abs. 1 lit. f DSGVO (Art. 21). Schreiben Sie dazu an hello@plotra.ai.

Sie können sich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel bei der Sächsischen
Datenschutz- und Transparenzbeauftragten, Devrientstraße 5, 01067 Dresden.

## 12. Sicherheit

Alle Verbindungen sind verschlüsselt (HTTPS). Passwörter speichern wir nur als Hash, Bestätigungscodes sind kurz
gültig und gegen Durchprobieren geschützt, hochgeladene Dateien werden geprüft und ohne ausführbare Inhalte
ausgeliefert.

## 13. Änderungen

Wir passen diese Erklärung an, wenn sich die App oder die Rechtslage ändert. Die jeweils aktuelle Fassung finden
Sie in der App unter „Datenschutz“.
`;

export const TERMS_OF_USE_DE = `# Nutzungsbedingungen für PLOTRA (geschlossene Beta)

Stand: 29. November 2026

Anbieter: Nicolai Scheinhardt, Sebnitzer Str. 35, 01099 Dresden, hello@plotra.ai

## 1. Gegenstand

PLOTRA ist ein Werkzeug für frühe Bebauungsstudien (Grundstück, Baukörper, Grundrisse, Kennzahlen). Die App befindet
sich in einer geschlossenen Testphase. Der Zugang erfolgt auf Einladung und ist derzeit kostenlos.

## 2. Testphase

Funktionen können sich ändern, ausfallen oder entfallen. Wir bemühen uns um einen stabilen Betrieb, schulden aber
keine bestimmte Verfügbarkeit. Bitte sichern Sie wichtige Ergebnisse (z. B. über den Export).

## 3. Ergebnisse sind Entwurfshilfen

Berechnungen, Prüfungen (z. B. Abstandsflächen, Bauordnung, Förderung) und Grundrisse sind automatisch erzeugte
Vorschläge für die frühe Planungsphase. Sie ersetzen keine fachliche Planung und keine Prüfung durch Architektinnen,
Architekten oder Behörden. Bitte prüfen Sie Ergebnisse vor jeder Verwendung.

## 4. Ihr Konto

Halten Sie Ihre Zugangsdaten geheim. Ein Konto ist persönlich. Nutzen Sie die App nicht missbräuchlich, insbesondere
nicht zum automatisierten Abruf, zum Umgehen von Schutzmaßnahmen oder zum Nachbau der Verfahren.

## 5. Ihre Inhalte

Ihre Projekte und Dateien gehören Ihnen. Sie räumen uns nur die Rechte ein, die nötig sind, um sie zu speichern, zu
verarbeiten und Ihnen sowie den von Ihnen eingeladenen Personen anzuzeigen. Laden Sie nur Inhalte hoch, zu deren
Nutzung Sie berechtigt sind.

## 6. KI-Visualisierung und Referenzbilder

Für KI-Visualisierungen können Sie ein eigenes Referenzbild hochladen. Es dient dem Bildmodell nur als Vorlage, etwa
für den Charakter der Umgebung oder die Stimmung, und wird dafür an Google (Gemini) übermittelt. Sie sind dafür
verantwortlich, dass Sie das Bild für diesen Zweck verwenden dürfen. Laden Sie insbesondere keine Bildschirmfotos,
Exporte oder Ausschnitte aus Karten- und Geodiensten (z. B. Google Maps, Google Earth, Apple Karten) und keine
fremden Bilder hoch, deren Nutzungsbedingungen eine solche Verwendung nicht erlauben. Werden wir wegen eines von Ihnen
hochgeladenen Bildes von Dritten in Anspruch genommen, stellen Sie uns von berechtigten Ansprüchen frei, soweit Sie
die Rechtsverletzung zu vertreten haben. Wir können Referenzbilder und darauf beruhende Visualisierungen entfernen,
wenn uns ein Rechtsverstoß bekannt wird.

## 7. Haftung

Wir haften unbeschränkt bei Vorsatz und grober Fahrlässigkeit sowie bei Verletzung von Leben, Körper oder
Gesundheit. Im Übrigen ist die Haftung während der unentgeltlichen Testphase ausgeschlossen, soweit gesetzlich
zulässig.

## 8. Kündigung

Sie können Ihr Konto jederzeit in den Einstellungen löschen. Wir können den Testzugang mit angemessener Frist beenden,
bei Missbrauch auch sofort.

## 9. Datenschutz

Es gilt die Datenschutzerklärung der App.

## 10. Schlussbestimmungen

Es gilt deutsches Recht. Für kostenpflichtige Tarife nach der Testphase gelten gesonderte Bedingungen, denen Sie
dann gesondert zustimmen.
`;
