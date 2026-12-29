import * as THREE from 'three';
import { GROUP_COUNT } from '../castle/rooms.js';
import { SITE_ID } from '../site.js';
import { ABERWEN_GLSL } from '../castle/shader.js';
import { AGUZADERAS_GLSL } from '../aguzaderas/shader.js';
import { mulberry32 } from './paper.js';

// the parts of the shader that know the plan of the castle on show
const SITE_GLSL = SITE_ID === 'aguzaderas' ? AGUZADERAS_GLSL : ABERWEN_GLSL;

// One shader drives every surface in the scene. It writes three targets:
//  0: watercolour-lit colour
//  1: view-space normal (xyz) + fade amount (a)  -> ink edge detection
//  2: label id (rg), surface kind (b)            -> hover/click picking
// Geometry attributes: position, normal, acol (rgb), info (kind, label, group).

export const MAX_FIRES = 32;
// A fire's light is windowed to nothing at this distance (see the light loop), so lights farther than this from
// everything in view are left out of the frame's table.
export const LIGHT_REACH = 21.7;
const NOISE_SIZE = 64;
// Parts a merged figure can have: the size of the uParts uniform array (see rig() in people/parts.js).
export const RIG_PARTS = 16;

/**
 * Smooth noise comes from a small repeating 3D texture of random values: one
 * filtered lookup where hashing the eight corners of a cell took eight hashes
 * (and the washes use four octaves of it, twice, on every pixel).
 */
function makeNoiseTexture(n = NOISE_SIZE) {
  const data = new Uint8Array(n * n * n);
  const rnd = mulberry32(1410);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(rnd() * 256);
  const tex = new THREE.Data3DTexture(data, n, n, n);
  tex.format = THREE.RedFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

export const shared = {
  // fade per group, four groups to a vec4 (set them with setFades)
  uFade: { value: Array.from({ length: GROUP_COUNT / 4 }, () => new THREE.Vector4()) },
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.45, 0.8, 0.42).normalize() },
  uFirePos: { value: Array.from({ length: MAX_FIRES }, () => new THREE.Vector4(0, -999, 0, 0)) },
  uFireCol: { value: Array.from({ length: MAX_FIRES }, () => new THREE.Vector4(1, 0.6, 0.2, 1)) },
  uPaper: { value: new THREE.Color(0xf3ead6) },
  uCamPos: { value: new THREE.Vector3() },
  // spatial focus: everything outside this box fades back towards the paper
  uFocusMin: { value: new THREE.Vector3(-1e4, -1e4, -1e4) },
  uFocusMax: { value: new THREE.Vector3(1e4, 1e4, 1e4) },
  uFocusAmt: { value: 0 },
  // 1 = bright day, 0 = dusk. The default is a grey late-autumn morning.
  uDay: { value: 0.25 },
  uGlowAmt: { value: 0.8 },
  // view depths, in metres: everything nearer than x is dissolved away, everything beyond y is kept
  uNearFade: { value: new THREE.Vector2(-2, -1) },
  tNoise: { value: makeNoiseTexture() },
  // the sun's shadow map (see shadow.js): the map, world -> map, and (one texel in uv, strength, one texel in
  // metres, depth bias). The strength is 0 until the map has been drawn.
  tShadow: { value: null },
  uShadowMat: { value: new THREE.Matrix4() },
  uShadowInfo: { value: new THREE.Vector4(1 / 2048, 0, 0.05, 0.0005) },
};

// The light, fade and per-frame scene tables live in a uniform buffer shared by
// every surface (block Tables, at binding point 0, where every block starts
// out). As plain uniforms three.js checked and re-uploaded them at every change
// of material, and there is one material per figure; this way they go up once a
// frame, in one call, before the scene pass begins (uploadTables, called by the
// pipeline). three.js's own uniform groups write element by element and would
// claim binding point 0 for themselves. Every element is a vec4 or mat4, so the
// std140 layout is simply the fields one after another.
const TABLES = [
  'uFirePos', 'uFireCol', 'uFade', 'uTime', 'uDay', 'uFocusAmt',
  'uFocusMin', 'uFocusMax', 'uCamPos', 'uSunDir', 'uPaper',
  'uNearFade', 'uShadowInfo', 'uShadowMat', 'uGlowAmt',
];
const FADE_AT = MAX_FIRES * 2 * 4;
const INFO_AT = FADE_AT + GROUP_COUNT;
const FRAME_AT = INFO_AT + 4;
const SHADOW_MAT_AT = FRAME_AT + 7 * 4;
const tableData = new Float32Array(SHADOW_MAT_AT + 16);
let tableBuf = null;
let tableGl = null;
const _sphere = new THREE.Sphere(new THREE.Vector3(), LIGHT_REACH);

/**
 * Send the frame's tables to the GPU. Only the lights that are burning and can
 * reach something in view go up, packed to the front of the table, so indoors
 * the shader's light loop is a handful of turns rather than thirty-two.
 * Returns the number of lights sent.
 */
export function uploadTables(gl, frustum = null) {
  let n = 0;
  for (let i = 0; i < MAX_FIRES; i++) {
    const p = shared.uFirePos.value[i];
    if (!(p.w > 0)) continue;
    if (frustum) {
      _sphere.center.set(p.x, p.y, p.z);
      if (!frustum.intersectsSphere(_sphere)) continue;
    }
    p.toArray(tableData, n * 4);
    shared.uFireCol.value[i].toArray(tableData, (MAX_FIRES + n) * 4);
    n++;
  }
  let o = FADE_AT;
  for (const v of shared.uFade.value) {
    v.toArray(tableData, o);
    o += 4;
  }
  tableData[INFO_AT] = n;
  tableData[INFO_AT + 1] = shared.uTime.value;
  tableData[INFO_AT + 2] = shared.uDay.value;
  tableData[INFO_AT + 3] = shared.uFocusAmt.value;
  shared.uFocusMin.value.toArray(tableData, FRAME_AT);
  shared.uFocusMax.value.toArray(tableData, FRAME_AT + 4);
  shared.uCamPos.value.toArray(tableData, FRAME_AT + 8);
  shared.uSunDir.value.toArray(tableData, FRAME_AT + 12);
  const pp = shared.uPaper.value;
  tableData[FRAME_AT + 16] = pp.r;
  tableData[FRAME_AT + 17] = pp.g;
  tableData[FRAME_AT + 18] = pp.b;
  const nf = shared.uNearFade.value;
  tableData[FRAME_AT + 20] = nf.x;
  tableData[FRAME_AT + 21] = nf.y;
  shared.uShadowInfo.value.toArray(tableData, FRAME_AT + 24);
  tableData.set(shared.uShadowMat.value.elements, SHADOW_MAT_AT);
  // a new context (after one was lost) needs a new buffer
  if (!tableBuf || tableGl !== gl) {
    tableGl = gl;
    tableBuf = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, tableBuf);
    gl.bufferData(gl.UNIFORM_BUFFER, tableData.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, tableBuf);
  }
  gl.bindBuffer(gl.UNIFORM_BUFFER, tableBuf);
  gl.bufferSubData(gl.UNIFORM_BUFFER, 0, tableData);
  gl.bindBuffer(gl.UNIFORM_BUFFER, null);
  return n;
}

