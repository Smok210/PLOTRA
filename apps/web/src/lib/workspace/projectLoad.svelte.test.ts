import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectLoad } from './projectLoad.svelte';

// Ladebild: wartet auf die Umgebungsgebäude, solange der Server sie nachweislich noch holt (Nutzer 04.12.2026)
describe('projectLoad', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    projectLoad.leave();
  });
  afterEach(() => vi.useRealTimers());

  const bisUmgebung = (id: string) => {
    projectLoad.begin(id);
    for (const s of ['project', 'scenario', 'scene', 'ground'] as const) projectLoad.done(s);
    projectLoad.start('context');
  };

  it('gibt den Arbeitsbereich nach 25 s frei, wenn die Umgebung ohne Meldung ausbleibt', () => {
    bisUmgebung('a');
    vi.advanceTimersByTime(24000);
    expect(projectLoad.open).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(projectLoad.open).toBe(false);
  });

  it('bleibt über 25 s hinaus, solange die Umgebung noch geholt wird, und schließt mit den Gebäuden', () => {
    bisUmgebung('b');
    projectLoad.extend();
    expect(projectLoad.fetching).toBe(true);
    vi.advanceTimersByTime(90000);
    expect(projectLoad.open).toBe(true);
    projectLoad.done('context');
    vi.advanceTimersByTime(2000);
    expect(projectLoad.open).toBe(false);
  });

  it('hat auch beim Holen eine Obergrenze', () => {
    bisUmgebung('c');
    projectLoad.extend();
    vi.advanceTimersByTime(181000);
    expect(projectLoad.open).toBe(false);
  });

  it('setzt das Holen beim nächsten Projekt zurück', () => {
    bisUmgebung('d');
    projectLoad.extend();
    projectLoad.leave();
    projectLoad.begin('e');
    expect(projectLoad.fetching).toBe(false);
  });
});
