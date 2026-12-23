import { batch, useComputed } from "@preact/signals";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { pathRoute, tourRoute } from "../address.ts";
import type { Caller, Model, Site } from "../data/model.ts";
import { monthName, peopleOf, workOf } from "../data/past.ts";
import { path } from "../data/routes.ts";
import { fileLinks } from "../scene/picture.ts";
import { company, using } from "../data/words.ts";
import * as s from "../state.ts";
import { colourOf } from "./groups.ts";
import { Bar, Check, count, FileRow, FuncRow, Icon, many, Section, Short, Swatch, Tags } from "./parts.tsx";
import { Source } from "./source.tsx";

/** The panel at the right: the project, or what was picked. */
export function Panel() {
  const m = s.model.value, place = s.place.value;
  if (!m) return null;
  return <aside class="panel" aria-label="Details">
    {s.route.value && <RouteCard />}
    {s.pathFrom.value !== null && <PathCard />}
    {place ? (place.func !== null ? <FuncPanel key={`f${place.func}`} f={place.func} /> : <FilePanel key={`p${place.file}`} f={place.file} />)
      : s.word.value && s.view.value === "words" ? <WordPanel key={s.word.value} word={s.word.value} /> : s.route.value ? null : s.person.value !== null && s.historyReady.value ? <PersonPanel key={`w${s.person.value}`} who={s.person.value} /> : <ProjectPanel />}
  </aside>;
}

// -- the project -------------------------------------------------------------

function ProjectPanel() {
  const m = s.model.value!, { project, tours } = m.core;
  const code = useMemo(() => m.files.kind.reduce((sum, k, f) => sum + (k === 0 ? m.files.code[f] : 0), 0), [m]);
  const ways = useMemo(() => waysIn(m), [m]);
  const most = useComputed(() => s.callsReady.value ? busiest(s.model.value!) : []);
  return <>
    <h2>{project.name}</h2>
    {project.description && <p class="lead">{project.description}.</p>}
    <p class="quiet">{count(code)} lines of code in {many(m.files.kind.filter((k) => k === 0).length, "file")}, as of {day(project.date)}.</p>
    <Reading />
    {tours.length > 0 && <Section title="Start here" note={many(tours.length, "guided tour")}>
      <ul class="tours">{tours.map((t) => <li key={t.id}><button onClick={() => s.startRoute(tourRoute(t))}>
        <strong>{t.title}</strong><span>{t.about}</span><span class="note">{many(t.steps.length, "stop")}</span></button></li>)}</ul></Section>}
    <Section title="Ways in" note="where calls start">
      {ways.map(([kind, list]) => <details key={kind} class="group"><summary>{kind}<span class="note">{count(list.length)}</span></summary>
        <Short items={list} noun="functions" each={(f) => <FuncRow key={f} f={f} note={m.entry(f).replace(/^(RPC|command) /, "")} />} /></details>)}
    </Section>
    <Section title="Most called" note="by different functions">
      {most.value.length ? <Short items={most.value} first={6} noun="functions" each={([f, n]) => <FuncRow key={f} f={f} note={count(n)} />} /> : <p class="quiet">Loading the calls…</p>}
    </Section>
    <People inFile={() => true} title="People" />
  </>;
}

