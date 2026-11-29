import * as THREE from 'three';
import estampie from './music/estampie.mid?url';
import pastorale from './music/pastorale.mid?url';
import saltarello from './music/saltarello.mid?url';
import { shared, MAX_FIRES } from './render/material.js';
import { LABELS } from './data/labels.js';

// Sound, all synthesised with WebAudio (there are no samples).
//
//  * Music: the three scores in music/ (see scripts/makemusic.mjs), each about
//    three minutes, played in turn on a plucked lute, two recorders, a drone
//    and a tabor with jingles.
//  * The place: wind that rises as the view draws back, birdsong by day,
//    crickets or an owl at dusk, fire that roars and snaps as you come near a
//    hearth, running water by the spring or the pond.
//  * The household: beasts call from where they stand, and work is heard in
//    time with the hands that do it (the smith's hammer, the sawyers' saw, a
//    knife on the dresser board), each placed left or right as it is on
//    screen and fading with its distance from what you are looking at.
//  * The machines: the bell, the portcullises, the well, the tap and the bows
//    (see the play() calls in mech/).
//
// Synth holds every voice and works on any AudioContext, so the voices can be
// rendered offline and measured. Audio runs it for the app: it starts on the
// first click or key press (as browsers insist), follows the camera, and
// keeps the listener's choices (on or off, music, loudness) between visits.

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Standard MIDI file -> { notes: [{ t, dur, ch, n, v }] (seconds), length }. Format 0/1, one tempo. */
export function parseMidi(buf) {
  const d = new DataView(buf);
  let p = 8;
  const ntrk = d.getUint16(p + 2);
  const ppq = d.getUint16(p + 4);
  p += 6;
  let usPerQ = 500000;
  const raw = [];
  for (let k = 0; k < ntrk; k++) {
    const end = p + 8 + d.getUint32(p + 4);
    p += 8;
    let tick = 0;
    let status = 0;
    const vlq = () => {
      let v = 0;
      let b;
      do {
        b = d.getUint8(p++);
        v = (v << 7) | (b & 0x7f);
      } while (b & 0x80);
      return v;
    };
    while (p < end) {
      tick += vlq();
      if (d.getUint8(p) & 0x80) status = d.getUint8(p++);
      const type = status & 0xf0;
      if (status === 0xff) {
        const m = d.getUint8(p++);
        const len = vlq();
        if (m === 0x51) usPerQ = (d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2);
        p += len;
      } else if (status === 0xf0 || status === 0xf7) p += vlq();
      else {
        const a = d.getUint8(p++);
        const b = type === 0xc0 || type === 0xd0 ? 0 : d.getUint8(p++);
        if (type === 0x90 || type === 0x80) raw.push({ tick, ch: status & 15, n: a, v: type === 0x90 ? b : 0 });
      }
    }
    p = end;
  }
  const sec = usPerQ / 1e6 / ppq;
  const open = new Map();
  const notes = [];
  let length = 0;
  for (const e of raw.sort((x, y) => x.tick - y.tick)) {
    const key = e.ch * 128 + e.n;
    if (e.v) open.set(key, e);
    else if (open.has(key)) {
      const o = open.get(key);
      open.delete(key);
      notes.push({ t: o.tick * sec, dur: (e.tick - o.tick) * sec, ch: o.ch, n: o.n, v: o.v / 127 });
      length = Math.max(length, e.tick * sec);
    }
  }
  return { notes: notes.sort((a, b) => a.t - b.t), length };
}

/** Every voice, on one AudioContext. Buses: music, amb (the place), fx (things that happen). */
export class Synth {
  constructor(ctx, dest = ctx.destination) {
    this.ctx = ctx;
    const sr = ctx.sampleRate;
    const gain = (v, to) => {
      const g = ctx.createGain();
      g.gain.value = v;
      if (to) g.connect(to);
      return g;
    };
    // everything meets at the master, and a gentle compressor keeps a busy moment from clipping
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -15;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    comp.connect(dest);
    this.master = gain(1, comp);
    this.music = gain(0.6, this.master);
    this.amb = gain(1, this.master);
    this.fx = gain(1, this.master);
    // a stone room's worth of reverberation, shared by all three
    this.verb = ctx.createConvolver();
    this.verb.buffer = this._impulse(2.3);
    this.verb.connect(gain(0.85, this.master));
    this.music.connect(gain(0.3, this.verb));
    this.fx.connect(gain(0.22, this.verb));
    this.amb.connect(gain(0.08, this.verb));

    // two seconds of noise serve for wind, fire, breath and everything struck or scraped
    this.noise = ctx.createBuffer(1, sr * 2, sr);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    // a recorder's tone: a strong fundamental, the odd harmonics over the even
    this.pipe = ctx.createPeriodicWave(new Float32Array([0, 0, 0, 0, 0, 0, 0]), new Float32Array([0, 1, 0.22, 0.34, 0.05, 0.1, 0.02]));
    this.plucks = new Map();
  }

