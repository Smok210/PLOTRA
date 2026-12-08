<script lang="ts">
  // Verwaltung · Website: Einstieg in die Redaktion (Keystatic auf diesem Server, deploy/cms), Bilder und das Veröffentlichen auf
  // plotra.ai. Alle Seiten fragen das Passwort der Redaktion ab (Caddy).
  //
  // Darunter der Stand der Redaktion: letzte Veröffentlichung, Änderungen seitdem und das Ergebnis der Inhaltsprüfung. Die Daten
  // kommen direkt von den Redaktionsseiten derselben Adresse (/keystatic-veroeffentlichen/status und /pruefung). Weil diese hinter
  // dem Redaktionspasswort liegen, lädt die Seite sie erst auf Knopfdruck; danach merkt sie sich das und lädt beim nächsten Mal selbst.
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { fmtAgo, fmtDateTime, fmtNum } from './adminTypes';

  type Status = {
    eingerichtet: boolean;
    laeuft: boolean;
    ergebnis: string | null;
    zeit: string | null;
    seit: { name: string; zeit: string; stand: string } | null;
    veroeffentlichungen: { name: string; zeit: string; stand: string }[];
    geaendert: { pfad: string; art: string; name: string }[];
  };
  type Pruefung = {
    zeit: string;
    anzahl: { artikel: number; begriffe: number };
    fehler: unknown[];
    warnungen: unknown[];
    todos: unknown[];
    fehlendeLinks: unknown[];
  };

  const MERKER = 'plotra.admin.redaktionStand';
  const BASIS = '/keystatic-veroeffentlichen';

  let status = $state<Status | null>(null);
  let pruefung = $state<Pruefung | null>(null);
  let laedt = $state(false);
  let fehler = $state('');

  async function json<T>(pfad: string): Promise<T> {
    const r = await fetch(`${BASIS}${pfad}`, { cache: 'no-store', credentials: 'same-origin' });
    if (r.status === 401) throw new Error('Nicht angemeldet: Bitte einmal die Redaktion öffnen und mit dem Redaktionspasswort anmelden.');
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) throw new Error('Die Redaktion ist hier nicht erreichbar (nur auf dem Server).');
    return r.json() as Promise<T>;
  }

  async function laden() {
    laedt = true;
    fehler = '';
    try {
      // Stand zuerst (schnell), Prüfung danach (führt das Prüfskript aus, dauert einige Sekunden)
      status = await json<Status>('/status');
      pruefung = await json<Pruefung>('/pruefung');
      try {
        localStorage.setItem(MERKER, '1');
      } catch {
        /* ohne Speicher eben jedes Mal per Knopf */
      }
    } catch (e) {
      fehler = e instanceof Error ? e.message : String(e);
      try {
        localStorage.removeItem(MERKER);
      } catch {
        /* egal */
      }
    } finally {
      laedt = false;
    }
  }

  $effect(() => {
    let gemerkt = false;
    try {
      gemerkt = localStorage.getItem(MERKER) === '1';
    } catch {
      gemerkt = false;
    }
    if (gemerkt) void laden();
  });

  const geladen = $derived(!!status);
  const letzte = $derived(status?.seit ?? null);
  const geaendert = $derived(status?.geaendert ?? []);
  const ergebnisOk = $derived(!!status?.ergebnis && /^veröffentlicht/.test(status.ergebnis));
</script>

<div class="cards">
  <a class="card" href="/keystatic" target="_blank" rel="noopener">
    <Icon name="pencil" size={20} />
    <strong>Redaktion öffnen</strong>
    <span>Blog und Glossar auf Deutsch und Englisch bearbeiten; „Preview“ zeigt den Eintrag wie veröffentlicht. Gespeichertes landet jede Minute in Git.</span>
  </a>
  <a class="card" href="/keystatic-veroeffentlichen/bilder" target="_blank" rel="noopener">
    <Icon name="image" size={20} />
    <strong>Bilder</strong>
    <span>Titelbilder und Grafiken hochladen, Pfad kopieren; zeigt, wo ein Bild verwendet wird.</span>
  </a>
  <a class="card" href="/keystatic-veroeffentlichen" target="_blank" rel="noopener">
    <Icon name="upload" size={20} />
    <strong>Prüfen und veröffentlichen</strong>
    <span>Inhaltsprüfung mit Links in die Einträge, dann bauen und auf plotra.ai hochladen; Protokoll des letzten Laufs.</span>
  </a>
</div>

