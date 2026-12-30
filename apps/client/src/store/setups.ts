/** Setups: named sets of trainer feel, stand-up prompts, controls and ride choices; each device picks its own. */
import { computed, signal } from '@preact/signals';
import {
  normaliseSetups,
  type Setup,
  type StandUpSettings,
  type TrainerFeel,
} from '@wattska/core';
import { api } from '../api.ts';
import { riderKey } from '../rider.ts';
import { log } from './log.ts';
import { saveRiders } from './persist.ts';
import { coach } from './rides.ts';
import { ride } from './state.ts';

/** Setups from this device's cache; the server copy replaces them in init(). */
function loadSetupsLocal(): Setup[] {
  try {
    const v = localStorage.getItem(riderKey('setups'));
    if (v) return normaliseSetups(JSON.parse(v));
  } catch {
    /* fall through */
  }
  return normaliseSetups(null);
}

export const setups = signal<Setup[]>(loadSetupsLocal());
/** Which setup this device uses (each phone/laptop picks its own). */
export const activeSetupId = signal<string>(localStorage.getItem(riderKey('activeSetup')) ?? setups.value[0]!.id);
export const activeSetup = computed<Setup>(() => setups.value.find((s) => s.id === activeSetupId.value) ?? setups.value[0]!);
export const setupsSync = signal<'saved' | 'saving' | 'local'>('saved');

let pushTimer: ReturnType<typeof setTimeout> | null = null;

function storeSetups(list: Setup[], push = true): void {
  setups.value = list;
  saveRiders('setups', list);
  if (!push) return;
  localStorage.setItem(riderKey('setupsDirty'), '1');
  setupsSync.value = 'saving';
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushSetups(), 800);
}

let pushing: Promise<void> | null = null;
/** One save at a time, so an older one can't reach the server last. */
const pushSetups = (): Promise<void> => (pushing ??= sendSetups().finally(() => (pushing = null)));

async function sendSetups(): Promise<void> {
  try {
    for (;;) {
      if (pushTimer) clearTimeout(pushTimer);
      pushTimer = null;
      const sent = setups.value;
      const r = await api.putSetups(sent);
      // Edited while it was on its way: the answer is out of date, so keep the edit and send that.
      if (setups.value !== sent) continue;
      setups.value = r.setups;
      saveRiders('setups', r.setups);
      localStorage.removeItem(riderKey('setupsDirty'));
      setupsSync.value = 'saved';
      return;
    }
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
  localStorage.setItem(riderKey('activeSetup'), id);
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
    if (r.isDefault || localStorage.getItem(riderKey('setupsDirty'))) await pushSetups();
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