  /** Decaying noise, darker towards its tail: the impulse response of a vaulted room. */
  _impulse(seconds) {
    const sr = this.ctx.sampleRate;
    const n = Math.floor(sr * seconds);
    const buf = this.ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const x = i / n;
        // one-pole low-pass whose cutoff falls as the tail dies
        const k = 0.75 - 0.6 * x;
        lp += ((Math.random() * 2 - 1) - lp) * k;
        d[i] = lp * Math.pow(1 - x, 2.6) * (i < 220 ? i / 220 : 1);
      }
    }
    return buf;
  }

  // ---- building blocks -----------------------------------------------------------

  /** Where a voice plays into: its own loudness and place between the ears, then a bus. */
  _out(bus, o = {}) {
    const g = this.ctx.createGain();
    g.gain.value = o.gain ?? 1;
    if (o.pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = clamp(o.pan, -1, 1);
      g.connect(p).connect(bus);
    } else g.connect(bus);
    return g;
  }
  _filter(type, f, q, to) {
    const fl = this.ctx.createBiquadFilter();
    fl.type = type;
    fl.frequency.value = f;
    fl.Q.value = q;
    fl.connect(to);
    return fl;
  }
  /** An oscillator sliding from f0 to f1, struck and dying away over dur. */
  _tone(out, t, type, f0, f1, dur, peak, attack = 0.008) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    if (type === 'pipe') o.setPeriodicWave(this.pipe);
    else o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.03);
    return o;
  }
  /** A burst of filtered noise. */
  _burst(out, t, dur, peak, type, f, q = 1, attack = 0.003) {
    const c = this.ctx;
    const s = c.createBufferSource();
    const g = c.createGain();
    s.buffer = this.noise;
    s.loop = true;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(this._filter(type, f, q, g));
    g.connect(out);
    s.start(t, Math.random() * 1.9);
    s.stop(t + dur + 0.03);
  }
  /** Wobble an oscillator's pitch (vibrato): rate in Hz, depth as a fraction of f. */
  _vibrato(o, t, dur, rate, depth, f, after = 0) {
    const c = this.ctx;
    const l = c.createOscillator();
    const g = c.createGain();
    l.frequency.value = rate;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(f * depth, t + after + 0.05);
    l.connect(g).connect(o.frequency);
    l.start(t);
    l.stop(t + dur + 0.05);
  }
  /** A looping bed of filtered noise at nothing; its gain is the return value's `gain` (an AudioParam). */
  bed(bus, type, f, q = 1) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const g = c.createGain();
    g.gain.value = 0;
    const fl = this._filter(type, f, q, g);
    s.connect(fl);
    g.connect(bus);
    s.start(0, Math.random());
    return { gain: g.gain, filter: fl, node: g };
  }

  // ---- music -------------------------------------------------------------------------

  /** A plucked string, by Karplus and Strong's method: a ring of noise, averaged as it goes round. */
  _pluck(n) {
    let p = this.plucks.get(n);
    if (p) return p;
    const sr = this.ctx.sampleRate;
    const f = 440 * 2 ** ((n - 69) / 12);
    const N = Math.max(2, Math.round(sr / f - 0.5));
    const len = Math.floor(sr * 1.7);
    const buf = this.ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const ring = new Float32Array(N);
    // plucked near the bridge: the noise is thinned a little so the note is bright but not harsh
    let s = 0;
    for (let i = 0; i < N; i++) {
      s += ((Math.random() * 2 - 1) - s) * 0.55;
      ring[i] = s;
    }
    // gut strings: the high courses die sooner
    const keep = 0.9965 - 0.0018 * clamp((n - 48) / 30, 0, 1);
    for (let i = 0, k = 0; i < len; i++) {
      const k1 = k + 1 === N ? 0 : k + 1;
      d[i] = ring[k];
      ring[k] = (ring[k] + ring[k1]) * 0.5 * keep;
      k = k1;
    }
    // the whole period is N + 1/2 samples: played a shade fast or slow, the note is in tune
    p = { buf, rate: f / (sr / (N + 0.5)) };
    this.plucks.set(n, p);
    return p;
  }

  /** One note of the score: channel 0 and 3 recorders, 1 lute, 2 drone, 9 tabor. */
  note({ ch, n, v, dur }, t) {
    const c = this.ctx;
    const f = 440 * 2 ** ((n - 69) / 12);
    if (ch === 9) return this.tabor(v, t);
    if (ch === 1) {
      const { buf, rate } = this._pluck(n);
      const s = c.createBufferSource();
      const g = c.createGain();
      s.buffer = buf;
      s.playbackRate.value = rate;
      g.gain.setValueAtTime(0.42 * v, t);
      g.gain.setTargetAtTime(0, t + Math.max(0.5, dur * 1.6), 0.12); // the string is damped a while after its note
      s.connect(this._filter('lowpass', 4200, 0.5, g));
      g.connect(this._out(this.music, { pan: -0.25 }));
      s.start(t);
      s.stop(t + Math.max(0.5, dur * 1.6) + 0.6);
      return;
    }
    if (ch === 2) {
      // drone: two reeds a hair apart, beating slowly
      const out = this._filter('lowpass', 520, 0.8, this._out(this.music));
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.085 * v, t + 0.45);
      g.gain.setValueAtTime(0.085 * v, t + Math.max(0.5, dur - 0.35));
      g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.1);
      g.connect(out);
      for (const cents of [-4, 5]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f * 2 ** (cents / 1200);
        o.connect(g);
        o.start(t);
        o.stop(t + dur + 0.15);
      }
      return;
    }
    // recorder: a breathy start (the chiff), a steady tone, a little vibrato once the note has settled
    const out = this._out(this.music, { pan: ch === 3 ? 0.3 : 0.08 });
    const o = c.createOscillator();
    const g = c.createGain();
    o.setPeriodicWave(this.pipe);
    o.frequency.setValueAtTime(f * 0.985, t);
    o.frequency.linearRampToValueAtTime(f, t + 0.04);
    if (dur > 0.3) this._vibrato(o, t, dur, 5.2, 0.005, f, 0.3);
    const peak = (ch === 3 ? 0.13 : 0.17) * v;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.035);
    g.gain.linearRampToValueAtTime(peak * 0.82, t + 0.12);
    g.gain.setValueAtTime(peak * 0.82, t + Math.max(0.13, dur - 0.04));
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.09);
    o.connect(this._filter('lowpass', 3400, 0.6, g));
    g.connect(out);
    o.start(t);
    o.stop(t + dur + 0.12);
    this._burst(out, t, 0.07, 0.05 * v, 'bandpass', Math.min(6000, f * 2.6), 1.2, 0.006);
    this._burst(out, t, dur + 0.05, 0.012 * v, 'bandpass', Math.min(6000, f * 2), 2, 0.03);
  }

  /** The tabor: a small drum on the strong beats, and jingles with every stroke. */
  tabor(v, t) {
    const out = this._out(this.music, { pan: 0.2 });
    if (v > 0.5) {
      this._tone(out, t, 'sine', 165, 82, 0.2, 0.32 * v, 0.004);
      this._burst(out, t, 0.03, 0.12 * v, 'lowpass', 900, 0.7);
    }
    this._burst(out, t, 0.11, 0.1 * v, 'bandpass', 7400, 1.6);
    this._burst(out, t + 0.012, 0.07, 0.05 * v, 'highpass', 9000, 0.7);
  }

  // ---- things heard about the castle ------------------------------------------------------
  // play(name, { gain, pan, t }) plays one of these; each is written to peak at a few tenths at full gain.

  play(name, o = {}) {
    const fn = VOICES[name];
    if (!fn) return;
    const t = o.t ?? this.ctx.currentTime + 0.005;
    fn(this, this._out(o.bus === 'amb' ? this.amb : this.fx, { ...o, gain: (o.gain ?? 1) * (BALANCE[name] ?? 1) }), t, o);
  }
}

