"""Read and parse every file of a checkout, in parallel."""

from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor

from .config import Project, matches
from .languages import extract
from .model import FileFacts
from .source import Checkout

DOCS = (".md", ".rst", ".txt", ".adoc", ".tex", ".1", ".2", ".3", ".4", ".5", ".7",
        ".8", ".html")
BUILD = (".mk", ".cmake", ".m4", ".ac", ".am", ".in", ".spec", ".dockerfile", ".config")
DATA = (".json", ".yaml", ".yml", ".toml", ".csv", ".xml", ".conf", ".cfg", ".ini", ".lock",
        ".service", ".plist", ".sql")
STYLE = (".css", ".svg")
KINDS = ["code", "test", "docs", "build", "data", "patch"]


def kind_of(path: str, facts: FileFacts, tests: list[str]) -> str:
    name = path.rsplit("/", 1)[-1].lower()
    if matches(path, tests):
        return "test"
    if facts.lang:
        return "code"
    if name.endswith((".patch", ".diff", ".series")) or "/patches/" in path:
        return "patch"
    if name in ("makefile", "kbuild", "kconfig", "dockerfile") or name.endswith(BUILD) \
            or ".dockerfile" in name or name.startswith("dockerfile"):
        return "build"
    if name.endswith(DOCS) or "." not in name and name.isupper():
        return "docs"
    return "data" if name.endswith(DATA + STYLE) or "." in name else "docs"


def _read(job: tuple[Checkout, list[str], dict]) -> list[FileFacts]:
    checkout, paths, options = job
    out = []
    for path in paths:
        src = checkout.read(path)
        if src is None:
            continue
        facts = extract(path, src, options)
        if facts is None:
            lines = [line for line in src.split(b"\n")]
            count = len(lines) - (not lines[-1])
            facts = FileFacts(path=path, lines=count,
                              code=sum(1 for line in lines if line.strip()))
        out.append(facts)
    return out


def scan(project: Project, checkout: Checkout) -> list[FileFacts]:
    paths = [p for p in checkout.files() if not matches(p, project.exclude)]
    # Small batches of neighbours: one directory of giants should not hold up the rest.
    batches = [(checkout, paths[i:i + 12], project.options()) for i in range(0, len(paths), 12)]
    workers = min(8, os.cpu_count() or 2)
    if len(batches) < 4:
        results = map(_read, batches)
        return [f for batch in results for f in batch if f.lines]
    with ProcessPoolExecutor(workers) as pool:
        return [f for batch in pool.map(_read, batches) for f in batch if f.lines]
