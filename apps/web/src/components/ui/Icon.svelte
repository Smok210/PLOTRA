<script lang="ts" module>
  // Eigene, neutrale Strich-Icons (24×24). Redesign 25.11.2026: Schritte, Werkzeuge und Ebenen aus dem Lovable-Set
  // „ArchitectureIcon“ (20er-Raster, um 2 verschoben), gerade Enden und spitze Ecken, Strich 1,5.
  // Linienstärken (26.11.2026): der Strich skaliert nicht mit (vector-effect: non-scaling-stroke) – 1,5 sind 1,5 Bildschirm-
  // pixel bei jeder Icongröße (11–28 px). Zustände (Hover, aktiv, gewählt, deaktiviert) ändern nur die Farbe, nie die Stärke.
  export const ICONS: Record<string, string> = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
    minus: '<path d="M5 12h14"/>',
    fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    'chevron-up': '<path d="m18 15-6-6-6 6"/>',
    'chevron-right': '<path d="m9 18 6-6-6-6"/>',
    'chevron-left': '<path d="m15 18-6-6 6-6"/>',
    'arrow-up-right': '<path d="M7 17 17 7M8 7h9v9"/>',
    'arrow-right': '<path d="M5 12h14M13 6l6 6-6 6"/>',
    'arrow-left': '<path d="M19 12H5M11 18l-6-6 6-6"/>',
    'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>',
    'sort-asc': '<path d="M8 20V4M4 8l4-4 4 4M14 8h6M14 12h5M14 16h4"/>',
    'sort-desc': '<path d="M8 4v16M4 16l4 4 4-4M14 8h4M14 12h5M14 16h6"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9 9.5v10"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    'user-plus': '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6"/>',
    users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
    cloud: '<path d="M7 18a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/>',
    'cloud-check': '<path d="M7 18a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/><path d="m9.5 13 2 2 3.5-3.5"/>',
    'cloud-off': '<path d="M7 18a5 5 0 0 1-.6-9.96M10 5.3A6 6 0 0 1 18 9a4.5 4.5 0 0 1 2.4 8.1M3 3l18 18"/>',
    'cloud-sync': '<path d="M7 18a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/><path d="M10 12.5a2.5 2.5 0 0 1 4.3-1.2M14 15.5a2.5 2.5 0 0 1-4.3 1.2"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
    paperclip: '<path d="m20.5 11.5-8.3 8.3a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/>',
    upload: '<path d="M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    scenarios: '<rect x="5" y="9" width="14" height="11" rx="2"/><path d="M7 6h10M9 3h6"/>',
    chart: '<path d="M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
    layers: '<path transform="translate(2 2)" d="M2 6l8-4 8 4-8 4-8-4Zm0 4 8 4 8-4M2 14l8 4 8-4"/>',
    // Solar (Dok. 129): geneigtes Modulfeld mit Raster
    solar: '<path d="M3 19.5 6.5 9h14.5L17.5 19.5H3Zm1.7-5.25h14.6M11.3 9 9.4 19.5M16.1 9l-1.9 10.5M7 6.5V4M3.8 7.6 2.5 6.3M10.2 7.6l1.3-1.3"/>',
    sun: '<path transform="translate(2 2)" d="M10 6a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM10 1v2m0 14v2M1 10h2m14 0h2M3 3l2 2m10 10 2 2M3 17l2-2M15 5l2-2"/>',
    cursor: '<path transform="translate(2 2)" d="M4 2l12 7-6 2-3 6L4 2Z"/>',
    building: '<path transform="translate(2 2)" d="M3 6l7-4 7 4v8l-7 4-7-4V6Zm0 0 7 4 7-4M10 10v8"/>',
    zone: '<path d="M4 9 9 4h6l5 5v6l-5 5H9l-5-5z"/>',
    'draw-rect': '<path d="M5 8.5 16 4l3.5 8.5-11 4.5z"/><circle cx="5" cy="8.5" r="1.3"/><circle cx="16" cy="4" r="1.3"/><circle cx="19.5" cy="12.5" r="1.3"/>',
    'guide-line': '<path d="M3 20 21 4" stroke-dasharray="2.5 2.2"/><circle cx="8" cy="15.5" r="1.4"/><circle cx="16" cy="8.4" r="1.4"/>',
    polyline: '<path d="M4 18 9 9l5 6 6-9"/><circle cx="4" cy="18" r="1.4"/><circle cx="20" cy="6" r="1.4"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
    compass: '<path transform="translate(2 2)" d="M10 2l5 16-5-4-5 4 5-16Zm0 0v12"/>',
    palette: '<path d="M12 3a9 9 0 0 0 0 18c1.2 0 1.8-1 1.3-2-.6-1.3.2-2.5 1.6-2.5H17a4 4 0 0 0 4-4C21 7 17 3 12 3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
    more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    'eye-off': '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.9M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    ruler: '<path transform="translate(2 2)" d="M2 14 14 2l4 4L6 18l-4-4Zm4-4 2 2m1-5 2 2m1-5 2 2"/>',
    move: '<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
    rotate: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    eraser: '<path d="m7 21-4-4L14 6l6 6-9 9zM21 21H7M9.5 10.5l6 6"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    heart: '<path d="M12 20s-8-4.7-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.3 12 20 12 20z"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    chat: '<path d="M4.5 5.5h15v10.5h-8.5l-4.5 3.5v-3.5h-2z"/><path d="M8.5 9.5h7M8.5 12.5h4.5"/>',
    /* Zeichen der Marke „Farbfeld“ (01.12.2026): vier Baufeld-Ecken als Achskreuz, gefüllt; zugleich Symbol des KI-Assistenten */
    plotra: '<g fill="currentColor" stroke="none" transform="scale(0.75)"><path d="M17.2 14.8V1L20.4 11.6L31 14.8Z"/><path d="M17.2 14.8V1L20.4 11.6L31 14.8Z" transform="rotate(90 16 16)"/><path d="M17.2 14.8V1L20.4 11.6L31 14.8Z" transform="rotate(180 16 16)"/><path d="M17.2 14.8V1L20.4 11.6L31 14.8Z" transform="rotate(270 16 16)"/></g>',
    bot: '<path transform="translate(2 2)" d="M3 3h14v11H8l-5 4V3Z"/>',
    swap: '<path d="M7 7h13M16 3l4 4-4 4M17 17H4M8 13l-4 4 4 4"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
    cube: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
    tree: '<path transform="translate(2 2)" d="M10 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 10v5"/>',
    road: '<path transform="translate(2 2)" d="M5 2v16M15 2v16M10 2v3m0 3v4m0 3v3"/>',
    park: '<circle cx="12" cy="9" r="5"/><path d="M12 14v7M8 21h8"/>',
    // Vegetation (21.11.2026): Werkzeuggruppe, Park (Fläche mit Bäumen), Baumreihe (Linie mit Bäumen), Einzelbaum
    vegetation: '<path transform="translate(2 2)" d="M10 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 10v5"/>',
    // Geländemodellierung: ebene Fläche mit Böschung über Höhenlinien
    // Böschungsform der Geländemodellierung (07.12.2026): Plateau links, Böschung nach rechts unten
    'slope-straight': '<path d="M3 8h6l8 9h4"/>',
    'slope-smooth': '<path d="M3 8h6c4 0 4 9 8 9h4"/>',
    terrain: '<path d="M2 18h4l3-4h6l3 4h4"/><path d="M9 14h6" stroke-width="2.2"/><path d="M3 10c3-2 6-2 9 0s6 2 9 0" opacity=".55"/><path d="M12 4v6m-2-4 2-2 2 2"/>',
    'veg-park': '<path d="M3 8 8 4l13 3-2 13-15-2z"/><circle cx="9" cy="10" r="2"/><circle cx="15" cy="13" r="2"/><circle cx="9" cy="15.5" r="1.5"/>',
    'veg-row': '<path d="M3 20 21 4" stroke-dasharray="2 2.5"/><circle cx="6" cy="15" r="2.3"/><circle cx="12" cy="10" r="2.3"/><circle cx="18" cy="5" r="2.3"/>',
    'veg-tree': '<circle cx="12" cy="9" r="5.5"/><path d="M12 14.5V21M9 21h6"/><path d="m10 8 2 2 2-3" opacity=".6"/>',
    parking: '<path transform="translate(2 2)" d="M5 2h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3Zm3 13V6h3a3 3 0 0 1 0 6H8"/>',
    parcel: '<path transform="translate(2 2)" d="M3 14V4h13v12H7M3 17v-3h4v3H3M3 4l5 5M16 4l-5 5"/>',
    boundary: '<path d="M4 4h16v16H4z" stroke-dasharray="3 2"/>',
    globe: '<path transform="translate(2 2)" d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM2 10h16M10 2c-5 4-5 12 0 16 5-4 5-12 0-16Z"/>',
    satellite: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 15l5-5 4 4 3-3 6 6"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
    alert: '<path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18v.5"/>',
    'align-left': '<rect x="6" y="4" width="5" height="16" rx="1"/><path d="M4 3v18"/>',
    'align-center': '<rect x="9.5" y="4" width="5" height="16" rx="1"/><path d="M12 2v20"/>',
    'align-right': '<rect x="13" y="4" width="5" height="16" rx="1"/><path d="M20 3v18"/>',
    point: '<rect x="7" y="7" width="10" height="10" rx="1"/>',
    slab: '<rect x="3" y="9" width="18" height="6" rx="1"/>',
    lshape: '<path d="M5 4h5v10h9v5H5z"/>',
    ushape: '<path d="M4 5h5v9h6V5h5v14H4z"/>',
    oshape: '<path d="M4 4h16v16H4z"/><path d="M9 9h6v6H9z"/>',
    // Solitär: ein frei geformter Einzelbaukörper (unregelmäßiges Vieleck), im Stil der übrigen Bauform-Symbole nur der Umriss
    solitaire: '<path d="M8.5 4.5h7l4.5 6-2.5 9H8L4 11z"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
    camera: '<path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
    walk: '<path transform="translate(2 2)" d="M10 2a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM5 9l5-3 5 3M10 6v6m0 0-4 6m4-6 4 6"/>',
    play: '<path d="M7 5v14l11-7z"/>',
    // Standort-Tool (Dok. 59): Schritt, fünf Ansichten, Skizzierwerkzeuge, Rad
    'step-location': '<path transform="translate(2 2)" d="M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12ZM10 1v3m0 12v3M1 10h3m12 0h3M10 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"/>',
    'view-reach': '<circle cx="12" cy="12" r="3"/><path d="M12 3.5c5 0 8.5 3.6 8.5 8.5S17 20.5 12 20.5 3.5 17 3.5 12 7 3.5 12 3.5z" stroke-dasharray="3 2.5"/>',
    'view-routes': '<circle cx="5" cy="18" r="2"/><circle cx="19" cy="6" r="2"/><path d="M6.5 16.5 10 13h4l3.5-5.5"/>',
    'view-network': '<path d="M3 15 21 8"/><path d="m17 6 4 2-2 4"/><circle cx="12" cy="11.5" r="2.5"/><path d="M5 5c3 5 9 9 14 14" stroke-dasharray="1 3"/>',
    'view-layers': '<path d="m12 4 8.5 4-8.5 4-8.5-4z"/><path d="m3.5 12 8.5 4 8.5-4M3.5 16l8.5 4 8.5-4"/>',
    'sketch-arrow': '<path d="M4 18 18 6M11 6h7v7"/>',
    'sketch-line': '<path d="M3 17c5-9 11-9 18-10" stroke-dasharray="3 3"/>',
    'sketch-area': '<path d="M4 8 11 4l9 5-3 10H6z"/>',
    'sketch-text': '<path d="M5 6h14M12 6v13"/>',
    bike: '<circle cx="5.5" cy="16.5" r="3.5"/><circle cx="18.5" cy="16.5" r="3.5"/><path d="M5.5 16.5 9 9h6l3.5 7.5M9 9l3.5 7.5L15 9M8 6h3"/>',
    'step-site': '<path transform="translate(2 2)" d="M3 14V4h13v12H7M3 17v-3h4v3H3M3 4l5 5M16 4l-5 5"/>',
    'step-design': '<path transform="translate(2 2)" d="M3 6l7-4 7 4v8l-7 4-7-4V6Zm0 0 7 4 7-4M10 10v8"/>',
    // Organigramm (Dok. 121 N4): drei Bereiche als Kreise, verbunden
    'step-program': '<path transform="translate(2 2)" d="M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM14.5 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM12 12a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM8.4 5.4l4.2-1.2M7.4 8.1l3.4 4.4M14 5.8l-1 6.3"/>',
    'step-plans': '<path transform="translate(2 2)" d="M2 4h16v12H2V4Zm8 0v12M10 10h8"/>',
    'step-check': '<path transform="translate(2 2)" d="M3 2v16h15M6 14V9h2v5m3 0V5h2v9m3 0V2h2v12"/>',
    'step-compare': '<rect x="3" y="7" width="11" height="13" rx="1.5"/><path d="M8 7V5.5A1.5 1.5 0 0 1 9.5 4h10A1.5 1.5 0 0 1 21 5.5v10a1.5 1.5 0 0 1-1.5 1.5H14"/>',
    'polygon': '<path d="M5 7l9-3 6 7-5 9-10-3z"/><circle cx="5" cy="7" r="1.3"/><circle cx="20" cy="11" r="1.3"/><circle cx="5" cy="17" r="1.3"/>',
    'zone-site': '<path d="M4 8 10 4h7l3 6-3 9H7l-3-5z"/><circle cx="4" cy="8" r="1.3"/><circle cx="17" cy="4" r="1.3"/><circle cx="17" cy="19" r="1.3"/>',
    'zone-gen': '<path transform="translate(2 2)" d="M3 5h4M3 5v4m14-4h-4m4 0v4M3 15v-3m0 3h4m10 0h-4m4 0v-3M8 10h4m-2-2v4"/>',
    'zone-stats': '<path d="M4 8 10 4h7l3 6-3 9H7l-3-5z" stroke-dasharray="3 2.2"/><path d="M9.5 15v-2.5M12.5 15V9.5M15.5 15v-4"/>',
    'mode-whole': '<path d="M4 8 10 4h7l3 6-3 9H7l-3-5z"/><rect x="8" y="8.5" width="8.5" height="7" rx=".8"/>',
    'mode-subdivide': '<path d="M4 8 10 4h7l3 6-3 9H7l-3-5z"/><rect x="7.5" y="7.5" width="4" height="3.6" rx=".5"/><rect x="13" y="7.5" width="4" height="3.6" rx=".5"/><rect x="7.5" y="12.8" width="4" height="3.6" rx=".5"/><rect x="13" y="12.8" width="4" height="3.6" rx=".5"/>',
    // Wohnungsteilung eines Riegels: Umriss mit Trennwänden – das Zonen-Icon mit vier Kästchen lief im kleinen Knopf zu einem Fleck zu
    division: '<rect x="3.5" y="6.5" width="17" height="11"/><path d="M9.5 6.5v11M15 6.5v11M9.5 12H15"/>',
    'roof-flat': '<path d="M2 20h20M5 20v-9M19 20v-9M4 11h16"/>',
    'roof-gable': '<path d="M2 20h20M5 20v-8l7-6 7 6v8"/>',
    'roof-truncated': '<path d="M2 20h20M5 20v-8l3-2 1.5-3h5L16 10l3 2v8"/>',
    'roof-mono': '<path d="M2 20h20M5 20V7l14 5v8"/>',
    'roof-hip': '<path d="M2 20h20M5 20v-8l4-5h6l4 5v8"/>',
    'roof-halfhip': '<path d="M2 20h20M5 20v-8l5.5-5h3l5.5 5v8M10.5 7 12 4.5 13.5 7"/>',
    'roof-pyramid': '<path d="M2 20h20M5 20v-8l7-7 7 7v8M12 5v7"/>',
    'roof-foothip': '<path d="M2 20h20M5 20v-8l3-2.5h8l3 2.5v8M8 9.5 12 4l4 5.5"/>',
    'roof-aframe': '<path d="M2 20h20M4 20l8-16 8 16M8 20v-4h8v4"/>',
    'roof-mansard': '<path d="M2 20h20M5 20v-6l1.5-5L12 6l5.5 3 1.5 5v6"/>',
    'roof-mansardhip': '<path d="M2 20h20M5 20v-6l1.5-5h11l1.5 5v6M6.5 9 9.5 6h5l3 3"/>',
    'roof-barrel': '<path d="M2 20h20M5 20v-8M19 20v-8M5 12c0-6 14-6 14 0"/>',
    'roof-butterfly': '<path d="M2 20h20M5 20V7l7 5 7-5v13"/>',
    'roof-splitmono': '<path d="M2 20h20M5 20v-8l9-6v4l5-3v13"/>',
    'roof-sawtooth': '<path d="M2 20h20M4 20v-8l5-4v4l5-4v4l5-4v12"/>',
    'roof-parallel': '<path d="M2 20h20M4 20v-8l4-5 4 5 4-5 4 5v8"/>',
    'park-garage': '<path d="M2 9h20"/><rect x="4" y="12" width="16" height="8" rx="1.5" stroke-dasharray="2.5 2"/><path d="m9 3.5 3 3 3-3M12 6.5V2"/>',
    'park-surface': '<path d="M3 19h18M5 19v-8M10 19v-8M15 19v-8M20 19v-8"/>',
    'park-both': '<path d="M3 11h18M6 11V6M12 11V6M18 11V6"/><rect x="4" y="14" width="16" height="6" rx="1.5" stroke-dasharray="2.5 2"/>',
    'park-courtyard': '<path d="M3 20V5h5v10h8V5h5v15z"/><path d="M9.5 18h5" stroke-dasharray="2 1.5"/>',
    'keyboard': '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7.5 14h9"/>',
    'help': '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.5v.5M12 17h.01"/>',
    'setback': '<path transform="translate(2 2)" d="M6 6h8v8H6V6ZM2 6V2h4m8 0h4v4m0 8v4h-4M6 18H2v-4M2 10h2m12 0h2"/>',
    'context': '<path d="M2 20h20M4 20v-9l4-2 4 2v9M13 20V7l4-2.5L21 7v13"/>',
    'accent': '<path d="M2 20h20M5 20v-6M9.5 20v-6M14 20V4M18.5 20v-6"/>',
    'units': '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M10 5v14M3 12h7M15 12h6M15 12v7"/>',
    'target': '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".9"/>',
    'height': '<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>',
    'panel': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    'share': '<path transform="translate(2 2)" d="M10 13V2M6 6l4-4 4 4M3 10v8h14v-8"/>',
    // Lauf 2 (2026-11-10): Piktogramme für Maße, Regeln, Gelände, Grundriss-Ebenen und Ausgabe
    'pitch': '<path d="M3 20h18M6 20v-7l6-6.5 6 6.5v7"/><path d="M9.6 13a3.6 3.6 0 0 0-1.1-2.6"/>',
    'slope': '<path d="M3 19h18V8L3 19z"/><path d="M9 19a6 6 0 0 0-.9-3.1"/>',
    'elevation': '<path d="M3 18.5c3-.6 4.2-3.5 7-3.5s4 2.5 6.5 2.5 3-1 4.5-1.5M3 13c2.6-.8 4-4 7-4s4 2.2 6 2.2S19 10 21 9M5.5 7.5C7.3 6.7 8.3 5 10.2 5s3 1.2 4.8 1.2"/>',
    'relief': '<path d="M2 19 8.5 7.5l4 6.5 2.5-3.5L22 19z"/><path d="m8.5 7.5 1.3 5-1.8 2.5"/>',
    // Geländeanalysen (Planimetric-Ideen): Feuchte (Tropfen), Hochwasser (Wellen am Pegel), Wärme (Thermometer), Blau-Grün (Blatt über Welle)
    'wetness': '<path d="M12 3.5c3 3.6 5.5 6.9 5.5 10a5.5 5.5 0 0 1-11 0c0-3.1 2.5-6.4 5.5-10z"/><path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5"/>',
    'flood': '<path d="M3 16c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 4.5 0 3 1 4.5 0M3 20c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 4.5 0 3 1 4.5 0M12 4v8M9 9l3 3 3-3"/>',
    'heat': '<path d="M10 4.5a2 2 0 0 1 4 0v9.3a4 4 0 1 1-4 0z"/><path d="M12 10v6M18 6h2M18 10h2"/>',
    'bluegreen': '<path d="M5 13c0-5 4-8 14-9-.5 9-4 12-9 12-2 0-3.5-.8-4.4-2"/><path d="M5 13c2.5-1.5 5-3.5 8-6M3 20c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 4.5 0 3 1 4.5 0"/>',
    'dimension': '<path d="M3.5 6v12M20.5 6v12M6.5 12h11M9 9.5 6.5 12 9 14.5M15 9.5l2.5 2.5-2.5 2.5"/>',
    'block-side': '<rect x="5" y="3.5" width="14" height="11" rx="1"/><path d="M5 19.5h14M5 17.5v4M19 17.5v4"/>',
    'max-height': '<path d="M3 4h18" stroke-dasharray="2.5 2.2"/><path d="M3 20h18M7.5 20v-9h9v9M12 11V7M10 9l2-2 2 2"/>',
    'floors': '<path d="M4 20h16M7 20V5h10v15M7 10h10M7 15h10"/>',
    'floor-height': '<path d="M3 6h11M3 18h11M19 7.5v9M17 9.5l2-2 2 2M17 14.5l2 2 2-2"/>',
    'aisle': '<path d="M3.5 3.5v5M9 3.5v5M14.5 3.5v5M20 3.5v5M3.5 15.5v5M9 15.5v5M14.5 15.5v5M20 15.5v5"/><path d="M4 12h15M16.5 9.8 19 12l-2.5 2.2"/>',
    'spot-width': '<path d="M5.5 4v16M18.5 4v16"/><path d="M8.5 12h7M10.5 10 8.5 12l2 2M13.5 10l2 2-2 2"/>',
    'spot-depth': '<path d="M5.5 20V4h13v16"/><path d="M12 7.5v9M10 9.5l2-2 2 2M10 14.5l2 2 2-2"/>',
    'car': '<path d="M4 17v-3.5l2-5.5h12l2 5.5V17M4 13.5h16M4 17h16M5.5 17v2M18.5 17v2"/>',
    'basement': '<path d="M2 8h20M6 8v12h12V8M6 14h12M9 4.5h6"/>',
    'building-line': '<path d="M2.5 18h19" stroke-dasharray="2.5 2.2"/><rect x="3.5" y="9" width="5" height="9"/><rect x="10" y="5" width="5" height="13"/><rect x="16.5" y="11" width="4" height="7"/>',
    'stagger': '<path d="M2 20h20M4 20v-5.5h5v-4h5V6h5v14"/>',
    // Dok. 74 Stufe 3: Erschließung und Höhenbild als Bildsymbole
    'access-core': '<path transform="translate(2 2)" d="M2 17h4v-4h4V9h4V5h4V2M2 2v15h16"/>',
    'access-gallery': '<rect x="2.5" y="5.5" width="19" height="9" rx="1"/><path d="M8.5 5.5v9M15 5.5v9"/><path d="M2.5 18.5h19" stroke-dasharray="2 2"/>',
    'access-auto': '<rect x="2.5" y="6.5" width="19" height="11" rx="1"/><path d="M12 6.5v11" stroke-dasharray="2 2"/><path d="M9.5 10.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.4"/>',
    'access-corridor': '<rect x="2.5" y="5.5" width="19" height="13" rx="1"/><path d="M2.5 12h19" stroke-dasharray="2 2"/><path d="M8.5 5.5v13M15 5.5v13"/>',
    'height-mixed': '<path d="M2 20h20M4 20v-7h4v7M10 20V8h4v12M16 20v-9h4v9"/>',
    'height-even': '<path d="M2 20h20M4 20v-9h4v9M10 20v-9h4v9M16 20v-9h4v9"/>',
    'height-accent': '<path d="M2 20h20M4 20v-6h4v6M10 20V4h4v16M16 20v-6h4v6"/>',
    'height-rising': '<path d="M2 20h20M4 20v-5h4v5M10 20v-9h4v9M16 20V5h4v15"/>',
    'point-house': '<path d="M2 20h20M9 20V4h6v16M11.5 8h1M11.5 12h1M11.5 16h1"/>',
    'sky': '<path d="M3 19a9 9 0 0 1 18 0zM12 19v-9M12 19l6.4-6.4M12 19 5.6 12.6"/>',
    'overlap': '<rect x="4" y="4" width="11" height="11" rx="1"/><rect x="9" y="9" width="11" height="11" rx="1"/>',
    'flip': '<path d="M12 3v18" stroke-dasharray="2.5 2.2"/><path d="M9 7v10H3zM15 7v10h6z"/>',
    'ridge': '<rect x="4" y="6" width="16" height="12" rx="1"/><path d="M4 12h16"/>',
    'cap-height': '<path d="M3 20h18M5 20v-6l4-5h6l4 5v6"/><path d="M12 9V4.5M10.2 6.3 12 4.5l1.8 1.8"/>',
    'furniture': '<path d="M4 18v-6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2V18M4 14h16M4 18v2M20 18v2M7 9.5V7h4v2.5"/>',
    'daylight': '<rect x="3.5" y="9" width="9" height="11" rx="1"/><path d="M8 9v11M3.5 14.5h9"/><circle cx="17.5" cy="6.5" r="2.2"/><path d="M17.5 2.2v.6M21.8 6.5h-.6M20.5 3.5l-.4.4M15.7 8.3l-2.2 2.2"/>',
    'area': '<rect x="4.5" y="4.5" width="15" height="15" rx="1.5"/><path d="M4.5 12 12 4.5M4.5 19.5l15-15M12 19.5l7.5-7.5"/>',
    'facade': '<path transform="translate(2 2)" d="M3 2h14v16H3V2Zm3 3h2v3H6V5Zm6 0h2v3h-2V5ZM6 11h2v3H6v-3Zm6 0h2v3h-2v-3"/>',
    'labels': '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>',
    'north': '<path d="M12 3 18 20l-6-3.6L6 20z"/>',
    'layout': '<rect x="3" y="4.5" width="18" height="15" rx="1.5"/><path d="M3 9h18M12 9v10.5M12 14h9"/>',
    'print': '<path d="M7 8V4h10v4M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="6" rx="1"/>',
    'cad': '<path d="M4 20V8l8-4.5L20 8v12z"/><path d="M4 8l8 4.5L20 8M12 12.5V20"/>',
    'potential': '<path d="M3 17.5 12 21l9-3.5M3 17.5l9-3.5 9 3.5" stroke-dasharray="2.5 2.2"/><path d="M7.5 15.8V7.5L12 5.8l4.5 1.7v8.3L12 17.5z"/><path d="M7.5 7.5 12 9.2l4.5-1.7M12 9.2v8.3"/>',
    'mix': '<path transform="translate(2 2)" d="M2 3h7v14H2V3Zm7 0h9v7H9m0 0h9v7H9M5 7v6m8-7h2m-2 8h2"/>',
    'open-space': '<rect x="3.5" y="3.5" width="17" height="17" rx="2" stroke-dasharray="2.5 2.2"/><circle cx="9" cy="14" r="2.5"/><path d="M9 16.5V19M14.5 7.5h3v4h-3z"/>',
    google: '<path d="M21 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5.1a4.4 4.4 0 0 1-1.9 2.9v2.4h3.1c1.8-1.7 2.7-4.1 2.7-7z" fill="#4285F4" stroke="none"/><path d="M12 21.5c2.6 0 4.7-.9 6.3-2.3l-3.1-2.4c-.9.6-2 .9-3.2.9-2.5 0-4.6-1.7-5.3-3.9H3.5v2.5A9.5 9.5 0 0 0 12 21.5z" fill="#34A853" stroke="none"/><path d="M6.7 13.8a5.7 5.7 0 0 1 0-3.6V7.7H3.5a9.5 9.5 0 0 0 0 8.6z" fill="#FBBC05" stroke="none"/><path d="M12 6.3c1.4 0 2.6.5 3.6 1.4l2.7-2.7A9.5 9.5 0 0 0 3.5 7.7l3.2 2.5C7.4 8 9.5 6.3 12 6.3z" fill="#EA4335" stroke="none"/>',
    microsoft: '<rect x="3" y="3" width="8.5" height="8.5" fill="#F25022" stroke="none"/><rect x="12.5" y="3" width="8.5" height="8.5" fill="#7FBA00" stroke="none"/><rect x="3" y="12.5" width="8.5" height="8.5" fill="#00A4EF" stroke="none"/><rect x="12.5" y="12.5" width="8.5" height="8.5" fill="#FFB900" stroke="none"/>'
  };
</script>

<script lang="ts">
  interface Props {
    name: string;
    size?: number | string;
    strokeWidth?: number;
    class?: string;
    title?: string;
  }
  let { name, size = 18, strokeWidth = 1.5, class: cls = '', title }: Props = $props();
  const svg = $derived(ICONS[name] ?? ICONS.info);
</script>

<svg
  class="icon {cls}"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={strokeWidth}
  stroke-linecap="square"
  stroke-linejoin="miter"
  aria-hidden={title ? undefined : 'true'}
  role={title ? 'img' : undefined}
>
  {#if title}<title>{title}</title>{/if}
  {@html svg}
</svg>

<style>
  .icon {
    flex-shrink: 0;
    display: inline-block;
    vertical-align: middle;
  }
  /* gleiche Strichstärke bei jeder Größe: stroke-width gilt in Bildschirmpixeln */
  .icon :global(*) {
    vector-effect: non-scaling-stroke;
  }
</style>
