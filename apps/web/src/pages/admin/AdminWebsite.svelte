<script lang="ts">
  // Verwaltung · Website: Einstieg in die Redaktion (Keystatic auf diesem Server, deploy/cms) und das Veröffentlichen auf
  // plotra.ai. Beide Seiten fragen das Passwort der Redaktion ab (Caddy).
  import Icon from '../../components/ui/Icon.svelte';
</script>

<div class="cards">
  <a class="card" href="/keystatic" target="_blank" rel="noopener">
    <Icon name="pencil" size={20} />
    <strong>Redaktion öffnen</strong>
    <span>Blog und Glossar auf Deutsch und Englisch bearbeiten. Gespeichertes landet jede Minute in Git.</span>
  </a>
  <a class="card" href="/keystatic-veroeffentlichen" target="_blank" rel="noopener">
    <Icon name="upload" size={20} />
    <strong>Website veröffentlichen</strong>
    <span>Stand der Redaktion prüfen, bauen und auf plotra.ai hochladen; Ergebnis und Protokoll des letzten Laufs.</span>
  </a>
</div>

<style>
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
    max-width: 760px;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 16px 18px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    color: var(--tinte);
    text-decoration: none;
    transition: border-color 160ms var(--kurve);
  }
  .card:hover {
    border-color: var(--tinte-2);
  }
  strong {
    font-size: 15px;
    font-weight: 600;
  }
  span {
    font-size: 13px;
    color: var(--tinte-2);
    line-height: 1.45;
  }
</style>
