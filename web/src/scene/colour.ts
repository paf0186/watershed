/** Colour in OKLCH: L is lightness as the eye judges it, C strength, H angle. */
export type RGB = [number, number, number];

export function oklch(L: number, C: number, H: number): RGB {
  const h = (H * Math.PI) / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

const gamma = (x: number) =>
  Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));

export const hex = ([r, g, b]: RGB) =>
  "#" + [r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");

export const mix = (a: RGB, b: RGB, t: number): RGB =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function parse(css: string): RGB {
  const n = parseInt(css.trim().slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/**
 * Subsystem hues, found by search: neighbours in this order, and most other pairs, stay apart for
 * readers with red-green colour blindness (OKLab distance 11 or more; 8 is the usual target).
 * The cyans between 200 and 248 are left out. They are the water, the strongest colour there is.
 */
const HUES: [hue: number, strength: number, lift: number][] = [
  [16, 0.125, 0.09], [109, 0.124, -0.02], [254, 0.13, -0.09], [321, 0.13, 0.09],
  [97, 0.13, 0.09], [62, 0.13, -0.09], [286, 0.13, -0.01], [186, 0.119, 0.09],
  [149, 0.098, -0.09], [325, 0.13, -0.09], [254, 0.13, 0.09], [55, 0.094, 0.03],
];

/** A subsystem's colour. `height` is 0 for the lowest files and 1 for the highest. */
export function groupColour(slot: number, height: number, dark: boolean): RGB {
  const [lo, hi] = dark ? [0.42, 0.74] : [0.58, 0.82];
  if (slot < 0) return oklch(lo + (hi - lo) * height, 0.012, 255);
  const [hue, strength, lift] = HUES[slot % HUES.length];
  return oklch(lo + (hi - lo) * height + lift * 0.8, strength * 0.82, hue);
}

/** The same hue for letters, dark or light enough to read on the page. */
export function textColour(slot: number, dark: boolean, strong = false): RGB {
  const [hue, strength, lift] = slot < 0 ? [255, 0.012, 0] : HUES[slot % HUES.length];
  return dark ? oklch((strong ? 0.88 : 0.8) + lift * 0.35, strength * 0.85, hue) : oklch((strong ? 0.34 : 0.43) + lift * 0.35, strength, hue);
}

/** One hue, light to dark or the other way: the most is what stands out from the page. */
export function ramp(t: number, dark: boolean): RGB {
  return dark ? oklch(0.36 + 0.5 * t, 0.03 + 0.1 * t, 75 + 20 * t)
    : oklch(0.9 - 0.45 * t, 0.03 + 0.1 * t, 75 - 30 * t);
}

/** How different two subsystem colours look, to readers with and without red-green blindness. */
export function apart(a: number, b: number): number {
  const lab = (slot: number) => { const [h, c, l] = HUES[slot % HUES.length]; return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)]; };
  const [p, q] = [lab(a), lab(b)], d = p.map((v, i) => (v - q[i]) * 100);
  // Without red-green vision the second axis all but goes.
  return Math.min(Math.hypot(d[0], d[1], d[2]) * 0.6, Math.hypot(d[0], d[1] * 0.2, d[2]));
}
