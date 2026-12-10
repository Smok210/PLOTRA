// Garagenverordnungen der Länder: Planungsmaße für Stellplätze, Fahrgassen, Rampen, lichte Höhe und Abschnitte.
// Abgerufen am 20.11.2026 von den Landesrechtsportalen und der Bauministerkonferenz (M-GarVO). `verified` false: nicht am amtlichen
// Text belegt (Berlin: keine Garagenverordnung, nur Betriebsvorschriften; Bremen: M-GarVO als Technische Baubestimmung).
// Die Tabellen sind [Stellplatzbreite, Fahrgassenbreite] in Metern, aufsteigend nach Stellplatzbreite.
// ERZEUGT aus der Recherchedatei garvo-laender.json – Werte dort ändern und neu erzeugen, nicht von Hand.

export interface GarageGeometry {
  spotLength: number;
  spotWidthFree: number | null;
  spotWidthOneSide: number | null;
  spotWidthBothSides: number | null;
  spotWidthAccessible: number | null;
  aisle90: [number, number][] | null;
  aisle60: [number, number][] | null;
  aisle45: [number, number][] | null;
  /** Zwischenwerte dürfen linear interpoliert werden */
  interpolate: boolean;
  /** eigene Zeilen für 75° bzw. „bis 30°“ (nur BW) */
  aisle75?: [number, number][] | null;
  aisle30?: [number, number][] | null;
  /** begrenzt heißt: Bauteil näher als so viel (m) an der Längsseite; null = die Verordnung nennt keinen Abstand */
  obstacleDistance?: number | null;
  /** NW: einseitig begrenzt 2,50 m, wenn die Begrenzung Befahren und Türöffnen nicht behindert */
  spotWidthOneSideNoHindrance?: number | null;
  /** BW: Breite der Einfahrt zu Stellplätzen am Ende einer Fahrgasse */
  endStallEntryWidth?: number | null;
  /** Länge der Längsparker */
  spotLengthParallel?: number | null;
  aisleOther: number | null;
  aisleOtherTwoWay: number | null;
  rampMaxSlopePct: number | null;
  rampFlatFromSlopePct: number | null;
  rampFlatLengthM: number | null;
  rampFlatSlopePct: number | null;
  clearHeight: number | null;
  mediumMaxM2: number | null;
  sectionMaxUndergroundM2: number | null;
  sectionWithSprinklerM2: number | null;
  escapeDistanceM: number | null;
}

export interface GarageRule {
  short: string;
  title: string;
  version: string;
  url: string | null;
  verified: boolean;
  /** null: das Land regelt die Maße nicht selbst (dann gilt die Muster-Garagenverordnung als Anhalt) */
  geometry: GarageGeometry | null;
  refs?: { spotAisle?: string | null; ramp?: string | null; clearHeight?: string | null; smoke?: string | null };
  note?: string;
}

