# Schnittstellen zwischen den Paketen

- `packages/engine` (`@plotra/engine`, ESM, TypeScript, Build nach `dist/`):
  - `generateOnParcel(req: GenerateOnParcelRequest): ComputeResult`
  - `regenerateBuilding(req: RegenerateBuildingRequest): ComputeResult`
  - `getBlockPlanTypologies(req: BlockPlanTypologiesRequest): { blockPlanTypologies: TypologyOption[]; success: boolean }`
  - `createStreetNetwork(req): { zones: PlotraObject[] }`
  - `computeStatistics(objects: PlotraObject[], siteArea?: number): Statistic[]`
  - Typen aus `@plotra/engine/types` (PlotraObject, Building, Zone, Parking, Tree, Block, MeshData, Statistic, GenerateOnParcelInputs, GlobalInputs, …). Sie sind das Datenformat zwischen API und Web.
  - `meshDatas`: Geometrie im Feld `mesh: {positions:number[], indices:number[]}` plus `properties` (type, grossFloorArea, …, unitTypeName, floorIndex, unitIndex, blockIndex, buildingId).
  - Im Browser werden nur die Unterpfade `@plotra/engine/parking` und `@plotra/engine/garage` verwendet.
- `packages/floorplan` (`@plotra/floorplan`, privat): Grundrissgenerator. **Nur serverseitig** (apps/api); darf nie von `apps/web` importiert werden. Einstieg `src/host/index.ts` → `dist/index.js` (`generate`, `initData`, `publicInput`, `attributionText`).
- `apps/api` (Express + TypeScript, SQLite via better-sqlite3, Port 8787, Prefix `/api`): Compute-Endpunkte rufen `@plotra/engine` (später `@plotra/floorplan`) auf. socket.io unter Pfad `/api-event`.
- `apps/web` (Svelte 5 + Vite + TypeScript, Port 5173, Proxy `/api` und `/api-event` → 8787). Mapbox-Token aus `import.meta.env.VITE_MAPBOX_TOKEN` (Datei `.env.local` im Repo-Root, `envDir: '../..'`).
