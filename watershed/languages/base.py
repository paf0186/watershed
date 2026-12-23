"""The walker every tree-sitter language shares.

A language is a Spec: which node types loop, branch, define and call.  Most need
nothing more; those with idioms of their own subclass Walker and override a hook.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

import tree_sitter as ts

from ..model import CLEANUP, COND, DIRECT, ERROR, LOOP, REFERENCE, Call, FileFacts, Func

ERROR_TEST = re.compile(
    r"\b(rc|ret|err|error|errno|result|status|failed|failure)\b"
    r"|IS_ERR|== *NULL|is None|^\(?\s*!"
)
CLEANUP_LABEL = re.compile(r"out|err|fail|clean|free|put|unlock|stop|release|done|exit", re.I)


@dataclass(frozen=True)
class Spec:
    name: str
    extensions: tuple[str, ...]
    grammar: object
    shebangs: tuple[str, ...] = ()
    comments: frozenset[str] = frozenset({"comment"})
    functions: frozenset[str] = frozenset()
    calls: frozenset[str] = frozenset()
    loops: frozenset[str] = frozenset()
    ifs: frozenset[str] = frozenset()  # have condition/consequence/alternative fields
    branches: frozenset[str] = frozenset()  # whole node is conditional (case, else, except)
    errors: frozenset[str] = frozenset()  # whole node is an error path (except, catch)
    cleanups: frozenset[str] = frozenset()
    scopes: frozenset[str] = frozenset()  # class-like: names nest under them
    exits: frozenset[str] = frozenset({"return_statement", "goto_statement", "raise_statement",
                                       "break_statement", "continue_statement",
                                       "throw_statement"})
    walker: type | None = field(default=None, compare=False)


@dataclass(slots=True)
class Ctx:
    func: int
    flags: int = 0
    ctrl: int = 0
    owner: str = ""

    def on(self, flag: int, node: ts.Node) -> Ctx:
        return Ctx(self.func, self.flags | flag, node.start_point[0] + 1, self.owner)


def text(node: ts.Node | None) -> str:
    return node.text.decode("utf-8", "replace") if node is not None else ""


class Walker:
    """Walks one file.  self.facts fills up as it goes."""

    def __init__(self, spec: Spec, path: str, src: bytes, options: dict):
        self.spec, self.src, self.options = spec, src, options
        self.facts = FileFacts(path=path, lang=spec.name)
        self.facts.funcs.append(Func("(top level)", 1, 1, kind="toplevel"))
        self.comment_lines: set[int] = set()

    # -- the driver ---------------------------------------------------------

    def run(self) -> FileFacts:
        parser = ts.Parser(ts.Language(self.spec.grammar))
        root = parser.parse(self.src).root_node
        # An explicit stack: generated or deeply nested code would blow Python's own.
        stack = [(root, Ctx(0))]
        while stack:
            node, ctx = stack.pop()
            todo = self.visit(node, ctx)
            if todo is None:
                todo = [(child, ctx) for child in node.named_children]
            stack.extend(reversed(todo))
        lines = self.src.split(b"\n")
        if lines and not lines[-1]:
            lines.pop()
        facts = self.facts
        facts.lines = len(lines)
        facts.comment = len(self.comment_lines)
        blank = sum(1 for n, line in enumerate(lines) if n not in self.comment_lines
                    and not line.strip())
        facts.code = facts.lines - facts.comment - blank
        facts.funcs[0].end = max(1, facts.lines)
        return facts

    def visit(self, node: ts.Node, ctx: Ctx) -> list[tuple[ts.Node, Ctx]] | None:
        """Record what node says; return the children to walk, or None for all."""
        spec, kind = self.spec, node.type
        if kind in spec.comments:
            self.comment(node)
            return []
        if kind in spec.functions:
            return self.function(node, ctx)
        if kind in spec.scopes:
            return self.scope(node, ctx)
        if kind in spec.calls:
            return self.call(node, ctx)
        if kind in spec.ifs:
            self.count_branch(ctx)
            return self.conditional(node, ctx)
        if kind in spec.loops:
            self.count_branch(ctx)
            return self.children(node, ctx.on(LOOP, node))
        if kind in spec.errors:
            self.count_branch(ctx)
            return self.children(node, ctx.on(COND | ERROR, node))
        if kind in spec.cleanups:
            return self.children(node, ctx.on(CLEANUP, node))
        if kind in spec.branches:
            self.count_branch(ctx)
            return self.children(node, ctx.on(COND, node))
        return self.other(node, ctx)

    # -- hooks --------------------------------------------------------------

    def other(self, node: ts.Node, ctx: Ctx):
        return None

    def children(self, node: ts.Node, ctx: Ctx) -> list[tuple[ts.Node, Ctx]]:
        return [(child, ctx) for child in node.named_children]

    def comment(self, node: ts.Node) -> None:
        # A comment after code on its line does not make it a comment line.
        first, last = node.start_point[0], node.end_point[0]
        start = self.src.rfind(b"\n", 0, node.start_byte) + 1
        if self.src[start:node.start_byte].strip():
            first += 1
        if node.end_point[1] == 0 and last > first:
            last -= 1
        self.comment_lines.update(range(first, last + 1))

    def function_name(self, node: ts.Node) -> str:
        return text(node.child_by_field_name("name"))

    def add_function(self, node: ts.Node, name: str, ctx: Ctx, **extra) -> Ctx:
        self.facts.funcs.append(
            Func(name, node.start_point[0] + 1, node.end_point[0] + 1,
                 owner=ctx.owner, **extra))
        return Ctx(len(self.facts.funcs) - 1, owner=ctx.owner)

    def function(self, node: ts.Node, ctx: Ctx):
        name = self.function_name(node)
        if not name:
            return None
        inner = self.add_function(node, name, ctx, kind="method" if ctx.owner else "function")
        return self.children(node, inner)

    def scope(self, node: ts.Node, ctx: Ctx):
        name = self.function_name(node)
        owner = f"{ctx.owner}.{name}" if ctx.owner and name else name or ctx.owner
        return self.children(node, Ctx(ctx.func, ctx.flags, ctx.ctrl, owner))

    def call(self, node: ts.Node, ctx: Ctx):
        name, recv = self.callee(node.child_by_field_name("function"))
        if name:
            self.add_call(node, ctx, name, recv)
        self.references(node.child_by_field_name("arguments"), ctx, name)
        return None

    def callee(self, fn: ts.Node | None) -> tuple[str, str]:
        return (text(fn), "") if fn is not None and fn.type == "identifier" else ("", "")

    def add_call(self, node: ts.Node, ctx: Ctx, name: str, recv: str = "", kind: int = DIRECT):
        self.facts.calls.append(
            Call(ctx.func, name, node.start_point[0] + 1, ctx.flags, ctx.ctrl, kind, recv))

    def references(self, args: ts.Node | None, ctx: Ctx, to: str = "") -> None:
        """Names passed as arguments may be functions; resolve.py keeps those that are."""
        for arg in args.named_children if args is not None else []:
            self.reference(arg, ctx, to)

    def reference(self, node: ts.Node | None, ctx: Ctx, to: str = "") -> None:
        """`to` is the function it was passed to: a thread starter makes it an entry point."""
        if node is not None and node.type == "identifier":
            self.add_call(node, ctx, text(node), kind=REFERENCE)
            self.facts.calls[-1].to = to

    def count_branch(self, ctx: Ctx) -> None:
        self.facts.funcs[ctx.func].branches += 1

    def conditional(self, node: ts.Node, ctx: Ctx):
        """The test runs always; the arms only sometimes, and some are error paths."""
        test = node.child_by_field_name("condition")
        out = []
        for i, child in enumerate(node.children):
            if not child.is_named:
                continue
            field_name = node.field_name_for_child(i)
            if field_name == "condition":
                out.append((child, ctx))
            else:
                flag = COND
                if field_name == "consequence" and self.is_error_arm(test, child):
                    flag |= ERROR
                out.append((child, ctx.on(flag, node)))
        return out

    def is_error_arm(self, test: ts.Node | None, arm: ts.Node) -> bool:
        """`if (rc) return rc;`: the test names an error and the arm leaves."""
        return bool(ERROR_TEST.search(text(test))) and self.leaves(arm)

    def leaves(self, arm: ts.Node) -> bool:
        last = arm
        if arm.type not in self.spec.exits and arm.named_children:
            body = [c for c in arm.named_children if c.type not in self.spec.comments]
            last = body[-1] if body else arm
        return last.type in self.spec.exits
