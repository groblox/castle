import { TERRAIN } from './layout.js';

// Height of the ground at (x, z). The castle stands on a rounded hill: a flat
// crown just wider than the walls, then slopes falling away on every side,
// steepest to the west (where the spring is) and gentlest to the east. The
// hill is conjecture, after the castle's commanding position over the
// surrounding country. Matches the terrain prisms in build.js; used to sit
// trees, beasts and walkers on the ground.

const HILL = { x: 0, z: -18, crown: 33, foot: 118, drop: 16 };

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export function groundY(x, z) {
  const dx = x - HILL.x;
  const dz = z - HILL.z;
  // a little lumpiness so the slopes are not a perfect cone
  const lump = 1 + 0.12 * Math.sin(x * 0.06 + 1.3) * Math.cos(z * 0.05) + (dx < 0 ? 0.1 : -0.08);
  const r = Math.hypot(dx, dz) * lump;
  const y = -HILL.drop * smooth((r - HILL.crown) / (HILL.foot - HILL.crown));
  return Math.max(y, TERRAIN.rockTop + 0.4);
}
