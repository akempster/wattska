/** Timed climbs and sprints: the callout on the ride screen, the finish screen's list and the top tens. */
import { useSignal } from '@preact/signals';
import { fmtDuration, type LiveSegment, type SegmentBoard, type SegmentResult } from '@wattska/core';

const ICON = { climb: '⛰️', sprint: '⚡' };
const time = (s: number) => fmtDuration(Math.round(s) * 1000);
const dist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);

/** "14 s", and "2:05" from a minute up. */
const gapText = (s: number) => (s < 60 ? `${s} s` : time(s));

/** "3 s quicker than your best", "Your 4th best", … */
function verdict(r: Pick<SegmentResult, 's' | 'rank' | 'bestS'>): string {
  if (r.bestS == null) return 'Your first time: that’s the one to beat';
  const by = Math.round(r.bestS) - Math.round(r.s);
  if (r.rank === 1) return by > 0 ? `New best, by ${gapText(by)}` : 'New best, by a whisker';
  const place = r.rank == null ? 'Outside your top ten' : `Your ${r.rank}${r.rank === 2 ? 'nd' : r.rank === 3 ? 'rd' : 'th'} best`;
  return `${place}, ${gapText(-by)} off`;
}

/** A segment coming up, the race against your best over it, then how it went. */
export function SegmentCallout({ g }: { g: LiveSegment }) {
  const name = (
    <>
      <span aria-hidden="true">{ICON[g.kind]}</span> <b>{g.name}</b>
    </>
  );
  if (g.phase === 'ahead')
    return (
      <div class="climb-callout segment-callout">
        <span>
          {name} in <b>{dist(g.inM)}</b>: {dist(g.lengthM)}
          {g.kind === 'climb' && ` at ${(g.grade * 100).toFixed(1)} %`}
          {g.bestS != null && <span class="hint"> · best {time(g.bestS)}</span>}
        </span>
      </div>
    );
  if (g.phase === 'done')
    return (
      <div class="climb-callout segment-callout done" role="status">
        <span>
          {name} <b>{time(g.s)}</b> <span class="hint">{verdict(g)}{g.test && ' · test ride: not kept'}</span>
        </span>
      </div>
    );
  const gap = g.gapS == null ? null : Math.round(g.gapS);
  return (
    <div class="climb-callout segment-callout on">
      <span>
        {name} <b class="time">{time(g.s)}</b>{' '}
        {gap != null && <b class={`gap ${gap <= 0 ? 'up' : 'down'}`} aria-label={gap === 0 ? 'level with your best' : `${Math.abs(gap)} s ${gap < 0 ? 'ahead of' : 'behind'} your best`}>{gap === 0 ? '±0 s' : `${gap < 0 ? '−' : '+'}${gapText(Math.abs(gap))}`}</b>}
        <span class="hint"> · {dist(g.toGoM)} to go</span>
      </span>
      <span class="bar">
        <span style={{ width: `${Math.min(100, (1 - g.toGoM / g.lengthM) * 100)}%`, background: gap != null && gap > 0 ? '#e8702a' : '#3fb950' }} />
      </span>
    </div>
  );
}

/** What a ride did on the segments, for the finish screen. */
export function SegmentResults({ list }: { list: readonly SegmentResult[] }) {
  if (!list.length) return null;
  return (
    <div class="pbs">
      <b>Timed climbs and sprints</b>
      <ul class="plain">
        {list.map((r, i) => (
          <li key={i}>
            {ICON[r.kind]} {r.name}: <b>{time(r.s)}</b> <span class="hint">{verdict(r)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Every segment, with your best time; open one for its top ten. */
export function SegmentBoards({ list }: { list: readonly SegmentBoard[] }) {
  const open = useSignal<string | null>(null);
  const day = (d?: string) => (d ? new Date(d).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : 'A ride');
  return (
    <div class="segment-boards">
      {list.map((b) => (
        <details key={b.id} open={open.value === b.id} onToggle={(e) => {
          if ((e.target as HTMLDetailsElement).open) open.value = b.id;
          else if (open.peek() === b.id) open.value = null;
        }}>
          <summary>
            {ICON[b.kind]} <b>{b.name}</b>
            <span class="best">{b.top[0] ? time(b.top[0].s) : '–'}</span>
            <span class="hint about">
              {dist(b.lengthM)}
              {b.kind === 'climb' && ` · ${b.ascentM} m up, ${(b.grade * 100).toFixed(1)} %`} · {b.count ? `ridden ${b.count === 1 ? 'once' : `${b.count} times`}` : 'not ridden yet'}
            </span>
          </summary>
          {b.top.length > 0 && (
            <ol>
              {b.top.map((t, i) => (
                <li key={i}>
                  <b>{time(t.s)}</b> <a href={`#rides/${encodeURIComponent(t.rideId)}`}>{day(t.date)}</a>
                  {t.avgPowerW != null && <span class="hint"> · {t.avgPowerW} W</span>}
                </li>
              ))}
            </ol>
          )}
        </details>
      ))}
    </div>
  );
}
