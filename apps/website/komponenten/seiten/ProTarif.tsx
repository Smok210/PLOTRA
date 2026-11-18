'use client';

import { useState } from 'react';

/*
 * Credit-Stufen des Tarifs Pro wie auf der Tarifseite der App (plotra/apps/web/src/pages/Plans.svelte, Rückfallwerte):
 * 500 Credits 25 €, 1.000 Credits 45 €, 2.500 Credits 99 € im Monat. Die Auswahl ändert Preis und Credit-Zeile.
 */
const STUFEN = [
  { credits: 500, preis: 25 },
  { credits: 1000, preis: 45 },
  { credits: 2500, preis: 99 },
];
const zahl = (n: number) => n.toLocaleString('de-DE');

export function ProTarif() {
  const [wahl, setWahl] = useState(0);
  const s = STUFEN[wahl];
  return (
    <>
      <fieldset className="s-tf-stufen">
        <legend>Credits im Monat</legend>
        {STUFEN.map((x, i) => (
          <label key={x.credits} data-an={i === wahl ? '' : undefined}>
            <input type="radio" name="pro-credits" value={x.credits} checked={i === wahl} onChange={() => setWahl(i)} />
            {zahl(x.credits)}
          </label>
        ))}
      </fieldset>
      <p className="s-tf-preis" aria-live="polite">{s.preis} €<small>pro Monat, {zahl(s.credits)} Credits</small></p>
    </>
  );
}
