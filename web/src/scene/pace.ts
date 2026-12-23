/** Over this many milliseconds a frame, movement no longer looks smooth. */
const SLOW = 24, FRAMES = 12, SCALES = [1, 0.75, 0.55];

/**
 * How many pixels to draw while things move. A graphics card that cannot keep up gets fewer, and
 * the picture is sharp again as soon as it rests. When fewer pixels do not help, the card was not
 * what held it up, and the picture stays as it was.
 */
export class Pace {
  private step = 0;
  private times: number[] = [];
  /** How long a frame took before there were fewer pixels, until it is known whether that helped. */
  private before = 0;
  private good = 0;
  private patience = 20;
  private vain = false;

  get scale(): number { return SCALES[this.step]; }

  /** Takes the time from one frame to the next, while things move. */
  frame(ms: number): void {
    if (this.vain || this.times.push(ms) < FRAMES) return;
    const mid = this.times.sort((a, b) => a - b)[FRAMES / 2], { before } = this;
    this.times = []; this.before = 0;
    if (before && mid > before * 0.85) { this.step--; this.vain = true; return; }
    if (mid > SLOW) {
      this.good = 0;
      if (this.step + 1 < SCALES.length) { this.step++; this.before = mid; }
    } else if (this.step && ++this.good >= this.patience) {
      // Perhaps something else was busy then. Each try waits longer than the last.
      this.step--; this.good = 0; this.patience *= 3;
    }
  }
}
