import type { Model } from "../data/model.ts";
import { inset, rows, type Rect } from "./treemap.ts";

/** A block: the middle of its base, then its width, height and depth. Six numbers. */
export const STRIDE = 6;

/** Ground under a subsystem (dir "") or one of its directories. */
export interface Plate { group: number; dir: string; files: number[]; lines: number }

export interface Layout {
  /** Blocks for the files, then the plates. */
  boxes: Float32Array;
  /** Corners of what there is to see. */
  min: [number, number, number];
  max: [number, number, number];
  /** Where a subsystem's name goes. */
  anchors: Map<number, [number, number, number]>;
  /** How high the highest call level is. */
  tall: number;
}

export interface Shape {
  /** Files to show. */
  shown: Uint8Array;
  /** Height of each file, 0 to 1. */
  height: Float32Array;
  /** 0 for a flat map, 1 for the full relief. */
  relief: number;
  /** The room on the screen: its width over its height. */
  room: number;
}

export const MAP = { area: 15800, tall: 15 };

/** Subsystems and their directories, small directories joined to the one above them. */
export function plates(model: Model): Plate[] {
  const out: Plate[] = [], { group, lines } = model.files;
  for (let g = 0; g < model.core.subsystems.length; g++) {
    const all: number[] = [];
    for (let f = 0; f < model.nFiles; f++) if (group[f] === g) all.push(f);
    if (!all.length) continue;
    const size = (files: number[]) => files.reduce((sum, f) => sum + lines[f], 0);
    const total = size(all);
    out.push({ group: g, dir: "", files: all, lines: total });
    const dirs = new Map<string, number[]>();
    for (const f of all) {
      const list = dirs.get(model.dirs[f]);
      if (list) list.push(f); else dirs.set(model.dirs[f], [f]);
    }
    for (const dir of [...dirs.keys()].sort((a, b) => b.length - a.length)) {
      const files = dirs.get(dir)!, up = dir.slice(0, Math.max(0, dir.lastIndexOf("/")));
      if (dirs.size < 2 || !dir || (size(files) > total * 0.03 && files.length > 1)) continue;
      dirs.delete(dir);
      dirs.set(up, [...(dirs.get(up) ?? []), ...files]);
    }
    for (const [dir, files] of dirs) out.push({ group: g, dir: dir || ".", files, lines: size(files) });
  }
  return out;
}

const area = (lines: number) => Math.max(lines, 14);

function empty(model: Model, ground: Plate[]): Layout {
  return {
    boxes: new Float32Array((model.nFiles + ground.length) * STRIDE),
    min: [Infinity, 0, Infinity], max: [-Infinity, 0, -Infinity], anchors: new Map(), tall: 0,
  };
}

function put(to: Layout, i: number, x: number, y: number, z: number, w: number, h: number, d: number) {
  to.boxes.set([x, y, z, w, h, d], i * STRIDE);
  to.min = [Math.min(to.min[0], x - w / 2), Math.min(to.min[1], y), Math.min(to.min[2], z - d / 2)];
  to.max = [Math.max(to.max[0], x + w / 2), Math.max(to.max[1], y + h), Math.max(to.max[2], z + d / 2)];
}

/** With nothing to see there is still a place to look at: a camera cannot go to infinity. */
function bounded(out: Layout): Layout {
  if (!(out.min[0] <= out.max[0])) { out.min = [-20, 0, -20]; out.max = [20, 10, 20]; }
  return out;
}

/** Mean call level of some files, weighted by size: what puts them at the back or the front. */
function rank(model: Model, files: number[]): number {
  let sum = 0, weight = 0;
  for (const f of files) if (model.files.linked[f]) {
    sum += model.files.relief[f] * area(model.files.lines[f]); weight += area(model.files.lines[f]);
  }
  return weight ? sum / weight : -1;
}

