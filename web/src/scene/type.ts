import TinySDF from "@mapbox/tiny-sdf";
import { quiet, spare } from "../spare.ts";
import type { Ink } from "./cloud.ts";
import type { RGB } from "./colour.ts";

/** Each letter is kept once, as how far every point is from its edge. That stays sharp at any size. */
const SIZE = 128, BUFFER = 16, RADIUS = 32, WIDE = 2048, INKS = 64;
export const FAMILY = '"Atkinson Hyperlegible Next Variable", system-ui, sans-serif';
const FONT = `650 ${SIZE}px ${FAMILY}`;
const COMMON = "etaoinsrhldcumfpgwybvkxjqz_0123456789ETAOINSRHLDCUMFPGWYBVKXJQZ.-";

interface Glyph { u: number; v: number; w: number; h: number; left: number; top: number; advance: number }

class Atlas {
  data = new Uint8Array(WIDE * 256);
  /** Counts up when there are more letters, so that whoever holds a copy knows. */
  version = 0;
  private glyphs = new Map<string, Glyph>();
  private pairs = new Map<string, number>();
  private at = { x: 0, y: 0, row: 0 };
  private maker: TinySDF;
  private pen = document.createElement("canvas").getContext("2d")!;

  constructor() {
    // A canvas of the document, since not every browser gives others the page's own fonts.
    class Maker extends TinySDF { _createCanvas(size: number) { const c = document.createElement("canvas"); c.width = c.height = size; return c; } }
    this.maker = new Maker({ fontSize: SIZE, buffer: BUFFER, radius: RADIUS, cutoff: 0.5, fontFamily: FAMILY, fontWeight: "650" });
    // The library takes the edge of a letter for gamma-corrected, which it is not here: that made steps in large curves.
    const { ctx } = this.maker as unknown as { ctx: CanvasRenderingContext2D }, get = ctx.getImageData.bind(ctx);
    ctx.getImageData = (x: number, y: number, w: number, h: number) => {
      const image = get(x, y, w, h);
      for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255 * (image.data[i] / 255) ** 2.2;
      return image;
    };
    this.pen.font = FONT;
  }

  get height(): number { return this.data.length / WIDE; }

  glyph(letter: string): Glyph {
    let g = this.glyphs.get(letter);
    if (g) return g;
    const made = this.maker.draw(letter), { at } = this;
    if (at.x + made.width > WIDE) { at.x = 0; at.y += at.row; at.row = 0; }
    at.row = Math.max(at.row, made.height + 1);
    while (at.y + made.height > this.height) { const more = new Uint8Array(this.data.length * 2); more.set(this.data); this.data = more; }
    for (let y = 0; y < made.height; y++) this.data.set(made.data.subarray(y * made.width, (y + 1) * made.width), (at.y + y) * WIDE + at.x);
    g = { u: at.x, v: at.y, w: made.width, h: made.height, left: made.glyphLeft - BUFFER, top: made.glyphTop + BUFFER, advance: made.glyphAdvance };
    at.x += made.width + 1;
    this.glyphs.set(letter, g);
    this.version++;
    return g;
  }

  /** How much nearer or further two letters stand than their widths say. */
  kern(a: string, b: string): number {
    let k = this.pairs.get(a + b);
    if (k === undefined) this.pairs.set(a + b, k = this.pen.measureText(a + b).width - this.glyph(a).advance - this.glyph(b).advance);
    return k;
  }

  measure(text: string): Ink {
    const ink = { w: 0, up: 0, down: 0 };
    let last = "";
    for (const letter of text) {
      const g = this.glyph(letter);
      ink.w += (g.advance + (last ? this.kern(last, letter) : 0)) / SIZE;
      ink.up = Math.max(ink.up, (g.top - BUFFER) / SIZE); ink.down = Math.max(ink.down, (g.h - g.top - BUFFER) / SIZE);
      last = letter;
    }
    return ink;
  }
}

/** The size of a text for a font size of 1. */
export const measure = (text: string): Ink => letters().measure(text);

let atlas: Atlas | null = null, loaded = false;
/** The letters, made again if the page's font came after them. */
function letters(): Atlas {
  const now = document.fonts.check(FONT);
  if (!atlas || now !== loaded) { atlas = new Atlas(); loaded = now; }
  return atlas;
}

/** Settles when the page has its font, or after a while without it. */
export const font = (): Promise<unknown> => Promise.race([document.fonts.load(FONT).catch(() => null), new Promise((done) => setTimeout(done, 3000))]);

