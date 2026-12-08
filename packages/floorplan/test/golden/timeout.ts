/**
 * Zeitlimit je Golden-Test: einzeln laufen sie in 1–5 min, im Gesamtlauf unter hoher Rechnerlast (neben Eck-Matrix/Benchmark,
 * load 40–65) brauchten einzelne bis 18 min und schlugen nur durch Zeitüberschreitung fehl (Prüfbefund 15.11.2026).
 */
export const GOLDEN_TIMEOUT_MS = 1_800_000;
