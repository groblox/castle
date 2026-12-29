import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIGHTING_MOODS,
  clamp01,
  nearestMood,
  nextMood,
  duskFactor,
  glowAmount,
  shadowStrength,
  overviewDistance,
  rayBoxExit,
} from '../src/render/lighting.js';
import { SITES } from '../src/site.js';
import { G as ABERWEN_G, GROUP_COUNT, ROOMS as ABERWEN_ROOMS } from '../src/castle/rooms.js';
import { G as AGUZ_G, ROOMS as AGUZ_ROOMS } from '../src/aguzaderas/rooms.js';

test('clamp01 clamps out-of-range and non-finite inputs', () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(0), 0);
  assert.equal(clamp01(0.42), 0.42);
  assert.equal(clamp01(1.8), 1);
  assert.equal(clamp01(Number.NaN), 0);
  assert.equal(clamp01(Number.POSITIVE_INFINITY), 0);
});

test('lighting moods resolve nearest preset and cycle cleanly', () => {
  assert.equal(LIGHTING_MOODS.length, 3);
  assert.equal(nearestMood(0.0).id, 'dusk');
  assert.equal(nearestMood(0.08).id, 'dusk');
  assert.equal(nearestMood(0.25).id, 'morning');
  assert.equal(nearestMood(0.85).id, 'day');

  assert.equal(nextMood(0.05).id, 'morning');
  assert.equal(nextMood(0.25).id, 'day');
  assert.equal(nextMood(0.92).id, 'dusk');
});

test('duskFactor, glowAmount, and shadowStrength respond monotonically to daylight', () => {
  assert.equal(duskFactor(0), 1);
  assert.equal(duskFactor(0.2), 1);
  assert.ok(duskFactor(0.325) > 0.4 && duskFactor(0.325) < 0.6);
  assert.equal(duskFactor(0.45), 0);
  assert.equal(duskFactor(1), 0);

  assert.ok(glowAmount(0) > glowAmount(0.5));
  assert.ok(glowAmount(0.5) > glowAmount(1));

  assert.equal(shadowStrength(1, false), 0);
  assert.ok(shadowStrength(1, true) > shadowStrength(0.25, true));
  assert.ok(shadowStrength(0.25, true) > shadowStrength(0, true));
  assert.ok(shadowStrength(0, true) > 0.4);
});

test('overviewDistance expands framing on portrait viewports and accounts for desktop sidebar', () => {
  const desktop = overviewDistance(128, 1440 / 900, 264 / 1440);
  const phone = overviewDistance(128, 390 / 844, 0);
  assert.equal(desktop, 128);
  assert.ok(phone > desktop * 2.3, `expected portrait phone distance (${phone}) to pull back cleanly`);
});

test('rayBoxExit returns exact distance from interior point to box boundary', () => {
  const box = { min: { x: -10, y: 0, z: -5 }, max: { x: 10, y: 12, z: 5 } };
  assert.equal(rayBoxExit({ x: 0, y: 6, z: 0 }, { x: 1, y: 0, z: 0 }, box), 10);
  assert.equal(rayBoxExit({ x: 0, y: 6, z: 0 }, { x: 0, y: -1, z: 0 }, box), 6);
  assert.equal(rayBoxExit({ x: 0, y: 6, z: 0 }, { x: 0, y: 0, z: 1 }, box), 5);
  const diag = rayBoxExit({ x: 0, y: 6, z: 0 }, { x: Math.SQRT1_2, y: 0, z: Math.SQRT1_2 }, box);
  assert.ok(Math.abs(diag - 5 * Math.SQRT2) < 1e-6);
});

test('both castles uphold shared fade-group and room invariants', () => {
  assert.equal(GROUP_COUNT, 32);
  assert.equal(ABERWEN_G.people, 18);
  assert.equal(AGUZ_G.people, 18);
  assert.equal(SITES.length, 2);
  assert.ok(ABERWEN_ROOMS.length >= 18);
  assert.ok(AGUZ_ROOMS.length >= 9);
  for (const rooms of [ABERWEN_ROOMS, AGUZ_ROOMS]) {
    const ids = new Set(rooms.map((r) => r.id));
    assert.equal(ids.size, rooms.length, 'room ids must be unique');
    for (const r of rooms) {
      assert.equal(r.box.length, 2);
      assert.ok(r.group >= 0 && r.group < GROUP_COUNT);
    }
  }
});
