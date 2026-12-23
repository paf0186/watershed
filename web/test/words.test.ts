import { expect, test } from "vitest";
import { cloudWords, company, nameWords, split, using } from "../src/data/words.ts";
import { cloud, territories, type Ink } from "../src/scene/cloud.ts";
import { demo, every, F } from "./fixture.ts";

const m = demo(), code = every(m, (f) => m.files.kind[f] === 0);

test("names fall apart into words", () => {
  expect(split("ll_file_getAttr2")).toEqual(["ll", "file", "attr"]);
  expect(split("HTTPServerError")).toEqual(["http", "server", "error"]);
  expect(split("is_a_x")).toEqual([]);
  expect(nameWords(m)[F.run]).toEqual(["cli", "run"]);
});

test("a subsystem's words are the ones it uses more than the others", () => {
  const words = cloudWords(m, "words", "callers", code), of = (g: number) => words.filter((w) => w.group === g).map((w) => w.text);
  expect(of(1)).toContain("lock");
  expect(of(2)[0]).toBe("disk");
  expect(of(3)).toEqual([]);  // tests are not shown
  for (const w of words) expect(w.size > 0 && w.size <= 1).toBe(true);
});

test("functions and files by the number that was asked for", () => {
  const functions = cloudWords(m, "functions", "callers", code);
  expect(functions.find((w) => w.func === F.io)?.value).toBe(2);
  expect(functions.some((w) => w.func === F.log)).toBe(false);
  const files = cloudWords(m, "files", "lines", code);
  expect(files.filter((w) => w.group === 2).map((w) => [w.text, w.value])).toEqual([["disk.c", 1200], ["net.c", 90]]);
  expect(cloudWords(m, "files", "changes", code).find((w) => w.file === 5)?.value).toBe(7);
});

test("what uses a word, and what goes with it", () => {
  expect(using(m, "write", code)[0]).toBe(F.app);
  expect(using(m, "write", code)).not.toContain(F.test);
  expect(using(m, "nothing", code)).toEqual([]);
  expect(company(m, "write", every(m)).map((w) => w.text)).not.toContain("write");
});

test("each part of the page is about as large as its share", () => {
  const seeds = [{ x: 200, y: 200, share: 0.6 }, { x: 700, y: 300, share: 0.3 }, { x: 500, y: 800, share: 0.1 }];
  const owner = territories(seeds, 1000, 1000, 10), used = owner.filter((k) => k >= 0).length;
  seeds.forEach((s, k) => expect(owner.filter((o) => o === k).length / used).toBeCloseTo(s.share, 1));
});

const ink = (text: string): Ink => ({ w: text.length * 0.55, up: 0.7, down: 0.2 });
const many = Array.from({ length: 160 }, (_, i) => ({ text: `word${i}`, group: i % 4, size: (1 - (i >> 2) / 41) ** 2, level: ((i * 7) % 10) / 10, file: null, func: null, value: 1 }));
const groups = [0, 1, 2, 3].map((group) => ({ group, rank: group / 3, weight: 1 + group * 3, title: { lines: ["Name"], w: 90, h: 26 } }));
const made = cloud(many, groups, 1.6, ink, 30, 10);

test("no two words of a cloud overlap, and none lies on a name", () => {
  const boxes = [...made.placed, ...made.regions.flatMap((r) => (r.title ? [{ x: r.title.x, y: r.title.y, w: 90, h: 26 }] : []))];
  expect(made.placed.length).toBeGreaterThan(120);
  for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    expect(Math.abs(a.x - b.x) + 0.01 >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) + 0.01 >= (a.h + b.h) / 2).toBe(true);
  }
});

test("words stay in their own part, and the ones that call others are higher up", () => {
  for (const p of made.placed) for (const side of [-0.5, 0.5]) {
    const c = Math.floor((p.x + p.w * side) / made.cell), r = Math.floor(p.y / made.cell);
    expect(made.owner[r * made.cols + c]).toBe(many[p.word].group);
  }
  const at = (g: number) => made.regions.find((r) => r.group === g)!.y;
  expect(at(3)).toBeLessThan(at(0));
});

test("a cloud is the same each time, and an empty one is empty", () => {
  expect(cloud(many, groups, 1.6, ink, 30, 10).placed).toEqual(made.placed);
  expect(cloud([], [], 1.6, ink, 30, 10).placed).toEqual([]);
});
