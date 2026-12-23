import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import type { RGB } from "./colour.ts";
import { STRIDE, type Layout } from "./layouts.ts";
import { Pace } from "./pace.ts";
import * as glsl from "./shaders.ts";

export interface Flow {
  /** Blocks, and the places on their roofs. */
  a: number; au: number; av: number;
  b: number; bu: number; bv: number;
  /** Plates to lean towards, -1 for none. */
  via: [number, number, number, number];
  width: number;
  colour: RGB;
  alpha: number;
  style: 0 | 1 | 2;
  /** Seconds after the others that it starts to flow. */
  delay: number;
}

export interface Tile { file: number; x: number; y: number; w: number; h: number }

export interface Theme { page: RGB; ink: RGB; water: RGB; sea: RGB; shine: RGB; dark: boolean }

export interface Pick { block: number; u: number; v: number; roof: boolean; point: THREE.Vector3 }

/** Drawn over the scene after every frame. */
export type Overlay = (stage: Stage, now: number) => boolean;

interface Tween { from: number; ms: number; step: (t: number) => void; done?: () => void }

export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const WIDE = 512, SEGMENTS = 64, SHADOW = 2048;

/** The picture: blocks, tiles, calls, light, camera. It knows nothing of source code. */
export class Stage {
  readonly camera = new THREE.PerspectiveCamera(26, 1, 1, 4000);
  readonly controls: MapControls;
  readonly renderer: THREE.WebGLRenderer;
  boxes = new Float32Array(0);
  /** Frame times in ms, for the performance test. */
  frames: number[] = [];
  still = false;
  /** Set while something else is on the screen. */
  hidden = false;
  /** The whole picture is in view, and nobody has moved since. */
  whole = false;
  /** Runs when the reader moves the camera, by hand or with a key. */
  moved: () => void = () => {};
  /** Pale with distance, for a cloud of blocks. */
  cloud = false;

  private scene = new THREE.Scene();
  private shadowScene = new THREE.Scene();
  private shadow: THREE.WebGLRenderTarget;
  private sunCamera = new THREE.OrthographicCamera();
  private uniforms: Record<string, THREE.IUniform>;
  private blocks: THREE.Mesh;
  private caster: THREE.Mesh;
  private tiles: THREE.Mesh | null = null;
  private flows: THREE.Mesh;
  private sea: THREE.Mesh;
  private boxTexture!: THREE.DataTexture;
  private lookTexture!: THREE.DataTexture;
  private look = new Uint8Array(0);
  private lookFrom = new Uint8Array(0);
  private lookTo = new Uint8Array(0);
  private tileState: THREE.InstancedBufferAttribute | null = null;
  private tweens = new Map<string, Tween>();
  private overlays: Overlay[] = [];
  private asked = 0;
  private last = 0;
  private movingUntil = 0;
  private dirtyShadow = true;
  private bounds = { min: [-1, 0, -1], max: [1, 1, 1] } as Bounds;
  private insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private width = 1;
  private height = 1;
  /** Pixels of the screen for each one of the page, and how many of them are drawn now. */
  private ratio = 1;
  private drawn = 1;
  private pace = new Pace();
  private rest = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;  // colours are ready to show
    this.renderer.autoClear = true;
    this.shadow = new THREE.WebGLRenderTarget(SHADOW, SHADOW, { depthBuffer: true });
    this.shadow.depthTexture = new THREE.DepthTexture(SHADOW, SHADOW, THREE.UnsignedIntType);
    this.shadow.depthTexture.compareFunction = THREE.LessEqualCompare;
    this.shadow.depthTexture.minFilter = this.shadow.depthTexture.magFilter = THREE.LinearFilter;
    const v3 = () => ({ value: new THREE.Vector3() });
    this.uniforms = {
      uBox: { value: null }, uLook: { value: null }, uWide: { value: WIDE }, uBands: { value: null },
      uRamp: { value: null }, uShadow: { value: this.shadow.depthTexture },
      uSun: { value: new THREE.Matrix4() }, uShade: { value: 1 }, uTide: { value: -1e6 },
      uSea: v3(), uPage: v3(), uInk: v3(), uWater: v3(), uShine: v3(), uDark: { value: 1 },
      uStep: { value: 2.5 }, uView: { value: new THREE.Vector2(1, 1) }, uTiles: { value: 1 },
      uLean: { value: 0.75 }, uLift: { value: 1.4 }, uClock: { value: 10 }, uTime: { value: 0 },
      uMove: { value: 1 }, uRatio: { value: 1 }, uShore: { value: new THREE.Vector4(-1, 1, -1, 1) },
      uOpacity: { value: 0.35 }, uEye: { value: new THREE.Vector3() }, uFade: { value: new THREE.Vector2(1e6, 2e6) },
    };
    this.setBlank();

