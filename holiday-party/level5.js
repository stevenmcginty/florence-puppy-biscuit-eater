/* Holiday Party - level5.js: Halloween "Spooky Mask Maker".
 * Make 3 DIFFERENT masks (fast: 1) from skeleton, pumpkin, witch, vampire, zombie, devil. Per mask:
 *  PICK      6 big buttons (keys 1-6); a design already made is greyed out and cannot be picked again.
 *  CUT       a coloured paper sheet with a dotted outline (eye holes first, then the outside). Drag the scissors
 *            along the dots (mouse or finger, ~28 px tolerance, in order), or SPACE / ENTER / the Snip button
 *            snips the next bit (hold to keep snipping). Eye pieces drop out, scraps flutter, the mask pops out.
 *  DECORATE  3 eyes (keys 1-3), 3 mouths (4-6), 3 extras (7-9, toggle) per design; Done = ENTER.
 *            A missing eye/mouth choice is filled with the first one, so every mask reads as its monster.
 *  TRY ON    the player wears the mask (Chars.draw pose.mask); BOO! (button / SPACE / B) = jump-scare,
 *            the ghost audience bounces back. Next (button / ENTER / N) after the first boo.
 * After the last mask: a mask parade, "HAPPY HALLOWEEN <name>!", then host.complete().
 * Masks are drawn in a 200x200 "mask space"; the same art makes the cut sheet, the sticker preview, the try-on,
 * the parade and the trophy gallery. Each finished mask = one 200x200 canvas in host.state.results.masks
 * (the array is replaced when the level starts).
 * Test hooks on the instance: getState() (phase, chosen, cutProgress, path = cut waypoints in stage px, ...),
 * renderMask(id, eye, mouth, extras[3]) -> a fresh 200x200 mask canvas.
 */
