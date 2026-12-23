import { batch, effect, untracked } from "@preact/signals";
import * as s from "./state.ts";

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
  const reach = s.reached.value;
  if (reach) q.set(reach.up ? "reaches" : "reach", String(reach.steps));
  if (s.person.value !== null && m.history) q.set("who", m.history.people[s.person.value].name);
  if (s.period.value) q.set("months", s.period.value.join("-"));
  const text = q.toString().replaceAll("%2F", "/").replaceAll("%3A", ":");
  return `#/${s.projectId.value}/${s.view.value}${text ? `?${text}` : ""}`;
}

const tourId = (title: string) => s.model.value!.core.tours.find((t) => t.title === title)?.id ?? "";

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
    s.route.value = found ? { ...tourRoute(found), at: Math.min(found.steps.length, Math.max(1, +step || 1)) - 1 } : null;
    const at = q.get("at");
    s.place.value = at ? m.find(at) : null;
    if (s.route.value) {
      s.place.value ??= { file: m.fileOf(s.route.value.stops[s.route.value.at].f), func: s.route.value.stops[s.route.value.at].f };
      s.chain.value = s.route.value.stops.map((x) => x.f);
    } else if (s.place.value?.func != null && !s.chain.value.includes(s.place.value.func)) s.chain.value = [s.place.value.func];
    const up = q.has("reaches"), steps = +(q.get(up ? "reaches" : "reach") ?? 0);
    s.reached.value = steps > 0 && s.place.value?.func != null ? { from: s.place.value.func, up, steps } : null;
    late(q.get("who"), q.get("months"));
  });
  if (s.projectId.value === project && s.model.value) apply();
  else await s.openProject(project, apply);
}

/** A person and a period can only be set once the history is there. */
let stop = () => {};
function late(who: string | null, months: string | null): void {
  stop();
  if (!who && !months) { s.person.value = null; s.period.value = null; return; }
  stop = effect(() => {
    if (!s.historyReady.value) return;
    untracked(() => {
      const h = s.model.value!.history!, i = h.people.findIndex((p) => p.name === who);
      const [a, b] = (months ?? "").split("-").map(Number);
      batch(() => {
        s.person.value = i < 0 ? null : i;
        s.period.value = a >= 0 && b >= a ? [a, Math.min(b, h.months)] : null;
      });
    });
  });
}

function clamp(value: string | null, or: number): number {
  const n = value === null ? NaN : Number(value);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : or;
}

export function tourRoute(t: { title: string; about: string; steps: { f: number; say: string; via?: number[]; jump?: boolean }[] }): s.Route {
  return { kind: "tour", title: t.title, about: t.about, at: 0,
    stops: t.steps.map((x) => ({ f: x.f, say: x.say, jump: !!x.jump, via: x.via ?? [] })) };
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