/** Forget the tables' buffer: the drawing context was lost, and the buffer with it. */
export function resetTables() {
  tableBuf = null;
}

const TABLES_GLSL = /* glsl */ `
layout(std140) uniform Tables {
  vec4 uFirePos[${MAX_FIRES}];
  vec4 uFireCol[${MAX_FIRES}];
  vec4 uFade[${GROUP_COUNT / 4}];
  vec4 uTableInfo; // x: light count, y: time, z: day, w: focusAmt
  vec4 uFocusMin4;
  vec4 uFocusMax4;
  vec4 uCamPos4;
  vec4 uSunDir4;
  vec4 uPaper4;
  vec4 uNearFade4;
  vec4 uShadowInfo;
  mat4 uShadowMat;
};
#define uTime uTableInfo.y
#define uDay uTableInfo.z
#define uFocusAmt uTableInfo.w
#define uFocusMin uFocusMin4.xyz
#define uFocusMax uFocusMax4.xyz
#define uCamPos uCamPos4.xyz
#define uSunDir uSunDir4.xyz
#define uPaper uPaper4.rgb
#define uNearFade uNearFade4.xy
`;

const NEAR_GLSL = /* glsl */ `
in float vViewZ;
// What is close to the camera is dissolved in a screen-door of fine noise, so a wall in the way of a close view
// thins out to show the room behind it. (Not blended: the colour, normal, label and depth targets cannot be.)
// The depth pre-pass makes the same choice, pixel for pixel.
bool nearGone() {
  float keep = smoothstep(uNearFade.x, uNearFade.y, vViewZ);
  return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= keep;
}
`;

/** Set the fade of every group from an array of GROUP_COUNT numbers. */
export function setFades(f) {
  for (let i = 0; i < GROUP_COUNT; i++) shared.uFade.value[i >> 2].setComponent(i & 3, f[i]);
}

// the per-material uniforms: the shared ones less the tables
// (uRig and uBanner are stated by every material: uniforms belong to the program, which all of them share, and
// one left unsaid would keep whatever the last figure or banner drawn had set)
function surfaceUniforms(own) {
  const u = { ...shared, uRig: { value: 0 }, uBanner: { value: 0 }, ...own };
  for (const k of TABLES) delete u[k];
  return u;
}

const vertex = /* glsl */ `
#define RIG_PARTS ${RIG_PARTS}
// the depth pre-pass must land on exactly the same depths as the full pass
invariant gl_Position;
in vec3 acol;
in vec3 info;
${TABLES_GLSL}
uniform float uGroupOverride;
uniform float uLabelOverride;
uniform vec3 uTint;
uniform float uTintAmt;
// One program draws everything, so the long fragment shader is compiled once (on Windows each program takes
// Direct3D a second or two, the first time the page is opened). What differs is switched by two uniforms:
// uRig is 1 for a merged figure, each of whose vertices follows the joint of its body part;
in float part;
uniform float uRig;
uniform mat4 uParts[RIG_PARTS];
// uBanner is 1 for cloth streaming in the wind, rippled here rather than rebuilt on the CPU:
// position.xy holds the point's place (u along, v down) on the cloth, position.z which face of it (+1 or -1)
uniform float uBanner;
uniform vec3 uBannerTop;  // x, y, z where the cloth meets the pole
uniform vec4 uBannerSize; // length, depth, phase, 1 for a tapering pennon
uniform vec2 uBannerWind; // wind direction (x, z)
uniform vec2 uBannerStep; // one grid cell in u and v
uniform float uGust;
vec3 bannerAt(vec2 q) {
  float u = q.x;
  float v = q.y;
  float vv = uBannerSize.w > 0.5 ? 0.5 + (v - 0.5) * (1.0 - u * 0.95) : v;
  float wave = sin(u * 9.5 - uTime * 5.2 * uGust + uBannerSize.z + v * 0.6) * (0.04 + 0.22 * u) * uGust;
  wave += sin(u * 17.0 - uTime * 8.4 + uBannerSize.z * 1.7 + v * 2.0) * 0.035 * u * uGust;
  wave += sin(u * 27.0 - uTime * 11.5 - v * 2.6) * 0.014 * u * u;
  float along = u * uBannerSize.x * (0.96 + 0.04 * uGust);
  float billow = sin(u * 6.0 - uTime * 3.8 * uGust + uBannerSize.z) * 0.05 * u * uGust;
  float droop = (1.0 - uGust) * u * u * 0.55 - billow;
  vec2 xz = uBannerTop.xz + uBannerWind * along + vec2(-uBannerWind.y, uBannerWind.x) * wave;
  return vec3(xz.x, uBannerTop.y - vv * uBannerSize.y - droop, xz.y);
}

out vec3 vWorld;
out vec3 vNormal;
// Where the surface patterns are drawn from. For the castle itself this is the world position; for anything that
// moves (people, beasts, the parts of a mechanism, a banner) it is the point's own place on its body, so that
// fur, weave and grain travel with it and do not swim across it as it walks.
out vec3 vPat;
out vec3 vPatN;
out vec3 vCol;
flat out vec3 vInfo;
out float vFade;
out float vHide;
out float vViewZ;

void main() {
  mat4 m = modelMatrix;
#ifdef USE_INSTANCING
  m = m * instanceMatrix;
#endif
  vec3 pat = position;
  if (uRig > 0.5) {
    m = m * uParts[int(part + 0.5)];
    pat += part * 1.37; // a different stretch of the wash on each limb
  }
  vec3 pos = position;
  vec3 nrm = normal;
  vec3 patN = normal;
  if (uBanner > 0.5) {
    pos = bannerAt(position.xy);
    vec2 su = vec2(uBannerStep.x, 0.0);
    vec2 sv = vec2(0.0, uBannerStep.y);
    nrm = position.z * normalize(cross(bannerAt(position.xy + su) - bannerAt(position.xy - su), bannerAt(position.xy + sv) - bannerAt(position.xy - sv)));
    pat = vec3(position.x * uBannerSize.x, -position.y * uBannerSize.y, 0.0);
    patN = vec3(0.0, 0.0, 1.0);
  }
  vec4 wp = m * vec4(pos, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(m) * nrm);
  bool own = uLabelOverride >= 0.0; // a figure or a moving part, with a label of its own
  vPat = own ? pat + fract(uLabelOverride * 0.37) * 9.0 : wp.xyz;
  vPatN = own ? patN : vNormal;
  vCol = mix(acol, uTint, uTintAmt);
#ifdef USE_INSTANCING_COLOR
  vCol *= instanceColor;
#endif
  float grp = uGroupOverride >= 0.0 ? uGroupOverride : info.z;
  float lb = own ? uLabelOverride : info.y;
  vInfo = vec3(info.x, lb, grp);
  vec3 outside = max(uFocusMin - wp.xyz, wp.xyz - uFocusMax);
  float od = length(max(outside, 0.0));
  int g = int(grp + 0.5);
  float gf = uFade[g >> 2][g & 3];
  vHide = gf;
  vFade = max(gf, uFocusAmt * smoothstep(0.0, 1.2, od));
  vec4 mv = viewMatrix * wp;
  // Depth ties. Solids of the plan touch and overlap, leaving faces in one plane; left alone they flicker as
  // the camera moves. So each surface is drawn a hair nearer the camera, by an amount fixed by its label and kind, and
  // two coplanar faces always resolve the same way. Cut faces (and cut masonry over the earth it is bedded in) are
  // pulled further so they win over everything. The pull grows with distance, as 24-bit depth steps are centimetres
  // wide far off. Figures keep their own labels and layers, so they are left out.
  float kd = info.x;
  float h = fract(lb * 0.618 + kd * 0.382);
  float pull = 0.0;
  if (kd == 2.0 || kd == 13.0 || kd == 14.0 || kd == 17.0) pull = max(0.02 / max(length(mv.xyz), 0.1), 0.0005) * (kd == 2.0 ? 2.0 : 1.0) * (1.0 + 0.3 * h);
  else if (!own) pull = 0.00008 * h; // under 1 cm out to 100 m: less than the straw and rugs laid on floors
  mv.xyz *= 1.0 - pull;
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const fragment = /* glsl */ `
precision highp float;
precision highp sampler3D;
precision highp sampler2DShadow;
#define MAX_FIRES ${MAX_FIRES}
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
layout(location = 2) out vec4 oLabel;

