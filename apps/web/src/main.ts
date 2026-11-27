// Schrift selbst ausliefern (keine Verbindung zu Google Fonts, CSP font-src 'self'): Geist als variable Schrift (Werte seit
// 27.11.2026 ebenfalls in Geist, Tabellenziffern – Geist Mono wird nicht mehr geladen)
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
