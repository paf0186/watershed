"""JavaScript and TypeScript, with functions held in constants, objects and JSX."""

from __future__ import annotations

import tree_sitter_javascript
import tree_sitter_typescript

from .base import Spec, Walker, text

FUNCTION_VALUES = {"arrow_function", "function_expression", "generator_function"}


class JavaScriptWalker(Walker):
    def function_name(self, node):
        name = text(node.child_by_field_name("name"))
        parent = node.parent
        if not name and parent is not None:
            if parent.type in ("variable_declarator", "public_field_definition"):
                name = text(parent.child_by_field_name("name"))
            elif parent.type == "field_definition":
                name = text(parent.child_by_field_name("property"))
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
            self.imports(node)
            return []
        if node.type in ("jsx_self_closing_element", "jsx_opening_element"):
            name = text(node.child_by_field_name("name"))
            if name[:1].isupper() and name.isidentifier():  # <Panel /> calls Panel
                self.add_call(node, ctx, name)
        elif node.type == "jsx_expression" and node.named_children:
            self.reference(node.named_children[0], ctx)  # onClick={close}
        return None

    def imports(self, node):
        """(local name, module, name there), with `*` for the module as a whole."""
        module, found = text(node.child_by_field_name("source")).strip("'\""), []
        clause = next((c for c in node.named_children if c.type == "import_clause"), None)
        for part in clause.named_children if clause is not None else []:
            if part.type == "identifier":
                found.append((text(part), module, "default"))
            elif part.type == "namespace_import":
                found.append((text(part.named_children[0]), module, "*"))
            elif part.type == "named_imports":
                for spec in part.named_children:
                    name = text(spec.child_by_field_name("name"))
                    if name:
                        alias = text(spec.child_by_field_name("alias"))
                        found.append((alias or name, module, name))
        self.facts.imports.extend(found or [("", module, "")])


COMMON = dict(
    functions=frozenset({"function_declaration", "generator_function_declaration",
                         "method_definition"} | FUNCTION_VALUES),
    calls=frozenset({"call_expression"}),
    loops=frozenset({"for_statement", "for_in_statement", "while_statement", "do_statement"}),
    ifs=frozenset({"if_statement", "ternary_expression"}),
    branches=frozenset({"switch_case"}),
    errors=frozenset({"catch_clause"}),
    cleanups=frozenset({"finally_clause"}),
    scopes=frozenset({"class_declaration", "class", "abstract_class_declaration"}),
    walker=JavaScriptWalker,
)
SPECS = [
    Spec(name="javascript", extensions=(".js", ".mjs", ".cjs", ".jsx"), shebangs=("node",),
         grammar=tree_sitter_javascript.language(), **COMMON),
    Spec(name="typescript", extensions=(".ts", ".mts", ".cts"),
         grammar=tree_sitter_typescript.language_typescript(), **COMMON),
    Spec(name="typescript", extensions=(".tsx",),
         grammar=tree_sitter_typescript.language_tsx(), **COMMON),
]
