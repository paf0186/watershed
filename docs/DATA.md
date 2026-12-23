# The data files

`watershed build` writes these to `web/public/data/`. Any other view can read them, and any other indexer can write them.

| File | Holds | Lustre, compressed |
|---|---|---|
| `index.json` | The list of projects | under 1 KB |
| `<id>/core.json` | Files, functions, links between files, subsystems, tours. Enough for the first picture | 300 KB |
| `<id>/calls.json` | Every call site | 770 KB |
| `<id>/history.json` | Who changed what and when | 230 KB |

Each has `format`, now 1. It changes when an older reader could not make sense of the file.

Tables are stored by column, because that compresses well: `files.path[7]` and `files.lines[7]` belong to the same file. A **file** and a **function** are numbers, their places in those columns. Lines count from 1.

## index.json

`projects`: for each, `id`, `name`, `description`, `commit`, `date`, `files`, `funcs`, `code` (lines of code, tests included) and `tours` (how many).

## core.json

`project`: `id`, `name`, `description`, `repo`, `commit`, `date` of the commit, `built`, and

| Field | Meaning |
|---|---|
| `web`, `raw` | Address of a file's page and of its text, with `{commit}` and `{path}`. Empty when there is none |
| `private` | Not every reader can open the source, so `raw` is empty |
| `fit` | 0 to 1: the share of the calls between code files that go from a higher file to a lower one |
| `message` | What a request to another process is called, or empty |

`subsystems`: `id`, `label`, `about`, `neutral`.

`langs`, `kinds`, `linkKinds`, `funcKinds`, `owners`: names, for the numbers below.

`files`:

| Column | Meaning |
|---|---|
| `path`, `group`, `kind`, `lang` | `group` is its subsystem. `kind` is code, test, docs, build, data or patch |
| `lines`, `code`, `comment` | All lines, lines with code, lines with comment |
| `branches` | Branches in all its functions |
| `level` | Its call level, one unit for each call down |
| `relief` | The same as a height, 0 to 1 |
| `linked` | 1 when any call or include places it. Without one its level means nothing |
| `calls3d`, `change3d` | Position in Clusters, by calls and by commits in common: x, y, z in thousandths, for each file in turn. 9999 when nothing places it |

`funcs`:

| Column | Meaning |
|---|---|
| `name`, `owner` | `owner` is its class, impl or outer function, a place in `owners` |
| `file`, `start`, `len` | Where it is, and its number of lines |
| `kind` | function, method, macro, or toplevel: what a file runs when loaded |
| `branches` | A count of its branches |
| `plumbing` | A list of functions, not a column: those that say nothing about where control goes |
| `entry` | An object, not a column: how the outside world calls a function, for those it does |

Functions are in order of file, and of line within a file.

`links`: calls between files, `a` to `b`, with their `kind` and number `n`. `includes`: `a` includes or imports `b`.

`tours`: `id`, `title`, `about`, `steps`. A step has `f` (the function), `say`, `via` (functions between the last step and this one) and at times `jump`.

## calls.json

`count` says how many call sites each function has. The other columns hold them all, function by function, in the order they are written.

| Column | Meaning |
|---|---|
| `target` | The function called. When negative, `slots[-1 - target]` |
| `line` | Line, counted from the first line of the caller |
| `how` | `kind * 16 + flags` |
| `ctrl` | Line of the nearest `if`, `for` or `case` around it, counted from the caller's first line, plus 1. 0 when there is none |

| Kind | | Meaning |
|---|---|---|
| 0 | direct | A call by name |
| 1 | indirect | Through a function pointer or a table |
| 2 | inferred | A method matched by name only |
| 3 | reference | Not called here: passed on, or put in a table |
| 4 | message | A request to another process |
| 5 | external | Outside the project |

Flags add up: 1 in a loop, 2 on some branch only, 4 on an error path, 8 in clean-up.

`slots` are targets that are not one function: `n` name, `k` kind, `t` the table it is a field of, `f` the functions that could answer.

## history.json

`first` is the first month as `year * 12 + month - 1`. `months` is how many there are, and `commits` how many commits.

`people`: `name`, `commits`, and the `first` and `last` month, counted from the start. The most active 250 are named. The last entry may stand for all the others, with `rest`. Addresses are never written.

`rows`: `file`, `who`, `month`, `n` commits, `lines` added and removed.

`together`: files `a` and `b` changed in `n` commits in common. `share` is that number over the commits that changed either. Commits that touch more than 20 files count for neither.
