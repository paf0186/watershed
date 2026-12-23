"""The watershed command."""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

from . import export, history
from .config import PROJECTS, ROOT, ConfigError, Project, load_all
from .resolve import resolve
from .scan import scan
from .source import checkout

DATA = ROOT / "web" / "public" / "data"
PREBUILT = ROOT / "prebuilt"  # tracked: data of projects that not everybody can read


def build_one(project: Project, out: Path, update: bool) -> dict:
    began = time.monotonic()
    here = checkout(project, update)
    files = scan(project, here)
    graph = resolve(files, project.message)
    past = history.read(here, [f.path for f in files], project.people) if project.history \
        else history.History()
    core = export.core(project, here, graph, past)
    folder = out / project.id
    size = export.write(folder, "core.json", core)
    size += export.write(folder, "calls.json", export.calls(graph))
    size += export.write(folder, "history.json", export.history_json(past))
    info = export.summary(core)
    print(f"{project.id}: {info['files']:,} files, {info['funcs']:,} functions, "
          f"{len(graph.sites):,} call sites, {past.commits:,} commits at "
          f"{here.commit[:10]}; {size / 1e6:.1f} MB in {time.monotonic() - began:.1f} s")
    return info


def use_prebuilt(kept: Path, folder: Path) -> dict:
    """Take the data that was built where the code could be read."""
    core = json.loads((kept / "core.json").read_text())
    if core["format"] != export.FORMAT:
        raise ConfigError(f"{kept} has format {core['format']}, not {export.FORMAT}: "
                          f"run `watershed build {folder.name}` where its code can be read")
    shutil.copytree(kept, folder, dirs_exist_ok=True)
    print(f"{folder.name}: built before, at {core['project']['commit'][:10]}")
    return export.summary(core)


def cmd_build(args: argparse.Namespace) -> None:
    done = {}
    for project in load_all(args.project):
        kept = PREBUILT / project.id
        if project.private and not args.project:
            # Nobody named it, and whoever builds the site may not be able to read it.
            if kept.exists():
                done[project.id] = use_prebuilt(kept, args.out / project.id)
            else:
                print(f"{project.id}: private, and nothing in {kept}: left out")
            continue
        done[project.id] = build_one(project, args.out, args.update)
        if project.private:
            shutil.copytree(args.out / project.id, kept, dirs_exist_ok=True)
            print(f"{project.id}: copied to {kept}; commit it to update the site")
    index = args.out / "index.json"
    # Building one project keeps the others that were built before.
    known = json.loads(index.read_text())["projects"] if index.exists() else []
    order = [p.id for p in load_all()]
    merged = {**{p["id"]: p for p in known if (args.out / p["id"]).exists()}, **done}
    ranked = sorted(merged.values(),
                    key=lambda p: order.index(p["id"]) if p["id"] in order else len(order))
    export.write(args.out, "index.json", {"format": export.FORMAT, "projects": ranked})


def cmd_add(args: argparse.Namespace) -> None:
    """Write a starting project file; everything in it can be edited or left out."""
    source = args.source.rstrip("/")
    name = args.name or re.sub(r"\W+", "-", source.removesuffix(".git").rsplit("/", 1)[-1])
    local = Path(source).expanduser()
    lines = [f'name = "{name}"', 'description = ""']
    if local.exists():
        lines.append(f'path = "{local.resolve()}"')
        folder = PROJECTS / "local"  # not tracked: a local path is nobody else's business
    else:
        lines.append(f'repo = "{source}"')
        folder = PROJECTS
        if source.startswith("https://github.com/"):
            lines.append(f'web = "{source.removesuffix(".git")}/blob/{{commit}}/{{path}}"')
    lines += ['tests = ["tests/", "test/", "*/tests/*", "*/test_*", "*_test.*"]', "",
              "# With no [[subsystem]], the largest directories are used: docs/PROJECTS.md"]
    folder.mkdir(exist_ok=True)
    file = folder / f"{name.lower()}.toml"
    if file.exists():
        raise ConfigError(f"{file} exists; edit it, or pass --name")
    file.write_text("\n".join(lines) + "\n")
    print(f"wrote {file}\nnext: watershed build {file.stem}")


