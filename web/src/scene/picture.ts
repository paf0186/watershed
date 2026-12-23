import { batch, effect, signal } from "@preact/signals";
import type { Model } from "../data/model.ts";
import { bands, monthName, past, type Past } from "../data/past.ts";
import { CODE } from "../data/types.ts";
import * as s from "../state.ts";
import { apart, groupColour, mix, oklch, parse, ramp, type RGB } from "./colour.ts";
import { Labels } from "./labels.ts";
import { clustersLayout, colourSlots, layersLayout, MAP, mapLayout, placed, plates, STRIDE, type Layout, type Plate } from "./layouts.ts";
import { Stage, type Flow, type Tile } from "./stage.ts";
import { rows } from "./treemap.ts";

export interface Key { label: string; colour: string; group?: number; person?: number; lang?: number }

/** What the colours mean now, for the key beside the picture. */
export const key = signal<{ title: string; items: Key[]; ramp?: { from: string; to: string; colours: string[] } }>({
  title: "", items: [] });
/** Files whose tops stand above the cover, as they are drawn. */
export const above = signal<{ n: number; of: number } | null>(null);
/** Counts for the calls that are drawn. */
export const drawn = signal({ out: 0, in: 0, climb: 0 });

const HOME = {
  map: { yaw: -0.32, pitch: 0.88 }, layers: { yaw: -0.1, pitch: 0.16, margin: 1.02 }, clusters: { yaw: -0.5, pitch: 0.4, margin: 0.72 },
};
export type Scene3D = keyof typeof HOME;
export const is3D = (view: s.View): view is Scene3D => view in HOME;

/** Turns the state of the app into blocks, colours, calls and names on a stage. */
export class Picture {
  readonly stage: Stage;
  readonly labels: Labels;
  model: Model | null = null;
  ground: Plate[] = [];
  /** Block of the plate under each file: its directory's, and its subsystem's. */
  dirPlate = new Int32Array(0);
  groupPlate = new Int32Array(0);
  /** Colour slot of each subsystem, -1 for the grey ones. */
  slots: number[] = [];
  tiles: Tile[] = [];
  layout: Layout | null = null;
  scene: Scene3D = "map";
  /** Files at the other end of a drawn call, with how many calls. */
  linked = new Map<number, number>();
  digest: Past | null = null;
  palette = readTheme();

  private stops: (() => void)[] = [];
  private bandsFor: Model | null = null;
  private opened: Model | null = null;
  private framed = "";
  private moved: { x: number; y: number } | null = null;

  constructor(canvas: HTMLCanvasElement, over: HTMLCanvasElement) {
    this.stage = new Stage(canvas);
    this.labels = new Labels(over, this);
    this.stage.addOverlay((_, now) => this.labels.draw(now));
    this.listen(canvas);
    const watch = (run: () => void) => this.stops.push(effect(run));
    this.stage.moved = () => { this.inView = null; };
    watch(() => { this.stage.still = s.still.value; });
    watch(() => { s.dark.value; s.theme.value; this.palette = readTheme(); this.stage.setTheme(this.palette); });
    watch(() => { if (s.model.value && s.model.value !== this.model) this.setModel(s.model.value); });
    watch(() => this.doLayout());
    watch(() => this.doPaint());
    watch(() => this.doLook());
    watch(() => this.doHover());
    watch(() => this.doTiles());
    watch(() => this.doFlows());
    watch(() => this.doTide());
    watch(() => this.doCamera());
  }

  // -- the project ---------------------------------------------------------

  private setModel(model: Model): void {
    this.model = model;
    this.ground = plates(model);
    const n = model.nFiles;
    this.dirPlate = new Int32Array(n).fill(-1); this.groupPlate = new Int32Array(n).fill(-1);
    this.ground.forEach((p, i) => {
      for (const f of p.files) (p.dir ? this.dirPlate : this.groupPlate)[f] = n + i;
    });
    this.slots = colourSlots(model, this.ground, apart);
    this.tiles = functionTiles(model);
    this.inView = null; this.layout = this.laid.value = null; this.framed = ""; this.bandsFor = null; this.digest = null; this.hovered = -1;
    this.stage.reset(n + this.ground.length, this.tiles);
    this.labels.reset();
  }

  get blocks(): number { return this.model ? this.model.nFiles + this.ground.length : 0; }

  private space = "";
  /** The files last brought into view, until the reader moves on. */
  private inView: number[] | null = null;
  private room = signal(1.4);
  private laid = signal<Layout | null>(null);
  private drawnRoom = 0;

