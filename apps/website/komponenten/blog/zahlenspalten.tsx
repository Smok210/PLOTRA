/*
 * Rechtsbündige Spalten in Tabellen (Nutzer 27.11.2026): `<Tabelle rechts="3,4">` um eine Markdown-Tabelle richtet die
 * genannten Spalten (ab 1 gezählt) rechts aus. Die Markdown-Markierung „---:“ wirkt weiter, geht aber verloren, wenn das
 * Redaktionssystem (keystatic.config.tsx) den Text speichert – die Angabe am Baustein bleibt erhalten.
 */
import { Children, cloneElement, isValidElement, type CSSProperties, type ReactElement, type ReactNode } from 'react';

type El = ReactElement<{ children?: ReactNode; style?: CSSProperties; rechts?: string }>;
const kinder = (n: ReactNode): El[] => Children.toArray(n).filter((c): c is El => isValidElement(c));

/** „3, 4“ → Spaltenindizes ab 0 */
export const spalten = (rechts: string | undefined): Set<number> =>
  new Set((rechts ?? '').split(/[,;\s]+/).map((x) => Number.parseInt(x, 10) - 1).filter((i) => Number.isInteger(i) && i >= 0));

/** thead/tbody → tr → th/td: die genannten Spalten rechtsbündig (ausdrückliche Ausrichtung der Zelle bleibt) */
export function richteAus(children: ReactNode, rechts: Set<number>): ReactNode {
  if (!rechts.size) return children;
  const zelle = (c: El, i: number) => (rechts.has(i) && !c.props.style?.textAlign ? cloneElement(c, { style: { ...c.props.style, textAlign: 'right' } }) : c);
  return kinder(children).map((teil, ti) =>
    cloneElement(teil, {
      key: ti,
      children: kinder(teil.props.children).map((tr, ri) => cloneElement(tr, { key: ri, children: kinder(tr.props.children).map((c, ci) => cloneElement(zelle(c, ci), { key: ci })) })),
    }),
  );
}

/** Baustein um eine Tabelle: gibt die Ausrichtung an die Tabelle darin weiter */
export function Tabelle({ rechts, children }: { rechts?: string; children?: ReactNode }) {
  // nur die Tabelle (Komponente `table` aus mdx-components) bekommt die Angabe, kein HTML-Element
  return <>{kinder(children).map((c, i) => (typeof c.type === 'string' ? c : cloneElement(c, { key: i, rechts })))}</>;
}
