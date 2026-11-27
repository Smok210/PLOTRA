/// <reference types="svelte" />
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MAPBOX_TOKEN?: string;
  readonly VITE_MAPBOX_TERRAIN_STYLE?: string;
  readonly VITE_API_URL?: string;
  readonly VITE_EXPORT_GATE?: 'plan' | 'off';
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

// rhino3dm als ES-Modul (Rhino-Export, lib/export/rhino.ts): gleiche Typen wie das Paket
declare module 'rhino3dm/rhino3dm.module.js' {
  export default function rhino3dm(opts?: { locateFile?: (file: string) => string }): Promise<unknown>;
}