export const GARAGE_RULES: Readonly<Record<string, GarageRule>> = {
  "BW": {
    "short": "GaVO",
    "title": "Verordnung des Ministeriums für Landesentwicklung und Wohnen über Garagen und Stellplätze (Garagenverordnung)",
    "version": "vom 07.07.1997 (GBl. S. 332), zuletzt geändert durch Art. 3 der Verordnung vom 12.06.2025 (GBl. 2025 Nr. 53)",
    "url": "https://www.landesrecht-bw.de/perma?j=GaV_BW",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": [
        [
          2.3,
          4.5
        ],
        [
          2.4,
          4.0
        ],
        [
          2.5,
          4.0
        ]
      ],
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.0
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": [[2.3, 5.5], [2.4, 5.0], [2.5, 5.0]],
      "aisle30": [[2.3, 3.0], [2.4, 3.0], [2.5, 3.0]],
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": 2.75,
      "spotLengthParallel": 6.0,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 10,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 30
    },
    "refs": {
      "spotAisle": "§ 4",
      "ramp": "§ 3",
      "clearHeight": "§ 5 Abs. 1",
      "smoke": "§ 7 Abs. 1, 2; § 9"
    }
  },
  "BY": {
    "short": "GaStellV",
    "title": "Verordnung über den Bau und Betrieb von Garagen sowie über die Zahl der notwendigen Stellplätze (Garagen- und Stellplatzverordnung)",
    "version": "vom 30.11.1993 (GVBl. S. 910), zuletzt geändert durch § 11 des Gesetzes vom 23.12.2024 (GVBl. S. 605) und § 5 des Gesetzes vom 23.12.2024 (GVBl. S. 619)",
    "url": "https://www.gesetze-bayern.de/Content/Document/BayGaV/true",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.25
        ],
        [
          2.5,
          6.0
        ]
      ],
      "aisle60": [
        [
          2.3,
          4.5
        ],
        [
          2.4,
          4.25
        ],
        [
          2.5,
          4.0
        ]
      ],
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": null,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 3.0,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 5,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 30
    },
    "refs": {
      "spotAisle": "§ 4",
      "ramp": "§ 3",
      "clearHeight": "§ 5",
      "smoke": "§ 10 Abs. 1; § 12 Abs. 2"
    }
  },
  "BE": {
    "short": "BetrVO (§§ 18-22)",
    "title": "keine Garagenverordnung in Kraft; nur Betriebsvorschriften in der Verordnung über den Betrieb von baulichen Anlagen (Betriebs-Verordnung), Abschnitt 3 Garagen",
    "version": "BetrVO vom 10.10.2007 (GVBl. S. 516), zuletzt geändert durch Art. 1 der Verordnung vom 10.05.2019 (GVBl. S. 273)",
    "url": "https://gesetze.berlin.de/bsbe/document/jlr-NNLBE00004ECD",
    "verified": false,
    "geometry": null,
    "note": "Am amtlichen Portal (gesetze.berlin.de) belegt: Es gibt keine Berliner Garagenverordnung mehr (Suche liefert keine GarVO); die BetrVO regelt für Garagen > 100 m² nur den Betrieb (Rettungswege freihalten, Lüftung, Beleuchtung 30 Lux, Frauenstellplätze). Geometrische Bauanforderungen (Stellplatzmaße, Fahrgassen, Rampen, lichte Höhe, Abschnitte, Rettungsweglängen) stehen in keiner Berliner Verordnung"
  },
  "BB": {
    "short": "BbgGStV",
    "title": "Brandenburgische Garagen- und Stellplatzverordnung",
    "version": "vom 11.11.2025 (GVBl. II/25, Nr. 83)",
    "url": "https://bravors.brandenburg.de/verordnungen/bbggstv",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 5,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 35
    },
    "refs": {
      "spotAisle": "§ 5",
      "ramp": "§ 4",
      "clearHeight": "§ 6",
      "smoke": "§ 12 Abs. 1; § 14 Abs. 2"
    }
  },
  "HB": {
    "short": "M-GarVO i. V. m. BremVVTB / Einführungserlass MVV TB",
    "title": "keine eigene Garagenverordnung (BremGarV zum 30.04.2019 außer Kraft); M-GarVO gilt als Technische Baubestimmung A 2.2.2.1 mit Bremer Maßgaben",
    "version": "Einführungserlass MVV TB vom 03.11.2025 (Brem.ABl. 2025 Nr. 194, S. 986), in Kraft 20.11.2025, zur MVV TB 2025/1; BremVVTB vom 24.10.2024 (Brem.ABl. S. 1294)",
    "url": "https://www.amtsblatt.bremen.de/fastmedia/233/2025_11_05_ABl_Nr_0194_signed.pdf",
    "verified": false,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 5,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 35
    },
    "refs": {
      "spotAisle": "M-GarVO § 5",
      "ramp": "M-GarVO § 4",
      "clearHeight": "M-GarVO § 6",
      "smoke": "M-GarVO § 12 Abs. 1; M-GarVO § 14 Abs. 2"
    },
    "note": "Am amtlichen Text belegt: BremGarV vom 16.12.2010 ist laut Transparenzportal seit 30.04.2019 außer Kraft; der Einführungserlass vom 03.11.2025 führt die M-GarVO unter A 2.2.2.1 mit Maßgaben nur zu § 5 Abs. 6-8 (Quoten), § 17 (Feuerwehr) und § 22 Abs. 2 (Feuerwehrpläne) ein – die Geometrie-Paragrafen bleiben unverändert. Zahlenwerte daher aus der M-GarVO 2022 übernommen. NICHT geprüft: welche Fassu"
  },
  "HH": {
    "short": "GarVO",
    "title": "Verordnung über den Bau und Betrieb von Garagen und Stellplätzen (Garagenverordnung)",
    "version": "vom 03.06.2025 (HmbGVBl. S. 354, 361), in Kraft seit 01.01.2026, geändert durch Art. 6 der Verordnung vom 11.11.2025 (HmbGVBl. S. 653, 675)",
    "url": "https://www.landesrecht-hamburg.de/bsha/document/jlr-NNLHH000064D1",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 5,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 35
    },
    "refs": {
      "spotAisle": "§ 5",
      "ramp": "§ 4",
      "clearHeight": "§ 6",
      "smoke": "§ 12 Abs. 1; § 14 Abs. 2"
    }
  },
  "HE": {
    "short": "GaV",
    "title": "Verordnung über den Bau und Betrieb von Garagen und Stellplätzen (Garagenverordnung)",
    "version": "vom 13.05.2024 (GVBl. 2024 Nr. 18), geändert durch Art. 2 der Verordnung vom 01.12.2025 (GVBl. 2025 Nr. 90); befristet bis 31.12.2030",
    "url": "https://www.rv.hessenrecht.hessen.de/bshe/document/jlr-NNLHE00005106",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": null,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 5,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 35
    },
    "refs": {
      "spotAisle": "§ 5",
      "ramp": "§ 4",
      "clearHeight": "§ 6",
      "smoke": "§ 12 Abs. 1; § 14 Abs. 2"
    }
  },
  "MV": {
    "short": "GarVO M-V",
    "title": "Verordnung über den Bau und Betrieb von Garagen und Stellplätzen (Garagenverordnung)",
    "version": "vom 08.03.2013 (GVOBl. M-V S. 254), gültig ab 06.04.2013; Portal weist keine Änderung aus",
    "url": "https://www.landesrecht-mv.de/bsmv/document/jlr-NNLMV00007479",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": null,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 30
    },
    "refs": {
      "spotAisle": "§ 5",
      "ramp": "§ 4",
      "clearHeight": "§ 6",
      "smoke": "§ 12 Abs. 1; § 14 Abs. 2"
    }
  },
  "NI": {
    "short": "GaStplVO",
    "title": "Verordnung über den Bau und Betrieb von Garagen und Stellplätzen (Garagen- und Stellplatzverordnung)",
    "version": "vom 04.09.1989 (Nds. GVBl. S. 327), zuletzt geändert durch Art. 2 der Verordnung vom 12.08.2026 (Nds. GVBl. 2026 Nr. 67)",
    "url": "https://voris.wolterskluwer-online.de/browse/document/c680abb1-0fe5-3cc0-946d-f52f4afb8b39",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 10,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 30
    },
    "refs": {
      "spotAisle": "§ 4",
      "ramp": "§ 3",
      "clearHeight": "§ 5",
      "smoke": "§ 11 Abs. 1; § 13 Abs. 2"
    }
  },
  "NW": {
    "short": "SBauVO Teil 5",
    "title": "Verordnung über Bau und Betrieb von Sonderbauten (Sonderbauverordnung), Teil 5 Garagen (§§ 121-142)",
    "version": "vom 02.12.2016 (GV. NRW. 2017 S. 2), geändert durch Verordnung vom 02.08.2019 (GV. NRW. S. 488), Fassung gültig ab 15.11.2019 (auf recht.nrw.de als aktuellste Fassung geführt)",
    "url": "https://recht.nrw.de/lrgv/rechtsverordnung/15112019-verordnung-ueber-bau-und-betrieb-von-sonderbauten/",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.45,
      "spotWidthOneSide": 2.55,
      "spotWidthBothSides": 2.65,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.45,
          6.25
        ],
        [
          2.5,
          6.0
        ],
        [
          2.55,
          5.75
        ],
        [
          2.6,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.45,
          3.25
        ],
        [
          2.5,
          3.0
        ],
        [
          2.55,
          3.0
        ],
        [
          2.6,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": 2.5,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": null,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 30
    },
    "refs": {
      "spotAisle": "§ 125",
      "ramp": "§ 124",
      "clearHeight": "§ 126",
      "smoke": "§ 132 Abs. 1; § 134 Abs. 2"
    }
  },
  "RP": {
    "short": "GarStellVO",
    "title": "Landesverordnung über den Bau und Betrieb von Garagen und Stellplatzanlagen (Garagen- und Stellplatzanlagenverordnung)",
    "version": "vom 08.12.2022 (GVBl. S. 445), geändert durch § 33 der Verordnung vom 21.01.2025 (GVBl. S. 5, 12)",
    "url": "https://landesrecht.rlp.de/bsrp/document/jlr-NNLRP00005BDE",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 5,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 35
    },
    "refs": {
      "spotAisle": "§ 5",
      "ramp": "§ 4",
      "clearHeight": "§ 6",
      "smoke": "§ 12 Abs. 1; § 14 Abs. 2"
    }
  },
  "SL": {
    "short": "GarVO",
    "title": "Dritte Verordnung zur Landesbauordnung (Garagenverordnung)",
    "version": "vom 23.12.1965 in der Fassung der Bekanntmachung vom 30.08.1976 (Amtsbl. S. 951), zuletzt geändert durch Verordnung vom 25.08.2008 (Amtsbl. S. 1470)",
    "url": "https://recht.saarland.de/bssl/document/jlr-NNLSL0000A0B6",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": null,
      "spotWidthBothSides": null,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": [
        [
          2.3,
          4.5
        ]
      ],
      "aisle45": [
        [
          2.3,
          3.5
        ]
      ],
      "interpolate": false,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": null,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 3.0,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 5,
      "rampFlatLengthM": 5.0,
      "rampFlatSlopePct": 0,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 30
    },
    "refs": {
      "spotAisle": "§ 4",
      "ramp": "§ 3",
      "clearHeight": "§ 5",
      "smoke": "§ 8 Abs. 1, 3, 4; § 11 Abs. 5"
    }
  },
  "SN": {
    "short": "SächsGarStellplVO",
    "title": "Verordnung des Sächsischen Staatsministeriums des Innern über Garagen und Stellplätze (Sächsische Garagen- und Stellplatzverordnung)",
    "version": "vom 13.07.2011 (SächsGVBl. S. 312), Fassung gültig ab 01.09.2011",
    "url": "https://www.revosax.sachsen.de/vorschrift/12067-Saechsische-Garagen-und-Stellplatzverordnung",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": null,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 30
    },
    "refs": {
      "spotAisle": "§ 5",
      "ramp": "§ 4",
      "clearHeight": "§ 6",
      "smoke": "§ 12 Abs. 1; § 14 Abs. 2"
    }
  },
  "ST": {
    "short": "GaVO",
    "title": "Garagenverordnung",
    "version": "vom 14.09.2006 (GVBl. LSA S. 495), zuletzt geändert durch Art. 1 der Verordnung vom 26.05.2015 (GVBl. LSA S. 191)",
    "url": "https://www.landesrecht.sachsen-anhalt.de/bsst/document/jlr-NNLST00004618",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 10,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 30
    },
    "refs": {
      "spotAisle": "§ 5",
      "ramp": "§ 4",
      "clearHeight": "§ 6",
      "smoke": "§ 12 Abs. 1; § 14 Abs. 2"
    }
  },
  "SH": {
    "short": "GarVO",
    "title": "Landesverordnung über den Bau und Betrieb von Garagen und Stellplätzen (Garagen- und Stellplatzverordnung)",
    "version": "vom 03.07.2023 (GVOBl. Schl.-H. S. 315), gültig ab 28.07.2023; Portal weist keine Änderung aus",
    "url": "https://www.gesetze-rechtsprechung.sh.juris.de/bssh/document/jlr-NNLSH00003271",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 5,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 35
    },
    "refs": {
      "spotAisle": "§ 6",
      "ramp": "§ 5",
      "clearHeight": "§ 7",
      "smoke": "§ 13 Abs. 1; § 15 Abs. 2"
    }
  },
  "TH": {
    "short": "ThürGarVO",
    "title": "Thüringer Verordnung über den Bau und Betrieb von Garagen (Thüringer Garagenverordnung)",
    "version": "vom 28.03.1995 (GVBl. S. 185), gültig ab 01.06.1995; Portal weist keine Änderung aus",
    "url": "https://landesrecht.thueringen.de/bsth/document/jlr-NNLTH00003CF6",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": null,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 30
    },
    "refs": {
      "spotAisle": "§ 4",
      "ramp": "§ 3",
      "clearHeight": "§ 5",
      "smoke": "§ 11 Abs. 1; § 13 Abs. 2"
    }
  },
  "MBO": {
    "short": "M-GarVO",
    "title": "Muster einer Verordnung über den Bau und Betrieb von Garagen und Stellplätzen (Muster-Garagen- und Stellplatzverordnung)",
    "version": "Fassung 14.07.2022, zuletzt geändert durch Beschluss der Fachkommission Bauaufsicht vom 10.12.2024",
    "url": "https://www.bauministerkonferenz.de/verzeichnis.aspx?id=991&o=759O986O991",
    "verified": true,
    "geometry": {
      "spotLength": 5.0,
      "spotWidthFree": 2.3,
      "spotWidthOneSide": 2.4,
      "spotWidthBothSides": 2.5,
      "spotWidthAccessible": 3.5,
      "aisle90": [
        [
          2.3,
          6.5
        ],
        [
          2.4,
          6.0
        ],
        [
          2.5,
          5.5
        ]
      ],
      "aisle60": null,
      "aisle45": [
        [
          2.3,
          3.5
        ],
        [
          2.4,
          3.25
        ],
        [
          2.5,
          3.0
        ]
      ],
      "interpolate": true,
      "aisle75": null,
      "aisle30": null,
      "obstacleDistance": 0.1,
      "spotWidthOneSideNoHindrance": null,
      "endStallEntryWidth": null,
      "spotLengthParallel": null,
      "aisleOther": 2.75,
      "aisleOtherTwoWay": 5.0,
      "rampMaxSlopePct": 15,
      "rampFlatFromSlopePct": 10,
      "rampFlatLengthM": 3.0,
      "rampFlatSlopePct": 5,
      "clearHeight": 2.0,
      "mediumMaxM2": 1000,
      "sectionMaxUndergroundM2": 2500,
      "sectionWithSprinklerM2": 5000,
      "escapeDistanceM": 35
    },
    "refs": {
      "spotAisle": "§ 5",
      "ramp": "§ 4",
      "clearHeight": "§ 6",
      "smoke": "§ 12 Abs. 1; § 14 Abs. 2"
    }
  }
};

