"""What a language plugin reports about one file, before anything is resolved.

A plugin only says what the text says: this function calls something named X.
Working out which X that is needs the whole project, and happens in resolve.py.
"""

from __future__ import annotations

from dataclasses import dataclass, field

# Where a call sits in its function's control flow.  Bits, kept with every call.
LOOP = 1  # runs in a loop
COND = 2  # runs only on some branch
ERROR = 4  # on an error-handling path
CLEANUP = 8  # in a finally block or after an `out:` style label

# How sure the link from a call to its target is, and of what sort.
DIRECT = 0  # a call by name
INDIRECT = 1  # through a function pointer or table of operations
INFERRED = 2  # a method call whose receiver's type was not known
REFERENCE = 3  # not called here: passed on as a callback or put in a table
MESSAGE = 4  # sent to another process or node, and handled there
EXTERNAL = 5  # outside the project: the kernel, libc, a library
KIND_NAMES = ["direct", "indirect", "inferred", "reference", "message", "external"]


@dataclass(slots=True)
class Func:
    name: str
    start: int  # 1-based first line
    end: int
    kind: str = "function"  # function | method | macro | toplevel
    static: bool = False
    branches: int = 0
    owner: str = ""  # enclosing class, impl or outer function
    entry: str = ""  # how it is entered from outside, when the text says so
    takes: int = -1  # number of parameters, -1 when not known or variable

    @property
    def qualname(self) -> str:
        return f"{self.owner}.{self.name}" if self.owner else self.name


@dataclass(slots=True)
class Call:
    func: int  # index into FileFacts.funcs
    name: str
    line: int
    flags: int = 0
    ctrl: int = 0  # line of the nearest enclosing if/for/case, 0 when none
    kind: int = DIRECT
    recv: str = ""  # receiver text for a.b() -> "a"
    to: str = ""  # for a REFERENCE, the function it was passed to, or `=` and a variable
    args: int = -1  # for an INDIRECT one, how many arguments


@dataclass(slots=True)
class Assign:
    """A function stored in a named slot: `.read_iter = ll_file_read_iter`."""

    slot: str
    func: str
    table: str  # struct type, or "" when not known
    line: int


@dataclass(slots=True)
class FileFacts:
    path: str
    lang: str = ""
    lines: int = 0
    code: int = 0
    comment: int = 0
    funcs: list[Func] = field(default_factory=list)
    calls: list[Call] = field(default_factory=list)
    assigns: list[Assign] = field(default_factory=list)
    imports: list[tuple[str, str, str]] = field(default_factory=list)  # local, module, name
    types: dict[str, str] = field(default_factory=dict)  # "func:var" or "Class.attr" -> type
    bases: dict[str, list[str]] = field(default_factory=dict)  # class -> base classes
    tokens: list[tuple[int, str, int, bool]] = field(default_factory=list)
    # tokens: (func, message name, line, is a case label), for config [[message]]
    commands: list[str] = field(default_factory=list)  # functions a CLI dispatches to
    handlers: list[tuple[str, str, int]] = field(default_factory=list)  # message, func, line
    # For function pointers in C; pointers.py says how places are written.
    flows: list[tuple[str, str]] = field(default_factory=list)  # to, from
    params: dict[int, list[str]] = field(default_factory=dict)
    macros: dict[str, tuple[list[str], str]] = field(default_factory=dict)
    uses: list[tuple[str, list[str], str, int]] = field(default_factory=list)
