import type { Model } from "./model.ts";

export interface Hit { file: number; func: number | null; score: number }

/** Files and functions whose name or path has all the words. Best first. */
export function search(model: Model, query: string, limit = 60): Hit[] {
  const words = query.trim().split(/[\s/]+/).filter(Boolean);
  if (!words.length) return [];
  const last = words[words.length - 1], hits: Hit[] = [];
  const loud = /[A-Z]/.test(query);
  const fold = (s: string) => (loud ? s : s.toLowerCase());
  const lastWord = fold(last), rest = words.slice(0, -1).map(fold);

  const paths = loud ? model.files.path : model.lowPaths, names = loud ? model.funcs.name : model.lowNames.all;
  const full = (f: number) => (loud ? model.funcName(f) : model.lowFullNames.all[f]);

  const nameScore = (name: string) => {
    const at = name.indexOf(lastWord);
    if (at < 0) return 0;
    if (name === lastWord) return 100;
    if (at === 0) return 70 + (20 * lastWord.length) / name.length;
    return (/[^a-z0-9]/i.test(name[at - 1]) ? 50 : 25) + (20 * lastWord.length) / name.length;
  };
  const context = (file: number) => {
    const path = paths[file];
    return rest.every((w) => path.includes(w));
  };
  const quiet = (file: number) => (model.files.kind[file] === 0 ? 0 : -12);

  for (let i = 0; i < model.nFiles; i++) {
    const name = fold(model.names[i]), stem = name.replace(/\.\w+$/, "");
    const score = Math.max(nameScore(name), nameScore(stem),
      paths[i].includes(lastWord) ? 12 : 0);
    if (score && context(i)) hits.push({ file: i, func: null, score: score + 4 + quiet(i) });
  }
  for (let f = 0; f < model.nFuncs; f++) {
    const score = Math.max(nameScore(names[f]), model.funcs.owner[f] ? nameScore(full(f)) : 0);
    if (!score) continue;
    const file = model.fileOf(f);
    const owned = rest.every((w) => paths[file].includes(w) || full(f).includes(w));
    if (owned) hits.push({ file, func: f, score: score + quiet(file) + Math.min(6, model.funcs.len[f] / 40) });
  }
  hits.sort((a, b) => b.score - a.score || model.names[a.file].length - model.names[b.file].length
    || a.file - b.file);
  return hits.slice(0, limit);
}
