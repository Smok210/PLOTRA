import './styles/global.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { initLocale } from './lib/i18n/index.svelte';

await initLocale();
const app = mount(App, { target: document.getElementById('app')! });

export default app;
