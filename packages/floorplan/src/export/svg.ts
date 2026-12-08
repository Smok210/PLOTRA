/**
 * SVG export from the drawing model (module-contracts §4.11). Units: viewBox in mm, y axis flipped
 * (model y up ⇒ SVG y down). Styles via CSS classes per DrawStyle; themes 'light' (screen) and 'print' (b/w).
 * Elements carry data-id (elementId) and data-unit for hit-testing in the UI.
 */
import type { DrawModel, DrawPrimitive, DrawStyle, ExportArtifact, ExportOptions, Variant, Zone } from '@/model';
import { buildDrawModel } from './drawModel';
import { exportFilename, type ExportContext } from './filename';

export interface SvgOptions {
  pxPerM?: number;
  theme?: 'light' | 'print';
  marginMm?: number;
  /** Fixer 1: credit lines drawn in the bottom margin (Vorbild attribution of reference units); none ⇒ unchanged */
  credits?: readonly string[];
}

type Theme = Record<DrawStyle, string> & { zones: Record<Zone, string>; background: string; wet: string };

const THEMES: Record<'light' | 'print', Theme> = {
  light: {
    background: '#ffffff',
    outline: 'fill:none;stroke:#1f2328;stroke-width:20',
    room: 'stroke:none',
    wallOuter: 'fill:#ffffff;stroke:none',
    wallParty: 'fill:#ffffff;stroke:none',
    wallCore: 'fill:#ffffff;stroke:none',
    wallInner: 'fill:#ffffff;stroke:none',
    door: 'fill:none;stroke:#000;stroke-width:13',
    doorSwing: 'fill:none;stroke:#000;stroke-width:9',
    window: 'fill:#ffffff;stroke:#000;stroke-width:9',
    core: 'fill:#eef0f4;stroke:#57606a;stroke-width:15',
    escape: 'fill:#efe8fd;stroke:#57606a;stroke-width:15',
    gap: 'fill:#ffffff;stroke:none',
    shaft: 'fill:#f6f8fa;stroke:#57606a;stroke-width:12',
    freisitz: 'fill:#fff4e5;stroke:#bc4c00;stroke-width:15',
    residual: 'fill:url(#bkg-rest);stroke:#cf222e;stroke-width:15;stroke-dasharray:150 100',
    furniture: 'fill:#ffffff;stroke:#8a8a8a;stroke-width:13',
    axisGrid: 'fill:none;stroke:#afb8c1;stroke-width:8;stroke-dasharray:200 100',
    graphAccess: 'fill:none;stroke:#cf222e;stroke-width:30',
    graphAdjacency: 'fill:none;stroke:#0969da;stroke-width:20;stroke-dasharray:120 80',
    graphNode: 'fill:#ffffff;stroke:#cf222e;stroke-width:25',
    label: 'fill:#1f2328;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
    dimension: 'fill:none;stroke:#57606a;stroke-width:8',
    zones: { day: '#fff8c5', night: '#ddf4ff', circulation: '#f6f8fa', service: '#e6f6ef', outdoor: '#fff4e5', core: '#eef0f4' },
    wet: '#a8d8df',
  },
  print: {
    background: '#ffffff',
    outline: 'fill:none;stroke:#000;stroke-width:20',
    room: 'stroke:none',
    wallOuter: 'fill:#fff;stroke:none',
    wallParty: 'fill:#fff;stroke:none',
    wallCore: 'fill:#fff;stroke:none',
    wallInner: 'fill:#fff;stroke:none',
    door: 'fill:none;stroke:#000;stroke-width:13',
    doorSwing: 'fill:none;stroke:#000;stroke-width:9',
    window: 'fill:#fff;stroke:#000;stroke-width:9',
    core: 'fill:#fff;stroke:#000;stroke-width:12',
    escape: 'fill:#fff;stroke:#000;stroke-width:12',
    gap: 'fill:#fff;stroke:none',
    shaft: 'fill:#fff;stroke:#000;stroke-width:10',
    freisitz: 'fill:#fff;stroke:#000;stroke-width:12',
    residual: 'fill:url(#bkg-rest);stroke:#000;stroke-width:12;stroke-dasharray:150 100',
    furniture: 'fill:#fff;stroke:#777;stroke-width:13',
    axisGrid: 'fill:none;stroke:#999;stroke-width:6;stroke-dasharray:200 100',
    graphAccess: 'fill:none;stroke:#000;stroke-width:20',
    graphAdjacency: 'fill:none;stroke:#555;stroke-width:15;stroke-dasharray:120 80',
    graphNode: 'fill:#fff;stroke:#000;stroke-width:20',
    label: 'fill:#000;font-family:Helvetica,Arial,sans-serif',
    dimension: 'fill:none;stroke:#000;stroke-width:6',
    zones: { day: '#fff', night: '#fff', circulation: '#fff', service: '#fff', outdoor: '#fff', core: '#fff' },
    wet: '#fff',
  },
};

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

