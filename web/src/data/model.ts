import { Gradual } from "../spare.ts";
import type { Calls, Core, History } from "./types.ts";
import { Kind } from "./types.ts";

/** One call as it is written in the source. */
export interface Site {
  line: number;
  kind: Kind;
  flags: number;
  /** Line of the `if`, loop or `case` around it, 0 for none. */
  ctrl: number;
  /** The functions it can reach: one, several for a call through a table, none for outside. */
  targets: number[];
  name: string;
  /** The table, for a call through one. */
  table: string;
}

export interface Caller { func: number; kind: Kind }

/** A project, with the lookups that the views share. */
export class Model {
  readonly files: Core["files"];
  readonly funcs: Core["funcs"];
  readonly nFiles: number;
  readonly nFuncs: number;
  /** Functions of file f are firstFunc[f] .. firstFunc[f + 1]. */
  readonly firstFunc: Int32Array;
  readonly plumbing: Uint8Array;
  readonly names: string[];
  readonly dirs: string[];
  /** 0 for the highest call level, 1 for the lowest: `relief` turned into a rank. */
  readonly fileByPath: Map<string, number>;

  /** Names in small letters, for looking through all of them: the function's own, and with its class. */
  readonly lowNames: Gradual<string[]>;
  readonly lowFullNames: Gradual<string[]>;
  readonly lowPaths: string[];
  /** How many functions call each one, and how many it calls. */
  callerCounts = new Gradual(new Int32Array(0), 0, () => 0);
  calleeCounts = this.callerCounts;

  calls: Calls | null = null;
  history: History | null = null;
  private callStart = new Int32Array(0);
  private callerStart = new Int32Array(0);
  private callerFunc = new Int32Array(0);
  private callerKind = new Uint8Array(0);
  private implOf = new Map<number, number[]>();
  private slotCallers = new Map<number, number[]>();
  private funcsByName: Map<string, number[]> | null = null;
  private neighbours: Map<number, { f: number; n: number; share: number }[]> | null = null;

  constructor(readonly core: Core) {
    this.files = core.files;
    this.funcs = core.funcs;
    this.nFiles = core.files.path.length;
    this.nFuncs = core.funcs.name.length;
    this.firstFunc = new Int32Array(this.nFiles + 1);
    for (const f of core.funcs.file) this.firstFunc[f + 1]++;
    for (let i = 0; i < this.nFiles; i++) this.firstFunc[i + 1] += this.firstFunc[i];
    this.plumbing = new Uint8Array(this.nFuncs);
    for (const f of core.funcs.plumbing) this.plumbing[f] = 1;
    this.names = core.files.path.map((p) => p.slice(p.lastIndexOf("/") + 1));
    this.dirs = core.files.path.map((p) => p.slice(0, Math.max(0, p.lastIndexOf("/"))));
    this.fileByPath = new Map(core.files.path.map((p, i) => [p, i]));
    this.lowPaths = core.files.path.map((p) => p.toLowerCase());
    this.lowNames = new Gradual<string[]>([], this.nFuncs, (f) => this.funcs.name[f].toLowerCase());
    this.lowFullNames = new Gradual<string[]>([], this.nFuncs, (f) => this.funcName(f).toLowerCase());
  }

  // -- names ---------------------------------------------------------------

  /** `Class.method`, or the plain name. */
  funcName(f: number): string {
    const owner = this.core.owners[this.funcs.owner[f]];
    return owner ? `${owner}.${this.funcs.name[f]}` : this.funcs.name[f];
  }

  fileOf(f: number): number { return this.funcs.file[f]; }
  groupOf(file: number): number { return this.files.group[file]; }
  entry(f: number): string { return this.funcs.entry[f] ?? ""; }

  /**
   * A name that finds the function again in a later index: `path::Class.method`, with `~2` for
   * the second of that name in the file, such as a setter.
   */
  key(file: number, func: number | null): string {
    if (func === null) return this.files.path[file];
    const name = this.funcName(func);
    let nth = 1;
    for (let f = this.firstFunc[file]; f < func; f++) if (this.funcName(f) === name) nth++;
    return `${this.files.path[file]}::${name}${nth > 1 ? `~${nth}` : ""}`;
  }

  find(key: string): { file: number; func: number | null } | null {
    const [path, last = ""] = key.split("::"), [name, nth = "1"] = last.split("~");
    const file = this.fileByPath.get(path);
    if (file === undefined) return null;
    if (!name) return { file, func: null };
    let left = +nth;
    for (let f = this.firstFunc[file]; f < this.firstFunc[file + 1]; f++)
      if (this.funcName(f) === name && --left === 0) return { file, func: f };
    return { file, func: null };
  }

  /** Every function with this name, with or without its class. */
  named(name: string): number[] {
    if (!this.funcsByName) {
      this.funcsByName = new Map();
      for (let f = 0; f < this.nFuncs; f++)
        for (const key of new Set([this.funcs.name[f], this.funcName(f)])) {
          const list = this.funcsByName.get(key);
          if (list) list.push(f); else this.funcsByName.set(key, [f]);
        }
    }
    return this.funcsByName.get(name) ?? [];
  }