/**
 * The map: subsystem, directory, file, with area for lines. At every level the highest go to the
 * back, so the ground falls towards the viewer, calls run forwards, and tall blocks hide little.
 */
export function mapLayout(model: Model, ground: Plate[], shape: Shape): Layout {
  const out = empty(model, ground), { lines, relief } = model.files;
  const seen = (files: number[]) => files.filter((f) => shape.shown[f]);
  const size = (files: number[]) => files.reduce((sum, f) => sum + area(lines[f]), 0);

  const groups = ground.map((plate, i) => ({ plate, i, files: seen(plate.files) }))
    .filter((g) => g.plate.dir === "" && g.files.length)
    .map((g) => ({ ...g, rank: rank(model, g.files) }))
    .sort((a, b) => b.rank - a.rank);
  // The map takes the shape that fills the room when it is seen from where it is first seen.
  const { room } = shape, aspect = Math.min(1.8, Math.max(0.8, (0.86 * room - 0.31) / Math.max(0.3, 0.95 - 0.24 * room)));
  const w = Math.sqrt(MAP.area * aspect), d = MAP.area / w, whole: Rect = { x: -w / 2, z: -d / 2, w, d };
  // A small subsystem still needs room for its name.
  const all = groups.reduce((sum, g) => sum + size(g.files), 0);
  const spots = rows(groups.map((g) => Math.max(size(g.files), all * 0.022)), whole);

  groups.forEach((g, k) => {
    const land = inset(spots[k], 1.5), base = 0.7;
    put(out, model.nFiles + g.i, land.x + land.w / 2, 0, land.z + land.d / 2, land.w, base, land.d);
    const dirs = ground.map((plate, i) => ({ plate, i, files: seen(plate.files) }))
      .filter((d) => d.plate.group === g.plate.group && d.plate.dir !== "" && d.files.length)
      .map((d) => ({ ...d, rank: rank(model, d.files) }))
      .sort((a, b) => b.rank - a.rank);
    const tops: [z: number, top: number][] = [];
    rows(dirs.map((d) => size(d.files)), inset(land, 0.55)).forEach((spot, m) => {
      const d = dirs[m], plot = inset(spot, dirs.length > 1 ? 0.35 : 0);
      const step = dirs.length > 1 ? 0.35 : 0;
      put(out, model.nFiles + d.i, plot.x + plot.w / 2, base, plot.z + plot.d / 2, plot.w, step, plot.d);
      const files = [...d.files].sort((a, b) => relief[b] - relief[a] || lines[b] - lines[a]);
      rows(files.map((f) => area(lines[f])), inset(plot, 0.25)).forEach((r, n) => {
        const f = files[n], block = inset(r, 0.09);
        const h = 0.35 + shape.height[f] * MAP.tall * shape.relief;
        put(out, f, block.x + block.w / 2, base + step, block.z + block.d / 2, block.w, h, block.d);
        tops.push([block.z + block.d / 2, base + step + h]);
      });
    });
    // The name lies on the roofs, a little behind the middle, where nothing in front hides it.
    const z = land.z + land.d * 0.42, near = tops.filter(([at]) => Math.abs(at - z) < land.d * 0.2 + 1);
    out.anchors.set(g.plate.group, [land.x + land.w / 2, Math.max(base, ...near.map(([, top]) => top)), z]);
  });
  return bounded(out);
}

/** Put columns that call each other a lot side by side: swap pairs while that shortens the calls. */
export function columns(model: Model, groups: number[], shown: Uint8Array): number[] {
  const n = groups.length, at = new Map(groups.map((g, i) => [g, i])), { a, b, n: calls } = model.core.links;
  const tie = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < a.length; i++) {
    const x = at.get(model.groupOf(a[i])), y = at.get(model.groupOf(b[i]));
    if (x === undefined || y === undefined || x === y || !shown[a[i]] || !shown[b[i]]) continue;
    tie[x][y] += Math.sqrt(calls[i]); tie[y][x] += Math.sqrt(calls[i]);
  }
  const order = groups.map((_, i) => i);
  const cost = () => {
    let sum = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) sum += tie[order[i]][order[j]] * (j - i);
    return sum;
  };
  let best = cost();
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      [order[i], order[j]] = [order[j], order[i]];
      const now = cost();
      if (now < best - 1e-9) { best = now; again = true; } else [order[i], order[j]] = [order[j], order[i]];
    }
  }
  return order;
}

