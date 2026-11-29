// Writes three light medieval pieces of about three minutes each to src/music/:
//   node scripts/makemusic.mjs
// Each is a Standard MIDI file: channel 0 recorder (melody), 3 a second recorder
// (a third below), 1 lute, 2 drone, 9 tambourine. The tunes are built from short
// seeded phrases (a question ending on the fifth, an answer ending on the
// tonic) laid out in the usual dance form A B A C ..., so the same seed always
// gives the same piece. Change a seed to hear a different tune.
import { writeFileSync, mkdirSync } from 'node:fs';

const PPQ = 480;
const E = PPQ / 2; // an eighth note

// ---- MIDI file writing --------------------------------------------------------
const vlq = (n) => {
  const b = [n & 0x7f];
  while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80);
  return b;
};
const u32 = (n) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const u16 = (n) => [n >> 8, n & 255];
const chunk = (id, data) => [...Buffer.from(id), ...u32(data.length), ...data];

/** notes: [tick, length, note, velocity] */
function track(ch, program, notes) {
  const ev = [];
  for (const [t, len, n, v] of notes) ev.push([t, 1, n, v], [t + len, 0, n, 0]);
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // offs before ons on a tie
  const out = [0, 0xc0 | ch, program];
  let last = 0;
  for (const [t, on, n, v] of ev) {
    out.push(...vlq(t - last), (on ? 0x90 : 0x80) | ch, n, v);
    last = t;
  }
  out.push(0, 0xff, 0x2f, 0);
  return out;
}

// ---- a seeded generator --------------------------------------------------------
function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

