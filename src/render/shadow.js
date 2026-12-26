import * as THREE from 'three';
import { shared } from './material.js';
import { shadowStrength } from './lighting.js';

// The sun's cast shadows. The castle does not move and neither does the sun,
// so the shadow map is drawn when the page opens and not again (unless the
// drawing context is lost and restored): one depth-only pass over the static
// mesh, seen from the sun. The surface shader then asks of every sunlit point whether something
// stands between it and the sun (sunlit() in material.js).
//
// The half of the castle that has been cut away casts nothing, as in a model
// sliced open on a table: the sun falls in through the cut onto the floors and
// back walls of the rooms, and their roofs shade the rest.
//
// The back faces of the solids are what is drawn, not the front: a lit face
// is then compared with the far side of its own wall, and cannot shade itself.

export class SunShadow {
  /**
   * geo: the static geometry. boxes: [[min, max], ...] the places that matter
   * (the rooms); the map is fitted round them, with a margin.
   */
  constructor(geo, boxes, size = 4096) {
    this.size = size;
    this.dirty = true;
    this.ready = false;
    const depth = new THREE.DepthTexture(size, size);
    depth.type = THREE.UnsignedIntType;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    // sampled as a comparison (sampler2DShadow): the card blends four tests for every lookup
    depth.compareFunction = THREE.LessEqualCompare;
    this.target = new THREE.WebGLRenderTarget(size, size, {
      format: THREE.RedFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      depthTexture: depth,
      generateMipmaps: false,
    });

    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: /* glsl */ `void main() { gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `void main() {}`,
      side: THREE.BackSide,
      colorWrite: false,
    });
    this.mat = mat;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    this.scene = new THREE.Scene();
    this.scene.add(mesh);

    // what the map must cover: the rooms and a margin round them, to the full height of the model
    geo.computeBoundingBox();
    const all = geo.boundingBox;
    const fit = new THREE.Box3();
    for (const [a, b] of boxes) {
      fit.expandByPoint(new THREE.Vector3(...a));
      fit.expandByPoint(new THREE.Vector3(...b));
    }
    fit.expandByScalar(14);
    fit.min.y = all.min.y;
    fit.max.y = all.max.y;
    fit.intersect(all);

    // an orthographic camera looking down the sunbeams, framed on that box
    const sun = shared.uSunDir.value;
    const centre = fit.getCenter(new THREE.Vector3());
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    cam.position.copy(centre).addScaledVector(sun, 400);
    cam.up.set(0, 1, 0);
    cam.lookAt(centre);
    cam.updateMatrixWorld(true);
    const view = cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const span = new THREE.Box3();
    const depthSpan = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const [box, into] of [[fit, span], [all, depthSpan]]) {
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(view);
        into.expandByPoint(v);
      }
    }
    cam.left = span.min.x;
    cam.right = span.max.x;
    cam.bottom = span.min.y;
    cam.top = span.max.y;
    // anything in the model may throw a shadow into the box, so the depth runs the whole length of it
    cam.near = Math.max(0.1, -depthSpan.max.z - 1);
    cam.far = -depthSpan.min.z + 1;
    cam.updateProjectionMatrix();
    this.camera = cam;

    const texel = Math.max(cam.right - cam.left, cam.top - cam.bottom) / size;
    shared.uShadowMat.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix)
      .multiply(view);
    shared.uShadowInfo.value.set(1 / size, 0, texel, 0.04 / (cam.far - cam.near));
    shared.tShadow.value = depth;
    this.texel = texel;
  }

  /**
   * Draw the map. It is drawn on each of the first few frames rather than
   * only the very first, which costs a millisecond and makes sure of it: the
   * first frame is also the one in which every program and buffer is first
   * used, and a map that missed its one chance would leave the castle without
   * shadows until the page was loaded again.
   */
  render(renderer) {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    // clear() clears with whatever write masks the last thing drawn left behind
    renderer.state.buffers.color.setMask(true);
    renderer.state.buffers.depth.setMask(true);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(before);
    this.drawn = (this.drawn ?? 0) + 1;
    this.dirty = this.drawn < 4;
    this.ready = true;
  }

  /** Have the map drawn afresh (after the drawing context was lost and restored). */
  invalidate() {
    this.drawn = 0;
    this.dirty = true;
    this.ready = false;
  }

  /** Shadows are crisp in full sun and weaker under a grey sky or at dusk. */
  setDay(day) {
    shared.uShadowInfo.value.y = shadowStrength(day, this.ready);
  }

  dispose() {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.mat.dispose();
  }
}
