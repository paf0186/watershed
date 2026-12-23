"""JavaScript, including functions held in constants and object literals."""

from __future__ import annotations

import tree_sitter_javascript

from .base import Spec, Walker, text

FUNCTION_VALUES = {"arrow_function", "function_expression", "generator_function"}


class JavaScriptWalker(Walker):
    def function_name(self, node):
        name = text(node.child_by_field_name("name"))
        parent = node.parent
        if not name and parent is not None:
            if parent.type == "variable_declarator":
                name = text(parent.child_by_field_name("name"))
            elif parent.type == "pair":
                name = text(parent.child_by_field_name("key"))
            elif parent.type == "assignment_expression":
                name = text(parent.child_by_field_name("left")).rsplit(".", 1)[-1]
        return name if name.replace("$", "_").lstrip("#").isidentifier() else ""

    def callee(self, fn):
        if fn is not None and fn.type == "member_expression":
            return (text(fn.child_by_field_name("property")),
                    text(fn.child_by_field_name("object"))[:80])
        return super().callee(fn)

    def other(self, node, ctx):
        if node.type == "import_statement":
            module = text(node.child_by_field_name("source")).strip("'\"")
            names = [n for n in self.descendants(node) if n.type == "import_specifier"]
            for spec in names:
                name = text(spec.child_by_field_name("name"))
                alias = text(spec.child_by_field_name("alias")) or name
                self.facts.imports.append((alias, module, name))
            if not names:
                self.facts.imports.append(("", module, ""))
            return []
        return None

    @staticmethod
    def descendants(node):
        todo = [node]
        while todo:
            here = todo.pop()
            yield here
            todo.extend(here.named_children)


SPEC = Spec(
    name="javascript",
    extensions=(".js", ".mjs", ".cjs", ".jsx"),
    grammar=tree_sitter_javascript.language(),
    shebangs=("node",),
    functions=frozenset({"function_declaration", "generator_function_declaration",
                         "method_definition"} | FUNCTION_VALUES),
    calls=frozenset({"call_expression"}),
    loops=frozenset({"for_statement", "for_in_statement", "while_statement", "do_statement"}),
    ifs=frozenset({"if_statement", "ternary_expression"}),
    branches=frozenset({"switch_case"}),
    errors=frozenset({"catch_clause"}),
    cleanups=frozenset({"finally_clause"}),
    scopes=frozenset({"class_declaration", "class"}),
    walker=JavaScriptWalker,
)
