import * as THREE from 'three';
import { shared } from './material.js';
import { duskFactor, glowAmount } from './lighting.js';

// Particle effects drawn as soft watercolour blobs: smoke, steam, flames,
// sparks, glows, and drifting dust/ember motes. Each particle's whole life is
// computed in the vertex shader from the time and a per-particle seed, so
// nothing is updated on the CPU.
// They write colour only (the normal and label targets get alpha 0 and are
// left untouched), so they carry no ink lines and do not block picking.

const KIND = { smoke: 0, flame: 1, spark: 2, steam: 3, glow: 4, mote: 5 };

const vertex = /* glsl */ `
in vec3 aEmit;
in vec4 aSeed;
uniform float uTime;
uniform float uLife;
uniform float uRise;
uniform float uSpread;
uniform float uSize0;
uniform float uSize1;
uniform vec2 uWind;
uniform float uWobble;
uniform int uKindV;
uniform vec3 uFocusMin;
uniform vec3 uFocusMax;
uniform float uFocusAmt;
out vec2 vUv;
out float vLife;
out float vSeed;
out float vFadeF;
void main() {
  float life = uLife * (0.75 + 0.5 * aSeed.y);
  float t = fract(uTime / life + aSeed.x);
  if (uKindV == 4) t = 0.5;
  vec3 p = aEmit;
  float ang = aSeed.z * 6.2831853;
  vec2 dir = vec2(cos(ang), sin(ang));
  p.y += uRise * t * (0.8 + 0.4 * aSeed.w);
  p.xz += dir * uSpread * t * (0.4 + aSeed.w);
  p.xz += uWind * t * t;
  if (uKindV == 0) {
    // gentle rising curl so chimney smoke streams as organic watercolour ribbons rather than separated dots
    float curl = sin(t * 5.2 + aSeed.x * 18.0 + uTime * 0.7) * uWobble * (0.35 + t);
    float curlZ = cos(t * 4.4 + aSeed.y * 15.0 + uTime * 0.6) * uWobble * (0.35 + t);
    p.xz += vec2(curl, curlZ);
  } else if (uKindV == 5) {
    // slow drifting dust / hearth motes bobbing softly in warm air currents
    p.x += sin(uTime * 0.55 + aSeed.x * 25.0) * uWobble;
    p.y += sin(uTime * 0.42 + aSeed.y * 19.0) * uWobble * 0.6;
    p.z += cos(uTime * 0.48 + aSeed.z * 21.0) * uWobble;
  } else {
    p.xz += vec2(sin(uTime * 1.3 + aSeed.x * 20.0), cos(uTime * 1.1 + aSeed.y * 17.0)) * uWobble * t;
  }
  float size = mix(uSize0, uSize1, t) * (0.7 + 0.6 * aSeed.w);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += position.xy * size;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy + 0.5;
  vLife = t;
  vSeed = aSeed.x;
  vec3 o = max(uFocusMin - p, p - uFocusMax);
  vFadeF = uFocusAmt * smoothstep(0.0, 1.2, length(max(o, 0.0)));
}
`;

