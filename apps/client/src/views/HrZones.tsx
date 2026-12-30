import { fmtDuration, hrZoneSeconds } from '@wattska/core';

const NAMES = ['Recovery', 'Endurance', 'Tempo', 'Threshold', 'Maximum'];
/** As the HR tile's zone colours. */
const COLOURS = ['#adb5bd', '#74c0fc', '#8ce99a', '#ffa94d', '#ff6b8b'];

/** Time in each heart-rate zone (from max HR), as bars like the power zones. */
export function HrZones({ hr, maxHrBpm }: { hr: readonly (number | null | undefined)[]; maxHrBpm: number }) {
  const secs = hrZoneSeconds(hr, maxHrBpm);
  const total = secs.reduce((a, b) => a + b, 0);
  if (!total) return null;
  return (
    <div class="zones">
      {secs.map((s, i) => (
        <div class="zone-row" key={i}>
          <span>
            Z{i + 1} {NAMES[i]}
          </span>
          <div>
            <div class="zone-bar" style={{ width: `${(100 * s) / total}%`, background: COLOURS[i] }} />
          </div>
          <span class="hint">{fmtDuration(s * 1000)}</span>
        </div>
      ))}
    </div>
  );
}
