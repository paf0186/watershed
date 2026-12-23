from watershed.languages import spec_for
from watershed.model import COND, DIRECT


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
