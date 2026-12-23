"""Shell scripts: every command name may be a function of this script or one it sources."""

from __future__ import annotations

import tree_sitter_bash

from ..model import COND, Call
from .base import Spec, Walker, text


class ShellWalker(Walker):
    def call(self, node, ctx):
        name = text(node.child_by_field_name("name"))
        args = [c for i, c in enumerate(node.children)
                if node.field_name_for_child(i) == "argument"]
        if name in (".", "source") and args:
            self.facts.imports.append(("", text(args[0]).strip('"').rsplit("/", 1)[-1], ""))
        elif name.replace("_", "").replace("-", "").isalnum():
            self.add_call(node, ctx, name)
            # Lustre's framework: `run_test 56a "..."` calls test_56a.
            if name == "run_test" and args:
                self.facts.calls.append(
                    Call(ctx.func, f"test_{text(args[0])}", node.start_point[0] + 1, ctx.flags))
        return None

    def other(self, node, ctx):
        if node.type == "list":  # a && b, a || b: the right side is conditional
            parts = node.named_children
            self.count_branch(ctx)
            return [(c, ctx if i == 0 else ctx.on(COND, node)) for i, c in enumerate(parts)]
        return None


SPEC = Spec(
    name="shell",
    extensions=(".sh", ".bash", ".ltsh"),
    grammar=tree_sitter_bash.language(),
    shebangs=("/bash", "/sh", "env bash", "env sh", "/ksh"),
    functions=frozenset({"function_definition"}),
    calls=frozenset({"command"}),
    loops=frozenset({"for_statement", "while_statement", "c_style_for_statement"}),
    branches=frozenset({"if_statement", "elif_clause", "else_clause", "case_item"}),
    walker=ShellWalker,
)
