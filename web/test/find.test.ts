import { expect, test } from "vitest";
import { Model } from "../src/data/model.ts";
import { search } from "../src/data/search.ts";
import { readTraces } from "../src/data/stack.ts";
import { calls, core, demo, F } from "./fixture.ts";

const m = demo();
const found = (query: string) => search(m, query).map((h) => (h.func === null ? m.files.path[h.file] : m.funcName(h.func)));
const frames = (text: string) => readTraces(m, text).map((t) => t.frames.map((f) => (f.func === null ? `?${f.name}` : m.key(m.fileOf(f.func), f.func))));

test("the exact name comes first", () => {
  expect(found("io_write")[0]).toBe("io_write");
  expect(found("run")[0]).toBe("Cli.run");
  expect(found("lock")[0]).toBe("core/lock.c");
});

test("words before the last narrow the path", () => {
  expect(found("store write")).toEqual(["net_write", "disk_write"]);
  expect(found("app/main").slice(0, 2)).toEqual(["app/main.c", "main"]);
  expect(found("store io_write")).toEqual([]);
});

test("tests come after code, capitals count, and no words find nothing", () => {
  expect(found("write").at(-1)).toBe("test_write");
  expect(found("Io_write")).toEqual([]);
  expect([found(""), found("  ")]).toEqual([[], []]);
});

test("a kernel oops, innermost first, without the guesses", () => {
  const text = `[ 1234.5] BUG: unable to handle page fault
[ 1234.5] RIP: 0010:disk_write+0x10/0x90 [store]
[ 1234.5] Call Trace:
[ 1234.5]  <TASK>
[ 1234.5]  disk_write.isra.0+0x10/0x90 [store]
[ 1234.5]  ? io_log+0x1/0x2 [core]
[ 1234.5]  io_submit+0x20/0x40 [core]
[ 1234.5]  ksys_write+0x5f/0xe0
[ 1234.5]  </TASK>`;
  expect(frames(text)).toEqual([["store/disk.c::disk_write", "core/io.c::io_submit", "?ksys_write"]]);
});

test("a Python traceback is turned round, and its file tells two mains apart", () => {
  const text = `Traceback (most recent call last):
  File "/home/x/app/cli.py", line 102, in main
    Cli().run()
  File "/home/x/app/cli.py", line 112, in run
    raise ValueError
ValueError`;
  expect(frames(text)).toEqual([["app/cli.py::Cli.run", "app/cli.py::main"]]);
});

test("gdb, drgn and crash", () => {
  expect(frames("#0  disk_write (b=0x0) at store/disk.c:190\n#1  0x00007f in io_submit (r=1) at core/io.c:150")).toEqual([["store/disk.c::disk_write", "core/io.c::io_submit"]]);
  expect(frames("#0  disk_write (store/disk.c:190:4)\n#1  io_submit (core/io.c:150:2)")).toEqual([["store/disk.c::disk_write", "core/io.c::io_submit"]]);
  expect(frames(" #3 [ffffc90000d3bd50] lock_take at ffffffffc0a1b2c3 [core]")).toEqual([["core/lock.c::lock_take"]]);
});

test("a plain list of names, and two traces in one paste", () => {
  expect(frames("disk_write\nio_submit()\n-> io_write")).toEqual([["store/disk.c::disk_write", "core/io.c::io_submit", "core/io.c::io_write"]]);
  const two = readTraces(m, "first task\nlock_take+0x1/0x2\n\nsecond task\nio_write+0x1/0x2");
  expect(two.map((t) => t.title)).toEqual(["first task", "second task"]);
});

test("text without a trace has none", () => {
  expect(frames("")).toEqual([]);
  expect(frames("The disk is full, so nothing was written.")).toEqual([]);
});

test("a name that several functions share says so", () => {
  const [frame] = readTraces(m, "main+0x1/0x2")[0].frames;
  expect(frame.others).toBe(1);
  expect([F.main, F.pyMain]).toContain(frame.func);
});

test("a frame's path decides between functions of one name", () => {
  const two = core();
  two.funcs.name[F.net] = "disk_write";
  two.files.path[5] = "old/store/io.c"; two.files.path[6] = "store/io.c";
  const model = new Model(two);
  model.setCalls(calls());
  const at = (path: string) => readTraces(model, `#0  0x00 in disk_write (x=1) at ${path}:12`)[0].frames[0];
  expect(at("store/io.c")).toMatchObject({ func: F.net, others: 0 });
  expect(at("/build/old/store/io.c")).toMatchObject({ func: F.disk, others: 0 });
  expect(at("elsewhere/io.c").others).toBe(1);
});