function Reading() {
  const view = s.view.value;
  if (view === "clusters") return <p class="reading">Each block is a file, larger for more lines. The nearer two files are, the more they {s.clusterBy.value === "calls" ? "call each other" : "change in the same commits"}.{s.colour.value === "subsystem" && " Colour still shows the subsystem, so a block of another colour in a cluster is worth a look."} Drag to turn.</p>;
  if (view === "words") return s.cloudOf.value === "words"
    ? <p class="reading">Each cloud is a subsystem, made of the words that its function names use more than the rest of the code does. So it says what that part is about. Words higher up come from code that mostly calls others. Click a word for its functions, and scroll to come nearer: more words appear.</p>
    : <p class="reading">Each cloud is a subsystem and each word is {s.cloudOf.value === "files" ? "a file" : "a function"}. What mostly calls others is near the top of its cloud, and what is mostly called is near the bottom. Click one to see <span class="down">what it calls</span> and what calls it, and scroll to come nearer: more words appear.</p>;
  if (view === "layers") return <p class="reading">Each column is a subsystem. A file stands high when it mostly calls others, and low when others mostly call it. So calls fall, and <span class="up">a dotted line that climbs</span> is a lower layer calling back up.</p>;
  if (view === "map" && s.height.value !== "level") return <p class="reading">Each block is a file. Its area is its lines, and its height is {TALL[s.height.value]}. The files that mostly call others are at the back and the ones that are mostly called in front, so <span class="down">calls come forward</span>, and <span class="up">a dotted line that climbs</span> is a lower layer calling back up.</p>;
  if (view === "map") return <p class="reading">Each block is a file. Its area is its lines, and its height is its call level: tall files mostly call others, low files are mostly called. So <span class="down">calls run downhill</span>, and <span class="up">a dotted line that climbs</span> is a lower layer calling back up.</p>;
  return null;
}

const TALL = { lines: "its lines too", complexity: "how many branches it has for its lines of code", changes: "how often it changed" };

// -- a word ------------------------------------------------------------------

function WordPanel({ word }: { word: string }) {
  const m = s.model.value!, shown = s.shown.value, ready = s.callsReady.value;
  const funcs = useMemo(() => using(m, word, shown), [word, shown, ready]), near = useMemo(() => company(m, word, shown), [word, shown]);
  const by = useMemo(() => {
    const sums = new Map<number, number>();
    for (const f of funcs) sums.set(m.groupOf(m.fileOf(f)), (sums.get(m.groupOf(m.fileOf(f))) ?? 0) + 1);
    return [...sums].sort((a, b) => b[1] - a[1]);
  }, [funcs]);
  return <>
    <p class="crumb">A word in function names<button class="icon-button small" aria-label="Close" title="Close (Esc)" onClick={() => s.selectWord(null)}><Icon name="close" size={18} /></button></p>
    <h2 class="name">{word}</h2>
    <p>In the names of {many(funcs.length, "function")}, in {many(new Set(funcs.map((f) => m.fileOf(f))).size, "file")}.</p>
    <Section title="Where" note={many(by.length, "subsystem")}>
      <ul class="list">{by.map(([g, n]) => <li key={g} class="row person"><Swatch group={g} /><span class="row-main">{m.core.subsystems[g].label}<Bar share={n / funcs.length} colour={colourOf(g)} /></span><span class="row-note">{count(n)}</span></li>)}</ul></Section>
    {near.length > 0 && <Section title="Goes with"><p class="chips">{near.map((w) => <button key={w.text} class="chip" onClick={() => s.selectWord(w.text)}>{w.text}<span class="note">{w.n}</span></button>)}</p></Section>}
    <Section title="Functions" note={ready ? "most called first" : count(funcs.length)}>
      <Short items={funcs} first={14} noun="functions" each={(f) => <FuncRow key={f} f={f} />} /></Section>
  </>;
}

function waysIn(m: Model): [string, number[]][] {
  const by = new Map<string, number[]>();
  for (const [f, entry] of Object.entries(m.funcs.entry)) {
    if (m.files.kind[m.fileOf(+f)] !== 0) continue;
    const kind = entry.startsWith("RPC ") ? "Requests from other machines" : entry.startsWith("command") ? "Commands"
      : entry === "program start" ? "Programs" : /^module /.test(entry) ? "Kernel modules" : /^started by/.test(entry) ? "Threads and timers"
        : entry.includes(".") ? "Called by the system through a table" : "Other";
    const list = by.get(kind);
    if (list) list.push(+f); else by.set(kind, [+f]);
  }
  return [...by].sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
}
const ORDER = ["Commands", "Called by the system through a table", "Requests from other machines", "Programs", "Kernel modules", "Threads and timers", "Other"];

