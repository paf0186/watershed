import { expect, test } from "vitest";
import { clustersLayout, colourSlots, layersLayout, mapLayout, NOWHERE, placed, plates, STRIDE, type Layout, type Shape } from "../src/scene/layouts.ts";
import { inset, rows } from "../src/scene/treemap.ts";
import { demo, every } from "./fixture.ts";

const m = demo(), ground = plates(m);
const shape = (more: Partial<Shape> = {}): Shape => ({ shown: every(m, (f) => f > 0), height: Float32Array.from(m.files.relief), relief: 1, room: 1.4, ...more });
const box = (l: Layout, i: number) => { const [x, y, z, w, h, d] = l.boxes.subarray(i * STRIDE, i * STRIDE + STRIDE); return { x, y, z, w, h, d }; };

test("rows fill the box, keep the order and give each its area", () => {
  const areas = [9, 5, 4, 4, 2, 1, 1, 1, 0.5], out = rows(areas, { x: 3, z: 7, w: 20, d: 10 }), scale = 200 / areas.reduce((a, b) => a + b);
  out.forEach((r, i) => {
    expect(r.w * r.d).toBeCloseTo(areas[i] * scale, 6);
    expect(r.x >= 3 - 1e-9 && r.x + r.w <= 23 + 1e-9 && r.z >= 7 - 1e-9 && r.z + r.d <= 17 + 1e-9).toBe(true);
    if (i) expect(r.z > out[i - 1].z || (r.z === out[i - 1].z && r.x > out[i - 1].x)).toBe(true);
  });
  expect(rows([], { x: 0, z: 0, w: 1, d: 1 })).toEqual([]);
});

test("an inset never turns a thin piece inside out", () => {
  const r = inset({ x: 0, z: 0, w: 0.1, d: 10 }, 1);
  expect(r.w).toBeGreaterThan(0);
  expect(r).toMatchObject({ z: 1, d: 8 });
});

test("every file is on the ground of its subsystem", () => {
  const whole = ground.filter((p) => p.dir === "");
  expect(whole.flatMap((p) => p.files).sort((a, b) => a - b)).toEqual([...Array(m.nFiles).keys()]);
  for (const p of ground) for (const f of p.files) expect(m.groupOf(f)).toBe(p.group);
});

test("on the map no two files overlap, and a higher call level is a taller block", () => {
  const l = mapLayout(m, ground, shape()), files = [...Array(m.nFiles).keys()].slice(1).map((f) => box(l, f));
  for (let i = 0; i < files.length; i++) for (let j = 0; j < i; j++) {
    const [a, b] = [files[i], files[j]];
    expect(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - 1e-4 || Math.abs(a.z - b.z) >= (a.d + b.d) / 2 - 1e-4).toBe(true);
  }
  expect(box(l, 2).h).toBeGreaterThan(box(l, 3).h);
  expect(box(l, 3).h).toBeGreaterThan(box(l, 5).h);
  expect(box(l, 0).w).toBe(0);  // not shown
  expect(l.anchors.size).toBe(4);
});

test("area on the map stands for lines", () => {
  const l = mapLayout(m, ground, shape()), a = (f: number) => box(l, f).w * box(l, f).d;
  expect(a(5)).toBeGreaterThan(a(3));
  expect(a(3)).toBeGreaterThan(a(4));
});

test("a flat map is flat, and a wide room has a wide map", () => {
  const flat = mapLayout(m, ground, shape({ relief: 0 }));
  expect(box(flat, 2).h).toBeCloseTo(box(flat, 5).h, 5);
  const across = (l: Layout) => (l.max[0] - l.min[0]) / (l.max[2] - l.min[2]);
  expect(across(mapLayout(m, ground, shape({ room: 1.9 })))).toBeGreaterThan(across(mapLayout(m, ground, shape({ room: 1 }))));
});

test("in the layers a file's height is its call level, whatever its subsystem", () => {
  const l = layersLayout(m, ground, shape()), files = [1, 2, 3, 4, 5, 6, 7].sort((a, b) => m.files.relief[a] - m.files.relief[b]);
  for (let i = 1; i < files.length; i++) expect(box(l, files[i]).y).toBeGreaterThanOrEqual(box(l, files[i - 1]).y);
  expect(box(l, 2).y).toBeCloseTo(box(l, 7).y, 3);
});

test("a file with no place among the clusters is not drawn", () => {
  const lost = demo();
  lost.files.calls3d[3 * 6] = NOWHERE;
  const l = clustersLayout(lost, plates(lost), shape(), "calls");
  expect([box(l, 6).w, box(l, 5).w > 0]).toEqual([0, true]);
  expect(box(l, 5).x).toBeGreaterThan(box(l, 3).x);
});

test("each subsystem has a colour of its own", () => {
  const slots = colourSlots(m, ground, (a, b) => Math.abs(a - b));
  const used = m.core.subsystems.flatMap((g, i) => (g.neutral ? [] : [slots[i]]));
  expect(new Set(used).size).toBe(used.length);
});

test("with nothing to show the picture still has an end", () => {
  const none = demo();
  none.files.calls3d.fill(NOWHERE);
  expect(placed(none, every(none), "calls")).toEqual(new Uint8Array(none.nFiles));
  expect(placed(none, every(none), "changes")).toEqual(every(none));
  for (const l of [clustersLayout(none, plates(none), shape(), "calls"), layersLayout(m, ground, shape({ shown: every(m, () => false) })),
    mapLayout(m, ground, shape({ shown: every(m, () => false) }))])
    expect([...l.min, ...l.max, ...l.boxes].every(Number.isFinite)).toBe(true);
});