def cmd_serve(args: argparse.Namespace) -> None:
    dist = ROOT / "web" / "dist"
    if not dist.exists():
        subprocess.run(["npm", "ci", "--silent"], cwd=ROOT / "web", check=True)
        subprocess.run(["npm", "run", "--silent", "build"], cwd=ROOT / "web", check=True)
    handler = functools.partial(Handler, directory=str(dist), data=args.data.resolve())
    with http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"http://127.0.0.1:{args.port}/")
        server.serve_forever()


class Handler(http.server.SimpleHTTPRequestHandler):
    """The built page, with data read fresh, and the text of local projects' files."""

    def __init__(self, *args, data: Path = DATA, **kwargs) -> None:
        self.data = data  # the parent answers the request before it returns
        super().__init__(*args, **kwargs)

    def translate_path(self, path: str) -> str:
        # The parent takes out every `..` and maps the rest below `directory`.
        clean = Path(super().translate_path(path)).relative_to(self.directory)
        if clean.parts[:1] == ("data",):
            return str(self.data.joinpath(*clean.parts[1:]))
        return str(Path(self.directory) / clean)

    def do_GET(self) -> None:
        # Another site may point its own name at this machine to read what is served here.
        if self.headers.get("Host", "").rsplit(":", 1)[0] not in ("127.0.0.1", "localhost"):
            self.send_error(403)
            return
        path = urllib.parse.unquote(self.path.split("?", 1)[0])
        match = re.fullmatch(r"/source/([\w.-]+)/(.+)", path)
        try:
            if match:
                self.send_source(*match.groups())
            else:
                super().do_GET()
        except ConnectionError:
            self.close_connection = True  # the reader went to another page meanwhile

    def send_source(self, name: str, path: str) -> None:
        try:
            here = checkout(load_all([name])[0])
            # Only tracked files: never whatever else is lying in the checkout.
            data = here.read(path) if path in self.tracked(here) else None
        except ConfigError:
            data = None
        if data is None:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    @staticmethod
    @functools.lru_cache(8)
    def _files(path: Path, commit: str) -> frozenset[str]:
        out = subprocess.run(["git", "-C", str(path), "ls-files", "-z"], check=True,
                             capture_output=True).stdout.decode()
        return frozenset(out.split("\0"))

    def tracked(self, here) -> frozenset[str]:
        return self._files(here.path, here.commit)

    def log_message(self, *args) -> None:
        pass


def parser() -> argparse.ArgumentParser:
    top = argparse.ArgumentParser(prog="watershed", description=__doc__)
    sub = top.add_subparsers(required=True, metavar="COMMAND")
    p = sub.add_parser("build", help="index projects into web/public/data")
    p.add_argument("project", nargs="*", help="which (default: every file in projects/)")
    p.add_argument("--update", action="store_true", help="fetch the newest code first")
    p.add_argument("--out", type=Path, default=DATA)
    p.set_defaults(func=cmd_build)
    p = sub.add_parser("add", help="start a project file for a git URL or a local checkout")
    p.add_argument("source")
    p.add_argument("--name")
    p.set_defaults(func=cmd_add)
    p = sub.add_parser("serve", help="open the views on this machine")
    p.add_argument("--port", type=int, default=8750)
    p.add_argument("--data", type=Path, default=DATA, help="what `build --out` wrote")
    p.set_defaults(func=cmd_serve)
    return top


def main(argv: list[str] | None = None) -> None:
    args = parser().parse_args(argv)
    try:
        args.func(args)
    except ConfigError as err:
        sys.exit(f"watershed: {err}")
    except KeyboardInterrupt:
        sys.exit(130)


if __name__ == "__main__":
    main()