const busyCache = new WeakMap<Model, [number, number][]>();
function busiest(m: Model): [number, number][] {
  let out = busyCache.get(m);
  if (!out) {
    const n = new Map<number, number>();
    for (let f = 0; f < m.nFuncs; f++) if (m.files.kind[m.fileOf(f)] === 0)
      for (const { func } of m.callees(f)) if (!m.plumbing[func]) n.set(func, (n.get(func) ?? 0) + 1);
    busyCache.set(m, out = [...n].sort((a, b) => b[1] - a[1]).slice(0, 60));
  }
  return out;
}

// -- a file ------------------------------------------------------------------

function FilePanel({ f }: { f: number }) {
  const m = s.model.value!, { files } = m;
  const funcs = useMemo(() => {
    const out: number[] = [];
    for (let g = m.firstFunc[f]; g < m.firstFunc[f + 1]; g++) if (m.core.funcKinds[m.funcs.kind[g]] !== "toplevel") out.push(g);
    return out;
  }, [f]);
  const [order, setOrder] = useState<"source" | "size" | "callers">("source");
  const sorted = useMemo(() => order === "source" ? funcs
    : [...funcs].sort((a, b) => order === "size" ? m.funcs.len[b] - m.funcs.len[a] : m.callers(b).length - m.callers(a).length), [funcs, order]);
  const links = useMemo(() => fileLinks(m, f), [f]), out = links.filter((l) => l.out), into = links.filter((l) => !l.out);
  const top = m.firstFunc[f] < m.firstFunc[f + 1] && m.core.funcKinds[m.funcs.kind[m.firstFunc[f]]] === "toplevel" ? m.firstFunc[f] : null;
  return <>
    <Crumb group={m.groupOf(f)} />
    <h2 class="name">{m.names[f]}</h2>
    <p class="path">{m.dirs[f] || "."}/</p>
    <Facts items={[["Lines", count(files.lines[f])], ["Functions", count(funcs.length)], ["Branches", count(files.branches[f])]]} />
    {files.linked[f] ? <Level value={files.relief[f]} calls={out.length} called={into.length} /> : null}
    <div class="actions">
      {m.sourceUrl(f) && <a class="button" href={m.sourceUrl(f)} target="_blank" rel="noreferrer">Open the source <Icon name="out" size={16} /></a>}
      {top !== null && s.callsReady.value && m.sites(top).length > 0 && <button class="button" onClick={() => s.selectFunc(top)}>What it runs when loaded</button>}
    </div>
    {funcs.length > 0 && <Section title="Functions" note={count(funcs.length)}>
      <div class="sorts" role="group" aria-label="Order">{([["source", "In order"], ["callers", "Most called"], ["size", "Longest"]] as const).map(([k, text]) =>
        <button key={k} aria-pressed={order === k} onClick={() => setOrder(k)}>{text}</button>)}</div>
      <Short items={sorted} first={10} noun="functions" each={(g) => <FuncRow key={g} f={g} note={order === "callers" && s.callsReady.value ? many(m.callers(g).length, "caller") : many(m.funcs.len[g], "line")} />} />
    </Section>}
    {out.length > 0 && <Section title="Calls into" note={many(out.length, "file")}><Short items={out} noun="files" each={(l) => <FileRow key={l.other} f={l.other} note={many(l.n, "call")} />} /></Section>}
    {into.length > 0 && <Section title="Called from" note={many(into.length, "file")}><Short items={into} noun="files" each={(l) => <FileRow key={l.other} f={l.other} note={many(l.n, "call")} />} /></Section>}
    <Together f={f} />
    <People inFile={(x) => x === f} title="Who changed it" />
  </>;
}

