/*
 * Aufnahmen aus der App (Dok. 101). Seit 1.12. abends zeigt die Seite nur nachgebaute Szenen (Code); die Aufnahmen dienen als Vorlage.
 * Aufnahmen aus der App: kurze, stumme Schleifen der echten Oberfläche mit der Beispielstudie
 * Leipziger Straße 1. Dateien liegen unter public/video/<name>-<sprache>.mp4 und …-<sprache>.webp (Standbild), erzeugt mit
 * scripts/aufnahmen.mjs. Nur Namen, die hier stehen, werden als Video gezeigt; sonst zeigt die Seite die nachgebaute Szene.
 */
export type ClipName =
  | 'hero' | 'ablauf-0' | 'ablauf-1' | 'ablauf-2' | 'ablauf-3' | 'ablauf-4'
  | 'werkzeug-ebenen' | 'werkzeug-standort' | 'werkzeug-generator' | 'werkzeug-sonne' | 'werkzeug-fassaden' | 'werkzeug-umgebung'
  | 'werkzeug-visualisierung' | 'werkzeug-parken';

/** Vorhandene Aufnahmen je Sprache (wird vom Aufnahmeskript gepflegt) */
export const CLIPS: Partial<Record<ClipName, ('de' | 'en')[]>> = {};
