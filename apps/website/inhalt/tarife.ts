import { APP_URL, KONTAKT_URL } from './seiten';

/*
 * Tarife der Website (Nutzerentscheidung 18.11.2026), einzige Quelle für /preise/ und die Startseite.
 * Free 0 € · Pro 79 €/Monat · Studio 249 €/Monat (mit Grundrissen, hervorgehoben) · Enterprise auf Anfrage.
 * punkte: drei Eckdaten für die Kurzfassung auf der Startseite; eckdaten: Tabelle auf /preise/.
 */
export type Tarif = {
  name: string; satz: string; preis: string; knopf: string; href: string; pro?: boolean;
  punkte: string[]; eckdaten: [string, string][];
};

export const TARIFE: Tarif[] = [
  { name: 'Free', satz: 'Ein Projekt, von der Adresse bis zur Auswertung.', preis: '0 €', knopf: 'Kostenlos testen', href: APP_URL,
    punkte: ['Ein Projekt', '50 Credits im Monat', 'Baukörper und Kennzahlen'],
    eckdaten: [['Projekte', '1'], ['Credits', '50 im Monat'], ['Grundrisse', '–'], ['Export', '–']] },
  { name: 'Pro', satz: 'Baukörper, Varianten, Umweltdaten und Blätter für jedes Projekt.', preis: '79 €', knopf: 'Pro wählen', href: APP_URL,
    punkte: ['Projekte ohne Grenze', '1.000 Credits im Monat', 'Umweltdaten und alle Exporte'],
    eckdaten: [['Projekte', 'ohne Grenze'], ['Credits', '1.000 im Monat'], ['Grundrisse', '–'], ['Export', 'alle Formate']] },
  { name: 'Studio', satz: 'Dazu Grundrisse bis zum Möbel, geprüft nach Landesrecht. 7 Tage testen mit Jahresabo.', preis: '249 €', knopf: 'Studio wählen', href: APP_URL, pro: true,
    punkte: ['2.500 Credits im Monat', 'Grundrisse bis zum Möbel', '7 Tage testen mit Jahresabo'],
    eckdaten: [['Projekte', 'ohne Grenze'], ['Credits', '2.500 im Monat'], ['Grundrisse', 'ja'], ['Export', 'alle Formate']] },
  { name: 'Enterprise', satz: 'Für Büros mit eigenen Anforderungen.', preis: 'Auf Anfrage', knopf: 'Anfrage schreiben', href: KONTAKT_URL,
    punkte: ['Anmeldung per SSO', 'Persönlicher Support', 'Eigene Datenanbindungen'],
    eckdaten: [['Credits', 'individuell'], ['Anmeldung', 'SSO'], ['Support', 'persönlich'], ['Daten', 'eigene Anbindungen']] },
];
