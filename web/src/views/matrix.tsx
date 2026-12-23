import { useMemo, useState } from "preact/hooks";
import type { Model } from "../data/model.ts";
import * as s from "../state.ts";
import { Choose, count, FileRow, many, Short, Swatch } from "../ui/parts.tsx";

interface Unit { name: string; group: number; files: number[]; rank: number }

function units(m: Model, of: number | null, shown: Uint8Array): Unit[] {
  const by = new Map<string, Unit>();
  for (let f = 0; f < m.nFiles; f++) {
    if (!shown[f] || !m.files.linked[f] || (of !== null && m.groupOf(f) !== of)) continue;
    const g = m.groupOf(f), name = of === null ? m.core.subsystems[g].label : m.dirs[f] || ".";
    const u = by.get(name);
    if (u) u.files.push(f); else by.set(name, { name, group: g, files: [f], rank: 0 });
  }
  let out = [...by.values()];
  // One directory says nothing about itself, so show its files.
  if (of !== null && out.length < 3) out = out.flatMap((u) => u.files.map((f) => ({ name: m.names[f], group: of, files: [f], rank: 0 })));
  for (const u of out) {
    const weight = u.files.reduce((sum, f) => sum + m.files.lines[f], 0) || 1;
    u.rank = u.files.reduce((sum, f) => sum + m.files.relief[f] * m.files.lines[f], 0) / weight;
  }
  return out.sort((a, b) => b.files.reduce((x, f) => x + m.files.lines[f], 0) - a.files.reduce((x, f) => x + m.files.lines[f], 0)).slice(0, 36).sort((a, b) => b.rank - a.rank);
}

/** Calls from the row to the column. Highest first, so calls that climb are below the diagonal. */
export function Matrix() {
  const m = s.model.value!, [of, setOf] = useState<number | null>(null), [cell, setCell] = useState<[number, number] | null>(null), shown = s.shown.value;
  const list = useMemo(() => units(m, of, shown), [m, of, shown]);
  const sums = useMemo(() => {
    const at = new Int32Array(m.nFiles).fill(-1), n = list.length, out = new Float64Array(n * n), { a, b, n: calls } = m.core.links;
    list.forEach((u, i) => u.files.forEach((f) => { at[f] = i; }));
    for (let i = 0; i < a.length; i++) if (at[a[i]] >= 0 && at[b[i]] >= 0) out[at[a[i]] * n + at[b[i]]] += calls[i];
    return out;
  }, [list]);
  const n = list.length, top = Math.log(1 + sums.reduce((x, v, i) => (i % (n + 1) ? Math.max(x, v) : x), 1));
  const climbs = sums.reduce((x, v, i) => x + (Math.floor(i / n) > i % n ? v : 0), 0), total = sums.reduce((x, v, i) => x + (i % (n + 1) ? v : 0), 0) || 1;
  const pairs = useMemo(() => {
    if (!cell) return [];
    const from = new Set(list[cell[0]]?.files), to = new Set(list[cell[1]]?.files), { a, b, n: calls } = m.core.links, by = new Map<string, [number, number, number]>();
    for (let i = 0; i < a.length; i++) if (from.has(a[i]) && to.has(b[i])) { const k = `${a[i]} ${b[i]}`, p = by.get(k); if (p) p[2] += calls[i]; else by.set(k, [a[i], b[i], calls[i]]); }
    return [...by.values()].sort((x, y) => y[2] - x[2]);
  }, [cell, list]);
  return <div class="flat matrix">
    <header class="flat-head"><h1>Matrix</h1>
      <p>How many calls go from each row to each column. Rows and columns run from the highest call level to the lowest, so most calls lie right of the diagonal. The ones to its left climb: {Math.round((climbs / total) * 100)}% here.</p>
      <Choose label="Show" value={String(of ?? "all")} onPick={(v) => { setOf(v === "all" ? null : +v); setCell(null); }}
        options={[["all", "All subsystems"], ...m.core.subsystems.flatMap((g, i) => (g.neutral ? [] : [[String(i), `Inside ${g.label}`] as const]))]} /></header>
    <div class="matrix-scroll" tabIndex={0} role="region" aria-label="Calls between parts">
      <table><thead><tr><td />{list.map((u, i) => <th key={i} scope="col"><span><Swatch group={u.group} />{short(u.name)}</span></th>)}</tr></thead>
        <tbody>{list.map((u, i) => <tr key={i}><th scope="row"><Swatch group={u.group} />{short(u.name)}</th>
          {list.map((v, k) => { const value = sums[i * n + k], up = i > k;
            if (i === k) return <td key={k} class="self" title={`${count(value)} calls inside ${u.name}`}>·</td>;
            if (!value) return <td key={k} />;
            const t = Math.log(1 + value) / top;
            return <td key={k}><button aria-pressed={cell?.[0] === i && cell[1] === k} class={up ? "climb" : ""} title={`${u.name} calls ${v.name}: ${count(value)}${up ? ", climbing" : ""}`}
              style={{ background: up ? `color-mix(in srgb, var(--climb) ${20 + t * 70}%, var(--surface))` : `color-mix(in srgb, var(--water) ${10 + t * 75}%, var(--surface))` }}
              onClick={() => setCell([i, k])}><span>{up && "▲ "}{brief(value)}</span></button></td>; })}</tr>)}</tbody></table></div>
    {cell && list[cell[0]] && list[cell[1]] && <section class="card cell" aria-live="polite"><h2>{list[cell[0]].name} calls {list[cell[1]].name}</h2>
      <p class="note">{many(pairs.length, "pair")} of files, busiest first</p>
      <Short items={pairs} first={10} noun="pairs" each={([a, b, c]) => <li key={`${a} ${b}`} class="pair"><ul class="list"><FileRow f={a} /></ul><span aria-hidden="true">→</span><span class="sr">calls</span><ul class="list"><FileRow f={b} note={many(c, "call")} /></ul></li>} /></section>}
  </div>;
}
const short = (name: string) => (name.length > 30 ? `…${name.slice(-28)}` : name);
const brief = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
