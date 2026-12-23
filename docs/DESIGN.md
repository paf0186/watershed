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
- Pointing at a block changes one byte of its colour, and nothing else is worked out again.
- Word clouds are laid out in a worker and drawn by the graphics card. Each letter is kept once, as a map of the distance to its edge, which stays sharp at any size. So a zoom changes four numbers, however many words there are. The few words that stand out, and letters over 300 pixels, are drawn as text on a canvas in front.
- What the views will need is prepared while nothing else happens: links between files, names in small letters, counts of callers, and letters. So the first click is as quick as the next.
- When frames still come late, the 3D views draw fewer pixels while they move, and all of them again at rest. If that does not help, they stop doing it.

On an M5 Mac at 1600 by 1000 with a pixel ratio of 2, moving, zooming, pointing and clicking all kept to 17 ms a frame in every view of Lustre, which is all that a 60 Hz screen shows. With the processor slowed to a quarter they still did. The longest waits then were 50 to 80 ms: opening the Table, sorting 19,000 functions, and laying out another word cloud.

## Calls through pointers

Lustre is built on tables of functions, so a graph of calls by name alone falls apart. [pointers.py](../watershed/pointers.py) follows assignments between fields, variables, arguments and return values, and expands the macros that fill tables. It does not tell two objects of one type apart, so it finds everyone who could answer.

It was checked by hand on a sample, and direct calls were compared with `cscope` for 150 C functions. That turned up one call that watershed had missed.
