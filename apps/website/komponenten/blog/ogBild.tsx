import fs from 'node:fs';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import { MARKE } from '../marke.gen';

/* Vorschaubild (OpenGraph/Twitter) je Sprache, 1200 × 630, wie der Einstieg der Startseite: Graphit, helle Schrift, Signal-Strich. */
const ZEICHEN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 140" width="100" height="140"><path d="M12 12L88 12L88 74L48 74L48 128L12 128Z" fill="none" stroke="${MARKE.nightInk100}" stroke-width="16"/><circle cx="12" cy="128" r="15" fill="${MARKE.sunrise100}"/></svg>`;

export function ogBild(zeile: string, unterzeile: string, bild?: string) {
  const src = `data:image/svg+xml;base64,${Buffer.from(ZEICHEN).toString('base64')}`;
  // Titelbild des Artikels rechts unten, falls vorhanden (SVG aus public/)
  const titelbild = bild ? `data:image/svg+xml;base64,${fs.readFileSync(path.join(process.cwd(), 'public', bild)).toString('base64')}` : undefined;
  const lang = zeile.length > 70;
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '64px 72px', background: MARKE.night, color: MARKE.nightInk100, backgroundImage: 'radial-gradient(circle at 100% 110%, rgba(255,122,69,0.38), rgba(196,80,42,0.12) 32%, transparent 58%)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <img src={src} width={39} height={56} alt="" />
          <span style={{ fontSize: 40, fontWeight: 600, letterSpacing: 2 }}>PLOTRA</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 40 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, width: titelbild ? 560 : 1040 }}>
            <span style={{ fontSize: titelbild ? (lang ? 40 : 48) : 72, fontWeight: 500, lineHeight: 1.08, letterSpacing: -1.5 }}>{zeile}</span>
            <span style={{ fontSize: 26, color: '#9AA6A3' }}>{unterzeile}</span>
          </div>
          {titelbild ? <img src={titelbild} width={480} height={270} alt="" style={{ borderRadius: 10 }} /> : null}
        </div>
        <div style={{ display: 'flex', height: 8, width: 240, background: MARKE.sunrise100, borderRadius: 4 }} />
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
