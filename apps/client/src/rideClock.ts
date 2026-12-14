/**
 * The ride's clock: wall-clock milliseconds (so ride files carry real times), but
 * moving on by a monotonic clock, so it never steps backwards or jumps when the
 * device corrects its time. A step back used to pause the once-a-second samples
 * while the ride carried on, then the next sample showed ~13 m from nowhere.
 * It can also run faster than real time (fast-forwarding simulator test rides).
 */
export class RideClock {
  private anchor: { mono: number; ride: number };
  private rate = 1;
  private readonly mono: () => number;
  private readonly wall: () => number;

  /** `mono` never goes backwards (performance.now); `wall` is the device's clock (Date.now). */
  constructor(mono: () => number = () => performance.now(), wall: () => number = () => Date.now()) {
    this.mono = mono;
    this.wall = wall;
    this.anchor = { mono: this.mono(), ride: this.wall() };
  }

  /** Ride time now (ms). */
  now(): number {
    return this.anchor.ride + (this.mono() - this.anchor.mono) * this.rate;
  }

  /** How many times real time it runs. */
  get warp(): number {
    return this.rate;
  }

  /** Change the speed from now on, without a jump. */
  setWarp(x: number): void {
    this.anchor = { mono: this.mono(), ride: this.now() };
    this.rate = x;
  }

  /** Back to real time, lined up with the wall clock again (between rides). */
  reset(): void {
    this.rate = 1;
    this.anchor = { mono: this.mono(), ride: this.wall() };
  }
}
