import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { fetchOrthoRaster, getMapUrl, ORTHO_SERVICES, orthoImage, orthoRgbForDetection, type OrthoService } from '../src/lib/orthophoto.js';
import { surroundBounds } from '../src/routes/ortho.js';

/** Antwort eines WMS: einfarbiges JPEG in der angefragten Größe */
async function jpeg(w: number, h: number, color: string): Promise<Response> {
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  const buf = await c.encode('jpeg', 90);
  return new Response(new Uint8Array(buf), { status: 200, headers: { 'content-type': 'image/jpeg' } });
}
function wms(color: (url: URL) => string, calls: string[] = []) {
  return (async (u: string) => {
    calls.push(u);
    const url = new URL(u);
    return jpeg(Number(url.searchParams.get('WIDTH')), Number(url.searchParams.get('HEIGHT')), color(url));
  }) as unknown as typeof fetch;
}
const BE = ORTHO_SERVICES.find((s) => s.id === 'de-be')!;
const B: [number, number, number, number] = [13.40, 52.51, 13.405, 52.513];
const tmpCfg = () => ({ filesDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ortho-')), offlineLayers: false }) as never;

describe('Luftbild abrufen', () => {
  it('GetMap in EPSG:3857 mit Ebene und Format', () => {
    const u = new URL(getMapUrl(BE, [1, 2, 3, 4], 256, 128));
    expect(u.origin + u.pathname).toBe('https://gdi.berlin.de/services/wms/truedop_2024');
    expect(u.searchParams.get('CRS')).toBe('EPSG:3857');
    expect(u.searchParams.get('LAYERS')).toBe('truedop_2024');
    expect(u.searchParams.get('BBOX')).toBe('1.00,2.00,3.00,4.00');
    expect(u.searchParams.get('WIDTH')).toBe('256');
  });

  it('setzt große Bilder aus Teilen ≤ 2048 px zusammen', async () => {
    const calls: string[] = [];
    const r = await fetchOrthoRaster(BE, B, 3000, 2100, wms(() => '#3a6', calls));
    expect(r).not.toBeNull();
    expect(calls).toHaveLength(4);
    expect(calls.every((c) => Number(new URL(c).searchParams.get('WIDTH')) <= 2048)).toBe(true);
    // ein Pixel der rechten unteren Ecke ist gefüllt
    const i = (2099 * 3000 + 2999) * 4;
    expect(r!.rgba[i + 1]).toBeGreaterThan(120);
  });

  it('fehlender Teil → kein Bild', async () => {
    const f = (async () => new Response('err', { status: 500 })) as unknown as typeof fetch;
    expect(await fetchOrthoRaster(BE, B, 300, 200, f)).toBeNull();
  });

  it('XYZ-Kacheln (basemap.at) auf das Mercator-Rechteck', async () => {
    const at = ORTHO_SERVICES.find((s) => s.id === 'at-basemap') as OrthoService;
    const calls: string[] = [];
    const f = (async (u: string) => (calls.push(u), jpeg(256, 256, '#585'))) as unknown as typeof fetch;
    const r = await fetchOrthoRaster(at, [16.37, 48.2, 16.374, 48.203], 600, 500, f);
    expect(r).not.toBeNull();
    expect(calls.length).toBeGreaterThan(1);
    expect(calls[0]).toMatch(/bmaporthofoto30cm\/normal\/google3857\/\d+\/\d+\/\d+\.jpeg$/);
  });

  it('legt das Bild einmal ab und nimmt es beim zweiten Mal aus der Ablage', async () => {
    const cfg = tmpCfg();
    const calls: string[] = [];
    const a = await orthoImage(cfg, B, { maxPx: 512, fetchFn: wms(() => '#3a6', calls) });
    expect(a?.service.id).toBe('de-be');
    expect(a?.url).toMatch(/^\/api\/files\/ortho\/[0-9a-f]+\.jpg$/);
    expect(Math.max(a!.width, a!.height)).toBe(512);
    const n = calls.length;
    const b = await orthoImage(cfg, B, { maxPx: 512, fetchFn: wms(() => '#3a6', calls) });
    expect(b).toEqual(a);
    expect(calls.length).toBe(n);
  });

  it('leeres Bild (außerhalb der Abdeckung) → nächster Kandidat', async () => {
    const cfg = tmpCfg();
    // Potsdam-Grenzlage: erst Brandenburg, dann Berlin; Brandenburg liefert weiß
    const b: [number, number, number, number] = [13.08, 52.41, 13.085, 52.413];
    const f = wms((u) => (u.hostname.includes('geobasis-bb') ? '#fff' : '#3a6'));
    const img = await orthoRgbForDetection(cfg, b, 0.5, f);
    expect(img?.service.id).toBe('de-be');
  });

  it('offline: nichts', async () => {
    expect(await orthoImage({ filesDir: '/nonexistent', offlineLayers: true } as never, B)).toBeNull();
  });

  it('Umgebung: je Seite + 4 × Breite', () => {
    expect(surroundBounds([0, 0, 1, 2])).toEqual([-4, -8, 5, 10]);
  });
});
