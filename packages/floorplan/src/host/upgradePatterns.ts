/**
 * Eingebaute Muster für angehobene Felder der Teilung (Nutzer 30.11.2026: „flächendeckend auf Staging, nicht nur für mein Büro“).
 * Die Engine plant die flachen Endfelder am Flurring des Punkthochhauses als 1 Zi und markiert sie (TeilungField.upType 2 Zi). Mit
 * diesen Mustern hebt der Adapter die Felder für jedes Büro an; der Generator nimmt sie nur in angehobenen Feldern (GenOptions
 * upgradeOnlyPatterns) und plant ein Feld ohne Grundriss aus ihnen wieder mit dem alten Typ. Das Muster hat der Assistent entworfen.
 */
import type { UnitPattern } from '@/model';

export const UPGRADE_PATTERNS: readonly UnitPattern[] = [
{
  "id": "KI-2Zi-HH-ENDFELD",
  "label_de": "2 Zi flach am Flurring: Wohnküche und Schlafen nebeneinander, schmales Band am Flur",
  "family": "EINSEITIG",
  "unitTypes": [
    "2Zi"
  ],
  "typologies": [],
  "slotKinds": [
    "single"
  ],
  "modes": [
    "standard",
    "BF",
    "R"
  ],
  "requires": "ctx.depth <= 6.5 && ctx.width >= 8.5",
  "axiom": "U",
  "rules": [
    {
      "id": "U:anchor",
      "lhs": "U",
      "rhs": {
        "kind": "anchor",
        "to": "entry",
        "sym": "BAND",
        "w": {
          "min": 0,
          "rest": true
        },
        "h": {
          "min": 1.5,
          "pref": 1.625,
          "max": 1.75
        },
        "rest": [
          "FRONT"
        ]
      },
      "refs": [
        "C-H1"
      ],
      "why_de": "Schmales Band am Flur: Diele, Bad, Abstell"
    },
    {
      "id": "FRONT:split",
      "lhs": "FRONT",
      "rhs": {
        "kind": "split",
        "axis": "along",
        "order": "mirrorable",
        "children": [
          {
            "sym": "SL",
            "size": {
              "min": 3.75,
              "pref": 3.875,
              "max": 4.5
            }
          },
          {
            "sym": "WK",
            "size": {
              "min": 3.5,
              "rest": true
            }
          }
        ]
      },
      "refs": [
        "C-S9"
      ],
      "why_de": "Schlafen und Wohnküche nebeneinander an der Fassade"
    },
    {
      "id": "BAND:split",
      "lhs": "BAND",
      "rhs": {
        "kind": "split",
        "axis": "along",
        "order": "mirrorable",
        "children": [
          {
            "sym": "BA",
            "size": {
              "min": 1.875,
              "pref": 2.125,
              "max": 3
            }
          },
          {
            "sym": "D",
            "size": {
              "min": 1.25,
              "rest": true
            }
          },
          {
            "sym": "AB",
            "size": {
              "min": 0.75,
              "pref": 1.25,
              "max": 2
            }
          }
        ]
      },
      "refs": [
        "C-H1",
        "C-H8"
      ],
      "why_de": "Bad am Schacht, Diele als Verteiler, Abstell"
    },
    {
      "id": "D:room",
      "lhs": "D",
      "rhs": {
        "kind": "room",
        "type": "DIELE",
        "tag": "d"
      },
      "refs": [],
      "why_de": "Diele am Eingang"
    },
    {
      "id": "BA:room",
      "lhs": "BA",
      "rhs": {
        "kind": "room",
        "type": "BAD",
        "tag": "b"
      },
      "refs": [],
      "why_de": "Bad am Schacht"
    },
    {
      "id": "AB:room",
      "lhs": "AB",
      "rhs": {
        "kind": "room",
        "type": "ABSTELL",
        "tag": "a"
      },
      "refs": [],
      "why_de": "Abstell"
    },
    {
      "id": "SL:room",
      "lhs": "SL",
      "rhs": {
        "kind": "room",
        "type": "SCHLAFEN",
        "tag": "s"
      },
      "refs": [],
      "why_de": "Schlafen"
    },
    {
      "id": "WK:room",
      "lhs": "WK",
      "rhs": {
        "kind": "room",
        "type": "WOHNKUECHE",
        "tag": "k+e+w"
      },
      "refs": [],
      "why_de": "Wohnküche"
    }
  ],
  "contract": {
    "template": "2Zi",
    "tags": [
      {
        "tag": "d",
        "type": "DIELE"
      },
      {
        "tag": "k+e+w",
        "type": "WOHNKUECHE"
      },
      {
        "tag": "s",
        "type": "SCHLAFEN"
      },
      {
        "tag": "b",
        "type": "BAD"
      },
      {
        "tag": "a",
        "type": "ABSTELL"
      },
      {
        "tag": "f",
        "type": "FREISITZ"
      }
    ],
    "intents": [
      {
        "a": "d",
        "b": "EXT",
        "kind": "entrance"
      },
      {
        "a": "d",
        "b": "k+e+w",
        "kind": "door"
      },
      {
        "a": "d",
        "b": "s",
        "kind": "door"
      },
      {
        "a": "d",
        "b": "b",
        "kind": "door"
      },
      {
        "a": "d",
        "b": "a",
        "kind": "door"
      },
      {
        "a": "k+e+w",
        "b": "f",
        "kind": "door"
      },
      {
        "a": "b",
        "b": "SHAFT",
        "kind": "adjShaft"
      },
      {
        "a": "k+e+w",
        "b": "SHAFT",
        "kind": "adjShaft"
      }
    ]
  },
  "prior": 0.05,
  "refs": [],
  "source_de": "Eingebaut (Nutzer 30.11.2026): vom Assistenten entworfen (design_unit_pattern, scripts/agent-muster-endfeld.ts), gilt für alle Büros, nur in angehobenen Endfeldern am Flurring"
} as unknown as UnitPattern,
];
