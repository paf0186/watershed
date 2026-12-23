"""Project files: one TOML per codebase, in projects/ (or projects/local/, not tracked)."""

from __future__ import annotations

import fnmatch
import re
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROJECTS = ROOT / "projects"


class ConfigError(Exception):
    """A project file that cannot be used, in words its author can act on."""


@dataclass
class Subsystem:
    id: str
    label: str
    paths: list[str]
    about: str = ""
    neutral: bool = False  # supporting material, drawn in grey: tests, docs, build


@dataclass
class Message:
    """Calls that leave the process: how to spot the sender and the function that answers."""

    label: str
    name: re.Pattern
    senders: list[str]  # path globs; a function there naming a message sends it
    handler_macro: re.Pattern | None = None
    case_handlers: list[str] = field(default_factory=list)  # functions switching on it


@dataclass
class Step:
    at: str
    say: str
    jump: bool = False  # not reached from the step before by a call: say why in the text


@dataclass
class Tour:
    id: str
    title: str
    about: str
    steps: list[Step]


@dataclass
class Project:
    id: str
    name: str
    description: str = ""
    repo: str = ""
    path: str = ""
    branch: str = ""
    web: str = ""
    exclude: list[str] = field(default_factory=list)
    tests: list[str] = field(default_factory=list)
    plumbing: list[str] = field(default_factory=list)
    subsystems: list[Subsystem] = field(default_factory=list)
    message: Message | None = None
    tours: list[Tour] = field(default_factory=list)
    order: int = 100  # where it stands among the projects, lowest first
    history: bool = True
    private: bool = False  # not everybody can read it, so the site gets data built before
    people: dict[str, str] = field(default_factory=dict)  # a name in git -> who it is

    def options(self) -> dict:
        """What the language plugins need to know, picklable for the worker processes."""
        if self.message is None:
            return {}
        return {"message": self.message.name, "handler_macro": self.message.handler_macro}


def matches(path: str, patterns: list[str]) -> bool:
    """`dir/` is everything under it; anything else is a glob over the whole path."""
    return any(path.startswith(p) if p.endswith("/") else fnmatch.fnmatchcase(path, p)
               for p in patterns)


def _known(table: dict, allowed: set[str], where: str) -> dict:
    extra = set(table) - allowed
    if extra:
        raise ConfigError(f"{where}: unknown key {', '.join(sorted(extra))} "
                          f"(known: {', '.join(sorted(allowed))})")
    return table


def load(file: Path) -> Project:
    try:
        raw = tomllib.loads(file.read_text())
    except (OSError, tomllib.TOMLDecodeError) as err:
        raise ConfigError(f"{file}: {err}") from err
    where = file.name
    _known(raw, {"name", "description", "repo", "path", "branch", "web", "exclude", "tests",
                 "plumbing", "subsystem", "message", "tour", "history", "people",
                 "order", "private"}, where)
    if not raw.get("repo") and not raw.get("path"):
        raise ConfigError(f"{where}: needs `repo` (a git URL) or `path` (a local checkout)")
    project = Project(id=file.stem, name=raw.get("name", file.stem))
    for key in ("description", "repo", "path", "branch", "web", "exclude", "tests", "plumbing",
                "history", "people", "order", "private"):
        if key in raw:
            setattr(project, key, raw[key])
    for sub in raw.get("subsystem", []):
        _known(sub, {"id", "label", "paths", "about", "neutral"}, f"{where} [[subsystem]]")
        project.subsystems.append(Subsystem(
            sub.get("id") or re.sub(r"\W+", "-", sub["label"].lower()).strip("-"),
            sub["label"], sub["paths"], sub.get("about", ""), sub.get("neutral", False)))
    if "message" in raw:
        msg = _known(raw["message"], {"label", "name", "senders", "handler_macro",
                                      "case_handlers"}, f"{where} [message]")
        project.message = Message(
            msg["label"], re.compile(msg["name"]), msg["senders"],
            re.compile(msg["handler_macro"]) if "handler_macro" in msg else None,
            msg.get("case_handlers", []))
    for tour in raw.get("tour", []):
        _known(tour, {"id", "title", "about", "step"}, f"{where} [[tour]]")
        project.tours.append(Tour(
            tour["id"], tour["title"], tour.get("about", ""),
            [Step(**_known(s, {"at", "say", "jump"}, f"{where} tour {tour['id']}"))
             for s in tour["step"]]))
    return project


def load_all(names: list[str] | None = None) -> list[Project]:
    files = {f.stem: f for folder in (PROJECTS, PROJECTS / "local")
             for f in sorted(folder.glob("*.toml"))}
    missing = [n for n in names or [] if n not in files]
    if missing:
        raise ConfigError(f"no project file for {', '.join(missing)} "
                          f"(have: {', '.join(files) or 'none'})")
    return sorted((load(files[n]) for n in names or files),
                  key=lambda p: (p.order, p.name.lower()))
