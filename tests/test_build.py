"""A small repository, all the way to the files the page loads."""

import json

import pytest

from watershed import cli, config, history, source

FILES = {
    "src/app.py": "from src.core import work\ndef main():\n    work()\nmain()\n",
    "src/core.py": "def work():\n    return 1\n",
    "tests/test_app.py": "from src.core import work\ndef test_it():\n    work()\n",
    "README.md": "# hi\n",
    "logo.png": "\0binary",
}
TOUR = """
[[tour]]
id = "t"
title = "T"
[[tour.step]]
at = "main"
say = "It starts."
[[tour.step]]
at = "work"
say = "It works."
"""


@pytest.fixture
def project(repo, tmp_path, monkeypatch):
    repo("one", FILES)
    folder = tmp_path / "projects"
    (folder / "local").mkdir(parents=True)
    monkeypatch.setattr(config, "PROJECTS", folder)
    monkeypatch.setattr(cli, "PROJECTS", folder)
    monkeypatch.setattr(history, "CACHE", tmp_path / "cache" / "src")

    def write(extra="", files=None):
        if files:
            repo("more", files)
        (folder / "demo.toml").write_text(
            f'name = "Demo"\npath = "{repo.root}"\ntests = ["tests/"]\n{extra}')
        cli.main(["build", "--out", str(tmp_path / "out")])
        return {f.stem: json.loads(f.read_text())
                for f in (tmp_path / "out" / "demo").glob("*.json")}
    write.repo, write.out = repo, tmp_path / "out"
    return write


def test_build(project):
    data = project(TOUR)
    core, files = data["core"], data["core"]["files"]
    assert files["path"] == ["README.md", "src/app.py", "src/core.py", "tests/test_app.py"]
    assert [core["kinds"][k] for k in files["kind"]] == ["docs", "code", "code", "test"]
    level = dict(zip(files["path"], files["level"], strict=True))
    assert level["src/app.py"] > level["src/core.py"]
    names = core["funcs"]["name"]
    assert [names[s["f"]] for s in core["tours"][0]["steps"]] == ["main", "work"]
    assert core["funcs"]["entry"][str(names.index("main"))] == "program start"
    calls = data["calls"]
    assert sum(calls["count"]) == len(calls["target"]) == len(calls["line"])
    assert len(calls["count"]) == len(names)
    index = json.loads((project.out / "index.json").read_text())
    assert index["projects"][0]["id"] == "demo"


