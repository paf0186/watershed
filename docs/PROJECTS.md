# Project files

Each codebase has one file, `projects/<id>.toml`. Only `repo` or `path` is required. Everything else makes the result easier to read.

`watershed add URL` writes a first version. Edit it, then run `watershed build <id>`. A key that is misspelt, or a tour that no longer matches the code, stops the build with a message.

## A small one

```toml
name = "Yours"
description = "What it is, in one line"
repo = "https://github.com/you/yours.git"
web = "https://github.com/you/yours/blob/{commit}/{path}"
tests = ["tests/"]

[[subsystem]]
label = "Command line"
paths = ["yours/cli/", "yours/main.py"]
about = "What people type, and what they see"

[[subsystem]]
label = "Everything else"
neutral = true
paths = ["*"]
```

## Keys

A path pattern that ends in `/` means everything below that directory. Any other is a glob over the whole path, where `*` also matches `/`.

| Key | Meaning |
|---|---|
| `name`, `description` | Shown on the page. No full stop at the end of the description: the page adds it |
| `repo` | A git URL. The clone goes to `~/.cache/watershed`, or `$WATERSHED_CACHE` |
| `path` | A local checkout, in place of `repo` |
| `branch` | The branch to clone, when it is not the default one |
| `web` | Address of a file, with `{commit}` and `{path}`. For GitHub the page also uses it to show source text |
| `exclude` | Paths to leave out altogether, such as bundled libraries |
| `tests` | Paths that are tests. They start hidden, and do not affect the levels |
| `plumbing` | Regular expressions for functions that say nothing about where control goes, such as logging. They must match the whole name. Common helpers and short accessors are found without help |
| `order` | Where the project stands among the others, lowest first. 100 by default |
| `history` | `false` leaves the git history out |
| `private` | `true` when not everybody who opens the page can read the repository. See below |
| `people` | A table from a name in git to the name to show, for someone who used several |

### `[[subsystem]]`

One for each part, up to eleven or so: more colours cannot be told apart. A file belongs to the first subsystem that matches it, so put narrow patterns before wide ones.

| Key | Meaning |
|---|---|
| `label` | The name on the map. Two or three words fit best |
| `paths` | Its path patterns |
| `about` | One line, shown when it is picked |
| `neutral` | `true` for supporting material, drawn in grey |
| `id` | Its name in links. Made from the label when left out |

### `[message]`

For code that sends requests to another process, where a plain call graph stops. watershed draws a call from the function that sends a request to the one that handles it.

| Key | Meaning |
|---|---|
| `label` | What to call it, such as `RPC` |
| `name` | Regular expression for the names of requests, such as `MDS_[A-Z_]+` |
| `senders` | Paths where using such a name means sending it |
| `handler_macro` | Regular expression for macros that tie a request to its handler |
| `case_handlers` | Functions that handle requests in a `switch` |

### `[[tour]]`

A tour is the best thing you can add. It walks through one thing the program does.

```toml
[[tour]]
id = "open"
title = "Opening a file"
about = "What happens between the click and the text on the screen."
step = [
  { at = "src/app.py:open_file", say = "The menu calls this." },
  { at = "read_text", say = "It reads the whole file, and guesses its encoding." },
  { at = "Window.redraw", jump = true, say = "The event loop calls this on its next turn." },
]
```

- `at` is `name`, `Class.name` or `path:name`. Use the path when several functions share a name.
- `say` is one or two sentences. Say why the step matters, not only what it does.
- Calls must lead from each step to the next, within six. The functions between are filled in.
- `jump = true` marks a step that no call leads to. Say in the text how control gets there.

The build checks every step against the code, so a tour cannot quietly go out of date.

## A private repository on a public page

The page can show the shape of code that its readers cannot open. Set `private = true`, and build the project by name on a machine that can read it:

```bash
uv run watershed build yours
git add prebuilt/yours && git commit -m "yours: new data"
```

That also puts the data in `prebuilt/yours/`, which git keeps. A plain `watershed build`, such as the one that makes the site, copies it from there and never asks for the repository. So the data stays as it is until someone builds it by name again.

What readers then see: the names of files, functions and people, sizes, calls, dates, and the text of the tours. What they do not: the source itself, commit messages and e-mail addresses. Where the source would be, the page says that it is not public. On your own machine, `watershed serve` still shows it.