/** Set up the graphics card for words, and make the usual letters, before anybody asks for them. */
export function prepare(): void {
  let at = 0;
  void font().then(() => spare(() => {
    letters().glyph(COMMON[at]);
    if (++at < COMMON.length) return true;
    quiet(type);
    return false;
  }));
}

/** One word: where its middle is, how large, and when it appears. */
export interface Written { text: string; group: number; x: number; y: number; font: number; base: number; delay: number }

const VERTEX = `#version 300 es
precision highp float;
in vec2 aCorner; in vec4 aBox; in vec4 aSpot; in vec4 aHow;
uniform vec3 uAt; uniform vec2 uView; uniform float uRatio, uAge, uDim, uLeast, uMost, uClear;
uniform vec3 uInk[${INKS}];
out vec2 vSpot; out vec4 vInk; out float vScale;
void main() {
  float size = aHow.y * uAt.z, seen = clamp((uAge - aHow.z) / 260.0, 0.0, 1.0) * aHow.w;
  vSpot = aSpot.xy + aCorner * aSpot.zw;
  vScale = size * uRatio / ${SIZE}.0;
  vInk = vec4(uInk[min(int(aHow.x), ${INKS - 1})], seen * uDim * min(1.0, (size - uLeast) / (uClear - uLeast) * 0.5 + 0.5));
  vec2 at = (uAt.xy + (aBox.xy + aCorner * aBox.zw) * uAt.z) / uView * 2.0 - 1.0;
  gl_Position = size < uLeast || size > uMost || seen <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(at.x, -at.y, 0.0, 1.0);
}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vSpot; in vec4 vInk; in float vScale;
uniform sampler2D uLetters; uniform float uWeight;
out vec4 colour;
void main() {
  float far = texture(uLetters, vSpot / vec2(textureSize(uLetters, 0))).r - 0.5;
  // One pixel of the screen, as a part of what the letters keep.
  float pixel = 1.0 / (vScale * ${RADIUS}.0);
  float ink = clamp((far + uWeight) / pixel + 0.5, 0.0, 1.0);
  colour = vec4(vInk.rgb, 1.0) * vInk.a * ink;
}`;
const GROUND_V = `#version 300 es
in vec2 aCorner; uniform vec4 uRect; uniform vec2 uView; out vec2 vAt;
void main() { vAt = aCorner; vec2 at = (uRect.xy + aCorner * uRect.zw) / uView * 2.0 - 1.0; gl_Position = vec4(at.x, -at.y, 0.0, 1.0); }`;
const GROUND_F = `#version 300 es
precision mediump float;
in vec2 vAt; uniform sampler2D uGround; out vec4 colour;
void main() { colour = texture(uGround, vAt); }`;

export interface Look { at: { x: number; y: number; k: number }; width: number; height: number; ratio: number; page: RGB; age: number; dim: number; least: number; most: number; clear: number; ground: { w: number; h: number } | null }

/** Words on the graphics card. Moving and zooming only change four numbers, so they cost the same for ten words or ten thousand. */
export class Type {
  private gl: WebGL2RenderingContext;
  private words: WebGLProgram;
  private floor: WebGLProgram;
  private shape: WebGLVertexArrayObject;
  private flat: WebGLVertexArrayObject;
  private buffers: Record<"aBox" | "aSpot" | "aHow", WebGLBuffer>;
  private how = new Float32Array(0);
  /** The first letter of each word, and one more for the end. */
  private starts = new Int32Array(1);
  private letters: WebGLTexture;
  private ground: WebGLTexture;
  private copied = -1;
  private from: Atlas | null = null;
  private places = new Map<string, WebGLUniformLocation | null>();
  count = 0;

  readonly canvas = document.createElement("canvas");
  /** Runs when the graphics card is taken away. */
  lost: () => void = () => {};

