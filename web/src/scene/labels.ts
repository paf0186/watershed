import * as THREE from "three";
import * as s from "../state.ts";
import { css, type Picture } from "./picture.ts";
import { STRIDE } from "./layouts.ts";

interface Label {
  id: string;
  text: string;
  /** The text on several lines. */
  lines?: string[];
  x: number; y: number;
  size: number;
  weight: number;
  style: "place" | "roof" | "name" | "stop" | "axis";
  /** Shown whatever is in the way. */
  must?: boolean;
  /** Where else it may go when its place is taken, in pixels. */
  or?: readonly (readonly [number, number])[];
  colour?: string;
}

const FONT = '"Atkinson Hyperlegible Next Variable", system-ui, sans-serif';
const MONO = '"Atkinson Hyperlegible Mono Variable", ui-monospace, monospace';

const HERE = [[0, 0]] as const, ABOVE = [[0, 0], [0, -44], [0, -88], [0, -132]] as const;
const AROUND = [[0, 0], [0, -16], [0, 16], [0, -30], [0, 30], [-34, 0], [34, 0], [-34, -20], [34, -20], [-34, 20], [34, 20]] as const;

/** Words on lines of about `most` letters. */
export function wrap(text: string, most: number): string[] {
  const out: string[] = [];
  for (const word of text.split(" ")) {
    const last = out[out.length - 1];
    if (last !== undefined && (last.length + word.length < most || last.length < 4)) out[out.length - 1] = `${last} ${word}`; else out.push(word);
  }
  return out;
}

/** Names over the picture. Each is upright and full size, or not there at all. */
export class Labels {
  private pen: CanvasRenderingContext2D;
  private alpha = new Map<string, number>();
  private widths = new Map<string, number>();
  private last = 0;
  private ratio = 1;
  private scale = 1;

  constructor(readonly canvas: HTMLCanvasElement, private picture: Picture) {
    this.pen = canvas.getContext("2d")!;
    void document.fonts?.ready.then(() => { this.widths.clear(); picture.stage.redraw(); });
  }

  /** Cards over the picture, where a name would not show. */
  covers: number[][] = [];
  private spot = new Map<string, number>();

  reset(): void { this.alpha.clear(); this.spot.clear(); }

  resize(width: number, height: number, ratio: number): void {
    this.ratio = ratio;
    this.canvas.width = width * ratio; this.canvas.height = height * ratio;
    this.scale = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    this.widths.clear();
  }

  private width(text: string, font: string): number {
    const id = font + text;
    let w = this.widths.get(id);
    if (w === undefined) { this.pen.font = font; w = this.pen.measureText(text).width; this.widths.set(id, w); }
    return w;
  }

  /** Draw what fits. Says whether names are still fading. */
  draw(now: number): boolean {
    const { pen, picture } = this, { width, height } = picture.stage.size, { left, right } = picture.stage.edges;
    pen.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    if (!picture.model || !picture.layout) return false;
    const taken: number[][] = this.covers.slice(), seen = new Set<string>(), step = Math.min(1, (now - this.last) / 140);
    this.last = now;
    let fading = false;
    const wanted = this.collect();
    // A name that is already there goes before a new one of the same sort, so names do not flicker.
    for (const tier of wanted) {
      tier.sort((a, b) => +(this.alpha.has(b.id)) - +(this.alpha.has(a.id)));
      for (const label of tier) {
        const spots = label.or ?? HERE, kept = this.spot.get(label.id) ?? 0;
        let font = "", lines: string[] = [], w = 0, h = 0, box: number[] | null = null;
        // The place it had goes first, so that a name does not jump about.
        for (let k = -1; k < spots.length * (label.or ? 2 : 1) && !box; k++) {
          const at = k < 0 ? kept : k, small = at >= spots.length, [dx, dy] = spots[at % spots.length], size = small ? Math.min(label.size, 15) : label.size;
          font = `${label.weight} ${size * this.scale}px ${label.style === "roof" || label.style === "name" ? MONO : FONT}`;
          lines = label.lines ?? [label.text]; w = Math.max(...lines.map((text) => this.width(text, font)));
          h = size * this.scale * (1.25 + (lines.length - 1) * 1.15);
          const pad = label.style === "roof" ? 2 : 6, y = label.y + dy * this.scale;
          let x = label.x + dx * this.scale;
          if (label.style === "place" || label.style === "axis") {
            // A name whose place is in view stays whole, clear of the card at the left.
            const low = left + w / 2 + 8, high = width - right - w / 2 - 4;
            if (x > left - 30 && x < width + 30 && low < high) x = Math.min(high, Math.max(low, x));
          }
          const next = [x - w / 2 - pad, y - h / 2 - pad / 2, x + w / 2 + pad, y + h / 2 + pad / 2];
          if (next[2] < 0 || next[0] > width || next[3] < 0 || next[1] > height) continue;
          if (!label.must && taken.some((t) => t[0] < next[2] && t[2] > next[0] && t[1] < next[3] && t[3] > next[1])) continue;
          box = next; label.x = x; label.y = y; label.size = size; this.spot.set(label.id, at);
        }
        if (!box) { this.spot.delete(label.id); continue; }
        taken.push(box); seen.add(label.id);
        const alpha = s.still.value ? 1 : Math.min(1, (this.alpha.get(label.id) ?? 0) + step);
        if (alpha < 1) fading = true;
        this.alpha.set(label.id, alpha);
        this.paint(label, font, w, h, alpha);
      }
    }
    for (const id of [...this.alpha.keys()]) if (!seen.has(id)) this.alpha.delete(id);
    return fading;
  }

