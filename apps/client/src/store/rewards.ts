/** Achievements, level-ups and personal bests on the ride screen as they're earned, one at a time. */
import { signal } from '@preact/signals';
import { type CareerSoFar, careerRideOf, fmtCurrency, LiveBests, LiveCareer, type RideEngine, type RideNote, type RideRecord, type RideSnapshot } from '@neutron/core';
import { api } from '../api.ts';
import { kv } from '../idb.ts';
import { rideGels, unlockedRoad } from './exploring.ts';
import { log } from './log.ts';
import { profile, rideScreen, standUpPrompt } from './state.ts';

const KEY = 'career-so-far';
/** Often enough to feel immediate, seldom enough to cost nothing. */
const CHECK_MS = 5000;
const SHOWN_MS = 7000;

/** The pop-up showing now. */
export const rideNote = signal<RideNote | null>(null);
/** The level reached on this ride (0: none, or a test ride), so the shops know before it's saved. */
export const rideLevel = signal(0);

let career: LiveCareer | null = null;
let bests: LiveBests | null = null;
let ftpW: number | null = null;
let queue: RideNote[] = [];
let checkedAt = 0;
let shownAt = 0;

/** Fetch what's been done before, and keep it for a ride started offline. */
export async function refreshCareer(): Promise<CareerSoFar | null> {
  try {
    const c = await api.careerRides();
    await kv.set(KEY, c);
    return c;
  } catch {
    return (await kv.get<CareerSoFar>(KEY)) ?? null;
  }
}

/** A saved ride counts here at once, even while it waits to reach the server. */
export async function rememberRide(r: RideRecord): Promise<void> {
  const c = await kv.get<CareerSoFar>(KEY);
  if (!c || r.samples.length < c.minCountedS || c.rides.some((x) => x.id === r.id)) return;
  await kv.set(KEY, { ...c, rides: [...c.rides, careerRideOf(r.id, r.startedAt, r.samples, profile.value.ftpW ?? c.ftpW, r)] });
}

/** A new ride: start afresh. It doesn't wait for the server; with nothing known, nothing pops up. */
export function startRewards(isCurrent: () => boolean): void {
  career = null;
  bests = null;
  queue = [];
  checkedAt = 0;
  rideNote.value = null;
  rideLevel.value = 0;
  void refreshCareer().then((c) => {
    if (!c || !isCurrent()) return;
    career = new LiveCareer(c);
    bests = new LiveBests(c.rides, c.minCountedS);
    ftpW = c.ftpW;
  });
}

/** Called on every tick of the ride: look for anything new now and then, and move the pop-ups on. `credit` adds Gels to the ride; null when they aren't earned. */
export function rewardsOnRide(eng: RideEngine, s: RideSnapshot, real: number, credit: ((gels: number) => void) | null): void {
  if (career && eng.state === 'riding' && real - checkedAt >= CHECK_MS) {
    checkedAt = real;
    const test = eng.test ? { test: true } : {};
    const samples = eng.samplesSince(0);
    const soFar = careerRideOf(eng.id, eng.startedAt, samples, profile.value.ftpW ?? ftpW, { sections: eng.nav?.sections(eng.distanceM), difficulty: eng.difficultySoFar });
    for (const b of bests?.update(soFar, samples) ?? []) {
      const amount = credit ? b.amount : 0;
      if (amount) credit!(amount);
      queue.push({ kind: 'best', ...b, amount, ...test });
      log(`${b.name.toLowerCase()} beaten${amount ? `: earned ${fmtCurrency(amount)}` : ''}${eng.test ? ' (test ride)' : ''}`);
    }
    for (const n of career.update(soFar)) {
      queue.push({ ...n, ...test });
      if (n.kind === 'level' && !eng.test) rideLevel.value = n.level;
      log(n.kind === 'level' ? `reached level ${n.level}${eng.test ? ' (test ride)' : ''}` : `achievement: ${n.name}${eng.test ? ' (test ride)' : ''}`);
    }
  }
  if (rideNote.value) {
    if (real - shownAt >= SHOWN_MS) rideNote.value = null;
  } else if (queue.length && !busy(s, real)) {
    rideNote.value = queue.shift()!;
    shownAt = real;
  }
}

/** Something else has the rider's attention: a junction to choose at, a Gels or unlock notice, a stand-up prompt, or another page. */
function busy(s: RideSnapshot, real: number): boolean {
  const gels = rideGels.value.award;
  return (
    !rideScreen.value ||
    !!s.nav?.junction ||
    !!standUpPrompt.value ||
    (!!gels?.firsts.length && real - gels.at < SHOWN_MS) ||
    (!!unlockedRoad.value && real - unlockedRoad.value.at < SHOWN_MS)
  );
}
