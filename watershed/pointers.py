"""Which functions a C function pointer can hold.

A field-based, flow-insensitive points-to analysis: every struct field, local, parameter,
file-level array and return value is one place, whichever object it belongs to, and
functions spread along the assignments between places. It cannot tell two objects of a
type apart. So it finds all who could answer a call and at times a few who never do.

The C plugin reports copies as pairs of places, written as text:
    .name        a struct field                 v:3:name   a local or parameter of function 3
    f:name       a function, or an array        r:name     what the function `name` returns
    a:name:2     an argument of `name`          R:3        what function 3 of the file returns
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Callable, Iterable

from .model import Assign, FileFacts

# A place that could hold more functions than this by way of copies says nothing.
MOST = 48

PAIR = re.compile(r"\.(\w+)\s*=\s*((?:[^,{}()]|\([^()]*\))+)")
STRUCT = re.compile(r"\bstruct\s+(\w+)\s+[\w#\s\[\]]*=")
USE = re.compile(r"\b([A-Z_][A-Z0-9_]{3,})\s*\(")
# Macros of the kernel's own headers that fill in tables.
KNOWN = {"__ATTR": (["_name", "_mode", "_show", "_store"],
                    "{ .show = _show, .store = _store }")}


def worth_keeping(body: str) -> bool:
    """A macro that fills in a table, or hands its arguments to one that may."""
    return bool(PAIR.search(body)) or bool(
        re.match(r"\s*(?:static\s[^;]*?=\s*)?[A-Z_][A-Z0-9_]{3,}\s*\(", body))


def arguments(text: str, start: int) -> list[str]:
    """The arguments of a call whose `(` is at `start`."""
    out, depth, last = [], 0, start + 1
    for i in range(start, len(text)):
        c = text[i]
        if c in "([{":
            depth += 1
        elif c in ")]}":
            depth -= 1
            if not depth:
                out.append(text[last:i].strip())
                return out
        elif c == "," and depth == 1:
            out.append(text[last:i].strip())
            last = i + 1
    return []


def expand(macros: dict[str, tuple[list[str], str]], name: str, args: list[str],
           table: str = "", depth: int = 0) -> Iterable[tuple[str, str, str]]:
    """(field, function, struct type) for each table entry that a use of a macro makes."""
    known = macros.get(name) or KNOWN.get(name)
    if known is None or depth > 4:
        return
    params, body = known
    values = dict(zip(params, args, strict=False))
    if values:
        # `name##_show` pastes; `#name` would only be a string.
        words = re.compile(r"(?<![#\w])(" + "|".join(map(re.escape, values)) + r")\b")
        body = re.sub(r"\s*##\s*", "\x00", body)
        body = words.sub(lambda m: values[m[1]], body.replace("\x00", "\x00 "))
        body = re.sub(r"\x00 ?", "", body)
    kind = STRUCT.search(body)
    table = kind[1] if kind else table
    for match in PAIR.finditer(body):
        value = re.sub(r"^\(\s*[\w\s*]+\)\s*|^&", "", match[2].strip())
        if re.fullmatch(r"[a-zA-Z_]\w*", value) and value != "NULL":
            yield match[1], value, table
    for match in USE.finditer(body):
        yield from expand(macros, match[1], arguments(body, match.end() - 1), table, depth + 1)


def fill_tables(files: list[FileFacts]) -> None:
    """Turn uses of table macros into the assignments they stand for."""
    macros = {name: made for facts in files for name, made in facts.macros.items()}
    for facts in files:
        for name, args, table, line in facts.uses:
            for slot, func, kind in expand(macros, name, args, table):
                facts.assigns.append(Assign(slot, func, kind, line))
                facts.flows.append((f".{slot}", f"f:{func}"))


class Places:
    """What each place can hold, once run() has spread the functions around."""

    def __init__(self, files: list[FileFacts], ids: list[dict[int, int]],
                 find: Callable[[int, str], int | None]):
        self.files, self.ids, self.find = files, ids, find
        self.holds: dict[tuple, set[int]] = defaultdict(set)
        self.next: dict[tuple, set[tuple]] = defaultdict(set)
        self.params = {ids[index][local]: names for index, facts in enumerate(files)
                       for local, names in facts.params.items()}

    def key(self, index: int, place: str) -> tuple | int | None:
        """A place as a key, or the function that it is."""
        if place[0] == ".":
            return (".", place[1:])
        what, _, rest = place.partition(":")
        if what == "v":
            local, _, name = rest.partition(":")
            return ("v", self.ids[index][int(local)], name)
        if what == "R":
            return ("r", self.ids[index][int(rest)])
        if what == "f":
            found = self.find(index, rest)
            return found if found is not None else ("g", index, rest)
        name, _, number = rest.partition(":")
        func = self.find(index, name)
        if func is None:
            return None
        if what == "r":
            return ("r", func)
        names = self.params.get(func, [])
        return ("v", func, names[int(number)]) if int(number) < len(names) else None

    def run(self) -> None:
        for index, facts in enumerate(self.files):
            for to, frm in facts.flows:
                a, b = self.key(index, to), self.key(index, frm)
                if not isinstance(a, tuple) or b is None or a == b:
                    continue
                if isinstance(b, tuple):
                    self.next[b].add(a)
                else:
                    self.holds[a].add(b)
        direct = {place: len(funcs) for place, funcs in self.holds.items()}
        todo = list(self.holds)
        while todo:
            place = todo.pop()
            funcs = self.holds[place]
            if len(funcs) > max(MOST, direct.get(place, 0)):
                continue
            for to in self.next.get(place, ()):
                more = funcs - self.holds[to]
                if more:
                    self.holds[to] |= more
                    todo.append(to)

    def at(self, place: tuple) -> set[int]:
        found = self.holds.get(place, set())
        return found if len(found) <= MOST or place[0] == "." else set()