(function () {
  'use strict';

  var W = 960, H = 640, TAU = Math.PI * 2;
  var GOAL = 3, FAST_GOAL = 1;
  var FONT = '"Comic Sans MS", "Chalkboard SE", "Comic Neue", sans-serif';
  var M = 200;                                   // mask space is 200 x 200
  var CUT_X = 280, CUT_Y = 170, CUT_S = 2;       // the cut sheet: stage = CUT + mask * CUT_S
  var STEP = 6, SEG_LEN = 66, EYE_SEGS = 4;      // stage px between waypoints, outline px per snip, snips per eye
  var LOOK = 16;                                 // how many waypoints ahead the scissors may catch
  var MAT = '#2F7A5A';
  var ORDER = ['skeleton', 'pumpkin', 'witch', 'vampire', 'zombie', 'devil'];

  // ---------- small drawing helpers (mask space) ----------
  function E(c, x, y, rx, ry, rot) { c.beginPath(); c.ellipse(x, y, rx, ry == null ? rx : ry, rot || 0, 0, TAU); }
  function F(c, col) { c.fillStyle = col; c.fill(); }
  function S(c, col, lw) { c.strokeStyle = col; c.lineWidth = lw; c.stroke(); }
  function PL(c, a, open) {
    c.beginPath(); c.moveTo(a[0], a[1]);
    for (var i = 2; i < a.length; i += 2) c.lineTo(a[i], a[i + 1]);
    if (!open) c.closePath();
  }
  function LN(c, x1, y1, x2, y2, col, lw) { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); S(c, col, lw); }
  function RR(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  }
  function QP(x0, y0, cx, cy, x1, y1, u) { var v = 1 - u; return [v * v * x0 + 2 * v * u * cx + u * u * x1, v * v * y0 + 2 * v * u * cy + u * u * y1]; }
  function halo(c, x, y, rx, ry, col) {
    c.save(); c.globalAlpha = 0.22;
    for (var i = 3; i >= 1; i--) { E(c, x, y, rx + i * 4, ry + i * 4); F(c, col); }
    c.restore();
  }
  function eyesAt(d, fn) { for (var i = 0; i < d.eyesXY.length; i++) { var e = d.eyesXY[i]; fn(e[0], e[1], e[2], e[3], i ? 1 : -1); } }
  function fang(c, x, y, len, d) { PL(c, [x - 5, y, x + 5, y, x, y + len]); F(c, '#FFFFFF'); S(c, d.ink, 2); }
  function angd(a, b) { var d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
  function sg(v) { return v < 0 ? -1 : 1; }

  // ---------- shapes: op lists -> point loops ----------
  function trace(ops) {
    var out = [], x = 0, y = 0, k, n;
    for (var i = 0; i < ops.length; i++) {
      var o = ops[i];
      if (o[0] === 'M') { x = o[1]; y = o[2]; out.push([x, y]); }
      else if (o[0] === 'L') {
        n = Math.max(1, Math.ceil(Math.hypot(o[1] - x, o[2] - y)));
        for (k = 1; k <= n; k++) out.push([x + (o[1] - x) * k / n, y + (o[2] - y) * k / n]);
        x = o[1]; y = o[2];
      } else if (o[0] === 'Q') {
        for (k = 1; k <= 30; k++) out.push(QP(x, y, o[1], o[2], o[3], o[4], k / 30));
        x = o[3]; y = o[4];
      } else if (o[0] === 'A') {
        var a0 = o[4] * Math.PI / 180, a1 = o[5] * Math.PI / 180;
        n = Math.max(2, Math.ceil(Math.abs(a1 - a0) * o[3] / 1.5));
        for (k = out.length ? 1 : 0; k <= n; k++) { var a = a0 + (a1 - a0) * k / n; out.push([o[1] + o[3] * Math.cos(a), o[2] + o[3] * Math.sin(a)]); }
        x = out[out.length - 1][0]; y = out[out.length - 1][1];
      } else if (o[0] === 'F') {
        for (k = 0; k < o[2]; k++) out.push(o[1](k / o[2]));
        x = out[out.length - 1][0]; y = out[out.length - 1][1];
      }
    }
    if (out.length > 2) { var f = out[0], l = out[out.length - 1]; if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.01) out.pop(); }
    return out;
  }
  function ellPts(cx, cy, rx, ry) {
    return trace([['F', function (u) { var a = u * TAU - Math.PI / 2; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; }, 90]]);
  }
  function fromTop(pts) {
    var b = 0;
    for (var i = 1; i < pts.length; i++) if (pts[i][1] < pts[b][1] - 1e-6) b = i;
    return pts.slice(b).concat(pts.slice(0, b));
  }
  function resample(pts, step) { // closed loop -> evenly spaced points; the last point closes the loop
    var n = pts.length, L = [0], tot = 0, i;
    for (i = 1; i <= n; i++) { var a = pts[i - 1], b = pts[i % n]; tot += Math.hypot(b[0] - a[0], b[1] - a[1]); L.push(tot); }
    var cnt = Math.max(8, Math.round(tot / step)), out = [], j = 1;
    for (i = 0; i <= cnt; i++) {
      var dd = tot * i / cnt;
      while (j < n && L[j] < dd) j++;
      var p = pts[j - 1], q = pts[j % n], seg = (L[j] - L[j - 1]) || 1, u = (dd - L[j - 1]) / seg;
      out.push([p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]);
    }
    return out;
  }
  function toPath(pts, into) {
    var p = into || new Path2D();
    p.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) p.lineTo(pts[i][0], pts[i][1]);
    p.closePath();
    return p;
  }

  // ---------- the six designs ----------
  var D = {};
  D.skeleton = {
    name: 'Skeleton', paper: '#F7F3E8', ink: '#2B2233', eyesXY: [[71, 98, 19, 21], [129, 98, 19, 21]],
    shape: [['A', 100, 90, 74, 150, 390], ['Q', 150, 132, 146, 148], ['L', 146, 170], ['Q', 146, 186, 130, 186], ['L', 70, 186],
      ['Q', 54, 186, 54, 170], ['L', 54, 148], ['Q', 50, 132, 35.9, 127]],
    base: function (c, d) {
      E(c, 46, 134, 13, 9, -0.5); F(c, 'rgba(120,100,150,0.16)'); E(c, 154, 134, 13, 9, 0.5); F(c, 'rgba(120,100,150,0.16)');
      E(c, 100, 46, 38, 13); F(c, 'rgba(255,255,255,0.7)');
      c.beginPath(); c.moveTo(100, 116); c.quadraticCurveTo(111, 134, 107, 140); c.lineTo(93, 140); c.quadraticCurveTo(89, 134, 100, 116); F(c, d.ink);
    },
    eyes: [
      { n: 'Sockets', d: function (c, d) { eyesAt(d, function (x, y) { E(c, x, y, 28, 30); F(c, d.ink); }); } },
      { n: 'Grumpy', d: function (c, d) {
        eyesAt(d, function (x, y) { E(c, x, y, 25, 27); F(c, d.ink); });
        LN(c, 44, 58, 92, 70, d.ink, 8); LN(c, 156, 58, 108, 70, d.ink, 8);
      } },
      { n: 'Glowing', d: function (c, d) {
        eyesAt(d, function (x, y) { halo(c, x, y, 27, 29, '#5EF0FF'); E(c, x, y, 27, 29); F(c, '#5EF0FF'); E(c, x, y, 23, 25); F(c, d.ink); });
      } }
    ],
    mouths: [
      { n: 'Teeth', d: function (c, d) {
        RR(c, 66, 148, 68, 26, 8); F(c, '#FFFFFF'); S(c, d.ink, 3);
        for (var k = 1; k < 6; k++) LN(c, 66 + 68 * k / 6, 148, 66 + 68 * k / 6, 174, d.ink, 2.5);
        LN(c, 66, 161, 134, 161, d.ink, 2.5);
      } },
      { n: 'Grin', d: function (c, d) {
        c.beginPath(); c.moveTo(58, 146); c.quadraticCurveTo(100, 184, 142, 146); S(c, d.ink, 5);
        for (var k = 1; k < 8; k++) {
          var p = QP(58, 146, 100, 184, 142, 146, k / 8), q = QP(58, 146, 100, 184, 142, 146, k / 8 + 0.01);
          var tx = q[0] - p[0], ty = q[1] - p[1], l = Math.hypot(tx, ty) || 1, nx = -ty / l * 8, ny = tx / l * 8;
          LN(c, p[0] - nx, p[1] - ny, p[0] + nx, p[1] + ny, d.ink, 3.5);
        }
      } },
      { n: 'Gasp', d: function (c, d) {
        E(c, 100, 160, 22, 20); F(c, d.ink);
        c.fillStyle = '#FFFFFF';
        c.fillRect(86, 141, 8, 9); c.fillRect(96, 140, 8, 9); c.fillRect(106, 141, 8, 9); c.fillRect(90, 171, 8, 8); c.fillRect(102, 171, 8, 8);
      } }
    ],
    extras: [
      { n: 'Cracks', d: function (c, d) { PL(c, [112, 18, 104, 38, 116, 50, 106, 66], true); S(c, d.ink, 3.5); PL(c, [52, 44, 64, 54, 56, 64], true); S(c, d.ink, 3); } },
      { n: 'Bow', d: function (c, d) {
        c.beginPath(); c.moveTo(146, 34); c.lineTo(120, 14); c.lineTo(122, 52); c.closePath();
        c.moveTo(146, 34); c.lineTo(172, 16); c.lineTo(170, 54); c.closePath(); F(c, '#FF5FA2'); S(c, '#8A1446', 3);
        E(c, 146, 34, 8); F(c, '#FF8CC6'); S(c, '#8A1446', 3);
      } },
      { n: 'Bones', back: true, d: function (c, d) { bone(c, 22, 136, 178, 194, d); bone(c, 178, 136, 22, 194, d); } }
    ]
  };
  function bone(c, x1, y1, x2, y2, d) {
    var dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy), nx = -dy / l * 7, ny = dx / l * 7, ends = [[x1, y1], [x2, y2]];
    for (var i = 0; i < 2; i++) for (var s = -1; s <= 1; s += 2) { E(c, ends[i][0] + nx * s, ends[i][1] + ny * s, 9); F(c, d.paper); S(c, d.ink, 3); }
    LN(c, x1, y1, x2, y2, d.ink, 20); LN(c, x1, y1, x2, y2, d.paper, 13);
  }

  D.pumpkin = {
    name: 'Pumpkin', paper: '#FF8A1F', ink: '#5A2A00', eyesXY: [[71, 96, 21, 18], [129, 96, 21, 18]],
    shape: [['F', function (u) {
      var a = u * TAU - Math.PI / 2, k = 1 + 0.045 * Math.cos(a * 10), top = a + Math.PI / 2;
      var y = 110 + 72 * Math.sin(a) * k + 9 * Math.exp(-(top * top) / 0.025) + 9 * Math.exp(-((top - TAU) * (top - TAU)) / 0.025);
      return [100 + 84 * Math.cos(a) * k, y];
    }, 220]],
    holes: [[['M', 71, 72], ['L', 93, 108], ['L', 49, 108]], [['M', 129, 72], ['L', 151, 108], ['L', 107, 108]]],
    base: function (c) {
      var ks = [-0.62, -0.24, 0.24, 0.62];
      for (var i = 0; i < ks.length; i++) {
        c.beginPath(); c.moveTo(100 + ks[i] * 28, 46); c.quadraticCurveTo(100 + ks[i] * 128, 112, 100 + ks[i] * 28, 178); S(c, '#D9650B', 4);
      }
      E(c, 52, 76, 14, 7, -0.7); F(c, 'rgba(255,255,255,0.35)');
    },
    eyes: [
      { n: 'Glowing', d: function (c, d) {
        c.save(); c.lineJoin = 'round';
        c.globalAlpha = 0.4; c.strokeStyle = '#FFE066'; c.lineWidth = 22; c.stroke(d.holeP[0]); c.stroke(d.holeP[1]);
        c.globalAlpha = 1; c.strokeStyle = '#FFD23F'; c.lineWidth = 11; c.stroke(d.holeP[0]); c.stroke(d.holeP[1]);
        c.restore();
      } },
      { n: 'Angry', d: function (c, d) {
        PL(c, [42, 56, 96, 68, 94, 78, 42, 66]); F(c, d.ink);
        PL(c, [158, 56, 104, 68, 106, 78, 158, 66]); F(c, d.ink);
      } },
      { n: 'Lashes', d: function (c, d) {
        for (var s = 0; s <= 58; s += 58) {
          LN(c, 71 + s, 72, 71 + s, 56, d.ink, 4); LN(c, 61 + s, 80, 50 + s, 68, d.ink, 4); LN(c, 81 + s, 80, 92 + s, 68, d.ink, 4);
        }
      } }
    ],
    mouths: [
      { n: 'Zigzag', d: function (c, d) {
        PL(c, [46, 136, 60, 148, 72, 138, 86, 152, 100, 140, 114, 152, 128, 138, 140, 148, 154, 136], true);
        c.quadraticCurveTo(100, 206, 46, 136); c.closePath(); F(c, '#FFD23F'); S(c, d.ink, 3.5);
      } },
      { n: 'One tooth', d: function (c, d) {
        c.beginPath(); c.moveTo(50, 140); c.quadraticCurveTo(100, 204, 150, 140); c.quadraticCurveTo(100, 166, 50, 140); c.closePath();
        F(c, '#FFD23F'); S(c, d.ink, 3.5);
        RR(c, 92, 150, 16, 15, 3); F(c, d.paper); S(c, d.ink, 3);
      } },
      { n: 'Ooo', d: function (c, d) { E(c, 100, 156, 17, 21); F(c, '#FFD23F'); S(c, d.ink, 3.5); } }
    ],
    extras: [
      { n: 'Stem', d: function (c, d) {
        c.beginPath(); c.moveTo(89, 56); c.lineTo(93, 26); c.quadraticCurveTo(97, 10, 114, 10); c.lineTo(115, 19); c.quadraticCurveTo(105, 21, 108, 56); c.closePath();
        F(c, '#6B8E23'); S(c, d.ink, 3.5);
        E(c, 132, 34, 16, 7, -0.4); F(c, '#7BC043'); S(c, d.ink, 3);
        LN(c, 118, 40, 145, 28, d.ink, 2);
      } },
      { n: 'Candle glow', d: function (c) {
        c.save(); c.globalCompositeOperation = 'source-atop';
        var g = c.createRadialGradient(100, 120, 8, 100, 120, 88);
        g.addColorStop(0, 'rgba(255,240,130,0.8)'); g.addColorStop(1, 'rgba(255,240,130,0)');
        c.fillStyle = g; c.fillRect(0, 0, M, M);
        c.restore();
      } },
      { n: 'Nose', d: function (c, d) { PL(c, [100, 112, 112, 133, 88, 133]); F(c, '#FFD23F'); S(c, d.ink, 3.5); } }
    ]
  };

  D.witch = {
    name: 'Witch', paper: '#5FC650', ink: '#1E3A14', eyesXY: [[71, 98, 15, 17], [129, 98, 15, 17]],
    shape: [['F', function (u) {
      var a = u * TAU - Math.PI / 2, s = Math.sin(a), co = Math.cos(a);
      if (s > 0) return [100 + 62 * co * (1 - 0.38 * s * s), 106 + 64 * s + 20 * Math.pow(s, 6)];
      return [100 + 62 * co, 106 + 64 * s];
    }, 200]],
    base: function (c, d) {
      E(c, 46, 128, 12, 8); F(c, 'rgba(20,80,10,0.18)'); E(c, 154, 128, 12, 8); F(c, 'rgba(20,80,10,0.18)');
      E(c, 84, 62, 22, 8, -0.2); F(c, 'rgba(255,255,255,0.3)');
      c.beginPath(); c.moveTo(95, 100); c.quadraticCurveTo(100, 126, 124, 142); c.quadraticCurveTo(110, 150, 97, 140);
      c.quadraticCurveTo(90, 124, 95, 100); c.closePath(); F(c, '#4AAE3C'); S(c, d.ink, 3.5);
    },
    eyes: [
      { n: 'Mean', d: function (c, d) { LN(c, 46, 66, 90, 78, d.ink, 7); LN(c, 154, 66, 110, 78, d.ink, 7); } },
      { n: 'Purple', d: function (c, d) {
        eyesAt(d, function (x, y) {
          E(c, x, y, 23, 25); F(c, '#9B59D0');
          LN(c, x - 12, y - 21, x - 18, y - 32, d.ink, 3.5); LN(c, x, y - 25, x, y - 37, d.ink, 3.5); LN(c, x + 12, y - 21, x + 18, y - 32, d.ink, 3.5);
        });
      } },
      { n: 'Yellow', d: function (c, d) { eyesAt(d, function (x, y) { halo(c, x, y, 21, 23, '#FFE14D'); E(c, x, y, 21, 23); F(c, '#FFE14D'); }); } }
    ],
    mouths: [
      { n: 'Cackle', d: function (c, d) {
        c.beginPath(); c.moveTo(66, 152); c.quadraticCurveTo(100, 192, 134, 150); c.quadraticCurveTo(100, 162, 66, 152); c.closePath();
        F(c, '#2A0E2E'); S(c, d.ink, 3);
        PL(c, [90, 157, 101, 158, 96, 168]); F(c, '#FFFFFF');
      } },
      { n: 'Smirk', d: function (c, d) { c.beginPath(); c.moveTo(70, 162); c.quadraticCurveTo(102, 172, 132, 152); S(c, d.ink, 5); LN(c, 132, 152, 138, 146, d.ink, 4); } },
      { n: 'Gap teeth', d: function (c, d) {
        c.beginPath(); c.moveTo(68, 154); c.quadraticCurveTo(100, 186, 132, 154); c.quadraticCurveTo(100, 164, 68, 154); c.closePath();
        F(c, '#2A0E2E'); S(c, d.ink, 3);
        c.fillStyle = '#FFFFFF'; c.fillRect(84, 157, 10, 9); c.fillRect(106, 157, 10, 9);
      } }
    ],
    extras: [
      { n: 'Hat', d: function (c) {
        c.beginPath(); c.moveTo(52, 56); c.lineTo(96, 14); c.quadraticCurveTo(118, -4, 152, 6); c.quadraticCurveTo(124, 14, 122, 30); c.lineTo(148, 56); c.closePath();
        F(c, '#231833'); S(c, '#6E3FB0', 3);
        PL(c, [62, 42, 138, 42, 144, 54, 56, 54]); F(c, '#8E44EC');
        RR(c, 91, 41, 18, 14, 2); S(c, '#FFD23F', 3.5);
        E(c, 100, 58, 88, 13); F(c, '#231833'); S(c, '#6E3FB0', 3);
      } },
      { n: 'Warts', d: function (c, d) {
        var w = [[121, 138, 5], [110, 177, 4.5], [151, 124, 4.5], [52, 148, 3.5]];
        for (var i = 0; i < w.length; i++) {
          E(c, w[i][0], w[i][1], w[i][2]); F(c, '#3C8E30'); S(c, d.ink, 2);
          LN(c, w[i][0], w[i][1] - w[i][2], w[i][0] + 2, w[i][1] - w[i][2] - 6, d.ink, 1.5);
        }
      } },
      { n: 'Wild hair', back: true, d: function (c, d) {
        for (var s = -1; s <= 1; s += 2) for (var k = 0; k < 4; k++) {
          c.beginPath(); c.moveTo(100 + s * (34 + k * 10), 44 + k * 6);
          c.quadraticCurveTo(100 + s * (98 + k * 2), 60 + k * 12, 100 + s * (76 + k * 6), 122 + k * 18);
          S(c, d.ink, 13); S(c, '#7A3FC0', 8);
        }
      } }
    ]
  };

  D.vampire = {
    name: 'Vampire', paper: '#DCCBF3', ink: '#2A1640', eyesXY: [[72, 98, 15, 16], [128, 98, 15, 16]],
    shape: [['F', function (u) {
      var a = u * TAU - Math.PI / 2, s = Math.sin(a), co = Math.cos(a), x = 100 + 62 * co, y = 104 + 72 * s;
      if (s > 0) { x = 100 + 62 * co * (1 - 0.25 * s * s); y = 104 + 72 * s + 8 * Math.pow(s, 8); }
      var e1 = angd(a, -0.38), e2 = angd(a, Math.PI + 0.38);
      var er = 24 * Math.exp(-e1 * e1 / 0.012), el = 24 * Math.exp(-e2 * e2 / 0.012);
      return [x + er - el, y - (er + el) * 0.75];
    }, 260]],
    base: function (c) {
      c.beginPath(); c.moveTo(0, 0); c.lineTo(200, 0); c.lineTo(200, 52); c.quadraticCurveTo(100, 40, 0, 52); c.closePath(); F(c, '#1F1430');
      LN(c, 66, 38, 92, 33, 'rgba(255,255,255,0.3)', 3);
      E(c, 72, 118, 12, 4); F(c, 'rgba(120,80,170,0.25)'); E(c, 128, 118, 12, 4); F(c, 'rgba(120,80,170,0.25)');
    },
    eyes: [
      { n: 'Red eyes', d: function (c, d) { eyesAt(d, function (x, y) { halo(c, x, y, 21, 22, '#FF4D7A'); E(c, x, y, 21, 22); F(c, '#E0245E'); }); } },
      { n: 'Sly brows', d: function (c, d) {
        c.beginPath(); c.moveTo(50, 78); c.quadraticCurveTo(68, 62, 92, 74); S(c, d.ink, 5);
        c.beginPath(); c.moveTo(150, 78); c.quadraticCurveTo(132, 62, 108, 74); S(c, d.ink, 5);
      } },
      { n: 'Dark rings', d: function (c, d) { eyesAt(d, function (x, y) { E(c, x, y, 23, 25); F(c, '#7B5BA6'); }); } }
    ],
    mouths: [
      { n: 'Fang smile', d: function (c, d) {
        c.beginPath(); c.moveTo(70, 150); c.quadraticCurveTo(100, 170, 130, 150); S(c, d.ink, 4.5);
        fang(c, 87, 157, 13, d); fang(c, 113, 157, 13, d);
      } },
      { n: 'Big fangs', d: function (c, d) {
        c.beginPath(); c.moveTo(72, 150); c.lineTo(128, 150); c.quadraticCurveTo(100, 190, 72, 150); c.closePath();
        F(c, '#4A1036'); S(c, d.ink, 3);
        fang(c, 86, 150, 15, d); fang(c, 114, 150, 15, d);
      } },
      { n: 'Fang smirk', d: function (c, d) { c.beginPath(); c.moveTo(76, 158); c.quadraticCurveTo(104, 164, 128, 146); S(c, d.ink, 4.5); fang(c, 112, 156, 12, d); } }
    ],
    extras: [
      { n: "Widow's peak", clip: true, d: function (c) {
        c.beginPath(); c.moveTo(0, 0); c.lineTo(200, 0); c.lineTo(200, 54); c.quadraticCurveTo(140, 46, 100, 78); c.quadraticCurveTo(60, 46, 0, 54); c.closePath();
        F(c, '#1F1430');
      } },
      { n: 'Bat', d: function (c, d) {
        c.beginPath();
        c.moveTo(94, 24); c.quadraticCurveTo(78, 6, 56, 12); c.quadraticCurveTo(64, 22, 60, 32); c.quadraticCurveTo(70, 28, 74, 36); c.quadraticCurveTo(82, 28, 94, 32); c.closePath();
        c.moveTo(106, 24); c.quadraticCurveTo(122, 6, 144, 12); c.quadraticCurveTo(136, 22, 140, 32); c.quadraticCurveTo(130, 28, 126, 36); c.quadraticCurveTo(118, 28, 106, 32); c.closePath();
        F(c, '#3B2A55'); S(c, '#C9B6F0', 2.5);
        PL(c, [94, 20, 96, 12, 99, 19, 101, 19, 104, 12, 106, 20]); F(c, '#3B2A55');
        E(c, 100, 27, 8, 10); F(c, '#3B2A55'); S(c, '#C9B6F0', 2.5);
        E(c, 97, 25, 2); F(c, '#FFD23F'); E(c, 103, 25, 2); F(c, '#FFD23F');
      } },
      { n: 'Cape collar', back: true, d: function (c, d) {
        for (var s = -1; s <= 1; s += 2) {
          PL(c, [100, 200, 100 + s * 60, 112, 100 + s * 98, 198]); F(c, '#1F1430'); S(c, d.ink, 3);
          PL(c, [100 + s * 4, 198, 100 + s * 58, 126, 100 + s * 86, 194]); F(c, '#B3122E');
        }
      } }
    ]
  };

  D.zombie = {
    name: 'Zombie', paper: '#A9D18E', ink: '#24361C', eyesXY: [[71, 99, 18, 19], [131, 97, 13, 14]],
    shape: [['F', function (u) {
      var a = u * TAU - Math.PI / 2, co = Math.cos(a), s = Math.sin(a), p = 2 / 2.6;
      var x = 100 + (co > 0 ? 72 : 68) * sg(co) * Math.pow(Math.abs(co), p), y = 106 + 74 * sg(s) * Math.pow(Math.abs(s), p);
      var dd = angd(a, -0.9);
      return [x, y + 9 * Math.exp(-dd * dd / 0.004)];
    }, 240]],
    base: function (c) {
      E(c, 50, 140, 12, 9, 0.3); F(c, '#8FBE73'); E(c, 150, 136, 9, 7); F(c, '#8FBE73'); E(c, 118, 172, 9, 6); F(c, '#8FBE73');
      PL(c, [0, 0, 200, 0, 200, 44, 172, 50, 160, 38, 146, 52, 130, 40, 114, 54, 100, 40, 86, 54, 70, 40, 56, 52, 40, 40, 0, 46]); F(c, '#3D5230');
    },
    eyes: [
      { n: 'Droopy', over: true, d: function (c, d) {
        eyesAt(d, function (x, y, rx, ry) {
          c.save(); c.beginPath(); c.rect(x - 40, y - 40, 80, 36); c.clip();
          E(c, x, y, rx + 3, ry + 3); F(c, '#7FA866'); S(c, d.ink, 3);
          c.restore();
          LN(c, x - rx - 2, y - 4, x + rx + 2, y - 4, d.ink, 3.5);
        });
      } },
      { n: 'Eye bags', d: function (c, d) {
        eyesAt(d, function (x, y, rx, ry) {
          c.beginPath(); c.ellipse(x, y + ry + 1, rx + 3, 6, 0, 0, Math.PI); S(c, '#7A6A9A', 4);
          c.beginPath(); c.ellipse(x, y + ry + 2, rx - 2, 11, 0, 0.3, Math.PI - 0.3); S(c, '#7A6A9A', 3);
        });
      } },
      { n: 'Wonky', d: function (c, d) { LN(c, 46, 72, 90, 64, d.ink, 6); LN(c, 116, 80, 152, 66, d.ink, 6); } }
    ],
    mouths: [
      { n: 'Stitched', d: function (c, d) {
        c.beginPath(); c.moveTo(64, 158); c.quadraticCurveTo(100, 166, 136, 152); S(c, d.ink, 4);
        for (var k = 1; k < 7; k++) {
          var p = QP(64, 158, 100, 166, 136, 152, k / 7);
          LN(c, p[0] - 5, p[1] - 6, p[0] + 5, p[1] + 6, d.ink, 3); LN(c, p[0] + 5, p[1] - 6, p[0] - 5, p[1] + 6, d.ink, 3);
        }
      } },
      { n: 'Groan', d: function (c, d) { E(c, 100, 160, 20, 14, -0.15); F(c, '#2B3A22'); S(c, d.ink, 3); E(c, 104, 166, 8, 4); F(c, '#E58BA8'); } },
      { n: 'Wonky teeth', d: function (c, d) {
        RR(c, 68, 148, 64, 22, 9); F(c, '#2B3A22'); S(c, d.ink, 3);
        var tt = [[82, 0.18], [98, -0.12], [116, 0.22]];
        for (var i = 0; i < tt.length; i++) {
          c.save(); c.translate(tt[i][0], 148); c.rotate(tt[i][1]);
          c.beginPath(); c.rect(-5, 0, 10, 11); F(c, '#FFFDE8'); S(c, d.ink, 2);
          c.restore();
        }
      } }
    ],
    extras: [
      { n: 'Stitches', d: function (c, d) {
        var sc = [[136, 124, 168, 150], [84, 62, 118, 68]];
        for (var i = 0; i < sc.length; i++) {
          var a = sc[i], dx = a[2] - a[0], dy = a[3] - a[1], l = Math.hypot(dx, dy), nx = -dy / l * 7, ny = dx / l * 7;
          LN(c, a[0], a[1], a[2], a[3], d.ink, 4);
          for (var k = 1; k < 5; k++) { var px = a[0] + dx * k / 5, py = a[1] + dy * k / 5; LN(c, px - nx, py - ny, px + nx, py + ny, d.ink, 3); }
        }
      } },
      { n: 'Googly eye', d: function (c, d) {
        PL(c, [148, 50, 158, 44, 148, 38, 158, 32, 148, 26, 156, 22], true); S(c, d.ink, 3);
        E(c, 160, 16, 14); F(c, '#FFFFFF'); S(c, d.ink, 3);
        E(c, 163, 17, 6); F(c, '#3A7BD5'); E(c, 163, 17, 3); F(c, d.ink); E(c, 156, 11, 3); F(c, '#FFFFFF');
      } },
      { n: 'Brain', d: function (c) {
        c.beginPath(); c.moveTo(40, 48); c.quadraticCurveTo(36, 22, 60, 22); c.quadraticCurveTo(72, 6, 90, 16);
        c.quadraticCurveTo(108, 12, 106, 34); c.quadraticCurveTo(112, 48, 98, 52); c.closePath();
        F(c, '#FF9EC4'); S(c, '#A33D6A', 3);
        c.beginPath(); c.moveTo(52, 36); c.quadraticCurveTo(60, 26, 68, 36); c.quadraticCurveTo(76, 46, 84, 32); c.quadraticCurveTo(90, 24, 98, 34); S(c, '#C9578A', 2.5);
        c.beginPath(); c.moveTo(72, 22); c.quadraticCurveTo(76, 30, 70, 32); S(c, '#C9578A', 2.5);
      } }
    ]
  };

  D.devil = {
    name: 'Devil', paper: '#E8343F', ink: '#4A0A12', eyesXY: [[71, 100, 15, 15], [129, 100, 15, 15]],
    shape: [['F', function (u) {
      var a = u * TAU - Math.PI / 2, s = Math.sin(a), co = Math.cos(a), x = 100 + 64 * co, y = 106 + 66 * s;
      if (s > 0) { x = 100 + 64 * co * (1 - 0.34 * s * s); y = 106 + 66 * s + 22 * Math.pow(s, 8); }
      var e1 = angd(a, -0.05), e2 = angd(a, Math.PI + 0.05);
      var er = 16 * Math.exp(-e1 * e1 / 0.01), el = 16 * Math.exp(-e2 * e2 / 0.01);
      return [x + er - el, y - (er + el) * 0.5];
    }, 240]],
    base: function (c) {
      E(c, 44, 128, 12, 8); F(c, 'rgba(120,0,20,0.2)'); E(c, 156, 128, 12, 8); F(c, 'rgba(120,0,20,0.2)');
      E(c, 82, 60, 20, 7, -0.25); F(c, 'rgba(255,255,255,0.3)');
      c.beginPath(); c.moveTo(86, 174); c.quadraticCurveTo(100, 186, 114, 174); c.lineTo(100, 200); c.closePath(); F(c, '#5A0A14');
    },
    eyes: [
      { n: 'Evil brows', d: function (c, d) { PL(c, [44, 70, 94, 84, 92, 93, 46, 79]); F(c, d.ink); PL(c, [156, 70, 106, 84, 108, 93, 154, 79]); F(c, d.ink); } },
      { n: 'Yellow eyes', d: function (c, d) { eyesAt(d, function (x, y) { halo(c, x, y, 21, 21, '#FFD23F'); E(c, x, y, 21); F(c, '#FFD23F'); }); } },
      { n: 'Fire eyes', d: function (c, d) { eyesAt(d, function (x, y) { E(c, x, y, 25); F(c, '#FF8A1F'); E(c, x, y, 20); F(c, '#FFD23F'); }); } }
    ],
    mouths: [
      { n: 'Evil grin', d: function (c, d) {
        c.beginPath(); c.moveTo(56, 144); c.quadraticCurveTo(100, 196, 144, 144); c.quadraticCurveTo(100, 166, 56, 144); c.closePath();
        F(c, '#3A0008'); S(c, d.ink, 3);
        for (var k = 1; k < 7; k++) { var p = QP(56, 144, 100, 166, 144, 144, k / 7); PL(c, [p[0] - 5, p[1] - 1, p[0] + 5, p[1] - 1, p[0], p[1] + 9]); F(c, '#FFFFFF'); }
      } },
      { n: 'Smirk', d: function (c, d) { c.beginPath(); c.moveTo(70, 158); c.quadraticCurveTo(104, 170, 134, 146); S(c, d.ink, 5); fang(c, 118, 157, 10, d); } },
      { n: 'Tongue', d: function (c, d) {
        c.beginPath(); c.moveTo(66, 150); c.quadraticCurveTo(100, 182, 134, 150); c.quadraticCurveTo(100, 162, 66, 150); c.closePath();
        F(c, '#3A0008'); S(c, d.ink, 3);
        PL(c, [90, 161, 110, 161, 110, 180, 116, 194, 100, 186, 84, 194, 90, 180]); F(c, '#FF7FA8'); S(c, '#8A1446', 2.5);
        LN(c, 100, 164, 100, 180, '#D9467A', 2);
      } }
    ],
    extras: [
      { n: 'Horns', back: true, d: function (c, d) {
        c.beginPath(); c.moveTo(48, 64); c.quadraticCurveTo(24, 36, 38, 4); c.quadraticCurveTo(52, 34, 82, 46); c.closePath(); F(c, '#FFF1C9'); S(c, d.ink, 3.5);
        c.beginPath(); c.moveTo(152, 64); c.quadraticCurveTo(176, 36, 162, 4); c.quadraticCurveTo(148, 34, 118, 46); c.closePath(); F(c, '#FFF1C9'); S(c, d.ink, 3.5);
      } },
      { n: 'Tail tip', d: function (c, d) {
        c.beginPath(); c.moveTo(146, 186); c.quadraticCurveTo(198, 182, 186, 126); S(c, d.ink, 10); S(c, '#B81E2A', 6);
        PL(c, [186, 102, 199, 130, 186, 123, 173, 130]); F(c, '#B81E2A'); S(c, d.ink, 3);
      } },
      { n: 'Flames', back: true, d: function (c, d) {
        var fl = [[36, 70, 26], [66, 46, 32], [100, 36, 38], [134, 46, 32], [164, 70, 26]];
        for (var i = 0; i < fl.length; i++) {
          var x = fl[i][0], y = fl[i][1], h = fl[i][2];
          c.beginPath(); c.moveTo(x - 14, y + 20); c.quadraticCurveTo(x - 16, y - h * 0.4, x, y - h); c.quadraticCurveTo(x + 16, y - h * 0.4, x + 14, y + 20); c.closePath();
          F(c, '#FF8A1F'); S(c, d.ink, 2.5);
          c.beginPath(); c.moveTo(x - 7, y + 18); c.quadraticCurveTo(x - 8, y - h * 0.2, x, y - h * 0.6); c.quadraticCurveTo(x + 8, y - h * 0.2, x + 7, y + 18); c.closePath();
          F(c, '#FFD23F');
        }
      } }
    ]
  };

  // Build the point loops and paths once.
  (function prep() {
    for (var i = 0; i < ORDER.length; i++) {
      var d = D[ORDER[i]];
      d.id = ORDER[i];
      d.outline = trace(d.shape);
      d.holePts = d.holes ? d.holes.map(trace) : d.eyesXY.map(function (e) { return ellPts(e[0], e[1], e[2], e[3]); });
      d.path = toPath(d.outline);
      d.holeP = d.holePts.map(function (h) { return toPath(h); });
      d.holePath = new Path2D();
      for (var k = 0; k < d.holePts.length; k++) toPath(d.holePts[k], d.holePath);
    }
  })();

  // Draw a mask (design d + stickers in deco) onto c at scale S (canvas must be 200*S square, clear).
  function compose(c, S, d, deco) {
    var ex = deco ? deco.extras : null, i;
    var e = deco && deco.eye >= 0 ? d.eyes[deco.eye] : null, m = deco && deco.mouth >= 0 ? d.mouths[deco.mouth] : null;
    c.save(); c.scale(S, S); c.lineJoin = 'round'; c.lineCap = 'round';
    if (ex) for (i = 2; i >= 0; i--) if (ex[i] && d.extras[i].back) d.extras[i].d(c, d); // reversed: devil horns sit over the flames
    c.fillStyle = d.paper; c.fill(d.path);
    c.save(); c.clip(d.path); d.base(c, d);
    if (ex) for (i = 0; i < 3; i++) if (ex[i] && d.extras[i].clip) d.extras[i].d(c, d);
    c.restore();
    c.strokeStyle = d.ink; c.lineWidth = 5; c.stroke(d.path);
    if (e && !e.over) e.d(c, d);
    if (m) m.d(c, d);
    if (ex) for (i = 0; i < 3; i++) if (ex[i] && !d.extras[i].back && !d.extras[i].clip) d.extras[i].d(c, d);
    c.globalCompositeOperation = 'destination-out'; c.fillStyle = '#000'; c.fill(d.holePath);
    c.globalCompositeOperation = 'source-over';
    if (e && e.over) e.d(c, d);
    c.strokeStyle = d.ink; c.lineWidth = 3.5; c.stroke(d.holePath);
    c.restore();
  }
  function newCanvas(w, h) { var cv = document.createElement('canvas'); cv.width = w; cv.height = h || w; return cv; }
  function maskCanvas(d, deco, S) {
    S = S || 1;
    var cv = newCanvas(Math.round(M * S));
    compose(cv.getContext('2d'), S, d, deco);
    return cv;
  }

  function injectStyle() {
    if (document.getElementById('l5-style')) return;
    var s = document.createElement('style');
    s.id = 'l5-style';
    s.textContent = [
      '.pbtn.l5-opt{padding:4px 4px 6px;gap:3px;font-size:17px}',
      '.pbtn.l5-opt.l5-on{background:#FFE9A8;outline:5px solid #FFB703;outline-offset:-3px}',
      '.l5-thumb{display:block;width:70px;height:70px;pointer-events:none}',
      '.l5-lab{display:block;pointer-events:none;font-size:17px;line-height:1;white-space:nowrap}',
      '.l5-key{position:absolute;left:9px;top:6px;font-style:normal;font-size:15px;opacity:.55;pointer-events:none}',
      '.pbtn.l5-pick{padding:6px;gap:4px}',
      '.l5-pick .l5-thumb{width:132px;height:132px}',
      '.l5-pick .l5-lab{font-size:27px}',
      '.l5-made{position:absolute;right:10px;top:8px;font-size:20px;pointer-events:none}'
    ].join('');
    document.head.appendChild(s);
  }

  // ---------- background (pre-rendered) ----------
  function jack(c, x, y, r) {
    c.save(); c.translate(x, y);
    E(c, 0, 0, r * 1.2, r); F(c, '#E8741A'); S(c, '#5A2A00', 3);
    c.beginPath(); c.moveTo(-r * 0.35, -r); c.quadraticCurveTo(-r * 0.6, 0, -r * 0.35, r); c.moveTo(r * 0.35, -r); c.quadraticCurveTo(r * 0.6, 0, r * 0.35, r); S(c, '#C25A0A', 2.5);
    PL(c, [-r * 0.6, -r * 0.1, -r * 0.3, -r * 0.1, -r * 0.45, -r * 0.4]); F(c, '#FFD23F');
    PL(c, [r * 0.6, -r * 0.1, r * 0.3, -r * 0.1, r * 0.45, -r * 0.4]); F(c, '#FFD23F');
    c.beginPath(); c.moveTo(-r * 0.6, r * 0.25); c.quadraticCurveTo(0, r * 0.85, r * 0.6, r * 0.25); c.quadraticCurveTo(0, r * 0.5, -r * 0.6, r * 0.25); F(c, '#FFD23F');
    RR(c, -r * 0.12, -r * 1.3, r * 0.24, r * 0.4, 3); F(c, '#5C7A23');
    c.restore();
  }
  function web(c, x, y, sx, sy, r) {
    c.save(); c.translate(x, y); c.scale(sx, sy);
    c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 1.5;
    for (var a = 0; a <= 4; a++) { var an = a / 4 * Math.PI / 2; c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(an) * r, Math.sin(an) * r); c.stroke(); }
    for (var k = 1; k <= 4; k++) {
      c.beginPath();
      for (var b = 0; b <= 4; b++) {
        var an2 = b / 4 * Math.PI / 2, rr = r * k / 4.5;
        if (b === 0) c.moveTo(Math.cos(an2) * rr, Math.sin(an2) * rr);
        else { var am = (b - 0.5) / 4 * Math.PI / 2; c.quadraticCurveTo(Math.cos(am) * rr * 0.8, Math.sin(am) * rr * 0.8, Math.cos(an2) * rr, Math.sin(an2) * rr); }
      }
      c.stroke();
    }
    c.restore();
  }
  function makeBackground(dpr) {
    var cv = newCanvas(Math.round(W * dpr), Math.round(H * dpr)), c = cv.getContext('2d');
    c.scale(dpr, dpr);
    var g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#1E0B33'); g.addColorStop(0.75, '#3D1758'); g.addColorStop(1, '#2A1240');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,220,150,0.35)';
    for (var i = 0; i < 46; i++) { var sx = (i * 211.7) % W, sy = 80 + (i * 97.3) % 420; E(c, sx, sy, 1.2 + (i % 3)); c.fill(); }
    // window with the moon
    RR(c, 34, 118, 176, 210, 12); F(c, '#0E0620'); S(c, '#5A2E7A', 8);
    E(c, 150, 178, 34); F(c, '#FFF3B0'); E(c, 140, 170, 7); F(c, 'rgba(200,180,90,0.4)'); E(c, 160, 192, 5); F(c, 'rgba(200,180,90,0.4)');
    LN(c, 122, 122, 122, 324, '#5A2E7A', 6); LN(c, 38, 222, 206, 222, '#5A2E7A', 6);
    c.fillStyle = '#0E0620';
    for (var b = 0; b < 2; b++) {
      var bx = 70 + b * 40, by = 260 - b * 20;
      c.beginPath(); c.moveTo(bx, by); c.quadraticCurveTo(bx - 10, by - 12, bx - 20, by - 6); c.quadraticCurveTo(bx - 12, by - 2, bx - 8, by + 4);
      c.quadraticCurveTo(bx - 4, by - 2, bx, by + 4); c.quadraticCurveTo(bx + 4, by - 2, bx + 8, by + 4); c.quadraticCurveTo(bx + 12, by - 2, bx + 20, by - 6);
      c.quadraticCurveTo(bx + 10, by - 12, bx, by); c.fillStyle = '#B98AE0'; c.fill();
    }
    // floor
    c.fillStyle = '#2B1430'; c.fillRect(0, 520, W, 120);
    c.strokeStyle = 'rgba(0,0,0,0.25)'; c.lineWidth = 2;
    for (var f = 0; f < 6; f++) { c.beginPath(); c.moveTo(0, 540 + f * 20); c.lineTo(W, 540 + f * 20); c.stroke(); }
    LN(c, 0, 521, W, 521, 'rgba(255,255,255,0.12)', 3);
    web(c, 0, 80, 1, 1, 120); web(c, W, 80, -1, 1, 120);
    LN(c, 60, 80, 60, 140, 'rgba(255,255,255,0.35)', 1.5);
    E(c, 60, 146, 9, 8); F(c, '#120818'); for (var lg = -1; lg <= 1; lg += 2) for (var q = 0; q < 3; q++) LN(c, 60, 146, 60 + lg * 15, 138 + q * 7, '#120818', 2);
    jack(c, 70, 585, 30); jack(c, 900, 592, 26);
    return cv;
  }

  // ---------- spooky music (original) ----------
  var TUNE = [
    ['A4', 1], ['C5', 1], ['E5', 1], ['D#5', 0.5], ['E5', 0.5], ['C5', 1], ['A4', 1], ['B4', 2],
    ['G#4', 1], ['B4', 1], ['D5', 1], ['C5', 0.5], ['B4', 0.5], ['A4', 1], ['E4', 1], ['A4', 2],
    ['F4', 1], ['A4', 1], ['C5', 1], ['B4', 1], ['A4', 1], ['F4', 1], ['E4', 2],
    ['E4', 1], ['G#4', 1], ['B4', 1], ['D5', 1], ['C5', 1], ['B4', 1], ['A4', 2]
  ];
  var BASS = [['A2', 2], ['E3', 2], ['A2', 2], ['E3', 2], ['E2', 2], ['B2', 2], ['A2', 2], ['E3', 2],
    ['F2', 2], ['C3', 2], ['F2', 2], ['C3', 2], ['E2', 2], ['B2', 2], ['A2', 2], ['E3', 2]];

  // ---------- ghosts / scissors ----------
  function ghost(c, x, y, s, scared, t, rot) {
    c.save(); c.translate(x, y); c.rotate(rot || 0); c.scale(s, s);
    c.beginPath(); c.moveTo(-30, 14); c.lineTo(-30, -18); c.arc(0, -18, 30, Math.PI, 0); c.lineTo(30, 14);
    for (var i = 0; i < 4; i++) { var x0 = 30 - i * 15; c.quadraticCurveTo(x0 - 7.5, 14 + (i % 2 ? -8 : 10) + Math.sin(t * 6 + i) * 3, x0 - 15, 14); }
    c.closePath(); F(c, 'rgba(255,255,255,0.96)'); S(c, '#B9AEDB', 3);
    if (scared) {
      E(c, -10, -22, 6, 9); F(c, '#2A1640'); E(c, 10, -22, 6, 9); F(c, '#2A1640');
      E(c, 0, -2, 6, 9); F(c, '#2A1640');
    } else {
      E(c, -10, -20, 4.5, 6.5); F(c, '#2A1640'); E(c, 10, -20, 4.5, 6.5); F(c, '#2A1640');
      c.beginPath(); c.arc(0, -8, 6, 0.2, Math.PI - 0.2); S(c, '#2A1640', 2.5);
    }
    E(c, -18, -8, 5, 3); F(c, 'rgba(255,140,190,0.6)'); E(c, 18, -8, 5, 3); F(c, 'rgba(255,140,190,0.6)');
    c.restore();
  }
  function scissors(c, x, y, a, open) {
    c.save(); c.translate(x, y); c.rotate(a); c.translate(-42, 0);
    c.lineJoin = 'round'; c.lineCap = 'round';
    for (var s = -1; s <= 1; s += 2) {
      c.save(); c.rotate(s * open * 0.5);
      PL(c, [0, -5 * s, 44, -1 * s, 44, 0, 0, 3 * s]); F(c, '#E4E8F0'); S(c, '#3A3F4A', 2.5);
      c.restore();
      c.save(); c.rotate(-s * open * 0.5);
      LN(c, 0, 0, -14, 8 * s, '#3A3F4A', 5);
      E(c, -24, 12 * s, 11, 9); S(c, '#3A3F4A', 8); S(c, s < 0 ? '#FF8A1F' : '#8E44EC', 5);
      c.restore();
    }
    E(c, 0, 0, 3.5); F(c, '#3A3F4A');
    c.restore();
  }
  function say(ctx, text, x, y, size, col, maxW) {
    ctx.font = 'bold ' + size + 'px ' + FONT;
    if (maxW) { var w = ctx.measureText(text).width; if (w > maxW) { size = Math.floor(size * maxW / w); ctx.font = 'bold ' + size + 'px ' + FONT; } }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, size * 0.2); ctx.strokeStyle = 'rgba(20,6,34,0.9)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = col || '#FFFFFF'; ctx.fillText(text, x, y);
  }

  Party.registerLevel(5, {
    title: 'Spooky Mask Maker',
    holiday: 'halloween',
    intro: ['Pick a monster, cut out the paper mask', 'Stick on spooky bits, then shout BOO!', 'Make THREE different masks!'],
    create: function (host) {
      var A = host.Audio, Chars = host.Chars, st = host.state, fast = !!host.debug.fast;
      var goal = fast ? FAST_GOAL : GOAL;
      if (!st.results) st.results = { cake: null, masks: [] };
      st.results.masks = [];
      var masks = st.results.masks;
      var info = Chars.info[st.charId] ? st.charId : 'lily';
      var name = Party.util.cleanName(st.name) || (Chars.info[info] ? Chars.info[info].name : 'Friend');
      var PARADE = fast ? 3.2 : 5.5;
      injectStyle();

      var dpr = host.canvas.width / W || 1;
      var bg = makeBackground(dpr);
      var scratch = newCanvas(M), sctx = scratch.getContext('2d');
      var preview = newCanvas(M * 2), pctx = preview.getContext('2d');

      var phase = 'pick', t = 0, phaseT = 0, made = 0, chosen = [], cur = null, d = null, deco = null;
      var btns = [], parts = [], finalMask = null, completed = false, snipSfx = false;
      var cut = null, holdT = 0, holdRep = 0, hintT = 0;
      var ptr = { x: 480, y: 360, on: false, down: false, id: -1, touch: false };
      var scis = { x: 480, y: 360, a: 0, flash: 0 };
      var decT = 0, popAnim = 0, popAt = [100, 100];
      var booT = -1, boos = 0, nextBtn = null, optBtns = [];
      var ghosts = [[610, 300, 1.1], [725, 245, 0.9], [850, 300, 1.0], [655, 425, 1.2], [810, 430, 1.05]].map(function (g, i) {
        return { bx: g[0], by: g[1], s: g[2], k: 0, ph: i * 1.3, side: i % 2 ? 1 : -1 };
      });
      var music = [
        A.melody(TUNE, { bpm: 92, type: 'triangle', vol: 0.045, loop: true }),
        A.melody(BASS, { bpm: 92, type: 'sine', vol: 0.07, loop: true })
      ];

      // pick-screen thumbnails, made once
      var pickThumbs = {};
      for (var pi = 0; pi < ORDER.length; pi++) {
        var pd = D[ORDER[pi]], tc = newCanvas(264);
        compose(tc.getContext('2d'), 1.32, pd, { eye: 0, mouth: 0, extras: [true, false, false] });
        tc.className = 'l5-thumb';
        pickThumbs[ORDER[pi]] = tc;
      }

      function sfx(n) { A.sfx(n); }
      function clearButtons() { for (var i = 0; i < btns.length; i++) btns[i].remove(); btns = []; optBtns = []; nextBtn = null; }
      function addBtn(o, tag) { var b = host.button(o); if (tag) b.setAttribute('data-l5', tag); btns.push(b); return b; }
      function setPhase(p) { phase = p; phaseT = 0; host.canvas.style.cursor = p === 'cut' ? 'none' : ''; }
      function hud() { host.hud({ label: 'Masks', value: made, total: goal }); }
      hud();

      // ---------- particles ----------
      function spawn(o) { if (parts.length < 90) parts.push(o); }
      function stars(x, y, n, cols) {
        for (var i = 0; i < n; i++) {
          var a = host.rand() * TAU, sp = 120 + host.rand() * 260;
          spawn({ k: 'star', x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 80, rot: 0, vr: 6, life: 0.7 + host.rand() * 0.5, size: 5 + host.rand() * 6, col: cols[i % cols.length] });
        }
      }
      function updateParts(dt) {
        for (var i = parts.length - 1; i >= 0; i--) {
          var p = parts[i];
          p.life -= dt;
          if (p.life <= 0 || p.y > H + 80) { parts.splice(i, 1); continue; }
          p.vy += (p.k === 'star' ? 260 : 900) * dt;
          if (p.k === 'sliver') { p.vx *= (1 - 2.5 * dt); p.vy *= (1 - 2.2 * dt); p.vx += Math.sin(t * 9 + p.ph) * 300 * dt; }
          p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
        }
      }
      function drawParts(ctx) {
        for (var i = 0; i < parts.length; i++) {
          var p = parts[i];
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
          ctx.globalAlpha = Math.min(1, p.life * 2.5);
          if (p.k === 'slice') {
            ctx.beginPath(); ctx.moveTo(p.pts[0][0], p.pts[0][1]);
            for (var j = 1; j < p.pts.length; j++) ctx.lineTo(p.pts[j][0], p.pts[j][1]);
            ctx.closePath(); ctx.fillStyle = p.col; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1.5; ctx.stroke();
          } else if (p.k === 'sliver') {
            ctx.fillStyle = p.col; ctx.fillRect(-p.size, -2.5, p.size * 2, 5);
            ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1; ctx.strokeRect(-p.size, -2.5, p.size * 2, 5);
          } else {
            ctx.fillStyle = p.col; ctx.beginPath();
            for (var s = 0; s < 10; s++) { var r = s % 2 ? p.size * 0.45 : p.size, a = s / 10 * TAU; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
            ctx.closePath(); ctx.fill();
          }
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      }

      // ---------- PICK ----------
      function toPick() {
        clearButtons(); setPhase('pick'); cut = null; d = null; deco = null;
        for (var i = 0; i < ORDER.length; i++) (function (i) {
          var id = ORDER[i], done = chosen.indexOf(id) >= 0;
          var b = addBtn({
            label: '', x: 105 + (i % 3) * 260, y: 160 + Math.floor(i / 3) * 232, w: 230, h: 205, cls: 'ghost l5-pick',
            keys: ['Digit' + (i + 1), 'Numpad' + (i + 1)], onPress: function () { pick(id); }
          }, 'pick-' + id);
          b.appendChild(pickThumbs[id]);
          var lab = document.createElement('span'); lab.className = 'l5-lab'; lab.textContent = D[id].name; b.appendChild(lab);
          var key = document.createElement('i'); key.className = 'l5-key'; key.textContent = String(i + 1); b.appendChild(key);
          if (done) {
            b.disabled = true;
            var m = document.createElement('span'); m.className = 'l5-made'; m.textContent = '✔ Made'; b.appendChild(m);
          }
        })(i);
      }
      function pick(id) {
        if (phase !== 'pick' || !D[id]) return;
        if (chosen.indexOf(id) >= 0) { sfx('oops'); host.toast('Already made!', 900); return; }
        chosen.push(id); cur = id; d = D[id];
        sfx('pop');
        startCut();
      }

      // ---------- CUT ----------
      function toStage(p) { return [CUT_X + p[0] * CUT_S, CUT_Y + p[1] * CUT_S]; }
      function startCut() {
        clearButtons(); setPhase('cut');
        var pts = [], subs = [], segEnds = [];
        function addLoop(raw, eye, nseg) {
          var loop = resample(fromTop(raw).map(toStage), STEP), a = pts.length, cx = 0, cy = 0, i;
          for (i = 0; i < loop.length; i++) { pts.push(loop[i]); cx += loop[i][0]; cy += loop[i][1]; }
          var n = loop.length;
          nseg = nseg || Math.max(6, Math.round(n * STEP / SEG_LEN));
          for (i = 1; i <= nseg; i++) segEnds.push(a + Math.round((n - 1) * i / nseg) + 1);
          subs.push({ a: a, b: a + n, eye: eye, cx: cx / n, cy: cy / n });
        }
        for (var h = 0; h < d.holePts.length; h++) addLoop(d.holePts[h], true, EYE_SEGS);
        addLoop(d.outline, false);
        cut = { pts: pts, subs: subs, segEnds: segEnds, N: pts.length, prog: 0, seg: 0, done: false, popT: 0 };
        scis.x = pts[0][0]; scis.y = pts[0][1];
        addBtn({ label: '✂ Snip!\n(Space)', x: 745, y: 440, w: 190, h: 120, cls: 'orange', keys: ['Space', 'Enter', 'NumpadEnter'], onPress: snipNext }, 'snip');
        compose(clearCtx(pctx, preview), 2, d, null);
      }
      function clearCtx(c, cv) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cv.width, cv.height); return c; }
      function subOf(i) { for (var k = 0; k < cut.subs.length; k++) if (i < cut.subs[k].b) return cut.subs[k]; return cut.subs[cut.subs.length - 1]; }
      function snipNext() {
        if (phase !== 'cut' || !cut || cut.done) return;
        ptr.on = false;
        setProg(cut.segEnds[cut.seg]);
      }
      function setProg(p) {
        if (!cut || cut.done) return;
        p = Math.min(cut.N, p);
        if (p <= cut.prog) return;
        cut.prog = p;
        while (cut.seg < cut.segEnds.length && cut.segEnds[cut.seg] <= cut.prog) { onSnip(cut.seg); cut.seg++; }
        if (cut.prog >= cut.N) finishCut();
      }
      function onSnip(k) {
        var from = k ? cut.segEnds[k - 1] : 0, to = cut.segEnds[k], sub = subOf(Math.max(0, to - 1)), i;
        from = Math.max(from, sub.a);
        if (!snipSfx) { sfx('snip'); snipSfx = true; }
        scis.flash = 1;
        if (sub.eye) { // the eye piece drops out as a slice
          var pp = [[0, 0]], ox = sub.cx, oy = sub.cy;
          for (i = Math.max(sub.a, from - 1); i < to; i++) pp.push([cut.pts[i][0] - ox, cut.pts[i][1] - oy]);
          spawn({ k: 'slice', pts: pp, x: ox, y: oy, vx: (host.rand() - 0.5) * 120, vy: -60, rot: 0, vr: (host.rand() - 0.5) * 6, life: 1.6, col: d.paper });
        } else {
          var e = cut.pts[Math.min(cut.N - 1, to - 1)];
          for (i = 0; i < 3; i++) {
            spawn({ k: 'sliver', x: e[0], y: e[1], vx: (host.rand() - 0.5) * 220, vy: -80 - host.rand() * 120, rot: host.rand() * 3, vr: (host.rand() - 0.5) * 14,
              life: 1.4, size: 5 + host.rand() * 6, col: i ? d.paper : '#FFFFFF', ph: host.rand() * 6 });
          }
        }
      }
      function finishCut() {
        cut.done = true; cut.popT = 0;
        clearButtons();
        host.canvas.style.cursor = '';
        sfx('pop'); sfx('ding2');
        stars(480, 370, 22, ['#FFD23F', '#FF8A1F', '#B784FF', '#FFFFFF']);
        host.shake(5, 0.2);
      }
      function feed(x, y, R) {
        if (!cut || cut.done) return;
        var best = -1, end = Math.min(cut.N, cut.prog + LOOK), R2 = R * R;
        for (var j = cut.prog; j < end; j++) {
          var dx = cut.pts[j][0] - x, dy = cut.pts[j][1] - y;
          if (dx * dx + dy * dy <= R2) best = j;
        }
        if (best >= 0) setProg(best + 1);
      }
      function stagePt(e) {
        var r = host.canvas.getBoundingClientRect();
        return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height];
      }
      host.listen(host.canvas, 'pointerdown', function (e) {
        var p = stagePt(e);
        ptr.x = p[0]; ptr.y = p[1]; ptr.on = true; ptr.touch = e.pointerType !== 'mouse';
        if (phase !== 'cut' || !cut || cut.done) return;
        ptr.down = true; ptr.id = e.pointerId;
        try { host.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        var np = cut.pts[Math.min(cut.prog, cut.N - 1)];
        if (Math.hypot(np[0] - p[0], np[1] - p[1]) > 70) hintT = 1.6;
        feed(p[0], p[1], ptr.touch ? 38 : 28);
      });
      host.listen(host.canvas, 'pointermove', function (e) {
        var p = stagePt(e);
        if (ptr.down && e.pointerId === ptr.id && phase === 'cut') {
          var dx = p[0] - ptr.x, dy = p[1] - ptr.y, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 5)), R = ptr.touch ? 38 : 28;
          for (var i = 1; i <= n; i++) feed(ptr.x + dx * i / n, ptr.y + dy * i / n, R);
        }
        ptr.x = p[0]; ptr.y = p[1]; ptr.on = true;
      });
      function up(e) { if (e.pointerId === ptr.id) { ptr.down = false; ptr.id = -1; } }
      host.listen(host.canvas, 'pointerup', up);
      host.listen(host.canvas, 'pointercancel', up);
      host.listen(host.canvas, 'pointerleave', function () { if (!ptr.down) ptr.on = false; });

      // ---------- DECORATE ----------
      function optThumb(kind, i) {
        var dc = { eye: kind === 'eye' ? i : -1, mouth: kind === 'mouth' ? i : -1, extras: [kind === 'extra' && i === 0, kind === 'extra' && i === 1, kind === 'extra' && i === 2] };
        compose(clearCtx(sctx, scratch), 1, d, dc);
        var v = kind === 'eye' ? [100, 96, 132] : kind === 'mouth' ? [100, 160, 100] : [100, 100, 200];
        var tc = newCanvas(140), c = tc.getContext('2d');
        c.drawImage(scratch, v[0] - v[2] / 2, v[1] - v[2] / 2, v[2], v[2], 0, 0, 140, 140);
        tc.className = 'l5-thumb';
        return tc;
      }
      var VIEW = { eye: [100, 96], mouth: [100, 160] };
      function toDecorate() {
        clearButtons(); setPhase('decorate'); decT = 0;
        deco = { eye: -1, mouth: -1, extras: [false, false, false] };
        redraw();
        var kinds = ['eye', 'mouth', 'extra'], lists = [d.eyes, d.mouths, d.extras];
        for (var r = 0; r < 3; r++) for (var i = 0; i < 3; i++) (function (kind, i, opt, r) {
          var n = r * 3 + i + 1;
          var b = addBtn({
            label: '', x: 530 + i * 135, y: 100 + r * 128, w: 125, h: 114, cls: 'ghost l5-opt',
            keys: ['Digit' + n, 'Numpad' + n], onPress: function () { choose(kind, i); }
          }, kind + '-' + i);
          b.appendChild(optThumb(kind, i));
          var lab = document.createElement('span'); lab.className = 'l5-lab'; lab.textContent = opt.n; b.appendChild(lab);
          var key = document.createElement('i'); key.className = 'l5-key'; key.textContent = String(n); b.appendChild(key);
          optBtns.push({ b: b, kind: kind, i: i });
        })(kinds[r], i, lists[r][i], r);
        addBtn({ label: 'Done! ✔', x: 610, y: 506, w: 290, h: 100, cls: 'mint big', keys: ['Enter', 'NumpadEnter'], onPress: finishDecorate }, 'done');
      }
      function redraw() { compose(clearCtx(pctx, preview), 2, d, deco); }
      function markButtons() {
        for (var k = 0; k < optBtns.length; k++) {
          var o = optBtns[k], on = o.kind === 'eye' ? deco.eye === o.i : o.kind === 'mouth' ? deco.mouth === o.i : deco.extras[o.i];
          o.b.classList.toggle('l5-on', !!on);
        }
      }
      function choose(kind, i) {
        if (phase !== 'decorate') return;
        if (kind === 'eye') deco.eye = i;
        else if (kind === 'mouth') deco.mouth = i;
        else deco.extras[i] = !deco.extras[i];
        redraw(); markButtons();
        sfx('stick'); popAnim = 1;
        popAt = VIEW[kind] || [100, 60];
        var on = kind !== 'extra' || deco.extras[i];
        if (on) stars(225 + (popAt[0] - 100) * 1.65, 330 + (popAt[1] - 100) * 1.65, 10, ['#FFD23F', '#FFFFFF', '#FF8CC6']);
      }
      function finishDecorate() {
        if (phase !== 'decorate') return;
        if (deco.eye < 0) deco.eye = 0;
        if (deco.mouth < 0) deco.mouth = 0;
        finalMask = maskCanvas(d, deco, 1);
        masks.push(finalMask);
        made++; hud();
        sfx('tada');
        host.confetti(225, 200, 50);
        toTryOn();
      }

      // ---------- TRY ON ----------
      function toTryOn() {
        clearButtons(); setPhase('tryon'); booT = -1;
        for (var i = 0; i < ghosts.length; i++) ghosts[i].k = 0;
        addBtn({ label: 'BOO! 👻', x: 535, y: 512, w: 250, h: 110, cls: 'purple big', keys: ['Space', 'KeyB'], onPress: boo }, 'boo');
      }
      function boo() {
        if (phase !== 'tryon') return;
        booT = 0; boos++;
        sfx('boo');
        A.note(900, 0.2, { type: 'sine', vol: 0.05, slide: 1500, when: 0.18 });
        A.note(1100, 0.18, { type: 'sine', vol: 0.04, slide: 1700, when: 0.26 });
        host.shake(7, 0.25);
        for (var i = 0; i < ghosts.length; i++) ghosts[i].k = 0.85 + host.rand() * 0.3;
      }
      function nextMask() {
        if (phase !== 'tryon') return;
        sfx('pop');
        if (made >= goal) toParade(); else toPick();
      }

      // ---------- PARADE ----------
      function toParade() {
        clearButtons(); setPhase('parade');
        host.hud({ label: 'Masks', value: made, total: goal });
        sfx('cheer');
        host.confetti(480, 120, 120);
      }

      toPick();

      return {
        update: function (dt) {
          t += dt; phaseT += dt; snipSfx = false;
          if (hintT > 0) hintT -= dt;
          if (popAnim > 0) popAnim = Math.max(0, popAnim - dt * 3);
          if (phase === 'cut' && cut) {
            if (!cut.done) {
              if (host.keys.isDown('Space') || host.keys.isDown('Enter') || host.keys.isDown('NumpadEnter')) {
                holdT += dt;
                if (holdT > 0.4) { holdRep -= dt; if (holdRep <= 0) { holdRep = 0.16; snipNext(); } }
              } else { holdT = 0; holdRep = 0; }
              var np = cut.pts[Math.min(cut.prog, cut.N - 1)], nq = cut.pts[Math.min(cut.prog + 2, cut.N - 1)];
              var tx = ptr.on ? ptr.x : np[0], ty = ptr.on ? ptr.y : np[1], k = Math.min(1, dt * (ptr.on ? 40 : 14));
              scis.x += (tx - scis.x) * k; scis.y += (ty - scis.y) * k;
              var ta = Math.atan2(nq[1] - np[1], nq[0] - np[0]) || 0, da = angd(ta, scis.a);
              scis.a += da * Math.min(1, dt * 10);
            } else {
              cut.popT += dt;
              if (cut.popT > 1.35) toDecorate();
            }
            if (scis.flash > 0) scis.flash = Math.max(0, scis.flash - dt * 6);
          } else if (phase === 'decorate') {
            decT += dt;
          } else if (phase === 'tryon') {
            if (booT >= 0) booT += dt;
            if (booT > 0.7 && !nextBtn) {
              nextBtn = addBtn({ label: made >= goal ? 'Parade! ▶' : 'Next ▶', x: 795, y: 512, w: 155, h: 110, cls: 'mint', keys: ['Enter', 'NumpadEnter', 'KeyN', 'ArrowRight'], onPress: nextMask }, 'next');
            }
            for (var g = 0; g < ghosts.length; g++) ghosts[g].k = Math.max(0, ghosts[g].k - dt * 0.75);
          } else if (phase === 'parade') {
            if (Math.floor((phaseT - dt) / 1.1) !== Math.floor(phaseT / 1.1)) host.confetti(120 + host.rand() * 720, 140, 40);
            if (phaseT > PARADE && !completed) { completed = true; host.complete(); }
          }
          updateParts(dt);
        },

        draw: function (ctx) {
          ctx.drawImage(bg, 0, 0, W, H);
          if (phase === 'pick') {
            say(ctx, 'Pick a mask to make!', 480, 112, 40, '#FF9A2E');
            ctx.font = 'bold 22px ' + FONT; ctx.fillStyle = '#E9D8FF'; ctx.textAlign = 'center';
            ctx.fillText('Mask ' + Math.min(goal, made + 1) + ' of ' + goal, 480, 146);
          } else if (phase === 'cut') drawCut(ctx);
          else if (phase === 'decorate') drawDecorate(ctx);
          else if (phase === 'tryon') drawTryOn(ctx);
          else if (phase === 'parade') drawParade(ctx);
          drawParts(ctx);
        },

        destroy: function () {
          for (var i = 0; i < music.length; i++) if (music[i]) music[i].stop();
          host.canvas.style.cursor = '';
          parts.length = 0; btns = []; optBtns = [];
        },

        getState: function () {
          return {
            phase: phase, maskIndex: made, made: made, goal: goal, chosen: chosen.slice(), current: cur,
            cutProgress: cut ? cut.prog / cut.N : 0, snips: cut ? cut.seg : 0, segments: cut ? cut.segEnds.length : 0,
            nextIndex: cut ? cut.prog : 0, popping: !!(cut && cut.done),
            path: phase === 'cut' && cut ? cut.pts.map(function (p) { return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]; }) : [],
            deco: deco ? { eye: deco.eye, mouth: deco.mouth, extras: deco.extras.slice() } : null,
            boos: boos, canNext: !!nextBtn, masks: masks.length, designs: ORDER.slice()
          };
        },

        renderMask: function (id, eye, mouth, extras) {
          var dd = D[id] || D.skeleton;
          return maskCanvas(dd, { eye: eye == null ? 0 : eye, mouth: mouth == null ? 0 : mouth, extras: extras || [true, true, true] }, 1);
        }
      };

      // ---------- drawing per phase ----------
      function drawCut(ctx) {
        var c = cut;
        say(ctx, c.done ? 'Snip snip! It popped out!' : 'Cut along the dots! ✂', 480, 104, 34, '#FF9A2E');
        RR(ctx, 236, 128, 488, 488, 16); F(ctx, MAT);
        ctx.strokeStyle = '#3E9270'; ctx.lineWidth = 1.5; ctx.beginPath();
        for (var gx = 268; gx < 724; gx += 32) { ctx.moveTo(gx, 128); ctx.lineTo(gx, 616); }
        for (var gy = 160; gy < 616; gy += 32) { ctx.moveTo(236, gy); ctx.lineTo(724, gy); }
        ctx.stroke();
        if (!c.done) {
          ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(262, 154, 448, 448);
          ctx.fillStyle = d.paper; ctx.fillRect(256, 146, 448, 448);
          // faint printed design so you can see which monster it is
          ctx.save(); ctx.translate(CUT_X, CUT_Y); ctx.scale(CUT_S, CUT_S);
          ctx.globalAlpha = 0.28; ctx.clip(d.path); d.base(ctx, d); ctx.restore();
          ctx.globalAlpha = 1;
          // holes that are cut (or being cut) show the mat
          for (var s = 0; s < c.subs.length; s++) {
            var sb = c.subs[s];
            if (!sb.eye || c.prog <= sb.a) continue;
            var end = Math.min(c.prog, sb.b);
            ctx.beginPath(); ctx.moveTo(sb.cx, sb.cy);
            for (var i = sb.a; i < end; i++) ctx.lineTo(c.pts[i][0], c.pts[i][1]);
            ctx.closePath(); F(ctx, MAT);
          }
          ctx.lineCap = 'round'; ctx.lineJoin = 'round';
          for (s = 0; s < c.subs.length; s++) {
            sb = c.subs[s];
            var dn = Math.max(sb.a, Math.min(c.prog, sb.b));
            if (dn < sb.b) { // dotted line still to cut
              ctx.beginPath(); ctx.moveTo(c.pts[Math.max(sb.a, dn - 1)][0], c.pts[Math.max(sb.a, dn - 1)][1]);
              for (i = dn; i < sb.b; i++) ctx.lineTo(c.pts[i][0], c.pts[i][1]);
              ctx.setLineDash([]); S(ctx, 'rgba(255,255,255,0.45)', 7);
              ctx.setLineDash([1, 11]); S(ctx, '#2B1B3A', 5);
              ctx.setLineDash([]);
            }
            if (dn > sb.a) { // the cut so far
              ctx.beginPath(); ctx.moveTo(c.pts[sb.a][0], c.pts[sb.a][1]);
              for (i = sb.a + 1; i < dn; i++) ctx.lineTo(c.pts[i][0], c.pts[i][1]);
              S(ctx, '#2B1B3A', 3);
            }
          }
          // the next bit to cut
          var np = c.pts[Math.min(c.prog, c.N - 1)], pu = 0.5 + 0.5 * Math.sin(t * 6);
          E(ctx, np[0], np[1], 12 + pu * 6); S(ctx, 'rgba(255,214,63,' + (0.5 + pu * 0.5) + ')', 4);
          scissors(ctx, scis.x, scis.y, scis.a, (ptr.down ? 0.25 + 0.2 * Math.abs(Math.sin(t * 14)) : 0.4) * (1 - scis.flash));
          // help text
          ctx.font = 'bold 22px ' + FONT; ctx.textAlign = 'center'; ctx.fillStyle = '#F3E6FF';
          var tips = ['Drag the', 'scissors along', 'the dots', '', 'or press', 'SPACE'];
          for (i = 0; i < tips.length; i++) ctx.fillText(tips[i], 122, 362 + i * 28);
          ctx.fillText('Snips ' + c.seg + ' / ' + c.segEnds.length, 840, 412);
          if (hintT > 0) say(ctx, 'Start at the glowing ring!', 480, 600, 26, '#FFD23F');
        } else {
          var pt = c.popT;
          // the waste paper falls away
          if (pt < 1.2) {
            ctx.save();
            ctx.globalAlpha = Math.max(0, Math.min(1, (1.2 - pt) * 2.5));
            ctx.translate(480, 370 + 0.5 * 1500 * pt * pt); ctx.rotate(0.35 * pt); ctx.scale(CUT_S, CUT_S); ctx.translate(-100, -100);
            ctx.beginPath(); ctx.rect(-12, -12, 224, 224);
            var o = d.outline; ctx.moveTo(o[0][0], o[0][1]);
            for (var q = 1; q < o.length; q++) ctx.lineTo(o[q][0], o[q][1]);
            ctx.closePath(); ctx.fillStyle = d.paper; ctx.fill('evenodd');
            ctx.restore();
          }
          var sc = pt < 0.15 ? 1 - 0.12 * pt / 0.15 : 1 + 0.14 * Math.sin((pt - 0.15) * 12) * Math.exp(-(pt - 0.15) * 4);
          ctx.drawImage(preview, 480 - 200 * sc, 370 - 200 * sc, 400 * sc, 400 * sc);
        }
      }

      function drawDecorate(ctx) {
        var k = Math.min(1, decT / 0.45), e = 1 - (1 - k) * (1 - k);
        var cx = 480 + (225 - 480) * e, cy = 370 + (330 - 370) * e, size = 400 + (330 - 400) * e;
        var b = popAnim > 0 ? 1 + 0.1 * Math.sin(popAnim * Math.PI) : 1;
        say(ctx, 'Stick on spooky bits!', 225, 112, 32, '#FF9A2E');
        E(ctx, cx, cy + size * 0.52, size * 0.38, 16); F(ctx, 'rgba(0,0,0,0.25)');
        ctx.drawImage(preview, cx - size / 2 * b, cy - size / 2 * b, size * b, size * b);
        say(ctx, d.name, 225, 548, 34, '#FFFFFF');
        ctx.font = 'bold 20px ' + FONT; ctx.textAlign = 'center'; ctx.fillStyle = '#E9D8FF';
        ctx.fillText('Tap a sticker, then Done!', 225, 590);
        var rows = ['Eyes', 'Mouth', 'Extras'];
        for (var r = 0; r < 3; r++) say(ctx, rows[r], 470, 157 + r * 128, 24, '#FFE9A8');
      }

      function drawTryOn(ctx) {
        say(ctx, booT < 0 ? 'Try it on! Then press BOO!' : 'Ha! You scared the ghosts!', 480, 104, 34, '#FF9A2E');
        var booing = booT >= 0 && booT < 1.1;
        for (var g = 0; g < ghosts.length; g++) {
          var gh = ghosts[g], kk = gh.k > 0.6 ? 1 : gh.k / 0.6, ease = kk * kk * (3 - 2 * kk);
          var gx = gh.bx + 170 * ease + Math.sin(t * 1.7 + gh.ph) * 8, gy = gh.by - 50 * ease + Math.sin(t * 2.3 + gh.ph) * 10;
          ghost(ctx, gx, gy, gh.s * (1 - 0.3 * ease), gh.k > 0.12, t + gh.ph, gh.side * 0.5 * ease);
        }
        E(ctx, 300, 602, 90, 14); F(ctx, 'rgba(0,0,0,0.2)');
        var pose = { move: booing ? 'boo' : 'idle', t: booing ? booT : t, facing: 1, mask: finalMask };
        Chars.draw(ctx, st.charId, 300, 600, 1.7, pose);
        if (booing) {
          var ha = Chars.headAnchor(st.charId, 300, 600, 1.7, pose), z = Math.min(1, booT * 6);
          ctx.save(); ctx.translate(ha.x + ha.r * 2.4, ha.y - ha.r * 0.6); ctx.rotate(-0.12); ctx.scale(z, z);
          say(ctx, 'BOO!', 0, 0, 72, '#FFD23F');
          ctx.restore();
        }
      }

      function drawParade(ctx) {
        var n = masks.length, gap = n > 2 ? 230 : 260;
        say(ctx, 'HAPPY HALLOWEEN ' + name + '!', 480, 118, 54, '#FF9A2E', 900);
        for (var g = 0; g < 3; g++) {
          var gh = ghosts[g];
          ghost(ctx, 620 + g * 120, 535 + (g % 2) * 30 + Math.sin(t * 4 + gh.ph) * 14, 0.75, false, t + gh.ph, Math.sin(t * 3 + gh.ph) * 0.2);
        }
        for (var i = 0; i < n; i++) {
          var tx = 560 + (i - (n - 1) / 2) * gap, start = -140 - i * 40, k = Math.min(1, Math.max(0, (phaseT - i * 0.3) / 0.9));
          var ex = 1 - Math.pow(1 - k, 3), x = start + (tx - start) * ex;
          var y = 262 + Math.sin(t * 5 + i * 1.7) * 10 * (k < 1 ? 1.6 : 1), rot = Math.sin(t * 5 + i * 1.7) * 0.08;
          ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
          LN(ctx, 0, 60, 0, 150, '#3A2210', 10); LN(ctx, 0, 60, 0, 150, '#8B5A2B', 6);
          ctx.drawImage(masks[i], -80, -80, 160, 160);
          ctx.restore();
        }
        var which = n ? Math.floor(phaseT / 1.2) % n : 0;
        Chars.draw(ctx, st.charId, 150, 625, 1.25, { move: 'cheer', t: t, facing: 1, mask: n ? masks[which] : null });
      }
    }
  });
})();
