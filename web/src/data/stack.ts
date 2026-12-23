import type { Model } from "./model.ts";

export interface Frame {
  text: string;
  name: string;
  file: string;
  line: number;
  func: number | null;
  /** Other functions with this name, when the trace does not say which. */
  others: number;
}

export interface Trace { title: string; frames: Frame[] }

const FORMS: RegExp[] = [
  // Kernel oops, /proc/*/stack, crash: ll_file_write+0x12/0x340 [lustre]
  /(?<name>[A-Za-z_][\w.]*)\+0x[0-9a-f]+\/0x[0-9a-f]+(?:\s+\[(?<module>[\w-]+)\])?/,
  // Python: File "pkg/mod.py", line 10, in func
  /File "(?<file>[^"]+)", line (?<line>\d+), in (?<name>[\w<>.]+)/,
  // drgn: #3  ll_file_write (lustre/llite/file.c:123:4)
  /^\s*#?\d+\s+(?<name>[A-Za-z_][\w.]*)\s+\((?<file>[^\s():]+\.\w+):(?<line>\d+)/,
  // gdb: #1  0x0000 in ll_file_write (iocb=0x0) at file.c:123
  /^\s*#\d+\s+(?:0x[0-9a-f]+ in )?(?<name>[A-Za-z_][\w.:]*)\s*\(.*?\)(?:\s+at\s+(?<file>[^\s:]+):(?<line>\d+))?/,
  // crash bt: #3 [ffffc90000d3bd50] ll_file_write at ffffffffc0a1 [lustre]
  /^\s*#\d+\s+\[[0-9a-f]+\]\s+(?<name>[A-Za-z_][\w.]*) at [0-9a-f]+/,
  // JavaScript and Rust: at name (file.js:1:2)
  /^\s*at\s+(?<name>[\w$.<>]+)\s+\((?<file>[^():]+):(?<line>\d+)/,
];
/** A trace may also be a plain list of names, one on each line. */
const BARE = /^\s*(?:(?:[-=]*>|[-*→])\s*)?(?<name>[A-Za-z_][\w.]*)(?:\(\))?\s*$/;

/** The compiler's copies of a function: ll_file_write.isra.0, .cold, .constprop.3. */
const plain = (name: string) => name.replace(/\.(isra|cold|constprop|part|llvm|lto_priv)(\.\d+)*/g, "");

/** Read one or more stack traces, innermost frame first as they are printed. */
export function readTraces(model: Model, input: string): Trace[] {
  const traces: Trace[] = [];
  const lines = input.split("\n"), bare = !lines.some((l) => FORMS.some((form) => form.test(l)));
  let now: Trace | null = null, before = "";
  const python = /File "[^"]+", line \d+, in /.test(input);
  for (const raw of lines) {
    const line = raw.replace(/^\s*(?:\[\s*[\d.]+\]|<\d>|\w{3} +\d+ [\d:]+ \S+ kernel:)\s*/, "");
    let found: RegExpExecArray | null = null;
    for (const form of FORMS) if ((found = form.exec(line))) break;
    if (!found && bare) found = BARE.exec(line);
    if (!found) {
      // Any other text ends a trace; the last line before a trace is its title.
      const text = line.trim();
      if (!python && text && !/^(Call Trace|<\/?(TASK|IRQ|NMI)>|Code:|R[A-Z0-9]{2}:)/.test(text))
        now = null;
      if (text.startsWith("Traceback")) now = null;
      if (text && !/^(Call Trace|Traceback|<)/.test(text)) before = text.slice(0, 120);
      continue;
    }
    if (/^\s*\?/.test(line) || /^RIP:|^pc :|^lr :/.test(line)) continue;  // a guess, or the first frame again
    const { name = "", file = "", line: at = "0" } = found.groups ?? {};
    if (!now) { traces.push(now = { title: before, frames: [] }); before = ""; }
    now.frames.push({ text: line.trim(), name: plain(name), file, line: +at, ...resolve(model, plain(name), file) });
  }
  if (python) for (const t of traces) t.frames.reverse();
  return traces.filter((t) => t.frames.length);
}

/** How many names two paths share, from the end; a little more when they are the same. */
function alike(a: string, b: string): number {
  if (a === b) return Infinity;
  const x = a.split("/").reverse(), y = b.split("/").reverse(), end = x.findIndex((part, i) => part !== y[i]);
  return end < 0 ? x.length : end;
}

function resolve(model: Model, name: string, file: string): { func: number | null; others: number } {
  let found = model.named(name);
  if (file && found.length > 1) {
    const near = found.map((f) => alike(model.files.path[model.fileOf(f)], file.replace(/^\.?\//, "")));
    const best = Math.max(...near);
    if (best) found = found.filter((_, i) => near[i] === best);
  }
  // Prefer code over tests, then the one that most callers know.
  found = [...found].sort((a, b) => model.files.kind[model.fileOf(a)] - model.files.kind[model.fileOf(b)]
    || model.callerCounts.all[b] - model.callerCounts.all[a]);
  return { func: found[0] ?? null, others: Math.max(0, found.length - 1) };
}
