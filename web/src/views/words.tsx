import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CloudBy, CloudOf, Word } from "../data/words.ts";
import { WordScene } from "../scene/words.ts";
import * as s from "../state.ts";
import { Filters, Groups } from "../ui/controls.tsx";
import { Choose, Icon, many } from "../ui/parts.tsx";

const OF: [CloudOf, string][] = [["words", "Words in function names"], ["functions", "Functions"], ["files", "Files"]];
const BY: Record<CloudOf, [CloudBy, string][]> = {
  words: [],
  functions: [["callers", "More functions call it"], ["callees", "It calls more functions"], ["lines", "It is longer"]],
  files: [["callers", "It is called more"], ["callees", "It calls more"], ["lines", "It is longer"], ["changes", "It changes more often"]],
};
export let theWords: WordScene | null = null;

/** Clouds of words, one for each subsystem. */
export function Words() {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), under = useRef<HTMLDivElement>(null), card = useRef<HTMLElement>(null), scene = useRef<WordScene | null>(null);
  const [over, setOver] = useState<Word | null>(null), [open, setOpen] = useState(innerWidth > 760), m = s.model.value!, of = s.cloudOf.value;
  const fit = () => {
    const { width, height } = box.current!.getBoundingClientRect();
    if (width && height) scene.current?.resize(width, height, Math.min(2, devicePixelRatio || 1), open && width >= 700 ? card.current!.offsetWidth + 24 : 0, width >= 700 ? 58 : 0, width >= 700 ? 0 : 46);
  };
  useEffect(() => {
    theWords = scene.current = new WordScene(canvas.current!, under.current!, setOver);
    return () => { scene.current?.dispose(); theWords = scene.current = null; };
  }, []);
  useLayoutEffect(() => {
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [open]);
  useEffect(fit, []);
  return <div class="scene words" ref={box}>
    <div ref={under} aria-hidden="true" />
    <canvas ref={canvas} tabIndex={0} role="application" aria-label={`${m.core.project.name} as clouds of words. Arrows move, plus and minus zoom. The Table view has names as text.`} />
    <aside ref={card} class={`card controls${open ? "" : " shut"}`} aria-label="What the words are">
      <button class="controls-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide the key" : "Key and filters"}</button>
      {open && <>
        <Choose label="Words are" value={of} options={OF} onPick={(v) => { s.cloudOf.value = v; if (v === "functions" && s.cloudBy.value === "changes") s.cloudBy.value = "callers"; }} />
        {of !== "words" && <Choose label="Bigger means" value={s.cloudBy.value} options={BY[of]} onPick={(v) => { s.cloudBy.value = v; }} />}
        <Groups />
        <Filters />
      </>}
    </aside>
    <div class="scene-foot">{over && <p class="hover card">{describe(over)}</p>}</div>
    <div class="camera" role="group" aria-label="Zoom">
      <button class="icon-button" title="Nearer (+)" aria-label="Nearer" onClick={() => scene.current?.nudge(1.6)}><Icon name="plus" /></button>
      <button class="icon-button" title="Further (−)" aria-label="Further" onClick={() => scene.current?.nudge(0.6)}><Icon name="minus" /></button>
      <button class="icon-button" title="Show everything (H)" aria-label="Show everything" onClick={() => scene.current?.home()}><Icon name="home" /></button>
    </div>
  </div>;
}

function describe(w: Word) {
  const m = s.model.value!, by = s.cloudBy.value, group = m.core.subsystems[w.group].label;
  if (w.func === null && w.file === null) return <><code>{w.text}</code><span class="note">in {many(w.value, "function name")} of {group}</span></>;
  const what = by === "lines" ? many(w.value, "line") : by === "changes" ? many(w.value, "commit") : by === "callees" ? `calls ${many(w.value, w.func !== null ? "function" : "time")}`
    : w.func !== null ? many(w.value, "caller") : `called ${many(w.value, "time")}`;
  return <><code>{w.func !== null ? `${m.funcName(w.func)}()` : m.files.path[w.file!]}</code><span class="note">{what}</span>{w.func !== null && <code>{m.files.path[w.file!]}</code>}</>;
}
