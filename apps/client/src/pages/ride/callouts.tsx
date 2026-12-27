/** Callouts over the ride: climbs, the finish, junctions, shops, Gels, unlocks and shifts. */
import {
  atShop,
  type Climb,
  climbAhead,
  CURRENCY,
  findClimbs,
  fmtCurrency,
  fmtDuration,
  type Junction,
  type LiveGels,
  type RideNote,
  type RideSnapshot,
  type Route,
  type ShopAhead,
} from '@neutron/core';
import { useEffect, useState } from 'preact/hooks';
import { gelBalance, pickWay, pressFlash, shiftFlash, unlockedRoad } from '../../store.ts';
import { TIER_ICON } from '../../views/Career.tsx';
import { gradeColour } from '../../views/ProfileView.tsx';

const climbCache = new WeakMap<Route, Climb[]>();

/** "Climb in 400 m: 2.0 km at 6.8 %", then progress to the top once on it. */
export function ClimbCallout({ route, d }: { route: Route; d: number }) {
  let climbs = climbCache.get(route);
  if (!climbs) climbCache.set(route, (climbs = findClimbs(route)));
  const c = climbAhead(route, climbs, d, 2000);
  if (!c) return null;
  const dist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
  const pct = `${(c.avgGrade * 100).toFixed(1)} %`;
  const colour = gradeColour(c.avgGrade);
  const f = c.onClimb ? Math.min(1, Math.max(0, 1 - c.toTopM / c.lengthM)) : 0;
  return (
    <div class="climb-callout">
      <span class="dot" style={{ background: colour }} />
      {c.onClimb ? (
        <span>
          <b>{dist(c.toTopM)}</b> to the top · avg {pct}
        </span>
      ) : (
        <span>
          Climb in <b>{dist(c.toStartM)}</b>: {dist(c.lengthM)} at {pct}
        </span>
      )}
      {c.onClimb && (
        <span class="bar">
          <span style={{ width: `${f * 100}%`, background: colour }} />
        </span>
      )}
    </div>
  );
}

/** Show the start/finish line coming up from this far out. */
const FINISH_NOTICE_M = 1000;

/** And the lap just done for this long after it. */
const LAP_DONE_S = 12;

/** On a loop or a world course: the start/finish line coming up, then the lap just finished. */
export function FinishCallout({ f }: { f: NonNullable<RideSnapshot['finish']> }) {
  if (f.sinceLineS != null && f.sinceLineS < LAP_DONE_S && f.lastLapS != null)
    return (
      <div class="climb-callout finish-callout">
        <span class="chequer-dot" />
        <span>
          {f.next ? (
            <>
              <b>{f.next === 'start' ? 'Route finished' : 'Back at the start'}</b> in {fmtDuration(f.lastLapS * 1000)} · end the ride, or carry on {f.next === 'start' ? 'back the way you came' : 'and go again'}
            </>
          ) : (
            <>
              <b>Lap {f.lap - 1} done</b> in {fmtDuration(f.lastLapS * 1000)} · lap {f.lap} under way
            </>
          )}
        </span>
      </div>
    );
  if (f.toM == null || f.toM > FINISH_NOTICE_M) return null;
  return (
    <div class="climb-callout finish-callout">
      <span class="chequer-dot" />
      <span>
        {f.next === 'end' ? 'Finish' : f.next === 'start' ? 'Start' : 'Start/finish'} in <b>{Math.max(10, Math.round(f.toM / 10) * 10)} m</b>
        {!f.next && ` · end of lap ${f.lap}`}
      </span>
    </div>
  );
}

