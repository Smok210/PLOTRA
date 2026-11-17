import createMDX from '@next/mdx';

/* Blogartikel und Glossar liegen als MDX in inhalt/. Plugins als Namen, damit Turbopack sie laden kann. */
const withMDX = createMDX({
  options: {
    remarkPlugins: ['remark-gfm', 'remark-frontmatter'],
  },
});

/** Statische Ausgabe nach ./out: reine HTML-, CSS- und JS-Dateien, überall zu hosten. */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  // zwei Wurzel-Layouts (Deutsch, Englisch) → eine gemeinsame 404-Seite
  experimental: { globalNotFound: true },
};
export default withMDX(nextConfig);
