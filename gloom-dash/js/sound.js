/* Florence's Gloom Dash - sound.js (J5)  ->  window.GD.sound
 *
 * Everything is synthesised with WebAudio at run time: no audio files, no network.
 *
 *   signal path:  voices -> [track bus] -> musicBus -> musicTone(lowpass, pause muffle) -> master
 *                 voices -> sfxBus -------------------------------------------------------> master
 *                 (musicTone and sfxBus each send a little to one shared convolution reverb)
 *                 master(0.5) -> DynamicsCompressor -> tanh soft-clipper (hard ceiling 0.76) -> destination
 *
 *   The synth core takes ANY BaseAudioContext through a "rig" (buses + shared noise/IR buffers), so the same code
 *   renders offline for tests: GD.sound._render('winter', 20, 44100) -> Promise<AudioBuffer>.
 *
 *   Music = a look-ahead step sequencer (16th-note grid). Tracks are compact data: melody and harmony are tiny
 *   text notations (see parseSeq / parseHarm) so the tunes are easy to read and tweak.
 *
 *   Tunes (all public domain, re-harmonised in minor keys; the notes are the `mel` strings in TRACKS below):
 *     winter  Jingle Bells + Deck the Halls, G minor        spring  Vivaldi "Spring" (Allegro) motif, E minor
 *     summer  Vivaldi "Summer" (Presto) storm figures, G minor     autumn  Grieg "In the Hall of the Mountain King", B minor
 *     finale  We Wish You a Merry Christmas, triumphant major (key lift)    menu / dance / over: original.
 */
