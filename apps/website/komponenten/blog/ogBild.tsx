import fs from 'node:fs';
import path from 'node:path';
import { ImageResponse } from 'next/og';

/* Vorschaubild (OpenGraph/Twitter) je Sprache, 1200 × 630, in den Markenfarben. */
export function ogBild(zeile: string, unterzeile: string, bild?: string) {
  const symbol = fs.readFileSync(path.join(process.cwd(), 'public/brand/plotra_symbol.svg'));
  const src = `data:image/svg+xml;base64,${symbol.toString('base64')}`;
  // Titelbild des Artikels rechts unten, falls vorhanden (SVG aus public/)
  const titelbild = bild ? `data:image/svg+xml;base64,${fs.readFileSync(path.join(process.cwd(), 'public', bild)).toString('base64')}` : undefined;
  const lang = zeile.length > 70;
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '64px 72px', background: '#FFFFFF', color: '#16332D', backgroundImage: 'linear-gradient(#E4F0EB 1px, transparent 1px), linear-gradient(90deg, #E4F0EB 1px, transparent 1px)', backgroundSize: '40px 40px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <img src={src} width={39} height={56} alt="" />
          <span style={{ fontSize: 40, fontWeight: 600, letterSpacing: 4 }}>PLOTRA</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 40 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, width: titelbild ? 560 : 1040 }}>
            <span style={{ fontSize: titelbild ? (lang ? 40 : 48) : 72, fontWeight: 600, lineHeight: 1.15 }}>{zeile}</span>
            <span style={{ fontSize: 26, color: '#5C706A' }}>{unterzeile}</span>
          </div>
          {titelbild ? <img src={titelbild} width={480} height={270} alt="" style={{ border: '1px solid #DEE5E0', borderRadius: 12 }} /> : null}
        </div>
        <div style={{ display: 'flex', height: 8, width: 240, background: '#744DBE', borderRadius: 4 }} />
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