function Crumb({ group, file }: { group: number; file?: number }) {
  const m = s.model.value!, g = m.core.subsystems[group];
  return <p class="crumb"><button title={`Show only ${g.label}`} onClick={() => { s.focus.value = s.focus.value.has(group) ? new Set() : new Set([group]); }}><Swatch group={group} />{g.label}</button>
    {file !== undefined && <><span aria-hidden="true">/</span><button onClick={() => s.select({ file, func: null })}><code>{m.names[file]}</code></button></>}
    <button class="icon-button small" aria-label="Close" title="Close (Esc)" onClick={() => batch(() => { s.select(null); s.reached.value = null; })}><Icon name="close" size={18} /></button></p>;
}

function Facts({ items }: { items: [string, string][] }) {
  return <dl class="facts">{items.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

function Level({ value, calls, called }: { value: number; calls: number; called: number }) {
  const words = value > 0.8 ? "Near the top: it mostly calls others." : value > 0.55 ? "In the upper half: it calls more than it is called."
    : value > 0.3 ? "In the lower half: it is called more than it calls." : "Near the bottom: others are built on it.";
  return <div class="level"><div class="level-bar" role="img" aria-label={`Call level ${Math.round(value * 100)} of 100`}><span style={{ left: `${value * 100}%` }} /></div>
    <p><strong>Call level {Math.round(value * 100)}.</strong> {words} Calls into {many(calls, "file")}, called from {count(called)}.</p></div>;
}

function Together({ f }: { f: number }) {
  if (!s.historyReady.value) return null;
  const m = s.model.value!, list = m.together(f), linked = new Set(fileLinks(m, f).map((l) => l.other));
  if (!list.length) return null;
  return <Section title="Changes together with" note={many(list.length, "file")}>
    <Short items={list} first={6} noun="files" each={(t) => <FileRow key={t.f} f={t.f} note={<>{many(t.n, "commit")}, {Math.round(t.share * 100)}%{!linked.has(t.f) && <span class="tag tag-guess" title="Neither calls the other, yet they change together">no calls</span>}</>} />} />
    <p class="quiet">The share is of all commits that touch either file.</p></Section>;
}

function People({ inFile, title }: { inFile: (f: number) => boolean; title: string }) {
  const m = s.model.value!, ready = s.historyReady.value, period = s.period.value;
  const list = useMemo(() => ready ? peopleOf(m, inFile, period) : [], [ready, period, m, title]);
  if (!ready || !list.length) return null;
  const total = list.reduce((sum, p) => sum + p.lines, 0) || 1;
  return <Section title={title} note={list.some((p) => m.history!.people[p.who].rest) ? `over ${count(list.length - 1)} people` : many(list.length, "person", "people")}>
    <Short items={list} first={6} noun="people" each={(p) => <li key={p.who}><button class="row person" aria-pressed={s.person.value === p.who}
      title="Show their part in the picture" onClick={() => { s.person.value = s.person.value === p.who ? null : p.who; }}>
      <span class="row-main">{m.history!.people[p.who].name}<Bar share={p.lines / total} /></span>
      <span class="row-note">{Math.max(1, Math.round((p.lines / total) * 100))}% · last {monthName(m, p.last)}</span></button></li>} />
    <p class="quiet">By lines added and removed{period ? " in the chosen months" : ""}. Pick someone to light up what they work on.</p></Section>;
}

// -- a person ----------------------------------------------------------------

function PersonPanel({ who }: { who: number }) {
  const m = s.model.value!, period = s.period.value, shown = s.shown.value, work = useMemo(() => workOf(m, who, period), [who, period]);
  const files = work.files.filter((x) => shown[x.file]), groups = useMemo(() => {
    const sums = new Map<number, number>();
    for (const x of work.files) if (shown[x.file]) sums.set(m.groupOf(x.file), (sums.get(m.groupOf(x.file)) ?? 0) + x.lines);
    return [...sums].filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
  }, [work, shown]);
  const total = groups.reduce((sum, [, n]) => sum + n, 0) || 1, most = work.near[0]?.lines || 1;
  return <>
    <p class="crumb">Someone who works on it<button class="icon-button small" aria-label="Close" title="Close (Esc)" onClick={() => { s.person.value = null; }}><Icon name="close" size={18} /></button></p>
    <h2>{m.history!.people[who].name}</h2>
    {work.last < 0 ? <p class="quiet">No commits in these months.</p> : <>
      <p class="quiet">{monthName(m, work.first)} to {monthName(m, work.last)}</p>
      <Facts items={[["Files", count(files.length)], ["Lines added or removed", count(files.reduce((sum, x) => sum + x.lines, 0))]]} />
      <Section title="Subsystems" note="share of their lines">
        <ul class="list">{groups.slice(0, 8).map(([g, n]) => <li key={g} class="row person"><Swatch group={g} /><span class="row-main">{m.core.subsystems[g].label}<Bar share={n / total} colour={colourOf(g)} /></span>
          <span class="row-note">{Math.max(1, Math.round((n / total) * 100))}%</span></li>)}</ul></Section>
      <Section title="Files" note="most lines first"><Short items={files} first={10} noun="files" each={(x) => <FileRow key={x.file} f={x.file} note={`${count(x.lines)} lines`} />} /></Section>
      {work.near.length > 0 && <Section title="In the same files" note="by lines that overlap">
        <ul class="list">{work.near.map((p) => <li key={p.who}><button class="row person" onClick={() => { s.person.value = p.who; }}>
          <span class="row-main">{m.history!.people[p.who].name}<Bar share={p.lines / most} /></span></button></li>)}</ul></Section>}
    </>}
  </>;
}

// -- a function --------------------------------------------------------------

function FuncPanel({ f }: { f: number }) {
  const m = s.model.value!, file = m.fileOf(f), ready = s.callsReady.value;
  const [plumbing, setPlumbing] = useState(false);
  const start = m.funcs.start[f], end = start + m.funcs.len[f] - 1;
  const sites = useMemo(() => ready ? m.sites(f) : [], [f, ready]);
  const callers = useMemo(() => ready ? sortCallers(m, m.callers(f), file) : [], [f, ready]);
  const shown = sites.filter((x) => plumbing || (x.targets.length ? !x.targets.every((t) => m.plumbing[t]) : false));
  const once = useMemo(() => fold(shown), [sites, plumbing]), quiet = sites.length - shown.length, entry = m.entry(f), tables = ready ? m.tables(f) : [];
  const kind = m.core.funcKinds[m.funcs.kind[f]];
  return <>
    <Crumb group={m.groupOf(file)} file={file} />
    <h2 class="name">{m.funcName(f)}{kind !== "toplevel" && kind !== "macro" ? "()" : ""}</h2>
    <p class="path">{m.files.path[file]}:{start}</p>
    {entry && <p class="entry"><strong>A way in.</strong> {wayIn(entry)}</p>}
    {!entry && tables.length > 0 && <p class="entry">Reached through {tables.slice(0, 3).map((t, i) => <>{i ? ", " : ""}<code>{t}</code></>)}{tables.length > 3 ? ` and ${tables.length - 3} more` : ""}.</p>}
    <Facts items={[["Lines", count(m.funcs.len[f])], ["Branches", count(m.funcs.branches[f])], ["Callers", ready ? count(callers.length) : "…"]]} />
    <div class="actions">
      <button class="button strong" onClick={() => batch(() => { s.chain.value = [f]; s.view.value = "trace"; })}>Trace its calls</button>
      <button class="button" aria-pressed={s.reached.value?.from === f && !s.reached.value.up} onClick={() => spread(f, false)}>What it reaches</button>
      <button class="button" aria-pressed={s.reached.value?.from === f && s.reached.value.up} onClick={() => spread(f, true)}>What leads here</button>
      <button class="button" onClick={() => { s.pathFrom.value = f; }}>Path from here…</button>
      {m.sourceUrl(file) && <a class="button" href={m.sourceUrl(file, start, end)} target="_blank" rel="noreferrer">GitHub <Icon name="out" size={16} /></a>}
    </div>
    {s.reached.value?.from === f && <ReachCard />}
    {!ready ? <p class="quiet">Loading the calls…</p> : <>
      <Section title="Calls" note={count(once.length)}>
        {once.length ? <Short items={once} first={12} noun="calls" each={([x, times]) => x.targets.length > 1
          ? <Several key={`${x.line}${x.name}`} site={x} note={`line ${x.line}${times > 1 ? ` and ${times - 1} more` : ""}`} />
          : x.targets.length ? <FuncRow key={`${x.line}${x.name}`} f={x.targets[0]} tags={<Tags site={x} />} note={`line ${x.line}${times > 1 ? ` and ${times - 1} more` : ""}`} />
          : <li key={`${x.line}${x.name}`} class="row plain"><span class="row-main"><code>{x.name}</code><span class="tag">outside</span></span><span class="row-note">line {x.line}</span></li>} />
          : <p class="quiet">None{quiet ? " but logging, lists and calls to outside code" : ""}.</p>}
        {(quiet > 0 || plumbing) && <Check label="Logging, lists and outside code too" note={plumbing ? undefined : count(quiet)} checked={plumbing} onChange={setPlumbing} />}
      </Section>
      <Section title="Called by" note={count(callers.length)}>
        {callers.length ? <Short items={callers} noun="callers" each={(c) => <FuncRow key={c.func} f={c.func} tags={<Tags site={{ kind: c.kind, flags: 0, targets: [c.func] }} />} />} />
          : <p class="quiet">{entry ? "Nothing in this project. The system calls it." : "Nothing that a reading of the source can find."}</p>}
      </Section>
    </>}
    <Section title="Source" note={`lines ${start} to ${end}`}><Source file={file} from={start} to={end} sites={sites} /></Section>
  </>;
}

function wayIn(entry: string): string {
  if (entry === "program start") return "A program starts here.";
  if (entry.startsWith("command")) return "Run by a command on the command line.";
  if (entry.startsWith("RPC ")) return `Runs when a ${entry.slice(4)} request arrives from another machine.`;
  if (/^module /.test(entry)) return `Run at ${entry}.`;
  if (/^started by/.test(entry)) return `Runs on its own, ${entry}.`;
  return `The system calls it through ${entry}.`;
}

/** A call that several functions can answer: all of them, the shown ones first. */
function Several({ site, note }: { site: Site; note: string }) {
  const m = s.model.value!, all = useMemo(() => [...site.targets].sort((a, b) => m.files.kind[m.fileOf(a)] - m.files.kind[m.fileOf(b)] || m.fileOf(a) - m.fileOf(b)), [site]);
  return <li><details class="group several" open={all.length <= 4}>
    <summary class="row"><span class="swatch several-mark" /><span class="row-main"><code>{site.table ? `${site.table}.` : ""}{site.name}</code><Tags site={site} /></span><span class="row-note">{note}</span></summary>
    <Short items={all} first={12} noun="functions" each={(f) => <FuncRow key={f} f={f} />} /></details></li>;
}

/** Each function once, where it is first called, with how often. A call always made speaks for the others. */
function fold(sites: Site[]): [Site, number][] {
  const by = new Map<string, [Site, number]>();
  for (const x of sites) {
    const id = x.targets.length === 1 ? String(x.targets[0]) : `${x.table}.${x.name}`, had = by.get(id);
    if (!had) by.set(id, [x, 1]);
    else by.set(id, [had[0].flags && !x.flags ? { ...had[0], flags: 0 } : had[0], had[1] + 1]);
  }
  return [...by.values()];
}

/** Nearest first: this file, then this subsystem, then code before tests. */
function sortCallers(m: Model, callers: Caller[], file: number): Caller[] {
  const score = (c: Caller) => { const g = m.fileOf(c.func); return (g === file ? 0 : m.groupOf(g) === m.groupOf(file) ? 1 : 2) + m.files.kind[g] * 3; };
  return callers.sort((a, b) => score(a) - score(b) || a.func - b.func);
}

function spread(f: number, up: boolean): void {
  const now = s.reached.value;
  batch(() => {
    s.route.value = null;
    s.reached.value = now?.from === f && now.up === up ? null : { from: f, up, steps: 3 };
    if (!["map", "layers", "clusters"].includes(s.view.value)) s.view.value = "map";
  });
}

function ReachCard() {
  const r = s.reached.value!, reach = s.reachNow.value;
  if (!reach) return null;
  const more = reach.steps >= r.steps;
  return <div class="card reach" aria-live="polite">
    <p><strong>{r.up ? "Reached from" : "Reaches"} {many(reach.order.length - 1, "function")} in {many(reach.files, "file")}</strong>, up to {many(reach.steps, "call")} away. Logging and other plumbing is left out.</p>
    <div class="actions"><button class="button" disabled={r.steps <= 1} onClick={() => { s.reached.value = { ...r, steps: r.steps - 1 }; }}>One call fewer</button>
      <button class="button" disabled={!more || r.steps > 30} onClick={() => { s.reached.value = { ...r, steps: r.steps + 1 }; }}>One call more</button></div></div>;
}

function PathCard() {
  const m = s.model.value!, from = s.pathFrom.value!, to = s.place.value?.func ?? null;
  const [none, setNone] = useState(false);
  const go = () => {
    let found = path(m, from, to!), turned = false;
    if (!found.length) { found = path(m, to!, from); turned = true; }
    setNone(!found.length);
    if (!found.length) return;
    batch(() => {
      s.pathFrom.value = null;
      s.startRoute(pathRoute(m, found, turned));
    });
  };
  return <div class="card path-card"><p><strong>Path from <code>{m.funcName(from)}</code></strong></p>
    {to === null || to === from ? <p>Now pick the function to get to, in the picture or with <kbd>/</kbd>.</p> : <p>to <code>{m.funcName(to)}</code></p>}
    {none && <p role="status">No calls lead from one to the other, in either direction.</p>}
    <div class="actions"><button class="button strong" disabled={to === null || to === from} onClick={go}>Find the way</button>
      <button class="button" onClick={() => { s.pathFrom.value = null; }}>Cancel</button></div></div>;
}

// -- a route -----------------------------------------------------------------

function RouteCard() {
  const r = s.route.value!, m = s.model.value!, stop = r.stops[r.at], last = r.stops.length - 1, list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    // Only the list moves, not the panel around it.
    const at = list.current!.children[r.at] as HTMLElement, box = list.current!;
    box.scrollTop = at.offsetTop - (box.clientHeight - at.offsetHeight) / 2;
  }, [r.at, r.title]);
  return <section class="card route" aria-label={r.title}>
    <header><h2>{r.title}</h2><button class="icon-button small" aria-label="Leave" title="Leave (Esc)" onClick={() => batch(() => { s.startRoute(null); s.select(null); })}><Icon name="close" size={18} /></button></header>
    {r.at === 0 && r.about && <p>{r.about}</p>}
    {stop.say && <p class="say" aria-live="polite">{stop.say}</p>}
    <ol class="stops" ref={list}>{r.stops.map((x, i) => <li key={i}><button aria-current={i === r.at ? "step" : undefined} onClick={() => s.goStop(i)}>
      <span class="stop-no">{i + 1}</span><code>{m.funcName(x.f)}</code>{x.jump && i > 0 && <span class="tag" title="Not a call: control gets here another way">not a call</span>}</button></li>)}</ol>
    <div class="actions"><button class="button" disabled={r.at === 0} onClick={() => s.goStop(r.at - 1)}><Icon name="back" size={16} /> Back</button>
      <button class="button strong" disabled={r.at === last} onClick={() => s.goStop(r.at + 1)}>Next <Icon name="next" size={16} /></button>
      {s.view.value !== "trace" && <button class="button" onClick={() => { s.chain.value = r.stops.map((x) => x.f); s.view.value = "trace"; }}>See it as a trace</button>}</div>
  </section>;
}

export function day(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}
