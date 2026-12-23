import { effect, signal } from "@preact/signals";
import { plates, colourSlots } from "./layouts.ts";
import { apart, groupColour, parse, textColour, type RGB } from "./colour.ts";
import type { Cloud, Ink, Placed } from "./cloud.ts";
import type { Made, Order } from "./cloud.worker.ts";
import { wrap } from "./labels.ts";
import { css } from "./picture.ts";
import { FAMILY as FONT, font, measure, type as graphics, type Type } from "./type.ts";
import { past } from "../data/past.ts";
import type { Model } from "../data/model.ts";
import { cloudWords, company, LEAD, nameWords, type Word } from "../data/words.ts";
import * as s from "../state.ts";

const PLAIN = `600 48px ${FONT}`, MIDDLE = `650 48px ${FONT}`, BOLD = `700 48px ${FONT}`;
const GRID = 40;
/** Letters smaller than this many pixels are not drawn, and fade in up to the second. */
const LEAST = 8.5, CLEAR = 12;
/** Letters larger than this many pixels of the screen are drawn as outlines, in front. There is only room for a few. */
const MOST = 300;

/**
 * The Words view: names as clouds. The nearer you come, the more of them there are. The graphics card
 * draws them, and a canvas in front of it has the few that stand out. Without WebGL that canvas has them all.
 */
export class WordScene {
  private pen: CanvasRenderingContext2D;
  private type: Type | null = null;
  private tints: { page: RGB; ink: RGB; water: RGB; caller: RGB; inks: string[]; strong: string[] } | null = null;
  private words: Word[] = [];
  private placed: Placed[] = [];
  private cloud: Cloud | null = null;
  private wash: HTMLCanvasElement | null = null;
  private where = new Map<number, number>();
  private grid = new Map<number, number[]>();
  private size = { w: 1000, h: 1000 };
  private view = { width: 0, height: 0, ratio: 1, left: 0, right: 0, top: 0 };
  private at = { x: 0, y: 0, k: 1 };
  private goal: { from: { x: number; y: number; k: number }; to: { x: number; y: number; k: number }; start: number; ms: number } | null = null;
  private whole = true;
  private asked = 0;
  private born = 0;
  private slots: number[] = [];
  private model: Model | null = null;
  private lit: Map<number, 0 | 1 | 2 | 3> | null = null;
  private stops: (() => void)[] = [];
  private inks = new Map<string, Ink>();
  private aspect = 1;
  private pointers = new Map<number, { x: number; y: number }>();
  private moved = 0;
  private worker = new Worker(new URL("./cloud.worker.ts", import.meta.url), { type: "module" });
  private asks = 0;
  /** The page has its font. Without it, words would be measured in another. */
  private lettered = signal(false);
  private waiting: (made: Made) => void = () => {};
  /** When each word appears: the biggest first. */
  private turn = new Map<number, number>();
  /** Milliseconds that the last cloud took to make. */
  took = 0;
  private titles: { group: number; x: number; y: number; w: number; h: number }[] = [];
  hoverWord = -1;

