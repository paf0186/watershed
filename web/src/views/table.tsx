import { useMemo, useState } from "preact/hooks";
import { past } from "../data/past.ts";
import { fileLinks } from "../scene/picture.ts";
import * as s from "../state.ts";
import { Choose, count, Swatch } from "../ui/parts.tsx";

interface Column { id: string; name: string; value: (i: number) => number | string; text?: (i: number) => string; hint: string }

/** Every file or function as a row. */
export function Table() {
  const m = s.model.value!, [what, setWhat] = useState<"files" | "functions">("files"), [text, setText] = useState("");
  const [sort, setSort] = useState<{ id: string; down: boolean }>({ id: "lines", down: true }), [most, setMost] = useState(200);
  const ready = s.callsReady.value, history = s.historyReady.value, shown = s.shown.value;
  const digest = useMemo(() => (history ? past(m, null, null) : null), [m, history]);
  const files = what === "files";
  const columns: Column[] = files ? [
    { id: "lines", name: "Lines", hint: "All lines, with comments and blanks", value: (f) => m.files.lines[f] },
    { id: "level", name: "Call level", hint: "100 mostly calls others, 0 is mostly called", value: (f) => (m.files.linked[f] ? Math.round(m.files.relief[f] * 100) : -1), text: (f) => (m.files.linked[f] ? String(Math.round(m.files.relief[f] * 100)) : "–") },
    { id: "out", name: "Calls into", hint: "Files it calls", value: (f) => fileLinks(m, f).filter((l) => l.out).length },
    { id: "in", name: "Called from", hint: "Files that call it", value: (f) => fileLinks(m, f).filter((l) => !l.out).length },
    { id: "branches", name: "Branches", hint: "Ifs, loops and cases", value: (f) => m.files.branches[f] },
    ...(digest ? [{ id: "commits", name: "Commits", hint: "Commits that touched it", value: (f: number) => digest.commits[f] },
      { id: "who", name: "Most changed by", hint: "Who added and removed the most lines", value: (f: number) => (digest.main[f] >= 0 ? m.history!.people[digest.main[f]].name : "") }] : []),
  ] : [
    { id: "lines", name: "Lines", hint: "Length", value: (f) => m.funcs.len[f] },
    { id: "branches", name: "Branches", hint: "Ifs, loops and cases", value: (f) => m.funcs.branches[f] },
    ...(ready ? [{ id: "in", name: "Callers", hint: "Functions that call it", value: (f: number) => m.callers(f).length },
      { id: "out", name: "Calls", hint: "Functions it calls", value: (f: number) => m.callees(f).length }] : []),
    { id: "entry", name: "Way in", hint: "How it is reached from outside", value: (f) => m.entry(f) },
  ];
  const rows = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean), out: number[] = [], total = files ? m.nFiles : m.nFuncs;
    for (let i = 0; i < total; i++) {
      const f = files ? i : m.fileOf(i);
      if (!shown[f] || (!files && m.core.funcKinds[m.funcs.kind[i]] === "toplevel")) continue;
      const name = `${m.files.path[f]} ${files ? "" : m.funcName(i)} ${m.core.subsystems[m.groupOf(f)].label}`.toLowerCase();
      if (words.every((w) => name.includes(w))) out.push(i);
    }
    const column = columns.find((c) => c.id === sort.id), value = column?.value ?? ((i: number) => (files ? m.files.path[i] : m.funcName(i)));
    const keys = new Map(out.map((i) => [i, value(i)]));
    const sign = sort.down ? -1 : 1;
    return out.sort((a, b) => { const x = keys.get(a)!, y = keys.get(b)!; return (typeof x === "string" || typeof y === "string" ? (x === "" ? 1 : y === "" ? -1 : sign * String(x).localeCompare(String(y))) : sign * (x - y)) || a - b; });
  }, [m, what, text, sort, shown, ready, digest]);
  const head = (id: string, name: string, hint = "") => <th scope="col" key={id} aria-sort={sort.id === id ? (sort.down ? "descending" : "ascending") : undefined}>
    <button title={hint} onClick={() => { setMost(200); setSort({ id, down: sort.id === id ? !sort.down : id !== "name" && id !== "who" && id !== "entry" }); }}>{name}<span aria-hidden="true">{sort.id === id ? (sort.down ? " ↓" : " ↑") : ""}</span></button></th>;
  return <div class="flat table">
    <header class="flat-head"><h1>Table</h1><div class="table-tools">
      <Choose label="Rows" value={what} options={[["files", "Files"], ["functions", "Functions"]]} onPick={(v) => { setWhat(v); setMost(200); setSort({ id: "lines", down: true }); }} />
      <div class="field"><label for="table-filter">Filter</label><input id="table-filter" type="search" value={text} placeholder="part of a name, path or subsystem" onInput={(e) => { setText(e.currentTarget.value); setMost(200); }} /></div>
      <p role="status">{count(rows.length)} {what}</p></div></header>
    <div class="table-scroll" tabIndex={0} role="region" aria-label={files ? "Files" : "Functions"}>
      <table><thead><tr>{head("name", files ? "File" : "Function")}{columns.map((c) => head(c.id, c.name, c.hint))}</tr></thead>
        <tbody>{rows.slice(0, most).map((i) => { const f = files ? i : m.fileOf(i); return <tr key={i} class={(files ? s.place.value?.file === i && s.place.value.func === null : s.place.value?.func === i) ? "on" : ""}>
          <th scope="row"><button onClick={() => (files ? s.select({ file: i, func: null }) : s.selectFunc(i))}><Swatch group={m.groupOf(f)} /><code>{files ? m.names[i] : m.funcName(i)}</code><span class="note">{files ? m.dirs[i] : m.files.path[f]}</span></button></th>
          {columns.map((c) => { const v = c.value(i); return <td key={c.id} class={typeof v === "number" ? "num" : ""}>{c.text ? c.text(i) : typeof v === "number" ? count(v) : v}</td>; })}</tr>; })}</tbody></table>
      {rows.length > most && <button class="more" onClick={() => setMost(most + 500)}>Show 500 more of {count(rows.length)}</button>}</div>
  </div>;
}
