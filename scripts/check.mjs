// Build-and-render smoke test.
//   node scripts/check.mjs [--no-build] [--gpu] [--out DIR] [--shots overview,kitchen,...] [--eval "js"]
//   node scripts/check.mjs --all [--no-build] [--gpu] [--out DIR]
// Builds with Vite, serves the build, opens it in headless Chromium, waits for
// the first frames, saves screenshots and fails on any console error or page
// error, saying where it was when the error came. --all goes through every
// castle: the overview, every room, and every control of every mechanism (hold
// buttons are pressed and let go). By default it draws with software WebGL
// (SwiftShader), which is the same everywhere; --gpu uses the machine's own
// graphics instead, which on Windows means Direct3D, the one backend that has
// refused shaders the others accepted (see "Direct3D" in HANDOFF.md). Run it
// both ways before a release, and --gpu fails if the browser turns out to be
// drawing in software after all. The browser is Playwright's Chromium where
// there is one, else the Chrome or Edge installed on the machine.
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { SITES } from '../src/site.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const has = (name) => args.includes(name);
const all = has('--all');
if (all) {
  const clash = ['--shots', '--query', '--eval', '--probe'].filter(has);
  if (clash.length) {
    console.error(`check failed: --all visits everything itself, so it does not take ${clash.join(', ')}`);
    process.exit(1);
  }
}
const out = resolve(opt('--out', '.shots'));
const shotsArg = opt('--shots', 'overview');
const shots = shotsArg.split(shotsArg.includes('@@') ? '@@' : ',').filter(Boolean);
const extra = opt('--eval', '');
const width = Number(opt('--w', 1440));
const height = Number(opt('--h', 900));
mkdirSync(out, { recursive: true });

if (!has('--no-build')) execSync('npx vite build', { stdio: 'inherit' });

// a port the system says is free, so that two checks (or a dev server) never meet
const port = await new Promise((res, rej) => {
  const s = createServer();
  s.on('error', rej);
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => res(port));
  });
});
// (vite's own script run with this node, not through npx: one process, which can be stopped on any system)
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
process.on('exit', () => server.kill()); // however this script ends
const serverGone = new Promise((res) => server.once('exit', res));
server.stderr.on('data', (d) => process.stderr.write(d));
await new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error('preview server did not start')), 20000);
  server.once('exit', (c) => rej(new Error(`preview server exited with code ${c}`)));
  server.stdout.on('data', (d) => {
    if (String(d).includes('http')) {
      clearTimeout(to);
      res();
    }
  });
});

// --chrome PATH names the browser to use (a Chromium unpacked somewhere Playwright does not look)
const exe = [opt('--chrome', ''), '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium/chrome-linux/chrome'].find((p) => p && existsSync(p));
const glArgs = has('--gpu') ? ['--ignore-gpu-blocklist', '--enable-webgl'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'];
let browser = null;
// Playwright's own Chromium (by path where it was unpacked for us, or its default), then whatever is installed.
// Its default for headless is a cut-down shell that only draws in software, so --gpu asks for the whole browser.
const own = has('--gpu') ? { channel: 'chromium' } : {};
for (const how of [exe && { executablePath: exe }, exe ? null : own, { channel: 'chrome' }, { channel: 'msedge' }]) {
  if (!how) continue;
  try {
    browser = await chromium.launch({ ...how, args: glArgs });
    console.log(`browser: ${how.executablePath ?? (how.channel && how.channel !== 'chromium' ? how.channel : "Playwright's Chromium")} ${browser.version()}`);
    break;
  } catch (_) {
    /* not there: try the next */
  }
}
if (!browser) {
  console.error('check failed: no Chromium, Chrome or Edge to run (npx playwright-core install chromium)');
  process.exit(1);
}
const page = await browser.newPage({ viewport: { width, height } });
const errors = [];
const warnings = [];
let where = 'starting'; // what the check is doing, to say so when something goes wrong
let onError = null;
const complain = (text) => {
  errors.push(`[${where}] ${text}`);
  onError?.();
};
page.on('console', (m) => {
  if (m.type() === 'error') complain(m.text());
  else if (m.type() === 'warning') warnings.push(m.text());
});
page.on('pageerror', (e) => complain(`pageerror: ${e.message}`));
page.on('crash', () => complain('the page crashed'));

/** Let the app draw: its frame loop has run with whatever was just changed. */
const frames = () => page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res()))));
const stopOnError = () => {
  if (errors.length) throw new Error('the page reported an error');
};
/** One named step: do it, let it be drawn, and stop at once if anything complained. */
async function step(name, fn) {
  where = name;
  const result = await fn();
  await frames();
  stopOnError();
  return result;
}

const slug = (s) => s.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 60);
async function shoot(name) {
  const file = `${out}/${slug(name)}.png`;
  await page.screenshot({ path: file, timeout: 300000 });
  console.log('shot:', file);
}

