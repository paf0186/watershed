import { batch, computed, effect, signal } from "@preact/signals";
import { Model } from "./data/model.ts";
import { reach, type Reach } from "./data/routes.ts";
import { CLOUDS, SIZES, type CloudBy, type CloudOf } from "./data/words.ts";
import { placed } from "./scene/layouts.ts";
import type { Calls, Core, History, IndexFile } from "./data/types.ts";

export const VIEWS = ["map", "layers", "clusters", "words", "trace", "matrix", "table"] as const;
export type View = (typeof VIEWS)[number];
export const COLOURS = ["subsystem", "level", "language", "complexity", "changed", "changes", "people"] as const;
export type Colour = (typeof COLOURS)[number];
export const HEIGHTS = ["level", "lines", "complexity", "changes"] as const;
export type Height = (typeof HEIGHTS)[number];
export const FLOWS = ["groups", "all", "none"] as const;
export type FlowMode = (typeof FLOWS)[number];

export interface Place { file: number; func: number | null }

/** An ordered set of functions that the views show as one line: a tour, a stack trace, a path. */
export interface Route {
  kind: "tour" | "stack" | "path";
  title: string;
  about: string;
  stops: { f: number; say: string; jump: boolean; via: number[] }[];
  at: number;
}

export const index = signal<IndexFile | null>(null);
export const projectId = signal("");
export const model = signal<Model | null>(null);
/** Counts up as calls.json and history.json arrive. */
export const callsReady = signal(false);
export const historyReady = signal(false);
export const failure = signal("");
/** This browser cannot draw in 3D. */
export const flat = signal(false);

export const view = signal<View>("map");
export const place = signal<Place | null>(null);
export const hover = signal<Place | null>(null);
export const colour = signal<Colour>("subsystem");
export const height = signal<Height>("level");
export const relief = signal(1);
export const showTests = signal(false);
export const showOther = signal(false);
/** Subsystems picked in the key; none means all. */
export const focus = signal<ReadonlySet<number>>(new Set());
export const flows = signal<FlowMode>("groups");
export const clusterBy = signal<"calls" | "changes">("calls");
/** The Words view: what its words are, what makes one big, and the word that is picked. */
export const cloudOf = signal<CloudOf>("words");
export const cloudBy = signal<CloudBy>("callers");
export const word = signal<string | null>(null);
export { CLOUDS, SIZES };
export const tide = signal(0);
export const route = signal<Route | null>(null);
export const reached = signal<{ from: number; up: boolean; steps: number } | null>(null);
export const person = signal<number | null>(null);
export const period = signal<[number, number] | null>(null);
/** The functions opened one after another in the Trace view. */
export const chain = signal<number[]>([]);
export const dialog = signal<"" | "search" | "stack" | "help">("");
export const pathFrom = signal<number | null>(null);

export type Theme = "auto" | "light" | "dark" | "contrast";
const saved = (key: string) => { try { return localStorage.getItem(`watershed-${key}`); } catch { return null; } };
export const theme = signal<Theme>((saved("theme") as Theme) ?? "auto");
export const textSize = signal(saved("text") ?? "m");
export const motion = signal(saved("motion") ?? "auto");
const systemDark = signal(matchMedia("(prefers-color-scheme: dark)").matches);
const systemStill = signal(matchMedia("(prefers-reduced-motion: reduce)").matches);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => { systemDark.value = e.matches; });
matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", (e) => { systemStill.value = e.matches; });
export const dark = computed(() => theme.value === "contrast" || theme.value === "dark"
  || (theme.value === "auto" && systemDark.value));
export const still = computed(() => motion.value === "off" || (motion.value === "auto" && systemStill.value));

effect(() => {
  const root = document.documentElement;
  root.dataset.theme = theme.value === "contrast" ? "contrast" : dark.value ? "dark" : "light";
  root.dataset.text = textSize.value;
  root.dataset.still = String(still.value);
  try {
    localStorage.setItem("watershed-theme", theme.value);
    localStorage.setItem("watershed-text", textSize.value);
    localStorage.setItem("watershed-motion", motion.value);
  } catch { /* private windows may refuse */ }
});

