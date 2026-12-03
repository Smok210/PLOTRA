// Besonnungsstudie (Nutzer 03.12.2026): stellt die Sonne der Szene nacheinander auf jeden Zeitpunkt der vier Stichtage
// und nimmt die aktuelle 3D-Ansicht auf; danach Sonnenstunden (21.3., ganzer Tag) und Himmelsanteil (VSC) als Overlay aus
// demselben Standpunkt und in derselben Zoomstufe. Aufgenommen wird der frei sichtbare Ausschnitt der Szene (captureArea, ohne
// den Streifen unter den Panels, 03.12.2026). Sonne und Analyse-Overlay der Szene werden danach wiederhergestellt.
import type * as THREE from 'three';
import type { SceneView } from './SceneView';
import { buildAnalysisOverlay, onTerrain, runAnalysis, type AnalysisResult, type Prism } from './sunAnalysis';
import { localTimeToUTC, sunDirectionENU, sunPosition } from '../solar';
import { matrixCell, rateStudy, studyDays, studyFigures, studyTimes, SUN_HOURS_DAY, utcOffset, type StudyDay, type StudyFigures, type StudyRating, type StudySettings } from '../workspace/sunStudy';
import type { Point2 } from '../types';

/** Analysebilder (Sonnenstunden, VSC) etwa 10:9 wie ihr Feld auf dem Folgeblatt (640 × 572); Zellen nach matrixCell, 432 px hoch */
const MAP = { w: 1000, h: 900 };
const CELL_H = 432;

export interface StudyShot {
  minutes: number;
  /** Sonnenhöhe in Grad; ≤ 0: Sonne unter dem Horizont, kein Bild */
  altitude: number;
  src: string | null;
}
export interface SunStudy {
  days: StudyDay[];
  times: number[];
  /** je Stichtag eine Zeile, je Zeitpunkt eine Spalte */
  shots: StudyShot[][];
  sunImg: string;
  vscImg: string;
  sunMax: number;
  figures: StudyFigures;
  rating: StudyRating;
  utc: number;
  year: number;
}

export interface StudyInput {
  prisms: Prism[];
  sites: Point2[][];
  lat: number;
  lon: number;
  settings: StudySettings;
  /** frei sichtbarer Teil des Canvas (CSS-px); null = ganzes Canvas */
  area?: { x: number; y: number; w: number; h: number } | null;
  onProgress?: (done: number) => void;
  cancelled?: () => boolean;
}

/** Sonnenauf- bis -untergang auf 15 min (Skala der Sonnenstunden = Tageslänge, buildAnalysisOverlay färbt bis res.max) */
function daylight(year: number, month: number, day: number, lat: number, lon: number): { from: number; to: number } {
  const up = (m: number) => sunPosition(localTimeToUTC(year, month, day, m, lon), lat, lon).altitude > 0;
  let from = -1;
  let to = -1;
  for (let m = 0; m <= 24 * 60; m += 15) {
    if (!up(m)) continue;
    if (from < 0) from = m;
    to = m;
  }
  return from < 0 ? { from: 0, to: 24 * 60 } : { from: Math.max(0, from - 15), to: Math.min(24 * 60, to + 15) };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export async function createSunStudy(view: SceneView, input: StudyInput): Promise<SunStudy | null> {
  const { lat, lon, settings } = input;
  const year = new Date().getFullYear();
  const days = studyDays(lat);
  const times = studyTimes(settings);
  const cell = { w: Math.round(CELL_H * matrixCell(times.length).aspect), h: CELL_H };
  const total = days.length * times.length + 2;
  let done = 0;
  const step = () => input.onProgress?.(++done / total);

  const restoreSun = view.saveSun();
  const restoreShadows = view.studyShadows();
  const prevOverlay = [...view.analysis.children] as THREE.Object3D[];
  view.analysis.clear();
  try {
    // 1) Schattenstände
    const shots: StudyShot[][] = [];
    for (const d of days) {
      const row: StudyShot[] = [];
      for (const m of times) {
        if (input.cancelled?.()) return null;
        const pos = sunPosition(localTimeToUTC(year, d.month, d.day, m, lon), lat, lon);
        let src: string | null = null;
        if (pos.altitude > 0) {
          view.setSun(sunDirectionENU(pos), true);
          src = view.captureArea(cell.w, cell.h, input.area ?? null, 'image/jpeg', 0.86);
        }
        row.push({ minutes: m, altitude: pos.altitude, src });
        step();
        await tick();
      }
      shots.push(row);
    }

    // 2) Sonnenstunden und Himmelsanteil aus demselben Standpunkt, Sonne hoch und ohne Schatten (die Farben tragen die Aussage)
    const extent = { w: view.extent.w, h: view.extent.h, cx: view.extentCenter.x, cy: view.extentCenter.y };
    // 3D-Gelände eingeschaltet: auf dem Gelände rechnen (Nutzer 03.12.2026)
    const g = onTerrain(input.prisms, view);
    const span = daylight(year, SUN_HOURS_DAY.month, SUN_HOURS_DAY.day, lat, lon);
    const noon = sunPosition(localTimeToUTC(year, lat >= 0 ? 5 : 11, 21, 12 * 60, lon), lat, lon);
    const analyse = async (mode: 'sun' | 'vsc'): Promise<{ res: AnalysisResult; img: string } | null> => {
      if (input.cancelled?.()) return null;
      const res = runAnalysis(mode, g.prisms, extent, { year, month: SUN_HOURS_DAY.month, day: SUN_HOURS_DAY.day, fromMinutes: span.from, toMinutes: span.to, lat, lon }, 4, g.terrain);
      view.analysis.clear();
      view.analysis.add(buildAnalysisOverlay(res, [0, 1], g.terrain));
      view.setSun(sunDirectionENU(noon), false);
      const img = view.captureArea(MAP.w, MAP.h, input.area ?? null, 'image/jpeg', 0.9);
      view.analysis.clear();
      step();
      await tick();
      return { res, img };
    };
    const sun = await analyse('sun');
    const vsc = sun && (await analyse('vsc'));
    if (!sun || !vsc) return null;

    const figures = studyFigures(sun.res, vsc.res, input.sites);
    return {
      days,
      times,
      shots,
      sunImg: sun.img,
      vscImg: vsc.img,
      sunMax: sun.res.max,
      figures,
      rating: rateStudy(figures),
      utc: utcOffset(lon),
      year
    };
  } finally {
    view.analysis.clear();
    for (const o of prevOverlay) view.analysis.add(o);
    restoreShadows();
    restoreSun();
    view.invalidate();
  }
}