// The voices balanced against one another, from measuring each rendered alone (peaks at full gain ran from 0.02
// for a footstep to 0.85 for the bell): quiet ones brought up, the loudest held back.
const BALANCE = {
  song: 2, lark: 2, chack: 1.8, cricket: 1.8, coo: 1.3,
  cluck: 2, honk: 1.5, bleat: 1.3, moo: 0.6, grunt: 0.75, snort: 1.5, mew: 2.2, squeak: 1.5,
  tink: 1.6, swish: 1.7, saw: 1.5, scrape: 1.8, squirt: 1.3, dice: 1.6, step: 4,
  chain: 3, bell: 0.6, clank: 0.8, pour: 1.5, whoosh: 1.2,
};

const VOICES = {
  // -- fire and weather
  crackle: (s, out, t) => s._burst(out, t, rnd(0.03, 0.07), 0.28, 'bandpass', rnd(1500, 4800), 1),
  ignite: (s, out, t) => {
    s._burst(out, t, 1.4, 0.2, 'lowpass', 700, 0.6, 0.45);
    for (let i = 0; i < 6; i++) s._burst(out, t + rnd(0.2, 1.2), 0.05, 0.14, 'bandpass', rnd(1800, 4200), 1);
  },
  // -- birds and beasts
  song: (s, out, t) => {
    const n = 2 + Math.floor(Math.random() * 4);
    const f = rnd(2700, 4400);
    for (let i = 0; i < n; i++) s._tone(out, t + i * rnd(0.075, 0.12), 'sine', f * rnd(0.85, 1.2), f * rnd(0.7, 1.45), 0.075, 0.05);
  },
  lark: (s, out, t) => {
    // a run of quick rising and falling notes
    for (let i = 0; i < 9; i++) s._tone(out, t + i * 0.055, 'sine', rnd(3200, 5200), rnd(3200, 5200), 0.045, 0.035, 0.005);
  },
  chack: (s, out, t) => {
    const f = s._filter('bandpass', 1700, 1.5, out);
    for (let i = 0; i < (Math.random() < 0.4 ? 2 : 1); i++) {
      s._tone(f, t + i * 0.17, 'sawtooth', rnd(1350, 1600), 850, 0.085, 0.1, 0.004);
      s._burst(out, t + i * 0.17, 0.05, 0.03, 'bandpass', 2400, 1.5);
    }
  },
  coo: (s, out, t) => {
    s._tone(out, t, 'sine', 520, 470, 0.32, 0.06, 0.06);
    s._tone(out, t + 0.42, 'sine', 480, 430, 0.5, 0.06, 0.08);
  },
  owl: (s, out, t) => {
    s._tone(out, t, 'sine', 395, 350, 0.55, 0.07, 0.1);
    for (const [at, d] of [[1.1, 0.12], [1.3, 0.12], [1.5, 0.7]]) s._vibrato(s._tone(out, t + at, 'sine', 385, 345, d, 0.06, 0.04), t + at, d, 9, 0.02, 370);
  },
  cricket: (s, out, t) => {
    const f = rnd(4100, 4600);
    for (let i = 0; i < 14; i++) s._tone(out, t + i * 0.034, 'sine', f, f, 0.024, 0.03, 0.004);
  },
  cluck: (s, out, t) => {
    const f = s._filter('bandpass', 1100, 2, out);
    const n = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) s._tone(f, t + i * rnd(0.13, 0.2), 'square', rnd(520, 660), 390, 0.07, 0.11, 0.005);
  },
  honk: (s, out, t) => {
    const f = s._filter('bandpass', 1500, 4, out);
    for (let i = 0; i < (Math.random() < 0.5 ? 2 : 1); i++) s._tone(f, t + i * 0.24, 'sawtooth', rnd(410, 470), 370, 0.17, 0.22, 0.015);
  },
  bleat: (s, out, t, o) => {
    const f0 = (o.high ? 520 : 400) * rnd(0.9, 1.1);
    const dur = rnd(0.5, 0.8);
    const fl = s._filter('bandpass', 1300, 3, out);
    s._vibrato(s._tone(fl, t, 'sawtooth', f0, f0 * 0.93, dur, 0.24, 0.06), t, dur, 9, 0.06, f0);
  },
  moo: (s, out, t) => {
    const f0 = rnd(98, 118);
    const dur = rnd(1.1, 1.6);
    const fl = s._filter('lowpass', 560, 4, out);
    const o = s._tone(fl, t, 'sawtooth', f0, f0 * 0.86, dur, 0.26, 0.25);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f0 * 1.12, t + dur * 0.35);
    o.frequency.linearRampToValueAtTime(f0 * 0.86, t + dur);
  },
  grunt: (s, out, t) => {
    const fl = s._filter('lowpass', 420, 2, out);
    const n = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < n; i++) {
      s._tone(fl, t + i * 0.15, 'sawtooth', rnd(80, 95), 66, 0.1, 0.3, 0.01);
      s._burst(out, t + i * 0.15, 0.08, 0.05, 'lowpass', 500, 1);
    }
  },
  bark: (s, out, t) => {
    const fl = s._filter('bandpass', 900, 2, out);
    for (let i = 0; i < (Math.random() < 0.6 ? 2 : 1); i++) {
      s._tone(fl, t + i * 0.22, 'sawtooth', rnd(300, 350), 205, 0.1, 0.3, 0.006);
      s._burst(out, t + i * 0.22, 0.06, 0.07, 'bandpass', 1300, 1.2);
    }
  },
  snort: (s, out, t) => {
    s._burst(out, t, 0.3, 0.16, 'bandpass', 380, 0.9, 0.03);
    s._burst(out, t + 0.02, 0.18, 0.05, 'bandpass', 1500, 0.8, 0.02);
  },
  whinny: (s, out, t) => {
    const fl = s._filter('bandpass', 1500, 2, out);
    s._vibrato(s._tone(fl, t, 'sawtooth', 1350, 640, 0.95, 0.13, 0.08), t, 0.95, 11, 0.08, 1000);
  },
  mew: (s, out, t) => {
    const fl = s._filter('bandpass', 1400, 4, out);
    const o = s._tone(fl, t, 'sawtooth', 720, 620, 0.5, 0.1, 0.1);
    o.frequency.setValueAtTime(720, t);
    o.frequency.linearRampToValueAtTime(930, t + 0.2);
    o.frequency.linearRampToValueAtTime(620, t + 0.5);
  },
  squeak: (s, out, t) => {
    for (let i = 0; i < 2; i++) s._tone(out, t + i * 0.07, 'sine', rnd(4800, 5600), 4300, 0.04, 0.04, 0.004);
  },
  // -- work
  anvil: (s, out, t) => {
    s._burst(out, t, 0.012, 0.25, 'highpass', 2500, 0.7, 0.001);
    for (const [f, a, d] of [[2150, 0.1, 0.36], [3320, 0.07, 0.26], [5180, 0.045, 0.16], [870, 0.04, 0.12]]) s._tone(out, t, 'sine', f * rnd(0.99, 1.01), f, d, a, 0.002);
  },
  tink: (s, out, t) => {
    s._tone(out, t, 'sine', rnd(3200, 3700), 3200, 0.07, 0.07, 0.002);
    s._burst(out, t, 0.025, 0.14, 'bandpass', 4200, 1.5, 0.001);
  },
  thock: (s, out, t) => {
    s._burst(out, t, 0.05, 0.26, 'lowpass', 950, 0.8, 0.002);
    s._tone(out, t, 'sine', 250, 160, 0.07, 0.14, 0.003);
  },
  thump: (s, out, t) => s._tone(out, t, 'sine', 125, 70, 0.11, 0.2, 0.01),
  swish: (s, out, t) => s._burst(out, t, 0.24, 0.07, 'bandpass', rnd(1500, 2200), 0.8, 0.07),
  saw: (s, out, t) => {
    s._burst(out, t, 0.6, 0.085, 'bandpass', 2300, 1.3, 0.14);
    s._burst(out, t, 0.6, 0.04, 'bandpass', 3600, 1.2, 0.14);
  },
  scrape: (s, out, t) => s._burst(out, t, 0.5, 0.07, 'bandpass', 900, 0.7, 0.15),
  squirt: (s, out, t) => {
    s._burst(out, t, 0.13, 0.05, 'highpass', 2600, 0.7, 0.02);
    s._tone(out, t + 0.02, 'sine', 920, 880, 0.1, 0.012, 0.01);
  },
  dice: (s, out, t) => {
    let at = t;
    for (let i = 0; i < 4; i++) {
      s._burst(out, at, 0.02, 0.12, 'bandpass', rnd(2400, 3600), 3, 0.001);
      s._tone(out, at, 'sine', rnd(700, 950), 600, 0.025, 0.04, 0.001);
      at += rnd(0.04, 0.11);
    }
  },
  step: (s, out, t) => s._burst(out, t, 0.06, 0.12, 'lowpass', rnd(350, 520), 0.8, 0.004),
  // -- the machines
  creak: (s, out, t) => {
    const fl = s._filter('bandpass', rnd(520, 900), 7, out);
    s._tone(fl, t, 'sawtooth', rnd(58, 90), rnd(70, 120), rnd(0.2, 0.3), 0.5, 0.04);
    s._burst(out, t, 0.2, 0.05, 'bandpass', rnd(150, 300), 5, 0.03);
  },
  /** A struck bell: a few inharmonic partials dying away. */
  bell: (s, out, t) => {
    s._burst(out, t, 0.02, 0.15, 'bandpass', 2600, 1, 0.001);
    for (const [f, a, d] of [[420, 0.5, 2.8], [1000, 0.3, 1.8], [840, 0.22, 2.1], [1134, 0.15, 1.2], [210, 0.25, 3.3], [1680, 0.08, 0.8]]) s._tone(out, t, 'sine', f, f, d, a, 0.004);
  },
  chain: (s, out, t) => {
    for (let i = 0; i < 2; i++) s._burst(out, t + rnd(0, 0.08), 0.03, 0.09, 'bandpass', rnd(3000, 5200), 3, 0.001);
  },
  clank: (s, out, t) => {
    s._tone(out, t, 'sine', 72, 44, 0.55, 0.6, 0.004);
    s._burst(out, t, 0.28, 0.4, 'lowpass', 320, 0.7, 0.002);
    for (const [f, a] of [[610, 0.07], [933, 0.05], [1480, 0.03]]) s._tone(out, t, 'sine', f, f, 0.5, a, 0.002);
    for (let i = 0; i < 7; i++) s._burst(out, t + rnd(0, 0.45), 0.03, 0.1, 'bandpass', rnd(2800, 5000), 3, 0.001);
  },
  splash: (s, out, t) => {
    s._tone(out, t, 'sine', 300, 90, 0.26, 0.16, 0.01);
    s._burst(out, t, 0.55, 0.28, 'bandpass', 1200, 0.6, 0.02);
    s._burst(out, t + 0.03, 0.3, 0.1, 'highpass', 4000, 0.7, 0.02);
  },
  glug: (s, out, t, o) => {
    for (let i = 0; i < (o.n ?? 3); i++) s._tone(out, t + i * rnd(0.19, 0.26), 'sine', rnd(170, 200), rnd(300, 360), 0.09, 0.2, 0.012);
  },
  pour: (s, out, t) => s._burst(out, t, 0.9, 0.08, 'bandpass', 2100, 0.9, 0.12),
  twang: (s, out, t) => {
    s._tone(out, t, 'triangle', 196, 172, 0.26, 0.2, 0.002);
    s._burst(out, t, 0.035, 0.1, 'highpass', 2200, 0.7, 0.001);
    s._burst(out, t + 0.03, 0.2, 0.03, 'bandpass', 3200, 2, 0.05); // the arrow going away
  },
  thud: (s, out, t) => {
    s._burst(out, t, 0.09, 0.3, 'lowpass', 520, 0.8, 0.002);
    s._tone(out, t, 'sine', 145, 88, 0.09, 0.18, 0.003);
  },
  /** The camera taking flight: air moving past, no more. */
  whoosh: (s, out, t, o) => s._burst(out, t, o.dur ?? 1.4, 0.045, 'bandpass', 480, 0.5, (o.dur ?? 1.4) * 0.4),
};

