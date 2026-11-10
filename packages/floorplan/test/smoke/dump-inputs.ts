// Schreibt die Golden-Eingaben G1–G6 × SN/BY als JSON (für den Node-Smoke-Test gegen dist/, scripts/smoke-node.mjs).
// Aufruf: npx tsx test/smoke/dump-inputs.ts
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { goldenMatrix, hashKey } from '../golden/fixtures';

const out: Record<string, unknown> = {};
for (const c of goldenMatrix()) out[hashKey(c)] = c.input;
writeFileSync(fileURLToPath(new URL('./golden-inputs.json', import.meta.url)), JSON.stringify(out) + '\n');
console.log(`${Object.keys(out).length} Eingaben geschrieben`);
