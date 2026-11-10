import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

export default {
  preprocess: vitePreprocess(),
  vitePlugin: {
    // Runes-Modus nur für eigene Komponenten (Bibliotheken wie svelte-query nutzen noch Legacy-Syntax)
    dynamicCompileOptions({ filename }) {
      if (!filename.includes('node_modules')) return { runes: true };
    }
  }
};
