import { fmtDuration, fmtKm, fmtKmh, timesEarned, type AchievementStatus, type Career, type RecordEntry } from '@neutron/core';

export function LevelBar({ level, gained, parts }: { level: Career['level']; gained?: number; parts?: string }) {
  const pct = Math.round(level.progress * 100);
  return (
    <div class="level">
      <div class="level-head">
        <span class="level-n">Level {level.n}</span>
        <span class="hint">
          {`${(level.xp - level.floor).toLocaleString()} / ${(level.next - level.floor).toLocaleString()} XP to level ${level.n + 1}`}
          {gained ? ` · +${gained.toLocaleString()} XP this ride${parts ? ` (${parts})` : ''}` : ''}
        </span>
      </div>
      <div class="level-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** A record's value in its own units. */
export function recordValue(r: Pick<RecordEntry, 'kind' | 'value'>): string {
  switch (r.kind) {
    case 'time':
    case 'duration':
      return fmtDuration(r.value * 1000);
    case 'speed':
      return `${fmtKmh(r.value)} km/h`;
    case 'distance':
      return `${fmtKm(r.value)} km`;
    case 'climb':
      return `${Math.round(r.value).toLocaleString()} m`;
    case 'work':
      return `${Math.round(r.value).toLocaleString()} kJ`;
    case 'power':
      return `${Math.round(r.value)} W`;
  }
}

export const TIER_ICON = { bronze: '🥉', silver: '🥈', gold: '🥇' } as const;

const day = (date?: string) => (date ? new Date(date).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : 'Earned');

export function AchievementBadge({ a }: { a: AchievementStatus }) {
  const n = timesEarned(a);
  const p = a.progress;
  const pct = p ? Math.min(100, Math.round((p.value / p.target) * 100)) : 0;
  return (
    <div class={`badge ${a.tier}${a.unlocked ? ' got' : ''}`} title={a.description}>
      <div class="badge-icon" aria-hidden="true">
        {a.unlocked ? TIER_ICON[a.tier] : '🔒'}
      </div>
      <div class="badge-text">
        <b>
          {a.name}
          {n > 1 && <span class="times"> ×{n}</span>}
        </b>
        <span class="hint">{a.description}</span>
        {n > 1 ? (
          <details class="hint">
            <summary>Last: {day(a.times!.at(-1)!.date)}</summary>
            {[...a.times!].reverse().map((t) => (
              <a key={t.rideId} href={`#rides/${encodeURIComponent(t.rideId)}`}>
                {day(t.date)}
              </a>
            ))}
          </details>
        ) : (
          a.unlocked && (
            <span class="hint">
              {day(a.unlocked.date)} · +{a.xp} XP
            </span>
          )
        )}
        {/* One that comes round again shows how this month or year is going, until it's earned in it. */}
        {p && (!a.unlocked || (a.times && pct < 100)) && (
          <span class="badge-progress" aria-label={`${pct}%`}>
            <span style={{ width: `${pct}%` }} />
          </span>
        )}
      </div>
    </div>
  );
}
