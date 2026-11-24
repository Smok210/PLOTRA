// Angaben eines hochgeladenen PDF-Plans für das Einpassen und Einmessen in der App: Blattgröße, Maßstab aus dem Plantext
// („Maßstab 1:1000“, „M 1:500“) und Fangpunkte aus den Vektorlinien der Zeichnung (Endpunkte von Linien, Ecken von Rechtecken).
// Fangpunkte in Blattanteilen 0…1 (x nach rechts, y nach unten), passend zum gerenderten Seitenbild.

export interface PlanInfo {
  /** Blattgröße in Millimetern */
  sheet: { w: number; h: number } | null;
  /** Maßstabszahl M aus „1:M“; null, wenn keiner oder mehrere verschiedene ohne Kennzeichnung im Text stehen */
  scale: number | null;
  /** Fangpunkte, flach [u0, v0, u1, v1, …] in Blattanteilen */
  snap: number[];
}

/** höchstens so viele Fangpunkte (große Lagepläne haben Hunderttausende Linienpunkte) */
const MAX_SNAP = 80_000;

/**
 * Maßstab aus dem Plantext. Angaben mit „Maßstab“ oder „M“ davor gehen vor; ohne Kennzeichnung nur, wenn alle Angaben gleich
 * sind (eine Detailangabe „1:50“ im Schriftfeld soll den Lageplan-Maßstab nicht überstimmen).
 */
export function scaleFromText(text: string): number | null {
  const marked: number[] = [];
  const plain: number[] = [];
  for (const m of text.matchAll(/(Ma(?:ß|ss)stab|\bM)?\s*\.?:?\s*1\s*:\s*(\d{1,2}[.\s]?\d{3}|\d{2,5})(?!\d)/gi)) {
    const v = Number(m[2].replace(/[.\s]/g, ''));
    if (!(v >= 50 && v <= 10_000)) continue;
    (m[1] ? marked : plain).push(v);
  }
  const pick = (a: number[]) => (a.length && a.every((v) => v === a[0]) ? a[0] : null);
  return pick(marked) ?? (marked.length ? null : pick(plain));
}

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5]
];

export async function pdfPlanInfo(data: Buffer, pageNo: number): Promise<PlanInfo | null> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    if (pageNo < 1 || pageNo > doc.numPages) return null;
    const page = await doc.getPage(pageNo);
    const vp = page.getViewport({ scale: 1 });
    const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
    const OPS = pdfjs.OPS as Record<string, number>;
    const ops = await page.getOperatorList();
    const view = vp.transform as M;
    const stack: M[] = [];
    let ctm: M = [1, 0, 0, 1, 0, 0];
    const seen = new Set<number>();
    const snap: number[] = [];
    const G = 5000;
    const add = (x: number, y: number) => {
      if (snap.length >= MAX_SNAP * 2) return;
      const m = mul(view, ctm);
      const u = (m[0] * x + m[2] * y + m[4]) / vp.width;
      const v = (m[1] * x + m[3] * y + m[5]) / vp.height;
      if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return;
      const key = Math.round(u * G) * (G + 1) + Math.round(v * G);
      if (seen.has(key)) return;
      seen.add(key);
      snap.push(Math.round(u * 1e5) / 1e5, Math.round(v * 1e5) / 1e5);
    };
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i] as unknown[];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
      else if (fn === OPS.transform) ctm = mul(ctm, args as unknown as M);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        if (Array.isArray(args[0]) && args[0].length === 6) ctm = mul(ctm, args[0] as M);
      } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
      else if (fn === OPS.constructPath) {
        // pdf.js 4: [Unterbefehle, Koordinaten, Grenzen]
        const sub = args[0] as number[];
        const c = args[1] as number[];
        let k = 0;
        for (const op of sub) {
          if (op === OPS.moveTo || op === OPS.lineTo) {
            add(c[k], c[k + 1]);
            k += 2;
          } else if (op === OPS.curveTo) {
            add(c[k + 4], c[k + 5]);
            k += 6;
          } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
            add(c[k + 2], c[k + 3]);
            k += 4;
          } else if (op === OPS.rectangle) {
            const [x, y, w, h] = [c[k], c[k + 1], c[k + 2], c[k + 3]];
            add(x, y);
            add(x + w, y);
            add(x + w, y + h);
            add(x, y + h);
            k += 4;
          }
        }
      }
    }
    const mm = 25.4 / 72;
    return { sheet: { w: Math.round(vp.width * mm * 10) / 10, h: Math.round(vp.height * mm * 10) / 10 }, scale: scaleFromText(text), snap };
  } finally {
    await doc.destroy();
  }
}
