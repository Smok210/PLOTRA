// ESLint flat config (module-contracts §2.5). Schichtregeln werden zusätzlich von scripts/check-layers.mjs geprüft.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

// Hinweis: ESLint überschreibt Regeloptionen pro Datei (letzte passende Konfiguration gewinnt). Deshalb wird je
// Schicht EINE vollständige Musterliste gebaut (Schichtverbote + clipper2 + three) statt mehrerer Teilobjekte.
const CLIPPER = ['clipper2-ts', 'clipper2-js'];
const THREE = ['three', 'three/*', '@react-three/*'];
const MODULES = ['model', 'core', 'geom', 'site', 'graph', 'rules', 'gen/floor', 'gen/unit', 'gen/massing', 'gen/assemble', 'gen/detail', 'score', 'worker', 'export', 'ui'];
/** RFC 026: ui darf aus gen nur die Massenstudie (gen/massing) importieren. */
const GEN_EXCEPT_MASSING = ['@/gen/floor*', '@/gen/unit*', '@/gen/assemble*', '@/gen/detail*', '@/gen/pipeline*', '@/gen/strategy*', '@/gen/reference*'];

/** Deep-Imports in fremde Module (nur Barrel erlaubt). */
const deepImportsExcept = (own) => MODULES.filter((m) => m !== own).map((m) => `@/${m}/*`);

const layer = (from, forbidden, { clipper = false, three = false } = {}) => ({
  files: [`src/${from}/**/*.{ts,tsx}`],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          { group: [...forbidden, ...deepImportsExcept(from)], message: 'Schichtverletzung (module-contracts §0.2): nur niedrigere Schichten und nur über deren Barrel importieren.' },
          ...(clipper ? [] : [{ group: CLIPPER, message: 'clipper2 nur in src/geom/clip.ts importieren.' }]),
          ...(three ? [] : [{ group: THREE, message: 'three/@react-three nur in src/ui/view3d/ importieren.' }]),
        ],
      },
    ],
  },
});

export default [
  { ignores: ['dist/**', 'out/**', 'coverage/**', 'node_modules/**', 'src/data/**', 'src/model/index.ts'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[object.name='Math'][property.name='random']", message: 'Math.random ist verboten – core/rng benutzen.' },
      ],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // with noUncheckedIndexedAccess, `x[i]!` after a bounds check is the idiomatic form (an `as T` cast is no safer)
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    files: ['src/ui/**/*.{ts,tsx}', 'src/main.tsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'warn' },
  },
  { files: ['scripts/**/*.mjs', 'eslint.config.js', '*.config.ts'], languageOptions: { globals: { ...globals.node } } },

  layer('model', ['@/core*', '@/geom*', '@/rules*', '@/graph*', '@/gen*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('core', ['@/geom*', '@/rules*', '@/graph*', '@/gen*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('geom', ['@/site*', '@/rules*', '@/graph*', '@/gen*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('site', ['@/rules*', '@/graph*', '@/gen*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('gen/massing', ['@/gen/floor*', '@/gen/unit*', '@/gen/assemble*', '@/gen/detail*', '@/gen/pipeline*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('graph', ['@/rules*', '@/gen*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('rules', ['@/gen*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('gen/floor', ['@/gen/unit*', '@/gen/assemble*', '@/gen/detail*', '@/gen/pipeline*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('gen/unit', ['@/gen/floor*', '@/gen/assemble*', '@/gen/detail*', '@/gen/pipeline*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('gen/assemble', ['@/gen/floor*', '@/gen/pipeline*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('gen/detail', ['@/gen/floor*', '@/gen/pipeline*', '@/score*', '@/worker*', '@/export*', '@/ui*']),
  layer('score', ['@/rules*', '@/gen*', '@/worker*', '@/export*', '@/ui*']),
  layer('export', ['@/gen*', '@/rules*', '@/graph*', '@/score*', '@/worker*', '@/ui*']),
  layer('worker', ['@/ui*']),
  layer('ui', [...GEN_EXCEPT_MASSING, '@/rules*', '@/graph*', '@/score*', '@/geom*'], { three: false }),
  layer('ui/view3d', [...GEN_EXCEPT_MASSING, '@/rules*', '@/graph*', '@/score*', '@/geom*'], { three: true }),
  {
    files: ['src/geom/clip.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['@/rules*', '@/graph*', '@/gen*', '@/score*', '@/worker*', '@/export*', '@/ui*', ...deepImportsExcept('geom')], message: 'Schichtverletzung (module-contracts §0.2).' }] },
      ],
    },
  },
  {
    files: ['test/fixtures/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@/gen*', '@/score*', '@/worker*', '@/export*', '@/ui*'], message: 'Builder dürfen nicht von Generatorcode abhängen (module-contracts §0.4).' }] }],
    },
  },
];
