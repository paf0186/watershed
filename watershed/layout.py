"""3D positions where files that belong together sit together.

The map and layer views are laid out in the browser, since filters change them.
This one is too slow for that, so it is done here, once.
"""

from __future__ import annotations

import numpy as np


def nearest(count: int, pairs: np.ndarray, weights: np.ndarray, keep: int = 9):
    """Each file's strongest links, with hubs scaled down so that they do not pull it all in.

    A header that all of the code uses says little about which files belong together.
    """
    a, b = pairs[:, 0], pairs[:, 1]
    degree = np.maximum(1e-9, np.bincount(np.r_[a, b], np.r_[weights, weights], count))
    pull = weights / np.sqrt(degree[a] * degree[b])
    best = np.zeros(len(pull), dtype=bool)
    for end in (a, b):
        order = np.lexsort((-pull, end))
        first = np.searchsorted(end[order], end[order])
        best[order[np.arange(len(order)) - first < keep]] = True
    return a[best], b[best], pull[best] / pull[best].max()


def cluster(count: int, pairs: np.ndarray, weights: np.ndarray, groups: np.ndarray,
            steps: int = 380, seed: int = 7) -> np.ndarray:
    """Attraction along links, repulsion from random others, as in LargeVis and UMAP.

    Sampling keeps a step linear in the number of files.  Files start near their subsystem's
    corner of a sphere, which settles faster and keeps runs alike.  The result fits in a sphere
    of radius 1, evenly filled.  A file with no links has no place in it, and gets NaN.
    """
    place = np.full((count, 3), np.nan)
    if not len(pairs):
        return place
    used, ends = np.unique(pairs, return_inverse=True)
    a, b, pull = nearest(len(used), ends.reshape(-1, 2), weights)
    n, groups = len(used), groups[used]
    rng = np.random.default_rng(seed)
    kinds = int(groups.max()) + 1
    k = np.arange(kinds) + 0.5
    phi, theta = np.arccos(1 - 2 * k / kinds), np.pi * (1 + 5 ** 0.5) * k
    centres = np.c_[np.cos(theta) * np.sin(phi), np.sin(theta) * np.sin(phi), np.cos(phi)]
    pos = centres[groups] * 5 + rng.normal(scale=2.0, size=(n, 3))
    pull = 0.35 + 0.65 * pull ** 0.5
    for step in range(steps):
        rate = (1 - step / steps) + 0.02
        delta = pos[b] - pos[a]
        force = delta * (pull / (1 + 0.12 * (delta ** 2).sum(1)))[:, None] * 0.45
        move = np.c_[[np.bincount(a, force[:, i], n) - np.bincount(b, force[:, i], n)
                      for i in range(3)]].T
        for _ in range(7):
            other = rng.permutation(n)
            delta = pos - pos[other]
            near = (delta ** 2).sum(1)
            move += delta * (0.9 / (0.5 + near))[:, None]
        move -= pos * 0.004  # keeps small islands from drifting off
        length = np.linalg.norm(move, axis=1, keepdims=True)
        pos += move * np.minimum(1, 1.4 / np.maximum(length, 1e-9)) * rate
    pos -= np.median(pos, axis=0)
    # Even out the density: the middle spreads and stragglers come in, directions stay.
    far = np.linalg.norm(pos, axis=1)
    rank = np.empty(n)
    rank[np.argsort(far)] = (np.arange(n) + 1) / n
    even = 0.3 * np.minimum(1, far / max(np.percentile(far, 97), 1e-9)) + 0.7 * np.cbrt(rank)
    place[used] = pos * (even / np.maximum(far, 1e-9))[:, None]
    return place
