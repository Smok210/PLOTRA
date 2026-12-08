# Ein Landesprofil anlegen

Stand 29.11.2026. Alle 16 Länder haben ein eigenes Profil: `SN` und `BY` seit Stufe 1, die übrigen 14 (`BW BE BB HB HH
HE MV NI NW RP SL ST SH TH`) seit 29.11.2026, dazu `MBO` (Musterbauordnung, Fassung 09/2024) als Rückfall für Standorte
ohne erkanntes Land. Ein Land ohne Block würde nach `MBO` rechnen und das im Bericht sagen. Ein Land ist ein Block in
den Daten; am Generator selbst ändert sich nichts, solange das Landesrecht in die vorhandenen Felder passt (sonst siehe
„Sonderformen“).

## Wo die Daten liegen

- `src/data/state-profiles.json`: Abschnitt `common` und je Profil ein Block (`SN`, `BY`, `MBO`, künftig z. B. `BE`).
  Jeder Parameter: `{ value, ref, url, verified, level?, note? }`.
- `src/data/data-hash.json` hält die SHA-256 der Datei (`sha256."state-profiles.json"`); nach jeder Änderung nachführen.
- Die Recherche-Quelle `research/state-profiles.json` liegt außerhalb des Repos (`scripts/copy-data.mjs` kopiert sie).
  Sie ist älter als der Stand im Repo (auch `rules.json` weicht ab); bis sie nachgezogen ist, gilt die Datei im Repo.
  Wer `copy-data.mjs` laufen lässt, muss vorher die Quelle auf den Stand des Repos bringen, sonst gehen Profile verloren.

## Was ein Landesblock enthält

**1. Kopf (2 Einträge)**

- `legalBasis`: Fassung und Fundstelle der Gesetze und Verordnungen. Optional `status` (wenn das Profil kein geltendes
  Recht ist), `assumptions` (Schlüssel → Text; jede Annahme erscheint im Bericht als „ANNAHME im Profil …“) und
  `notApplicable` (Parameter, die es in diesem Land nicht gibt, mit Grund).
- `lawTexts`: Kurztexte für Meldungen. Pflicht: `shortName` („BauO Bln“), `name_de`, `jurisdiction_de`, `refPattern`
  (Muster, an dem Fundstellen des Landes erkannt werden), `setbackDepth`, `setbackStreetCentre`, `setbackBoundaryWall`,
  `deviation`, `escapeDistance`, `playground`, `secondStair`, `safetyStairwell`, `innerCornerFirewall`. Nur wo zutreffend:
  `openWalkwayDeadEnd` (15-m-Grenze gilt auch auf offenen Gängen), `parkingRangeNote` (Richtzahl-Spanne).

**2. Landesspezifische Parameter (28)**

`minClearHeight`, `atticClearHeight`, `smokeDetectors`, `windowlessKitchen`, `storageRequirements`, `barrierFreeRule`,
`din18040Adoption`, `elevatorExceptions`, `singleEscapeRouteException`, `ladderRescueConcernsClause`, `rescueWindow`,
`handrails`, `landingBeforeDoor`, `stairwellTopSmokeVentAlwaysIf`, `interiorStairwellGK4`,
`openWalkwayDeadEnd15mApplies`, `trennwandOpeningsLimited`, `gk4SplitUnits`, `brandwandVariants`, `railings`, `setback`,
`playground`, `unbuiltAreas`, `parking`, `parkingFahrgassen`, `municipal`, `subsidy`, `hochhaus`.
Nur wo es die Regel gibt: `windowDeviation` (SN), `setbackBigCity` (BY).

Die Form des Werts (Feldnamen) folgt dem Block `MBO`; die Prüfregeln lesen diese Felder. Einige Felder werden als Text
ausgewertet: `stairwellTopSmokeVentAlwaysIf` („GK 5“ oder „height > 13 m“), `ladderRescueConcernsClause` („all buildings“
oder „Sonderbauten only“), `storageRequirements.appliesTo` („… GK 3-5“), `smokeDetectors.corridors` (enthält
„Aufenthaltsräume“ oder nicht).

**3. Gemeinsame Parameter mit eigener Fundstelle (28)**

