"""Make a small repository, index it and serve it: what the browser tests look at.

    uv run python web/e2e/sample.py PORT
"""

import os
import subprocess
import sys
import tempfile
from pathlib import Path

from watershed import cli, config, history

FILES = {
    "README.md": "# Sample\n",
    "app/main.c": """#include "io.h"
int app_write(struct file *f)
{
	if (!f)
		return -1;
	return io_write(f);
}
int main(void)
{
	return app_write(0);
}
""",
    "core/io.h": "struct file { const struct store_ops *ops; };\n"
                 "int io_write(struct file *f);\n",
    "core/io.c": """#include "io.h"
struct store_ops { int (*write)(struct file *f); };
void io_log(const char *text) { }
static int io_submit(struct file *f)
{
	return f->ops->write(f);
}
int io_write(struct file *f)
{
	int rc = lock_take(f);

	io_log("write");
	for (int i = 0; i < 3 && !rc; i++)
		rc = io_submit(f);
	return rc;
}
""",
    "core/lock.c": """#include "io.h"
int app_write(struct file *f);
int lock_callback(struct file *f)
{
	return app_write(f);
}
int lock_take(struct file *f)
{
	return f ? 0 : lock_callback(f);
}
""",
    "store/disk.c": """#include "io.h"
static int disk_flush(struct file *f) { return 0; }
static int disk_write(struct file *f)
{
	io_log("disk");
	return disk_flush(f);
}
const struct store_ops disk_ops = { .write = disk_write };
""",
    "store/net.c": """#include "io.h"
static int net_send(struct file *f) { return 0; }
static int net_write(struct file *f)
{
	return net_send(f);
}
const struct store_ops net_ops = { .write = net_write };
""",
    "tools/cli.py": "def run(name):\n    return name\n\n\n"
                    "def main():\n    return run('x')\n\n\nmain()\n",
    "tests/test_io.c": "int io_write(void *f);\n"
                       "int test_write(void)\n{\n\treturn io_write(0);\n}\n",
}
PROJECT = """
name = "Sample"
description = "A small project to test with"
path = "{path}"
order = {order}
tests = ["tests/"]
plumbing = ["io_log"]
subsystem = [
  {{ label = "App", paths = ["app/"] }},
  {{ label = "Core", paths = ["core/"], about = "The middle" }},
  {{ label = "Store", paths = ["store/"] }}, {{ label = "Tools", paths = ["tools/"] }},
  {{ label = "Tests and docs", paths = ["tests/", "*.md"], neutral = true }},
]
[[tour]]
id = "write"
title = "A write"
about = "From the program to the disk."
[[tour.step]]
at = "app_write"
say = "The program asks for a write."
[[tour.step]]
at = "io_write"
say = "It takes a lock first."
[[tour.step]]
at = "disk_write"
say = "The bytes land."
"""
STORE = ["store/disk.c", "store/net.c"]
CHANGES = [("Ann", "2024-01-10", list(FILES)), ("Bo", "2024-06-01", STORE),
           ("Ann", "2025-02-03", ["core/io.c", "core/lock.c"]), ("Bo", "2025-03-04", STORE)]


def main() -> None:
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        repo, projects, out = root / "repo", root / "projects", root / "data"
        (projects / "local").mkdir(parents=True)
        repo.mkdir()

        def git(*args: str, **env: str) -> None:
            subprocess.run(["git", "-C", str(repo), *args], check=True,
                           env={**os.environ, **env})
        git("init", "-q", "-b", "main")
        for turn, (who, day, paths) in enumerate(CHANGES):
            for path in paths:
                file = repo / path
                file.parent.mkdir(exist_ok=True)
                mark = "#" if path.endswith((".py", ".md")) else "//"
                file.write_text(FILES[path] + f"{mark} {turn}\n" * turn * 5)
            git("add", ".")
            git("-c", "commit.gpgsign=false", "commit", "-q", "-m", f"change {turn}",
                GIT_AUTHOR_NAME=who, GIT_AUTHOR_EMAIL=f"{who}@example.org",
                GIT_COMMITTER_NAME=who, GIT_COMMITTER_EMAIL=f"{who}@example.org",
                GIT_AUTHOR_DATE=f"{day}T12:00:00Z", GIT_COMMITTER_DATE=f"{day}T12:00:00Z")
        for order, name in enumerate(("sample", "second")):
            (projects / f"{name}.toml").write_text(PROJECT.format(path=repo, order=order))
        # One that readers cannot open: built by name here, and only copied when all are built.
        closed = PROJECT.format(path=repo, order=2).replace('"Sample"', '"Closed"')
        (projects / "closed.toml").write_text(f"private = true\n{closed}")
        config.PROJECTS, history.CACHE = projects, root / "cache" / "src"
        cli.PREBUILT = root / "prebuilt"
        cli.main(["build", "closed", "--out", str(root / "first")])
        cli.main(["build", "--out", str(out)])
        cli.main(["serve", "--port", sys.argv[1], "--data", str(out)])


if __name__ == "__main__":
    main()
