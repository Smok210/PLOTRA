/*
 * Produktseiten als reine Daten (aus den Next.js-Seiten app/(de)/produkt/* und app/en/product/*).
 * Abschnittstypen: kapitel, karten, abschnitt (groups | items | rows), abstandsflaechen, sonne, laermregel,
 * variantenvergleich, raumausschnitte, formate. Szenen: SzenenBild-`art` in scene, `label` in alt.
 */

const VERGLEICH_DE = [
  ['Geschosse', 'IV–VIII', 'VI–VIII', 'höher', true],
  ['GFZ', '2,97', '2,70', '−9 %', true],
  ['BGF', '10.581 m²', '9.628 m²', '−9 %', true],
  ['Wohnungen', '100', '99', '−1', false],
  ['Ø Wohnungsgröße', '67 m²', '61 m²', '−6 m²', true],
  ['1 Zimmer', '7 · 7 %', '16 · 16 %', '+9 Pkt.', true],
  ['2 Zimmer', '43 · 43 %', '40 · 40 %', '−3 Pkt.', false],
  ['3 Zimmer', '39 · 39 %', '38 · 38 %', '−1 Pkt.', false],
  ['4 Zimmer', '11 · 11 %', '5 · 5 %', '−6 Pkt.', true],
  ['Stellplätze', '59', '51', '−8', true],
];
const VERGLEICH_EN = [
  ['Floors', 'IV–VIII', 'VI–VIII', 'higher', true],
  ['FAR', '2.97', '2.70', '−9 %', true],
  ['GFA', '10,581 m²', '9,628 m²', '−9 %', true],
  ['Units', '100', '99', '−1', false],
  ['Avg. unit size', '67 m²', '61 m²', '−6 m²', true],
  ['1 room', '7 · 7 %', '16 · 16 %', '+9 pts', true],
  ['2 rooms', '43 · 43 %', '40 · 40 %', '−3 pts', false],
  ['3 rooms', '39 · 39 %', '38 · 38 %', '−1 pts', false],
  ['4 rooms', '11 · 11 %', '5 · 5 %', '−6 pts', true],
  ['Parking spots', '59', '51', '−8', true],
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
          h: ['Alle Karten als Ebenen.', 'Obenauf das Planungsrecht.'],
          lead: 'Gewässer, Grün, Erschließung, Nutzungen und Planungsrecht am Ort, aus öffentlichen Daten.',
          items: [
            ['Planungsrecht', 'Im Beispiel § 34 BauGB, kein Bebauungsplan. Liegt einer vor, legen Sie ihn als Ebene ab.'],
            ['Lärm und Hochwasser', 'Straßen- und Schienenlärm sowie Hochwassergefahrenflächen als zuschaltbare Ebenen.'],
            ['Eigene Pläne', 'Eigene Pläne laden Sie als weitere Ebene hoch.'],
          ],
          scene: 'schichten',
          dauer: 3400,
          alt: 'Fünf Kartenebenen legen sich übereinander: Gewässer, Grün, Erschließung, Nutzungen, obenauf das Planungsrecht mit dem Grundstück',
        },
        {
          type: 'karten',
          ruhig: true,
          h: ['Was die Lage bedeutet.', 'Zu Fuß und für Stellplätze.'],
          cards: [
            { t: 'Weniger Stellplätze durch die Lage', text: 'Straßenbahn in 77 m, alle fünf Minuten: Nach Dresdner Satzung sinkt der Bedarf von 80 auf 46 Stellplätze.', scene: 'stellplaetze', alt: 'Haltestelle in 77 m mit Takt; Rechnung nach Stellplatzsatzung von 80 auf 46 Stellplätze' },
            { t: 'Was zu Fuß erreichbar ist', text: 'Fußwege zu Haltestelle, Supermarkt, Schule und Park, gemessen auf dem Wegenetz.', scene: 'erreichbarkeit', delay: 300, alt: 'Umrisse für 5, 10 und 15 Minuten zu Fuß um das Grundstück, darin die Ziele nach Thema' },
          ],
        },
        {
          type: 'abschnitt',
          h: ['Jede Karte mit Quelle.', ''],
          lead: 'Auswahl der 13 Karten am Beispielgrundstück. Eigene Pläne laden Sie als weitere Ebene hoch.',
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
      lead: 'Ziel-GFZ 3,0, erreicht 2,97: PLOTRA setzt U-Form, Zeilen, Winkel oder Punkthaus mit Abstandsflächen und Tiefgarage. Danach verschieben, stocken oder zeichnen Sie jeden Baukörper frei.',
      hero: { scene: 'modell', dauer: 3600, alt: 'Die U-Form mit Hochpunkt baut sich Geschoss für Geschoss auf, mit Fenstern, Schaufenstern im Erdgeschoss und Balkonen' },
      sections: [
        {
          type: 'kapitel',
          h: ['Fünf Bauformen,', 'jede gegen die Abstandsflächen geprüft.'],
          lead: 'Ziel-GFZ vorgeben, PLOTRA setzt die Bauformen auf das Grundstück. Sie wählen eine, PLOTRA rechnet weiter.',
          items: [
            ['Ziel-GFZ', 'Ziel 3,0, mit der U-Form erreicht 2,97 bei vier bis acht Geschossen.'],
            ['Bauformen', 'U-Form, Zeile, L-Form, O-Form, Punkt und Solitär in freier Form.'],
            ['Frei weiterzeichnen', 'Verschieben, stocken oder zeichnen Sie jeden Baukörper frei; die Zahlen rechnen mit.'],
          ],
          scene: 'varianten',
          alt: 'Punkthäuser, Zeilen, Winkel, Blockrand und U-Form mit Hochpunkt erscheinen nacheinander mit Wohnungszahl, GFZ und Abstandsflächen; die U-Form wird gewählt',
        },
        {
          type: 'abstandsflaechen',
          ruhig: true,
          h: ['Abstandsflächen schon im Entwurf.', ''],
          lead: '0,4 H, mindestens 3 m nach Sächsischer Bauordnung. Jeder generierte Baukörper hält sie ein, bevor Sie auswerten.',
          panel: {
            title: 'Abstandsflächen',
            rows: [['Tiefe', '0,4 H'], ['Mindestens', '3,0 m'], ['Landesrecht', 'SächsBO'], ['Geprüft', '18 Flächen'], ['Konfliktfläche', '0 m²']],
            check: 'Alle 18 Flächen eingehalten',
          },
          alt: 'Ausschnitt aus PLOTRA: die U-Form mit vier bis acht Geschossen, um sie herum die gestrichelten Abstandsflächen auf dem Grundstück',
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
      lead: 'PLOTRA generiert je Hausabschnitt einen Typengrundriss mit Wänden, Türen, Fenstern und Möbeln und prüft ihn nach Landesbauordnung vor. Im Beispiel 100 Wohnungen, im Mittel 67 m².',
      hero: { scene: 'grundriss', alt: 'Grundriss von Bauteil 1 im 1. Obergeschoss zeichnet sich: vier Wohnungen mit zwei und drei Zimmern, möbliert und beschriftet' },
      sections: [
        {
          type: 'kapitel',
          h: ['Jedes Geschoss', 'mit Rettungswegen geprüft.'],
          lead: 'Im 1. Obergeschoss 24 Wohnungen: eine mit einem Zimmer, elf mit zwei, zehn mit drei, zwei mit vier. Für jede misst PLOTRA den Rettungsweg bis zum Treppenraum.',
          items: [
            ['Rettungswege gemessen', 'Der längste Weg im Beispiel misst 21,7 m bei zulässigen 35 m.'],
            ['Wohnungsmix je Geschoss', 'Teilen Sie das Geschoss neu auf, folgen die Grundrisse.'],
            ['Landesrecht vom Standort', 'Geprüft nach der Bauordnung des Landes, in dem das Grundstück liegt, hier der Sächsischen.'],
          ],
          scene: 'geschoss',
          alt: '1. Obergeschoss der U-Form mit 24 Wohnungen nach Zimmerzahl; die Rettungswege zeichnen sich bis zu den Treppenräumen',
        },
        {
          type: 'karten',
          ruhig: true,
          h: ['Wählen und ändern.', 'Direkt im Plan.'],
          cards: [
            { t: 'Wohnung wählen', text: 'Ein Klick zeigt Zimmer, Wohnfläche und jeden Raum.', scene: 'wohnung', alt: 'Wohnung 1 wird gewählt: 3 Zimmer, 75,5 m² Wohnfläche, Räume mit Flächen' },
            { t: 'Per Drag & Drop ändern', text: 'Türen, Wände und Möbel verschieben. Flächen und Bewegungsflächen rechnen mit.', scene: 'editor', delay: 300, alt: 'Im Editor wird eine Tür versetzt und ein Bett verschoben; die Bewegungsflächen erscheinen' },
          ],
        },
        {
          type: 'raumausschnitte',
          h: ['Jeder Raum mit Fläche.', ''],
          lead: 'Ausschnitte aus Bauteil 1 im 1. Obergeschoss, alle im gleichen Maßstab: Wohnküche, Bad und Zimmer, Treppenhaus mit Aufzug, zwei Schlafzimmer.',
          items: [
            ['Wohnküche', '26,0 m²', 'Grundrissausschnitt: Wohnküche mit 26,0 m², Küchenzeile und Esstisch'],
            ['Bad und Zimmer', '5,3 m² · 11,5 m²', 'Grundrissausschnitt: Bad mit 5,3 m² und Zimmer mit 11,5 m², davor die Diele'],
            ['Treppenhaus', 'mit Aufzug', 'Grundrissausschnitt: Treppenhaus mit Treppe und Aufzug'],
            ['Zwei Schlafzimmer', '17,3 m² · 16,0 m²', 'Grundrissausschnitt: zwei Schlafzimmer mit 17,3 m² und 16,0 m²'],
          ],
        },
        {
          type: 'laermregel',
          h: ['Schlafen auf der ruhigen Seite.', ''],
          lead: 'Landesrecht und Straßenlärm liest PLOTRA aus dem Standort, hier Sächsische Bauordnung und Lärmkarte. Schlafräume liegen zur ruhigen Seite, Wohnräume dürfen zur Straße.',
          panel: {
            title: 'Detaillierte Grundrisse',
            detected: ['Erkannt', [['Landesrecht', 'SächsBO, aus dem Standort'], ['Straßenlärm', 'aus der Lärmkarte'], ['Hauptwindrichtung', 'aus der DWD-Windrose']]],
            quote: 'Straßenlärm wirkt auf die Außenseite der U-Form: Schlafräume gehen zur ruhigen Seite, Wohnräume dürfen zur Straße. Die Windrichtung hält Balkone aus dem Wind.',
            check: 'Rechtsprüfung bestanden',
          },
          alt: 'Ausschnitt aus einem Grundriss in PLOTRA: Wohnküche 35,2 m², Bad 4,3 m², Schlafen 15,2 m², Diele, Treppenhaus mit Aufzug',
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
      lead: 'Nach DIN 277: 10.581 m² BGF, 8.329 m² Nutzfläche, GFZ 2,97, GRZ 0,57. Jede Änderung am Baukörper rechnet PLOTRA neu.',
      hero: { scene: 'wohnungen', dauer: 3600, alt: 'Die U-Form baut sich auf, die Fassaden nach Wohnungsgröße eingefärbt wie im Schritt Auswerten der App' },
      sections: [
        {
          type: 'kapitel',
          h: ['Jede Zahl', 'in einer Tabelle.'],
          lead: 'Von der BGF bis zur Nutzfläche, dazu Wohnungsmix und Stellplätze. Die Tabelle geht als XLSX an Bauherrn und Amt.',
          items: [
            ['Flächen nach DIN 277', '10.581 m² BGF, davon 8.329 m² Nutzfläche, 79 %.'],
            ['Stellplätze nach Satzung', 'Bedarf 46 nach Dresdner Satzung, 59 in der Tiefgarage.'],
            ['Abstandsflächen', 'Alle 18 Flächen eingehalten, Überschneidungen zeigt die Szene als Konflikt.'],
          ],
          scene: 'tabelle',
          alt: 'Tabellenblatt mit Wohnungsmix, Summe, BGF, NUF, GFZ, GRZ und Stellplätzen',
        },
        {
          type: 'sonne',
          h: ['Schatten zu jeder Stunde.', ''],
          lead: 'Im Bild der 21. Juni, 18 Uhr, mit der echten Nachbarbebauung. Dazu die direkten Sonnenstunden je Fassade.',
          image: '/img/app/sonne-buehne.jpg',
          panel: { rows: [['Ansicht', 'Schatten'], ['Datum', '21. Juni'], ['Uhrzeit', '18:00'], ['Weitere Ansicht', 'Direkte Sonnenstunden']] },
          alt: 'PLOTRA: Schattenwurf der U-Form und der Nachbarbebauung am 21. Juni um 18 Uhr',
        },
        {
          type: 'variantenvergleich',
          h: ['Varianten gegen eine Referenz.', ''],
          lead: 'Zeilen gegen U-Form: 9 % weniger BGF, 9 Prozentpunkte mehr Einzimmerwohnungen. Abweichungen über 5 % sind hervorgehoben.',
          caption: 'Variantenvergleich Leipziger Straße 1: Variante 1 U-Form als Referenz gegen Variante 2 Zeilen',
          cols: ['Kennwert', ['Variante 1', 'U-Form', 'Referenz'], ['Variante 2', 'Zeilen', '']],
          rows: VERGLEICH_DE,
          foot: 'Abweichungen von mehr als 5 % gegenüber der Referenz sind hervorgehoben, beim Wohnungsmix ab 5 Prozentpunkten.',
        },
      ],
    },
    {
      key: 'export',
      slug: 'produkt/export/',
      nav: 'Export',
      title: 'Export',
      desc: 'Export aus PLOTRA: Grundstücksexposé je Variante, A3 oder A4 als PDF, dazu PNG, SVG, DXF, Rhino 3DM, OBJ, GLB, IFC und XLSX.',
      h: ['Das Exposé für den Termin.', 'Und Dateien für Ihre Programme.'],
      lead: 'Das Grundstücksexposé als PDF in A3 oder A4. Dazu DXF, 3DM, IFC und XLSX für Ihre eigenen Programme.',
      hero: {
        component: 'AusgabeFenster',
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
          h: ['Formate für Ihre Programme.', ''],
          lead: 'Alle Exporte ab dem Tarif Pro, 79 € im Monat. Im Tarif Free bleibt die Studie in PLOTRA.',
          // [gruppe, satz, [[name, [formate], inhalt], ...]]
          groups: [
            ['Präsentieren', 'Für Termin, Bauherrn und Gremium.', [
              ['Präsentationsblätter', ['PDF'], 'Grundstücksexposé je Variante, A3 oder A4'],
              ['Kurzbericht', ['PDF'], 'Eine Seite mit 3D-Ansicht und Kennzahlen'],
              ['Bild', ['PNG'], 'Die 3D-Ansicht wie am Bildschirm'],
            ]],
            ['Weiterzeichnen', 'Für CAD und Grafik.', [
              ['Lageplan', ['DXF', 'SVG'], 'Grundstück, Zonen, Gebäude, Stellplätze, Bäume'],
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
          h: ['Every map as a layer.', 'Planning law on top.'],
          lead: 'Water, green, access, uses and planning law on site, from public data.',
          items: [
            ['Planning law', 'In the example § 34 BauGB, no development plan. If there is one, add it as a layer.'],
            ['Noise and flooding', 'Road and rail noise as well as flood hazard areas as switchable layers.'],
            ['Your own plans', 'Upload your own plans as another layer.'],
          ],
          scene: 'schichten',
          dauer: 3400,
          alt: 'Five map layers stack up: water, green, access, uses, and planning law with the plot on top',
        },
        {
          type: 'karten',
          ruhig: true,
          h: ['What the location means.', 'On foot and for parking.'],
          cards: [
            { t: 'Fewer parking spots thanks to the location', text: 'Tram 77 m away, every five minutes: under the Dresden bylaw the demand drops from 80 to 46 parking spots.', scene: 'stellplaetze', alt: 'Stop 77 m away with timetable; calculation under the parking bylaw from 80 to 46 parking spots' },
            { t: 'What is within walking distance', text: 'Walking routes to the stop, supermarket, school and park, measured on the path network.', scene: 'erreichbarkeit', delay: 300, alt: 'Outlines for 5, 10 and 15 minutes on foot around the plot, with destinations by theme' },
          ],
        },
        {
          type: 'abschnitt',
          h: ['Every map with its source.', ''],
          lead: 'A selection of the 13 maps at the example plot. Upload your own plans as another layer.',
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
      lead: 'Target FAR 3.0, achieved 2.97: PLOTRA places a U-shape, rows, an L-shape or point houses with setback areas and an underground garage. Then move, add floors to or freely draw every building.',
      hero: { scene: 'modell', dauer: 3600, alt: 'The U-shape with high point builds up floor by floor, with windows, shop windows on the ground floor and balconies' },
      sections: [
        {
          type: 'kapitel',
          h: ['Five building types,', 'each checked against the setback areas.'],
          lead: 'Set a target FAR and PLOTRA places the building types on the plot. You pick one, PLOTRA keeps calculating.',
          items: [
            ['Target FAR', 'Target 3.0, reached 2.97 with the U-shape at four to eight floors.'],
            ['Building types', 'U-shape, row, L-shape, O-shape, point house and free-form solitaire.'],
            ['Keep drawing freely', 'Move, add floors to or freely draw every building; the figures update.'],
          ],
          scene: 'varianten',
          alt: 'Point houses, rows, L-shape, perimeter block and U-shape with high point appear one after another with units, FAR and setback areas; the U-shape is selected',
        },
        {
          type: 'abstandsflaechen',
          ruhig: true,
          h: ['Setback areas from the first draft.', ''],
          lead: '0.4 H, at least 3 m under the Saxon building code. Every generated building meets them before you review.',
          panel: {
            title: 'Setback areas',
            rows: [['Depth', '0.4 H'], ['Minimum', '3.0 m'], ['State law', 'SächsBO'], ['Checked', '18 areas'], ['Conflict area', '0 m²']],
            check: 'All 18 areas met',
          },
          // EN: Lageplan als Vektor (Lageplan abstand), alt = aria-label
          alt: 'Site plan: the U-shape with six sections from IV to VIII floors, around it the setback areas on the plot',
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
      lead: 'PLOTRA generates a typical floor plan per building section with walls, doors, windows and furniture and pre-checks it against German state building law. In the example 100 units, 67 m² on average.',
      hero: { scene: 'grundriss', alt: 'The floor plan of section 1 on the first floor is drawn: four units with two and three rooms, furnished and labelled' },
      sections: [
        {
          type: 'kapitel',
          h: ['Every floor', 'checked for escape routes.'],
          lead: '24 units on the first floor: one with one room, eleven with two, ten with three, two with four. For each, PLOTRA measures the escape route to the staircase.',
          items: [
            ['Escape routes measured', 'The longest route in the example is 21.7 m, 35 m are permitted.'],
            ['Unit mix per floor', 'Divide the floor differently and the floor plans follow.'],
            ['State law from the location', 'Checked against the building code of the German state the plot is in, here Saxony. Building law checks currently cover Germany only.'],
          ],
          scene: 'geschoss',
          alt: 'First floor of the U-shape with 24 units by number of rooms; the escape routes to the staircases are drawn',
        },
        {
          type: 'karten',
          ruhig: true,
          h: ['Select and change.', 'Right in the plan.'],
          cards: [
            { t: 'Select a unit', text: 'One click shows rooms, living area and every space.', scene: 'wohnung', alt: 'Unit 1 is selected: 3 rooms, 75.5 m² living area, rooms with areas' },
            { t: 'Change by drag and drop', text: 'Move doors, walls and furniture. Areas and clearances update as you go.', scene: 'editor', delay: 300, alt: 'In the editor a door is moved and a bed shifted; the clearances appear' },
          ],
        },
        {
          type: 'raumausschnitte',
          h: ['Every room with its area.', ''],
          lead: 'Details from section 1 on the first floor, all at the same scale: living/kitchen, bath and room, staircase with lift, two bedrooms.',
          items: [
            ['Living/kitchen', '26.0 m²', 'Floor plan detail: living/kitchen with 26.0 m², kitchen run and dining table'],
            ['Bath and room', '5.3 m² · 11.5 m²', 'Floor plan detail: bath with 5.3 m² and room with 11.5 m², the hall in front'],
            ['Staircase', 'with lift', 'Floor plan detail: staircase with stairs and lift'],
            ['Two bedrooms', '17.3 m² · 16.0 m²', 'Floor plan detail: two bedrooms with 17.3 m² and 16.0 m²'],
          ],
        },
        {
          type: 'laermregel',
          h: ['Sleeping on the quiet side.', ''],
          lead: 'PLOTRA reads state law and road noise from the location, here the Saxon building code and the noise map. Bedrooms face the quiet side, living rooms may face the street.',
          panel: {
            title: 'Detailed floor plans',
            detected: ['Detected', [['State law', 'SächsBO, from the location'], ['Road noise', 'from the noise map'], ['Prevailing wind', 'from the DWD wind rose']]],
            quote: 'Road noise hits the outside of the U-shape: bedrooms face the quiet side, living rooms may face the street. The wind direction keeps balconies out of the wind.',
            check: 'Legal check passed',
          },
          // EN: statt Planausschnitt die SzenenBild-Szene 'grundriss'
          scene: 'grundriss',
          alt: 'Floor plan of section 1 on the first floor: four units with two and three rooms, furnished and labelled',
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
      lead: 'Under DIN 277: 10,581 m² GFA, 8,329 m² net internal area, FAR 2.97, GRZ 0.57. PLOTRA recalculates with every change to the massing.',
      hero: { scene: 'wohnungen', dauer: 3600, alt: 'The U-shape builds up, facades coloured by unit size as in the app\'s Review step' },
      sections: [
        {
          type: 'kapitel',
          h: ['Every figure', 'in one table.'],
          lead: 'From GFA to net internal area, plus unit mix and parking. The table goes to the client and the authority as XLSX.',
          items: [
            ['Areas under DIN 277', '10,581 m² GFA, of which 8,329 m² net internal area, 79 %.'],
            ['Parking under the bylaw', 'Demand 46 under the Dresden bylaw, 59 in the underground garage.'],
            ['Setback areas', 'All 18 areas met; the scene shows overlaps as conflicts.'],
          ],
          scene: 'tabelle',
          alt: 'Spreadsheet with unit mix, total, GFA, NIA, FAR, GRZ and parking spots',
        },
        {
          type: 'kapitel',
          ruhig: true,
          h: ['Shadow at any hour.', 'With the real neighbours.'],
          lead: 'Sun and shadow for any day and time, with the real neighbouring buildings, plus the direct sun hours per facade.',
          items: [
            ['Shadow', 'Any date and time, e.g. 21 June at 6 pm.'],
            ['Sun hours', 'Direct sun hours per facade, for daylight and balconies.'],
            ['Neighbours included', 'Neighbouring buildings and trees from public 3D data.'],
          ],
          scene: 'modell',
          dauer: 3000,
          alt: 'The U-shape with high point and its shadow among the neighbouring buildings',
        },
        {
          type: 'variantenvergleich',
          h: ['Scenarios against a reference.', ''],
          lead: 'Rows against U-shape: 9 % less GFA, 9 percentage points more one-room units. Differences above 5 % are highlighted.',
          caption: 'Scenario comparison Leipziger Straße 1: scenario 1 U-shape as reference against scenario 2 rows',
          cols: ['Figure', ['Scenario 1', 'U-shape', 'Reference'], ['Scenario 2', 'Rows', '']],
          rows: VERGLEICH_EN,
          foot: 'Differences of more than 5 % from the reference are highlighted, for the unit mix from 5 percentage points.',
        },
      ],
    },
    {
      key: 'export',
      slug: 'en/product/export/',
      nav: 'Export',
      title: 'Export',
      desc: 'Export from PLOTRA: a site report per scenario, A3 or A4 as PDF, plus PNG, SVG, DXF, Rhino 3DM, OBJ, GLB, IFC and XLSX.',
      h: ['The site report for the meeting.', 'And files for your software.'],
      lead: 'The site report as a PDF in A3 or A4. Plus DXF, 3DM, IFC and XLSX for your own software.',
      hero: {
        component: 'AusgabeFenster',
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
          h: ['Formats for your software.', ''],
          lead: 'All exports from the Pro plan, €79 per month. On the Free plan the study stays in PLOTRA.',
          groups: [
            ['Present', 'For meetings, clients and committees.', [
              ['Presentation sheets', ['PDF'], 'Site report per scenario, A3 or A4'],
              ['Short report', ['PDF'], 'One page with 3D view and statistics'],
              ['Image', ['PNG'], 'The 3D view as on screen'],
            ]],
            ['Keep drawing', 'For CAD and graphics.', [
              ['Site plan', ['DXF', 'SVG'], 'Plot, zones, buildings, parking spots, trees'],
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
