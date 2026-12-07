// Preise und Blog. Entwurfstexte: Leistungsumfang der Tarife und Artikel bitte fachlich prüfen.
// Gesichert sind nur: Free = 1 Projekt, 50 Credits im Monat; Pro = 79 € im Monat.

export const extra = {
  de: {
    nav: { pricing: 'Preise', blog: 'Blog' },
    pricing: {
      slug: 'preise',
      title: 'Preise – PLOTRA',
      desc: 'PLOTRA kostenlos testen: ein Projekt und 50 Credits im Monat. Pro für 79 € im Monat.',
      crumb: 'Preise',
      h: ['Kostenlos anfangen.', 'Bezahlen, wenn es trägt.'],
      lead: 'Ein Projekt und 50 Credits im Monat sind frei. Wer regelmäßig Grundstücke prüft, nimmt Pro.',
      per: 'pro Monat', once: 'dauerhaft',
      plans: [
        { name: 'Free', price: '0 €', per: 'once', text: 'Zum Ausprobieren am eigenen Grundstück.', cta: 'Kostenlos starten', items: ['1 Projekt', '50 Credits im Monat', 'Grundstück, Standort und Baukörper', 'KI-Assistent', 'Export als PDF und PNG'] },
        { name: 'Pro', price: '79 €', per: 'per', text: 'Für alle, die laufend Grundstücke beurteilen.', cta: 'Pro starten', hot: 'Empfohlen', items: ['Unbegrenzt viele Projekte', 'Mehr Credits im Monat', 'Grundrisse und Möblierung', 'Alle Exportformate: DXF, IFC, 3DM, XLSX …', 'Eigene Pläne und Modelle laden'] },
        { name: 'Team', price: 'Auf Anfrage', per: '', text: 'Für Büros, Wohnungsunternehmen und Kommunen.', cta: 'Kontakt aufnehmen', mail: true, items: ['Alles aus Pro', 'Mehrere Arbeitsplätze', 'Gemeinsame Projekte', 'Rechnung statt Kreditkarte', 'Persönliche Einführung'] },
      ],
      creditsH: 'Was sind Credits?',
      creditsP: 'Rechenintensive Schritte wie das Berechnen von Grundrissen verbrauchen Credits. Ansehen, Vergleichen und Exportieren vorhandener Ergebnisse kostet nichts.',
      credits: [['Grundstück laden', '0'], ['Varianten anlegen', '0'], ['Grundrisse berechnen', 'Credits'], ['Exportieren', '0']],
      faq: [0, 5, 1],
    },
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
    pricing: {
      slug: 'pricing',
      title: 'Pricing – PLOTRA',
      desc: 'Try PLOTRA for free: one project and 50 credits a month. Pro for €79 a month.',
      crumb: 'Pricing',
      h: ['Start for free.', 'Pay when it holds up.'],
      lead: 'One project and 50 credits a month are free. If you assess plots regularly, take Pro.',
      per: 'per month', once: 'forever',
      plans: [
        { name: 'Free', price: '€0', per: 'once', text: 'To try it on your own plot.', cta: 'Start for free', items: ['1 project', '50 credits a month', 'Plot, location and massing', 'AI assistant', 'Export as PDF and PNG'] },
        { name: 'Pro', price: '€79', per: 'per', text: 'For everyone who assesses plots all the time.', cta: 'Start Pro', hot: 'Recommended', items: ['Unlimited projects', 'More credits a month', 'Floor plans and furnishing', 'All export formats: DXF, IFC, 3DM, XLSX …', 'Load your own drawings and models'] },
        { name: 'Team', price: 'On request', per: '', text: 'For firms, housing companies and municipalities.', cta: 'Get in touch', mail: true, items: ['Everything in Pro', 'Several seats', 'Shared projects', 'Invoice instead of credit card', 'Personal onboarding'] },
      ],
      creditsH: 'What are credits?',
      creditsP: 'Compute-heavy steps such as calculating floor plans use credits. Viewing, comparing and exporting existing results is free.',
      credits: [['Load a plot', '0'], ['Create options', '0'], ['Calculate floor plans', 'credits'], ['Export', '0']],
      faq: [0, 5, 1],
    },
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
