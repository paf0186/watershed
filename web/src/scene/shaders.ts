/**
 * Every shape reads the block it belongs to from one texture, `uBox`: two texels for a block,
 * (x, base, z, height) and (width, depth, -, -). Moving the blocks moves the tiles, the calls
 * and the shadows with them, and costs one small upload.
 */
const BOX = /* glsl */ `
uniform highp sampler2D uBox;
uniform int uWide;
vec4 texel(int i) { return texelFetch(uBox, ivec2(i % uWide, i / uWide), 0); }
`;

const LIGHT = /* glsl */ `
uniform highp sampler2DShadow uShadow;
uniform mat4 uSun;
uniform float uShade;
float lit(vec3 world) {
  if (uShade <= 0.0) return 1.0;
  vec3 at = (uSun * vec4(world, 1.0)).xyz * 0.5 + 0.5;
  if (any(lessThan(at, vec3(0.0))) || any(greaterThan(at, vec3(1.0)))) return 1.0;
  float sum = 0.0, r = 1.4 / 2048.0;
  for (int i = 0; i < 9; i++)
    sum += texture(uShadow, vec3(at.xy + vec2(i % 3 - 1, i / 3 - 1) * r, at.z - 0.0012));
  return mix(1.0, sum / 9.0, uShade);
}
`;

const TIDE = /* glsl */ `
uniform float uTide;
uniform vec3 uSea;
vec3 under(vec3 colour, float y) {
  float deep = uTide - y;
  return deep <= 0.0 ? colour : mix(colour, uSea, 0.62 + 0.3 * (1.0 - exp(-deep * 0.35)));
}
`;

export const blockVertex = /* glsl */ `
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
uniform mat4 viewMatrix, projectionMatrix;
uniform sampler2D uLook;
${BOX}
out vec3 vWorld;
out vec3 vLocal;
flat out vec3 vSize;
flat out vec3 vNormal;
flat out vec4 vLook;
flat out vec4 vMark;
flat out int vId;
void main() {
  int id = gl_InstanceID;
  vec4 a = texel(id * 2), b = texel(id * 2 + 1);
  vSize = vec3(b.x, a.w, b.y);
  vLocal = position * vSize;
  vWorld = vec3(a.x, a.y, a.z) + vLocal;
  vNormal = normal;
  vLook = texelFetch(uLook, ivec2((id * 2) % uWide, (id * 2) / uWide), 0);
  vMark = texelFetch(uLook, ivec2((id * 2 + 1) % uWide, (id * 2 + 1) / uWide), 0);
  vId = id;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  if (vSize.x * vSize.z <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

/**
 * vLook: colour, and how present the block is (0 faded, 1 normal).
 * vMark: r selected or under the pointer, g share to fill from the ground up, b bands on or off.
 */
export const blockFragment = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2DShadow;
uniform vec3 uPage, uInk;
uniform vec3 uEye;
uniform vec2 uFade;
uniform float uStep;
uniform float uDark;
uniform sampler2D uBands;
uniform sampler2D uRamp;
${LIGHT}
${TIDE}
in vec3 vWorld;
in vec3 vLocal;
flat in vec3 vSize;
flat in vec3 vNormal;
flat in vec4 vLook;
flat in vec4 vMark;
flat in int vId;
out vec4 outColour;

float line(float d, float width) {
  float w = fwidth(d);
  return 1.0 - smoothstep(width, width + 1.0, d / max(w, 1e-6));
}

void main() {
  bool roof = vNormal.y > 0.5;
  vec3 colour = vLook.rgb;
  float height = vLocal.y / max(vSize.y, 1e-4);

  // What a side shows: when its lines were last changed, or one person's share of them.
  if (!roof && vMark.b > 0.0) {
    if (vMark.b > 0.75) {
      float year = texelFetch(uBands, ivec2(int(clamp(height, 0.0, 0.999) * 48.0), vId), 0).r;
      colour = texture(uRamp, vec2(year, 0.5)).rgb;
    } else if (height < vMark.g) {
      float stripe = fract((vLocal.x + vLocal.z + vLocal.y) * 1.1);
      colour = mix(uInk, vLook.rgb, 0.25 + 0.3 * step(0.5, stripe));
    } else {
      colour = mix(colour, uPage, 0.45);
    }
  }

  float face = roof ? 1.0 : vNormal.x < -0.5 ? 0.80 : vNormal.x > 0.5 ? 0.52 : vNormal.z < -0.5 ? 0.86 : 0.66;
  float shade = lit(vWorld + vNormal * 0.05);
  if (roof) face *= mix(0.60, 1.0, shade);
  else {
    face *= mix(0.80, 1.0, shade);
    face *= mix(0.72, 1.0, smoothstep(0.0, min(5.0, vSize.y), vLocal.y));  // darker where it meets the ground
    // Contours: one line for each step of height, on the sides only.
    float d = abs(fract(vWorld.y / uStep + 0.5) - 0.5) * uStep;
    face *= 1.0 - 0.16 * line(d, 0.4) * smoothstep(3.0, 9.0, uStep / max(fwidth(vWorld.y), 1e-5));
  }
  if (uDark < 0.5) face = mix(face, 1.0, 0.28);
  colour *= face;

  // A thin bright edge around the roof, where there is room for one.
  vec2 half_ = vSize.xz * 0.5 - abs(vLocal.xz);
  if (roof) {
    float edge = max(line(half_.x, 0.5), line(half_.y, 0.5));
    float room = smoothstep(5.0, 14.0, min(vSize.x / fwidth(vLocal.x + vLocal.z), vSize.z / fwidth(vLocal.x + vLocal.z)));
    colour = mix(colour, mix(vec3(1.0), colour, 0.72), edge * room);
  }
  colour = mix(uPage, colour, 0.16 + 0.84 * vLook.a);
  // In a cloud, what is further away is paler.
  colour = mix(colour, uPage, 0.72 * smoothstep(uFade.x, uFade.y, distance(uEye, vWorld)));
  if (vMark.r > 0.0) {
    float edge = roof ? max(line(half_.x, 1.8), line(half_.y, 1.8))
      : max(line(abs(vNormal.x) > 0.5 ? half_.y : half_.x, 1.2), line(vSize.y - vLocal.y, 1.2));
    colour = mix(colour, uInk, edge * vMark.r);
  }
  outColour = vec4(under(colour, vWorld.y), 1.0);
}
`;