  // -- where things are ----------------------------------------------------

  private doLayout(): void {
    const model = s.model.value, view = s.view.value, shown = s.shown.value;
    const metric = s.height.value, relief = s.relief.value, by = s.clusterBy.value;
    if (metric === "changes") { s.historyReady.value; s.period.value; }
    if (!model || model !== this.model) return;
    const scene = is3D(view) ? view : this.scene, first = this.opened !== model;
    const shape = { shown, height: this.heights(model, metric), relief, room: this.room.value };
    const layout = scene === "map" ? mapLayout(model, this.ground, shape)
      : scene === "layers" ? layersLayout(model, this.ground, shape)
        : clustersLayout(model, this.ground, shape, by);
    const changed = scene !== this.scene;
    this.scene = scene; this.layout = this.laid.value = layout;
    this.stage.turnFirst = this.stage.cloud = scene === "clusters";
    this.stage.contour = scene === "map" ? MAP.tall / 10 : 1e6;
    this.stage.tileShow = scene === "map";
    this.stage.setFlowShape(scene === "clusters" ? 0.35 : scene === "layers" ? 0.25 : 0.6, scene === "map" ? 1.5 : 0.25);
    this.stage.setLayout(layout, first || shape.room !== this.drawnRoom ? 0 : changed ? 1000 : 450, scene === "map");
    this.drawnRoom = shape.room;
    if (first) {
      this.opened = model;
      this.stage.home(0, HOME[scene]);
      this.framed = `${model.core.project.id} ${scene}`;
      if (!s.place.peek() && !s.tide.peek() && scene === "map") this.drain();
    } else if (changed) this.home();
  }

  /** The opening: the land comes up out of the water, the ways in first. */
  private drain(): void {
    if (this.stage.still) return;
    const top = this.layout!.max[1] + 1;
    this.stage.setTide(top);
    this.stage.setTide(null, 2600);
  }

  private heights(model: Model, metric: s.Height): Float32Array {
    const { relief, lines, branches, code } = model.files, n = model.nFiles;
    if (metric === "level") return Float32Array.from(relief);
    const past_ = metric === "changes" ? past(model, s.period.peek(), null) : null;
    const value = Float32Array.from({ length: n }, (_, f) => metric === "lines" ? Math.sqrt(lines[f])
      : metric === "complexity" ? branches[f] / Math.max(30, code[f]) : Math.sqrt(past_!.commits[f]));
    const top = quantile(value.filter((v) => v > 0), 0.985) || 1;
    return value.map((v) => Math.min(1, v / top));
  }

  // -- how things look -----------------------------------------------------

  /** The colour of each file as three bytes, whatever is picked. */
  private painted = signal<Uint8Array | null>(null);
  private hovered = -1;

  /** Colours by what the reader chose to see. Picking and pointing leave them alone, so those stay quick. */
  private doPaint(): void {
    const model = s.model.value, mode = s.colour.value, dark = s.dark.value, who = s.person.value, period = s.period.value;
    const ready = s.historyReady.value; s.theme.value;
    if (!model || model !== this.model) return;
    const paint = this.painter(model, mode, dark, ready, who, period), out = new Uint8Array(model.nFiles * 3);
    for (let f = 0; f < model.nFiles; f++) { const c = paint(f); out[f * 3] = c[0] * 255; out[f * 3 + 1] = c[1] * 255; out[f * 3 + 2] = c[2] * 255; }
    this.painted.value = out;
  }

  /** Marks the block under the pointer, and nothing else. */
  private doHover(): void {
    const at = s.hover.value?.file ?? -1, picked = s.place.peek()?.file ?? -1;
    if (at === this.hovered) return;
    if (this.hovered >= 0) this.stage.mark(this.hovered, this.hovered === picked ? 1 : 0);
    if (at >= 0) this.stage.mark(at, at === picked ? 1 : 0.75);
    this.hovered = at;
  }