  constructor(readonly canvas: HTMLCanvasElement, under: HTMLElement, private onHover: (word: Word | null) => void) {
    this.pen = canvas.getContext("2d")!;
    this.type = graphics();
    if (this.type) { this.type.lost = () => { this.type = null; this.redraw(); }; under.append(this.type.canvas); }
    this.stops.push(() => this.type?.rest());
    this.worker.onmessage = (e: MessageEvent<Made>) => this.waiting(e.data);
    this.stops.push(() => this.worker.terminate(), effect(() => this.build()), effect(() => this.light()), effect(() => { s.dark.value; s.theme.value; this.wash = this.tints = null; this.redraw(); }));
    const on = <K extends keyof HTMLElementEventMap>(type: K, run: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => {
      canvas.addEventListener(type, run, options);
      this.stops.push(() => canvas.removeEventListener(type, run));
    };
    on("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY }); this.moved = 0; });
    on("pointermove", (e) => this.point(e));
    on("pointerup", (e) => { const had = this.pointers.delete(e.pointerId); if (had && this.moved < 5) this.pick(e.offsetX, e.offsetY); });
    on("pointercancel", (e) => { this.pointers.delete(e.pointerId); });
    on("pointerleave", () => this.setHover(-1));
    on("wheel", (e) => {
      e.preventDefault();
      this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : e.deltaMode ? 0.05 : 0.0022)), e.offsetX, e.offsetY);
    }, { passive: false });
    on("dblclick", (e) => this.zoom(2.2, e.offsetX, e.offsetY, 260));
    on("keydown", (e) => {
      const step = 90;
      if (e.key === "ArrowLeft") this.pan(step, 0); else if (e.key === "ArrowRight") this.pan(-step, 0);
      else if (e.key === "ArrowUp") this.pan(0, step); else if (e.key === "ArrowDown") this.pan(0, -step);
      else if (e.key === "+" || e.key === "=") this.nudge(1.4); else if (e.key === "-") this.nudge(0.7);
      else if (e.key === "h" || e.key === "Home") this.home(); else return;
      e.preventDefault();
    });
    if (document.fonts.check(BOLD)) this.lettered.value = true;
    else void font().then(() => { this.inks.clear(); this.lettered.value = true; });
  }

  dispose(): void { this.stops.forEach((stop) => stop()); cancelAnimationFrame(this.asked); this.asked = -1; }

  // -- the words -----------------------------------------------------------

  private ink = (text: string): Ink => {
    let ink = this.inks.get(text);
    if (!ink) this.inks.set(text, ink = measure(text));
    return ink;
  };

  private build(): void {
    const m = s.model.value, of = s.cloudOf.value, by = s.cloudBy.value, shown = s.shown.value, focus = s.focus.value;
    if (of === "functions") s.callsReady.value;
    if (of === "files" && by === "changes") s.historyReady.value;
    if (!this.lettered.value || !m || !this.view.width) return;
    if (this.model !== m) { this.model = m; this.slots = colourSlots(m, plates(m), apart); }
    const words = cloudWords(m, of, by, shown).filter((w) => !focus.size || focus.has(w.group));
    const sums = new Map<number, { weight: number; rank: number }>();
    for (let f = 0; f < m.nFiles; f++) if (shown[f] && (!focus.size || focus.has(m.groupOf(f)))) {
      const g = sums.get(m.groupOf(f)) ?? { weight: 0, rank: 0 };
      g.weight += m.files.lines[f]; g.rank += m.files.lines[f] * m.files.relief[f];
      sums.set(m.groupOf(f), g);
    }
    this.aspect = this.shape();
    const size = { w: 1000 * Math.sqrt(this.aspect), h: 1000 / Math.sqrt(this.aspect) }, k = this.everything(size).k;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    const title = (g: number) => {
      const lines = wrap(m.core.subsystems[g].label, this.view.width < 700 ? 12 : 18);
      this.pen.font = `650 ${(this.view.width < 700 ? 13 : 15) * rem}px ${FONT}`;
      return { lines, w: (Math.max(...lines.map((text) => this.pen.measureText(text).width)) + 34) / k, h: ((lines.length * 18 + 10) * rem) / k };
    };
    const there = new Set(words.map((w) => w.group));
    const groups = [...sums].filter(([g]) => there.has(g)).map(([group, g]) => ({ group, weight: g.weight, rank: g.rank / (g.weight || 1), title: title(group) }));
    const id = ++this.asks;
    if (!groups.length) { this.show([], null, 0); return; }
    this.waiting = (made) => { if (made.id === id) this.show(words, made.cloud, made.took); };
    this.worker.postMessage({ id, words, groups, aspect: this.aspect, inks: new Map(words.map((w) => [w.text, this.ink(w.text)])), lead: LEAD[of], least: 10.5 / k } satisfies Order);
  }

  private show(words: Word[], cloud: Cloud | null, took: number): void {
    this.words = words; this.cloud = cloud; this.placed = cloud?.placed ?? []; this.wash = null; this.took = took; this.hoverWord = -1;
    if (cloud) this.size = { w: cloud.w, h: cloud.h };
    this.where = new Map(this.placed.map((p, i) => [p.word, i]));
    this.turn = new Map(this.placed.map((_, i) => i).sort((a, b) => this.placed[b].font - this.placed[a].font).map((i, k) => [i, k]));
    this.grid.clear();
    this.placed.forEach((p, i) => {
      for (let x = Math.floor((p.x - p.w / 2) / GRID); x <= (p.x + p.w / 2) / GRID; x++)
        for (let y = Math.floor((p.y - p.h / 2) / GRID); y <= (p.y + p.h / 2) / GRID; y++) {
          const id = x * 4096 + y, list = this.grid.get(id);
          if (list) list.push(i); else this.grid.set(id, [i]);
        }
    });
    this.tints = null;  // another project may have other subsystems
    this.type?.set(this.placed.map((p, i) => ({ text: words[p.word].text, group: words[p.word].group, x: p.x, y: p.y, font: p.font, base: p.base, delay: this.delay(this.turn.get(i)!) })));
    this.born = performance.now();
    this.light();
    this.fit();
  }

  /** Milliseconds before a word shows, by its turn. */
  private delay(turn: number): number { return 700 * Math.min(1, turn / 700) ** 0.6; }

  /** The words in front are not drawn behind as well. */
  private part(): void { this.type?.hide((i) => { const w = this.placed[i].word; return w === this.hoverWord || !!this.lit?.has(w); }); }

  /** The words that the choice is about: 3 is the choice itself, 2 what it calls, 1 what calls it. */
  private light(): void {
    const m = s.model.value, word = s.word.value, place = s.place.value, ready = s.callsReady.value, who = s.person.value;
    const lit = new Map<number, 0 | 1 | 2 | 3>();
    if (m && word) {
      const near = new Set(company(m, word, s.shown.peek()).map((w) => w.text)), both = new Set<string>();
      nameWords(m).forEach((words, f) => {
        if (words.includes(word)) for (const w of words) if (near.has(w)) both.add(`${m.groupOf(m.fileOf(f))} ${w}`);
      });
      this.words.forEach((w, i) => { if (w.text === word) lit.set(i, 3); else if (both.has(`${w.group} ${w.text}`)) lit.set(i, 0); });
    } else if (m && place && s.cloudOf.value === "words") {
      const mine = new Set(place.func !== null ? nameWords(m)[place.func]
        : Array.from({ length: m.firstFunc[place.file + 1] - m.firstFunc[place.file] }, (_, k) => nameWords(m)[m.firstFunc[place.file] + k]).flat());
      const g = m.groupOf(place.file);
      this.words.forEach((w, i) => { if (mine.has(w.text) && w.group === g) lit.set(i, 3); });
    } else if (m && place) {
      const out = new Set<number>(), into = new Set<number>(), files = s.cloudOf.value === "files";
      if (files) {
        const { a, b } = m.core.links;
        for (let i = 0; i < a.length; i++) { if (a[i] === place.file) out.add(b[i]); if (b[i] === place.file) into.add(a[i]); }
      } else if (place.func !== null && ready) {
        for (const c of m.callees(place.func)) out.add(c.func);
        for (const c of m.callers(place.func)) into.add(c.func);
      }
      this.words.forEach((w, i) => {
        const id = files ? w.file! : w.func!, self = files ? id === place.file : place.func === null ? w.file === place.file : id === place.func;
        if (self) lit.set(i, 3); else if (out.has(id)) lit.set(i, 2); else if (into.has(id)) lit.set(i, 1);
      });
    } else if (m && who !== null && s.historyReady.value && s.cloudOf.value !== "words") {
      const { share } = past(m, s.period.value, who);
      this.words.forEach((w, i) => { if (share[w.file!] > 0.1) lit.set(i, 0); });
    }
    this.lit = lit.size ? lit : null;
    this.part();
    this.redraw();
  }

  // -- the camera ----------------------------------------------------------

  private shape(): number {
    const { width, height, left, right, top } = this.view;
    return Math.min(2.4, Math.max(0.55, (width - left - right) / Math.max(1, height - top)));
  }

  resize(width: number, height: number, ratio: number, left: number, right: number, top: number): void {
    const first = !this.view.width;
    this.view = { width, height, ratio, left, right, top };
    this.canvas.width = Math.round(width * ratio); this.canvas.height = Math.round(height * ratio);
    if (first || Math.abs(this.shape() / this.aspect - 1) > 0.12) this.build(); else if (this.whole) this.fit(); else this.redraw();
  }

  private everything(size = this.size): { x: number; y: number; k: number } {
    const { width, height, left, right, top } = this.view, k = Math.min((width - left - right - 16) / size.w, (height - top - 16) / size.h);
    return { k, x: left + (width - left - right - size.w * k) / 2, y: top + (height - top - size.h * k) / 2 };
  }
  private fit(): void { this.goal = null; this.at = this.everything(); this.whole = true; this.redraw(); }
  home(): void { this.fly(this.everything()); this.whole = true; }

  private fly(to: { x: number; y: number; k: number }, ms = 500): void {
    this.whole = false;
    if (s.still.value) { this.at = to; this.goal = null; } else this.goal = { from: { ...this.at }, to, start: performance.now(), ms };
    this.redraw();
  }

  /** Zoom around a point of the screen, which stays where it is. */
  zoom(by: number, x: number, y: number, ms = 0): void {
    const now = this.goal && ms ? this.goal.to : this.at, low = this.everything().k * 0.7;
    const k = Math.min(low * 60, Math.max(low, now.k * by)), to = { k, x: x - ((x - now.x) / now.k) * k, y: y - ((y - now.y) / now.k) * k };
    if (ms) this.fly(to, ms); else { this.goal = null; this.at = to; this.whole = false; this.redraw(); }
  }
  nudge(by: number): void { this.zoom(by, (this.view.width + this.view.left) / 2, this.view.height / 2, 220); }
  pan(dx: number, dy: number): void { this.fly({ ...this.at, x: this.at.x + dx, y: this.at.y + dy }, 160); }

  // -- pointing ------------------------------------------------------------

  private find(x: number, y: number): number {
    const { at } = this, wx = (x - at.x) / at.k, wy = (y - at.y) / at.k;
    for (const i of this.grid.get(Math.floor(wx / GRID) * 4096 + Math.floor(wy / GRID)) ?? []) {
      const p = this.placed[i];
      if (p.font * at.k >= LEAST && Math.abs(wx - p.x) < p.w / 2 && Math.abs(wy - p.y) < p.h / 2) return p.word;
    }
    return -1;
  }

  private point(e: PointerEvent): void {
    const last = this.pointers.get(e.pointerId);
    if (!last) { this.setHover(this.find(e.offsetX, e.offsetY)); return; }
    const dx = e.offsetX - last.x, dy = e.offsetY - last.y;
    this.moved += Math.abs(dx) + Math.abs(dy);
    const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1];
    this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (other) {
      const before = Math.hypot(last.x - other.x, last.y - other.y), after = Math.hypot(e.offsetX - other.x, e.offsetY - other.y);
      this.zoom(after / (before || 1), (e.offsetX + other.x) / 2, (e.offsetY + other.y) / 2);
    } else if (this.moved > 4) { this.goal = null; this.at = { ...this.at, x: this.at.x + dx, y: this.at.y + dy }; this.whole = false; this.redraw(); }
  }

  private setHover(word: number): void {
    if (word === this.hoverWord) return;
    this.hoverWord = word;
    this.canvas.style.cursor = word >= 0 ? "pointer" : "";
    this.onHover(word >= 0 ? this.words[word] : null);
    this.part();
    this.redraw();
  }

  private pick(x: number, y: number): void {
    const word = this.words[this.find(x, y)];
    if (word?.func != null) s.selectFunc(word.func);
    else if (word?.file != null) s.select({ file: word.file, func: null });
    else if (word) s.selectWord(word.text);
    else {
      const title = this.titles.find((t) => Math.abs(x - t.x) < t.w / 2 && Math.abs(y - t.y) < t.h / 2);
      if (title) s.focus.value = s.focus.value.has(title.group) ? new Set() : new Set([title.group]); else if (s.word.value || s.place.value) s.select(null);
    }
  }

  // -- drawing -------------------------------------------------------------

  redraw(): void { if (!this.asked) this.asked = requestAnimationFrame((now) => { this.asked = 0; this.draw(now); }); }

  private draw(now: number): void {
    const { pen, view, model } = this, { width, height, ratio } = view;
    if (!model || !width) return;
    if (this.goal) {
      const { from, to, start, ms } = this.goal, t = Math.min(1, (now - start) / ms), e = 1 - (1 - t) ** 3;
      const k = Math.exp(Math.log(from.k) + (Math.log(to.k) - Math.log(from.k)) * e), part = to.k === from.k ? e : (k - from.k) / (to.k - from.k);
      this.at = { k, x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
      if (t >= 1) { this.at = to; this.goal = null; } else this.redraw();
    }
    const { at, lit, cloud, type } = this, dark = s.dark.value, { page, ink, inks, strong } = this.tints ??= this.readTints(dark);
    const age = s.still.value ? 1e6 : now - this.born, ground = cloud && { w: cloud.cols * cloud.cell, h: cloud.lines * cloud.cell };
    if (cloud && !this.wash) { this.wash = this.paintWash(dark); type?.setGround(this.wash); }
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (type) {
      type.draw({ at, width, height, ratio, page, age, dim: lit ? 0.22 : 1, least: LEAST, most: MOST / ratio, clear: CLEAR, ground });
      pen.clearRect(0, 0, width, height);
    } else {
      pen.fillStyle = css(page); pen.fillRect(0, 0, width, height);
      pen.imageSmoothingEnabled = true; pen.imageSmoothingQuality = "high";
      if (ground) pen.drawImage(this.wash!, at.x, at.y, ground.w * at.k, ground.h * at.k);
    }
    if (lit) this.lines(lit);

    pen.textAlign = "center"; pen.textBaseline = "alphabetic";
    const taken: number[][] = [];
    let last = "", waiting = !!type && age < 960;
    let tint = "";
    const paint = (p: Placed, i: number, state: 0 | 1 | 2 | 3 | undefined) => {
      const px = p.font * at.k, x = at.x + p.x * at.k, y = at.y + p.y * at.k, word = this.words[p.word], over = p.word === this.hoverWord;
      const bright = state !== undefined || over, size = bright ? Math.max(px, 14) : px, grow = size / px;
      const wide = p.w * at.k * grow, tall = p.h * at.k * grow;
      if (size < LEAST || x + wide / 2 < 0 || x - wide / 2 > width || y + tall / 2 < 0 || y - tall / 2 > height) return;
      if (grow > 1 && !over) {
        // A word made bigger than its place has to find room among the others that were.
        const box = [x - wide / 2 - 4, y - tall / 2 - 3, x + wide / 2 + 4, y + tall / 2 + 3];
        if (taken.some((t) => t[0] < box[2] && t[2] > box[0] && t[1] < box[3] && t[3] > box[1])) return;
        taken.push(box);
      } else if (bright) taken.push([x - wide / 2, y - tall / 2, x + wide / 2, y + tall / 2]);
      const since = age - this.delay(i);
      if (since < 260) waiting = true;
      const alpha = Math.min(1, Math.max(0, since / 260)) * (bright ? 1 : Math.min(1, ((size - LEAST) / (CLEAR - LEAST)) * 0.5 + 0.5)) * (lit && !bright ? 0.22 : 1);
      if (alpha <= 0) return;
      // One font for every size, scaled: a font of its own for each word is slow to set up.
      const font = state === 3 || (!type && px > 24) ? BOLD : type ? MIDDLE : PLAIN, scale = (size / 48) * ratio;
      if (font !== last) pen.font = last = font;
      pen.globalAlpha = alpha;
      if (state === 3 || over || grow > 1) {
        pen.fillStyle = css(state === 3 ? ink : page);
        pen.beginPath(); pen.roundRect(x - wide / 2 - 4, y - tall / 2 - 3, wide + 8, tall + 6, Math.min(9, size * 0.3)); pen.fill();
        if (over && state !== 3) { pen.lineWidth = 1.5; pen.strokeStyle = css(ink); pen.stroke(); }
        tint = "";
      }
      const fill = state === 3 ? css(page) : bright ? strong[word.group] : inks[word.group];
      if (fill !== tint) pen.fillStyle = tint = fill;
      pen.setTransform(scale, 0, 0, scale, x * ratio, (y + p.base * at.k * grow) * ratio);
      pen.fillText(word.text, 0, 0);
      if (bright) pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    this.placed.forEach((p, i) => { if ((!type || p.font * at.k > MOST / ratio) && !lit?.has(p.word) && p.word !== this.hoverWord) paint(p, this.turn.get(i)!, undefined); });
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.names(css(page), css(ink), dark); last = tint = "";
    if (lit) for (const [w, state] of [...lit].sort((a, b) => b[1] - a[1])) { const i = this.where.get(w); if (i !== undefined && w !== this.hoverWord) paint(this.placed[i], 0, state); }
    const over = this.where.get(this.hoverWord);
    if (over !== undefined) paint(this.placed[over], 0, lit?.get(this.hoverWord));
    pen.globalAlpha = 1;
    if (waiting) this.redraw();
  }

  private readTints(dark: boolean) {
    const style = getComputedStyle(document.documentElement), get = (name: string) => parse(style.getPropertyValue(name));
    this.type?.setInks(this.slots.map((slot) => textColour(slot, dark)));
    return { page: get("--land"), ink: get("--text"), water: get("--water"), caller: get("--caller"),
      inks: this.slots.map((slot) => css(textColour(slot, dark))), strong: this.slots.map((slot) => css(textColour(slot, dark, true))) };
  }

  /** The names of the subsystems stay the same size, and stay in view while their words are. */
  private names(page: string, ink: string, dark: boolean): void {
    const { pen, at, view } = this, rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    this.titles = [];
    pen.font = `650 ${(this.view.width < 700 ? 13 : 15) * rem}px ${FONT}`; pen.textBaseline = "middle";
    for (const r of this.cloud?.regions ?? []) {
      if (!r.title) continue;
      const { lines } = r.title, w = Math.max(...lines.map((text) => pen.measureText(text).width)) + 32, h = (lines.length * 18 + 6) * rem;
      const x = at.x + r.title.x * at.k, y = Math.max(view.top + h / 2 + 6, at.y + r.title.y * at.k);
      if (y > at.y + r.y * at.k || x + w / 2 < view.left || x - w / 2 > view.width || y - h / 2 > view.height) continue;
      this.titles.push({ group: r.group, x, y, w, h });
      pen.globalAlpha = 0.86; pen.fillStyle = page; pen.beginPath(); pen.roundRect(x - w / 2, y - h / 2, w, h, 13 * rem); pen.fill(); pen.globalAlpha = 1;
      pen.fillStyle = css(groupColour(this.slots[r.group], 0.6, dark));
      pen.beginPath(); pen.roundRect(x - w / 2 + 9, y - 5 - (lines.length - 1) * 9 * rem, 10, 10, 2.5); pen.fill();
      pen.fillStyle = ink;
      lines.forEach((text, i) => pen.fillText(text, x + 8, y + 1 + (i - (lines.length - 1) / 2) * 18 * rem));
    }
    pen.textBaseline = "alphabetic";
  }

  /** The ground: a wash of each subsystem's colour, soft at the edges. */
  private paintWash(dark: boolean): HTMLCanvasElement {
    const { cols, lines, owner } = this.cloud!, flat = document.createElement("canvas"), soft = document.createElement("canvas");
    flat.width = soft.width = cols; flat.height = soft.height = lines;
    const pen = flat.getContext("2d")!, image = pen.createImageData(cols, lines), colours = this.slots.map((slot) => groupColour(slot, 0.5, dark));
    owner.forEach((g, i) => { if (g >= 0) image.data.set([...colours[g].map((v) => v * 255), dark ? 44 : 40], i * 4); });
    pen.putImageData(image, 0, 0);
    const out = soft.getContext("2d")!;
    out.filter = "blur(2.5px)"; out.drawImage(flat, 0, 0);
    return soft;
  }

  /** From the choice to what it calls, and to it from what calls it. */
  private lines(lit: Map<number, 0 | 1 | 2 | 3>): void {
    const { pen, at } = this, from = [...lit].find(([, state]) => state === 3)?.[0], hub = from === undefined ? undefined : this.placed[this.where.get(from)!];
    if (!hub || s.cloudOf.value === "words") return;
    const water = css(this.tints!.water), caller = css(this.tints!.caller);
    for (const [w, state] of lit) {
      const p = this.placed[this.where.get(w) ?? -1];
      if (!p || (state !== 1 && state !== 2)) continue;
      const [a, b] = state === 2 ? [hub, p] : [p, hub], ax = at.x + a.x * at.k, ay = at.y + a.y * at.k, bx = at.x + b.x * at.k, by = at.y + b.y * at.k;
      const bend = Math.min(120, Math.hypot(ax - bx, ay - by) * 0.35);
      pen.strokeStyle = state === 2 ? water : caller; pen.lineWidth = 2; pen.globalAlpha = 0.75; pen.lineCap = "round";
      pen.beginPath(); pen.moveTo(ax, ay); pen.bezierCurveTo(ax, ay + bend, bx, by - bend, bx, by); pen.stroke();
      pen.globalAlpha = 1; pen.fillStyle = pen.strokeStyle;
      pen.beginPath(); pen.moveTo(bx, by - 12); pen.lineTo(bx - 5, by - 21); pen.lineTo(bx + 5, by - 21); pen.fill();
    }
    pen.globalAlpha = 1;
  }

  /** For the tests: how many words have a place, and where one of them is on the screen. */
  look(text: string): { x: number; y: number; px: number } | null {
    const p = this.placed.find((q) => this.words[q.word].text === text);
    return p ? { x: this.at.x + p.x * this.at.k, y: this.at.y + p.y * this.at.k, px: p.font * this.at.k } : null;
  }
  get count(): number { return this.placed.length; }
}
