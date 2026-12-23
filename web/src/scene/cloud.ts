import type { Word } from "../data/words.ts";
import { rows } from "./treemap.ts";

/** A word in its place: the box of its letters, and the font size. All in the cloud's own units. */
export interface Placed { word: number; x: number; y: number; w: number; h: number; font: number; /** From the middle down to the baseline. */ base: number }
export interface Region { group: number; x: number; y: number; title: { lines: string[]; x: number; y: number } | null }
/** What a font does with a text, for a font size of 1. */
export interface Ink { w: number; up: number; down: number }
export interface Cloud { w: number; h: number; cols: number; lines: number; cell: number; owner: Int16Array; regions: Region[]; placed: Placed[] }

const CELL = 2, COARSE = 4;

/**
 * Divide the page into one region for each group, as large as its share and as round as they can
 * all be. Each cell goes to the nearest seed; seeds move to the middle of what they got, and one
 * that got too little reaches further the next time.
 */
export function territories(seeds: { x: number; y: number; share: number }[], w: number, h: number, step: number): Int16Array {
  const cols = Math.ceil(w / step), lines = Math.ceil(h / step), owner = new Int16Array(cols * lines).fill(-1);
  const at = seeds.map((s) => ({ ...s, reach: 0 })), n = at.length;
  if (!n) return owner;
  // The whole has no corners.
  const inside: number[] = [];
  for (let r = 0; r < lines; r++) for (let c = 0; c < cols; c++)
    if (Math.abs((2 * (c + 0.5)) / cols - 1) ** 5 + Math.abs((2 * (r + 0.5)) / lines - 1) ** 5 < 1) inside.push(r * cols + c);
  const unit = (w * h) / n;
  for (let turn = 0; turn < 70; turn++) {
    const sum = at.map(() => [0, 0, 0]);
    for (const i of inside) {
      const x = ((i % cols) + 0.5) * step, y = (Math.floor(i / cols) + 0.5) * step;
      let best = 0, least = Infinity;
      for (let k = 0; k < n; k++) {
        const d = (x - at[k].x) ** 2 + (y - at[k].y) ** 2 - at[k].reach;
        if (d < least) { least = d; best = k; }
      }
      owner[i] = best;
      sum[best][0] += x; sum[best][1] += y; sum[best][2]++;
    }
    at.forEach((s, k) => {
      const got = sum[k][2] / inside.length;
      if (sum[k][2] && turn < 50) { s.x += (sum[k][0] / sum[k][2] - s.x) * 0.6; s.y += (sum[k][1] / sum[k][2] - s.y) * 0.6; }
      s.reach += (s.share - got) * unit * 1.1;
    });
  }
  return owner;
}

/** A small number that is always the same for a text, so that a cloud looks the same each time. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Cells that are taken, with a quick test for a box. */
class Page {
  constructor(readonly cols: number, readonly lines: number, readonly full: Uint8Array, readonly top = 0, readonly end = lines) {}
  copy(): Page { return new Page(this.cols, this.lines, this.full.slice(), this.top, this.end); }
  take(x: number, y: number, w: number, h: number): boolean {
    const x0 = Math.floor((x - w / 2) / CELL), x1 = Math.floor((x + w / 2) / CELL), y0 = Math.floor((y - h / 2) / CELL), y1 = Math.floor((y + h / 2) / CELL);
    if (x0 < 0 || y0 < this.top || x1 >= this.cols || y1 >= this.end) return false;
    // The corners and the middle settle most of it.
    const { full, cols } = this, a = y0 * cols, b = y1 * cols, m = ((y0 + y1) >> 1) * cols;
    if (full[a + x0] || full[a + x1] || full[b + x0] || full[b + x1] || full[m + ((x0 + x1) >> 1)]) return false;
    // The middle row first: it is the one most often taken.
    const rows = y1 - y0 + 1;
    for (let k = 0; k < rows; k++) {
      const r = y0 + ((k + (rows >> 1)) % rows), end = r * this.cols + x1;
      for (let i = r * this.cols + x0; i <= end; i++) if (this.full[i]) return false;
    }
    for (let r = y0; r <= y1; r++) this.full.fill(1, r * this.cols + x0, r * this.cols + x1 + 1);
    return true;
  }
}

