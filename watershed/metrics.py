"""Numbers computed from the whole graph: call level, and which functions are plumbing."""

from __future__ import annotations

import re
from collections import Counter, defaultdict

import numpy as np
from scipy.sparse import coo_matrix, diags, identity
from scipy.sparse.linalg import spsolve

from .model import DIRECT, EXTERNAL, INDIRECT, INFERRED, MESSAGE, REFERENCE
from .resolve import Graph

# How much one link of each kind says about who sits above whom.
WEIGHT = {DIRECT: 1.0, INDIRECT: 0.6, INFERRED: 0.5, REFERENCE: 0.2, MESSAGE: 1.0}
INCLUDE_WEIGHT = 0.4


def file_links(graph: Graph) -> dict[tuple[int, int, int], int]:
    """Call sites between files: (from, to, kind) -> count."""
    links: Counter = Counter()
    for caller, target, _line, _flags, _ctrl, kind in graph.sites:
        if kind == EXTERNAL:
            continue
        a = graph.func_file[caller]
        for callee in [target] if target >= 0 else graph.slots[-1 - target].impls:
            b = graph.func_file[callee]
            if a != b:
                links[a, b, kind] += 1
    return dict(links)


def layer_links(graph: Graph, dull: list[bool], quiet: list[bool]) -> dict:
    """File-to-file weights for deciding who sits above whom.

    Differs from what is drawn in three ways, each of which hides the layering:
    - A function that calls through a table (`dt_write` -> `->dbo_write`) is a door,
      not a layer: its callers count as calling the implementations.
    - A helper called from everywhere puts every caller one step above it, which says
      nothing about them.  Links into popular files count for less.
    - Tests (`quiet` files) call into every layer; they take a level but give none.
    """
    doors: dict[int, set[int]] = defaultdict(set)
    for caller, target, _line, _flags, _ctrl, kind in graph.sites:
        if kind == INDIRECT:
            doors[caller].update(graph.slots[-1 - target].impls)
    raw: Counter = Counter()
    for caller, target, _line, _flags, _ctrl, kind in graph.sites:
        if kind == EXTERNAL or (target >= 0 and dull[target]):
            continue
        a = graph.func_file[caller]
        callees = [target] if target >= 0 else graph.slots[-1 - target].impls
        weight = WEIGHT[kind] / max(1, len(callees))
        for callee in callees:
            beyond = doors.get(callee) if kind != MESSAGE else None
            if beyond:
                for impl in beyond:
                    raw[a, graph.func_file[impl]] += WEIGHT[INDIRECT] / len(beyond)
            else:
                raw[a, graph.func_file[callee]] += weight
    callers = Counter(b for a, b in raw if a != b)
    out = {}
    for (a, b), n in raw.items():
        if a != b:
            out[a, b] = float(np.log1p(n) / callers[b] ** 0.75) * (0.02 if quiet[a] else 1)
    called = {b for _, b in out} | {a for a, _ in out}
    for a, b in graph.includes:
        # A header of declarations has no calls to place it; its includers do.
        if b not in called or a not in called:
            out[a, b] = out.get((a, b), 0) + INCLUDE_WEIGHT * (0.02 if quiet[a] else 1)
    return out


def levels(count: int, weights: dict[tuple[int, int], float]) -> tuple[np.ndarray, float]:
    """A height for every file such that calls run downhill, one step per call.

    These are the trophic levels of MacKay, Johnson and Sansom, "How directed is a
    directed network?" (2020): minimise sum w (h[caller] - h[callee] - 1)^2.  Unlike
    longest-path depth they are defined with cycles, and one odd call moves little.

    Returns the levels, and how well they fit: 1 when every call drops exactly one
    level, 0 when calls run every way.
    """
    if not weights:
        return np.zeros(count), 0.0
    pairs = np.array(list(weights), dtype=np.int64)
    w = np.array(list(weights.values()))
    a, b = pairs[:, 0], pairs[:, 1]
    out = np.bincount(a, w, count)
    into = np.bincount(b, w, count)
    both = coo_matrix((np.r_[w, w], (np.r_[a, b], np.r_[b, a])), shape=(count, count)).tocsc()
    # The small term holds each separate piece near zero, where it is otherwise free.
    system = diags(out + into) - both + 1e-4 * identity(count)
    h = np.asarray(spsolve(system.tocsc(), out - into))
    misfit = float(np.sum(w * (h[a] - h[b] - 1) ** 2) / np.sum(w))
    return h, max(0.0, 1.0 - misfit)


def relief(h: np.ndarray, sample: np.ndarray, linked: np.ndarray) -> np.ndarray:
    """Levels as 0..1 heights, half by value and half by rank among the `sample` files.

    By value alone a few outliers flatten everything between them; by rank alone the
    gaps between layers disappear.  Files with no links lie at the bottom.
    """
    out = np.zeros(len(h))
    known = np.sort(h[sample]) if sample.any() else np.sort(h[linked])
    if not len(known):
        return out
    low, high = np.percentile(known, [2, 98])
    value = np.clip((h - low) / max(high - low, 1e-9), 0, 1)
    rank = np.searchsorted(known, h, side="right") / len(known)
    out[linked] = ((value + rank) / 2)[linked]
    return out


SHORT, POPULAR = 12, 10  # lines, and callers, of what counts as an accessor


def plumbing(graph: Graph, patterns: list[str]) -> list[bool]:
    """Functions that say nothing about where control goes: logging, assertions, locks.

    Those the project names, any called from over 4% of all files, and short ones that
    many call and that call nothing in turn, such as accessors.
    """
    named = re.compile("|".join(f"(?:{p})" for p in patterns)) if patterns else None
    files, callers, callees = defaultdict(set), defaultdict(set), defaultdict(set)
    for caller, target, *_ in graph.sites:
        if target >= 0:
            files[target].add(graph.func_file[caller])
            callers[target].add(caller)
            callees[caller].add(target)
    coded = len({graph.func_file[c] for c, *_ in graph.sites}) or 1
    limit = max(25, 0.04 * coded)
    dull = [bool(named and named.fullmatch(f.name)) or len(files[i]) > limit
            for i, f in enumerate(graph.funcs)]
    small = [i for i, f in enumerate(graph.funcs)
             if f.end - f.start < SHORT and len(callers[i]) >= POPULAR]
    for _ in range(2):  # twice, for accessors that use another accessor
        for i in small:
            dull[i] = dull[i] or all(dull[t] for t in callees[i])
    return dull
