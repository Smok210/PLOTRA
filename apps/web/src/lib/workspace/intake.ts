// Übergabe aus der Grundstücksauswahl an den Arbeitsbereich (Dok. 88 §14): angehängte Planunterlagen bleiben nur im Speicher
// der Seite (die Navigation lädt die App nicht neu); nach einem Neuladen sind sie weg, die Beschreibung (sessionStorage) bleibt.
const pending = new Map<string, File[]>();

export const intakeFiles = {
  set(projectId: string, files: File[]) {
    if (files.length) pending.set(projectId, files);
  },
  /** Unterlagen holen und vergessen */
  take(projectId: string): File[] {
    const f = pending.get(projectId) ?? [];
    pending.delete(projectId);
    return f;
  }
};

/** Planunterlagen, die das Einlesen versteht */
export const PLAN_ACCEPT = '.pdf,application/pdf,image/png,image/jpeg';
export const isPlanFile = (f: File) => /\.(pdf|png|jpe?g)$/i.test(f.name) || /^(application\/pdf|image\/(png|jpeg))$/.test(f.type);

/**
 * Planunterlagen hochladen und im Steckbrief-Dialog lesen lassen (Claude, Dok. 75 Stufe 2); der Nutzer prüft und speichert dort.
 * Löst auf, wenn der Dialog geschlossen ist: true, wenn der Steckbrief danach Baugebiete hat.
 */
export async function readPlansFor(projectId: string, files: File[]): Promise<boolean> {
  const { bplan } = await import('./bplan.svelte');
  bplan.open(projectId);
  for (let i = 0; i < 100 && bplan.status === 'loading'; i++) await new Promise((r) => setTimeout(r, 100));
  const up = [];
  for (const f of files.slice(0, 4)) {
    const u = await bplan.upload(f);
    if (u) up.push(u);
  }
  if (!up.length) return false;
  await bplan.openForRead(up);
  return !!bplan.record?.zones.length;
}