/** The coming junction: the ways on, left to right, with your choice lit up. */
export function JunctionCallout({ j, d, controls }: { j: Junction; d: number; controls: boolean }) {
  const arrow = (turn: number) => (turn < -2.2 ? '↰' : turn < -AHEAD ? '←' : turn > 2.2 ? '↱' : turn > AHEAD ? '→' : '↑');
  const toGo = Math.max(0, j.atD - d);
  // The courses each way leads to: only while you're picking one, not while you're following one.
  const onCourse = j.options.some((o) => o.course);
  return (
    <div class="junction-callout">
      <div class="where">
        {j.name} in <b>{toGo >= 1000 ? `${(toGo / 1000).toFixed(1)} km` : `${Math.max(10, Math.round(toGo / 10) * 10)} m`}</b>
        {controls && <span class="hint"> · tap, or Left / Right, to choose</span>}
        {controls && j.options.some((o) => o.locked) && <span class="hint"> · you have {fmtCurrency(gelBalance.value)}</span>}
      </div>
      <div class="ways">
        {j.options.map((o, i) => {
          const shut = !!o.locked && !o.locked.afford;
          // On the rider's own screen each way is a button: tapping it picks it (a road you can't afford can't be picked).
          const Way = controls ? 'button' : 'span';
          const tap = controls ? { type: 'button' as const, disabled: shut, onClick: () => pickWay(i), 'aria-pressed': i === j.choice } : {};
          return (
            <Way key={`${o.leg.road}${o.turnBack ?? ''}`} class={`way${i === j.choice ? ' on' : ''}${shut ? ' shut' : ''}`} {...tap}>
              <span class="arrow">{o.locked && !o.locked.afford ? '🔒' : o.turnBack ? '⟲' : arrow(o.turn)}</span> {o.turnBack ? 'Turn round' : o.shop ? `🚲 ${o.road}` : o.road}{' '}
              <span class="to">{o.shop ? 'bike shop' : `to ${o.toward}`}</span>
              {o.locked && (
                <span class="price">
                  {o.locked.afford ? (i === j.choice ? `Unlocks for ${fmtCurrency(o.locked.price)}` : `🔒 ${fmtCurrency(o.locked.price)}`) : `${fmtCurrency(o.locked.price)} to unlock`}
                </span>
              )}
              {o.course && <span class="course" title="Your course">★</span>}
              {o.starts && !onCourse && <span class="starts">{o.starts.join(' · ')}</span>}
            </Way>
          );
        })}
      </div>
    </div>
  );
}

/** A turn of less than this (radians) either way is straight on. */
const AHEAD = 0.35;

/** Which way to a shop: the turn into its lane, then, once you're in it, the side its door is on. */
const wayToShop = ({ turn, side }: ShopAhead): string =>
  turn == null ? `on your ${side < 0 ? 'left' : 'right'}` : `${Math.abs(turn) < AHEAD ? 'straight on' : turn < 0 ? 'turn left' : 'turn right'} at the junction`;

/** A bike shop's door coming up at the end of its lane. */
export function ShopCallout({ shop, controls }: { shop: ShopAhead; controls: boolean }) {
  return (
    <div class="climb-callout shop-callout">
      <span aria-hidden="true">🚲</span>
      <span>
        <b>{shop.name}</b> {atShop(shop) ? 'here' : `in ${Math.max(10, Math.round(shop.inM / 10) * 10)} m`}, {wayToShop(shop)}
        {controls && shop.inM > 1 && <span class="hint"> · the bike stops at the door</span>}
      </span>
    </div>
  );
}

/** "Coast road unlocked", for a few seconds after riding onto it. */
const UNLOCK_SHOWN_MS = 6000;

const AWARD_SHOWN_MS = 7000;

const ADDED_SHOWN_MS = 2500;

