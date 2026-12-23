"""C, with the kernel's idioms: ops tables, goto cleanup, for_each macros."""

from __future__ import annotations

import re

import tree_sitter_c

from ..model import CLEANUP, INDIRECT, LOOP, Assign, Call
from ..pointers import worth_keeping
from .base import CLEANUP_LABEL, Ctx, Spec, Walker, text

CALL_IN_MACRO = re.compile(rb"\b([A-Za-z_]\w*)\s*\(")
NOT_CALLS = {"if", "while", "for", "switch", "sizeof", "typeof", "__typeof__", "defined",
             "return", "do", "__attribute__", "offsetof", "__builtin_offsetof"}
# Typedefs of plain numbers, which hold no function.
NUMBER = re.compile(r"(__)?[usbl]e?(8|16|32|64)|u?int\w*_t|bool|\w*(size|off|mode|time\w*|id|"
                    r"flags|dev|pid|gfp|atomic|lock|sector)_t")
# Macros that leave the function, so the arm holding one leaves too.
LEAVING = {"GOTO", "RETURN", "RETURN_EXIT", "LBUG"}


class CWalker(Walker):
    def __init__(self, *args):
        super().__init__(*args)
        # Locals and parameters by function, and whether each may hold a function.
        self.vars: dict[int, dict[str, bool]] = {}

    def visit(self, node, ctx):
        kind = node.type
        if kind == "declaration":
            self.declare(node, ctx)
        elif kind == "return_statement" and node.named_children:
            self.flow(f"R:{ctx.func}", node.named_children[0], ctx)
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
        self.parameters(declarator.child_by_field_name("parameters"), inner.func)
        body = node.child_by_field_name("body")
        return [(body, inner)] if body is not None else []

    def macro(self, node, ctx):
        """A function-like macro's body is raw text; pick the calls out of it."""
        name = text(node.child_by_field_name("name"))
        inner = self.add_function(node, name, ctx, kind="macro")
        body = node.child_by_field_name("value")
        if body is not None:
            seen = set()
            params = node.child_by_field_name("parameters")
            whole = text(body).replace("\\\n", " ")
            if params is not None and worth_keeping(whole):
                self.facts.macros[name] = ([text(p) for p in params.named_children], whole)
            for match in CALL_IN_MACRO.finditer(body.text):
                called = match[1].decode()
                if called not in NOT_CALLS and called != name and called not in seen:
                    seen.add(called)
                    line = body.start_point[0] + 1 + body.text.count(b"\n", 0, match.start())
                    self.facts.calls.append(Call(inner.func, called, line))
        return []

    # -- places that hold function pointers ---------------------------------

    def parameters(self, params, func: int) -> None:
        names, known = [], self.vars.setdefault(func, {})
        for param in params.named_children if params is not None else []:
            if param.type == "parameter_declaration":
                name, holds = self.variable(param, param.child_by_field_name("declarator"))
                names.append(name)
                if name:
                    known[name] = holds
        self.facts.params[func] = names
        if names == [""] and text(params) == "(void)":
            self.facts.params[func] = names = []
        if params is not None and "..." not in text(params):
            self.facts.funcs[func].takes = len(names)

    def declare(self, node, ctx) -> None:
        if not ctx.func:
            return
        known = self.vars.setdefault(ctx.func, {})
        for child in node.children_by_field_name("declarator"):
            inner = child.child_by_field_name("declarator") \
                if child.type == "init_declarator" else child
            name, holds = self.variable(node, inner)
            if name:
                known[name] = holds

    @staticmethod
    def variable(node, declarator) -> tuple[str, bool]:
        """A declared name, and whether its type can be a pointer to a function."""
        kind = node.child_by_field_name("type")
        named = kind is not None and kind.type == "type_identifier" \
            and not NUMBER.fullmatch(text(kind))
        pointer = function = False
        while declarator is not None and declarator.type != "identifier":
            pointer |= declarator.type == "pointer_declarator"
            function |= declarator.type == "function_declarator"
            declarator = declarator.child_by_field_name("declarator") or next(
                (c for c in declarator.named_children
                 if "declarator" in c.type or c.type == "identifier"), None)
        return text(declarator), function or (named and not pointer)

    def places(self, node, ctx) -> list[str]:
        """Where a value comes from, as pointers.py writes it."""
        while node is not None and node.type in ("pointer_expression", "cast_expression",
                                                 "parenthesized_expression",
                                                 "subscript_expression"):
            node = (node.child_by_field_name("argument") or node.child_by_field_name("value")
                    or (node.named_children[0] if node.named_children else None))
        if node is None:
            return []
        if node.type == "identifier":
            name = text(node)
            local = self.vars.get(ctx.func, {}).get(name)
            if local is not None:
                return [f"v:{ctx.func}:{name}"] if local else []
            return [] if name.isupper() else [f"f:{name}"]
        if node.type == "field_expression":
            return ["." + text(node.child_by_field_name("field"))]
        if node.type == "conditional_expression":
            return [p for arm in ("consequence", "alternative")
                    for p in self.places(node.child_by_field_name(arm), ctx)]
        if node.type == "call_expression":
            fn = node.child_by_field_name("function")
            if fn is not None and fn.type == "identifier" and not text(fn).isupper():
                return [f"r:{text(fn)}"]
        return []

    def flow(self, to: str, node, ctx) -> None:
        self.facts.flows.extend((to, frm) for frm in self.places(node, ctx) if frm != to)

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
        while fn is not None and fn.type in ("parenthesized_expression", "pointer_expression",
                                             "subscript_expression"):
            fn = fn.child_by_field_name("argument") or (
                fn.named_children[0] if fn.named_children else None)
        if fn is None:
            return None
        given = [a for a in args.named_children if a.type != "comment"] if args else []
        name = text(fn)
        if fn.type == "field_expression":
            field = fn.child_by_field_name("field")
            self.add_call(node, ctx, text(field), text(fn.child_by_field_name("argument")),
                          INDIRECT)
            self.facts.calls[-1].args = len(given)
        elif fn.type == "identifier" and name not in NOT_CALLS:
            handler = self.options.get("handler_macro")
            if self.in_table(node, ctx):
                self.facts.uses.append((name, [text(a) for a in given], self.table,
                                        node.start_point[0] + 1))
            if handler and handler.fullmatch(name) and args is not None:
                self.handler(node, args)
                return []
            if name in self.vars.get(ctx.func, {}) or fn.parent != node:
                self.add_call(node, ctx, name, kind=INDIRECT)
                self.facts.calls[-1].to = next(iter(self.places(fn, ctx)), "")
                self.facts.calls[-1].args = len(given)
            else:
                self.add_call(node, ctx, name)
                if name == "RETURN" and given:
                    self.flow(f"R:{ctx.func}", given[0], ctx)
                for i, arg in enumerate(given):
                    self.flow(f"a:{name}:{i}", arg, ctx)
        self.references(args, ctx, name)
        return None

    @staticmethod
    def in_table(node, ctx) -> bool:
        """A macro used as an entry of a table, or on its own outside any function."""
        parent = node.parent
        return parent is not None and (parent.type in ("initializer_list", "initializer_pair")
                                       or not ctx.func)

    def handler(self, node, args) -> None:
        """`TGT_OST_HDL(flags, OST_READ, tgt_brw_read)`: which function serves a message."""
        names = [text(a) for a in args.named_children if a.type == "identifier"]
        message = next((n for n in names if self.options["message"].fullmatch(n)), None)
        if message and names.index(message) + 1 < len(names):
            self.facts.handlers.append(
                (message, names[names.index(message) + 1], node.start_point[0] + 1))

    def token(self, node, ctx, is_case: bool) -> None:
        pattern = self.options.get("message")
        if node.parent.type == "binary_expression":
            return  # `opc == MDS_REINT` looks at a message that came in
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
        value, (name, holds) = node.child_by_field_name("value"), self.variable(
            declaration, node.child_by_field_name("declarator"))
        if value is None or not name:
            return None
        to = f"v:{ctx.func}:{name}" if ctx.func else f"f:{name}"
        if value.type == "initializer_list":  # an array of functions
            for item in value.named_children:
                if item.type == "identifier":
                    self.flow(to, item, ctx)
                elif item.type == "initializer_pair" and item.child_by_field_name(
                        "designator").type == "subscript_designator":
                    self.flow(to, item.child_by_field_name("value"), ctx)
        elif holds:
            self.flow(to, value, ctx)
            if ctx.func:
                self.reference(value, ctx, f"={name}")
        return None

    table = ""

    def pair(self, node, ctx):
        designator = node.child_by_field_name("designator")
        value = self.function_value(node.child_by_field_name("value"))
        if designator is not None and designator.type == "field_designator":
            self.flow("." + text(designator.named_children[0]),
                      node.child_by_field_name("value"), ctx)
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
        for to in self.places(left, ctx)[:1]:
            self.flow(to, right, ctx)
            if to[0] == "v":
                self.reference(right, ctx, "=" + to.split(":")[2])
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
