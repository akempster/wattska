/** The riding screen: the view, HUD, workout panel, stand-up prompts and ghosts. */
import {
  fmtDuration,
  type GhostState,
  type HudTileId,
  type LiveGels,
  type RiderLook,
  type LiveSegment,
  type RideNote,
  type RideSnapshot,
  type Route,
  type StandUpPrompt,
  type ViewId,
  type Workout,
} from '@wattska/core';
import { type ReadonlySignal, useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import {
  activeSetup,
  controlAction,
  deviceStates,
  feel,
  finishRide,
  liveGels,
  liveSegment,
  loadRoute,
  profile,
  ride,
  rideNote,
  setMode,
  setRacingLine,
  snap,
  standUpPrompt,
  standUpScore,
  startRide,
  togglePause,
  trainer,
  updateActiveSetup,
} from '../../store.ts';
import { WorkoutChart } from '../../views/Charts.tsx';
import { dernyHere, setWantsDerny, wantsDerny } from '../../derny/follow.ts';
import { DernyView, useFollow } from '../../derny/DernyView.tsx';
import { SegmentCallout } from '../../views/Segments.tsx';
import { ChaseView } from '../../views/ChaseView.tsx';
import { Hud, shifting } from '../../views/Hud.tsx';
import { ProfileView } from '../../views/ProfileView.tsx';
import { shopHere, shopOpen, ShopScreen, useShopDoor } from '../../views/ShopScreen.tsx';
import { TestBar } from '../../views/TestRide.tsx';
import { FullMap, MiniMap } from '../../views/map/ValleyMap.tsx';
import {
  ClimbCallout,
  FinishCallout,
  GelAwardNote,
  GelCount,
  JunctionCallout,
  PressFlash,
  RewardNote,
  ShiftFlash,
  ShopCallout,
  UnlockNote,
} from './callouts.tsx';

/** Minutes-left marks on the countdown bar (only those shorter than the step). */
const MARKS_MIN = [15, 10, 5, 1];

/** How long a "10 min left" call-out stays up after a mark passes. */
const MARK_CALL_S = 5;

function WorkoutPanel({ s, workout, controls, chart }: { s: RideSnapshot | null; workout: Workout | null; controls: boolean; chart: boolean }) {
  const w = s?.workout;
  if (!s || !w) return null;
  const total = w.stepElapsedS + w.stepRemainingS;
  // Just passed a mark: say so for a few seconds.
  const passed = MARKS_MIN.find((m) => m * 60 < total && w.stepRemainingS <= m * 60 && w.stepRemainingS > m * 60 - MARK_CALL_S);
  return (
    <>
      <div class="workout-panel">
        <div class="wp-row">
          <div class="wp-target">
            {w.done ? (
              <span>Workout complete 🎉 <span class="hint">The hills are back</span></span>
            ) : w.targetW != null ? (
              <>
                <b>{w.targetW}</b> W{w.label && <span class="hint"> · {w.label}</span>}
                {w.hrCapped && <span class="pill error">HR cap</span>}
              </>
            ) : (
              <b class="wp-free">{w.label ?? 'Free ride'}</b>
            )}
          </div>
          {!w.done && (
            <div class="wp-step">
              <b>{fmtDuration(w.stepRemainingS * 1000)}</b>
              {w.nextTargetW != null && <span class="hint"> · next {w.nextTargetW} W</span>}
              {w.cadenceRpm && <span class="hint"> · {w.cadenceRpm} rpm</span>}
            </div>
          )}
          {!w.done && <div class="wp-ctl">
            {controls ? (
              <>
                <button onClick={() => controlAction('down')}>−5%</button>
                <span>{w.intensityPct}%</span>
                <button onClick={() => controlAction('up')}>+5%</button>
                <button onClick={() => controlAction('skip')}>Skip ▸</button>
              </>
            ) : (
              <span>{w.intensityPct}%</span>
            )}
          </div>}
        </div>
        {passed != null && (
          <div class="wp-mark-call" role="status">
            {passed === 1 ? 'Last minute!' : `${passed} minutes left`}
          </div>
        )}
        {chart && workout && <WorkoutChart workout={workout} ftpW={w.ftpW} progressS={w.elapsedS} intensityPct={w.intensityPct} height={44} />}
      </div>
      {!w.done && total > 0 && <StepCountdown total={total} remaining={w.stepRemainingS} />}
    </>
  );
}

/** Time left in the step as a bar on the screen edge (right in portrait, bottom in landscape), with minute marks. */
function StepCountdown({ total, remaining }: { total: number; remaining: number }) {
  const left = Math.max(0, Math.min(1, remaining / total));
  const marks = MARKS_MIN.filter((m) => m * 60 < total);
  const near = marks.find((m) => remaining <= m * 60 && remaining > m * 60 - 30);
  return (
    <div class="step-countdown" aria-hidden="true">
      <div class={`sc-fill${remaining <= 60 ? ' last' : ''}`} style={{ '--left': left } as Record<string, number>} />
      {marks.map((m) => (
        <div key={m} class={`sc-mark${remaining <= m * 60 ? ' passed' : ''}${near === m ? ' now' : ''}`} style={{ '--at': (m * 60) / total } as Record<string, number>}>
          <span>{m}</span>
        </div>
      ))}
    </div>
  );
}

function StandUpOverlay({
  p,
  score,
  controls,
}: {
  p: StandUpPrompt | null;
  score: { completed: number; prompted: number; streak: number };
  controls: boolean;
}) {
  if (!p) return null;
  return (
    <div class="standup">
      <div class="standup-title">{p.reason === 'climb' ? 'Climb ahead — stand up!' : 'Out of the saddle!'}</div>
      <div class="standup-count">{Math.ceil(p.remainingS)} s</div>
      <div class="hint">
        Score {score.completed}/{score.prompted}
        {score.streak > 1 && ` · streak ${score.streak} 🔥`}
      </div>
      {controls && <button onClick={() => controlAction('standup-skip')}>Skip</button>}
    </div>
  );
}

/** Gap to each ghost: positive = ghost ahead of you. */
function GhostBar({ ghosts }: { ghosts: GhostState[] }) {
  return (
    <div class="ghost-bar">
      {ghosts.map((g) => {
        const ahead = g.gapS > 0.5;
        const behind = g.gapS < -0.5;
        return (
          <span key={g.id} class={`ghost-gap ${g.kind} ${ahead ? 'ahead' : behind ? 'behind' : ''}`}>
            {g.label} <b>{ahead ? '+' : behind ? '−' : '±'}{fmtGap(Math.abs(g.gapS))}</b>
          </span>
        );
      })}
    </div>
  );
}

function fmtGap(s: number): string {
  const r = Math.round(s);
  if (r < 60) return `${r} s`;
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
}

/**
 * What the ride screen shows: the profile racer, HUD, climb and ghost callouts,
 * workout panel and stand-up prompt. Shared by this device's ride and by a
 * watch screen following a ride on another device (`controls` off, and its own
 * snapshot `source`).
 */
export function RideScene({
  s,
  route,
  ftpW,
  hud,
  workout,
  standUp,
  standUpScore,
  controls,
  source,
  standing,
  view,
  gearTile = true,
  look,
  gels,
  note,
  segment,
}: {
  view: ViewId;
  /** Show the gear in the HUD (off while the on-screen shift buttons show it). */
  gearTile?: boolean;
  s: RideSnapshot | null;
  route: Route | null;
  ftpW: number | null;
  hud: HudTileId[];
  workout: Workout | null;
  standUp: StandUpPrompt | null;
  standUpScore: { completed: number; prompted: number; streak: number };
  controls: boolean;
  source?: ReadonlySignal<RideSnapshot | null>;
  standing?: ReadonlySignal<boolean>;
  /** How the rider looks; left out, as this device's rider. */
  look?: RiderLook;
  /** Gels to spend; left out, this device's. */
  gels?: LiveGels | null;
  /** The achievement or level-up to show; left out, this device's. */
  note?: RideNote | null;
  /** The timed climb or sprint to show; left out, this device's. */
  segment?: LiveSegment | null;
}) {
  const g = gels !== undefined ? gels : liveGels.value;
  const n = note !== undefined ? note : rideNote.value;
  const seg = segment !== undefined ? segment : liveSegment.value;
  const follow = useFollow();
  return (
    <>
      {route &&
        (view === 'chase' && wantsDerny.value && follow ? (
          <DernyView follow={follow} route={route} source={source} standing={standing} look={look} />
        ) : view === 'chase' ? (
          <ChaseView route={route} source={source} standing={standing} look={look} />
        ) : (
          <ProfileView route={route} source={source} standing={standing} look={look} />
        ))}
      {s && <Hud s={s} ftp={ftpW ?? undefined} tiles={hud} gear={gearTile} />}
      <div class="ride-mid">
        <WorkoutPanel s={s} workout={workout} controls={controls} chart={view !== 'chase'} />
        {controls && <UnlockNote />}
        {g && <GelAwardNote g={g} />}
        {n && <RewardNote n={n} />}
        {s?.nav?.junction && <JunctionCallout j={s.nav.junction} d={s.distanceM} controls={controls} />}
        {s?.nav?.shop && s.nav.shop.inM > -10 && <ShopCallout shop={s.nav.shop} controls={controls} />}
        {s?.finish && <FinishCallout f={s.finish} />}
        {seg && <SegmentCallout g={seg} />}
        {s && route && !(seg?.kind === 'climb' && seg.phase !== 'done') && <ClimbCallout route={route} d={s.distanceM} />}
        {s && s.ghosts.length > 0 && <GhostBar ghosts={s.ghosts} />}
      </div>
      {g && s?.nav && <GelCount g={g} />}
      <MiniMap route={route} source={source} />
      <StandUpOverlay p={standUp} score={standUpScore} controls={controls} />
      <FullMap route={route} source={source} />
    </>
  );
}

/** Switch between the 2D profile racer and the 3D chase cam mid-ride. */
export function ViewToggle({ view, set }: { view: ViewId; set: (v: ViewId) => void }) {
  const three = view === 'chase';
  return (
    <button class="small" onClick={() => set(three ? 'profile' : 'chase')} title={three ? 'Switch to the 2D profile view' : 'Switch to the 3D chase view'}>
      {three ? '2D' : '3D'}
    </button>
  );
}

/** Have the 3D view drawn by the derny (a computer with a big graphics card), when there is one. */
export function DernyToggle({ view }: { view: ViewId }) {
  const on = wantsDerny.value;
  if (view !== 'chase' || !dernyHere.value) return null;
  return (
    <button
      class={`small${on ? ' on' : ''}`}
      onClick={() => setWantsDerny(!on)}
      title={on ? 'Drawn by another computer. Tap to draw it on this device' : 'Have another computer draw it, in more detail'}
      aria-pressed={on}
    >
      HD
    </button>
  );
}

export function Riding({ go }: { go: (page: string) => void }) {
  // With a remote (Zwift Click) the gear shows in the HUD; without one, shift buttons on screen show it.
  const remoteOn = deviceStates.value.controller === 'connected';
  const s = snap.value;
  const eng = ride.value!;
  const route = useSignal<Route | null>(null);
  const confirmEnd = useSignal(false);
  const shop = shopHere(s);
  useShopDoor(s);

  useEffect(() => {
    void loadRoute(eng.route.id).then((r) => (route.value = r));
  }, [eng]);

  const otherPages = (
    <>
      <button onClick={() => go('settings')}>Settings</button>
      <button onClick={() => go('devices')}>Devices</button>
    </>
  );

  return (
    <div class="ride">
      <RideScene
        view={activeSetup.value.view}
        s={s}
        route={eng.nav ? eng.route : route.value}
        ftpW={s?.workout?.ftpW ?? profile.value.ftpW ?? null}
        hud={activeSetup.value.hud}
        workout={eng.workout ?? null}
        standUp={standUpPrompt.value}
        standUpScore={standUpScore.value}
        controls
        gearTile={remoteOn}
      />
      <ShiftFlash />
      <PressFlash />
      {/* Two groups, so a sideways phone can put one at each side of the rider. */}
      <div class={`ride-controls${activeSetup.value.view === 'chase' ? '' : ' flat'}`}>
        <div class="rc-group">
          <ViewToggle view={activeSetup.value.view} set={(view) => updateActiveSetup({ view })} />
          <DernyToggle view={activeSetup.value.view} />
          {activeSetup.value.view === 'chase' && eng.mode === 'sim' && (
            <button
              class={`small${eng.racingLine ? ' on' : ''}`}
              onClick={() => setRacingLine(!eng.racingLine)}
              title={eng.racingLine ? 'Following the racing line; Left/Right or tap to steer by lane' : 'Follow the racing line'}
            >
              Line
            </button>
          )}
          {s?.state === 'ready' && (
            <button class="primary big" onClick={startRide}>
              Start
            </button>
          )}
          {shop && <button onClick={() => (shopOpen.value = true)}>🚲 {shop}</button>}
          {(s?.state === 'riding' || s?.state === 'paused') && (
            <>
              <button onClick={togglePause}>{s.state === 'paused' ? 'Resume' : 'Pause'}</button>
              <button onClick={() => controlAction('lap')}>Lap</button>
              {s.turnRound && (
                <button
                  disabled={s.turnRound !== 'ok'}
                  title={s.turnRound === 'junction' ? 'Too close to a junction' : s.turnRound === 'soon' ? 'Ride on a little first' : 'Head back the way you came'}
                  onClick={() => controlAction('turn-round')}
                >
                  ⟲ {s.turnRound === 'junction' ? 'No turning at a junction' : 'Turn round'}
                </button>
              )}
            </>
          )}
          {s?.state === 'paused' && otherPages}
        </div>
        <div class="rc-group">
          {(s?.state === 'riding' || s?.state === 'paused') && (
            <>
              {s.mode !== 'workout' && (
                <div class="seg small">
                  <button class={s.mode === 'sim' ? 'on' : ''} onClick={() => setMode('sim')}>
                    Route
                  </button>
                  <button class={s.mode === 'erg' ? 'on' : ''} onClick={() => setMode('erg')}>
                    ERG
                  </button>
                </div>
              )}
              {s.mode === 'erg' && (
                <>
                  <button onClick={() => controlAction('down')}>−10 W</button>
                  <span class="erg-target">{s.ergWatts} W</span>
                  <button onClick={() => controlAction('up')}>+10 W</button>
                </>
              )}
              {shifting(s) && (!remoteOn || activeSetup.value.ride.gearButtons) && (
                <>
                  <button onClick={() => controlAction('down')} aria-label="Shift to an easier gear">
                    − Gear
                  </button>
                  <span class="erg-target">Gear {s.gear!.n}</span>
                  <button onClick={() => controlAction('up')} aria-label="Shift to a harder gear">
                    Gear +
                  </button>
                </>
              )}
              {s.mode === 'sim' && !s.gear && <span class="hint">Difficulty {feel.value.difficultyPct}% (↑/↓)</span>}
              {!confirmEnd.value ? (
                <button class="danger" onClick={() => (confirmEnd.value = true)}>
                  End
                </button>
              ) : (
                <>
                  <button class="danger" onClick={() => finishRide()}>
                    Save &amp; end
                  </button>
                  <button onClick={() => (confirmEnd.value = false)}>Keep riding</button>
                </>
              )}
            </>
          )}
          {s?.state === 'ready' && (
            <button
              onClick={() => {
                ride.value = null;
                snap.value = null;
              }}
            >
              Back
            </button>
          )}
          {s?.state === 'ready' && otherPages}
        </div>
        {s && <TestBar s={s} />}
      </div>
      {shop && shopOpen.value && <ShopScreen name={shop} />}
      {!trainer.value && <div class="toast">No trainer connected: power will read 0.</div>}
    </div>
  );
}
