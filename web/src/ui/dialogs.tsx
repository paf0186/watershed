import { batch } from "@preact/signals";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { search } from "../data/search.ts";
import { readTraces, type Trace } from "../data/stack.ts";
import { stackRoute } from "../address.ts";
import * as s from "../state.ts";
import { Dialog, many, Swatch } from "./parts.tsx";

const close = () => { s.dialog.value = ""; };

export function Dialogs() {
  const open = s.dialog.value;
  if (!s.model.value) return null;
  return open === "search" ? <Search /> : open === "stack" ? <Stack /> : open === "help" ? <Help /> : null;
}

function Search() {
  const m = s.model.value!, [text, setText] = useState(""), [pick, setAt] = useState(0), list = useRef<HTMLUListElement>(null);
  const hits = useMemo(() => search(m, text), [m, text]), at = Math.min(pick, Math.max(0, hits.length - 1));
  const go = (i: number) => { const hit = hits[i]; if (!hit) return; batch(() => { close(); s.route.value = null; s.reached.value = null; s.select({ file: hit.file, func: hit.func }); }); };
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: "nearest" }); }, [at]);
  return <Dialog title="Find a file or function" onClose={close}>
    <input type="search" autofocus list={undefined} value={text} placeholder="ll_file_write, or osc request, or suite_queue.py" aria-label="Name, or parts of a path and a name"
      role="combobox" aria-expanded={hits.length > 0} aria-controls="hits" aria-activedescendant={hits.length ? `hit${at}` : undefined}
      onInput={(e) => { setText(e.currentTarget.value); setAt(0); }}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") { setAt(Math.min(hits.length - 1, at + 1)); e.preventDefault(); }
        else if (e.key === "ArrowUp") { setAt(Math.max(0, at - 1)); e.preventDefault(); }
        else if (e.key === "Enter") { go(at); e.preventDefault(); }
      }} />
    <ul id="hits" class="list hits" role="listbox" aria-label="Found" ref={list}>{hits.map((h, i) =>
      <li key={`${h.file}:${h.func}`} id={`hit${i}`} role="option" aria-selected={i === at} class="row" onMouseMove={() => setAt(i)} onClick={() => go(i)}>
        <Swatch group={m.groupOf(h.file)} /><span class="row-main"><code>{h.func === null ? m.names[h.file] : `${m.funcName(h.func)}()`}</code></span>
        <span class="row-note">{h.func === null ? m.dirs[h.file] || "." : m.files.path[h.file]}</span></li>)}</ul>
    {text && !hits.length && <p class="quiet">Nothing has that name.</p>}
    {!text && <button class="more" onClick={() => { s.dialog.value = "stack"; }}>Or paste a stack trace</button>}
  </Dialog>;
}

const SAMPLES: Record<string, string> = {
  lustre: `Call Trace:
 osc_enter_cache+0x4a1/0x9c0 [osc]
 osc_queue_async_io+0x6b2/0x1a40 [osc]
 osc_page_cache_add+0x4e/0x130 [osc]
 osc_io_commit_async+0x1a4/0x490 [osc]
 cl_io_commit_async+0x65/0x140 [obdclass]
 lov_io_commit_async+0x2f5/0x4b0 [lov]
 cl_io_commit_async+0x65/0x140 [obdclass]
 vvp_io_write_commit+0x1a1/0x4a0 [lustre]
 vvp_io_write_start+0x3f0/0x9b0 [lustre]
 cl_io_start+0x6a/0x140 [obdclass]
 cl_io_loop+0x99/0x210 [obdclass]
 ll_file_io_generic+0x4c5/0xf40 [lustre]
 ll_file_write_iter+0x5a2/0x7f0 [lustre]
 vfs_write+0x2b6/0x3f0`,
};

