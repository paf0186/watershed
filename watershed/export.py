"""Turn a resolved graph into the JSON the browser reads.

Three files per project, so the first picture needs only the first:
  core.json     files, functions, links between files, subsystems, tours
  calls.json    every call site, in source order
  history.json  who changed what, when, and what changes together

Columns rather than records: they compress well and load straight into arrays.
docs/DATA.md describes every field.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict, deque
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from . import layout, metrics
from .config import ConfigError, Project, Subsystem, matches
from .history import History
from .model import EXTERNAL, KIND_NAMES, REFERENCE
from .resolve import Graph
from .scan import KINDS, kind_of
from .source import Checkout

FORMAT = 1
NOWHERE = 9999
MAX_HOPS = 6  # between two steps of a tour


def subsystems_for(project: Project, graph: Graph) -> tuple[list[Subsystem], list[int]]:
    """The project's own subsystems, or its largest directories when it names none."""
    paths = [f.path for f in graph.files]
    subs = project.subsystems or guess_subsystems(project, graph)
    if not any("*" in s.paths for s in subs):
        subs = [*subs, Subsystem("other", "Everything else", ["*"], neutral=True)]
    group = [next(i for i, s in enumerate(subs) if matches(path, s.paths)) for path in paths]
    used = sorted(set(group))
    renumber = {old: new for new, old in enumerate(used)}
    return [subs[i] for i in used], [renumber[g] for g in group]


def guess_subsystems(project: Project, graph: Graph, most: int = 10) -> list[Subsystem]:
    """Split the biggest directory until there are enough, so no one part is everything."""
    size: Counter = Counter()  # with what lies deeper
    own: Counter = Counter()  # without
    children: dict[str, set[str]] = defaultdict(set)
    tests = [f.path for f in graph.files if kind_of(f.path, f, project.tests) == "test"]
    skip = set(tests)
    for facts in graph.files:
        if not facts.lang or facts.path in skip:
            continue
        parts = facts.path.split("/")
        own["/".join(parts[:-1]) + "/"] += facts.code
        for depth in range(1, len(parts)):
            folder = "/".join(parts[:depth]) + "/"
            size[folder] += facts.code
            children["/".join(parts[:depth - 1]) + "/" if depth > 1 else ""].add(folder)
    whole = set(children[""])
    split: set[str] = set()  # for the files that lie directly in them
    while whole and len(whole) + len(split) < most:
        biggest = max(whole, key=lambda d: (size[d] if children[d] else 0, d))
        inside = children[biggest]
        if not inside or len(whole) + len(split) - 1 + len(inside) > most + 4:
            break
        whole = whole - {biggest} | inside
        if own[biggest]:
            split.add(biggest)
    top = sorted(whole | split, key=lambda d: -(own if d in split else size)[d])[:most]
    # A file goes to the first part that matches, so the deepest come first.
    top.sort(key=lambda d: -d.count("/"))
    subs = [Subsystem(d.strip("/").replace("/", "-"), d.strip("/"), [d]) for d in top]
    if tests:
        subs.insert(0, Subsystem("tests", "Tests", tests, neutral=True))
    return subs


def find(graph: Graph, at: str) -> int:
    """The function a tour step names: `name`, `Class.name`, or `path:name`."""
    path, _, name = at.rpartition(":")
    found = [i for i, f in enumerate(graph.funcs) if name in (f.name, f.qualname)
             and (not path or f"/{graph.files[graph.func_file[i]].path}".endswith(f"/{path}"))]
    if not found:
        raise ConfigError(f"tour step {at!r}: no such function")
    if len({graph.func_file[i] for i in found}) == 1:
        found = [max(found, key=lambda i: graph.funcs[i].end - graph.funcs[i].start)]
    if len(found) > 1:
        code = [i for i in found if graph.funcs[i].kind != "macro"]
        found = code or found
    if len(found) > 1:
        where = ", ".join(graph.files[graph.func_file[i]].path for i in found[:6])
        raise ConfigError(f"tour step {at!r}: {len(found)} functions have that name "
                          f"({where}); write it as path:name")
    return found[0]