// what each beast says and how many times a minute: glossary key -> [voice, rate, loudness, options]
const CALLS = {
  hen: ['cluck', 5, 0.7],
  goose: ['honk', 2.5, 0.8],
  sheep: ['bleat', 2, 0.8],
  goat: ['bleat', 1.6, 0.7, { high: true }],
  cow: ['moo', 1, 0.9],
  pig: ['grunt', 2.5, 0.7],
  hound: ['bark', 0.9, 0.8],
  horse: ['snort', 1.4, 0.8],
  cat: ['mew', 0.35, 0.6],
  rat: ['squeak', 2, 0.5],
};
// Work heard in time with the pose that does it: the pose's own rate (radians a second, as in figure.js), the
// point in its cycle where the blow falls, and whether it sounds on both strokes. The voice may depend on who.
const WORK = {
  chop: { w: 4.5, at: 0.5, voice: (name) => (name === 'smith' ? 'anvil' : /mason/i.test(name) ? 'tink' : 'thock'), gain: 1 },
  knead: { w: 3.2, at: 0.25, voice: () => 'thump', gain: 0.6 },
  scrub: { w: 5, at: 0, both: true, voice: () => 'swish', gain: 0.7 },
  sweep: { w: 3.2, at: 0, both: true, voice: () => 'swish', gain: 0.8 },
  saw: { w: 2.2, at: 0, both: true, voice: () => 'saw', gain: 1 },
  rake: { w: 2.4, at: 0.25, voice: () => 'scrape', gain: 0.8 },
  milk: { w: 6, at: 0, both: true, voice: () => 'squirt', gain: 0.7 },
};

