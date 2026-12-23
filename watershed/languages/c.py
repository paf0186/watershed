"""C, with the kernel's idioms: ops tables, goto cleanup, for_each macros."""

from __future__ import annotations

import re

import tree_sitter_c

from ..model import CLEANUP, INDIRECT, LOOP, Assign, Call
from .base import CLEANUP_LABEL, Ctx, Spec, Walker, text

CALL_IN_MACRO = re.compile(rb"\b([A-Za-z_]\w*)\s*\(")
NOT_CALLS = {"if", "while", "for", "switch", "sizeof", "typeof", "__typeof__", "defined",
             "return", "do", "__attribute__", "offsetof", "__builtin_offsetof"}
# Macros that leave the function, so the arm holding one leaves too.
LEAVING = {"GOTO", "RETURN", "RETURN_EXIT", "LBUG"}


class CWalker(Walker):
    def visit(self, node, ctx):
        kind = node.type
        if kind == "compound_statement":
            return self.block(node, ctx)
        if kind == "labeled_statement":
            return self.children(node, self.label(node, ctx))
        if kind == "init_declarator":
            return self.initialiser(node, ctx)
        if kind == "initializer_pair":
            return self.pair(node, ctx)
        if kind == "assignment_expression":
            return self.assignment(node, ctx)
        if kind == "preproc_function_def":
            return self.macro(node, ctx)
        elif kind == "preproc_include":
            path = text(node.child_by_field_name("path")).strip('<>"')
            self.facts.imports.append(("", path, ""))
            return []
        elif kind == "identifier":
            label = node.parent.type == "case_statement" \
                and node.parent.child_by_field_name("value") == node
            self.token(node, ctx, label)
        return super().visit(node, ctx)

    # -- definitions --------------------------------------------------------

    def function(self, node, ctx):
        declarator = node.child_by_field_name("declarator")
        while declarator is not None and declarator.type != "function_declarator":
            declarator = declarator.child_by_field_name("declarator") or next(
                (c for c in declarator.named_children if "declarator" in c.type), None)
        name = declarator and declarator.child_by_field_name("declarator")
        while name is not None and name.type == "parenthesized_declarator":
            name = name.named_children[0] if name.named_children else None
        if name is None or name.type != "identifier":
            return None
        static = any(c.type == "storage_class_specifier" and c.text == b"static"
                     for c in node.children)
        inner = self.add_function(node, text(name), ctx, static=static)
        body = node.child_by_field_name("body")
        return [(body, inner)] if body is not None else []

    def macro(self, node, ctx):
        """A function-like macro's body is raw text; pick the calls out of it."""
        name = text(node.child_by_field_name("name"))
        inner = self.add_function(node, name, ctx, kind="macro")
        body = node.child_by_field_name("value")
        if body is not None:
            seen = set()
            for match in CALL_IN_MACRO.finditer(body.text):
                called = match[1].decode()
                if called not in NOT_CALLS and called != name and called not in seen:
                    seen.add(called)
                    line = body.start_point[0] + 1 + body.text.count(b"\n", 0, match.start())
                    self.facts.calls.append(Call(inner.func, called, line))
        return []

    # -- statements ---------------------------------------------------------

    def block(self, node, ctx):
        """Statements in order: `list_for_each(...) {}` loops, and `out:` starts cleanup."""
        out, here, loop_at = [], ctx, None
        for child in node.named_children:
            if child.type in self.spec.comments:
                self.comment(child)
                continue
            use = here
            if loop_at is not None:
                use = here.on(LOOP, loop_at)
                self.count_branch(ctx)
                loop_at = None
            if child.type == "labeled_statement":
                here = self.label(child, here)
                use = here
            elif child.type == "expression_statement" and self.is_loop_macro(child):
                loop_at = child
            out.append((child, use))
        return out

    def is_loop_macro(self, statement) -> bool:
        """`list_for_each_entry(a, b, c) { ... }` parses as a call, then a block."""
        call = statement.named_children[0] if statement.named_children else None
        return (call is not None and call.type == "call_expression"
                and b"for_each" in call.text.split(b"(", 1)[0]
                and not statement.text.rstrip().endswith(b";"))

    def label(self, node, ctx: Ctx) -> Ctx:
        name = text(node.child_by_field_name("label"))
        return ctx.on(CLEANUP, node) if CLEANUP_LABEL.search(name) else ctx

    def leaves(self, arm):
        if super().leaves(arm):
            return True
        last = arm
        if arm.type == "compound_statement" and arm.named_children:
            last = arm.named_children[-1]
        head = last.text.lstrip().split(b"(", 1)[0].strip(b" ;").decode("utf-8", "replace")
        return head in LEAVING

    # -- calls and tables ---------------------------------------------------

    def call(self, node, ctx):
        fn = node.child_by_field_name("function")
        args = node.child_by_field_name("arguments")
        if fn is None:
            return None
        if fn.type == "field_expression":
            field = fn.child_by_field_name("field")
            self.add_call(node, ctx, text(field), text(fn.child_by_field_name("argument")),
                          INDIRECT)
        elif fn.type == "identifier" and text(fn) not in NOT_CALLS:
            name = text(fn)
            handler = self.options.get("handler_macro")
            if handler and handler.fullmatch(name) and args is not None:
                self.handler(node, args)
                return []
            self.add_call(node, ctx, name)
        self.references(args, ctx, text(fn))
        return None

    def handler(self, node, args) -> None:
        """`TGT_OST_HDL(flags, OST_READ, tgt_brw_read)`: which function serves a message."""
        names = [text(a) for a in args.named_children if a.type == "identifier"]
        message = next((n for n in names if self.options["message"].fullmatch(n)), None)
        if message and names.index(message) + 1 < len(names):
            self.facts.handlers.append(
                (message, names[names.index(message) + 1], node.start_point[0] + 1))

    def token(self, node, ctx, is_case: bool) -> None:
        pattern = self.options.get("message")
        if pattern and ctx.func and pattern.fullmatch(text(node)):
            self.facts.tokens.append((ctx.func, text(node), node.start_point[0] + 1, is_case))

    def reference(self, node, ctx, to=""):
        super().reference(self.function_value(node), ctx, to)

    @staticmethod
    def function_value(node):
        """The identifier in `fn`, `&fn` or `(type)fn`."""
        while node is not None and node.type in ("pointer_expression", "cast_expression",
                                                 "parenthesized_expression"):
            node = (node.child_by_field_name("argument") or node.child_by_field_name("value")
                    or (node.named_children[0] if node.named_children else None))
        return node if node is not None and node.type == "identifier" else None

    def initialiser(self, node, ctx):
        """Remember the struct type so the pairs inside know their table."""
        declaration = node.parent
        kind = declaration.child_by_field_name("type") if declaration is not None else None
        name = kind.child_by_field_name("name") if kind is not None else None
        self.table = text(name) if name is not None else text(kind).split("{")[0].strip()
        return None

    table = ""

    def pair(self, node, ctx):
        designator = node.child_by_field_name("designator")
        value = self.function_value(node.child_by_field_name("value"))
        if value is not None and designator is not None:
            if designator.type == "field_designator":
                self.facts.assigns.append(
                    Assign(text(designator.named_children[0]), text(value), self.table,
                           node.start_point[0] + 1))
            else:  # [OP_READ] = handler
                self.reference(value, ctx)
        return None

    def assignment(self, node, ctx):
        left, right = node.child_by_field_name("left"), node.child_by_field_name("right")
        value = self.function_value(right)
        if left is not None and left.type == "field_expression" and value is not None:
            self.facts.assigns.append(
                Assign(text(left.child_by_field_name("field")), text(value), "",
                       node.start_point[0] + 1))
        return None


SPEC = Spec(
    name="c",
    extensions=(".c", ".h"),
    grammar=tree_sitter_c.language(),
    functions=frozenset({"function_definition"}),
    calls=frozenset({"call_expression"}),
    loops=frozenset({"for_statement", "while_statement", "do_statement"}),
    ifs=frozenset({"if_statement", "conditional_expression"}),
    branches=frozenset({"case_statement"}),
    walker=CWalker,
)
