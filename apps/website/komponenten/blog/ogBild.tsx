import fs from 'node:fs';
import path from 'node:path';
import { ImageResponse } from 'next/og';

/* Vorschaubild (OpenGraph/Twitter) je Sprache, 1200 × 630, in den Markenfarben. */
export function ogBild(zeile: string, unterzeile: string) {
  const symbol = fs.readFileSync(path.join(process.cwd(), 'public/brand/plotra_symbol.svg'));
  const src = `data:image/svg+xml;base64,${symbol.toString('base64')}`;
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 80, background: '#FFFFFF', color: '#16332F', backgroundImage: 'linear-gradient(#E4F0EC 1px, transparent 1px), linear-gradient(90deg, #E4F0EC 1px, transparent 1px)', backgroundSize: '40px 40px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <img src={src} width={44} height={64} alt="" />
          <span style={{ fontSize: 44, fontWeight: 600, letterSpacing: 4 }}>PLOTRA</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <span style={{ fontSize: 72, fontWeight: 600, lineHeight: 1.1 }}>{zeile}</span>
          <span style={{ fontSize: 34, color: '#5C706C' }}>{unterzeile}</span>
        </div>
        <div style={{ display: 'flex', height: 8, width: 240, background: '#5B4BA3', borderRadius: 4 }} />
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