Ein Landesblock darf einen Parameter aus `common` wiederholen; der Eintrag ersetzt dann für dieses Land den gemeinsamen
(Wert, Fundstelle, `verified`). So zitiert der Bericht das Gesetz des Landes, und ein abweichender Wert ist möglich.
`SN` und `BY` wiederholen nichts (ihre Fundstellen stehen in `common`), `MBO` wiederholt alle 28:

`gebaeudeklassen`, `hochhausAbove`, `basementDefinition`, `windowAreaRatio`, `kitchenRequired`, `bathRequired`,
`elevatorRequiredAbove`, `elevatorCar`, `elevatorShaft`, `unitEntryDoorWhenElevator`, `escapeRoutes`, `maxEscapeDistance`,
`stairwellRequired`, `stairwellWalls`, `stairwellOpenings`, `stairwellExit`, `stairwellLightingSmoke`, `stairs`,
`notwendigerFlur`, `laubengang`, `trennwaende`, `decken`, `brandwandPlacement`, `smokeDetectorsAnnotation`, `setbackBase`,
`setbackOutbuildings`, `setbackProjections`, `parkingSpaceDimensions`.

Gemeinsam für alle bleiben die Normen und das Bundesrecht: `stairGeometryDIN18065`, `din18040_2`, `wohnflaecheWoFlV`,
`fireResistanceMapping`.

## Wie man belegt

1. Jeden Wert am amtlichen Text nachschlagen, nicht aus dem Gedächtnis und nicht aus dem MBO-Block übernehmen. Das
   Referenzarchiv (`Hektar/referenzen`, `python3 tools/suche.py …`, `tools/verknuepfen.py --stelle <Werk> "<§>" <Abs>`)
   hält die Texte; ein neues Gesetz dort zuerst in die Werkliste von `verknuepfen.py` aufnehmen.
2. `ref` nennt Paragraf, Absatz, Satz und Gesetz („§ 6 Abs. 5 S. 1 BauO Bln“), `url` die amtliche Seite.
3. `verified: true` nur nach Prüfung am Primärtext. Sonst `verified: false` mit `note`; ein ungeprüfter Rechtswert wird
   nie hart geprüft, sondern zur Warnung herabgestuft.
4. Wo das Recht keine Zahl nennt (Stellplatzzahl per Satzung, „ausreichend groß“): keinen Wert erfinden. Entweder
   `null` bzw. „keine Pflicht“ oder ein begründeter Planungswert, der in `legalBasis.assumptions` und in der `note`
   als ANNAHME steht.
5. `level` wie beim vergleichbaren Parameter in `MBO` bzw. `SN` (`hard`, `hard_override`, `warning`, `info`, `score`);
   es bestimmt die Schwere der Regel.
6. Geschützte Normtexte und die Archiv-Datenbank gehören nicht ins Repo – nur Werte, Fundstellen und Links.

## Sonderformen (29.11.2026)

Einige Länder regeln Dinge anders, als die Felder des MBO-Blocks es vorsehen. Der Code versteht dafür diese Felder:

