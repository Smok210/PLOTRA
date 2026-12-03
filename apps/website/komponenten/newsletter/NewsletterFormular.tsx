'use client';
/*
 * Newsletter-Anmeldung der Website (Double-Opt-in über die App-API, inhalt/seiten.ts NEWSLETTER_API). Ein unsichtbares
 * Fangfeld hält einfache Bots ab; die API begrenzt Anmeldungen je IP und verschickt eine Bestätigungsmail. Die Antwort ist
 * immer gleich, damit niemand herausfindet, ob eine Adresse schon eingetragen ist.
 */
import { useState, type FormEvent } from 'react';
import { NEWSLETTER_API } from '@/inhalt/seiten';
import s from './Newsletter.module.css';

type Sprache = 'de' | 'en';

const TEXTE = {
  de: {
    titel: 'Newsletter',
    text: 'Neue Funktionen von PLOTRA und Fachartikel zu Machbarkeitsstudien und Baurecht – höchstens etwa einmal im Monat.',
    feld: 'E-Mail-Adresse',
    knopf: 'Anmelden',
    sendet: 'Wird gesendet …',
    danke: 'Fast geschafft: Bitte bestätigen Sie die Anmeldung über den Link in der E-Mail, die wir Ihnen gerade geschickt haben.',
    fehler: 'Das hat nicht geklappt. Bitte versuchen Sie es später noch einmal.',
    zuViele: 'Zu viele Anmeldungen in kurzer Zeit. Bitte versuchen Sie es später noch einmal.',
    hinweis: 'Sie erhalten eine E-Mail zur Bestätigung. Abmelden geht jederzeit über den Link in jeder Ausgabe. Mehr dazu in der',
    datenschutz: 'Datenschutzerklärung',
  },
  en: {
    titel: 'Newsletter',
    text: 'New PLOTRA features and articles on feasibility studies and building regulations – at most about once a month.',
    feld: 'Email address',
    knopf: 'Subscribe',
    sendet: 'Sending …',
    danke: 'Almost done: please confirm your subscription with the link in the email we just sent you.',
    fehler: 'That did not work. Please try again later.',
    zuViele: 'Too many sign-ups in a short time. Please try again later.',
    hinweis: 'You will receive a confirmation email. You can unsubscribe at any time using the link in every issue. More in our',
    datenschutz: 'privacy policy (German)',
  },
} as const;

export function NewsletterFormular({ lang, ueberschrift = 'h2' }: { lang: Sprache; ueberschrift?: 'h2' | 'h3' }) {
  const t = TEXTE[lang];
  const [email, setEmail] = useState('');
  const [firma, setFirma] = useState('');
  const [zustand, setZustand] = useState<'bereit' | 'sendet' | 'fertig' | 'fehler' | 'zuViele'>('bereit');
  const Titel = ueberschrift;

  async function absenden(e: FormEvent) {
    e.preventDefault();
    setZustand('sendet');
    try {
      const r = await fetch(`${NEWSLETTER_API}/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), lang, ...(firma ? { firma } : {}) }),
      });
      setZustand(r.ok ? 'fertig' : r.status === 429 ? 'zuViele' : 'fehler');
    } catch {
      setZustand('fehler');
    }
  }

  return (
    <section className={s.kasten} aria-labelledby={`newsletter-${lang}`}>
      <Titel className={s.titel} id={`newsletter-${lang}`}>
        {t.titel}
      </Titel>
      <p className={s.text}>{t.text}</p>
      {zustand === 'fertig' ? (
        <p className={s.meldung} role="status">
          {t.danke}
        </p>
      ) : (
        <form onSubmit={absenden} noValidate={false}>
          <div className={s.zeile}>
            <input
              className={s.feld}
              type="email"
              name="email"
              required
              autoComplete="email"
              aria-label={t.feld}
              placeholder={t.feld}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {/* Fangfeld für Bots: für Menschen unsichtbar und nicht per Tab erreichbar */}
            <label className={s.fang} aria-hidden="true">
              Firma
              <input type="text" name="firma" tabIndex={-1} autoComplete="off" value={firma} onChange={(e) => setFirma(e.target.value)} />
            </label>
            <button className={s.knopf} type="submit" disabled={zustand === 'sendet'}>
              {zustand === 'sendet' ? t.sendet : t.knopf}
            </button>
          </div>
        </form>
      )}
      {zustand === 'fehler' || zustand === 'zuViele' ? (
        <p className={s.fehler} role="alert">
          {zustand === 'zuViele' ? t.zuViele : t.fehler}
        </p>
      ) : null}
      <p className={s.klein}>
        {t.hinweis} <a href="/datenschutz/#newsletter">{t.datenschutz}</a>.
      </p>
    </section>
  );
}