interface Shape { x: number; y: number; w: number; h: number }

/** Put a word as near to where it wants to be as there is room, winding outwards. */
function settle(page: Page, shape: Shape, text: string, ink: Ink, font: number, level: number, first: boolean, fine: number): Omit<Placed, "word"> | null {
  const gap = Math.max(1.2, font * 0.16), w = ink.w * font + gap * 1.5, h = (ink.up + ink.down) * font + gap;
  const seed = hash(text), sx = first ? 0 : ((seed % 1000) / 1000 - 0.5) * shape.w * 0.4, sy = (0.5 - level) * shape.h * (first ? 0.2 : 0.62);
  const step = Math.max(CELL, Math.min(h * 0.5, 7), fine), wide = Math.sqrt(shape.w / shape.h), far = Math.max(shape.w / wide, shape.h * wide) * 0.75;
  let turn = (seed >> 10) % 7;
  for (let r = 0, start = turn; r < far; r = (step * (turn - start)) / 6.3) {
    const x = shape.x + sx + Math.cos(turn) * r * wide, y = shape.y + sy + (Math.sin(turn) * r) / wide;
    if (page.take(x, y, w, h)) return { x, y, w, h, font, base: ((ink.up - ink.down) / 2) * font };
    turn += Math.min(0.9, step / Math.max(step, r));
  }
  return null;
}

/**
 * Fill one region. The first words, up to `lead` of them, are as big as they can be together;
 * fewer of them when they would come out smaller than `least`. The rest go into the gaps, to be
 * read from nearer.
 */
export function pack(words: Word[], ids: number[], page: Page, shape: Shape, ink: (text: string) => Ink, lead: number, area: number, least: number): Placed[] {
  const inks = ids.map((i) => ink(words[i].text)), order = ids.map((i) => words[i].level).sort((a, b) => a - b);
  const level = ids.map((i) => (order.length > 1 ? order.indexOf(words[i].level) / (order.length - 1) : 0.5));
  let best: Placed[] = [], used = page, scale = 1;
  for (let n = Math.min(lead, ids.length); n > 0; n = Math.floor(n * 0.65)) {
    // Letters never cover more than about this much of the page, so there is no use in trying bigger.
    let cover = 1e-9;
    scale = shape.h * 0.4;
    for (let k = 0; k < n; k++) {
      cover += (inks[k].w + 0.24) * (inks[k].up + inks[k].down + 0.16) * words[ids[k]].size ** 2;
      scale = Math.min(scale, (shape.w * 0.8) / (inks[k].w * words[ids[k]].size));
    }
    scale = Math.min(scale, Math.sqrt((area * 0.82) / cover));
    let out: Placed[] = [];
    for (let turn = 0; turn < 20 && out.length < n; turn++) {
      if (turn) scale *= out.length < n * 0.6 ? 0.84 : 0.93;
      used = page.copy(); out = [];
      for (let k = 0; k < n; k++) {
        const got = settle(used, shape, words[ids[k]].text, inks[k], Math.max(words[ids[k]].size * scale, 3), level[k], k === 0, 0);
        if (!got) break;
        out.push({ word: ids[k], ...got });
      }
    }
    best = out;
    if (n <= 4 || (out.length === n && out[n - 1].font >= least)) break;
  }
  const last = best.length ? best[best.length - 1].font : 6;
  // The page only fills up, so what found no room before will find none later.
  const failed: [w: number, h: number][] = [];
  let miss = 0;
  for (let k = best.length; k < ids.length && miss < 25; k++) {
    let font = Math.min(last, Math.max(words[ids[k]].size * scale, 2.6)), got = null;
    for (; !got && font >= 2.2; font *= 0.72) {
      const w = inks[k].w * font, h = (inks[k].up + inks[k].down) * font;
      if (failed.some(([a, b]) => w >= a && h >= b)) continue;
      got = settle(used, shape, words[ids[k]].text, inks[k], font, level[k], false, 6);
      if (!got) failed.push([w, h]);
    }
    if (got) { best.push({ word: ids[k], ...got }); miss = 0; } else miss++;
  }
  return best;
}

