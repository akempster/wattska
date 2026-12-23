/** The rider profile and trainer feel. */
import { computed } from '@preact/signals';
import { normaliseProfile, riderLook, type RiderProfile, type TrainerFeel } from '@neutron/core';
import { TacxFecTrainer } from '@neutron/devices';
import { api } from '../api.ts';
import { log } from './log.ts';
import { saveRiders } from './persist.ts';
import { updateActiveSetup } from './setups.ts';
import { devices, profile, profileIsDefault, ride } from './state.ts';

/** How this device's rider and bike look. */
export const myLook = computed(() => riderLook(profile.value));

export async function saveProfile(p: RiderProfile): Promise<void> {
  const clean = normaliseProfile(p);
  profile.value = clean;
  profileIsDefault.value = false;
  saveRiders('profile', clean);
  ride.value?.setProfile(clean);
  const t = devices.value.trainer;
  if (t instanceof TacxFecTrainer) t.configure(clean.riderMassKg, clean.bikeMassKg);
  try {
    await api.putProfile(clean);
  } catch (e) {
    log(`profile not saved to server (${(e as Error).message}); kept locally`);
  }
}

export function saveFeel(f: TrainerFeel): void {
  updateActiveSetup({ feel: f });
}