/** Re-render once `ms` after `at`, so something shown for a while goes away. */
function useExpiry(at: number | undefined, ms: number): boolean {
  const [, tick] = useState(0);
  useEffect(() => {
    if (at == null) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, at + ms - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [at]);
  return at != null && Date.now() - at < ms;
}

/** Gels to spend, beside the map, with a quick "+3" as the ride earns a little. */
export function GelCount({ g }: { g: LiveGels }) {
  const a = g.award;
  const fresh = useExpiry(a?.at, ADDED_SHOWN_MS);
  return (
    <div class={`gel-count${fresh ? ' fresh' : ''}`} role="status" aria-label={`${fmtCurrency(g.balance)} to spend`}>
      <b>{g.balance}</b> {CURRENCY.many}
      {fresh && a && <span class="added">+{a.total}</span>}
    </div>
  );
}

/** A first time round a course: worth a moment on screen. */
export function GelAwardNote({ g }: { g: LiveGels }) {
  const a = g.award;
  const shown = useExpiry(a?.at, AWARD_SHOWN_MS);
  if (!shown || !a?.firsts.length) return null;
  return (
    <div class="climb-callout gel-award" role="status">
      <span aria-hidden="true">🏁</span>
      <b>First time round {a.firsts.join(' and ')}</b>
      <span class="gain">+{fmtCurrency(a.total)}</span>
    </div>
  );
}

/** An achievement, level or personal best just reached. The store shows one at a time. */
export function RewardNote({ n }: { n: RideNote }) {
  const [icon, title, detail, gain] =
    n.kind === 'level'
      ? ['⭐', `Level ${n.level}`, 'Level up!', '']
      : n.kind === 'best'
        ? [n.id === 'max-hr' ? '❤️' : '🏅', `${n.name}: ${n.value} ${n.unit}`, `Your best was ${n.previous} ${n.unit}`, n.amount ? `+${fmtCurrency(n.amount)}` : '']
        : [TIER_ICON[n.tier], `${n.name}${n.times ? ` ×${n.times}` : ''}`, n.description, `+${n.xp} XP`];
  return (
    <div class="climb-callout reward-note" role="status" key={title}>
      <span class="icon" aria-hidden="true">{icon}</span>
      <span class="what">
        <b>{title}</b>
        <span class="hint">{n.test ? 'Test ride: not kept' : detail}</span>
      </span>
      {gain && <span class="gain">{gain}</span>}
    </div>
  );
}

export function UnlockNote() {
  const u = unlockedRoad.value;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!u) return;
    const t = setTimeout(() => tick((n) => n + 1), UNLOCK_SHOWN_MS + 50);
    return () => clearTimeout(t);
  }, [u?.at]);
  if (!u || Date.now() - u.at > UNLOCK_SHOWN_MS) return null;
  return (
    <div class="climb-callout unlock-note" role="status">
      <span aria-hidden="true">🔓</span>
      <b>{u.name} unlocked</b>
      <span class="hint">{u.price ? `−${fmtCurrency(u.price)} · ${fmtCurrency(gelBalance.value)} left` : 'for this test ride only'}</span>
    </div>
  );
}

/** Brief "▲ 15 · Click up" after each shift, so you learn which button does what. */
/** A press on the Click that wasn't a virtual shift: which button, and what it did. */
export function PressFlash() {
  const f = pressFlash.value;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!f) return;
    const t = setTimeout(() => tick((n) => n + 1), 1300);
    return () => clearTimeout(t);
  }, [f?.at]);
  if (!f || Date.now() - f.at > 1200) return null;
  return (
    <div class="shift-flash press" key={f.at} role="status">
      <span class="kbd">{/^[a-z]$/.test(f.button) ? f.button.toUpperCase() : f.button}</span>
      <span>{f.did}</span>
    </div>
  );
}

export function ShiftFlash() {
  const f = shiftFlash.value;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!f) return;
    const t = setTimeout(() => tick((n) => n + 1), 1300);
    return () => clearTimeout(t);
  }, [f?.at]);
  if (!f || Date.now() - f.at > 1200) return null;
  return (
    <div class={`shift-flash${f.limit ? ' limit' : ''}`} key={f.at} role="status">
      <span class="shift-arrow">{f.dir > 0 ? '▲' : '▼'}</span>
      <span class="shift-gear">{f.gear}</span>
      <span class="shift-by">{f.limit ? (f.dir > 0 ? 'hardest gear' : 'easiest gear') : f.by}</span>
    </div>
  );
}