const STORE = 'castle.sound';
const _v = new THREE.Vector3();

export class Audio {
  constructor(app) {
    this.app = app;
    this.site = app.site;
    this.ctx = null;
    this.synth = null;
    this.prefs = { on: true, music: true, vol: 0.7 };
    try {
      Object.assign(this.prefs, JSON.parse(localStorage.getItem(STORE) || '{}'));
    } catch (_) {
      /* private browsing: the defaults will do */
    }
    this.lastCreak = -1;
    this.budget = 0; // one-shots allowed this second, so a crowd of hens cannot swamp everything
    this.sinceTick = 0;

    const start = () => this.prefs.on && this._start();
    window.addEventListener('pointerdown', start, { once: true });
    window.addEventListener('keydown', start, { once: true });
    this.btn = document.getElementById('sound');
    this.musicBtn = document.getElementById('music');
    this.vol = document.getElementById('volume');
    this.btn.addEventListener('click', () => this.toggle());
    this.musicBtn.addEventListener('click', () => this.toggleMusic());
    this.vol.value = String(this.prefs.vol);
    this.vol.addEventListener('input', () => {
      this.prefs.vol = Number(this.vol.value);
      this._apply();
    });
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA)$/.test(e.target?.tagName ?? '')) return;
      if (e.key === 'm') this.toggle();
      if (e.key === 'n') this.toggleMusic();
    });
    // a tab nobody is looking at keeps quiet
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend();
      else if (this.prefs.on) this.ctx.resume();
    });
    this._apply();
  }

  toggle() {
    this.prefs.on = !this.prefs.on;
    if (this.prefs.on) this._start();
    this._apply();
  }
  toggleMusic() {
    this.prefs.music = !this.prefs.music;
    this._apply();
  }

  /** Show the choices on the buttons, set the loudness, and remember them. */
  _apply() {
    const { on, music, vol } = this.prefs;
    this.btn.textContent = on ? 'Sound on' : 'Sound off';
    this.btn.setAttribute('aria-pressed', String(on));
    this.musicBtn.textContent = music ? 'Music on' : 'Music off';
    this.musicBtn.setAttribute('aria-pressed', String(music));
    this.musicBtn.disabled = this.vol.disabled = !on;
    if (this.synth) {
      const t = this.ctx.currentTime;
      // loudness as the ear hears it: the slider squared
      this.synth.master.gain.setTargetAtTime(on ? vol * vol * 1.6 : 0, t, 0.12);
      this.synth.music.gain.setTargetAtTime(music ? 0.6 : 0, t, 0.25);
    }
    try {
      localStorage.setItem(STORE, JSON.stringify(this.prefs));
    } catch (_) {
      /* nowhere to keep them */
    }
  }

  get live() {
    return !!this.synth && this.prefs.on && this.ctx.state === 'running';
  }

  async _start() {
    if (this.ctx) return void this.ctx.resume();
    try {
      const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
      const s = (this.synth = new Synth(ctx));
      s.master.gain.value = 0;
      this._apply();
      // the beds, silent until update() finds a use for them
      this.wind = s.bed(s.amb, 'lowpass', 420, 0.5);
      this.whistle = s.bed(s.amb, 'bandpass', 950, 5);
      this.roar = s.bed(s.amb, 'lowpass', 270, 0.6);
      this.water = s.bed(s.amb, 'bandpass', 1700, 1.1);
      // slow gusts in the wind, and a burble in the water
      const lfo = (rate, depth, param) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = rate;
        g.gain.value = depth;
        o.connect(g).connect(param);
        o.start();
      };
      lfo(0.11, 140, this.wind.filter.frequency);
      lfo(0.07, 180, this.whistle.filter.frequency);
      lfo(3.1, 380, this.water.filter.frequency);
      lfo(0.83, 250, this.water.filter.frequency);
      this._voices();
      // the first tune starts as soon as it is in; the others are fetched behind it
      const load = async (url) => parseMidi(await (await fetch(url)).arrayBuffer());
      const scores = [await load(estampie)];
      this._play(scores);
      for (const url of [pastorale, saltarello]) scores.push(await load(url));
    } catch (e) {
      console.warn('sound unavailable', e);
    }
  }

  /** Who in the castle makes a noise: the beasts by what they are, the workers found as they work. */
  _voices() {
    this.callers = [];
    this.actors = Object.values(this.app.world.cast.actors);
    for (const a of this.actors) {
      let id = a.e.mat?.uniforms?.uLabelOverride?.value;
      if (id === undefined) a.e.root.traverse((o) => (id = id ?? o.material?.uniforms?.uLabelOverride?.value));
      const call = CALLS[LABELS[id]?.key];
      if (call) this.callers.push({ a, call, next: rnd(1, 60 / call[1]) });
    }
  }

  // ---- music ---------------------------------------------------------------

  /** Schedule the tunes a little ahead of the clock, one after another, round and round. */
  _play(scores) {
    const ctx = this.ctx;
    let k = 0; // which tune
    let at = ctx.currentTime + 0.6; // start of the current one
    let i = 0;
    setInterval(() => {
      if (ctx.state !== 'running') return;
      let { notes, length } = scores[k];
      while (at + notes[i].t < ctx.currentTime + 1.5) {
        // (a note already past, after the clock was held up, is let go; with the music off none is made)
        if (this.prefs.music && this.prefs.on && at + notes[i].t > ctx.currentTime - 0.02) this.synth.note(notes[i], Math.max(ctx.currentTime, at + notes[i].t));
        if (++i === notes.length) {
          i = 0;
          at += length + 3; // a breath between tunes
          k = (k + 1) % scores.length; // scores still arriving are simply not reached yet
          ({ notes, length } = scores[k]);
        }
      }
    }, 300);
  }

  // ---- where things are heard from -----------------------------------------------

  /**
   * How loud and how far to one side something at (x, y, z) is. Loudness
   * falls with distance from what the camera is looking at, over a radius that
   * widens as the view draws back: close in you hear the room, from afar a
   * quiet mingling of the whole castle.
   */
  _at(x, y, z) {
    const c = this.app.controls.state;
    const d = Math.hypot(x - c.target.x, y - c.target.y, z - c.target.z);
    const R = 5 + 0.3 * c.dist;
    const near = clamp((70 - c.dist) / 60, 0, 1);
    const gain = (0.3 + 0.7 * near) / (1 + (d / R) * (d / R));
    _v.set(x, y, z).project(this.app.camera);
    const pan = _v.z > 1 ? 0 : clamp(_v.x, -1, 1) * 0.75;
    return { gain, pan };
  }

  /** Play a voice. With `pos` ([x, y, z]) it is placed in the scene; without, it is heard plainly. */
  play(name, o = {}) {
    if (!this.live) return;
    let { gain = 1, pan = 0 } = o;
    if (o.pos) {
      const p = this._at(o.pos[0], o.pos[1], o.pos[2]);
      gain *= p.gain;
      pan = p.pan;
    }
    if (gain < 0.012) return;
    this.synth.play(name, { ...o, gain, pan });
  }

  /** Wood and rope under strain; throttled so a dragged crank sounds continuous. */
  creak() {
    if (!this.live || this.app.time - this.lastCreak < 0.18) return;
    this.lastCreak = this.app.time;
    this.play('creak', { gain: 0.5 });
  }

  // one of the many small sounds, if this second's allowance is not spent
  _some(name, pos, gain, opts) {
    if (this.budget < 1) return;
    const p = this._at(pos.x, pos.y + 1, pos.z);
    if (p.gain * gain < 0.02) return;
    this.budget--;
    this.synth.play(name, { ...opts, gain: p.gain * gain, pan: p.pan });
  }

  update(dt) {
    if (!this.live) return;
    const app = this.app;
    const t = app.time;
    const s = this.synth;
    const now = this.ctx.currentTime;
    const day = shared.uDay.value;
    const c = app.controls.state;
    const cam = app.camera.position;
    this.budget = Math.min(7, this.budget + dt * 7);

    // work, in time with the hands: every frame, as the blow must fall on the beat
    const following = app.following;
    for (const a of this.actors) {
      if (a.interrupt || a.override) continue;
      const st = a.steps[a.i];
      const w = !st.go && WORK[st.pose];
      if (w) {
        const n = Math.floor(((t * w.w) / TAU - w.at) * (w.both ? 2 : 1));
        if (a._beat !== undefined && n !== a._beat) this._some(w.voice(a.name ?? ''), a.e.root.position, w.gain);
        a._beat = n;
      } else a._beat = undefined;
      // the footsteps of whoever you are following
      if (a === following && a.walking && a.e.j) {
        const n = Math.floor(a.phase / Math.PI);
        if (a._foot !== undefined && n !== a._foot) this.play('step', { pos: a.e.root.position.toArray(), gain: 0.9 });
        a._foot = n;
      }
    }

    // the rest a few times a second
    this.sinceTick += dt;
    if (this.sinceTick < 0.12) return;
    const step = this.sinceTick;
    this.sinceTick = 0;

    // wind: more of it the farther back and the higher up the view is
    const far = clamp((c.dist - 12) / 110, 0, 1);
    const high = clamp((cam.y - 6) / 40, 0, 1);
    this.wind.gain.setTargetAtTime(0.015 + 0.045 * far + 0.02 * high, now, 0.6);
    this.whistle.gain.setTargetAtTime(0.01 * high * (0.4 + 0.6 * far), now, 1.2);

    // fire: the nearest hearth roars and snaps
    let fire = 0;
    for (let i = 0; i < MAX_FIRES; i++) {
      const f = shared.uFirePos.value[i];
      if (f.w > 0.2) fire = Math.max(fire, this._at(f.x, f.y, f.z).gain * Math.min(1, f.w));
    }
    this.roar.gain.setTargetAtTime(0.16 * fire, now, 0.4);
    // (snapping thick and fast beside the hearth, a stray crack now and then from across the ward)
    if (Math.random() < step * 28 * fire * fire) s.play('crackle', { gain: 0.25 + 0.75 * fire, pan: rnd(-0.3, 0.3), bus: 'amb' });

    // running water, where the castle has some
    let wet = 0;
    for (const p of this.site.sounds?.water ?? []) wet = Math.max(wet, this._at(p[0], p[1], p[2]).gain);
    this.water.gain.setTargetAtTime(0.06 * wet, now, 0.5);

    // the sky: birds by day, and at dusk crickets where the castle has them, an owl now and then
    const out = 0.35 + 0.65 * far;
    const birds = this.site.sounds?.birds ?? ['song'];
    const light = clamp((day - 0.08) / 0.4, 0, 1); // birds from first light on, a grey morning included
    if (Math.random() < step * 0.5 * light * out) {
      s.play(birds[Math.floor(Math.random() * birds.length)], { gain: rnd(0.25, 0.7) * out, pan: rnd(-0.8, 0.8), bus: 'amb' });
    }
    const dusk = clamp((0.2 - day) / 0.2, 0, 1);
    if (this.site.sounds?.crickets && Math.random() < step * 1.6 * dusk) s.play('cricket', { gain: rnd(0.15, 0.4) * dusk, pan: rnd(-0.9, 0.9), bus: 'amb' });
    if (Math.random() < step * 0.035 * dusk) s.play('owl', { gain: 0.35, pan: rnd(-0.7, 0.7), bus: 'amb' });

    // the beasts, each in its own time
    for (const k of this.callers) {
      k.next -= step;
      if (k.next > 0) continue;
      const [voice, rate, gain, opts] = k.call;
      k.next = (60 / rate) * rnd(0.4, 1.6);
      const st = k.a.steps[k.a.i];
      if (st.pose === 'sleep' || st.pose === 'lie') continue;
      // a horse whinnies now and then rather than snorts
      this._some(voice === 'snort' && Math.random() < 0.15 ? 'whinny' : voice, k.a.e.root.position, gain, opts);
    }
  }
}
