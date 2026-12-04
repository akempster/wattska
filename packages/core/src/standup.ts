/**
 * Stand-up prompts: short out-of-the-saddle efforts for comfort, as a
 * light game element. Prompts come on a timer and/or at the foot of
 * climbs. Honour-based: a prompt counts as done unless the rider skips it.
 */

export interface StandUpSettings {
  enabled: boolean;
  /** Minutes of riding between timed prompts (0 = no timed prompts). */
  everyMin: number;
  /** Length of each prompt. */
  durationS: number;
  /** Also prompt when a climb starts. */
  onClimbs: boolean;
  /** Grade (fraction) that counts as a climb. */
  climbGrade: number;
}

export const DEFAULT_STANDUP: StandUpSettings = {
  enabled: false,
  everyMin: 10,
  durationS: 20,
  onClimbs: true,
  climbGrade: 0.05,
};

export interface StandUpPrompt {
  n: number;
  reason: 'timer' | 'climb';
  startS: number;
  durationS: number;
  remainingS: number;
}

/** Minimum gap between any two prompts (s). */
const MIN_GAP_S = 120;

export class StandUpCoach {
  settings: StandUpSettings;
  prompted = 0;
  completed = 0;
  /** Completed in a row without skipping. */
  streak = 0;
  private active: StandUpPrompt | null = null;
  private lastEndS = 0;

  constructor(settings: StandUpSettings) {
    this.settings = settings;
  }

  /**
   * Advance with moving time (s) and the grade just ahead of the rider.
   * Returns the active prompt, if any.
   */
  update(movingS: number, gradeAhead: number, riding: boolean): StandUpPrompt | null {
    const s = this.settings;
    if (!s.enabled) {
      this.active = null;
      return null;
    }
    if (this.active) {
      this.active.remainingS = Math.max(0, this.active.startS + this.active.durationS - movingS);
      if (this.active.remainingS <= 0) {
        this.completed++;
        this.streak++;
        this.lastEndS = movingS;
        this.active = null;
      }
      return this.active;
    }
    if (!riding) return null;
    const since = movingS - this.lastEndS;
    let reason: StandUpPrompt['reason'] | null = null;
    if (s.everyMin > 0 && since >= s.everyMin * 60) reason = 'timer';
    else if (s.onClimbs && gradeAhead >= s.climbGrade && since >= MIN_GAP_S) reason = 'climb';
    if (!reason) return null;
    this.prompted++;
    this.active = { n: this.prompted, reason, startS: movingS, durationS: s.durationS, remainingS: s.durationS };
    return this.active;
  }

  skip(movingS: number): void {
    if (!this.active) return;
    this.active = null;
    this.streak = 0;
    this.lastEndS = movingS;
  }

  get stats(): { prompted: number; completed: number } {
    return { prompted: this.prompted, completed: this.completed };
  }
}
