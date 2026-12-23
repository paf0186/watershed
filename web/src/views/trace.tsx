import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Model, Site } from "../data/model.ts";
import { Kind } from "../data/types.ts";
import * as s from "../state.ts";
import { Check, count, Icon, many, Short, Swatch, Tags } from "../ui/parts.tsx";
import { useLines } from "../ui/source.tsx";
import { signal } from "@preact/signals";

const showAll = signal(false), showErrors = signal(true);

/** Calls from one function to the next, as cards from left to right. */
export function Trace() {
  const m = s.model.value!, chain = s.chain.value, row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const at = s.place.value?.func, cards = row.current?.querySelectorAll<HTMLElement>(".trace-card");
    const i = at == null ? -1 : chain.indexOf(at);
    (i < 0 ? cards?.[cards.length - 1] : cards?.[i])?.scrollIntoView({ behavior: s.still.value ? "auto" : "smooth", inline: "center", block: "nearest" });
  }, [chain, s.place.value, s.callsReady.value]);
  if (!s.callsReady.value) return <div class="flat"><p class="quiet">Loading the calls…</p></div>;
  if (!chain.length) return <Empty />;
  return <div class="flat trace">
    <header class="flat-head"><h1>Trace</h1>
      <p>Each card is a function, with its calls in the order they are written. Pick a call to go on from there.</p>
      <div class="checks"><Check label="Calls made only on errors" checked={showErrors.value} onChange={(v) => { showErrors.value = v; }} />
        <Check label="Logging, lists and outside code" checked={showAll.value} onChange={(v) => { showAll.value = v; }} /></div></header>
    <div class="trace-row" ref={row} tabIndex={-1}><Callers f={chain[0]} />{chain.map((f, i) => <Card key={`${i} ${f}`} m={m} f={f} at={i} />)}</div>
  </div>;
}

function Empty() {
  const m = s.model.value!;
  const starts = useMemo(() => {
    const seen = m.core.tours.map((t) => t.steps[0].f), more = Object.keys(m.funcs.entry).map(Number)
      .filter((f) => m.files.kind[m.fileOf(f)] === 0).map((f) => [f, m.callees(f).filter((c) => !m.plumbing[c.func]).length] as const)
      .sort((a, b) => b[1] - a[1]).map(([f]) => f);
    return [...new Set([...seen, ...more])].slice(0, 40);
  }, [m]);
  return <div class="flat"><header class="flat-head"><h1>Trace</h1><p>Follow the calls from a function, one after another. Pick a place to start, or find a function with <kbd>/</kbd>.</p></header>
    <div class="starts"><Short items={starts} first={14} noun="places to start" each={(f) => <li key={f}><button class="row" onClick={() => { s.chain.value = [f]; s.selectFunc(f); }}>
      <Swatch group={m.groupOf(m.fileOf(f))} /><span class="row-main"><code>{m.funcName(f)}</code></span><span class="row-note">{note(m, f)}</span></button></li>} /></div></div>;
}

/** What calls it, or its file. Programs mostly start in a function called main, so there the file says more. */
const note = (m: Model, f: number) => { const entry = m.entry(f); return entry && entry !== "program start" ? entry : m.names[m.fileOf(f)]; };

function Callers({ f }: { f: number }) {
  const m = s.model.value!, callers = useMemo(() => m.callers(f).sort((a, b) => m.files.kind[m.fileOf(a.func)] - m.files.kind[m.fileOf(b.func)]), [f]);
  const code = callers.filter((c) => m.files.kind[m.fileOf(c.func)] === 0);
  return <section class="trace-callers" aria-label="Callers"><h2>{callers.length ? `Called by ${count(callers.length)}` : "Start"}</h2>
    {m.entry(f) && <p class="note">{m.entry(f)}</p>}
    <Short items={code.length ? code : callers} first={8} noun="callers" each={(c) => <li key={c.func}><button class="row" title={m.files.path[m.fileOf(c.func)]}
      onClick={() => { s.chain.value = [c.func, ...s.chain.value]; s.selectFunc(c.func); }}><Swatch group={m.groupOf(m.fileOf(c.func))} /><span class="row-main"><code>{m.funcName(c.func)}</code></span></button></li>} />
  </section>;
}

interface Block { ctrl: number; sites: Site[] }

