// Bündel für die Auslieferung: build.mjs hängt diese Dateien in genau dieser Reihenfolge aneinander
// (assets/css/plotra.css, assets/js/plotra.js). Die Seiten laden nur die Bündel, so braucht der Webspace
// (HTTP/1.1) statt 6 Stil- und 15 Skriptanfragen nur zwei. scenes.js bleibt ein eigenes Modul (wird verzögert ausgeführt).
export const CSS_LISTE = ['site.css', 'feat-park.css', 'feat-look.css', 'feat-bim.css', 'dunkel.css', 'seiten.css'];
export const JS_LISTE = [
  'vendor/gsap.min.js', 'vendor/ScrollTrigger.min.js', 'vendor/SplitText.min.js', 'vendor/lenis.min.js', 'vendor/hairline-kernel.js',
  'js/hairline-embed.js', 'js/hairline-figures.js', 'js/neigung.js', 'js/proc.js', 'js/main.js', 'js/feat-3d.js',
  'js/parking-engine.js', 'js/feat-park.js', 'js/feat-look.js', 'js/feat-bim.js', 'js/bauten.js',
];
