/*
 * Produktseiten als reine Daten (aus den Next.js-Seiten app/(de)/produkt/* und app/en/product/*).
 * Abschnittstypen: kapitel, karten, abschnitt (groups | items | rows), abstandsflaechen, sonne, laermregel,
 * variantenvergleich, raumausschnitte, formate. Szenen: SzenenBild-`art` in scene, `label` in alt.
 */

const VERGLEICH_DE = [
  ['Bauform', 'zwei L-Formen', 'U-Form', '', false],
  ['GFZ', '2,54', '2,81', '+11 %', true],
  ['BGF', '9.071 m²', '10.036 m²', '+11 %', true],
];
const VERGLEICH_EN = [
  ['Building type', 'two L-shapes', 'U-shape', '', false],
  ['FAR', '2.54', '2.81', '+11 %', true],
  ['GFA', '9,071 m²', '10,036 m²', '+11 %', true],
];

export const PRODUKT = {
  de: [
    {
      key: 'grundstueck',
      slug: 'produkt/grundstueck/',
      nav: 'Grundstück',
      title: 'Grundstück',
      desc: 'Grundstück in PLOTRA: Adresse oder Flurstück wählen, Nachbarbebauung und Bäume in 3D, 13 Karten am Ort, darunter Straßenlärm und Hochwasser.',
      h: ['Das Grundstück', 'mit seinen Geodaten.'],
      lead: 'Leipziger Straße 1, Dresden: drei Flurstücke, 3.566 m². Zu Adresse oder Flurstück lädt PLOTRA Nachbargebäude, Bäume und 13 Karten.',
      hero: { scene: 'flurstuecke', alt: 'Katasterkarte; die Flurstücke 848/a, 849/a und 849 werden gewählt, zusammen 3.566 m²' },
      sections: [
        {
          type: 'kapitel',
          h: ['Karten als Ebenen', 'mit Planungsrecht.'],
          lead: 'Gewässer, Grün, Erschließung, Nutzungen und Planungsrecht am Ort, aus öffentlichen Daten.',
          items: [
            ['Planungsrecht', 'Im Beispiel § 34 BauGB, kein Bebauungsplan. Liegt einer vor, legen Sie ihn als Ebene ab.'],
            ['Lärm und Hochwasser', 'Straßen- und Schienenlärm sowie Hochwassergefahrenflächen als zuschaltbare Ebenen.'],
            ['Eigene Pläne', 'Hochladen und als weitere Ebene ablegen.'],
          ],
          scene: 'schichten',
          dauer: 3400,
          alt: 'Fünf Kartenebenen legen sich übereinander: Gewässer, Grün, Erschließung, Nutzungen, obenauf das Planungsrecht mit dem Grundstück',
        },
        {
          type: 'karten',
          ruhig: true,
          h: ['Die Lage', 'für Fußwege und Stellplätze.'],
          cards: [
            { t: 'Weniger Stellplätze durch die Lage', text: 'Straßenbahn in 70 m, alle fünf Minuten: Nach Dresdner Satzung mindert die Lage den Bedarf, im Beispiel auf 45 Stellplätze.', scene: 'stellplaetze', alt: 'Haltestelle in 70 m mit Takt; Rechnung nach Stellplatzsatzung, im Beispiel 45 Stellplätze' },
            { t: 'Was zu Fuß erreichbar ist', text: 'Fußwege zu Haltestelle, Supermarkt und Kita, gemessen auf dem Wegenetz.', scene: 'erreichbarkeit', delay: 300, alt: 'Umrisse für 5, 10 und 15 Minuten zu Fuß um das Grundstück, darin die Ziele nach Thema' },
          ],
        },
        {
          type: 'abschnitt',
          h: ['Quellen der Karten.', ''],
          lead: 'Auswahl der 13 Karten am Beispielgrundstück, mit Abdeckung und Herausgeber.',
          groups: [
            ['Grundlagen', [['Luftbild', 'weltweit · Mapbox'], ['Topografische Karte', 'bundesweit · BKG'], ['Luftbild Sachsen, DOP 20 cm', 'Sachsen · GeoSN']]],
            ['Kataster', [['Flurstücke Sachsen', 'Sachsen · GeoSN']]],
            ['Umwelt und Risiken', [['Straßenlärm Lden', 'bundesweit · Umweltbundesamt'], ['Straßenlärm nachts, Lnight', 'bundesweit · Umweltbundesamt'], ['Schienenlärm Lden', 'bundesweit · Umweltbundesamt'], ['Hochwassergefahrenflächen', 'bundesweit · BfG'], ['Überschwemmungsgebiete Sachsen', 'Sachsen · LfULG'], ['Starkregengefahr', 'bundesweit · BKG']]],
          ],
        },
      ],
    },
    {
      key: 'baukoerper',
      slug: 'produkt/baukoerper/',
      nav: 'Baukörper',
      title: 'Baukörper',
      desc: 'Baukörper in PLOTRA: Ziel-GFZ vorgeben, U-Form, Zeilen, Winkel, Blockrand oder Punkthaus generieren, Abstandsflächen eingerechnet.',
      h: ['Baukörper', 'aus Parametern generiert.'],
      lead: 'PLOTRA rechnet 128 Varianten mit U-Form, Zeilen, Winkeln oder Punkthäusern und Tiefgarage. Übrig bleiben die, die Abstandsflächen einhalten.',
      hero: { scene: 'modell', dauer: 3600, alt: 'Die gewählte Variante aus zwei L-Formen als Holzmodell auf dem Grundstück' },
      sections: [
        {
          type: 'kapitel',
          h: ['Fünf Bauformen,', 'geprüft auf Abstandsflächen.'],
          lead: 'Sie geben eine Ziel-GFZ vor, PLOTRA setzt die Bauformen auf das Grundstück. Mit der gewählten Form wird weitergerechnet.',
          items: [
            ['Ziel-GFZ', 'Im Beispiel erreichen zwei L-Formen mit fünf bis sechs Geschossen GFZ 2,54.'],
            ['Bauformen', 'U-Form, Zeile, L-Form, O-Form und Punkthaus. Dazu kommen Solitäre in freier Form.'],
            ['Frei weiterzeichnen', 'Baukörper verschieben, aufstocken oder frei zeichnen. Die Kennzahlen rechnen mit.'],
          ],
          scene: 'varianten',
          alt: 'Punkthäuser, Zeilen, Winkel, Blockrand und U-Form mit Hochpunkt erscheinen nacheinander mit Wohnungszahl, GFZ und Abstandsflächen; zwei L-Formen werden gewählt',
        },
        {
          type: 'abstandsflaechen',
          ruhig: true,
          h: ['Abstandsflächen schon im Entwurf.', ''],
          lead: 'Nach Sächsischer Bauordnung 0,4 H, mindestens 3 m. Jeder generierte Baukörper hält sie ein.',
          panel: {
            title: 'Abstandsflächen',
            rows: [['Tiefe', '0,4 H'], ['Mindestens', '3,0 m'], ['Landesrecht', 'SächsBO'], ['Konfliktfläche', '0 m²']],
            check: 'Alle Abstandsflächen eingehalten',
          },
          alt: 'Lageplan der zwei L-Formen mit ihren Abstandsflächen; Haus 1 wird von fünf auf neun Geschosse gezogen, eine Fläche läuft über die Grenze, bei fünf Geschossen halten wieder alle 20 Wände'
        },
      ],
    },
    {
      key: 'grundrisse',
      slug: 'produkt/grundrisse/',
      nav: 'Grundrisse',
      title: 'Grundrisse',
      desc: 'Grundrisse in PLOTRA: generierte, möblierte Typengrundrisse je Hausabschnitt, Rettungswege gemessen, Schlafräume zur ruhigen Seite, vorgeprüft nach Landesbauordnung.',
      h: ['Möblierte Grundrisse', 'für jede Wohnung.'],
      lead: 'PLOTRA generiert je Hausabschnitt einen Typengrundriss mit Wänden, Türen, Fenstern und Möbeln und prüft ihn nach Landesbauordnung vor. Im Beispiel sind es 79 Wohnungen.',
      hero: { scene: 'grundriss', alt: '1. Obergeschoss beider Häuser: Haus 2 wird fertig generiert, dann stehen alle Wohnungen mit Wänden, Türen und Möbeln' },
      sections: [
        {
          type: 'kapitel',
          h: ['Geschosse', 'mit geprüften Rettungswegen.'],
          lead: 'Im 1. Obergeschoss liegen 19 Wohnungen, jede mit gemessenem Rettungsweg.',
          items: [
            ['Rettungswege gemessen', 'Laufweg bis zum Treppenraum, geprüft gegen die zulässigen 35 m.'],
            ['Wohnungsmix je Geschoss', 'Wird das Geschoss neu aufgeteilt, passen sich die Grundrisse an.'],
            ['Landesrecht vom Standort', 'Geprüft nach der Bauordnung des Landes, in dem das Grundstück liegt, hier der Sächsischen.'],
          ],
          scene: 'geschoss',
          alt: '1. Obergeschoss aller Häuser mit 19 Wohnungen nach Zimmerzahl; die Rettungswege zeichnen sich bis zu den Treppenräumen',
        },
        {
          type: 'karten',
          ruhig: true,
          h: ['Wohnungen wählen', 'und im Plan ändern.'],
          cards: [
            { t: 'Wohnung wählen', text: 'Ein Klick zeigt Zimmerzahl, Wohnfläche und den Rettungsweg.', scene: 'wohnung', alt: '1. Obergeschoss beider Häuser mit 19 Wohnungen nach Zimmerzahl; nacheinander werden eine Drei-, eine Zwei- und eine Vierzimmerwohnung gewählt' },
            { t: 'Per Drag & Drop ändern', text: 'Türen, Wände und Möbel verschieben, Flächen und Bewegungsflächen rechnen mit.', scene: 'editor', delay: 300, alt: 'Im Editor wird eine Tür versetzt und ein Bett verschoben; die Bewegungsflächen erscheinen' },
          ],
        },
        {
          type: 'raumausschnitte',
          h: ['Jedes Geschoss', 'in der Mappe.'],
          lead: 'Haus 1 im 1. Obergeschoss, wie es in der Machbarkeitsstudie steht: 13 Wohnungen auf 968 m².',
          items: [
            ['1 Zimmer', '1 · 49,5 m²'],
            ['2 Zimmer', '4 · Ø 60,5 m²'],
            ['3 Zimmer', '5 · Ø 77,2 m²'],
            ['4 Zimmer', '3 · Ø 96,7 m²'],
          ],
          alt: 'Seite der Machbarkeitsstudie: Grundriss von Haus 1 im 1. Obergeschoss, Wohnungen nach Zimmerzahl eingefärbt, daneben die Tabelle mit 13 Wohnungen und 968 m²',
        },
        {
          type: 'laermregel',
          h: ['Schlafen auf der ruhigen Seite.', ''],
          lead: 'PLOTRA liest Landesrecht und Straßenlärm aus dem Standort, hier die Sächsische Bauordnung und die Lärmkarte.',
          panel: {
            title: 'Detaillierte Grundrisse',
            detected: ['Erkannt', [['Landesrecht', 'SächsBO, aus dem Standort'], ['Straßenlärm', 'aus der Lärmkarte'], ['Hauptwindrichtung', 'aus der DWD-Windrose']]],
            quote: 'Straßenlärm wirkt auf die Straßenseite der Häuser: Schlafräume gehen zur ruhigen Seite, Wohnräume dürfen zur Straße. Balkone legt PLOTRA nach der Windrose auf die windabgewandte Seite.',
            check: 'Rechtsprüfung bestanden',
          },
          alt: 'Lageplan: Lärm breitet sich von Leipziger Straße und Hedwigstraße aus, die Fassaden zur Straße färben sich, dahinter liegen Wohnen zur Straße und Schlafen zur ruhigen Seite',
        },
      ],
    },
    {
      key: 'auswerten',
      slug: 'produkt/auswerten/',
      nav: 'Auswerten',
      title: 'Auswerten',
      desc: 'Auswerten in PLOTRA: BGF und NUF nach DIN 277, GFZ, GRZ, Stellplätze, Abstandsflächen 0,4 H, Sonne und Schatten, Variantenvergleich.',
      h: ['GFZ, BGF und Stellplätze', 'am Modell.'],
      lead: 'Nach DIN 277: 9.071 m² BGF, 7.167 m² Nutzfläche, GFZ 2,54, GRZ 0,49. Jede Änderung am Baukörper rechnet PLOTRA neu.',
      hero: { scene: 'wohnungen', dauer: 3600, alt: 'Die zwei L-Formen, die Wohnungen nach Größe eingefärbt wie im Schritt Auswerten der App' },
      sections: [
        {
          type: 'kapitel',
          h: ['Kennzahlen', 'in einer Tabelle.'],
          lead: 'BGF, Nutzfläche, Wohnungsmix und Stellplätze in einer Tabelle, als XLSX für Bauherrn und Amt.',
          items: [
            ['Flächen nach DIN 277', '9.071 m² BGF, davon 7.167 m² Nutzfläche, 79 %.'],
            ['Stellplätze nach Satzung', '45 Stellplätze nach Dresdner Satzung, für 79 Wohnungen.'],
            ['Abstandsflächen', 'Alle eingehalten. Überschneidungen erscheinen als Konflikt.'],
          ],
          scene: 'tabelle',
          alt: 'Tabellenblatt mit Wohnungsmix, Summe, BGF, NUF, GFZ, GRZ und Stellplätzen',
        },
        {
          type: 'sonne',
          h: ['Schatten zu jeder Stunde.', ''],
          lead: 'Im Beispiel der 21. Juni von 8 bis 20 Uhr, Halt um 18 Uhr. In der App werfen auch die Nachbargebäude Schatten, dazu kommen die direkten Sonnenstunden je Fassade.',
          panel: { rows: [['Ansicht', 'Schatten'], ['Datum', '21. Juni'], ['Uhrzeit', '18:00'], ['Weitere Ansicht', 'Direkte Sonnenstunden']] },
          alt: 'Lageplan der zwei L-Formen: Der Schatten wandert am 21. Juni von 8 bis 20 Uhr um die Häuser und hält um 18 Uhr',
        },
        {
          type: 'variantenvergleich',
          h: ['Variantenvergleich.', ''],
          lead: 'Die gewählten L-Formen als Referenz, daneben die U-Form aus der engeren Wahl mit 11 % mehr BGF und GFZ.',
          caption: 'Variantenvergleich Leipziger Straße 1: Variante 1 aus zwei L-Formen als Referenz gegen Variante 2 U-Form',
          cols: ['Kennwert', ['Variante 1', 'L-Formen', 'Referenz'], ['Variante 2', 'U-Form', '']],
          rows: VERGLEICH_DE,
          foot: 'Abweichungen von mehr als 5 % gegenüber der Referenz sind hervorgehoben.',
        },
      ],
    },
    {
      key: 'export',
      slug: 'produkt/export/',
      nav: 'Export',
      title: 'Export',
      desc: 'Export aus PLOTRA: Grundstücksexposé je Variante, A3 oder A4 als PDF, dazu PNG, DXF, Rhino 3DM, OBJ, GLB, IFC und XLSX.',
      h: ['Exposé als PDF,', 'Dateien für CAD und BIM.'],
      lead: 'Das Grundstücksexposé als PDF in A3 oder A4, dazu DXF, 3DM, IFC und XLSX.',
      hero: {
        scene: 'ausgabe',
        alt: 'Exportmenü mit acht Formaten; nacheinander entstehen PDF, DXF, 3DM, IFC und XLSX der Variante 1',
        files: [
          ['PDF', 'Exposé', 'Präsentationsblätter in A3 oder A4'],
          ['DXF', 'Pläne', 'Grundrisse fürs CAD'],
          ['3DM', 'Modell', 'Baukörper für Rhino'],
          ['XLSX', 'Flächen', 'Flächen und Wohnungsmix'],
        ],
      },
      sections: [
        {
          type: 'formate',
          h: ['Formate nach Verwendung.', ''],
          lead: 'Jede Studie lässt sich in diesen Formaten exportieren.',
          // [gruppe, satz, [[name, [formate], inhalt], ...]]
          groups: [
            ['Präsentieren', 'Für Termin, Bauherrn und Gremium.', [
              ['Präsentationsblätter', ['PDF'], 'Grundstücksexposé je Variante, A3 oder A4'],
              ['Kurzbericht', ['PDF'], 'Eine Seite mit 3D-Ansicht und Kennzahlen'],
              ['Bild', ['PNG'], 'Die 3D-Ansicht wie am Bildschirm'],
            ]],
            ['Weiterzeichnen', 'Für CAD und Grafik.', [
              ['Lageplan', ['DXF'], 'Grundstück, Zonen, Gebäude, Stellplätze, Bäume'],
              ['Grundrisse', ['DXF'], 'Wohnungen, Räume und Kerne aller Geschosse'],
            ]],
            ['Modellieren', 'Für Rhino, 3D und BIM.', [
              ['Rhino und 3D', ['3DM', 'OBJ', 'GLB'], 'Gebäude auf Ebenen, georeferenziert; GLB mit den Farben der Ansicht'],
              ['BIM-Modell', ['IFC'], 'IFC4 mit Gebäuden, Geschossen, Wohnungen als Räume und Dächern, georeferenziert'],
            ]],
            ['Rechnen', 'Für Tabellen und Kalkulation.', [
              ['Tabelle', ['XLSX'], 'Drei Blätter: Kennzahlen, Gebäude und Wohnungen'],
            ]],
          ],
        },
      ],
    },
  ],

  en: [
    {
      key: 'grundstueck',
      slug: 'en/product/plot/',
      nav: 'Plot',
      title: 'Plot',
      desc: 'Plot in PLOTRA: choose an address or parcel, neighbouring buildings and trees in 3D, 13 maps on site including road noise and flood risk.',
      h: ['The plot', 'with its geodata.'],
      lead: 'Leipziger Straße 1, Dresden: three parcels, 3,566 m². For an address or parcel, PLOTRA loads neighbouring buildings, trees and 13 maps.',
      hero: { scene: 'flurstuecke', alt: 'Cadastral map; parcels 848/a, 849/a and 849 are selected, together 3,566 m²' },
      sections: [
        {
          type: 'kapitel',
          h: ['Maps as layers', 'with planning law.'],
          lead: 'Water, green, access, uses and planning law on site, from public data.',
          items: [
            ['Planning law', 'In the example § 34 BauGB, no development plan. If there is one, add it as a layer.'],
            ['Noise and flooding', 'Road and rail noise as well as flood hazard areas as switchable layers.'],
            ['Your own plans', 'Upload them and add them as another layer.'],
          ],
          scene: 'schichten',
          dauer: 3400,
          alt: 'Five map layers stack up: water, green, access, uses, and planning law with the plot on top',
        },
        {
          type: 'karten',
          ruhig: true,
          h: ['The location', 'for walking and parking.'],
          cards: [
            { t: 'Fewer parking spots thanks to the location', text: 'Tram 70 m away, every five minutes: under the Dresden bylaw the location lowers the demand, to 45 parking spots in the example.', scene: 'stellplaetze', alt: 'Stop 70 m away with timetable; calculation under the parking bylaw, 45 parking spots in the example' },
            { t: 'What is within walking distance', text: 'Walking routes to the stop, supermarket, school and park, measured on the path network.', scene: 'erreichbarkeit', delay: 300, alt: 'Outlines for 5, 10 and 15 minutes on foot around the plot, with destinations by theme' },
          ],
        },
        {
          type: 'abschnitt',
          h: ['Map sources.', ''],
          lead: 'A selection of the 13 maps at the example plot, with coverage and publisher.',
          groups: [
            ['Basics', [['Aerial image', 'worldwide · Mapbox'], ['Topographic map', 'Germany · BKG'], ['Aerial image Saxony, DOP 20 cm', 'Saxony · GeoSN']]],
            ['Cadastre', [['Parcels Saxony', 'Saxony · GeoSN']]],
            ['Environment and risks', [['Road noise Lden', 'Germany · Federal Environment Agency'], ['Road noise at night, Lnight', 'Germany · Federal Environment Agency'], ['Rail noise Lden', 'Germany · Federal Environment Agency'], ['Flood hazard areas', 'Germany · BfG'], ['Flood zones Saxony', 'Saxony · LfULG'], ['Heavy rain hazard', 'Germany · BKG']]],
          ],
        },
      ],
    },
    {
      key: 'baukoerper',
      slug: 'en/product/massing/',
      nav: 'Massing',
      title: 'Massing',
      desc: 'Massing in PLOTRA: set a target FAR, generate a U-shape, rows, L-shape, perimeter block or point house, with setback areas included.',
      h: ['Massing', 'generated from parameters.'],
      lead: 'PLOTRA calculates 128 options with a U-shape, rows, L-shapes or point houses and an underground garage. The ones that meet the setback areas remain.',
      hero: { scene: 'modell', dauer: 3600, alt: 'The chosen option of two L-shapes as a wood model on the plot' },
      sections: [
        {
          type: 'kapitel',
          h: ['Five building types,', 'checked for setback areas.'],
          lead: 'You set a target FAR, PLOTRA places the building types on the plot. Calculation continues with the type you pick.',
          items: [
            ['Target FAR', 'In the example two L-shapes with five to six floors reach FAR 2.54.'],
            ['Building types', 'U-shape, row, L-shape, O-shape and point house. Free-form solitaires come on top.'],
            ['Keep drawing freely', 'Move buildings, add floors or draw them freely. The figures update.'],
          ],
          scene: 'varianten',
          alt: 'Point houses, rows, L-shape, perimeter block and U-shape with high point appear one after another with units, FAR and setback areas; two L-shapes are selected',
        },
        {
          type: 'abstandsflaechen',
          ruhig: true,
          h: ['Setback areas from the first draft.', ''],
          lead: 'Under the Saxon building code 0.4 H, at least 3 m. Every generated building meets them.',
          panel: {
            title: 'Setback areas',
            rows: [['Depth', '0.4 H'], ['Minimum', '3.0 m'], ['State law', 'SächsBO'], ['Conflict area', '0 m²']],
            check: 'All setback areas met',
          },
          alt: 'Site plan of the two L-shapes with their setback areas; building 1 is pulled from five to nine storeys, one area crosses the boundary, at five storeys all 20 walls comply again',
        },
      ],
    },
    {
      key: 'grundrisse',
      slug: 'en/product/floor-plans/',
      nav: 'Floor plans',
      title: 'Floor plans',
      desc: 'Floor plans in PLOTRA: generated, furnished typical floor plans per building section, escape routes measured, bedrooms on the quiet side, pre-checked against German state building law.',
      h: ['Furnished floor plans', 'for every unit.'],
      lead: 'PLOTRA generates a typical floor plan per building section with walls, doors, windows and furniture and pre-checks it against German state building law. The example has 79 units.',
      hero: { scene: 'grundriss', alt: 'First floor of both buildings: building 2 finishes generating, then all units stand with walls, doors and furniture' },
      sections: [
        {
          type: 'kapitel',
          h: ['Floors', 'with checked escape routes.'],
          lead: 'The first floor has 19 units, each with a measured escape route.',
          items: [
            ['Escape routes measured', 'Route to the staircase, checked against the permitted 35 m.'],
            ['Unit mix per floor', 'If the floor is divided differently, the floor plans adjust.'],
            ['State law from the location', 'Checked against the building code of the German state the plot is in, here Saxony. Building law checks currently cover Germany only.'],
          ],
          scene: 'geschoss',
          alt: 'First floor of all buildings with 19 units by number of rooms; the escape routes to the staircases are drawn',
        },
        {
          type: 'karten',
          ruhig: true,
          h: ['Select units', 'and change them in the plan.'],
          cards: [
            { t: 'Select a unit', text: 'One click shows the room count, living area and escape route.', scene: 'wohnung', alt: 'First floor of both buildings with 19 units by room count; a three-, a two- and a four-room unit are selected in turn' },
            { t: 'Change by drag and drop', text: 'Move doors, walls and furniture, and areas and clearances update.', scene: 'editor', delay: 300, alt: 'In the editor a door is moved and a bed shifted; the clearances appear' },
          ],
        },
        {
          type: 'raumausschnitte',
          h: ['Every storey', 'in the report.'],
          lead: 'Building 1 on the first floor, as it appears in the feasibility study: 13 units on 968 m².',
          items: [
            ['1 room', '1 · 49.5 m²'],
            ['2 rooms', '4 · avg. 60.5 m²'],
            ['3 rooms', '5 · avg. 77.2 m²'],
            ['4 rooms', '3 · avg. 96.7 m²'],
          ],
          alt: 'Page of the feasibility study: floor plan of building 1 on the first floor, units coloured by room count, next to it the table with 13 units and 968 m²',
        },
        {
          type: 'laermregel',
          h: ['Sleeping on the quiet side.', ''],
          lead: 'PLOTRA reads state law and road noise from the location, here the Saxon building code and the noise map.',
          panel: {
            title: 'Detailed floor plans',
            detected: ['Detected', [['State law', 'SächsBO, from the location'], ['Road noise', 'from the noise map'], ['Prevailing wind', 'from the DWD wind rose']]],
            quote: 'Road noise hits the street side of the buildings: bedrooms face the quiet side, living rooms may face the street. The wind direction keeps balconies out of the wind.',
            check: 'Legal check passed',
          },
          alt: 'Site plan: noise spreads from Leipziger Straße and Hedwigstraße, the façades facing the street change colour, behind them living rooms face the street and bedrooms the quiet side',
        },
      ],
    },
    {
      key: 'auswerten',
      slug: 'en/product/review/',
      nav: 'Review',
      title: 'Review',
      desc: 'Review in PLOTRA: GFA and NIA under DIN 277, FAR, GRZ, parking spots, setback areas 0.4 H, sun and shadow, scenario comparison.',
      h: ['FAR, GFA and parking', 'on the model.'],
      lead: 'Under DIN 277: 9,071 m² GFA, 7,167 m² net internal area, FAR 2.54, GRZ 0.49. PLOTRA recalculates with every change to the massing.',
      hero: { scene: 'wohnungen', dauer: 3600, alt: 'The two L-shapes, units coloured by size as in the app\'s Review step' },
      sections: [
        {
          type: 'kapitel',
          h: ['Key figures', 'in one table.'],
          lead: 'GFA, net internal area, unit mix and parking in one table, as XLSX for the client and the authority.',
          items: [
            ['Areas under DIN 277', '9,071 m² GFA, of which 7,167 m² net internal area, 79 %.'],
            ['Parking under the bylaw', '45 parking spots under the Dresden bylaw, for 79 units.'],
            ['Setback areas', 'All met. Overlaps appear as conflicts.'],
          ],
          scene: 'tabelle',
          alt: 'Spreadsheet with unit mix, total, GFA, NIA, FAR, GRZ and parking spots',
        },
        {
          type: 'kapitel',
          ruhig: true,
          h: ['Shadow at any hour,', 'with the neighbouring buildings.'],
          lead: 'Sun and shadow for any day and time, plus the direct sun hours per facade.',
          items: [
            ['Shadow', 'Any date and time, e.g. 21 June at 6 pm.'],
            ['Sun hours', 'Direct sun hours per facade, for daylight and balconies.'],
            ['Neighbours included', 'Neighbouring buildings and trees from public 3D data.'],
          ],
          scene: 'schatten',
          alt: 'Site plan of the two L-shapes: on 21 June the shadow moves around the buildings from 8 am to 8 pm and pauses at 6 pm',
        },
        {
          type: 'variantenvergleich',
          h: ['Scenario comparison.', ''],
          lead: 'The chosen L-shapes as the reference, next to the U-shape from the shortlist with 11 % more GFA and FAR.',
          caption: 'Scenario comparison Leipziger Straße 1: scenario 1 of two L-shapes as reference against scenario 2 U-shape',
          cols: ['Figure', ['Scenario 1', 'L-shapes', 'Reference'], ['Scenario 2', 'U-shape', '']],
          rows: VERGLEICH_EN,
          foot: 'Differences of more than 5 % from the reference are highlighted.',
        },
      ],
    },
    {
      key: 'export',
      slug: 'en/product/export/',
      nav: 'Export',
      title: 'Export',
      desc: 'Export from PLOTRA: a site report per scenario, A3 or A4 as PDF, plus PNG, DXF, Rhino 3DM, OBJ, GLB, IFC and XLSX.',
      h: ['Site report as PDF,', 'files for CAD and BIM.'],
      lead: 'The site report as a PDF in A3 or A4, plus DXF, 3DM, IFC and XLSX.',
      hero: {
        scene: 'ausgabe',
        alt: 'Export menu with eight formats; PDF, DXF, 3DM, IFC and XLSX of option 1 are created in turn',
        files: [
          ['PDF', 'Site report', 'Presentation sheets in A3 or A4'],
          ['DXF', 'Plans', 'Floor plans for CAD'],
          ['3DM', 'Model', 'Massing for Rhino'],
          ['XLSX', 'Areas', 'Areas and unit mix'],
        ],
      },
      sections: [
        {
          type: 'formate',
          h: ['Formats by use.', ''],
          lead: 'Every study can be exported in these formats.',
          groups: [
            ['Present', 'For meetings, clients and committees.', [
              ['Presentation sheets', ['PDF'], 'Site report per scenario, A3 or A4'],
              ['Short report', ['PDF'], 'One page with 3D view and statistics'],
              ['Image', ['PNG'], 'The 3D view as on screen'],
            ]],
            ['Keep drawing', 'For CAD and graphics.', [
              ['Site plan', ['DXF'], 'Plot, zones, buildings, parking spots, trees'],
              ['Floor plans', ['DXF'], 'Units, rooms and cores of all floors'],
            ]],
            ['Model', 'For Rhino, 3D and BIM.', [
              ['Rhino and 3D', ['3DM', 'OBJ', 'GLB'], 'Buildings on layers, georeferenced; GLB with the colours of the view'],
              ['BIM model', ['IFC'], 'IFC4 with buildings, storeys, units as spaces and roofs, georeferenced'],
            ]],
            ['Calculate', 'For spreadsheets and cost planning.', [
              ['Spreadsheet', ['XLSX'], 'Three sheets: statistics, buildings and units'],
            ]],
          ],
        },
      ],
    },
  ],
};