def route(graph: Graph, calls: dict[int, list], start: int, goal: int) -> list[int] | None:
    """The shortest chain of calls between two functions."""
    before = {start: start}
    queue = deque([(start, 0)])
    while queue:
        here, hops = queue.popleft()
        if here == goal:
            path = [goal]
            while path[-1] != start:
                path.append(before[path[-1]])
            return path[::-1]
        if hops < MAX_HOPS:
            for there in calls.get(here, ()):
                if there not in before:
                    before[there] = here
                    queue.append((there, hops + 1))
    return None


def tours_for(project: Project, graph: Graph) -> list[dict]:
    """Tours with every step found in the code, and every hop between them checked."""
    calls: dict[int, list[int]] = defaultdict(list)
    for caller, target, _line, _flags, _ctrl, kind in graph.sites:
        if kind not in (EXTERNAL, REFERENCE):
            calls[caller].extend([target] if target >= 0 else graph.slots[-1 - target].impls)
    tours, problems = [], []
    for tour in project.tours:
        steps, last = [], None
        for step in tour.steps:
            try:
                func = find(graph, step.at)
            except ConfigError as err:
                problems.append(f"{tour.id}: {err}")
                continue
            via: list[int] = []
            if last is not None and not step.jump:
                path = route(graph, calls, last, func)
                if path is None:
                    problems.append(f"{tour.id}: no calls lead from "
                                    f"{graph.funcs[last].name} to {step.at}; mark the step "
                                    "`jump = true` and say how control gets there")
                else:
                    via = path[1:-1]
            steps.append({"f": func, "say": " ".join(step.say.split()), "via": via,
                          **({"jump": True} if step.jump else {})})
            last = func
        tours.append({"id": tour.id, "title": tour.title, "about": tour.about, "steps": steps})
    if problems:
        raise ConfigError(f"{project.id}: " + "\n  ".join(["tours do not match the code:",
                                                           *problems]))
    return tours


def core(project: Project, checkout: Checkout, graph: Graph, history: History) -> dict:
    files, funcs = graph.files, graph.funcs
    if not files:
        raise ConfigError(f"{project.id}: no text files to index")
    subs, group = subsystems_for(project, graph)
    kinds = [KINDS.index(kind_of(f.path, f, project.tests)) for f in files]
    links = metrics.file_links(graph)
    quiet = [k != KINDS.index("code") for k in kinds]
    dull = metrics.plumbing(graph, project.plumbing, quiet)
    layers = metrics.layer_links(graph, dull, quiet)
    heights = metrics.levels(len(files), layers, quiet)
    linked = np.zeros(len(files), dtype=bool)
    for a, b in layers:
        for f in (a, b):
            linked[f] |= quiet[f] or not (quiet[a] or quiet[b])
    relief = metrics.relief(heights, linked & ~np.array(quiet), linked)
    groups = np.array(group)
    weight: Counter = Counter()
    for (a, b, kind), n in links.items():
        weight[min(a, b), max(a, b)] += (
            metrics.WEIGHT[kind] * np.log1p(n) * (0.3 if quiet[a] or quiet[b] else 1))
    by_calls = _cluster(len(files), weight, groups)
    by_change = _cluster(len(files), Counter({(a, b): share * min(n, 30) ** 0.5
                                              for a, b, n, share in history.together[:12000]}),
                         groups)
    langs = sorted({f.lang for f in files})
    branches: Counter = Counter()
    for i, func in enumerate(funcs):
        branches[graph.func_file[i]] += func.branches
    owners = sorted({f.owner for f in funcs})
    owner_id = {o: i for i, o in enumerate(owners)}
    func_kinds = ["function", "method", "macro", "toplevel"]
    return {
        "format": FORMAT,
        "project": {"id": project.id, "name": project.name,
                    "description": project.description, "commit": checkout.commit,
                    "date": checkout.date, "web": project.web,
                    "raw": "" if project.private else raw_url(project.web),
                    "repo": project.repo, "private": project.private,
                    "built": datetime.now(UTC).strftime("%Y-%m-%d"),
                    "fit": round(metrics.downhill(heights, links, quiet), 3),
                    "message": project.message.label if project.message else ""},
        "subsystems": [{"id": s.id, "label": s.label, "about": s.about,
                        "neutral": s.neutral} for s in subs],
        "langs": langs, "kinds": KINDS, "linkKinds": KIND_NAMES,
        "files": {
            "path": [f.path for f in files],
            "group": group, "kind": kinds, "lang": [langs.index(f.lang) for f in files],
            "lines": [f.lines for f in files], "code": [f.code for f in files],
            "comment": [f.comment for f in files],
            "branches": [branches[i] for i in range(len(files))],
            "level": [round(float(h), 2) for h in heights],
            "relief": [round(float(r), 3) for r in relief],
            "linked": [int(x) for x in linked],
            "calls3d": _flat(by_calls), "change3d": _flat(by_change),
        },
        "owners": owners, "funcKinds": func_kinds,
        "funcs": {
            "name": [f.name for f in funcs], "owner": [owner_id[f.owner] for f in funcs],
            "file": graph.func_file, "start": [f.start for f in funcs],
            "len": [f.end - f.start + 1 for f in funcs],
            "kind": [func_kinds.index(f.kind) for f in funcs],
            "branches": [f.branches for f in funcs],
            "plumbing": [i for i, d in enumerate(dull) if d],
            "entry": {str(i): f.entry for i, f in enumerate(funcs) if f.entry},
        },
        "links": _columns(sorted((*k, n) for k, n in links.items()), ["a", "b", "kind", "n"]),
        "includes": _columns(sorted(graph.includes), ["a", "b"]),
        "tours": tours_for(project, graph),
    }