  private paint(label: Label, font: string, w: number, h: number, alpha: number): void {
    const { pen } = this, p = this.picture.palette;
    pen.globalAlpha = alpha; pen.font = font; pen.textAlign = "center"; pen.textBaseline = "middle"; pen.lineJoin = "round";
    const { x, y } = label;
    if (label.style === "stop" || label.style === "name") {
      const fill = label.style === "stop" ? css(p.ink) : css(p.page), r = 7;
      pen.beginPath(); pen.roundRect(x - w / 2 - 9, y - h / 2 - 4, w + 18, h + 8, r);
      pen.fillStyle = fill; pen.fill();
      if (label.style === "name") { pen.lineWidth = 1.5; pen.strokeStyle = css(p.ink); pen.stroke(); }
      pen.fillStyle = label.style === "stop" ? css(p.page) : css(p.ink);
      pen.fillText(label.text, x, y + 1);
    } else if (label.style === "roof") {
      pen.lineWidth = 3; pen.strokeStyle = this.picture.palette.dark ? "rgb(0 0 0 / .55)" : "rgb(255 255 255 / .7)";
      pen.strokeText(label.text, x, y); pen.fillStyle = css(p.ink); pen.fillText(label.text, x, y);
    } else {
      const lines = label.lines ?? [label.text];
      lines.forEach((text, i) => {
        const at = y + (i - (lines.length - 1) / 2) * label.size * this.scale * 1.15;
        pen.lineWidth = 5; pen.strokeStyle = css(p.page); pen.globalAlpha = alpha * 0.92;
        pen.strokeText(text, x, at);
        pen.globalAlpha = alpha; pen.fillStyle = label.colour ?? css(p.ink); pen.fillText(text, x, at);
      });
    }
    pen.globalAlpha = 1;
  }

  private collect(): Label[][] {
    const { picture } = this, { stage, scene } = picture, model = picture.model!, layout = picture.layout!, b = stage.boxes;
    const must: Label[] = [], places: Label[] = [], linked: Label[] = [], dirs: Label[] = [], roofs: Label[] = [], tiles: Label[] = [];
    const place = s.place.value, hover = s.hover.value, route = s.route.value, focus = s.focus.value;
    const top = (f: number) => {
      const i = f * STRIDE;
      return stage.project(b[i], b[i + 1] + b[i + 4], b[i + 2]);
    };
    const named = (at: s.Place, id: string): Label | null => {
      if (!b[at.file * STRIDE + 3]) return null;
      const p = top(at.file);
      return p.z > 1 ? null : { id, text: at.func === null ? model.names[at.file] : model.funcName(at.func), x: p.x, y: p.y - 26,
        size: 15, weight: 600, style: "name", must: true };
    };
    if (route) {
      const by = new Map<number, number[]>();
      route.stops.forEach((stop, i) => {
        const f = model.fileOf(stop.f), list = by.get(f);
        if (list) list.push(i); else by.set(f, [i]);
      });
      for (const [f, at] of by) {
        const p = top(f), here = at.includes(route.at), i = here ? route.at : at[0];
        if (p.z < 1) must.push({ id: `stop${f}`, text: `${at.map((n) => n + 1).join(", ")}  ${model.funcName(route.stops[i].f)}`, x: p.x, y: p.y - 28,
          size: here ? 17 : 14, weight: here ? 700 : 500, style: "stop", must: here });
      }
      must.sort((x, y) => +!!y.must - +!!x.must);
    } else if (place) { const l = named(place, "place"); if (l) must.push(l); }
    if (hover && hover.file !== place?.file) { const l = named(hover, "hover"); if (l) must.push(l); }

    // Subsystems.
    if (scene !== "clusters" || !place) for (const [g, at] of layout.anchors) {
      const p = stage.project(at[0], at[1], at[2]), sub = model.core.subsystems[g];
      if (p.z > 1 || (focus.size && !focus.has(g))) continue;
      const size = scene === "map" ? 19 : 16;
      const lines = wrap(sub.label, scene === "map" ? 16 : 12);
      places.push({ id: `g${g}`, text: sub.label, lines, x: p.x, y: p.y - (scene === "layers" ? (lines.length - 1) * size * this.scale * 0.6 : 0),
        size, weight: 700, style: "place", or: scene === "layers" ? ABOVE : AROUND });
    }
    if (scene === "layers") {
      const x = layout.min[0] - 2;
      for (const [text, y] of [["Calls the others", layout.tall], ["Called by the others", 3]] as const) {
        const p = stage.project(x, y, 0);
        if (p.z < 1) places.push({ id: text, text, lines: wrap(text, 9), x: p.x - 44, y: p.y, size: 14, weight: 500, style: "axis", or: AROUND });
      }
    }

    // The busiest files at the other end of a call.
    [...picture.linked].sort((x, y) => y[1] - x[1]).slice(0, 14).forEach(([f]) => {
      if (!b[f * STRIDE + 3] || f === place?.file) return;
      const p = top(f);
      if (p.z < 1) linked.push({ id: `n${f}`, text: model.names[f], x: p.x, y: p.y - 14, size: 14, weight: 500, style: "place" });
    });

    if (scene === "map") {
      // A subsystem in one piece needs no second name.
      const parts = new Map<number, boolean>();
      picture.ground.forEach((p) => { if (p.dir) parts.set(p.group, parts.has(p.group)); });
      picture.ground.forEach((plate, k) => {
        if (!plate.dir || plate.dir === "." || !parts.get(plate.group)) return;
        const i = (model.nFiles + k) * STRIDE, w = b[i + 3];
        if (!w || (focus.size && !focus.has(plate.group))) return;
        const z = b[i + 2] + b[i + 5] / 2, left = stage.project(b[i] - w / 2, b[i + 1], z), right = stage.project(b[i] + w / 2, b[i + 1], z);
        const text = plate.dir.split("/").pop()!, wide = Math.hypot(left.x - right.x, left.y - right.y);
        if (left.z > 1 || right.z > 1 || wide < this.width(text, `600 ${14 * this.scale}px ${FONT}`) + 34 || wide < 90) return;
        const p = stage.project(b[i], b[i + 1], z);
        dirs.push({ id: `d${k}`, text: `${text}/`, x: p.x, y: p.y + 4, size: 14, weight: 600, style: "place" });
      });
      this.roofs(roofs, tiles);
    } else if (scene === "layers") this.roofs(roofs, tiles);
    return [must, places, linked, dirs, roofs, tiles];
  }

