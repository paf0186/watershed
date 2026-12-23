import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { calls, core, F, history } from "./fixture.ts";

// The state looks at the window when it loads, so there has to be one first.
let s: typeof import("../src/state.ts"), address: typeof import("../src/address.ts");
const files: Record<string, unknown> = { "data/index.json": { format: 1, projects: [{ id: "demo" }, { id: "other" }] },
  "data/demo/core.json": core(), "data/demo/calls.json": calls(), "data/demo/history.json": history() };

beforeAll(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  vi.stubGlobal("fetch", async (url: string) => (url in files ? { ok: true, json: async () => structuredClone(files[url]) } : { ok: false, status: 404 }));
  s = await import("../src/state.ts"); address = await import("../src/address.ts");
  await s.loadIndex();
});
beforeEach(async () => { await address.read("#/demo/map"); await vi.waitFor(() => { if (!s.historyReady.value) throw new Error("not yet"); }); });

test.each([
  "#/demo/map", "#/demo/layers", "#/demo/table",
  "#/demo/map?at=core/io.c", "#/demo/map?at=core/io.c::io_write", "#/demo/trace?at=app/cli.py::Cli.run",
  "#/demo/map?colour=changed&height=lines&relief=0.5&tests=1&other=1&calls=all",
  "#/demo/clusters?near=changes", "#/demo/words?word=lock", "#/demo/words?words=files&size=lines",
  "#/demo/map?cover=0.4&only=core.store", "#/demo/map?at=core/io.c::io_write&reach=2", "#/demo/map?at=core/io.c::io_write&reaches=1",
  "#/demo/map?at=core/io.c::io_write&tour=write.2",
  "#/demo/map?at=core/io.c::io_write&path=app/main.c::app_write..store/disk.c::disk_write",
  "#/demo/map?at=core/io.c::io_submit&stack=core/io.c::io_write..core/io.c::io_submit",
  "#/demo/trace?at=core/lock.c::lock_take&trace=app/main.c::main..app/main.c::app_write..core/io.c::io_write..core/lock.c::lock_take", "#/demo/map?colour=people&who=Bo&months=3-9",
])("%s comes back as it was", async (hash) => {
  await address.read(hash);
  expect(address.write()).toBe(hash);
});

test("a tour's address opens the tour at its stop", async () => {
  await address.read("#/demo/map?tour=write.3");
  expect([s.route.value?.at, s.place.value?.func, s.chain.value]).toEqual([2, F.disk, [F.app, F.io, F.disk]]);
  await address.read("#/demo/map?tour=write.99");
  expect(s.route.value?.at).toBe(2);
});

test("what an address has wrong is left out", async () => {
  await address.read("#/demo/nowhere?at=gone.c&colour=pink&relief=lots&cover=9&only=x&tour=x.1&path=a::b..c::d&stack=e&trace=f&who=Nobody&months=9-3");
  expect(address.write()).toBe("#/demo/map?cover=1");
  await address.read("");
  expect(address.write()).toBe("#/demo/map");
  await address.read("#/%%%/");
  expect(s.projectId.value).toBe("demo");
});

test("files that are picked or on a tour are drawn, whatever the filters say", async () => {
  expect(s.shown.value[7]).toBe(0);
  s.select({ file: 7, func: null });
  expect([s.shown.value[7], s.shown.value[0]]).toEqual([1, 0]);
});

test("a project that cannot be loaded says so and can be tried again", async () => {
  await address.read("#/other/map");
  expect(s.failure.value).toContain("Could not load other");
  files["data/other/core.json"] = core();
  await s.openProject("other");
  expect([s.failure.value, s.projectId.value, s.callsReady.value]).toEqual([expect.stringContaining("calls.json"), "other", false]);
  await s.openProject("demo");
});

const later = <T>() => { let give!: (value: T) => void; return { promise: new Promise<T>((r) => { give = r; }), give }; };

test("an address waits for the calls before it looks for a way", async () => {
  s.callsReady.value = false;
  await address.read("#/demo/map?at=app/main.c::app_write&path=app/main.c::app_write..store/disk.c::disk_write");
  expect(s.route.value).toBe(null);
  s.callsReady.value = true;
  expect(s.route.value?.stops.map((x) => x.f)).toEqual([F.app, F.io, F.submit, F.disk]);
  s.callsReady.value = false;
  await address.read("#/demo/map?path=app/main.c::app_write..store/disk.c::disk_write");
  s.selectFunc(F.lock);
  s.callsReady.value = true;
  expect(s.route.value, "the reader went elsewhere meanwhile").toBe(null);
});

test("months past the end of the history are cut off", async () => {
  await address.read("#/demo/map?months=9-99");
  expect(s.period.value).toEqual([9, 11]);
  await address.read("#/demo/map?months=40-99");
  expect(s.period.value).toBe(null);
});

test("what one function reaches goes when another is picked", () => {
  s.selectFunc(F.io);
  s.reached.value = { from: F.io, up: false, steps: 2 };
  s.selectFunc(F.io);
  expect(s.reached.value).not.toBe(null);
  s.selectFunc(F.lock);
  expect(s.reached.value).toBe(null);
});

test("the trace opens at the function that is picked, however it is opened", () => {
  s.chain.value = [F.pyMain, F.run];
  s.selectFunc(F.io);
  s.show("trace");
  expect(s.chain.value).toEqual([F.io]);
});

test("the last address asked for wins, whatever arrives last", async () => {
  const slow = later<unknown>(), other = "data/slow/core.json";
  s.index.value!.projects.push({ id: "slow" } as never);
  const before = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string) => (url === other ? { ok: true, json: () => slow.promise } : before(url)));
  const forward = address.read("#/slow/map?who=Bo");
  await address.read("#/demo/layers");
  slow.give(core());
  await forward;
  expect([s.projectId.value, s.view.value, s.person.value]).toEqual(["demo", "layers", null]);
  // Two addresses in one project that is on its way: the second one counts.
  files["data/slow/calls.json"] = calls(); files["data/slow/history.json"] = history();
  const first = address.read("#/slow/map"), second = address.read("#/slow/table");
  await Promise.all([first, second]);
  expect([s.projectId.value, s.view.value]).toEqual(["slow", "table"]);
  vi.stubGlobal("fetch", before);
});

test("a person from one project's address is not looked for in the next", async () => {
  s.historyReady.value = false;
  await address.read("#/demo/map?who=Bo");
  await address.read("#/demo/map");
  s.historyReady.value = true;
  expect(s.person.value).toBe(null);
});
