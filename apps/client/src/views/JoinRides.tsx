import { useSignal } from '@preact/signals';
import { fmtDuration, fmtKm, type JoinOffer } from '@neutron/core';
import { joinRide } from '../store.ts';

/** "You rode for 2:34 just before this": make the two one ride. */
export function JoinRides({ id, offer, onJoined }: { id: string; offer: JoinOffer; onJoined: (newId: string) => void }) {
  const state = useSignal<'idle' | 'busy' | string>('idle');
  const gap = offer.gapS < 90 ? `${offer.gapS} seconds` : `${Math.round(offer.gapS / 60)} minutes`;
  return (
    <div class="pbs join-rides">
      <b>Part of the same ride?</b>
      <p class="hint">
        You also rode {fmtDuration(offer.timerS * 1000)} ({fmtKm(offer.distanceM, 1)} km), ending {gap} before this one. Joined, they
        count as one ride with one FIT file. You can split them again on the ride's page.
      </p>
      <button
        disabled={state.value === 'busy'}
        onClick={async () => {
          state.value = 'busy';
          try {
            onJoined(await joinRide(id));
          } catch (e) {
            state.value = (e as Error).message;
          }
        }}
      >
        {state.value === 'busy' ? 'Joining…' : 'Join the two rides'}
      </button>
      {state.value !== 'idle' && state.value !== 'busy' && <p class="warn">Could not join them: {state.value}</p>}
    </div>
  );
}