  sourceUrl(file: number, line = 0, last = 0): string {
    const { web, commit } = this.core.project;
    if (!web) return "";
    const at = line ? `#L${line}${last > line ? `-L${last}` : ""}` : "";
    return web.replace("{commit}", commit).replace("{path}", encodeURI(this.files.path[file])) + at;
  }

  rawUrl(file: number): string {
    const { raw, commit } = this.core.project;
    const path = encodeURI(this.files.path[file]);
    return raw ? raw.replace("{commit}", commit).replace("{path}", path) : "";
  }

  // -- calls ---------------------------------------------------------------

  setCalls(calls: Calls): void {
    const n = this.nFuncs;
    this.callStart = new Int32Array(n + 1);
    for (let f = 0; f < n; f++) this.callStart[f + 1] = this.callStart[f] + calls.count[f];
    // Callers, the other way round. A call through a table is a call from its slot.
    const start = new Int32Array(n + 1);
    for (const t of calls.target) if (t >= 0) start[t + 1]++;
    for (let i = 0; i < n; i++) start[i + 1] += start[i];
    const at = start.slice();
    const func = new Int32Array(start[n]), kind = new Uint8Array(start[n]);
    for (let f = 0; f < n; f++)
      for (let i = this.callStart[f]; i < this.callStart[f + 1]; i++) {
        const t = calls.target[i];
        if (t >= 0) { func[at[t]] = f; kind[at[t]++] = calls.how[i] >> 4; }
        else {
          const list = this.slotCallers.get(-1 - t);
          if (list) list.push(f); else this.slotCallers.set(-1 - t, [f]);
        }
      }
    calls.slots.forEach((slot, i) => {
      for (const f of slot.f ?? []) {
        const list = this.implOf.get(f);
        if (list) list.push(i); else this.implOf.set(f, [i]);
      }
    });
    this.callerStart = start; this.callerFunc = func; this.callerKind = kind;
    this.calls = calls;
    this.callerCounts = new Gradual(new Int32Array(n), n, (f) => this.callers(f).length);
    this.calleeCounts = new Gradual(new Int32Array(n), n, (f) => this.callees(f).length);
  }

  /** The calls a function makes, in the order they are written. */
  sites(f: number): Site[] {
    const c = this.calls;
    if (!c) return [];
    const out: Site[] = [], base = this.funcs.start[f];
    for (let i = this.callStart[f]; i < this.callStart[f + 1]; i++) {
      const t = c.target[i], slot = t < 0 ? c.slots[-1 - t] : null;
      out.push({
        line: base + c.line[i], kind: c.how[i] >> 4, flags: c.how[i] & 15,
        ctrl: c.ctrl[i] ? base + c.ctrl[i] - 1 : 0,
        targets: slot ? slot.f ?? [] : [t],
        name: slot ? slot.n : this.funcName(t),
        table: slot?.t ?? "",
      });
    }
    return out;
  }

  /** Who calls a function, directly or through a table it is in. One entry for each caller. */
  callers(f: number): Caller[] {
    const seen = new Map<number, Kind>();
    for (let i = this.callerStart[f]; i < this.callerStart[f + 1]; i++)
      if (!seen.has(this.callerFunc[i])) seen.set(this.callerFunc[i], this.callerKind[i]);
    for (const slot of this.implOf.get(f) ?? [])
      for (const caller of this.slotCallers.get(slot) ?? [])
        if (!seen.has(caller)) seen.set(caller, this.calls!.slots[slot].k);
    seen.delete(f);
    return [...seen].map(([func, kind]) => ({ func, kind }));
  }

  /** The functions a function can reach in one call. */
  callees(f: number): Caller[] {
    const c = this.calls, seen = new Map<number, Kind>();
    if (c) for (let i = this.callStart[f]; i < this.callStart[f + 1]; i++) {
      const t = c.target[i];
      for (const g of t >= 0 ? [t] : c.slots[-1 - t].f ?? [])
        if (!seen.has(g)) seen.set(g, c.how[i] >> 4);
    }
    seen.delete(f);
    return [...seen].map(([func, kind]) => ({ func, kind }));
  }

  /** Tables a function is reached through, such as `file_operations.open`. */
  tables(f: number): string[] {
    return [...new Set((this.implOf.get(f) ?? []).map((s) => {
      const slot = this.calls!.slots[s];
      return slot.t ? `${slot.t}.${slot.n}` : slot.n;
    }))];
  }

  // -- history -------------------------------------------------------------

  /** Files that change in the same commits as this one, most telling first. */
  together(file: number): { f: number; n: number; share: number }[] {
    if (!this.history) return [];
    if (!this.neighbours) {
      this.neighbours = new Map();
      const { a, b, n, share } = this.history.together;
      const add = (from: number, f: number, i: number) => {
        const list = this.neighbours!.get(from), item = { f, n: n[i], share: share[i] };
        if (list) list.push(item); else this.neighbours!.set(from, [item]);
      };
      for (let i = 0; i < a.length; i++) { add(a[i], b[i], i); add(b[i], a[i], i); }
      for (const list of this.neighbours.values()) list.sort((x, y) => y.share - x.share);
    }
    return this.neighbours.get(file) ?? [];
  }
}