    this.blocks = this.mesh(blockGeometry(), glsl.blockVertex, glsl.blockFragment);
    this.caster = this.mesh(this.blocks.geometry, glsl.depthVertex, glsl.depthFragment);
    this.flows = this.mesh(ribbonGeometry(), glsl.flowVertex, glsl.flowFragment, {
      transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.sea = this.mesh(floor(), glsl.seaVertex, glsl.seaFragment, { transparent: true, depthWrite: false,
      side: THREE.DoubleSide });
    this.sea.visible = false;
    this.flows.renderOrder = 3; this.sea.renderOrder = 2;
    this.scene.add(this.blocks, this.flows, this.sea);
    this.shadowScene.add(this.caster);

    this.controls = new MapControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.12, zoomToCursor: true,
      maxPolarAngle: Math.PI * 0.485, minDistance: 6, maxDistance: 900, rotateSpeed: 0.6, zoomSpeed: 1.6 });
    let held = false;  // between a start and its end every change is the reader's own
    this.controls.addEventListener("change", () => { if (held) { this.whole = false; this.moved(); } this.redraw(); });
    this.controls.addEventListener("start", () => { held = true; this.tweens.delete("camera"); });
    this.controls.addEventListener("end", () => { held = false; });
    canvas.addEventListener("webglcontextrestored", () => { this.dirtyShadow = true; this.redraw(); });
  }

  private mesh(geometry: THREE.BufferGeometry, vertexShader: string, fragmentShader: string,
               more: THREE.ShaderMaterialParameters = {}): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, new THREE.RawShaderMaterial({
      vertexShader, fragmentShader, uniforms: this.uniforms, glslVersion: THREE.GLSL3, ...more }));
    mesh.frustumCulled = false;
    return mesh;
  }

  private setBlank(): void {
    const one = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat);
    one.needsUpdate = true;
    this.uniforms.uBands.value = one;
    this.setRamp([[0, 0, 0], [1, 1, 1]]);
  }

  // -- what there is -------------------------------------------------------

  /** Start again with this many blocks. */
  reset(blocks: number, tiles: Tile[]): void {
    this.boxes = new Float32Array(blocks * STRIDE);
    const rows = Math.ceil((blocks * 2) / WIDE);
    this.boxTexture?.dispose(); this.lookTexture?.dispose();
    this.boxTexture = new THREE.DataTexture(new Float32Array(WIDE * rows * 4), WIDE, rows,
      THREE.RGBAFormat, THREE.FloatType);
    this.look = new Uint8Array(WIDE * rows * 4);
    this.lookTo = this.look.slice();
    this.lookTexture = new THREE.DataTexture(this.look, WIDE, rows, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.lookTexture.needsUpdate = true;
    this.uniforms.uBox.value = this.boxTexture; this.uniforms.uLook.value = this.lookTexture;
    const geometry = this.blocks.geometry as THREE.InstancedBufferGeometry;
    geometry.instanceCount = blocks;
    this.tweens.clear();

    if (this.tiles) { this.scene.remove(this.tiles); this.tiles.geometry.dispose(); }
    const tile = new THREE.InstancedBufferGeometry();
    const flat = floor();
    tile.setAttribute("position", flat.getAttribute("position")); tile.setIndex(flat.getIndex());
    tile.instanceCount = tiles.length;
    tile.setAttribute("aFile", new THREE.InstancedBufferAttribute(Float32Array.from(tiles, (t) => t.file), 1));
    tile.setAttribute("aRect", new THREE.InstancedBufferAttribute(
      Float32Array.from(tiles.flatMap((t) => [t.x, t.y, t.w, t.h])), 4));
    this.tileState = new THREE.InstancedBufferAttribute(new Float32Array(tiles.length), 1);
    this.tileState.setUsage(THREE.DynamicDrawUsage);
    tile.setAttribute("aState", this.tileState);
    this.tiles = this.mesh(tile, glsl.tileVertex, glsl.tileFragment, { transparent: true, depthWrite: false });
    this.tiles.renderOrder = 1;
    this.scene.add(this.tiles);
    this.setFlows([]);
  }

  /** Move the blocks. Without `ms` they are there at once. */
  setLayout(layout: Layout, ms: number, shade: boolean, then?: () => void): void {
    this.bounds = { min: [...layout.min], max: [...layout.max] };
    const from = this.boxes.slice(), to = layout.boxes, shadeFrom = this.uniforms.uShade.value as number;
    const step = (t: number) => {
      const e = ease(t);
      for (let i = 0; i < to.length; i++) this.boxes[i] = from[i] + (to[i] - from[i]) * e;
      // A block that is not in one of the two layouts grows or shrinks where it is in the other.
      for (let i = 0; i < to.length; i += STRIDE) {
        const gone = !to[i + 3] && !to[i + 5], fresh = !from[i + 3] && !from[i + 5];
        if (gone !== fresh) for (let k = 0; k < 3; k++) this.boxes[i + k] = gone ? from[i + k] : to[i + k];
      }
      this.uniforms.uShade.value = shadeFrom + ((shade ? 1 : 0) - shadeFrom) * e;
      this.upload();
    };
    this.tween("layout", ms, step, then);
  }

  private upload(): void {
    const data = this.boxTexture.image.data as Float32Array, b = this.boxes;
    for (let i = 0, j = 0; i < b.length; i += STRIDE, j += 8) {
      data[j] = b[i]; data[j + 1] = b[i + 1]; data[j + 2] = b[i + 2]; data[j + 3] = b[i + 4];
      data[j + 4] = b[i + 3]; data[j + 5] = b[i + 5];
    }
    this.boxTexture.needsUpdate = true;
    this.dirtyShadow = true;
    this.redraw();
  }

  /** Eight bytes a block: colour, presence, then marked, share, bands, nothing. */
  setLook(look: Uint8Array, ms: number): void {
    this.lookFrom = this.look.slice(); this.lookTo.set(look);
    this.tween("look", ms, (t) => {
      const { look: now, lookFrom: from, lookTo: to } = this;
      for (let i = 0; i < to.length; i++) now[i] = i % 8 === 6 ? to[i] : from[i] + (to[i] - from[i]) * t;
      this.lookTexture.needsUpdate = true;
    });
  }

  /** Mark one block, at once and without touching the others. */
  mark(block: number, much: number): void {
    for (const bytes of [this.look, this.lookFrom, this.lookTo]) if (bytes.length) bytes[block * 8 + 4] = much * 255;
    this.lookTexture.needsUpdate = true;
    this.redraw();
  }

  setTiles(paint: (states: Float32Array) => void): void {
    if (!this.tileState) return;
    paint(this.tileState.array as Float32Array);
    this.tileState.needsUpdate = true;
    this.redraw();
  }

  /** 48 steps up each file's side, each the age of the lines at that height, 0 oldest. */
  setBands(bands: Uint8Array, files: number): void {
    (this.uniforms.uBands.value as THREE.Texture).dispose();
    const texture = new THREE.DataTexture(bands, 48, files, THREE.RedFormat);
    texture.needsUpdate = true;
    this.uniforms.uBands.value = texture;
    this.redraw();
  }

  setRamp(colours: RGB[]): void {
    const data = new Uint8Array(colours.flatMap((c) => [...c.map((v) => v * 255), 255]));
    const texture = new THREE.DataTexture(data, colours.length, 1, THREE.RGBAFormat);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    (this.uniforms.uRamp.value as THREE.Texture | null)?.dispose();
    this.uniforms.uRamp.value = texture;
    this.redraw();
  }

  setFlows(flows: Flow[]): void {
    const next = ribbonGeometry();
    const put = (name: string, size: number, of: (f: Flow) => number[]) =>
      next.setAttribute(name, new THREE.InstancedBufferAttribute(Float32Array.from(flows.flatMap(of)), size));
    put("aFrom", 4, (f) => [f.a, f.au, f.av, f.width]);
    put("aTo", 4, (f) => [f.b, f.bu, f.bv, f.delay]);
    put("aVia", 4, (f) => f.via);
    put("aColour", 4, (f) => [...f.colour, f.alpha]);
    put("aStyle", 1, (f) => [f.style]);
    next.instanceCount = flows.length;
    this.flows.geometry.dispose();
    this.flows.geometry = next;
    this.flows.visible = flows.length > 0;
    this.redraw();
  }

  /** Let the calls run out from where they start. */
  pour(seconds: number): void {
    this.tween("pour", this.still ? 0 : seconds * 1000, (t) => { this.uniforms.uClock.value = t * seconds; },
      () => { this.uniforms.uClock.value = 1e3; });
    this.keepMoving(this.still ? 0 : seconds * 1000 + 7000);
  }

  /** The water moves for a while after a change and then rests, so an idle page costs nothing. */
  keepMoving(ms: number): void {
    this.movingUntil = Math.max(this.movingUntil, performance.now() + ms);
    this.redraw();
  }

  setFlowShape(lean: number, lift: number): void {
    this.uniforms.uLean.value = lean; this.uniforms.uLift.value = lift;
    this.redraw();
  }

  setTheme(t: Theme): void {
    const set = (name: string, c: RGB) => (this.uniforms[name].value as THREE.Vector3).set(...c);
    set("uPage", t.page); set("uInk", t.ink); set("uWater", t.water); set("uSea", t.sea); set("uShine", t.shine);
    this.uniforms.uDark.value = t.dark ? 1 : 0;
    this.uniforms.uOpacity.value = t.dark ? 0.55 : 0.5;
    this.renderer.setClearColor(new THREE.Color().setRGB(...t.page, THREE.LinearSRGBColorSpace), 1);
    this.redraw();
  }

  set tileShow(on: boolean) { this.uniforms.uTiles.value = on ? 1 : 0; this.redraw(); }
  set contour(step: number) { this.uniforms.uStep.value = step; }

  /** Cover everything below a height, or nothing for null. */
  setTide(y: number | null, ms = 0): void {
    const u = this.uniforms.uTide, from = Math.max(u.value as number, this.bounds.min[1] - 1);
    const to = y ?? this.bounds.min[1] - 1;
    this.tween("tide", ms, (t) => {
      u.value = from + (to - from) * t;
      this.sea.visible = (u.value as number) > this.bounds.min[1];
      const edge = 3, { min, max } = this.bounds;
      (this.uniforms.uShore.value as THREE.Vector4).set(min[0] - edge, max[0] + edge, min[2] - edge, max[2] + edge);
    }, () => { if (y === null) { u.value = -1e6; this.sea.visible = false; } });
  }

  // -- time ----------------------------------------------------------------

  tween(name: string, ms: number, step: (t: number) => void, done?: () => void): void {
    if (ms <= 0 || this.still) {
      this.tweens.delete(name); step(1); done?.(); this.redraw();
      return;
    }
    this.tweens.set(name, { from: performance.now(), ms, step, done });
    this.redraw();
  }

  get busy(): boolean { return this.tweens.size > 0; }

  redraw(): void {
    if (!this.asked && !this.hidden) this.asked = requestAnimationFrame((now) => this.frame(now));
  }

  addOverlay(overlay: Overlay): void { this.overlays.push(overlay); }

  private frame(now: number): void {
    this.asked = 0;
    const running = this.last && now - this.last < 100;
    if (running) { this.frames.push(now - this.last); if (this.frames.length > 600) this.frames.shift(); this.pace.frame(now - this.last); }
    this.last = now;
    this.setPixels(running ? this.ratio * this.pace.scale : this.ratio);
    clearTimeout(this.rest);
    if (this.drawn < this.ratio) this.rest = window.setTimeout(() => this.redraw(), 160);
    for (const [name, t] of [...this.tweens]) {
      const at = Math.min(1, Math.max(0, (now - t.from) / t.ms));
      t.step(at);
      if (at === 1 && this.tweens.get(name) === t) { this.tweens.delete(name); t.done?.(); }
    }
    const moving = now < this.movingUntil && !this.still && this.flows.visible;
    const move = this.uniforms.uMove;
    move.value = this.still ? 0 : Math.min(1, Math.max(0, (this.movingUntil - now) / 1200));
    if (moving) this.uniforms.uTime.value = (now / 1000) % 1000;
    this.controls.update();
    (this.uniforms.uEye.value as THREE.Vector3).copy(this.camera.position);
    const far = this.camera.position.distanceTo(this.controls.target);
    (this.uniforms.uFade.value as THREE.Vector2).set(this.cloud ? far * 0.95 : 1e6, this.cloud ? far + 110 : 2e6);
    if (this.dirtyShadow && (this.uniforms.uShade.value as number) > 0) this.castShadow();
    else this.renderer.initRenderTarget(this.shadow);  // the blocks need the texture, even with no shadow in it
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
    let more = this.tweens.size > 0 || moving;
    for (const overlay of this.overlays) more = overlay(this, now) || more;
    if (more) this.redraw();
  }

  private castShadow(): void {
    this.dirtyShadow = false;
    const { min, max } = this.bounds, sun = this.sunCamera;
    const mid = new THREE.Vector3((min[0] + max[0]) / 2, 0, (min[2] + max[2]) / 2);
    const reach = Math.hypot(max[0] - min[0], max[2] - min[2]) / 2 + 4;
    sun.position.copy(mid).add(new THREE.Vector3(-0.62, 1.0, -0.42).normalize().multiplyScalar(reach * 2));
    sun.lookAt(mid);
    Object.assign(sun, { left: -reach, right: reach, top: reach * 0.8, bottom: -reach * 0.8, near: 1, far: reach * 4 });
    sun.updateProjectionMatrix(); sun.updateMatrixWorld();
    (this.uniforms.uSun.value as THREE.Matrix4).multiplyMatrices(sun.projectionMatrix, sun.matrixWorldInverse);
    const held = this.uniforms.uShadow.value;
    this.uniforms.uShadow.value = null;
    this.renderer.setRenderTarget(this.shadow);
    this.renderer.clear();
    this.renderer.render(this.shadowScene, sun);
    this.renderer.setRenderTarget(null);
    this.uniforms.uShadow.value = held;
  }

  // -- camera --------------------------------------------------------------

  resize(width: number, height: number, ratio: number): void {
    this.width = width; this.height = height; this.ratio = ratio; this.drawn = 0;
    this.pace = new Pace();
    this.setPixels(ratio);
    this.camera.aspect = width / height;
    this.offset();
  }

  private setPixels(ratio: number): void {
    if (ratio === this.drawn) return;
    this.drawn = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    (this.uniforms.uView.value as THREE.Vector2).set(this.width * ratio, this.height * ratio);
    this.uniforms.uRatio.value = ratio;
  }

  /** Room taken by panels at the sides: the middle of the picture is the middle of what is left. */
  setInsets(insets: Partial<Stage["insets"]>): void {
    Object.assign(this.insets, insets);
    this.offset();
  }

  private offset(): void {
    const { left, right, top, bottom } = this.insets, { width, height } = this;
    this.camera.setViewOffset(width, height, (right - left) / 2, (bottom - top) / 2, width, height);
    this.camera.updateProjectionMatrix();
    this.redraw();
  }

  get size(): { width: number; height: number } { return { width: this.width, height: this.height }; }
  get edges(): Stage["insets"] { return this.insets; }

  /** Put the camera where all of a box shows, looking from the south unless told otherwise. */
  frameBox(min: number[], max: number[], ms: number, look?: { yaw?: number; pitch?: number; margin?: number }): void {
    const target = new THREE.Vector3(...min.map((v, i) => (v + max[i]) / 2) as [number, number, number]);
    const now = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    const pitch = look?.pitch ?? Math.PI / 2 - now.phi, yaw = look?.yaw ?? now.theta;
    const dir = new THREE.Vector3().setFromSpherical(new THREE.Spherical(1, Math.PI / 2 - pitch, yaw));
    const free = { w: this.width - this.insets.left - this.insets.right, h: this.height - this.insets.top - this.insets.bottom };
    const tan = Math.tan((this.camera.fov * Math.PI) / 360), margin = look?.margin ?? 1.06;
    const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    if (right.lengthSq() < 0.5) right.set(1, 0, 0);
    const up = dir.clone().cross(right).normalize();
    let far = 0;
    for (let i = 0; i < 8; i++) {
      const corner = new THREE.Vector3(i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]).sub(target);
      const depth = corner.dot(dir);
      far = Math.max(far, depth + (Math.abs(corner.dot(right)) * margin * this.height) / (tan * free.w),
        depth + (Math.abs(corner.dot(up)) * margin * this.height) / (tan * free.h));
    }
    this.fly(target, dir.multiplyScalar(Math.max(far, 14)), ms);
  }

  /** Bring a block to the middle, no closer than it needs to be and keeping the direction of view. */
  frameBlock(block: number, ms: number, near = 7): void {
    const [x, y, z, w, h, d] = this.boxes.subarray(block * STRIDE, block * STRIDE + STRIDE);
    const target = new THREE.Vector3(x, y + h * 0.75, z), away = this.camera.position.clone().sub(this.controls.target);
    const want = Math.max(Math.max(w, d) * near, 34);
    if (away.length() > want * 1.7 || away.length() < want * 0.4) away.setLength(want);
    this.fly(target, away, ms);
  }

  fly(target: THREE.Vector3, away: THREE.Vector3, ms: number): void {
    this.whole = false;
    const t0 = this.controls.target.clone(), s0 = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(t0));
    const s1 = new THREE.Spherical().setFromVector3(away);
    let turn = s1.theta - s0.theta;
    turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
    // Long moves rise in the middle, so that the eye keeps the whole in view.
    const hop = Math.min(0.5, t0.distanceTo(target) / (s0.radius + s1.radius + 1e-6));
    this.tween("camera", ms, (t) => {
      const e = ease(t), s = new THREE.Spherical(
        Math.exp(Math.log(s0.radius || 1) + (Math.log(s1.radius) - Math.log(s0.radius || 1)) * e) * (1 + hop * Math.sin(Math.PI * e)),
        s0.phi + (s1.phi - s0.phi) * e, s0.theta + turn * e);
      this.controls.target.lerpVectors(t0, target, e);
      this.camera.position.setFromSpherical(s.makeSafe()).add(this.controls.target);
      this.camera.lookAt(this.controls.target);
    });
  }

  home(ms: number, look: { yaw: number; pitch: number; margin?: number }): void {
    this.frameBox(this.bounds.min, this.bounds.max, ms, look);
    this.whole = true;
  }

  /** Turn or come nearer by a step, for keys and buttons. */
  nudge(turn: number, zoom: number, dx = 0, dy = 0): void {
    this.moved();
    const away = this.camera.position.clone().sub(this.controls.target), s = new THREE.Spherical().setFromVector3(away);
    s.theta += turn; s.radius = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, s.radius * zoom));
    const move = new THREE.Vector3(dx, 0, dy).multiplyScalar(s.radius * 0.12).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.theta);
    this.fly(this.controls.target.clone().add(move), new THREE.Vector3().setFromSpherical(s), 220);
  }

  /** Dragging moves the map; in a cloud of blocks it turns it. */
  set turnFirst(on: boolean) {
    this.controls.mouseButtons = on ? { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }
      : { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = on ? { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }
      : { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  }

  // -- pointing ------------------------------------------------------------

  /** Screen place of a point, in CSS pixels. z is over 1 when it is behind the camera. */
  project(x: number, y: number, z: number): { x: number; y: number; z: number } {
    const p = this.scratch.set(x, y, z).project(this.camera);
    return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height, z: p.z };
  }
  private scratch = new THREE.Vector3();

  /** The block under a place on the screen. */
  pick(x: number, y: number, count: number): Pick | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / this.width) * 2 - 1, 1 - (y / this.height) * 2), this.camera);
    const hit = this.cast(ray.ray.origin, ray.ray.direction, count);
    if (!hit) return null;
    const point = ray.ray.at(hit.t, new THREE.Vector3()), b = this.boxes, i = hit.block * STRIDE;
    return {
      block: hit.block, point, roof: Math.abs(point.y - b[i + 1] - b[i + 4]) < 1e-3 * Math.max(1, hit.t),
      u: (point.x - b[i]) / b[i + 3] + 0.5, v: (point.z - b[i + 2]) / b[i + 5] + 0.5,
    };
  }

  /** The first of the leading `count` blocks that a ray meets. */
  cast(o: THREE.Vector3, d: THREE.Vector3, count: number, limit = Infinity): { block: number; t: number } | null {
    const b = this.boxes, ix = 1 / d.x, iy = 1 / d.y, iz = 1 / d.z;
    let best = limit, block = -1;
    for (let k = 0, i = 0; k < count; k++, i += STRIDE) {
      const w = b[i + 3] / 2, e = b[i + 5] / 2;
      if (w <= 0) continue;
      let a = (b[i] - w - o.x) * ix, c = (b[i] + w - o.x) * ix;
      let near = Math.min(a, c), far = Math.max(a, c);
      a = (b[i + 1] - o.y) * iy; c = (b[i + 1] + b[i + 4] - o.y) * iy;
      near = Math.max(near, Math.min(a, c)); far = Math.min(far, Math.max(a, c));
      if (near > far || near > best) continue;
      a = (b[i + 2] - e - o.z) * iz; c = (b[i + 2] + e - o.z) * iz;
      near = Math.max(near, Math.min(a, c)); far = Math.min(far, Math.max(a, c));
      if (near <= far && far > 0 && near < best) { best = near; block = k; }
    }
    return block < 0 ? null : { block, t: best };
  }

  dispose(): void {
    cancelAnimationFrame(this.asked); this.asked = -1; clearTimeout(this.rest);
    this.controls.dispose(); this.renderer.dispose();
  }
}

interface Bounds { min: [number, number, number]; max: [number, number, number] }

function floor(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(
    [-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** A unit box on the ground without its underside, which nobody sees. */
function blockGeometry(): THREE.InstancedBufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", box.getAttribute("position"));
  g.setAttribute("normal", box.getAttribute("normal"));
  const index = Array.from(box.getIndex()!.array);
  g.setIndex([...index.slice(0, 18), ...index.slice(24)]);
  return g;
}

function ribbonGeometry(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), at: number[] = [], index: number[] = [];
  for (let i = 0; i <= SEGMENTS; i++) at.push(i / SEGMENTS, -1, i / SEGMENTS, 1);
  for (let i = 0; i < SEGMENTS; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 2));
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere();  // positions here are not places
  g.instanceCount = 0;
  return g;
}
