import subprocess

import pytest

from watershed.config import Project
from watershed.languages import extract
from watershed.resolve import resolve


class Index:
    """A resolved set of files, asked about by function name."""

    def __init__(self, files, message=None):
        self.facts = [extract(p, s.encode(), Project("t", "t", message=message).options())
                      for p, s in files.items()]
        self.graph = resolve(self.facts, message)

    def func(self, name, path=""):
        found = [i for i, f in enumerate(self.graph.funcs) if name in (f.name, f.qualname)
                 and self.path(i).endswith(path)]
        assert len(found) == 1, f"{name}: {len(found)} functions"
        return found[0]

    def path(self, i):
        return self.graph.files[self.graph.func_file[i]].path

    def calls(self, name, path=""):
        """{target: (kind, flags)}, slots by the name they carry."""
        me, out = self.func(name, path), {}
        for caller, target, _line, flags, _ctrl, kind in self.graph.sites:
            if caller == me:
                key = self.graph.funcs[target].qualname if target >= 0 \
                    else self.graph.slots[-1 - target].name
                out[key] = (kind, flags)
        return out

    def slot(self, name):
        slot = next(s for s in self.graph.slots if s.name == name)
        return [self.graph.funcs[i].qualname for i in slot.impls]


@pytest.fixture
def index():
    return Index


@pytest.fixture
def repo(tmp_path):
    """A git repository to fill: repo(message, {path: text}, author=...)."""
    root = tmp_path / "repo"
    root.mkdir()

    def git(*args, **env):
        env = {"PATH": "/usr/bin:/bin", "HOME": str(tmp_path), **env}
        return subprocess.run(["git", "-C", str(root), *args], check=True, text=True,
                              capture_output=True, env=env).stdout

    git("init", "-q", "-b", "main")

    def commit(message, files, author="Ann Lee <ann@example.com>", when="2024-03-05"):
        for path, text in files.items():
            file = root / path
            if text is None:
                file.unlink()
            else:
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(text)
        name, email = author.rstrip(">").split(" <")
        stamp = f"{when}T12:00:00Z"
        git("add", "-A")
        git("commit", "-q", "-m", message, GIT_AUTHOR_NAME=name, GIT_AUTHOR_EMAIL=email,
            GIT_COMMITTER_NAME=name, GIT_COMMITTER_EMAIL=email, GIT_AUTHOR_DATE=stamp,
            GIT_COMMITTER_DATE=stamp)

    commit.root, commit.git = root, git
    return commit
