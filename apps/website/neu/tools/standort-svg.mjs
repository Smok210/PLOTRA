// Verkleinert die aus der App exportierten Standort-Überlagerungen (Erreichbarkeit, Wege; SVG mit eingesetzten Stilen)
// für den Ablauf: Standardwerte aus den Stilen, unsichtbare Klickflächen und Kommentare raus, Koordinaten auf 0,1 gerundet.
// Aufruf: node neu/tools/standort-svg.mjs <ordner mit reach.svg und wege.svg>  →  neu/assets/scene/std/{reach,wege}.svg
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const src = process.argv[2], out = new URL('../assets/scene/std/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const DEF = { 'fill-opacity': '1', 'stroke-opacity': '1', 'stroke-dasharray': 'none', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', opacity: '1', 'letter-spacing': 'normal', 'text-anchor': 'start', 'dominant-baseline': 'auto', 'paint-order': 'normal', display: 'inline', visibility: 'visible', 'fill-rule': 'nonzero', 'marker-end': 'none', 'marker-start': 'none', stroke: 'none' };
for (const n of ['reach', 'wege']) {
  let s = readFileSync(`${src}/${n}.svg`, 'utf8');
  s = s.replace(/<!---->/g, '').replace(/<circle[^>]*data-c="pin-dot-hit"[^>]*\/>/g, '');
  // Schrift der Website statt der App-Schrift (gleiche Type Scale wie im übrigen Ablauf)
  s = s.replace(/&quot;/g, "'").replace(/font-family:[^;"]*;?/g, '');
  s = s.replace(/<(\w+)([^>]*?)style="([^"]*)"/g, (m, tag, pre, st) => {
    if (tag === 'text' || tag === 'tspan') st += ';font-family:var(--font-sans)';
    const text = tag === 'text' || tag === 'tspan';
    const kv = st.split(';').map((x) => x.split(/:(.*)/s).map((v) => v.trim())).filter(([k, v]) => k && v !== undefined)
      .filter(([k, v]) => DEF[k] !== v).filter(([k]) => text || !/^font-|^letter-spacing|^text-anchor|^dominant-baseline/.test(k))
      .filter(([k, v]) => !(k === 'stroke-width' && !kv0(st)));
    return `<${tag}${pre}style="${kv.map(([k, v]) => `${k}:${v}`).join(';')}"`;
  });
  s = s.replace(/-?\d+\.\d{2,}/g, (v) => String(Math.round(+v * 10) / 10));
  writeFileSync(`${out}${n}.svg`, s);
  console.log(n, s.length);
}
function kv0(st) { const m = /stroke:([^;]*)/.exec(st); return m && m[1].trim() !== 'none'; }