  constructor() {
    const { canvas } = this, gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("no WebGL");
    this.gl = gl;
    canvas.addEventListener("webglcontextlost", () => { if (only === this) only = null; this.lost(); });
    this.words = this.program(VERTEX, FRAGMENT); this.floor = this.program(GROUND_V, GROUND_F);
    const corner = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const quad = (program: WebGLProgram) => {
      const shape = gl.createVertexArray(), at = gl.getAttribLocation(program, "aCorner");
      gl.bindVertexArray(shape); gl.bindBuffer(gl.ARRAY_BUFFER, corner);
      gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      return shape;
    };
    this.flat = quad(this.floor); this.shape = quad(this.words);
    this.buffers = { aBox: gl.createBuffer(), aSpot: gl.createBuffer(), aHow: gl.createBuffer() };
    for (const [name, buffer] of Object.entries(this.buffers)) {
      const at = gl.getAttribLocation(this.words, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(at, 1);
    }
    const texture = (least: number) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, least); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.letters = texture(gl.LINEAR_MIPMAP_LINEAR); this.ground = texture(gl.LINEAR);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  private program(vertex: string, fragment: string): WebGLProgram {
    const { gl } = this, program = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program) ?? "a shader does not link");
    return program;
  }

  private place(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    const id = `${program === this.words}${name}`;
    let at = this.places.get(id);
    if (at === undefined) this.places.set(id, at = this.gl.getUniformLocation(program, name));
    return at;
  }

  /** Put these words down in place of the last. All of them show until `hide` says otherwise. */
  set(words: Written[]): void {
    const { gl } = this, from = this.from = letters(), n = words.reduce((sum, w) => sum + [...w.text].length, 0);
    const box = new Float32Array(n * 4), spot = new Float32Array(n * 4), how = this.how = new Float32Array(n * 4);
    this.starts = new Int32Array(words.length + 1);
    let i = 0;
    words.forEach((w, k) => {
      const text = [...w.text], ways: number[] = [];
      let long = 0;
      text.forEach((letter, j) => { if (j) long += from.kern(text[j - 1], letter); ways.push(long); long += from.glyph(letter).advance; });
      const unit = w.font / SIZE, left = w.x - (long * unit) / 2, line = w.y + w.base;
      text.forEach((letter, j) => {
        const g = from.glyph(letter), at = i++ * 4;
        box[at] = left + (ways[j] + g.left) * unit; box[at + 1] = line - g.top * unit; box[at + 2] = g.w * unit; box[at + 3] = g.h * unit;
        spot[at] = g.u; spot[at + 1] = g.v; spot[at + 2] = g.w; spot[at + 3] = g.h;
        how[at] = w.group; how[at + 1] = w.font; how[at + 2] = w.delay; how[at + 3] = 1;
      });
      this.starts[k + 1] = i;
    });
    this.count = n;
    for (const [name, data] of [["aBox", box], ["aSpot", spot], ["aHow", how]] as const) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[name]); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    }
  }

  /** Leave some words out: they are drawn elsewhere, in front. */
  hide(which: (word: number) => boolean): void {
    for (let w = 0; w + 1 < this.starts.length; w++) {
      const on = which(w) ? 0 : 1;
      for (let i = this.starts[w]; i < this.starts[w + 1]; i++) this.how[i * 4 + 3] = on;
    }
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.aHow); gl.bufferData(gl.ARRAY_BUFFER, this.how, gl.STATIC_DRAW);
  }

  setInks(inks: RGB[]): void {
    this.gl.useProgram(this.words);
    this.gl.uniform3fv(this.place(this.words, "uInk"), inks.slice(0, INKS).flat());
  }

  setGround(picture: HTMLCanvasElement): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.ground);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  draw(look: Look): void {
    const { gl } = this, { at, width, height, ratio } = look, w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(...look.page, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    if (look.ground) {
      gl.useProgram(this.floor); gl.bindVertexArray(this.flat); gl.bindTexture(gl.TEXTURE_2D, this.ground);
      gl.uniform2f(this.place(this.floor, "uView"), width, height);
      gl.uniform4f(this.place(this.floor, "uRect"), at.x, at.y, look.ground.w * at.k, look.ground.h * at.k);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (!this.count) return;
    gl.useProgram(this.words); gl.bindVertexArray(this.shape); gl.bindTexture(gl.TEXTURE_2D, this.letters);
    if (this.from!.version !== this.copied) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, WIDE, this.from!.height, 0, gl.RED, gl.UNSIGNED_BYTE, this.from!.data);
      gl.generateMipmap(gl.TEXTURE_2D);
      this.copied = this.from!.version;
    }
    const one = (name: string, value: number) => gl.uniform1f(this.place(this.words, name), value);
    gl.uniform3f(this.place(this.words, "uAt"), at.x, at.y, at.k); gl.uniform2f(this.place(this.words, "uView"), width, height);
    one("uRatio", ratio); one("uAge", look.age); one("uDim", look.dim); one("uLeast", look.least); one("uMost", look.most); one("uClear", look.clear); one("uWeight", 0.012);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
  }

  /** Out of use, but ready for the next time: a new one takes far longer to set up than this keeps. */
  rest(): void { this.lost = () => {}; this.canvas.remove(); this.canvas.width = this.canvas.height = 1; }
}

let only: Type | null = null;
/** The one there is, or null where the browser has no WebGL. */
export function type(): Type | null {
  try { return only ??= new Type(); } catch { return null; }
}
