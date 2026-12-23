# watershed

See how a codebase flows. watershed reads the source, finds every function and call, and draws the files so that **calls run downhill**: a file that mostly calls others stands high, and one that others mostly call lies low.

**[Open it](https://paf0186.github.io/watershed/)** with [Lustre](https://github.com/lustre/lustre-release), [ltvm](https://github.com/lustre-tools/lustre-test-vms), the [LLM tools](https://github.com/lustre-tools/llm_code_and_review_tools) and Patch Watcher loaded. It runs in the browser, with nothing to install.

![The map of Lustre: blocks of files in eleven colours, one for each subsystem, with blue streams of calls running down from the client and the servers to the shared core](docs/images/map.webp)

## What you can do with it

- **Take a tour.** "A write, from the application to the disk" follows one `write()` through 17 functions, with a sentence on each.
- **Follow the calls** from any function, in the order they are written, with the `if` or loop each one sits in.
- **Ask what a function reaches,** what leads to it, or how control gets from one function to another.
- **Paste a stack trace** and see where it runs.
- **See who worked where, and when.** Colour the files by person or by age, and drag across the months.
- **Send a link.** The address always holds what is on the screen.

| | |
|---|---|
| ![Layers](docs/images/layers.webp) **Layers**: how control falls through the subsystems, and where it climbs back up | ![Words](docs/images/words.webp) **Words**: what each subsystem talks about, from the names of its functions |
| ![Clusters](docs/images/clusters.webp) **Clusters**: files that call each other, or change in the same commits, whatever their directory | ![A tour on the map](docs/images/tour.webp) **Map**, up close on a tour: functions are tiles on the roof of their file |

There are also a **Trace** of cards, a **Matrix** of calls between subsystems, and a **Table** with the same facts as text.

## Add a project

You need [uv](https://docs.astral.sh/uv/), Node 22.12 or later, and git.

```bash
git clone https://github.com/paf0186/watershed && cd watershed
uv run watershed add https://github.com/you/yours
uv run watershed build yours
uv run watershed serve
```

It reads C, Python, shell, JavaScript, TypeScript, Rust and Go. `add` also takes a local checkout. Its project file then goes in `projects/local/`, which git ignores, and nothing leaves your machine.

A new project gets its largest directories as subsystems. [docs/PROJECTS.md](docs/PROJECTS.md) shows how to name them properly and write tours.

## How far to trust it

The calls come from reading the source, not from running it.

- **Calls through function pointers** are worked out by following assignments. They show every function that could answer, which is sometimes more than ever do.
- **A method call on an object of unknown type** is matched by name, and marked "likely".
- **Code built by macros, or chosen at run time,** can be missed.
- **The levels are a best fit.** Real code has loops and callbacks, so some calls always go sideways or up. The help says how many go down in each project: 92% in Lustre.

## How it works

| Part | What it does |
|---|---|
| [`watershed/`](watershed) | Python. Parses with [tree-sitter](https://tree-sitter.github.io/), links calls to functions, reads `git log`, and writes three JSON files for each project |
| [`web/`](web) | TypeScript, [three.js](https://threejs.org/) and [Preact](https://preactjs.com/). Every view draws from those same files |
| [`projects/`](projects) | One TOML file for each codebase |

[docs/DESIGN.md](docs/DESIGN.md) explains the choices, and [docs/DATA.md](docs/DATA.md) describes the files, for making another view or another indexer.

```bash
uv run pytest -n 4 && uv run ruff check .
cd web && npm ci && npm test && npx playwright install && npx playwright test
```

## Where the ideas come from

- [CodeCity](https://wettel.github.io/codecity.html) by Richard Wettel, for files as buildings, and the [study](https://si.usi.ch/assets/publications/conf/icse/icse2011/WettelLR11.pdf) that measured whether it helps.
- [Codemap](https://scg.unibe.ch/research/softwarecartography), for software as a map that stays put while its colours change.
- [git-cluster](https://github.com/fplonka/git-cluster), for placing files by the commits they share, and [Gource](https://github.com/acaudwell/Gource), for playing a history back.
- [CodeCharta](https://github.com/MaibornWolff/codecharta), for letting the reader choose what height and colour mean.
- Sourcetrail and its successor [NumbatUI](https://github.com/quarkslab/NumbatUI), for callers on one side, callees on the other, and the source beside them.
- [How directed is a directed network?](https://arxiv.org/abs/2001.05173) by MacKay, Johnson and Sansom, for the levels.

No code was copied from these. The typeface is [Atkinson Hyperlegible](https://www.brailleinstitute.org/freefont/).

MIT licence.
