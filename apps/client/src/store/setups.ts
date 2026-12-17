/** Setups: named sets of trainer feel, stand-up prompts, controls and ride choices; each device picks its own. */
import { computed, signal } from '@preact/signals';
import {
  DEFAULT_FEEL,
  DEFAULT_SETUP,
  DEFAULT_STANDUP,
  normaliseSetups,
  type Setup,
  type StandUpSettings,
  type TrainerFeel,
} from '@neutron/core';
import { api } from '../api.ts';
import { log } from './log.ts';
import { loadLocal, saveLocal } from './persist.ts';
import { coach } from './rides.ts';
import { ride } from './state.ts';

/** Setups from this device's cache; the server copy replaces them in init(). */
function loadSetupsLocal(): Setup[] {
  try {
    const v = localStorage.getItem('neutron.setups');
    if (v) return normaliseSetups(JSON.parse(v));
  } catch {
    /* fall through */
  }
  // First run with setups: carry over this device's earlier settings and last ride choices.
  const last = (k: string) => localStorage.getItem(`neutron.${k}`) ?? undefined;
  return normaliseSetups([
    {
      ...DEFAULT_SETUP,
      feel: loadLocal('feel', DEFAULT_FEEL),
      standUp: loadLocal('standup', DEFAULT_STANDUP),
      ride: { ...DEFAULT_SETUP.ride, routeId: last('lastRoute'), mode: last('lastMode'), workoutId: last('lastWorkout') },
    },
  ]);
}

export const setups = signal<Setup[]>(loadSetupsLocal());
/** Which setup this device uses (each phone/laptop picks its own). */
export const activeSetupId = signal<string>(localStorage.getItem('neutron.activeSetup') ?? setups.value[0]!.id);
export const activeSetup = computed<Setup>(() => setups.value.find((s) => s.id === activeSetupId.value) ?? setups.value[0]!);
export const setupsSync = signal<'saved' | 'saving' | 'local'>('saved');

let pushTimer: ReturnType<typeof setTimeout> | null = null;

function storeSetups(list: Setup[], push = true): void {
  setups.value = list;
  saveLocal('setups', list);
  if (!push) return;
  localStorage.setItem('neutron.setupsDirty', '1');
  setupsSync.value = 'saving';
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushSetups(), 800);
}

async function pushSetups(): Promise<void> {
  pushTimer = null;
  try {
    const r = await api.putSetups(setups.value);
    setups.value = r.setups;
    saveLocal('setups', r.setups);
    localStorage.removeItem('neutron.setupsDirty');
    setupsSync.value = 'saved';
  } catch (e) {
    setupsSync.value = 'local';
    log(`setups not saved to server (${(e as Error).message}); kept on this device`);
  }
}

/** Replace or add a setup. */
export function saveSetup(next: Setup): void {
  const list = setups.value.some((s) => s.id === next.id)
    ? setups.value.map((s) => (s.id === next.id ? next : s))
    : [...setups.value, next];
  storeSetups(normaliseSetups(list));
  applySetup();
}

export function updateActiveSetup(patch: Partial<Setup>): void {
  saveSetup({ ...activeSetup.value, ...patch });
}

export function deleteSetup(id: string): void {
  if (setups.value.length <= 1) return;
  storeSetups(setups.value.filter((s) => s.id !== id));
  if (activeSetupId.value === id) activateSetup(setups.value[0]!.id);
}

export function activateSetup(id: string): void {
  activeSetupId.value = id;
  localStorage.setItem('neutron.activeSetup', id);
  applySetup();
}

/** Push the active setup's feel and stand-up settings into a ride in progress. */
function applySetup(): void {
  const s = activeSetup.value;
  if (ride.value) ride.value.feel = s.feel;
  if (coach) coach.settings = s.standUp;
}

/** Fetch setups from the server. Unsaved local edits win; a fresh server gets this device's setups. */
export async function syncSetups(): Promise<void> {
  try {
    const r = await api.getSetups();
    if (r.isDefault || localStorage.getItem('neutron.setupsDirty')) await pushSetups();
    else storeSetups(r.setups, false);
    if (!setups.value.some((s) => s.id === activeSetupId.value)) activateSetup(setups.value[0]!.id);
    applySetup();
  } catch (e) {
    setupsSync.value = 'local';
    log(`setups: ${(e as Error).message}`);
  }
}

/** Trainer feel and stand-up prompts belong to the active setup. */
export const feel = computed<TrainerFeel>(() => activeSetup.value.feel);
export const standUpSettings = computed<StandUpSettings>(() => activeSetup.value.standUp);

export function saveStandUp(s: StandUpSettings): void {
  updateActiveSetup({ standUp: s });
}
