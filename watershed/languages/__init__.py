"""Language registry.  To add one: a module with a SPEC (or SPECS), listed here."""

from __future__ import annotations

from importlib import import_module

from ..model import FileFacts
from .base import Spec, Walker

MODULES = ["c", "python", "shell", "javascript", "rust", "go"]

SPECS: list[Spec] = []
for _name in MODULES:
    _module = import_module(f".{_name}", __name__)
    SPECS.extend(getattr(_module, "SPECS", None) or [_module.SPEC])

BY_EXTENSION = {ext: spec for spec in SPECS for ext in spec.extensions}


def spec_for(path: str, head: bytes) -> Spec | None:
    """The language of a file, from its extension or its #! line."""
    name = path.rsplit("/", 1)[-1]
    if "." in name[1:]:
        return BY_EXTENSION.get("." + name.rsplit(".", 1)[-1].lower())
    first = head.split(b"\n", 1)[0].decode("utf-8", "replace")
    if first.startswith("#!"):
        for spec in SPECS:
            if any(word in first for word in spec.shebangs):
                return spec
    return None


def extract(path: str, src: bytes, options: dict) -> FileFacts | None:
    spec = spec_for(path, src[:200])
    if spec is None:
        return None
    return (spec.walker or Walker)(spec, path, src, options).run()
