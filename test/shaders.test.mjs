import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

test('Direct3D shader safety: no un-leveled texture() or fwidth() calls in GLSL', () => {
  const files = [
    'src/render/material.js',
    'src/render/post.js',
    'src/render/fx.js',
    'src/render/blobs.js',
    'src/castle/shader.js',
    'src/aguzaderas/shader.js',
  ];
  for (const file of files) {
    const clean = stripComments(read(file));
    assert.doesNotMatch(clean, /\bfwidth\s*\(/, `${file} must not use fwidth()`);
    assert.doesNotMatch(clean, /\btexture\s*\(/, `${file} must use textureLod(..., 0.0) instead of texture()`);
  }
});

test('Direct3D shader safety: derivatives only occur at the top of material.js main(), never inside kind branches or site hooks', () => {
  const mat = stripComments(read('src/render/material.js'));
  const kindStart = mat.indexOf('if (k == 1)');
  assert.ok(kindStart > 0, 'expected surface kind chain in material.js');
  const afterKinds = mat.slice(kindStart);
  assert.doesNotMatch(afterKinds, /\bdFd[xy]\s*\(/, 'dFdx/dFdy must never appear inside or after the surface kind chain');

  for (const siteShader of ['src/castle/shader.js', 'src/aguzaderas/shader.js', 'src/render/post.js']) {
    const clean = stripComments(read(siteShader));
    assert.doesNotMatch(clean, /\bdFd[xy]\s*\(/, `${siteShader} must not call dFdx/dFdy`);
  }
});

test('surface shader preserves depth pre-pass invariance and single-program architecture', () => {
  const mat = read('src/render/material.js');
  assert.match(mat, /invariant\s+gl_Position\s*;/, 'vertex shader must keep invariant gl_Position for depth pre-pass');
  assert.match(mat, /export const MAX_FIRES = 32;/);
  assert.match(mat, /uniform float uRig;/);
  assert.match(mat, /uniform float uBanner;/);
});

test('post shader section-cut classifier covers all section cap surface kinds', () => {
  const post = read('src/render/post.js');
  for (const k of ['2.0', '13.0', '14.0', '17.0']) {
    assert.ok(post.includes(`k == ${k}`), `post.js isCut() should include kind ${k}`);
  }
});
