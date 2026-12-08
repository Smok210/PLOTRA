// Schrift selbst ausliefern (keine Verbindung zu Google Fonts, CSP font-src 'self'). Seit 01.12.2026 (Marke „Farbfeld“, wie
// die Website): Funnel Sans für Bedienung, Text und Werte (Tabellenziffern), Funnel Display für Überschriften. Geist bleibt
// geladen: Rückfall und Beschriftung der Planzeichnungen (SVG mit font-family="Geist Variable …").
import '@fontsource-variable/funnel-sans/index.css';
import '@fontsource-variable/funnel-display/index.css';
import '@fontsource-variable/geist/index.css';
import './styles/global.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { initLocale } from './lib/i18n/index.svelte';
import { theme } from './lib/stores/theme.svelte';

// Farbmodus vor dem ersten Rendern setzen (hell, dunkel oder System)
theme.apply();
await initLocale();
const app = mount(App, { target: document.getElementById('app')! });

export default app;
