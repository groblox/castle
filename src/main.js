import { App } from './app.js';
import { LABELS } from './data/labels.js';

// The drawing needs WebGL 2 (every current browser has it, but it can be switched off, or the graphics driver
// may be on the browser's block list). If it cannot be had, say so rather than leave a blank page.
try {
  const app = new App(document.getElementById('view'));
  // test / debugging hooks
  window.__castle = app;
  window.__labels = LABELS;
} catch (e) {
  console.error(e);
  document.getElementById('loading').classList.add('done');
  const el = document.getElementById('fatal');
  el.innerHTML =
    '<h2>The castle cannot be drawn here</h2><p>This page draws with WebGL 2, which this browser or device would not start. ' +
    'Updating the browser or its graphics driver, or turning on hardware acceleration in the browser’s settings, usually cures it.</p>';
  el.hidden = false;
}