  private doLook(): void {
    const model = s.model.value, mode = s.colour.value, dark = s.dark.value, painted = this.painted.value;
    const place = s.place.value, hover = s.hover.peek(), focus = s.focus.value, route = s.route.value;
    const who = s.person.value, reach = s.reachNow.value, ready = s.historyReady.value; s.callsReady.value;
    if (!model || model !== this.model || painted?.length !== model.nFiles * 3) return;
    const n = model.nFiles, look = new Uint8Array(Math.ceil((this.blocks * 2) / 512) * 512 * 4), people = who !== null && ready;
    if ((mode === "changed" || people) && ready && this.bandsFor !== model) {
      this.stage.setBands(bands(model), n); this.bandsFor = model;
    }

    const lit = new Set<number>();
    if (reach) for (const f of reach.order) lit.add(model.fileOf(f));
    if (route) for (const stop of route.stops) lit.add(model.fileOf(stop.f));
    this.linked = place && !reach && !route ? neighbours(model, place) : new Map();
    if (place) { lit.add(place.file); for (const f of this.linked.keys()) lit.add(f); }
    const only = lit.size > (place ? 1 : 0) && (place !== null || !!reach || !!route);

    for (let f = 0; f < n; f++) {
      const inFocus = !focus.size || focus.has(model.groupOf(f));
      const presence = lit.has(f) ? 1 : !inFocus ? 0.06 : only ? 0.3 : 1;
      const mark = f === place?.file ? 1 : f === hover?.file ? 0.75 : 0;
      const i = f * 8;
      look[i] = painted[f * 3]; look[i + 1] = painted[f * 3 + 1]; look[i + 2] = painted[f * 3 + 2]; look[i + 3] = presence * 255; look[i + 4] = mark * 255;
      look[i + 5] = people ? this.digest!.share[f] * 255 : 0; look[i + 6] = people ? 127 : mode === "changed" && ready ? 255 : 0;
    }
    this.ground.forEach((p, i) => {
      const slot = this.slots[p.group], faint = focus.size && !focus.has(p.group);
      const base = slot < 0 ? this.palette.page : groupColour(slot, 0.1, dark);
      const c = mix(this.palette.page, dark ? base : mix(base, [1, 1, 1], 0.45), p.dir ? 0.4 : 0.26);
      const [r, g, b] = mode === "subsystem" ? c : mix(this.palette.page, this.palette.ink, p.dir ? 0.12 : 0.07);
      look.set([r * 255, g * 255, b * 255, (faint ? 0.3 : 1) * 255], (n + i) * 8);
    });
    this.stage.setLook(look, this.framed ? 160 : 0);
  }

