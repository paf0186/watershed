"""From "calls something named X" to "calls this function".

Nothing here runs or compiles the code, so every link carries how it was found
(model.KIND_NAMES), and what could not be found is kept by name as external.
"""

from __future__ import annotations

import posixpath
import re
from collections import defaultdict
from dataclasses import dataclass, field

from .config import Message, matches
from .model import (
    DIRECT,
    EXTERNAL,
    INDIRECT,
    INFERRED,
    MESSAGE,
    REFERENCE,
    Call,
    FileFacts,
    Func,
)
from .pointers import MOST, Places, fill_tables

# A field name used by more kinds of table than this says too little to follow.
MAX_TABLES = 4
THREAD_STARTERS = {"kthread_run", "kthread_create", "kthread_create_on_node", "Thread",
                   "pthread_create", "submit", "INIT_WORK", "INIT_DELAYED_WORK", "timer_setup"}
MODULE_HOOKS = {"module_init": "module load", "module_exit": "module unload",
                "late_initcall": "module load", "late_initcall_sync": "module load"}
# Method names every object has; a unique project method by one of these is a coincidence.
COMMON_METHODS = set("""
get set add pop put run close open read write send recv start stop join split format items
keys values append extend insert remove clear copy update index count sort reverse strip
lower upper replace find startswith endswith encode decode match search group flush seek
tell exists mkdir unlink resolve wait poll kill communicate acquire release commit execute
fetchall fetchone cursor map filter push slice forEach then catch concat indexOf toString
call apply bind has delete next load save dump parse name path size length data text json
status main test setup reset print info warning error debug exception log unwrap clone iter
collect into as_ref len is_empty to_string as_str new default from ok err expect push_str
contains is_some is_none
""".split())
PY_BUILTINS = set(dir(__builtins__) if not isinstance(__builtins__, dict) else __builtins__)
SHELL_NOISE = set("""
echo printf cd test true false exit return local export eval set shift read cat grep sed awk cut
tr head tail sort uniq wc rm mkdir touch cp mv ls sleep kill wait let declare unset trap exec
basename dirname seq expr date pwd which type source command builtin break continue unalias
""".split())


@dataclass
class Slot:
    """A call target that is not one function: an ops field, a message or an outside name."""

    name: str
    kind: int  # INDIRECT, MESSAGE or EXTERNAL
    table: str = ""
    impls: list[int] = field(default_factory=list)


@dataclass
class Graph:
    files: list[FileFacts]
    funcs: list[Func] = field(default_factory=list)
    func_file: list[int] = field(default_factory=list)
    slots: list[Slot] = field(default_factory=list)
    # (caller, target, line, flags, ctrl, kind); a target below 0 is slot -1-target
    sites: list[tuple[int, int, int, int, int, int]] = field(default_factory=list)
    includes: list[tuple[int, int]] = field(default_factory=list)


def family(lang: str) -> str:
    """Languages that call each other's functions by name."""
    return "javascript" if lang == "typescript" else lang


