import { signal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { Site } from "../data/model.ts";
import * as s from "../state.ts";

const texts = signal<Record<string, string[] | null>>({});

/** Lines of a file at the indexed commit; undefined while on the way, null when they cannot be had. */
export function useLines(file: number): string[] | null | undefined {
  const m = s.model.value!, id = `${m.core.project.id}@${m.core.project.commit}/${m.files.path[file]}`;
  useEffect(() => {
    if (id in texts.value) return;
    const local = `source/${m.core.project.id}/${encodeURI(m.files.path[file])}`, raw = m.rawUrl(file);
    const from = async (url: string) => {
      const answer = await fetch(url);
      if (!answer.ok || (answer.headers.get("content-type") ?? "").includes("text/html")) throw new Error(url);
      return answer.text();
    };
    (raw ? from(raw).catch(() => from(local)) : from(local))
      .then((text) => { texts.value = { ...texts.value, [id]: text.split("\n") }; })
      .catch(() => { texts.value = { ...texts.value, [id]: null }; });
  }, [id]);
  return texts.value[id];
}

const WORDS = new Set(("if else for while do switch case default return goto break continue static struct const int void char "
  + "unsigned long bool enum union typedef inline extern sizeof def class import from as in is not and or None True False "
  + "try except finally raise with yield lambda pass async await fn let mut pub impl use match function var new this null "
  + "true false then fi elif esac done local export func package type interface").split(" "));
const TOKEN = /(\/\*.*?(?:\*\/|$)|\/\/.*$|#(?=\s|!).*$)|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?)|([A-Za-z_]\w*)|(\s+|.)/g;

/** A stretch of source. The names of functions it calls are links to them. */
export function Source({ file, from, to, sites, mark }: { file: number; from: number; to: number; sites: Site[]; mark?: number }) {
  const lines = useLines(file), box = useRef<HTMLDivElement>(null), m = s.model.value!;
  const calls = useMemo(() => {
    const by = new Map<string, Site>();
    for (const site of sites) if (site.targets.length) by.set(`${site.line} ${site.name.split(".").pop()}`, site);
    return by;
  }, [sites]);
  useEffect(() => {
    if (mark && lines) box.current?.querySelector("[data-mark]")?.scrollIntoView({ block: "center" });
  }, [mark, !!lines]);
  if (lines === undefined) return <p class="quiet">Fetching the source…</p>;
  if (lines === null) return <p class="quiet">The source could not be fetched.{" "}
    {m.sourceUrl(file) && <a href={m.sourceUrl(file, from, to)} target="_blank" rel="noreferrer">Open it on GitHub</a>}</p>;
  let comment = false;
  return <div class="source" ref={box} tabIndex={0} role="region" aria-label={`Source of ${m.names[file]}, lines ${from} to ${to}`}>
    <pre>{lines.slice(from - 1, Math.min(to, from + 1500)).map((line, i) => {
      const at = from + i, out = [];
      if (/^\s*\/\*/.test(line)) comment = true;
      if (comment) out.push(<span class="tok-comment">{line}</span>);
      else for (const [whole, note, string, word] of line.matchAll(TOKEN)) {
        const site = word ? calls.get(`${at} ${word}`) : undefined;
        if (site) out.push(<button class="tok-call" title={site.targets.length > 1 ? `One of ${site.targets.length} functions` : m.files.path[m.fileOf(site.targets[0])]}
          onClick={() => s.selectFunc(site.targets[0])}>{word}</button>);
        else if (note) out.push(<span class="tok-comment">{whole}</span>);
        else if (string) out.push(<span class="tok-string">{whole}</span>);
        else if (word && WORDS.has(word)) out.push(<span class="tok-word">{whole}</span>);
        else out.push(whole);
      }
      if (line.includes("*/")) comment = false;
      return <div class="line" key={at} data-mark={at === mark ? "" : undefined}><span class="line-no" aria-hidden="true">{at}</span><span class="line-text">{out}{"\n"}</span></div>;
    })}</pre></div>;
}
