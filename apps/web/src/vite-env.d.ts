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
