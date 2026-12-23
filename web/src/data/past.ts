import type { Model } from "./model.ts";

/** What the history says about every file, over some months. */
export interface Past {
  commits: Float32Array;
  lines: Float32Array;
  /** Month of the last change, -1 for none. */
  last: Int32Array;
  /** Who changed the most lines, -1 for nobody. */
  main: Int32Array;
  /** The chosen person's share of the lines changed, 0 to 1. */
  share: Float32Array;
}

export function past(model: Model, period: [number, number] | null, person: number | null): Past {
  const n = model.nFiles, h = model.history;
  const out: Past = { commits: new Float32Array(n), lines: new Float32Array(n), last: new Int32Array(n).fill(-1),
    main: new Int32Array(n).fill(-1), share: new Float32Array(n) };
  if (!h) return out;
  const { file, who, month, n: count, lines } = h.rows;
  const [from, to] = period ?? [0, h.months];
  const top = new Float32Array(n);
  let sums = new Map<number, number>(), at = -1;
  // Rows come sorted by file, so one file's people fit in one small map.
  const close = () => {
    for (const [w, sum] of sums) if (sum > top[at]) { top[at] = sum; out.main[at] = w; }
    if (person !== null && at >= 0) out.share[at] = (sums.get(person) ?? 0) / Math.max(1, out.lines[at]);
    sums = new Map();
  };
  for (let i = 0; i < file.length; i++) {
    if (file[i] !== at) { if (at >= 0) close(); at = file[i]; }
    if (month[i] < from || month[i] > to) continue;
    out.commits[at] += count[i]; out.lines[at] += lines[i];
    out.last[at] = Math.max(out.last[at], month[i]);
    sums.set(who[i], (sums.get(who[i]) ?? 0) + lines[i] + 0.01);
  }
  if (at >= 0) close();
  return out;
}

/**
 * For each file, 48 steps from the ground up: when the lines changed there were changed, oldest
 * at the bottom, 0 for the first month of the project and 255 for the last.
 */
export function bands(model: Model): Uint8Array {
  const h = model.history!, out = new Uint8Array(model.nFiles * 48);
  const { file, month, lines } = h.rows;
  for (let i = 0; i < file.length;) {
    const f = file[i], by = new Map<number, number>();
    let total = 0;
    for (; i < file.length && file[i] === f; i++) {
      by.set(month[i], (by.get(month[i]) ?? 0) + lines[i] + 0.01); total += lines[i] + 0.01;
    }
    let step = 0, sum = 0;
    for (const m of [...by.keys()].sort((a, b) => a - b)) {
      sum += by.get(m)!;
      for (; step < 48 && step / 48 < sum / total; step++) out[f * 48 + step] = Math.round((m / h.months) * 255);
    }
  }
  return out;
}

/** Lines changed in each month, by everyone or by one person. */
export function months(model: Model, person: number | null): Float32Array {
  const h = model.history!, out = new Float32Array(h.months + 1);
  for (let i = 0; i < h.rows.file.length; i++)
    if (person === null || h.rows.who[i] === person) out[h.rows.month[i]] += h.rows.n[i];
  return out;
}

/** Who changed one file, most lines first. */
export function peopleOf(model: Model, inFile: (f: number) => boolean, period: [number, number] | null) {
  const h = model.history!, sums = new Map<number, { who: number; lines: number; commits: number; last: number }>();
  const [from, to] = period ?? [0, h.months], { file, who, month, n, lines } = h.rows;
  for (let i = 0; i < file.length; i++) {
    if (!inFile(file[i]) || month[i] < from || month[i] > to) continue;
    let sum = sums.get(who[i]);
    if (!sum) sums.set(who[i], (sum = { who: who[i], lines: 0, commits: 0, last: 0 }));
    sum.lines += lines[i]; sum.commits += n[i]; sum.last = Math.max(sum.last, month[i]);
  }
  return [...sums.values()].sort((a, b) => b.lines - a.lines);
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export function monthName(model: Model, month: number): string {
  const m = model.history!.first + month;
  return `${MONTHS[m % 12]} ${Math.floor(m / 12)}`;
}
