/**
 * The phone's battery and heat, logged next to the 3D frame rate so a ride shows
 * whether a drop in fps came from the scene or from the phone throttling as it warms.
 * Battery comes from the browser (Battery Status API, Chromium only); heat only from
 * the Android shell app's Thermal plugin. Either may be missing: then it's left out.
 */

interface BatteryManagerLike {
  level: number;
  charging: boolean;
}

interface ThermalPlugin {
  status(): Promise<{ status: number; headroom?: number }>;
}

/** PowerManager.THERMAL_STATUS_* names. */
const HEAT = ['none', 'light', 'moderate', 'severe', 'critical', 'emergency', 'shutdown'];

export interface PhoneState {
  batteryPct?: number;
  charging?: boolean;
  /** Android thermal status 0–6 (none … shutdown). */
  heat?: number;
  /** Android's thermal headroom: 1 means throttling is about to start. */
  headroom?: number;
}

export function heatName(status: number): string {
  return HEAT[status] ?? `status ${status}`;
}

function thermalPlugin(): ThermalPlugin | undefined {
  const cap = (globalThis as { Capacitor?: { Plugins?: { Thermal?: ThermalPlugin } } }).Capacitor;
  return cap?.Plugins?.Thermal;
}

/** Battery and heat now; fields the device doesn't give are left out. Never throws. */
export async function readPhone(): Promise<PhoneState> {
  const out: PhoneState = {};
  try {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> };
    if (nav.getBattery) {
      const b = await nav.getBattery();
      out.batteryPct = Math.round(b.level * 100);
      out.charging = b.charging;
    }
  } catch {
    // No battery info here.
  }
  try {
    const t = await thermalPlugin()?.status();
    if (t && t.status >= 0) out.heat = t.status;
    if (t && typeof t.headroom === 'number' && Number.isFinite(t.headroom)) out.headroom = t.headroom;
  } catch {
    // Older shell app without the plugin.
  }
  return out;
}

/** "battery 81% charging · heat moderate (headroom 0.62)", or '' when nothing is known. */
export function describePhone(p: PhoneState): string {
  const parts: string[] = [];
  if (p.batteryPct != null) parts.push(`battery ${p.batteryPct}%${p.charging ? ' charging' : ''}`);
  if (p.heat != null) parts.push(`heat ${heatName(p.heat)}${p.headroom != null ? ` (headroom ${p.headroom.toFixed(2)})` : ''}`);
  return parts.join(' · ');
}
