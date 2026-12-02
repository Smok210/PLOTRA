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
  { name: 'Free', satz: 'Ein Projekt, von der Adresse bis zur Auswertung.', preis: '0 €', knopf: 'Kostenlos starten', href: APP_URL,
    punkte: ['Ein Projekt', '50 Credits im Monat', 'Baukörper und Kennzahlen'],
    eckdaten: [['Projekte', '1'], ['Credits', '50 im Monat'], ['Grundrisse', '–'], ['Export', '–']] },
  { name: 'Pro', satz: 'Projekte ohne Grenze, mit Umweltdaten und allen Exporten.', preis: '79 €', knopf: 'Pro wählen', href: APP_URL,
    punkte: ['Projekte ohne Grenze', '1.000 Credits im Monat', 'Umweltdaten und alle Exporte'],
    eckdaten: [['Projekte', 'ohne Grenze'], ['Credits', '1.000 im Monat'], ['Grundrisse', '–'], ['Export', 'alle Formate']] },
  { name: 'Studio', satz: 'Dazu möblierte Grundrisse, vorgeprüft nach Landesbauordnung. 7 Tage testen mit Jahresabo.', preis: '249 €', knopf: 'Studio wählen', href: APP_URL, pro: true,
    punkte: ['2.500 Credits im Monat', 'Möblierte Grundrisse', '7 Tage testen mit Jahresabo'],
    eckdaten: [['Projekte', 'ohne Grenze'], ['Credits', '2.500 im Monat'], ['Grundrisse', 'ja'], ['Export', 'alle Formate']] },
  { name: 'Enterprise', satz: 'Für Büros mit eigenen Anforderungen.', preis: 'Auf Anfrage', knopf: 'Anfrage schreiben', href: KONTAKT_URL,
    punkte: ['Anmeldung per SSO', 'Persönlicher Support', 'Eigene Datenanbindungen'],
    eckdaten: [['Credits', 'individuell'], ['Anmeldung', 'SSO'], ['Support', 'persönlich'], ['Daten', 'eigene Anbindungen']] },
];

/* Englische Tarife (29.11.2026), gleiche Preise und Leistungen. */
export const TARIFE_EN: Tarif[] = [
  { name: 'Free', satz: 'One project, from the address to the review.', preis: '€0', knopf: 'Start for free', href: APP_URL,
    punkte: ['One project', '50 credits per month', 'Massing and statistics'],
    eckdaten: [['Projects', '1'], ['Credits', '50 per month'], ['Floor plans', '–'], ['Export', '–']] },
  { name: 'Pro', satz: 'Unlimited projects, with environmental data and all exports.', preis: '€79', knopf: 'Choose Pro', href: APP_URL,
    punkte: ['Unlimited projects', '1,000 credits per month', 'Environmental data and all exports'],
    eckdaten: [['Projects', 'unlimited'], ['Credits', '1,000 per month'], ['Floor plans', '–'], ['Export', 'all formats']] },
  { name: 'Studio', satz: 'Plus furnished floor plans, pre-checked against German state building law (Germany only for now). 7-day trial with an annual plan.', preis: '€249', knopf: 'Choose Studio', href: APP_URL, pro: true,
    punkte: ['2,500 credits per month', 'Furnished floor plans', '7-day trial with an annual plan'],
    eckdaten: [['Projects', 'unlimited'], ['Credits', '2,500 per month'], ['Floor plans', 'yes'], ['Export', 'all formats']] },
  { name: 'Enterprise', satz: 'For practices with their own requirements.', preis: 'On request', knopf: 'Send a request', href: '/en/contact/',
    punkte: ['Sign-in via SSO', 'Personal support', 'Custom data connections'],
    eckdaten: [['Credits', 'custom'], ['Sign-in', 'SSO'], ['Support', 'personal'], ['Data', 'custom connections']] },
];
