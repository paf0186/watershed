# Design

The aim is a feel for how a codebase flows, for someone who has not read it, and quick answers for someone who has.

## Calls run downhill

A picture of a call graph is usually a tangle, because nothing says where a node belongs. Here height says it. Each file gets the level that best makes every call drop by one step ([MacKay, Johnson and Sansom](https://arxiv.org/abs/2001.05173)). Unlike the depth of a tree, this works when there are cycles, and one odd call moves little.

So most calls fall, and a call that climbs is worth a look. It is a callback, or a layer reaching over its head.

Three things would hide the layers, so the indexer corrects for them ([metrics.py](../watershed/metrics.py)):

- A function that only calls through a table is a door, not a layer. Its callers count as calling whatever is behind it.
- A helper that everyone calls says nothing about its callers, so it counts for less.
- Tests call into every layer. They get a level, but do not affect the others.

## Several views, one set of facts

No one picture answers every question, so the views share the data, the colours, and what is picked.

| Question | View |
|---|---|
| What is here, and how big is it? | Map |
| What sits on top of what? | Layers |
| What really belongs together? | Clusters |
| What is this part about? | Words |
| What happens when this runs? | Trace |
| Who depends on whom, and how much? | Matrix |
| Which is the longest, busiest, or newest? | Table |

Files on the map keep their place when colours or heights change, because people remember where things are. Filters are the exception: hiding tests frees a lot of room.

## Say how sure it is

A static call graph is partly guesswork, and a picture makes guesses look like facts. So each call keeps how it was found, and the page says it in words: "by pointer", "likely", "passed on".

## Reading comes first

- Atkinson Hyperlegible, at 17 px for body text and never under 14 px. Text contrast is at least 7 to 1.
- Light, dark and high contrast, each with its own colours. Colour is never the only sign.
- Names in the picture are text on a layer above it, not textures, so they stay sharp.
- Everything in the picture is also in a panel or the table, for the keyboard and for screen readers.
- Movement shows what went where, and stops when the system asks for less of it.
- Blocks are matte, with one light. No glow, fog or reflection: they cost reading.

## Speed

The page should open in under a second and stay at 60 frames a second with all of Lustre in it.

- All files are one instanced mesh, all functions another, all streams a third. Positions are in a texture, so a change of view is one upload and the graphics card does the moving.
- Nothing is drawn while nothing changes.
- The first picture needs only `core.json`. Calls and history follow.
- Word clouds are laid out in a worker.

On an M5 Mac at 1920 by 1080 with a pixel ratio of 2, Lustre's first picture came after 0.4 s, and turning the map with every call drawn took 17 ms a frame. Zooming the word cloud is the slowest, at 18 ms, with one frame in twenty over 28 ms.

## Calls through pointers

Lustre is built on tables of functions, so a graph of calls by name alone falls apart. [pointers.py](../watershed/pointers.py) follows assignments between fields, variables, arguments and return values, and expands the macros that fill tables. It does not tell two objects of one type apart, so it finds everyone who could answer.

It was checked by hand on a sample, and direct calls were compared with `cscope` for 150 C functions. That turned up one call that watershed had missed.
