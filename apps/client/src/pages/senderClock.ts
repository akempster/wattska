/** How long a quick arrival counts for (ms): the two clocks drift apart by far less than a frame in this time. */
const WINDOW_MS = 30_000;
/** Later than this, this many times in a row, isn't the network: one of the clocks has been set. */
const RESET_MS = 2000;
const RESET_AFTER = 4;

/**
 * When a snapshot from another device was taken, by this device's clock.
 *
 * Their clocks differ by an unknown amount, and each snapshot takes its own time to get here. The quickest
 * of the recent ones shows the difference best, so all are placed by that. One held up on the way then
 * counts as old news, instead of pulling the rider back to where they were when it was sent.
 */
export class SenderClock {
  private recent: { at: number; off: number }[] = [];
  private late = 0;

  /** `sentT` by the sender's clock, `at` (arrival) by this one's. Never later than `at`. */
  placed(sentT: number, at: number): number {
    const off = at - sentT;
    if (!Number.isFinite(off)) return at;
    this.recent = this.recent.filter((r) => at >= r.at && at - r.at < WINDOW_MS);
    const least = Math.min(...this.recent.map((r) => r.off));
    this.late = off - least > RESET_MS ? this.late + 1 : 0;
    if (this.late >= RESET_AFTER) {
      this.recent = [];
      this.late = 0;
    }
    this.recent.push({ at, off });
    return sentT + Math.min(...this.recent.map((r) => r.off));
  }
}
