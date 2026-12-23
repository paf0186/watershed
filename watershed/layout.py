"""3D positions where files that belong together sit together.

The map and layer views are laid out in the browser, since filters change them.
This one is too slow for that, so it is done here, once.
"""

from __future__ import annotations

import numpy as np


def cluster(count: int, pairs: np.ndarray, weights: np.ndarray, groups: np.ndarray,
            steps: int = 420, seed: int = 7) -> np.ndarray:
    """Attraction along links, repulsion from random others, as in LargeVis and UMAP.

    Sampling keeps a step linear in the number of files.  Files start near their
    subsystem's corner of a sphere, which settles faster and keeps runs alike.
    """
    rng = np.random.default_rng(seed)
    kinds = int(groups.max()) + 1 if count else 1
    k = np.arange(kinds) + 0.5
    phi, theta = np.arccos(1 - 2 * k / kinds), np.pi * (1 + 5 ** 0.5) * k
    centres = np.c_[np.cos(theta) * np.sin(phi), np.sin(theta) * np.sin(phi), np.cos(phi)]
    pos = centres[groups] * 6 + rng.normal(scale=1.6, size=(count, 3))
    if len(pairs):
        a, b = pairs[:, 0], pairs[:, 1]
        pull = weights / weights.max()
        degree = np.maximum(1.0, np.bincount(np.r_[a, b], np.r_[pull, pull], count))
        # A hub's many links would otherwise drag everything onto it.
        pull = pull / np.sqrt(np.minimum(degree[a], degree[b]))
    for step in range(steps):
        rate = 0.9 * (1 - step / steps) + 0.02
        move = np.zeros_like(pos)
        if len(pairs):
            delta = pos[b] - pos[a]
            force = delta * (pull / (1 + 0.02 * (delta ** 2).sum(1)))[:, None] * 0.7
            np.add.at(move, a, force)
            np.add.at(move, b, -force)
        for _ in range(6):
            other = rng.permutation(count)
            delta = pos - pos[other]
            near = (delta ** 2).sum(1)
            move += delta * (1.1 / (0.6 + near))[:, None]
        move -= pos * 0.006  # keeps unlinked files from drifting off
        length = np.linalg.norm(move, axis=1, keepdims=True)
        pos += move * np.minimum(1, 1.4 / np.maximum(length, 1e-9)) * rate
    pos -= np.median(pos, axis=0) if count else 0
    reach = np.percentile(np.linalg.norm(pos, axis=1), 97) if count else 1
    pos /= max(reach, 1e-9)
    # Stragglers come in to the edge, so that the camera can frame the whole.
    far = np.linalg.norm(pos, axis=1, keepdims=True)
    near = np.maximum(far, 1)
    return pos / near * (1 + 0.15 * np.tanh(near - 1))
