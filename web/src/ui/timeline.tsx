import { batch } from "@preact/signals";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { monthName, months } from "../data/past.ts";
import * as s from "../state.ts";
import { Icon } from "./parts.tsx";

/** Commits in each month, and the months that the colours are about. */
export function Timeline() {
  const m = s.model.value, on = s.historyReady.value && (["changed", "changes", "people"].includes(s.colour.value) || s.height.value === "changes" || s.person.value !== null);
  const [playing, setPlaying] = useState(false), box = useRef<HTMLDivElement>(null);
  const who = s.person.value, all = useMemo(() => (on && m?.history ? months(m, who) : new Float32Array(1)), [on, m, who]);
  const last = Math.max(1, all.length - 2), [from, to] = s.period.value ?? [0, last];
  useEffect(() => {
    if (!playing) return;
    const span = Math.max(1, Math.round(last / 24)), step = Math.max(1, Math.round(last / 160));
    let at = to >= last ? 0 : to;
    const timer = setInterval(() => {
      at += step;
      if (at >= last) { setPlaying(false); s.period.value = null; return; }
      s.period.value = [Math.max(0, at - span), at];
    }, s.still.value ? 600 : 110);
    return () => clearInterval(timer);
  }, [playing]);
  useEffect(() => { if (!on) setPlaying(false); }, [on]);
  if (!on || !m?.history) return null;
  const top = Math.max(...all), wide = 1000, w = wide / (last + 1);
  const set = (a: number, b: number) => batch(() => {
    const [x, y] = [Math.max(0, Math.min(a, b)), Math.min(last, Math.max(a, b))];
    s.period.value = x === 0 && y === last ? null : [x, y];
  });
  const drag = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect(), at = (x: number) => Math.round(((x - r.left) / r.width) * last), start = at(e.clientX);
    setPlaying(false);
    const move = (v: PointerEvent) => { if (Math.abs(v.clientX - e.clientX) > 3) set(start, at(v.clientX)); };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
    e.preventDefault();
  };
  return <section class="card timeline" aria-label="Months to show">
    <button class="icon-button" aria-label={playing ? "Pause" : "Play the history"} title={playing ? "Pause" : "Play the history"} onClick={() => setPlaying(!playing)}><Icon name={playing ? "pause" : "play"} /></button>
    <div class="timeline-main">
      <p><strong>{monthName(m, from)} to {monthName(m, to)}</strong><span class="note">{who !== null ? `${m.history.people[who].name}'s commits` : "Commits"} by month. Drag across to choose.</span>
        {s.period.value && <button class="more" onClick={() => { setPlaying(false); s.period.value = null; }}>All months</button>}</p>
      <div class="bars" ref={box} onPointerDown={drag}>
        <svg viewBox={`0 0 ${wide} 40`} preserveAspectRatio="none" aria-hidden="true">{Array.from(all.subarray(0, last + 1), (n, i) =>
          n > 0 && <rect key={i} x={i * w} y={40 - 3 - (n / top) * 37} width={Math.max(0.6, w * 0.8)} height={3 + (n / top) * 37} class={i >= from && i <= to ? "on" : ""} />)}</svg>
        <input type="range" aria-label="First month" aria-valuetext={monthName(m, from)} min={0} max={last} value={from} onInput={(e) => set(+e.currentTarget.value, to)} />
        <input type="range" aria-label="Last month" aria-valuetext={monthName(m, to)} min={0} max={last} value={to} onInput={(e) => set(from, +e.currentTarget.value)} />
      </div>
    </div>
  </section>;
}