/** Regel des Landes; ohne eigenes Maßwerk (oder unbekanntes Land) die Muster-Garagenverordnung, `fallback` sagt das */
export function garageRuleOf(land: string | null | undefined): { rule: GarageRule; geometry: GarageGeometry; fallback: boolean } {
  const own = land ? GARAGE_RULES[land] : undefined;
  const mbo = GARAGE_RULES.MBO!;
  if (own?.geometry) return { rule: own, geometry: own.geometry, fallback: false };
  return { rule: own ?? mbo, geometry: mbo.geometry!, fallback: true };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Rampenquerschnitt je Land (von Hand gepflegt – NICHT aus garvo-laender.json erzeugt). Wortlaut am 08.12.2026 an den amtlichen bzw.
// amtlich bereitgestellten Texten geprüft (`verified`; die übrigen Länder: M-GarVO als Anhalt). Alle geprüften Länder: Fahrbahn auf Rampen von Mittel- und Großgaragen ≥ 2,75 m,
// in gewendelten Rampenteilen ≥ 3,50 m; Großgaragen: getrennte Fahrbahnen für Zu- und Abfahrt und ein Gehweg ≥ 0,80 m neben der
// Fahrbahn (erhöht oder verkehrssicher abgegrenzt). Ein Schrammbord schreibt keines der Länder vor (curb 0). Kleingaragen (≤ 100 m²)
// regeln die Verordnungen nicht; Mittelgaragen bis 1.000 m², Großgaragen darüber (Nutzfläche).
// ---------------------------------------------------------------------------------------------------------------------------------

export interface RampSectionRule {
  /** Fahrbahn auf geraden Rampen (m) */
  lane: number;
  /** Fahrbahn in gewendelten Rampenteilen (m) */
  laneCurved: number;
  /** Gehweg neben der Fahrbahn in Großgaragen (m) */
  walkwayLarge: number;
  /** Großgaragen: getrennte Fahrbahnen für Zu- und Abfahrt */
  separateLanesLarge: boolean;
  /** Schrammbord je Fahrbahnseite (m); 0 = nicht vorgeschrieben */
  curb: number;
  refs: string;
  url: string | null;
  verified: boolean;
  note?: string;
}

const MBO_RAMP: RampSectionRule = {
  lane: 2.75,
  laneCurved: 3.5,
  walkwayLarge: 0.8,
  separateLanesLarge: true,
  curb: 0,
  refs: 'M-GarVO § 3 Abs. 3–5, § 4 Abs. 1 und 3',
  url: 'https://www.bauministerkonferenz.de/verzeichnis.aspx?id=991&o=759O986O991',
  verified: true,
};

export const RAMP_SECTIONS: Readonly<Record<string, RampSectionRule>> = {
  MBO: MBO_RAMP,
  BY: { ...MBO_RAMP, refs: 'GaStellV § 2 Abs. 3–5, § 3 Abs. 1–3', url: 'https://www.gesetze-bayern.de/Content/Document/BayGaV-2' },
  HH: { ...MBO_RAMP, refs: 'GarVO § 3 Abs. 3–5, § 4 Abs. 1 und 3', url: 'https://www.hamburg.de/resource/blob/1120164/1e03ac94b293b75a4224f6b81cec2291/garagenverordnung-garvo-nichtamtliche-lesefassung-data.pdf', note: 'nichtamtliche Lesefassung der Stadt' },
  NW: { ...MBO_RAMP, refs: 'SBauVO § 123 Abs. 3–5, § 124 Abs. 1 und 3', url: 'https://recht.nrw.de/lrgv/rechtsverordnung/15112019-verordnung-ueber-bau-und-betrieb-von-sonderbauten/', note: 'Gehweg an Zu- und Abfahrten ohne Maß (§ 123 Abs. 5), auf Rampen 0,80 m; getrennte Fahrbahnen: Ausnahme für Wohngebäude mit Gutachten (§ 123 Abs. 4 S. 2)' },
  SN: { ...MBO_RAMP, refs: 'SächsGarStellplVO § 3 Abs. 3–5, § 4 Abs. 1 und 3', url: 'https://www.revosax.sachsen.de/vorschrift/12067-Saechsische-Garagen-und-Stellplatzverordnung' },
  BB: { ...MBO_RAMP, refs: 'BbgGStV § 3, § 4', url: 'https://bravors.brandenburg.de/verordnungen/bbggstv' },
};

/** Garagenklasse nach der Nutzfläche (m²) */
export const garageClassOf = (areaM2: number): 'klein' | 'mittel' | 'gross' => (areaM2 <= 100 ? 'klein' : areaM2 <= 1000 ? 'mittel' : 'gross');

/**
 * Lichter Querschnitt der geraden Rampe (m) nach Land und Nutzfläche (Nutzer 08.12.2026): eine Fahrbahn, in Großgaragen dazu der
 * Gehweg, Schrammborde, wo ein Land sie fordert. `separateLanes`: die Verordnung verlangt in Großgaragen getrennte Fahrbahnen für Zu-
 * und Abfahrt (zweite Fahrbahn, Gegenverkehr oder Ampelregelung mit Abweichung) – nur gemeldet, nicht eingerechnet. Länder ohne
 * geprüften Eintrag rechnen mit der M-GarVO (`fallback`).
 */
export function rampSectionOf(land: string | null | undefined, areaM2: number): { cls: 'klein' | 'mittel' | 'gross'; lane: number; walkway: number; curb: number; width: number; separateLanes: boolean; rule: RampSectionRule; fallback: boolean } {
  const own = land ? RAMP_SECTIONS[land] : undefined;
  const rule = own ?? MBO_RAMP;
  const cls = garageClassOf(areaM2);
  const walkway = cls === 'gross' ? rule.walkwayLarge : 0;
  const width = Math.round((rule.lane + walkway + 2 * rule.curb) * 100) / 100;
  return { cls, lane: rule.lane, walkway, curb: rule.curb, width, separateLanes: cls === 'gross' && rule.separateLanesLarge, rule, fallback: !own };
}

function fromTable(t: [number, number][], width: number, interpolate: boolean): number {
  if (width <= t[0]![0]) return t[0]![1];
  for (let i = 1; i < t.length; i++) {
    const [w0, a0] = t[i - 1]!;
    const [w1, a1] = t[i]!;
    if (width > w1 + 1e-9) continue;
    if (Math.abs(width - w1) < 1e-9) return a1;
    // ohne Interpolationsregel gilt der Wert der schmaleren Spalte (sichere Seite)
    return interpolate ? a0 + ((a1 - a0) * (width - w0)) / (w1 - w0) : a0;
  }
  return t[t.length - 1]![1];
}

/**
 * Mindestbreite der Fahrgasse nach der Verordnung für Stellplatzbreite und Aufstellwinkel. Winkel zwischen den Zeilen der Tabelle
 * nehmen die nächstgrößere Zeile (60° ohne eigene Zeile zählt wie 90°). null, wenn die Verordnung für den Winkel nichts nennt.
 */
export function minAisleByRule(g: GarageGeometry, spotWidth: number, angle = 90): number | null {
  const t = angle <= 30 ? (g.aisle30 ?? g.aisle45) : angle <= 45 ? g.aisle45 : angle <= 60 ? (g.aisle60 ?? g.aisle90) : angle <= 75 ? (g.aisle75 ?? g.aisle90) : g.aisle90;
  if (!t || !t.length) return null;
  return Math.round(fromTable(t, spotWidth, g.interpolate) * 100) / 100;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Maßstufen (Dok. 116, Nutzer 10.12.2026): statt Platzbreite, Tiefe und Gasse von Hand eine Stufe – Mindestmaß des Landes, Empfehlung
// (marktüblich 2,50 × 5,00 m, Gasse ≥ 6,00 m, an Wand oder Stütze der Zuschlag der Garagenverordnung je Seite) oder Komfort (EAR 05:
// 2,70 × 5,20 m, an Wand oder Stütze 2,85 / beidseitig 2,90 m, Gasse ≥ 6,50 m). Nie unter dem Maß des Landes.
// ---------------------------------------------------------------------------------------------------------------------------------

export type GarageSizeLevel = 'min' | 'standard' | 'comfort';
export const GARAGE_SIZE_LEVELS: readonly GarageSizeLevel[] = ['min', 'standard', 'comfort'];

export interface SpotSpec {
  level: GarageSizeLevel | 'custom';
  /** Breite ohne seitliche Begrenzung, an einer bzw. an beiden Längsseiten begrenzt, barrierefrei (m) */
  free: number;
  oneSide: number;
  bothSides: number;
  /**
   * Endplatz: Platz an der Wand am Ende einer Gasse (Einfahrt aus der Gasse an der Wand entlang); Mindestmaß nach Land (BW 2,75 m),
   * Empfehlung/Komfort 2,90 m (Dok. 116, 5.2)
   */
  end: number;
  /**
   * weitere Paare Platzbreite/Gasse, die mitgerechnet werden (es gilt das mit den meisten Plätzen): Mindestmaß die Zeilen der
   * Landestabelle (Stufe C), Empfehlung Gasse 6,50 m neben 6,00 m
   */
  variants: { free: number; aisle: number }[];
  accessible: number;
  /** Stellplatztiefe (m) */
  depth: number;
  /** Fahrgasse vor senkrechten Plätzen (m) */
  aisle: number;
  /** begrenzt: Wand, Kern, Rampe oder Stütze näher als so viel (m) an der Längsseite */
  obstacleDistance: number;
  /** Land ohne eigene Maße (Muster-Garagenverordnung als Anhalt) */
  fallback: boolean;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Maße einer Stufe für Land und Aufstellwinkel. `custom`: die eingegebenen Werte; die Breiten an Wänden sind dann das Maß des Landes,
 * mindestens die eingegebene Breite (M-GarVO: 2,50 m frei erfüllt auch „einseitig begrenzt 2,40 m“).
 */
export function spotSpec(land: string | null | undefined, level: GarageSizeLevel | 'custom', custom: { spotWidth?: number; spotDepth?: number; aisleWidth?: number } = {}, angle = 90): SpotSpec {
  const { geometry: g, fallback } = garageRuleOf(land);
  const lFree = g.spotWidthFree ?? 2.3;
  const lOne = g.spotWidthOneSide ?? lFree;
  const lBoth = g.spotWidthBothSides ?? lOne;
  const lAcc = g.spotWidthAccessible ?? 3.5;
  const lLen = g.spotLength ?? 5;
  const obstacleDistance = g.obstacleDistance ?? 0.1;
  const law = (w: number) => minAisleByRule(g, w, angle) ?? 5.5;
  let free: number, oneSide: number, bothSides: number, depth: number, aisle: number, end: number;
  const lEnd = g.endStallEntryWidth ?? 0;
  if (level === 'min') {
    free = lFree; oneSide = lOne; bothSides = lBoth; depth = lLen; aisle = law(free); end = Math.max(lOne, lEnd);
  } else if (level === 'standard') {
    free = Math.max(2.5, lFree); oneSide = Math.max(free + obstacleDistance, lOne); bothSides = Math.max(free + 2 * obstacleDistance, lBoth);
    depth = Math.max(5, lLen); aisle = angle >= 89 ? Math.max(law(free), 6) : law(free); end = Math.max(2.9, lEnd);
  } else if (level === 'comfort') {
    free = Math.max(2.7, lFree); oneSide = Math.max(2.85, lOne); bothSides = Math.max(2.9, lBoth);
    depth = Math.max(5.2, lLen); aisle = angle >= 89 ? Math.max(law(free), 6.5) : law(free); end = Math.max(2.9, lEnd);
  } else {
    free = custom.spotWidth ?? 2.5; oneSide = Math.max(free, lOne); bothSides = Math.max(free, lBoth);
    depth = custom.spotDepth ?? 5; aisle = Math.max(custom.aisleWidth ?? 6.5, law(free)); end = Math.max(oneSide, lEnd, free + 0.25);
  }
  // Stufe C (Dok. 116): Mindestmaß rechnet jede Zeile der Landestabelle (breiterer Platz, schmalere Gasse); Empfehlung 6,50 neben 6,00
  const variants: { free: number; aisle: number }[] = [];
  if (level === 'min' && angle >= 89 && g.aisle90?.length) {
    for (const [w0, a0] of g.aisle90) if (w0 > free + 0.005 && w0 <= 2.5 + 0.005) variants.push({ free: r2(w0), aisle: r2(Math.max(a0, law(w0))) });
  } else if (level === 'standard' && angle >= 89 && aisle < 6.5 - 1e-6) variants.push({ free: r2(free), aisle: 6.5 });
  return { level, free: r2(free), oneSide: r2(oneSide), bothSides: r2(bothSides), end: r2(end), variants, accessible: r2(Math.max(3.5, lAcc)), depth: r2(depth), aisle: r2(aisle), obstacleDistance, fallback };
}

export interface GarageFinding {
  id: 'spotLength' | 'spotWidth' | 'aisleWidth' | 'rampSlope' | 'section';
  /** vorhandener und geforderter Wert */
  value: number;
  required: number;
  ref?: string | null;
}

/** Prüft die Maße eines Stellplatzlayouts gegen die Verordnung; leer = eingehalten */
export function checkGarage(
  g: GarageGeometry,
  p: { spotWidth: number; spotDepth: number; aisleWidth: number; spotAngle?: number; rampSlopePct?: number; levelAreaM2?: number; sprinkler?: boolean },
  refs: GarageRule['refs'] = {},
): GarageFinding[] {
  const out: GarageFinding[] = [];
  const tol = 0.005;
  if ((p.spotAngle ?? 90) >= 89 && p.spotDepth < g.spotLength - tol) out.push({ id: 'spotLength', value: p.spotDepth, required: g.spotLength, ref: refs.spotAisle });
  if (g.spotWidthFree !== null && p.spotWidth < g.spotWidthFree - tol) out.push({ id: 'spotWidth', value: p.spotWidth, required: g.spotWidthFree, ref: refs.spotAisle });
  const a = minAisleByRule(g, p.spotWidth, p.spotAngle ?? 90);
  if (a !== null && p.aisleWidth < a - tol) out.push({ id: 'aisleWidth', value: p.aisleWidth, required: a, ref: refs.spotAisle });
  if (p.rampSlopePct !== undefined && g.rampMaxSlopePct !== null && p.rampSlopePct > g.rampMaxSlopePct + 0.05) out.push({ id: 'rampSlope', value: p.rampSlopePct, required: g.rampMaxSlopePct, ref: refs.ramp });
  const sec = p.sprinkler ? g.sectionWithSprinklerM2 : g.sectionMaxUndergroundM2;
  if (p.levelAreaM2 !== undefined && sec && p.levelAreaM2 > sec + 0.5) out.push({ id: 'section', value: p.levelAreaM2, required: sec, ref: refs.smoke });
  return out;
}
