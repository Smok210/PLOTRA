# Schnittstellen zwischen den Paketen

- `packages/engine` (`@plotra/engine`, ESM, TypeScript, Build nach `dist/`):
  - `generateOnParcel(req: GenerateOnParcelRequest): ComputeResult`
  - `regenerateBuilding(req: RegenerateBuildingRequest): ComputeResult`
  - `getBlockPlanTypologies(req: BlockPlanTypologiesRequest): { blockPlanTypologies: TypologyOption[]; success: boolean }`
  - `createStreetNetwork(req): { zones: PlotraObject[] }`
  - `computeStatistics(objects: PlotraObject[], siteArea?: number): Statistic[]`
  - Typen aus `@plotra/engine/types` (PlotraObject, Building, Zone, Parking, Tree, Block, MeshData, Statistic, GenerateOnParcelInputs, GlobalInputs, …). Sie sind das Datenformat zwischen API und Web.
  - `meshDatas`: Geometrie im Feld `mesh: {positions:number[], indices:number[]}` plus `properties` (type, grossFloorArea, …, unitTypeName, floorIndex, unitIndex, blockIndex, buildingId).
  - Im Browser läuft die Engine als sofortige Vorschau in einem Web Worker (Wurzelpaket, `apps/web/src/lib/engine/engine.worker.ts`); das Server-Ergebnis ersetzt die Vorschau. Zusätzlich nutzt die Oberfläche die Unterpfade `@plotra/engine/parking`, `@plotra/engine/garage` und `@plotra/engine/typologies`. Alles in `packages/engine` gilt damit als öffentlich.
- `packages/floorplan` (`@plotra/floorplan`, privat): Grundrissgenerator. **Nur serverseitig** (apps/api); darf nie von `apps/web` importiert werden. Einstieg `src/host/index.ts` → `dist/index.js` (`generate`, `initData`, `publicInput`, `attributionText`).
- `apps/api` (Express + TypeScript, SQLite via better-sqlite3, Port 8787, Prefix `/api`): Compute-Endpunkte rufen `@plotra/engine` (später `@plotra/floorplan`) auf. socket.io unter Pfad `/api-event`.
- `apps/web` (Svelte 5 + Vite + TypeScript, Port 5173, Proxy `/api` und `/api-event` → 8787). Mapbox-Token aus `import.meta.env.VITE_MAPBOX_TOKEN` (Datei `.env.local` im Repo-Root, `envDir: '../..'`).