(function () {
  'use strict';

  var GD = window.GD = window.GD || {};
  var AC = window.AudioContext || window.webkitAudioContext;
  var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;

  var MASTER = 0.5, MUSIC_LEVEL = 0.62, SFX_LEVEL = 0.95;
  var AHEAD = 0.15, TICK_MS = 25;            // scheduler look-ahead (s) and timer period
  var MAX_VOICES = 24, SFX_VOICES = 36;      // simultaneous voice caps (music / sfx)
  var SPB = 4;                               // sequencer steps per beat (16th grid)
  var COUNT_IN = 4;

  /* ------------------------------------------------------------------ small helpers */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function sstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  function nowMs() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var CLIP_CURVE = (function () {
    var n = 2048, c = new Float32Array(n), i, x;
    for (i = 0; i < n; i++) { x = i * 2 / (n - 1) - 1; c[i] = Math.tanh(x); }
    return c;
  })();

  /* ------------------------------------------------------------------ notation */
  var PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function noteNum(s) {
    var m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(s);
    if (!m) return null;
    return 12 * (parseInt(m[3], 10) + 1) + PC[m[1].toUpperCase()] + (m[2] === '#' ? 1 : (m[2] === 'b' ? -1 : 0));
  }
  /* "E5:1 G5 B5:.5 r:2 @-12 ..."  note[:beats]  (duration sticks until changed)  r = rest  @n = transpose n semitones
   * suffix ! = accent, ~ = soft. '|' is ignored (bar lines for humans). */
  function parseSeq(str, defDur) {
    var toks = String(str || '').replace(/\|/g, ' ').split(/\s+/), b = 0, dur = defDur || 1, tr = 0, out = [], i, tok, parts, name, v, m;
    for (i = 0; i < toks.length; i++) {
      tok = toks[i];
      if (!tok) continue;
      if (tok.charAt(0) === '@') { tr = parseFloat(tok.slice(1)) || 0; continue; }
      parts = tok.split(':'); name = parts[0];
      if (parts.length > 1 && parts[1] !== '') dur = parseFloat(parts[1]);
      v = 1;
      if (name.slice(-1) === '!') { v = 1.3; name = name.slice(0, -1); }
      else if (name.slice(-1) === '~') { v = 0.65; name = name.slice(0, -1); }
      if (name === 'r' || name === '.') { b += dur; continue; }
      m = noteNum(name);
      if (m === null) throw new Error('[GD.sound] bad note "' + tok + '"');
      out.push({ b: b, m: m + tr, d: dur, v: v });
      b += dur;
    }
    return { ev: out, len: b };
  }
  var QUAL = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], m7: [0, 3, 7, 10], M7: [0, 4, 7, 11], dim: [0, 3, 6], '5': [0, 7] };
  /* "Gm Gm D7:2 @2 Am" chord[:beats] (default one bar). Returns chords with root pitch class + intervals. */
  function parseHarm(str, bar) {
    var toks = String(str || '').split(/\s+/), b = 0, tr = 0, out = [], i, tok, parts, m, pc, q;
    for (i = 0; i < toks.length; i++) {
      tok = toks[i];
      if (!tok || tok === '|') continue;
      if (tok.charAt(0) === '@') { tr = parseFloat(tok.slice(1)) || 0; continue; }
      parts = tok.split(':');
      m = /^([A-G])([#b]?)(.*)$/.exec(parts[0]);
      if (!m || QUAL[m[3]] === undefined) throw new Error('[GD.sound] bad chord "' + tok + '"');
      pc = (PC[m[1]] + (m[2] === '#' ? 1 : (m[2] === 'b' ? -1 : 0)) + tr + 120) % 12;
      q = QUAL[m[3]];
      var len = parts.length > 1 ? parseFloat(parts[1]) : bar;
      out.push({ b: b, len: len, pc: pc, iv: q, name: parts[0] });
      b += len;
    }
    return { ch: out, len: b };
  }

  /* ------------------------------------------------------------------ tracks (data) */
  /* Fields: bpm, bar (beats), loop, mel (celesta/music-box line), harm (one chord per bar), trem (repeating 16ths),
   * bassPat [[stepInBar, degree r|t|f|7|o, vel, beats]], drums {k,h,s,b} 16-step-per-bar strings (x X o g .),
   * snare kind, arp {every,pat,oct,gate}, stab {steps}, gates {h,s,b,arp,pad} (intensity at which a layer fades in). */
  var JINGLE = 'Bb4:1 Bb4 Bb4:2 | Bb4:1 Bb4 Bb4:2 | Bb4:1 D5 G4:1.5 A4:.5 | Bb4:4 | ' +
    'C5:1 C5 C5:1.5 C5:.5 | C5:1 Bb4 Bb4 Bb4:.5 Bb4 | A4:1 A4 Bb4 A4 | G4:4 | ';
  var DECK = 'G4:1.5 F4:.5 Eb4:1 D4:1 | C4:1 D4 Eb4 C4 | D4:1 Eb4 F4 D4 | Eb4:1.5 D4:.5 C4:2 | ';
  var DECK_UP = 'G5:1.5 F5:.5 Eb5:1 D5:1 | C5:1 D5 Eb5 C5 | D5:1 Eb5 F5 D5 | Eb5:1.5 D5:.5 G4:2';

  var SPRING_A = 'E5:.5 G5 G5 G5 F#5:.25 E5 B5:1.5 | B5:.25 A5 G5:.5 G5 G5 F#5:.25 E5 B5:1.5 | ' +
    'B5:.25 A5 G5:.5 A5:.25 B5 A5:.5 G5 F#5 D#5 B4';

  var SUMMER_RUN_UP1 = 'r:.25 A4:.25 Bb4 C5 D5 E5 F#5 G5 A5 r:.75 | ';
  var SUMMER = 'G5:3 F5:3 Eb5:3 D5:3 | D6:.25 C6 Bb5 A5 G5 F#5 E5 D5 C5 Bb4 A4 G4 | G4:1 | ' +
    SUMMER_RUN_UP1 +
    'r:.25 Bb4:.25 C5 D5 Eb5 F#5 G5 A5 Bb5 r:.75 | ' +
    'r:.25 D5:.25 E5 F#5 G5 A5 Bb5 C6 D6 r:.75 | ' +
    SUMMER_RUN_UP1 +
    'Bb5:.25 G5 D5 Bb4 Bb5 G5 D5 Bb4 Bb5 G5 D5 Bb4 | G4:1';

  var MK_A = 'B3:.5 C#4 D4 E4 F#4 D4 F#4:1 F4:.5 C#4 F4:1 E4:.5 C4 E4:1 | ' +
    'B3:.5 C#4 D4 E4 F#4 D4 F#4 B4 A4 F#4 D4 F#4 A4:2 | ';
  var MK_B = 'F#4:.5 G#4 A#4 B4 C#5 A#4 C#5:1 D5:.5 A#4 D5:1 C#5:.5 A#4 C#5:1 | ' +
    'F#4:.5 G#4 A#4 B4 C#5 A#4 C#5:1 D5:.5 A#4 D5:1 C#5:2';

  var WISH = 'r:2 D4:1 | G4:1 G4:.5 A4 G4 F#4 | E4:1 E4 E4 | A4:1 A4:.5 B4 A4 G4 | F#4:1 D4 D4 | ' +
    'B4:1 B4:.5 C5 B4 A4 | G4:1 E4 D4:.5 D4 | E4:1 A4 F#4 | G4:3 | ';

  var DANCE_MEL = 'E5:.5 G5 B5:1 A5:.5 G5 E5:1 | E5:.5 G5 B5:1 D6:1 B5:1 | C6:.5 B5 G5:1 E5:.5 G5 B5:1 | C6:1 G5 E5:2 | ' +
    'A5:.5 C6 E6:1 D6:.5 C6 A5:1 | A5:.5 C6 E6:1 G6:1 E6:1 | D#6:.5 F#6 B6:1 A6:.5 F#6 D#6:1 | B5:1 A5:.5 G5 F#5:1 D#5:1';

  var TRACKS = {
    menu: {
      bpm: 68, bar: 3, loop: true, melVol: 0.9, timbre: 'box', gain: 0.95,
      mel: 'B4:1 E5 G5 | F#5:2 E5:1 | A4:1 C5 E5 | D#5:2 B4:1 | C5:1 E5 G5 | B4:2 D5:1 | F#5:1 D#5 B4 | E5:3 | ' +
        'E5:1 G5 B5 | A5:2 G5:1 | C6:1 A5 E5 | F#5:2 D#5:1 | G5:1 E5 C5 | D5:1 B4 G4 | A4:1 D#5 F#5 | E5:2 r:1',
      harm: 'Em Em Am B7 C G B7 Em Em Em Am B7 C G B7 Em',
      bassPat: [[0, 'r', 0.8, 2], [4, 't', 0.35, 0.5], [8, 'f', 0.35, 0.5]],
      drums: { k: 'x...........' }, kvol: 0.28,
      arp: { every: 2, pat: [0, 1, 2, 1], oct: 1, vol: 0.12, gate: 0.5 },
      gates: { pad: 0, h: 0.4, s: 2, b: 0.4 }, padVol: 0.06
    },
    winter: {
      bpm: 108, bar: 4, loop: true, melVol: 1, timbre: 'box',
      mel: JINGLE + DECK + DECK_UP,
      harm: 'Gm Gm Gm Gm Cm Gm D7 Gm Gm Cm Gm Cm Gm Cm D7 Gm',
      bassPat: [[0, 'r', 1, 1], [4, 'f', 0.55, 0.5], [8, 'r', 0.9, 1], [12, 'f', 0.55, 0.5]],
      drums: { k: 'x.......x.......', h: '..x...x...x...x.', s: '....x.......x...', b: 'x.x.x.x.x.x.x.x.' }, snare: 'rim',
      kvol: 0.4, arp: { every: 2, pat: [0, 1, 2, 1], oct: 1, vol: 0.15, gate: 0.5 }, gates: { h: 0.15, s: 0.5, b: 0.25, pad: 0.65 }
    },
    spring: {
      bpm: 112, bar: 4, loop: true, melVol: 1, timbre: 'box',
      mel: SPRING_A + ' | @-12 ' + SPRING_A + ' | @0 ' + SPRING_A,
      harm: 'Em Em B7 Em Em B7 Em Em B7',
      bassPat: [[0, 'r', 1, 1], [6, 'f', 0.5, 0.5], [8, 'r', 0.85, 1], [14, 'f', 0.5, 0.5]],
      drums: { k: 'x.......x.......', h: '..x...x...x...x.', s: '....x.......x...', b: '..x.......x.....' }, snare: 'rim',
      kvol: 0.38, arp: { every: 2, pat: [0, 2, 1, 2], oct: 1, vol: 0.14, gate: 0.4 }, gates: { h: 0.15, s: 0.55, b: 0.35, pad: 0.6 }
    },
    summer: {
      bpm: 126, bar: 4, loop: true, melVol: 0.95, timbre: 'box',
      mel: SUMMER,
      harm: 'Gm Gm Gm D Gm Gm Gm D',
      trem: 'G3:12 D3:4 G3:12 D3:4', tremVol: 0.1,
      bassPat: [[0, 'r', 1, 0.5], [2, 'r', 0.5, 0.5], [4, 'f', 0.7, 0.5], [6, 'r', 0.5, 0.5], [8, 'r', 0.95, 0.5], [10, 'r', 0.5, 0.5], [12, 'f', 0.7, 0.5], [14, 'o', 0.5, 0.5]],
      drums: { k: 'x...x...x...x...', h: 'x.x.x.x.x.x.x.x.', s: '....x.......x...' }, snare: 'rim',
      kvol: 0.4, arp: { every: 1, pat: [0, 2, 1, 2], oct: 1, vol: 0.09, gate: 0.55 }, gates: { h: 0.2, s: 0.55, b: 0.3, pad: 0.7 }, rumble: true
    },
    autumn: {
      bpm: 120, bar: 4, loop: true, melVol: 1.05, timbre: 'box',
      mel: MK_A + '@12 ' + MK_A + '@0 ' + MK_B,
      harm: 'Bm Bm Bm F#7 Bm Bm Bm F#7 F# F# F# F#7',
      bassPat: [[0, 'r', 1, 0.5], [2, 'r', 0.45, 0.4], [4, 'r', 0.8, 0.5], [6, 'r', 0.45, 0.4], [8, 'r', 0.95, 0.5], [10, 'r', 0.45, 0.4], [12, 'r', 0.8, 0.5], [14, 'r', 0.45, 0.4]],
      drums: { k: 'x...x...x...x...', h: 'x.x.x.x.x.x.x.x.', s: '....x.......x...' }, snare: 'tom',
      kvol: 0.42, arp: { every: 2, pat: [0, 2, 1, 2], oct: 0, vol: 0.14, gate: 0.5 }, gates: { h: 0.3, s: 0.45, b: 0.5, pad: 0.55 }
    },
    finale: {
      bpm: 120, bar: 3, loop: true, melVol: 1, timbre: 'box', gain: 1.0,
      mel: WISH + '@2 ' + WISH,
      harm: 'D G C D D C G D G @2 D G C D D C G D G',
      bassPat: [[0, 'r', 1, 1], [4, 'f', 0.55, 0.5], [8, 'f', 0.55, 0.5]],
      drums: { k: 'x...........', s: '....x...x...', b: 'x.x.x.x.x.x.' }, snare: 'rim', kvol: 0.6,
      arp: { every: 2, pat: [0, 1, 2, 1], oct: 1, vol: 0.13, gate: 0.1 }, gates: { h: 0, s: 0.1, b: 0, pad: 0, arp: 0.1 }, padVol: 0.08, brass: true
    },
    over: {
      bpm: 84, bar: 4, loop: false, melVol: 1, timbre: 'box',
      mel: 'Bb4:1 A4 Ab4 G4:3 r:2',
      harm: 'Gm Gm', bassPat: [], drums: {}, gates: { pad: 0.9 }, wah: true
    },
    dance: {
      bpm: 112, bar: 4, loop: true, fixed: true, melVol: 0.9, timbre: 'cel', kickKind: 'dance', logKick: true, swing: 0,
      mel: DANCE_MEL,
      harm: 'Em7 Em7 CM7 CM7 Am7 Am7 B7 B7',
      bassPat: [[0, 'r', 1, 0.45], [3, 'r', 0.5, 0.25], [6, 'o', 0.85, 0.25], [8, 'r', 0.95, 0.45], [10, 'o', 0.8, 0.25], [11, 'f', 0.55, 0.25], [14, 'o', 0.85, 0.25]],
      drums: { k: 'x...x...x...x...', c: '....x.......x...', h: 'xgogxgogxgogxgog' },
      kvol: 0.85, stab: { steps: [2, 6, 10, 14], vol: 0.11 }, gates: { h: 0, s: 0, b: 0, pad: 0 }, padVol: 0.06
    }
  };
  var TRACK_IDS = ['menu', 'winter', 'spring', 'summer', 'autumn', 'dance', 'finale', 'over'];

  /* ------------------------------------------------------------------ compile (text -> step maps) */
  function bucket(map, evs, steps) {
    var i, s, e;
    for (i = 0; i < evs.length; i++) {
      e = evs[i]; s = Math.round(e.b * SPB);
      if (s < 0 || s >= steps) continue;
      (map[s] || (map[s] = [])).push(e);
    }
  }
  function drumPat(str) {
    var s = String(str || '').replace(/[_ ]/g, '');
    return s.length ? s : null;
  }
  function bassNote(pc, deg, iv) {
    var root = 38 + ((pc - 2 + 12) % 12), off = 0;
    if (deg === 't') off = iv[1]; else if (deg === 'f') off = iv.length > 2 ? iv[2] : iv[1];
    else if (deg === '7') off = iv.length > 3 ? iv[3] : iv[2]; else if (deg === 'o') off = 12;
    return root + off;
  }
  function compile(def) {
    if (def._c) return def._c;
    var mel = parseSeq(def.mel, 1), harm = parseHarm(def.harm, def.bar), beats = def.beats || Math.max(Math.ceil(mel.len - 1e-6), Math.round(harm.len)),
      steps = Math.round(beats * SPB), barSteps = Math.round(def.bar * SPB), C = { steps: steps, barSteps: barSteps, beats: beats };
    C.mel = new Array(steps);
    bucket(C.mel, mel.ev, steps);
    C.chordAt = new Array(steps); C.chordStart = new Array(steps);
    var i, s, ch, s0, s1;
    for (i = 0; i < harm.ch.length; i++) {
      ch = harm.ch[i]; s0 = Math.round(ch.b * SPB); s1 = Math.round((ch.b + ch.len) * SPB);
      if (s0 < steps) C.chordStart[s0] = ch;
      for (s = s0; s < s1 && s < steps; s++) C.chordAt[s] = ch;
    }
    C.tremAt = null;
    if (def.trem) {
      C.tremAt = new Array(steps);
      var tr = parseSeq(def.trem, 1), e, k, n;
      for (i = 0; i < tr.ev.length; i++) {
        e = tr.ev[i]; n = Math.round(e.d * SPB); s0 = Math.round(e.b * SPB);
        for (k = 0; k < n; k++) if (s0 + k < steps) C.tremAt[s0 + k] = e.m;
      }
    }
    C.bass = new Array(steps);
    if (def.bassPat && def.bassPat.length) {
      for (s = 0; s < steps; s++) {
        ch = C.chordAt[s]; if (!ch) continue;
        var sb = s % barSteps, p;
        for (i = 0; i < def.bassPat.length; i++) {
          p = def.bassPat[i];
          if (p[0] === sb) (C.bass[s] || (C.bass[s] = [])).push({ m: bassNote(ch.pc, p[1], ch.iv), v: p[2], d: p[3] });
        }
      }
    }
    C.k = drumPat(def.drums && def.drums.k); C.h = drumPat(def.drums && def.drums.h);
    C.s = drumPat(def.drums && def.drums.s); C.c = drumPat(def.drums && def.drums.c); C.b = drumPat(def.drums && def.drums.b);
    def._c = C;
    return C;
  }

  /* ------------------------------------------------------------------ rig: buses + shared buffers for any context */
  function makeIR(ctx, rnd) {
    var sr = ctx.sampleRate, len = Math.floor(sr * 1.8), b = ctx.createBuffer(2, len, sr), ch, d, i, lp, t, n, a, rise = Math.floor(sr * 0.012);
    for (ch = 0; ch < 2; ch++) {
      d = b.getChannelData(ch); lp = 0;
      for (i = 0; i < len; i++) {
        t = i / len; n = rnd() * 2 - 1; a = 0.6 * (1 - t) + 0.07; lp += (n - lp) * a;
        d[i] = lp * Math.pow(1 - t, 3) * (i < rise ? i / rise : 1);
      }
    }
    return b;
  }
  function makeNoise(ctx, rnd) {
    var sr = ctx.sampleRate, b = ctx.createBuffer(1, sr * 2, sr), d = b.getChannelData(0), i;
    for (i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
    return b;
  }
  function makeRig(ctx, opt) {
    opt = opt || {};
    var R = { ctx: ctx, active: 0, cap: MAX_VOICES, intensity: 0.3, tempo: 1, offline: !!opt.offline, rnd: mulberry(opt.seed || 7), kickLog: [] };
    var g;
    function gain(v) { g = ctx.createGain(); g.gain.value = v; return g; }
    R.master = gain(MASTER);
    var comp = ctx.createDynamicsCompressor();
    try { comp.threshold.value = -16; comp.knee.value = 14; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.22; } catch (e) { /* defaults are fine */ }
    R.clip = ctx.createWaveShaper(); R.clip.curve = CLIP_CURVE;
    try { R.clip.oversample = '2x'; } catch (e2) { /* ignore */ }
    R.master.connect(comp); comp.connect(R.clip); R.clip.connect(ctx.destination);
    R.musicBus = gain(MUSIC_LEVEL);
    R.musicTone = ctx.createBiquadFilter(); R.musicTone.type = 'lowpass'; R.musicTone.frequency.value = 20000; R.musicTone.Q.value = 0.5;
    R.musicBus.connect(R.musicTone); R.musicTone.connect(R.master);
    R.sfxBus = gain(SFX_LEVEL); R.sfxBus.connect(R.master);
    R.revIn = gain(1);
    var conv = ctx.createConvolver(); conv.buffer = makeIR(ctx, R.rnd);
    var revOut = gain(0.55);
    R.revIn.connect(conv); conv.connect(revOut); revOut.connect(R.master);
    var ms = gain(0.3); R.musicTone.connect(ms); ms.connect(R.revIn);
    var ss = gain(0.2); R.sfxBus.connect(ss); ss.connect(R.revIn);
    R.noise = makeNoise(ctx, R.rnd);
    return R;
  }

  /* ------------------------------------------------------------------ voices */
  function done(R, o, nodes) {
    if (!R.offline) R.active++;           // offline: every note is scheduled up front, 'ended' only fires while rendering, so no voice cap
    o.onended = function () {
      if (!R.offline) R.active--;
      for (var i = 0; i < nodes.length; i++) { try { nodes[i].disconnect(); } catch (e) { /* already gone */ } }
    };
  }
  function envGain(R, dest, t, peak, attack, decay) {
    var g = R.ctx.createGain(), p = g.gain;
    p.setValueAtTime(0.0001, t); p.linearRampToValueAtTime(peak, t + attack); p.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    g.connect(dest);
    return g;
  }

  /* generic oscillator voice. o: type f f2 gl dur a vol sus rel lp lp2 q det vib[hz,depth] */
  function tone(R, dest, t, o) {
    if (R.active >= R.cap || !(o.vol > 0.0002)) return;
    var ctx = R.ctx, dur = o.dur, a = o.a === undefined ? 0.004 : o.a, osc = ctx.createOscillator(), nodes = [osc], head = osc, g, p, flt, lfo, lg;
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f2), t + (o.gl || dur));
    if (o.det) osc.detune.value = o.det;
    if (o.lp) {
      flt = ctx.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.setValueAtTime(o.lp, t);
      if (o.lp2) flt.frequency.exponentialRampToValueAtTime(o.lp2, t + dur);
      flt.Q.value = o.q || 0.7; head.connect(flt); head = flt; nodes.push(flt);
    }
    g = ctx.createGain(); p = g.gain; p.setValueAtTime(0.0001, t); p.linearRampToValueAtTime(o.vol, t + a);
    if (o.sus) { p.setValueAtTime(o.vol, t + Math.max(a, dur - (o.rel || 0.1))); p.exponentialRampToValueAtTime(0.0001, t + dur); }
    else p.exponentialRampToValueAtTime(0.0001, t + dur);
    if (o.vib) {
      lfo = ctx.createOscillator(); lfo.frequency.value = o.vib[0]; lg = ctx.createGain(); lg.gain.value = o.vib[1];
      lfo.connect(lg); lg.connect(osc.frequency); lfo.start(t); lfo.stop(t + dur + 0.05); nodes.push(lfo, lg);
    }
    head.connect(g); g.connect(dest); nodes.push(g);
    osc.start(t); osc.stop(t + dur + 0.05);
    done(R, osc, nodes);
  }
  /* filtered noise burst. o: dur a vol type f f2 gl q */
  function noise(R, dest, t, o) {
    if (R.active >= R.cap || !(o.vol > 0.0002)) return;
    var ctx = R.ctx, src = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), a = o.a === undefined ? 0.003 : o.a, g;
    src.buffer = R.noise; src.loop = true;
    flt.type = o.type || 'bandpass'; flt.frequency.setValueAtTime(o.f || 1000, t);
    if (o.f2) flt.frequency.exponentialRampToValueAtTime(o.f2, t + (o.gl || o.dur));
    flt.Q.value = o.q || 0.9;
    g = envGain(R, dest, t, o.vol, a, o.dur);
    src.connect(flt); flt.connect(g);
    src.start(t, R.rnd() * 1.4); src.stop(t + a + o.dur + 0.05);
    done(R, src, [src, flt, g]);
  }

  /* bell-like partial sets: ratios, amplitudes, decay multipliers */
  var TIMB = {
    box: { r: [1, 2.76, 5.4], a: [1, 0.2, 0.06], d: [1, 0.3, 0.1] },
    cel: { r: [1, 4.0, 9.2], a: [1, 0.24, 0.07], d: [1, 0.28, 0.08] },
    glass: { r: [1, 2.32, 4.25, 6.63], a: [1, 0.35, 0.16, 0.07], d: [1, 0.55, 0.3, 0.15] }
  };
  function ding(R, dest, t, f, vol, dec, tmb) {
    if (R.active >= R.cap || !(vol > 0.0002)) return;
    var ctx = R.ctx, P = TIMB[tmb || 'box'], i, o, g, nodes = [], longest = null, d, end;
    for (i = 0; i < P.r.length; i++) {
      d = Math.max(0.04, dec * P.d[i]); end = t + d + 0.08;
      o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * P.r[i];
      g = envGain(R, dest, t, vol * P.a[i], 0.002, d);
      o.connect(g); o.start(t); o.stop(end); nodes.push(o, g);
      if (i === 0) longest = o;
    }
    done(R, longest, nodes);
  }
  /* music-box / celesta note: decay shortens with pitch and with short note lengths */
  function mbox(R, dest, t, midi, durSec, vel, tmb) {
    var D = clamp(2.2 - (midi - 60) * 0.034, 0.5, 2.2);
    D = Math.min(D, Math.max(0.7, durSec * 1.4 + 0.45));
    ding(R, dest, t, mtof(midi), 0.34 * vel * (1 - clamp((midi - 84) * 0.02, 0, 0.3)), D, tmb);   // very high notes a touch softer (phone speakers)
  }
  /* quiet single-partial tick (summer tremolo) */
  function tick(R, dest, t, midi, vol) {
    tone(R, dest, t, { type: 'sine', f: mtof(midi), dur: 0.16, a: 0.002, vol: vol });
  }
  function pluck(R, dest, t, midi, durSec, vel) {
    if (R.active >= R.cap) return;
    var ctx = R.ctx, f = mtof(midi), o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), flt = ctx.createBiquadFilter(), mix = ctx.createGain(), g, d = clamp(durSec * 0.9 + 0.12, 0.16, 0.7);
    o1.type = 'triangle'; o1.frequency.value = f; o2.type = 'sawtooth'; o2.frequency.value = f; o2.detune.value = 4;
    mix.gain.value = 0.34;
    flt.type = 'lowpass'; flt.Q.value = 1.1; flt.frequency.setValueAtTime(clamp(f * 9, 400, 2600), t); flt.frequency.exponentialRampToValueAtTime(Math.max(160, f * 2.2), t + d);
    g = envGain(R, dest, t, 0.5 * vel, 0.004, d);
    o1.connect(flt); o2.connect(mix); mix.connect(flt); flt.connect(g);
    o1.start(t); o2.start(t); o1.stop(t + d + 0.08); o2.stop(t + d + 0.08);
    done(R, o1, [o1, o2, flt, mix, g]);
  }
  function padNote(R, dest, t, midi, durSec, vol) {
    if (R.active >= R.cap || !(vol > 0.0002)) return;
    var ctx = R.ctx, f = mtof(midi), o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(), p = g.gain, a = Math.min(0.4, durSec * 0.4), end = t + durSec + 0.45;
    o1.type = 'triangle'; o1.frequency.value = f; o2.type = 'sine'; o2.frequency.value = f * 1.003;
    p.setValueAtTime(0.0001, t); p.linearRampToValueAtTime(vol, t + a); p.setValueAtTime(vol, t + durSec); p.exponentialRampToValueAtTime(0.0001, end);
    o1.connect(g); o2.connect(g); g.connect(dest);
    o1.start(t); o2.start(t); o1.stop(end + 0.05); o2.stop(end + 0.05);
    done(R, o1, [o1, o2, g]);
  }
  /* church / tower bell */
  function gong(R, dest, t, f, vol, dec) {
    if (R.active >= R.cap) return;
    var ctx = R.ctx, ratio = [0.5, 1, 1.19, 1.5, 2, 2.56, 3.0, 4.07], amp = [0.5, 1, 0.55, 0.38, 0.5, 0.24, 0.18, 0.1],
      dm = [1, 1, 0.85, 0.7, 0.6, 0.45, 0.35, 0.25], i, o, g, d, nodes = [], first = null;
    for (i = 0; i < ratio.length; i++) {
      d = dec * dm[i];
      o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * ratio[i];
      g = envGain(R, dest, t, vol * amp[i], 0.003, d);
      o.connect(g); o.start(t); o.stop(t + d + 0.1); nodes.push(o, g);
      if (i === 1) first = o;
    }
    done(R, first, nodes);
  }
  /* "ooo" choir: three detuned saws through two vowel formants */
  function choir(R, dest, t, f, dur, vol, a) {
    if (R.active >= R.cap) return;
    var ctx = R.ctx, mix = ctx.createGain(), out = ctx.createGain(), p = out.gain, nodes = [mix, out], i, o, b1 = ctx.createBiquadFilter(), b2 = ctx.createBiquadFilter(),
      g1 = ctx.createGain(), g2 = ctx.createGain(), det = [-9, 0, 9], lfo = ctx.createOscillator(), lg = ctx.createGain(), first = null, att = a || 0.5, end = t + dur + 0.35;
    mix.gain.value = 0.33;
    for (i = 0; i < 3; i++) {
      o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det[i];
      o.connect(mix); o.start(t); o.stop(end + 0.05); nodes.push(o); lg.connect(o.frequency); if (first === null) first = o;
    }
    lg.gain.value = f * 0.006; lfo.connect(lg);
    lfo.frequency.value = 5.2; lfo.start(t); lfo.stop(end + 0.05); nodes.push(lfo, lg);
    b1.type = 'bandpass'; b1.frequency.value = 330; b1.Q.value = 5; b2.type = 'bandpass'; b2.frequency.value = 820; b2.Q.value = 6;
    g1.gain.value = 1.1; g2.gain.value = 0.55;
    mix.connect(b1); mix.connect(b2); b1.connect(g1); b2.connect(g2); g1.connect(out); g2.connect(out);
    p.setValueAtTime(0.0001, t); p.linearRampToValueAtTime(vol, t + att); p.setValueAtTime(vol, t + dur); p.exponentialRampToValueAtTime(0.0001, end);
    out.connect(dest); nodes.push(b1, b2, g1, g2);
    done(R, first, nodes);
  }
  /* vowel-ish voice: sawtooth through two formants (kids' giggle / cheer) */
  function vowel(R, dest, t, f, f2, dur, vol, F1, F2) {
    if (R.active >= R.cap) return;
    var ctx = R.ctx, o = ctx.createOscillator(), b1 = ctx.createBiquadFilter(), b2 = ctx.createBiquadFilter(), g1 = ctx.createGain(), g2 = ctx.createGain(),
      out = envGain(R, dest, t, vol, Math.min(0.02, dur * 0.3), dur);
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.linearRampToValueAtTime(f2, t + dur);
    b1.type = 'bandpass'; b1.frequency.value = F1; b1.Q.value = 6; b2.type = 'bandpass'; b2.frequency.value = F2; b2.Q.value = 8;
    g1.gain.value = 1; g2.gain.value = 0.7;
    o.connect(b1); o.connect(b2); b1.connect(g1); b2.connect(g2); g1.connect(out); g2.connect(out);
    o.start(t); o.stop(t + dur + 0.08);
    done(R, o, [o, b1, b2, g1, g2, out]);
  }
  /* trombone-ish "wah": saw through a sweeping lowpass */
  function wah(R, dest, t, f, dur, vol, slide) {
    if (R.active >= R.cap) return;
    var ctx = R.ctx, o = ctx.createOscillator(), flt = ctx.createBiquadFilter(), lfo = ctx.createOscillator(), lg = ctx.createGain(), g = ctx.createGain(), p = g.gain;
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(f * Math.pow(2, slide / 12), t + dur);
    lfo.frequency.value = 5.5; lg.gain.value = f * 0.012; lfo.connect(lg); lg.connect(o.frequency);
    flt.type = 'lowpass'; flt.Q.value = 5; flt.frequency.setValueAtTime(260, t); flt.frequency.linearRampToValueAtTime(1500, t + dur * 0.35); flt.frequency.linearRampToValueAtTime(380, t + dur);
    p.setValueAtTime(0.0001, t); p.linearRampToValueAtTime(vol, t + 0.03); p.setValueAtTime(vol, t + dur * 0.8); p.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(flt); flt.connect(g); g.connect(dest);
    o.start(t); lfo.start(t); o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
    done(R, o, [o, flt, lfo, lg, g]);
  }
  function trumpet(R, dest, t, f, dur, vol, det) {
    tone(R, dest, t, { type: 'sawtooth', f: f, dur: dur, a: 0.02, vol: vol, sus: true, rel: Math.min(0.12, dur * 0.4), lp: 1200, lp2: 3400, q: 1.4, det: det || 0, vib: [5.8, f * 0.006] });
  }

  /* drums */
  function kick(R, dest, t, vol, kind) {
    var dance = kind === 'dance';
    tone(R, dest, t, { type: 'sine', f: dance ? 175 : 125, f2: dance ? 46 : 46, gl: dance ? 0.1 : 0.12, dur: dance ? 0.42 : 0.3, a: 0.002, vol: vol });
    if (dance) noise(R, dest, t, { type: 'highpass', f: 2600, dur: 0.012, vol: vol * 0.3 });
  }
  function snare(R, dest, t, vol, kind) {
    if (kind === 'clap') {
      noise(R, dest, t, { type: 'bandpass', f: 1500, q: 1.1, dur: 0.02, vol: vol });
      noise(R, dest, t + 0.011, { type: 'bandpass', f: 1500, q: 1.1, dur: 0.02, vol: vol });
      noise(R, dest, t + 0.023, { type: 'bandpass', f: 1400, q: 1.0, dur: 0.15, vol: vol * 0.9 });
    } else if (kind === 'rim') {
      tone(R, dest, t, { type: 'triangle', f: 1750, f2: 1500, dur: 0.045, vol: vol * 0.7 });
      noise(R, dest, t, { type: 'bandpass', f: 3200, q: 1.5, dur: 0.03, vol: vol * 0.5 });
    } else if (kind === 'tom') {
      tone(R, dest, t, { type: 'sine', f: 150, f2: 82, gl: 0.1, dur: 0.26, vol: vol * 1.1 });
      noise(R, dest, t, { type: 'lowpass', f: 900, dur: 0.05, vol: vol * 0.4 });
    } else {
      noise(R, dest, t, { type: 'highpass', f: 1500, dur: 0.15, vol: vol * 0.8 });
      tone(R, dest, t, { type: 'triangle', f: 200, f2: 140, dur: 0.09, vol: vol * 0.6 });
    }
  }
  function hat(R, dest, t, vol, open) {
    noise(R, dest, t, { type: 'highpass', f: 7200, q: 0.7, dur: open ? 0.2 : 0.035, vol: vol });
  }
  function jingle(R, dest, t, vol, n, span) {
    var i, tt, f;
    for (i = 0; i < n; i++) {
      tt = t + (span || 0.3) * (i / Math.max(1, n)) + R.rnd() * 0.012; f = 5200 + R.rnd() * 3200;
      noise(R, dest, tt, { type: 'bandpass', f: f, q: 5, dur: 0.07 + R.rnd() * 0.05, vol: vol * (0.55 + R.rnd() * 0.45) });
      if (i % 2 === 0) tone(R, dest, tt, { type: 'sine', f: 2300 + R.rnd() * 1800, dur: 0.1, vol: vol * 0.25 });
    }
  }
  function woodblock(R, dest, t, f, vol) {
    tone(R, dest, t, { type: 'sine', f: f, f2: f * 0.78, gl: 0.05, dur: 0.09, a: 0.001, vol: vol * 1.5 });
    tone(R, dest, t, { type: 'triangle', f: f * 2, dur: 0.025, a: 0.001, vol: vol * 0.4 });
  }

  /* ------------------------------------------------------------------ sequencer */
  function effBpm(R, S) {
    var def = S.def;
    if (def.fixed) return S.bpm || def.bpm;
    return def.bpm * R.tempo * (1 + 0.08 * R.intensity);
  }
  function gate(R, def, key, dflt) {
    var g = def.gates && def.gates[key] !== undefined ? def.gates[key] : dflt;
    return g <= 0 ? 1 : sstep(g, g + 0.25, R.intensity);
  }
  function playStep(R, S, step, t, sd) {
    var def = S.def, C = S.C, li = step % C.steps, bs = li % C.barSteps, dest = S.bus, beat = sd * SPB, tm = def.timbre, evs, i, e, m, ch, ga, ge, v, pat, c, tt;
    R.cap = MAX_VOICES;
    tt = (def.swing && (li % 2) === 1) ? t + def.swing * sd : t;
    evs = C.mel[li];
    if (evs) for (i = 0; i < evs.length; i++) { e = evs[i]; mbox(R, dest, tt, e.m, e.d * beat, e.v * def.melVol, tm); }
    if (C.tremAt && C.tremAt[li]) tick(R, dest, t, C.tremAt[li], (def.tremVol || 0.1) * (0.55 + 0.45 * (li % 4 === 0 ? 1 : 0.6)) * (0.7 + 0.3 * R.intensity));
    evs = C.bass[li];
    if (evs) for (i = 0; i < evs.length; i++) { e = evs[i]; pluck(R, dest, t, e.m, e.d * beat, e.v * (def.bassVol || 1)); }
    ch = C.chordAt[li];
    if (ch) {
      ge = def.arp;
      if (ge && (li % ge.every) === 0) {
        ga = gate(R, def, 'arp', ge.gate);
        if (ga > 0.02) {
          m = 60 + ch.pc + 12 * (ge.oct || 0);
          c = ch.iv[ge.pat[Math.floor(li / ge.every) % ge.pat.length] % ch.iv.length];
          mbox(R, dest, t, m + c, ge.every * sd, ga * ge.vol * 2.2, tm);
        }
      }
      if (def.stab) {
        for (i = 0; i < def.stab.steps.length; i++) if (def.stab.steps[i] === bs) {
          m = 55 + ((ch.pc - 7 + 12) % 12);
          for (c = 0; c < ch.iv.length; c++) tone(R, dest, t, { type: 'triangle', f: mtof(m + ch.iv[c]), dur: 0.13, a: 0.004, vol: def.stab.vol, lp: 2200 });
        }
      }
    }
    ch = C.chordStart[li];
    if (ch && !def.noPad) {
      ga = gate(R, def, 'pad', 0.65);
      if (ga > 0.02) {
        m = 55 + ((ch.pc - 7 + 12) % 12);
        for (c = 0; c < ch.iv.length; c++) {
          if (def.brass) trumpet(R, dest, t, mtof(m + ch.iv[c]), ch.len * beat * 0.92, ga * 0.035, 0);
          else padNote(R, dest, t, m + ch.iv[c], ch.len * beat, ga * (def.padVol || 0.07));
        }
      }
    }
    /* drums */
    pat = C.k;
    if (pat) {
      v = pat.charAt(bs % pat.length);
      if (v === 'x' || v === 'X') {
        kick(R, dest, t, (def.kvol || 0.5) * (v === 'X' ? 1.2 : 1), def.kickKind);
        if (def.logKick) R.kickLog.push(t);
      }
    }
    pat = C.h;
    if (pat) {
      v = pat.charAt(bs % pat.length); ga = gate(R, def, 'h', 0.2);
      if (v !== '.' && ga > 0.02) hat(R, dest, tt, (v === 'g' ? 0.05 : (v === 'o' ? 0.1 : 0.12)) * ga * (def.hatVol || 1), v === 'o');
    }
    pat = C.s;
    if (pat) {
      v = pat.charAt(bs % pat.length); ga = gate(R, def, 's', 0.5);
      if (v !== '.' && ga > 0.02) snare(R, dest, t, 0.3 * ga, def.snare);
    }
    pat = C.c;
    if (pat) { v = pat.charAt(bs % pat.length); if (v !== '.') snare(R, dest, t, 0.34, 'clap'); }
    pat = C.b;
    if (pat) {
      v = pat.charAt(bs % pat.length); ga = gate(R, def, 'b', 0.3);
      if (v !== '.' && ga > 0.02) jingle(R, dest, t, 0.075 * ga, 3, 0.04);
    }
    if (def.rumble && li === 0 && R.intensity > 0.5) noise(R, dest, t, { type: 'lowpass', f: 260, f2: 70, dur: beat * 6, a: beat * 2, vol: 0.18 * sstep(0.5, 0.9, R.intensity) });
  }

  /* start a track on a rig. t0 = audio time of step 0. fade seconds (0 = instant). */
  function startTrack(R, id, fade, t0, opt) {
    var def = TRACKS[id], ctx = R.ctx, bus = ctx.createGain(), S;
    if (!def) return null;
    S = { id: id, def: def, C: compile(def), bus: bus, step: 0, next: t0, stopping: false, killAt: 0, bpm: opt && opt.bpm, ended: false };
    if (fade > 0) { bus.gain.setValueAtTime(0.0001, t0); bus.gain.linearRampToValueAtTime(def.gain || 1, t0 + fade); }
    else bus.gain.value = def.gain || 1;
    bus.connect(R.musicBus);
    if (def.wah) startWah(R, S, t0);
    return S;
  }
  function startWah(R, S, t0) {
    var beat = 60 / S.def.bpm, d = S.bus, t = t0 + 0.04;
    R.cap = MAX_VOICES;
    wah(R, d, t, mtof(58), beat * 0.9, 0.2, -0.4);
    wah(R, d, t + beat, mtof(57), beat * 0.9, 0.2, -0.4);
    wah(R, d, t + beat * 2, mtof(56), beat * 0.9, 0.2, -0.4);
    wah(R, d, t + beat * 3, mtof(55), beat * 3.2, 0.22, -2.5);
  }
  function advance(R, S, until) {
    var C = S.C, def = S.def, n = 0, sd;
    while (!S.stopping && S.next < until && n++ < 96) {
      sd = 60 / effBpm(R, S) / SPB;
      if (!def.loop && S.step >= C.steps) { S.stopping = true; S.ended = true; S.killAt = S.next + 3.5; break; }
      playStep(R, S, S.step, S.next, sd);
      S.next += sd; S.step++;
    }
  }
  function killState(S) { try { S.bus.disconnect(); } catch (e) { /* ignore */ } }

  /* ------------------------------------------------------------------ SFX (each is short and distinctive) */
  var SFX = {};
  SFX.coin = function (R, d, t, o) { var r = o.rate; ding(R, d, t, 1318.5 * r, 0.3 * o.vol, 0.22); ding(R, d, t + 0.065, 1975.5 * r, 0.28 * o.vol, 0.34); };
  SFX.coin2 = function (R, d, t, o) {
    var r = o.rate, v = o.vol;
    ding(R, d, t, 1568 * r, 0.26 * v, 0.2); ding(R, d, t + 0.05, 2349.3 * r, 0.25 * v, 0.24); ding(R, d, t + 0.1, 3136 * r, 0.22 * v, 0.36);
  };
  SFX.jump = function (R, d, t, o) {
    var r = o.rate, v = o.vol;
    tone(R, d, t, { type: 'sine', f: 260 * r, f2: 640 * r, dur: 0.17, a: 0.006, vol: 0.3 * v });
    tone(R, d, t, { type: 'triangle', f: 130 * r, f2: 320 * r, dur: 0.17, a: 0.006, vol: 0.14 * v });
    noise(R, d, t, { type: 'bandpass', f: 1200, f2: 2600, q: 0.8, dur: 0.09, vol: 0.06 * v });
  };
  SFX.land = function (R, d, t, o) {
    tone(R, d, t, { type: 'sine', f: 150 * o.rate, f2: 48, gl: 0.12, dur: 0.2, vol: 0.55 * o.vol });
    noise(R, d, t, { type: 'lowpass', f: 600, dur: 0.1, vol: 0.28 * o.vol });
  };
  SFX.slide = function (R, d, t, o) {
    noise(R, d, t, { type: 'bandpass', f: 2300, f2: 480, q: 1.2, dur: 0.4, a: 0.05, vol: 0.55 * o.vol });
    noise(R, d, t, { type: 'lowpass', f: 320, dur: 0.3, a: 0.05, vol: 0.3 * o.vol });
  };
  SFX.lane = function (R, d, t, o) { noise(R, d, t, { type: 'bandpass', f: 700 * o.rate, f2: 2400 * o.rate, q: 0.9, dur: 0.1, a: 0.02, vol: 0.4 * o.vol }); };
  SFX.stumble = function (R, d, t, o) {
    var r = o.rate, v = o.vol, i;
    tone(R, d, t, { type: 'triangle', f: 430 * r, f2: 140 * r, dur: 0.18, vol: 0.5 * v });
    tone(R, d, t, { type: 'square', f: 215 * r, f2: 90 * r, dur: 0.14, vol: 0.12 * v, lp: 900 });
    noise(R, d, t, { type: 'lowpass', f: 700, dur: 0.08, vol: 0.2 * v });
    for (i = 0; i < 3; i++) tone(R, d, t + 0.17 + i * 0.1, { type: 'sine', f: 2500 + i * 280, f2: 3500 + i * 200, gl: 0.06, dur: 0.07, a: 0.004, vol: 0.12 * v, vib: [38, 90] });
  };
  SFX.gift = function (R, d, t, o) {
    var f = [1046.5, 1318.5, 1568, 2093, 2637], i;
    for (i = 0; i < f.length; i++) ding(R, d, t + i * 0.055, f[i] * o.rate, 0.22 * o.vol, 0.5, 'glass');
    noise(R, d, t, { type: 'highpass', f: 6500, dur: 0.5, a: 0.12, vol: 0.03 * o.vol });
  };
  SFX.power = function (R, d, t, o) {
    var f = [784, 1046.5, 1318.5, 1568], i;
    tone(R, d, t, { type: 'sine', f: 350, f2: 1100, dur: 0.3, a: 0.02, vol: 0.12 * o.vol });
    for (i = 0; i < f.length; i++) ding(R, d, t + 0.05 + i * 0.065, f[i] * o.rate, 0.24 * o.vol, 0.7, 'glass');
  };
  SFX.magnet = function (R, d, t, o) {
    tone(R, d, t, { type: 'sawtooth', f: 90, f2: 190, dur: 0.6, a: 0.08, vol: 0.2 * o.vol, lp: 650, q: 2, vib: [11, 7] });
    tone(R, d, t, { type: 'sine', f: 180, f2: 380, dur: 0.6, a: 0.08, vol: 0.09 * o.vol, vib: [11, 12] });
    noise(R, d, t + 0.35, { type: 'bandpass', f: 3200, q: 3, dur: 0.12, vol: 0.05 * o.vol });
  };
  SFX.shield = function (R, d, t, o) {
    noise(R, d, t, { type: 'bandpass', f: 900, q: 0.8, dur: 0.07, vol: 0.4 * o.vol });
    tone(R, d, t, { type: 'sine', f: 180, f2: 430, dur: 0.15, vol: 0.32 * o.vol });
    noise(R, d, t + 0.04, { type: 'lowpass', f: 1500, f2: 400, dur: 0.22, a: 0.02, vol: 0.2 * o.vol });
    ding(R, d, t + 0.1, 1568, 0.14 * o.vol, 0.35);
  };
  SFX.shieldbreak = function (R, d, t, o) {
    var f = [2637, 2093, 1568], i;
    noise(R, d, t, { type: 'highpass', f: 2500, dur: 0.1, vol: 0.45 * o.vol });
    tone(R, d, t, { type: 'triangle', f: 520, f2: 90, dur: 0.3, vol: 0.35 * o.vol });
    tone(R, d, t, { type: 'sine', f: 110, f2: 42, dur: 0.25, vol: 0.4 * o.vol });
    for (i = 0; i < 3; i++) ding(R, d, t + 0.05 + i * 0.045, f[i], 0.14 * o.vol, 0.3, 'glass');
  };
  SFX.boo = function (R, d, t, o) {
    var v = o.vol;
    choir(R, d, t, 196, 0.9, 0.14 * v, 0.5); choir(R, d, t, 293.7, 0.9, 0.1 * v, 0.5); choir(R, d, t, 392, 0.9, 0.09 * v, 0.55); choir(R, d, t, 466.2, 0.9, 0.06 * v, 0.55);
    tone(R, d, t + 0.45, { type: 'sine', f: 120, f2: 28, gl: 0.8, dur: 1.0, a: 0.01, vol: 0.85 * v });
    noise(R, d, t + 0.45, { type: 'lowpass', f: 400, f2: 80, dur: 0.7, a: 0.01, vol: 0.45 * v });
    noise(R, d, t + 0.45, { type: 'bandpass', f: 500, f2: 3400, q: 0.7, dur: 0.5, a: 0.02, vol: 0.14 * v });
  };
  SFX.booready = function (R, d, t, o) {
    var f = [2637, 3136, 3951], i;
    for (i = 0; i < 3; i++) ding(R, d, t + i * 0.07, f[i], 0.15 * o.vol, 0.55, 'glass');
    noise(R, d, t, { type: 'highpass', f: 8000, dur: 0.3, a: 0.05, vol: 0.025 * o.vol });
  };
  SFX.season = function (R, d, t, o) {
    var v = o.vol;
    gong(R, d, t, 261.6, 0.14 * v, 2.2); gong(R, d, t + 0.05, 523.25, 0.1 * v, 2.0); gong(R, d, t + 0.1, 587.3, 0.08 * v, 1.9); gong(R, d, t + 0.15, 784, 0.08 * v, 1.8);
  };
  SFX.caught = function (R, d, t, o) {
    var v = o.vol;
    trumpet(R, d, t, 523.3, 0.11, 0.2 * v, 0); trumpet(R, d, t + 0.14, 659.3, 0.11, 0.2 * v, -45); trumpet(R, d, t + 0.28, 784, 0.11, 0.2 * v, 55);
    tone(R, d, t + 0.44, { type: 'sawtooth', f: 1046.5, f2: 740, gl: 0.55, dur: 0.6, a: 0.02, vol: 0.2 * v, sus: true, rel: 0.2, lp: 2200, q: 1.6, vib: [6, 10] });
    tone(R, d, t + 0.44, { type: 'square', f: 523.3, f2: 370, gl: 0.55, dur: 0.6, a: 0.02, vol: 0.06 * v, lp: 1200 });
    noise(R, d, t + 0.46, { type: 'highpass', f: 5500, dur: 0.5, a: 0.02, vol: 0.06 * v });
    woodblock(R, d, t + 1.1, 700, 0.3 * v); woodblock(R, d, t + 1.2, 520, 0.3 * v);
  };
  SFX.win = function (R, d, t, o) {
    var v = o.vol, f = [523.3, 659.3, 784, 1046.5], i;
    for (i = 0; i < 4; i++) trumpet(R, d, t + i * 0.09, f[i], 0.16, 0.16 * v, 0);
    for (i = 0; i < 4; i++) trumpet(R, d, t + 0.4, f[i], 0.9, 0.1 * v, 0);
    noise(R, d, t + 0.4, { type: 'highpass', f: 5000, dur: 1.1, a: 0.25, vol: 0.07 * v });
    for (i = 0; i < 6; i++) ding(R, d, t + 0.45 + i * 0.06, 2093 * Math.pow(1.122, i), 0.12 * v, 0.6, 'glass');
  };
  SFX.ui = function (R, d, t, o) {
    tone(R, d, t, { type: 'sine', f: 880 * o.rate, f2: 1180 * o.rate, dur: 0.08, a: 0.003, vol: 0.3 * o.vol });
    ding(R, d, t, 1760 * o.rate, 0.14 * o.vol, 0.16);
  };
  SFX.uiback = function (R, d, t, o) {
    tone(R, d, t, { type: 'sine', f: 700 * o.rate, f2: 440 * o.rate, dur: 0.11, a: 0.003, vol: 0.3 * o.vol });
    ding(R, d, t, 880 * o.rate, 0.1 * o.vol, 0.14);
  };
  SFX.buy = function (R, d, t, o) {
    var v = o.vol, i;
    ding(R, d, t, 1568, 0.24 * v, 0.3); ding(R, d, t + 0.09, 2093, 0.26 * v, 0.55);
    for (i = 0; i < 5; i++) ding(R, d, t + 0.2 + i * 0.045, 2637 + R.rnd() * 1500, 0.08 * v, 0.2, 'glass');
    noise(R, d, t + 0.2, { type: 'bandpass', f: 7000, q: 3, dur: 0.2, vol: 0.05 * v });
  };
  SFX.deny = function (R, d, t, o) {
    tone(R, d, t, { type: 'square', f: 170, f2: 150, dur: 0.1, a: 0.004, vol: 0.2 * o.vol, lp: 700 });
    tone(R, d, t + 0.12, { type: 'square', f: 130, f2: 100, dur: 0.17, a: 0.004, vol: 0.22 * o.vol, lp: 600 });
  };
  SFX.door = function (R, d, t, o) {
    var v = o.vol;
    tone(R, d, t, { type: 'sawtooth', f: 105, f2: 230, dur: 0.65, a: 0.05, vol: 0.16 * v, lp: 950, q: 4, vib: [23, 26] });
    noise(R, d, t, { type: 'bandpass', f: 650, f2: 1000, q: 4, dur: 0.6, a: 0.06, vol: 0.05 * v });
    ding(R, d, t + 0.62, 1046.5, 0.22 * v, 0.95); ding(R, d, t + 0.68, 1318.5, 0.2 * v, 0.95); ding(R, d, t + 0.74, 1568, 0.2 * v, 1.0);
  };
  SFX.bell = function (R, d, t, o) { gong(R, d, t, 329.6 * o.rate, 0.2 * o.vol, 2.6); };
  SFX.sleigh = function (R, d, t, o) {
    jingle(R, d, t, 0.34 * o.vol, 16, 0.8);
    noise(R, d, t, { type: 'bandpass', f: 1500, f2: 600, q: 0.6, dur: 0.6, a: 0.1, vol: 0.1 * o.vol });
  };
  SFX.thunder = function (R, d, t, o) {
    var v = o.vol;
    noise(R, d, t, { type: 'highpass', f: 1800, dur: 0.1, vol: 0.4 * v });
    noise(R, d, t, { type: 'lowpass', f: 450, f2: 80, dur: 2.7, a: 0.06, vol: 0.9 * v });
    tone(R, d, t + 0.05, { type: 'sine', f: 62, f2: 36, gl: 2.0, dur: 2.2, a: 0.1, vol: 0.5 * v });
    noise(R, d, t + 0.5, { type: 'lowpass', f: 300, dur: 1.2, a: 0.1, vol: 0.4 * v });
  };
  SFX.whoosh = function (R, d, t, o) {
    noise(R, d, t, { type: 'bandpass', f: 300, f2: 3000, q: 0.9, dur: 0.5, a: 0.12, vol: 0.28 * o.vol });
    noise(R, d, t + 0.22, { type: 'bandpass', f: 3000, f2: 450, q: 0.9, dur: 0.4, a: 0.05, vol: 0.18 * o.vol });
  };
  SFX.cheer = function (R, d, t, o) {
    var i, tt, f;
    for (i = 0; i < 6; i++) {
      tt = t + R.rnd() * 0.14; f = 300 + R.rnd() * 140;
      vowel(R, d, tt, f, f * 1.35, 0.5 + R.rnd() * 0.12, 0.2 * o.vol, 720, 1250);
    }
    for (i = 0; i < 9; i++) noise(R, d, t + 0.1 + R.rnd() * 0.7, { type: 'bandpass', f: 1700, q: 0.9, dur: 0.05, vol: 0.2 * o.vol });
  };
  SFX.perfect = function (R, d, t, o) {
    var f = [1318.5, 1975.5, 2637], i;
    for (i = 0; i < 3; i++) ding(R, d, t + i * 0.055, f[i] * o.rate, 0.24 * o.vol, 0.4, 'glass');
    noise(R, d, t, { type: 'highpass', f: 8000, dur: 0.18, a: 0.02, vol: 0.04 * o.vol });
  };
  SFX.good = function (R, d, t, o) { ding(R, d, t, 1174.7 * o.rate, 0.24 * o.vol, 0.3); ding(R, d, t + 0.07, 1760 * o.rate, 0.2 * o.vol, 0.3); };
  SFX.miss = function (R, d, t, o) {
    tone(R, d, t, { type: 'triangle', f: 175, f2: 95, dur: 0.22, vol: 0.32 * o.vol, lp: 500 });
    noise(R, d, t, { type: 'lowpass', f: 420, dur: 0.1, vol: 0.14 * o.vol });
  };
  SFX.count = function (R, d, t, o) { woodblock(R, d, t, 1150 * o.rate, 0.34 * o.vol); };
  SFX.giggle = function (R, d, t, o) {
    var i, f;
    for (i = 0; i < 5; i++) {
      f = (790 + R.rnd() * 130) * o.rate * (i % 2 ? 1.1 : 1);
      vowel(R, d, t + i * 0.088, f, f * 1.08, 0.07, 0.5 * o.vol, 480, 2350);
    }
  };
  SFX.sigh = function (R, d, t, o) {
    noise(R, d, t, { type: 'bandpass', f: 1050, f2: 440, q: 1.2, dur: 0.95, a: 0.28, vol: 0.2 * o.vol });
    noise(R, d, t, { type: 'lowpass', f: 420, dur: 0.95, a: 0.3, vol: 0.1 * o.vol });
    tone(R, d, t + 0.05, { type: 'sine', f: 190, f2: 118, dur: 0.95, a: 0.28, vol: 0.07 * o.vol });
  };
  var SFX_NAMES = ['coin', 'coin2', 'jump', 'land', 'slide', 'lane', 'stumble', 'gift', 'power', 'magnet', 'shield', 'shieldbreak', 'boo', 'booready', 'season', 'caught', 'win',
    'ui', 'uiback', 'buy', 'deny', 'door', 'bell', 'sleigh', 'thunder', 'whoosh', 'cheer', 'perfect', 'good', 'miss', 'count', 'giggle', 'sigh'];
  var SFX_PRIORITY = { boo: 1, caught: 1, win: 1, season: 1, stumble: 1, shieldbreak: 1, thunder: 1, door: 1, buy: 1, perfect: 1, good: 1, miss: 1, count: 1 };

  /* ------------------------------------------------------------------ live engine */
  var L = {
    rig: null, musicOn: true, sfxOn: true, want: null, states: [], timer: null, intensity: 0.3, tempo: 1, duck: false,
    holds: 0, holdAt: 0, holdSuspended: false, dance: null, lastBeat: 0, muffled: false, hidden: false, unlocked: false
  };
  var DEBUG = { kickTimes: [], renderKicks: [], voices: function () { return L.rig ? L.rig.active : 0; } };

  function setParam(p, v, t, tc) {
    try { p.cancelScheduledValues(t); p.setTargetAtTime(v, t, Math.max(0.005, tc || 0.01)); } catch (e) { try { p.value = v; } catch (e2) { /* ignore */ } }
  }
  function applyLevels() {
    var R = L.rig, t;
    if (!R) return;
    t = R.ctx.currentTime;
    setParam(R.musicBus.gain, L.musicOn ? MUSIC_LEVEL * (L.duck ? 0.5 : 1) : 0, t, L.musicOn ? 0.12 : 0.015);
    setParam(R.sfxBus.gain, L.sfxOn ? SFX_LEVEL : 0, t, L.sfxOn ? 0.03 : 0.012);
    setParam(R.musicTone.frequency, L.muffled ? 700 : 20000, t, 0.08);
  }
  function syncRig() { var R = L.rig; if (R) { R.intensity = L.intensity; R.tempo = L.tempo; } }

  function liveStates() { var o = [], i; for (i = 0; i < L.states.length; i++) if (!L.states[i].stopping) o.push(L.states[i]); return o; }
  function stopState(S, fade) {
    var R = L.rig, t;
    if (!R || S.stopping) return;
    t = R.ctx.currentTime;
    S.stopping = true; S.killAt = t + fade + 0.15;
    try {
      S.bus.gain.cancelScheduledValues(t); S.bus.gain.setValueAtTime(S.bus.gain.value, t);
      if (fade > 0.01) S.bus.gain.linearRampToValueAtTime(0.0001, t + fade); else S.bus.gain.setValueAtTime(0.0001, t + 0.01);
    } catch (e) { /* ignore */ }
  }
  function tickScheduler() {
    var R = L.rig, now, i, S, sd, guard;
    if (!R || R.ctx.state !== 'running') return;
    now = R.ctx.currentTime; syncRig();
    for (i = 0; i < L.states.length; i++) {
      S = L.states[i];
      if (S.stopping) continue;
      /* fell behind (timer starved): skip forward without playing, keeping the grid aligned */
      guard = 0;
      while (S.next < now - 0.25 && guard++ < 4000) { sd = 60 / effBpm(R, S) / SPB; S.next += sd; S.step++; }
      advance(R, S, now + AHEAD);
    }
    for (i = L.states.length - 1; i >= 0; i--) {
      S = L.states[i];
      if (S.stopping && now > S.killAt) { killState(S); L.states.splice(i, 1); }
    }
  }
  function startTimer() { if (L.timer === null) L.timer = setInterval(tickScheduler, TICK_MS); }
  function stopTimer() { if (L.timer !== null) { clearInterval(L.timer); L.timer = null; } }

  function beginWanted() {
    var w = L.want, R = L.rig, cur, i;
    if (!w || !R || !L.musicOn || L.dance) return;
    cur = liveStates();
    for (i = 0; i < cur.length; i++) if (cur[i].id === w.id) return;
    for (i = 0; i < cur.length; i++) stopState(cur[i], w.fade);
    var S = startTrack(R, w.id, w.fade, R.ctx.currentTime + 0.06, null);
    if (S) L.states.push(S);
    startTimer();
  }

  /* ------------------------------------------------------------------ public API */
  function unlock() {
    var AC_ = AC, ctx, b, s;
    if (!AC_) return false;
    if (!L.rig) {
      try { ctx = new AC_({ latencyHint: 'interactive' }); } catch (e) { try { ctx = new AC_(); } catch (e2) { return false; } }
      L.rig = makeRig(ctx, { offline: false, seed: 7 });
      DEBUG.kickTimes = L.rig.kickLog;
      applyLevels(); syncRig();
      try { ctx.onstatechange = function () { if (ctx.state === 'running') beginWanted(); }; } catch (e3) { /* ignore */ }
    }
    ctx = L.rig.ctx;
    if (ctx.state !== 'running' && !L.holds) {
      try { var pr = ctx.resume(); if (pr && pr.catch) pr.catch(function () { /* needs a gesture */ }); } catch (e4) { /* ignore */ }
    }
    try { b = ctx.createBuffer(1, 1, 22050); s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0); } catch (e5) { /* iOS silent-buffer trick */ }
    L.unlocked = true;
    beginWanted();
    return true;
  }
  function music(id, o) {
    var fade = (o && o.fade !== undefined) ? o.fade : 0.6, i, cur;
    if (!id || id === 'none' || id === 'off') {
      L.want = null; cur = liveStates();
      for (i = 0; i < cur.length; i++) stopState(cur[i], fade);
      return;
    }
    if (!TRACKS[id]) return;
    if (L.dance) danceStop(true);
    L.want = { id: id, fade: fade };
    beginWanted();
  }
  function setMusic(on) {
    on = !!on; L.musicOn = on;
    applyLevels();
    var i, S;
    if (!on) {
      for (i = 0; i < L.states.length; i++) { S = L.states[i]; if (!L.dance || S !== L.dance.S) stopState(S, 0.03); }
    } else beginWanted();
  }
  function setSfx(on) { L.sfxOn = !!on; applyLevels(); }
  function intensity(x) { L.intensity = clamp(+x || 0, 0, 1); syncRig(); }
  function tempoScale(x) { L.tempo = clamp(+x || 1, 0.5, 2); syncRig(); }
  function duck(on) { L.duck = !!on; applyLevels(); }
  function sfx(name, o) {
    var R = L.rig, fn = SFX[name], t, dest, rate, vol, pan, p;
    if (!R || !fn || !L.sfxOn || R.ctx.state !== 'running') return;
    if (R.active >= SFX_VOICES - 6 && !SFX_PRIORITY[name]) return;
    rate = o && o.rate ? clamp(o.rate, 0.4, 3) : 1; vol = o && o.vol !== undefined ? clamp(o.vol, 0, 2) : 1; pan = o && o.pan ? clamp(o.pan, -1, 1) : 0;
    dest = R.sfxBus;
    if (pan && R.ctx.createStereoPanner) { p = R.ctx.createStereoPanner(); p.pan.value = pan; p.connect(R.sfxBus); dest = p; }
    t = R.ctx.currentTime + 0.005; R.cap = SFX_VOICES; syncRig();
    fn(R, dest, t, { rate: rate, vol: vol, pan: pan });
  }

  /* hold / release the audio clock (tab hidden, game paused during the dance) */
  function holdClock() {
    var R = L.rig;
    if (L.holds++ > 0) return;
    L.holdAt = nowMs();
    if (R && R.ctx.state === 'running' && R.ctx.suspend) { L.holdSuspended = true; try { R.ctx.suspend(); } catch (e) { L.holdSuspended = false; } }
  }
  function releaseClock() {
    var R = L.rig, gap;
    if (L.holds === 0) return;
    if (--L.holds > 0) return;
    gap = nowMs() - L.holdAt;
    if (L.dance) L.dance.Gp += gap;
    if (L.holdSuspended && R) { L.holdSuspended = false; try { R.ctx.resume(); } catch (e) { /* ignore */ } }
  }

  function danceStart(bpm) {
    bpm = bpm > 0 ? +bpm : 112;
    if (L.dance) danceStop(true);
    var R = L.rig, beat = 60 / bpm, lead = 0.18, i, cur, t0, D;
    D = L.dance = { bpm: bpm, mode: 'perf', G: 0, Gp: nowMs() + (lead + COUNT_IN * beat) * 1000, S: null, prevWant: L.want, last: -1e9 };
    L.want = null;
    if (R && R.ctx.state === 'running' && !L.holds) {
      D.mode = 'audio'; t0 = R.ctx.currentTime + lead; D.G = t0 + COUNT_IN * beat;
      cur = liveStates();
      for (i = 0; i < cur.length; i++) stopState(cur[i], 0.25);
      R.cap = MAX_VOICES + 8; syncRig();
      for (i = 0; i < COUNT_IN; i++) woodblock(R, R.musicBus, t0 + i * beat, i === 0 ? 1500 : 1100, 0.34);
      R.kickLog = []; DEBUG.kickTimes = R.kickLog;
      D.S = startTrack(R, 'dance', 0, D.G, { bpm: bpm });
      if (D.S) L.states.push(D.S);
      startTimer();
    }
  }
  function danceStop(skipRestore) {
    var D = L.dance;
    if (!D) return;
    L.dance = null;
    if (D.S) stopState(D.S, 0.3);
    if (!skipRestore && !L.want && D.prevWant) music(D.prevWant.id, { fade: D.prevWant.fade });
  }
  function danceBeat() {
    var D = L.dance, R = L.rig, b, lat, ms;
    if (!D) return L.lastBeat;
    if (D.mode === 'audio') {
      if (R.ctx.state !== 'running' && !L.holds) {
        /* the browser took the audio clock away (e.g. iOS interruption): carry on from the wall clock without a jump */
        D.mode = 'perf'; D.Gp = nowMs() - (D.last > -1e8 ? D.last : -COUNT_IN) * 60000 / D.bpm;
      } else {
        lat = clamp(R.ctx.outputLatency || R.ctx.baseLatency || 0, 0, 0.25);
        b = (R.ctx.currentTime - lat - D.G) * D.bpm / 60;
      }
    }
    if (D.mode === 'perf') {
      ms = L.holds ? L.holdAt : nowMs();
      b = (ms - D.Gp) * D.bpm / 60000;
    }
    if (b < D.last) b = D.last;
    D.last = b; L.lastBeat = b;
    return b;
  }

  /* ------------------------------------------------------------------ offline rendering (tests) */
  function render(id, seconds, sr, opt) {
    return new Promise(function (resolve, reject) {
      if (!OAC) { reject(new Error('OfflineAudioContext unavailable')); return; }
      opt = opt || {}; sr = sr || 44100; seconds = seconds || 10;
      var ctx = new OAC(2, Math.ceil(sr * seconds), sr), R = makeRig(ctx, { offline: true, seed: 11 }), S, guard = 0, name;
      R.intensity = opt.intensity !== undefined ? opt.intensity : 1; R.tempo = opt.tempo || 1; R.musicBus.gain.value = MUSIC_LEVEL;
      try {
        if (String(id).indexOf('sfx:') === 0) {
          name = id.slice(4);
          if (!SFX[name]) throw new Error('unknown sfx ' + name);
          R.cap = SFX_VOICES;
          SFX[name](R, R.sfxBus, 0.02, { rate: opt.rate || 1, vol: opt.vol !== undefined ? opt.vol : 1, pan: 0 });
        } else {
          S = startTrack(R, id, 0, 0.02, null);
          if (!S) throw new Error('unknown track ' + id);
          if (S.id === 'dance') S.bpm = opt.bpm || 112;
          /* schedule in 2 s chunks, pausing the offline clock between them: thousands of not-yet-started nodes make
             OfflineAudioContext rendering quadratic, and the live scheduler only ever keeps ~0.15 s pending anyway */
          var pump = function (upTo) { while (!S.stopping && S.next < upTo && guard++ < 100000) advance(R, S, Math.min(upTo, S.next + 1)); };
          var chunk = 2, c;
          pump(chunk + 0.5);
          for (c = chunk; c < seconds - 0.1; c += chunk) {
            (function (cc) { ctx.suspend(cc).then(function () { pump(cc + chunk + 0.5); ctx.resume(); }); })(c);
          }
          DEBUG.renderKicks = R.kickLog;
        }
      } catch (e) { reject(e); return; }
      ctx.startRendering().then(resolve, reject);
    });
  }

  /* ------------------------------------------------------------------ settings, visibility, auto-unlock */
  function readSettings(d) {
    var s = (d && typeof d === 'object') ? d : null, saved = null;
    try { saved = GD.save ? GD.save.get('settings', null) : null; } catch (e) { saved = null; }
    var src = (s && (typeof s.music === 'boolean' || typeof s.sfx === 'boolean')) ? s : saved;
    if (src) {
      if (typeof src.music === 'boolean') setMusic(src.music);
      if (typeof src.sfx === 'boolean') setSfx(src.sfx);
    }
  }
  function setHidden(h) {
    if (h === L.hidden) return;
    L.hidden = h;
    if (h) { holdClock(); stopTimer(); } else { releaseClock(); if (L.rig && L.states.length) startTimer(); }
  }
  function installHooks() {
    readSettings(null);
    if (GD.bus && GD.bus.on) {
      GD.bus.on('settings:changed', function (d) { readSettings(d); });
      GD.bus.on('game:pause', function () {
        if (L.dance) { L.pauseHeld = true; holdClock(); } else { L.muffled = true; applyLevels(); }
      });
      GD.bus.on('game:resume', function () {
        if (L.pauseHeld) { L.pauseHeld = false; releaseClock(); }
        L.muffled = false; applyLevels();
      });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', function () { setHidden(!!document.hidden); });
      var evs = ['pointerup', 'touchend', 'click', 'keydown', 'mouseup'], i;
      var auto = function () {
        unlock();
        if (L.rig && L.rig.ctx.state === 'running') for (var j = 0; j < evs.length; j++) document.removeEventListener(evs[j], auto, true);
      };
      for (i = 0; i < evs.length; i++) document.addEventListener(evs[i], auto, true);
    }
  }

  GD.sound = {
    unlock: unlock, setMusic: setMusic, setSfx: setSfx, music: music, intensity: intensity, tempoScale: tempoScale, duck: duck, sfx: sfx,
    danceStart: danceStart, danceBeat: danceBeat, danceStop: danceStop,
    isMusicOn: function () { return L.musicOn; }, isSfxOn: function () { return L.sfxOn; },
    tracks: TRACK_IDS.slice(), sfxNames: SFX_NAMES.slice(),
    _render: render, _debug: DEBUG
  };
  DEBUG.rig = function () { return L.rig; };
  DEBUG.state = function () { return { want: L.want, states: L.states.map(function (s) { return { id: s.id, stopping: s.stopping, step: s.step }; }), dance: L.dance && { mode: L.dance.mode, bpm: L.dance.bpm }, ctx: L.rig && L.rig.ctx.state }; };
  DEBUG.analyser = function () {
    var R = L.rig;
    if (!R) return null;
    if (!R.analyser) { R.analyser = R.ctx.createAnalyser(); R.analyser.fftSize = 1024; R.clip.connect(R.analyser); }
    return R.analyser;
  };
  DEBUG.tune = function (id) { var d = TRACKS[id]; return d ? { bpm: d.bpm, bar: d.bar, mel: d.mel, harm: d.harm } : null; };
  installHooks();
})();
