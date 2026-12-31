/**
 * Client application state: connected devices, live telemetry, the active
 * ride, and persistence. UI components read these signals.
 *
 * The state lives in `store/`, one module per part; this re-exports what the pages use.
 */
export {
  profile,
  profileIsDefault,
  devices,
  deviceStates,
  live,
  routes,
  ride,
  snap,
  lastCommand,
  standUpPrompt,
  standUpScore,
  workouts,
  lastInput,
  shiftFlash,
  pressFlash,
  realRideUnderWay,
  rideScreen,
  rideUnderWay,
  type FinishedRide,
  finished,
  recovery,
  trainer,
  mapOpen,
} from './store/state.ts';
export { logLines, log } from './store/log.ts';
export {
  setups,
  activeSetupId,
  activeSetup,
  setupsSync,
  saveSetup,
  updateActiveSetup,
  deleteSetup,
  activateSetup,
  feel,
  standUpSettings,
  saveStandUp,
} from './store/setups.ts';
export { serverOnline, serverBuild, compatibility, checkServer, reloadApp } from './store/server.ts';
export { myLook, refreshProfile, saveProfile, saveFeel } from './store/profile.ts';
export {
  connectBle,
  connectController,
  connectTacxFec,
  simulator,
  connectSimulator,
  connectReplay,
  disconnect,
  sendManual,
  describe,
} from './store/devices.ts';
export { KNOWN_TRY_EVERY_MS, connectKnown, knownDevices } from './store/known.ts';
export { traceSize, tracing, startTrace, autoTrace, setAutoTrace, stopTrace } from './store/tracing.ts';
export {
  loadRoute,
  loadWorkout,
  refreshWorkouts,
  ghostOffers,
  loadGhostOffers,
  refreshRoutes,
} from './store/library.ts';
export {
  type RideSetup,
  pickWay,
  leaveShop,
  prepareRide,
  startRide,
  togglePause,
  holdRide,
  lap,
  setMode,
  adjustErg,
  finishRide,
} from './store/rides.ts';
export { worldPlace, freeStart, syncPlace } from './store/freeRide.ts';
export {
  exploration,
  rideGels,
  liveGels,
  gelBalance,
  unlockedRoad,
  roadOpen,
  shopReachable,
  routeLock,
  refreshExploration,
  setOpenAll,
  buyRoads,
  careerLevel,
  refreshLevel,
} from './store/exploring.ts';
export { liveSegment } from './store/segments.ts';
export { warp, WARPS, onSimulator, setWarp, seekRide, setViewDescriber, dropMarker } from './store/clock.ts';
export { saveMarkerNotes, saveRecovered, discardRecovered } from './store/saving.ts';
export { type ControlAction, controlAction, setRacingLine, keyAction, pollGamepads } from './store/controls.ts';
export { init } from './store/start.ts';
export type { Trainer } from '@wattska/devices';
export { rideLevel, rideNote } from './store/rewards.ts';
export { joinRide, splitRide } from './store/joining.ts';