/** Open the page and wait until the castle is up (or has said why not). */
async function load(query) {
  await page.goto(`http://127.0.0.1:${port}/${query}`, { waitUntil: 'load' });
  const failed = new Promise((_, rej) => {
    onError = () => rej(new Error('the castle did not come up'));
    if (errors.length) onError();
  });
  await Promise.race([page.waitForFunction(() => window.__castle && window.__castle.ready, null, { timeout: 300000 }), failed]);
  onError = null;
  await page.waitForTimeout(1500);
  if (extra) console.log('eval:', JSON.stringify(await page.evaluate(extra)));
  // what is drawing, the draw calls and triangles of the scene pass, and how long the page took to come up
  const info = await page.evaluate(() => {
    const a = window.__castle;
    const gl = a.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const at = (n) => Math.round(performance.getEntriesByName(n)[0]?.startTime ?? -1);
    return {
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      triangles: a.world.triangles,
      calls: a.pipeline.calls,
      tris: a.pipeline.tris,
      lights: a.pipeline.lights,
      programs: a.renderer.info.programs.length,
      ms: { built: at('castle-built'), compiled: at('castle-compiled'), ready: at('castle-ready') },
      lost: gl.isContextLost(),
    };
  });
  console.log('scene:', JSON.stringify(info));
  if (info.lost) throw new Error('the WebGL context was lost (a shader the graphics backend would not compile?)');
  if (has('--gpu') && /swiftshader/i.test(info.renderer)) throw new Error('--gpu was asked for, but the browser is drawing in software (SwiftShader)');
  stopOnError();
}

// ---- the full sweep (--all) ----

const HOLD = 35; // simulated seconds a hold button is held: enough to wind the well bucket all the way up
const SETTLE = 10; // and then given for whatever was started to happen
const simulate = (seconds) => page.evaluate((s) => window.__castle.simulate(s, 1 / 20), seconds);

/**
 * Work a mechanism through its panel, as a visitor would, until every control
 * it offers has been used, in both senses where the label changes ("Open…",
 * "Close…"). A control that is greyed out is waited for, and then reached by
 * using others again; one that never comes free is a failure.
 */
async function operate(castle, { id, name }) {
  const at = `${castle} > mechanism "${name}" (${id})`;
  await step(`${at} > open its panel`, () =>
    page.evaluate((id) => {
      const a = window.__castle;
      const m = a.mechs[id];
      if (m.room) a.focusRoom(m.room, { instant: true, keepPanel: true });
      a.settle();
      a.panel.showMech(m);
    }, id),
  );
  const seen = new Set();
  const used = new Set(); // control ids pressed
  const faces = new Set(); // ids with the labels they had when pressed (counters aside)
  const face = (c) => `${c.id}: ${c.label.replace(/\d+/g, '#')}`;
  const unused = () => [...seen].filter((i) => !used.has(i));
  let waits = 0;
  let again = 0;
  let presses = 0;
  for (let turn = 0; ; turn++) {
    where = `${at} > read its controls`;
    const controls = await page.evaluate((id) => {
      const hold = new Set(window.__castle.mechs[id].controls().filter((c) => c.hold).map((c) => c.id));
      return [...document.querySelectorAll('#panel-body .mech-controls button[data-id]')].map((b) => ({ id: b.dataset.id, label: b.textContent, enabled: !b.disabled, hold: hold.has(b.dataset.id) }));
    }, id);
    if (!controls.length) throw new Error('its panel shows no controls');
    for (const c of controls) seen.add(c.id);
    const open = controls.filter((c) => c.enabled);
    let c = open.find((c) => !used.has(c.id)) ?? open.find((c) => !faces.has(face(c)));
    if (!c && !unused().length) break;
    if (turn >= 60) throw new Error(`never came free: ${unused().join(', ')}`);
    if (!c) {
      if (waits < 3) {
        waits++;
        await step(`${at} > wait`, () => simulate(SETTLE));
        continue;
      }
      if (!open.length) throw new Error(`every control stayed greyed out; not used: ${unused().join(', ')}`);
      c = open[again++ % open.length]; // change the state, taking them in turn
    }
    waits = 0;
    await step(`${at} > ${c.hold ? 'hold' : 'press'} "${c.label}" (${c.id})`, async () => {
      await page.evaluate(
        ({ id, hold }) => {
          const a = window.__castle;
          const b = document.querySelector(`#panel-body .mech-controls button[data-id="${id}"]`);
          if (!hold) return b.click();
          b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
          if (a.panel.holding?.id !== id) throw new Error('the button did not take hold');
        },
        { id: c.id, hold: c.hold },
      );
      if (c.hold) {
        await frames(); // drawn by the app's own loop while held
        await simulate(HOLD);
        await page.evaluate(() => {
          window.dispatchEvent(new PointerEvent('pointerup'));
          if (window.__castle.panel.holding) throw new Error('the button did not let go');
        });
      }
      await simulate(SETTLE);
    });
    presses++;
    used.add(c.id);
    faces.add(face(c));
  }
  await step(`${at} > screenshot`, () => shoot(`${castle}-mech-${id}`));
  console.log(`ok: ${at}: ${used.size} controls (${[...used].join(', ')}), ${presses} presses`);
  return presses;
}

