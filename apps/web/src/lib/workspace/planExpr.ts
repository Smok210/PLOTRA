// Maßeingabe im Grundriss-Editor (Dok. 57 E1): Zahl oder einfacher Rechenausdruck, z. B. „3,5+0,24“, „2*1,2“, „(4,2-0,24)/2“.
// Dezimalkomma oder -punkt, + − * / und Klammern, optional die Einheit „cm“ bzw. „mm“ am Ende (Längen in m). Kein eval.

/** Ausdruck auswerten; null bei ungültiger Eingabe */
export function evalExpr(input: string, opts: { length?: boolean } = {}): number | null {
  let s = input.trim().toLowerCase().replace(/\s+/g, '').replace(/−/g, '-').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/°$/, '');
  let factor = 1;
  if (opts.length) {
    if (s.endsWith('mm')) { factor = 0.001; s = s.slice(0, -2); }
    else if (s.endsWith('cm')) { factor = 0.01; s = s.slice(0, -2); }
    else if (s.endsWith('m')) s = s.slice(0, -1);
  }
  if (!s || /[^0-9.,+\-*/()]/.test(s)) return null;
  let i = 0;
  const peek = () => s[i];
  const num = (): number | null => {
    const m = /^\d*(?:[.,]\d*)?/.exec(s.slice(i));
    const txt = m?.[0] ?? '';
    if (!txt || txt === '.' || txt === ',') return null;
    i += txt.length;
    const v = Number(txt.replace(',', '.'));
    return Number.isFinite(v) ? v : null;
  };
  const factorP = (): number | null => {
    if (peek() === '-') { i++; const v = factorP(); return v === null ? null : -v; }
    if (peek() === '+') { i++; return factorP(); }
    if (peek() === '(') {
      i++;
      const v = expr();
      if (v === null || peek() !== ')') return null;
      i++;
      return v;
    }
    return num();
  };
  const term = (): number | null => {
    let v = factorP();
    while (v !== null && (peek() === '*' || peek() === '/')) {
      const o = s[i++];
      const w = factorP();
      if (w === null) return null;
      if (o === '/' && w === 0) return null;
      v = o === '*' ? v * w : v / w;
    }
    return v;
  };
  function expr(): number | null {
    let v = term();
    while (v !== null && (peek() === '+' || peek() === '-')) {
      const o = s[i++];
      const w = term();
      if (w === null) return null;
      v = o === '+' ? v + w : v - w;
    }
    return v;
  }
  const v = expr();
  if (v === null || i !== s.length || !Number.isFinite(v)) return null;
  return v * factor;
}
