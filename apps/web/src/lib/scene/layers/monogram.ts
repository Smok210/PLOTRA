// Monogram fallback for layer previews.

/** cyrb53-style 64-bit hash, returned as 16 hex chars. */
export function hashHex(s: string): string {
  let e = 3735928559;
  let t = 1103547991;
  for (let i = 0; i < s.length; i++) {
    const o = s.charCodeAt(i);
    e = Math.imul(e ^ o, 2654435761);
    t = Math.imul(t ^ o, 1597334677);
  }
  e = Math.imul(e ^ (e >>> 16), 2246822507) ^ Math.imul(t ^ (t >>> 13), 3266489909);
  t = Math.imul(t ^ (t >>> 16), 2246822507) ^ Math.imul(e ^ (e >>> 13), 3266489909);
  return (t >>> 0).toString(16).padStart(8, '0') + (e >>> 0).toString(16).padStart(8, '0');
}

const PALETTE = [
  { background: 'var(--green-50)', foreground: 'var(--green-600)' },
  { background: 'var(--blue-50)', foreground: 'var(--blue-600)' },
  { background: 'var(--teal-50)', foreground: 'var(--teal-600)' },
  { background: 'var(--orange-50)', foreground: 'var(--orange-600)' },
  { background: 'var(--grape-50)', foreground: 'var(--grape-600)' },
  { background: 'var(--pink-50)', foreground: 'var(--pink-600)' },
  { background: 'var(--yellow-50)', foreground: 'var(--yellow-700)' }
];
const STOP = new Set(['för', 'och', 'og', 'und', 'av', 'de', 'of', 'the', 'for', 'and', 'den', 'det']);
const SPECIAL: Record<string, string> = {
  lantmäteriet: 'LM',
  'statistiska centralbyrån': 'SCB',
  riksantikvarieämbetet: 'RAÄ',
  riksantikvaren: 'RA',
  'sveriges meteorologiska och hydrologiska institut': 'SMHI',
  'húsnæðis- og mannvirkjastofnun': 'HMS'
};

function isAcronym(s: string) {
  return s.length <= 8 && /^[\p{L}\p{N}]+$/u.test(s) && (s.match(/\p{Lu}/gu) || []).length >= 2;
}

export function monogramText(name: string): string {
  const e = name.trim();
  const special = SPECIAL[e.toLowerCase()];
  if (special) return special;
  if (isAcronym(e)) return e;
  const words = e
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w.toLowerCase()));
  if (!words.length) return '?';
  if (/^[\p{Lu}\p{N}]{2,6}$/u.test(words[0])) return words[0];
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

export function monogram(name: string) {
  const idx = parseInt(hashHex(name).slice(-8), 16) % PALETTE.length;
  return { monogram: monogramText(name), ...PALETTE[idx] };
}

/** Category enum, display names and order. */
export const CATEGORY_LABELS: Record<string, string> = {
  Administrative: 'Administration',
  Building: 'Buildings',
  Risk: 'Risk',
  Noise: 'Noise',
  GroundCoverage: 'Ground Coverage',
  Infrastructure: 'Infrastructure',
  Cultural: 'Cultural Heritage',
  Recreational: 'Recreation',
  ProtectionAreas: 'Protection Areas',
  Geological: 'Geology',
  Demographic: 'Demographics',
  Topographic: 'Topography',
  Uploaded: 'Uploaded',
  Other: 'Other'
};
export const CATEGORY_ORDER = [
  'Administrative',
  'Building',
  'GroundCoverage',
  'Topographic',
  'Infrastructure',
  'Risk',
  'Noise',
  'Geological',
  'Cultural',
  'Recreational',
  'ProtectionAreas',
  'Demographic',
  'Uploaded',
  'Other'
];
/** Service type labels. */
export const SERVICE_LABELS: Record<string, string> = { WMS: 'WMS', WMTS: 'WMTS', OGC_API: 'OGC API' };

/** True when an image has only fully transparent pixels (used for live previews). */
export function imageIsEmpty(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => resolve(false);
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      if (!ctx) return resolve(false);
      ctx.drawImage(img, 0, 0);
      try {
        const { data } = ctx.getImageData(0, 0, c.width, c.height);
        for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return resolve(false);
        resolve(true);
      } catch {
        resolve(false);
      }
    };
    img.src = url;
  });
}
