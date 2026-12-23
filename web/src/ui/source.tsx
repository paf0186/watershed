import { signal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { Site } from "../data/model.ts";
import * as s from "../state.ts";

const KEEP = 60;
/** Served by `watershed serve`, which has the text of every project. */
const HERE = ["localhost", "127.0.0.1"].includes(location.hostname);
/** The text of files, the latest used last. */
const texts = signal<ReadonlyMap<string, string[] | null>>(new Map());
const coming = new Set<string>(), open = new Map<string, number>();

function keep(id: string, lines: string[] | null): void {
  const next = new Map(texts.value);
  next.delete(id); next.set(id, lines);
  for (const old of [...next.keys()]) if (next.size > KEEP && !open.has(old)) next.delete(old);
  texts.value = next;
}

/** Lines of a file at the indexed commit; undefined while on the way, null when they cannot be had. */
export function useLines(file: number): string[] | null | undefined {
  const m = s.model.value!, id = `${m.core.project.id}@${m.core.project.commit}/${m.files.path[file]}`;
  useEffect(() => {
    open.set(id, (open.get(id) ?? 0) + 1);
    // What could not be had is asked for again the next time that somebody opens it.
    if (m.core.project.private && !HERE) keep(id, null);  // nobody here could be given it
    else if (!texts.value.get(id) && !coming.has(id)) {
      const local = `source/${m.core.project.id}/${encodeURI(m.files.path[file])}`, raw = m.rawUrl(file);
      const from = async (url: string) => {
        const answer = await fetch(url);
        if (!answer.ok || (answer.headers.get("content-type") ?? "").includes("text/html")) throw new Error(url);
        return answer.text();
      };
      coming.add(id);
      (raw ? from(raw).catch(() => from(local)) : from(local))
        .then((text) => keep(id, text.split("\n")), () => keep(id, null))
        .finally(() => coming.delete(id));
    }
    return () => { const left = open.get(id)! - 1; if (left) open.set(id, left); else open.delete(id); };
  }, [id]);
  return texts.value.get(id);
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
  if (lines === null) return <p class="quiet">{m.core.project.private ? "This project's source is not public." : "The source could not be fetched."}{" "}
    {m.sourceUrl(file) && <a href={m.sourceUrl(file, from, to)} target="_blank" rel="noreferrer">Open it on GitHub</a>}{m.core.project.private && m.sourceUrl(file) && ", if you have access."}</p>;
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