| Feld | Bedeutung | Länder |
|---|---|---|
| `elevatorRequiredAboveStoreys` (eigener Eintrag) | Aufzugspflicht über so vielen oberirdischen Geschossen statt der Höhe (`core/liftObligation.ts`); `elevatorRequiredAbove` bleibt als nicht ausgewerteter Ersatzwert stehen | BE 4, MV 3, NW 3, RP 4 |
| `barrierFreeRule.quota` `{share, maxUnits}` | Quote statt Wohnungen eines Geschosses | HE 20 %, höchstens 20 |
| `barrierFreeRule.allUnits` | alle Wohnungen (oberhalb des Triggers) | NI (ab 5), NW |
| `barrierFreeRule.appliesToGK` | Pflicht nur in diesen Gebäudeklassen | NW GK 3–5 |
| `barrierFreeRule.allUnitsIfElevatorRequired` | bei Aufzugspflicht alle Wohnungen | HB, SL |
| `barrierFreeRule.storeysIfElevatorRequired` | bei Aufzugspflicht die Wohnungen von k Geschossen | TH 2 |
| `barrierFreeRule.quotaIfElevatorRequired` | bei Aufzugspflicht dieser Anteil | BE 50 % |
| `barrierFreeRule.wheelchairUnits` / `wheelchairEvery` / `wheelchairFirstThenEvery` / `wheelchairOnlyIfElevatorRequired` | geforderte rollstuhlgerechte Wohnungen (Modus R) | SL, HB / NI, BE / RP / SL |
| `din18040Adoption.corridorRelief5_2` | Flur in der Wohnung schmaler als 1,20 m zulässig | HH 1,00 m |
| `din18040Adoption.rAppliesTo` / `rApplies` / `rRequiredFor` | „R“ gilt für die rollstuhlgerechten Wohnungen (Regel `BF-R` hart) | NI, RP, SL, HB |
| `din18040Adoption.rOnly` + `bfValues` + `bwov` | DIN 18040-2 nur für R-Wohnungen, BF-Wohnungen nach Landesverordnung | BE (BWoV) |
| `din18040Adoption.rExceptionsIncluded` | Teile von „R“ auch für BF-Wohnungen (Türbreite 0,90 m) | TH |
| `din18040Adoption.excluded` mit Teilausnahme („4.3.1 S. 1 …“) | Abschnitt nur teilweise eingeführt | NW (stufenlos ohne Aufzug nicht gefordert) |
| `setback.depthByGK` | feste Abstandstiefe je Gebäudeklasse; Klasse aus der Wandhöhe geschätzt (FFB oben = H − 3,00 m) | MV |
| `gebaeudeklassen.*` = `null` | ausdrücklich keine Grenze (fehlt = MBO-Wert) | RP |
| `notwendigerFlur.deadEndToSafetyStairMax` = `null` | keine Stichlängengrenze zum Sicherheitstreppenraum | RP |

Nicht abgebildet (stehen als Text oder Zusatzfeld im Profil, Werte als `verified: false` oder ANNAHME):
Dachzuschläge und Mittelwertregeln (SL, SH, NW, RP, NI, BE, BB, TH),
Befreiung über § 34 BauGB (TH, HB, MV), Flächenquote der Barrierefreiheit (BW, Näherung: Wohnungen eines Geschosses),
Mindestgrößen der Abstellräume (SH, NI), Aufzugshöhe ab Eingangsebene (NI).

## Barrierefreiheit nach DIN 18040-2 (Regeln `BF-*`, `rules/checks/din18040.ts`)

Prüft jede barrierefrei (BF) oder rollstuhlgerecht (R) geplante Wohnung und ihre Erschließung mit den Werten aus
`common.din18040_2` (am Normtext geprüft 29.11.2026) und der Einführung des Landes (`din18040Adoption`): Wohnungseingangstür,
Türen, Sanitärraumtür, Flur (freier Weg), Bewegungsflächen in Räumen und Bad, Freisitz, stufenlose Erreichbarkeit, Fläche
vor dem Aufzug, Flure und Gänge des Gebäudes. Was das Land nicht eingeführt hat (meist „R“), meldet `BF-EMPFEHLUNG` als
Warnung; was der Grundriss nicht zeigt (Schwellen, Bedienhöhen, Dusche), nennt `BF-NACHWEIS` als Hinweis. Die Zahl der
geforderten BF-Wohnungen bleibt bei `LBO-BARRIEREFREI`.

Rollstuhlgerechte Wohnungen: `LBO-BARRIEREFREI` zählt die geforderten R-Wohnungen. Mit der Projektoption
`wheelchairUnits` („Rollstuhlgerechte Wohnungen mitplanen“) plant der Generator im Modus BF die nötige Zahl je
Regelgeschoss in den größten Slots im Modus R (`gen/floor/context.ts` `rSlotIds`, Profil im Modus R in `gen/pipeline.ts`);
findet er für einen R-Slot keinen Grundriss, plant er ihn im Modus BF. Ohne Option bleibt der R-Nachweis „nicht prüfbar“.

## Was außerhalb der Daten einzutragen ist

| Stelle | Änderung |
|---|---|
| `apps/api/src/lib/floorplans.ts` | Kürzel in `LEGAL_STATES` |
| `apps/web/src/lib/workspace/siteDefaults.ts` | Kürzel in `LEGAL_STATES`, `LAW_NAME` und `PROFILE_OF_LAND` |
| `apps/web/src/workspace/panels/DetailedPlansCard.svelte` | Eintrag in der Auswahl „Landesrecht“ |
| `apps/web/src/lib/workspace/siteDefaults.test.ts`, `packages/floorplan/src/rules/stateProfiles.mbo.test.ts` | Zahl und Liste der Länder ohne Profil |

