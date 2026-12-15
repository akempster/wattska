/**
 * How far a cyclist leans into a bend in the 3D view: the angle that balances
 * speed against how tight the line ridden is, atan(v² / (r·g)).
 */
import { pathPose, type Route, type RoutePath } from '@neutron/core';

const G = 9.81;
/** The furthest anyone leans (rad, about 34°): further looks like a crash. */
export const MAX_LEAN = 0.6;
/** Bends are measured over this much road either side (m): road points are 10 m apart, so less would twitch. */
const HALF_M = 6;
/** More turn than this across that stretch isn't a bend: it's where the rider turned round. */
const NOT_A_BEND = 1.2;
/** Most of the sideways push taken from moving across the road (m/s²). */
const MAX_ACROSS = 1.2;
/** How quickly the lean follows (1/s); the road is read that much further ahead to make up for it. */
const FOLLOW = 5;

/** How sharply the road bends at d (1/m): positive to the right, 0 when straight. */
export function bendAt(route: Route, path: RoutePath, d: number): number {
  const turn = pathPose(route, path, d + HALF_M).heading - pathPose(route, path, d - HALF_M).heading;
  const t = Math.atan2(Math.sin(turn), Math.cos(turn));
  return Math.abs(t) > NOT_A_BEND ? 0 : t / (2 * HALF_M);
}

/** The furthest the bike points away from the road's direction when crossing it (rad). */
const MAX_STEER = 0.3;

/** One rider's lean, eased from frame to frame. */
export class Lean {
  /** Radians, positive to the right. */
  angle = 0;
  /** Which way the bike points from the road's own direction, as it moves across it (rad, positive right). */
  steer = 0;
  private d: number | null = null;
  private speed = 0;
  private lateral = 0;
  private acrossV = 0;
  private acrossA = 0;

  /** Call every frame with where the rider is shown. `upright`: straighten up whatever the road does. */
  update(route: Route, path: RoutePath, d: number, lateralM: number, dt: number, upright = false): number {
    if (dt <= 0) return this.angle;
    const moved = this.d == null ? 0 : d - this.d;
    if (this.d == null || Math.abs(moved) > 50) {
      // The first frame, or a jump: start from here, not from how far that was.
      this.d = d;
      this.lateral = lateralM;
      this.acrossV = this.acrossA = this.steer = 0;
      return this.angle;
    }
    const ease = (k: number) => 1 - Math.exp(-dt * k);
    this.speed += (Math.max(0, moved / dt) - this.speed) * ease(4);
    this.d = d;
    // Changing lane (or cutting a bend on the racing line) bends the line ridden too.
    const v = this.acrossV;
    this.acrossV += ((lateralM - this.lateral) / dt - this.acrossV) * ease(4);
    this.acrossA += ((this.acrossV - v) / dt - this.acrossA) * ease(4);
    this.lateral = lateralM;
    this.steer = this.speed < 1 || upright ? this.steer * (1 - ease(FOLLOW)) : Math.max(-MAX_STEER, Math.min(MAX_STEER, Math.atan2(this.acrossV, this.speed)));
    const across = this.speed < 1 ? 0 : Math.max(-MAX_ACROSS, Math.min(MAX_ACROSS, this.acrossA));
    const push = this.speed * this.speed * bendAt(route, path, d + this.speed / FOLLOW) + across;
    const want = upright ? 0 : Math.max(-MAX_LEAN, Math.min(MAX_LEAN, Math.atan(push / G)));
    this.angle += (want - this.angle) * ease(FOLLOW);
    return this.angle;
  }
}
