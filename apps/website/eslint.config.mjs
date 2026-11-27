import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

const config = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    rules: {
      // statischer Export ohne Bildoptimierung: <img> ist hier gewollt
      '@next/next/no-img-element': 'off',
      // die Website verlinkt bewusst mit <a> (statische Seiten, zwei Wurzel-Layouts mit vollem Seitenwechsel)
      '@next/next/no-html-link-for-pages': 'off',
    },
  },
  { ignores: ['.next/**', '.next-cms/**', 'out/**', 'node_modules/**', 'next-env.d.ts'] },
];
export default config;
