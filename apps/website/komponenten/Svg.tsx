import fs from 'node:fs';
import path from 'node:path';

/** Setzt eine Zeichnung aus /illustrationen direkt in die Seite, damit CSS ihre Teile bewegen kann. */
export function Svg({ name }: { name: 'iso' | 'story' }) {
  const svg = fs.readFileSync(path.join(process.cwd(), 'illustrationen', `${name}.svg`), 'utf8');
  return <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: svg }} />;
}
