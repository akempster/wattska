/** The rider profile and trainer feel. */
import { computed } from '@preact/signals';
import { normaliseProfile, riderLook, SHARED_PROFILE_FIELDS, type RiderProfile, type TrainerFeel } from '@neutron/core';
import { TacxFecTrainer } from '@neutron/devices';
import { api } from '../api.ts';
import { log } from './log.ts';
import { saveRiders } from './persist.ts';
import { updateActiveSetup } from './setups.ts';
import { devices, profile, profileIsDefault, ride } from './state.ts';

/** How this device's rider and bike look. */
export const myLook = computed(() => riderLook(profile.value));

/** Uses a profile everywhere on this device. */
function adopt(p: RiderProfile): void {
  profile.value = p;
  profileIsDefault.value = false;
  saveRiders('profile', p);
  ride.value?.setProfile(p);
  const t = devices.value.trainer;
  if (t instanceof TacxFecTrainer) t.configure(p.riderMassKg, p.bikeMassKg);
}

let saving = 0;

export async function saveProfile(p: RiderProfile): Promise<void> {
  const clean = normaliseProfile(p);
  const before = profile.value;
  adopt(clean);
  saving++;
  try {
    const r = await api.putProfile(clean, SHARED_PROFILE_FIELDS.filter((f) => clean[f] !== before[f]));
    // The server may know a newer weight from Nucleus than this device does.
    if (saving === 1 && profile.value === clean && SHARED_PROFILE_FIELDS.some((f) => r.profile[f] !== clean[f])) adopt(r.profile);
  } catch (e) {
    log(`profile not saved to server (${(e as Error).message}); kept locally`);
  } finally {
    saving--;
  }
}

/** The server's profile, which another device or Nucleus may have changed. Quietly does nothing offline. */
export async function refreshProfile(): Promise<void> {
  const before = profile.value;
  try {
    const p = await api.getProfile();
    // Not over something changed here meanwhile.
    if (!p.isDefault && !saving && profile.value === before && JSON.stringify(p.profile) !== JSON.stringify(before)) adopt(p.profile);
  } catch {
    /* offline: the one kept here will do */
  }
}

export function saveFeel(f: TrainerFeel): void {
  updateActiveSetup({ feel: f });
}
