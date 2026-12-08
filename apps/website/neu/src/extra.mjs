// Blog-Daten; Tarife sind entfernt (8.12.), es gibt nur die Warteliste.

export const extra = {
  de: {
    nav: { pricing: 'Preise', blog: 'Blog' },
    // Tarife entfernt (Nutzer 8.12.): nur der Pfad bleibt für die Weiterleitung auf die Warteliste
    pricing: { slug: 'preise' },
    blog: {
      slug: 'blog',
      title: 'Blog – PLOTRA',
      desc: 'Baurecht, Machbarkeit und parametrisches Entwerfen: Notizen aus der Arbeit an PLOTRA.',
      crumb: 'Blog',
      h: ['Notizen zu Baurecht,', 'Dichte und Entwurf.'],
      lead: 'Was wir beim Bauen von PLOTRA lernen, und was Ihnen bei der nächsten Machbarkeitsstudie hilft.',
      read: 'Lesen', min: 'Min. Lesezeit', back: 'Alle Beiträge', more: 'Weitere Beiträge',
      posts: [], // Artikel liegen als MDX in inhalt/blog (Keystatic)
    },
  },
  en: {
    nav: { pricing: 'Pricing', blog: 'Blog' },
    // Tarife entfernt (Nutzer 8.12.): nur der Pfad bleibt für die Weiterleitung auf die Warteliste
    pricing: { slug: 'pricing' },
    blog: {
      slug: 'blog',
      title: 'Blog – PLOTRA',
      desc: 'Building law, feasibility and parametric design: notes from working on PLOTRA.',
      crumb: 'Blog',
      h: ['Notes on building law,', 'density and design.'],
      lead: 'What we learn while building PLOTRA, and what helps with your next feasibility study.',
      read: 'Read', min: 'min read', back: 'All posts', more: 'More posts',
      posts: [], // Artikel liegen als MDX in inhalt/blog (Keystatic)
    },
  },
};
