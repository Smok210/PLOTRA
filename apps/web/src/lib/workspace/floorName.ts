// Kurzname eines Geschosses im Schritt „Grundrisse“: EG, 1. OG … und Untergeschosse als negative Nummern (−1 = UG, −2 = 2. UG).
import { t } from '../i18n/index.svelte';

export const floorName = (f: number): string => (f < 0 ? (f === -1 ? t('Bsmt.') : t('{n}. bsmt.', { n: -f })) : f === 0 ? t('GF') : t('{n}. fl.', { n: f }));
