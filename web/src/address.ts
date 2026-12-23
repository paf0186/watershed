import { batch, effect, untracked, type ReadonlySignal } from "@preact/signals";
import type { Model } from "./data/model.ts";
import { path } from "./data/routes.ts";
import * as s from "./state.ts";
import { many } from "./text.ts";

/** The address holds what is on the screen, so that a link or the back button brings it back. */
export function write(): string {
  const m = s.model.value;
  if (!m) return "";
  const q = new URLSearchParams(), p = s.place.value, r = s.route.value;
  if (p) q.set("at", m.key(p.file, p.func));
  if (s.colour.value !== "subsystem") q.set("colour", s.colour.value);
  if (s.height.value !== "level") q.set("height", s.height.value);
  if (s.relief.value !== 1) q.set("relief", String(s.relief.value));
  if (s.showTests.value) q.set("tests", "1");
  if (s.showOther.value) q.set("other", "1");
  if (s.flows.value !== "groups") q.set("calls", s.flows.value);
  if (s.view.value === "clusters" && s.clusterBy.value !== "calls") q.set("near", s.clusterBy.value);
  if (s.view.value === "words") {
    if (s.cloudOf.value !== "words") { q.set("words", s.cloudOf.value); if (s.cloudBy.value !== "callers") q.set("size", s.cloudBy.value); }
    if (s.word.value) q.set("word", s.word.value);
  }
  if (s.tide.value) q.set("cover", String(s.tide.value));
  if (s.focus.value.size) q.set("only", [...s.focus.value].map((g) => m.core.subsystems[g].id).join("."));
  if (r?.kind === "tour") q.set("tour", `${tourId(r.title)}.${r.at + 1}`);
  if (r?.kind === "path") q.set("path", keys(m, [r.stops[0].f, r.stops[r.stops.length - 1].f]));
  if (r?.kind === "stack") q.set("stack", keys(m, r.stops.map((x) => x.f)));
  const plain = r ? r.stops.map((x) => x.f) : p?.func != null ? [p.func] : [];
  if (s.view.value === "trace" && s.chain.value.length && s.chain.value.join() !== plain.join()) q.set("trace", keys(m, s.chain.value));
  const reach = s.reached.value;
  if (reach) q.set(reach.up ? "reaches" : "reach", String(reach.steps));
  if (s.person.value !== null && m.history) q.set("who", m.history.people[s.person.value].name);
  if (s.period.value) q.set("months", s.period.value.join("-"));
  const text = q.toString().replaceAll("%2F", "/").replaceAll("%3A", ":").replaceAll("%7E", "~");
  return `#/${s.projectId.value}/${s.view.value}${text ? `?${text}` : ""}`;
}

const tourId = (title: string) => s.model.value!.core.tours.find((t) => t.title === title)?.id ?? "";

/** Functions in a row, `path::name..path::name`. */
const keys = (m: Model, funcs: number[]) => funcs.map((f) => m.key(m.fileOf(f), f)).join("..");

/** The functions again, or none when one of them is gone. */
function unkeys(m: Model, text: string | null): number[] {
  const found = (text ?? "").split("..").map((k) => m.find(k)?.func ?? -1);
  return found.includes(-1) ? [] : found;
}

function one<T extends string>(value: string | null, of: readonly T[], or: T): T {
  return of.includes(value as T) ? (value as T) : or;
}

