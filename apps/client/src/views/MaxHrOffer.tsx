import { useSignal } from '@preact/signals';
import { maxHrToOffer } from '@neutron/core';
import { profile, saveProfile } from '../store.ts';

/**
 * Offers a heart-rate peak from ride data as the rider's max HR. Nothing
 * changes until they say so: "Use" sets it, "Keep" remembers the peak so it
 * isn't offered again (a higher one still will be). Shows nothing when the
 * peak doesn't beat their max.
 */
export function MaxHrOffer({ bpm, where }: { bpm: number | null | undefined; where: string }) {
  const done = useSignal<string | null>(null);
  const p = profile.value;
  if (done.value) return <p class="hint">{done.value}</p>;
  const offer = maxHrToOffer(bpm, p.maxHrBpm, p.maxHrDeclinedBpm);
  if (offer == null) return null;
  return (
    <div class="pbs">
      <b>
        {where} reached {offer} bpm
        {p.maxHrBpm ? `, above your max heart rate of ${p.maxHrBpm} bpm` : ''}.
      </b>{' '}
      <span class="hint">Your max heart rate sets your HR zones.</span>
      <div class="btns">
        <button
          class="primary"
          onClick={async () => {
            await saveProfile({ ...profile.value, maxHrBpm: offer });
            done.value = `Max heart rate set to ${offer} bpm.`;
          }}
        >
          Use {offer} bpm as my max
        </button>
        <button
          onClick={async () => {
            await saveProfile({ ...profile.value, maxHrDeclinedBpm: offer });
            done.value = p.maxHrBpm ? `Kept ${p.maxHrBpm} bpm.` : 'Not set. You can enter it in Settings → Rider.';
          }}
        >
          {p.maxHrBpm ? `Keep ${p.maxHrBpm} bpm` : 'Not now'}
        </button>
      </div>
    </div>
  );
}
