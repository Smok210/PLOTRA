import type { MDXComponents } from 'mdx/types';
import type { ComponentPropsWithoutRef } from 'react';
import { Grafik, Kasten, Todo, Ueberschrift } from '@/komponenten/blog/Bausteine';
import { richteAus, spalten, Tabelle } from '@/komponenten/blog/zahlenspalten';

/*
 * Grundbausteine für alle MDX-Texte. Sprachabhängige Bausteine (Begriff, Artikel) setzt die Artikelseite beim Rendern.
 * H1 gibt es nur einmal pro Seite (Titel aus dem Frontmatter); „#“ im Text wird deshalb zu H2.
 */
const komponenten: MDXComponents = {
  h1: (p: ComponentPropsWithoutRef<'h2'>) => <Ueberschrift ebene={2}>{p.children}</Ueberschrift>,
  h2: (p: ComponentPropsWithoutRef<'h2'>) => <Ueberschrift ebene={2}>{p.children}</Ueberschrift>,
  h3: (p: ComponentPropsWithoutRef<'h3'>) => <Ueberschrift ebene={3}>{p.children}</Ueberschrift>,
  // `rechts`: rechtsbündige Spalten aus dem Baustein <Tabelle rechts="3,4"> (komponenten/blog/zahlenspalten.tsx)
  table: ({ rechts, children, ...p }: ComponentPropsWithoutRef<'table'> & { rechts?: string }) => (
    <div className="tabelle" tabIndex={0}><table {...p}>{richteAus(children, spalten(rechts))}</table></div>
  ),
  img: (p: ComponentPropsWithoutRef<'img'>) => <img loading="lazy" {...p} alt={p.alt ?? ''} />,
  Grafik,
  Kasten,
  Tabelle,
  Todo,
};

export function useMDXComponents(eigene: MDXComponents = {}): MDXComponents {
  return { ...komponenten, ...eigene };
}
