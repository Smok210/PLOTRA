<script lang="ts" module>
  // Standort-Tool (Dok. 59): gemeinsame SVG-Definitionen des Plans – Piktogramme je Zielkategorie (24 × 24, Strich 2, runde
  // Enden, wie die App-Icons), Pfeilspitzen für Achsen, Grünzüge und Skizzen, Schraffur.
  // Alle Ids tragen das Präfix `uid` der Planinstanz (mehrere Pläne auf einer Seite, z. B. Blattexport).
  export const PICTOGRAMS: Record<string, string> = {
    kita: '<path d="M4 19.5h6.5V13H4zM13.5 19.5H20V13h-6.5zM8.75 13h6.5V6.5h-6.5z"/>',
    school: '<path d="M2 9.5 12 5l10 4.5L12 14z"/><path d="M6.5 11.8v4.4c3 2.2 8 2.2 11 0v-4.4"/>',
    school2: '<path d="M3 5.5c3-1 6-1 9 1 3-2 6-2 9-1V19c-3-1-6-1-9 1-3-2-6-2-9-1z"/><path d="M12 6.5V20"/>',
    cart: '<path d="M3 4.5h2.5l2.2 10.5h10.6l2.2-7.5H6.4"/><circle cx="9.5" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/>',
    bakery: '<path d="M4 17.5v-4C4 9.4 7.6 6.5 12 6.5s8 2.9 8 7v4z"/><path d="M9 10l1.2 3M12.5 9.5l.6 3.2M16 10.5l-.4 2.6"/>',
    drugstore: '<path d="M10 3h4v3l2 2.5V20a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V8.5L10 6z"/><path d="M8 12.5h8"/>',
    pharmacy: '<path d="M5.6 18.4a3.5 3.5 0 0 1 0-5l7.8-7.8a3.5 3.5 0 0 1 5 5l-7.8 7.8a3.5 3.5 0 0 1-5 0z"/><path d="M9.5 9.5l5 5"/>',
    health: '<path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z"/>',
    doctor: '<path d="M5 3.5v5a4 4 0 0 0 8 0v-5"/><path d="M9 12.5v2a5 5 0 0 0 10 0V12"/><circle cx="19" cy="10" r="2"/>',
    hospital: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M9 8v8M15 8v8M9 12h6"/>',
    rail: '<rect x="6" y="3.5" width="12" height="13" rx="3"/><path d="M6 10.5h12M8.5 20.5l1.5-4M15.5 20.5l-1.5-4"/><circle cx="9.5" cy="13.5" r=".6"/><circle cx="14.5" cy="13.5" r=".6"/>',
    tram: '<rect x="6" y="6.5" width="12" height="11" rx="2"/><path d="M12 3v3.5M9 3h6M6 12h12M8.5 21l1.5-3.5M15.5 21 14 17.5"/>',
    bus: '<rect x="4.5" y="3.5" width="15" height="14" rx="2.5"/><path d="M4.5 11h15M8 17.5V20M16 17.5V20"/>',
    car: '<path d="M4 16v-4l2-5h12l2 5v4z"/><path d="M4 12h16M6 16v2.5M18 16v2.5"/>',
    play: '<path d="M4 20.5 8.5 5h7L20 20.5M6.6 13h10.8"/><path d="M12 13v4.5"/>',
    sport: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17"/>',
    culture: '<path d="M3 9 12 4l9 5zM5.5 9.5v8.5M10 9.5v8.5M14 9.5v8.5M18.5 9.5v8.5M3 20.5h18"/>',
    cup: '<path d="M4 9.5h12v4a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H15.5M3 21h14M8 3.5c-.8 1 .8 2 0 3M12 3.5c-.8 1 .8 2 0 3"/>',
    tree: '<path d="M12 3.5c3.6 0 6 3 5.5 6.3 1.3.9 1.8 2.4 1.2 3.9-.6 1.5-2 2.3-3.6 2.3H8.9c-1.6 0-3-.8-3.6-2.3-.6-1.5-.1-3 1.2-3.9C6 6.5 8.4 3.5 12 3.5z"/><path d="M12 16v5"/>',
    forest: '<path d="M8 3.5 3.5 13h9zM8 13v6M16 6.5l-4 8.5h8zM16 15v4.5M3 20.5h18"/>',
    water: '<path d="M3 8c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0M3 13c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0M3 18c2-1.5 4-1.5 6 0s4 1.5 6 0 4-1.5 6 0"/>',
    loc: '<path d="M12 21s-6.5-6.2-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 14.8 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.3"/>'
  };
  /** Umriss des Pins (Spitze im Ursprung, 22 × 31 px) */
  export const PIN_PATH = 'M-10-30h20q2 0 2 2v18q0 2-2 2h-6l-4 8-4-8h-6q-2 0-2-2v-18q0-2 2-2z';
</script>

<script lang="ts">
  let { uid }: { uid: string } = $props();
</script>

<defs>
  {#each Object.entries(PICTOGRAMS) as [id, body] (id)}
    <symbol id="{uid}-i-{id}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
      {@html body}
    </symbol>
  {/each}
  <marker id="{uid}-arr-accent" viewBox="0 0 10 10" refX="4" refY="5" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
    <path d="M0 0 10 5 0 10z" class="mk-accent" />
  </marker>
  <marker id="{uid}-arr-accent-s" viewBox="0 0 10 10" refX="4" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
    <path d="M0 0 10 5 0 10z" class="mk-accent" />
  </marker>
  <marker id="{uid}-arr-green" viewBox="0 0 10 10" refX="3" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
    <path d="M0 0 10 5 0 10z" class="mk-green" />
  </marker>
  <marker id="{uid}-arr-ink" viewBox="0 0 10 10" refX="3" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
    <path d="M0 0 10 5 0 10z" class="mk-ink" />
  </marker>
  <pattern id="{uid}-hatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
    <line x1="0" y1="0" x2="0" y2="6" class="hatch-l" />
  </pattern>
</defs>