/**
 * One cloud of words with a region for each subsystem. Subsystems that mostly call others are
 * towards the top, as on the map. `title` says how big a name is, and `least` what
 * can be read from afar, in the cloud's units.
 */
export function cloud(words: Word[], groups: { group: number; rank: number; weight: number; title: { lines: string[]; w: number; h: number } }[],
  aspect: number, ink: (text: string) => Ink, lead: number, least: number): Cloud {
  const w = 1000 * Math.sqrt(aspect), h = 1000 / Math.sqrt(aspect), order = [...groups].sort((a, b) => b.rank - a.rank);
  const total = order.reduce((sum, g) => sum + g.weight, 0) || 1;
  // Sizes are drawn together, so that a small subsystem still has room for its words.
  const share = order.map((g) => Math.sqrt(g.weight / total) + 0.1), sum = share.reduce((a, b) => a + b, 0);
  const spots = rows(share, { x: 0, z: 0, w, d: h });
  const owner = territories(spots.map((s, k) => ({ x: s.x + s.w / 2, y: s.z + s.d / 2, share: share[k] / sum })), w, h, COARSE);
  const wide = Math.ceil(w / COARSE), high = Math.ceil(h / COARSE), cols = Math.ceil(w / CELL), lines = Math.ceil(h / CELL);
  const regions: Region[] = [], placed: Placed[] = [];
  order.forEach((g, k) => {
    // Its own cells, less a strip along the edge.
    const full = new Uint8Array(cols * lines), mine = (c: number, r: number) => c >= 0 && r >= 0 && c < wide && r < high && owner[r * wide + c] === k;
    let x0 = Infinity, x1 = 0, y0 = Infinity, y1 = 0, mx = 0, my = 0, n = 0;
    for (let r = 0; r < lines; r++) for (let c = 0; c < cols; c++) {
      const cc = Math.floor((c * CELL) / COARSE), rr = Math.floor((r * CELL) / COARSE);
      if (!mine(cc, rr) || !mine(cc - 1, rr) || !mine(cc + 1, rr) || !mine(cc, rr - 1) || !mine(cc, rr + 1)) { full[r * cols + c] = 1; continue; }
      const x = c * CELL, y = r * CELL;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); mx += x; my += y; n++;
    }
    if (!n) return;
    const page = new Page(cols, lines, full, Math.floor(y0 / CELL), Math.ceil(y1 / CELL) + 1), t = g.title, mid = mx / n;
    let ty = y0 + t.h / 2, tx = mid, named = false;
    find: for (; ty < y0 + (y1 - y0) * 0.45; ty += CELL) for (let off = 0; off < (x1 - x0) / 2; off += CELL * 3) for (const side of off ? [1, -1] : [1])
      if (page.take(mid + off * side, ty, t.w, t.h)) { tx = mid + off * side; named = true; break find; }
    regions.push({ group: g.group, x: mid, y: my / n, title: named ? { lines: t.lines, x: tx, y: ty } : null });
    const ids: number[] = [];
    words.forEach((word, i) => { if (word.group === g.group) ids.push(i); });
    const top = named ? ty + t.h / 2 : y0;
    placed.push(...pack(words, ids, page, { x: mid, y: (top + y1) / 2, w: x1 - x0, h: y1 - top }, ink, lead, n * CELL * CELL - (named ? t.w * t.h : 0), least));
  });
  const names = Int16Array.from(owner, (k) => (k < 0 ? -1 : order[k].group));
  return { w, h, cols: wide, lines: high, cell: COARSE, owner: names, regions, placed };
}
