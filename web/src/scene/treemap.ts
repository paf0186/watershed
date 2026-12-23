export interface Rect { x: number; z: number; w: number; d: number }

/**
 * Lay out areas in rows, keeping their order: the first items fill the back row and the last
 * ones the front row. Rows are cut so that the pieces are as square as they can be together.
 */
export function rows(areas: number[], box: Rect): Rect[] {
  const n = areas.length;
  if (!n) return [];
  const total = areas.reduce((a, b) => a + b, 0), scale = (box.w * box.d) / total;
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + areas[i] * scale;

  const best = new Float64Array(n + 1).fill(Infinity), cut = new Int32Array(n + 1);
  best[0] = 0;
  for (let i = 0; i < n; i++) {
    let last = Infinity;
    for (let j = i + 1; j <= n; j++) {
      const depth = (sum[j] - sum[i]) / box.w;
      let cost = 0;
      for (let k = i; k < j; k++) {
        const w = (sum[k + 1] - sum[k]) / depth;
        cost += Math.max(w / depth, depth / w) * (0.3 + (sum[k + 1] - sum[k]) / sum[n]);
      }
      if (best[i] + cost < best[j]) { best[j] = best[i] + cost; cut[j] = i; }
      if (cost > last * 1.6 && cost > 8) break;  // the row is already too deep
      last = Math.min(last, cost);
    }
  }
  const ends: number[] = [];
  for (let j = n; j > 0; j = cut[j]) ends.unshift(j);

  const out: Rect[] = [];
  let i = 0, z = box.z;
  for (const end of ends) {
    const d = (sum[end] - sum[i]) / box.w;
    let x = box.x;
    for (; i < end; i++) {
      const w = (sum[i + 1] - sum[i]) / d;
      out.push({ x, z, w, d });
      x += w;
    }
    z += d;
  }
  return out;
}

export function inset(r: Rect, by: number): Rect {
  const x = Math.min(by, r.w * 0.2), z = Math.min(by, r.d * 0.2);
  return { x: r.x + x, z: r.z + z, w: r.w - 2 * x, d: r.d - 2 * z };
}
