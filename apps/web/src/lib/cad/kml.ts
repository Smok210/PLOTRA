// KML/KMZ-Leser für den Planimport: Placemarks mit Polygon (äußerer und innere Ringe), LineString, LinearRing und Point
// (als kleines Kreuz), auch in MultiGeometry. Ebene = umgebender Ordner (Folder), sonst das Dokument; Farbe aus dem Linienstil
// des ersten Placemarks der Ebene. Koordinaten bleiben WGS84 [lon, lat] – die Umrechnung in lokale Meter folgt beim Platzieren.
import { LAYER_PALETTE, LayerSet, type CadDrawing, type CadPath } from './drawing';
import { unzip } from './unzip';

interface XNode {
  tag: string;
  attrs: string;
  children: XNode[];
  text: string;
}

const local = (tag: string) => tag.slice(tag.indexOf(':') + 1);
const decode = (s: string) =>
  s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'amp') return '&';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    return String.fromCodePoint(k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  });

/** Kleiner XML-Baumleser (ohne DOMParser, damit er auch in Node-Tests läuft) */
export function parseXml(xml: string): XNode {
  const root: XNode = { tag: '#root', attrs: '', children: [], text: '' };
  const stack: XNode[] = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s[^>]*?)?)(\/?)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m.index > last) top.text += decode(xml.slice(last, m.index));
    last = re.lastIndex;
    if (m[1] !== undefined) {
      top.text += m[1];
      continue;
    }
    if (!m[3]) continue;
    const tag = local(m[3]);
    if (m[2]) {
      // schließendes Tag: bis zum passenden Element zurück (fehlerhafte Verschachtelung verzeihen)
      for (let k = stack.length - 1; k > 0; k--)
        if (stack[k].tag === tag) {
          stack.length = k;
          break;
        }
      continue;
    }
    const node: XNode = { tag, attrs: m[4] ?? '', children: [], text: '' };
    top.children.push(node);
    if (!m[5]) stack.push(node);
  }
  return root;
}

const child = (n: XNode, tag: string) => n.children.find((c) => c.tag === tag);
const attr = (n: XNode, name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`).exec(n.attrs)?.[1];

function coords(s: string): number[] {
  const out: number[] = [];
  for (const tuple of s.trim().split(/\s+/)) {
    const [lon, lat] = tuple.split(',').map(Number);
    if (Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) out.push(lon, lat);
  }
  return out;
}

/** KML-Farbe aabbggrr → #rrggbb */
function kmlColor(s: string | undefined): string | undefined {
  const v = s?.trim();
  if (!v || !/^[0-9a-f]{8}$/i.test(v)) return undefined;
  return '#' + v.slice(6, 8) + v.slice(4, 6) + v.slice(2, 4);
}

export function parseKml(xml: string, format: 'kml' | 'kmz' = 'kml'): CadDrawing {
  const root = parseXml(xml);
  // Stile: id → Linienfarbe (StyleMap über „normal“ auflösen)
  const styles = new Map<string, string>();
  const maps = new Map<string, string>();
  const scan = (n: XNode) => {
    if (n.tag === 'Style') {
      const id = attr(n, 'id');
      const c = kmlColor(child(child(n, 'LineStyle') ?? n, 'color')?.text) ?? kmlColor(child(child(n, 'PolyStyle') ?? n, 'color')?.text);
      if (id && c) styles.set(id, c);
    } else if (n.tag === 'StyleMap') {
      const id = attr(n, 'id');
      const normal = n.children.find((p) => p.tag === 'Pair' && child(p, 'key')?.text.trim() === 'normal');
      const url = normal && child(normal, 'styleUrl')?.text.trim();
      if (id && url) maps.set(id, url.replace(/^.*#/, ''));
    }
    n.children.forEach(scan);
  };
  scan(root);
  const styleColor = (pm: XNode): string | undefined => {
    const inline = child(pm, 'Style');
    const c = inline && (kmlColor(child(child(inline, 'LineStyle') ?? inline, 'color')?.text) ?? kmlColor(child(child(inline, 'PolyStyle') ?? inline, 'color')?.text));
    if (c) return c;
    let id = child(pm, 'styleUrl')?.text.trim().replace(/^.*#/, '');
    if (id && maps.has(id)) id = maps.get(id);
    return id ? styles.get(id) : undefined;
  };

  const layers = new LayerSet((_, i) => LAYER_PALETTE[i % LAYER_PALETTE.length]);
  const paths: CadPath[] = [];
  const skipped: Record<string, number> = {};
  const geom = (g: XNode, layer: number) => {
    const c = (n: XNode | undefined) => (n ? coords(child(n, 'coordinates')?.text ?? '') : []);
    if (g.tag === 'Polygon') {
      for (const b of g.children)
        if (b.tag === 'outerBoundaryIs' || b.tag === 'innerBoundaryIs')
          for (const ring of b.children.filter((x) => x.tag === 'LinearRing')) {
            const pts = c(ring);
            // geschlossener Ring: Wiederholung des Anfangs weglassen
            if (pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1]) pts.length -= 2;
            if (pts.length >= 6) paths.push({ layer, closed: true, pts });
          }
    } else if (g.tag === 'LineString' || g.tag === 'LinearRing') {
      const pts = c(g);
      const closed = g.tag === 'LinearRing';
      if (closed && pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1]) pts.length -= 2;
      if (pts.length >= 4) paths.push({ layer, closed, pts });
    } else if (g.tag === 'Point') {
      const p = c(g);
      if (p.length >= 2) {
        // kleines Kreuz (±1 m) – wird beim Platzieren in Meter umgerechnet
        const d = 1 / 111320;
        const dl = d / Math.cos((p[1] * Math.PI) / 180);
        paths.push({ layer, closed: false, pts: [p[0] - dl, p[1], p[0] + dl, p[1]] }, { layer, closed: false, pts: [p[0], p[1] - d, p[0], p[1] + d] });
      }
    } else if (g.tag === 'MultiGeometry') g.children.forEach((x) => geom(x, layer));
    else if (g.tag === 'Model' || g.tag === 'gx:Track' || g.tag === 'Track') skipped[g.tag] = (skipped[g.tag] ?? 0) + 1;
  };
  const walk = (n: XNode, folder: string) => {
    for (const c of n.children) {
      if (c.tag === 'Folder' || c.tag === 'Document') walk(c, child(c, 'name')?.text.trim() || folder);
      else if (c.tag === 'Placemark') {
        const name = folder;
        const color = layers.has(name) ? undefined : styleColor(c);
        const li = layers.get(name, color ? { color } : undefined);
        for (const g of c.children) geom(g, li);
      } else if (c.tag === 'kml') walk(c, folder);
    }
  };
  walk(root, 'KML');
  return { format, layers: layers.layers, paths, unitToMetre: null, crs: 'wgs84', skipped };
}

/** KMZ: ZIP mit doc.kml (sonst die erste .kml-Datei) */
export async function parseKmz(data: Uint8Array): Promise<CadDrawing> {
  const files = await unzip(data, (n) => /\.kml$/i.test(n));
  const name = files.has('doc.kml') ? 'doc.kml' : [...files.keys()].sort((a, b) => a.split('/').length - b.split('/').length)[0];
  if (!name) throw new Error('No KML file found in the KMZ archive.');
  return parseKml(new TextDecoder().decode(files.get(name)!), 'kmz');
}
