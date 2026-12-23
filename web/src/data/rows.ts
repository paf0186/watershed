/** Room for a row's number beside what it is sorted by, in one number that sorts fast. */
const ROOM = 2 ** 21;

/**
 * Rows in order of a value each. Rows with the same value stay in the order they came in, and
 * those without a text go last whichever way the order runs.
 */
export function order(rows: number[], value: (row: number) => number | string, down: boolean): number[] {
  const values = rows.map(value), sign = down ? -1 : 1;
  let at: (i: number) => number = (i) => sign * (values[i] as number);
  if (values.some((v) => typeof v === "string")) {
    // Comparing texts is slow, so each different one is placed once.
    const all = [...new Set(values as string[])], texts = all.length < 2000 ? all.sort(new Intl.Collator().compare) : plain(all), place = new Map(texts.map((text, i) => [text, i]));
    at = (i) => (values[i] === "" ? ROOM : sign * place.get(values[i] as string)!);
  }
  const keys = Float64Array.from(rows, (_, i) => at(i) * ROOM + i).sort();
  return Array.from(keys, (k) => rows[((k % ROOM) + ROOM) % ROOM]);
}

/** By their small letters: near enough for names in code, and many times faster than the rules of a language. */
function plain(texts: string[]): string[] {
  const low = new Map<string, string[]>();
  for (const text of texts) { const id = text.toLowerCase(), list = low.get(id); if (list) list.push(text); else low.set(id, [text]); }
  return [...low.keys()].sort().flatMap((id) => low.get(id)!.sort());
}