function Stack() {
  const m = s.model.value!, [text, setText] = useState("");
  const traces = useMemo(() => (s.callsReady.value ? readTraces(m, text) : []), [m, text, s.callsReady.value]);
  const known = traces.reduce((n, t) => n + t.frames.filter((f) => f.func !== null).length, 0), all = traces.reduce((n, t) => n + t.frames.length, 0);
  const common = useMemo(() => shared(traces), [traces]);
  const show = (t: Trace) => {
    const found = [...t.frames].reverse().flatMap((f) => (f.func === null ? [] : [{ f: f.func, say: f.text }]));
    batch(() => { close(); s.startRoute(stackRoute(found, t.title));
      if (!["map", "layers", "trace"].includes(s.view.value)) s.view.value = "map"; });
  };
  const sample = SAMPLES[m.core.project.id];
  return <Dialog title="Read a stack trace" onClose={close} wide>
    <p>Paste a trace from the kernel log, crash, drgn, gdb or Python, or a plain list of function names. It is read here, in your browser, and sent nowhere. The page's address then names the functions in it, so that you can pass it on as a link.</p>
    <textarea autofocus rows={10} spellcheck={false} value={text} aria-label="Stack trace" onInput={(e) => setText(e.currentTarget.value)} placeholder={"Call Trace:\n ll_file_write_iter+0x5a2/0x7f0 [lustre]\n …"} />
    {!text && sample && <button class="button" onClick={() => setText(sample)}>Try an example</button>}
    {text && <p role="status"><strong>{all ? `${known} of ${many(all, "frame")} found in ${m.core.project.name}.` : "No frames recognised yet."}</strong>
      {traces.length > 1 && common.length > 0 && <> All {traces.length} traces share <code>{common.slice(0, 4).join(", ")}</code>{common.length > 4 ? ` and ${common.length - 4} more` : ""}.</>}</p>}
    {traces.map((t, i) => <div class="trace-found" key={i}><p>{t.title || (traces.length > 1 ? `Trace ${i + 1}` : "")}</p>
      <ol>{t.frames.map((f, k) => <li key={k} class={f.func === null ? "missing" : ""}>{f.func !== null && <Swatch group={m.groupOf(m.fileOf(f.func))} />}<code>{f.name}</code>
        <span class="note">{f.func === null ? "not in this project" : m.files.path[m.fileOf(f.func)]}{f.others ? `, or ${f.others} other${f.others > 1 ? "s" : ""} of the same name` : ""}</span></li>)}</ol>
      <button class="button strong" disabled={!t.frames.some((f) => f.func !== null)} onClick={() => show(t)}>Show it in the picture</button></div>)}
  </Dialog>;
}

function shared(traces: Trace[]): string[] {
  if (traces.length < 2) return [];
  return [...new Set(traces[0].frames.map((f) => f.name))].filter((n) => traces.every((t) => t.frames.some((f) => f.name === n)));
}

function Help() {
  const m = s.model.value!, { project } = m.core;
  return <Dialog title="About watershed" onClose={close} wide>
    <p>watershed shows how a codebase flows. It reads the source, finds every function and call, and works out which files mostly call and which are mostly called. Then it draws them so that calls run downhill.</p>
    <h3>Views</h3>
    <dl class="defs">
      <div><dt>Map</dt><dd>Where things are and how big they are. The best place to start.</dd></div>
      <div><dt>Layers</dt><dd>How control falls through the subsystems, and where it climbs back up.</dd></div>
      <div><dt>Clusters</dt><dd>Which files belong together, by calls or by history, whatever their directory.</dd></div>
      <div><dt>Words</dt><dd>A cloud of names for each subsystem. Come nearer and smaller words appear.</dd></div>
      <div><dt>Trace</dt><dd>One function after another, each call in the order it is written.</dd></div>
      <div><dt>Matrix</dt><dd>Counts of calls between subsystems or directories.</dd></div>
      <div><dt>Table</dt><dd>The same facts as text, to sort, filter and read with a screen reader.</dd></div>
    </dl>
    <h3>Up close</h3>
    <p>Come near a file on the map and its functions appear on its roof, each as large as its share of the lines. A dot marks a way in: a function that something outside the code calls, such as a command, a request or the kernel.</p>
    <h3>Keys</h3>
    <dl class="defs keys">
      <div><dt><kbd>/</kbd></dt><dd>Find a file or function</dd></div>
      <div><dt><kbd>1</kbd> to <kbd>7</kbd></dt><dd>Change the view</dd></div>
      <div><dt>Drag</dt><dd>Move the picture. With the right button, or <kbd>ctrl</kbd>, turn it</dd></div>
      <div><dt><kbd>Q</kbd> <kbd>E</kbd></dt><dd>Turn. <kbd>+</kbd> <kbd>−</kbd> come nearer or go further, arrows move, <kbd>H</kbd> shows everything</dd></div>
      <div><dt><kbd>[</kbd> <kbd>]</kbd></dt><dd>Stop before and stop after, on a tour or trace</dd></div>
      <div><dt><kbd>Esc</kbd></dt><dd>Let go of what is picked</dd></div>
    </dl>
    <h3>How far to trust it</h3>
    <p>The calls come from reading the source, not from running it. A call through a table of functions shows every function that could answer, and a call matched only by its name says <span class="tag tag-guess">likely</span>. Code built by macros or chosen at run time can be missed. For {project.name}, {Math.round(project.fit * 100)}% of the calls between files go down in the picture; the rest go sideways or up.</p>
    <p class="quiet">{project.name} was read at {project.web ? <a href={project.web.replace(/\/blob\/.*/, `/commit/${project.commit}`)} target="_blank" rel="noreferrer">commit {project.commit.slice(0, 10)}</a> : <>commit {project.commit.slice(0, 10)}</>}. The code of this page is at <a href="https://github.com/paf0186/watershed" target="_blank" rel="noreferrer">github.com/paf0186/watershed</a>, where you can also see how to add a project.</p>
  </Dialog>;
}
