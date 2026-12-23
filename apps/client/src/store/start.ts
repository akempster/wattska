/** Starting the app: recover a crashed ride, sync with the server, send what is waiting. */
import { type RideRecord, SHARED_PROFILE_FIELDS } from '@neutron/core';
import { api } from '../api.ts';
import { BUILD } from '../build.ts';
import { kv } from '../idb.ts';
import { refreshExploration } from './exploring.ts';
import { syncPlace } from './freeRide.ts';
import { connectKnown, KNOWN_TRY_EVERY_MS } from './known.ts';
import { refreshRoutes, refreshWorkouts } from './library.ts';
import { log } from './log.ts';
import { saveRiders } from './persist.ts';
import { refreshProfile } from './profile.ts';
import { refreshCareer } from './rewards.ts';
import { uploadPending, uploadTestRide } from './saving.ts';
import { checkServer, serverOnline } from './server.ts';
import { syncSetups } from './setups.ts';
import { profile, profileIsDefault, recovery, ride } from './state.ts';
import { autoTrace, startTrace } from './tracing.ts';

export async function init(): Promise<void> {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  const active = await kv.get<RideRecord>('active-ride');
  if (active && active.samples.length > 0) recovery.value = active;
  console.info(`Neutron app ${BUILD.version}`);
  if (autoTrace.value) startTrace();
  await checkServer();
  void connectKnown();
  setInterval(() => void connectKnown(), KNOWN_TRY_EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !ride.value) void checkServer().then((ok) => (ok ? refreshProfile() : undefined));
  });
  if (serverOnline.value) {
    try {
      const p = await api.getProfile();
      if (!p.isDefault) {
        profile.value = p.profile;
        profileIsDefault.value = false;
        saveRiders('profile', p.profile);
      } else if (!profileIsDefault.value) {
        await api.putProfile(profile.value, SHARED_PROFILE_FIELDS); // push local profile to a fresh server
      }
    } catch (e) {
      log(`profile: ${(e as Error).message}`);
    }
    await syncSetups();
    await refreshRoutes();
    await refreshWorkouts();
    await syncPlace();
    await refreshExploration();
    // Retry any uploads that failed earlier.
    for (const k of await kv.keys()) {
      if (!k.startsWith('pending-upload:')) continue;
      const fit = await kv.get<Uint8Array>(k);
      if (fit) await uploadPending(k.slice('pending-upload:'.length), fit);
    }
    await refreshCareer(); // kept for a ride started offline
    for (const k of await kv.keys()) {
      if (!k.startsWith('pending-test:')) continue;
      const r = await kv.get<RideRecord>(k);
      if (r) await uploadTestRide(r);
    }
  }
}
