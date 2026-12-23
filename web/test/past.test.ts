import { expect, test } from "vitest";
import { bands, monthName, months, past, peopleOf, workOf } from "../src/data/past.ts";
import { demo } from "./fixture.ts";

const m = demo(), [ANN, BO] = [0, 1], [MAIN, IO, LOCK, DISK] = [2, 3, 4, 5];

test("commits, lines and people for each file", () => {
  const p = past(m, null, null);
  expect([p.commits[IO], p.lines[IO], p.last[IO]]).toEqual([5, 901, 11]);
  expect([p.main[IO], p.main[DISK], p.main[0]]).toEqual([ANN, BO, -1]);
  expect([p.last[0], p.age[0]]).toEqual([-1, -1]);
});

test("one line swept through every file hardly makes the code newer", () => {
  const p = past(m, null, null);
  expect(p.age[IO]).toBeLessThan(0.1);
  expect(p.age[DISK]).toBeGreaterThan(8);
  expect(p.age[MAIN]).toBeCloseTo(11, 3);  // where nothing else happened, it is all there is
});

test("a person's share of each file", () => {
  const p = past(m, null, BO);
  expect(p.share[DISK]).toBeCloseTo(1501 / 1801, 3);
  expect(p.share[MAIN]).toBeCloseTo(1, 1);
  expect(p.share[0]).toBe(0);
});

test("only the chosen months count", () => {
  const p = past(m, [0, 5], null);
  expect([p.lines[DISK], p.main[DISK], p.commits[MAIN]]).toEqual([300, ANN, 0]);
  expect(peopleOf(m, () => true, [0, 5]).map((x) => x.who)).toEqual([ANN]);
});

test("the months and their names", () => {
  expect([...months(m, null)].slice(0, 3)).toEqual([4, 1, 2]);
  expect(months(m, BO)[0]).toBe(0);
  expect([monthName(m, 0), monthName(m, 11), monthName(m, 12)]).toEqual(["Jan 2020", "Dec 2020", "Jan 2021"]);
});

test("the bands of a block run from old at the bottom to new at the top", () => {
  const b = bands(m), disk = [...b.subarray(DISK * 48, DISK * 48 + 48)];
  expect(disk).toEqual([...disk].sort((x, y) => x - y));
  expect(new Set(disk).size).toBeGreaterThan(1);
});

test("what one person worked on, and who else is in the same files", () => {
  const w = workOf(m, ANN, null);
  expect(w.files.map((x) => x.file)).toEqual([IO, LOCK, DISK]);
  expect([w.lines, w.commits, w.first, w.last]).toEqual([1600, 7, 0, 2]);
  expect(w.near).toEqual([{ who: BO, lines: 1 + 1 + 300 }]);
  expect(workOf(m, ANN, [6, 12]).last).toBe(-1);
});