export const depthVertex = /* glsl */ `
precision highp float;
precision highp int;
in vec3 position;
uniform mat4 uSun;
${BOX}
void main() {
  vec4 a = texel(gl_InstanceID * 2), b = texel(gl_InstanceID * 2 + 1);
  gl_Position = uSun * vec4(a.xyz + position * vec3(b.x, a.w, b.y), 1.0);
  if (b.x * b.y <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;
export const depthFragment = /* glsl */ `
precision highp float;
out vec4 outColour;
void main() { outColour = vec4(1.0); }
`;

/** Functions, as tiles on the roof of their file. They appear when the roof is large enough. */
export const tileVertex = /* glsl */ `
precision highp float;
precision highp int;
in vec3 position;
in float aFile;
in vec4 aRect;
in float aState;
uniform mat4 viewMatrix, projectionMatrix;
uniform sampler2D uLook;
uniform vec2 uView;
uniform float uTiles, uRatio;
${BOX}
out vec2 vLocal;
out vec3 vWorld;
flat out vec2 vSize;
flat out vec4 vLook;
flat out float vState;
flat out float vShow;
void main() {
  int id = int(aFile);
  vec4 a = texel(id * 2), b = texel(id * 2 + 1);
  vLook = texelFetch(uLook, ivec2((id * 2) % uWide, (id * 2) / uWide), 0);
  vState = aState;
  vec2 roof = b.xy, mid = a.xz;
  vec4 centre = projectionMatrix * viewMatrix * vec4(a.x, a.y + a.w, a.z, 1.0);
  float perUnit = projectionMatrix[1][1] * uView.y * 0.5 / centre.w;
  vec2 size = aRect.zw * roof;
  float least = min(size.x, size.y) * perUnit;
  vShow = uTiles * smoothstep(60.0, 120.0, min(roof.x, roof.y) * perUnit * 1.4) * smoothstep(2.5, 6.0, least);
  if (vState > 0.5 && vState < 1.5 && least < 26.0 * uRatio) vState = 0.0;  // no room for its dot
  if (aState > 1.5) vShow = max(vShow, uTiles);
  vSize = size;
  vLocal = (position.xz) * size;
  float lift = aState > 0.5 ? 0.09 : 0.05;
  vWorld = vec3(mid.x + (aRect.x - 0.5) * roof.x + (position.x + 0.5) * size.x, a.y + a.w + lift,
                mid.y + (aRect.y - 0.5) * roof.y + (position.z + 0.5) * size.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  if (vShow <= 0.01 || roof.x <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

/** aState: 0 plain, 1 a way in, 2 reached, 3 selected. */
export const tileFragment = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2DShadow;
uniform vec3 uPage, uInk, uWater;
uniform float uDark, uRatio;
${LIGHT}
${TIDE}
in vec2 vLocal;
in vec3 vWorld;
flat in vec2 vSize;
flat in vec4 vLook;
flat in float vState;
flat in float vShow;
out vec4 outColour;
void main() {
  vec2 d = vSize * 0.5 - abs(vLocal);
  vec2 px = d / max(fwidth(vLocal), vec2(1e-6));
  float inside = smoothstep(0.4, 1.4, min(px.x, px.y));
  vec3 colour = mix(vLook.rgb, uDark > 0.5 ? vec3(0.0) : vec3(1.0), uDark > 0.5 ? 0.20 : 0.34);
  if (vState > 2.5) colour = uInk;
  else if (vState > 1.5) colour = mix(uWater, colour, 0.25);
  colour *= mix(0.62, 1.0, lit(vWorld));
  if (vState > 0.5 && vState < 1.5) {  // a way in: a dot
    float dot_ = 1.0 - smoothstep(2.6, 3.6, length(vLocal / max(fwidth(vLocal), vec2(1e-6))) / uRatio);
    colour = mix(colour, uInk, dot_);
  }
  colour = mix(uPage, colour, 0.16 + 0.84 * max(vLook.a, step(1.5, vState)));
  outColour = vec4(under(colour, vWorld.y), inside * vShow);
}
`;

/**
 * Calls, as ribbons from roof to roof. aVia names the plates that a ribbon leans towards on its
 * way, so that calls between the same two places run together.
 */
export const flowVertex = /* glsl */ `
precision highp float;
precision highp int;
in vec2 position;           // along 0..1, across -1..1
in vec4 aFrom;              // block, u, v, width in pixels
in vec4 aTo;                // block, u, v, start time
in vec4 aVia;
in vec4 aColour;            // colour, opacity
in float aStyle;            // 0 call, 1 climbs, 2 changes together
uniform mat4 viewMatrix, projectionMatrix;
uniform vec2 uView;
uniform float uLean, uLift, uClock, uRatio;
${BOX}
out float vAlong;
out float vAcross;
out float vWide;
out float vLength;
out float vGrown;
out vec4 vColour;
flat out float vStyle;

vec3 roof(vec3 end) {
  int id = int(end.x);
  vec4 a = texel(id * 2), b = texel(id * 2 + 1);
  return vec3(a.x + (end.y - 0.5) * b.x, a.y + a.w + 0.12, a.z + (end.z - 0.5) * b.y);
}
vec2 middle(float plate, vec2 straight) {
  if (plate < 0.0) return straight;
  return mix(straight, texel(int(plate) * 2).xz, uLean);
}
vec3 a_, b_;
vec2 p_[10];
float far_;
vec3 at(float t) {
  // A cubic B-spline through the plates, for the ground plan ...
  float s = clamp(t, 0.0, 0.99999) * 7.0;
  int i = int(s);
  float u = s - float(i), v = 1.0 - u;
  vec2 xz = (v * v * v * p_[i] + (3.0 * u * u * u - 6.0 * u * u + 4.0) * p_[i + 1]
    + (-3.0 * u * u * u + 3.0 * u * u + 3.0 * u + 1.0) * p_[i + 2] + u * u * u * p_[i + 3]) / 6.0;
  // ... and an arc for the height.
  float y = mix(a_.y, b_.y, smoothstep(0.0, 1.0, t)) + uLift * (1.0 + 0.13 * far_) * 4.0 * t * (1.0 - t);
  return vec3(xz.x, y, xz.y);
}
void main() {
  a_ = roof(aFrom.xyz); b_ = roof(aTo.xyz);
  far_ = distance(a_.xz, b_.xz);
  p_[0] = p_[1] = p_[2] = a_.xz;
  p_[3] = middle(aVia.x, mix(a_.xz, b_.xz, 0.2));
  p_[4] = middle(aVia.y, mix(a_.xz, b_.xz, 0.4));
  p_[5] = middle(aVia.z, mix(a_.xz, b_.xz, 0.6));
  p_[6] = middle(aVia.w, mix(a_.xz, b_.xz, 0.8));
  p_[7] = p_[8] = p_[9] = b_.xz;

  mat4 full = projectionMatrix * viewMatrix;
  float t = position.x;
  vec3 here = at(t);
  vec4 p = full * vec4(here, 1.0), q = full * vec4(at(min(t + 0.01, 1.0)), 1.0), r = full * vec4(at(max(t - 0.01, 0.0)), 1.0);
  vec2 dir = (q.xy / q.w - r.xy / r.w) * uView;
  dir = length(dir) < 1e-5 ? vec2(1.0, 0.0) : normalize(dir);
  // Wide where the call starts, narrow where it lands.
  vWide = aFrom.w * mix(1.0, aStyle > 1.5 ? 1.0 : 0.42, t) * uRatio + 1.5;
  p.xy += vec2(-dir.y, dir.x) * position.y * vWide / uView * p.w;
  gl_Position = p;
  vAlong = t; vAcross = position.y;
  vLength = far_ + abs(a_.y - b_.y);
  vGrown = (uClock - aTo.w) * 1.7;
  vColour = aColour; vStyle = aStyle;
}
`;

export const flowFragment = /* glsl */ `
precision highp float;
uniform float uTime, uMove, uRatio;
uniform vec3 uShine;
in float vAlong;
in float vAcross;
in float vWide;
in float vLength;
in float vGrown;
in vec4 vColour;
flat in float vStyle;
out vec4 outColour;
void main() {
  if (vAlong > vGrown) discard;
  float edge = smoothstep(0.0, 1.5 / vWide * 2.0, 1.0 - abs(vAcross));
  float alpha = vColour.a * edge;
  vec3 colour = vColour.rgb;
  float s = vAlong * vLength;
  if (vStyle > 1.5) alpha *= step(0.45, fract(s * 0.42));
  else if (vStyle > 0.5) {
    // A call that climbs: chevrons, pointing the way it goes.
    float c = fract((s - abs(vAcross) * -0.5) * 0.5 - uTime * 0.7);
    alpha *= mix(0.25, 1.0, smoothstep(0.42, 0.5, c));
  } else {
    float wave = fract(s * 0.045 - uTime * 0.42) - 0.5;
    float crest = exp(-wave * wave * 60.0) * uMove;
    colour = mix(colour, uShine, crest * 0.7);
    alpha = min(1.0, alpha * (1.0 + crest * 0.4));
  }
  outColour = vec4(colour, alpha);
}
`;

export const seaVertex = /* glsl */ `
precision highp float;
in vec3 position;
uniform mat4 viewMatrix, projectionMatrix;
uniform float uTide;
uniform vec4 uShore;
out vec2 vAt;
void main() {
  vAt = position.xz;
  vec3 world = vec3(mix(uShore.x, uShore.y, position.x + 0.5), uTide, mix(uShore.z, uShore.w, position.z + 0.5));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;
export const seaFragment = /* glsl */ `
precision highp float;
uniform vec3 uWater;
uniform float uOpacity;
in vec2 vAt;
out vec4 outColour;
void main() {
  vec2 d = (0.5 - abs(vAt)) / fwidth(vAt);
  float edge = 1.0 - smoothstep(0.8, 2.0, min(d.x, d.y));
  outColour = vec4(uWater, uOpacity * (0.16 + 0.7 * edge));
}
`;
