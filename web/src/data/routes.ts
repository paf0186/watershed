import type { Model } from "./model.ts";

/** What a function reaches, or is reached from, one call further at each step. */
export interface Reach {
  /** Steps from the start, or -1. */
  step: Int32Array;
  /** The function each one was reached from. */
  from: Int32Array;
  order: number[];
  steps: number;
  files: number;
}

export interface WalkOptions {
  up?: boolean;
  /** Go through logging, lists and other plumbing too. */
  plumbing?: boolean;
  limit?: number;
  allow?: (f: number) => boolean;
}

export function reach(model: Model, starts: number[], options: WalkOptions = {}): Reach {
  const { up = false, plumbing = false, limit = Infinity, allow = () => true } = options;
  const step = new Int32Array(model.nFuncs).fill(-1), from = new Int32Array(model.nFuncs).fill(-1);
  const order: number[] = [], files = new Set<number>();
  let front = starts.filter((f) => step[f] < 0 && ((step[f] = 0), true)), steps = 0;
  while (front.length) {
    for (const f of front) { order.push(f); files.add(model.fileOf(f)); }
    if (steps >= limit) break;
    const next: number[] = [];
    for (const f of front)
      for (const { func } of up ? model.callers(f) : model.callees(f))
        if (step[func] < 0 && (plumbing || !model.plumbing[func]) && allow(func)) {
          step[func] = steps + 1; from[func] = f; next.push(func);
        }
    if (next.length) steps++;
    front = next;
  }
  return { step, from, order, steps, files: files.size };
}

/** The shortest way calls get from one function to another, both ends included. */
export function path(model: Model, a: number, b: number, allow?: (f: number) => boolean): number[] {
  if (a === b) return [a];
  for (const plumbing of [false, true]) {
    const { step, from } = reach(model, [a], { plumbing, allow: (f) => f === b || !allow || allow(f) });
    if (step[b] < 0) continue;
    const out = [b];
    while (out[0] !== a) out.unshift(from[out[0]]);
    return out;
  }
  return [];
}
