/*
 * Bewegtbilder der Startseite. Standbild (poster) immer aus der App, aufgenommen am 28.11.2026 im Projekt
 * Leipziger Straße 1, Variante 1. Das Video entsteht in Higgsfield zwischen zwei echten Standbildern derselben
 * Szene (Anleitung: higgsfield/CLIPS.md im Repo). Solange `videos` leer ist, zeigt die Seite nur das Standbild.
 */

export type ClipQuelle = { src: string; type: 'video/mp4' | 'video/webm' };

export type ClipEintrag = {
  poster: string;
  breite: number;
  hoehe: number;
  alt: string;
  /** beste Quelle zuerst (webm/AV1, dann mp4/H.264); leer = nur Standbild */
  videos: ClipQuelle[];
};

export const CLIPS = {
  /* K1: Holzmodell, Kamera dreht langsam um das Grundstück (Abschluss) */
  abschluss: {
    poster: '/img/clips/modell-holz.jpg',
    breite: 1920,
    hoehe: 1080,
    alt: 'Holzmodell der Umgebung an der Leipziger Straße, der U-förmige Entwurf in Weiß',
    videos: [],
  },
} satisfies Record<string, ClipEintrag>;