${TABLES_GLSL}
uniform float uEmissive;
uniform float uOpacity;
uniform sampler3D tNoise;
uniform sampler2DShadow tShadow;

in vec3 vWorld;
in vec3 vNormal;
in vec3 vPat;
in vec3 vPatN;
in vec3 vCol;
flat in vec3 vInfo;
in float vFade;
in float vHide;
${NEAR_GLSL}

// ---- noise -----------------------------------------------------------------
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
// Smooth value noise: random values on a unit lattice, read from the noise texture. Bending the lookup towards
// the texel centres (the smoothstep) leaves the texture's own filtering to round the blend off.
// textureLod, here and everywhere: an explicit level asks for no screen-space derivative (see the footprints below).
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(tNoise, (i + f + 0.5) * ${(1 / NOISE_SIZE).toFixed(8)}, 0.0).r;
}
float fbm(vec3 p) {
  float s = 0.5 * vnoise(p);
  s += 0.25 * vnoise(p * 2.03 + vec3(17.1, 31.7, 9.3));
  s += 0.125 * vnoise(p * 4.12 + vec3(5.3, 71.9, 43.1));
  s += 0.0625 * vnoise(p * 8.37 + vec3(61.7, 13.3, 27.9));
  return s;
}
// Three-octave fbm for fine washes and weathering: saves a 3D texture fetch per call with negligible visual difference.
float fbm3(vec3 p) {
  float s = 0.5714 * vnoise(p);
  s += 0.2857 * vnoise(p * 2.03 + vec3(17.1, 31.7, 9.3));
  s += 0.1429 * vnoise(p * 4.12 + vec3(5.3, 71.9, 43.1));
  return s;
}

// ---- footprints ------------------------------------------------------------
// How fast things change across one pixel: needed to draw a line a pixel wide and to fade a pattern out before
// its cells shrink below a few pixels. Every screen-space derivative is taken once, at the top of main(), outside
// all branches, and the patterns work out their own footprints from those by the chain rule. Direct3D (every
// Windows browser) cannot take a derivative inside a branch: given one, its compiler runs every branch of the
// shader for every pixel, and on a shader this size it ran out of memory instead and drew nothing at all.
vec2 gUx, gUy;   // d(uv) across one pixel in x and in y
vec3 gWx, gWy;   // d(pattern position)
vec2 gB, gB2;    // d(blot), d(blot2): the two wash noises, which bend some of the lines
float gFu, gFv;  // footprints of uv.x and uv.y (what fwidth would give)
vec3 gFw;        // and of the pattern position

float fwU(vec2 a) { return abs(dot(a, gUx)) + abs(dot(a, gUy)); }
float fwW(vec3 a) { return abs(dot(a, gWx)) + abs(dot(a, gWy)); }
// footprint of dot(a, uv) + s * blot2, and of dot(a, position) + s * blot2
float fwUB(vec2 a, float s) { return abs(dot(a, gUx) + s * gB2.x) + abs(dot(a, gUy) + s * gB2.y); }
float fwWB(vec3 a, float s) { return abs(dot(a, gWx) + s * gB2.x) + abs(dot(a, gWy) + s * gB2.y); }

// Thin ink line where coordinate c (footprint fw) crosses a multiple of 1.0, about a pixel wide.
float line(float c, float fw, float w) {
  float d = abs(fract(c + 0.5) - 0.5);
  fw = max(fw, 1e-4);
  return 1.0 - smoothstep(w * fw, (w + 1.0) * fw, d);
}
// fade a pattern out when its cells (footprint fw per pixel) get smaller than a few pixels
float lodF(float fw, float px) {
  return 1.0 - smoothstep(0.12, 0.35, fw * px);
}

// 2D coordinates on a face: u along the face horizontally, v up (or z on floors).
vec2 faceUV(vec3 p, vec3 n) {
  vec3 an = abs(n);
  if (an.y > 0.75) return p.xz;
  vec2 t = normalize(vec2(-n.z, n.x));
  return vec2(dot(p.xz, t), p.y);
}

// Masonry: courses with staggered joints, each perpend set a little off its mark.
// Returns (joint line, stone-id hash, height within the course 0..1, 1 while the courses are wide enough to see).
vec4 masonry(vec2 uv, float courseH, float stoneL) {
  float v = uv.y / courseH;
  float row = floor(v);
  float u = uv.x / stoneL + hash12(vec2(row, 7.1)) * 3.7;
  float i = floor(u);
  float f = u - i;
  float j0 = 0.35 * hash12(vec2(row, i));       // where this stone's left joint falls
  float j1 = 0.35 * hash12(vec2(row, i + 1.0)); // and the next stone's
  float cell = f < j0 ? i - 1.0 : i;
  float dU = min(abs(f - j0), 1.0 + j1 - f);
  float dV = abs(fract(v + 0.5) - 0.5);
  float fu = max(gFu / stoneL, 1e-4);
  float fv = max(gFv / courseH, 1e-4);
  float lineH = 1.0 - smoothstep(0.6 * fv, 1.6 * fv, dV);
  float lineV = 1.0 - smoothstep(0.6 * fu, 1.6 * fu, dU);
  float see = lodF(fv, 1.0);
  return vec4(max(lineH, lineV) * see, hash12(vec2(row, cell)), v - row, see);
}

// Irregular rubble: returns (edge distance F2-F1, cell id)
vec2 rubble(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float F1 = 8.0, F2 = 8.0, id = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = vec2(hash12(n + g), hash12(n + g + 17.3)) * 0.78 + 0.11;
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < F1) { F2 = F1; F1 = d; id = hash12(n + g + 3.1); }
    else if (d < F2) { F2 = d; }
  }
  return vec2(sqrt(F2) - sqrt(F1), id);
}

