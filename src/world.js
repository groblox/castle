import * as THREE from 'three';
import { GeoBuilder } from './geom/builder.js';
import { makeMaterial, makeDepthMaterial } from './render/material.js';
import { Effects } from './render/fx.js';
import { SunShadow } from './render/shadow.js';
import { Blobs } from './render/blobs.js';

/**
 * Build a castle (a site from sites.js): all its static geometry into a
 * single mesh (one draw call, after a depth pre-pass), the sun's shadow map
 * over it, then its fires and smoke, its people, and the patches of shade
 * under their feet.
 */
export function buildWorld(scene, site, opts = {}) {
  const b = new GeoBuilder();
  site.buildStatic(b);
  const geo = b.build();
  // drawn twice: depth first, then the full shader where the depth matches
  const depth = new THREE.Mesh(geo, makeDepthMaterial());
  depth.frustumCulled = false;
  depth.matrixAutoUpdate = false;
  depth.renderOrder = -1;
  scene.add(depth);
  const mat = makeMaterial();
  mat.depthWrite = false;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  const shadow = new SunShadow(geo, site.ROOMS.map((r) => r.box), opts.shadowSize ?? 4096);
  const fx = new Effects(scene);
  site.setupEffects(fx);
  const cast = site.buildCast(scene);
  const blobs = new Blobs(scene, Object.values(cast.actors));
  return {
    mesh,
    fx,
    cast,
    shadow,
    triangles: b.triangleCount,
    update(t, dt) {
      fx.update(t);
      cast.update(t, dt);
      blobs.update();
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      depth.material.dispose();
      shadow.dispose();
      fx.dispose();
      blobs.dispose();
    },
  };
}
