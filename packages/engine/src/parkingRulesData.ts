// ERZEUGT von scripts/gen-parking-rules.mjs aus data/parking/*.json – nicht von Hand ändern.
// 41 Gemeinden, 16 Länder; am Rechtstext geprüft: 35.
import type { ParkingRule } from './parkingDemand.js';

export const PARKING_RULES_DATA: readonly ParkingRule[] = [
  {
    "id": "aachen",
    "scope": "municipality",
    "name": "Aachen",
    "land": "NW",
    "ags": "05334002",
    "source": {
      "title": "Stellplatzsatzung Aachen",
      "date": "23.06.2025, in Kraft 01.08.2025",
      "url": "https://offenedaten.aachen.de/dataset/1879ba2f-fdd3-4497-b00c-2b080b3aaa76/resource/a3a0fcdc-5a04-47de-bb89-113da7fc6d7b/download/stellplatzsatzung-der-stadt-aachen.pdf",
      "ref": "Anlage 1 Nr. 1.3"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 24.99,
        "perUnit": 0.6
      },
      {
        "maxUnitArea": 50,
        "perUnit": 0.7
      },
      {
        "maxUnitArea": 65,
        "perUnit": 0.8
      },
      {
        "maxUnitArea": 80,
        "perUnit": 0.9
      },
      {
        "maxUnitArea": 95,
        "perUnit": 1
      },
      {
        "maxUnitArea": 110,
        "perUnit": 1.1
      },
      {
        "maxUnitArea": 125,
        "perUnit": 1.3
      },
      {
        "maxUnitArea": 155,
        "perUnit": 1.6
      },
      {
        "maxUnitArea": null,
        "perUnit": 2.1
      }
    ],
    "subsidized": {
      "factor": 0.8,
      "ref": "Anlage 1 Nr. 1.4"
    },
    "zones": [
      {
        "id": "i",
        "label": "Gebietszone I",
        "factor": 0.5,
        "criteria": "Karte Anlage 2 und Flurstücksliste Anlage 3 (Open Data)"
      },
      {
        "id": "ii",
        "label": "Gebietszone II",
        "factor": 0.75,
        "criteria": "Karte Anlage 2/Flurstücksliste; teilweise in Zone II: Nachweis der Erreichbarkeit"
      },
      {
        "id": "iii",
        "label": "Gebietszone III",
        "factor": 1,
        "criteria": "übriges Stadtgebiet"
      }
    ],
    "reductions": [
      {
        "id": "rad-dach",
        "kind": "bikeSubstitution",
        "label": "Überdachte Fahrradabstellplätze",
        "condition": "dauerhafte Überdachung aller notwendigen Fahrradplätze (anteilig); vordefinierte Maßnahmen zusammen max. 20 %",
        "pctRange": [
          0,
          5
        ],
        "byRight": false,
        "ref": "Anlage 4 Nr. 1a"
      },
      {
        "id": "rad-abschliessbar",
        "kind": "bikeSubstitution",
        "label": "Abschließbare Fahrradabstellplätze",
        "condition": "dauerhaft abschließbar, nicht öffentlich zugänglich (anteilig)",
        "pctRange": [
          0,
          5
        ],
        "byRight": false,
        "ref": "Anlage 4 Nr. 1b"
      },
      {
        "id": "rad-reparatur",
        "kind": "bikeSubstitution",
        "label": "Fahrradreparaturstation",
        "condition": "Station mit Mindestausstattung, dauerhaft",
        "pct": 2,
        "byRight": false,
        "ref": "Anlage 4 Nr. 1c"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Carsharingstation",
        "condition": "nur Wohnen; öffentlich zugänglich, Anbieter nach CsG, 10 Jahre; ≤ 100 m bis 20 %, 100–300 m bis 10 %",
        "replaces": 5,
        "maxSharePct": 20,
        "byRight": false,
        "ref": "Anlage 4 Nr. 2"
      },
      {
        "id": "pedelec",
        "kind": "bikeSubstitution",
        "label": "Pedelec-Verleihstation",
        "condition": "im städtischen System, ≤ 150 m; je 6 Stationsplätze (3 Pedelecs) 1 Stellplatz; 10 Jahre",
        "pctRange": [
          0,
          7.5
        ],
        "byRight": false,
        "ref": "Anlage 4 Nr. 3"
      },
      {
        "id": "lastenpedelec",
        "kind": "bikeSubstitution",
        "label": "Lastenpedelec-Verleih",
        "condition": "nur Wohnen, auf dem Grundstück; je 2 Lastenpedelecs 1 Stellplatz; 10 Jahre",
        "pctRange": [
          0,
          7.5
        ],
        "byRight": false,
        "ref": "Anlage 4 Nr. 4"
      },
      {
        "id": "ticket-parkraum",
        "kind": "mobilityConcept",
        "label": "ÖPNV-Vollticket + Parkraumbewirtschaftung",
        "condition": "Parkticket mind. doppelt so teuer wie Ticket-Eigenanteil; 10 Jahre; nicht für Besucheranteil",
        "pct": 20,
        "byRight": false,
        "ref": "Anlage 4 Nr. 5"
      },
      {
        "id": "solidarticket",
        "kind": "mobilityConcept",
        "label": "Solidarfinanziertes ÖPNV-Vollticket",
        "condition": "von allen Nutzenden finanziert (z. B. Semesterticket); 10 Jahre",
        "pct": 20,
        "byRight": false,
        "ref": "Anlage 4 Nr. 6"
      },
      {
        "id": "mobilitaetskonzept",
        "kind": "mobilityConcept",
        "label": "Individuelles Mobilitätskonzept",
        "condition": "qualifiziertes Ingenieurbüro, Evaluierungskonzept, jährlicher Nachweis",
        "pctRange": [
          0,
          40
        ],
        "byRight": false,
        "ref": "Anlage 5"
      }
    ],
    "maxReductionPct": 40,
    "capIncludesZone": false,
    "rounding": "round",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": 24.99,
          "perUnit": 1
        },
        {
          "maxUnitArea": 50,
          "perUnit": 1
        },
        {
          "maxUnitArea": 65,
          "perUnit": 2
        },
        {
          "maxUnitArea": 80,
          "perUnit": 2
        },
        {
          "maxUnitArea": 95,
          "perUnit": 3
        },
        {
          "maxUnitArea": 110,
          "perUnit": 3
        },
        {
          "maxUnitArea": null,
          "perUnit": 4
        }
      ],
      "ref": "Anlage 1 Nr. 1.3"
    },
    "payInLieu": {
      "byZone": {
        "Gebietszone I": 14450,
        "Gebietszone II": 11850,
        "Gebietszone III": 7950
      },
      "note": "Wohnungen; ohne Härtefall ablösbar: Zone I bis 10 %, Zone II/III bis 15 %."
    },
    "verified": false,
    "note": "Gefördert eigene Staffel 0,4–1,9 je WE (Rollstuhl-Wohnungen mit verschobenen Grenzen); hier als Mittelwert-Faktor 0,8. Vordefinierte Maßnahmen zusammen max. 20 %, besondere Maßnahmen insgesamt max. 40 % zusätzlich zur Zone."
  },
  {
    "id": "augsburg",
    "scope": "municipality",
    "name": "Augsburg",
    "land": "BY",
    "ags": "09761000",
    "source": {
      "title": "Stellplatzsatzung Augsburg (StPlS)",
      "date": "01.10.2025",
      "url": "https://www.augsburg.de/fileadmin/user_upload/buergerservice_rathaus/rathaus/stadtrecht/pdf/69/6900.pdf",
      "ref": "Anlage 1 Nr. 1.2–1.4"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 25,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage 1 Nr. 1.4"
    },
    "zones": [
      {
        "id": "kern",
        "label": "Kernzone / Kernrandzone",
        "factor": 0.8,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "rand",
        "label": "Randzone",
        "factor": 1,
        "criteria": "Karte Anlage 2"
      }
    ],
    "reductions": [
      {
        "id": "innenhof",
        "kind": "other",
        "label": "Unversiegelter, begrünter Innenhof",
        "condition": "nur Kern- und Kernrandzone; Innenhof entsiegelt und begrünt, Freiflächenplan, Begrünungskonzept, Versickerungsnachweis",
        "pctRange": [
          0,
          50
        ],
        "byRight": false,
        "ref": "§ 5 Abs. 1"
      },
      {
        "id": "mobilitaet-1",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept Stufe 1",
        "condition": "ab 8 Wohnungen; Bus (≥30-Min-Takt) ≤300 m oder Tram ≤500 m Luftlinie; Nahversorgung ≤600 m; Stellplätze Gemeinschaftseigentum; 1 Rad-Sharing-Platz",
        "pct": 20,
        "excludes": [
          "mobilitaet-2"
        ],
        "byRight": false,
        "ref": "§ 5 Abs. 2, Anlage 3 Nr. 1"
      },
      {
        "id": "mobilitaet-2",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept Stufe 2",
        "condition": "wie Stufe 1 und zusätzlich Rad-Sharing-Fläche, ÖPNV-Tickets je 8 WE oder 1 Carsharing-Fahrzeug je 8 WE",
        "pct": 40,
        "excludes": [
          "mobilitaet-1"
        ],
        "byRight": false,
        "ref": "§ 5 Abs. 3, Anlage 3 Nr. 2"
      }
    ],
    "maxReductionPct": 50,
    "rounding": "round",
    "bike": {
      "perArea": {
        "m2": 25,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "byZone": {
        "Kernzone": 18000,
        "Kernrandzone": 12000,
        "Randzone": 8000
      }
    },
    "verified": false,
    "note": "Zonenfaktor 0,8 gilt laut § 4 Abs. 4 nur für Nr. 1.2, nicht für Kleinstwohnungen bis 25 m² (0,5) und BayWoFG-Wohnungen; ob er unter die 50-%-Grenze fällt, sagt der Text nicht. Carsharing-Stellplätze zählen bis 20 % als notwendige Stellplätze (keine Mehrfachersetzung)."
  },
  {
    "id": "bielefeld",
    "scope": "municipality",
    "name": "Bielefeld",
    "land": "NW",
    "ags": "05711000",
    "source": {
      "title": "Stellplatzsatzung Bielefeld (VI-4 a)",
      "date": "12.12.2018",
      "url": "https://www.bielefeld.de/sites/default/files/dokumente/6_4a.pdf",
      "ref": "§ 3 Abs. 2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 24.99,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": 39.99,
        "perUnit": 0.6667
      },
      {
        "maxUnitArea": 129.99,
        "perUnit": 1
      },
      {
        "maxUnitArea": null,
        "perUnit": 1.5
      }
    ],
    "zones": [
      {
        "id": "oepnv-gut",
        "label": "Überdurchschnittlich gute ÖPNV-Anbindung",
        "factor": 0.57,
        "criteria": "Haltestelle < 600 m vom Hauseingang, werktags 6–19 Uhr Takt ≤ 30 min je Richtung; Matrix 0,25 / 0,33 / 0,5 / 0,67 / 1,0 je WE",
        "auto": {
          "maxDistanceM": 600,
          "minPerHour": 2
        }
      }
    ],
    "reductions": [],
    "rounding": "round",
    "payInLieu": {
      "byZone": {
        "Zone I Innenstadt Bielefeld": 6650,
        "Zone II Innenstadt Brackwede": 4650,
        "Zone III übriges Stadtgebiet": 2660
      }
    },
    "verified": false,
    "note": "Matrix vereinfacht: Grundzahl = 'sonstige Lagen'; Zonenfaktor = Mittelwert der Verhältnisse (0,5–0,67). Keine Rundungs- und Fahrradregel in der Satzung (Fahrrad nach StellplatzVO NRW); Studentenwohnanlagen 1 je 6 Plätze."
  },
  {
    "id": "bochum",
    "scope": "municipality",
    "name": "Bochum",
    "land": "NW",
    "ags": "05911000",
    "source": {
      "title": "Stellplatzsatzung Bochum",
      "date": "30.07.2026",
      "url": "https://www.bochum.de/C125830C0042AB74/vwContentByKey/W2DWU95D581BOCMDE/$FILE/Stellplatzsatzung_2026_07_30_komplett.pdf",
      "ref": "Anlage 1 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [],
    "perArea": {
      "m2": 80,
      "spots": 1.2
    },
    "subsidized": {
      "factor": 0.75,
      "ref": "Anlage 1 Nr. 1.3 (0,9 je 80 m²)"
    },
    "zones": [
      {
        "id": "i",
        "label": "ÖPNV-Lagegunst Zone I",
        "factor": 0.7,
        "criteria": "Karte Anlage 2; Haupteingang in der Zone"
      },
      {
        "id": "iia",
        "label": "Zone II a",
        "factor": 0.75,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "iib",
        "label": "Zone II b",
        "factor": 0.8,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "iiia",
        "label": "Zone III a",
        "factor": 0.85,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "iiib",
        "label": "Zone III b",
        "factor": 0.9,
        "criteria": "Karte Anlage 2"
      }
    ],
    "reductions": [
      {
        "id": "mobilitaetskonzept",
        "kind": "mobilityConcept",
        "label": "Qualifiziertes Mobilitätskonzept",
        "condition": "Gutachten oder (Wohnen § 34 BauGB) Checkliste Anlage 3; dauerhafte Sicherung, Berichte nach 3, 7, 10 Jahren",
        "pctRange": [
          0,
          20
        ],
        "group": "mobil",
        "byRight": false,
        "ref": "§ 3 Abs. 6–8"
      },
      {
        "id": "checkliste-nahversorgung",
        "kind": "mobilityConcept",
        "label": "Checkliste: Nahversorgung + 2 Maßnahmen",
        "condition": "Vollsortimenter ≤ 600 m Luftlinie und zwei aus: 24/7-Radverleih (≥ 5 Räder), Lastenräder (1 je 40 Haushalte, ≥ 2), Mietertickets",
        "pct": 10,
        "group": "mobil",
        "byRight": false,
        "ref": "Anlage 3"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Car-Sharing-Stellplätze (Checkliste)",
        "condition": "auf dem Grundstück, mind. 2 Car-Sharing-Fahrzeuge",
        "replaces": 3,
        "maxSharePct": 10,
        "byRight": false,
        "ref": "Anlage 3"
      }
    ],
    "maxReductionPct": 50,
    "capIncludesZone": true,
    "rounding": "round",
    "bike": {
      "perArea": {
        "m2": 40,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "byZone": {
        "Zone I": 10000,
        "Zone II": 8000,
        "Zone III": 3000
      },
      "note": "Geförderter Wohnungsbau, Baulücken und Nutzungsänderungen (Zone I/II) 3.000 €."
    },
    "verified": true,
    "note": "Ersetzt die Satzung vom 06.07.2022; vor Inkrafttreten (Anfang August 2026) eingegangene Bauanträge nach alter Fassung. Zonenminderung 'kann' (bis 30 %), mit Mobilitätskonzept zusammen max. 50 %."
  },
  {
    "id": "bonn",
    "scope": "municipality",
    "name": "Bonn",
    "land": "NW",
    "ags": "05314000",
    "source": {
      "title": "Stellplatzsatzung Bonn (Ortsrecht 61-27)",
      "date": "21.05.2025",
      "url": "https://www.bonn.de/service-bieten/stadtpolitik-ortsrecht/ortsrecht/bauen-stadtgestaltung/stellplatzsatzung.php",
      "ref": "Anlage 2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 29.99,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": 55,
        "perUnit": 0.6
      },
      {
        "maxUnitArea": 87,
        "perUnit": 0.8
      },
      {
        "maxUnitArea": 117,
        "perUnit": 0.9
      },
      {
        "maxUnitArea": null,
        "perUnit": 1.1
      }
    ],
    "subsidized": {
      "factor": 0.6,
      "ref": "Anlage 2"
    },
    "zones": [
      {
        "id": "i",
        "label": "Lagezone I",
        "factor": 0.72,
        "criteria": "Karte Anlage 3; Matrix 0,3 / 0,4 / 0,6 / 0,7 / 0,9 je WE"
      },
      {
        "id": "ii",
        "label": "Lagezone II",
        "factor": 0.86,
        "criteria": "Karte Anlage 3; Matrix 0,4 / 0,5 / 0,7 / 0,8 / 1,0 je WE"
      },
      {
        "id": "iii",
        "label": "Lagezone III",
        "factor": 1,
        "criteria": "Karte Anlage 3"
      }
    ],
    "reductions": [
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Öffentlicher Carsharing-Stellplatz",
        "condition": "mehr als 10 notwendige Stellplätze (gefördert > 5); auf dem Grundstück; Mobilitätskonzept eines Ingenieurbüros",
        "replaces": 5,
        "maxSharePct": 25,
        "byRight": false,
        "ref": "§ 3 Abs. 7, Anlage 4"
      },
      {
        "id": "parkgebuehren",
        "kind": "mobilityConcept",
        "label": "Parkgebühren für Dauerparker",
        "condition": "> 10 Stellplätze (gefördert > 5); mind. 30 €/Monat offen, 60 €/Monat Garage",
        "pctRange": [
          0,
          15
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "rad",
        "kind": "bikeSubstitution",
        "label": "Radverkehrsförderung",
        "condition": "> 10 Stellplätze (gefördert > 5); Duschen, Spezialradverleih, Reparatur u. ä.",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "oepnv-ticket",
        "kind": "mobilityConcept",
        "label": "ÖPNV-Tickets (VRS)",
        "condition": "> 10 Stellplätze (gefördert > 5); Job-/Semesterticket o. ä. für Nutzende und Bewohnende",
        "pctRange": [
          0,
          20
        ],
        "byRight": false,
        "ref": "Anlage 4"
      }
    ],
    "maxReductionPct": 30,
    "capIncludesZone": false,
    "rounding": "round",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": 29.99,
          "perUnit": 1
        },
        {
          "maxUnitArea": 55,
          "perUnit": 1.5
        },
        {
          "maxUnitArea": 87,
          "perUnit": 2.5
        },
        {
          "maxUnitArea": 117,
          "perUnit": 3
        },
        {
          "maxUnitArea": null,
          "perUnit": 4
        }
      ],
      "ref": "Anlage 2"
    },
    "payInLieu": {
      "byZone": {
        "Gebietszone I": 17800,
        "Gebietszone II": 8500,
        "Gebietszone III": 8500
      },
      "note": "Ablösesatzung 2024; § 3 am 23.06.2026 geändert – Beträge prüfen."
    },
    "verified": false,
    "note": "Matrix Zone × Größe vereinfacht: Grundzahl = Zone III, Zonenfaktoren und Förderfaktor (gefördert 0,35–0,55 je WE) sind Mittelwerte. Reduzierung auf null nicht möglich."
  },
  {
    "id": "bremen",
    "scope": "municipality",
    "name": "Bremen",
    "land": "HB",
    "ags": "04011000",
    "source": {
      "title": "Mobilitäts-Bau-Ortsgesetz Bremen (MobBauOG)",
      "date": "20.09.2022",
      "url": "https://www.gesetzblatt.bremen.de/fastmedia/218/2022_09_28_GBl_Nr_0092_signed.pdf",
      "ref": "Anlage 2 Nr. 1.2–1.4"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 39.99,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": null,
        "perUnit": 0.8
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage 2 Nr. 1.4"
    },
    "zones": [
      {
        "id": "i",
        "label": "Gebietszone I (inneres Stadtgebiet)",
        "factor": 0.75,
        "criteria": "Karte Anlage 1; Richtzahlen 0,6 (≥ 40 m²) bzw. 0,25 (< 40 m²) je WE; Stellplatzbau nur ausnahmsweise; Begründung (Drs. 20/717 S): Haltestelle in der Regel im 300-m-Radius",
        "maxBuildFactor": 0
      },
      {
        "id": "ii",
        "label": "Gebietszone II (innenstadtnahe Quartiere u. a.)",
        "factor": 0.75,
        "criteria": "Karte Anlage 1; Richtzahlen wie Zone I; Begründung: in der Regel ≤ 300 m zu einer Hauptlinie mit mind. 10-min-Takt werktags (Bremen-Nord 15 min), ≤ 15 min Fahrzeit zum Hbf",
        "maxBuildFactor": 0.5
      },
      {
        "id": "iii",
        "label": "Gebietszone III (übriges Stadtgebiet)",
        "factor": 1,
        "criteria": "Karte Anlage 1; Begründung: ≤ 600 m zu einer Linie mit mind. 30-min-Takt",
        "maxBuildFactor": 0.75
      }
    ],
    "reductions": [
      {
        "id": "mobilitaetsmanagement",
        "kind": "mobilityConcept",
        "label": "Mobilitätsmanagement statt Stellplätze",
        "condition": "Ersatz durch Maßnahmen nach Anlage 3 (z. B. Carsharing, Tickets); Kapitaleinsatz ≈ 90 % des Ablösebetrags; Pflichtanteil I 75 %, II 50 %, III 25 % (ab 8 Plätzen)",
        "pctRange": [
          0,
          100
        ],
        "byRight": false,
        "ref": "§ 6, § 7, Anlage 3"
      }
    ],
    "rounding": "round",
    "bike": {
      "perArea": {
        "m2": 30,
        "spots": 1
      },
      "ref": "Anlage 2 Nr. 1.2"
    },
    "payInLieu": {
      "byZone": {
        "Gebietszone I": 12600,
        "Gebietszone II": 12600,
        "Gebietszone III": 5600
      },
      "note": "Wohnen; ermäßigt (nur per Abweichung) 7.900/7.900/3.500 €."
    },
    "verified": false,
    "note": "Pflicht erst für Gebäude mit mehr als 3 Wohnungen bzw. ab 4 Stellplätzen; ab 01.01.2027 keine Pflicht für Wohngebäude bis 10 Wohnungen (§ 49 BremLBO). Zonenfaktor 0,625 = Mittel aus 0,75 (≥ 40 m²) und 0,5 (< 40 m²); gefördert in Zone I/II 0,25. Mobilitätsmanagement-Pflichtanteile mindern die Zahl nicht, sie ersetzen Stellplätze gegen Geld; Höchstbauanteile 0/0,5/0,75 aus § 7 abgeleitet. Der Zonenfaktor 0,75 gilt für Wohnungen ab 40 m² (0,6 statt 0,8); für kleinere und geförderte Wohnungen nennt das Ortsgesetz 0,25 statt 0,5. Die ÖPNV-Abschläge des § 5 Abs. 1 (−40/−20 %) gelten nach § 5 Abs. 2 Nr. 1 nicht für Wohnungen; die ÖPNV-Kriterien der Zonen stehen nur in der Begründung, verbindlich ist die Karte – keine automatische Prüfung."
  },
  {
    "id": "chemnitz",
    "scope": "municipality",
    "name": "Chemnitz",
    "land": "SN",
    "ags": "14511000",
    "source": {
      "title": "Stellplatzsatzung Chemnitz",
      "date": "18.03.2026, in Kraft 24.04.2026",
      "url": "https://d2vw8mc5mcb3gm.cloudfront.net/fileadmin/chemnitz/media/rathaus/satzungen/60_100_20260424.pdf",
      "ref": "Anlage 1 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "reductions": [
      {
        "id": "oepnv-4-300",
        "kind": "publicTransport",
        "label": "ÖPNV 10-/15-Min-Takt unter 300 m",
        "condition": "Haltestelle unter 300 m Luftlinie vom Hauptzugang, 10-/15-Min-Takt (Mo–Fr 9–10 Uhr, außerhalb Sommerfahrplan)",
        "pct": 30,
        "group": "oepnv",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "minPerHour": 4
        },
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      },
      {
        "id": "oepnv-4-500",
        "kind": "publicTransport",
        "label": "ÖPNV 10-/15-Min-Takt unter 500 m",
        "condition": "Haltestelle unter 500 m Luftlinie vom Hauptzugang, 10-/15-Min-Takt (Mo–Fr 9–10 Uhr, außerhalb Sommerfahrplan)",
        "pct": 20,
        "group": "oepnv",
        "auto": {
          "maxDistanceM": 500,
          "distance": "air",
          "minPerHour": 4
        },
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      },
      {
        "id": "oepnv-2-300",
        "kind": "publicTransport",
        "label": "ÖPNV 20-/30-Min-Takt unter 300 m",
        "condition": "Haltestelle unter 300 m Luftlinie vom Hauptzugang, 20-/30-Min-Takt (Mo–Fr 9–10 Uhr, außerhalb Sommerfahrplan)",
        "pct": 20,
        "group": "oepnv",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "minPerHour": 2
        },
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      },
      {
        "id": "oepnv-2-500",
        "kind": "publicTransport",
        "label": "ÖPNV 20-/30-Min-Takt unter 500 m",
        "condition": "Haltestelle unter 500 m Luftlinie vom Hauptzugang, 20-/30-Min-Takt (Mo–Fr 9–10 Uhr, außerhalb Sommerfahrplan)",
        "pct": 10,
        "group": "oepnv",
        "auto": {
          "maxDistanceM": 500,
          "distance": "air",
          "minPerHour": 2
        },
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      },
      {
        "id": "oepnv-1-300",
        "kind": "publicTransport",
        "label": "ÖPNV 60-Min-Takt unter 300 m",
        "condition": "Haltestelle unter 300 m Luftlinie vom Hauptzugang, 60-Min-Takt (Mo–Fr 9–10 Uhr, außerhalb Sommerfahrplan)",
        "pct": 10,
        "group": "oepnv",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "minPerHour": 1
        },
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      }
    ],
    "maxReductionPct": 30,
    "rounding": "ceil",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": null,
          "perUnit": 1
        }
      ],
      "ref": "Anlage 1 Nr. 1.1"
    },
    "payInLieu": {
      "byZone": {
        "Zone I": 11000,
        "Zone II": 7000,
        "Übriges Stadtgebiet": 4000
      }
    },
    "verified": false,
    "note": "Richtzahl ist eine Spanne von 1 bis 2 Stellplätzen (Fahrrad ebenso) je Wohnung; übertragen ist der untere Wert, die Bauaufsicht kann mehr verlangen. Barrierefreie Stellplätze vorab herausrechnen (§ 5 Abs. 2)."
  },
  {
    "id": "cottbus",
    "scope": "municipality",
    "name": "Cottbus/Chóśebuz",
    "land": "BB",
    "ags": "12052000",
    "source": {
      "title": "Stellplatzsatzung Cottbus (StplS)",
      "date": "29.09.2004, Amtsblatt 15/2004 vom 20.11.2004, in Kraft 21.11.2004",
      "url": "https://cottbus.de/amtsblaetter/Amtsblatt-Nr.-15-2004.pdf",
      "ref": "§ 2, Anlagen 1–3 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 100,
        "perUnit": 1
      },
      {
        "maxUnitArea": null,
        "perUnit": 2
      }
    ],
    "zones": [
      {
        "id": "I",
        "label": "Gemeindegebietsteil I (Zentrum)",
        "factor": 0.5,
        "criteria": "Straßengrenzen Anlage 1, Karte Anlage 2; nicht mehr als die notwendigen Stellplätze (§ 3)",
        "maxBuildFactor": 0.5
      },
      {
        "id": "II",
        "label": "Gemeindegebietsteil II (Innenstadt)",
        "factor": 0.6,
        "criteria": "Straßengrenzen Anlage 1, Karte Anlage 2"
      },
      {
        "id": "III-oepnv",
        "label": "Gebietsteil III mit Haltestelle bis 300 m",
        "factor": 0.8,
        "criteria": "übriges Stadtgebiet; Haltestelle ≤ 300 m Fußweg, 6–20 Uhr höchstens 20-min-Takt (80 v. H.)",
        "auto": {
          "maxDistanceM": 300,
          "distance": "walk",
          "minPerHour": 3
        }
      },
      {
        "id": "III",
        "label": "Gebietsteil III (übriges Stadtgebiet)",
        "factor": 1
      }
    ],
    "reductions": [],
    "rounding": "round",
    "cap": {
      "perUnit": 1,
      "label": "Höchstzahl § 87 Abs. 4 BbgBO (1 je Wohnung)",
      "ref": "§ 87 Abs. 4 BbgBO"
    },
    "verified": true,
    "note": "Staffel nach Nutzfläche (DIN 277) ≤ 100 m² 1, darüber 2 je Wohnung; die BbgBO lässt seit 2016 höchstens 1 je Wohnung zu – ob die Satzung von 2004 insoweit fortgilt, ist rechtlich offen, daher als Deckel eingetragen. Text aus dem gescannten Amtsblatt (OCR, gegen Seitenbild geprüft). Kein eigener Wert für geförderte Wohnungen; Altenwohnungen 1 je 5 Wohnungen; Fahrrad 1 je 30 m² Nutzfläche. Abweichung im Einzelfall nach Nachweis (§ 2 Abs. 2), keine Rundungsregel. Ablöse 2.750 € + 25 m² × Bodenrichtwert (Satzung 27.10.2021)."
  },
  {
    "id": "darmstadt",
    "scope": "municipality",
    "name": "Darmstadt",
    "land": "HE",
    "ags": "06411000",
    "source": {
      "title": "Einstellplatzsatzung Darmstadt (Nr. 662)",
      "date": "26.06.2019, geändert 25.03.2024",
      "url": "https://www.darmstadt.de/fileadmin/Dateistruktur2024/04_RATHAUS/04_Stadtrecht-Satzungen/Alphabetisches_Sachregister/600_bis_699/662.pdf",
      "ref": "Anlage 1 Nr. 1.2–1.4"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 58,
        "perUnit": 0.8
      },
      {
        "maxUnitArea": null,
        "perUnit": 0.9
      }
    ],
    "subsidized": {
      "perUnit": 0.6,
      "ref": "Anlage 1 Nr. 1.4"
    },
    "zones": [
      {
        "id": "oev-hoch",
        "label": "Sehr hohe/hohe ÖV-Erschließung",
        "factor": 0.778,
        "criteria": "Karte Anlage 2 (Spalte V: MFH 0,7, Kleinwohnung 0,5, gefördert 0,5)"
      },
      {
        "id": "uebrig",
        "label": "Übrige Gebiete",
        "factor": 1,
        "criteria": "Spalte IV"
      }
    ],
    "reductions": [
      {
        "id": "parkraum",
        "kind": "other",
        "label": "Parkraumbewirtschaftungsgebiet",
        "condition": "Gebiet mit wirksamer Parkraumbewirtschaftung nach Anlage 3, auf Antrag",
        "pct": 50,
        "byRight": false,
        "ref": "§ 3 Abs. 7"
      },
      {
        "id": "fahrrad-ersatz",
        "kind": "bikeSubstitution",
        "label": "Ersatz durch Fahrradplätze",
        "condition": "je ersetztem Stellplatz 4 zusätzliche Fahrradabstellplätze",
        "pctRange": [
          0,
          25
        ],
        "byRight": true,
        "ref": "§ 3 Abs. 3"
      }
    ],
    "rounding": "round",
    "cap": {
      "perUnit": 0.5,
      "smallUpToUnits": 14,
      "smallPerUnit": 0,
      "until": "2030-12-31",
      "label": "Deckel § 52 Abs. 1a HBO",
      "ref": "§ 52 Abs. 1a HBO"
    },
    "bike": {
      "tiers": [
        {
          "maxUnitArea": 58,
          "perUnit": 1
        },
        {
          "maxUnitArea": null,
          "perUnit": 2.5
        }
      ],
      "ref": "Anlage 1 Nr. 1.2–1.3"
    },
    "payInLieu": {
      "byZone": {
        "Zone 1": 12000,
        "Zone 2": 9000,
        "Zone 3": 6500,
        "Übrige Gebiete": 4000
      }
    },
    "verified": false,
    "note": "ÖV-Gebiete haben eigene Werte je Wohnungstyp; Faktor 0,778 stimmt nur für MFH über 58 m² (Kleinwohnung 0,5 statt 0,62, gefördert 0,5 statt 0,47). Ob die Parkraum-Minderung auch auf Spalte V wirkt, ist offen; Gebietssatzungen (Lincoln, Ludwigshöhviertel, Marienquartier) gehen vor."
  },
  {
    "id": "dortmund",
    "scope": "municipality",
    "name": "Dortmund",
    "land": "NW",
    "ags": "05913000",
    "source": {
      "title": "Stellplatzsatzung Dortmund",
      "date": "29.09.2022, geändert 23.05.2024 und 04.07.2024",
      "url": "https://dortmund.de/dortmund/projekte/rathaus/verwaltung/stadtplanungs-und-bauordnungsamt/downloads/bauordnung/satzungen/neufassung-stellplatzsatzung-mit-anlagen.pdf",
      "ref": "Anlage 1 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [],
    "perArea": {
      "m2": 50,
      "spots": 1
    },
    "zones": [
      {
        "id": "i",
        "label": "Zone I – City",
        "factor": 0.7,
        "criteria": "Wallring und Innenstadt-West innerhalb des Walls (Anlage 2)"
      },
      {
        "id": "ii",
        "label": "Zone II – Innenstadt",
        "factor": 0.75,
        "criteria": "Stadtbezirke Innenstadt-Nord/-Ost/-West ohne Dorstfeld"
      },
      {
        "id": "iii",
        "label": "Zone III – Stadtteilzentren",
        "factor": 0.8,
        "criteria": "Dorstfeld und neun Stadtbezirkszentren (stat. Unterbezirke, § 10 Abs. 4)"
      },
      {
        "id": "iv",
        "label": "Zone IV – PHOENIX-West",
        "factor": 0.85,
        "criteria": "Flurstücksplan Anlage 3"
      }
    ],
    "reductions": [
      {
        "id": "schiene-10",
        "kind": "publicTransport",
        "label": "Schiene ≤ 500 m, 10-Minuten-Takt",
        "condition": "Haltestelle des Schienenverkehrs im 500-m-Umkreis (Fußweg), mind. eine Linie alle 10 min (6–19 Uhr)",
        "pct": 15,
        "group": "schiene",
        "auto": {
          "maxDistanceM": 500,
          "distance": "walk",
          "modes": [
            "tram",
            "subway",
            "rail"
          ],
          "minPerHour": 6
        },
        "byRight": true,
        "ref": "§ 4 Abs. 3, 5"
      },
      {
        "id": "schiene-20",
        "kind": "publicTransport",
        "label": "Schiene ≤ 500 m, 20-Minuten-Takt",
        "condition": "wie oben, Takt höchstens 20 min",
        "pct": 10,
        "group": "schiene",
        "auto": {
          "maxDistanceM": 500,
          "distance": "walk",
          "modes": [
            "tram",
            "subway",
            "rail"
          ],
          "minPerHour": 3
        },
        "byRight": true,
        "ref": "§ 4 Abs. 3, 5"
      },
      {
        "id": "schiene-30",
        "kind": "publicTransport",
        "label": "Schiene ≤ 500 m, 30-Minuten-Takt",
        "condition": "wie oben, Takt höchstens 30 min",
        "pct": 5,
        "group": "schiene",
        "auto": {
          "maxDistanceM": 500,
          "distance": "walk",
          "modes": [
            "tram",
            "subway",
            "rail"
          ],
          "minPerHour": 2
        },
        "byRight": true,
        "ref": "§ 4 Abs. 3, 5"
      },
      {
        "id": "bus-10",
        "kind": "publicTransport",
        "label": "Bus ≤ 300 m, 10-Minuten-Takt",
        "condition": "Bushaltestelle im 300-m-Umkreis (Fußweg), mind. eine Linie alle 10 min (6–19 Uhr)",
        "pct": 10,
        "group": "bus",
        "auto": {
          "maxDistanceM": 300,
          "distance": "walk",
          "modes": [
            "bus"
          ],
          "minPerHour": 6
        },
        "byRight": true,
        "ref": "§ 4 Abs. 4, 5"
      },
      {
        "id": "bus-20",
        "kind": "publicTransport",
        "label": "Bus ≤ 300 m, 20-Minuten-Takt",
        "condition": "wie oben, Takt höchstens 20 min",
        "pct": 5,
        "group": "bus",
        "auto": {
          "maxDistanceM": 300,
          "distance": "walk",
          "modes": [
            "bus"
          ],
          "minPerHour": 3
        },
        "byRight": true,
        "ref": "§ 4 Abs. 4, 5"
      },
      {
        "id": "gefoerdert",
        "kind": "subsidizedHousing",
        "label": "Öffentlich geförderter Wohnungsbau",
        "condition": "öffentlich geförderter Wohnungsbau; zusätzlich zu den Boni",
        "pct": 30,
        "byRight": false,
        "ref": "§ 4 Abs. 6"
      },
      {
        "id": "mobil-wohnen",
        "kind": "mobilityConcept",
        "label": "Mobilitätsmanagement Wohnen",
        "condition": "nur in Zonen I–IV; mehrere Maßnahmen, z. B. Mieterticket je Haushalt, 24/7-Fahrradverleih, Lastenräder; Vertrag mit der Stadt",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "§ 6 Abs. 2"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Öffentliche Carsharing-Stellplätze",
        "condition": "nur in Zonen I–IV; auf dem Grundstück; Vertrag mit der Stadt",
        "replaces": 4,
        "maxSharePct": 10,
        "byRight": false,
        "ref": "§ 6 Abs. 3"
      }
    ],
    "maxReductionPct": 90,
    "capIncludesZone": true,
    "rounding": "round",
    "bike": {
      "perArea": {
        "m2": 37.5,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "byZone": {
        "Zone I": 12000,
        "Zone II": 7800,
        "Zone III": 6250,
        "Zone IV": 9300
      },
      "note": "Nur in Zonen I–IV; gefördert/Denkmal 4.800/3.120/2.500/3.720 €."
    },
    "verified": false,
    "note": "Bemessung 1 Stellplatz je 50 m² NUF 1 (DIN 277); hier NUF ≈ Wohnfläche angenommen. Die Satzung summiert alle Boni (Zentralität, Schiene, Bus, gefördert, Mobilität) additiv, zusammen max. 90 %."
  },
  {
    "id": "dresden",
    "scope": "municipality",
    "name": "Dresden",
    "land": "SN",
    "ags": "14612000",
    "source": {
      "title": "Stellplatzsatzung Dresden (StGaFaS)",
      "date": "29.06.2018, Anlage 1 geändert 26.06.2026",
      "url": "https://www.dresden.de/media/pdf/stadtplanung/sonstiges/StGaFaS-neu-2018.pdf",
      "ref": "Anlage 1 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0.8
      }
    ],
    "subsidized": {
      "perUnit": 0.6,
      "ref": "Anlage 1 Nr. 1.2"
    },
    "reductions": [
      {
        "id": "oepnv-1-300",
        "kind": "publicTransport",
        "group": "oepnv",
        "label": "ÖPNV Kategorie I, unter 300 m",
        "condition": "S-Bahn-Station oder Straßenbahn im 5-Minuten-Takt, Fußweg vom Haupteingang unter 300 m",
        "pct": 30,
        "byRight": false,
        "auto": [
          {
            "maxDistanceM": 300,
            "distance": "walk",
            "modes": [
              "rail"
            ]
          },
          {
            "maxDistanceM": 300,
            "distance": "walk",
            "modes": [
              "tram"
            ],
            "minPerHour": 12
          }
        ],
        "ref": "§ 4 Abs. 3"
      },
      {
        "id": "oepnv-1-500",
        "kind": "publicTransport",
        "group": "oepnv",
        "label": "ÖPNV Kategorie I, unter 500 m",
        "condition": "S-Bahn-Station oder Straßenbahn im 5-Minuten-Takt, Fußweg vom Haupteingang unter 500 m",
        "pct": 20,
        "byRight": false,
        "auto": [
          {
            "maxDistanceM": 500,
            "distance": "walk",
            "modes": [
              "rail"
            ]
          },
          {
            "maxDistanceM": 500,
            "distance": "walk",
            "modes": [
              "tram"
            ],
            "minPerHour": 12
          }
        ],
        "ref": "§ 4 Abs. 3"
      },
      {
        "id": "oepnv-2-300",
        "kind": "publicTransport",
        "group": "oepnv",
        "label": "ÖPNV Kategorie II, unter 300 m",
        "condition": "Straßenbahn mit längerem Takt als 5 Minuten, Fußweg unter 300 m",
        "pct": 20,
        "byRight": false,
        "auto": {
          "maxDistanceM": 300,
          "distance": "walk",
          "modes": [
            "tram"
          ]
        },
        "ref": "§ 4 Abs. 3"
      },
      {
        "id": "oepnv-2-500",
        "kind": "publicTransport",
        "group": "oepnv",
        "label": "ÖPNV Kategorie II, unter 500 m",
        "condition": "Straßenbahn mit längerem Takt als 5 Minuten, Fußweg unter 500 m",
        "pct": 10,
        "byRight": false,
        "auto": {
          "maxDistanceM": 500,
          "distance": "walk",
          "modes": [
            "tram"
          ]
        },
        "ref": "§ 4 Abs. 3"
      },
      {
        "id": "oepnv-3-300",
        "kind": "publicTransport",
        "group": "oepnv",
        "label": "ÖPNV Kategorie III, unter 300 m",
        "condition": "60er-Buslinie im 10-Minuten-Takt oder Regionalbahnstation, Fußweg unter 300 m",
        "pct": 10,
        "byRight": false,
        "auto": {
          "maxDistanceM": 300,
          "distance": "walk",
          "modes": [
            "bus"
          ],
          "minPerHour": 6
        },
        "ref": "§ 4 Abs. 3"
      },
      {
        "id": "fahrrad-dach",
        "kind": "bikeSubstitution",
        "label": "Alle Fahrradabstellplätze überdacht",
        "condition": "alle notwendigen Fahrradabstellplätze des Vorhabens sind überdacht",
        "pct": 5,
        "byRight": false,
        "ref": "§ 4 Abs. 2"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Carsharing-Stellplätze",
        "condition": "vertraglich gebundener Betreiber mit Blauem Engel (RAL-UZ 100) oder vergleichbarem Nachweis",
        "replaces": 5,
        "byRight": true,
        "ref": "§ 4 Abs. 5"
      }
    ],
    "rounding": "ceil",
    "bike": {
      "perArea": {
        "m2": 40,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.1"
    },
    "payInLieu": {
      "byZone": {
        "Gebührenzone I": 10000,
        "Gebührenzone II": 6500,
        "Übriges Stadtgebiet": 3500
      }
    },
    "verified": true,
    "note": "Der Takt der ÖPNV-Minderung ist der Grundtakt Montag bis Freitag 10–11 Uhr; die Standortprüfung rechnet mit den Abfahrten 7–9 Uhr aller Linien der Haltestelle. Stellplätze für Menschen mit Behinderungen sind vorab herauszurechnen und voll herzustellen (§ 4 Abs. 6)."
  },
  {
    "id": "duesseldorf",
    "scope": "municipality",
    "name": "Düsseldorf",
    "land": "NW",
    "ags": "05111000",
    "source": {
      "title": "Stellplatzsatzung Düsseldorf",
      "date": "28.08.2019",
      "url": "https://www.duesseldorf.de/stadtrecht/6/60-1/601041-berechnung-kfz-stellplaetze-im-wohnungsbau",
      "ref": "Anlage 1a Ziff. 4"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 130,
        "perUnit": 1
      },
      {
        "maxUnitArea": null,
        "perUnit": 2
      }
    ],
    "subsidized": {
      "perUnit": 0.75,
      "ref": "Anlage 1a Ziff. 4"
    },
    "zones": [
      {
        "id": "sehr-gut",
        "label": "ÖPNV-Lagegunst sehr gut",
        "factor": 0.5,
        "criteria": "grün in Karte Anlage 2; Matrix: <40 m² 0,33, bis 87 m² 0,5, 88–130 m² 0,67, >130 m² 1,0 je WE"
      },
      {
        "id": "gut",
        "label": "ÖPNV-Lagegunst gut",
        "factor": 0.81,
        "criteria": "gelb in Karte Anlage 2 (im Haltestellenkreis der roten Fläche ebenfalls); Matrix: 0,5 / 0,75 / 1,0 / 2,0 je WE"
      },
      {
        "id": "mittel",
        "label": "ÖPNV-Lagegunst mittel",
        "factor": 1,
        "criteria": "rot in Karte Anlage 2; im Haltestellenkreis gilt 'gut'"
      }
    ],
    "reductions": [
      {
        "id": "mobil-info",
        "kind": "mobilityConcept",
        "label": "Mobilitätsinformationen",
        "condition": "nur wenn mehr als 10 notwendige Stellplätze; öffentlich-rechtlich gesichert",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 7, Anlage 4"
      },
      {
        "id": "parkraum",
        "kind": "mobilityConcept",
        "label": "Parkraumbewirtschaftung",
        "condition": "mehr als 10 Stellplätze; mind. 20 €/Monat offen, 40 €/Monat überdacht",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "oepnv-ticket",
        "kind": "mobilityConcept",
        "label": "ÖPNV-Vergünstigung",
        "condition": "mehr als 10 Stellplätze; JobTicket, SemesterTicket, QuartiersTicket",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Förderung Car-Sharing",
        "condition": "mehr als 10 Stellplätze; Car-Sharing-Station oder Car-Pooling-Plattform",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "rad",
        "kind": "bikeSubstitution",
        "label": "Radverkehrsförderung",
        "condition": "mehr als 10 Stellplätze; Spezialrad- und Anhängerverleih, Reparatur",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "radverleih",
        "kind": "bikeSubstitution",
        "label": "Fahrradvermietstation",
        "condition": "mehr als 10 Stellplätze; Station auf dem Grundstück, Vergünstigung für Bewohner",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "mobilstation",
        "kind": "mobilityConcept",
        "label": "Mobilitätsstation",
        "condition": "mehr als 10 Stellplätze; z. B. Ladesäulen",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "fahrrad-ersatz",
        "kind": "bikeSubstitution",
        "label": "Zusätzliche Fahrradplätze statt Stellplätze",
        "condition": "4 zusätzliche Fahrradplätze ersetzen 1 Stellplatz, bis 1/4; nicht für Behindertenstellplätze",
        "pctRange": [
          0,
          25
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 8"
      }
    ],
    "rounding": "ceil",
    "bike": {
      "perArea": {
        "m2": 35,
        "spots": 1
      },
      "ref": "Anlage 3 Nr. 1.1"
    },
    "payInLieu": {
      "byZone": {
        "Gebietszone I": 6135,
        "Gebietszone II": 5365,
        "Gebietszone III": 3575
      },
      "note": "Ablösefall Wohnen; kein Anspruch auf Ablöse."
    },
    "verified": false,
    "note": "Matrix Lage × Größe vereinfacht: Grundzahl = Lage 'mittel' (Zelle > 130 m² leer, Wert 2 aus Lage 'gut' übernommen); Zonenfaktoren sind Mittelwerte der Matrixverhältnisse. Gefördert/Studenten/Senioren eigene Zeilen (bis 87 m²: 0,33–0,75), hier ungünstigster Wert 0,75."
  },
  {
    "id": "erfurt",
    "scope": "municipality",
    "name": "Erfurt",
    "land": "TH",
    "ags": "16051000",
    "source": {
      "title": "Stellplatzsatzung Erfurt (SpS)",
      "date": "24.06.2026, in Kraft 27.08.2026",
      "url": "https://www.erfurt.de/mam/ef/service/mediathek/publikationen/amtsblatt/2026/14_abef_26_barrierefrei.pdf",
      "ref": "Anlage 01 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 50,
        "perUnit": 1
      },
      {
        "maxUnitArea": 100,
        "perUnit": 1.2
      },
      {
        "maxUnitArea": null,
        "perUnit": 1.5
      }
    ],
    "subsidized": {
      "perUnit": 0.65,
      "ref": "Anlage 01 Nr. 1.2.4"
    },
    "zones": [
      {
        "id": "I",
        "label": "Zone I – hohe ÖPNV-Erschließung",
        "factor": 0.85,
        "criteria": "Stadtbahn-Haltestelle ≤300 m bei mind. 10-Min-Takt (HVZ) oder 800 m um den Hauptbahnhof (Anlage 02)",
        "auto": {
          "maxDistanceM": 300,
          "modes": [
            "tram"
          ],
          "minPerHour": 6
        }
      },
      {
        "id": "II",
        "label": "Zone II – mittlere ÖPNV-Erschließung",
        "factor": 0.95,
        "criteria": "Haltestelle ≤400 m bei mind. 20-Min-Takt (HVZ) oder 1.000 m um den Hauptbahnhof (Anlage 02)",
        "auto": {
          "maxDistanceM": 400,
          "modes": [
            "tram",
            "bus"
          ],
          "minPerHour": 3
        }
      },
      {
        "id": "III",
        "label": "Zone III – übrige Gebiete",
        "factor": 1
      }
    ],
    "reductions": [
      {
        "id": "mobilitaet",
        "kind": "mobilityConcept",
        "label": "Qualifiziertes Mobilitätskonzept",
        "condition": "Maßnahmen nach Anlage 03 (Carsharing, Mietertickets, Rad, Sharing); Mobilitätsbudget in Höhe der Ablöse, öffentlich-rechtlicher Vertrag",
        "pctRange": [
          0,
          25
        ],
        "byRight": false,
        "ref": "§ 4, Anlage 03"
      }
    ],
    "maxReductionPct": 25,
    "capIncludesZone": false,
    "rounding": "floor",
    "bike": {
      "perArea": {
        "m2": 35,
        "spots": 1
      },
      "ref": "Anlage 01 Nr. 1.2"
    },
    "payInLieu": {
      "byZone": {
        "Zone I Innenstadt": 25000,
        "Zone II städtische Gebiete": 17000,
        "Zone III Großwohnsiedlungen": 14000,
        "Zone IV dörfliche Stadtteile": 8000
      },
      "note": "Ablösezonen nach Stadtteilen, nicht die ÖPNV-Zonen"
    },
    "verified": false,
    "note": "Tabellenwerte Zone I/II sind auf 0,05 gerundet (z. B. Zone I über 100 m² 1,25 statt 1,275); gefördert je Zone 0,5/0,6/0,65 (hier 0,65). Gebäudeklasse 1/2 und Gebäude mit nur einer Wohnung: keine Stellplätze."
  },
  {
    "id": "erlangen",
    "scope": "municipality",
    "name": "Erlangen",
    "land": "BY",
    "ags": "09562000",
    "source": {
      "title": "Stellplatzsatzung Erlangen (StS)",
      "date": "14.12.2023 i. d. F. 26.06.2025, in Kraft 18.07.2025",
      "url": "https://erlangen.de/uwao-api/faila/files/bypath/Dokumente/Stadtrecht/206_00_stellplatzsatzung.pdf",
      "ref": "§ 2, § 5, Anlage 1 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "perUnit": 0.25,
      "ref": "Anlage 1 Nr. 1.1"
    },
    "reductions": [],
    "rounding": "round",
    "verified": true,
    "note": "Studentenwohnungen 0,25, Altenwohnungen 0,5. Drei Zonen nur für die Ablöse, keine ÖPNV-Minderung; Mobilitätskonzept nur als Abweichung ohne Zahl. Erlassen auf altem Art. 81 BayBO, Neufassung nach der Reform 01.10.2025 nicht gefunden."
  },
  {
    "id": "essen",
    "scope": "municipality",
    "name": "Essen",
    "land": "NW",
    "ags": "05113000",
    "source": {
      "title": "Stellplatzsatzung Essen",
      "date": "30.08.2023",
      "url": "https://media.essen.de/media/wwwessende/aemter/15/SR6_25neu.pdf",
      "ref": "Anlage 1 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [],
    "perArea": {
      "m2": 75,
      "spots": 1.5
    },
    "zones": [
      {
        "id": "i",
        "label": "ÖPNV-Qualität optimal (bis −70 %)",
        "factor": 0.3,
        "criteria": "Karte Anlage 2: ≤ 500 m zu zentralen Stadtbahnhöfen (5-Min.-Takt), umsteigefrei in ≥ 3 Hauptrichtungen; Minderung 'bis zu'"
      },
      {
        "id": "ii",
        "label": "ÖPNV-Qualität sehr gut (bis −50 %)",
        "factor": 0.5,
        "criteria": "Karte Anlage 2: 5-Min.-Takt HVZ/10-Min.-Takt NVZ bzw. S-/Regionalbahn ≥ 6/h"
      },
      {
        "id": "iii",
        "label": "ÖPNV-Qualität gut (bis −30 %)",
        "factor": 0.7,
        "criteria": "Karte Anlage 2: mind. 20-Min.-Takt, S-/Regionalbahn halbstündlich"
      },
      {
        "id": "iv",
        "label": "ÖPNV-Qualität einfach (bis −10 %)",
        "factor": 0.9,
        "criteria": "Karte Anlage 2: mind. halbstündlich"
      },
      {
        "id": "keine",
        "label": "keine wirksame ÖPNV-Bedienung",
        "factor": 1,
        "criteria": "weiße Fläche der Karte"
      }
    ],
    "reductions": [
      {
        "id": "mobil-info",
        "kind": "mobilityConcept",
        "label": "Mobilitätsinformationen",
        "condition": "nur wenn nach Anlage 1 mehr als 50 Stellplätze; gutachterliches Mobilitätskonzept; Maßnahmen zusammen max. 20 %",
        "pctRange": [
          0,
          5
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 8, Anlage 3"
      },
      {
        "id": "parkraum",
        "kind": "mobilityConcept",
        "label": "Parkraumbewirtschaftung",
        "condition": "> 50 Stellplätze; mind. 20 €/Monat offen, 40 €/Monat überdacht",
        "pctRange": [
          5,
          10
        ],
        "byRight": false,
        "ref": "Anlage 3"
      },
      {
        "id": "oepnv-ticket",
        "kind": "mobilityConcept",
        "label": "ÖPNV-Vergünstigung",
        "condition": "> 50 Stellplätze; Job-, Semester- oder QuartiersTicket",
        "pctRange": [
          5,
          20
        ],
        "byRight": false,
        "ref": "Anlage 3"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Förderung Car-Sharing",
        "condition": "> 50 Stellplätze; Car-Sharing-Station oder Car-Pooling-Plattform",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 3"
      },
      {
        "id": "rad",
        "kind": "bikeSubstitution",
        "label": "Radverkehrsförderung",
        "condition": "> 50 Stellplätze; Spezialrad- und Anhängerverleih, Reparatur",
        "pctRange": [
          0,
          5
        ],
        "byRight": false,
        "ref": "Anlage 3"
      },
      {
        "id": "radverleih",
        "kind": "bikeSubstitution",
        "label": "Fahrradvermietsystem",
        "condition": "> 50 Stellplätze; Vermietstation auf dem Grundstück",
        "pctRange": [
          0,
          5
        ],
        "byRight": false,
        "ref": "Anlage 3"
      }
    ],
    "maxReductionPct": 70,
    "capIncludesZone": true,
    "rounding": "round",
    "bike": {
      "perArea": {
        "m2": 37.5,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "byZone": {
        "Gebietszone I": 15000,
        "Gebietszone II": 7500,
        "Gebietszone III": 3000
      },
      "note": "Reine Wohngebäude (ab 1. OG) in Zone I und an Fußgängerzonen Borbeck/Steele/Werden: 5.000 €."
    },
    "verified": false,
    "note": "Bemessung 1,5 Stellplätze und 2 Fahrradplätze je 100 m² BGF; umgerechnet mit Wohnfläche = 0,75 × BGF. Zonenminderung 'bis zu' (Ermessen); Mobilitätsmaßnahmen zusammen max. 20 %, mit Zone zusammen max. 70 %."
  },
  {
    "id": "frankfurt-am-main",
    "scope": "municipality",
    "name": "Frankfurt am Main",
    "land": "HE",
    "ags": "06412000",
    "source": {
      "title": "Stellplatzsatzung Frankfurt am Main (StpS)",
      "date": "12.12.2019, in Kraft 20.02.2020",
      "url": "https://www.bauaufsicht-frankfurt.de/fileadmin/Downloads__alle/Rechtsgrundlagen_und_Satzungen/Stellplatzsatzung/Stellplatzsatzung_Stadt_Frankfurt_2020.pdf",
      "ref": "Anlage 1 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [],
    "perArea": {
      "m2": 75,
      "spots": 1.1
    },
    "zones": [
      {
        "id": "ohne",
        "label": "Ohne schienengebundene ÖV-Erschließung",
        "factor": 1,
        "criteria": "Karte Anlage 2",
        "maxBuildFactor": 2
      },
      {
        "id": "I",
        "label": "Zone I",
        "factor": 0.909,
        "criteria": "Karte Anlage 2; 1,0 je 100 m² BGF",
        "maxBuildFactor": 2
      },
      {
        "id": "II",
        "label": "Zone II",
        "factor": 0.727,
        "criteria": "Karte Anlage 2; 0,8 je 100 m² BGF",
        "maxBuildFactor": 2
      },
      {
        "id": "III",
        "label": "Zone III",
        "factor": 0.727,
        "criteria": "Karte Anlage 2; 0,8 je 100 m² BGF",
        "maxBuildFactor": 2
      },
      {
        "id": "IV",
        "label": "Zone IV",
        "factor": 0,
        "criteria": "Karte Anlage 2; kein Bedarf, höchstens 1 je 100 m² BGF"
      }
    ],
    "reductions": [
      {
        "id": "fahrrad-ersatz",
        "kind": "bikeSubstitution",
        "label": "Ersatz durch Fahrradplätze",
        "condition": "je ersetztem Stellplatz 2 zusätzliche Fahrradabstellplätze",
        "pctRange": [
          0,
          25
        ],
        "byRight": true,
        "ref": "§ 2 Abs. 5"
      },
      {
        "id": "massnahmen",
        "kind": "mobilityConcept",
        "label": "Besondere Maßnahmen",
        "condition": "Nachweis nachhaltig verringerten Bedarfs durch besondere Maßnahmen (z. B. Tickets, Carsharing), Baulast",
        "pctRange": [
          0,
          50
        ],
        "byRight": false,
        "ref": "§ 1 Abs. 5"
      }
    ],
    "rounding": "round",
    "cap": {
      "perUnit": 0.5,
      "smallUpToUnits": 14,
      "smallPerUnit": 0,
      "until": "2030-12-31",
      "label": "Deckel § 52 Abs. 1a HBO",
      "ref": "§ 52 Abs. 1a HBO"
    },
    "bike": {
      "perArea": {
        "m2": 30,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "eur": 5000,
      "note": "für Wohnungen; nur bei Unmöglichkeit bzw. Teilablöse in Zonen"
    },
    "verified": false,
    "note": "Bemessung nach BGF umgerechnet (WF = 0,75 × BGF: 1,1 je 100 m² BGF, Fahrrad 1 je 40 m² BGF); Zonenfaktoren gerundet. Leitfaden (kein Satzungsrecht): Carsharing ersetzt 5, gefördert 0,8 bzw. 0,3 je 100 m² BGF."
  },
  {
    "id": "freiburg-im-breisgau",
    "scope": "municipality",
    "name": "Freiburg im Breisgau",
    "land": "BW",
    "ags": "08311000",
    "source": {
      "title": "Stellplatzsatzung Freiburg",
      "date": "29.07.2025",
      "url": "https://geoportal.freiburg.de/files/stellplatzsatzung/Stellplatzsatzung_vom_29.07.2025_-_reiner_Satzungstext.pdf",
      "ref": "§ 4, Anlage 2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "perUnit": 0.8,
      "ref": "Anlage 2"
    },
    "zones": [
      {
        "id": "zone1",
        "label": "Zone 1",
        "factor": 0.5,
        "criteria": "Karte Anlage 3 (verbindlich); Zonierung nach Begründung: Stadtbahnhaltestelle < 400 m bzw. S-Bahn < 500 m Luftlinie, Zentrum < 3 km, innerer Stadtbereich, keine Hanglage",
        "maxBuildFactor": 1.5
      },
      {
        "id": "zone2",
        "label": "Zone 2",
        "factor": 0.8,
        "criteria": "Karte Anlage 3 (verbindlich); Zonierung nach Begründung: Stadtbahnhaltestelle < 600 m bzw. S-Bahn < 700 m Luftlinie, innerer Stadtbereich",
        "maxBuildFactor": 1.5
      },
      {
        "id": "zone3",
        "label": "Zone 3",
        "factor": 1,
        "criteria": "Karte Anlage 3; geschlossenes inneres Stadtgebiet ohne die ÖPNV-Kriterien von Zone 1/2",
        "maxBuildFactor": 1.5
      },
      {
        "id": "zone4",
        "label": "Zone 4 (frei finanziert: LBO)",
        "factor": 1,
        "criteria": "Karte Anlage 3; frei finanziert gilt § 37 LBO"
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "bike": {
      "perArea": {
        "m2": 30,
        "spots": 1
      },
      "ref": "§ 3 Abs. 1"
    },
    "verified": false,
    "note": "Satzung gilt erst bei Gebäuden mit mehr als 3 Wohnungen; Zonenwerte aus der Beschlussvorlage G-25/128. Gefördert je Zone 0,3/0,5/0,8/0,8 (hier 0,8); Wohnungen unter 35 m² minus 0,2, mindestens 0,3; höchstens das 1,5-fache darf gebaut werden. Mobilitätskonzept ab 20 Wohnungen ohne festen Wert (§ 7). Die ÖPNV-Abstände je Zone stammen aus der Begründung (DS G-25/128, Abschn. 3) und dienten nur der Zonierung; maßgeblich ist die Karte, die Grenzen folgen Baublöcken – daher keine automatische Prüfung."
  },
  {
    "id": "fuerth",
    "scope": "municipality",
    "name": "Fürth",
    "land": "BY",
    "ags": "09563000",
    "source": {
      "title": "Stellplatzsatzung Fürth (StellS)",
      "date": "10.10.2025, geändert 09.01.2026; in Kraft rückwirkend 01.10.2025",
      "url": "https://www.fuerth.de/fileadmin/redaktion/01-Rathaus/Ortsrecht/63_4_Kraftfahrzeugstellplaetze-2026-04-10.pdf",
      "ref": "§ 3 Abs. 4–5, § 5, Anlage 1 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage 1 Nr. 1.1"
    },
    "reductions": [
      {
        "id": "mobilitaetskonzept",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept",
        "condition": "ab 10 neuen Wohnungen, Vertrag",
        "pctRange": [
          0,
          50
        ],
        "byRight": false,
        "ref": "§ 5"
      }
    ],
    "maxReductionPct": 50,
    "rounding": "round",
    "verified": true,
    "note": "Zone I/II (Karte Anlage 2, begründet mit ÖPNV-Erschließung, ohne Abstandsregel): nur 50 % bzw. 75 % müssen gebaut werden, der Rest wird in der Regel abgelöst – die Zahl der notwendigen Stellplätze sinkt nicht. Rundung auf eine Nachkommastelle nach Summenbildung."
  },
  {
    "id": "halle-saale",
    "scope": "municipality",
    "name": "Halle (Saale)",
    "land": "ST",
    "ags": "15002000",
    "source": {
      "title": "Stellplatzsatzung Halle (Saale)",
      "date": "23.02.2011, geändert 20.12.2023",
      "url": "https://halle.de/fileadmin/Binaries/Verwaltung/Stadtpolitik_und_Ortsrecht/Satzungen_und_Verordnungen/GB_II_Stadtentwicklung_Umwelt/FB_Staedtebau_und_Bauordnung/SR_317-02_Lesefassung.pdf",
      "ref": "Anlage 2 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 50,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": null,
        "perUnit": 0.7
      }
    ],
    "reductions": [
      {
        "id": "oepnv",
        "kind": "publicTransport",
        "label": "ÖPNV-Anschluss bis 500 m",
        "condition": "gesicherter, leistungsfähiger ÖPNV-Anschluss bis 500 m Fußweg; Maß nach Zahl der Angebote und Entfernung (keine Tabelle)",
        "pctRange": [
          0,
          30
        ],
        "byRight": false,
        "ref": "§ 2b Abs. 1"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Carsharing-Stellplätze",
        "condition": "vertraglich gebundener Betreiber mit Blauem Engel oder vergleichbarem Nachweis; Nachweis alle 4 Jahre",
        "replaces": 4,
        "byRight": true,
        "ref": "§ 2b Abs. 2"
      }
    ],
    "rounding": "ceil",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": null,
          "perUnit": 2
        }
      ],
      "ref": "Anlage 2 Nr. 1.1"
    },
    "payInLieu": {
      "byZone": {
        "Zone I": 12000,
        "Zone II": 9000,
        "Zone III": 5000
      }
    },
    "verified": false,
    "note": "Die Satzung enthält keine Rundungsregel (Aufrunden angenommen). Kein Sonderwert für geförderte Wohnungen."
  },
  {
    "id": "hamm",
    "scope": "municipality",
    "name": "Hamm",
    "land": "NW",
    "ags": "05915000",
    "source": {
      "title": "Stellplatzsatzung Hamm, 1. Fortschreibung",
      "date": "10.12.2024, ausgefertigt 19.12.2024",
      "url": "https://www.hamm.de/fileadmin/user_upload/Medienarchiv_neu/Dokumente/Stadtplanungsamt/Verkehr/Stellplatzsatzung_2025.pdf",
      "ref": "§ 3, Anlagen 1–3"
    },
    "obligation": true,
    "tiers": [],
    "perArea": {
      "m2": 75,
      "spots": 1.2,
      "maxPerUnit": 1
    },
    "subsidized": {
      "perUnit": 0.8,
      "ref": "Anlage 1"
    },
    "zones": [
      {
        "id": "city",
        "label": "City / City-Umgebung",
        "factor": 0.75,
        "criteria": "Karte Anlage; Grundzahl 0,9 statt 1,2 je 100 m² BGF"
      },
      {
        "id": "uebrig",
        "label": "Übriges Stadtgebiet",
        "factor": 1
      }
    ],
    "reductions": [
      {
        "id": "bonus-city",
        "kind": "publicTransport",
        "label": "Verkehrsbonus City",
        "condition": "Lage in der City laut Karte Anlage 2",
        "pct": 40,
        "group": "verkehrsbonus",
        "byRight": true,
        "ref": "§ 3, Anlage 2"
      },
      {
        "id": "bonus-city-umgebung",
        "kind": "publicTransport",
        "label": "Verkehrsbonus City-Umgebung",
        "condition": "Lage in der City-Umgebung laut Karte Anlage 2",
        "pct": 30,
        "group": "verkehrsbonus",
        "byRight": true,
        "ref": "§ 3, Anlage 2"
      },
      {
        "id": "bonus-20",
        "kind": "publicTransport",
        "label": "Verkehrsbonus 20 %",
        "condition": "laut Karte Anlage 2; Kriterien: Bezirk Mitte, Hauptbusachse mit ≥ 6 Abfahrten/h je Richtung im Umkreis 400 m oder Stadtteilzentrum im Umkreis 400 m",
        "pct": 20,
        "group": "verkehrsbonus",
        "auto": {
          "maxDistanceM": 400,
          "distance": "air",
          "modes": [
            "bus"
          ],
          "minPerHour": 6
        },
        "byRight": false,
        "ref": "§ 3, Anlage 2"
      },
      {
        "id": "bonus-10",
        "kind": "publicTransport",
        "label": "Verkehrsbonus 10 %",
        "condition": "laut Karte Anlage 2; Kriterien: Busachse mit ≥ 4 Abfahrten/h je Richtung im Umkreis 400 m oder SPNV-Halt im Umkreis 600 m",
        "pct": 10,
        "group": "verkehrsbonus",
        "auto": [
          {
            "maxDistanceM": 400,
            "distance": "air",
            "modes": [
              "bus"
            ],
            "minPerHour": 4
          },
          {
            "maxDistanceM": 600,
            "distance": "air",
            "modes": [
              "rail"
            ]
          }
        ],
        "byRight": false,
        "ref": "§ 3, Anlage 2"
      },
      {
        "id": "mobilitaetskonzept",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept",
        "condition": "mehr als 10 Stellplätze; je 10 % für Ticket, Leihrad, Carsharing",
        "pctRange": [
          0,
          30
        ],
        "byRight": false,
        "ref": "§ 3"
      }
    ],
    "maxReductionPct": 70,
    "rounding": "ceil",
    "verified": true,
    "note": "Bemessung 1,2 je 100 m² BGF (WF = 0,75 × BGF), höchstens 1 je Wohnung; gefördert (WFB NRW) 0,8, in City/City-Umgebung 0,6. Der Verkehrsbonus gilt rechtlich nach der Karte (Anlage 2); die Abstände und Takte sind die dahinterliegenden Kriterien, Messart und Verknüpfung stehen nicht im Text – deshalb nur als Hinweis (Ermessen) geprüft. Höchstgrenze 70 % nur in der City."
  },
  {
    "id": "heidelberg",
    "scope": "municipality",
    "name": "Heidelberg",
    "land": "BW",
    "ags": "08221000",
    "source": {
      "title": "Stellplatzsatzung Heidelberg (StPS)",
      "date": "13.11.2025",
      "url": "https://www.heidelberg.de/site/Heidelberg2021/get/documents_E467897731/heidelberg/Objektdatenbank/30/PDF/30_pdf_ortsr_6-34_Stellplatzsatzung.pdf",
      "ref": "§§ 3–5"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "reductions": [
      {
        "id": "oepnv",
        "kind": "publicTransport",
        "label": "Gute ÖPNV-Anbindung",
        "condition": "Hauseingang höchstens 300 m Fußweg zur Haltestelle, Mo–Fr 6–19 Uhr mind. 4 Fahrten/h und mind. 20-Min-Takt",
        "pct": 20,
        "auto": {
          "maxDistanceM": 300,
          "distance": "walk",
          "minPerHour": 4
        },
        "byRight": true,
        "ref": "§ 3"
      },
      {
        "id": "gefoerdert",
        "kind": "subsidizedHousing",
        "label": "Geförderte Mietwohnungen",
        "condition": "Landeswohnraumförderung mit Miet- und Belegungsbindung ≥30 Jahre; minus 1 Stellplatz je 3 geförderte Wohnungen",
        "pct": 33.34,
        "byRight": true,
        "ref": "§ 4"
      },
      {
        "id": "mobilitaet",
        "kind": "mobilityConcept",
        "label": "Konzept zur Verringerung der Kfz-Nachfrage",
        "condition": "mehr als 6 Wohnungen, ÖPNV-Bedingung § 3 erfüllt, mindestens ein gesicherter Carsharing-Platz (≤100 m)",
        "pct": 20,
        "byRight": true,
        "ref": "§ 5"
      }
    ],
    "maxReductionPct": 50,
    "rounding": "round",
    "verified": true,
    "note": "Gilt nicht im Patrick-Henry-Village. Die Fördermindung gilt je geförderter Wohnung (−1/3 Stellplatz); Fahrradplätze nach Bedarf (§ 37 Abs. 2 LBO)."
  },
  {
    "id": "ingolstadt",
    "scope": "municipality",
    "name": "Ingolstadt",
    "land": "BY",
    "ags": "09161000",
    "source": {
      "title": "Stellplatzsatzung Ingolstadt (StS)",
      "date": "17.06.2025, geändert 26.05.2026 (AM Nr. 28 vom 24.06.2026); Pflicht ab 01.10.2025",
      "url": "https://www.ingolstadt.de/output/download.php?fid=465.1133.1.PDF",
      "ref": "§§ 2, 4, 5, Anlage 1 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 40,
        "perUnit": 1
      },
      {
        "maxUnitArea": 120,
        "perUnit": 1.5
      },
      {
        "maxUnitArea": null,
        "perUnit": 2
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage 1 Nr. 1.1"
    },
    "reductions": [
      {
        "id": "mobilitaetskonzept",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept (ÖPNV-Voraussetzung)",
        "condition": "ab 10 Wohnungen; Richtlinie: Haltestelle(n) im Radius 600 m mit zusammen ≥ 3 Abfahrten/h je Richtung (Mo–Fr HVZ) und Nahversorger im Radius 800 m; Maßnahmen nach Katalog",
        "pctRange": [
          0,
          15
        ],
        "auto": {
          "maxDistanceM": 600,
          "distance": "air",
          "minPerHour": 3
        },
        "byRight": false,
        "ref": "§ 5; Richtlinie Mobilitätskonzept"
      }
    ],
    "maxReductionPct": 15,
    "rounding": "round",
    "verified": true,
    "note": "Staffel für Mehrfamilienhäuser (EFH/ZFH 2,0). Seniorenwohnungen 0,8, geförderte Studentenwohnungen 0,3. Die ÖPNV-Bedingung steht in der Richtlinie (https://www.ingolstadt.de/output/download.php?fid=3052.9915.1.PDF) und erlaubt nur den Antrag auf Mobilitätskonzept; die Prüfung nimmt den Takt der stärksten Haltestelle statt der Summe. Zonen I–III regeln nur den ablösbaren Anteil. Rundung auf eine Nachkommastelle nach Summenbildung."
  },
  {
    "id": "jena",
    "scope": "municipality",
    "name": "Jena",
    "land": "TH",
    "ags": "16053000",
    "source": {
      "title": "Stellplatzsatzung Jena",
      "date": "29.01.2025, in Kraft 21.02.2025",
      "url": "https://rathaus.jena.de/system/files/2025-02/07_25.pdf",
      "ref": "Anlage 1 Nr. 1.2, 1.7"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 29.99,
        "perUnit": 0.7
      },
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "zones": [
      {
        "id": "uebrig",
        "label": "Übriges Stadtgebiet",
        "factor": 1,
        "criteria": "weder einfache noch besondere Lagegunst (MFH 1–1,5)"
      },
      {
        "id": "einfach",
        "label": "Einfache ÖPNV-Lagegunst",
        "factor": 0.85,
        "criteria": "Gebäudekante <400 m Luftlinie zu Haltepunkt mit mind. 4 Fahrten/h je Richtung (Spitzenzeit); MFH 0,85–1",
        "auto": {
          "maxDistanceM": 400,
          "distance": "air",
          "minPerHour": 4
        }
      },
      {
        "id": "besonders",
        "label": "Besondere ÖPNV-Lagegunst",
        "factor": 0.75,
        "criteria": "Ortsteil Zentrum oder <300 m Luftlinie zu Haltepunkt mit mind. 6 Fahrten/h je Richtung; MFH 0,75–0,85",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "minPerHour": 6
        }
      }
    ],
    "reductions": [
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Carsharing-Stellplätze",
        "condition": "vertraglich gebundener Betreiber mit Blauem Engel oder vergleichbarem Nachweis",
        "replaces": 4,
        "maxSharePct": 10,
        "byRight": true,
        "ref": "§ 2 Abs. 4"
      }
    ],
    "rounding": "ceil",
    "bike": {
      "perArea": {
        "m2": 35,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.2"
    },
    "verified": false,
    "note": "Richtzahlen sind Spannen (Ermessen); übertragen ist jeweils der untere Wert. Mikroappartements unter 30 m² nach Lage 0,7/0,6/0,5 (Faktor ergibt 0,6 bzw. 0,53)."
  },
  {
    "id": "karlsruhe",
    "scope": "municipality",
    "name": "Karlsruhe",
    "land": "BW",
    "ags": "08212000",
    "source": {
      "title": "Stellplatzsatzung Karlsruhe (Nr. 892)",
      "date": "27.01.2026, in Kraft 20.02.2026",
      "url": "https://www.karlsruhe.de/fileadmin/user_upload/05_Mobilitaet_Stadtbild/052_Stadtplanung/1_Bebauungsplanung/Stellplatzsatzung/Rechtskraft/Nr._892_A_Satzung.pdf",
      "ref": "§ 2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 34.99,
        "perUnit": 0.75
      },
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "factor": 0.75,
      "ref": "§ 2 Abs. 2 Nr. 1"
    },
    "zones": [
      {
        "id": "zone1",
        "label": "Zone 1",
        "factor": 0.6,
        "criteria": "Karte Nr. 892 B; zentrale Stadtteile, abgegrenzt nach Pkw-Dichte je Stadtteil (Begründung), keine Abstandsregel"
      },
      {
        "id": "zone2",
        "label": "Zone 2",
        "factor": 0.8,
        "criteria": "Karte Nr. 892 B; angrenzende Stadtteile, abgegrenzt nach Pkw-Dichte je Stadtteil (Begründung), keine Abstandsregel"
      },
      {
        "id": "zone3-tram",
        "label": "Zone 3 mit Tram/Stadtbahn bis 400 m",
        "factor": 0.8,
        "criteria": "Zone 3 und Tram- oder Stadtbahnhaltestelle im Radius 400 m",
        "auto": {
          "maxDistanceM": 400,
          "distance": "air",
          "modes": [
            "tram"
          ]
        }
      },
      {
        "id": "zone3",
        "label": "Zone 3",
        "factor": 1,
        "criteria": "Karte Nr. 892 B"
      }
    ],
    "reductions": [
      {
        "id": "altenwohnung",
        "kind": "other",
        "label": "Altenwohnungen",
        "condition": "dauerhaft alten Menschen überlassen, barrierefrei nach § 39 LBO, Zweckbindung gesichert; nicht kumulierbar mit Förderung/Kleinwohnung",
        "pct": 50,
        "byRight": true,
        "ref": "§ 2 Abs. 2 Nr. 2"
      }
    ],
    "rounding": "round",
    "bike": {
      "perArea": {
        "m2": 30,
        "spots": 1
      },
      "ref": "§ 3 Abs. 1"
    },
    "verified": true,
    "note": "Minderungen für geförderte Wohnungen, Altenwohnungen und Wohnungen unter 35 m² sind nicht kumulierbar (§ 2 Abs. 2). Fahrradpflicht nur bei mehr als 2 Wohnungen, je angefangene 30 m² Gesamtwohnfläche; Mobilitätskonzept nur über Öffnungsklausel ohne Zahl."
  },
  {
    "id": "koeln",
    "scope": "municipality",
    "name": "Köln",
    "land": "NW",
    "ags": "05315000",
    "source": {
      "title": "Stellplatzsatzung Köln",
      "date": "31.05.2022",
      "url": "https://cdn.stadt-koeln.de/mediaasset/content/bekanntmachungen/2022/2022.06.22_0126-01_stellplatzsatzung_31.05.2022.pdf",
      "ref": "Anlage 1 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 49.99,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": 74.99,
        "perUnit": 0.6667
      },
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "factor": 0.8,
      "ref": "Anlage 1 Nr. 1.3"
    },
    "zones": [
      {
        "id": "r10",
        "label": "ÖPNV-Reduktionsfläche 10 %",
        "factor": 0.9,
        "criteria": "Karte Anlage 2 (Reduktionsflächen)"
      },
      {
        "id": "r20",
        "label": "ÖPNV-Reduktionsfläche 20 %",
        "factor": 0.8,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "r25",
        "label": "ÖPNV-Reduktionsfläche 25 %",
        "factor": 0.75,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "r30",
        "label": "ÖPNV-Reduktionsfläche 30 %",
        "factor": 0.7,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "r40",
        "label": "ÖPNV-Reduktionsfläche 40 %",
        "factor": 0.6,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "r50",
        "label": "ÖPNV-Reduktionsfläche 50 %",
        "factor": 0.5,
        "criteria": "Karte Anlage 2"
      }
    ],
    "reductions": [
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Förderung Car-Sharing",
        "condition": "nur ab 81 notwendigen Stellplätzen; öffentliche CS-Station mit 3–5 Plätzen auf dem Grundstück oder ≤ 200 m, oder Car-Pooling; Vertrag",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "§ 4 Abs. 2, Anlage 3"
      },
      {
        "id": "oepnv-ticket",
        "kind": "mobilityConcept",
        "label": "ÖPNV-Vergünstigung (Mieterticket u. ä.)",
        "condition": "nur ab 81 notwendigen Stellplätzen; Job-, Semester- oder Mietertickets für die Nutzer",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 3"
      },
      {
        "id": "rad",
        "kind": "bikeSubstitution",
        "label": "Radverkehrsförderung",
        "condition": "nur ab 81 notwendigen Stellplätzen; z. B. +30 % Abstellplätze, Lastenradverleih, E-Bike-Laden, Leihstation",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 3"
      },
      {
        "id": "mobilitaetskonzept",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept mit Gutachten",
        "condition": "nur ab 81 notwendigen Stellplätzen; weitere Minderung im Einzelfall mit gutachterlichem Nachweis",
        "pctRange": [
          0,
          50
        ],
        "byRight": false,
        "ref": "Anlage 3"
      }
    ],
    "maxReductionPct": 50,
    "capIncludesZone": true,
    "rounding": "round",
    "bike": {
      "perArea": {
        "m2": 30,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "byZone": {
        "Gebietszone I": 15320,
        "Gebietszone II": 10600,
        "Gebietszone III": 7420
      },
      "note": "Stand 2022; Anpassung alle zwei Jahre nach Baukostenindex (§ 8 Abs. 2). Über 50 % hinausgehende Minderung ist abzulösen (§ 6 Abs. 2)."
    },
    "verified": true,
    "note": "Größengrenzen: unter 50 m², 50 bis unter 75 m², ab 75 m². Gefördert: Faktor 0,5 bei Einkommensklasse A mit 30-jähriger Bindung (auch barrierefreie Single-Wohnungen ≤ 55 m²), sonst 0,8. Fahrrad: Wohnungen unter 75 m² 1 je Wohnung, darüber 1 je 30 m²."
  },
  {
    "id": "krefeld",
    "scope": "municipality",
    "name": "Krefeld",
    "land": "NW",
    "ags": "05114000",
    "source": {
      "title": "Stellplatzsatzung Krefeld",
      "date": "13.04.2023 (Amtsblatt 16/2023)",
      "url": "https://service.krefeld.de/system/files/2024-05/6.25_stellplatzsatzung_der_stadt_krefeld.pdf",
      "ref": "§§ 3–5, Anlagen 1–3"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 60,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": 90,
        "perUnit": 1
      },
      {
        "maxUnitArea": 130,
        "perUnit": 1.5
      },
      {
        "maxUnitArea": null,
        "perUnit": 2
      }
    ],
    "zones": [
      {
        "id": "zone-0",
        "label": "Zone 0",
        "factor": 0.25,
        "criteria": "Karte Anlage"
      },
      {
        "id": "zone-I",
        "label": "Zone I",
        "factor": 0.9,
        "criteria": "Karte Anlage"
      },
      {
        "id": "zone-II",
        "label": "Zone II",
        "factor": 0.95,
        "criteria": "Karte Anlage"
      },
      {
        "id": "zone-III",
        "label": "Zone III",
        "factor": 1,
        "criteria": "Karte Anlage"
      }
    ],
    "reductions": [
      {
        "id": "oepnv-bus",
        "kind": "publicTransport",
        "label": "Bus/Straßenbahn bis 250 m",
        "condition": "Haltestelle Bus oder Straßenbahn mit mind. 20-min-Takt ≤ 250 m Fußweg ab Hauseingang (nicht Luftlinie)",
        "pct": 10,
        "auto": {
          "maxDistanceM": 250,
          "distance": "walk",
          "modes": [
            "bus",
            "tram"
          ],
          "minPerHour": 3
        },
        "byRight": false,
        "ref": "§ 3 Abs. 5"
      },
      {
        "id": "oepnv-spnv",
        "kind": "publicTransport",
        "label": "SPNV-Bahnhof bis 1.000 m",
        "condition": "SPNV-Bahnhof ≤ 1.000 m Fußweg ab Hauseingang",
        "pct": 10,
        "auto": {
          "maxDistanceM": 1000,
          "distance": "walk",
          "modes": [
            "rail"
          ]
        },
        "byRight": false,
        "ref": "§ 3 Abs. 5"
      },
      {
        "id": "massnahmen",
        "kind": "mobilityConcept",
        "label": "Mobilitätsmaßnahmen",
        "condition": "mehr als 10 Stellplätze; je Maßnahme 15 %",
        "pctRange": [
          0,
          45
        ],
        "byRight": false,
        "ref": "§ 4"
      }
    ],
    "maxReductionPct": 50,
    "capIncludesZone": true,
    "rounding": "round",
    "verified": true,
    "note": "Staffel für Mehrfamilienhäuser (Grenzen 60/90/130 m²). Die beiden ÖPNV-Boni sind „kann“-Regeln und werden addiert. Zone, ÖPNV und Maßnahmen zusammen höchstens 50 %; Rundung kaufmännisch erst im Endergebnis. Kein eigener Wert für geförderte Wohnungen; Spanne der Maßnahmen ist eine Annahme (Zahl der Maßnahmen offen)."
  },
  {
    "id": "leipzig",
    "scope": "municipality",
    "name": "Leipzig",
    "land": "SN",
    "ags": "14713000",
    "source": {
      "title": "Stellplatzsatzung Leipzig",
      "date": "26.06.2025, in Kraft 05.10.2025",
      "url": "https://www.leipzig.de/service-portal/satzungen/details/satzung/6-09-01/download",
      "ref": "Anlage 1 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 50,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": null,
        "perUnit": 0.7
      }
    ],
    "subsidized": {
      "factor": 0.5,
      "ref": "Anlage 1 Nr. 1.4"
    },
    "reductions": [
      {
        "id": "oepnv-10",
        "kind": "publicTransport",
        "label": "ÖPNV-Punkte 1",
        "condition": "Punktesumme 1 nach Tabelle § 4 Abs. 1 (Tram/Bus/SPNV, Takt Mo–Fr 10–11 Uhr, Fußweg <300 m bzw. 300–500 m)",
        "pct": 10,
        "group": "oepnv",
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      },
      {
        "id": "oepnv-15",
        "kind": "publicTransport",
        "label": "ÖPNV-Punkte 1,5",
        "condition": "Punktesumme 1,5 nach Tabelle § 4 Abs. 1 (Tram/Bus/SPNV, Takt Mo–Fr 10–11 Uhr, Fußweg <300 m bzw. 300–500 m)",
        "pct": 15,
        "group": "oepnv",
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      },
      {
        "id": "oepnv-20",
        "kind": "publicTransport",
        "label": "ÖPNV-Punkte 2",
        "condition": "Punktesumme 2 nach Tabelle § 4 Abs. 1 (Tram/Bus/SPNV, Takt Mo–Fr 10–11 Uhr, Fußweg <300 m bzw. 300–500 m)",
        "pct": 20,
        "group": "oepnv",
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      },
      {
        "id": "oepnv-25",
        "kind": "publicTransport",
        "label": "ÖPNV-Punkte 2,5",
        "condition": "Punktesumme 2,5 nach Tabelle § 4 Abs. 1 (Tram/Bus/SPNV, Takt Mo–Fr 10–11 Uhr, Fußweg <300 m bzw. 300–500 m)",
        "pct": 25,
        "group": "oepnv",
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      },
      {
        "id": "oepnv-30",
        "kind": "publicTransport",
        "label": "ÖPNV-Punkte ab 3",
        "condition": "Punktesumme ab 3 nach Tabelle § 4 Abs. 1 (Tram/Bus/SPNV, Takt Mo–Fr 10–11 Uhr, Fußweg <300 m bzw. 300–500 m)",
        "pct": 30,
        "group": "oepnv",
        "byRight": false,
        "ref": "§ 4 Abs. 1"
      },
      {
        "id": "zentrum",
        "kind": "other",
        "label": "Kernbereich eines Zentrums",
        "condition": "Kerneinzugsbereich eines A-, B-, C- oder D-Zentrums nach STEP Zentren",
        "pct": 5,
        "byRight": false,
        "ref": "§ 4 Abs. 2"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Carsharing-Stellplätze auf dem Grundstück",
        "condition": "Carsharing-Stellplätze im Rahmen des Vorhabens auf dem eigenen Grundstück",
        "replaces": 5,
        "excludes": [
          "carsharing-station"
        ],
        "byRight": false,
        "ref": "§ 4 Abs. 3 S. 1"
      },
      {
        "id": "carsharing-station",
        "kind": "carSharing",
        "label": "Öffentliche Carsharing-Station bis 500 m",
        "condition": "feste, öffentlich zugängliche Carsharing-Station höchstens 500 m Fußweg vom Gebäudeeingang (alternativ zu S. 1)",
        "pct": 5,
        "excludes": [
          "carsharing"
        ],
        "byRight": false,
        "ref": "§ 4 Abs. 3 S. 2"
      },
      {
        "id": "mobilitaet-wohnen",
        "kind": "mobilityConcept",
        "label": "Mobilitätsmaßnahmen Wohnen",
        "condition": "alle drei: Stellplätze im Gemeinschaftseigentum oder ≥10 % unvermietet; Paketboxstation; Stellplätze in Quartiersgarage/Mobilitäts-Hub (ca. 500 m)",
        "pct": 10,
        "byRight": false,
        "ref": "§ 4 Abs. 4"
      }
    ],
    "maxReductionPct": 80,
    "rounding": "ceil",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": null,
          "perUnit": 2
        }
      ],
      "ref": "Anlage 1 Nr. 1.1"
    },
    "payInLieu": {
      "byZone": {
        "Zone 1": 10000,
        "Zone 2": 8200,
        "Zone 3": 4100
      },
      "note": "Stellplatzablösesatzung 2005"
    },
    "verified": false,
    "note": "Geförderte Wohnungen (§ 26 WoFG) laut Satzung 0,25 bis 45 m² und 0,35 darüber; als Faktor 0,5 übertragen, für 45–50 m² ergibt das 0,25 statt 0,35. Weitere Option: je 10 zusätzliche Fahrradplätze entfällt 1 Kfz-Stellplatz (§ 4 Abs. 9, im Format nicht abbildbar)."
  },
  {
    "id": "leverkusen",
    "scope": "municipality",
    "name": "Leverkusen",
    "land": "NW",
    "ags": "05316000",
    "source": {
      "title": "Stellplatzsatzung Leverkusen",
      "date": "30.08.2021, in Kraft 09.10.2021",
      "url": "https://www.leverkusen.de/service/veroeffentlichungen/satzungen-verordnungen/dez-3/Stellplatzsatzung-mit-Anlagen.pdf",
      "ref": "§ 3, Anlagen 1–2"
    },
    "obligation": true,
    "tiers": [],
    "perArea": {
      "m2": 75,
      "spots": 1.2
    },
    "reductions": [
      {
        "id": "oepnv-sehr-gut",
        "kind": "publicTransport",
        "label": "Sehr gute ÖPNV-Anbindung",
        "condition": "SPNV-Halt ≤ 500 m Fußweg, oder Schnellbus ≤ 300 m Fußweg mit Direktanbindung an SPNV (≤ 10 min Fahrzeit) und mind. 10-min-Takt Mo–Sa 6–19 Uhr",
        "pct": 30,
        "group": "oepnv",
        "auto": [
          {
            "maxDistanceM": 500,
            "distance": "walk",
            "modes": [
              "rail"
            ]
          },
          {
            "maxDistanceM": 300,
            "distance": "walk",
            "modes": [
              "bus"
            ],
            "minPerHour": 6
          }
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 3"
      },
      {
        "id": "oepnv-gut",
        "kind": "publicTransport",
        "label": "Gute ÖPNV-Anbindung",
        "condition": "Bushaltestelle oder Halt Schlebusch (KVB 4) ≤ 300 m Fußweg mit mind. 15-min-Takt",
        "pct": 20,
        "group": "oepnv",
        "auto": {
          "maxDistanceM": 300,
          "distance": "walk",
          "modes": [
            "bus",
            "tram"
          ],
          "minPerHour": 4
        },
        "byRight": false,
        "ref": "§ 3 Abs. 3"
      },
      {
        "id": "mobilstation",
        "kind": "publicTransport",
        "label": "Mobilstation am Halt",
        "condition": "Halt der Stufe „gut“ als Mobilstation ausgebaut",
        "pct": 5,
        "byRight": false,
        "ref": "§ 3 Abs. 3"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Carsharing-Fahrzeug",
        "condition": "Maßnahme nach Anlage 2, meist erst ab 20 Stellplätzen",
        "replaces": 3,
        "byRight": false,
        "ref": "Anlage 2"
      },
      {
        "id": "massnahmen",
        "kind": "mobilityConcept",
        "label": "Mobilitätsmaßnahmen",
        "condition": "Maßnahmen nach Anlage 2 (Tickets, Rad, Sharing), meist erst ab 20 Stellplätzen; zusammen höchstens 30 %",
        "pctRange": [
          0,
          30
        ],
        "byRight": false,
        "ref": "Anlage 2"
      }
    ],
    "maxReductionPct": 40,
    "rounding": "ceil",
    "verified": true,
    "note": "Bemessung 1,2 je 100 m² BGF, umgerechnet wie Frankfurt (WF = 0,75 × BGF). Die ÖPNV-Stufen sind „kann“-Regeln mit abschließenden Kriterien, Nachweis mit dem Bauantrag; die Direktanbindung des Schnellbusses an die Schiene prüft die Automatik nicht. Zonen I/II betreffen nur die Ablöse. Kein eigener Wert für geförderte Wohnungen."
  },
  {
    "id": "mainz",
    "scope": "municipality",
    "name": "Mainz",
    "land": "RP",
    "ags": "07315000",
    "source": {
      "title": "Stellplatzsatzung Mainz",
      "date": "13.11.2020",
      "url": "https://www.mainz.de/verzeichnisse/ortsrecht/stellplatzsatzung-der-landeshauptstadt-mainz-vom-13-11-2020.php.media/181117/stellplatzsatzung-mainz-vom-13-11-2020.pdf",
      "ref": "Anlage 1 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "perUnit": 0.8,
      "ref": "Anlage 1 Nr. 1.2"
    },
    "zones": [
      {
        "id": "i",
        "label": "Gebietszone I (ÖPNV-Bonus −30 %)",
        "factor": 0.7,
        "criteria": "parzellenscharfe Karte (§ 4 Abs. 3)"
      },
      {
        "id": "ii",
        "label": "Gebietszone II (−20 %)",
        "factor": 0.8,
        "criteria": "Karte § 4 Abs. 3"
      },
      {
        "id": "iii",
        "label": "Gebietszone III (−10 %)",
        "factor": 0.9,
        "criteria": "Karte § 4 Abs. 3"
      },
      {
        "id": "rest",
        "label": "übriges Stadtgebiet",
        "factor": 1
      }
    ],
    "reductions": [
      {
        "id": "mobil-pauschal",
        "kind": "mobilityConcept",
        "label": "Qualifizierte Mobilitätsverbesserung",
        "condition": "mind. 5 Stellplätze; 2 von 4: Fahrradplätze +50 %, Carsharing ≤ 300 m, ÖPNV-Zeitkarten, Rad-/Lastenrad-Sharing ≤ 100 m; jährlicher Nachweis",
        "pct": 10,
        "group": "mobil",
        "byRight": false,
        "ref": "§ 5 Abs. 1"
      },
      {
        "id": "mobil-gutachten",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept mit Gutachten",
        "condition": "wie § 5 Abs. 1 plus Sachverständigengutachten mit Nachweis des Reduktionspotenzials",
        "pctRange": [
          10,
          30
        ],
        "group": "mobil",
        "byRight": false,
        "ref": "§ 5 Abs. 2"
      }
    ],
    "rounding": "round",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": 50,
          "perUnit": 1
        },
        {
          "maxUnitArea": 85,
          "perUnit": 2
        },
        {
          "maxUnitArea": 120,
          "perUnit": 3
        },
        {
          "maxUnitArea": 155,
          "perUnit": 4
        },
        {
          "maxUnitArea": null,
          "perUnit": 5
        }
      ],
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "byZone": {
        "Zone 1 Innenstadt": 13651.49,
        "Zone 2 übriges Stadtgebiet": 7669.38
      },
      "note": "Ablösesatzung 2008; Anpassung über die Haushaltssatzung vorbehalten."
    },
    "verified": true,
    "note": "Besucheranteil 10 % ist in der Grundzahl enthalten. § 5-Minderung bezieht sich auf das Ergebnis nach Zonenminderung (wirkt multiplikativ); keine Gesamtobergrenze. Fahrrad: 1 bis 50 m², je weitere angefangene 35 m² +1 (über 155 m² entsprechend weiter)."
  },
  {
    "id": "moenchengladbach",
    "scope": "municipality",
    "name": "Mönchengladbach",
    "land": "NW",
    "ags": "05116000",
    "source": {
      "title": "Mobilitätssatzung Mönchengladbach (63.1)",
      "date": "11.12.2019",
      "url": "https://www.moenchengladbach.de/fileadmin/news_import/Ortsrecht/60-ff/63.1_-__Mobilit%C3%A4tssatzung.pdf",
      "ref": "Anlage 1 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [],
    "perArea": {
      "m2": 75,
      "spots": 1.2
    },
    "zones": [
      {
        "id": "i",
        "label": "Zone I – Innerstädtischer Bereich (Lage-Bonus 10 %)",
        "factor": 0.9,
        "criteria": "Stadtteile Am Wasserturm, Dahl, Eicken, Geistenbeck, Gladbach, Heyden, Hardterbroich, Pesch, Rheydt, Westend u. a. (§ 3 Abs. 3 a)"
      },
      {
        "id": "ii",
        "label": "Zone II – Übergangsbereich (Lage-Bonus 5 %)",
        "factor": 0.95,
        "criteria": "Stadtteile Bettrath-Hoven, Bonnenbroich, Giesenkirchen-Mitte, Lürrip, Neuwerk-Mitte, Odenkirchen-Mitte, Rheindahlen-Mitte, Wickrath-Mitte u. a."
      },
      {
        "id": "iii",
        "label": "Zone III – Übriger Bereich",
        "factor": 1,
        "criteria": "übrige Stadtteile"
      }
    ],
    "reductions": [
      {
        "id": "bus-zone1",
        "kind": "publicTransport",
        "label": "ÖPNV-Bonus Zone I",
        "condition": "nur Zone I; auf Antrag; 300 m Radius um Bushaltestelle mit mind. 20-Min.-Takt Mo–Fr 7–18 Uhr",
        "pct": 10,
        "group": "oepnv",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "modes": [
            "bus"
          ],
          "minPerHour": 3
        },
        "byRight": false,
        "ref": "§ 3 Abs. 3 a"
      },
      {
        "id": "bus-zone23",
        "kind": "publicTransport",
        "label": "ÖPNV-Bonus Zone II/III",
        "condition": "nur Zone II oder III; auf Antrag; 300 m Radius um Bushaltestelle mit mind. 20-Min.-Takt Mo–Fr 7–18 Uhr",
        "pct": 5,
        "group": "oepnv",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "modes": [
            "bus"
          ],
          "minPerHour": 3
        },
        "byRight": false,
        "ref": "§ 3 Abs. 3 b, c"
      },
      {
        "id": "spnv-10",
        "kind": "publicTransport",
        "label": "SPNV-Bonus 10 %",
        "condition": "Zone I: 1.000 m um Hbf MG oder Hbf Rheydt; Zone II: dto. oder 600 m um Lürrip, Rheindahlen-Mitte, Wickrath, Rheydt-Odenkirchen; auf Antrag",
        "pct": 10,
        "group": "spnv",
        "byRight": false,
        "ref": "§ 3 Abs. 3 a, b"
      },
      {
        "id": "spnv-5",
        "kind": "publicTransport",
        "label": "SPNV-Bonus 5 % (Zone III)",
        "condition": "Zone III: 600 m um Lürrip, Herrath, Rheydt-Odenkirchen oder MG-Genhausen; auf Antrag",
        "pct": 5,
        "group": "spnv",
        "byRight": false,
        "ref": "§ 3 Abs. 3 c"
      },
      {
        "id": "mobil-info",
        "kind": "mobilityConcept",
        "label": "Mobilitätsinformationen",
        "condition": "mehr als 10 Stellplätze; öffentlich-rechtlicher Vertrag; Maßnahmen zusammen max. 50 %",
        "pctRange": [
          0,
          5
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 5, Anlage 4"
      },
      {
        "id": "parkraum",
        "kind": "mobilityConcept",
        "label": "Parkraumbewirtschaftung",
        "condition": "> 10 Stellplätze; mind. 20 €/Monat offen, 40 €/Monat überdacht",
        "pctRange": [
          5,
          10
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "oepnv-ticket",
        "kind": "mobilityConcept",
        "label": "ÖPNV-Vergünstigung",
        "condition": "> 10 Stellplätze; vergünstigte Zeitkarten für die Hauptnutzer",
        "pctRange": [
          5,
          20
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Förderung CarSharing",
        "condition": "> 10 Stellplätze; CarSharing-Station oder Car-Pooling-Plattform",
        "pctRange": [
          0,
          10
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "fahrrad-ersatz",
        "kind": "bikeSubstitution",
        "label": "Zusätzliche Fahrradabstellplätze",
        "condition": "4 zusätzliche Fahrradplätze ersetzen 1 Stellplatz, bis 1/4; nicht mit notwendigen verrechenbar",
        "pctRange": [
          0,
          25
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "radverleih",
        "kind": "bikeSubstitution",
        "label": "Fahrradverleihsystem",
        "condition": "> 10 Stellplätze; Verleihstation, Lastenräder, Reparatur",
        "pctRange": [
          0,
          5
        ],
        "byRight": false,
        "ref": "Anlage 4"
      },
      {
        "id": "weitere",
        "kind": "other",
        "label": "Weitere Maßnahmen",
        "condition": "> 10 Stellplätze; im Vertrag festgelegt",
        "pctRange": [
          0,
          25
        ],
        "byRight": false,
        "ref": "Anlage 4"
      }
    ],
    "rounding": "ceil",
    "bike": {
      "perArea": {
        "m2": 25,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "note": "0,8 × (6.250 € + 25 m² × Bodenpreis/Bodenrichtwert), auf volle 100 € aufgerundet; Fahrradplatz 1.250 € (§ 6)."
    },
    "verified": false,
    "note": "Bemessung 1,2 Stellplätze und 3 Fahrradplätze je ANGEFANGENE 100 m² BGF (also aufrunden), umgerechnet mit Wohnfläche = 0,75 × BGF. ÖPNV-/SPNV-Bonus hängen von der Zone ab und liegen außerhalb der 50-%-Grenze der Mobilitätsmaßnahmen."
  },
  {
    "id": "muenchen",
    "scope": "municipality",
    "name": "München",
    "land": "BY",
    "ags": "09162000",
    "source": {
      "title": "Stellplatzsatzung München (StPlS)",
      "date": "01.10.2025",
      "url": "https://stadt.muenchen.de/rathaus/stadtrecht/vorschrift/926.html",
      "ref": "Anlage 1 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage 1 Nr. 1.1 b"
    },
    "reductions": [],
    "rounding": "round",
    "bike": {
      "perArea": {
        "m2": 40,
        "spots": 1
      },
      "ref": "FabS Anlage Nr. 1.1"
    },
    "verified": true,
    "note": "Zonen gelten nur für Nichtwohnen. Mit qualifiziertem Mobilitätskonzept ist von reduziertem Bedarf auszugehen (§ 3 Abs. 2), ohne Zahl; Mietwohnungen mit städtischer Bindung außerhalb BayWoFG 0,8. ÖPNV-Lage (U-/S-Bahn ≤ 600 m, Tram ≤ 400 m radial ab Bahnsteigmitte, § 4 Abs. 3 c) mindert nur Nichtwohnnutzungen auf 75 %, nicht Wohnungen."
  },
  {
    "id": "muenster",
    "scope": "municipality",
    "name": "Münster",
    "land": "NW",
    "ags": "05515000",
    "source": {
      "title": "Stellplatzsatzung Münster (63.13)",
      "date": "16.12.2019",
      "url": "https://www.stadt-muenster.de/recht/ortsrecht/satzungen/detailansicht/satzungsnummer/63.13",
      "ref": "Anlage 1 Nr. 1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 29.99,
        "perUnit": 0.25
      },
      {
        "maxUnitArea": 50,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": 150,
        "perUnit": 1
      },
      {
        "maxUnitArea": null,
        "perUnit": 2
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage 1 Nr. 1.5"
    },
    "zones": [
      {
        "id": "altstadt",
        "label": "Altstadt und östlicher Bahnhofsbereich (−20 %)",
        "factor": 0.8,
        "criteria": "Karte Anlage 3 (hoher ÖPNV-Anteil); Minderung 'kann'"
      }
    ],
    "reductions": [
      {
        "id": "bus-10",
        "kind": "publicTransport",
        "label": "Bushaltestelle 300 m, 10-Minuten-Takt",
        "condition": "Einzugsradius 300 m einer Bushaltestelle mit 10-Minuten-Takt",
        "pct": 15,
        "group": "bus",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "modes": [
            "bus"
          ],
          "minPerHour": 6
        },
        "byRight": false,
        "ref": "§ 3 Abs. 1"
      },
      {
        "id": "bus-20",
        "kind": "publicTransport",
        "label": "Bushaltestelle 300 m, 20-Minuten-Takt",
        "condition": "Einzugsradius 300 m einer Bushaltestelle mit 20-Minuten-Takt",
        "pct": 10,
        "group": "bus",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "modes": [
            "bus"
          ],
          "minPerHour": 3
        },
        "byRight": false,
        "ref": "§ 3 Abs. 1"
      },
      {
        "id": "fahrrad-ersatz",
        "kind": "bikeSubstitution",
        "label": "Fahrradplätze statt Stellplätze",
        "condition": "4 Fahrradplätze ersetzen 1 Stellplatz, bis 1/4",
        "pctRange": [
          0,
          25
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 6"
      },
      {
        "id": "mobilitaetskonzept",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept",
        "condition": "besondere Maßnahmen, nachhaltige Minderung nachgewiesen, öffentlich-rechtlich gesichert; Einzelfall",
        "pctRange": [
          0,
          100
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 8"
      }
    ],
    "rounding": "ceil",
    "bike": {
      "perArea": {
        "m2": 30,
        "spots": 1
      },
      "ref": "Anlage 2 Nr. 1.1"
    },
    "payInLieu": {
      "byZone": {
        "Zone I": 12500,
        "Zone II": 7970,
        "Zone III": 5490
      }
    },
    "verified": true,
    "note": "Größengrenzen: unter 30 m², bis 50 m², über 50 m², über 150 m² (2. Platz darf gefangen sein). Ob Altstadt- und Bus-Minderung kumulieren, regelt § 3 Abs. 1 nicht (Aufzählung eher als Alternativen)."
  },
  {
    "id": "nuernberg",
    "scope": "municipality",
    "name": "Nürnberg",
    "land": "BY",
    "ags": "09564000",
    "source": {
      "title": "Stellplatzsatzung Nürnberg (StS)",
      "date": "14.12.2007, geändert 28.07.2025",
      "url": "https://www.nuernberg.de/imperia/md/stadtrecht/dokumente/630_746.pdf",
      "ref": "Anlage Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 100,
        "perUnit": 1
      },
      {
        "maxUnitArea": null,
        "perUnit": 2
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage Nr. 1.2"
    },
    "zones": [
      {
        "id": "zone-1",
        "label": "Zone 1 (innerhalb Ring B 4R)",
        "factor": 0.8,
        "criteria": "innerhalb des Rings der B 4R, Straßenzug in § 2 Abs. 4"
      },
      {
        "id": "zone-2",
        "label": "Zone 2 (übriges Stadtgebiet)",
        "factor": 1
      }
    ],
    "reductions": [
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Stationsgebundenes Carsharing",
        "condition": "mind. 5 Wohnungen, Vertrag mit qualifiziertem Anbieter, Flächen für die ersetzten Stellplätze bleiben vorgehalten (begrünt)",
        "replaces": 5,
        "maxSharePct": 80,
        "byRight": false,
        "ref": "Vollzugsanweisung 630.747 Nr. 9"
      }
    ],
    "rounding": "round",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": 50,
          "perUnit": 1
        },
        {
          "maxUnitArea": 100,
          "perUnit": 2
        },
        {
          "maxUnitArea": null,
          "perUnit": 3
        }
      ],
      "ref": "Anlage Nr. 1.1"
    },
    "payInLieu": {
      "byZone": {
        "Zone 1": 15000,
        "Zone 2": 11500
      }
    },
    "verified": true,
    "note": "Geförderte Mietwohnungen nur bei Bindung ≥25 Jahre und Dienstbarkeit. Carsharing-Regel steht in der Vollzugsanweisung (Abweichung), nicht in der Satzung."
  },
  {
    "id": "offenbach-am-main",
    "scope": "municipality",
    "name": "Offenbach am Main",
    "land": "HE",
    "ags": "06413000",
    "source": {
      "title": "Stellplatzsatzung Offenbach am Main",
      "date": "30.11.2023",
      "url": "https://www.offenbach.de/vv/Stellplatzsatzung.pdf",
      "ref": "Anlage 1 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "reductions": [
      {
        "id": "fahrrad-ersatz",
        "kind": "bikeSubstitution",
        "label": "Ersatz durch Fahrradplätze",
        "condition": "außerhalb der Sonderzone bis 25 % (in der Sonderzone bis 50 %) der Stellplätze",
        "pctRange": [
          0,
          25
        ],
        "byRight": true,
        "ref": "Satzung"
      }
    ],
    "rounding": "round",
    "cap": {
      "perUnit": 0.5,
      "smallUpToUnits": 14,
      "smallPerUnit": 0,
      "until": "2030-12-31",
      "label": "Deckel § 52 Abs. 1a HBO",
      "ref": "§ 52 Abs. 1a HBO"
    },
    "verified": true,
    "note": "Keine ÖPNV-Minderung; Sonderzonen per Karte mit gleichem Wohnwert. WG-Zimmer zählen als Wohneinheit. Mobilitätskonzept ab 20 Stellplätzen im Ermessen ohne Zahl. Laut Merkblatt 10.12.2025 ist die Berechnung nach Satzung trotz HBO-Deckel vorzulegen."
  },
  {
    "id": "potsdam",
    "scope": "municipality",
    "name": "Potsdam",
    "land": "BB",
    "ags": "12054000",
    "source": {
      "title": "Stellplatzsatzung Potsdam",
      "date": "01.12.2021",
      "url": "https://www.potsdam.de/system/files/documents/stellplatzsatzung_2021-12-10.pdf",
      "ref": "Anlage 1 Nr. 1.1, § 3 Abs. 3"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0.5
      }
    ],
    "zones": [
      {
        "id": "mg-I",
        "label": "Minderungsgebiet I (historische Innenstadt)",
        "factor": 0.5,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "mg-II",
        "label": "Minderungsgebiet II (erweiterte Innenstadt)",
        "factor": 0.75,
        "criteria": "Karte Anlage 2"
      },
      {
        "id": "oepnv-300",
        "label": "Haltestelle bis 300 m",
        "factor": 0.75,
        "criteria": "übriges Stadtgebiet, ≤300 m Luftlinie zu Haltestelle mit mind. 3 Fahrten/h je Richtung Mo–Fr 7–20 Uhr",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "minPerHour": 3
        }
      },
      {
        "id": "uebrig",
        "label": "Übriges Stadtgebiet",
        "factor": 1
      }
    ],
    "reductions": [],
    "rounding": "round",
    "bike": {
      "perArea": {
        "m2": 35,
        "spots": 1
      },
      "ref": "Anlage 1 Nr. 1.1"
    },
    "verified": true,
    "note": "Gebäude mit bis zu 2 Wohnungen: keine Kfz- und Fahrradpflicht; Fahrrad mind. 1 je Wohnung. Mobilitätskonzept per Vertrag ohne feste Quote; Ablöse nur nach Orientierungswerten der Begründung."
  },
  {
    "id": "regensburg",
    "scope": "municipality",
    "name": "Regensburg",
    "land": "BY",
    "ags": "09362000",
    "source": {
      "title": "Stellplatzsatzung Regensburg (StS)",
      "date": "01.02.2013, geändert 25.09.2025",
      "url": "https://www.regensburg.de/sixcms/media.php/140/17.3.1.pdf",
      "ref": "Anlage 1 Nr. 1.4–1.6"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 85,
        "perUnit": 1
      },
      {
        "maxUnitArea": null,
        "perUnit": 1.5
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage 1 Nr. 1.6"
    },
    "reductions": [
      {
        "id": "zone-1",
        "kind": "publicTransport",
        "label": "Zone I",
        "condition": "Grundstück in Zone I (Karte Anlage 2)",
        "pct": 20,
        "group": "lage",
        "byRight": true,
        "ref": "§ 5 Abs. 2"
      },
      {
        "id": "oepnv-300",
        "kind": "publicTransport",
        "label": "ÖPNV außerhalb Zone I",
        "condition": "Haltestelle im Radius ≤300 m, Mo–Fr 6–9 und 16–18 Uhr mind. 10-Min-Takt je Richtung",
        "pct": 20,
        "group": "lage",
        "auto": {
          "maxDistanceM": 300,
          "distance": "air",
          "minPerHour": 6
        },
        "byRight": true,
        "ref": "§ 5 Abs. 3"
      },
      {
        "id": "e-carsharing",
        "kind": "carSharing",
        "label": "E-Carsharing-Fahrzeug",
        "condition": "ab 10 Wohnungen; Vertrag vor Nutzungsaufnahme; auch Beteiligung an öffentlichem System im Umkreis 300 m",
        "replaces": 5,
        "byRight": true,
        "ref": "Anlage 3 Nr. II"
      },
      {
        "id": "mieterticket-40",
        "kind": "mobilityConcept",
        "label": "Mieterticket ≥40 %",
        "condition": "ab 10 Wohnungen; Mietertickets für mind. 40 % der Bewohner (keine Interpolation)",
        "pct": 4,
        "group": "mieterticket",
        "byRight": true,
        "ref": "Anlage 3 Nr. III"
      },
      {
        "id": "mieterticket-60",
        "kind": "mobilityConcept",
        "label": "Mieterticket ≥60 %",
        "condition": "ab 10 Wohnungen; Mietertickets für mind. 60 % der Bewohner (keine Interpolation)",
        "pct": 6,
        "group": "mieterticket",
        "byRight": true,
        "ref": "Anlage 3 Nr. III"
      },
      {
        "id": "mieterticket-80",
        "kind": "mobilityConcept",
        "label": "Mieterticket ≥80 %",
        "condition": "ab 10 Wohnungen; Mietertickets für mind. 80 % der Bewohner (keine Interpolation)",
        "pct": 8,
        "group": "mieterticket",
        "byRight": true,
        "ref": "Anlage 3 Nr. III"
      },
      {
        "id": "mieterticket-100",
        "kind": "mobilityConcept",
        "label": "Mieterticket ≥100 %",
        "condition": "ab 10 Wohnungen; Mietertickets für mind. 100 % der Bewohner (keine Interpolation)",
        "pct": 10,
        "group": "mieterticket",
        "byRight": true,
        "ref": "Anlage 3 Nr. III"
      },
      {
        "id": "nahversorger",
        "kind": "other",
        "label": "Nahversorger in 300 m",
        "condition": "ab 10 Wohnungen; Nahversorger ≥500 m² Verkaufsfläche im Umkreis 300 m",
        "pct": 5,
        "byRight": false,
        "ref": "Anlage 3 Nr. IV"
      }
    ],
    "maxReductionPct": 40,
    "rounding": "round",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": 85,
          "perUnit": 1.5
        },
        {
          "maxUnitArea": null,
          "perUnit": 2
        }
      ],
      "ref": "Anlage 1 Nr. 1.4–1.5"
    },
    "payInLieu": {
      "byZone": {
        "Zone I": 20300,
        "Zone II": 12100,
        "Übriges Stadtgebiet": 8000
      },
      "note": "Ablöse für Wohnen nur in Zone I zulässig"
    },
    "verified": false,
    "note": "Bei BayWoFG-Mietwohnungen ist keine Minderung zulässig (Anlage 3 Nr. V) – im Format nicht abbildbar. Weitere Bausteine: 2 Lastenpedelecs bzw. 5 Pedelecs ersetzen je 1 Stellplatz (nicht übertragen)."
  },
  {
    "id": "reutlingen",
    "scope": "municipality",
    "name": "Reutlingen",
    "land": "BW",
    "ags": "08415061",
    "source": {
      "title": "Satzung der Stadt Reutlingen über die Stellplatzverpflichtung für Wohnungen",
      "date": "19.12.1996, geändert 30.06.2011",
      "url": "https://web.archive.org/web/20200220130859/http://www.stadtverwaltung-reutlingen.de:80/__C1256CD0003271AD.nsf/0/38A5E3C4B1E52370C125710A00348D7C",
      "ref": "§ 1, § 4"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1.25
      }
    ],
    "zones": [
      {
        "id": "altstadt",
        "label": "Altstadt (LBO 1,0)",
        "factor": 0.8,
        "criteria": "innerhalb des Rings Karlstraße, Eberhardstraße, Konrad-Adenauer-Straße, Oskar-Kalbfell-Platz, Lederstraße, Gartenstraße"
      },
      {
        "id": "bus-100",
        "label": "Bushaltestelle bis 100 m (LBO 1,0)",
        "factor": 0.8,
        "criteria": "≤ 100 m zu RSV-Bushaltestelle mit mind. 2 Linien, je tagsüber mind. 20-min-Takt",
        "auto": {
          "maxDistanceM": 100,
          "distance": "air",
          "modes": [
            "bus"
          ],
          "minPerHour": 6
        }
      },
      {
        "id": "uebrig",
        "label": "Übriges Stadtgebiet",
        "factor": 1
      }
    ],
    "reductions": [],
    "rounding": "round",
    "verified": false,
    "note": "Erhöht § 37 LBO auf 1,25 je Wohnung; in den Ausnahmen des § 4 gilt 1,0. Satzungstext nicht online, § 1 und § 4 aus der Mitteilungsvorlage 06/009/01 (2006) zitiert; 2022 noch als gültig genannt, keine Neufassung bis 12/2026 gefunden. Die Bus-Ausnahme verlangt 2 Linien mit je 20-min-Takt – geprüft als ≥ 6 Abfahrten/h an der Haltestelle. Die ÖPNV-Abschläge des Programms 2018 (300 m/4 Fahrten/h −20 %) gelten nur über Bebauungspläne, nicht nach Satzung. Rundung in der Satzung nicht geregelt."
  },
  {
    "id": "rostock",
    "scope": "municipality",
    "name": "Rostock",
    "land": "MV",
    "ags": "13003000",
    "source": {
      "title": "Stellplatzsatzung Rostock",
      "date": "02.11.2017",
      "url": "https://rathaus.rostock.de/media/rostock_01.a.4984.de/datei/Stellplatzsatzung%20HRO%202017%20komplett.pdf",
      "ref": "Anlage 1 Nr. 1.2–1.3, § 4"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 50,
        "perUnit": 0.7
      },
      {
        "maxUnitArea": 120,
        "perUnit": 1
      },
      {
        "maxUnitArea": null,
        "perUnit": 2
      }
    ],
    "subsidized": {
      "factor": 0.7,
      "ref": "Anlage 1 Nr. 1.3"
    },
    "zones": [
      {
        "id": "zone-I",
        "label": "Gebietszone I",
        "factor": 0.5,
        "criteria": "Karten Anlagen 2–7"
      },
      {
        "id": "zone-II",
        "label": "Gebietszone II",
        "factor": 0.5,
        "criteria": "Karten Anlagen 2–7"
      },
      {
        "id": "zone-III",
        "label": "Gebietszone III",
        "factor": 0.7,
        "criteria": "Karten Anlagen 2–7"
      },
      {
        "id": "uebrig",
        "label": "Übriges Stadtgebiet",
        "factor": 1
      }
    ],
    "reductions": [],
    "rounding": "round",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": 50,
          "perUnit": 1
        },
        {
          "maxUnitArea": 120,
          "perUnit": 2
        },
        {
          "maxUnitArea": null,
          "perUnit": 3
        }
      ],
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "byZone": {
        "Gebietszone I": 16090,
        "Gebietszone II": 9960,
        "Gebietszone III/übriges": 4420
      }
    },
    "verified": true,
    "note": "Grenzen 50 und 120 m² sind im Wortlaut doppelt erfasst (hier ≤50 / ≤120). Mobilitätskonzept mindert nur die Ablöse, nicht die Zahl."
  },
  {
    "id": "stuttgart",
    "scope": "municipality",
    "name": "Stuttgart",
    "land": "BW",
    "ags": "08111000",
    "source": {
      "title": "Stellplatzsatzung Wohnungen Stuttgart (§ 74 Abs. 2 Nr. 1 LBO)",
      "date": "29.07.2020",
      "url": "https://www.stuttgart.de/medien/ibs/Stellplatzsatzung-Bekanntmachung-Internet.pdf",
      "ref": "§ 2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "reductions": [
      {
        "id": "oepnv-4–6",
        "kind": "publicTransport",
        "label": "ÖPNV 4–6 Punkte",
        "condition": "4–6 Punkte nach VwV Stellplätze Anhang 1 Tabelle A (Entfernung, Liniendichte, Takt Mo–Fr 6–19 Uhr, Verkehrsmittel)",
        "pct": 20,
        "group": "oepnv",
        "byRight": true,
        "ref": "Satzung 2020 § 2 Abs. 1"
      },
      {
        "id": "oepnv-7–9",
        "kind": "publicTransport",
        "label": "ÖPNV 7–9 Punkte",
        "condition": "7–9 Punkte nach VwV Stellplätze Anhang 1 Tabelle A (Entfernung, Liniendichte, Takt Mo–Fr 6–19 Uhr, Verkehrsmittel)",
        "pct": 40,
        "group": "oepnv",
        "byRight": true,
        "ref": "Satzung 2020 § 2 Abs. 1"
      },
      {
        "id": "oepnv-10–11",
        "kind": "publicTransport",
        "label": "ÖPNV 10–11 Punkte",
        "condition": "10–11 Punkte nach VwV Stellplätze Anhang 1 Tabelle A (Entfernung, Liniendichte, Takt Mo–Fr 6–19 Uhr, Verkehrsmittel)",
        "pct": 60,
        "group": "oepnv",
        "byRight": true,
        "ref": "Satzung 2020 § 2 Abs. 1"
      },
      {
        "id": "oepnv-12",
        "kind": "publicTransport",
        "label": "ÖPNV 12 Punkte",
        "condition": "12 Punkte nach VwV Stellplätze Anhang 1 Tabelle A (Entfernung, Liniendichte, Takt Mo–Fr 6–19 Uhr, Verkehrsmittel)",
        "pct": 70,
        "group": "oepnv",
        "byRight": true,
        "ref": "Satzung 2020 § 2 Abs. 1"
      },
      {
        "id": "sozialmiete",
        "kind": "subsidizedHousing",
        "label": "Sozialmietwohnungsbau",
        "condition": "öffentlich geförderter Sozialmietwohnungsbau mit langfristiger Bindung; zusätzlich zur ÖPNV-Minderung (Prozentpunkte)",
        "pct": 30,
        "byRight": true,
        "ref": "§ 2 Abs. 2, 3"
      }
    ],
    "maxReductionPct": 100,
    "rounding": "round",
    "verified": true,
    "note": "Die Satzung regelt keine Rundung (kaufmännisch nach VwV Stellplätze). Fahrradplätze ohne feste Zahl nach Bedarf (§ 37 Abs. 2 LBO); Ablöse für Wohnungen ausgeschlossen."
  },
  {
    "id": "wiesbaden",
    "scope": "municipality",
    "name": "Wiesbaden",
    "land": "HE",
    "ags": "06414000",
    "source": {
      "title": "Stellplatzsatzung Wiesbaden (Ortsrecht 6-1.1)",
      "date": "13.04.2026, in Kraft 21.08.2026",
      "url": "https://www.wiesbaden.de/medien/downloads/leben-wohnen/amt-63/2026_Stellplatzsatzung_mit_Anlagen.pdf",
      "ref": "Anlage 1 Nr. 1.2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 74.99,
        "perUnit": 1
      },
      {
        "maxUnitArea": null,
        "perUnit": 1.5
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage 1 Nr. 1.3"
    },
    "zones": [
      {
        "id": "zone1",
        "label": "Zone 1",
        "factor": 0.7,
        "criteria": "Karte Anlage 2 (Ortsrecht 6-1.1.1); ÖPNV-Bonus der Begründung bereits eingearbeitet"
      },
      {
        "id": "zone2",
        "label": "Zone 2",
        "factor": 0.8,
        "criteria": "Karte Anlage 2 (Ortsrecht 6-1.1.1); ÖPNV-Bonus der Begründung bereits eingearbeitet"
      },
      {
        "id": "zone3",
        "label": "Zone 3",
        "factor": 0.9,
        "criteria": "Karte Anlage 2 (Ortsrecht 6-1.1.1); ÖPNV-Bonus der Begründung bereits eingearbeitet"
      },
      {
        "id": "zone4",
        "label": "Zone 4",
        "factor": 1,
        "criteria": "Karte Anlage 2 (Ortsrecht 6-1.1.1)"
      }
    ],
    "reductions": [
      {
        "id": "fahrrad-ersatz",
        "kind": "bikeSubstitution",
        "label": "Ersatz durch Fahrradplätze",
        "condition": "bis 1/4, höchstens 5 Stellplätze; je ersetztem Stellplatz 2 zusätzliche Fahrradabstellplätze",
        "pctRange": [
          0,
          25
        ],
        "byRight": true,
        "ref": "§ 3 Abs. 6"
      },
      {
        "id": "carsharing",
        "kind": "carSharing",
        "label": "Öffentliches Carsharing-Fahrzeug",
        "condition": "mehr als 20 notwendige Stellplätze; öffentlich-rechtlich gesichert; alternativ zum Mobilitätskonzept",
        "replaces": 5,
        "maxSharePct": 20,
        "excludes": [
          "mobilitaetskonzept"
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 7, Anlage 3 Tab. 1"
      },
      {
        "id": "lastenrad",
        "kind": "mobilityConcept",
        "label": "Sharing-E-Lastenrad",
        "condition": "mehr als 20 notwendige Stellplätze; öffentlich-rechtlich gesichert; alternativ zum Mobilitätskonzept",
        "replaces": 3,
        "maxSharePct": 15,
        "excludes": [
          "mobilitaetskonzept"
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 7, Anlage 3 Tab. 1"
      },
      {
        "id": "mobilitaetskonzept",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept",
        "condition": "von unabhängigem Ingenieurbüro nach FGSV-Verfahren, von der Bauaufsicht anerkannt, gesichert",
        "pctRange": [
          0,
          50
        ],
        "excludes": [
          "carsharing",
          "lastenrad"
        ],
        "byRight": false,
        "ref": "§ 3 Abs. 7, Anlage 3"
      },
      {
        "id": "nahversorger",
        "kind": "other",
        "label": "Überbauung von Nahversorgern",
        "condition": "Wohnungen über Nahversorgern bzw. deren Parkplätzen",
        "pct": 20,
        "byRight": false,
        "ref": "Anlage 3"
      }
    ],
    "maxReductionPct": 50,
    "rounding": "round",
    "cap": {
      "perUnit": 0.5,
      "smallUpToUnits": 14,
      "smallPerUnit": 0,
      "until": "2030-12-31",
      "label": "Deckel § 52 Abs. 1a HBO",
      "ref": "§ 52 Abs. 1a HBO"
    },
    "bike": {
      "tiers": [
        {
          "maxUnitArea": 74.99,
          "perUnit": 2
        },
        {
          "maxUnitArea": null,
          "perUnit": 3
        }
      ],
      "ref": "Anlage 1 Nr. 1.2"
    },
    "payInLieu": {
      "note": "60 % × (4.000 € + 25 m² × Bodenrichtwert), höchstens 33.000 € je Stellplatz (§ 6)"
    },
    "verified": false,
    "note": "Staffel nach BGF umgerechnet (unter 100 m² BGF → bis 75 m² Wohnfläche). Solange der Deckel gilt, entfallen Zonenabschlag und Minderungen (§ 3 Abs. 1a); die 50-%-Grenze betrifft nur Maßnahmen nach Anlage 3. Laut Begründung (PIWI 3557373) rücken Grundstücke bis 600 m Laufweg zu einem Zugang der 8 Bahnhöfe eine Zone auf (−10 %, höchstens −30 %); verbindlich ist nur die parzellenscharfe Karte (§ 3 Abs. 2), daher keine automatische Prüfung."
  },
  {
    "id": "wuerzburg",
    "scope": "municipality",
    "name": "Würzburg",
    "land": "BY",
    "ags": "09663000",
    "source": {
      "title": "Stellplatzsatzung Würzburg",
      "date": "25.09.2025 (MP u. VBl. Nr. 230 vom 07.10.2025)",
      "url": "https://www.wuerzburg.de/m_418557_dl",
      "ref": "§§ 4–5, Anlage 1 Nr. 1.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": 30,
        "perUnit": 0.5
      },
      {
        "maxUnitArea": 150,
        "perUnit": 1
      },
      {
        "maxUnitArea": null,
        "perUnit": 2
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage 1 Nr. 1.1"
    },
    "reductions": [
      {
        "id": "mobilitaetskonzept",
        "kind": "mobilityConcept",
        "label": "Mobilitätskonzept",
        "condition": "Abweichung mit Mobilitätskonzept und Vertrag, ohne feste Quote",
        "pctRange": [
          0,
          50
        ],
        "byRight": false,
        "ref": "§ 5"
      }
    ],
    "rounding": "round",
    "verified": true,
    "note": "Zonen I (innerhalb Ringpark) und II betreffen nur die Ablöse (15.000 / 10.000 €), keine ÖPNV-Minderung. Fahrrad-Ersatz bis 20 % gilt nicht für Wohnungen. Rundung auf eine Nachkommastelle nach Summenbildung; Spanne des Mobilitätskonzepts ist ein Platzhalter (Satzung ohne Zahl)."
  },
  {
    "id": "land-bw",
    "scope": "state",
    "name": "Baden-Württemberg",
    "land": "BW",
    "source": {
      "title": "§ 37 LBO Baden-Württemberg",
      "date": "Neufassung 16.03.2026 (GBl. 2026 Nr. 44)",
      "url": "https://www.landesrecht-bw.de/bsbw/document/jlr-BauOBW2010V17P37",
      "ref": "§ 37 Abs. 1 S. 1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "payInLieu": {
      "note": "Ablöse für Wohnungen ausgeschlossen (§ 37 Abs. 7 S. 1); stattdessen Anspruch auf Abweichung bei Unmöglichkeit/Unzumutbarkeit (Abs. 7 S. 2)."
    },
    "verified": true,
    "note": "Keine ÖPNV-Minderung und kein Fahrrad-Ersatz für Wohnungen; Aussetzung bei nachweislich fehlendem Bedarf mit Baulast (Abs. 4), kein Mehrbedarf bei Ausbau/Aufstockung/Teilung, wenn Genehmigung ≥ 5 Jahre alt (Abs. 3). Gemeinde kann per Satzung einschränken oder auf bis zu 2 erhöhen (§ 74 Abs. 2)."
  },
  {
    "id": "land-by",
    "scope": "state",
    "name": "Bayern",
    "land": "BY",
    "source": {
      "title": "Art. 47 BayBO, GaStellV-Anlage",
      "date": "BayBO gültig ab 01.05.2026; GaStellV gültig ab 01.10.2025",
      "url": "https://www.gesetze-bayern.de/Content/Document/BayBO-47",
      "ref": "Art. 47 Abs. 1, 2; GaStellV Anlage Nr. 1.1"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "verified": true,
    "note": "Pflicht nur durch Gemeindesatzung (Art. 47 Abs. 1). Ordnet sie die Pflicht an, gilt höchstens die GaStellV-Anlage: 2 je Wohnung, 0,5 je gebundener Mietwohnung (BayWoFG); die Satzung darf nur weniger festlegen."
  },
  {
    "id": "land-be",
    "scope": "state",
    "name": "Berlin",
    "land": "BE",
    "source": {
      "title": "§ 49 BauO Bln",
      "date": "Fassung 09.07.2026, gültig ab 23.07.2026",
      "url": "https://gesetze.berlin.de/perma?j=BauO_BE_!_49",
      "ref": "§ 49 Abs. 1, 2"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "verified": true,
    "note": "Keine Kfz-Stellplatzpflicht; nur Behindertenstellplätze bei öffentlich zugänglichen Anlagen. Fahrradabstellplätze in ausreichender Zahl (ablösbar); die frühere Richtzahl-AV ist am 30.06.2026 ausgelaufen."
  },
  {
    "id": "land-bb",
    "scope": "state",
    "name": "Brandenburg",
    "land": "BB",
    "source": {
      "title": "§§ 49, 87 BbgBO",
      "date": "Bek. 15.11.2018, zuletzt geändert 29.06.2026",
      "url": "https://bravors.brandenburg.de/gesetze/bbgbo_2016",
      "ref": "§ 49 Abs. 1; § 87 Abs. 4"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "verified": true,
    "note": "Pflicht nur durch Gemeindesatzung; Satzung höchstens 1 je Wohnung, bis 1/5 durch Fahrradplätze ersetzbar (4 je Stellplatz), Ablöse höchstens 60 % der Herstellungskosten (§ 87 Abs. 4)."
  },
  {
    "id": "land-hb",
    "scope": "state",
    "name": "Bremen",
    "land": "HB",
    "source": {
      "title": "§ 49 BremLBO",
      "date": "29.05.2024, zuletzt geändert 01.09.2026",
      "url": "https://www.transparenz.bremen.de/metainformationen/bremische-landesbauordnung-vom-29-mai-2024-232736?asl=bremen203_tpgesetz.c.55340.de&template=20_gp_ifg_meta_detail_d",
      "ref": "§ 49 Abs. 1"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "verified": true,
    "note": "Pflicht nur durch Ortsgesetz (§ 86 Abs. 1 Nr. 4); in der Stadt Bremen gilt das Mobilitäts-Bau-Ortsgesetz (eigene Gemeinderegel), Bremerhaven hat ein eigenes Ortsgesetz."
  },
  {
    "id": "land-hh",
    "scope": "state",
    "name": "Hamburg",
    "land": "HH",
    "source": {
      "title": "§ 49 HBauO",
      "date": "06.01.2025, gültig ab 01.01.2026",
      "url": "https://www.landesrecht-hamburg.de/bsha/document/jlr-NNLHH000064FCNN00000000065",
      "ref": "§ 49 Abs. 2"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "verified": true,
    "note": "Für Wohnungen und Wohnheime keine Stellplatz- und keine Mobilitätsnachweispflicht; Fahrradabstellplätze in ausreichender Zahl. Die Bauaufsicht kann Kfz-Stellplätze untersagen (Abs. 5)."
  },
  {
    "id": "land-he",
    "scope": "state",
    "name": "Hessen",
    "land": "HE",
    "source": {
      "title": "§ 52 HBO, Fahrradabstellplatzverordnung",
      "date": "§ 52 gültig ab 14.10.2025; VO 14.05.2020 (bis 31.12.2027)",
      "url": "https://www.rv.hessenrecht.hessen.de/perma?j=BauO_HE_!_52",
      "ref": "§ 52 Abs. 1, 1a, 4"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "bike": {
      "perArea": {
        "m2": 35,
        "spots": 1
      },
      "ref": "FahrradabstellplatzVO Anlage Nr. 1.2 (mind. 1 je Wohnung, Gebäude > 2 Wohnungen)"
    },
    "verified": true,
    "note": "Pflicht nur durch Gemeindesatzung; in kreisfreien Städten bis Ende 2030 höchstens 0 (bis 14 Wohnungen) bzw. 0,5 je Wohnung (mehr als 14). Gesetzlich bis 1/4 durch Fahrradplätze ersetzbar (4 je Stellplatz), Ablöse höchstens 60 %."
  },
  {
    "id": "land-mv",
    "scope": "state",
    "name": "Mecklenburg-Vorpommern",
    "land": "MV",
    "source": {
      "title": "§ 49 LBauO M-V",
      "date": "Bek. 15.10.2015, § 49 gültig ab 12.06.2026",
      "url": "https://www.landesrecht-mv.de/bsmv/document/jlr-NNLMV000070AENN00000000122",
      "ref": "§ 49 Abs. 1; § 86 Abs. 1 Nr. 4"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "verified": true,
    "note": "Pflicht nur durch Gemeindesatzung (Zahl und Ablöse regelt die Satzung); keine Pflicht bei Teilung, Umnutzung, Aufstockung oder Dachausbau im Bestand."
  },
  {
    "id": "land-ni",
    "scope": "state",
    "name": "Niedersachsen",
    "land": "NI",
    "source": {
      "title": "§ 47 NBauO",
      "date": "Fassung ab 01.07.2025",
      "url": "https://voris.wolterskluwer-online.de/browse/document/9efa1b3f-0920-35dc-b963-d14ac9f8c7fc",
      "ref": "§ 47 Abs. 1 S. 3"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "verified": true,
    "note": "Für Wohnungen mit Bauantrag nach dem 30.06.2024 muss kein Stellplatzbedarf gedeckt werden, laut Wortlaut auch nicht bei einer Gemeindesatzung. Fahrradabstellanlagen bleiben Pflicht (§ 48, ohne Zahl)."
  },
  {
    "id": "land-nw",
    "scope": "state",
    "name": "Nordrhein-Westfalen",
    "land": "NW",
    "source": {
      "title": "StellplatzVO NRW",
      "date": "14.03.2022, in Kraft 01.07.2022",
      "url": "https://recht.nrw.de/lrgv/rechtsverordnung/01072022-verordnung-ueber-notwendige-stellplaetze-fuer-kraftfahrzeuge-und/",
      "ref": "§§ 3, 4; Anlage Teil A Nr. 1.2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "perUnit": 0.5,
      "ref": "Anlage Teil A Nr. 1.2.1"
    },
    "reductions": [
      {
        "id": "integrierte-lage",
        "kind": "publicTransport",
        "label": "Integrierte Lage mit ÖPNV-Erschließung",
        "condition": "Nachweis einer integrierten Lage unter Berücksichtigung der ÖPNV-Erschließung (Gebäude ab GK 3); ablösefrei; keine Meter- oder Taktkriterien",
        "pct": 20,
        "byRight": true,
        "ref": "§ 4 Abs. 1 Nr. 1 a; Anlage A 1.2.2, 1.2.4",
        "group": "anlage"
      },
      {
        "id": "besondere-massnahmen",
        "kind": "mobilityConcept",
        "label": "Besondere Maßnahmen",
        "condition": "Nachweis, dass der Bedarf durch besondere Maßnahmen nachhaltig verringert wird; öffentlich-rechtlich zu sichern",
        "pct": 30,
        "byRight": true,
        "ref": "§ 4 Abs. 1 Nr. 1 b; Anlage A 1.2.3, 1.2.5",
        "group": "anlage"
      }
    ],
    "rounding": "round",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": null,
          "perUnit": 1.5
        }
      ],
      "ref": "Anlage Teil A Nr. 1.2"
    },
    "payInLieu": {
      "note": "Betrag setzt die Gemeinde fest; bei Wohnungsbau nur ohne erhebliche Verkehrsbeeinträchtigung (§ 6)."
    },
    "verified": true,
    "note": "Gilt, soweit die Gemeinde keine Satzung hat. Die Anlage nennt die Minderungen als eigene Zeilen (1,0 → 0,8 bzw. 0,7; gefördert 0,5 → 0,4 bzw. 0,3) und regelt ihr Zusammenwirken nicht; bei geförderten Wohnungen entspricht 0,3 einer Minderung um 40 %, nicht 30 %. Rundung erst nach der Minderung (§ 4 Abs. 1)."
  },
  {
    "id": "land-rp",
    "scope": "state",
    "name": "Rheinland-Pfalz",
    "land": "RP",
    "source": {
      "title": "§ 47 LBauO, VV Stellplätze Rheinland-Pfalz",
      "date": "§ 47 gültig ab 01.11.2025; VV 24.07.2000, geändert 09.10.2025",
      "url": "https://www.landesrecht.rlp.de/bsrp/document/VVRP-VVRP000006179",
      "ref": "§ 47 Abs. 1; VV Nr. 2, 2.1"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "subsidized": {
      "perUnit": 1,
      "ref": "VV Nr. 2.1 (geförderter Wohnungsbau: 'kann regelmäßig ein Stellplatz ausreichend sein')"
    },
    "reductions": [],
    "maxReductionPct": 30,
    "rounding": "ceil",
    "payInLieu": {
      "note": "Mit Zustimmung der Gemeinde, Betrag per Satzung, höchstens 60 % der Herstellungskosten (§ 47 Abs. 4)."
    },
    "verified": false,
    "note": "Richtzahl der VV nicht belegt (Anlage nur als Scan); 1 je Wohnung ist ein Planungswert. ÖPNV- und Mobilitätsminderung bis zusammen 30 % gibt es laut VV für Wohngebäude nur ausnahmsweise (v. a. Zentren größerer Städte), daher keine Minderungen eingetragen."
  },
  {
    "id": "land-sl",
    "scope": "state",
    "name": "Saarland",
    "land": "SL",
    "source": {
      "title": "§ 47 LBO Saarland",
      "date": "§ 47 gültig ab 26.04.2025",
      "url": "https://recht.saarland.de/bssl/document/jlr-NNLSL00009DF9NN00000000176",
      "ref": "§ 47 Abs. 1 S. 5, 6"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "verified": true,
    "note": "Für Wohnungen und Wohnheime keine Pflicht, außer die Gemeinde bestimmt es per Satzung; je uneingeschränkt rollstuhlgerechter Wohnung ist aber 1 Stellplatz (3,5 × 5 m) herzustellen."
  },
  {
    "id": "land-sn",
    "scope": "state",
    "name": "Sachsen",
    "land": "SN",
    "source": {
      "title": "§ 49 SächsBO, VwVSächsBO",
      "date": "SächsBO zuletzt geändert 01.03.2024; VwV Fassung ab 01.06.2019",
      "url": "https://www.revosax.sachsen.de/vorschrift/2374",
      "ref": "§ 49 Abs. 1; VwVSächsBO Nr. 49.1.2 Tabelle Nr. 1.1, Nr. 49.1.5.3"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": null,
          "perUnit": 1
        }
      ],
      "ref": "VwVSächsBO Tabelle Nr. 1.1 (1 bis 2 je Wohnung)"
    },
    "payInLieu": {
      "note": "Nur per Gemeindesatzung; höchstens 60 % der durchschnittlichen Kosten (§ 49 Abs. 3)."
    },
    "verified": true,
    "note": "Richtzahl 1 bis 2 je Wohnung (unterer Wert eingetragen), gilt soweit keine Satzung; Fahrrad ebenfalls 1 bis 2. Eine ÖPNV-Minderung ist für Wohngebäude laut VwV ausgeschlossen; Seniorenwohnungen 1 je 6 Wohnungen."
  },
  {
    "id": "land-st",
    "scope": "state",
    "name": "Sachsen-Anhalt",
    "land": "ST",
    "source": {
      "title": "§ 48 BauO LSA",
      "date": "Bek. 10.09.2013, § 48 gültig ab 24.01.2026",
      "url": "https://www.landesrecht.sachsen-anhalt.de/bsst/document/jlr-NNLST000040E3NN00000000103",
      "ref": "§ 48 Abs. 1, 2"
    },
    "obligation": false,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "verified": true,
    "note": "Pflicht nur durch Gemeindesatzung; Ablöse höchstens 60 % der Herstellungskosten, die ersten acht Stellplätze bleiben bei der Berechnung außer Betracht."
  },
  {
    "id": "land-sh",
    "scope": "state",
    "name": "Schleswig-Holstein",
    "land": "SH",
    "source": {
      "title": "§ 49 LBO Schleswig-Holstein",
      "date": "Bek. 05.07.2024",
      "url": "https://www.gesetze-rechtsprechung.sh.juris.de/perma?j=BauO_SH_!_49",
      "ref": "§ 49 Abs. 1 S. 5, 6"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 0.7
      }
    ],
    "reductions": [
      {
        "id": "oepnv-oder-mobilitaetskonzept",
        "kind": "publicTransport",
        "label": "Günstige ÖPNV-Anbindung oder Mobilitätskonzept",
        "condition": "günstige ÖPNV-Anbindung (VollzBekLBO 2026 Nr. 15: Haltepunkt < 400 m, mind. eine Linie höchstens alle 20 min während der normalen Nutzungszeiten; nennenswerte ÖPNV-Nutzung zu erwarten) oder kommunales Mobilitätskonzept: 0,3 statt 0,7 je Wohnung",
        "pct": 57.142857,
        "byRight": true,
        "ref": "§ 49 Abs. 1 S. 5 Hs. 2; VollzBekLBO 03.03.2026 Nr. 15 zu § 49",
        "auto": {
          "maxDistanceM": 400,
          "distance": "walk",
          "minPerHour": 3
        }
      }
    ],
    "rounding": "ceil",
    "bike": {
      "tiers": [
        {
          "maxUnitArea": null,
          "perUnit": 1.5
        }
      ],
      "ref": "§ 49 Abs. 1 S. 6"
    },
    "payInLieu": {
      "note": "Nur wenn eine Satzung Ablöse vorsieht; höchstens 80 % der Herstellungskosten (§ 49 Abs. 3)."
    },
    "verified": true,
    "note": "0,7 gilt im mehrgeschossigen Wohnungsbau 'in der Regel'; Satzungen gehen vor. Die Gemeinde kann ganz auf Stellplätze und Ablöse verzichten (Abs. 3), kein Mehrbedarf bei Teilung, Umnutzung, Aufstockung, Dachausbau. Die 400 m/20-min-Regel ist ein Regelbeispiel der Vollzugsbekanntmachung (Erlass IM SH vom 03.03.2026, https://www.schleswig-holstein.de/DE/fachinhalte/B/bauen/Downloads/Bauordnung/Vollzugsbekanntmachung.pdf); ob Luftlinie oder Fußweg, sagt sie nicht – geprüft wird vorsichtig der Fußweg. Gilt mangels Satzung auch in Kiel und Lübeck (Lübecker Satzungsentwurf VO/2024/12987 mit 300 m/−10 bzw. −20 % nicht beschlossen)."
  },
  {
    "id": "land-th",
    "scope": "state",
    "name": "Thüringen",
    "land": "TH",
    "source": {
      "title": "§ 52 ThürBO",
      "date": "ThürBO 02.07.2024, § 52 i. d. F. 06.07.2026 (gültig ab 24.07.2026)",
      "url": "https://landesrecht.thueringen.de/bsth/document/jlr-NNLTH00003894NN00000000136",
      "ref": "§ 52 Abs. 1, 2"
    },
    "obligation": true,
    "tiers": [
      {
        "maxUnitArea": null,
        "perUnit": 1
      }
    ],
    "reductions": [],
    "rounding": "ceil",
    "payInLieu": {
      "note": "Mit Einverständnis der Gemeinde, Betrag per Satzung, höchstens 60 % der Herstellungskosten (§ 52 Abs. 4)."
    },
    "verified": false,
    "note": "Keine Zahl im Gesetz ('im erforderlichen Umfang', mit ÖPNV und Mobilitätskonzepten); 1 je Wohnung ist ein Planungswert. Wohngebäude der Gebäudeklassen 1 und 2 sind befreit; größere Städte können die Zahl per Satzung festlegen."
  }
];
