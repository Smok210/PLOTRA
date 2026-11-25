// AUTOGENERIERT aus src/styles/tokens.json (color.brand) – nicht von Hand bearbeiten (npm run gen:tokens)
// Die einzigen Farbwerte der App. CSS nutzt die gleichnamigen Custom Properties (z. B. --frost-50).
const HEX = {
  white: '#FFFFFF',
  frost100: '#D7E4E1',
  frost75: '#E1EBE9',
  frost50: '#EBF2F0',
  frost25: '#F5F8F8',
  frost10: '#F9FBFB',
  fog100: '#AABCB7',
  fog75: '#BFCDC9',
  fog50: '#D5DEDB',
  fog25: '#EAEEED',
  fog10: '#F3F6F5',
  graphite100: '#121719',
  graphite75: '#4D5153',
  graphite50: '#898B8C',
  graphite25: '#C4C5C6',
  graphite10: '#E6E7E7',
  sunrise100: '#FF7A45',
  sunrise75: '#FF9B74',
  sunrise50: '#FFBDA2',
  sunrise25: '#FFDED1',
  sunrise10: '#FFF2EC',
  frenchgray100: '#C1CDD5',
  frenchgray75: '#D1DAE0',
  frenchgray50: '#E0E6EA',
  frenchgray25: '#F0F3F5',
  frenchgray10: '#F9FAFB',
  steel: '#ADB7BC',
  mist: '#EAEEF1',
} as const;
export type PalKey = keyof typeof HEX;
export const PAL: Readonly<Record<PalKey, string>> = HEX;
/** Zahlenform für three.js */
export const PALN: Readonly<Record<PalKey, number>> = {
  white: 0xffffff,
  frost100: 0xd7e4e1,
  frost75: 0xe1ebe9,
  frost50: 0xebf2f0,
  frost25: 0xf5f8f8,
  frost10: 0xf9fbfb,
  fog100: 0xaabcb7,
  fog75: 0xbfcdc9,
  fog50: 0xd5dedb,
  fog25: 0xeaeeed,
  fog10: 0xf3f6f5,
  graphite100: 0x121719,
  graphite75: 0x4d5153,
  graphite50: 0x898b8c,
  graphite25: 0xc4c5c6,
  graphite10: 0xe6e7e7,
  sunrise100: 0xff7a45,
  sunrise75: 0xff9b74,
  sunrise50: 0xffbda2,
  sunrise25: 0xffded1,
  sunrise10: 0xfff2ec,
  frenchgray100: 0xc1cdd5,
  frenchgray75: 0xd1dae0,
  frenchgray50: 0xe0e6ea,
  frenchgray25: 0xf0f3f5,
  frenchgray10: 0xf9fafb,
  steel: 0xadb7bc,
  mist: 0xeaeef1,
};
/** Palettenfarbe mit Deckkraft als rgba()-Zeichenkette (Canvas, Mapbox, SVG) */
export function palA(key: PalKey, alpha: number): string {
  const h = PAL[key];
  const n = parseInt(h.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
/** Palettenfarbe als [r, g, b] (0–255) */
export function palRgb(key: PalKey): [number, number, number] {
  const n = parseInt(PAL[key].slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
