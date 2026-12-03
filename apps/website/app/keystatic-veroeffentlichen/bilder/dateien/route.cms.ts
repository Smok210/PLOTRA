/*
 * Bilder der Redaktion (nur mit PLOTRA_CMS=1): Dateien unter public/img/blog/ auflisten, hochladen und – wenn kein Artikel
 * und kein Glossar-Eintrag sie verwendet – löschen. Keystatic selbst speichert Bilder je Artikel in Unterordnern; die
 * Website nutzt flache Pfade (/img/blog/…), deshalb dieser eigene, kleine Weg. Hochgeladene Dateien gehen beim nächsten
 * Veröffentlichen mit (publish.sh sichert public/ in Git).
 */
import fs from 'node:fs';
import path from 'node:path';

const ORDNER = path.join(process.cwd(), 'public', 'img', 'blog');
const INHALT = path.join(process.cwd(), 'inhalt');
const ENDUNGEN = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp']);
const MAX = 5 * 1024 * 1024;

/** Alle Inhaltsdateien einmal lesen: Pfad → Text */
function inhalte(): { datei: string; text: string }[] {
  const out: { datei: string; text: string }[] = [];
  const lauf = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) lauf(p);
      else if (/\.(mdx|json)$/.test(e.name)) out.push({ datei: path.relative(process.cwd(), p), text: fs.readFileSync(p, 'utf8') });
    }
  };
  if (fs.existsSync(INHALT)) lauf(INHALT);
  return out;
}

function liste() {
  fs.mkdirSync(ORDNER, { recursive: true });
  const texte = inhalte();
  return fs
    .readdirSync(ORDNER)
    .filter((n) => ENDUNGEN.has(path.extname(n).toLowerCase()))
    .map((name) => {
      const st = fs.statSync(path.join(ORDNER, name));
      const pfad = `/img/blog/${name}`;
      const verwendet = texte.filter((t) => t.text.includes(pfad)).map((t) => t.datei.replace(/^inhalt\//, '').replace(/\.mdx$/, ''));
      return { name, pfad, bytes: st.size, zeit: st.mtime.toISOString(), verwendet };
    })
    .sort((a, b) => b.zeit.localeCompare(a.zeit));
}

/** Dateiname für das Web: klein, Umlaute umschreiben, sonst nur a–z, 0–9 und Bindestriche */
function sauber(name: string): string {
  const ext = path.extname(name).toLowerCase().replace('.jpeg', '.jpg');
  const basis = path
    .basename(name, path.extname(name))
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${basis || 'bild'}${ext}`;
}

/** SVG ohne Skripte, Ereignis-Attribute, javascript:-Links und eingebettete Fremdinhalte (sonst Einfallstor auf plotra.ai) */
function svgSicher(text: string): boolean {
  return !/<script|<foreignObject|\son[a-z]+\s*=|javascript:|<iframe|<embed|<object/i.test(text);
}

/** nur aus der Redaktionsseite derselben Adresse (Caddy schützt die Seite mit Passwort) */
function fremd(req: Request): boolean {
  const origin = req.headers.get('origin');
  return !!origin && new URL(origin).host !== req.headers.get('host');
}

export function GET() {
  return Response.json({ bilder: liste() }, { headers: { 'Cache-Control': 'no-store' } });
}

/** Breiteste Rastergrafik, die die Website braucht (Titelbild 16:9 bei 2× Pixeldichte) */
const MAX_BREITE = 2400;

/**
 * Rasterbilder (PNG, JPG, WebP) breiter als MAX_BREITE verkleinern und neu kodieren; behalten nur, wenn kleiner. sharp kommt mit
 * Next (optionale Abhängigkeit); fehlt es, bleibt das Original.
 */
async function verkleinern(inhalt: Buffer, endung: string): Promise<{ daten: Buffer; info: { vorher: number; nachher: number; breite: number } | null }> {
  if (endung === '.svg') return { daten: inhalt, info: null };
  try {
    const sharp = (await import('sharp')).default;
    const meta = await sharp(inhalt).metadata();
    if (!meta.width || meta.width <= MAX_BREITE) return { daten: inhalt, info: null };
    let bild = sharp(inhalt).rotate().resize({ width: MAX_BREITE, withoutEnlargement: true });
    bild = endung === '.png' ? bild.png({ compressionLevel: 9, palette: true, quality: 90 }) : endung === '.webp' ? bild.webp({ quality: 82 }) : bild.jpeg({ quality: 82, mozjpeg: true });
    const neu = await bild.toBuffer();
    if (neu.length >= inhalt.length) return { daten: inhalt, info: null };
    return { daten: neu, info: { vorher: inhalt.length, nachher: neu.length, breite: MAX_BREITE } };
  } catch {
    return { daten: inhalt, info: null };
  }
}

export async function POST(req: Request) {
  if (fremd(req)) return new Response('Forbidden', { status: 403 });
  const form = await req.formData().catch(() => null);
  const datei = form?.get('datei');
  if (!(datei instanceof File)) return Response.json({ fehler: 'Keine Datei.' }, { status: 400 });
  const name = sauber(datei.name);
  if (!ENDUNGEN.has(path.extname(name))) return Response.json({ fehler: 'Nur SVG, PNG, JPG oder WebP.' }, { status: 400 });
  if (datei.size > MAX) return Response.json({ fehler: `Datei ist größer als ${MAX / 1024 / 1024} MB.` }, { status: 400 });
  const inhalt = Buffer.from(await datei.arrayBuffer());
  if (name.endsWith('.svg') && !svgSicher(inhalt.toString('utf8'))) return Response.json({ fehler: 'Die SVG-Datei enthält Skripte oder eingebettete Inhalte und wird nicht übernommen.' }, { status: 400 });
  const ziel = path.join(ORDNER, name);
  if (fs.existsSync(ziel) && form?.get('ersetzen') !== '1') return Response.json({ fehler: `${name} gibt es schon.`, vorhanden: name }, { status: 409 });
  fs.mkdirSync(ORDNER, { recursive: true });
  const { daten, info } = await verkleinern(inhalt, path.extname(name));
  fs.writeFileSync(ziel, daten);
  return Response.json({ ok: true, name, pfad: `/img/blog/${name}`, verkleinert: info, bilder: liste() });
}

export async function DELETE(req: Request) {
  if (fremd(req)) return new Response('Forbidden', { status: 403 });
  const name = new URL(req.url).searchParams.get('name') ?? '';
  if (!name || name !== path.basename(name) || !ENDUNGEN.has(path.extname(name).toLowerCase())) return Response.json({ fehler: 'Ungültiger Name.' }, { status: 400 });
  const eintrag = liste().find((b) => b.name === name);
  if (!eintrag) return Response.json({ fehler: 'Nicht gefunden.' }, { status: 404 });
  if (eintrag.verwendet.length) return Response.json({ fehler: `Wird noch verwendet: ${eintrag.verwendet.join(', ')}` }, { status: 409 });
  fs.unlinkSync(path.join(ORDNER, name));
  return Response.json({ ok: true, bilder: liste() });
}
