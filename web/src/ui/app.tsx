import { batch, effect, signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { is3D, Picture } from "../scene/picture.ts";
import * as s from "../state.ts";
import { Matrix } from "../views/matrix.tsx";
import { Table } from "../views/table.tsx";
import { Trace } from "../views/trace.tsx";
import { Words } from "../views/words.tsx";
import { CameraButtons, Controls } from "./controls.tsx";
import { Dialogs } from "./dialogs.tsx";
import { Header } from "./header.tsx";
import { Panel } from "./panel.tsx";
import { many } from "./parts.tsx";
import { Timeline } from "./timeline.tsx";

let picture: Picture | null = null;
const refit = signal(() => {});
export const thePicture = () => picture;

export function App() {
  const view = s.view.value, m = s.model.value;
  useEffect(() => { addEventListener("keydown", keys); return () => removeEventListener("keydown", keys); }, []);
  useEffect(() => { document.title = [s.place.value && m ? (s.place.value.func !== null ? m.funcName(s.place.value.func) : m.names[s.place.value.file]) : "", m?.core.project.name, "watershed"].filter(Boolean).join(" · "); });
  return <>
    <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")!.focus(); }}>Skip to the picture</a>
    <Header />
    <div class="body">
      <main id="main" tabIndex={-1}>
        <Scene hidden={!is3D(view) || s.flat.value} />
        {s.flat.value && is3D(view) && <div class="failure" role="alert"><p>This browser cannot draw in 3D here. The other views still work.</p>
          <div class="actions">{(["words", "trace", "table"] as const).map((v) => <button key={v} class="button" onClick={() => s.show(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}</div></div>}
        {m && view === "words" && <Words key={m.core.project.id} />}{m && view === "trace" && <Trace key={m.core.project.id} />}{m && view === "matrix" && <Matrix key={m.core.project.id} />}{m && view === "table" && <Table key={m.core.project.id} />}
        {m && view === "clusters" && !s.flat.value && s.apart.value && <p class="failure" role="status">{s.clusterBy.value === "calls" ? "No file here calls another" : "No two files here change together"}, so there are no clusters to show.</p>}
        {s.failure.value && <p class="failure" role="alert">{s.failure.value} <button class="button" onClick={() => location.reload()}>Try again</button></p>}
        {!m && !s.failure.value && <p class="loading" role="status">Loading…</p>}
      </main>
      <Panel key={m?.core.project.id} />
    </div>
    <Dialogs />
  </>;
}

function Scene({ hidden }: { hidden: boolean }) {
  const box = useRef<HTMLDivElement>(null), gl = useRef<HTMLCanvasElement>(null), over = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    try { picture = new Picture(gl.current!, over.current!); }
    catch (error) {
      console.error(error);
      s.flat.value = true;
      return;
    }
    const fit = () => {
      const { width, height } = box.current!.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = Math.min(2, devicePixelRatio || 1), narrow = width < 700;
      const card = box.current!.querySelector<HTMLElement>(".controls:not(.shut)");
      const foot = box.current!.querySelector<HTMLElement>(".timeline"), corner = box.current!.getBoundingClientRect();
      picture!.stage.setInsets({ left: narrow || !card ? 0 : card.offsetWidth + 24, right: narrow ? 0 : 50, top: narrow ? 50 : 8, bottom: foot ? foot.offsetHeight + 24 : 8 });
      picture!.labels.covers = [...box.current!.querySelectorAll(".controls, .camera, .timeline")].map((el) => {
        const r = el.getBoundingClientRect();
        return [r.left - corner.left, r.top - corner.top, r.right - corner.left, r.bottom - corner.top];
      });
      picture!.stage.resize(width, height, ratio); picture!.labels.resize(width, height, ratio);
      picture!.refit();
      picture!.stage.redraw();
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box.current!); watch.observe(box.current!.querySelector(".scene-foot")!); addEventListener("resize", fit);
    refit.value = fit;
    const stop = effect(() => { picture!.stage.hidden = !is3D(s.view.value); picture!.stage.redraw(); });
    return () => { watch.disconnect(); removeEventListener("resize", fit); stop(); picture?.dispose(); picture = null; };
  }, []);
  return <div class="scene" ref={box} hidden={hidden}>
    <canvas ref={gl} tabIndex={0} role="application" aria-label={describe()} />
    <canvas ref={over} class="over" aria-hidden="true" />
    <Controls onResize={() => refit.value()} />
    <div class="scene-foot"><Hover /><Timeline /></div>
    <CameraButtons nudge={(turn, zoom) => picture?.stage.nudge(turn, zoom)} home={() => picture?.home()} />
  </div>;
}

function describe(): string {
  const m = s.model.value;
  return m ? `${m.core.project.name} as blocks, one for each file. Arrows move, plus and minus zoom, Q and E turn. The Table view has the same facts as text.` : "Loading";
}

/** What is under the pointer, always in the same place. */
function Hover() {
  const at = s.hover.value, m = s.model.value;
  if (!at || !m) return null;
  const f = at.func;
  return <p class="hover card">{f !== null && <><code>{m.funcName(f)}()</code><span class="note">{many(m.funcs.len[f], "line")}</span></>}
    <code>{m.files.path[at.file]}</code><span class="note">{many(m.files.lines[at.file], "line")}, {m.core.subsystems[m.groupOf(at.file)].label}</span></p>;
}

function keys(e: KeyboardEvent): void {
  if (e.defaultPrevented || s.dialog.value) return;
  const typing = (e.target as HTMLElement).matches?.("input, textarea, select");
  if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) { s.dialog.value = "search"; e.preventDefault(); return; }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "Escape") batch(() => {
    if (s.pathFrom.value !== null) s.pathFrom.value = null;
    else if (s.reached.value) s.reached.value = null;
    else if (s.route.value) { s.startRoute(null); s.select(null); }
    else if (s.word.value) s.selectWord(null);
    else if (s.place.value) s.select(null);
    else s.person.value = null;
  });
  else if (e.key === "?") s.dialog.value = "help";
  else if (e.key === "]" && s.route.value) s.goStop(s.route.value.at + 1);
  else if (e.key === "[" && s.route.value) s.goStop(s.route.value.at - 1);
  else if (/^[1-7]$/.test(e.key)) s.show(s.VIEWS[+e.key - 1]);
}
