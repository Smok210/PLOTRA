// Gemeinsamer Zustand des Schritts „Grundrisse“ (Panel links ↔ Plan-Blatt über der Szene).
import { storage } from '../stores/ui';

export type PlanRefMode = 'off' | 'selection' | 'all';
export type PlanLayer = 'rooms' | 'labels' | 'furniture' | 'dimensions' | 'daylight' | 'roomColors';

class PlanState {
  buildingId = $state<string | null>(null);
  /** first apartment floor above a (commercial) ground floor */
  floor = $state(1);
  unitKey = $state<string | null>(null);
  /** plan sheet over the scene (false = look at the 3D model) */
  sheet = $state<boolean>(storage.get<boolean>('planSheet', true));
  layers = $state<Record<PlanLayer, boolean>>({ rooms: true, labels: true, furniture: false, dimensions: false, daylight: false, roomColors: storage.get<boolean>('planRoomColors', false) });

  /** Raumarten farbig (Schalter im Plan-Blatt); aus = alle Räume weiß */
  setRoomColors(v: boolean) {
    this.layers.roomColors = v;
    storage.set('planRoomColors', v);
  }

  /**
   * Kurznamen im Plan (r5, w28, d3, f1, W2 – dieselben, die der Assistent nennt, Dok. 113): aus, nur am Gewählten, immer.
   * Vorgabe „bei Auswahl“.
   */
  refs = $state<PlanRefMode>(storage.get<PlanRefMode>('planRefs', 'selection'));
  setRefs(v: PlanRefMode) {
    this.refs = v;
    storage.set('planRefs', v);
  }

  /** Bearbeitungsmodus des Plan-Blatts (Dok. 52); das Panel links kann ihn anfordern */
  editing = $state(false);

  setSheet(v: boolean) {
    this.sheet = v;
    storage.set('planSheet', v);
  }
}

export const plan = new PlanState();

/** features prepared in the UI, engine work follows (shown with a "soon" badge, never with made-up numbers) */
export const PLANNED = {
  furniture: true,
  woflv: true,
  dimensions: true,
  daylight: true,
  facade: true,
  pdf: false,
  dxf: false
} as const;