${SITE_GLSL}
// Lichen: small round rosettes scattered on a face.
float lichen(vec2 uv, float scale, float density) {
  vec2 q = uv * scale;
  vec2 c = floor(q);
  vec2 o = vec2(hash12(c + 3.7), hash12(c + 9.1)) * 0.6 + 0.2;
  float r = 0.12 + 0.28 * hash12(c + 1.3);
  float d = length(fract(q) - o);
  float on = step(1.0 - density, hash12(c + 5.5));
  return on * (1.0 - smoothstep(r * 0.6, r, d)) * lodF(gFu * scale, 1.0);
}

// The sun's cast shadow at a point: 1 in the light, 0 in shadow. Five rotated filtered taps around the sample,
// nudged by the wash noise so the shadow edge is free of banding and softly ragged like a watercolour wash.
float sunlit(vec3 p, vec3 N, float ndl, vec2 jit) {
  if (uShadowInfo.y <= 0.0) return 1.0;
  // start a little off the surface, more where the light only grazes it to eliminate acne on sloped roofs/masonry
  float slope = 1.0 - clamp(ndl, 0.0, 1.0);
  vec3 q = (uShadowMat * vec4(p + N * uShadowInfo.z * (1.7 + 2.6 * slope), 1.0)).xyz;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 || q.z > 1.0) return 1.0;
  q.z -= uShadowInfo.w * (1.0 + 1.4 * slope);
  q.xy += (jit - 0.5) * uShadowInfo.x * 2.4;
  float ang = (jit.x * 6.2831853 + jit.y * 3.1415926);
  float ca = cos(ang), sa = sin(ang);
  mat2 rot = mat2(ca, -sa, sa, ca);
  float r = uShadowInfo.x * 1.25;
  vec2 o1 = rot * vec2(-0.92, -0.38) * r;
  vec2 o2 = rot * vec2(0.38, -0.92) * r;
  vec2 o3 = rot * vec2(0.92, 0.38) * r;
  vec2 o4 = rot * vec2(-0.38, 0.92) * r;
  float s = textureLod(tShadow, q, 0.0) * 0.24
          + (textureLod(tShadow, q + vec3(o1, 0.0), 0.0)
          +  textureLod(tShadow, q + vec3(o2, 0.0), 0.0)
          +  textureLod(tShadow, q + vec3(o3, 0.0), 0.0)
          +  textureLod(tShadow, q + vec3(o4, 0.0), 0.0)) * 0.19;
  return mix(1.0, s, uShadowInfo.y);
}

