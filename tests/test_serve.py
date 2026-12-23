"""What `watershed serve` hands out, and what it keeps to itself."""

import functools
import http.client
import http.server
import threading

import pytest

from watershed import cli, config


@pytest.fixture
def get(repo, tmp_path, monkeypatch):
    repo("one", {"src/a file.py": "x = 1\n", "logo.png": "\0binary"})
    (tmp_path / "secret").write_text("key")
    (repo.root / "out.txt").symlink_to(tmp_path / "secret")
    repo("two", {"b.py": "y = 2\n"})
    (repo.root / "not-tracked.txt").write_text("private")
    projects, dist, data = (tmp_path / d for d in ("projects", "dist", "data"))
    for folder in (projects / "local", dist, data):
        folder.mkdir(parents=True)
    (projects / "demo.toml").write_text(f'path = "{repo.root}"\n')
    (dist / "index.html").write_text("page")
    (data / "index.json").write_text("{}")
    monkeypatch.setattr(config, "PROJECTS", projects)
    handler = functools.partial(cli.Handler, directory=str(dist), data=data)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def fetch(path, host=None):
        to = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=10)
        to.request("GET", path, headers={"Host": host} if host else {})
        answer = to.getresponse()
        return answer.status, answer.read().decode()
    yield fetch
    server.shutdown()
    server.server_close()


def test_page_data_and_source(get):
    assert get("/") == (200, "page")
    assert get("/data/index.json?x=1") == (200, "{}")
    assert get("/source/demo/src/a%20file.py") == (200, "x = 1\n")


@pytest.mark.parametrize("path", [
    "/source/demo/not-tracked.txt", "/source/demo/out.txt", "/source/demo/logo.png",
    "/source/demo/../../secret", "/source/demo/%2e%2e/secret", "/source/nobody/b.py",
    "/data/../../secret", "/data/%2e%2e/secret", "/../secret", "/data//etc/hosts",
])
def test_nothing_else(get, path):
    assert get(path)[0] == 404


def test_only_for_this_machine(get):
    assert get("/data/index.json", "evil.example:80")[0] == 403
