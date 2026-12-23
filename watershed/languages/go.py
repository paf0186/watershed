"""Go: a method's owner is its receiver's type."""

from __future__ import annotations

import tree_sitter_go

from .base import Spec, Walker, text


class GoWalker(Walker):
    def function(self, node, ctx):
        receiver = node.child_by_field_name("receiver")
        if receiver is not None:
            kind = text(receiver).strip("()").split()[-1:]
            ctx.owner = kind[0].lstrip("*").split("[")[0] if kind else ""
            out = super().function(node, ctx)
            ctx.owner = ""
            return out
        return super().function(node, ctx)

    def callee(self, fn):
        if fn is not None and fn.type == "selector_expression":
            return (text(fn.child_by_field_name("field")),
                    text(fn.child_by_field_name("operand"))[:80])
        return super().callee(fn)


SPEC = Spec(
    name="go",
    extensions=(".go",),
    grammar=tree_sitter_go.language(),
    functions=frozenset({"function_declaration", "method_declaration"}),
    calls=frozenset({"call_expression"}),
    loops=frozenset({"for_statement"}),
    ifs=frozenset({"if_statement"}),
    branches=frozenset({"expression_case", "type_case", "communication_case"}),
    walker=GoWalker,
)
