/** Remote controls: keys, Bluetooth remotes and gamepads, mapped to ride actions. */
import { actionFor, type ControlAction as CoreControlAction, inputId, keyCode } from '@wattska/core';
import { dropMarker, rideNow } from './clock.ts';
import { log } from './log.ts';
import { saveFeel } from './profile.ts';
import { adjustErg, coach, startRide, throttle, togglePause } from './rides.ts';
import { activeSetup, feel, updateActiveSetup } from './setups.ts';
import { lastInput, mapOpen, ride, rideScreen, shiftFlash, standUpPrompt } from './state.ts';

export type ControlAction = CoreControlAction | 'start';

/**
 * Context-sensitive controls shared by keyboard, Bluetooth remotes (which
 * appear as keyboards) and gamepads. "up"/"down" adjust ERG watts, workout
 * intensity, or trainer difficulty depending on the ride mode.
 */
export function controlAction(a: ControlAction, by = 'screen'): void {
  const eng = ride.value;
  if (!eng || !rideScreen.value) return;
  const now = rideNow();
  switch (a) {
    case 'mark':
      dropMarker();
      break;
    case 'start':
      if (eng.state === 'ready') startRide();
      else togglePause();
      break;
    case 'pause':
      if (eng.state === 'ready') startRide();
      else togglePause();
      break;
    case 'lap':
      eng.lap(now);
      break;
    case 'skip':
      eng.skipStep();
      break;
    case 'standup-skip':
      coach?.skip(eng.movingMs / 1000);
      standUpPrompt.value = null;
      break;
    case 'turn-left':
    case 'turn-right': {
      // At a junction this picks the way on; elsewhere it moves a lane (and takes over from the racing line).
      const wasLine = eng.racingLine;
      eng.steer(a === 'turn-left' ? -1 : 1);
      if (wasLine && !eng.racingLine) setRacingLine(false);
      break;
    }
    case 'map':
      mapOpen.value = !mapOpen.value && !!eng.nav;
      break;
    case 'turn-round':
      if (eng.turnRound()) log(`turned round at ${(eng.distanceM / 1000).toFixed(2)} km`);
      break;
    case 'racing-line':
      setRacingLine(!eng.racingLine);
      break;
    case 'up':
    case 'down': {
      const sign = a === 'up' ? 1 : -1;
      if (eng.mode === 'workout' && eng.workoutTarget() != null)
        eng.intensityPct = Math.max(50, Math.min(150, eng.intensityPct + sign * 5));
      else if (eng.mode === 'erg') adjustErg(sign * 10);
      else if (eng.virtualShifting) {
        // Send the new gear's feel at once rather than waiting for the throttle.
        const moved = eng.shift(sign);
        if (moved) throttle.reset();
        shiftFlash.value = { gear: eng.gear, dir: sign as 1 | -1, by, at: Date.now(), limit: !moved };
      } else saveFeel({ ...feel.value, difficultyPct: Math.max(0, Math.min(100, feel.value.difficultyPct + sign * 10)) });
      break;
    }
  }
}

/** What an action just did, in a few words, for the flash on the ride screen. */
export function describeAction(a: ControlAction | null): string {
  const eng = ride.value;
  if (!a) return 'does nothing';
  switch (a) {
    case 'up':
    case 'down':
      if (eng?.mode === 'workout' && eng.workoutTarget() != null) return `Intensity ${eng.intensityPct}%`;
      return eng?.mode === 'erg' ? `ERG ${eng.ergWatts} W` : `Difficulty ${feel.value.difficultyPct}%`;
    case 'turn-left':
      return 'Left';
    case 'turn-right':
      return 'Right';
    case 'racing-line':
      return `Racing line ${eng?.racingLine ? 'on' : 'off'}`;
    case 'lap':
      return 'Lap';
    case 'map':
      return 'Map';
    case 'skip':
      return 'Skip step';
    case 'standup-skip':
      return 'Skip stand-up';
    case 'turn-round':
      return 'Turn round';
    case 'mark':
      return 'Marker';
    case 'start':
    case 'pause':
      return eng?.state === 'paused' ? 'Paused' : 'Riding';
  }
}

/** Racing line on or off, for this ride and as the setup's default. */
export function setRacingLine(on: boolean): void {
  ride.value?.setRacingLine(on);
  if (activeSetup.value.ride.racingLine !== on) updateActiveSetup({ ride: { ...activeSetup.value.ride, racingLine: on } });
}

export function keyAction(e: KeyboardEvent): ControlAction | null {
  return actionFor(activeSetup.value.controls, inputId('key', keyCode(e.key)));
}

/** Only typing fields swallow keys; checkboxes, sliders and buttons keep remote keys working. */
function isTextEntry(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
  if (el.tagName !== 'INPUT') return false;
  return !['checkbox', 'radio', 'range', 'button', 'submit', 'file', 'color'].includes((el as HTMLInputElement).type);
}

window.addEventListener('keydown', (e) => {
  if (isTextEntry(e.target)) return;
  const code = keyCode(e.key);
  const action = keyAction(e);
  lastInput.value = { source: 'key', code, input: inputId('key', code), action, at: Date.now() };
  if (!action || !ride.value || !rideScreen.value) return;
  e.preventDefault();
  controlAction(action, `key ${code}`);
});

const padDown = new Map<string, boolean>();

export function pollGamepads(): void {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
  for (const gp of navigator.getGamepads()) {
    if (!gp) continue;
    gp.buttons.forEach((b, i) => {
      const key = `${gp.index}:${i}`;
      const was = padDown.get(key) ?? false;
      if (b.pressed && !was) {
        const input = inputId('pad', i);
        const action = actionFor(activeSetup.value.controls, input);
        lastInput.value = { source: `gamepad ${gp.id.slice(0, 40)}`, code: `button ${i}`, input, action, at: Date.now() };
        if (action) controlAction(action, `pad ${i}`);
      }
      padDown.set(key, b.pressed);
    });
  }
}
// Poll even outside rides so the Settings test panel works.
setInterval(() => {
  if (!ride.value) pollGamepads();
}, 100);
