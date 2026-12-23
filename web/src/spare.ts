/** Runs in the browser's spare time, a little at a time, for as long as it says there is more to do. */
export function spare(work: () => boolean): void {
  const later = () => { if ("requestIdleCallback" in globalThis) requestIdleCallback(go, { timeout: 4000 }); else setTimeout(go, 40); };
  const go = (left?: IdleDeadline) => {
    const until = performance.now() + Math.min(8, Math.max(2, left?.timeRemaining() ?? 4));
    do if (!work()) return; while (performance.now() < until);
    later();
  };
  later();
}

let touched = 0;
for (const type of ["pointermove", "pointerdown", "wheel", "keydown"]) globalThis.addEventListener?.(type, () => { touched = performance.now(); }, { passive: true, capture: true });

/** Runs once nobody has touched anything for a moment: for work that holds up the screen. */
export function quiet(run: () => void, ms = 900): void {
  const wait = touched + ms - performance.now();
  if (wait > 0) setTimeout(() => quiet(run, ms), wait); else run();
}

/** Values that are made bit by bit in spare time, or at once when somebody wants them all. */
export class Gradual<T extends { [i: number]: unknown }> {
  private at = 0;
  constructor(private values: T, private count: number, private make: (i: number) => T[number]) {}

  /** Make some more; false when there are no more to make. */
  more = (): boolean => {
    for (const end = Math.min(this.count, this.at + 100); this.at < end; this.at++) this.values[this.at] = this.make(this.at);
    return this.at < this.count;
  };

  get all(): T { while (this.more()); return this.values; }
}