  /** A function from file to colour, and the key that explains it. */
  private painter(model: Model, mode: s.Colour, dark: boolean, ready: boolean, who: number | null,
                  period: [number, number] | null): (f: number) => RGB {
    const { files, core } = model, relief = files.relief;
    const grey = (f: number) => groupColour(-1, relief[f] * 0.6, dark);
    const byGroup = (f: number) => groupColour(this.slots[files.group[f]], relief[f], dark);
    const steps = (at: (t: number) => RGB) => Array.from({ length: 12 }, (_, i) => css(at(i / 11)));
    const heat = (value: (f: number) => number, title: string, from: string, to: string) => {
      const all = Float32Array.from({ length: model.nFiles }, (_, f) => value(f));
      const top = quantile(all.filter((v, f) => v > 0 && files.kind[f] === CODE), 0.97) || 1;
      key.value = { title, items: [], ramp: { from, to, colours: steps((t) => ramp(t, dark)) } };
      return (f: number) => (all[f] > 0 ? ramp(Math.min(1, all[f] / top), dark) : grey(f));
    };
    const needs = mode === "changed" || mode === "changes" || mode === "people" || who !== null;
    this.digest = needs && ready ? past(model, period, who) : null;
    const groups: Key[] = core.subsystems.flatMap((g, i) => (files.group.includes(i)
      ? [{ label: g.label, colour: css(groupColour(this.slots[i], 0.6, dark)), group: i }] : []));

    if (who !== null && ready) {
      // Few people have most of a file, so the strongest colour is for as much as this one has anywhere.
      const share = this.digest!.share, name = model.history!.people[who].name, own = share.filter((v, f) => v > 0 && files.kind[f] === CODE);
      const top = Math.max(0.02, quantile(own, 0.96)), at = (t: number) => mix(groupColour(-1, 0.12, dark), this.palette.water, t ** 0.8);
      key.value = { title: `${name}'s share of the lines changed in each file`, items: [],
        ramp: { from: "none", to: top > 0.97 ? "all" : `${Math.round(top * 100)}% or more`, colours: steps(at) } };
      return (f) => (share[f] > 0 ? at(0.1 + 0.9 * Math.min(1, share[f] / top)) : grey(f));
    }
    if (mode === "level") {
      const deep = (t: number): RGB => dark ? oklch(0.34 + 0.5 * t, 0.07 + 0.02 * t, 262 - 90 * t) : oklch(0.52 + 0.4 * t, 0.09 - 0.03 * t, 262 - 90 * t);
      key.value = { title: "Call level", items: [], ramp: { from: "mostly called", to: "mostly calls", colours: steps(deep) } };
      return (f) => (files.linked[f] ? deep(relief[f]) : groupColour(-1, 0.3, dark));
    }
    if (mode === "language") {
      const count = new Map<number, number>();
      files.lang.forEach((l, f) => { if (l) count.set(l, (count.get(l) ?? 0) + files.lines[f]); });
      const order = [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)!);
      key.value = { title: "Language", items: [...order.map((l, i) => ({ label: LANGS[core.langs[l]] ?? core.langs[l],
        colour: css(groupColour(i * 2, 0.6, dark)), lang: l })), { label: "Other text", colour: css(groupColour(-1, 0.6, dark)) }] };
      return (f) => groupColour(files.lang[f] ? order.indexOf(files.lang[f]) * 2 : -1, relief[f], dark);
    }
    if (mode === "complexity")
      return heat((f) => files.branches[f] / Math.max(30, files.code[f]), "Branches for each line of code", "few", "many");
    if (mode === "changes" && ready)
      return heat((f) => Math.sqrt(this.digest!.commits[f]), "Times changed", "few", "many");
    if (mode === "changed" && ready) {
      const h = model.history!, age = this.digest!.age, all = age.filter((v, f) => v >= 0 && files.kind[f] === CODE);
      const from = quantile(all, 0.03), to = Math.max(from + 1, quantile(all, 0.97));
      const at = (month: number) => ramp(Math.min(1, Math.max(0, (month - from) / (to - from))), dark);
      this.stage.setRamp(Array.from({ length: 64 }, (_, i) => at((i / 63) * h.months)));
      const name = (month: number) => (h.months > 48 ? String(Math.floor((h.first + month) / 12)) : monthName(model, Math.round(month)));
      key.value = { title: "When it changed", items: [], ramp: { from: name(from), to: name(to), colours: steps((t) => at(from + t * (to - from))) } };
      return (f) => (age[f] >= 0 ? at(age[f]) : grey(f));
    }
    if (mode === "people" && ready) {
      const h = model.history!, main = this.digest!.main, sums = new Map<number, number>();
      main.forEach((w, f) => { if (w >= 0 && s.shown.value[f]) sums.set(w, (sums.get(w) ?? 0) + files.lines[f]); });
      const order = [...sums.keys()].sort((a, b) => sums.get(b)! - sums.get(a)!).slice(0, 8);
      key.value = { title: "Who changed the most lines", items: [
        ...order.map((w, i) => ({ label: h.people[w].name, colour: css(groupColour(i, 0.6, dark)), person: w })),
        { label: "Someone else", colour: css(groupColour(-1, 0.6, dark)) }] };
      return (f) => { const i = order.indexOf(main[f]); return i < 0 ? grey(f) : groupColour(i, 0.3 + relief[f] * 0.5, dark); };
    }
    key.value = { title: "Subsystem", items: groups };
    return byGroup;
  }

  private doTiles(): void {
    const model = s.model.value, place = s.place.value, reach = s.reachNow.value, route = s.route.value;
    if (!model || model !== this.model) return;
    this.stage.setTiles((state) => {
      state.fill(0);
      for (const f of Object.keys(model.funcs.entry)) state[+f] = 1;
      if (reach) for (const f of reach.order) state[f] = 2;
      if (route) for (const stop of route.stops) state[stop.f] = 2;
      if (place?.func != null) state[place.func] = 3;
    });
  }

  // -- calls ---------------------------------------------------------------

  private doFlows(): void {
    const model = s.model.value, place = s.place.value, mode = s.flows.value, all = s.shown.value;
    const reach = s.reachNow.value, route = s.route.value, focus = s.focus.value, view = s.view.value;
    const ready = s.callsReady.value, by = s.clusterBy.value; s.dark.value; s.theme.value;
    if (!model || model !== this.model) return;
    const shown = view === "clusters" ? placed(model, all, by) : all;
    const { water, climb, caller } = this.palette, relief = model.files.relief;
    const count = { out: 0, in: 0, climb: 0 };
    const spot = (file: number, func: number | null): [number, number, number] => {
      if (func === null) return [file, 0.5, 0.5];
      const t = this.tiles[func];
      return t && t.w > 0 ? [file, t.x + t.w / 2, t.y + t.h / 2] : [file, 0.5, 0.5];
    };
    const flow = (a: [number, number, number], b: [number, number, number], more: Partial<Flow>): Flow => {
      const up = relief[b[0]] - relief[a[0]] > 0.12 && model.groupOf(a[0]) !== model.groupOf(b[0]);
      const same = this.groupPlate[a[0]] === this.groupPlate[b[0]];
      const near = this.dirPlate[a[0]] === this.dirPlate[b[0]];
      if (up) count.climb++;
      return { a: a[0], au: a[1], av: a[2], b: b[0], bu: b[1], bv: b[2],
        via: near ? [-1, -1, -1, -1] : same ? [this.dirPlate[a[0]], -1, -1, this.dirPlate[b[0]]]
          : [-1, this.groupPlate[a[0]], this.groupPlate[b[0]], -1],
        width: 2, alpha: 0.9, delay: 0, ...more, colour: up ? climb : more.colour ?? water, style: up ? 1 : 0 };
    };
    const out: Flow[] = [];

    if (route) {
      route.stops.slice(1).forEach((stop, i) => {
        const from = route.stops[i], hops = [from.f, ...stop.via, stop.f].filter((f) => shown[model.fileOf(f)]);
        for (let k = 1; k < hops.length; k++) {
          const a = model.fileOf(hops[k - 1]), b = model.fileOf(hops[k]);
          if (a !== b) out.push(flow(spot(a, hops[k - 1]), spot(b, hops[k]), { width: i + 1 === route.at ? 9 : 5,
            alpha: stop.jump ? 0.45 : i + 1 <= route.at || route.kind !== "tour" ? 0.95 : 0.35, delay: route.at === 0 ? i * 0.12 : 0 }));
        }
      });
    } else if (reach) {
      const seen = new Set<string>();
      for (const f of reach.order) {
        const p = reach.from[f];
        if (p < 0) continue;
        const [x, y] = s.reached.peek()!.up ? [f, p] : [p, f], a = model.fileOf(x), b = model.fileOf(y);
        if (a === b || seen.has(`${a} ${b}`) || !shown[a] || !shown[b] || out.length > 1400) continue;
        seen.add(`${a} ${b}`);
        out.push(flow(spot(a, x), spot(b, y), { width: Math.max(1.6, 5 - reach.step[f]), delay: (reach.step[f] - 1) * 0.45,
          alpha: Math.max(0.4, 1 - reach.step[f] * 0.1), colour: s.reached.peek()!.up ? caller : water }));
      }
    } else if (place && !shown[place.file]) {
      // Among the clusters some files have no place, so nothing can be drawn to them.
    } else if (place && place.func !== null && ready) {
      const f = place.func, here = spot(place.file, f);
      const many = (list: { func: number }[], up: boolean) => list.filter((c) => !model.plumbing[c.func]
        && shown[model.fileOf(c.func)] && model.fileOf(c.func) !== place.file).slice(0, 220).forEach(({ func }, i) => {
        const there = spot(model.fileOf(func), func);
        out.push(flow(up ? there : here, up ? here : there, { width: 3.4, colour: up ? caller : water, delay: Math.min(0.5, i * 0.012) }));
        count[up ? "in" : "out"]++;
      });
      many(model.callees(f), false); many(model.callers(f), true);
    } else if (place) {
      for (const link of fileLinks(model, place.file)) {
        if (!shown[link.other] || out.length > 400) continue;
        const a = link.out ? place.file : link.other, b = link.out ? link.other : place.file;
        count[link.out ? "out" : "in"]++;
        out.push(flow([a, 0.5, 0.5], [b, 0.5, 0.5], { width: Math.min(9, 1.6 + Math.sqrt(link.n) * 0.7),
          colour: link.out ? water : caller, alpha: 0.85, delay: Math.min(0.5, out.length * 0.01) }));
      }
    } else if (mode === "groups") {
      for (const g of groupFlows(model, shown, focus))
        out.push(flow([g.a, 0.5, 0.5], [g.b, 0.5, 0.5], { width: Math.min(8, 1.4 + Math.sqrt(g.n) * 0.2), alpha: 0.72 }));
    } else if (mode === "all") {
      const { a, b, n } = model.core.links, all: number[] = [];
      for (let i = 0; i < a.length; i++) {
        if (a[i] === b[i] || !shown[a[i]] || !shown[b[i]]) continue;
        if (!focus.size || focus.has(model.groupOf(a[i])) || focus.has(model.groupOf(b[i]))) all.push(i);
      }
      // The more there are, the fainter and thinner each one is, or they would cover the picture and each other.
      const few = Math.min(1, Math.sqrt(600 / all.length));
      for (const i of all) out.push(flow([a[i], 0.5, 0.5], [b[i], 0.5, 0.5], {
        width: Math.max(1, few ** 0.5 * Math.min(4, 0.9 + Math.sqrt(n[i]) * 0.25)), alpha: Math.min(0.6, few * (0.28 + Math.sqrt(n[i]) * 0.04)) }));
    }
    drawn.value = count;
    this.stage.setFlows(out);
    if (out.length) this.stage.pour(0.9 + Math.max(...out.map((f) => f.delay)));
  }

  private doTide(): void {
    const tide = s.tide.value, view = s.view.value, model = s.model.value, layout = this.laid.value;
    if (!model || !layout || !is3D(view)) return;
    if (!tide || view === "clusters") { above.value = null; if (this.framed) this.stage.setTide(null, 300); return; }
    // The level itself, not the picture's height, so that the cover means the same in both views.
    const y = view === "map" ? 1.05 + tide * MAP.tall * Math.max(0.05, s.relief.value) : tide * (layout.tall + 1.5);
    this.stage.setTide(y, 160);
    above.value = standing(layout, model.nFiles, y);
  }

  // -- camera --------------------------------------------------------------

  /** After the window or a panel changed size: show everything again if everything was showing. */
  refit(): void {
    const { width, height } = this.stage.size, { left, right, top, bottom } = this.stage.edges;
    const space = [width, height, left, right, top, bottom].join(), same = space === this.space;
    this.space = space;
    if (!this.stage.whole && this.framed) {
      // The same for what was brought into view, such as a link that opened before there was a size.
      if (!same && this.inView) this.see(this.inView, 0);
      return;
    }
    this.room.value = Math.round(12 * (width - left - right) / Math.max(1, height - top - bottom)) / 12;
    if (this.framed) this.stage.home(0, HOME[this.scene]);
  }

  home(): void {
    this.inView = null;
    this.stage.home(1000, HOME[this.scene]);
    this.framed = `${this.model?.core.project.id} ${this.scene}`;
  }

  /** Bring what was chosen into the picture. */
  private doCamera(): void {
    const place = s.place.value, route = s.route.value, reach = s.reachNow.value;
    if (!this.model || this.model !== s.model.value || !this.layout) return;
    if (!place) return;
    // Read the new layout, since the blocks may still be on their way to it.
    const files = route ? route.stops.map((x) => this.model!.fileOf(x.f)) : [place.file];
    if (reach || (route && route.kind !== "tour")) this.see(reach ? [place.file] : files);
    else if (!this.visible(place.file)) this.see([place.file, ...(route ? files.slice(Math.max(0, route.at - 1), route.at + 1) : [])]);
  }

  /** Whether a file is in the free part of the picture and large enough to see. */
  private visible(file: number): boolean {
    const b = this.layout!.boxes.subarray(file * STRIDE, file * STRIDE + STRIDE), { width, height } = this.stage.size;
    const p = this.stage.project(b[0], b[1] + b[4], b[2]), q = this.stage.project(b[0] + b[3], b[1] + b[4], b[2]);
    const e = this.stage.edges;
    return p.z < 1 && p.x > e.left + 40 && p.x < width - e.right - 40 && p.y > e.top + 40 && p.y < height - e.bottom - 40
      && Math.hypot(p.x - q.x, p.y - q.y) > 9;
  }

  private see(files: number[], ms = 900): void {
    const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
    for (const f of files) {
      const b = this.layout!.boxes.subarray(f * STRIDE, f * STRIDE + STRIDE);
      if (!b[3]) continue;
      [0, 1, 2].forEach((k) => {
        const half = k === 1 ? 0 : b[3 + k] / 2;
        min[k] = Math.min(min[k], b[k] - half); max[k] = Math.max(max[k], b[k] + (k === 1 ? b[4] : half));
      });
    }
    if (min[0] > max[0]) return;
    // One small block alone would fill the view and lose its surroundings.
    const room = this.scene === "map" ? 24 : 30;
    [0, 2].forEach((k) => { const lack = room - (max[k] - min[k]); if (lack > 0) { min[k] -= lack / 2; max[k] += lack / 2; } });
    this.stage.frameBox(min, max, ms, { margin: files.length > 1 ? 1.3 : 1.15 });
    this.inView = files;
  }

  // -- pointer -------------------------------------------------------------

  private listen(canvas: HTMLCanvasElement): void {
    let down: { x: number; y: number } | null = null;
    canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener("pointermove", (e) => {
      if (e.buttons || e.pointerType === "touch") return;
      const first = !this.moved;
      this.moved = { x: e.offsetX, y: e.offsetY };
      if (first) requestAnimationFrame(() => { const at = this.moved; this.moved = null; if (at) this.point(at.x, at.y); });
    });
    canvas.addEventListener("pointerleave", () => { this.moved = null; s.hover.value = null; });
    canvas.addEventListener("pointerup", (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || e.button !== 0) { down = null; return; }
      down = null;
      const at = this.at(e.offsetX, e.offsetY);
      batch(() => {
        if (!at) { if (!s.route.value) { s.reached.value = null; s.select(null); } return; }
        if (s.route.value && !s.route.value.stops.some((x) => this.model!.fileOf(x.f) === at.file)) s.route.value = null;
        s.reached.value = null;
        s.select(at);
      });
    });
    canvas.addEventListener("dblclick", (e) => {
      const at = this.at(e.offsetX, e.offsetY);
      if (at) this.see([at.file]);
    });
    canvas.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: [0, 1, -1, 0], ArrowRight: [0, 1, 1, 0], ArrowUp: [0, 1, 0, -1], ArrowDown: [0, 1, 0, 1],
        "+": [0, 0.75, 0, 0], "=": [0, 0.75, 0, 0], "-": [0, 1.33, 0, 0], q: [-0.35, 1, 0, 0], e: [0.35, 1, 0, 0] }[e.key];
      if (step && !e.metaKey && !e.ctrlKey && !e.altKey) { this.stage.nudge(step[0], step[1], step[2], step[3]); e.preventDefault(); }
      else if (e.key === "Home" || e.key === "h") this.home();
    });
  }

  private point(x: number, y: number): void {
    const at = this.at(x, y), now = s.hover.value;
    if (at?.file === now?.file && at?.func === now?.func) return;
    s.hover.value = at;
    this.stage.canvas.style.cursor = at ? "pointer" : "";
    this.stage.redraw();
  }

  /** The file under a place on the screen, and the function if its tile is there to be seen. */
  at(x: number, y: number): s.Place | null {
    const model = this.model;
    if (!model) return null;
    const hit = this.stage.pick(x, y, model.nFiles);
    if (!hit) return null;
    let func: number | null = null;
    if (hit.roof && this.scene === "map") {
      const i = hit.block * STRIDE, b = this.stage.boxes;
      const a = this.stage.project(b[i] - b[i + 3] / 2, b[i + 1] + b[i + 4], b[i + 2]), c = this.stage.project(b[i] + b[i + 3] / 2, b[i + 1] + b[i + 4], b[i + 2]);
      if (Math.hypot(a.x - c.x, a.y - c.y) > 60)
        for (let f = model.firstFunc[hit.block]; f < model.firstFunc[hit.block + 1]; f++) {
          const t = this.tiles[f];
          if (hit.u >= t.x && hit.u < t.x + t.w && hit.v >= t.y && hit.v < t.y + t.h) { func = f; break; }
        }
    }
    return { file: hit.block, func };
  }

  dispose(): void { this.stops.forEach((stop) => stop()); this.labels.dispose(); this.stage.dispose(); }
}