void main() {
  if (vHide > 0.97 || nearGone()) discard;
  float kind = vInfo.x;
  int k = int(kind + 0.5);
  vec3 N = normalize(vNormal);
  vec3 PN = normalize(vPatN);
  if (!gl_FrontFacing) { N = -N; PN = -PN; }
  vec3 P = vPat;
  vec3 base = vCol;
  float ink = 0.0;   // procedural ink lines (0..1)
  float sheen = 0.0; // light glancing off metal and water, left as bare paper
  // the outer sides of the terrain block are section faces too
  if (k == 5 && sectionSide(vWorld, N)) k = 14;
  bool cut = (k == 2 || k == 13 || k == 14 || k == 17);
  bool unlit = (k == 8);

  vec2 uv = faceUV(P, PN);
  // pigment variation, a soft blotchy wash, and a finer one
  float blot = fbm(P * 0.35);
  float blot2 = fbm3(P * 1.7 + 11.0);

  // every derivative the patterns need, taken here and nowhere else (see the footprints above)
  gUx = dFdx(uv);
  gUy = dFdy(uv);
  gWx = dFdx(P);
  gWy = dFdy(P);
  gB = vec2(dFdx(blot), dFdy(blot));
  gB2 = vec2(dFdx(blot2), dFdy(blot2));
  gFu = abs(gUx.x) + abs(gUy.x);
  gFv = abs(gUx.y) + abs(gUy.y);
  gFw = abs(gWx) + abs(gWy);
  float fuv = max(gFu, gFv);

  if (k == 1) { // stone: coursed rubble with dressed quoins
    vec4 m = masonry(uv, 0.42, 0.9);
    ink = m.x * 0.26;
    base *= 0.93 + 0.12 * m.y;
    // each stone stands a little proud of its bed: light along its top arris, a shadow line under it
    base *= 1.0 + m.w * (0.04 * smoothstep(0.7, 0.95, m.z) - 0.075 * (1.0 - smoothstep(0.02, 0.22, m.z)));
    // close to, the faces are pitted and pecked by the mason's axe
    float peck = step(0.88, hash12(floor(uv * 27.0) + m.y * 40.0)) * lodF(fuv * 27.0, 1.5);
    base *= 1.0 - peck * 0.08;
    // putlog holes in diagonal runs on tall walls
    vec2 pg = vec2(uv.x / 3.1 + floor(uv.y / 1.3) * 0.37, uv.y / 1.3);
    vec2 pf = fract(pg);
    float hole = step(abs(pf.x - 0.5), 0.035) * step(abs(pf.y - 0.5), 0.07) * step(2.5, vWorld.y) * step(0.6, hash12(floor(pg)));
    ink = max(ink, hole * 0.75 * lodF(gFv, 3.0));
    // stones from different beds: some warmer, some greyer
    float bed = hash12(vec2(m.y * 91.0, 4.0));
    base *= mix(vec3(1.0), bed > 0.5 ? vec3(1.06, 0.99, 0.9) : vec3(0.94, 0.97, 1.02), abs(bed - 0.5) * 1.2);
    if (abs(N.y) < 0.5) {
      // rain streaks running down from ledges and wall tops
      float st = vnoise(vec3(uv.x * 3.4, vWorld.y * 0.22, 3.0));
      float streak = smoothstep(0.62, 0.85, st) * (0.5 + 0.5 * vnoise(vec3(uv.x * 11.0, vWorld.y * 0.8, 1.0)));
      base *= 1.0 - streak * 0.09;
      // damp and grime rising from the ground, with a green tinge
      float h = vWorld.y - groundAt(vWorld);
      float damp = (1.0 - smoothstep(0.0, 1.4 + blot * 1.2, h)) * step(-0.3, h);
      base = mix(base, base * vec3(0.72, 0.78, 0.66), damp * 0.55);
      // grey-green and ochre lichen
      float li = lichen(uv, 2.6, 0.1) * smoothstep(0.4, 0.65, blot);
      base = mix(base, hash12(floor(uv * 2.6)) > 0.4 ? vec3(0.76, 0.78, 0.68) : vec3(0.8, 0.72, 0.54), li * 0.38);
    } else if (N.y > 0.5) {
      // moss and lichen on wall tops and ledges
      float moss = smoothstep(0.5, 0.7, fbm3(vWorld * 1.3 + 4.0));
      base = mix(base, vec3(0.55, 0.6, 0.36), moss * 0.45);
      base = mix(base, vec3(0.8, 0.72, 0.52), lichen(uv, 3.0, 0.14) * 0.4);
    }
  } else if (k == 2) { // cut stone: rubble core in section, with light hatching
    vec2 q = vec2(uv.x / 0.5, uv.y / 0.34);
    vec2 rb = rubble(q);
    float fw = max(gFu / 0.5, 1e-4);
    float joint = (1.0 - smoothstep(0.6 * fw, 1.6 * fw + 0.04, rb.x)) * lodF(fw, 1.2);
    float hf = fwU(vec2(3.0, -3.0));
    float hatch = line((uv.x - uv.y) * 3.0, hf, 0.4) * lodF(hf, 1.0);
    ink = max(joint * 0.5, hatch * 0.16);
    base *= 0.88 + 0.2 * rb.y;
  } else if (k == 3 || k == 13) { // timber / end grain
    float g = line((uv.x + uv.y) * 6.0 + blot2 * 3.0, fwUB(vec2(6.0), 3.0), 0.3) * lodF(fwU(vec2(6.0)), 1.0);
    ink = g * 0.12;
    // old timber: uneven colour, darker checks and weathered grey where it faces the sky
    base *= 0.9 + 0.18 * vnoise(vec3(uv * vec2(0.8, 6.0), 2.0));
    if (N.y > 0.6) base = mix(base, vec3(dot(base, vec3(0.33))) * vec3(0.98, 0.98, 1.0), 0.25);
    if (k == 13) {
      vec2 rc = fract(uv * 2.5) - 0.5;
      float rl = length(rc);
      float ring = line(rl * 7.0, fwU(rc / max(rl, 1e-3) * 17.5), 0.4) * lodF(gFu * 2.5, 2.0);
      ink = max(0.12, ring * 0.35);
    }
  } else if (k == 4) { // roof slates
    vec2 su = vec2(uv.x / 0.35, uv.y / 0.22);
    float row = floor(su.y);
    float fs = gFv / 0.22;
    float see = lodF(fs, 1.0);
    float l = max(line(su.y, fs, 0.6), line(su.x + hash12(vec2(row, 3.0)) * 0.5 + row * 0.5, gFu / 0.35, 0.5));
    ink = l * 0.3 * see;
    float slate = hash12(vec2(row, floor(su.x + row * 0.5)));
    base *= 0.88 + 0.18 * slate;
    // each course lies on the one below: its thick lower edge throws a line of shadow
    base *= 1.0 - 0.08 * smoothstep(0.62, 1.0, su.y - row) * see;
    // the odd replaced slate, paler and bluer
    base = mix(base, base * vec3(1.08, 1.1, 1.16), step(0.95, slate));
    // moss in patches, mostly towards the eaves; lichen rosettes
    float moss = smoothstep(0.52, 0.72, fbm3(vWorld * 0.9 + 2.0)) * (0.5 + 0.5 * smoothstep(0.4, 0.0, fract(vWorld.y * 0.12)));
    base = mix(base, vec3(0.5, 0.56, 0.34), moss * 0.6);
    base = mix(base, vec3(0.82, 0.78, 0.62), lichen(uv, 4.0, 0.07) * 0.35);
    // streaks running down the slope
    base *= 1.0 - smoothstep(0.6, 0.85, vnoise(vec3(uv.x * 3.0, uv.y * 0.3, 7.0))) * 0.12;
  } else if (k == 14) { // rock in section: bedding planes and sparse hatching
    float cb = cos(vWorld.x * 0.11 + 1.3) * 0.066;
    float strata = vWorld.y * 0.34 + sin(vWorld.x * 0.11 + 1.3) * 0.6 + blot * 1.0;
    float sf = abs(0.34 * gWx.y + cb * gWx.x + gB.x) + abs(0.34 * gWy.y + cb * gWy.x + gB.y);
    ink = line(strata, sf, 0.4) * 0.28 * lodF(sf, 1.0);
    float hf = fwW(vec3(1.4, 1.4, 0.0));
    ink = max(ink, line((vWorld.x + vWorld.y) * 1.4, hf, 0.3) * lodF(hf, 1.0) * 0.1);
    // vertical joints, each confined to its bed
    float band = floor(strata);
    float jk = 0.18 + 0.12 * hash12(vec2(band, 2.0));
    float jx = vWorld.x * jk + hash12(vec2(band, 5.0)) * 7.0 + 0.5 * blot2;
    float jf = fwWB(vec3(jk, 0.0, 0.0), 0.5);
    float joint = line(jx, jf, 0.4) * step(0.8, hash12(vec2(band, floor(jx + 0.5))));
    ink = max(ink, joint * 0.16 * lodF(gFw.x * jk, 1.0));
    // quartz veins and iron staining
    float vf = abs(0.175 * gWx.x - 0.275 * gWx.y + 1.7 * gB.x) + abs(0.175 * gWy.x - 0.275 * gWy.y + 1.7 * gB.y);
    float vein = line(vWorld.x * 0.175 - vWorld.y * 0.275 + blot * 1.7, vf, 0.6);
    base = mix(base, vec3(0.86, 0.84, 0.78), vein * 0.5 * lodF(gFw.x * 0.2, 1.0));
    base = mix(base, base * vec3(1.05, 0.94, 0.84), smoothstep(0.6, 0.8, fbm3(vWorld * 0.12 + 9.0)) * 0.5);
    base *= 0.9 + 0.2 * blot;
    topsoil(vWorld, N, blot2, base, ink);
  } else if (k == 17) { // earth in section: a stipple of small stones
    vec2 ec = floor(uv * 9.0);
    ink = step(0.93, hash12(ec)) * (1.0 - smoothstep(0.25, 0.45, length(fract(uv * 9.0) - 0.5))) * 0.45 * lodF(fuv * 9.0, 1.0);
    base *= 0.92 + 0.16 * blot2;
  } else if (k == 5) { // rock surface: weathered beds and fissures on steep faces
    base *= 0.85 + 0.3 * blot;
    if (abs(N.y) < 0.6) {
      float cs = cos(uv.x * 0.4) * 0.2;
      float strata = vWorld.y * 0.9 + sin(uv.x * 0.4) * 0.5 + blot * 1.5;
      float sf = abs(0.9 * gWx.y + cs * gUx.x + 1.5 * gB.x) + abs(0.9 * gWy.y + cs * gUy.x + 1.5 * gB.y);
      ink = line(strata, sf, 0.4) * 0.2 * lodF(sf, 1.0);
      float fc = uv.x * 0.6 + blot2 * 1.1;
      float fis = line(fc, fwUB(vec2(0.6, 0.0), 1.1), 0.4) * step(0.5, hash12(vec2(floor(fc + 0.5), floor(strata))));
      ink = max(ink, fis * 0.22 * lodF(gFu * 0.6, 1.0));
      base = mix(base, vec3(0.6, 0.64, 0.46), smoothstep(0.62, 0.8, fbm3(vWorld * 0.7)) * 0.45);
    }
  } else if (k == 6) { // ground: stippled turf or trodden earth
    float fg = max(gFw.x, gFw.z);
    vec2 sc = floor(vWorld.xz * 6.0);
    float stip = step(0.86, hash12(sc)) * (1.0 - smoothstep(0.12, 0.22, length(fract(vWorld.xz * 6.0) - 0.5 + (vec2(hash12(sc + 3.0), hash12(sc + 5.0)) - 0.5) * 0.4)));
    ink = stip * 0.25 * lodF(fg * 6.0, 1.0);
    base *= 0.86 + 0.24 * blot;
    bool grass = base.g > base.r * 0.95;
    if (grass) {
      // tussocks, darker rushy patches and a scatter of flowers
      float tuss = smoothstep(0.5, 0.75, fbm3(vWorld * 0.8 + 3.0));
      base = mix(base, base * vec3(0.78, 0.86, 0.7), tuss * 0.7);
      // sun-bleached where the grass is thin
      base = mix(base, base * vec3(1.07, 1.04, 0.9), smoothstep(0.56, 0.72, blot2) * 0.5);
      float tufts = line(vWorld.x * 7.0 + blot2 * 3.0, fwWB(vec3(7.0, 0.0, 0.0), 3.0), 0.3) * step(0.6, blot2) * lodF(fg * 7.0, 1.0);
      ink = max(ink, tufts * 0.18);
      vec2 fc = floor(vWorld.xz * 3.0);
      float fl = step(0.965, hash12(fc + 2.0)) * (1.0 - smoothstep(0.08, 0.16, length(fract(vWorld.xz * 3.0) - 0.5))) * lodF(fg * 3.0, 1.2);
      base = mix(base, hash12(fc) > 0.5 ? vec3(0.96, 0.94, 0.86) : vec3(0.93, 0.8, 0.32), fl * 0.8);
    } else {
      // trodden earth: damp hollows, pebbles and wheel ruts
      float wetP = smoothstep(0.58, 0.72, fbm3(vWorld * 0.45 + 6.0));
      base = mix(base, base * vec3(0.72, 0.72, 0.74), wetP * 0.6);
      vec2 pc = floor(vWorld.xz * 8.0);
      float see = lodF(fg * 8.0, 1.0);
      float peb = step(0.9, hash12(pc + 4.0)) * (1.0 - smoothstep(0.15, 0.3, length(fract(vWorld.xz * 8.0) - 0.5)));
      base = mix(base, vec3(0.62, 0.58, 0.52), peb * 0.5 * see);
      ink = max(ink, peb * 0.2 * see);
    }
  } else if (k == 9) { // floorboards
    float bf = gFv / 0.26;
    float see = lodF(bf, 1.0);
    float l = line(uv.y / 0.26, bf, 0.5);
    float row = floor(uv.y / 0.26);
    float e = line(uv.x / 2.4 + hash12(vec2(row, 1.0)), gFu / 2.4, 0.5);
    ink = max(l, e) * 0.28 * see;
    base *= 0.92 + 0.14 * hash12(vec2(row, 2.0));
    // grain, knots and a worn, paler track down the middle of the room
    ink = max(ink, line(uv.y / 0.26 * 4.0 + blot2 * 2.0, fwUB(vec2(0.0, 4.0 / 0.26), 2.0), 0.2) * 0.07 * lodF(gFv * 16.0, 1.0));
    vec2 kc = vec2(floor(uv.x / 0.7), row);
    vec2 kp = vec2(fract(uv.x / 0.7) - hash12(kc) * 0.6 - 0.2, fract(uv.y / 0.26) - 0.5) * vec2(0.7 / 0.26, 1.0);
    float knot = step(0.82, hash12(kc + 8.0)) * (1.0 - smoothstep(0.08, 0.16, length(kp)));
    ink = max(ink, knot * 0.45 * lodF(bf, 2.0));
    base *= 1.0 + 0.06 * smoothstep(0.55, 0.8, fbm3(vWorld * 0.5));
  } else if (k == 12) { // flagstones
    vec4 m = masonry(uv, 0.7, 1.0);
    ink = m.x * 0.26;
    base *= 0.9 + 0.18 * m.y;
    // hollows worn into the flags, cracks, and dirt in the joints
    base *= 1.0 + 0.07 * smoothstep(0.5, 0.75, fbm3(vWorld * 0.7 + 1.0));
    float crack = line(uv.x * 1.3 + blot2 * 2.4, fwUB(vec2(1.3, 0.0), 2.4), 0.3) * step(0.82, hash12(vec2(m.y * 37.0, 1.0)));
    ink = max(ink, crack * 0.3 * lodF(gFu * 1.3, 1.0));
    base = mix(base, base * vec3(0.8, 0.82, 0.72), m.x * 0.5);
  } else if (k == 7) { // water: slow cross-ripples, the sky caught on their crests
    base *= 0.9 + 0.14 * sin(vWorld.x * 3.0 + uTime * 1.5) * sin(vWorld.z * 2.0 - uTime);
    float rip1 = vnoise(vec3(vWorld.x * 2.4 + uTime * 0.22, uTime * 0.28, vWorld.z * 5.5 - uTime * 0.12));
    float rip2 = vnoise(vec3(vWorld.x * 4.2 - uTime * 0.16, uTime * 0.22 + 5.1, vWorld.z * 3.4 + uTime * 0.19));
    float rip = rip1 * 0.62 + rip2 * 0.38;
    sheen = smoothstep(0.62, 0.77, rip) * 0.6;
    ink = (1.0 - smoothstep(0.22, 0.3, rip)) * 0.14 * lodF(gFw.z * 5.5, 1.0);
  } else if (k == 10) { // limewash: smoke-browned towards the top, scuffed near the floor
    float h = vWorld.y - groundAt(vWorld);
    base *= 1.0 - 0.1 * smoothstep(0.45, 0.8, fbm3(vWorld * 0.6));
    base = mix(base, base * vec3(0.86, 0.8, 0.7), smoothstep(2.5, 6.0, h) * 0.4);
    if (abs(N.y) < 0.5) {
      base = mix(base, base * vec3(0.9, 0.86, 0.78), (1.0 - smoothstep(0.1, 1.1 + blot, h)) * 0.4);
      // hairline cracks in the plaster, here and there
      float cc = uv.x * 0.8 + uv.y * 0.3 + blot2 * 2.6;
      float crack = line(cc, fwUB(vec2(0.8, 0.3), 2.6), 0.2) * smoothstep(0.55, 0.62, blot) * lodF(fuv, 1.5);
      ink = crack * 0.13;
    }
  } else if (k == 11) { // cloth: soft folds; the weave shows close to
    base *= 0.93 + 0.14 * vnoise(vec3(uv.x * 4.5, uv.y * 1.1, 4.0));
    float wf = fuv * 60.0;
    float weave = max(line(uv.x * 60.0, gFu * 60.0, 0.3), line(uv.y * 60.0, gFv * 60.0, 0.3)) * lodF(wf, 1.6);
    base *= 1.0 - weave * 0.07;
  } else if (k == 16) { // metal: a dull sheen and a glint where it turns the light to the eye
    vec3 V = normalize(uCamPos - vWorld);
    float rl = max(dot(reflect(-uSunDir, N), V), 0.0);
    sheen = pow(rl, 14.0) * 0.6;
    base *= 0.9 + 0.2 * blot2;
  } else if (k == 20) { // foliage: dabs of light and dark green, a few ink ticks
    float d = vnoise(P * 4.0);
    base *= 0.78 + 0.4 * d;
    float tick = step(0.82, hash13(floor(P * 6.0))) * lodF(max(gFw.x, max(gFw.y, gFw.z)) * 6.0, 1.0);
    ink = tick * 0.3;
  } else if (k == 21) { // limewash lined out in red as false ashlar
    vec2 pu = uv + vec2(0.0, 0.02);
    float prow = floor(pu.y / 0.5);
    float pl = max(line(pu.y / 0.5, gFv / 0.5, 0.15), line(pu.x / 1.1 + hash12(vec2(prow, 7.1)) * 3.7, gFu / 1.1, 0.15)) * lodF(gFv / 0.5, 1.0);
    base = mix(base, vec3(0.7, 0.32, 0.24), pl * 0.6);
    base *= 1.0 - 0.08 * smoothstep(0.45, 0.8, fbm3(vWorld * 0.6));
  } else if (k == 22) { // wattle: hazel rods woven round stakes
    float rows = uv.y / 0.06;
    float stake = floor(uv.x / 0.3);
    float over = mod(floor(rows) + stake, 2.0);
    ink = line(rows, gFv / 0.06, 0.5) * 0.35 * lodF(gFv / 0.06, 1.0);
    ink = max(ink, line(uv.x / 0.3, gFu / 0.3, 0.8) * 0.4 * lodF(gFu / 0.3, 1.0));
    base *= 0.86 + 0.18 * over;
  } else if (k == 23) { // skep: coiled straw rope
    float coil = P.y / 0.07;
    ink = line(coil, gFw.y / 0.07, 0.6) * 0.4 * lodF(gFw.y / 0.07, 1.0);
    ink = max(ink, line(uv.x * 8.0 + floor(coil) * 0.5, gFu * 8.0, 0.3) * 0.18 * lodF(gFu * 8.0, 1.0));
  } else if (k == 24) { // log ends: packed circles of end grain with dark gaps
    vec2 q = uv / 0.15;
    q.x += 0.5 * mod(floor(q.y), 2.0);
    vec2 c = floor(q);
    float rr = 0.38 + 0.1 * hash12(c);
    vec2 rc = fract(q) - 0.5 + (vec2(hash12(c + 1.0), hash12(c + 2.0)) - 0.5) * 0.12;
    float d = length(rc);
    float inside = 1.0 - smoothstep(rr - 0.06, rr, d);
    base = mix(base * 0.35, base * vec3(1.25, 1.12, 0.92), inside);
    ink = max(line(d * 6.0, fwU(rc / max(d, 1e-3) * 40.0), 0.3) * 0.25 * inside, (1.0 - inside) * 0.15) * lodF(gFu / 0.15, 1.0);
  } else if (k == 25) { // cobbles: rounded stones set in earth
    vec2 rb = rubble(uv / 0.16);
    float fw = max(fuv / 0.16, 1e-4);
    float edge = 1.0 - smoothstep(0.6 * fw, 2.2 * fw + 0.12, rb.x);
    float see = lodF(fw, 1.0);
    base *= 0.84 + 0.26 * rb.y;
    // each cobble is domed: lighter on its crown
    base *= 1.0 + 0.07 * smoothstep(0.15, 0.5, rb.x) * see;
    base = mix(base, base * vec3(0.7, 0.68, 0.62), edge * 0.7);
    ink = edge * 0.35 * see;
  } else if (k == 26) { // rubble masonry: irregular stones bedded in pale lime mortar
    vec2 q = vec2(uv.x / 0.36, uv.y / 0.25);
    vec2 rb = rubble(q);
    float fw = max(gFu / 0.36, 1e-4);
    float see = lodF(fw, 1.2);
    float joint = (1.0 - smoothstep(0.5 * fw, 1.4 * fw + 0.07, rb.x)) * see;
    base *= 0.86 + 0.24 * rb.y;
    // field stones of several sorts, some redder, some greyer; each a little rounded in its bed
    float bed = hash12(vec2(rb.y * 91.0, 4.0));
    base *= mix(vec3(1.0), bed > 0.5 ? vec3(1.06, 0.98, 0.9) : vec3(0.95, 0.97, 1.01), abs(bed - 0.5) * 1.1);
    base *= 1.0 + 0.05 * (smoothstep(0.1, 0.45, rb.x) - 0.5) * see;
    base = mix(base, base * vec3(1.08, 1.06, 1.0), joint * 0.6);
    ink = joint * 0.2;
    // the lifts in which the wall was raised, a little under a metre each
    ink = max(ink, line(uv.y / 0.85 + 0.3, gFv / 0.85, 0.35) * 0.1 * lodF(gFv / 0.85, 1.0));
    if (abs(N.y) < 0.5) {
      float h = vWorld.y - groundAt(vWorld);
      float damp = (1.0 - smoothstep(0.0, 1.0 + blot, h)) * step(-0.3, h);
      base = mix(base, base * vec3(0.78, 0.8, 0.7), damp * 0.45);
      float st = vnoise(vec3(uv.x * 3.4, vWorld.y * 0.22, 5.0));
      base *= 1.0 - smoothstep(0.62, 0.85, st) * 0.08;
      // patches of the old lime render still clinging on, and ochre lichen
      float render = smoothstep(0.6, 0.68, blot) * smoothstep(0.42, 0.6, blot2);
      base = mix(base, vec3(0.86, 0.82, 0.7), render * 0.32);
      base = mix(base, vec3(0.82, 0.72, 0.5), lichen(uv, 2.4, 0.08) * 0.32);
    } else if (N.y > 0.5) {
      // wall tops: weathered grey, with a little dry growth in the joints
      base = mix(base, vec3(0.66, 0.65, 0.5), smoothstep(0.52, 0.72, blot2) * 0.3);
    }
  } else if (k == 18) { // straw
    ink = line(uv.x * 9.0 + blot2 * 4.0, fwUB(vec2(9.0, 0.0), 4.0), 0.3) * 0.25 * lodF(gFu * 9.0, 1.0);
    base *= 0.92 + 0.16 * blot2;
  } else if (k == 19) { // fur: short strokes
    ink = line(uv.x * 14.0 + blot2 * 6.0, fwUB(vec2(14.0, 0.0), 6.0), 0.25) * 0.18 * lodF(gFu * 14.0, 1.0);
  }

  soot(k, vWorld, N, base);

  // ---- watercolour light --------------------------------------------------
  vec3 toCam = uCamPos - vWorld;
  float camD = length(toCam);
  float inside = roofed(vWorld);
  vec3 col;
  if (unlit || cut) {
    // Architectural section poche: crisp, parchment-lifted cutaway faces stay clearly separated from dark rooms
    vec3 cutTone = mix(vec3(0.76, 0.74, 0.72), vec3(1.02, 1.0, 0.96), uDay);
    col = cut ? base * cutTone : base;
  } else {
    // two washes: a light one everywhere, a cool shadow wash with ragged edges
    float ndl = dot(N, uSunDir) + (blot - 0.5) * 0.24;
    // faces turned completely away from the sun cannot receive direct sunlight, so skip the shadow-map taps
    float sun = (ndl > -0.05 || sheen > 0.0) ? sunlit(vWorld, N, ndl, vec2(blot2, blot)) : 0.0;
    float lit = (smoothstep(-0.06, 0.22, ndl) * 0.64 + smoothstep(0.42, 0.7, ndl) * 0.18) * sun;
    float sky = 0.5 + 0.5 * N.y;
    // cool indigo/slate shadow at dusk -> crisp cerulean-cool shadow by day; warm golden dusk sun -> bright warm daylight
    // cool sky fill from above, subtle warm stone/earth bounce from below
    vec3 hemi = mix(vec3(1.06, 0.98, 0.87), vec3(0.89, 0.95, 1.08), sky);
    vec3 shadowTint = mix(vec3(0.32, 0.38, 0.56), vec3(0.64, 0.68, 0.84), uDay) * hemi;
    vec3 sunCol = mix(vec3(1.06, 0.76, 0.52), vec3(1.06, 1.01, 0.93), uDay);
    vec3 shade = mix(shadowTint, sunCol, lit * mix(0.62, 1.0, uDay)) + vec3(0.04, 0.05, 0.07) * sky;
    float daylight = mix(0.30, 1.0, uDay);
    // roofed interiors dim cleanly against sunlit exteriors, with a subtle warm parchment floor so shadowed rooms stay legible
    daylight *= 1.0 - clamp(inside, 0.0, 1.25) * mix(0.56, 0.24, uDay);
    col = base * shade * daylight;
    // gentle indoor ambient lift from cutaway open face so unlit chambers read as ink-and-wash rather than black voids
    col += base * vec3(0.055, 0.05, 0.046) * clamp(inside, 0.0, 1.0) * (0.45 + 0.55 * max(N.z, 0.0));
    // delicate grazing lift on sunlit forms so figures and round towers separate cleanly
    vec3 V = toCam / max(camD, 1e-4);
    float rim = pow(1.0 - abs(dot(N, V)), 3.0) * sun * daylight * (0.045 + 0.055 * uDay);
    col = mix(col, sunCol * 0.96, rim);
    // glints: the paper left bare
    col = mix(col, vec3(1.0, 0.98, 0.93), sheen * sun * daylight);
  }

  // fire glow: warm direct wash plus soft indirect hearth bounce in roofed rooms.
  // The table holds only the lights that are lit and within reach of the view.
  vec3 glow = vec3(0.0);
  vec3 bounce = vec3(0.0);
  int fires = int(uTableInfo.x + 0.5);
  for (int i = 0; i < MAX_FIRES; i++) {
    if (i >= fires) break;
    vec4 fp = uFirePos[i];
    vec3 d = fp.xyz - vWorld;
    float dd = dot(d, d);
    if (dd > 472.0) continue; // beyond LIGHT_REACH^2: falloff is zero
    // inverse-square, less a sliver so that it reaches nothing at LIGHT_REACH and the table can leave it out
    float fall = fp.w * max(1.0 / (1.0 + dd * 0.34) - 0.006, 0.0);
    float ndf = dot(N, d) * inversesqrt(max(dd, 1e-6));
    float facing = unlit ? 1.0 : clamp(ndf * 0.62 + 0.48, 0.0, 1.0);
    vec3 fc = uFireCol[i].rgb;
    glow += fc * (fall * facing);
    // soft omnidirectional warm bounce off limewash/stone/timber inside roofed chambers
    float bFall = fp.w * max(1.0 / (1.0 + dd * 0.14) - 0.015, 0.0);
    bounce += fc * (bFall * (0.22 + 0.18 * (0.5 - 0.5 * N.y)));
  }
  // firelight carries the rooms when daylight is low, with a soft rolloff so bright hearths glow rather than clip
  vec3 softGlow = glow / (1.0 + glow * 0.30);
  vec3 softBounce = (bounce / (1.0 + bounce * 0.65)) * (0.28 + 0.72 * clamp(inside, 0.0, 1.0));
  if (!cut) {
    col += base * (softGlow * mix(1.68, 0.92, uDay) + softBounce * mix(0.68, 0.24, uDay))
         + softGlow * vec3(0.07, 0.055, 0.032);
  } else {
    // faint warm rim bleed onto cut masonry edges adjacent to hearths without washing out section readability
    col += base * softBounce * mix(0.22, 0.08, uDay);
  }

  // blotchy pigment density
  col *= 0.94 + 0.1 * blot;

  // ink from patterns
  vec3 inkCol = vec3(0.17, 0.13, 0.10);
  col = mix(col, inkCol, clamp(ink, 0.0, 1.0) * 0.85);

  if (unlit) col = vCol * (0.9 + 0.2 * blot2) + uEmissive * 0.1;

  // aerial perspective: distant things soften towards a horizon-matched sky/paper wash
  vec3 duskHaze = vec3(0.86, 0.74, 0.66);
  vec3 dayHaze = vec3(0.84, 0.89, 0.93);
  vec3 hazeCol = mix(uPaper, mix(duskHaze, dayHaze, smoothstep(0.0, 0.65, uDay)), 0.42);
  col = mix(col, hazeCol, smoothstep(85.0, 310.0, camD) * 0.4);

  // fade back towards the paper when another room is in focus
  float f = vFade;
  vec3 faded = mix(uPaper, vec3(dot(col, vec3(0.3, 0.55, 0.15))), 0.22);
  col = mix(col, faded, f * 0.86);

  oColor = vec4(col, uOpacity);
  oNormal = vec4(normalize((viewMatrix * vec4(N, 0.0)).xyz) * 0.5 + 0.5, f);
  float lb = vInfo.y;
  oLabel = vec4(mod(lb, 256.0) / 255.0, floor(lb / 256.0) / 255.0, kind / 255.0, 1.0);
}
`;

export function makeMaterial(opts = {}) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: surfaceUniforms({
      uGroupOverride: { value: opts.group ?? -1 },
      uLabelOverride: { value: opts.label ?? -1 },
      uEmissive: { value: 0 },
      uOpacity: { value: 1 },
      uTint: { value: new THREE.Color(opts.tint ?? 0xffffff) },
      uTintAmt: { value: opts.tintAmt ?? 0 },
    }),
    side: opts.side ?? THREE.FrontSide,
  });
}

/**
 * Depth only, for a pre-pass over the static mesh. The full surface shader
 * is costly, and the castle stacks many walls, floors and roofs behind one
 * another; with the depths already laid down, only the nearest surface at
 * each pixel runs it. Faded-out groups are discarded here as they are there.
 */
export function makeDepthMaterial() {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: vertex,
    fragmentShader: /* glsl */ `
      ${TABLES_GLSL}
      in float vHide;
      ${NEAR_GLSL}
      void main() {
        if (vHide > 0.97 || nearGone()) discard;
      }
    `,
    uniforms: surfaceUniforms({
      uGroupOverride: { value: -1 },
      uLabelOverride: { value: -1 },
      uTint: { value: new THREE.Color(0xffffff) },
      uTintAmt: { value: 0 },
    }),
    colorWrite: false,
  });
}

/** Add the attributes our material needs to an arbitrary geometry. */
export function paintGeometry(geo, color, kind = 0, label = 0, group = 0) {
  const n = geo.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3);
  const info = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    info[i * 3] = kind;
    info[i * 3 + 1] = label;
    info[i * 3 + 2] = group;
  }
  geo.setAttribute('acol', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('info', new THREE.BufferAttribute(info, 3));
  return geo;
}