/** What a function reaches, worked out when it is asked for. */
export const reachNow = computed<Reach | null>(() => {
  const r = reached.value, m = model.value;
  return r && m && callsReady.value ? reach(m, [r.from], { up: r.up, limit: r.steps }) : null;
});

/** Files to draw. */
export const shown = computed<Uint8Array>(() => {
  const m = model.value;
  if (!m) return new Uint8Array(0);
  const { kind } = m.files, stops = new Set((route.value?.stops ?? []).map((s) => m.fileOf(s.f)));
  return Uint8Array.from(kind, (k, f) =>
    +(k === 0 || (k === 1 ? showTests.value : showOther.value) || f === place.value?.file || stops.has(f)));
});

/** Nothing ties the files together, so the clusters have nothing to show. */
export const apart = computed(() => !!model.value && !placed(model.value, shown.value, clusterBy.value).includes(1));

// -- choosing ---------------------------------------------------------------

export function select(next: Place | null): void {
  batch(() => {
    place.value = next; word.value = null;
    // What one function reaches says nothing about another.
    if (reached.value && reached.value.from !== next?.func) reached.value = null;
    if (next?.func !== null && next && view.value === "trace") openTrace(next.func);
  });
}
export const selectFunc = (f: number) => select({ file: model.value!.fileOf(f), func: f });

export function selectWord(next: string | null): void {
  batch(() => { place.value = null; route.value = null; reached.value = null; word.value = next; });
}

export function openTrace(f: number): void {
  if (!chain.value.includes(f)) chain.value = [f];
}

/** Every way to change the view goes through here, so that they all do the same. */
export function show(next: View): void {
  batch(() => {
    view.value = next;
    const f = place.value?.func;
    if (next === "trace" && f != null) openTrace(f);
  });
}

export function startRoute(next: Route | null): void {
  batch(() => {
    route.value = next; reached.value = null;
    if (next) { goStop(next.at); chain.value = next.stops.map((s) => s.f); }
  });
}
export function goStop(at: number): void {
  const r = route.value;
  if (!r || at < 0 || at >= r.stops.length) return;
  batch(() => { route.value = { ...r, at }; selectFunc(r.stops[at].f); });
}

// -- loading ----------------------------------------------------------------

const base = "data/";
async function get<T>(path: string): Promise<T> {
  const answer = await fetch(base + path);
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
  return answer.json() as Promise<T>;
}

export async function loadIndex(): Promise<void> { index.value = await get<IndexFile>("index.json"); }

let loading = "", failed = "";
let after: (() => void) | undefined;

/** Keep the project that is open, whatever is still on its way. */
export function stay(): void {
  after = undefined;
  if (failed === projectId.value) return;  // its message still holds
  loading = projectId.value; failed = failure.value = "";
}

/** `then` runs when the project is there, unless something else was asked for meanwhile. */
export async function openProject(id: string, then?: () => void): Promise<void> {
  after = then;
  if (loading === id) return;
  loading = id; failed = "";
  try {
    const core = await get<Core>(`${id}/core.json`);
    if (loading !== id) return;
    const next = new Model(core);
    batch(() => {
      callsReady.value = historyReady.value = false;
      place.value = hover.value = route.value = reached.value = person.value = period.value = pathFrom.value = word.value = null;
      chain.value = []; focus.value = new Set(); tide.value = 0; failure.value = "";
      projectId.value = id; model.value = next;
      after?.();
      after = undefined;
    });
    const [calls, history] = [get<Calls>(`${id}/calls.json`), get<History>(`${id}/history.json`)];
    history.catch(() => undefined);
    next.setCalls(await calls);
    if (model.value === next) callsReady.value = true;
    try {
      next.history = await history;
      if (model.value === next) historyReady.value = true;
    } catch { /* a project may have no history */ }
  } catch (error) {
    if (loading === id) { failure.value = `Could not load ${id}. ${(error as Error).message}`; loading = ""; failed = id; }
  }
}
