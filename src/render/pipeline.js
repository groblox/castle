import * as THREE from 'three';
import { makePostMaterial } from './post.js';
import { makePaperTexture } from './paper.js';
import { uploadTables } from './material.js';

const _pv = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _euler = new THREE.Euler();
const CLEAR_NORMAL = new Float32Array([0.5, 0.5, 1, 0]);
const CLEAR_LABEL = new Float32Array([0, 0, 0, 0]);
const _clearColor = new Float32Array(4);

// Scene -> MRT (colour, normal+fade, label) -> post pass (ink & wash) -> screen.
export class Pipeline {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    // phones have high-DPI screens and tighter fill rate: balance crisp ink lines with smooth FPS
    const touch = window.matchMedia('(pointer: coarse)').matches;
    this.touch = touch;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    this.scale = touch ? 0.9 : 1;

    const depth = new THREE.DepthTexture(1, 1);
    depth.type = THREE.UnsignedIntType;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      count: 3,
      type: THREE.UnsignedByteType,
      depthTexture: depth,
      depthBuffer: true,
    });
    const [c, n, l] = this.target.textures;
    c.minFilter = c.magFilter = THREE.LinearFilter;
    n.minFilter = n.magFilter = THREE.NearestFilter;
    l.minFilter = l.magFilter = THREE.NearestFilter;
    c.generateMipmaps = n.generateMipmaps = l.generateMipmaps = false;

    this.paper = makePaperTexture(512);
    this.post = makePostMaterial(this.target, this.paper, camera);
    this.quad = new THREE.Mesh(new THREE.BufferGeometry(), this.post);
    this.quad.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad.frustumCulled = false;
    this.postScene = new THREE.Scene();
    this.postScene.add(this.quad);
    this.postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.pickBuf = new Uint8Array(4);
    this.pickBusy = false;
    this.resize();
  }

  /**
   * Compile every program the first frame needs: the scene's, and the post
   * pass and shadow pass too, which are not in the scene. Where the browser
   * can, this happens off the main thread and the page stays live meanwhile.
   */
  compile() {
    const r = this.renderer;
    const jobs = [r.compileAsync(this.scene, this.camera), r.compileAsync(this.postScene, this.postCam)];
    if (this.shadow) jobs.push(r.compileAsync(this.shadow.scene, this.shadow.camera));
    return Promise.all(jobs);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = this.pixelRatio * this.scale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    const W = Math.max(1, Math.floor(w * pr));
    const H = Math.max(1, Math.floor(h * pr));
    this.target.setSize(W, H);
    this.post.uniforms.uRes.value.set(W, H);
    this.post.uniforms.uPx.value = pr;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.size = { w, h, W, H, pr };
  }

  render(time) {
    const r = this.renderer;
    this.post.uniforms.uTime.value = time;
    this.post.uniforms.uNear.value = this.camera.near;
    this.post.uniforms.uFar.value = this.camera.far;
    // the sky turns with the view: the clouds slide across as the camera goes round, and down as it tilts up
    _euler.setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.post.uniforms.uSky.value.set(-_euler.y * 0.45, _euler.x * 0.3);
    // the sun's shadow map: once, the first time round
    if (this.shadow) {
      if (this.shadow.dirty) this.shadow.render(r);
      this.shadow.setDay(this.post.uniforms.uDay.value);
    }
    // the light and fade tables, before the pass begins: only the lights that can reach something in view
    this.camera.updateMatrixWorld();
    _pv.multiplyMatrices(this.camera.projectionMatrix, _inv.copy(this.camera.matrixWorld).invert());
    _frustum.setFromProjectionMatrix(_pv);
    this.lights = uploadTables(r.getContext(), _frustum);
    r.setRenderTarget(this.target);
    // clear each attachment separately: colour to the paper, normals to
    // "facing the viewer, not faded", labels to "nothing"
    const gl = r.getContext();
    r.state.buffers.color.setMask(true);
    r.state.buffers.depth.setMask(true);
    const pc = this.post.uniforms.uPaperCol.value;
    _clearColor.set([pc.r, pc.g, pc.b, 1]);
    gl.clearBufferfv(gl.COLOR, 0, _clearColor);
    gl.clearBufferfv(gl.COLOR, 1, CLEAR_NORMAL);
    gl.clearBufferfv(gl.COLOR, 2, CLEAR_LABEL);
    r.clearDepth();
    r.render(this.scene, this.camera);
    // the scene pass's own counts, before the post pass resets them
    this.calls = r.info.render.calls;
    this.tris = r.info.render.triangles;
    r.setRenderTarget(null);
    r.render(this.postScene, this.postCam);
  }

  /** Asynchronously read the label id under a CSS-pixel position. */
  pick(x, y) {
    if (this.pickBusy) return Promise.resolve(null);
    const { W, H, pr } = this.size;
    const px = Math.min(W - 1, Math.max(0, Math.floor(x * pr)));
    const py = Math.min(H - 1, Math.max(0, Math.floor(H - y * pr - 1)));
    this.pickBusy = true;
    return this.renderer
      .readRenderTargetPixelsAsync(this.target, px, py, 1, 1, this.pickBuf, undefined, 2)
      .then((buf) => {
        this.pickBusy = false;
        const b = buf || this.pickBuf;
        if (b[3] === 0) return { label: 0, kind: -1 };
        return { label: b[0] + b[1] * 256, kind: b[2] };
      })
      .catch(() => {
        this.pickBusy = false;
        return null;
      });
  }

  /** Synchronous variant (used by tests). */
  pickSync(x, y) {
    const { W, H, pr } = this.size;
    const px = Math.min(W - 1, Math.max(0, Math.floor(x * pr)));
    const py = Math.min(H - 1, Math.max(0, Math.floor(H - y * pr - 1)));
    this.renderer.readRenderTargetPixels(this.target, px, py, 1, 1, this.pickBuf, undefined, 2);
    const b = this.pickBuf;
    if (b[3] === 0) return { label: 0, kind: -1 };
    return { label: b[0] + b[1] * 256, kind: b[2] };
  }

  dispose() {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.paper.dispose();
    this.post.dispose();
    this.quad.geometry.dispose();
  }
}