class Resolver:
    def __init__(self, files: list[FileFacts], message: Message | None = None):
        self.graph = Graph(files)
        self.message = message
        self.path_index = {f.path: i for i, f in enumerate(files)}
        self.ids: list[dict[int, int]] = []  # per file: local func index -> global id
        self.by_name: dict[tuple[str, str], list[int]] = defaultdict(list)
        self.in_file: list[dict[str, int]] = []  # per file: name or qualname -> id
        self.slot_ids: dict[tuple, int] = {}
        self.unused: set[tuple[int, int]] = set()  # (file, local) of the shorter variants
        self.classes: dict[str, list[tuple[int, str]]] = defaultdict(list)
        self.modules: dict[str, list[int]] = defaultdict(list)
        self.includes: list[list[int]] = [[] for _ in files]

    def run(self) -> Graph:
        fill_tables(self.graph.files)
        self.define()
        self.link_includes()
        self.places = Places(self.graph.files, self.ids, self.c_function)
        self.places.run()
        self.tables()
        self.messages()
        self.through = {(self.ids[i][c.func], c.name) for i, f in enumerate(self.graph.files)
                        for c in f.calls if c.kind == INDIRECT and c.to}
        for index, facts in enumerate(self.graph.files):
            resolve = getattr(self, f"resolve_{facts.lang}", self.resolve_plain)
            for call in facts.calls:
                if (index, call.func) not in self.unused:
                    self.site(index, facts, call, resolve)
        self.prune()
        return self.graph

    # -- definitions --------------------------------------------------------

    def define(self) -> None:
        graph = self.graph
        for index, facts in enumerate(graph.files):
            ids, names = {}, {}
            # In C two definitions under one name are #ifdef variants: keep the longer.
            # Elsewhere they are two functions, such as a getter and its setter.
            best: dict[str, int] = {}
            for local, func in enumerate(facts.funcs):
                other = best.get(func.qualname)
                if other is None or self.length(func) > self.length(facts.funcs[other]):
                    best[func.qualname] = local
            for local, func in enumerate(facts.funcs):
                if best[func.qualname] == local or facts.lang != "c":
                    ids[local] = len(graph.funcs)
                    graph.funcs.append(func)
                    graph.func_file.append(index)
                else:
                    self.unused.add((index, local))
            for local, func in enumerate(facts.funcs):
                gid = ids[best[func.qualname]]
                ids.setdefault(local, gid)
                names.setdefault(func.qualname, gid)
                if not func.owner:
                    names[func.name] = gid
                if best[func.qualname] == local and func.kind != "toplevel":
                    self.by_name[family(facts.lang), func.name].append(gid)
            self.ids.append(ids)
            self.in_file.append(names)
            for cls in facts.bases:
                self.classes[cls.rsplit(".", 1)[-1]].append((index, cls))
            if facts.lang == "python":
                self.name_module(index, facts.path)

    @staticmethod
    def length(func: Func) -> int:
        return func.end - func.start

    def name_module(self, index: int, path: str) -> None:
        """`a/b/c.py` answers to a.b.c, b.c and c: monorepos root their packages anywhere."""
        parts = path.removesuffix(".py").split("/")
        if parts[-1] == "__init__":
            parts.pop()
        for start in range(len(parts)):
            self.modules[".".join(parts[start:])].append(index)

    def link_includes(self) -> None:
        by_base = defaultdict(list)
        for index, facts in enumerate(self.graph.files):
            by_base[facts.path.rsplit("/", 1)[-1]].append(index)
        for index, facts in enumerate(self.graph.files):
            seen = set()
            for _, module, name in facts.imports:
                target = None
                if facts.lang == "python":
                    target = self.module(index, module, name)
                elif family(facts.lang) == "javascript":
                    target = self.script(index, module)
                elif module:
                    options = [i for i in by_base.get(module.rsplit("/", 1)[-1], ())
                               if self.graph.files[i].path.endswith(module.lstrip("./"))]
                    target = self.closest(index, options)
                if target is not None and target != index and target not in seen:
                    seen.add(target)
                    self.includes[index].append(target)
                    self.graph.includes.append((index, target))

    def closest(self, index: int, files: list[int]) -> int | None:
        """The candidate sharing the longest path with the file that names it."""
        here = self.graph.files[index].path.split("/")

        def shared(other: int) -> tuple[int, int]:
            there = self.graph.files[other].path.split("/")
            same = 0
            while same < min(len(here), len(there)) and here[same] == there[same]:
                same += 1
            return same, -len(there)

        return max(files, key=shared) if files else None

    # -- tables of operations and messages ----------------------------------

    def tables(self) -> None:
        impls: dict[str, dict[int, str]] = defaultdict(dict)
        for index, facts in enumerate(self.graph.files):
            for assign in facts.assigns:
                target = self.c_function(index, assign.func)
                if target is not None:
                    known = impls[assign.slot].get(target, "")
                    impls[assign.slot][target] = assign.table or known
        called: dict[str, set[int]] = defaultdict(set)  # a field -> how many arguments
        for facts in self.graph.files:
            for call in facts.calls:
                if call.kind == INDIRECT and not call.to:
                    called[call.name].add(call.args)
        for name, counts in called.items():
            found = self.fitting(self.places.at((".", name)), counts)
            if found and name not in impls:
                impls[name] = {}
            if found and len(found) <= MOST:
                impls[name].update({f: "" for f in found if f not in impls[name]})
        for name, targets in impls.items():
            # Tables of different kinds may share a field name: the number of arguments
            # tells `ops->get_link(dev)` from the kernel's `->get_link(dentry, inode, done)`.
            reached = set()
            for count in sorted(called.get(name, ())):
                fit = self.fitting(targets, {count})
                tables = {targets[f] for f in fit if targets[f]}
                if fit and len(tables) <= MAX_TABLES:
                    slot = self.graph.slots[self.slot(INDIRECT, name, count)]
                    slot.impls, slot.table = sorted(fit), " or ".join(sorted(tables))
                    reached |= fit
            # Nothing here calls the others through this field, so whoever does is outside:
            # these are the doors the kernel comes in by.
            for target, table in targets.items():
                if table and target not in reached and not self.graph.funcs[target].entry:
                    self.graph.funcs[target].entry = f"{table}.{name}"

    def fitting(self, funcs, counts: set[int]) -> set[int]:
        """Those that take as many arguments as some call through the pointer gives."""
        takes = self.graph.funcs
        return {f for f in funcs if counts and (takes[f].takes < 0 or takes[f].takes in counts)}

    def messages(self) -> None:
        if self.message is None:
            return
        for index, facts in enumerate(self.graph.files):
            for name, func, _line in facts.handlers:
                target = self.c_function(index, func)
                if target is not None:
                    self.handle(name, target)
            for local, name, _line, is_case in facts.tokens:
                target = self.ids[index][local]
                if is_case and (index, local) not in self.unused \
                        and self.graph.funcs[target].name in self.message.case_handlers:
                    self.handle(name, target)
        for index, facts in enumerate(self.graph.files):
            if not matches(facts.path, self.message.senders):
                continue
            seen = set()
            for local, name, line, is_case in facts.tokens:
                caller = self.ids[index][local]
                slot = self.slot_ids.get((MESSAGE, name))
                if is_case or slot is None or (caller, name) in seen \
                        or (index, local) in self.unused \
                        or self.graph.funcs[caller].name in self.message.case_handlers:
                    continue
                seen.add((caller, name))
                self.graph.sites.append((caller, -1 - slot, line, 0, 0, MESSAGE))

    def handle(self, name: str, target: int) -> None:
        slot = self.graph.slots[self.slot(MESSAGE, name)]
        slot.table = self.message.label
        if target not in slot.impls:
            slot.impls.append(target)
        self.graph.funcs[target].entry = f"{self.message.label} {name}"

    def slot(self, kind: int, name: str, args: int | None = None) -> int:
        key = (kind, name) if args is None else (kind, name, args)
        if key not in self.slot_ids:
            self.slot_ids[key] = len(self.graph.slots)
            self.graph.slots.append(Slot(name, kind))
        return self.slot_ids[key]

    # -- one call -----------------------------------------------------------

    def site(self, index: int, facts: FileFacts, call: Call, resolve) -> None:
        caller = self.ids[index][call.func]
        target, kind = resolve(index, facts, call)
        if call.kind == REFERENCE:
            if target is None or target < 0 or target == caller:
                return
            kind = REFERENCE
            func = self.graph.funcs[target]
            if call.to in THREAD_STARTERS and not func.entry:
                func.entry = f"started by {call.to}"
            elif call.to in MODULE_HOOKS:
                func.entry = MODULE_HOOKS[call.to]
                return
        if target is not None:
            self.graph.sites.append((caller, target, call.line, call.flags, call.ctrl, kind))

    def external(self, name: str) -> tuple[int, int]:
        return -1 - self.slot(EXTERNAL, name), EXTERNAL

    def pick(self, index: int, ids: list[int]) -> tuple[int | None, int]:
        """One of several functions with the name: the nearest, marked as a guess."""
        if not ids:
            return None, DIRECT
        if len(ids) == 1:
            return ids[0], DIRECT
        nearest = self.closest(index, [self.graph.func_file[i] for i in ids])
        same = [i for i in ids if self.graph.func_file[i] == nearest]
        return same[0], INFERRED

    # -- C ------------------------------------------------------------------

    def c_function(self, index: int, name: str) -> int | None:
        return self.c_lookup(index, name)[0]

    def c_lookup(self, index: int, name: str) -> tuple[int | None, int]:
        local = self.in_file[index].get(name)
        if local is not None:
            return local, DIRECT
        # static keeps a function to its file, unless that file is a header.
        seen = [i for i in self.by_name.get(("c", name), ())
                if not self.graph.funcs[i].static
                and self.graph.funcs[i].kind != "macro"
                or self.graph.files[self.graph.func_file[i]].path.endswith(".h")]
        if len(seen) > 1:
            included = [i for i in seen if self.graph.func_file[i] in self.includes[index]]
            here = self.graph.files[index].path.rsplit("/", 1)[0]
            beside = [i for i in seen if self.graph.files[self.graph.func_file[i]]
                      .path.rsplit("/", 1)[0] == here]
            certain = included or beside
            if len(certain) == 1:
                return certain[0], DIRECT
        return self.pick(index, seen)

    def resolve_c(self, index: int, facts: FileFacts, call: Call):
        if call.kind == INDIRECT and call.to:
            return self.pointer(index, call)
        if call.kind == INDIRECT:
            slot = self.slot_ids.get((INDIRECT, call.name, call.args))
            if slot is not None:
                return -1 - slot, INDIRECT
            return self.external(f"->{call.name}")
        if call.kind == REFERENCE and ("_" not in call.name or len(call.name) < 6):
            return None, REFERENCE  # as likely a variable as a function
        if call.to[:1] == "=" and (self.ids[index][call.func], call.to[1:]) in self.through:
            return None, REFERENCE  # the call through the variable says it better
        target, kind = self.c_lookup(index, call.name)
        if target is None and call.kind == DIRECT:
            return self.external(call.name)
        return target, kind

    def pointer(self, index: int, call: Call):
        """A call through a local, a parameter or an array."""
        place = self.places.key(index, call.to)
        if not isinstance(place, tuple):
            return (place, DIRECT) if place is not None else self.external(call.name)
        found = self.fitting(self.places.at(place), {call.args})
        if not found:
            return self.external(call.name)
        slot = self.slot(INDIRECT, " ".join(map(str, place)))
        self.graph.slots[slot].name = call.name
        self.graph.slots[slot].impls = sorted(found)
        return -1 - slot, INDIRECT

    # -- Python -------------------------------------------------------------

    def module(self, index: int, module: str, name: str = "") -> int | None:
        """The file a module name means, seen from `index`; `name` may be a submodule."""
        if module.startswith("."):
            depth = len(module) - len(module.lstrip("."))
            base = self.graph.files[index].path.split("/")[:-depth]
            parts = [p for p in module.lstrip(".").split(".") if p]
            tries = [base + parts + ([name] if name else []), base + parts]
            for path in tries:
                for suffix in (".py", "/__init__.py"):
                    found = self.path_index.get("/".join(path) + suffix)
                    if found is not None:
                        return found
            return None
        if name:
            found = self.closest(index, self.modules.get(f"{module}.{name}", []))
            if found is not None:
                return found
        return self.closest(index, self.modules.get(module, []))

    def python_name(self, index: int, name: str, depth: int = 0):
        """What a bare name means in a file: ("func", id), ("class", (file, cls)),
        ("module", file), ("outside", dotted name) or None."""
        facts = self.graph.files[index]
        found = self.in_file[index].get(name)
        if found is not None:
            return "func", found
        if name in facts.bases:
            return "class", (index, name)
        for local, module, item in facts.imports:
            if local != name:
                continue
            target = self.module(index, module, item)
            if target is None:
                return "outside", f"{module}.{item}" if item else module
            if not item or self.names_module(target, module, item):
                return "module", target
            if depth < 4 and target != index:
                return self.python_name(target, item, depth + 1)
        return None

    def names_module(self, target: int, module: str, item: str) -> bool:
        """`from pkg import mod`, as against `from mod import func`."""
        path = self.graph.files[target].path
        return path.endswith((f"/{item}.py", f"/{item}/__init__.py")) or path == f"{item}.py"

    def method(self, where: tuple[int, str], name: str, depth: int = 0) -> int | None:
        index, cls = where
        found = self.in_file[index].get(f"{cls}.{name}")
        if found is not None or depth > 6:
            return found
        for base in self.graph.files[index].bases.get(cls, ()):
            parent = self.class_of(index, base)
            if parent is not None and parent != where:
                found = self.method(parent, name, depth + 1)
                if found is not None:
                    return found
        return None

    def class_of(self, index: int, name: str) -> tuple[int, str] | None:
        head, _, rest = name.partition(".")
        meaning = self.python_name(index, head)
        if meaning and meaning[0] == "module" and rest:
            return self.class_of(meaning[1], rest)
        if meaning and meaning[0] == "class":
            return meaning[1]
        options = self.classes.get(name.rsplit(".", 1)[-1], ())
        return options[0] if len(options) == 1 and not meaning else None

    def enclosing_class(self, index: int, func: Func) -> str:
        owner = func.owner
        while owner:
            if owner in self.graph.files[index].bases:
                return owner
            owner = owner.rpartition(".")[0]
        return ""

    def resolve_python(self, index: int, facts: FileFacts, call: Call):
        func = facts.funcs[call.func]
        if not call.recv:
            owner = func.qualname
            while owner:  # functions nested in this one, then in those around it
                found = self.in_file[index].get(f"{owner}.{call.name}")
                if found is not None and owner not in facts.bases:
                    return found, DIRECT
                owner = owner.rpartition(".")[0]
            return self.python_target(index, self.python_name(index, call.name), "",
                                      call.name)
        head, _, rest = call.recv.partition(".")
        cls = self.enclosing_class(index, func)
        where = None
        if head in ("self", "cls") and cls:
            if not rest:
                where = (index, cls)
            elif "." not in rest:
                where = self.attribute_type(index, cls, rest)
        elif call.recv == "super()" and cls:
            for base in facts.bases.get(cls, ()):
                parent = self.class_of(index, base)
                found = self.method(parent, call.name) if parent else None
                if found is not None:
                    return found, DIRECT
        elif call.recv.endswith("()"):
            where = self.class_of(index, call.recv[:-2])
        else:
            kind = facts.types.get(f"{call.func}:{call.recv}") \
                or facts.types.get(f"0:{call.recv}")
            where = self.class_of(index, kind) if kind else None
            if where is None and not kind:
                meaning = self.python_name(index, head)
                while meaning and meaning[0] == "module" and rest:
                    part, _, rest = rest.partition(".")
                    meaning = self.python_name(meaning[1], part)
                if meaning:
                    return self.python_target(index, meaning, call.name, call.name,
                                              call.recv)
        if where is not None:
            found = self.method(where, call.name)
            if found is not None:
                return found, DIRECT
        return self.by_method_name("python", call)

    def attribute_type(self, index: int, cls: str, name: str) -> tuple[int, str] | None:
        kind = self.graph.files[index].types.get(f"{cls}.{name}")
        return self.class_of(index, kind) if kind else None

    def python_target(self, index, meaning, member: str, name: str, recv: str = ""):
        if meaning is None:
            return None, DIRECT
        what, value = meaning
        if what == "outside":
            label = f"{value}.{member}" if member else value
            return self.external(label) if label not in PY_BUILTINS else (None, DIRECT)
        if what == "module":
            if not member:
                return None, DIRECT
            return self.python_target(value, self.python_name(value, member), "", name)
        if what == "class":
            found = self.method(value, member or "__init__")
            return (found, DIRECT) if found is not None else (None, DIRECT)
        return (value, DIRECT) if not member else (None, DIRECT)

    def by_method_name(self, lang: str, call: Call):
        """A method of an object of unknown type, when only one thing has that name."""
        ids = self.by_name.get((lang, call.name), ())
        if len(ids) == 1 and call.name not in COMMON_METHODS and len(call.name) > 3:
            return ids[0], INFERRED
        return None, INFERRED

    # -- the rest -----------------------------------------------------------

    def resolve_shell(self, index: int, facts: FileFacts, call: Call):
        found = self.in_file[index].get(call.name)
        if found is not None:
            return found, DIRECT
        if call.name in SHELL_NOISE:
            return None, DIRECT
        ids = self.by_name.get(("shell", call.name), ())
        sourced = [i for i in ids if self.graph.func_file[i] in self.includes[index]]
        if len(sourced) == 1:
            return sourced[0], DIRECT
        return self.pick(index, list(ids))

    def script(self, index: int, module: str) -> int | None:
        """The file that `import ... from "./name"` means."""
        if not module.startswith("."):
            return None
        here = self.graph.files[index].path.rpartition("/")[0]
        path = posixpath.normpath(posixpath.join(here, module))
        bare = re.sub(r"\.[cm]?jsx?$", "", path)  # TypeScript is imported by the name it gets
        tries = [path, *(base + end for base in (path, bare, f"{path}/index")
                         for end in (".ts", ".tsx", ".js", ".jsx", ".mjs"))]
        return next((self.path_index[t] for t in tries if t in self.path_index), None)

    def resolve_javascript(self, index: int, facts: FileFacts, call: Call):
        local = call.recv or call.name
        if call.recv or call.name not in self.in_file[index]:
            for name, module, item in facts.imports:
                if name != local or (call.recv and item != "*"):
                    continue
                target = self.script(index, module)
                if target is None:
                    return self.external(call.name)
                found = self.in_file[target].get(call.name if item == "*" else item)
                if found is not None:
                    return found, DIRECT
                break
        return self.resolve_plain(index, facts, call)

    resolve_typescript = resolve_javascript

    def resolve_plain(self, index: int, facts: FileFacts, call: Call):
        func = facts.funcs[call.func]
        names = self.in_file[index]
        if call.recv in ("this", "self", "Self") and func.owner:
            found = names.get(f"{func.owner}.{call.name}")
            if found is not None:
                return found, DIRECT
        if not call.recv:
            if call.name in names:
                return names[call.name], DIRECT
            imported = {local for local, _, _ in facts.imports}
            ids = self.by_name.get((family(facts.lang), call.name), ())
            if call.name in imported or facts.lang in ("rust", "go"):
                return self.pick(index, list(ids))
            return None, DIRECT
        ids = self.by_name.get((family(facts.lang), call.name), ())
        owned = [i for i in ids
                 if self.graph.funcs[i].owner == call.recv.rsplit("::", 1)[-1]]
        if len(owned) == 1:
            return owned[0], DIRECT
        return self.by_method_name(family(facts.lang), call)

    # -- tidying ------------------------------------------------------------

    def prune(self) -> None:
        """Drop what says nothing: macros that lead nowhere, and empty top levels."""
        graph = self.graph
        for index, facts in enumerate(graph.files):
            for local, func in enumerate(facts.funcs):
                gid = self.ids[index][local]
                if func.name in facts.commands and graph.funcs[gid] is func and not func.entry:
                    func.entry = "command"
                elif func.name == "main" and not func.owner and not func.entry:
                    func.entry = "program start"
        keep = [f.kind != "macro" for f in graph.funcs]
        useful = defaultdict(list)
        for site in graph.sites:
            if graph.funcs[site[0]].kind == "macro" and site[5] != EXTERNAL:
                useful[site[0]].append(site[1])
        called = {t for _, t, *_ in graph.sites if t >= 0}
        for _ in range(6):  # macros calling macros calling functions
            changed = False
            for macro, targets in useful.items():
                if not keep[macro] and macro in called and any(
                        t < 0 or keep[t] for t in targets):
                    keep[macro] = changed = True
            if not changed:
                break
        busy = {s[0] for s in graph.sites if s[5] != EXTERNAL}
        for gid, func in enumerate(graph.funcs):
            if func.kind == "toplevel" and gid not in busy:
                keep[gid] = False
        order = [g for g in range(len(keep)) if keep[g]]
        renumber = {old: new for new, old in enumerate(order)}
        graph.funcs = [graph.funcs[g] for g in order]
        graph.func_file = [graph.func_file[g] for g in order]
        for slot in graph.slots:
            slot.impls = [renumber[i] for i in slot.impls if i in renumber]
        # In the order they are written: the sort keeps that within a line.
        graph.sites = sorted(((renumber[a], renumber[b] if b >= 0 else b, *rest)
                              for a, b, *rest in graph.sites
                              if a in renumber and (b < 0 or b in renumber)),
                             key=lambda s: (s[0], s[2]))


def resolve(files: list[FileFacts], message: Message | None = None) -> Graph:
    return Resolver(files, message).run()
