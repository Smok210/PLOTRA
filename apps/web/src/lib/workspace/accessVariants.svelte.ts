// Erschließungsvarianten des Büros (Nutzer 29.11.2026, engine typologies.ts KX-…): freigegebene gehen beim Generieren in der App in
// die Projekteinstellungen der Engine (BlockPlanConfig.customFamilies) – wie auf dem Server beim Assistenten. Einmal je Sitzung geladen,
// nach einer Freigabe neu.
import { accessVariantApi } from '../api/endpoints';
import type { AccessVariant } from './accessVariants';

class OfficeAccessVariants {
  /** Kennungen der freigegebenen Varianten */
  active = $state<string[]>([]);
  private loaded = false;

  async load(force = false): Promise<void> {
    if (this.loaded && !force) return;
    this.loaded = true;
    try {
      this.active = (await accessVariantApi.list()).active;
    } catch {
      this.active = [];
    }
  }

  async setStatus(id: string, status: 'active' | 'off'): Promise<AccessVariant> {
    const v = await accessVariantApi.setStatus(id, status);
    await this.load(true);
    return v;
  }
}

export const officeAccessVariants = new OfficeAccessVariants();