<section class="stand">
  <div class="kopf">
    <h2>Stand der Redaktion</h2>
    <Button variant="secondary" size="small" icon="refresh" loading={laedt} onclick={laden}>{geladen ? 'Aktualisieren' : 'Stand laden'}</Button>
  </div>

  {#if fehler}
    <p class="hinweis">{fehler}</p>
  {:else if !geladen && !laedt}
    <p class="muted">Zeigt letzte Veröffentlichung, Änderungen seitdem und das Ergebnis der Inhaltsprüfung. Fragt beim ersten Mal nach dem Redaktionspasswort.</p>
  {/if}

  {#if status}
    <div class="raster">
      <div class="feld">
        <h3>Letzte Veröffentlichung</h3>
        {#if letzte}
          <p class="wert">{fmtAgo(letzte.zeit)}</p>
          <p class="muted">{fmtDateTime(letzte.zeit)} · <span class="mono">{letzte.stand}</span></p>
        {:else}
          <p class="wert">–</p>
          <p class="muted">Noch nicht vom Server veröffentlicht.</p>
        {/if}
        {#if status.veroeffentlichungen.length > 1}
          <details class="verlauf">
            <summary>Frühere ({status.veroeffentlichungen.length - 1})</summary>
            <ul>
              {#each status.veroeffentlichungen.slice(1, 8) as v (v.name)}<li>{fmtDateTime(v.zeit)} <span class="mono">{v.stand}</span></li>{/each}
            </ul>
          </details>
        {/if}
        {#if status.laeuft}
          <p class="marke lauf">Veröffentlichen läuft gerade</p>
        {:else if status.ergebnis}
          <p class="marke" class:ok={ergebnisOk}>Letzter Lauf: {status.ergebnis}</p>
        {/if}
      </div>

      <div class="feld">
        <h3>Seitdem geändert</h3>
        <p class="wert">{fmtNum(geaendert.length)} {geaendert.length === 1 ? 'Eintrag' : 'Einträge'}</p>
        {#if geaendert.length}
          <ul class="liste">
            {#each geaendert.slice(0, 6) as g (g.pfad)}
              <li><span>{g.name}</span><em>{g.art}</em></li>
            {/each}
          </ul>
          {#if geaendert.length > 6}<p class="muted">und {geaendert.length - 6} weitere</p>{/if}
        {:else}
          <p class="muted">Alles ist veröffentlicht.</p>
        {/if}
      </div>

      <div class="feld">
        <h3>Inhaltsprüfung</h3>
        {#if pruefung}
          <ul class="zahlen">
            <li class:schlecht={pruefung.fehler.length > 0}><b>{fmtNum(pruefung.fehler.length)}</b> Fehler</li>
            <li><b>{fmtNum(pruefung.warnungen.length)}</b> Hinweise</li>
            <li><b>{fmtNum(pruefung.fehlendeLinks.length)}</b> Links auf fehlende Einträge</li>
            <li><b>{fmtNum(pruefung.todos.length)}</b> offene TODOs</li>
          </ul>
          <p class="muted">{fmtNum(pruefung.anzahl.artikel)} Artikel, {fmtNum(pruefung.anzahl.begriffe)} Begriffe geprüft</p>
          {#if pruefung.fehler.length}
            <p class="marke">Veröffentlichen ist gesperrt, bis die Fehler behoben sind.</p>
          {/if}
        {:else if laedt}
          <p class="muted">Prüfung läuft …</p>
        {/if}
        <a class="weiter" href="/keystatic-veroeffentlichen" target="_blank" rel="noopener">Zur Prüfung <Icon name="arrow-up-right" size={13} /></a>
      </div>
    </div>
  {/if}
</section>

<style>
  .verlauf {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .verlauf summary {
    cursor: pointer;
  }
  .verlauf ul {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
    max-width: 1000px;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px 16px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    color: var(--tinte);
    text-decoration: none;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .card:hover {
    border-color: var(--tinte-2);
  }
}
  .card strong {
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
  }
  .card span {
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }

  .stand {
    max-width: 1000px;
    margin-top: 16px;
    padding: 12px 16px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
  }
  .kopf {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 8px;
  }
  h2 {
    margin: 0;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .raster {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
    gap: 16px;
    margin-top: 8px;
  }
  .feld {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  h3 {
    margin: 0;
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  .wert {
    margin: 0;
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  p {
    margin: 0;
  }
  .muted {
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
  .mono {
    font-family: var(--font-family-mono);
    font-size: var(--p-schrift-12);
  }
  .hinweis {
    font-size: var(--p-schrift-13);
    padding: 8px 12px;
    border-radius: var(--p-radius-flaeche);
    background: var(--ui-warn-soft);
    color: var(--tinte);
  }
  .marke {
    align-self: flex-start;
    margin-top: 4px;
    font-size: var(--p-schrift-12);
    padding: 2px 8px;
    border-radius: var(--p-radius-bedien);
    background: var(--ui-warn-soft);
    color: var(--tinte);
  }
  .marke.ok {
    background: var(--frost-50);
  }
  .marke.lauf {
    background: var(--v-50);
  }
  .liste,
  .zahlen {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  .liste li {
    display: flex;
    gap: 8px;
    min-width: 0;
  }
  .liste li span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .liste em {
    margin-left: auto;
    font-style: normal;
    color: var(--tinte-2);
    flex-shrink: 0;
  }
  .zahlen b {
    display: inline-block;
    min-width: 2.2em;
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
  }
  .zahlen li.schlecht b {
    color: var(--tinte);
    box-shadow: inset 0 -2px 0 var(--sunrise-100);
  }
  .weiter {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-top: 8px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
</style>
