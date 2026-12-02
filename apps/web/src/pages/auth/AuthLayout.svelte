<script lang="ts" module>
  /**
   * Ziel und Sprache durch alle Anmelde- und Registrierungsschritte tragen (02.12.2026): `redirect` (z. B.
   * /project/new?adresse=… von der Website) und `lang` der aktuellen Adresse an den nächsten Pfad hängen.
   */
  export function mitZiel(pfad: string, extra: Record<string, string> = {}): string {
    const jetzt = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
    const url = new URL(pfad, typeof location !== 'undefined' ? location.origin : 'http://x');
    for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
    for (const k of ['redirect', 'lang']) {
      const v = jetzt.get(k);
      if (v && !url.searchParams.has(k)) url.searchParams.set(k, v);
    }
    return url.pathname + url.search;
  }
  /** Ziel nach der Anmeldung über Google/Microsoft (der Umweg über den Anbieter verliert die Adresse) */
  export const SSO_ZIEL = 'plotra.auth.ziel';
</script>

<script lang="ts">
  import { PAL } from '../../lib/palette.gen';
  import LanguageSelect from '../../lib/i18n/LanguageSelect.svelte';
  import type { Snippet } from 'svelte';
  import Wordmark from '../../components/ui/Wordmark.svelte';
  import { t, isLocale, locale, setLocale, hasStoredLocale } from '../../lib/i18n/index.svelte';
  import { query } from '../../lib/router';
  interface Props {
    title: string;
    subtitle?: string;
    step?: { index: number; total: number };
    /** ruhiger Hinweis auf schmalen Bildschirmen: PLOTRA ist für den Rechner gebaut */
    handyHinweis?: boolean;
    children: Snippet;
    footer?: Snippet;
  }
  let { title, subtitle, step, handyHinweis = false, children, footer }: Props = $props();

  // ?lang=en (direkt oder im redirect-Ziel, z. B. von plotra.ai/en/) stellt die Sprache um; gemerkt nur, wenn noch nichts gewählt war
  $effect(() => {
    let l = $query.get('lang');
    if (!l) {
      const ziel = $query.get('redirect');
      if (ziel) l = new URLSearchParams(ziel.split('?')[1] ?? '').get('lang');
    }
    if (isLocale(l) && l !== locale.current) void setLocale(l, !hasStoredLocale());
  });
  // Bühne (Redesign 25.11.2026, überarbeitet 26.11.): das Zeichen hell auf seinem Konstruktionsraster, Maßstriche Sunrise
  // Konstruktion des Zeichens „Farbfeld“ (vier Baufeld-Ecken, Achskreuz): Außenkanten 0/40, Schlitz 18,4–21,6
  const TICKS = [0, 18.4, 21.6, 40];
  const ECKE = 'M17.2 14.8V1L20.4 11.6L31 14.8Z';
</script>

