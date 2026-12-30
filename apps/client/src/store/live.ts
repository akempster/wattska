/** The live relay, for other screens watching the ride. */
import { effect } from '@preact/signals';
import { LIVE_SEND_MS, type LiveFrame, type RideSnapshot } from '@wattska/core';
import { api } from '../api.ts';
import { liveGels } from './exploring.ts';
import { myLook } from './profile.ts';
import { rideNote } from './rewards.ts';
import { liveSegment } from './segments.ts';
import { activeSetup } from './setups.ts';
import { profile, ride, standUpPrompt, standUpScore } from './state.ts';

// The ride is sent to the server a few times a second so other screens can watch
// it (#watch). Best effort: a failed send is dropped, and sending pauses for a
// few seconds so an offline server costs nothing.
let liveSentAt = 0;
let liveBusy = false;
let livePausedUntil = 0;
let liveRideId: string | null = null;

export function publishLive(sn: RideSnapshot): void {
  const now = Date.now();
  if (liveBusy || now < livePausedUntil || now - liveSentAt < LIVE_SEND_MS) return;
  liveSentAt = now;
  liveBusy = true;
  liveRideId = sn.rideId;
  const frame: LiveFrame = {
    v: 1,
    snap: sn,
    ftpW: sn.workout?.ftpW ?? profile.value.ftpW ?? null,
    hud: activeSetup.value.hud,
    standUp: standUpPrompt.value,
    standUpScore: standUpScore.value,
    look: myLook.value,
    ...(liveGels.value ? { gels: liveGels.value } : {}),
    ...(rideNote.value ? { note: rideNote.value } : {}),
    ...(liveSegment.value ? { segment: liveSegment.value } : {}),
  };
  api
    .postLive(frame)
    .catch(() => (livePausedUntil = Date.now() + 5000))
    .finally(() => (liveBusy = false));
}

// When the ride goes away (saved, discarded, or Back from the start line), tell watchers.
effect(() => {
  if (ride.value || !liveRideId) return;
  const id = liveRideId;
  liveRideId = null;
  void api.endLive(id).catch(() => {});
});
