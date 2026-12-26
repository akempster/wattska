/** No new frame for this long (ms): the picture has stopped. */
export const LOST_MS = 2500;
/** Ask again this long after asking (ms), if nothing has come of it. */
export const ASK_AGAIN_MS = 6000;
/** Never wait longer than this between asks (ms). */
export const ASK_AT_MOST_MS = 24_000;
/** A picture that has kept coming this long (ms) is up and running. */
const RUNNING_MS = 3000;

/**
 * When a screen should ask the domestique for its picture. Asking starts the setting up over again,
 * so a computer too slow to finish within one wait would never get there: an offer or a first frame
 * gets the full time to lead to more, and each ask that came to nothing is given twice as long as the last.
 */
export class Asking {
  private since = -Infinity;
  private waitMs = 0;
  private frameAt = -Infinity;
  private comingFrom = -Infinity;

  /** Frames are arriving. */
  coming(now: number): boolean {
    return now - this.frameAt < LOST_MS;
  }

  due(now: number): boolean {
    return !this.coming(now) && now - this.since >= this.waitMs;
  }

  asked(now: number): void {
    this.since = now;
    this.waitMs = Math.min(ASK_AT_MOST_MS, this.waitMs * 2 || ASK_AGAIN_MS);
  }

  /** It has answered: the wait starts from here. */
  heard(now: number): void {
    this.since = now;
  }

  /** A frame has been shown. Once they've kept coming a while, a stop is news: ask again at once. */
  frame(now: number): void {
    if (!this.coming(now)) this.comingFrom = now;
    this.frameAt = this.since = now;
    if (now - this.comingFrom >= RUNNING_MS) this.waitMs = 0;
  }

  /** Stopped following: start afresh. */
  reset(): void {
    this.since = this.frameAt = -Infinity;
    this.waitMs = 0;
  }

  /** There may be someone new to ask: don't wait. */
  askNow(): void {
    this.since = -Infinity;
    this.waitMs = 0;
  }
}
