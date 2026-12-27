/**
 * The computer that does the heavy work: it follows the ride, draws the 3D view at the best
 * quality and sends the picture to whichever screens ask. It draws only while one does.
 * Usually run without a window, by scripts/domestique.mjs. See docs/domestique.md.
 */
import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { BUILD } from '../build.ts';
import { useLiveRide } from '../pages/liveRide.ts';
import { checkServer, refreshExploration, reloadApp, serverBuild } from '../store.ts';
import { ChaseView } from '../views/ChaseView.tsx';
import { QUALITY_PREFS } from '../views/chase/quality.ts';
import { Pull, type Sending } from './pull.ts';

/** How often to look for a newer app, while nobody is watching (ms). */
const UPDATE_MS = 60_000;
/** After failing to draw, how soon to look for a newer app, and to start over whatever the server has (ms). */
const RETRY_MS = 5000;
const START_OVER_MS = 60_000;

export function DomestiquePage({ level }: { level: string | null }) {
  /** `#domestique/high` and so on, for a computer that can't manage the best. */
  const quality = QUALITY_PREFS.find((q) => q.id === level)?.id ?? 'tour';
  const { f, view, standing, route, look } = useLiveRide();
  const pull = useMemo(() => new Pull(), []);
  useEffect(() => () => pull.close(), [pull]);
  const sending = useSignal<Sending | null>(null);
  const wide = useSignal(innerWidth);
  const wanted = pull.screens.value > 0;
  const rideId = f?.snap.rideId ?? null;
  /** The ride whose explored country has been fetched: the mist is laid out when the view is built. */
  const mapped = useSignal<string | null>(null);

  useEffect(() => {
    if (rideId) void refreshExploration().finally(() => (mapped.value = rideId));
  }, [rideId]);

  useEffect(() => {
    const onSize = () => (wide.value = innerWidth);
    addEventListener('resize', onSize);
    return () => removeEventListener('resize', onSize);
  }, []);

  // Load everything it draws with now: once the server is updated, it only has the new version's files.
  useEffect(() => {
    if (quality === 'tour') void import('../views/chase/fine/index.ts').catch(() => {});
  }, []);

  /** It couldn't draw: most likely this app is older than the server's. There's no picture to interrupt, so start over. */
  const failed = useSignal(false);
  useEffect(() => {
    if (!failed.value) return;
    const since = Date.now();
    const id = setInterval(async () => {
      if ((await checkServer()) && (serverBuild.peek()?.version !== BUILD.version || Date.now() - since >= START_OVER_MS)) void reloadApp();
    }, RETRY_MS);
    return () => clearInterval(id);
  }, [failed.value]);

  const drawing = wanted && !!f && !!route && mapped.value === rideId;
  useEffect(() => {
    if (!drawing) return void (sending.value = null);
    const id = setInterval(() => void pull.sending().then((s) => (sending.value = s)), 2000);
    return () => clearInterval(id);
  }, [drawing]);

  // Kept running for weeks: follow the server to its new version, but never in the middle of a picture.
  useEffect(() => {
    if (wanted) return;
    const id = setInterval(async () => {
      if ((await checkServer()) && serverBuild.peek()?.version !== BUILD.version && !pull.screens.peek()) void reloadApp();
    }, UPDATE_MS);
    return () => clearInterval(id);
  }, [wanted]);

  const { w, h } = pull.size.value;
  const s = sending.value;
  const says = pull.relieved.value
    ? 'Another computer has taken over. Reload to take it back.'
    : !f
      ? 'Ready. Waiting for a ride.'
      : !wanted
        ? 'Ready. Waiting for a screen to choose HD.'
        : failed.value
          ? "The 3D view couldn't start. Trying again shortly."
          : s
            ? `Sending ${s.w}×${s.h} at ${Math.round(s.fps)} fps, ${s.mbps.toFixed(1)} Mbit/s, to ${pull.screens.value} screen${pull.screens.value === 1 ? '' : 's'}${s.hardware === false ? ' (without the graphics card’s encoder)' : ''}`
            : 'Getting the picture ready…';
  // For the script that runs this page, which has no window to show it in.
  useEffect(() => {
    console.info('domestique:', says);
  }, [says]);

  return (
    <div class="domestique-page">
      {drawing && (
        <div class="draws" style={{ width: `${w / devicePixelRatio}px`, height: `${h / devicePixelRatio}px`, transform: `scale(${(wide.value * devicePixelRatio) / w})` }}>
          <ChaseView key={rideId} route={route!} source={view} standing={standing} look={look} quality={quality} onCanvas={(c) => pull.picture(c)} onFailed={() => (failed.value = true)} />
        </div>
      )}
      <p class="says" role="status">
        {says}
      </p>
    </div>
  );
}
