// Erzeugt assets/js/parking-engine.js aus dem Rechenkern der App (packages/engine/src/parking.ts).
// Aufruf: node neu/tools/parking-engine.mjs  – nach jeder Änderung an parking.ts neu erzeugen.
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const src = new URL('../../../../packages/engine/src/parking.ts', import.meta.url);
const out = new URL('../assets/js/parking-engine.js', import.meta.url);
let js = stripTypeScriptTypes(readFileSync(src, 'utf8'), { mode: 'strip' });
const names = [...js.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]);
js = js.replace(/^export (const|function) /gm, '$1 ').replace(/^export \{[^}]*\};?$/gm, '');
writeFileSync(out, `/* Erzeugt aus packages/engine/src/parking.ts (neu/tools/parking-engine.mjs) – nicht von Hand ändern. */\nwindow.PlotraParking = (() => {\n${js}\nreturn { ${names.join(', ')} };\n})();\n`);
console.log('parking-engine.js:', names.join(', '));
