import { batch, useComputed } from "@preact/signals";
import { useLayoutEffect, useState } from "preact/hooks";
import { is3D, key } from "../scene/picture.ts";
import * as s from "../state.ts";
import { Check, Choose, count, Icon, Swatch } from "./parts.tsx";

const COLOURS: [s.Colour, string][] = [["subsystem", "Subsystem"], ["level", "Call level"], ["language", "Language"],
  ["complexity", "Complexity"], ["changed", "When its lines changed"], ["changes", "How often it changes"], ["people", "Who works on it"]];
const HEIGHTS: [s.Height, string][] = [["level", "Call level"], ["lines", "Lines"], ["complexity", "Complexity"], ["changes", "How often it changes"]];
const FLOWS: [s.FlowMode, string][] = [["groups", "Between subsystems"], ["all", "All of them"], ["none", "Only of what I pick"]];

/** The card at the left: what colour, height and the lines mean, and what to leave out. */
export function Controls({ onResize }: { onResize: () => void }) {
  const [open, setOpen] = useState(innerWidth > 760);
  const m = s.model.value, view = s.view.value;
  const there = !!m && is3D(view);
  useLayoutEffect(onResize, [there, open]);
  if (!there) return null;
  return <aside class={`card controls${open ? "" : " shut"}`} aria-label="What the picture shows">
    <button class="controls-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the key" : "Key and filters"}</button>
    {open && <>
      <Choose label="Colour shows" value={s.colour.value} options={COLOURS} onPick={(v) => batch(() => { s.colour.value = v; if (v !== "people") s.person.value = null; })} />
      <Legend />
      {view === "map" && <Choose label="Height shows" value={s.height.value} options={HEIGHTS} onPick={(v) => { s.height.value = v; }} />}
      {view === "clusters" && <Choose label="Near each other are files that" value={s.clusterBy.value}
        options={[["calls", "call each other"], ["changes", "change together"]]} onPick={(v) => { s.clusterBy.value = v; }} />}
      <Choose label="Calls to draw" value={s.flows.value} options={FLOWS} onPick={(v) => { s.flows.value = v; }} />
      {view === "map" && <Slide label="Relief" low="flat" high="full" value={s.relief.value} onInput={(v) => { s.relief.value = v; }} />}
      {view !== "clusters" && <Slide label="Cover the lower levels" low="none" high="all" value={s.tide.value} onInput={(v) => { s.tide.value = v; }} note={covered()} />}
      <Filters />
    </>}
  </aside>;
}

export function Filters() {
  const kinds = s.model.value!.files.kind;
  return <div class="checks">
    <Check label="Tests" note={count(kinds.filter((k) => k === 1).length)} checked={s.showTests.value} onChange={(v) => { s.showTests.value = v; }} />
    <Check label="Docs, build files and data" note={count(kinds.filter((k) => k > 1).length)} checked={s.showOther.value} onChange={(v) => { s.showOther.value = v; }} />
  </div>;
}

function covered(): string {
  const m = s.model.value!, tide = s.tide.value;
  if (!tide) return "";
  let above = 0, all = 0;
  s.shown.value.forEach((on, f) => { if (on) { all++; if (m.files.relief[f] >= tide) above++; } });
  return `${count(above)} of ${count(all)} files stand above it`;
}

function Slide({ label, low, high, value, onInput, note }: { label: string; low: string; high: string; value: number; onInput: (v: number) => void; note?: string }) {
  return <div class="field slide"><label>{label}
    <input type="range" min="0" max="1" step="0.02" value={value} onInput={(e) => onInput(+e.currentTarget.value)} /></label>
    <div class="ends"><span>{low}</span><span>{high}</span></div>{note && <p class="note" aria-live="polite">{note}</p>}</div>;
}

function Legend() {
  const { items, ramp, title } = key.value, focus = s.focus.value;
  const loading = ["changed", "changes", "people"].includes(s.colour.value) && !s.historyReady.value;
  if (loading) return <p class="quiet">Loading the history…</p>;
  return <div class="legend">
    {s.person.value !== null && <p class="legend-title">{title}</p>}
    {ramp && <div class="ramp"><span>{ramp.from}</span><span class="ramp-bar" style={{ background: `linear-gradient(90deg, ${ramp.colours.join(", ")})` }} /><span>{ramp.to}</span></div>}
    {s.person.value !== null && <button class="more" onClick={() => { s.person.value = null; }}>Show everyone again</button>}
    {items.some((item) => item.group !== undefined) ? <Groups /> : items.length > 0 && <ul>{items.map((item) => {
      if (item.person !== undefined) return <li key={item.label}><button class="key" onClick={() => { s.person.value = item.person!; }}>
        <span class="swatch" style={{ background: item.colour }} /><span>{item.label}</span></button></li>;
      return <li key={item.label} class="key"><span class="swatch" style={{ background: item.colour }} /><span>{item.label}</span></li>;
    })}</ul>}
    {focus.size > 0 && !items.some((item) => item.group !== undefined) && <ShowAll />}
  </div>;
}

const ShowAll = () => <button class="more" onClick={() => { s.focus.value = new Set(); }}>Show all subsystems</button>;

/** The subsystems with their colours. A click leaves only that one. */
export function Groups() {
  const m = s.model.value!, focus = s.focus.value;
  const files = useComputed(() => {
    const model = s.model.value!, sums = new Map<number, number>();
    s.shown.value.forEach((on, f) => { if (on) sums.set(model.groupOf(f), (sums.get(model.groupOf(f)) ?? 0) + 1); });
    return sums;
  });
  const toggle = (g: number, more: boolean) => {
    const next = new Set(more ? focus : []);
    if (focus.has(g)) next.delete(g); else next.add(g);
    if (!more && focus.size === 1 && focus.has(g)) next.clear();
    s.focus.value = next;
  };
  return <div class="legend"><ul>{m.core.subsystems.map((sub, g) => {
    const n = files.value.get(g) ?? 0;
    return n > 0 && <li key={g}><button class="key" aria-pressed={focus.has(g)} title={`${sub.about || sub.label}. Click to show only this; shift-click to add.`}
      onClick={(e) => toggle(g, e.shiftKey || e.metaKey)}><Swatch group={g} /><span>{sub.label}</span><span class="note">{count(n)}</span></button></li>;
  })}</ul>{focus.size > 0 && <ShowAll />}</div>;
}

/** Buttons for the camera, for those who do not drag. */
export function CameraButtons({ nudge, home }: { nudge: (turn: number, zoom: number) => void; home: () => void }) {
  return <div class="camera" role="group" aria-label="Camera">
    <button class="icon-button" title="Nearer (+)" aria-label="Nearer" onClick={() => nudge(0, 0.7)}><Icon name="plus" /></button>
    <button class="icon-button" title="Further (−)" aria-label="Further" onClick={() => nudge(0, 1.4)}><Icon name="minus" /></button>
    <button class="icon-button" title="Turn left (Q)" aria-label="Turn left" onClick={() => nudge(-0.4, 1)}><Icon name="left" /></button>
    <button class="icon-button" title="Turn right (E)" aria-label="Turn right" onClick={() => nudge(0.4, 1)}><Icon name="right" /></button>
    <button class="icon-button" title="Show everything (H)" aria-label="Show everything" onClick={home}><Icon name="home" /></button>
  </div>;
}
