/* Holiday Party - audio.js
 * Party.Audio: everything is synthesised with WebAudio. No audio files.
 *  Audio.resume()                       create/resume the AudioContext (core calls it on every user gesture)
 *  Audio.mute(bool), Audio.muted
 *  Audio.note(freq, dur, {type, vol, when, attack, slide})
 *        freq = Hz or a note name like 'C4', 'F#5', 'Bb3'; dur seconds; when = seconds from now (default 0);
 *        slide = end frequency (glide). Returns the OscillatorNode, or null when silent.
 *  Audio.melody(notes, {bpm, type, vol, loop, onEnd}) -> { stop(), playing }
 *        notes: array of [note, beats] | {note, beats} | note (1 beat). note = name, Hz, or null / 'r' / '-' for a rest.
 *        A melody started before the first gesture waits, then plays once sound is allowed.
 *  Audio.sfx(name)   pop ding boom whistle crackle fuse snip stick boo tada scratch ding2 sizzle splash oops cheer
 *  Audio.tunes       ready-made public-domain note lists: jingle, birthday, auld, mountainKing
 * Before any user gesture nothing plays (browsers block it); calls are quietly ignored.
 */
(function () {
  'use strict';

  var ctx = null, master = null, noiseBuf = null, muted = false, hidden = false;

  function noop() {}
  function makeNoise() {
    var len = Math.floor(ctx.sampleRate * 1.5);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  function resume() {
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { ctx = new AC(); } catch (e) { ctx = null; return; }
      var comp = ctx.createDynamicsCompressor();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.8;
      master.connect(comp);
      comp.connect(ctx.destination);
      makeNoise();
    }
    if (ctx.state === 'suspended' && !hidden) {
      var p = ctx.resume();
      if (p && p.catch) p.catch(noop);
    }
  }
  function live() { return ctx && !muted && ctx.state !== 'closed'; }
  function now() { return ctx.currentTime; }

  var NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function toFreq(n) {
    if (typeof n === 'number') return n;
    var m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(String(n).trim());
    if (!m) return 0;
    var semi = NOTE[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    var midi = 12 * (parseInt(m[3], 10) + 1) + semi;
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  // One enveloped oscillator. Returns { osc, g } or null.
  function voice(freq, dur, o) {
    if (!live()) return null;
    o = o || {};
    var f = toFreq(freq);
    if (!(f > 0)) return null;
    var t0 = now() + Math.max(0, o.when || 0);
    var vol = o.vol == null ? 0.2 : o.vol, a = o.attack == null ? 0.01 : o.attack;
    dur = Math.max(0.03, dur || 0.2);
    var osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(f, t0);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, toFreq(o.slide)), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + Math.min(a, dur * 0.5));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(o.dest || master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
    return { osc: osc, g: g };
  }
  function note(freq, dur, o) { var v = voice(freq, dur, o); return v ? v.osc : null; }

  // Filtered noise burst.
  function noise(dur, o) {
    if (!live()) return;
    o = o || {};
    var t0 = now() + (o.when || 0), vol = o.vol == null ? 0.2 : o.vol;
    var src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    var f = ctx.createBiquadFilter();
    f.type = o.filter || 'lowpass';
    f.frequency.setValueAtTime(o.freq || 1000, t0);
    if (o.freqEnd) f.frequency.exponentialRampToValueAtTime(o.freqEnd, t0 + dur);
    f.Q.value = o.q == null ? 1 : o.q;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + (o.attack == null ? 0.005 : o.attack));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + dur + 0.05);
  }

  var SFX = {
    pop: function () { note(700, 0.09, { type: 'sine', vol: 0.3, slide: 160 }); },
    ding: function () {
      note(1318.5, 0.7, { type: 'sine', vol: 0.22 });
      note(2637, 0.4, { type: 'sine', vol: 0.06 });
    },
    ding2: function () {
      note(880, 0.25, { type: 'triangle', vol: 0.22 });
      note(1318.5, 0.6, { type: 'triangle', vol: 0.22, when: 0.12 });
    },
    boom: function () {
      noise(1.1, { filter: 'lowpass', freq: 900, freqEnd: 120, vol: 0.55 });
      note(110, 0.6, { type: 'sine', vol: 0.45, slide: 38 });
    },
    whistle: function () {
      note(500, 0.8, { type: 'sine', vol: 0.12, slide: 2200, attack: 0.05 });
      noise(0.8, { filter: 'bandpass', freq: 1500, freqEnd: 5000, q: 6, vol: 0.06 });
    },
    crackle: function () {
      for (var i = 0; i < 14; i++) noise(0.03, { filter: 'highpass', freq: 2500, vol: 0.18 + Math.random() * 0.15, when: Math.random() * 0.7 });
    },
    fuse: function () {
      noise(0.55, { filter: 'highpass', freq: 4000, vol: 0.1, attack: 0.03 });
      for (var i = 0; i < 5; i++) noise(0.015, { filter: 'highpass', freq: 6000, vol: 0.12, when: Math.random() * 0.5 });
    },
    snip: function () {
      noise(0.035, { filter: 'highpass', freq: 3500, vol: 0.3 });
      noise(0.035, { filter: 'highpass', freq: 3000, vol: 0.3, when: 0.07 });
      note(2400, 0.04, { type: 'square', vol: 0.04, when: 0.07 });
    },
    stick: function () {
      note(260, 0.12, { type: 'sine', vol: 0.35, slide: 120 });
      noise(0.06, { filter: 'lowpass', freq: 700, vol: 0.2 });
    },
    boo: function () {
      if (!live()) return;
      var t0 = now(), osc = ctx.createOscillator(), lfo = ctx.createOscillator(), lg = ctx.createGain();
      var f = ctx.createBiquadFilter(), g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(210, t0);
      osc.frequency.exponentialRampToValueAtTime(120, t0 + 0.7);
      lfo.frequency.value = 6; lg.gain.value = 10;
      lfo.connect(lg); lg.connect(osc.frequency);
      f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 4;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.3, t0 + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.75);
      osc.connect(f); f.connect(g); g.connect(master);
      osc.start(t0); lfo.start(t0); osc.stop(t0 + 0.8); lfo.stop(t0 + 0.8);
    },
    tada: function () {
      var n = [523.25, 659.25, 783.99];
      for (var i = 0; i < 3; i++) note(n[i], 0.16, { type: 'triangle', vol: 0.22, when: i * 0.09 });
      note(1046.5, 0.8, { type: 'triangle', vol: 0.25, when: 0.3 });
      note(783.99, 0.8, { type: 'triangle', vol: 0.15, when: 0.3 });
      note(659.25, 0.8, { type: 'triangle', vol: 0.12, when: 0.3 });
    },
    scratch: function () {
      noise(0.14, { filter: 'bandpass', freq: 3200, freqEnd: 500, q: 3, vol: 0.4 });
      noise(0.16, { filter: 'bandpass', freq: 600, freqEnd: 2600, q: 3, vol: 0.35, when: 0.14 });
    },
    sizzle: function () {
      noise(0.9, { filter: 'bandpass', freq: 5200, q: 1.5, vol: 0.12, attack: 0.05 });
      for (var i = 0; i < 8; i++) noise(0.02, { filter: 'highpass', freq: 5000, vol: 0.1, when: Math.random() * 0.8 });
    },
    splash: function () {
      noise(0.55, { filter: 'lowpass', freq: 4000, freqEnd: 300, vol: 0.35 });
      note(400, 0.2, { type: 'sine', vol: 0.12, slide: 900 });
    },
    oops: function () {
      note(520, 0.18, { type: 'triangle', vol: 0.25, slide: 480 });
      note(400, 0.35, { type: 'triangle', vol: 0.25, slide: 300, when: 0.2 });
    },
    cheer: function () {
      noise(1.3, { filter: 'bandpass', freq: 1100, q: 0.8, vol: 0.18, attack: 0.25 });
      noise(1.1, { filter: 'bandpass', freq: 2400, q: 1.2, vol: 0.1, attack: 0.2, when: 0.1 });
      var n = [523.25, 659.25, 783.99, 1046.5];
      for (var i = 0; i < 4; i++) note(n[i], 0.3, { type: 'square', vol: 0.05, when: 0.1 + i * 0.1 });
    }
  };
  function sfx(name) {
    if (!live()) return;
    var f = SFX[name];
    if (f) { try { f(); } catch (e) { /* never let a sound break the game */ } }
  }

  function parse(notes) {
    var out = [];
    for (var i = 0; i < (notes ? notes.length : 0); i++) {
      var n = notes[i], f, b;
      if (Array.isArray(n)) { f = n[0]; b = n[1]; }
      else if (n && typeof n === 'object') { f = n.note; b = n.beats; }
      else { f = n; b = 1; }
      var rest = f == null || f === 'r' || f === '-' || f === 'R';
      out.push({ f: rest ? 0 : toFreq(f), b: b > 0 ? b : 1 });
    }
    return out;
  }
  function melody(notes, o) {
    o = o || {};
    var list = parse(notes), beat = 60 / (o.bpm || 120);
    var type = o.type || 'triangle', vol = o.vol == null ? 0.15 : o.vol, loop = !!o.loop;
    var i = 0, nextT = 0, timer = 0, voices = [];
    var h = { playing: true, stop: stop };
    function tick() {
      timer = 0;
      if (!h.playing) return;
      if (ctx && ctx.state === 'running' && list.length) {
        var t = now();
        if (!nextT || nextT < t - 0.5) nextT = t + 0.05;
        while (nextT < t + 0.3) {
          var n = list[i], d = n.b * beat;
          if (n.f > 0) {
            var v = voice(n.f, d * 0.92, { type: type, vol: vol, when: nextT - t, attack: 0.015 });
            if (v) voices.push(v);
          }
          nextT += d; i++;
          if (i >= list.length) {
            if (loop) i = 0;
            else {
              var left = Math.max(0, nextT - t);
              timer = setTimeout(function () { if (h.playing) { h.playing = false; if (o.onEnd) o.onEnd(); } }, left * 1000);
              return;
            }
          }
        }
        if (voices.length > 24) voices.splice(0, voices.length - 24);
      } else if (!list.length) { h.playing = false; return; }
      timer = setTimeout(tick, 60);
    }
    function stop() {
      if (!h.playing && !timer) return;
      h.playing = false;
      clearTimeout(timer); timer = 0;
      if (!ctx) return;
      var t = now();
      for (var k = 0; k < voices.length; k++) {
        try {
          voices[k].g.gain.cancelScheduledValues(t);
          voices[k].g.gain.setTargetAtTime(0.0001, t, 0.02);
          voices[k].osc.stop(t + 0.12);
        } catch (e) { /* already stopped */ }
      }
      voices.length = 0;
    }
    tick();
    return h;
  }

  var tunes = {
    // Jingle Bells chorus (J. Pierpont, public domain)
    jingle: [
      ['E4', 1], ['E4', 1], ['E4', 2], ['E4', 1], ['E4', 1], ['E4', 2],
      ['E4', 1], ['G4', 1], ['C4', 1.5], ['D4', 0.5], ['E4', 4],
      ['F4', 1], ['F4', 1], ['F4', 1.5], ['F4', 0.5], ['F4', 1], ['E4', 1], ['E4', 1], ['E4', 0.5], ['E4', 0.5],
      ['E4', 1], ['D4', 1], ['D4', 1], ['E4', 1], ['D4', 2], ['G4', 2],
      ['E4', 1], ['E4', 1], ['E4', 2], ['E4', 1], ['E4', 1], ['E4', 2],
      ['E4', 1], ['G4', 1], ['C4', 1.5], ['D4', 0.5], ['E4', 4],
      ['F4', 1], ['F4', 1], ['F4', 1.5], ['F4', 0.5], ['F4', 1], ['E4', 1], ['E4', 1], ['E4', 0.5], ['E4', 0.5],
      ['G4', 1], ['G4', 1], ['F4', 1], ['D4', 1], ['C4', 4]
    ],
    // Happy Birthday (public domain)
    birthday: [
      ['G4', 0.75], ['G4', 0.25], ['A4', 1], ['G4', 1], ['C5', 1], ['B4', 2],
      ['G4', 0.75], ['G4', 0.25], ['A4', 1], ['G4', 1], ['D5', 1], ['C5', 2],
      ['G4', 0.75], ['G4', 0.25], ['G5', 1], ['E5', 1], ['C5', 1], ['B4', 1], ['A4', 2],
      ['F5', 0.75], ['F5', 0.25], ['E5', 1], ['C5', 1], ['D5', 1], ['C5', 3]
    ],
    // Auld Lang Syne (traditional)
    auld: [
      ['C4', 1], ['F4', 1.5], ['F4', 0.5], ['F4', 1], ['A4', 1], ['G4', 1.5], ['F4', 0.5], ['G4', 1], ['A4', 1],
      ['F4', 1.5], ['F4', 0.5], ['A4', 1], ['C5', 1], ['D5', 3], ['D5', 1],
      ['C5', 1.5], ['A4', 0.5], ['A4', 1], ['F4', 1], ['G4', 1.5], ['F4', 0.5], ['G4', 1], ['A4', 1],
      ['F4', 1.5], ['D4', 0.5], ['D4', 1], ['C4', 1], ['F4', 3]
    ],
    // In the Hall of the Mountain King, opening (Grieg, public domain)
    mountainKing: [
      ['A3', 0.5], ['B3', 0.5], ['C4', 0.5], ['D4', 0.5], ['E4', 0.5], ['C4', 0.5], ['E4', 1],
      ['D#4', 0.5], ['B3', 0.5], ['D#4', 1], ['D4', 0.5], ['Bb3', 0.5], ['D4', 1],
      ['A3', 0.5], ['B3', 0.5], ['C4', 0.5], ['D4', 0.5], ['E4', 0.5], ['C4', 0.5], ['E4', 0.5], ['A4', 0.5],
      ['G4', 0.5], ['E4', 0.5], ['C4', 0.5], ['E4', 0.5], ['G4', 2]
    ]
  };

  var A = {
    get muted() { return muted; },
    resume: resume,
    mute: function (b) {
      muted = !!b;
      if (ctx && master) master.gain.setTargetAtTime(muted ? 0 : 0.8, now(), 0.03);
    },
    note: note,
    melody: melody,
    sfx: sfx,
    tunes: tunes,
    sfxNames: Object.keys(SFX),
    _pause: function (b) { // core: tab hidden / shown
      hidden = !!b;
      if (!ctx) return;
      var p = hidden ? ctx.suspend() : ctx.resume();
      if (p && p.catch) p.catch(noop);
    }
  };
  if (window.Party) window.Party.Audio = A;
})();