async function sweep() {
  const total = { castles: 0, rooms: 0, mechanisms: 0, controls: 0, presses: 0 };
  const t0 = Date.now();
  for (const { id: castle } of SITES) {
    console.log(`\n== ${castle}`);
    await step(`${castle} > page load`, () => load(`?castle=${castle}`));
    await step(`${castle} > overview`, async () => {
      await page.evaluate(() => {
        window.__castle.overview({ instant: true });
        window.__castle.settle();
      });
      await frames();
      await shoot(`${castle}-overview`);
    });
    const { rooms, mechs } = await page.evaluate(() => {
      const a = window.__castle;
      // so that an error thrown inside a mechanism names it, even from the frame loop during another step
      for (const [id, m] of Object.entries(a.mechs)) {
        for (const k of ['controls', 'status', 'act', 'update']) {
          const f = m[k];
          m[k] = function (...args) {
            try {
              return f.apply(this, args);
            } catch (e) {
              e.message = `in mechanism "${id}" ${k}(): ${e.message}`;
              throw e;
            }
          };
        }
      }
      return {
        rooms: a.site.ROOMS.map((r) => r.id),
        mechs: Object.values(a.mechs).map((m) => ({ id: m.id, name: m.name })),
      };
    });
    if (!rooms.length || !mechs.length) throw new Error(`${castle} has ${rooms.length} rooms and ${mechs.length} mechanisms: nothing to sweep`);
    for (const room of rooms) {
      await step(`${castle} > room "${room}"`, async () => {
        await page.evaluate((id) => {
          const a = window.__castle;
          a.focusRoom(id, { instant: true });
          a.settle();
          if (a.focus?.id !== id || a.panel.current?.id !== id) throw new Error('the room did not open');
        }, room);
        await frames();
        await shoot(`${castle}-room-${room}`);
      });
      console.log(`ok: ${castle} > room "${room}"`);
    }
    for (const m of mechs) {
      total.presses += await operate(castle, m);
      total.mechanisms++;
      total.controls += await page.evaluate((id) => window.__castle.mechs[id].controls().length, m.id);
    }
    total.castles++;
    total.rooms += rooms.length;
  }
  console.log(`\nsweep passed: ${total.castles} castles, ${total.rooms} rooms, ${total.mechanisms} mechanisms, ${total.controls} controls (${total.presses} presses) in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

// ---- the chosen shots (the default) ----

async function chosenShots() {
  const query = opt('--query', '');
  const at = query || 'default castle';
  await step(`${at} > page load`, () => load(query));
  for (const [i, s] of shots.entries()) {
    await step(`${at} > shot "${s}"`, async () => {
      if (s === 'overview') {
        await page.evaluate(() => window.__castle.overview({ instant: true }));
      } else if (s.startsWith('js:')) {
        await page.evaluate(s.slice(3));
      } else {
        await page.evaluate((id) => window.__castle.focusRoom(id, { instant: true }), s);
      }
      await page.evaluate(() => window.__castle.settle());
      await page.waitForTimeout(900);
      await shoot(s.startsWith('js:') ? `js${i}` : s);
    });
  }
  if (has('--probe')) {
    where = `${at} > probe`;
    await page.evaluate(() => window.__castle.overview({ instant: true }));
    await page.evaluate(() => window.__castle.settle());
    await page.waitForTimeout(600);
    const probe = await page.evaluate(([w, h]) => {
      const a = window.__castle;
      const out = [];
      for (let y = 0.25; y < 0.8; y += 0.1) {
        for (let x = 0.2; x < 0.95; x += 0.1) {
          const p = a.pipeline.pickSync(x * w, y * h);
          const L = window.__labels[p.label];
          out.push(`${x.toFixed(1)},${y.toFixed(2)}: ${L ? L.term + (L.room ? ' [' + L.room + ']' : '') : '-'}`);
        }
      }
      return out;
    }, [width, height]);
    console.log('probe:\n  ' + probe.join('\n  '));
  }
  // frame timing (software rendering, so only indicative)
  where = `${at} > frame timing`;
  const fps = await page.evaluate(
    () =>
      new Promise((res) => {
        let n = 0;
        const t0 = performance.now();
        const f = () => {
          n++;
          if (performance.now() - t0 < 2000) requestAnimationFrame(f);
          else res((n * 1000) / (performance.now() - t0));
        };
        requestAnimationFrame(f);
      }),
  );
  console.log(`fps (${has('--gpu') ? 'gpu' : 'swiftshader'}): ${fps.toFixed(1)}`);
  stopOnError();
}

let code = 0;
try {
  await (all ? sweep() : chosenShots());
} catch (e) {
  console.error(`check failed at ${where}: ${e.message}`);
  code = 1;
  // a picture of how it looked, so that there is something to look at
  await page.screenshot({ path: `${out}/FAILED-${slug(where)}.png`, timeout: 120000 }).catch(() => {});
}
if (warnings.length) console.log('console warnings:\n  ' + [...new Set(warnings)].slice(0, 20).join('\n  '));
if (errors.length) {
  console.error('console errors:\n  ' + [...new Set(errors)].slice(0, 20).join('\n  '));
  code = 1;
} else console.log('no console errors');
await browser.close();
server.kill();
await serverGone;
console.log('preview server stopped');
process.exit(code);
