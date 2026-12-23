"""Rust: impl blocks give methods their owner."""

from __future__ import annotations

import tree_sitter_rust

from .base import Spec, Walker, text


class RustWalker(Walker):
    def callee(self, fn):
        if fn is None:
            return "", ""
        if fn.type == "field_expression":
            return (text(fn.child_by_field_name("field")),
                    text(fn.child_by_field_name("value"))[:80])
        if fn.type == "scoped_identifier":
            return (text(fn.child_by_field_name("name")),
                    text(fn.child_by_field_name("path"))[:80])
        if fn.type == "generic_function":
            return self.callee(fn.child_by_field_name("function"))
        return super().callee(fn)

    def scope(self, node, ctx):
        # `impl Trait for Type`: the methods are Type's.
        name = text(node.child_by_field_name("type") or node.child_by_field_name("name"))
        inner = super().scope(node, ctx)
        for _, child_ctx in inner:
            child_ctx.owner = name.split("<")[0]
        return inner


SPEC = Spec(
    name="rust",
    extensions=(".rs",),
    grammar=tree_sitter_rust.language(),
    comments=frozenset({"line_comment", "block_comment"}),
    functions=frozenset({"function_item"}),
    calls=frozenset({"call_expression"}),
    loops=frozenset({"for_expression", "while_expression", "loop_expression"}),
    ifs=frozenset({"if_expression"}),
    branches=frozenset({"match_arm"}),
    scopes=frozenset({"impl_item", "trait_item"}),
    exits=frozenset({"return_expression", "break_expression", "continue_expression"}),
    walker=RustWalker,
)