/**
 * A colour slot for each subsystem, -1 for the grey ones. Neighbours on the map get colours that
 * are far apart; `apart` says how far two slots are.
 */
export function colourSlots(model: Model, ground: Plate[], apart: (a: number, b: number) => number): number[] {
  const shape = { shown: Uint8Array.from(model.files.kind, (k) => +(k === 0)), height: new Float32Array(model.nFiles), relief: 0, room: 1.2 };
  const { boxes } = mapLayout(model, ground, shape), box = new Map<number, Float32Array>();
  ground.forEach((p, i) => { if (!p.dir) box.set(p.group, boxes.subarray((model.nFiles + i) * STRIDE, (model.nFiles + i + 1) * STRIDE)); });
  const gap = (a: Float32Array, b: Float32Array) => Math.max(0, Math.abs(a[0] - b[0]) - (a[3] + b[3]) / 2)
    + Math.max(0, Math.abs(a[2] - b[2]) - (a[5] + b[5]) / 2);
  const out = model.core.subsystems.map(() => -1), left = new Set(Array.from({ length: 12 }, (_, i) => i));
  const coloured = model.core.subsystems.flatMap((g, i) => (g.neutral || !box.has(i) ? [] : [i]))
    .sort((a, b) => box.get(b)![3] * box.get(b)![5] - box.get(a)![3] * box.get(a)![5]);
  for (const g of coloured) {
    let best = -1, score = -Infinity;
    for (const slot of left) {
      let worst = 100;
      for (const o of coloured) if (out[o] >= 0) worst = Math.min(worst, apart(slot, out[o]) + gap(box.get(g)!, box.get(o)!) * 0.6);
      if (worst > score) { score = worst; best = slot; }
    }
    if (left.size === 0) best = coloured.indexOf(g) % 12;
    out[g] = best; left.delete(best);
  }
  return out;
}

export const LAYERS = { tall: 100, bands: 26 };

/**
 * Layers: a column for each subsystem and a shelf for each call level. Every file sits at the
 * height of its level, whatever it holds, so a call that climbs is easy to see.
 */
