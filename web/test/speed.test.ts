import { describe, expect, test } from "vitest";
import { order } from "../src/data/rows.ts";
import { Pace } from "../src/scene/pace.ts";
import { Gradual } from "../src/spare.ts";

const run = (pace: Pace, ms: number | ((scale: number) => number), frames = 12) => {
  for (let i = 0; i < frames; i++) pace.frame(typeof ms === "number" ? ms : ms(pace.scale));
  return pace.scale;
};

describe("how many pixels are drawn while things move", () => {
  test("all of them on a machine that keeps up", () => expect(run(new Pace(), 16.7, 600)).toBe(1));
  test("fewer when frames come late, and no fewer than are needed", () => {
    const pace = new Pace();
    expect(run(pace, (scale) => 40 * scale ** 2, 60)).toBe(0.75);
  });
  test("all of them again when fewer did not help", () => {
    const pace = new Pace();
    expect(run(pace, 33.4)).toBe(0.75);
    expect(run(pace, 33.4)).toBe(1);
    expect(run(pace, 33.4, 600)).toBe(1);
  });
  test("one slow frame among quick ones changes nothing", () => {
    const pace = new Pace();
    for (let i = 0; i < 20; i++) { pace.frame(180); run(pace, 16.7, 11); }
    expect(pace.scale).toBe(1);
  });
  test("a machine that was only busy for a while gets all of them back", () => {
    const pace = new Pace();
    expect(run(pace, 50)).toBe(0.75);
    expect(run(pace, 16.7, 12 * 21)).toBe(1);
  });
});

describe("rows in order", () => {
  const rows = [4, 0, 3, 1, 2], values = [5, 7, 5, 0, -1];
  test("numbers, with equals as they came", () => {
    expect(order(rows, (i) => values[i], false)).toEqual([4, 3, 0, 2, 1]);
    expect(order(rows, (i) => values[i], true)).toEqual([1, 0, 2, 3, 4]);
  });
  test("texts, with the empty ones last both ways", () => {
    const names = ["b", "", "a", "B2", ""];
    expect(order([0, 1, 2, 3, 4], (i) => names[i], false)).toEqual([2, 0, 3, 1, 4]);
    expect(order([0, 1, 2, 3, 4], (i) => names[i], true)).toEqual([3, 0, 2, 1, 4]);
  });
  test("many texts, whatever the size of their letters", () => {
    const names = Array.from({ length: 5000 }, (_, i) => `${i % 2 ? "F" : "f"}unc_${String((i * 7919) % 5000).padStart(4, "0")}`);
    const sorted = order(names.map((_, i) => i), (i) => names[i], false).map((i) => names[i].toLowerCase());
    expect(sorted).toEqual([...sorted].sort());
    expect(new Set(sorted).size).toBe(5000);
  });
  test("nothing", () => expect(order([], () => 0, true)).toEqual([]));
});

test("what is made bit by bit is whole for whoever needs it, and made once", () => {
  let made = 0;
  const squares = new Gradual<number[]>([], 250, (i) => { made++; return i * i; });
  expect(squares.more()).toBe(true);
  expect(made).toBe(100);
  expect(squares.all).toHaveLength(250);
  expect(squares.all[249]).toBe(249 * 249);
  expect(squares.more()).toBe(false);
  expect(made).toBe(250);
});