const LANGS: Record<string, string> = { c: "C", python: "Python", shell: "Shell", javascript: "JavaScript", typescript: "TypeScript", rust: "Rust", go: "Go" };
export const css = (c: RGB) => `rgb(${c.map((v) => Math.round(v * 255)).join(" ")})`;

function readTheme() {
  const style = getComputedStyle(document.documentElement), get = (name: string) => parse(style.getPropertyValue(`--${name}`) || "#808080");
  return { page: get("land"), ink: get("text"), water: get("water"), sea: get("sea"), shine: get("shine"),
    climb: get("climb"), caller: get("caller"), dark: style.colorScheme !== "light" };
}

function quantile(values: Float32Array, q: number): number {
  const sorted = values.slice().sort();
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : 0;
}

/** Functions on a roof in the order they are written, from the back left, with area for lines. */
export function functionTiles(model: Model): Tile[] {
  const out: Tile[] = [], { start, len, kind } = model.funcs;
  for (let file = 0; file < model.nFiles; file++) {
    const first = model.firstFunc[file], last = model.firstFunc[file + 1], here: number[] = [];
    for (let f = first; f < last; f++) if (model.core.funcKinds[kind[f]] !== "toplevel") here.push(f);
    here.sort((a, b) => start[a] - start[b]);
    const spots = here.length < 900
      ? rows(here.map((f) => Math.max(3, len[f])), { x: 0.02, z: 0.02, w: 0.96, d: 0.96 }) : grid(here.length);
    const at = new Map(here.map((f, i) => [f, spots[i]]));
    for (let f = first; f < last; f++) {
      const r = at.get(f);
      out.push({ file, x: r?.x ?? 0, y: r?.z ?? 0, w: r?.w ?? 0, h: r?.d ?? 0 });
    }
  }
  return out;
}

