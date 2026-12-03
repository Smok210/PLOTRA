import type { SzenenArt } from '@/komponenten/seiten/SzenenBild';

/*
 * Landingpages für Suchbegriffe (12/2026, Vorbild synaps.app): je Seite ein Werkzeug-Begriff mit Kaufabsicht
 * („… online“, „… erstellen“, „… berechnen“), getrennt von den Blogartikeln, die denselben Begriff informativ behandeln.
 * Inhalte nur aus dem Beispielprojekt Leipziger Straße 1, Dresden, und aus dem, was die App heute kann (PRODUCT.md).
 * Keine Kundennamen, keine Zeitersparnis-Zahlen, kein „Hektar“.
 */

export type Thema = {
  slug: string;
  keyword: string;
  metaTitel: string;
  beschreibung: string;
  titel: string;
  grau: string;
  satz: string;
  karten: { titel: string; text: string; szene: SzenenArt; alt: string }[];
  punkte: [string, string][];
  fragen: [string, string][];
  artikel: string[];
  produkt: { name: string; href: string };
};

export const THEMEN: Thema[] = [
  {
    slug: 'grundriss-generator',
    keyword: 'Grundriss-Generator',
    metaTitel: 'Grundriss-Generator für Mehrfamilienhäuser',
    beschreibung: 'Grundriss-Generator für Mehrfamilienhäuser: möblierte Wohnungsgrundrisse je Hausabschnitt, geprüft nach Landesbauordnung, im Plan änderbar. Kostenlos testen.',
    titel: 'Grundriss-Generator',
    grau: 'für Mehrfamilienhäuser.',
    satz: 'PLOTRA generiert für jeden Hausabschnitt möblierte Wohnungsgrundrisse und prüft sie nach Landesbauordnung. Was nicht passt, ändern Sie direkt im Plan.',
    karten: [
      { titel: 'Ganzes Geschoss', text: 'Alle Wohnungen eines Geschosses auf einmal, mit Wänden, Türen, Fenstern und Möbeln.', szene: 'grundriss', alt: 'Ein Geschoss der U-Form zeichnet sich mit vier Wohnungen.' },
      { titel: 'Jede Wohnung', text: 'Ein Klick zeigt Zimmer, Wohnfläche und jeden Raum mit seiner Fläche.', szene: 'wohnung', alt: 'Eine Dreizimmerwohnung mit 75,5 m² wird gewählt.' },
      { titel: 'Im Plan ändern', text: 'Türen, Wände und Möbel verschieben. Flächen und Bewegungsflächen rechnen mit.', szene: 'editor', alt: 'Eine Tür wird verschoben, das Bett zeigt seine Bewegungsflächen.' },
    ],
    punkte: [
      ['Typengrundrisse je Hausabschnitt', 'Ein Grundriss pro Abschnitt, auf alle Geschosse übertragen. Im Beispiel 100 Wohnungen, im Mittel 67 m².'],
      ['Geprüft, nicht nur gezeichnet', 'Rettungswege bis zum Treppenraum gemessen, im Beispiel höchstens 21,7 m bei zulässigen 35 m.'],
      ['Weiter im CAD', 'Die Grundrisse gehen als DXF ins CAD, das Modell als 3DM nach Rhino.'],
    ],
    fragen: [
      ['Erzeugt PLOTRA Bilder oder echte Grundrisse?', 'Echte Grundrisse: Wände, Türen, Fenster, Räume mit Flächen und Möbel als Geometrie, keine Bilder. Sie lassen sich bearbeiten und als DXF exportieren.'],
      ['Nach welcher Bauordnung wird geprüft?', 'Nach der Bauordnung des Standorts. Im Beispiel Dresden nach Sächsischer Bauordnung.'],
      ['Ab welchem Tarif gibt es Grundrisse?', 'Grundrisse gehören zum Tarif Studio. Mit Free und Pro rechnen Sie Baukörper und Kennzahlen.'],
    ],
    artikel: ['ki-grundriss-generator', 'parametrischer-grundriss-generator', 'regelbasierte-grundrissplanung'],
    produkt: { name: 'Grundrisse', href: '/produkt/grundrisse/' },
  },
  {
    slug: 'machbarkeitsstudie-erstellen',
    keyword: 'Machbarkeitsstudie erstellen',
    metaTitel: 'Machbarkeitsstudie online erstellen',
    beschreibung: 'Machbarkeitsstudie online erstellen: von der Adresse zu Baukörper, Kennzahlen und Exposé, mit echten Kataster- und Planungsdaten. Kostenlos testen.',
    titel: 'Machbarkeitsstudie',
    grau: 'aus einer Adresse.',
    satz: 'Grundstück wählen, Vorhaben in einem Satz beschreiben, Varianten vergleichen. Am Ende liegt ein Exposé mit Baukörper, Kennzahlen und Grundrissen auf dem Tisch.',
    karten: [
      { titel: 'Grundstück', text: 'Adresse eingeben, Flurstücke anklicken. Kataster, Nachbargebäude und Bäume laden mit.', szene: 'flurstuecke', alt: 'Die Flurstücke 848/a, 849/a und 849 werden gewählt, zusammen 3.566 m².' },
      { titel: 'Varianten', text: 'Fünf Bauformen, jede gegen die Abstandsflächen geprüft.', szene: 'varianten', alt: 'Punkthäuser, Zeilen, Winkel, Blockrand und U-Form mit Kennzahlen.' },
      { titel: 'Zahlen', text: 'BGF, NUF, GFZ, GRZ und Wohnungsmix in einer Tabelle, wie im Exposé.', szene: 'tabelle', alt: 'Tabelle mit Flächen und Wohnungsmix der Variante.' },
    ],
    punkte: [
      ['Echte Daten', 'Kataster, Nachbarbebauung, Lärmkarte und Fahrplan aus öffentlichen Quellen.'],
      ['Geprüfte Varianten', 'Abstandsflächen nach 0,4 H und mindestens 3 m für jede Wand, im Beispiel 18 von 18 eingehalten.'],
      ['Fertiges Exposé', 'Präsentationsblätter in A3 oder A4, dazu DXF, 3DM und XLSX.'],
    ],
    fragen: [
      ['Brauche ich einen Bebauungsplan?', 'Nein. Ohne Bebauungsplan rechnet PLOTRA im Innenbereich nach § 34 BauGB mit der Umgebung. Liegt ein Plan vor, laden Sie ihn als Ebene.'],
      ['Was kostet eine Studie?', 'Mit dem Tarif Free rechnen Sie ein Projekt mit 50 Credits im Monat. Größere Tarife stehen auf der Preisseite.'],
      ['Ersetzt das die Bauvoranfrage?', 'Nein. PLOTRA prüft vor und liefert eine belastbare Grundlage für das Gespräch mit Bauherrn und Amt.'],
    ],
    artikel: ['machbarkeitsstudie-software', 'machbarkeitsstudie-kosten', 'fallstudie-machbarkeitsstudie-innenstadt'],
    produkt: { name: 'Grundstück', href: '/produkt/grundstueck/' },
  },
  {
    slug: 'volumenstudie',
    keyword: 'Volumenstudie',
    metaTitel: 'Volumenstudie und Bebauungsstudie online',
    beschreibung: 'Volumenstudie und Bebauungsstudie online: Baukörper aus Parametern generieren, fünf Bauformen vergleichen, Abstandsflächen geprüft. Kostenlos testen.',
    titel: 'Volumenstudie',
    grau: 'in Varianten.',
    satz: 'Aus Grundstück, Ziel-GFZ und Bauform entstehen Baukörper, jede Variante gegen die Abstandsflächen geprüft und in Zahlen vergleichbar.',
    karten: [
      { titel: 'Modell', text: 'Der Baukörper im Kontext der Nachbarbebauung, mit Geschossen und Höhen.', szene: 'modell', alt: 'Die U-Form mit Hochpunkt im 3D-Modell der Umgebung.' },
      { titel: 'Fünf Bauformen', text: 'Punkthäuser, Zeilen, Winkel, Blockrand und U-Form mit Hochpunkt.', szene: 'varianten', alt: 'Fünf Bauformen mit Wohnungszahl, GFZ und Abstandsflächen.' },
      { titel: 'Lageplan', text: 'Alle Bauteile mit Geschossen und Höhen auf dem Grundstück.', szene: 'plan', alt: 'Lageplan der U-Form mit sechs Bauteilen.' },
    ],
    punkte: [
      ['Parameter statt Handzeichnung', 'Ziel-GFZ, Geschosse und Bauform vorgeben, PLOTRA rechnet die Baukörper.'],
      ['Vergleich in Zahlen', 'Im Beispiel 56 bis 100 Wohnungen und GFZ 1,53 bis 3,03 je nach Bauform.'],
      ['Vom Volumen zum Grundriss', 'Die gewählte Variante bekommt im nächsten Schritt Grundrisse.'],
    ],
    fragen: [
      ['Kann ich Baukörper selbst zeichnen?', 'Ja. Neben dem Generator lassen sich Baukörper frei zeichnen und anpassen.'],
      ['Werden Abstandsflächen geprüft?', 'Ja, für jede Wand nach 0,4 H, mindestens 3 m.'],
      ['Wie komme ich ins Modell meiner Programme?', 'Das Modell geht als 3DM nach Rhino, die Pläne als DXF ins CAD.'],
    ],
    artikel: ['volumenstudie-machbarkeitsstudie', 'von-der-volumenstudie-zum-grundriss'],
    produkt: { name: 'Baukörper', href: '/produkt/baukoerper/' },
  },
  {
    slug: 'abstandsflaechen-rechner',
    keyword: 'Abstandsflächen berechnen',
    metaTitel: 'Abstandsflächen-Rechner am Modell',
    beschreibung: 'Abstandsflächen am Modell berechnen: 0,4 H, mindestens 3 m, für jede Wand geprüft, direkt im Entwurf sichtbar. Kostenlos testen.',
    titel: 'Abstandsflächen',
    grau: 'schon im Entwurf.',
    satz: 'PLOTRA zeichnet die Abstandsfläche jeder Wand an den Baukörper und zeigt, wo sie sich überlagern oder über die Grenze reichen.',
    karten: [
      { titel: 'Am Modell', text: 'Höhe und Tiefe jeder Abstandsfläche, direkt am Baukörper.', szene: 'modell', alt: 'Baukörper der U-Form im Modell.' },
      { titel: 'Je Variante', text: 'Jede Bauform zeigt, wie viele Abstandsflächen eingehalten sind.', szene: 'varianten', alt: 'Fünf Bauformen mit „18 von 18 Abstandsflächen“ und ähnlichen Angaben.' },
      { titel: 'Im Lageplan', text: 'Bauteile, Geschosse und Höhen, aus denen sich die Tiefen ergeben.', szene: 'plan', alt: 'Lageplan mit Bauteilen und Höhen.' },
    ],
    punkte: [
      ['Regel', 'Grundregel 0,4 H, mindestens 3 m.'],
      ['Ergebnis im Beispiel', '18 von 18 Abstandsflächen eingehalten, für jede Wand einzeln geprüft.'],
      ['Sofort neu', 'Ändern Sie Höhe oder Lage, rechnet die Prüfung mit.'],
    ],
    fragen: [
      ['Welche Regel gilt?', 'PLOTRA rechnet mit der Grundregel 0,4 H, mindestens 3 m. Abweichende Landesregeln stehen im Blogartikel zum Bundesländervergleich.'],
      ['Ersetzt das den Nachweis im Bauantrag?', 'Nein. Es ist eine Vorprüfung für Entwurf und Gespräch.'],
      ['Werden Nachbargebäude berücksichtigt?', 'Die Nachbarbebauung lädt mit dem Grundstück und ist im Modell sichtbar.'],
    ],
    artikel: ['abstandsflaechen-berechnen-bundeslaender', 'gebaeudeklassen-rettungswege-mbo'],
    produkt: { name: 'Auswerten', href: '/produkt/auswerten/' },
  },
  {
    slug: 'stellplatzbedarf-berechnen',
    keyword: 'Stellplatzbedarf berechnen',
    metaTitel: 'Stellplatzbedarf berechnen nach Satzung',
    beschreibung: 'Stellplatzbedarf nach kommunaler Satzung berechnen, mit ÖPNV-Minderung und Carsharing, direkt im Projekt. Kostenlos testen.',
    titel: 'Stellplatzbedarf',
    grau: 'nach Satzung.',
    satz: 'PLOTRA rechnet den Bedarf nach der Stellplatzsatzung der Stadt, mindert ihn nach Fahrplan und Carsharing und prüft, ob die Tiefgarage reicht.',
    karten: [
      { titel: 'Rechnung', text: 'Im Beispiel 100 Wohnungen × 0,8 = 80, mit ÖPNV-Minderung und Carsharing 46.', szene: 'stellplaetze', alt: 'Stellplatzrechnung von 80 auf 46 Stellplätze, Straßenbahn in 77 m.' },
      { titel: 'Lage', text: 'Fußwege zu Haltestelle, Supermarkt, Schule und Park, gemessen auf dem Wegenetz.', szene: 'erreichbarkeit', alt: 'Erreichbare Ziele in 5, 10 und 15 Minuten.' },
      { titel: 'Tabelle', text: 'Stellplätze stehen mit Flächen und Wohnungsmix in derselben Tabelle.', szene: 'tabelle', alt: 'Tabelle mit Kennzahlen der Variante.' },
    ],
    punkte: [
      ['Satzung der Stadt', 'Im Beispiel die Stellplatzsatzung Dresden.'],
      ['Minderung durch Lage', 'Straßenbahn in 77 m, alle fünf Minuten: 30 % weniger.'],
      ['Tiefgarage geprüft', 'Zu bauen 48, die Tiefgarage der Variante hat 59.'],
    ],
    fragen: [
      ['Gilt das nur für Dresden?', 'Nein. PLOTRA rechnet nach der Satzung des Standorts, soweit sie hinterlegt ist; das Beispiel zeigt Dresden.'],
      ['Woher kommt der Fahrplan?', 'Aus den offenen Fahrplandaten gtfs.de/DELFI (CC BY 4.0).'],
      ['Wird die Tiefgarage geprüft?', 'Ja. Im Beispiel sind 48 Stellplätze zu bauen, die Tiefgarage der Variante hat 59.'],
    ],
    artikel: ['stellplatzsatzung-flaechenbedarf-machbarkeit'],
    produkt: { name: 'Grundstück', href: '/produkt/grundstueck/' },
  },
  {
    slug: 'wohnungsmix-planen',
    keyword: 'Wohnungsmix planen',
    metaTitel: 'Wohnungsmix planen und vergleichen',
    beschreibung: 'Wohnungsmix planen: Zielmix vorgeben, Varianten vergleichen, Wohnungen nach Zimmerzahl im Grundriss sehen. Kostenlos testen.',
    titel: 'Wohnungsmix',
    grau: 'planen und vergleichen.',
    satz: 'Geben Sie den Zielmix vor. PLOTRA zeigt je Variante, wie nah sie ihm kommt, und färbt jede Wohnung nach Zimmerzahl.',
    karten: [
      { titel: 'Nach Zimmerzahl', text: 'Jede Wohnung im Modell nach Zimmerzahl eingefärbt.', szene: 'wohnungen', alt: 'Modell mit Wohnungen in vier Blautönen nach Zimmerzahl.' },
      { titel: 'Mix in Zahlen', text: 'Im Beispiel 7 Ein-, 43 Zwei-, 39 Drei- und 11 Vierzimmerwohnungen.', szene: 'tabelle', alt: 'Tabelle mit Wohnungsmix.' },
      { titel: 'Jede Wohnung', text: 'Zimmer, Wohnfläche und Räume einer Wohnung.', szene: 'wohnung', alt: 'Eine Dreizimmerwohnung mit 75,5 m².' },
    ],
    punkte: [
      ['Zielmix vorgeben', 'Anteile je Zimmerzahl festlegen, die Varianten richten sich danach.'],
      ['Vergleichen', 'Im Beispiel trifft der Winkel 93 % des Zielmix.'],
      ['Flächeneffizienz', 'NUF zu BGF je Variante, im Beispiel 79 % bei der U-Form.'],
    ],
    fragen: [
      ['Woher kommen die Wohnungen?', 'Aus den generierten Grundrissen jedes Hausabschnitts, mit Räumen und Flächen.'],
      ['Wie groß sind die Wohnungen?', 'Im Beispiel im Mittel 67 m²: Einzimmerwohnungen rund 45 m², Vierzimmerwohnungen rund 92 m².'],
      ['Gehen die Zahlen in eine Tabelle?', 'Ja, Flächen und Wohnungsmix als XLSX.'],
    ],
    artikel: ['wohnungsmix-optimieren', 'flaecheneffizienz-grundriss', 'wohnflaeche-berechnen-bgf-nuf'],
    produkt: { name: 'Auswerten', href: '/produkt/auswerten/' },
  },
  {
    slug: 'gfz-grz-berechnen',
    keyword: 'GFZ und GRZ berechnen',
    metaTitel: 'GFZ und GRZ berechnen am Modell',
    beschreibung: 'GFZ, GRZ, BGF und NUF am Modell berechnen, für jede Variante und direkt aus dem Grundstück. Kostenlos testen.',
    titel: 'GFZ und GRZ',
    grau: 'direkt am Modell.',
    satz: 'PLOTRA rechnet Grundflächenzahl, Geschossflächenzahl und Flächen nach DIN 277 aus Grundstück und Baukörper, für jede Variante gleich.',
    karten: [
      { titel: 'Lageplan', text: 'Bebaute Fläche und Grundstück aus dem Kataster.', szene: 'plan', alt: 'Lageplan mit Bauteilen auf dem Grundstück.' },
      { titel: 'Tabelle', text: 'GFZ 2,97, GRZ 0,57, BGF 10.581 m², NUF 8.327 m² im Beispiel.', szene: 'tabelle', alt: 'Tabelle mit Kennzahlen.' },
      { titel: 'Modell', text: 'Geschosse und Höhen, aus denen sich die Geschossfläche ergibt.', szene: 'modell', alt: 'Baukörper im Modell.' },
    ],
    punkte: [
      ['Grundstück aus dem Kataster', 'Im Beispiel drei Flurstücke, zusammen 3.566 m².'],
      ['Flächen nach DIN 277', 'BGF und NUF aus dem Modell, nicht geschätzt.'],
      ['Für jede Variante', 'Alle Bauformen mit denselben Kennzahlen vergleichbar.'],
    ],
    fragen: [
      ['Woher kommt die Grundstücksfläche?', 'Aus dem amtlichen Kataster (ALKIS) der gewählten Flurstücke.'],
      ['Rechnet PLOTRA auch die Nutzungsfläche?', 'Ja. Im Beispiel 8.327 m² NUF, 79 % der BGF.'],
      ['Wo stehen die zulässigen Werte?', 'Im Bebauungsplan, falls vorhanden; sonst richtet sich das Maß nach der Umgebung (§ 34 BauGB).'],
    ],
    artikel: ['bebauungsplan-lesen-grz-gfz-berechnen', 'wohnflaeche-berechnen-bgf-nuf', 'paragraf-34-baugb-machbarkeit'],
    produkt: { name: 'Auswerten', href: '/produkt/auswerten/' },
  },
];

export const themaPfad = (slug: string) => `/${slug}/`;
