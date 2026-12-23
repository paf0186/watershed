"""Getting the code: a clone per project in the cache, read at one commit."""

from __future__ import annotations

import hashlib
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path

from .config import ConfigError, Project

CACHE = Path(os.environ.get("WATERSHED_CACHE", Path.home() / ".cache" / "watershed")) / "src"
MAX_BYTES = 4_000_000  # past this a file is data, whatever its name says


@dataclass
class Checkout:
    path: Path
    commit: str
    date: str  # of the commit, ISO

    def git(self, *args: str) -> str:
        return git(self.path, *args)

    def files(self) -> list[str]:
        """Tracked files, so build output and private scratch never reach the index."""
        out = subprocess.run(["git", "-C", str(self.path), "ls-files", "-s", "-z"],
                             check=True, capture_output=True).stdout.decode()
        entries = (line.split("\t", 1) for line in out.split("\0") if line)
        # 100644/100755 are files; 120000 is a symlink and 160000 a submodule.
        return sorted(path for meta, path in entries if meta.startswith("100"))

    def read(self, path: str) -> bytes | None:
        """The bytes of a text file, or None for one that is binary or huge."""
        full = self.path / path
        try:
            if not full.resolve().is_relative_to(self.path.resolve()):
                return None  # a link to somewhere else on this machine
            if full.stat().st_size > MAX_BYTES:
                return None
            data = full.read_bytes()
        except OSError:
            return None
        return None if b"\0" in data[:8000] else data


def git(path: Path, *args: str) -> str:
    done = subprocess.run(["git", "-C", str(path), *args], capture_output=True)
    if done.returncode:
        raise ConfigError(f"git {' '.join(args[:3])} in {path}: "
                          f"{done.stderr.decode(errors='replace').strip()}")
    return done.stdout.decode("utf-8", "replace")


def checkout(project: Project, update: bool = False) -> Checkout:
    if project.path:
        path = Path(project.path).expanduser()
        if not (path / ".git").exists():
            raise ConfigError(f"{project.id}: {path} is not a git checkout")
    else:
        # Named after its address too: a project file may come to point somewhere else.
        origin = hashlib.sha256(f"{project.repo} {project.branch}".encode()).hexdigest()[:8]
        path = CACHE / f"{project.id}-{origin}"
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            branch = ["--branch", project.branch] if project.branch else []
            # Whole history, for the contribution views; one branch of it.
            subprocess.run(["git", "clone", "--quiet", "--single-branch", *branch,
                            project.repo, str(path)], check=True)
        elif update:
            git(path, "fetch", "--quiet", "origin")
            git(path, "reset", "--quiet", "--hard", "@{upstream}")
    commit, date = git(path, "log", "-1", "--format=%H %cs").split()
    return Checkout(path, commit, date)