function grid(n: number) {
  const side = Math.ceil(Math.sqrt(n));
  return Array.from({ length: n }, (_, i) => ({ x: 0.02 + (0.96 * (i % side)) / side, z: 0.02 + (0.96 * Math.floor(i / side)) / side,
    w: 0.96 / side, d: 0.96 / side }));
}

export interface FileLink { other: number; out: boolean; n: number }
const linkCache = new WeakMap<Model, FileLink[][]>();
/** Calls between a file and others, most first. */
export function fileLinks(model: Model, file: number): FileLink[] {
  let all = linkCache.get(model);
  if (!all) {
    const { a, b, n } = model.core.links, sums = Array.from({ length: model.nFiles }, () => new Map<string, FileLink>());
    const add = (at: number, other: number, out: boolean, k: number) => {
      const id = `${other}${out}`, now = sums[at].get(id);
      if (now) now.n += k; else sums[at].set(id, { other, out, n: k });
    };
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { add(a[i], b[i], true, n[i]); add(b[i], a[i], false, n[i]); }
    all = sums.map((m) => [...m.values()].sort((x, y) => y.n - x.n));
    linkCache.set(model, all);
  }
  return all[file];
}

function neighbours(model: Model, place: s.Place): Map<number, number> {
  const out = new Map<number, number>();
  if (place.func !== null && model.calls) {
    for (const { func } of [...model.callees(place.func), ...model.callers(place.func)]) {
      const file = model.fileOf(func);
      if (!model.plumbing[func] && file !== place.file) out.set(file, (out.get(file) ?? 0) + 1);
    }
  } else for (const link of fileLinks(model, place.file)) out.set(link.other, (out.get(link.other) ?? 0) + link.n);
  return out;
}

