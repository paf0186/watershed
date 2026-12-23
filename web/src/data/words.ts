import { Gradual } from "../spare.ts";
import type { Model } from "./model.ts";
import { past } from "./past.ts";

/** One word of a cloud. */
export interface Word {
  text: string;
  group: number;
  /** How big, from 0 to 1 within its subsystem. */
  size: number;
  /** Call level: 1 mostly calls others, 0 is mostly called. */
  level: number;
  file: number | null;
  func: number | null;
  /** The number that the size shows. */
  value: number;
}

export const CLOUDS = ["words", "functions", "files"] as const;
export type CloudOf = (typeof CLOUDS)[number];
export const SIZES = ["callers", "callees", "lines", "changes"] as const;
export type CloudBy = (typeof SIZES)[number];

/** Little words, which say nothing about any code. */
const LITTLE = new Set("an all and at by do for from has if in is it no not of on or set get the to up with".split(" "));

/** The words of a name: `ll_file_getAttr2` is ll, file, get and attr. */
export function split(name: string): string[] {
  return name.replace(/([a-z\d])([A-Z])/g, "$1_$2").replace(/([A-Z])([A-Z][a-z])/g, "$1_$2").toLowerCase()
    .split(/[^a-z]+/).filter((w) => w.length > 1 && !LITTLE.has(w));
}

const cache = new WeakMap<Model, Gradual<string[][]>>();
export function gradualWords(m: Model): Gradual<string[][]> {
  let out = cache.get(m);
  const none: string[] = [];
  if (!out) cache.set(m, out = new Gradual<string[][]>([], m.nFuncs, (f) =>
    (m.core.funcKinds[m.funcs.kind[f]] === "toplevel" ? none : [...new Set(split(m.funcName(f)))])));
  return out;
}
/** The words of each function's name, once each. */
export const nameWords = (m: Model): string[][] => gradualWords(m).all;

const MOST = { words: 240, functions: 600, files: 400 };
/** How many words of a cloud are read from afar. */
export const LEAD = { words: 34, functions: 22, files: 26 };

/**
 * What sets a subsystem apart: words that its names use more than the names elsewhere do.
 * A word in every subsystem, such as `init`, says little about any of them.
 */
function vocabulary(m: Model, shown: Uint8Array): Word[] {
  const names = nameWords(m), all = new Map<string, number>(), by = new Map<number, Map<string, [n: number, level: number]>>();
  let total = 0;
  names.forEach((words, f) => {
    const file = m.fileOf(f);
    if (!shown[file]) return;
    const g = m.groupOf(file);
    let mine = by.get(g);
    if (!mine) by.set(g, mine = new Map());
    for (const w of words) {
      total++;
      all.set(w, (all.get(w) ?? 0) + 1);
      const had = mine.get(w);
      if (had) { had[0]++; had[1] += m.files.relief[file]; } else mine.set(w, [1, m.files.relief[file]]);
    }
  });
  const out: Word[] = [];
  for (const [group, mine] of by) {
    const sum = [...mine.values()].reduce((x, [n]) => x + n, 0);
    const scored = [...mine].filter(([, [n]]) => n > 1 || mine.size < 60)
      .map(([text, [n, level]]) => ({ text, n, level: level / n, score: n * Math.log((n / sum) / (all.get(text)! / total)) }))
      .filter((w) => w.score > 0).sort((a, b) => b.score - a.score).slice(0, MOST.words);
    const top = scored[0]?.score ?? 1;
    for (const w of scored) out.push({ text: w.text, group, size: (w.score / top) ** 0.42, level: w.level, file: null, func: null, value: w.n });
  }
  return out;
}

/** The words to show, biggest first in each subsystem. */
export function cloudWords(m: Model, of: CloudOf, by: CloudBy, shown: Uint8Array): Word[] {
  if (of === "words") return vocabulary(m, shown);
  const out: Word[] = [];
  if (of === "files") {
    const calls = new Map<number, number>(), { a, b, n } = m.core.links;
    if (by === "callers" || by === "callees") for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) {
      const f = by === "callers" ? b[i] : a[i];
      calls.set(f, (calls.get(f) ?? 0) + n[i]);
    }
    const commits = by === "changes" && m.history ? past(m, null, null).commits : null;
    for (let f = 0; f < m.nFiles; f++) if (shown[f]) {
      const value = by === "lines" ? m.files.lines[f] : commits ? commits[f] : calls.get(f) ?? 0;
      if (value > 0) out.push({ text: m.names[f], group: m.groupOf(f), size: 0, level: m.files.relief[f], file: f, func: null, value });
    }
  } else {
    const callers = by === "callers" ? m.callerCounts.all : null, callees = by === "callees" ? m.calleeCounts.all : null;
    for (let f = 0; f < m.nFuncs; f++) {
      const file = m.fileOf(f);
      if (!shown[file] || m.plumbing[f] || m.core.funcKinds[m.funcs.kind[f]] === "toplevel") continue;
      const value = by === "lines" ? m.funcs.len[f] : !m.calls ? 0 : (by === "callees" ? callees : callers)![f];
      if (value > 0) out.push({ text: m.funcs.name[f], group: m.groupOf(file), size: 0, level: m.files.relief[file], file, func: f, value });
    }
  }
  const groups = new Map<number, Word[]>();
  for (const w of out) { const list = groups.get(w.group); if (list) list.push(w); else groups.set(w.group, [w]); }
  return [...groups.values()].flatMap((list) => {
    list.sort((x, y) => y.value - x.value);
    const top = list[0].value;
    return list.slice(0, MOST[of]).map((w) => ({ ...w, size: (w.value / top) ** 0.36 }));
  });
}

/** Functions with this word in their names, most called first. */
export function using(m: Model, word: string, shown: Uint8Array): number[] {
  const out: number[] = [];
  nameWords(m).forEach((words, f) => { if (shown[m.fileOf(f)] && words.includes(word)) out.push(f); });
  if (!m.calls) return out;
  const n = m.callerCounts.all;
  return out.sort((a, b) => n[b] - n[a]);
}

/** Words that share a name with this one more often than chance would have it. */
export function company(m: Model, word: string, shown: Uint8Array, most = 14): { text: string; n: number }[] {
  const names = nameWords(m), all = new Map<string, number>(), near = new Map<string, number>();
  names.forEach((words, f) => {
    if (!shown[m.fileOf(f)]) return;
    const here = words.includes(word);
    for (const w of words) { all.set(w, (all.get(w) ?? 0) + 1); if (here && w !== word) near.set(w, (near.get(w) ?? 0) + 1); }
  });
  return [...near].filter(([, n]) => n > 1).map(([text, n]) => ({ text, n, score: (n * n) / all.get(text)! }))
    .sort((a, b) => b.score - a.score).slice(0, most);
}