<div class="welcome">
  <main class="content">
    <div class="top"><Wordmark href="/login" /><LanguageSelect compact /></div>
    {#if step}
      <!-- 02.12.2026: Schritt als Text statt Fortschrittsbalken (Vorgabe: keine Fortschrittsbalken) -->
      <p class="steps">{t('Step {n} of {m}', { n: step.index, m: step.total })}</p>
    {/if}
    <div class="inner">
      <h2>{title}</h2>
      {#if subtitle}<p class="sub">{subtitle}</p>{/if}
      {#if handyHinweis}
        <p class="handy-hinweis">{t('PLOTRA is built for the computer. On your phone you can sign up and view projects; to plan, open PLOTRA on a computer.')}</p>
      {/if}
      <div class="body">{@render children()}</div>
    </div>
    <div class="legal">
      {#if footer}{@render footer()}{:else}
        <a href="/terms-and-conditions">{t('Terms & conditions')}</a><a href="/privacy-policy">{t('Privacy policy')}</a>
      {/if}
    </div>
  </main>
  <!-- Redesign 25.11.2026, Marke „Farbfeld“ 01.12.2026: dunkles Farbfeld, darauf das Zeichen (vier Baufeld-Ecken) auf seinem
       Konstruktionsraster mit Achskreuz und der Leitsatz -->
  <aside class="buehne" aria-hidden="true" style:--buehne={PAL.ink} style:--buehne-zeichen={PAL.fog75} style:--buehne-schrift={PAL.frost10}>
    <svg class="konstruktion" viewBox="-14 -24 94 76">
      <!-- feines Raster im Maß des Zeichens (4 Einheiten, Kanten 0/20/40 liegen auf Linien), über die ganze Bühne gezogen (Nutzer 01.12.) -->
      <defs>
        <pattern id="auth-raster" x="0" y="0" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M4 0H0V4" fill="none" stroke={PAL.frost10} stroke-opacity=".09" stroke-width=".15" /></pattern>
        <!-- zum Rand hin schwächer: voll um das Zeichen (Achskreuz bei 20/20), weich auslaufend -->
        <radialGradient id="auth-raster-blende" cx="20" cy="20" r="95" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#fff" /><stop offset=".3" stop-color="#fff" stop-opacity=".85" /><stop offset=".7" stop-color="#fff" stop-opacity=".25" /><stop offset="1" stop-color="#fff" stop-opacity="0" />
        </radialGradient>
        <mask id="auth-raster-maske" maskUnits="userSpaceOnUse" x="-400" y="-400" width="800" height="800"><rect x="-400" y="-400" width="800" height="800" fill="url(#auth-raster-blende)" /></mask>
      </defs>
      <rect x="-400" y="-400" width="800" height="800" fill="url(#auth-raster)" mask="url(#auth-raster-maske)" />
      <!-- Maßstriche und Maßzahlen leise in Salbei, Zeichen hell -->
      {#each TICKS as k (k)}
        <g class="mass-linie">
          <line x1={k} y1="-10" x2={k} y2="50" /><line x1="-12" y1={k} x2="52" y2={k} />
        </g>
      {/each}
      <text x="0" y="-12" class="mass" text-anchor="middle">0</text>
      <text x="20" y="-12" class="mass" text-anchor="middle">3,2</text>
      <text x="40" y="-12" class="mass" text-anchor="middle">40</text>
      <g class="mass-linie hilfs">
        <line x1="20" y1="-10" x2="20" y2="50" /><line x1="-12" y1="20" x2="52" y2="20" /><line x1="-8" y1="-8" x2="48" y2="48" /><line x1="48" y1="-8" x2="-8" y2="48" />
      </g>
      <g class="zeichen" transform="scale(1.3333) translate(-1 -1)">
        {#each [0, 90, 180, 270] as w (w)}<path d={ECKE} transform={w ? `rotate(${w} 16 16)` : undefined} />{/each}
      </g>
      <text x="46" y="21" class="mass">90°</text>
    </svg>
    <!-- Leitsatz wie die Website (02.12.2026): „Vom Grundstück zum Grundriss.“ / „From plot to potential.“ -->
    <p class="leitsatz">{t('From plot to potential.')}</p>
  </aside>
</div>

<style>
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  /* Papierhälfte bündig an der Graphit-Bühne: keine Karte auf Hintergrund */
  .welcome {
    min-height: 100vh;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    background-color: var(--ink);
  }
  .content {
    background: var(--paper);
    display: flex;
    flex-direction: column;
    padding: 24px clamp(24px, 3vw, 32px);
    min-width: 0;
  }
  .steps {
    width: 100%;
    max-width: 340px;
    margin: 0 auto;
    padding-top: 12vh;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  /* Handy-Hinweis (02.12.2026): nur unter 768 px, ruhig als Textzeile auf vertiefter Fläche */
  .handy-hinweis {
    display: none;
    margin: 24px 0 0;
    padding: 12px 12px;
    border-radius: var(--p-radius-bedien);
    background: var(--p-farbe-vertieft);
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-text);
  }
  @media (max-width: 767px) {
    .handy-hinweis {
      display: block;
    }
  }
  .inner {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    max-width: 340px;
    width: 100%;
    margin: 0 auto;
    padding: 64px 0;
  }
  .steps + .inner {
    justify-content: flex-start;
    padding-top: 24px;
  }
  h2 {
    font-size: var(--p-schrift-28);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .sub {
    color: var(--tinte-2);
    margin-top: 12px;
    font-size: var(--p-schrift-15);
    white-space: pre-line;
    line-height: var(--p-zeile-text);
  }
  .body {
    margin-top: 32px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  /* Anmeldeseiten: Knöpfe und Felder in der großen Bedienhöhe (02.12.2026: 40 statt 44 px, Bedienhöhen 24/32/40) */
  .body :global(.btn.medium),
  .body :global(.control),
  .body :global(.trigger.medium) {
    min-height: var(--h-gross);
  }
  /* Links: Graphit ohne Unterstreichung, Unterstreichung erst bei Hover */
  .body :global(a),
  .body :global(button.link) {
    color: var(--ink);
    font-weight: var(--p-gewicht-betont);
    text-decoration: none;
    text-underline-offset: 3px;
  }
  @media (hover: hover) and (pointer: fine) {
  .body :global(a:hover),
.body :global(button.link:hover) {
    text-decoration: underline;
  }
}
  /* Fußzeile an derselben linken Kante wie das Formular (eine Achse) */
  .legal {
    display: flex;
    justify-content: flex-start;
    max-width: 340px;
    width: 100%;
    margin: 0 auto;
    gap: 4px 16px;
    flex-wrap: wrap;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .legal a {
    color: var(--tinte-2);
    text-decoration: none;
    text-underline-offset: 3px;
    transition: color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .legal a:hover {
    color: var(--tinte);
    text-decoration: underline;
  }
}
  /*
   * Bühne (Nutzer 26.11.2026, Referenz Morrow-Mappe; Marke „Farbfeld“ 01.12.2026): in beiden Farbmodi ein dunkles Farbfeld
   * mit Körnung – Salbei oben links, Blau unten rechts (`--glow`, ui.css) wie die Farbfelder der Website, kein Orange mehr;
   * Zeichen hell, Maßstriche Salbei. Feste Werte, damit der dunkle Modus die Bühne nicht umkehrt: seit 02.12.2026 aus der
   * Markenpalette (PAL.ink, PAL.fog75, PAL.frost10) am Element statt fester Hex-Werte hier.
   */
  .buehne {
    background-color: var(--buehne);
    background-image: var(--glow);
    position: relative;
    isolation: isolate;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 24px;
    padding: 48px;
    overflow: hidden;
  }
  /* Körnung wie Karton: feines Rauschen über Fläche und Glühen */
  .buehne::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
    pointer-events: none;
    background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'><filter id='k'><feTurbulence type='fractalNoise' baseFrequency='.8' numOctaves='3' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='100%' height='100%' filter='url(%23k)'/></svg>");
    background-size: 240px 240px;
    mix-blend-mode: overlay;
    opacity: 0.45;
  }
  .buehne ::selection {
    background: var(--slate);
    color: var(--white);
  }
  /* Zeichen links bündig mit dem Leitsatz (Zeichen beginnt 14/94 der Breite im Bild) */
  .konstruktion {
    --w: min(70%, 560px);
    overflow: visible;
    position: absolute;
    z-index: 0;
    top: 9%;
    left: calc(56px - var(--w) * 0.149);
    width: var(--w);
    height: auto;
    animation: konstruktion-in 700ms var(--p-kurve-aus) both;
  }
  .konstruktion .zeichen {
    fill: var(--buehne-zeichen);
  }
  /* Maßstriche zart (Nutzer 26.11.: deutlich blasser und dünner) */
  .konstruktion .mass-linie {
    stroke: var(--buehne-zeichen);
    stroke-width: 0.1;
    stroke-opacity: 0.3;
  }
  .konstruktion .mass-linie.hilfs {
    stroke-dasharray: 1 1;
    stroke-opacity: 0.2;
  }
  .konstruktion .mass {
    fill: var(--buehne-zeichen);
    fill-opacity: 0.5;
    font: 2.4px var(--font-family-sans);
  }
  @keyframes konstruktion-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
  .leitsatz {
    margin: 0;
    max-width: 12em;
    color: var(--buehne-schrift);
    position: relative;
    z-index: 2;
    font-size: var(--p-schrift-40);
    line-height: var(--p-zeile-titel);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.04em;
    text-wrap: balance;
  }
  @media (prefers-reduced-motion: reduce) {
    .legal a {
      transition: none;
    }
    .konstruktion {
      animation: none;
    }
  }
  @media (max-width: 900px) {
    .welcome {
      grid-template-columns: 1fr;
    }
    .content {
      min-height: 100vh;
      padding: 24px 16px;
    }
    .buehne {
      display: none;
    }
  }
</style>
