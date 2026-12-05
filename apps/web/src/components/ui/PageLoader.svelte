<script lang="ts">
  // Allgemeines Ladebild (20.11.: „Die Ladeanimation sollte überall verwendet werden“, statt weißer Seite mit Kreisel):
  // dieselbe dunkle Fläche und dasselbe Zeichen wie beim Öffnen eines Projekts (workspace/ProjectLoader.svelte), nur ohne
  // bekannte Schritte – das Zeichen wird in einer Schleife vermessen. Die Zeile darunter steht immer (notfalls leer),
  // damit das Zeichen an derselben Stelle sitzt wie im Projekt-Ladebild und der Übergang nicht springt.
  import { onMount } from 'svelte';
  import LoaderMark from './LoaderMark.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    /** was gerade geschieht, z. B. „Anmelden“; ohne Angabe nur für Screenreader „Laden“ */
    label?: string;
    /** Vollbild über der Seite (Standard) oder Füllung des umgebenden Bereichs */
    fixed?: boolean;
    /** kurz warten, bevor das Ladebild erscheint: schnelle Seitenwechsel sollen nicht dunkel aufblitzen */
    delay?: boolean;
  }
  let { label, fixed = true, delay = false }: Props = $props();

  // Schleife, durchgehend im Uhrzeigersinn (05.12.2026: kein Rücksprung am Ende): die vier Ecken schwenken ein, das Zeichen macht
  // eine Vierteldrehung, die Ecken schwenken nach vorn aus und kommen von hinten wieder. Die Drehung zählt hoch und geht nie zurück.
  let lit = $state(0);
  let complete = $state(false);
  let leaving = $state(false);
  let turns = $state(0);
  onMount(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      lit = 4;
      complete = true;
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const wait = (ms: number) => new Promise<void>((r) => (timer = setTimeout(r, ms)));
    void (async () => {
      await wait(200);
      while (alive) {
        for (let i = 1; i <= 4 && alive; i++) {
          lit = i;
          await wait(440);
        }
        complete = true;
        turns += 1;
        await wait(900);
        complete = false;
        leaving = true;
        await wait(700);
        // die Ecken sind fort; von vorn
        leaving = false;
        lit = 0;
        await wait(120);
      }
    })();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });
</script>

<div class="loader" class:fixed class:delay role="status" aria-label={label ?? t('Loading')}>
  <div class="inner">
    <LoaderMark {lit} {complete} {turns} {leaving} />
    <p class="zeile" aria-hidden="true">{label ?? ' '}</p>
  </div>
</div>

<style>
  .loader {
    display: grid;
    place-items: center;
    width: 100%;
    height: 100%;
    min-height: 240px;
    padding: 24px 16px;
    /* Laden: Verlauf „Horizon“ (Frost 10 % oben, Salbei-Blau-Schein mit Korn vom unteren Rand), ganzseitig wie als Füllung eines
       großen Bereichs (Szenario lädt im Arbeitsbereich). Kleine Kreisel bleiben ohne Verlauf. */
    background: var(--horizon);
    color: var(--ink);
  }
  .loader.fixed {
    position: fixed;
    inset: 0;
    z-index: 890;
  }
  .loader.delay {
    animation: zeigen var(--p-dauer-bedien) var(--p-kurve-aus) 140ms both; /* Kurve „aus“ (02.12.2026) */
  }
  .inner {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: min(100%, 360px);
  }
  .zeile {
    margin: 24px 0 0;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-klein);
    text-align: center;
    color: var(--ink);
  }
  @keyframes zeigen {
    from {
      opacity: 0;
    }
  }
</style>
