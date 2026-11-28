/* Holiday Party - level3.js: Happy New Year fireworks.
 * Walk round a snowy night park. Keys 1-5 (or the 5 buttons) plant a firework at your feet; its fuse fizzes
 * and a warning ring shows the blast. Get out of the ring before the fuse burns down: it shoots up and bursts
 * in the sky (+1). Still inside: comic bonk, sooty face, no count, try again. No lives, no game over.
 * After the goal: 5-4-3-2-1, the clock strikes midnight, "HAPPY NEW YEAR, <NAME>!", a big show, complete().
 * Sky fireworks draw into a half-size trail canvas that fades a little each frame (cheap trails + soft glow).
 * Every particle comes from one fixed pool (MAXP), so even the finale never allocates more.
 */
(function () {
  'use strict';

  var GOAL = 10, FAST_GOAL = 2;
  var TAU = Math.PI * 2;
  var SPEED = 330, R = 170;            // walk speed px/s, blast radius px
  var FUSE0 = 2.6, FUSE1 = 1.9;        // fuse at the start / at the end of the level
  var HORIZON = 330, MINY = 400, MAXY = 605, MINX = 50, MAXX = 800, TOUCH_MINX = 295;
  var MAXP = 900, MAXROCKETS = 14, MAXPUFFS = 14;
  var FONT = "'Comic Sans MS', 'Comic Sans', 'Chalkboard SE', 'Marker Felt', 'Segoe UI', cursive, sans-serif";

  // Colours (index = particle colour, one glow sprite each)
  var PAL = ['#5CE1FF', '#FFFFFF', '#FF4FD8', '#B47CFF', '#FFC93C', '#FF9A2E', '#7BFF8A', '#FF3B5C', '#FF9EC4', '#FFE7A0'];
  var SPARK = 9;
  var KINDS = [
    { name: 'Ring', cls: 'sky', c0: 0, c1: 1, tube: '#4FC3F7' },
    { name: 'Ball', cls: 'purple', c0: 2, c1: 3, tube: '#B266FF' },
    { name: 'Willow', cls: '', c0: 4, c1: 5, tube: '#FFB703' },
    { name: 'Crackle', cls: 'mint', c0: 6, c1: 1, tube: '#2EC4B6' },
    { name: 'Heart', cls: 'pink', c0: 7, c1: 8, tube: '#FF5FA2' }
  ];
  var CHEERS = ['Safe!', 'Whoosh!', 'Nice run!', 'Brilliant!', 'Woohoo!', 'Zoom!'];
  var DIGITS = ['5', '4', '3', '2', '1'];
  var DASH = [16, 12], NODASH = [];

  function hexA(h, a) {
    var n = parseInt(h.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function artRand(seed) { // fixed art layout, independent of host.rand()
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rrect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
  }

  // ---------- Static art (built once per level start) ----------
  function makeSprite(col) {
    var c = document.createElement('canvas'); c.width = c.height = 32;
    var g = c.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)');
    gr.addColorStop(0.1, col);
    gr.addColorStop(0.4, hexA(col, 0.3));
    gr.addColorStop(1, hexA(col, 0));
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    return c;
  }

  function pine(g, x, y, h) {
    var w = h * 0.55;
    g.fillStyle = '#4A3424'; g.fillRect(x - h * 0.05, y - h * 0.16, h * 0.1, h * 0.16);
    for (var i = 0; i < 3; i++) {
      var by = y - h * 0.12 - i * h * 0.26, ww = w * (1 - i * 0.24), top = by - h * 0.42;
      g.fillStyle = '#1E4A4F';
      g.beginPath(); g.moveTo(x - ww / 2, by); g.lineTo(x + ww / 2, by); g.lineTo(x, top); g.closePath(); g.fill();
      g.fillStyle = '#F2F7FF';
      g.beginPath(); g.moveTo(x - ww * 0.22, top + (by - top) * 0.45); g.lineTo(x, top); g.lineTo(x + ww * 0.22, top + (by - top) * 0.45);
      g.quadraticCurveTo(x, top + (by - top) * 0.32, x - ww * 0.22, top + (by - top) * 0.45); g.fill();
    }
  }
  function lamp(g, x, y) {
    var gl = g.createRadialGradient(x, y - 92, 0, x, y - 92, 70);
    gl.addColorStop(0, 'rgba(255,220,140,0.55)'); gl.addColorStop(1, 'rgba(255,220,140,0)');
    g.fillStyle = gl; g.fillRect(x - 70, y - 162, 140, 140);
    g.fillStyle = '#20203F'; g.fillRect(x - 3, y - 88, 6, 88); g.fillRect(x - 9, y - 6, 18, 6);
    g.fillStyle = '#FFE6A6'; rrect(g, x - 9, y - 106, 18, 20, 4); g.fill();
    g.fillStyle = '#20203F'; g.beginPath(); g.moveTo(x - 13, y - 104); g.lineTo(x + 13, y - 104); g.lineTo(x, y - 116); g.closePath(); g.fill();
    g.fillStyle = '#F2F7FF'; g.fillRect(x - 12, y - 108, 24, 4);
  }

  function buildBg(dpr) {
    var c = document.createElement('canvas');
    c.width = Math.round(960 * dpr); c.height = Math.round(640 * dpr);
    var g = c.getContext('2d'), r = artRand(2027), i, x, y, w, h;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // night sky
    var sky = g.createLinearGradient(0, 0, 0, HORIZON);
    sky.addColorStop(0, '#060A2A'); sky.addColorStop(0.55, '#141D5A'); sky.addColorStop(1, '#3B347F');
    g.fillStyle = sky; g.fillRect(0, 0, 960, HORIZON + 20);
    for (i = 0; i < 150; i++) {
      x = r() * 960; y = r() * (HORIZON - 80);
      g.globalAlpha = 0.35 + r() * 0.65;
      g.fillStyle = r() < 0.2 ? '#FFF1B8' : '#FFFFFF';
      w = r() < 0.12 ? 2.4 : 1.3;
      g.fillRect(x, y, w, w);
    }
    g.globalAlpha = 1;
    // moon
    var mg = g.createRadialGradient(205, 125, 10, 205, 125, 95);
    mg.addColorStop(0, 'rgba(255,240,190,0.35)'); mg.addColorStop(1, 'rgba(255,240,190,0)');
    g.fillStyle = mg; g.fillRect(110, 30, 190, 190);
    var moon = document.createElement('canvas'); moon.width = moon.height = 64;
    var mc = moon.getContext('2d');
    mc.fillStyle = '#FFF3C4'; mc.beginPath(); mc.arc(32, 32, 30, 0, TAU); mc.fill();
    mc.globalCompositeOperation = 'destination-out';
    mc.beginPath(); mc.arc(46, 23, 27, 0, TAU); mc.fill();
    g.drawImage(moon, 173, 93);
    // far skyline
    x = -10;
    while (x < 970) {
      w = 34 + r() * 46; h = 50 + r() * 70;
      g.fillStyle = '#1A2052'; g.fillRect(x, HORIZON - h, w, h + 10);
      g.fillStyle = '#FFD86B';
      for (var wy = HORIZON - h + 8; wy < HORIZON - 8; wy += 13)
        for (var wx = x + 5; wx < x + w - 7; wx += 10) if (r() < 0.28) { g.globalAlpha = 0.45 + r() * 0.4; g.fillRect(wx, wy, 4, 6); }
      g.globalAlpha = 1;
      x += w + 2;
    }
    // near skyline (darker, with a dome and an antenna)
    var near = [[0, 70, 62], [66, 50, 95], [118, 80, 48], [300, 60, 84], [362, 46, 58], [420, 90, 40], [700, 70, 74], [772, 54, 104], [828, 84, 56], [914, 50, 88]];
    for (i = 0; i < near.length; i++) {
      x = near[i][0]; w = near[i][1]; h = near[i][2];
      g.fillStyle = '#10143A'; g.fillRect(x, HORIZON - h, w, h + 10);
      g.fillStyle = '#FFE08A';
      for (wy = HORIZON - h + 10; wy < HORIZON - 10; wy += 15)
        for (wx = x + 6; wx < x + w - 8; wx += 12) if (r() < 0.32) { g.globalAlpha = 0.5 + r() * 0.45; g.fillRect(wx, wy, 5, 7); }
      g.globalAlpha = 1;
    }
    g.fillStyle = '#10143A';
    g.beginPath(); g.arc(456, HORIZON - 40, 30, Math.PI, 0); g.fill(); g.fillRect(452, HORIZON - 84, 4, 16);
    g.fillRect(797, HORIZON - 134, 3, 32);
    g.fillStyle = '#FF5A5A'; g.beginPath(); g.arc(798.5, HORIZON - 135, 3, 0, TAU); g.fill();
    // clock tower (the face and hands are drawn live)
    g.fillStyle = '#1C1F4E';
    g.fillRect(578, 150, 64, HORIZON - 140);
    g.fillRect(570, 228, 80, 10);
    g.beginPath(); g.moveTo(572, 152); g.lineTo(648, 152); g.lineTo(610, 86); g.closePath(); g.fill();
    g.fillRect(608, 70, 4, 18);
    g.fillStyle = '#FFE08A';
    for (wy = 250; wy < HORIZON - 14; wy += 26) { g.fillRect(596, wy, 8, 14); g.fillRect(616, wy, 8, 14); }
    var cg = g.createRadialGradient(610, 196, 20, 610, 196, 62);
    cg.addColorStop(0, 'rgba(255,236,170,0.45)'); cg.addColorStop(1, 'rgba(255,236,170,0)');
    g.fillStyle = cg; g.fillRect(548, 134, 124, 124);
    // snowy ground
    var gr = g.createLinearGradient(0, HORIZON, 0, 640);
    gr.addColorStop(0, '#93A6D8'); gr.addColorStop(0.3, '#C3D0F0'); gr.addColorStop(1, '#EEF3FF');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(0, 640); g.lineTo(0, HORIZON + 4);
    for (x = 0; x <= 960; x += 40) g.quadraticCurveTo(x + 20, HORIZON - 6 + (r() * 8), x + 40, HORIZON + 4);
    g.lineTo(960, 640); g.closePath(); g.fill();
    // soft drifts
    g.fillStyle = 'rgba(255,255,255,0.35)';
    for (i = 0; i < 7; i++) { g.beginPath(); g.ellipse(r() * 960, 420 + r() * 200, 80 + r() * 90, 14 + r() * 10, 0, 0, TAU); g.fill(); }
    // back row of the park: trees, lamps, a snowman, string lights
    var trees = [[30, 392, 92], [92, 386, 70], [345, 384, 66], [520, 390, 84], [700, 386, 72], [770, 392, 96]];
    for (i = 0; i < trees.length; i++) pine(g, trees[i][0], trees[i][1], trees[i][2]);
    lamp(g, 250, 392); lamp(g, 640, 392);
    g.strokeStyle = '#2A2450'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(250, 290); g.quadraticCurveTo(445, 345, 640, 290); g.stroke();
    var bulbs = ['#FF5FA2', '#FFC93C', '#5CE1FF', '#7BFF8A', '#B47CFF'];
    for (i = 1; i < 14; i++) {
      var u = i / 14, bx = 250 + 390 * u, by = 290 + 2 * u * (1 - u) * 55;
      g.fillStyle = hexA(bulbs[i % 5], 0.35); g.beginPath(); g.arc(bx, by + 5, 9, 0, TAU); g.fill();
      g.fillStyle = bulbs[i % 5]; g.beginPath(); g.arc(bx, by + 5, 4, 0, TAU); g.fill();
    }
    // snowman
    g.fillStyle = '#FAFCFF'; g.strokeStyle = '#9FB0D8'; g.lineWidth = 2;
    g.beginPath(); g.arc(168, 372, 20, 0, TAU); g.fill(); g.stroke();
    g.beginPath(); g.arc(168, 340, 14, 0, TAU); g.fill(); g.stroke();
    g.fillStyle = '#1B1440'; g.fillRect(156, 318, 24, 5); g.fillRect(160, 304, 16, 15);
    g.fillRect(162, 336, 3, 3); g.fillRect(171, 336, 3, 3);
    g.fillStyle = '#FF8A1F'; g.beginPath(); g.moveTo(168, 342); g.lineTo(180, 345); g.lineTo(168, 346); g.fill();
    g.fillStyle = '#D7263D'; g.fillRect(155, 352, 26, 5);
    // glints in the snow
    g.fillStyle = '#FFFFFF';
    for (i = 0; i < 90; i++) { g.globalAlpha = 0.4 + r() * 0.6; g.fillRect(r() * 960, 400 + r() * 240, 1.6, 1.6); }
    g.globalAlpha = 1;
    return c;
  }

  function drawClock(ctx, cx, cy, rad, mins, secs) {
    ctx.fillStyle = '#7A5A12';
    ctx.beginPath(); ctx.arc(cx, cy, rad + rad * 0.12, 0, TAU); ctx.fill();
    ctx.fillStyle = '#FFF6D8';
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#3A2A10'; ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.5, rad * 0.06);
    ctx.beginPath();
    for (var i = 0; i < 12; i++) {
      var a = i / 12 * TAU, r0 = i % 3 === 0 ? rad * 0.74 : rad * 0.84;
      ctx.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0);
      ctx.lineTo(cx + Math.sin(a) * rad * 0.92, cy - Math.cos(a) * rad * 0.92);
    }
    ctx.stroke();
    var ha = ((11 + mins / 60) / 12) * TAU, ma = (mins / 60) * TAU;
    ctx.lineWidth = rad * 0.12;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.sin(ha) * rad * 0.5, cy - Math.cos(ha) * rad * 0.5); ctx.stroke();
    ctx.lineWidth = rad * 0.08;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.sin(ma) * rad * 0.8, cy - Math.cos(ma) * rad * 0.8); ctx.stroke();
    if (secs != null) {
      var sa = secs / 60 * TAU;
      ctx.strokeStyle = '#D7263D'; ctx.lineWidth = rad * 0.035;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.sin(sa) * rad * 0.86, cy - Math.cos(sa) * rad * 0.86); ctx.stroke();
    }
    ctx.fillStyle = '#3A2A10';
    ctx.beginPath(); ctx.arc(cx, cy, rad * 0.08, 0, TAU); ctx.fill();
    ctx.lineCap = 'butt';
  }

  Party.registerLevel(3, {
    title: 'New Year Fireworks',
    holiday: 'newyear',
    intro: ['Move with the arrows, WASD or the pad', 'Press 1-5 to put a firework down, then run out of the ring before it goes BANG!'],
    create: function (host) {
      var Chars = host.Chars, A = host.Audio;
      var goal = host.debug.fast ? FAST_GOAL : GOAL;
      var touch = (navigator.maxTouchPoints || 0) > 0 || !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      var minX = touch ? TOUCH_MINX : MINX;
      var rand = host.rand;
      var dpr = host.canvas.width / host.W || 1;
      var bg = buildBg(dpr);
      var sprites = PAL.map(makeSprite);
      var tc = document.createElement('canvas'); tc.width = 480; tc.height = 320;
      var tctx = tc.getContext('2d');
      tctx.lineCap = 'round';

      // ---------- state ----------
      var t = 0, count = 0, caught = 0, plants = 0, ignored = 0;
      var px = (minX + MAXX) / 2, py = 505, facing = 1, moving = false;
      var phase = 'play', phaseT = 0;                 // play -> wait -> countdown -> show -> done
      var fw = { on: false, x: 0, y: 0, k: 0, fuse: 0, left: 0, pulse: 0, sparkAcc: 0, hissT: 0, tx: 0, ty: 0 };
      var sootyT = 0, squashT = 0;
      var hintStep = 0;                               // 0 = how to plant, 1 = run away, 2 = learned
      var tempHint = '', tempHintT = 0, hintCache = { text: '', w: 0 };
      var flashA = 0, flashC = 0, boomCool = 0, crackCool = 0, fade = 0.06, ghostT = 0, quietT = 0;
      var showNext = 0, melody = null, banner = null, cdStep = -1, completed = false;
      var pose = { move: 'idle', t: 0, facing: 1 };
      var shock = { on: false, x: 0, y: 0, t: 0 };

      // particle pool
      var P = [], free = [], live = 0, i;
      for (i = 0; i < MAXP; i++) {
        P.push({ on: false, x: 0, y: 0, ox: 0, oy: 0, vx: 0, vy: 0, life: 0, max: 1, c: 0, s: 2, g: 0, drag: 1, head: true, crk: false, slow: false });
        free.push(MAXP - 1 - i);
      }
      function spawn(x, y, vx, vy, life, c, s, g, drag, head) {
        if (!free.length) return null;
        var p = P[free.pop()];
        p.on = true; p.x = p.ox = x; p.y = p.oy = y; p.vx = vx; p.vy = vy;
        p.life = p.max = life; p.c = c; p.s = s; p.g = g; p.drag = drag; p.head = head; p.crk = false; p.slow = false;
        live++;
        return p;
      }
      var rockets = [];
      for (i = 0; i < MAXROCKETS; i++) rockets.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, ty: 0, k: 0, acc: 0 });
      var puffs = [];
      for (i = 0; i < MAXPUFFS; i++) puffs.push({ on: false, x: 0, y: 0, r: 0, vx: 0, vy: 0, life: 0 });
      var flakes = [], ar = artRand(77);
      for (i = 0; i < 60; i++) flakes.push({ x: ar() * 960, y: ar() * 640, v: 22 + ar() * 34, s: 1.2 + ar() * 2.2, ph: ar() * TAU });
      var twinkles = [];
      for (i = 0; i < 22; i++) twinkles.push({ x: ar() * 960, y: 70 + ar() * 200, ph: ar() * TAU, sp: 1.5 + ar() * 2.5 });

      // ---------- sound ----------
      function sfx(n) { if (A) A.sfx(n); }
      function note(f, d, o) { if (A) A.note(f, d, o); }
      function bonk() {
        note(520, 0.12, { type: 'square', vol: 0.12, slide: 140 });
        note(160, 0.25, { type: 'triangle', vol: 0.3, slide: 70, when: 0.05 });
        note(900, 0.18, { type: 'sine', vol: 0.12, slide: 1500, when: 0.2 });
        note(1100, 0.18, { type: 'sine', vol: 0.1, slide: 700, when: 0.36 });
      }

      // ---------- UI ----------
      host.hud({ label: 'Fireworks', value: 0, total: goal });
      var btns = [];
      KINDS.forEach(function (K, k) {
        var b = host.button({
          label: (k + 1) + '\n' + K.name, x: 838, y: 140 + k * 96, w: 110, h: 90, cls: 'small' + (K.cls ? ' ' + K.cls : ''),
          keys: ['Digit' + (k + 1), 'Numpad' + (k + 1)],
          onPress: function () { plant(k); }
        });
        b.setAttribute('data-l3', 'plant' + (k + 1));
        b.setAttribute('aria-label', 'Firework ' + (k + 1) + ': ' + K.name);
        btns.push(b);
      });
      var pad = touch ? host.dpad({ x: 135, y: 505 }) : null;
      function dimButtons(on) { for (var j = 0; j < btns.length; j++) btns[j].style.opacity = on ? '0.5' : ''; }
      function hideControls() {
        for (var j = 0; j < btns.length; j++) btns[j].style.display = 'none';
        if (pad) pad.el.style.display = 'none';
      }
      function hint(text, secs) { tempHint = text; tempHintT = secs; }

      // ---------- gameplay ----------
      function scaleAt(y) { return 0.5 + 0.18 * (y - MINY) / (MAXY - MINY); }
      function fuseNow() { return FUSE0 - (FUSE0 - FUSE1) * Math.min(1, count / Math.max(1, goal - 1)); }
      function tubeTop(x, y) { var s = scaleAt(y) / 0.6; return y - 48 * s; }
      function fuseTip() { // fills fw.tx/ty: the burning end of the fuse
        var s = scaleAt(fw.y) / 0.6, u = fw.left / fw.fuse, top = tubeTop(fw.x, fw.y);
        fw.tx = fw.x + Math.sin(u * 3.2) * 7 * s; fw.ty = top - u * 24 * s;
      }

      function plant(k) {
        if (phase !== 'play') return;
        if (fw.on) { ignored++; hint('One firework at a time!', 1.3); note(330, 0.08, { type: 'sine', vol: 0.12 }); return; }
        if (sootyT > 0) { ignored++; hint('Shake off the soot first!', 1.1); return; }
        fw.on = true; fw.x = px; fw.y = py; fw.k = k; fw.fuse = fw.left = fuseNow(); fw.pulse = 0; fw.sparkAcc = 0; fw.hissT = 0.45;
        fuseTip();
        plants++;
        if (hintStep === 0) hintStep = 1;
        sfx('stick'); sfx('fuse');
        dimButtons(true);
      }

      function groundSparks(x, y, c, n, up) {
        for (var j = 0; j < n; j++) {
          var a = -Math.PI / 2 + (rand() - 0.5) * (up ? 1.6 : 3.4), s = 150 + rand() * 260;
          spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.4 + rand() * 0.35, j % 3 ? c : SPARK, 2.4, 700, 1.2, true);
        }
      }
      function puff(x, y, n) {
        for (var j = 0, made = 0; j < puffs.length && made < n; j++) {
          var q = puffs[j];
          if (q.on) continue;
          q.on = true; q.x = x + (rand() - 0.5) * 90; q.y = y + (rand() - 0.5) * 50; q.r = 12 + rand() * 12;
          q.vx = (q.x - x) * 1.2; q.vy = -20 - rand() * 40; q.life = 1 + rand() * 0.5;
          made++;
        }
      }
      function launch(x0, y0, k, tx, ty) {
        for (var j = 0; j < rockets.length; j++) {
          var rk = rockets[j];
          if (rk.on) continue;
          var dur = 0.7 + rand() * 0.2;
          rk.on = true; rk.x = x0; rk.y = y0; rk.k = k; rk.ty = ty; rk.acc = 0;
          rk.vx = (tx - x0) / dur; rk.vy = (ty - y0) / dur;
          return true;
        }
        return false;
      }

      function blow() {
        var d = Math.sqrt((px - fw.x) * (px - fw.x) + (py - fw.y) * (py - fw.y)), K = KINDS[fw.k];
        fw.on = false;
        dimButtons(false);
        shock.on = true; shock.x = fw.x; shock.y = fw.y; shock.t = 0;
        if (d < R) {
          caught++;
          sootyT = 1.5; squashT = 0.4;
          host.toast('Oof!', 1100);
          sfx('boom'); bonk();
          host.shake(10, 0.35);
          puff(px, py - 50, 8); puff(fw.x, fw.y - 10, 4);
          groundSparks(fw.x, fw.y - 12, K.c0, 14, false);
          hint(caught === 1 ? 'Run OUT of the ring before it goes BANG!' : 'Try again - run further!', 2.2);
        } else {
          count++;
          host.hud({ label: 'Fireworks', value: count, total: goal });
          host.toast(count >= goal ? 'Last one!' : CHEERS[(count - 1) % CHEERS.length], 900);
          note(95, 0.3, { type: 'sine', vol: 0.35, slide: 45 });
          sfx('whistle');
          host.shake(4, 0.2);
          groundSparks(fw.x, fw.y - 12, K.c0, 26, true);
          launch(fw.x, tubeTop(fw.x, fw.y), fw.k, clamp(fw.x + (rand() - 0.5) * 120, 170, 760), 175 + rand() * 60);
          if (count >= goal) { phase = 'wait'; phaseT = 0; }
        }
        if (hintStep === 1) hintStep = 2;
      }

      function burst(x, y, k) {
        var K = KINDS[k], j, n, a, s, u, p;
        if (k === 0) {         // ring: one crisp ring and a small white one inside
          n = 56;
          for (j = 0; j < n; j++) { a = j / n * TAU; s = 205 + rand() * 8; spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, 1.6 + rand() * 0.3, K.c0, 2.6, 50, 1.2, true); }
          n = 22;
          for (j = 0; j < n; j++) { a = j / n * TAU + 0.1; s = 95; spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, 1.3 + rand() * 0.2, K.c1, 2, 50, 1.2, true); }
        } else if (k === 1) {  // ball: a full sphere
          n = 96;
          for (j = 0; j < n; j++) {
            a = rand() * TAU; u = rand() * 2 - 1; s = 220 * Math.sqrt(1 - u * u) * (0.9 + rand() * 0.1);
            spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, 1.4 + rand() * 0.5, j % 3 ? K.c0 : K.c1, 2.4, 70, 1.2, true);
          }
        } else if (k === 2) {  // willow: slow gold that droops
          n = 80;
          for (j = 0; j < n; j++) {
            a = rand() * TAU; u = rand() * 2 - 1; s = 170 * Math.sqrt(1 - u * u) + 25;
            p = spawn(x, y, Math.cos(a) * s, Math.sin(a) * s - 30, 2.5 + rand() * 0.8, j % 4 ? K.c0 : K.c1, 2.2, 110, 1.7, true);
            if (p) p.slow = true;
          }
        } else if (k === 3) {  // crackle: each star pops into tiny flashes
          n = 64;
          for (j = 0; j < n; j++) {
            a = rand() * TAU; s = 70 + rand() * 170;
            p = spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.8 + rand() * 0.45, j % 3 ? K.c0 : K.c1, 2.3, 75, 1.3, true);
            if (p) p.crk = true;
          }
        } else {               // heart
          n = 72;
          for (j = 0; j < n; j++) {
            a = j / n * TAU;
            var hx = 16 * Math.pow(Math.sin(a), 3), hy = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
            spawn(x, y, hx * 12, -hy * 12, 1.7 + rand() * 0.2, j % 2 ? K.c0 : K.c1, 2.5, 30, 1.15, true);
          }
          for (j = 0; j < 14; j++) { a = rand() * TAU; s = rand() * 60; spawn(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.9 + rand() * 0.4, 1, 1.8, 35, 1.3, true); }
        }
        flashA = 0.22; flashC = K.c0;
        if (boomCool <= 0) { sfx('boom'); boomCool = 0.14; }
      }

      function startCountdown() {
        phase = 'countdown'; phaseT = 0; cdStep = -1;
        hideControls();
        hint('', 0);
      }
      function startShow() {
        phase = 'show'; phaseT = 0; showNext = 0;
        var nm = String(host.state.name || (Chars.info[host.state.charId] || {}).name || 'friend').toUpperCase() + '!';
        var ctx = host.ctx, f1 = 70, f2 = 92;
        ctx.save();
        ctx.font = 'bold ' + f1 + 'px ' + FONT;
        var w1 = ctx.measureText('HAPPY NEW YEAR,').width;
        if (w1 > 840) f1 = Math.floor(f1 * 840 / w1);
        ctx.font = 'bold ' + f2 + 'px ' + FONT;
        var w2 = ctx.measureText(nm).width;
        if (w2 > 840) f2 = Math.floor(f2 * 840 / w2);
        ctx.restore();
        function gold(y0, y1) {
          var gg = ctx.createLinearGradient(0, y0, 0, y1);
          gg.addColorStop(0, '#FFF6C2'); gg.addColorStop(0.55, '#FFC93C'); gg.addColorStop(1, '#FF8A1F');
          return gg;
        }
        banner = { name: nm, f1: 'bold ' + f1 + 'px ' + FONT, f2: 'bold ' + f2 + 'px ' + FONT, g1: gold(-80, -10), g2: gold(5, 95) };
        // midnight!
        note(130.8, 1.8, { type: 'sine', vol: 0.32 }); note(261.6, 1.4, { type: 'triangle', vol: 0.12 });
        note(130.8, 1.8, { type: 'sine', vol: 0.26, when: 0.9 });
        sfx('cheer');
        host.confetti(480, 200, 140);
        launch(200, 395, 4, 240, 150); launch(480, 395, 1, 480, 120); launch(760, 395, 0, 720, 150);
        if (A && A.melody && A.tunes && A.tunes.auld) melody = A.melody(A.tunes.auld, { bpm: 104, type: 'triangle', vol: 0.12 });
      }

      // ---------- update ----------
      function update(dt) {
        t += dt; phaseT += dt;
        if (tempHintT > 0) tempHintT -= dt;
        if (sootyT > 0) sootyT -= dt;
        if (squashT > 0) squashT -= dt;
        if (boomCool > 0) boomCool -= dt;
        if (crackCool > 0) crackCool -= dt;
        if (flashA > 0) flashA = Math.max(0, flashA - dt * 0.7);
        fade = 1 - Math.pow(0.02, dt);
        ghostT += dt;

        // movement
        var m = host.move();
        moving = false;
        if (phase === 'play' || phase === 'wait') {
          if (sootyT <= 0 && (m.dx || m.dy)) {
            px = clamp(px + m.dx * SPEED * dt, minX, MAXX);
            py = clamp(py + m.dy * SPEED * dt, MINY, MAXY);
            if (m.dx > 0.1) facing = 1; else if (m.dx < -0.1) facing = -1;
            moving = true;
          }
        } else if (phase === 'countdown' || phase === 'show') {
          var ddx = 480 - px, ddy = 585 - py;
          if (Math.abs(ddx) > 2 || Math.abs(ddy) > 2) {
            px += ddx * Math.min(1, dt * 2.5); py += ddy * Math.min(1, dt * 2.5);
            if (phase === 'countdown' && Math.abs(ddx) > 8) { facing = ddx > 0 ? 1 : -1; moving = true; }
          }
        }

        // the lit firework
        if (fw.on) {
          fw.left -= dt;
          var u = 1 - Math.max(0, fw.left) / fw.fuse;
          fw.pulse += dt * TAU * (1.4 + 7 * u * u);
          fw.hissT -= dt;
          if (fw.hissT <= 0) { sfx('fuse'); fw.hissT = 0.45; }
          if (fw.left <= 0) blow();
          else {
            fuseTip();
            fw.sparkAcc += dt * 45;
            while (fw.sparkAcc >= 1) {
              fw.sparkAcc -= 1;
              var a = -Math.PI / 2 + (rand() - 0.5) * 2.6, s = 40 + rand() * 90;
              spawn(fw.tx, fw.ty, Math.cos(a) * s, Math.sin(a) * s, 0.22 + rand() * 0.25, rand() < 0.3 ? KINDS[fw.k].c0 : SPARK, 1.5, 320, 1, true);
            }
          }
        }
        if (shock.on) { shock.t += dt; if (shock.t > 0.45) shock.on = false; }

        // rockets
        var anyRocket = false;
        for (var j = 0; j < rockets.length; j++) {
          var rk = rockets[j];
          if (!rk.on) continue;
          anyRocket = true;
          rk.x += rk.vx * dt; rk.y += rk.vy * dt;
          rk.acc += dt * 50;
          while (rk.acc >= 1) { rk.acc -= 1; spawn(rk.x, rk.y, (rand() - 0.5) * 30, 30 + rand() * 40, 0.3 + rand() * 0.25, SPARK, 1.6, 60, 1.5, false); }
          if (rk.y <= rk.ty) { rk.on = false; burst(rk.x, rk.y, rk.k); }
        }

        // particles
        var crackled = false;
        for (j = 0; j < MAXP; j++) {
          var p = P[j];
          if (!p.on) continue;
          p.ox = p.x; p.oy = p.y;
          var f = 1 - p.drag * dt;
          p.vx *= f; p.vy = p.vy * f + p.g * dt;
          p.x += p.vx * dt; p.y += p.vy * dt;
          p.life -= dt;
          if (p.life <= 0) {
            p.on = false; live--; free.push(j);
            if (p.crk) {
              crackled = true;
              for (var q = 0; q < 2; q++) spawn(p.x, p.y, (rand() - 0.5) * 120, (rand() - 0.5) * 120, 0.12 + rand() * 0.1, 1, 2.6, 0, 3, true);
            }
          }
        }
        if (crackled && crackCool <= 0) { sfx('crackle'); crackCool = 0.9; }
        if (live === 0 && !anyRocket) quietT += dt; else quietT = 0;

        for (j = 0; j < puffs.length; j++) {
          var pf = puffs[j];
          if (!pf.on) continue;
          pf.x += pf.vx * dt; pf.y += pf.vy * dt; pf.r += 26 * dt; pf.life -= dt;
          if (pf.life <= 0) pf.on = false;
        }
        for (j = 0; j < flakes.length; j++) {
          var fl = flakes[j];
          fl.y += fl.v * dt; fl.x += Math.sin(t * 0.8 + fl.ph) * 14 * dt;
          if (fl.y > 645) { fl.y = -5; fl.x = (fl.x + 337) % 960; }
        }

        // phases
        if (phase === 'wait' && phaseT > 1.9) startCountdown();
        else if (phase === 'countdown') {
          var stepLen = host.debug.fast ? 0.45 : 1, st = Math.floor(phaseT / stepLen);
          if (st !== cdStep && st < 5) { cdStep = st; note(st === 4 ? 1318.5 : 1046.5, 0.14, { type: 'square', vol: 0.09 }); }
          if (phaseT >= stepLen * 5) startShow();
        } else if (phase === 'show') {
          var showLen = host.debug.fast ? 2.6 : 7;
          showNext -= dt;
          if (showNext <= 0 && phaseT < showLen - 1.6) {
            showNext = 0.22 + rand() * 0.25;
            var lx = 80 + rand() * 720;
            launch(lx, 395, (rand() * 5) | 0, clamp(lx + (rand() - 0.5) * 200, 130, 790), 100 + rand() * 140);
          }
          if (phaseT >= showLen && !completed) { completed = true; phase = 'done'; host.complete(); }
        }
      }

      // ---------- draw ----------
      function drawTrails() {
        tctx.setTransform(1, 0, 0, 1, 0, 0);
        if (quietT > 0.6) { tctx.clearRect(0, 0, 480, 320); return false; } // also clears the faint 8-bit ghosts
        tctx.globalCompositeOperation = 'destination-out';
        tctx.globalAlpha = Math.min(1, fade);
        tctx.fillStyle = '#000';
        tctx.fillRect(0, 0, 480, 320);
        // A small fade can never take an 8-bit pixel below ~1/(2*fade), so faint ghosts would stay forever.
        // A strong extra fade a few times a second wipes them.
        if (ghostT >= 0.25) { ghostT = 0; tctx.globalAlpha = 0.35; tctx.fillRect(0, 0, 480, 320); }
        tctx.globalCompositeOperation = 'lighter';
        tctx.setTransform(0.5, 0, 0, 0.5, 0, 0);
        var key = -1, open = false;
        for (var j = 0; j < MAXP; j++) {
          var p = P[j];
          if (!p.on) continue;
          var a = p.life / p.max;
          if (p.slow) a = Math.min(1, a * 1.6);
          var ab = Math.min(4, (a * 4 + 0.999) | 0), k = p.c * 8 + ab * 2 + (p.s > 2 ? 1 : 0);
          if (k !== key) {
            if (open) tctx.stroke();
            key = k; open = true;
            tctx.strokeStyle = PAL[p.c]; tctx.globalAlpha = ab / 4; tctx.lineWidth = p.s > 2 ? 3.2 : 2.2;
            tctx.beginPath();
          }
          tctx.moveTo(p.ox, p.oy); tctx.lineTo(p.x + 0.01, p.y);
        }
        if (open) tctx.stroke();
        tctx.globalAlpha = 1;
        tctx.globalCompositeOperation = 'source-over';
        return true;
      }

      function drawRing(ctx) {
        var u = 1 - Math.max(0, fw.left) / fw.fuse, pl = 0.5 + 0.5 * Math.sin(fw.pulse);
        var rr = 255, gg = Math.round(170 - 120 * u), bb = Math.round(50 + 10 * u);
        ctx.fillStyle = 'rgba(' + rr + ',' + gg + ',' + bb + ',' + (0.14 + 0.14 * pl * (0.4 + u)).toFixed(3) + ')';
        ctx.beginPath(); ctx.arc(fw.x, fw.y, R, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(' + rr + ',' + gg + ',' + bb + ',' + (0.55 + 0.4 * pl).toFixed(3) + ')';
        ctx.lineWidth = 4 + 4 * pl;
        ctx.setLineDash(DASH);
        ctx.lineDashOffset = -t * 40;
        ctx.beginPath(); ctx.arc(fw.x, fw.y, R, 0, TAU); ctx.stroke();
        ctx.setLineDash(NODASH);
        // time left: a white arc that shrinks round the ring
        ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 7; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(fw.x, fw.y, R + 10, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - u)); ctx.stroke();
        ctx.lineCap = 'butt';
      }

      function drawTube(ctx) {
        var K = KINDS[fw.k], s = scaleAt(fw.y) / 0.6, x = fw.x, y = fw.y, w = 22 * s, h = 34 * s, top = y - h;
        ctx.fillStyle = 'rgba(30,40,100,0.25)';
        ctx.beginPath(); ctx.ellipse(x, y, w * 0.95, 6 * s, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = K.tube; ctx.strokeStyle = '#1B1440'; ctx.lineWidth = 3;
        rrect(ctx, x - w / 2, top, w, h, 4 * s); ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(x - w / 2 + 2, top + h * 0.3, w - 4, 4 * s); ctx.fillRect(x - w / 2 + 2, top + h * 0.62, w - 4, 4 * s);
        ctx.fillStyle = '#FFE08A';
        ctx.beginPath(); ctx.moveTo(x - w / 2 - 3, top); ctx.lineTo(x + w / 2 + 3, top); ctx.lineTo(x, top - 14 * s); ctx.closePath();
        ctx.fill(); ctx.stroke();
        // the fuse, burning down
        var uu = fw.left / fw.fuse, ft = tubeTop(x, y);
        ctx.strokeStyle = '#5A3A1A'; ctx.lineWidth = 3 * s; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, ft + 2);
        for (var v = 0.1; v < uu; v += 0.1) ctx.lineTo(x + Math.sin(v * 3.2) * 7 * s, ft - v * 24 * s);
        ctx.lineTo(fw.tx, fw.ty);
        ctx.stroke(); ctx.lineCap = 'butt';
        var sp = 14 + 5 * Math.sin(t * 40);
        ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(sprites[SPARK], fw.tx - sp, fw.ty - sp, sp * 2, sp * 2);
        ctx.drawImage(sprites[K.c0], fw.tx - sp * 0.7, fw.ty - sp * 0.7, sp * 1.4, sp * 1.4);
        ctx.globalCompositeOperation = 'source-over';
      }

      function drawChar(ctx) {
        var sc = scaleAt(py);
        ctx.fillStyle = 'rgba(30,40,100,0.22)';
        ctx.beginPath(); ctx.ellipse(px, py, 44 * sc, 10 * sc, 0, 0, TAU); ctx.fill();
        var mv = 'idle';
        if (phase === 'show' || phase === 'done') mv = 'cheer';
        else if (sootyT > 0) mv = 'sooty';
        else if (moving) mv = 'run';
        else if (fw.on && (px - fw.x) * (px - fw.x) + (py - fw.y) * (py - fw.y) < R * R) mv = 'scared';
        pose.move = mv; pose.t = t; pose.facing = facing;
        ctx.save();
        ctx.translate(px, py);
        if (squashT > 0) { var k = Math.sin(squashT / 0.4 * Math.PI) * 0.22; ctx.scale(1 + k, 1 - k); }
        Chars.draw(ctx, host.state.charId, 0, 0, sc, pose);
        ctx.restore();
        if (sootyT > 0) { // dizzy stars round the head
          var hd = Chars.headAnchor(host.state.charId, px, py, sc, pose);
          ctx.fillStyle = '#FFE14D'; ctx.strokeStyle = '#7A5A12'; ctx.lineWidth = 2;
          for (var j = 0; j < 3; j++) {
            var a = t * 5 + j * TAU / 3, sx = hd.x + Math.cos(a) * hd.r * 1.25, sy = hd.y - hd.r * 1.15 + Math.sin(a) * hd.r * 0.3;
            star(ctx, sx, sy, 9);
          }
        }
      }
      function star(ctx, x, y, r) {
        ctx.beginPath();
        for (var j = 0; j < 10; j++) {
          var a = j / 10 * TAU - Math.PI / 2, rr = j % 2 ? r * 0.45 : r;
          if (j) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        }
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }

      function drawHint(ctx) {
        var text = '';
        if (tempHintT > 0 && tempHint) text = tempHint;
        else if (phase === 'play' && hintStep === 0) text = touch ? 'Tap a firework button to plant it!' : 'Press 1 - 5 to plant a firework!';
        else if (phase === 'play' && hintStep === 1 && fw.on) text = 'Run away from the ring!';
        if (!text) return;
        ctx.font = 'bold 28px ' + FONT;
        if (hintCache.text !== text) { hintCache.text = text; hintCache.w = ctx.measureText(text).width; }
        var w = hintCache.w + 44, x = 440 - w / 2, y = 84, bob = Math.sin(t * 4) * 3;
        ctx.fillStyle = 'rgba(12,14,48,0.78)'; rrect(ctx, x, y + bob, w, 50, 25); ctx.fill();
        ctx.strokeStyle = '#FFC93C'; ctx.lineWidth = 3; ctx.stroke();
        ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(text, 440, y + 26 + bob);
      }

      function bigText(ctx, text, x, y, font, fill) {
        ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round'; ctx.strokeStyle = '#1B1440'; ctx.lineWidth = 12;
        ctx.strokeText(text, x, y);
        ctx.fillStyle = fill; ctx.fillText(text, x, y);
      }

      function draw(ctx) {
        ctx.drawImage(bg, 0, 0, host.W, host.H);
        if (flashA > 0) { ctx.globalAlpha = flashA * 0.5; ctx.fillStyle = PAL[flashC]; ctx.fillRect(0, 0, host.W, HORIZON); ctx.globalAlpha = 1; }
        ctx.fillStyle = '#FFFFFF';
        for (var j = 0; j < twinkles.length; j++) {
          var tw = twinkles[j], v = Math.sin(t * tw.sp + tw.ph);
          if (v < 0.3) continue;
          ctx.globalAlpha = (v - 0.3) * 1.2;
          ctx.fillRect(tw.x - 0.5, tw.y - 3, 1, 6); ctx.fillRect(tw.x - 3, tw.y - 0.5, 6, 1);
        }
        ctx.globalAlpha = 1;
        // tower clock: 11:50 -> 11:59 with progress, then midnight
        var mins = phase === 'play' || phase === 'wait' ? 50 + 9 * count / goal : phase === 'countdown' ? 59 + Math.min(1, phaseT / ((host.debug.fast ? 0.45 : 1) * 5)) : 60;
        drawClock(ctx, 610, 196, 24, mins);

        if (fw.on) drawRing(ctx);
        if (shock.on) {
          ctx.strokeStyle = 'rgba(255,255,255,' + (1 - shock.t / 0.45).toFixed(3) + ')'; ctx.lineWidth = 8;
          ctx.beginPath(); ctx.arc(shock.x, shock.y, R * Math.min(1, shock.t / 0.22), 0, TAU); ctx.stroke();
        }
        // smoke puffs (caught), behind the character so the sooty face shows
        ctx.fillStyle = '#4A4858';
        for (j = 0; j < puffs.length; j++) {
          var pf = puffs[j];
          if (!pf.on) continue;
          ctx.globalAlpha = Math.min(1, pf.life) * 0.5;
          ctx.beginPath(); ctx.arc(pf.x, pf.y, pf.r, 0, TAU); ctx.fill();
        }
        ctx.globalAlpha = 1;

        if (fw.on && fw.y <= py) { drawTube(ctx); drawChar(ctx); }
        else { drawChar(ctx); if (fw.on) drawTube(ctx); }

        // fireworks: trails (half size, soft) then bright heads
        if (drawTrails()) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.drawImage(tc, 0, 0, host.W, host.H);
          for (j = 0; j < MAXP; j++) {
            var p = P[j];
            if (!p.on || !p.head) continue;
            var a = p.life / p.max;
            if (p.slow) a = Math.min(1, a * 1.6);
            var hs = p.s * 3.2;
            ctx.globalAlpha = a;
            ctx.drawImage(sprites[p.c], p.x - hs, p.y - hs, hs * 2, hs * 2);
          }
          for (j = 0; j < rockets.length; j++) {
            var rk = rockets[j];
            if (rk.on) { ctx.globalAlpha = 1; ctx.drawImage(sprites[SPARK], rk.x - 12, rk.y - 12, 24, 24); }
          }
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
        }

        // falling snow
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath();
        for (j = 0; j < flakes.length; j++) { var fl = flakes[j]; ctx.moveTo(fl.x + fl.s, fl.y); ctx.arc(fl.x, fl.y, fl.s, 0, TAU); }
        ctx.fill();

        drawHint(ctx);

        if (phase === 'countdown' || phase === 'show' || phase === 'done') {
          var stepLen = host.debug.fast ? 0.45 : 1;
          var secs = phase === 'countdown' ? 55 + Math.min(5, phaseT / stepLen) : 60;
          drawClock(ctx, 480, 150, 62, phase === 'countdown' ? 59 : 60, secs);
        }
        if (phase === 'countdown' && cdStep >= 0 && cdStep < 5) {
          var fr = (phaseT / (host.debug.fast ? 0.45 : 1)) % 1, sc = 1 + 0.5 * Math.pow(1 - fr, 3);
          ctx.save(); ctx.translate(480, 360); ctx.scale(sc, sc);
          bigText(ctx, DIGITS[cdStep], 0, 0, 'bold 170px ' + FONT, '#FFC93C');
          ctx.restore();
        }
        if ((phase === 'show' || phase === 'done') && banner) {
          var pt = Math.min(1, phaseT / 0.5), bs = pt < 1 ? 0.3 + 0.7 * (1 - Math.pow(1 - pt, 3)) * (1 + 0.12 * Math.sin(pt * Math.PI)) : 1;
          ctx.save(); ctx.translate(480, 330); ctx.scale(bs, bs);
          bigText(ctx, 'HAPPY NEW YEAR,', 0, -45, banner.f1, banner.g1);
          bigText(ctx, banner.name, 0, 48, banner.f2, banner.g2);
          ctx.restore();
        }
      }

      return {
        update: update,
        draw: draw,
        destroy: function () {
          if (melody && melody.stop) { try { melody.stop(); } catch (e) { /* ignore */ } }
          melody = null;
        },
        getState: function () {
          return {
            phase: phase, planted: fw.on, kind: fw.on ? fw.k + 1 : 0,
            fuseLeft: fw.on ? fw.left : 0, fuse: fw.on ? fw.fuse : fuseNow(), radius: R,
            px: px, py: py, fx: fw.on ? fw.x : null, fy: fw.on ? fw.y : null,
            count: count, goal: goal, caught: caught, plants: plants, ignored: ignored,
            sooty: sootyT > 0, pose: pose.move, particles: live, touch: touch,
            bounds: { minX: minX, maxX: MAXX, minY: MINY, maxY: MAXY }
          };
        }
      };
    }
  });
})();