function build(p) {
  const r = rng(p.seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const scalePc = new Set(p.scale.map((i) => (p.tonic + i) % 12));
  // every note of the mode from C0 up; a position in this list is a "degree"
  const S = [];
  for (let n = 24; n < 100; n++) if (scalePc.has(n % 12)) S.push(n);
  const idx = (midi) => S.indexOf(midi);
  const nearest = (midi) => S.reduce((b, n, i) => (Math.abs(n - midi) < Math.abs(S[b] - midi) ? i : b), 0);
  const T = nearest(p.tonic); // the tonic, in the melody's octave
  const mod7 = (x) => ((x % 7) + 7) % 7;
  // a chord is named by its root's degree above the tonic (0 = tonic chord)
  const rootIdx = (deg) => T + deg;

  /** one phrase: nBars of melody ending on `end` (a degree above the tonic); returns bars of [midi, eighths] */
  function phrase(nBars, chords, start, peak, end) {
    const lo = T - 2;
    const hi = T + 9;
    let cur = T + start;
    const bars = [];
    for (let b = 0; b < nBars; b++) {
      const last = b === nBars - 1;
      const cell = last ? [p.bar] : pick(p.cells);
      const goal = cur + (T + peak - cur) * Math.sin(Math.PI * ((b + 1) / nBars) * 0.5);
      const ri = rootIdx(chords[b]);
      const notes = [];
      cell.forEach((len, k) => {
        if (last && k === 0) cur = T + end;
        else if (k === 0 && r() < 0.75) {
          // a strong beat: the nearest chord tone
          const d = [0, -1, 1, -2, 2, -3, 3].find((d) => [0, 2, 4].includes(mod7(cur + d - ri)));
          if (d !== undefined) cur += d;
        } else {
          const up = cur < goal - 1 ? 0.62 : cur > goal + 1 ? 0.3 : 0.5;
          const step = r() < 0.12 ? 0 : r() < 0.2 ? 2 : 1;
          cur += (r() < up ? 1 : -1) * step;
        }
        cur = Math.max(lo, Math.min(hi, cur));
        notes.push([S[cur], len]);
      });
      bars.push(notes);
    }
    return bars;
  }

  /** a period of eight bars: a question to the fifth and an answer home */
  function period(chords, start, peak) {
    const q = phrase(4, chords.slice(0, 4), start, peak, 4);
    const a = phrase(4, chords.slice(4), start, peak, 0);
    // the answer starts as the question did
    for (let b = 0; b < 3; b++) if (r() < 0.8) a[b] = q[b];
    return { mel: [...q, ...a], chords };
  }

  const sec = {};
  for (const [name, o] of Object.entries(p.sections)) {
    if (o.fixed) sec[name] = o.fixed;
    else sec[name] = period(o.chords, o.start, o.peak);
  }

  // ---- arrange ---------------------------------------------------------------
  const mel = [], mel2 = [], lute = [], drone = [], perc = [];
  const bar = p.bar * E;
  let n = 0;
  const bass = (deg) => S[T + deg - 14]; // two octaves under the melody
  const chordTones = (deg) => [S[T + deg - 7], S[T + deg - 7 + 4], S[T + deg], S[T + deg - 7 + 2]]; // root, fifth, octave, third
  const place = (t0, deg, level) => {
    const ct = chordTones(deg);
    p.lute.forEach((k, i) => lute.push([t0 + i * E, E * 2, ct[k], i % 3 ? 50 : 68]));
    drone.push([t0, bar, bass(deg), 46], [t0, bar, S[idx(bass(deg)) + 4], 32]);
    if (level >= 1) p.perc.forEach(([off, v]) => perc.push([t0 + off * E, E, 54, v]));
  };
  // intro: two bars of lute, drone and tambourine on the tonic
  for (let i = 0; i < 2; i++) place(n++ * bar, 0, 1);
  const seen = {};
  p.form.forEach((name, form) => {
    const s = sec[name];
    const again = (seen[name] = (seen[name] ?? -1) + 1); // how many times this section has been heard
    s.mel.forEach((notes, b) => {
      const t0 = n * bar;
      // some sections give the melody to the lute alone for their first half
      const rest = p.soloFirstHalf?.includes(name) && b < 4 && again === 0;
      let t = t0;
      for (const [m, len] of notes) {
        if (!rest) {
          mel.push([t, len * E - 20, m, again ? 88 : 80]);
          // from the second hearing a second recorder follows a third below
          if (idx(m) >= 2 && (again >= 1 || p.twoVoices?.includes(name))) mel2.push([t, len * E - 20, S[idx(m) - 2], 60]);
        }
        t += len * E;
      }
      place(t0, s.chords[b], again ? 1 : p.perc0 ? 1 : 0);
      n++;
    });
  });
  return { tracks: [mel, mel2, lute, drone, perc], bars: n, seconds: (n * bar * p.usPerQ) / (PPQ * 1e6) };
}

// ---- the three pieces --------------------------------------------------------
const PIECES = [
  {
    file: 'estampie',
    seed: 11,
    tonic: 62, // D dorian, 6/8
    scale: [0, 2, 3, 5, 7, 9, 10],
    bar: 6,
    usPerQ: 700000,
    cells: [[3, 1, 1, 1], [2, 1, 2, 1], [3, 3], [1, 1, 1, 1, 1, 1], [2, 2, 2], [3, 2, 1]],
    lute: [0, 1, 2, 1, 2, 1],
    perc: [[0, 70], [3, 55], [4, 45]],
    soloFirstHalf: ['C'],
    twoVoices: ['B'],
    sections: {
      // the tune that began it all, kept as written
      A: { fixed: {
        mel: [[[74, 3], [77, 1], [76, 1], [74, 1]], [[72, 3], [74, 2], [72, 1]], [[69, 3], [72, 1], [71, 1], [69, 1]], [[67, 3], [69, 3]],
          [[74, 3], [77, 1], [79, 1], [77, 1]], [[76, 3], [74, 1], [72, 1], [76, 1]], [[74, 2], [72, 1], [71, 2], [69, 1]], [[74, 6]]],
        chords: [0, -1, 4, 3, 0, -1, 4, 0],
      } },
      B: { fixed: {
        mel: [[[81, 3], [79, 1], [77, 1], [79, 1]], [[81, 3], [77, 3]], [[79, 3], [76, 1], [77, 1], [79, 1]], [[76, 3], [74, 3]],
          [[77, 3], [76, 1], [74, 1], [72, 1]], [[71, 3], [72, 1], [74, 1], [76, 1]], [[77, 1], [76, 1], [74, 1], [72, 1], [71, 1], [69, 1]], [[74, 6]]],
        chords: [2, -1, 3, 0, 2, 3, 4, 0],
      } },
      C: { chords: [0, 2, 3, 4, 0, -1, 4, 0], start: 2, peak: 6 },
      D: { chords: [5, 3, 0, -1, 5, 3, 4, 0], start: 0, peak: 5 },
    },
    form: ['A', 'B', 'A', 'C', 'B', 'D', 'A', 'C', 'D', 'B', 'A'],
  },
  {
    file: 'pastorale',
    seed: 27,
    tonic: 64, // E phrygian, 4/4: slow, a little Andalusian
    scale: [0, 1, 3, 5, 7, 8, 10],
    bar: 8,
    usPerQ: 910000,
    cells: [[4, 2, 2], [2, 2, 2, 2], [3, 1, 2, 2], [4, 4], [2, 1, 1, 2, 2], [6, 2]],
    lute: [0, 1, 2, 1, 0, 1, 2, 3],
    perc: [[0, 55], [4, 40]],
    soloFirstHalf: ['B'],
    twoVoices: ['A'],
    sections: {
      A: { chords: [0, 1, 0, 6, 0, 1, 6, 0], start: 4, peak: 7 },
      B: { chords: [3, 2, 0, 1, 3, 2, 1, 0], start: 2, peak: 5 },
      C: { chords: [5, 3, 5, 4, 5, 3, 1, 0], start: 0, peak: 6 },
    },
    form: ['A', 'B', 'A', 'C', 'B', 'A'],
  },
  {
    file: 'saltarello',
    seed: 42,
    tonic: 67, // G mixolydian, 3/4: the lively one
    scale: [0, 2, 4, 5, 7, 9, 10],
    bar: 6,
    usPerQ: 540000,
    cells: [[2, 2, 2], [4, 2], [3, 1, 2], [2, 1, 1, 2], [1, 1, 1, 1, 2], [2, 4]],
    lute: [0, 1, 2, 1, 2, 3],
    perc: [[0, 75], [2, 50], [4, 50]],
    perc0: true,
    soloFirstHalf: ['C'],
    twoVoices: ['B'],
    sections: {
      A: { chords: [0, 6, 0, 3, 0, 6, 4, 0], start: 0, peak: 5 },
      B: { chords: [3, 0, 4, 0, 3, 0, 4, 0], start: 2, peak: 7 },
      C: { chords: [5, 6, 0, 3, 5, 6, 4, 0], start: 4, peak: 6 },
      D: { chords: [0, 3, 0, 6, 0, 3, 6, 0], start: 1, peak: 4 },
    },
    form: ['A', 'B', 'A', 'C', 'D', 'B', 'A', 'C', 'B', 'D', 'A', 'C', 'B', 'A'],
  },
];

mkdirSync(new URL('../src/music/', import.meta.url), { recursive: true });
for (const p of PIECES) {
  const { tracks, bars, seconds } = build(p);
  const [mel, mel2, lute, drone, perc] = tracks;
  const tempo = [0, 0xff, 0x51, 3, (p.usPerQ >> 16) & 255, (p.usPerQ >> 8) & 255, p.usPerQ & 255, 0, 0xff, 0x2f, 0];
  const trk = [tempo, track(0, 74, mel), track(3, 74, mel2), track(1, 24, lute), track(2, 70, drone), track(9, 0, perc)];
  const file = [...chunk('MThd', [...u16(1), ...u16(trk.length), ...u16(PPQ)]), ...trk.flatMap((t) => chunk('MTrk', t))];
  writeFileSync(new URL(`../src/music/${p.file}.mid`, import.meta.url), Buffer.from(file));
  const ns = mel.map((x) => x[2]);
  console.log(`${p.file}.mid: ${bars} bars, ${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}, ${file.length} bytes, melody ${Math.min(...ns)}-${Math.max(...ns)}, ${mel.length} melody notes`);
}