  /** File names on roofs, and function names on tiles, where the whole name fits. */
  private roofs(roofs: Label[], tiles: Label[]): void {
    const { picture } = this, { stage } = picture, model = picture.model!, b = stage.boxes, { width, height } = stage.size;
    const font = `500 ${14 * this.scale}px ${MONO}`, eye = stage.camera.position, dir = new THREE.Vector3();
    const focus = s.focus.value, place = s.place.value;
    const clear = (x: number, y: number, z: number, own: number) => {
      dir.set(x - eye.x, y + 0.05 - eye.y, z - eye.z);
      const far = dir.length(), hit = stage.cast(eye, dir.divideScalar(far), model.nFiles, far - 0.2);
      return !hit || hit.block === own;
    };
    for (let f = 0; f < model.nFiles; f++) {
      const i = f * STRIDE, w = b[i + 3], d = b[i + 5];
      if (w <= 0 || (focus.size && !focus.has(model.groupOf(f)))) continue;
      if (picture.linked.size && !picture.linked.has(f) && f !== place?.file) continue;
      const y = b[i + 1] + b[i + 4], mid = stage.project(b[i], y, b[i + 2]);
      if (mid.z > 1 || mid.x < 0 || mid.y < 0 || mid.x > width || mid.y > height) continue;
      const l = stage.project(b[i] - w / 2, y, b[i + 2]), r = stage.project(b[i] + w / 2, y, b[i + 2]);
      const n = stage.project(b[i], y, b[i + 2] - d / 2), v = stage.project(b[i], y, b[i + 2] + d / 2);
      const wide = Math.abs(l.x - r.x), tall = Math.abs(n.y - v.y);
      if (wide < 34 || tall < 15) continue;
      const big = wide > 190 && tall > 90 && picture.scene === "map";
      if (f !== place?.file && this.width(model.names[f], font) + 8 < wide && clear(b[i], y, b[i + 2], f))
        roofs.push({ id: `f${f}`, text: model.names[f], x: mid.x, y: big ? n.y + 12 : mid.y, size: big ? 16 : 14, weight: big ? 650 : 500, style: "roof" });
      if (big && roofs.length < 400) for (let g = model.firstFunc[f]; g < model.firstFunc[f + 1]; g++) {
        const t = picture.tiles[g];
        if (!t.w || t.w * wide < 50 || t.h * tall < 17) continue;
        const text = model.funcs.name[g];
        if (this.width(text, font) + 6 > t.w * wide) continue;
        const p = stage.project(b[i] + (t.x + t.w / 2 - 0.5) * w, y, b[i + 2] + (t.y + t.h / 2 - 0.5) * d);
        tiles.push({ id: `t${g}`, text, x: p.x, y: p.y, size: 14, weight: 450, style: "roof" });
      }
    }
    roofs.sort((x, y) => y.size - x.size);
  }

  dispose(): void { this.alpha.clear(); }
}
