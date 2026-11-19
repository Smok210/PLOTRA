// Standort-Tool: Speicher – Berichtsblätter (je Projekt in den Änderungen, nicht im Rückgängig-Verlauf) und einzelnes
// Wiederherstellen ausgeblendeter/verschobener Vorschläge. Ohne Projekt (projectId null) wird nichts gesendet.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { siteMap } from './siteMap.svelte';
import { EMPTY_EDITS } from './siteMapTypes';
import { reportKey } from './siteMapReport';

describe('Speicher: Ausgabe und Bearbeiten', () => {
  beforeEach(() => {
    siteMap.close();
    siteMap.canEdit = true;
    siteMap.edits = EMPTY_EDITS;
    siteMap.mode = 'walk';
  });
  afterEach(() => siteMap.close());

  it('Grundauswahl, dann Blätter zu Fuß und mit dem Rad nebeneinander', () => {
    expect(siteMap.report.map(reportKey)).toEqual(['reach-walk', 'routes-walk', 'network']);
    siteMap.view = 'reach';
    siteMap.mode = 'bike';
    expect(siteMap.reportEntry()).toBeUndefined();
    expect(siteMap.addReportSheet()).toBe('added');
    expect(siteMap.report.map(reportKey)).toEqual(['reach-walk', 'reach-bike', 'routes-walk', 'network']);
    expect(siteMap.addReportSheet()).toBe('unchanged');
    siteMap.groups = ['green'];
    expect(siteMap.addReportSheet()).toBe('updated');
    expect(siteMap.reportEntry()?.groups).toEqual(['green']);
    siteMap.removeReportSheet('network');
    expect(siteMap.reportViews).toEqual(['reach', 'routes']);
    expect(siteMap.edits.report?.length).toBe(3);
  });

  it('Rückgängig nimmt Planänderungen zurück, nicht die Berichtsauswahl', () => {
    siteMap.removeShape('ax-1');
    siteMap.setReport([]);
    expect(siteMap.undoEdits()).toBe(true);
    expect(siteMap.edits.hidden).toEqual([]);
    expect(siteMap.edits.report).toEqual([]);
    expect(siteMap.redoEdits()).toBe(true);
    expect(siteMap.edits.hidden).toEqual(['ax-1']);
    expect(siteMap.edits.report).toEqual([]);
  });

  it('einen Vorschlag einzeln wiederherstellen, die übrigen Änderungen bleiben', () => {
    siteMap.removeShape('ax-1');
    siteMap.removeShape('gc-1');
    siteMap.moveShape('ax-2', [0, 0, 5, 5]);
    siteMap.restoreShape('ax-1');
    expect(siteMap.edits.hidden).toEqual(['gc-1']);
    expect(siteMap.edits.moved).toEqual({ 'ax-2': [0, 0, 5, 5] });
    siteMap.restoreShape('ax-2');
    expect(siteMap.edits.moved).toEqual({});
    // rückgängig machbar
    expect(siteMap.undoEdits()).toBe(true);
    expect(siteMap.edits.moved).toEqual({ 'ax-2': [0, 0, 5, 5] });
  });
});
