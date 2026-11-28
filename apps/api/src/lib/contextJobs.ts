/**
 * Laufende Hintergrundjobs für die Kontextgebäude je Projekt (LoD2, OSM-/Overture-Lücken; `routes/project.ts`). Der Assistent
 * wartet beim Einstieg per Chat darauf, sonst kennt er den Bestand auf dem Grundstück noch nicht (Live-Test 28.11.2026,
 * Leipziger Str. 1: das amtliche 3D-Modell braucht beim ersten Mal länger als das Anlegen).
 */
export const contextJobs = new Map<string, Promise<void>>();

/**
 * Höchstens `ms` warten, bis die Kontextgebäude des Projekts da sind: Kontext fertig (`ready()`), kein Job mehr offen. Jobs startet
 * der Abruf der App (`GET /project/:id/context`), die nachfragt, solange etwas aussteht.
 */
export async function awaitContextJob(projectId: string, ms: number, ready: () => boolean = () => true): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const job = contextJobs.get(projectId);
    if (job) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([job.catch(() => undefined), new Promise<void>((r) => (timer = setTimeout(r, Math.max(0, end - Date.now()))))]);
      clearTimeout(timer);
      continue;
    }
    if (ready()) return;
    await new Promise((r) => setTimeout(r, 400));
  }
}
