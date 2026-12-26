/** Starting the app: recover a crashed ride, sync with the server, send what is waiting. */
import { SHARED_PROFILE_FIELDS } from '@neutron/core';
import { api } from '../api.ts';
import { BUILD } from '../build.ts';
import { refreshExploration } from './exploring.ts';
import { syncPlace } from './freeRide.ts';
import { connectKnown, KNOWN_TRY_EVERY_MS } from './known.ts';
import { refreshRoutes, refreshWorkouts } from './library.ts';
import { log } from './log.ts';
import { saveRiders } from './persist.ts';
import { refreshProfile } from './profile.ts';
import { refreshCareer } from './rewards.ts';
import { findUnfinished } from './saving.ts';
import { keepSending, sendWaiting } from './sending.ts';
import { checkServer, serverOnline } from './server.ts';
import { syncSetups } from './setups.ts';
import { profile, profileIsDefault, ride } from './state.ts';
import { autoTrace, startTrace } from './tracing.ts';

export async function init(): Promise<void> {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  await findUnfinished();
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
    await refreshCareer(); // kept for a ride started offline
  }
  keepSending();
  await sendWaiting();
}
