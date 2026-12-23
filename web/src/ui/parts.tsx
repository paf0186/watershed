import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState, useLayoutEffect } from "preact/hooks";
import * as s from "../state.ts";
import { Kind, CLEANUP, COND, ERROR, LOOP } from "../data/types.ts";
import type { Site } from "../data/model.ts";
import { colourOf } from "./groups.ts";

const PATHS: Record<string, string> = {
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.5 15.5 21 21",
  close: "M5 5l14 14M19 5 5 19", back: "M15 5l-7 7 7 7", next: "M9 5l7 7-7 7",
  home: "M4 11 12 4l8 7M6 10v9h12v-9", plus: "M12 5v14M5 12h14", minus: "M5 12h14",
  left: "M7 7H4V4M4 7a9 9 0 1 1-1 7", right: "M17 7h3V4M20 7a9 9 0 1 0 1 7",
  out: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6", play: "M7 4l13 8-13 8z", pause: "M7 4v16M17 4v16",
  display: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5", help: "M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 17.5v.5",
  stack: "M12 4 3 9l9 5 9-5zM3 14l9 5 9-5", copy: "M9 9h11v11H9zM5 15H4V4h11v1",
};
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return <svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill={name === "play" ? "currentColor" : "none"}
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}

export function Swatch({ group }: { group: number }) {
  return <span class="swatch" style={{ background: colourOf(group) }} aria-hidden="true" />;
}

export const count = (n: number) => n.toLocaleString("en-US");
/** "1 file", "2 files". */
export const many = (n: number, one: string, more = `${one}s`) => `${count(n)} ${n === 1 ? one : more}`;

/** A list that starts short. */
export function Short<T>({ items, first = 8, each, noun }: { items: T[]; first?: number; each: (item: T) => ComponentChildren; noun: string }) {
  const [most, setMost] = useState(first);
  useEffect(() => setMost(first), [items.length, first]);
  return <>
    <ul class="list">{items.slice(0, most).map(each)}</ul>
    {items.length > most && <button class="more" onClick={() => setMost(most < 60 ? 60 : most + 200)}>
      Show {items.length > 60 && most < 60 ? "60" : items.length > most + 200 ? "200 more" : `all ${count(items.length)}`}{items.length > most + 200 ? ` of ${count(items.length)}` : ""} {noun}</button>}
  </>;
}

export function FuncRow({ f, note, tags, path = true }: { f: number; note?: ComponentChildren; tags?: ComponentChildren; path?: boolean }) {
  const m = s.model.value!, file = m.fileOf(f);
  return <li><button class="row" onClick={() => s.selectFunc(f)} onMouseEnter={() => { s.hover.value = { file, func: f }; }}
    onMouseLeave={() => { s.hover.value = null; }}>
    <Swatch group={m.groupOf(file)} /><span class="row-main"><code>{m.funcName(f)}</code>{tags}</span>
    <span class="row-note">{note ?? (path ? m.names[file] : "")}</span></button></li>;
}

export function FileRow({ f, note }: { f: number; note?: ComponentChildren }) {
  const m = s.model.value!;
  return <li><button class="row" title={m.files.path[f]} onClick={() => s.select({ file: f, func: null })}
    onMouseEnter={() => { s.hover.value = { file: f, func: null }; }} onMouseLeave={() => { s.hover.value = null; }}>
    <Swatch group={m.groupOf(f)} /><span class="row-main"><code>{m.names[f]}</code></span><span class="row-note">{note}</span></button></li>;
}

export function Section({ title, note, open = true, children }: { title: string; note?: ComponentChildren; open?: boolean; children: ComponentChildren }) {
  return <details class="section" open={open}><summary><h3>{title}</h3>{note !== undefined && <span class="note">{note}</span>}</summary>
    <div class="section-body">{children}</div></details>;
}

/** What is worth knowing about a call, in words. */
export function Tags({ site, plain }: { /** The condition itself is shown next to it. */ plain?: boolean; site: Pick<Site, "kind" | "flags"> & { targets?: number[]; table?: string } }) {
  const { kind, flags } = site, tags: [string, string, string][] = [];
  if (kind === Kind.Message) tags.push(["rpc", s.model.value!.core.project.message || "message", "Sent to another machine"]);
  if (kind === Kind.Indirect) tags.push(["table", site.targets && site.targets.length > 1 ? `one of ${site.targets.length}` : "by pointer",
    `Through a function pointer${site.table ? ` in ${site.table}` : ""}, so which function runs is decided at run time`]);
  if (kind === Kind.Inferred) tags.push(["guess", "likely", "Matched by name. The code does not say for certain"]);
  if (kind === Kind.Reference) tags.push(["ref", "passed on", "Handed to something else to call later"]);
  if (flags & LOOP && !plain) tags.push(["loop", "loop", "Inside a loop"]);
  if (flags & ERROR) tags.push(["error", "on error", "Only when something went wrong"]);
  else if (flags & CLEANUP) tags.push(["clean", "cleanup", "On the way out"]);
  else if (flags & COND && !plain) tags.push(["if", "if", "Only under a condition"]);
  return <>{tags.map(([kindOf, text, title]) => <span key={text} class={`tag tag-${kindOf}`} title={title}>{text}</span>)}</>;
}

export function Choose<T extends string>({ label, value, options, onPick }:
  { label: string; value: T; options: readonly (readonly [T, string])[]; onPick: (v: T) => void }) {
  const id = useId();
  return <div class="field"><label for={id}>{label}</label>
    <select id={id} value={value} onChange={(e) => onPick(e.currentTarget.value as T)}>
      {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></div>;
}

export function Check({ label, note, checked, onChange }: { label: ComponentChildren; note?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return <label class="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />
    <span>{label}</span>{note && <span class="note">{note}</span>}</label>;
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    // The dialog is gone before the browser can give the focus back, so that is done here.
    const d = ref.current!, before = document.activeElement as HTMLElement | null;
    d.showModal();
    return () => { d.close(); if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  const out = (e: MouseEvent) => { if (e.target === ref.current) onClose(); };
  return <dialog ref={ref} class={wide ? "dialog wide" : "dialog"} aria-label={title} onClose={onClose} onCancel={onClose} onMouseDown={out}>
    <div class="dialog-body"><header><h2>{title}</h2><button class="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>
      {children}</div></dialog>;
}

/** A share of a whole, as a bar and in words beside it. */
export function Bar({ share, colour }: { share: number; colour?: string }) {
  return <span class="bar" aria-hidden="true"><span style={{ width: `${Math.max(1.5, share * 100)}%`, background: colour ?? "var(--water)" }} /></span>;
}
