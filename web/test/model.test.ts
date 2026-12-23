import { expect, test } from "vitest";
import { Model } from "../src/data/model.ts";
import { path, reach } from "../src/data/routes.ts";
import { COND, Kind } from "../src/data/types.ts";
import { calls, core, demo, F } from "./fixture.ts";

const m = demo();
const names = (list: { func: number }[]) => list.map((x) => m.funcName(x.func));

test("functions belong to their files", () => {
  expect([...m.firstFunc]).toEqual([0, 0, 2, 4, 7, 9, 11, 12, 13]);
  expect(m.funcName(F.run)).toBe("Cli.run");
  expect([m.names[2], m.dirs[2], m.dirs[0]]).toEqual(["main.c", "app", ""]);
});

test("a key finds its function again, or at least its file", () => {
  for (let f = 0; f < m.nFuncs; f++) expect(m.find(m.key(m.fileOf(f), f))).toEqual({ file: m.fileOf(f), func: f });
  expect(m.find("core/io.c")).toEqual({ file: 3, func: null });
  expect(m.find("core/io.c::gone")).toEqual({ file: 3, func: null });
  expect(m.find("gone.c::io_write")).toBeNull();
});

test("names find functions with or without their class", () => {
  expect(m.named("run")).toEqual([F.run]);
  expect(m.named("Cli.run")).toEqual([F.run]);
  expect(m.named("main")).toEqual([F.pyMain, F.main]);
  expect(m.named("nothing")).toEqual([]);
});

test("links to the source name the commit and the lines", () => {
  expect(m.sourceUrl(3, 140, 148)).toBe("https://example.org/blob/abc123/core/io.c#L140-L148");
  expect(m.sourceUrl(3)).toBe("https://example.org/blob/abc123/core/io.c");
  expect(m.rawUrl(3)).toBe("https://example.org/raw/abc123/core/io.c");
});

test("call sites come in the order they are written, with what is around them", () => {
  const [lock, log, submit] = m.sites(F.io);
  expect([lock.name, log.name, submit.name]).toEqual(["lock_take", "io_log", "io_submit"]);
  expect([submit.line, submit.ctrl]).toEqual([145, 143]);
  expect(m.sites(F.app)[0].flags).toBe(COND);
});

test("a call through a table can reach every function in it, and one to the outside none", () => {
  const [write, copy] = m.sites(F.submit);
  expect([write.kind, write.table, write.targets]).toEqual([Kind.Indirect, "ops", [F.disk, F.net]]);
  expect([copy.kind, copy.name, copy.targets]).toEqual([Kind.External, "memcpy", []]);
  expect(m.tables(F.disk)).toEqual(["ops.write"]);
  expect(m.callees(F.submit)).toEqual([{ func: F.disk, kind: Kind.Indirect }, { func: F.net, kind: Kind.Indirect }]);
});

test("callers include the ones that come through a table", () => {
  expect(names(m.callers(F.io)).sort()).toEqual(["app_write", "test_write"]);
  expect(m.callers(F.net)).toEqual([{ func: F.submit, kind: Kind.Indirect }]);
  expect(m.callers(F.main)).toEqual([]);
});

test("callers and callees are the same calls from both ends", () => {
  const down = new Set<string>(), up = new Set<string>();
  for (let f = 0; f < m.nFuncs; f++) {
    for (const c of m.callees(f)) down.add(`${f}>${c.func}`);
    for (const c of m.callers(f)) up.add(`${c.func}>${f}`);
  }
  expect([...up].sort()).toEqual([...down].sort());
});

test("a model without its calls yet has none", () => {
  const early = demo(), bare = new (early.constructor as typeof import("../src/data/model.ts").Model)(core());
  expect([bare.sites(F.io), bare.callees(F.io), bare.together(3)]).toEqual([[], [], []]);
});

test("files that change together, most telling first", () => {
  expect(m.together(3).map((t) => t.f)).toEqual([5, 4]);
  expect(m.together(4).map((t) => t.f)).toEqual([3]);
  expect(m.together(0)).toEqual([]);
});

test("reach goes down through tables and leaves plumbing out", () => {
  const r = reach(m, [F.main]);
  expect(r.order.map((f) => m.funcName(f))).toEqual(["main", "app_write", "io_write", "lock_take", "io_submit", "lock_callback", "disk_write", "net_write"]);
  expect([r.step[F.log], r.step[F.test], r.step[F.disk], r.steps]).toEqual([-1, -1, 4, 4]);
  expect(r.files).toBe(5);
  expect(reach(m, [F.main], { plumbing: true }).step[F.log]).toBe(3);
});

test("reach goes up to every caller, and stops where it is told", () => {
  expect(reach(m, [F.disk], { up: true }).step[F.main]).toBe(4);
  expect(reach(m, [F.main], { limit: 2 }).order).toHaveLength(3);
  expect(reach(m, [F.main], { limit: 2 }).steps).toBe(2);
});

test("the shortest path, through plumbing only when there is no other", () => {
  expect(path(m, F.main, F.net)).toEqual([F.main, F.app, F.io, F.submit, F.net]);
  expect(path(m, F.main, F.log)).toEqual([F.main, F.app, F.io, F.log]);
  expect(path(m, F.net, F.main)).toEqual([]);
  expect(path(m, F.io, F.io)).toEqual([F.io]);
  expect(path(m, F.main, F.net, (f) => f !== F.submit)).toEqual([]);
});

test("two functions of one name in a file have keys of their own", () => {
  const twice = core();
  twice.funcs.name[F.read] = "disk_write";
  const model = new Model(twice);
  expect([F.disk, F.read].map((f) => model.key(5, f))).toEqual(["store/disk.c::disk_write", "store/disk.c::disk_write~2"]);
  for (const f of [F.disk, F.read]) expect(model.find(model.key(5, f))).toEqual({ file: 5, func: f });
  expect(model.find("store/disk.c::disk_write~3")).toEqual({ file: 5, func: null });
});

test("a table is named once, however many ways lead through it", () => {
  const more = calls();
  more.slots.push({ n: "write", k: Kind.Indirect, t: "ops", f: [F.disk] });
  const model = new Model(core());
  model.setCalls(more);
  expect(model.tables(F.disk)).toEqual(["ops.write"]);
});