function Card({ m, f, at }: { m: Model; f: number; at: number }) {
  const file = m.fileOf(f), next = s.chain.value[at + 1], lines = useLines(file), [open, setOpen] = useState<number | null>(null);
  const sites = useMemo(() => m.sites(f), [f]);
  const shown = sites.filter((x) => (showAll.value || (x.targets.length > 0 && !x.targets.every((t) => m.plumbing[t])))
    && (showErrors.value || !(x.flags & 4)) || (next !== undefined && x.targets.includes(next)));
  const blocks: Block[] = [];
  for (const site of shown) {
    const last = blocks[blocks.length - 1];
    if (last && last.ctrl === site.ctrl) last.sites.push(site); else blocks.push({ ctrl: site.ctrl, sites: [site] });
  }
  const go = (g: number) => { s.chain.value = [...s.chain.value.slice(0, at + 1), g]; s.selectFunc(g); setOpen(null); };
  const chosen = next === undefined ? -1 : shown.findIndex((x) => x.targets.includes(next));
  const say = s.route.value?.stops[at]?.f === f ? s.route.value.stops[at].say : "";
  return <section class={`trace-card${s.place.value?.func === f ? " here" : ""}`} aria-label={m.funcName(f)}>
    <header><button class="card-name" onClick={() => s.selectFunc(f)}><Swatch group={m.groupOf(file)} /><code>{m.funcName(f)}</code></button>
      <p class="note">{m.files.path[file]}:{m.funcs.start[f]}</p>{say && <p class="say">{say}</p>}
      {at > 0 && <button class="icon-button small" aria-label={`Close ${m.funcName(f)} and what follows`} title="Close" onClick={() => { s.chain.value = s.chain.value.slice(0, at); }}><Icon name="close" size={16} /></button>}</header>
    {!shown.length && <p class="quiet">No calls{sites.length ? " but logging, lists and outside code" : ""}.</p>}
    <ol>{blocks.map((b, i) => <li key={i} class={b.ctrl ? "inside" : ""}>
      {b.ctrl > 0 && <p class="ctrl" title={`Line ${b.ctrl}`}><code>{condition(lines, b.ctrl)}</code></p>}
      <ul>{b.sites.map((x) => {
        const k = shown.indexOf(x), several = x.targets.length > 1, on = k === chosen;
        if (!x.targets.length) return <li key={k} class="call plain"><span class="line-no">{x.line}</span><code>{x.name}</code><span class="tag">outside</span></li>;
        return <li key={k}><button class={`call${on ? " on" : ""}`} aria-current={on || undefined} aria-expanded={several ? open === k : undefined}
          onClick={() => (several ? setOpen(open === k ? null : k) : go(x.targets[0]))}>
          <span class="line-no">{x.line}</span><code>{x.name}</code><Tags site={x} plain />{on && <Icon name="next" size={16} />}</button>
          {(open === k || (on && several)) && <ul class="choices">{open === k && <li class="note">{x.kind === Kind.Message ? "Handled by" : `Any of ${many(x.targets.length, "function")} can answer`}</li>}
            {(open === k ? x.targets : [next!]).slice(0, 60).map((t) => <li key={t}><button class={`row${t === next && on ? " on" : ""}`} onClick={() => go(t)}><Swatch group={m.groupOf(m.fileOf(t))} />
              <span class="row-main"><code>{m.funcName(t)}</code></span><span class="row-note">{m.names[m.fileOf(t)]}</span></button></li>)}</ul>}</li>;
      })}</ul></li>)}</ol>
  </section>;
}

/** The line with the `if` or the loop, as it is written, or just where it is. */
function condition(lines: string[] | null | undefined, at: number): string {
  if (!lines) return `line ${at}`;
  let text = (lines[at - 1] ?? "").trim();
  for (let i = at; i < at + 4 && /^\W*(?:else\s+)?(?:if|while|for|switch|elif)\b/.test(text) && !/[{:;]\s*$/.test(text) && !balanced(text); i++) text += ` ${(lines[i] ?? "").trim()}`;
  text = text.replace(/^}\s*/, "").replace(/\s*[{:]$/, "");
  return text.length > 110 ? `${text.slice(0, 108)}…` : text || `line ${at}`;
}
const balanced = (text: string) => text.includes("(") && [...text].reduce((n, c) => n + +(c === "(") - +(c === ")"), 0) === 0;
