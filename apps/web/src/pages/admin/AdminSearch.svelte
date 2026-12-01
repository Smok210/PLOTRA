<script lang="ts">
  // Schnellsuche der Verwaltung (Seitenleiste): Nutzer nach E-Mail, Name oder ID und Projekte nach Name, Ort oder ID.
  // Pfeiltasten wählen, Enter öffnet, Escape schließt; „/“ springt von überall in der Verwaltung ins Feld.
  import { adminApi, type AdminSearchResult } from '../../lib/api/admin';
  import { navigate } from '../../lib/router';
  import { PLAN_LABEL } from './adminTypes';

  let { onpick }: { onpick?: () => void } = $props();

  let q = $state('');
  let ergebnis = $state<AdminSearchResult | null>(null);
  /** Suchtext, zu dem `ergebnis` gehört (Enter nur, wenn er zur Eingabe passt) */
  let ergebnisFuer = $state('');
  let offen = $state(false);
  let aktiv = $state(0);
  let feld = $state<HTMLInputElement | null>(null);

  type Treffer = { href: string; titel: string; zusatz: string };
  const treffer = $derived<Treffer[]>(
    ergebnis
      ? [
          ...ergebnis.users.map((u) => ({ href: `/admin/users?u=${u.id}`, titel: u.email, zusatz: [u.name, PLAN_LABEL[u.plan] ?? u.plan, u.status !== 'ACTIVE' ? 'gesperrt' : ''].filter(Boolean).join(' · ') })),
          ...ergebnis.projects.map((p) => ({ href: `/admin/projects?p=${p.id}`, titel: p.name, zusatz: [p.city, p.owner, p.deleted ? 'gelöscht' : ''].filter(Boolean).join(' · ') }))
        ]
      : []
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  // jede Änderung der Eingabe (und jede Auswahl) macht laufende Anfragen ungültig
  let lauf = 0;
  $effect(() => {
    const text = q.trim();
    const nr = ++lauf;
    clearTimeout(timer);
    if (text.length < 2) {
      ergebnis = null;
      offen = false;
      return;
    }
    timer = setTimeout(async () => {
      try {
        const r = await adminApi.search(text);
        if (nr === lauf) {
          ergebnis = r;
          ergebnisFuer = text;
          aktiv = 0;
          offen = true;
        }
      } catch {
        /* Suche ist Komfort: Fehler still */
      }
    }, 200);
    return () => clearTimeout(timer);
  });

  function oeffnen(t: Treffer | undefined) {
    if (!t) return;
    lauf++;
    navigate(t.href);
    q = '';
    ergebnis = null;
    offen = false;
    onpick?.();
  }

  function taste(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      aktiv = Math.max(0, Math.min(treffer.length - 1, aktiv + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      aktiv = Math.max(0, aktiv - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // nur Treffer zur aktuellen Eingabe in der offenen Liste (nicht die einer früheren Teileingabe)
      if (offen && ergebnisFuer === q.trim()) oeffnen(treffer[aktiv]);
    } else if (e.key === 'Escape') {
      offen = false;
      feld?.blur();
    }
  }

  // „/“ fokussiert die Suche, außer beim Tippen in einem Feld
  $effect(() => {
    const kurz = (e: KeyboardEvent) => {
      const ziel = e.target as HTMLElement | null;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || ziel?.closest('input, textarea, select, [contenteditable="true"]')) return;
      // Seitenleiste zugeklappt (schmale Fenster): Feld nicht sichtbar → Taste nicht abfangen
      if (!feld || feld.getBoundingClientRect().right <= 0) return;
      e.preventDefault();
      feld?.focus();
    };
    window.addEventListener('keydown', kurz);
    return () => window.removeEventListener('keydown', kurz);
  });
</script>

<div class="suche">
  <input
    bind:this={feld}
    bind:value={q}
    type="search"
    placeholder="Suchen (/)"
    aria-label="Nutzer oder Projekt suchen"
    role="combobox"
    aria-expanded={offen && treffer.length > 0}
    aria-controls="admin-suche-liste"
    aria-autocomplete="list"
    onkeydown={taste}
    onfocus={() => (offen = !!ergebnis)}
    onblur={() => setTimeout(() => (offen = false), 150)}
  />
  {#if offen && ergebnis}
    <ul id="admin-suche-liste" role="listbox" class="liste">
      {#each treffer as t, i (t.href)}
        <li role="option" aria-selected={i === aktiv}>
          <button type="button" class:aktiv={i === aktiv} onmousedown={(e) => e.preventDefault()} onclick={() => oeffnen(t)}>
            <span class="art">{t.href.includes('/users') ? 'Nutzer' : 'Projekt'}</span>
            <strong>{t.titel}</strong>
            {#if t.zusatz}<span class="zusatz">{t.zusatz}</span>{/if}
          </button>
        </li>
      {:else}
        <li class="leer">Nichts gefunden.</li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .suche {
    position: relative;
    margin: 4px 0 10px;
  }
  input {
    width: 100%;
    box-sizing: border-box;
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-flaeche);
    background: var(--white);
    color: var(--tinte);
    font: inherit;
    font-size: var(--p-schrift-13);
  }
  .liste {
    position: absolute;
    z-index: 20;
    left: 0;
    right: 0;
    top: calc(100% + 4px);
    margin: 0;
    padding: 4px;
    list-style: none;
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-flaeche);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
    max-height: 360px;
    overflow: auto;
    min-width: 260px;
  }
  button {
    all: unset;
    box-sizing: border-box;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 6px 8px;
    border-radius: var(--p-radius-flaeche);
    cursor: pointer;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  button.aktiv {
    background: var(--v-50);
  }
  @media (hover: hover) and (pointer: fine) {
  button:hover {
    background: var(--v-50);
  }
}
  button:focus-visible {
    outline: 2px solid var(--focus-ring-color);
  }
  strong {
    font-weight: var(--p-gewicht-betont);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .art {
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .zusatz {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .leer {
    padding: 8px;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
</style>
