import { useEffect, useRef, useState } from "preact/hooks";
import * as s from "../state.ts";
import { Choose, Icon } from "./parts.tsx";

const NAMES: Record<s.View, [string, string]> = {
  map: ["Map", "Every file as a block: area for lines, height for call level"],
  layers: ["Layers", "A column for each subsystem, a shelf for each call level"],
  clusters: ["Clusters", "Files that belong together, near each other"],
  words: ["Words", "Clouds of names: what each subsystem talks about"],
  trace: ["Trace", "Follow the calls from one function to the next"],
  matrix: ["Matrix", "Which subsystem calls which"],
  table: ["Table", "All files and functions, to sort and filter"],
};

export function Header() {
  const projects = s.index.value?.projects ?? [];
  return <header class="top">
    <a class="brand" href="#/" onClick={(e) => { e.preventDefault(); s.dialog.value = "help"; }} aria-label="watershed: about this page">
      <img src="./icon.svg" alt="" width="28" height="28" /><span>watershed</span></a>
    <nav aria-label="Project" class="projects">{projects.map((p) =>
      <button key={p.id} aria-current={p.id === s.projectId.value ? "page" : undefined} title={p.description}
        onClick={() => { s.view.value = s.view.value; void s.openProject(p.id); }}>{p.name}</button>)}</nav>
    <nav aria-label="View" class="views">{s.VIEWS.map((v) =>
      <button key={v} title={NAMES[v][1]} aria-current={v === s.view.value ? "page" : undefined}
        onClick={() => { s.view.value = v; const f = s.place.value?.func; if (v === "trace" && f != null) s.openTrace(f); }}>{NAMES[v][0]}</button>)}</nav>
    <div class="top-end">
      <button class="find" aria-label="Find a file or function" onClick={() => { s.dialog.value = "search"; }}><Icon name="search" size={18} /><span>Find a file or function</span><kbd>/</kbd></button>
      <button class="icon-button wide-only" title="Read a stack trace" aria-label="Read a stack trace" onClick={() => { s.dialog.value = "stack"; }}><Icon name="stack" /></button>
      <Display />
      <button class="icon-button" title="Help" aria-label="Help" onClick={() => { s.dialog.value = "help"; }}><Icon name="help" /></button>
    </div>
  </header>;
}

function Display() {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); box.current?.querySelector("button")?.focus(); } };
    addEventListener("pointerdown", away); addEventListener("keydown", key);
    return () => { removeEventListener("pointerdown", away); removeEventListener("keydown", key); };
  }, [open]);
  return <div class="menu" ref={box}>
    <button class="icon-button" title="Display" aria-label="Display" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="display" /></button>
    {open && <div class="menu-body" role="group" aria-label="Display">
      <Choose label="Theme" value={s.theme.value} onPick={(v) => { s.theme.value = v; }}
        options={[["auto", "Same as the system"], ["light", "Light"], ["dark", "Dark"], ["contrast", "High contrast"]]} />
      <Choose label="Text size" value={s.textSize.value} onPick={(v) => { s.textSize.value = v; dispatchEvent(new Event("resize")); }}
        options={[["m", "Standard"], ["l", "Large"], ["xl", "Largest"]]} />
      <Choose label="Movement" value={s.motion.value} onPick={(v) => { s.motion.value = v; }}
        options={[["auto", "Same as the system"], ["on", "On"], ["off", "Off"]]} />
    </div>}
  </div>;
}
