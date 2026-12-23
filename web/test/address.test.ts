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
  "#/demo/map?at=core/io.c::io_write&tour=write.2", "#/demo/map?colour=people&who=Bo&months=3-9",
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
  await address.read("#/demo/nowhere?at=gone.c&colour=pink&relief=lots&cover=9&only=x&tour=x.1&who=Nobody&months=9-3");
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