const fragment = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
layout(location = 2) out vec4 oLabel;
uniform int uKind;
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uAlpha;
uniform float uOn;
uniform float uGlowAmt;
uniform float uTime;
in vec2 vUv;
in float vLife;
in float vSeed;
in float vFadeF;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 q = vUv * 2.0 - 1.0;
  float r;
  if (uKind == 1) {
    q.y += 0.25;
    q.x *= 1.0 + max(q.y, 0.0) * 1.4;
    r = length(q * vec2(1.0, 0.75));
  } else {
    r = length(q);
  }
  float n1 = vn(vUv * 3.8 + vec2(vSeed * 13.0, vLife * 1.4));
  float n2 = vn(vUv * 7.6 + vec2(vSeed * 27.0 - vLife * 1.8, vSeed * 9.0));
  float edge = ((n1 * 0.65 + n2 * 0.35) - 0.5) * (uKind == 0 ? 0.52 : 0.35);
  float a = 1.0 - smoothstep(uKind == 0 ? 0.36 : 0.62, 0.98, r + edge);
  float rim = smoothstep(0.48, 0.9, r + edge) * a;
  float lifeA = uKind == 0
    ? smoothstep(0.0, 0.16, vLife) * pow(1.0 - vLife, 1.35)
    : smoothstep(0.0, 0.12, vLife) * (1.0 - smoothstep(0.5, 1.0, vLife));
  vec3 col = mix(uColor, uColor2, vLife);
  if (uKind == 1) {
    col = mix(col, vec3(0.55, 0.12, 0.04), rim * 0.75);
    lifeA = smoothstep(0.0, 0.08, vLife) * (1.0 - smoothstep(0.6, 1.0, vLife));
  } else if (uKind == 2) {
    a = 1.0 - smoothstep(0.3, 0.6, r);
  } else if (uKind == 5) {
    // soft twinkling sunlit dust / hearth mote
    float g = exp(-r * r * 6.0);
    float tw = 0.55 + 0.45 * sin(uTime * (2.2 + vSeed * 2.5) + vSeed * 50.0);
    float ma = g * tw * smoothstep(0.0, 0.2, vLife) * (1.0 - smoothstep(0.75, 1.0, vLife)) * uAlpha * uOn * (1.0 - vFadeF * 0.85);
    if (ma < 0.004) discard;
    oColor = vec4(col * ma, 1.0);
    oNormal = vec4(0.0);
    oLabel = vec4(0.0);
    return;
  } else {
    col *= 1.0 - rim * (uKind == 0 ? 0.12 : 0.18);
  }
  if (uKind == 4) {
    // a soft halo of light round a flame or a lit window, flickering a little
    float g = exp(-r * r * 4.5);
    float fl = 0.85 + 0.1 * sin(uTime * 9.0 + vSeed * 40.0) + 0.05 * sin(uTime * 23.0 + vSeed * 13.0);
    float ga = g * fl * uAlpha * uOn * uGlowAmt * (1.0 - vFadeF * 0.7);
    if (ga < 0.003) discard;
    oColor = vec4(uColor * ga, 1.0);
    oNormal = vec4(0.0);
    oLabel = vec4(0.0);
    return;
  }
  float alpha = a * lifeA * uAlpha * uOn * (1.0 - vFadeF * 0.7);
  if (alpha < 0.004) discard;
  oColor = vec4(col, alpha);
  oNormal = vec4(0.0);
  oLabel = vec4(0.0);
}
`;

function system(emitters, count, params) {
  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const n = emitters.length * count;
  const emit = new Float32Array(n * 3);
  const seed = new Float32Array(n * 4);
  let k = 0;
  const jitter = params.jitter ?? [0, 0, 0];
  for (const e of emitters) {
    for (let i = 0; i < count; i++) {
      emit[k * 3] = e[0] + (Math.random() - 0.5) * jitter[0];
      emit[k * 3 + 1] = e[1] + (Math.random() - 0.5) * jitter[1];
      emit[k * 3 + 2] = e[2] + (Math.random() - 0.5) * jitter[2];
      seed[k * 4] = (i + Math.random() * 0.8) / count;
      seed[k * 4 + 1] = Math.random();
      seed[k * 4 + 2] = Math.random();
      seed[k * 4 + 3] = Math.random();
      k++;
    }
  }
  quad.setAttribute('aEmit', new THREE.InstancedBufferAttribute(emit, 3));
  quad.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  quad.instanceCount = n;
  // bounding sphere over the full particle plume so off-screen fires, smoke and glows are frustum-culled
  const box = new THREE.Box3();
  const [wx, wz] = params.wind ?? [0, 0];
  const padXZ = (params.spread ?? 0) * 1.4 + (params.wobble ?? 0.2) + Math.max(params.size0 ?? 0, params.size1 ?? 0) * 0.65;
  const padY = Math.max(params.size0 ?? 0, params.size1 ?? 0) * 0.65;
  const rise = (params.rise ?? 0) * 1.25;
  const minX = Math.min(0, wx) - padXZ;
  const maxX = Math.max(0, wx) + padXZ;
  const minZ = Math.min(0, wz) - padXZ;
  const maxZ = Math.max(0, wz) + padXZ;
  const v = new THREE.Vector3();
  for (const e of emitters) {
    box.expandByPoint(v.set(e[0] + minX - jitter[0] * 0.5, e[1] - padY - jitter[1] * 0.5, e[2] + minZ - jitter[2] * 0.5));
    box.expandByPoint(v.set(e[0] + maxX + jitter[0] * 0.5, e[1] + rise + padY + jitter[1] * 0.5, e[2] + maxZ + jitter[2] * 0.5));
  }
  quad.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: shared.uTime,
      uFocusMin: shared.uFocusMin,
      uFocusMax: shared.uFocusMax,
      uFocusAmt: shared.uFocusAmt,
      uKind: { value: KIND[params.kind] },
      uLife: { value: params.life },
      uRise: { value: params.rise },
      uSpread: { value: params.spread },
      uSize0: { value: params.size0 },
      uSize1: { value: params.size1 },
      uWind: { value: new THREE.Vector2(...(params.wind ?? [0, 0])) },
      uWobble: { value: params.wobble ?? 0.2 },
      uColor: { value: new THREE.Color(params.color) },
      uColor2: { value: new THREE.Color(params.color2 ?? params.color) },
      uAlpha: { value: params.alpha },
      uOn: { value: params.on ?? 1 },
      uKindV: { value: KIND[params.kind] },
      uGlowAmt: shared.uGlowAmt,
    },
  });
  if (params.kind === 'glow' || params.kind === 'mote') {
    mat.blending = THREE.CustomBlending;
    mat.blendEquation = THREE.AddEquation;
    mat.blendSrc = THREE.OneFactor;
    mat.blendDst = THREE.OneFactor;
  }
  const mesh = new THREE.Mesh(quad, mat);
  mesh.frustumCulled = true;
  mesh.visible = (params.on ?? 1) > 0.001;
  mesh.renderOrder = params.order ?? 1;
  return mesh;
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.byName = {};
    this.lights = []; // {index, base, pos, on}
    this.duskOnly = [];
  }

  add(name, emitters, count, params) {
    const m = system(emitters, count, params);
    this.scene.add(m);
    this.byName[name] = m;
    return m;
  }
  smoke(name, emitters, opts = {}) {
    return this.add(name, emitters, opts.count ?? 22, {
      kind: 'smoke', life: 8.5, rise: opts.rise ?? 11.5, spread: 1.8, size0: 0.95, size1: 4.8,
      wind: [2.8, -0.85], wobble: 0.55, color: 0x8f8880, color2: 0xc2bbb0, alpha: opts.alpha ?? 0.30, jitter: [0.32, 0.22, 0.32], order: 3, ...opts,
    });
  }
  /** Gentle drifting sunlit dust motes or warm hearth motes indoors. */
  motes(name, emitters, opts = {}) {
    return this.add(name, emitters, opts.count ?? 14, {
      kind: 'mote', life: 9.0, rise: opts.rise ?? 1.4, spread: opts.spread ?? 1.2, size0: opts.size0 ?? 0.09, size1: opts.size1 ?? 0.14,
      wind: [0.12, -0.05], wobble: opts.wobble ?? 0.45, color: opts.color ?? 0xffe4b0, color2: opts.color2 ?? 0xffc878,
      alpha: opts.alpha ?? 0.24, jitter: opts.jitter ?? [2.4, 1.4, 2.0], order: 5, ...opts,
    });
  }
  steam(name, emitters, opts = {}) {
    return this.add(name, emitters, opts.count ?? 10, {
      kind: 'steam', life: 3.2, rise: opts.rise ?? 1.6, spread: 0.35, size0: 0.22, size1: 0.9,
      wind: [0.1, 0.05], wobble: 0.15, color: 0xf6f3ec, color2: 0xfbfaf6, alpha: opts.alpha ?? 0.4, jitter: [0.4, 0.05, 0.4], order: 2, ...opts,
    });
  }
  flames(name, emitters, opts = {}) {
    const m = this.add(name, emitters, opts.count ?? 5, {
      kind: 'flame', life: 0.75, rise: opts.rise ?? 0.55, spread: 0.08, size0: opts.size ?? 0.42, size1: (opts.size ?? 0.42) * 0.35,
      wobble: 0.05, color: 0xffe9a0, color2: 0xf06a24, alpha: 0.92, jitter: [0.12, 0.02, 0.1], order: 4, ...opts,
    });
    this.add(`${name}:sparks`, emitters.slice(0, Math.max(1, Math.ceil(emitters.length / 2))), 3, {
      kind: 'spark', life: 1.6, rise: 1.6, spread: 0.5, size0: 0.05, size1: 0.03, wobble: 0.2,
      color: 0xffd27a, color2: 0xff7a2a, alpha: 0.9, jitter: [0.4, 0.05, 0.2], order: 5, on: opts.on ?? 1,
    });
    return m;
  }
  /** Soft additive halos of light, stronger as the day darkens. */
  glow(name, emitters, opts = {}) {
    const m = this.add(name, emitters, 1, {
      kind: 'glow', life: 1, rise: 0, spread: 0, size0: opts.size ?? 2.0, size1: opts.size ?? 2.0,
      wobble: 0, color: opts.color ?? 0xff9a40, alpha: opts.alpha ?? 0.35, order: 6, on: opts.on ?? 1,
    });
    if (opts.dusk) this.duskOnly.push(name);
    return m;
  }
  /** Register a flickering fire light in the shared material uniform. opts.dusk: lit only towards dusk. */
  light(index, pos, base, color = 0xffa040, opts = {}) {
    shared.uFirePos.value[index].set(pos[0], pos[1], pos[2], base);
    shared.uFireCol.value[index].set(...new THREE.Color(color).toArray(), 1);
    this.lights.push({ index, base, pos, on: 1, dusk: !!opts.dusk });
  }
  /** Fire and smoke systems that are only lit towards dusk (torches). */
  duskFlames(names) {
    this.duskOnly.push(...names);
  }
  setOn(name, on) {
    const m = this.byName[name];
    if (m) {
      m.material.uniforms.uOn.value = on;
      m.visible = on > 0.001;
    }
    const s = this.byName[`${name}:sparks`];
    if (s) {
      s.material.uniforms.uOn.value = on;
      s.visible = on > 0.001;
    }
  }
  setLight(index, on) {
    const L = this.lights.find((l) => l.index === index);
    if (L) L.on = on;
  }
  update(t) {
    const day = shared.uDay.value;
    // torches are lit as the light goes
    const dusk = duskFactor(day);
    shared.uGlowAmt.value = glowAmount(day);
    for (const name of this.duskOnly) {
      for (const n of [name, `${name}:sparks`]) {
        const m = this.byName[n];
        if (m) {
          m.material.uniforms.uOn.value = dusk;
          m.visible = dusk > 0.001;
        }
      }
    }
    for (const L of this.lights) {
      const f = 0.84 + 0.10 * Math.sin(t * 9.1 + L.index * 3.1) + 0.07 * Math.sin(t * 23.7 + L.index) + 0.05 * Math.sin(t * 4.3 + L.index * 7.0);
      shared.uFirePos.value[L.index].w = L.base * f * L.on * (L.dusk ? dusk : 1);
    }
  }

  dispose() {
    for (const m of Object.values(this.byName)) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
