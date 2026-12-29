import * as THREE from 'three';
import { shared } from './material.js';

// Ink-and-watercolour post pass.
//  * Ink: edges found from inverse depth (2nd derivative: creases and
//    silhouettes), view normals and label/kind boundaries; lines wobble with
//    a low-frequency paper field and break up with the paper grain. Cut faces
//    get a heavier outline so the section reads at a glance.
//  * Wash: colour sampled slightly off-register from the ink, darkened where
//    pigment pools at the edges of washes, granulating in the paper tooth.
//  * Paper: the whole frame, background included, is printed on the paper
//    texture, with a sky wash behind the castle and clouds left bare in it.
export function makePostMaterial(target, paper, camera) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tColor: { value: target.textures[0] },
      tNormal: { value: target.textures[1] },
      tLabel: { value: target.textures[2] },
      tDepth: { value: target.depthTexture },
      tPaper: { value: paper },
      uRes: { value: new THREE.Vector2(1, 1) },
      uPx: { value: 1 },
      uTime: { value: 0 },
      uNear: { value: camera.near },
      uFar: { value: camera.far },
      uPaperCol: { value: new THREE.Color(0xf3ead6) },
      uInk: { value: new THREE.Color(0x2a2018) },
      uInkAmt: { value: 1 },
      uDay: shared.uDay,
      // where the clouds have got to: slid sideways as the camera turns, up and down as it tilts
      uSky: { value: new THREE.Vector2() },
    },
    vertexShader: /* glsl */ `
      out vec2 vUv;
      void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      layout(location = 0) out vec4 oColor;
      in vec2 vUv;
      uniform sampler2D tColor;
      uniform sampler2D tNormal;
      uniform sampler2D tLabel;
      uniform sampler2D tDepth;
      uniform sampler2D tPaper;
      uniform vec2 uRes;
      uniform float uPx;
      uniform float uNear;
      uniform float uFar;
      uniform vec3 uPaperCol;
      uniform vec3 uInk;
      uniform float uInkAmt;
      uniform float uDay;
      uniform float uTime;
      uniform vec2 uSky;

      // (textureLod throughout: none of these has mip levels, and an explicit level needs no screen-space
      // derivative, which Direct3D can only take outside every branch)
      float invDepth(vec2 uv) {
        float d = textureLod(tDepth, uv, 0.0).r;
        float z = uNear * uFar / (uFar - d * (uFar - uNear));
        return 1.0 / z;
      }
      vec4 lab(vec2 uv) { return textureLod(tLabel, uv, 0.0); }
      vec3 nrm(vec2 uv) { return textureLod(tNormal, uv, 0.0).xyz * 2.0 - 1.0; }
      vec4 paperAt(vec2 uv) { return textureLod(tPaper, uv, 0.0); }
      bool isCut(float kind255) {
        float k = floor(kind255 * 255.0 + 0.5);
        return k == 2.0 || k == 13.0 || k == 14.0 || k == 17.0 || k == 7.0;
      }

      void main() {
        vec2 px = 1.0 / uRes;
        // paper lookups are fixed to the screen at a constant physical scale
        vec2 puv = gl_FragCoord.xy / (512.0 * uPx);
        vec4 pap = paperAt(puv);
        vec4 papLo = paperAt(puv * 0.23 + 0.37);
        float grain = pap.r;
        float mott = pap.g;
        float fibre = pap.b;

        // hand wobble for the ink, and an off-register shift for the wash
        // scaled gently on narrow viewports so architectural ink stays fine and crisp on phones
        float narrowScale = smoothstep(500.0, 950.0, uRes.x);
        float wobAmt = mix(1.4, 2.2, narrowScale);
        vec2 wob = (vec2(papLo.g, paperAt(puv * 0.19 + 0.71).g) - 0.5) * wobAmt * uPx * px;
        vec2 uvI = vUv + wob;
        vec2 uvC = vUv + wob * 1.5 + vec2(0.55, -0.35) * uPx * px;

        float th = clamp(mix(0.75, 0.92, narrowScale) * uPx, 0.85, 1.45);
        vec2 dx = vec2(px.x * th, 0.0);
        vec2 dy = vec2(0.0, px.y * th);

        vec4 lC = lab(uvI);
        float has = lC.a;

        // ---- ink: depth second derivative --------------------------------
        float wC = invDepth(uvI);
        float wL = invDepth(uvI - dx), wR = invDepth(uvI + dx);
        float wD = invDepth(uvI - dy), wU = invDepth(uvI + dy);
        float wLD = invDepth(uvI - dx - dy), wRU = invDepth(uvI + dx + dy);
        float wLU = invDepth(uvI - dx + dy), wRD = invDepth(uvI + dx - dy);
        float wMax = max(max(max(wC, wL), max(wR, wD)), wU);
        float d2 = max(max(abs(wL + wR - 2.0 * wC), abs(wD + wU - 2.0 * wC)),
                       max(abs(wLD + wRU - 2.0 * wC), abs(wLU + wRD - 2.0 * wC)) * 0.7);
        float eDepth = smoothstep(0.012, 0.03, d2 / max(wMax, 1e-6));

        // ---- ink: normals, labels & cut faces (skipped on empty sky pixels) -
        float fade = 0.0;
        float eNormal = 0.0;
        float eLabel = 0.0;
        float eCut = 0.0;
        float concN = 0.0;
        if (has > 0.5) {
          vec4 nC4 = textureLod(tNormal, uvI, 0.0);
          vec3 nC = nC4.xyz * 2.0 - 1.0;
          fade = nC4.a;
          vec3 nL = nrm(uvI - dx), nR = nrm(uvI + dx);
          vec3 nD = nrm(uvI - dy), nU = nrm(uvI + dy);
          float nd = max(max(1.0 - dot(nC, nL), 1.0 - dot(nC, nR)),
                         max(1.0 - dot(nC, nD), 1.0 - dot(nC, nU)));
          eNormal = smoothstep(0.18, 0.4, nd);
          // concave corners: neighbouring normals point inward towards each other
          concN = smoothstep(0.15, 0.85, max(0.0, nL.x - nR.x) + max(0.0, nD.y - nU.y));

          vec4 lL = lab(uvI - dx), lR = lab(uvI + dx), lD = lab(uvI - dy), lU = lab(uvI + dy);
          float sameL = float(lL.rg == lC.rg) * float(lR.rg == lC.rg) * float(lD.rg == lC.rg) * float(lU.rg == lC.rg);
          eLabel = (1.0 - sameL) * 0.55;
          if (isCut(lC.b)) {
            vec2 dx2 = dx * 1.65, dy2 = dy * 1.65;
            float notCut = float(!isCut(lab(uvI - dx2).b)) + float(!isCut(lab(uvI + dx2).b))
                         + float(!isCut(lab(uvI - dy2).b)) + float(!isCut(lab(uvI + dy2).b));
            eCut = clamp(notCut, 0.0, 1.0);
          }
        }

        float ink = max(max(eDepth, eNormal * 0.96), max(eLabel, eCut * 1.12));
        // hairline cracks where polygons meet (T-junctions): a pixel much
        // farther than all four neighbours is filled in rather than inked
        float wN = min(min(wL, wR), min(wD, wU));
        float crack = float(wC < wN * 0.97);
        ink *= 1.0 - crack;
        // dry-brush breakup and pressure variation (cut section borders stay slightly more confident)
        float press = mix(0.74, 0.88, eCut) + 0.36 * grain;
        press *= smoothstep(0.16, 0.42, paperAt(puv * 0.5 + 0.13).g + 0.14);
        ink *= clamp(press, 0.0, 1.0);
        ink *= 1.0 - fade * 0.82;
        ink *= uInkAmt;

        // ---- wash ------------------------------------------------------------
        vec3 col = textureLod(tColor, uvC, 0.0).rgb;
        float hasC = lab(uvC).a;
        if (crack > 0.5) {
          vec3 near4 = textureLod(tColor, uvC + dx, 0.0).rgb + textureLod(tColor, uvC - dx, 0.0).rgb
                     + textureLod(tColor, uvC + dy, 0.0).rgb + textureLod(tColor, uvC - dy, 0.0).rgb;
          col = near4 * 0.25;
          hasC = 1.0;
        }
        if (hasC > 0.5) {
          // pigment pooling at the edges of washes (wider-radius edge)
          vec2 r3x = dx * 3.0, r3y = dy * 3.0;
          float wCc = invDepth(uvC);
          float w3L = invDepth(uvC - r3x), w3R = invDepth(uvC + r3x);
          float w3D = invDepth(uvC - r3y), w3U = invDepth(uvC + r3y);
          float invW = 1.0 / max(wCc, 1e-6);
          float w3 = abs(w3L + w3R - 2.0 * wCc) + abs(w3D + w3U - 2.0 * wCc);
          float pool = smoothstep(0.02, 0.09, w3 * invW);
          vec3 cA = textureLod(tColor, uvC + r3x, 0.0).rgb + textureLod(tColor, uvC - r3x, 0.0).rgb
                  + textureLod(tColor, uvC + r3y, 0.0).rgb + textureLod(tColor, uvC - r3y, 0.0).rgb;
          float cdiff = length(col - cA * 0.25);
          pool = max(pool, smoothstep(0.03, 0.12, cdiff));
          col *= 1.0 - pool * 0.13 * (1.0 - fade);

          // soft watercolour wash in concave corners and recesses (reuses the wide depth and normal taps above)
          if (!isCut(lC.b)) {
            float dL = (w3L - wCc) * invW, dR = (w3R - wCc) * invW;
            float dD = (w3D - wCc) * invW, dU = (w3U - wCc) * invW;
            float occ = smoothstep(0.004, 0.04, dL) * (1.0 - smoothstep(0.07, 0.16, dL))
                      + smoothstep(0.004, 0.04, dR) * (1.0 - smoothstep(0.07, 0.16, dR))
                      + smoothstep(0.004, 0.04, dD) * (1.0 - smoothstep(0.07, 0.16, dD))
                      + smoothstep(0.004, 0.04, dU) * (1.0 - smoothstep(0.07, 0.16, dU));
            float cavity = clamp(occ * 0.22 + concN * 0.28, 0.0, 0.45) * (1.0 - fade);
            col = mix(col, col * vec3(0.75, 0.74, 0.80), cavity);
          }

          // granulation: pigment settles into the paper tooth, most in dark washes
          float lum = dot(col, vec3(0.3, 0.55, 0.15));
          col *= 1.0 - (0.5 - grain) * 0.2 * (1.0 - lum * 0.6);
          // light, transparent washes let the paper through
          col = mix(uPaperCol, col, mix(0.96, 0.9, uDay) + 0.04 * mott);
        }

        // ---- sky ---------------------------------------------------------------
        // Paper, with a layered watercolour sky wash: cool twilight slate-indigo at dusk, soft grey-blue
        // autumn morning, luminous cerulean by day; warm apricot-amber horizon glow at dusk, honey-cream
        // atmospheric mist by day. Clouds are paper left bare with sunlit warm rims.
        vec3 bg = uPaperCol;
        float skyBand = smoothstep(0.24, 0.96, vUv.y + (papLo.g - 0.5) * 0.22);
        float zenith = smoothstep(0.45, 0.98, vUv.y);
        vec2 cuv = vec2(vUv.x * uRes.x / uRes.y, vUv.y) * vec2(0.19, 0.38) + uSky + vec2(uTime * 0.0032, 0.0);
        float cl = paperAt(cuv).g * 0.62 + paperAt(cuv * 2.25 + vec2(uTime * 0.002, 0.31)).g * 0.38;
        float cloud = smoothstep(0.47, 0.63, cl);
        // the underside of a cloud takes a little more of the wash
        float under = smoothstep(0.38, 0.49, cl) * (1.0 - cloud);
        float dusk = 1.0 - smoothstep(0.0, 0.42, uDay);
        vec3 duskSky = mix(vec3(0.44, 0.45, 0.58), vec3(0.25, 0.29, 0.46), zenith);
        vec3 mornSky = mix(vec3(0.62, 0.64, 0.70), vec3(0.50, 0.56, 0.66), zenith);
        vec3 daySky = mix(vec3(0.64, 0.78, 0.90), vec3(0.45, 0.66, 0.84), zenith);
        vec3 skyCol = uDay < 0.35
          ? mix(duskSky, mornSky, smoothstep(0.0, 0.35, uDay))
          : mix(mornSky, daySky, smoothstep(0.35, 1.0, uDay));
        float wash = skyBand * mix(0.64, 0.46, uDay) * (1.0 - cloud * mix(0.42, 0.84, uDay)) + under * skyBand * 0.08;
        bg = mix(bg, skyCol, wash);
        // warm atmospheric horizon glow: rich amber-apricot band at dusk, pale sunlit cream mist by day
        float horizon = exp(-pow((vUv.y - 0.36) * 2.6, 2.0));
        bg = mix(bg, vec3(0.96, 0.64, 0.42), horizon * dusk * 0.42);
        bg = mix(bg, vec3(0.99, 0.82, 0.58), cloud * skyBand * dusk * 0.26);
        bg = mix(bg, vec3(0.98, 0.95, 0.88), horizon * uDay * 0.16);
        // faint early-evening stars high in the dusk zenith (only when deeply into dusk)
        float starVis = smoothstep(0.22, 0.0, uDay) * smoothstep(0.62, 0.92, vUv.y) * (1.0 - cloud);
        vec2 sg = floor((vUv * vec2(uRes.x / uRes.y, 1.0) + uSky * 0.5) * 46.0);
        vec2 sf = fract((vUv * vec2(uRes.x / uRes.y, 1.0) + uSky * 0.5) * 46.0) - 0.5;
        float sh = fract(sin(dot(sg, vec2(127.1, 311.7))) * 43758.5453);
        float twinkle = 0.65 + 0.35 * sin(uTime * (1.8 + sh * 3.0) + sh * 40.0);
        float star = step(0.982, sh) * (1.0 - smoothstep(0.05, 0.16, length(sf))) * starVis * twinkle;
        bg = mix(bg, vec3(0.99, 0.95, 0.84), star * 0.72);
        // the wash granulates in the tooth of the paper
        bg *= 1.0 - (0.5 - grain) * 0.13 * wash;
        // where there is no geometry the colour target holds paper plus any
        // smoke or steam drawn over it: carry that across onto the sky wash
        col = mix(bg * (col / uPaperCol), col, hasC);

        // ink over the wash (subtle warm-ink contrast on dusk vs crisp sepia-black by day)
        vec3 inkTint = mix(uInk * vec3(0.88, 0.90, 1.05), uInk, smoothstep(0.0, 0.35, uDay));
        col = mix(col, inkTint, clamp(ink, 0.0, 1.0) * 0.92);

        // paper over everything: mottling and fibres
        col *= 0.955 + 0.07 * mott;
        col *= 1.0 - fibre * 0.07;
        col *= 0.985 + 0.03 * grain;
        // gentle vignette
        vec2 vv = vUv - 0.5;
        col *= 1.0 - dot(vv, vv) * mix(0.46, 0.20, uDay);

        oColor = vec4(col, 1.0);
      }
    `,
  });
}
