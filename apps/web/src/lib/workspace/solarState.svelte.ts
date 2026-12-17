// Gemeinsamer Zustand Solar Stufe 2 (Dok. 129 §4–5) für Reiter, Prüfzeile und Szene: PVGIS-Erträge des Projekts, Verschattung je
// Dachfläche und ob die Ebene in 3D zu sehen ist (Reiter offen). Die Verschattung rechnet im Browser (Höhenraster wie die
// Sonnenstudie) und wird nur neu gerechnet, wenn sich Baukörper oder Umgebung ändern.
import { environmentApi } from '../api/endpoints';
import type { SunPrism } from '@plotra/engine/sun';
import type { RoofFace, SolarRacking } from './solar';
import type { PlacedModule } from './solarLayout';
import { orientationsFor, shadedKwh, shadingOf, specificOf, yieldTable, type SolarYieldResponse } from './solarYield';

class SolarState {
  /** Reiter offen: Dachflächen in 3D gefärbt, Klick schaltet Flächen */
  active = $state(false);
  /** Erträge aus PVGIS (null: noch nicht geladen oder ausgefallen) */
  yields = $state.raw<SolarYieldResponse | null>(null);
  loading = $state(false);
  /** Anfrage an PVGIS ist fehlgeschlagen oder unvollständig: Näherung */
  approx = $state(false);
  /** freier Anteil der Direktstrahlung je Fläche */
  shade = $state.raw<Map<string, number> | null>(null);
  shading = $state(false);
  /** was die Szene zeigt (vom Reiter gesetzt): Flächen mit Ertrag, belegte und ausgeschaltete */
  view = $state.raw<{ faces: readonly RoofFace[]; used: ReadonlyMap<string, readonly PlacedModule[]>; excluded: ReadonlySet<string>; colorBy: 'modules' | 'yield' } | null>(null);
  /** Module in 3D realistisch oder nach Ertrag gefärbt */
  colorBy = $state<'modules' | 'yield'>('modules');
  private yieldKey = '';
  private shadeInput: unknown = null;
  private shadeToken = 0;

  /** Erträge für die Ausrichtungen der Flächen holen (nur neue Ausrichtungen lösen eine Anfrage aus) */
  async ensureYields(projectId: string, faces: readonly RoofFace[], racking: SolarRacking): Promise<void> {
    const want = orientationsFor(faces, racking);
    const have = yieldTable(this.yields);
    const key = `${projectId}|${want.map((o) => `${o.tilt},${o.azimuth}`).sort().join(';')}`;
    if (key === this.yieldKey) return;
    if (this.yields && this.yieldKey.startsWith(`${projectId}|`) && want.every((o) => have?.has(`${o.tilt},${o.azimuth}`))) {
      this.yieldKey = key;
      return;
    }
    if (!this.yieldKey.startsWith(`${projectId}|`)) {
      this.yields = null;
      this.approx = false;
    }
    this.yieldKey = key;
    if (!want.length) return;
    this.loading = true;
    try {
      const r = await environmentApi.solarYield(projectId, want);
      if (key !== this.yieldKey) return;
      const prev = this.yields?.yields ?? [];
      const merged = new Map([...prev, ...r.yields].map((y) => [`${y.tilt},${y.azimuth}`, y]));
      this.yields = { ...r, yields: [...merged.values()] };
      this.approx = !r.complete;
    } catch {
      if (key === this.yieldKey) this.approx = true;
    } finally {
      if (key === this.yieldKey) this.loading = false;
    }
  }

  /** Verschattung neu rechnen, wenn sich eine Eingabe (Baukörper, Umgebung; verglichen nach Identität) geändert hat; nach kurzer Pause */
  scheduleShade(inputs: readonly unknown[], faces: readonly RoofFace[], prisms: () => SunPrism[], lat: number, lon: number): void {
    const prev = this.shadeInput as readonly unknown[] | null;
    if (prev && prev.length === inputs.length && prev.every((x, i) => x === inputs[i])) return;
    this.shadeInput = inputs;
    const token = ++this.shadeToken;
    this.shading = true;
    setTimeout(() => {
      if (token !== this.shadeToken) return;
      try {
        this.shade = shadingOf(faces, prisms(), { lat, lon });
      } catch {
        this.shade = null;
      } finally {
        if (token === this.shadeToken) this.shading = false;
      }
    }, 120);
  }

  /** spezifischer Ertrag je Fläche nach Verschattung; ohne Erträge die Näherung */
  kwhOf(racking: SolarRacking, lat: number): (f: RoofFace) => number {
    const table = yieldTable(this.yields);
    const shade = this.shade;
    return (f) => shadedKwh(specificOf(f, racking, table, lat).kwh, shade?.get(f.id));
  }

  /** Projektwechsel: alles verwerfen */
  reset(): void {
    this.yields = null;
    this.yieldKey = '';
    this.approx = false;
    this.shade = null;
    this.shadeInput = null;
    this.shadeToken++;
    this.shading = false;
  }
}

export const solarState = new SolarState();
