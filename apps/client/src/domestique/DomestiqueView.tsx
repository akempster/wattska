/** The 3D view as the domestique draws it: its video, with this device's own route strip and HUD over it. */
import type { ReadonlySignal } from '@preact/signals';
import { signal, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import type { RiderLook, RideSnapshot, Route } from '@neutron/core';
import { log, setViewDescriber, snap } from '../store.ts';
import { ChaseView, paintStrip, QualityBadge } from '../views/ChaseView.tsx';
import { DistanceFollower } from '../views/follow.ts';
import { GhostSmoother } from '../views/ghostSmoothing.ts';
import { domestiqueHere, Follow } from './follow.ts';

/** Give the picture this long to arrive before drawing here instead (ms); less when there's nobody to ask. */
const PATIENCE_MS = 6000;
const NOBODY_MS = 1500;
/** After a drop it must hold this long before this device stops drawing again (ms). */
const STEADY_MS = 3000;

const following = signal<Follow | null>(null);
let users = 0;

/** One link for the ride screen, while it's open: it knows whether there's a domestique, and fetches its picture. */
export function useFollow(): Follow | null {
  useEffect(() => {
    if (!users++) following.value = new Follow();
    return () => {
      if (--users) return;
      following.peek()?.close();
      following.value = null;
    };
  }, []);
  return following.value;
}

export function DomestiqueView({
  follow,
  route,
  source = snap,
  standing,
  look,
}: {
  follow: Follow;
  route: Route;
  source?: ReadonlySignal<RideSnapshot | null>;
  standing?: ReadonlySignal<boolean>;
  look?: RiderLook;
}) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const strip = useRef<HTMLCanvasElement>(null);
  /** Waiting for the first picture, showing it, or drawing here because it isn't coming. */
  const shown = useSignal<'waiting' | 'theirs' | 'ours'>('waiting');
  const badge = useSignal('');
  const routeRef = useRef(route);
  routeRef.current = route;
  const jersey = useRef(look?.jersey);
  jersey.current = look?.jersey;

  useEffect(() => {
    const v = video.current!;
    const el = box.current!;
    follow.want(() => ({ w: el.clientWidth * devicePixelRatio, h: el.clientHeight * devicePixelRatio }));
    const sized = new ResizeObserver(() => follow.resized());
    sized.observe(el);
    let gone = false;
    let frames = 0;
    const onFrame = () => {
      if (gone) return;
      frames++;
      follow.frame();
      v.requestVideoFrameCallback(onFrame);
    };
    v.requestVideoFrameCallback(onFrame);
    const stop = follow.stream.subscribe((s) => {
      v.srcObject = s;
      if (s) void v.play().catch(() => {});
    });
    const began = performance.now();
    let steadySince = 0;
    let ticks = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      const coming = follow.coming;
      steadySince = coming ? steadySince || now : 0;
      const was = shown.peek();
      if (coming && (was === 'waiting' || (was === 'ours' && now - steadySince > STEADY_MS))) shown.value = 'theirs';
      else if (!coming && (was === 'theirs' || (was === 'waiting' && now - began > (domestiqueHere.peek() ? PATIENCE_MS : NOBODY_MS)))) shown.value = 'ours';
      if (shown.peek() !== was) log(shown.peek() === 'theirs' ? `3D view: drawn by the domestique (${v.videoWidth}×${v.videoHeight})` : '3D view: no picture from the domestique, drawing it here');
      if (++ticks % 4 === 0) {
        badge.value = `HD ${v.videoWidth}×${v.videoHeight} · ${frames} fps`;
        frames = 0;
      }
    }, 250);
    return () => {
      gone = true;
      clearInterval(tick);
      sized.disconnect();
      stop();
      follow.want(null);
    };
  }, [follow, source]);

  const ours = shown.value === 'ours';
  useEffect(() => {
    if (ours) return;
    if (source === snap) setViewDescriber(() => badge.peek());
    const at = new DistanceFollower(source.peek()?.distanceM ?? 0);
    const smooth = new GhostSmoother();
    let raf = requestAnimationFrame(function draw() {
      raf = requestAnimationFrame(draw);
      const s = source.peek();
      if (strip.current) paintStrip(strip.current, routeRef.current, at.update(s, routeRef.current), smooth.update(s), source, jersey.current);
    });
    return () => {
      cancelAnimationFrame(raf);
      if (source === snap) setViewDescriber(null);
    };
  }, [ours, source]);

  return (
    <div ref={box} class="profile-canvas chase-view domestique-view">
      <video ref={video} muted playsInline autoPlay disablePictureInPicture />
      {ours ? (
        <ChaseView route={route} source={source} standing={standing} look={look} note={domestiqueHere.value ? 'No HD picture yet' : 'HD computer is away'} />
      ) : (
        <>
          <canvas ref={strip} class="chase-strip" />
          {shown.value === 'waiting' && <div class="chase-loading">Getting the picture…</div>}
          {shown.value === 'theirs' && <QualityBadge text={badge.value} />}
        </>
      )}
    </div>
  );
}
