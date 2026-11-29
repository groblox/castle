import * as THREE from 'three';

// How often each person or beast is worked out.
//
// Posing a figure and rebuilding the matrices of its two dozen joints is most
// of what the processor does in a frame, and most figures do not need it sixty
// times a second: from the whole-castle view they are a dozen pixels tall, and
// inside a room nearly all of them are out of sight. So each actor's routine
// runs every frame only while it is large on screen (or being followed); every
// second frame while it is small; and every fourth while it is not being drawn
// at all, which keeps it walking its round so that it turns up where it should.
// A frame an actor sits out costs nothing: its joints keep their matrices
// (still(), below) and its merged mesh keeps the ones it drew with last time.

/** What the app is looking with, set by the app each frame before the cast is updated. */
export const view = { camera: null, height: 900, frame: 0, following: null };

const SMALL = 30; // pixels tall, below which a figure moves at half the frame rate
let tick = 0;

/** Called once a frame before the actors are run. */
export function beginFrame() {
  tick++;
}

/** Run an actor's routine if this is one of its frames; the time it sat out is made up when it does run. */
export function runActor(a, t, dt, index) {
  const root = a.e.root;
  a._owed = (a._owed ?? 0) + dt;
  let every = 1;
  const cam = view.camera;
  if (cam && a !== view.following && !a.interrupt) {
    // the merged mesh notes the frame it was last drawn in (rig() in parts.js); not drawn lately means out of view
    const seen = root.userData.seen;
    if (seen !== undefined && view.frame - seen > 2) every = 4;
    else {
      const d = cam.position.distanceTo(root.position);
      const px = ((a.e.height ?? 1.7) / Math.max(d, 0.1)) * (view.height / (2 * Math.tan((cam.fov * Math.PI) / 360)));
      if (px < SMALL) every = 2;
    }
  }
  if (every > 1 && (tick + index) % every !== 0) {
    root.userData.still = true;
    return false;
  }
  root.userData.still = false;
  const owed = Math.min(a._owed, 0.15);
  a._owed = 0;
  a.update(t, owed);
  return true;
}

/** Run a flying creature (bird or dove, not an Actor) at the same LOD cadence. */
export function runFlying(entity, t, index) {
  const root = entity.root;
  let every = 1;
  const cam = view.camera;
  if (cam) {
    const seen = root.userData.seen;
    if (seen !== undefined && view.frame - seen > 2) every = 4;
    else {
      const d = cam.position.distanceTo(root.position);
      const px = (0.8 / Math.max(d, 0.1)) * (view.height / (2 * Math.tan((cam.fov * Math.PI) / 360)));
      if (px < SMALL) every = 2;
    }
  }
  if (every > 1 && (tick + index) % every !== 0) {
    root.userData.still = true;
    return false;
  }
  root.userData.still = false;
  entity.update(t);
  return true;
}

/**
 * Leave a figure's matrices alone on the frames it sits out. three.js works
 * out every node's matrix afresh each frame; nothing under a figure that was
 * not posed has moved, so there is nothing to work out.
 */
export function still(root) {
  root.updateMatrixWorld = function (force) {
    if (this.userData.still && this.userData.settled) return;
    this.userData.settled = true;
    THREE.Object3D.prototype.updateMatrixWorld.call(this, force);
  };
}