export function layersLayout(model: Model, ground: Plate[], shape: Shape): Layout {
  const out = empty(model, ground), { lines, relief, linked } = model.files;
  const groups = ground.map((plate, i) => ({ plate, i, files: plate.files.filter((f) => shape.shown[f]) }))
    .filter((g) => g.plate.dir === "" && g.files.length)
    .map((g) => ({ ...g, rank: rank(model, g.files) }))
    .sort((a, b) => b.rank - a.rank);
  const order = columns(model, groups.map((g) => g.plate.group), shape.shown);
  const side = (f: number) => 0.55 + Math.sqrt(area(lines[f])) * 0.052;
  const shelf = LAYERS.tall / LAYERS.bands;

  let x = 0;
  for (const k of order) {
    const g = groups[k], shelves = new Map<number, number[]>();
    for (const f of [...g.files].sort((a, b) => lines[b] - lines[a])) {
      const band = linked[f] ? 1 + Math.round(relief[f] * (LAYERS.bands - 1)) : 0;
      const list = shelves.get(band);
      if (list) list.push(f); else shelves.set(band, [f]);
    }
    const spread = [...shelves.values()].map((files) => files.reduce((sum, f) => sum + side(f) + 0.3, 0));
    const width = Math.max(12, Math.min(25, spread.sort((a, b) => b - a)[Math.floor(spread.length / 6)] ?? 0));
    let deep = 0;
    for (const [band, files] of shelves) {
      let row: number[] = [], used = 0, z = 0;
      const flush = () => {
        if (!row.length) return;
        const thick = Math.max(...row.map(side)), gap = (width - used) / (row.length + 1);
        let at = x + gap;
        // The biggest file goes in the middle of its row.
        for (const f of row.filter((_, i) => i % 2).reverse().concat(row.filter((_, i) => i % 2 === 0))) {
          const s = side(f);
          put(out, f, at + s / 2, band * shelf, -z - thick / 2, s, Math.min(shelf * 0.5, 0.6 + s * 0.4), s);
          at += s + gap;
        }
        z += thick + 0.5; row = []; used = 0;
      };
      for (const f of files) {
        if (used + side(f) > width - 0.4) flush();
        row.push(f); used += side(f);
      }
      flush();
      deep = Math.max(deep, z);
    }
    put(out, model.nFiles + g.i, x + width / 2, -0.6, -deep / 2, width, 0.6, deep + 1);
    out.anchors.set(g.plate.group, [x + width / 2, LAYERS.tall + shelf, 0]);
    x += width + 3.2;
  }
  // Centre the columns.
  const shift = (x - 3.2) / 2;
  for (let i = 0; i < out.boxes.length; i += STRIDE) out.boxes[i] -= shift;
  for (const a of out.anchors.values()) a[0] -= shift;
  out.min[0] -= shift; out.max[0] -= shift;
  // As high as there is room for, with the names above.
  const rise = Math.min(1.9, Math.max(0.7, ((x / shape.room) * 0.82) / LAYERS.tall));
  for (let i = 1; i < model.nFiles * STRIDE; i += STRIDE) out.boxes[i] *= rise;
  for (const a of out.anchors.values()) a[1] *= rise;
  out.tall = LAYERS.tall * rise; out.max[1] = (LAYERS.tall + shelf * 4) * rise;
  out.min[0] -= x * 0.09;  // for the words beside the highest and lowest shelf
  return bounded(out);
}

/** A file that nothing ties to another has no place among the clusters. */
export const NOWHERE = 9999;

/** The files to show that have a place among the clusters. */
export function placed(model: Model, shown: Uint8Array, by: "calls" | "changes"): Uint8Array {
  const pos = by === "calls" ? model.files.calls3d : model.files.change3d;
  return shown.map((on, f) => +(on > 0 && pos[3 * f] !== NOWHERE));
}

/** Clusters: files that call each other, or that change together, are near each other. */
export function clustersLayout(model: Model, ground: Plate[], shape: Shape, by: "calls" | "changes"): Layout {
  const out = empty(model, ground), pos = by === "calls" ? model.files.calls3d : model.files.change3d;
  const spread = 0.08, here = placed(model, shape.shown, by);
  for (let f = 0; f < model.nFiles; f++) if (here[f]) {
    const s = 0.5 + Math.cbrt(area(model.files.lines[f])) * 0.2;
    put(out, f, pos[3 * f] * spread, pos[3 * f + 1] * spread - s / 2, pos[3 * f + 2] * spread, s, s, s);
  }
  // Plates have no ground here, only a middle: links between subsystems still meet there.
  ground.forEach((plate, i) => {
    const files = plate.files.filter((f) => out.boxes[f * STRIDE + 3] > 0);
    if (!files.length) return;
    const mid = [0, 1, 2].map((axis) => {
      const all = files.map((f) => out.boxes[f * STRIDE + axis]).sort((a, b) => a - b);
      return all[all.length >> 1];
    });
    out.boxes.set([mid[0], mid[1], mid[2], 0, 0, 0], (model.nFiles + i) * STRIDE);
    if (plate.dir === "") out.anchors.set(plate.group, [mid[0], mid[1], mid[2]]);
  });
  return bounded(out);
}
