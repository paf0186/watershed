import { Model } from "../src/data/model.ts";
import { COND, Kind, LOOP, type Calls, type Core, type History } from "../src/data/types.ts";

/**
 * A made-up project, small enough to know by heart:
 *
 *   main -> app_write -> io_write -> lock_take -> lock_callback -> app_write (back up)
 *                                 -> io_log (plumbing)
 *                                 -> io_submit -> ops.write: disk_write or net_write; memcpy, outside
 *   test_write -> io_write, and in Python main -> Cli.run
 */
const FILES: [path: string, group: number, kind: number, lines: number, relief: number][] = [
  ["README.md", 3, 2, 40, 0], ["app/cli.py", 0, 0, 100, 0.9], ["app/main.c", 0, 0, 300, 1], ["core/io.c", 1, 0, 800, 0.6],
  ["core/lock.c", 1, 0, 500, 0.4], ["store/disk.c", 2, 0, 1200, 0], ["store/net.c", 2, 0, 90, 0.1], ["tests/test_io.c", 3, 1, 200, 1],
];
const FUNCS: [name: string, owner: number, file: number][] = [
  ["main", 0, 1], ["run", 1, 1], ["main", 0, 2], ["app_write", 0, 2], ["io_write", 0, 3], ["io_submit", 0, 3], ["io_log", 0, 3],
  ["lock_take", 0, 4], ["lock_callback", 0, 4], ["disk_write", 0, 5], ["disk_read", 0, 5], ["net_write", 0, 6], ["test_write", 0, 7],
];
export const F = { pyMain: 0, run: 1, main: 2, app: 3, io: 4, submit: 5, log: 6, lock: 7, callback: 8, disk: 9, read: 10, net: 11, test: 12 };
const D = Kind.Direct << 4, I = Kind.Indirect << 4, X = Kind.External << 4;
const CALLS: [from: number, to: number, line: number, how: number, ctrl: number][] = [
  [F.pyMain, F.run, 2, D, 0], [F.main, F.app, 3, D, 0], [F.app, F.io, 4, D | COND, 2],
  [F.io, F.lock, 1, D, 0], [F.io, F.log, 2, D, 0], [F.io, F.submit, 5, D | LOOP, 4],
  [F.submit, -1, 2, I, 0], [F.submit, -2, 6, X, 0], [F.submit, -1, 9, I, 0],
  [F.lock, F.callback, 3, D, 0], [F.callback, F.app, 1, D, 0], [F.disk, F.log, 1, D, 0], [F.test, F.io, 2, D, 0],
];

const col = <T, K extends keyof T>(rows: T[], k: K) => rows.map((r) => r[k]);

export function core(): Core {
  const links: Core["links"] = { a: [], b: [], kind: [], n: [] };
  for (const [a, b, n] of [[2, 3, 1], [3, 4, 1], [3, 5, 2], [3, 6, 2], [4, 2, 1], [5, 3, 1], [7, 3, 1]]) {
    links.a.push(a); links.b.push(b); links.kind.push(0); links.n.push(n);
  }
  return {
    format: 1,
    project: { id: "demo", name: "Demo", description: "A demo", commit: "abc123", date: "2021-01-01", built: "", repo: "",
      web: "https://example.org/blob/{commit}/{path}", raw: "https://example.org/raw/{commit}/{path}", fit: 0.8 },
    subsystems: ["App", "Core", "Store", "Tests"].map((label, i) => ({ id: label.toLowerCase(), label, about: "", neutral: i === 3 })),
    langs: ["c", "python", "markdown"], kinds: ["code", "test", "docs", "build", "data", "patch"], linkKinds: ["direct"],
    files: { path: col(FILES, 0), group: col(FILES, 1), kind: col(FILES, 2), lang: FILES.map(([p]) => (p.endsWith("c") ? 0 : p.endsWith("py") ? 1 : 2)),
      lines: col(FILES, 3), code: col(FILES, 3), comment: FILES.map(() => 0), branches: FILES.map(() => 1), level: FILES.map((f) => f[4] * 5),
      relief: col(FILES, 4), linked: FILES.map(([p]) => +(p !== "README.md")), calls3d: FILES.flatMap((_, i) => [i * 10, i, 0]), change3d: FILES.flatMap((_, i) => [0, i, i * 10]) },
    owners: ["", "Cli"], funcKinds: ["function", "method"],
    funcs: { name: col(FUNCS, 0), owner: col(FUNCS, 1), file: col(FUNCS, 2), start: FUNCS.map((_, i) => 100 + i * 10), len: FUNCS.map((_, i) => 5 + i),
      kind: FUNCS.map(([, owner]) => owner), branches: FUNCS.map(() => 1), plumbing: [F.log], entry: { [F.main]: "program start" } },
    links, includes: { a: [], b: [] },
    tours: [{ id: "write", title: "A write", about: "Down to the disk.", steps: [{ f: F.app, say: "It starts." }, { f: F.io, say: "It goes on." }, { f: F.disk, say: "It lands.", via: [F.submit], jump: false }] }],
  };
}

export function calls(): Calls {
  return { format: 1, count: FUNCS.map((_, f) => CALLS.filter(([from]) => from === f).length), target: col(CALLS, 1), line: col(CALLS, 2), how: col(CALLS, 3), ctrl: col(CALLS, 4),
    slots: [{ n: "write", k: Kind.Indirect, t: "ops", f: [F.disk, F.net] }, { n: "memcpy", k: Kind.External }] };
}

/** Ann wrote the core in 2020; Bo rewrote the disk at the end of it, and swept one line through every file. */
const ROWS: [file: number, who: number, month: number, n: number, lines: number][] = [
  [2, 1, 11, 1, 1], [3, 0, 0, 4, 900], [3, 1, 11, 1, 1], [4, 0, 2, 2, 400], [4, 1, 11, 1, 1], [5, 0, 1, 1, 300], [5, 1, 10, 5, 1500], [5, 1, 11, 1, 1],
];
export function history(): History {
  return { format: 1, first: 2020 * 12, months: 12, commits: 16,
    people: [{ name: "Ann", commits: 7, first: 0, last: 2 }, { name: "Bo", commits: 9, first: 10, last: 11 }],
    rows: { file: col(ROWS, 0), who: col(ROWS, 1), month: col(ROWS, 2), n: col(ROWS, 3), lines: col(ROWS, 4) },
    together: { a: [3, 3], b: [4, 5], n: [3, 2], share: [0.4, 0.7] } };
}

export function demo(): Model {
  const m = new Model(core());
  m.setCalls(calls()); m.history = history();
  return m;
}
export const every = (m: Model, on: (f: number) => boolean = () => true) => Uint8Array.from({ length: m.nFiles }, (_, f) => +on(f));
