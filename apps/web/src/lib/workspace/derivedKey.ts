// Schlüssel abgeleiteter Varianten (EG aus dem Regelgeschoss, UG aus Tiefgarage und Nebenräumen): Präfix + Prüfsumme des
// Bauteilmodells. Ändert sich die Grundlage, ändert sich der Schlüssel – eine Bearbeitung darauf gilt dann als veraltet und die App
// bietet „Neu anwenden“ an (planEditor.outdated, PlanEditStatus.svelte; Nutzer 10.12.2026).

/** FNV-1a (32 bit) über das Modell, Zahlen auf Zentimeter gerundet (Rechenrauschen ändert den Schlüssel nicht) */
export function derivedKey(prefix: string, model: unknown): string {
  const s = JSON.stringify(model, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${prefix}:${(h >>> 0).toString(36)}`;
}