/** Calls between subsystems, each drawn between the two files that carry the most of them. */
/** How many of the files that are drawn reach above a height. */
export function standing(layout: Layout, files: number, y: number): { n: number; of: number } {
  const { boxes } = layout, count = { n: 0, of: 0 };
  for (let i = 0; i < files * STRIDE; i += STRIDE) if (boxes[i + 3] > 0) {
    count.of++; count.n += +(boxes[i + 1] + boxes[i + 4] > y);
  }
  return count;
}

export function groupFlows(model: Model, shown: Uint8Array, focus: ReadonlySet<number>, most = 18) {
  const { a, b, n } = model.core.links, sums = new Map<string, { n: number; from: Map<number, number>; to: Map<number, number>; key: [number, number] }>();
  for (let i = 0; i < a.length; i++) {
    const x = model.groupOf(a[i]), y = model.groupOf(b[i]);
    if (x === y || !shown[a[i]] || !shown[b[i]]) continue;
    if (focus.size && !focus.has(x) && !focus.has(y)) continue;
    const id = `${x} ${y}`;
    let sum = sums.get(id);
    if (!sum) sums.set(id, (sum = { n: 0, from: new Map(), to: new Map(), key: [x, y] }));
    sum.n += n[i];
    sum.from.set(a[i], (sum.from.get(a[i]) ?? 0) + n[i]); sum.to.set(b[i], (sum.to.get(b[i]) ?? 0) + n[i]);
  }
  const top = (m: Map<number, number>) => [...m].reduce((x, y) => (y[1] > x[1] ? y : x))[0];
  return [...sums.values()].sort((x, y) => y.n - x.n).slice(0, most)
    .map((x) => ({ a: top(x.from), b: top(x.to), n: x.n, from: x.key[0], to: x.key[1] }));
}