def _cluster(count: int, weight: Counter, groups: np.ndarray) -> np.ndarray:
    pairs = np.array(list(weight), dtype=np.int64).reshape(-1, 2)
    return layout.cluster(count, pairs, np.array(list(weight.values()), dtype=float), groups)


def _flat(points: np.ndarray) -> list[int]:
    """Thousandths, in one row. NOWHERE for a file that no link places."""
    whole = np.where(np.isnan(points), NOWHERE, points * 1000).round()
    return whole.astype(int).ravel().tolist()


def _columns(rows: list[tuple], names: list[str]) -> dict[str, list]:
    return {name: [row[i] for row in rows] for i, name in enumerate(names)}


def raw_url(web: str) -> str:
    """Where the page can fetch a file's text: GitHub allows it from any site."""
    prefix = "https://github.com/"
    if not web.startswith(prefix):
        return ""
    return "https://raw.githubusercontent.com/" + web[len(prefix):].replace("/blob/", "/", 1)


def calls(graph: Graph) -> dict:
    """Call sites grouped by caller; lines are offsets from the caller's first line."""
    per_caller = [0] * len(graph.funcs)
    target, line, how, ctrl = [], [], [], []
    for caller, to, at, flags, control, kind in graph.sites:
        per_caller[caller] += 1
        start = graph.funcs[caller].start
        target.append(to)
        line.append(at - start)
        how.append(kind * 16 + flags)
        ctrl.append(control - start + 1 if control else 0)
    return {"format": FORMAT, "count": per_caller, "target": target, "line": line,
            "how": how, "ctrl": ctrl,
            "slots": [{"n": s.name, "k": s.kind, **({"t": s.table} if s.table else {}),
                       **({"f": s.impls} if s.impls else {})} for s in graph.slots]}


def history_json(history: History) -> dict:
    return {"format": FORMAT, "first": history.first, "months": history.months,
            "commits": history.commits, "people": history.people,
            "rows": _columns(history.rows, ["file", "who", "month", "n", "lines"]),
            "together": _columns(history.together[:4000], ["a", "b", "n", "share"])}


def summary(data: dict) -> dict:
    """What the project picker shows without loading the project."""
    files, funcs = data["files"], data["funcs"]
    code = [n for n, k in zip(files["code"], files["kind"], strict=True) if k < 2]
    return {**{k: data["project"][k] for k in ("id", "name", "description", "commit", "date")},
            "files": len(files["path"]), "funcs": len(funcs["name"]), "code": sum(code),
            "tours": len(data["tours"])}


def write(folder: Path, name: str, data: dict) -> int:
    folder.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    part = folder / f"{name}.part"
    part.write_text(text)
    part.replace(folder / name)
    return len(text)


__all__ = ["REFERENCE", "calls", "core", "history_json", "summary", "write"]
