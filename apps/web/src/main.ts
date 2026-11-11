// Schriften selbst ausliefern (keine Verbindung zu Google Fonts): DM Sans mit Gewichts- und optischer Größenachse, DM Mono 400/500
import '@fontsource-variable/dm-sans/opsz.css';
import '@fontsource-variable/dm-sans/opsz-italic.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import './styles/global.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { initLocale } from './lib/i18n/index.svelte';

await initLocale();
const app = mount(App, { target: document.getElementById('app')! });

export default app;
