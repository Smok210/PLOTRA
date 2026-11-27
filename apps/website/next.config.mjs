import createMDX from '@next/mdx';

/* Blogartikel und Glossar liegen als MDX in inhalt/. Plugins als Namen, damit Turbopack sie laden kann. */
const withMDX = createMDX({
  options: {
    remarkPlugins: ['remark-gfm', 'remark-frontmatter'],
  },
});

/*
 * Redaktionssystem (keystatic.config.tsx): mit PLOTRA_CMS=1 (npm run cms) zählen die Routen *.cms.tsx/*.cms.ts als Seiten und
 * die Ausgabe ist ein normaler Server; sonst sind sie unsichtbar und der Build bleibt ein reiner statischer Export.
 */
const CMS = process.env.PLOTRA_CMS === '1';

/** Statische Ausgabe nach ./out: reine HTML-, CSS- und JS-Dateien, überall zu hosten. */
const nextConfig = {
  ...(CMS ? {} : { output: 'export' }),
  // eigener Arbeitsordner, damit die Routentypen des Redaktionssystems den Export-Build nicht stören
  distDir: CMS ? '.next-cms' : '.next',
  pageExtensions: ['tsx', 'ts', 'jsx', 'js', ...(CMS ? ['cms.tsx', 'cms.ts'] : [])],
  trailingSlash: !CMS, // Keystatic verträgt keine Schrägstriche am Ende seiner Adressen
  images: { unoptimized: true },
  // zwei Wurzel-Layouts (Deutsch, Englisch) → eine gemeinsame 404-Seite
  experimental: { globalNotFound: true },
};
export default withMDX(nextConfig);