Im Generator (`packages/floorplan`) und in der Engine ist nichts zu ändern: `StateId` umfasst bereits alle 16
Länderkürzel und `MBO`; `core/stateLaw.ts` und `rules/profile.ts` lesen den Block des Landes, sonst `MBO`.

Noch nicht Daten (offen für Stufe 2):

- Stellplatzregeln je Land und Gemeinde stehen in `src/site/parkingData.ts` (erzeugt aus der Recherche, alle 16
  Länder). Sie greifen über das Kürzel des Profils; ein Standort, der nach `MBO` rechnet, bekommt deshalb den
  MBO-Planungswert und nicht die Regel seines Landes.
- Förderregeln: `FundingId` und die Förderquellen in `rules/paramMap.ts` kennen nur `SN` und `BY`.
- `rules/environment.hazards.ts` nennt das Sächsische Wassergesetz als Quelle.

## Tests, die laufen müssen

In `packages/floorplan`:

```bash
npx tsc --noEmit -p tsconfig.json
npx vitest run src/rules src/site src/host src/gen/massing test/golden --maxWorkers=3
node scripts/build.mjs && (cd ../.. && node scripts/bench-buildings.mjs --only=v2)              # 24/24 konform, SN
(cd ../.. && node scripts/bench-buildings.mjs --only=v2 --state=<KÜRZEL> --name=bench-<kürzel>)  # neues Land
```

- `src/rules/stateProfiles.mbo.test.ts`: Vollständigkeit, Fundstellen, Rückfall, SN/BY unverändert. Für ein neues Land
  die Vollständigkeitsprüfung auf seinen Block erweitern.
- `src/rules/noStateSwitches.test.ts`: keine Länderkürzel oder Gesetzesnamen im Programmtext.
- `src/host/mboProfile.test.ts`: ein Rechenfall mit dem Profil; für ein neues Land einen Fall ergänzen.
- `test/golden`: die Hashes für SN und BY dürfen sich nicht ändern (kein `golden:update`).

Dazu `apps/api` (`npx tsc -p tsconfig.json --noEmit`, `npx vitest run`) und `apps/web` (`npx vitest run`,
`npm run check`).

`DTO_REVISION` bleibt, solange sich das DTO und die Ergebnisse bestehender Eingaben nicht ändern. Die Kennung des
Generators (`generatorVersion()`) enthält die Prüfsumme der Profildatei: nach jeder Datenänderung werden gespeicherte
Grundrisse aller Länder einmal neu gerechnet.

## Quellenlage (Referenzarchiv, 17.11.2026; Stand der Profile 29.11.2026 siehe `legalBasis` je Land)

| Land | Bauordnung im Archiv |
|---|---|
| Baden-Württemberg | LBO, Fassung 16.03.2026, amtlich |
| Hamburg | HBauO vom 06.01.2025, amtlich |
| Nordrhein-Westfalen | BauO NRW 2018, gültig ab 01.09.2026, amtlich; dazu VV BauO NRW und Garagenverordnung (Stand ungeprüft) |
| Sachsen-Anhalt | BauO LSA, Fassung 2013 (Abruf 13.11.2026), amtlich |
| Thüringen | ThürBO vom 02.07.2024, amtlich; Vollzugshinweise und Liste der Technischen Baubestimmungen nur von 2004/2006 (überholt) |
| Niedersachsen | NBauO, Stand Juli 2025, nichtamtliche Onlinefassung – amtlicher Gesamttext fehlt |
| Berlin, Brandenburg, Bremen, Hessen, Mecklenburg-Vorpommern, Rheinland-Pfalz, Saarland, Schleswig-Holstein | fehlt |

Für `parkingFahrgassen`, `din18040Adoption` und Auslegungsfragen braucht ein Landesprofil außerdem die Garagenverordnung,
die Technischen Baubestimmungen und die Verwaltungsvorschrift des Landes. Davon liegt nur für Nordrhein-Westfalen etwas
im Archiv (Stand ungeprüft); für alle anderen Länder fehlen sie in aktueller Fassung.
