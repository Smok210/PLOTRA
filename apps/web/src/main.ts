// Schriften selbst ausliefern (keine Verbindung zu Google Fonts, CSP font-src 'self'): Geist und Geist Mono als variable Schriften
import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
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
