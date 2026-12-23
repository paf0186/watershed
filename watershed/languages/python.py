"""Python: imports, methods, and the types that say which method is meant."""

from __future__ import annotations

import tree_sitter_python

from ..model import COND, REFERENCE
from .base import Ctx, Spec, Walker, text


class PythonWalker(Walker):
    def visit(self, node, ctx):
        kind = node.type
        if kind == "import_statement":
            return self.import_modules(node)
        if kind == "import_from_statement":
            return self.import_names(node)
        if kind == "assignment":
            self.learn_type(node, ctx)
        elif kind in ("typed_parameter", "typed_default_parameter"):
            self.parameter_type(node, ctx)
        elif kind == "pair":
            self.reference(node.child_by_field_name("value"), ctx)
        elif kind == "decorator":
            # The decorator runs in the enclosing scope, and may be what registers it.
            return self.children(node, ctx)
        elif kind == "expression_statement" and node.named_child_count == 1 \
                and node.named_children[0].type == "string":
            self.comment(node)  # a docstring
            return []
        return super().visit(node, ctx)

    def function(self, node, ctx):
        name = self.function_name(node)
        cls = ctx.owner
        inner = self.add_function(node, name, ctx, kind="method" if cls else "function")
        self.facts.funcs[inner.func].entry = self.decorated_entry(node)
        # Names defined inside belong to this function; `self` stays the class's.
        body = Ctx(inner.func, owner=f"{cls}.{name}" if cls else name)
        self.classes[body.func] = cls or self.classes.get(ctx.func, "")
        return self.children(node, body)

    def __init__(self, *args):
        super().__init__(*args)
        self.classes: dict[int, str] = {}  # func -> the class `self` is in

    @staticmethod
    def decorated_entry(node) -> str:
        parent = node.parent
        if parent is None or parent.type != "decorated_definition":
            return ""
        for deco in parent.named_children:
            label = text(deco)
            if deco.type == "decorator" and any(
                    word in label for word in (".route(", ".get(", ".post(", ".command")):
                return label.splitlines()[0][:80]
        return ""

    def scope(self, node, ctx):
        name = self.function_name(node)
        owner = f"{ctx.owner}.{name}" if ctx.owner else name
        bases = node.child_by_field_name("superclasses")
        if bases is not None:
            self.facts.bases[owner] = [text(b) for b in bases.named_children
                                       if b.type in ("identifier", "attribute")]
        else:
            self.facts.bases.setdefault(owner, [])
        return self.children(node, Ctx(ctx.func, ctx.flags, ctx.ctrl, owner))

    def callee(self, fn):
        if fn is None:
            return "", ""
        if fn.type == "identifier":
            return text(fn), ""
        if fn.type == "attribute":
            obj = fn.child_by_field_name("object")
            recv = text(obj)
            if obj.type == "call":
                name, inner = self.callee(obj.child_by_field_name("function"))
                whole = f"{inner}.{name}" if inner else name
                recv = f"{whole}()"
            return text(fn.child_by_field_name("attribute")), recv[:80]
        return "", ""

    def call(self, node, ctx):
        super().call(node, ctx)
        fn = node.child_by_field_name("function")
        name = self.callee(fn)[0]
        # argparse's set_defaults(func=cmd_x) is how these CLIs dispatch.
        if name in ("set_defaults", "add_command"):
            args = node.child_by_field_name("arguments")
            for arg in args.named_children if args is not None else []:
                value = arg
                if arg.type == "keyword_argument":
                    value = arg.child_by_field_name("value")
                if value is not None and value.type in ("identifier", "attribute"):
                    self.facts.commands.append(text(value).rsplit(".", 1)[-1])
        return None

    def reference(self, node, ctx, to=""):
        if node is None:
            return
        if node.type == "keyword_argument":
            node = node.child_by_field_name("value")
        if node is not None and node.type == "attribute":
            name, recv = self.callee(node)
            if recv and "(" not in recv:
                self.add_call(node, ctx, name, recv, REFERENCE)
        else:
            super().reference(node, ctx, to)

    # -- imports ------------------------------------------------------------

    def import_modules(self, node):
        for child in node.named_children:
            if child.type == "aliased_import":
                module = text(child.child_by_field_name("name"))
                alias = text(child.child_by_field_name("alias"))
                self.facts.imports.append((alias, module, ""))
            else:
                module = text(child)
                self.facts.imports.append((module, module, ""))
        return []

    def import_names(self, node):
        module = text(node.child_by_field_name("module_name"))
        for i, child in enumerate(node.children):
            if node.field_name_for_child(i) != "name":
                continue
            if child.type == "aliased_import":
                name = text(child.child_by_field_name("name"))
                alias = text(child.child_by_field_name("alias"))
            else:
                name = alias = text(child)
            self.facts.imports.append((alias, module, name))
        return []

    # -- types, to know whose method vm.start() is --------------------------

    def learn_type(self, node, ctx):
        left, right = node.child_by_field_name("left"), node.child_by_field_name("right")
        kind = ""
        if node.child_by_field_name("type") is not None:
            kind = text(node.child_by_field_name("type"))
        elif right is not None and right.type == "call":
            name, recv = self.callee(right.child_by_field_name("function"))
            last = name.split(".")[-1]
            if last[:1].isupper():
                kind = name
            elif recv.split(".")[-1][:1].isupper():
                kind = recv  # Thing.load(...) usually returns a Thing
        elif right is not None and right.type == "identifier":
            self.reference(right, ctx)
            # self.ops = ops, where the parameter says what it is
            kind = self.facts.types.get(f"{ctx.func}:{text(right)}", "")
        elif right is not None and right.type == "boolean_operator":
            # self.client = client or Client()
            first = right.child_by_field_name("left")
            kind = self.facts.types.get(f"{ctx.func}:{text(first)}", "")
        if kind and left is not None:
            self.set_type(text(left), kind, ctx)

    def parameter_type(self, node, ctx):
        name = node.child_by_field_name("name") or (
            node.named_children[0] if node.named_children else None)
        self.set_type(text(name), text(node.child_by_field_name("type")), ctx)

    def set_type(self, target: str, kind: str, ctx) -> None:
        kind = kind.strip("\"' ").split("|")[0].strip()
        if kind.startswith("Optional["):
            kind = kind[9:-1]
        if not kind.replace(".", "").replace("_", "").isalnum():
            return
        if target.startswith("self."):
            self.facts.types[f"{self.classes.get(ctx.func, '')}.{target[5:]}"] = kind
        elif target.isidentifier():
            self.facts.types[f"{ctx.func}:{target}"] = kind

    def conditional(self, node, ctx):
        if node.type == "conditional_expression":  # a if test else b
            parts = node.named_children
            arm = ctx.on(COND, node)
            return [(c, ctx if i == 1 else arm) for i, c in enumerate(parts)]
        return super().conditional(node, ctx)

    def run(self):
        facts = super().run()
        # A method's owner is its class; what is nested in a function keeps its outer name.
        for index, func in enumerate(facts.funcs):
            if index and func.kind == "method" and self.classes.get(index) != func.owner:
                func.kind = "function"
        return facts


SPEC = Spec(
    name="python",
    extensions=(".py", ".pyi"),
    grammar=tree_sitter_python.language(),
    shebangs=("python",),
    functions=frozenset({"function_definition"}),
    calls=frozenset({"call"}),
    loops=frozenset({"for_statement", "while_statement", "list_comprehension",
                     "set_comprehension", "dictionary_comprehension", "generator_expression"}),
    ifs=frozenset({"if_statement", "conditional_expression"}),
    branches=frozenset({"elif_clause", "else_clause", "case_clause"}),
    errors=frozenset({"except_clause", "except_group_clause"}),
    cleanups=frozenset({"finally_clause"}),
    scopes=frozenset({"class_definition"}),
    walker=PythonWalker,
)