export async function read(hash: string): Promise<void> {
  const [, id = "", name = "", query = ""] = /^#\/([^/?]*)\/?([^?]*)\??(.*)$/.exec(hash) ?? [];
  const q = new URLSearchParams(query), known = s.index.value!.projects;
  const project = known.find((p) => p.id === id)?.id ?? known[0].id;
  const apply = () => batch(() => {
    const m = s.model.value!;
    s.view.value = one(name, s.VIEWS, "map");
    s.colour.value = one(q.get("colour"), s.COLOURS, "subsystem");
    s.height.value = one(q.get("height"), s.HEIGHTS, "level");
    s.relief.value = clamp(q.get("relief"), 1);
    s.tide.value = clamp(q.get("cover"), 0);
    s.showTests.value = q.has("tests"); s.showOther.value = q.has("other");
    s.flows.value = one(q.get("calls"), s.FLOWS, "groups");
    s.clusterBy.value = q.get("near") === "changes" ? "changes" : "calls";
    s.cloudOf.value = one(q.get("words"), s.CLOUDS, "words");
    s.cloudBy.value = one(q.get("size"), s.SIZES, "callers");
    s.word.value = q.get("word");
    const only = (q.get("only") ?? "").split(".");
    s.focus.value = new Set(m.core.subsystems.flatMap((g, i) => (only.includes(g.id) ? [i] : [])));
    const [tour, step] = (q.get("tour") ?? "").split(".");
    const found = m.core.tours.find((t) => t.id === tour);
    const stack = unkeys(m, q.get("stack"));
    s.route.value = stack.length ? stackRoute(stack.map((f) => ({ f, say: "" }))) : found ? { ...tourRoute(found), at: Math.min(found.steps.length, Math.max(1, +step || 1)) - 1 } : null;
    const at = q.get("at");
    s.place.value = at ? m.find(at) : null;
    const trace = unkeys(m, q.get("trace"));
    if (s.route.value) follows(m, s.route.value);
    else if (s.view.value === "trace" || !s.chain.value.includes(s.place.value?.func ?? -1))
      s.chain.value = s.place.value?.func != null ? [s.place.value.func] : [];
    if (trace.length) s.chain.value = trace;
    const up = q.has("reaches"), steps = +(q.get(up ? "reaches" : "reach") ?? 0);
    s.reached.value = steps > 0 && s.place.value?.func != null ? { from: s.place.value.func, up, steps } : null;
    for (const stop of waits.splice(0)) stop();
    const [from, to] = unkeys(m, q.get("path")), was = s.place.value;
    if (to !== undefined) when(s.callsReady, () => {
      const stops = s.place.value === was ? path(m, from, to) : [];
      if (!stops.length) return;
      follows(m, (s.route.value = pathRoute(m, stops)));
      if (trace.length) s.chain.value = trace;
    });
    const who = q.get("who"), months = q.get("months");
    s.person.value = s.period.value = null;
    if (who || months) when(s.historyReady, () => {
      const h = m.history!, i = h.people.findIndex((p) => p.name === who);
      const [a, b] = (months ?? "").split("-").map(Number), last = h.months - 1;
      s.person.value = i < 0 ? null : i;
      s.period.value = a >= 0 && a <= b && a <= last ? [a, Math.min(b, last)] : null;
    });
  });
  if (s.projectId.value === project && s.model.value) { s.stay(); apply(); }
  else await s.openProject(project, apply);
}

/** Put a route at the function that is picked, or pick the one that the route is at. */
function follows(m: Model, r: s.Route): void {
  const at = r.stops.findIndex((x) => x.f === s.place.value?.func), { f } = r.stops[r.at];
  if (r.kind !== "tour" && at >= 0) s.route.value = { ...r, at };
  s.place.value ??= { file: m.fileOf(f), func: f };
  s.chain.value = r.stops.map((x) => x.f);
}

/** What an address asks for and cannot have yet, because the calls or the history are on their way. */
const waits: (() => void)[] = [];
function when(ready: ReadonlySignal<boolean>, run: () => void): void {
  let done = false, stop = () => {};
  stop = effect(() => {
    if (done || !ready.value) return;
    done = true;
    untracked(() => batch(run));
    stop();
  });
  if (done) stop(); else waits.push(stop);
}

function clamp(value: string | null, or: number): number {
  const n = value === null ? NaN : Number(value);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : or;
}

export function tourRoute(t: { title: string; about: string; steps: { f: number; say: string; via?: number[]; jump?: boolean }[] }): s.Route {
  return { kind: "tour", title: t.title, about: t.about, at: 0,
    stops: t.steps.map((x) => ({ f: x.f, say: x.say, jump: !!x.jump, via: x.via ?? [] })) };
}

export function pathRoute(m: Model, found: number[], turned = false): s.Route {
  return { kind: "path", title: `From ${m.funcName(found[0])} to ${m.funcName(found[found.length - 1])}`,
    about: `The shortest way calls get there${turned ? ", which is the other way round" : ""}: ${many(found.length - 1, "call")}.`,
    at: 0, stops: found.map((f) => ({ f, say: "", jump: false, via: [] })) };
}

/** The frames of a stack trace, the outermost call first. */
export function stackRoute(frames: { f: number; say: string }[], title = ""): s.Route {
  return { kind: "stack", title: title || "Stack trace", at: frames.length - 1,
    about: "The outermost call first. The last stop is where it was.",
    stops: frames.map((x) => ({ ...x, jump: false, via: [] })) };
}

/** Keep the address up to date. A new view or selection is a new step for the back button. */
export function follow(): void {
  let before = "";
  const major = (hash: string) => /^#\/[^?]*/.exec(hash)?.[0] + (/[?&](?:at|word)=([^&]*)/.exec(hash)?.[1] ?? "");
  effect(() => {
    const hash = write();
    if (!hash || hash === before) return;
    if (!before || major(hash) === major(before)) history.replaceState(null, "", hash);
    else history.pushState(null, "", hash);
    before = hash;
  });
  addEventListener("popstate", () => { before = location.hash; void read(location.hash); });
}
