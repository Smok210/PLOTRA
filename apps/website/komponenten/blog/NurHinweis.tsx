'use client';

import { useSearchParams } from 'next/navigation';
import { TEXTE } from '@/inhalt/texte';

/**
 * Hinweis auf der Blog-Übersicht, wenn der Sprachumschalter von einer Seite ohne Gegenstück hierher geführt hat
 * (?nur=de&typ=artikel&von=/de/blog/…). Nur Pfade der eigenen Website werden verlinkt.
 */
export function NurHinweis({ lang }: { lang: 'de' | 'en' }) {
  const p = useSearchParams();
  const nur = p.get('nur');
  if (!nur || nur === lang) return null;
  const t = TEXTE[lang].nurAndere;
  const von = p.get('von') ?? '';
  const sicher = /^\/[a-z0-9/_-]*$/i.test(von) && !von.startsWith('//');
  return (
    <p className="hinweis nurhinweis" role="status">
      <span>{p.get('typ') === 'seite' ? t.seite : t.artikel}</span>
      {sicher ? <a href={von} hrefLang={nur}>{t.zurueck}</a> : null}
    </p>
  );
}