def test_every_column_is_as_long_as_its_table(project):
    data = project()
    for table in (data["core"]["files"], data["core"]["links"], data["history"]["rows"],
                  data["history"]["together"]):
        lengths = {k: len(v) // (3 if k.endswith("3d") else 1) for k, v in table.items()}
        assert len(set(lengths.values())) == 1, lengths


def test_a_tour_that_no_longer_matches_the_code_stops_the_build(project):
    with pytest.raises(SystemExit, match="no such function"):
        project(TOUR.replace('"work"', '"vanished"'))


def test_a_tour_step_no_call_reaches_must_say_so(project):
    back = TOUR.replace('"main"', '"X"').replace('"work"', '"main"').replace('"X"', '"work"')
    with pytest.raises(SystemExit, match="no calls lead from work to main"):
        project(back)
    assert project(back + "jump = true\n")["core"]["tours"][0]["steps"][1]["jump"]


def test_a_mention_is_not_a_call_for_a_tour(project):
    project.repo("more", {"src/app.py": "from src.core import work\ndef main():\n"
                                        "    return later(work)\ndef later(f):\n    pass\n"})
    with pytest.raises(SystemExit, match="no calls lead from main to work"):
        project(TOUR)


def test_a_project_with_nothing_to_read_says_so(project):
    with pytest.raises(SystemExit, match="no text files"):
        project('exclude = ["*"]\n')


def test_a_clone_is_never_used_for_another_address(tmp_path, monkeypatch):
    monkeypatch.setattr(source, "CACHE", tmp_path / "cache")
    commits = []
    for name in ("a", "b"):
        folder = tmp_path / name
        folder.mkdir()
        (folder / name).write_text(name)
        for args in (["init", "-q"], ["add", "."], [
                "-c", "user.name=A", "-c", "user.email=a@example.org", "-c",
                "commit.gpgsign=false", "commit", "-qm", name]):
            source.git(folder, *args)
        here = source.checkout(config.Project("same", "Same", repo=str(folder)))
        commits.append(here.files())
    assert commits == [["a"], ["b"]]


def test_config_mistakes_are_named(project):
    with pytest.raises(SystemExit, match="unknown key subsytem"):
        project("[[subsytem]]\nlabel = 'x'\n")


def test_history_follows_renames_and_joins_one_person_s_addresses(project):
    repo = project.repo
    for n in range(4):
        repo(f"both {n}", {"src/app.py": f"# {n}\n", "src/core.py": f"# {n}\n"},
             "Bob Roy <bob@work.example>", f"2024-0{n + 4}-01")
    repo.git("mv", "src/core.py", "src/engine.py")
    repo("move", {}, "Bob Roy <bob@home.example>", "2024-09-01")
    past = project()["history"]
    paths = json.loads((project.out / "demo" / "core.json").read_text())["files"]["path"]
    assert {p["name"]: p["commits"] for p in past["people"]} == {"Bob Roy": 5, "Ann Lee": 1}
    rows = past["rows"]
    engine = paths.index("src/engine.py")
    assert sum(n for f, n in zip(rows["file"], rows["n"], strict=True) if f == engine) == 6
    pair = past["together"]
    assert (paths[pair["a"][0]], paths[pair["b"][0]], pair["n"][0]) == (
        "src/app.py", "src/engine.py", 5)  # with the first commit
    assert "@" not in json.dumps(past)


def test_sweeps_count_for_neither_side_of_a_share():
    def entry(*paths):
        return "\x01Ann\x02a@example.org\x021700000000\n\n" + "".join(
            f"1\t1\t{p}\n" for p in paths)
    small, sweep = entry("a", "b") * 4, entry("a", "b", *(f"gone{i}" for i in range(19)))
    past = history.digest(sweep + small, ["a", "b"])
    assert past.together == [(0, 1, 4, 1.0)]


def test_rename_forms():
    assert history.renamed("a/{b => c}/d.c") == ("a/b/d.c", "a/c/d.c")
    assert history.renamed("a/{ => c}/d.c") == ("a/d.c", "a/c/d.c")
    assert history.renamed("x => y") == ("x", "y")
    assert history.renamed("plain") == ("plain", "plain")


def test_add_keeps_local_paths_out_of_the_tracked_folder(project, tmp_path):
    cli.main(["add", str(project.repo.root), "--name", "mine"])
    assert (tmp_path / "projects" / "local" / "mine.toml").exists()
    cli.main(["add", "https://github.com/a/b.git"])
    assert 'web = "https://github.com/a/b/blob/{commit}/{path}"' in (
        tmp_path / "projects" / "b.toml").read_text()
    with pytest.raises(SystemExit, match="exists"):
        cli.main(["add", "https://github.com/a/b.git"])


def test_a_project_without_subsystems_gets_its_largest_directories(project):
    code = "def f():\n    return 1\n"
    project.repo("more", {"src/deep/a.py": code * 9, "src/deep/b.py": code, "lib/c.py": code})
    core = project()["core"]
    group = {path: core["subsystems"][g]["label"]
             for path, g in zip(core["files"]["path"], core["files"]["group"], strict=True)}
    assert group["src/deep/a.py"] == "src/deep"
    assert group["src/app.py"] == "src", "not lost among everything else"
    assert group["lib/c.py"] == "lib"
    assert group["tests/test_app.py"] == "Tests"
    assert group["README.md"] == "Everything else"


def test_a_private_project_is_built_by_name_and_only_copied_after_that(
        project, tmp_path, monkeypatch, capsys):
    kept = tmp_path / "prebuilt"
    monkeypatch.setattr(cli, "PREBUILT", kept)
    out = ["build", "--out", str(project.out)]
    assert project("private = true\n") == {}  # nothing was built before
    assert "left out" in capsys.readouterr().out
    assert json.loads((project.out / "index.json").read_text())["projects"] == []

    cli.main(["build", "demo", "--out", str(tmp_path / "elsewhere")])
    core = json.loads((kept / "demo" / "core.json").read_text())
    assert core["project"]["private"] and core["project"]["raw"] == ""

    project.repo("two", {"src/app.py": "broken("})
    config.PROJECTS.joinpath("demo.toml").write_text(
        'name = "Demo"\nrepo = "https://example.org/nobody/can-read.git"\nprivate = true\n')
    cli.main(out)  # does not go near the repository
    assert json.loads((project.out / "demo" / "core.json").read_text()) == core
    assert [p["id"] for p in json.loads(
        (project.out / "index.json").read_text())["projects"]] == ["demo"]

    core["format"] = -1
    (kept / "demo" / "core.json").write_text(json.dumps(core))
    with pytest.raises(SystemExit, match="watershed build demo"):
        cli.main(out)


def test_a_tour_step_s_path_is_whole_names(project):
    data = project("""
[[tour]]
id = "t"
title = "T"
step = [{ at = "app.py:main", say = "Not the one in my_app.py." }]
""", files={"src/my_app.py": "def main():\n    pass\n"})
    core = data["core"]
    where = core["funcs"]["file"][core["tours"][0]["steps"][0]["f"]]
    assert core["files"]["path"][where] == "src/app.py"
