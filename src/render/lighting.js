// Pure lighting, mood, shadow, and cutaway framing helpers shared by the
// renderer and UI (and verified directly by unit tests).

export const LIGHTING_MOODS = [
  { id: 'dusk', label: 'Dusk', day: 0.05 },
  { id: 'morning', label: 'Morning', day: 0.25 },
  { id: 'day', label: 'Day', day: 0.92 },
];

export function clamp01(v) {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

/** Pick the closest lighting mood preset for a given daylight level (0..1). */
export function nearestMood(day) {
  const d = clamp01(day);
  let best = LIGHTING_MOODS[0];
  let bestDist = Infinity;
  for (const m of LIGHTING_MOODS) {
    const dist = Math.abs(m.day - d);
    if (dist < bestDist) {
      bestDist = dist;
      best = m;
    }
  }
  return best;
}

/** Next lighting mood preset in cycle order (dusk -> morning -> day -> dusk). */
export function nextMood(day) {
  const cur = nearestMood(day);
  const idx = LIGHTING_MOODS.findIndex((m) => m.id === cur.id);
  return LIGHTING_MOODS[(idx + 1) % LIGHTING_MOODS.length];
}

/** Dusk torch/cresset intensity factor (1 at deep dusk, 0 by mid-morning). */
export function duskFactor(day) {
  const d = clamp01(day);
  return Math.min(1, Math.max(0, (0.45 - d) / 0.25));
}

/** Additive fire-halo multiplier across the day cycle. */
export function glowAmount(day) {
  const d = clamp01(day);
  return 0.28 + 0.78 * (1 - d);
}

/** Cast shadow opacity across the day cycle (stronger in sun, softer at dusk). */
export function shadowStrength(day, ready = true) {
  if (!ready) return 0;
  const d = clamp01(day);
  return 0.52 + 0.46 * d;
}

/**
 * Compute overview distance so the whole concentric castle stays framed on
 * both wide desktop monitors and tall portrait phones.
 */
export function overviewDistance(baseDist, aspect, listFrac = 0) {
  const usableAspect = Math.max(0.25, aspect * Math.max(0.25, 1 - listFrac));
  const portraitBoost = aspect < 0.75 ? 1.28 : 1.05;
  return baseDist * Math.max(1, portraitBoost / usableAspect);
}

/**
 * Distance along a ray from point p in direction d to where it exits axis-aligned box b.
 * Works for both interior and exterior points without allocating vectors.
 */
export function rayBoxExit(p, d, b) {
  let tMax = Infinity;
  for (const ax of ['x', 'y', 'z']) {
    if (Math.abs(d[ax]) < 1e-9) continue;
    const t1 = (b.min[ax] - p[ax]) / d[ax];
    const t2 = (b.max[ax] - p[ax]) / d[ax];
    tMax = Math.min(tMax, Math.max(t1, t2));
  }
  return tMax;
}
