"""Who changed what and when, and which files change together, from git log."""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime

from .source import CACHE, Checkout

# A commit touching more files than this is a sweep (a rename, a licence header): it
# says little about which files belong together.
MAX_TOGETHER = 20
MIN_TOGETHER = 4
MAX_PEOPLE = 250
RENAME = re.compile(r"\{(.*?) => (.*?)\}")


@dataclass
class History:
    first: int = 0  # month number of the first commit, year * 12 + month - 1
    months: int = 0
    commits: int = 0
    people: list[dict] = field(default_factory=list)
    # one row per (file, person, month): how many commits, how many lines changed
    rows: list[tuple[int, int, int, int, int]] = field(default_factory=list)
    together: list[tuple[int, int, int, float]] = field(default_factory=list)


def renamed(path: str) -> tuple[str, str]:
    """git's `a/{b => c}/d` and `a => b`, as (old, new)."""
    if " => " not in path:
        return path, path
    match = RENAME.search(path)
    if not match:
        old, new = path.split(" => ", 1)
        return old, new
    old, new = (path[:match.start()] + part + path[match.end():] for part in match.groups())
    return old.replace("//", "/"), new.replace("//", "/")


class People:
    """One person per real person: joins addresses and names that share either."""

    def __init__(self) -> None:
        self.parent: dict[str, str] = {}
        self.names: Counter = Counter()

    def find(self, key: str) -> str:
        self.parent.setdefault(key, key)
        while self.parent[key] != key:
            self.parent[key] = self.parent[self.parent[key]]
            key = self.parent[key]
        return key

    def add(self, name: str, email: str) -> str:
        person = "n:" + " ".join(name.lower().replace(".", " ").split())
        address = "e:" + email.lower()
        self.names[address, name] += 1
        self.parent[self.find(address)] = self.find(person)
        return address


def read(checkout: Checkout, paths: list[str],
         aliases: dict[str, str] | None = None) -> History:
    # Comparing every commit with its parent is most of a build's time, and the answer
    # for one commit never changes.
    saved = CACHE.parent / "log" / f"{checkout.commit}.txt"
    if not saved.exists():
        log = checkout.git("log", "--no-merges", "-M", "--use-mailmap", "--numstat",
                           "--format=%x01%aN%x02%aE%x02%at")
        saved.parent.mkdir(parents=True, exist_ok=True)
        part = saved.with_suffix(".part")
        part.write_text(log)
        part.replace(saved)
    return digest(saved.read_text(), paths, aliases)


def digest(log: str, paths: list[str], aliases: dict[str, str] | None = None) -> History:
    """`log` is newest first, so a rename maps every older path to today's."""
    index = {path: i for i, path in enumerate(paths)}
    now: dict[str, str] = {}  # an old path -> the path it has today
    people = People()
    raw: dict[tuple[int, str, int], list[int]] = defaultdict(lambda: [0, 0])
    commits_by: Counter = Counter()
    seen_by: dict[str, list[int]] = {}
    pairs: dict[tuple[int, int], list[float]] = defaultdict(lambda: [0, 0.0])
    touched: Counter = Counter()
    total = 0
    for entry in log.split("\x01")[1:]:
        head, _, body = entry.partition("\n")
        name, email, stamp = head.split("\x02")
        when = datetime.fromtimestamp(int(stamp), UTC)
        month = when.year * 12 + when.month - 1
        who = people.add((aliases or {}).get(name, name), email)
        files, changed = set(), 0
        for line in body.splitlines():
            parts = line.split("\t")
            if len(parts) != 3:
                continue
            changed += 1
            old, new = renamed(parts[2])
            today = now.get(new, new)
            if old != new:
                now[old] = today
            file = index.get(today)
            if file is None:
                continue
            files.add(file)
            cell = raw[file, who, month]
            cell[0] += 1
            cell[1] += sum(int(n) for n in parts[:2] if n.isdigit())
        if not files:
            continue
        total += 1
        commits_by[who] += 1
        span = seen_by.setdefault(who, [month, month])
        span[0], span[1] = min(span[0], month), max(span[1], month)
        if changed > MAX_TOGETHER:
            continue
        for file in files:
            touched[file] += 1
        if len(files) > 1:
            ordered = sorted(files)
            share = 1 / (len(files) - 1)  # a two-file commit ties them closest
            for i, a in enumerate(ordered):
                for b in ordered[i + 1:]:
                    pairs[a, b][0] += 1
                    pairs[a, b][1] += share
    return assemble(people, raw, commits_by, seen_by, pairs, touched, total)


def assemble(people, raw, commits_by, seen_by, pairs, touched, total) -> History:
    count: Counter = Counter()
    names: dict[str, Counter] = defaultdict(Counter)
    span: dict[str, list[int]] = {}
    for address, n in commits_by.items():
        root = people.find(address)
        count[root] += n
        here = span.setdefault(root, list(seen_by[address]))
        here[0], here[1] = min(here[0], seen_by[address][0]), max(here[1], seen_by[address][1])
    for (address, name), n in people.names.items():
        names[people.find(address)][name] += n
    ranked = [root for root, _ in count.most_common(MAX_PEOPLE)]
    ids = {root: i for i, root in enumerate(ranked)}
    others = len(ranked) if len(count) > len(ranked) else -1
    history = History(commits=total)
    if not raw:
        return history
    history.first = min(month for _, _, month in raw)
    history.months = max(month for _, _, month in raw) - history.first + 1
    # Names only: addresses stay out of what gets published.
    history.people = [{"name": names[r].most_common(1)[0][0], "commits": count[r],
                       "first": span[r][0] - history.first, "last": span[r][1] - history.first}
                      for r in ranked]
    if others >= 0:
        rest = [r for r in count if r not in ids]
        history.people.append({"name": f"{len(rest)} others",
                               "commits": sum(count[r] for r in rest),
                               "first": min(span[r][0] for r in rest) - history.first,
                               "last": max(span[r][1] for r in rest) - history.first,
                               "rest": True})
    merged: dict[tuple[int, int, int], list[int]] = defaultdict(lambda: [0, 0])
    for (file, address, month), (n, lines) in raw.items():
        cell = merged[file, ids.get(people.find(address), others), month - history.first]
        cell[0] += n
        cell[1] += lines
    history.rows = sorted((*key, *cell) for key, cell in merged.items())
    scored = []
    for (a, b), (n, closeness) in pairs.items():
        if n >= MIN_TOGETHER:
            # Of the commits that touched either file, sweeps aside, the share with both.
            share = n / (touched[a] + touched[b] - n)
            scored.append((share * closeness ** 0.5, (a, b, int(n), round(share, 3))))
    scored.sort(key=lambda t: (-t[0], t[1]))
    history.together = [row for _, row in scored]
    return history
