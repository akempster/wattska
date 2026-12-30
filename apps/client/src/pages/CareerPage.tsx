import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { CURRENCY, fmtDuration, fmtKm, type Career, type RecordEntry, type SegmentBoard, type Totals } from '@wattska/core';
import { api } from '../api.ts';
import { liveGels as gels } from '../store.ts';
import { AchievementBadge, LevelBar, recordValue } from '../views/Career.tsx';
import { SegmentBoards } from '../views/Segments.tsx';

function TotalsRow({ t, title }: { t: Totals; title: string }) {
  return (
    <div>
      <h4>{title}</h4>
      <div class="summary-grid">
        <div>
          <b>{t.rides}</b>rides
        </div>
        <div>
          <b>{fmtKm(t.distanceM)}</b>km
        </div>
        <div>
          <b>{fmtDuration(t.movingS * 1000)}</b>riding
        </div>
        <div>
          <b>{Math.round(t.ascentM).toLocaleString()}</b>m up
        </div>
        <div>
          <b>{Math.round(t.workKj).toLocaleString()}</b>kJ
        </div>
      </div>
    </div>
  );
}

const dateOf = (r?: RecordEntry) => (r?.date ? new Date(r.date).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : '');

function Records({ c }: { c: Career }) {
  const year = new Map(c.records.year.map((r) => [r.id, r]));
  if (!c.records.allTime.length) return <p class="hint">No records yet: they appear after your first ride.</p>;
  return (
    <table class="laps records">
      <thead>
        <tr>
          <th style={{ textAlign: 'left' }}>Record</th>
          <th>All time</th>
          <th>Past 12 months</th>
        </tr>
      </thead>
      <tbody>
        {c.records.allTime.map((r) => {
          const y = year.get(r.id);
          return (
            <tr key={r.id}>
              <td style={{ textAlign: 'left' }}>{r.label}</td>
              <td>
                <a href={`#rides/${encodeURIComponent(r.rideId)}`}>{recordValue(r)}</a>
                <div class="hint">{dateOf(r)}</div>
              </td>
              <td>
                {y ? (
                  <>
                    <a href={`#rides/${encodeURIComponent(y.rideId)}`}>{recordValue(y)}</a>
                    <div class="hint">{dateOf(y)}</div>
                  </>
                ) : (
                  <span class="hint">–</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function CareerPage() {
  const career = useSignal<Career | null>(null);
  const segments = useSignal<SegmentBoard[]>([]);
  const error = useSignal<string | null>(null);
  useEffect(() => {
    api
      .career()
      .then((c) => (career.value = c))
      .catch((e: Error) => (error.value = e.message));
    api
      .segments()
      .then((s) => (segments.value = s.segments))
      .catch(() => {});
  }, []);
  const c = career.value;
  if (error.value) return <div class="page"><p class="pill error">Could not load your career: {error.value}</p></div>;
  if (!c) return <div class="page"><p class="hint">Loading…</p></div>;
  const got = c.achievements.filter((a) => a.unlocked);
  // Locked ones closest to done first, so the next goal is obvious.
  const next = c.achievements
    .filter((a) => !a.unlocked)
    .sort((a, b) => (b.progress ? b.progress.value / b.progress.target : 0) - (a.progress ? a.progress.value / a.progress.target : 0));
  return (
    <div class="page">
      <section class="card">
        <h3>Career</h3>
        <LevelBar level={c.level} />
        {gels.value && (
          <p class="gel-balance">
            <span class="gel-pill">
              <b>{gels.value.balance}</b> {CURRENCY.many}
            </span>{' '}
            <span class="hint">to unlock roads with (they come with rides; bike and rider looks come with your level)</span>
          </p>
        )}
        <p class="hint">
          {c.level.xp.toLocaleString()} XP: {(c.xpFromRides - c.xpFromEffort).toLocaleString()} from riding (2 per minute, 5 per
          km, 1 per 10 m climbed) + {c.xpFromEffort.toLocaleString()} for hard efforts (per minute: tempo +1, threshold +3,
          above threshold +5, against your FTP) + {c.xpFromAchievements.toLocaleString()} from achievements (a fifth as much for earning one again). Levels keep going.
          {c.weekStreak > 0 && ` Weekly streak: ${c.weekStreak} week${c.weekStreak > 1 ? 's' : ''} in a row.`}
        </p>
        <TotalsRow t={c.totals} title="All time" />
        <TotalsRow t={c.year} title="Past 12 months" />
      </section>
      <section class="card">
        <h3>Records</h3>
        <p class="hint">Distances and speeds are virtual (from your power and the route), so compare them with your own rides.</p>
        <Records c={c} />
      </section>
      {segments.value.length > 0 && (
        <section class="card">
          <h3>Timed climbs and sprints</h3>
          <p class="hint">Marked on the road with a line at each end. The clock starts as you cross the first and keeps going if you stop. Tap one for your ten best times.</p>
          <SegmentBoards list={segments.value} />
        </section>
      )}
      <section class="card">
        <h3>
          Achievements · {got.length} of {c.achievements.length}
        </h3>
        <div class="badges">
          {[...got, ...next].map((a) => (
            <AchievementBadge key={a.id} a={a} />
          ))}
        </div>
      </section>
    </div>
  );
}
