import * as THREE from 'three';
import { shared } from './material.js';

// A soft patch of shade on the ground under every person and beast.
//
// The castle's cast shadows come from a map drawn once (shadow.js), which the
// figures, moving about, cannot be in. Without something under them they seem
// to float a little over the ground; a darker patch at the feet, drawn out
// slightly away from the sun, sets them down on it. All the patches are one
// instanced mesh: a flat quad each, placed from the actors every frame.
//
// Like the smoke (fx.js) they write colour only: the normal and label targets
// get alpha 0 and are left as they were, so a patch draws no ink line and does
// not get in the way of the pointer.

const vertex = /* glsl */ `
in vec4 aSpot; // x, y, z of the ground under the figure; radius
uniform vec2 uAway; // the way shadows fall along the ground (x, z)
uniform vec3 uFocusMin;
uniform vec3 uFocusMax;
uniform float uFocusAmt;
out vec2 vUv;
out float vFadeF;
void main() {
  vUv = position.xy;
  float r = aSpot.w;
  // longer away from the sun than across, and set a little that way
  vec2 along = uAway * (position.x * 1.35 + 0.3) * r;
  vec2 across = vec2(-uAway.y, uAway.x) * position.y * r;
  vec3 p = aSpot.xyz + vec3(along.x + across.x, 0.0, along.y + across.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vec3 o = max(uFocusMin - p, p - uFocusMax);
  vFadeF = uFocusAmt * smoothstep(0.0, 1.2, length(max(o, 0.0)));
}
`;

const fragment = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 oColor;
layout(location = 1) out vec4 oNormal;
layout(location = 2) out vec4 oLabel;
uniform float uDay;
in vec2 vUv;
in float vFadeF;
void main() {
  float r = length(vUv);
  // deepest under the feet; a little stronger in sunlight, when there is a shadow to throw
  float a = (1.0 - smoothstep(0.3, 1.0, r)) * mix(0.34, 0.52, uDay) * (1.0 - vFadeF * 0.85);
  if (a < 0.004) discard;
  oColor = vec4(0.17, 0.16, 0.22, a);
  oNormal = vec4(0.0);
  oLabel = vec4(0.0);
}
`;

export class Blobs {
  constructor(scene, actors) {
    this.actors = actors;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 2, 1, 0, 3, 2]);
    this.spots = new THREE.InstancedBufferAttribute(new Float32Array(actors.length * 4), 4);
    this.spots.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aSpot', this.spots);
    geo.instanceCount = actors.length;
    const sun = shared.uSunDir.value;
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uAway: { value: new THREE.Vector2(-sun.x, -sun.z).normalize() },
        uFocusMin: shared.uFocusMin,
        uFocusMax: shared.uFocusMax,
        uFocusAmt: shared.uFocusAmt,
        uDay: shared.uDay,
      },
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0.5; // over the ground, under the smoke
    scene.add(this.mesh);
    // how big a patch each casts: by its girth (rats, which are not counted as in anyone's way, a small one)
    this.size = actors.map((a) => (a.solid ? a.radius * 1.5 + 0.1 : 0.12));
    this.initialized = false;
    this.update();
    this.initialized = true;
  }

  update() {
    const arr = this.spots.array;
    let dirty = false;
    for (let i = 0; i < this.actors.length; i++) {
      const a = this.actors[i];
      if (this.initialized && a.e.root.userData.still) continue;
      const p = a.e.root.position;
      const k = i * 4;
      const nx = p.x;
      const ny = p.y - a.yOffset + 0.03; // just clear of the floor it stands on
      const nz = p.z;
      const nw = a.e.root.visible ? this.size[i] : 0;
      if (arr[k] !== nx || arr[k + 1] !== ny || arr[k + 2] !== nz || arr[k + 3] !== nw) {
        arr[k] = nx;
        arr[k + 1] = ny;
        arr[k + 2] = nz;
        arr[k + 3] = nw;
        dirty = true;
      }
    }
    if (dirty) this.spots.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
