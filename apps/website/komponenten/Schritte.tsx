import { Ic } from './Ic';
import { produkt } from '@/inhalt/seiten';
import type { Sprache } from '@/inhalt/sprache';

/**
 * Schlanker Link am Ende einer Unterseite auf die nächste Seite. Die Schritte selbst stehen nur im Kopf der Website.
 * Nach Export geht es zu den Preisen. `ziel` überschreibt das Ziel (Lösungsseiten).
 */
export function Weiter({ hier, ziel, lang = 'de' }: { hier?: string; ziel?: { name: string; href: string }; lang?: Sprache }) {
  const liste = produkt(lang), en = lang === 'en';
  const i = liste.findIndex((p) => p.zeichen === hier);
  const naechster = ziel ?? liste[i + 1] ?? (en ? { name: 'Pricing', href: '/en/pricing/' } : { name: 'Preise', href: '/preise/' });
  return (
    <nav className="s-wt" aria-label={en ? 'Next page' : 'Nächste Seite'}>
      <div className="s-wt-innen">
        <a className="s-wt-weiter" href={naechster.href}>{en ? 'Continue with' : 'Weiter mit'} {naechster.name}<Ic n="pfeil" /></a>
      </div>
    </nav>
  );
}
