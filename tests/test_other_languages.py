from watershed.languages import spec_for
from watershed.model import COND, DIRECT, EXTERNAL, REFERENCE


def test_shell(index):
    ix = index({
        "tests/framework.sh": "error() { exit 1; }\ndo_it() { true; }\n",
        "tests/sanity.sh": ". framework.sh\ntest_1a() {\n\tdo_it || error no\n}\n"
                           'run_test 1a "one"\n',
    })
    assert ix.calls("test_1a") == {"do_it": (DIRECT, 0), "error": (DIRECT, COND)}
    assert ix.calls("(top level)", "sanity.sh")["test_1a"] == (DIRECT, 0)


def test_javascript(index):
    ix = index({"util.js": "export function help() {}\n",
                "a.js": "import { help } from './util.js';\nconst go = () => { help(); };\n"
                        "class V { draw() { this.line(); } line() {} }\n"})
    assert ix.calls("go") == {"help": (DIRECT, 0)}
    assert ix.calls("V.draw") == {"V.line": (DIRECT, 0)}


def test_rust(index):
    ix = index({"a.rs": "struct S;\nimpl S { fn new() -> S { S } fn go(&self) { self.leaf() }"
                        " fn leaf(&self) {} }\nfn main() { S::new(); }\n"})
    assert ix.calls("S.go") == {"S.leaf": (DIRECT, 0)}
    assert ix.calls("main") == {"S.new": (DIRECT, 0)}


def test_go(index):
    ix = index({"a.go": "package a\nfunc help() {}\nfunc (s *Server) Run() { help() }\n"})
    assert ix.calls("Server.Run") == {"help": (DIRECT, 0)}


def test_language_from_the_first_line():
    assert spec_for("bin/tool", b"#!/usr/bin/env python3\n").name == "python"
    assert spec_for("bin/tool", b"#!/bin/bash\n").name == "shell"
    assert spec_for("README", b"hello\n") is None
    assert spec_for(".gitignore", b"") is None


def test_typescript(index):
    ix = index({
        "src/util.ts": "export function help(n: number): void {}\n"
                       "export default class Pen { draw = (): void => { help(1); } }\n",
        "src/view/panel.tsx": "import * as util from '../util';\n"
                              "import { help as aid } from '../util.js';\n"
                              "import { useState } from 'react';\n"
                              "function close() {}\n"
                              "function Row(p: { n: number }) { return <p>{p.n}</p>; }\n"
                              "export const Panel = () => { useState(0); util.help(1);\n"
                              "  return <Row n={1} onClick={close} />; };\n"
                              "function other() { aid(2); }\n",
    })
    assert ix.calls("Pen.draw") == {"help": (DIRECT, 0)}
    assert ix.calls("other") == {"help": (DIRECT, 0)}
    calls = ix.calls("Panel")
    assert calls["help"] == calls["Row"] == (DIRECT, 0)
    assert calls["close"][0] == REFERENCE and calls["useState"][0] == EXTERNAL
    assert ix.graph.includes == [(1, 0)]


def test_two_methods_of_one_name_keep_their_own_calls(index):
    ix = index({"a.py": "class A:\n    @property\n    def x(self):\n        return one()\n\n"
                        "    @x.setter\n    def x(self, v):\n        two()\n        two()\n\n\n"
                        "def one():\n    pass\n\n\ndef two():\n    pass\n"})
    funcs, sites = ix.graph.funcs, ix.graph.sites
    found = {funcs[a].start: [funcs[b].name for c, b, *_ in sites if c == a] for a, *_ in sites}
    assert found == {3: ["one"], 7: ["two", "two"]}