const num = (x: number): string => {
  const r = Math.round(x * 100) / 100;
  return r === 0 ? '0' : String(r);
};

const STYLES: readonly DrawStyle[] = [
  'outline', 'room', 'wallOuter', 'wallParty', 'wallCore', 'wallInner', 'door', 'doorSwing', 'window', 'core', 'escape', 'gap', 'shaft',
  'freisitz', 'furniture', 'axisGrid', 'graphAccess', 'graphAdjacency', 'graphNode', 'label', 'dimension',
];

/** SVG document of a drawing model. */
export function toSvgString(dm: DrawModel, o: SvgOptions = {}): string {
  const pxPerM = o.pxPerM ?? 50;
  const theme = THEMES[o.theme ?? 'light'];
  const m = o.marginMm ?? 1000;
  const b = dm.bbox;
  const W = b.x1 - b.x0 + 2 * m;
  const H = b.y1 - b.y0 + 2 * m;
  const X = (x: number) => num(x - b.x0 + m);
  const Y = (y: number) => num(b.y1 - y + m);
  const pts = (p: DrawPrimitive) => p.pts.map((q) => `${X(q.x)},${Y(q.y)}`).join(' ');

  const css: string[] = STYLES.map((s) => `.s-${s}{${theme[s]}}`);
  for (const z of Object.keys(theme.zones).sort() as Zone[]) css.push(`.s-room.z-${z}{fill:${theme.zones[z]}}`);
  // RFC 025: Bad/WC in their own colour; wall contours (lines) with the line weight of the wall kind – 1:100,
  // i.e. 0,25 mm on paper = 25 mm in the model (Zeichenordnung: Wand-Neubau-Aussen 0,25, -Innen 0,09)
  css.push(`.s-room.rt-BAD,.s-room.rt-WC{fill:${theme.wet}}`);
  css.push('line.s-wallOuter,line.s-wallParty,line.s-wallCore{stroke:#000;stroke-width:25;stroke-linecap:square}');
  css.push('line.s-wallInner{stroke:#000;stroke-width:9;stroke-linecap:square}');
  css.push('line.s-furniture{fill:none}');
  // labels with a halo in the background colour (legible over furniture)
  css.push(`.s-label{paint-order:stroke;stroke:${theme.background};stroke-width:45;stroke-linejoin:round}`);

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${num((W / 1000) * pxPerM)}" height="${num((H / 1000) * pxPerM)}" viewBox="0 0 ${num(W)} ${num(H)}" data-frame="${dm.frame}">`);
  out.push(`<style>${css.join('')}</style>`);
  out.push(`<rect x="0" y="0" width="${num(W)}" height="${num(H)}" fill="${theme.background}"/>`);
  // Fixer 1: hatch of the Restfläche (only when the plan has one – other plans stay byte-identical)
  if (dm.primitives.some((p) => p.style === 'residual')) {
    out.push('<defs><pattern id="bkg-rest" patternUnits="userSpaceOnUse" width="300" height="300" patternTransform="rotate(45)"><rect width="300" height="300" fill="#ffffff"/><line x1="0" y1="0" x2="0" y2="300" stroke="#cf222e" stroke-width="40"/></pattern></defs>');
  }
  for (const p of dm.primitives) {
    const cls = `s-${p.style}${p.zone && p.style === 'room' ? ` z-${p.zone}` : ''}${p.roomType && p.style === 'room' ? ` rt-${p.roomType}` : ''}`;
    const attrs = `class="${cls}"${p.elementId ? ` data-id="${escapeXml(p.elementId)}"` : ''}${p.unitId ? ` data-unit="${escapeXml(p.unitId)}"` : ''}`;
    switch (p.kind) {
      case 'polygon':
        out.push(`<polygon ${attrs} points="${pts(p)}"/>`);
        break;
      case 'polyline':
        out.push(p.closed ? `<polygon ${attrs} points="${pts(p)}"/>` : `<polyline ${attrs} points="${pts(p)}"/>`);
        break;
      case 'line': {
        const [a, c] = p.pts;
        if (a && c) out.push(`<line ${attrs} x1="${X(a.x)}" y1="${Y(a.y)}" x2="${X(c.x)}" y2="${Y(c.y)}"/>`);
        break;
      }
      case 'circle': {
        const c = p.arc?.center ?? p.pts[0];
        if (c) out.push(`<circle ${attrs} cx="${X(c.x)}" cy="${Y(c.y)}" r="${num(p.arc?.r ?? 100)}"/>`);
        break;
      }
      case 'arc': {
        if (!p.arc) break;
        const { center, r, startDeg, endDeg } = p.arc;
        const rad = (d: number) => (d * Math.PI) / 180;
        const sx = center.x + r * Math.cos(rad(startDeg));
        const sy = center.y + r * Math.sin(rad(startDeg));
        const ex = center.x + r * Math.cos(rad(endDeg));
        const ey = center.y + r * Math.sin(rad(endDeg));
        const sweepDeg = (((endDeg - startDeg) % 360) + 360) % 360;
        const large = sweepDeg > 180 ? 1 : 0;
        // CCW in the y-up model is CCW on screen after the flip ⇒ SVG sweep-flag 0
        out.push(`<path ${attrs} d="M ${X(sx)} ${Y(sy)} A ${num(r)} ${num(r)} 0 ${large} 0 ${X(ex)} ${Y(ey)}"/>`);
        break;
      }
      case 'text': {
        const a = p.pts[0];
        if (!a || !p.text) break;
        const h = p.textHeight ?? 250;
        const lines = p.text.split('\n');
        const spans = lines
          .map((l, i) => `<tspan x="${X(a.x)}" dy="${i === 0 ? num(-((lines.length - 1) / 2) * h * 1.3) : num(h * 1.3)}">${escapeXml(l)}</tspan>`)
          .join('');
        out.push(`<text ${attrs} x="${X(a.x)}" y="${Y(a.y)}" font-size="${num(h)}" text-anchor="middle" dominant-baseline="central">${spans}</text>`);
        break;
      }
    }
  }
  if (o.credits?.length) {
    // CC BY attribution of the Swiss Vorbilder, visible in SVG and PNG (bottom-left of the margin)
    const h = Math.max(120, Math.round(m / 6));
    o.credits.forEach((c, i) => {
      out.push(`<text class="s-label" x="${num(h)}" y="${num(H - h * (o.credits!.length - i) * 1.2)}" font-size="${num(h)}" text-anchor="start">${escapeXml(c)}</text>`);
    });
  }
  out.push('</svg>');
  return out.join('\n') + '\n';
}

/** Fixer 1: credit lines of the reference sources in an export context (ids 'REF:…'). */
export function referenceCredits(sources: readonly { id: string; title: string; licence: string }[] | undefined): string[] {
  return (sources ?? []).filter((s) => s.id.startsWith('REF:')).map((s) => `${s.title} (${s.licence}), verändert – nur interner Testgenerator`);
}

/** SVG export of a variant. */
export function toSvg(v: Variant, o: ExportOptions & ExportContext): ExportArtifact {
  const dm = buildDrawModel(v, { frame: o.frame, includeFurniture: o.includeFurniture, includeGraphs: o.includeGraphs, includeAxisGrid: o.includeAxisGrid, labels: true });
  const svgOpts: SvgOptions = {};
  if (o.pxPerM !== undefined) svgOpts.pxPerM = o.pxPerM;
  const credits = referenceCredits(o.dataSources);
  if (credits.length) svgOpts.credits = credits;
  return { filename: exportFilename(v, 'svg', o.isoDate ?? '', o.state), mime: 'image/svg+xml', data: toSvgString(dm, svgOpts) };
}
