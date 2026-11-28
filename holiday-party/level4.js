/* Holiday Party - level4.js: Birthday Bake-Off.
 * Part 1, the garden: run about (arrows / WASD / pad / drag) and pick up the ingredients:
 *   flour, eggs, sugar, butter, milk, chocolate, strawberries, sprinkles (?fast=1: the first 3).
 *   A bouncy ball, a waddling duck and a kitten wander about; bumping them only nudges you. No timer, nothing to lose.
 * Part 2, the kitchen and then the party table. Every step: a big button, Space / Enter, or tap the thing itself.
 *   drop in -> stir (12 times, fast 4) -> pour into the tin -> into the oven -> bake (~5 s, fast 1.5) -> take it out
 *   -> decorate (icing 1-3, toppings 4-6, Enter) -> number candles = the digits of the player's age
 *   -> light them (Enter / L) -> Happy Birthday (public-domain melody + a little bass of our own)
 *   -> blow them out by HOLDING the big button, B or Space (~1.5 s; letting go only lets the flames grow back)
 *   -> confetti + "HAPPY BIRTHDAY <NAME>!" -> the cake goes in state.results.cake (240 x 240 canvas) -> host.complete().
 * The name and age only live in Party.state (memory). The name is only ever drawn with fillText.
 * getState(): { phase, scene, collected, goal, stirs, stirGoal, candles, lit, litCount, out, blow, icing, toppings, items, player, saved }
 */
(function () {
  'use strict';

  var PI = Math.PI, TAU = PI * 2, sin = Math.sin, cos = Math.cos, abs = Math.abs, sqrt = Math.sqrt;
  var INK = '#2C221E';
  var FONT = '"Comic Sans MS", "Chalkboard SE", "Trebuchet MS", sans-serif';
  var GOAL = 8, FAST_GOAL = 3, STIRS = 12, FAST_STIRS = 4;
  var BAKE_T = 5, FAST_BAKE_T = 1.5, BLOW_T = 1.5;
  var WW = 1760, WH = 1180;                          // the garden in world px; the camera shows 960 x 640 of it
  var MINX = 70, MAXX = WW - 70, MINY = 245, MAXY = WH - 62;
  var START_X = 880, START_Y = 300;
  var SPEED = 330, PICK_R = 62, BUMP_R = 56;
  var SONG_BPM = 126, SONG_BEATS = 26;

  var TYPES = [
    { id: 'flour', name: 'Flour', blob: '#FFFFFF', spot: [470, 480] },
    { id: 'eggs', name: 'Eggs', blob: '#FFD23F', spot: [1320, 470] },
    { id: 'sugar', name: 'Sugar', blob: '#FFF8FB', spot: [880, 770] },
    { id: 'butter', name: 'Butter', blob: '#FFE680', spot: [220, 780] },
    { id: 'milk', name: 'Milk', blob: '#FFFFFF', spot: [1560, 760] },
    { id: 'chocolate', name: 'Chocolate', blob: '#6B3B22', spot: [600, 1060] },
    { id: 'strawberries', name: 'Strawberries', blob: '#E8394D', spot: [1220, 1050] },
    { id: 'sprinkles', name: 'Sprinkles', blob: '#8E44EC', spot: [1590, 1080] }
  ];
  var ICING = [
    { id: 'pink', name: 'Pink', cls: 'pink', c: '#FF8CC6', d: '#E8609F', hi: '#FFC9E3' },
    { id: 'chocolate', name: 'Chocolate', cls: 'l4-choc', c: '#6E3F24', d: '#4A2814', hi: '#A0704E' },
    { id: 'blue', name: 'Blue', cls: 'sky', c: '#8FD3FF', d: '#4EA8DE', hi: '#DDF2FF' }
  ];
  var TOPS = [{ id: 'sprinkles', name: 'Sprinkles' }, { id: 'strawberries', name: 'Strawberries' }, { id: 'stars', name: 'Stars' }];
  var CANDLE_COL = ['#FF5FA2', '#4EA8DE', '#FFB703', '#2EC4B6'];
  var SPR_COL = ['#FF5FA2', '#FFD23F', '#4EA8DE', '#2EC4B6', '#8E44EC', '#FF8A1F', '#FFFFFF'];
  var BALLOON_COL = ['#FF5FA2', '#FFD23F', '#4EA8DE', '#2EC4B6', '#8E44EC', '#FF8A1F'];
  var DRIPS = [0.04, 0.14, 0.25, 0.36, 0.47, 0.58, 0.69, 0.8, 0.9];
  var DRIPL = [14, 28, 18, 34, 22, 32, 16, 28, 20];
  var BERRY_A = [0.25, 1.05, 1.85, 2.6, 3.4, 4.2, 4.95, 5.7];
  // An original bouncy garden loop (C major, 16 beats).
  var GARDEN_TUNE = [['C5', 0.5], ['E5', 0.5], ['G5', 0.5], ['E5', 0.5], ['A5', 0.5], ['G5', 0.5], ['E5', 1],
    ['F5', 0.5], ['D5', 0.5], ['B4', 0.5], ['D5', 0.5], ['G5', 0.5], ['F5', 0.5], ['D5', 1],
    ['E5', 0.5], ['C5', 0.5], ['G4', 0.5], ['C5', 0.5], ['E5', 0.5], ['G5', 0.5], ['A5', 0.5], ['F5', 0.5],
    ['E5', 0.5], ['D5', 0.5], ['B4', 0.5], ['D5', 0.5], ['C5', 1], ['r', 1]];
  // Our own oom-pah-pah under the Happy Birthday melody: one entry per 3/4 bar (after the 1-beat pick-up).
  var SONG_BASS = [['C3', 'E4', 'G4'], ['G2', 'D4', 'F4'], ['G2', 'D4', 'F4'], ['C3', 'E4', 'G4'],
    ['C3', 'E4', 'G4'], ['F2', 'F4', 'A4'], ['C3', 'E4', 'G4'], ['C3', 'E4', 'G4']];
  var LYRIC_AT = [0, 6, 12, 19];

  // ---------- small helpers ----------
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function byY(a, b) { return a.y - b.y; }
  function ease(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }
  function easeOutBack(k) { k = clamp(k, 0, 1); var c = 1.70158, u = k - 1; return 1 + (c + 1) * u * u * u + c * u * u; }
  function lcg(seed) { var s = seed >>> 0; return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
  function hexRGB(h) { var n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function mixHex(a, b, k) {
    var x = hexRGB(a), y = hexRGB(b); k = clamp(k, 0, 1);
    return 'rgb(' + Math.round(x[0] + (y[0] - x[0]) * k) + ',' + Math.round(x[1] + (y[1] - x[1]) * k) + ',' + Math.round(x[2] + (y[2] - x[2]) * k) + ')';
  }
  function makeCanvas(w, h) { var cv = document.createElement('canvas'); cv.width = w; cv.height = h; return cv; }
  function rr(c, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath(); c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function ell(c, x, y, rx, ry) { c.beginPath(); c.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, TAU); }
  function fs(c, fill, lw) { c.fillStyle = fill; c.fill(); c.lineWidth = lw == null ? 3 : lw; c.strokeStyle = INK; c.stroke(); }
  function dot(c, x, y, r, col) { c.fillStyle = col; c.beginPath(); c.arc(x, y, Math.max(0.1, r), 0, TAU); c.fill(); }
  function starPath(c, x, y, r1, r2, n, rot) {
    c.beginPath();
    for (var i = 0; i < n * 2; i++) { var r = i % 2 ? r2 : r1, a = rot + i * PI / n - PI / 2; c.lineTo(x + cos(a) * r, y + sin(a) * r); }
    c.closePath();
  }
  function cuteFace(c, x, y, k) {
    k = k || 1;
    dot(c, x - 6 * k, y, 2.3 * k, INK); dot(c, x + 6 * k, y, 2.3 * k, INK);
    c.lineWidth = 2 * k; c.strokeStyle = INK; c.lineCap = 'round';
    c.beginPath(); c.arc(x, y + 2.5 * k, 4 * k, 0.15 * PI, 0.85 * PI); c.stroke();
    dot(c, x - 10 * k, y + 4 * k, 2.6 * k, 'rgba(255,110,150,0.55)'); dot(c, x + 10 * k, y + 4 * k, 2.6 * k, 'rgba(255,110,150,0.55)');
  }
  function outlined(c, text, x, y, size, fill, maxW) {
    c.font = 'bold ' + size + 'px ' + FONT;
    var w = c.measureText(text).width;
    if (maxW && w > maxW) { size = Math.max(14, Math.floor(size * maxW / w)); c.font = 'bold ' + size + 'px ' + FONT; }
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
    c.lineWidth = Math.max(4, size * 0.17); c.strokeStyle = INK; c.strokeText(text, x, y);
    c.fillStyle = fill; c.fillText(text, x, y);
  }

  // Precomputed topping positions, so the cake looks the same every frame.
  var SPR = [], STARS = [];
  (function () {
    var r = lcg(11);
    for (var i = 0; i < 44; i++) { var a = r() * TAU, d = sqrt(r()) * 0.88; SPR.push({ u: cos(a) * d, v: sin(a) * d, a: r() * PI, c: SPR_COL[i % SPR_COL.length] }); }
    for (var j = 0; j < 9; j++) { var a2 = r() * TAU, d2 = 0.35 + r() * 0.5; STARS.push({ u: cos(a2) * d2, v: sin(a2) * d2, r: r() * PI, s: 0.8 + r() * 0.5 }); }
  })();

  // ---------- ingredient icons (box -30..30, centred) ----------
  function egg(c, x, y, rx, ry, rot, fill) {
    c.save(); c.translate(x, y); c.rotate(rot);
    c.beginPath(); c.moveTo(0, -ry);
    c.bezierCurveTo(rx * 1.1, -ry, rx, ry * 0.9, 0, ry);
    c.bezierCurveTo(-rx, ry * 0.9, -rx * 1.1, -ry, 0, -ry);
    fs(c, fill, 2.5);
    c.fillStyle = 'rgba(255,255,255,0.9)'; ell(c, -rx * 0.35, -ry * 0.4, rx * 0.22, ry * 0.3); c.fill();
    c.restore();
  }
  function berry(c, x, y, k, rot) {
    c.save(); c.translate(x, y); c.rotate(rot || 0); c.scale(k, k);
    c.beginPath(); c.moveTo(0, -8);
    c.bezierCurveTo(12, -13, 12, 6, 0, 14);
    c.bezierCurveTo(-12, 6, -12, -13, 0, -8);
    fs(c, '#E8394D', 2);
    dot(c, -4, -1, 1.3, '#FFE066'); dot(c, 4, 0, 1.3, '#FFE066'); dot(c, 0, 6, 1.3, '#FFE066'); dot(c, -1, -5, 1.2, '#FFE066');
    starPath(c, 0, -9, 7, 2.5, 5, 0); fs(c, '#3FA34D', 1.5);
    c.restore();
  }
  var ICON_PAINT = {
    flour: function (c) {
      c.beginPath(); c.moveTo(-13, -16);
      c.quadraticCurveTo(-27, 4, -22, 25); c.quadraticCurveTo(0, 31, 22, 25); c.quadraticCurveTo(27, 4, 13, -16); c.closePath();
      fs(c, '#F4E6C8');
      c.beginPath(); c.moveTo(-13, -16); c.lineTo(-18, -28); c.lineTo(-6, -21); c.lineTo(0, -30); c.lineTo(6, -21); c.lineTo(18, -28); c.lineTo(13, -16); c.closePath();
      fs(c, '#EBD7AE', 2.5);
      c.beginPath(); c.moveTo(-14, -16); c.lineTo(14, -16); c.lineWidth = 4; c.strokeStyle = '#E63946'; c.lineCap = 'round'; c.stroke();
      rr(c, -16, 5, 32, 13, 4); fs(c, '#5DA9E9', 2);
      dot(c, -7, 11.5, 2.2, '#fff'); dot(c, 0, 11.5, 2.2, '#fff'); dot(c, 7, 11.5, 2.2, '#fff');
      cuteFace(c, 0, -5, 0.9);
      dot(c, -21, -24, 4, 'rgba(255,255,255,0.95)'); dot(c, 23, -20, 3, 'rgba(255,255,255,0.95)'); dot(c, 19, -27, 2, 'rgba(255,255,255,0.95)');
    },
    eggs: function (c) {
      ell(c, 0, 18, 27, 10); fs(c, '#B97A43', 2.5);
      egg(c, 9, -2, 12, 16, 0.25, '#FFF1D2');
      egg(c, -7, 2, 13, 17, -0.15, '#FFFBF0');
      cuteFace(c, -7, 4, 0.75);
      c.beginPath(); c.ellipse(0, 18, 27, 10, 0, 0.1, PI - 0.1); c.lineTo(-20, 28); c.quadraticCurveTo(0, 34, 20, 28); c.closePath();
      fs(c, '#C68B52', 2.5);
      c.strokeStyle = '#8E5A2E'; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(-18, 24); c.lineTo(-6, 28); c.moveTo(-2, 25); c.lineTo(10, 29); c.moveTo(8, 24); c.lineTo(19, 26); c.stroke();
    },
    sugar: function (c) {
      function cube(x, y, s) {
        rr(c, x - s / 2, y - s / 2, s, s, 4); fs(c, '#FFFFFF', 2.5);
        c.fillStyle = '#E2EAFF'; c.fillRect(x - s / 2 + 3, y + s / 2 - 7, s - 6, 4);
        dot(c, x - s / 4, y - s / 4, 1.6, '#D6E2FF'); dot(c, x + s / 5, y - s / 8, 1.4, '#D6E2FF');
      }
      cube(-11, 13, 22); cube(11, 13, 22); cube(0, -9, 22);
      cuteFace(c, 0, -9, 0.7);
      starPath(c, 19, -20, 7, 3, 4, 0); fs(c, '#FFD23F', 1.5);
      starPath(c, -20, -16, 4.5, 2, 4, 0.3); fs(c, '#FF8CC6', 1.2);
    },
    butter: function (c) {
      ell(c, 0, 16, 28, 10); fs(c, '#7CC6F2', 2.5);
      ell(c, 0, 14, 22, 6); c.fillStyle = '#A8DBF7'; c.fill();
      c.beginPath(); c.moveTo(-18, -6); c.lineTo(-10, -15); c.lineTo(26, -15); c.lineTo(18, -6); c.closePath(); fs(c, '#FFF09A', 2.5);
      c.beginPath(); c.moveTo(18, -6); c.lineTo(26, -15); c.lineTo(26, 5); c.lineTo(18, 14); c.closePath(); fs(c, '#F2C93B', 2.5);
      rr(c, -18, -6, 36, 20, 2); fs(c, '#FFE066', 2.5);
      cuteFace(c, 0, 2, 0.8);
      c.beginPath(); c.moveTo(-4, -12); c.quadraticCurveTo(4, -22, 10, -13); c.lineWidth = 4; c.strokeStyle = '#FFF6C2'; c.stroke();
    },
    milk: function (c) {
      c.beginPath(); c.moveTo(14, -10); c.lineTo(22, -16); c.lineTo(22, 20); c.lineTo(14, 27); c.closePath(); fs(c, '#D9E4EE', 2.5);
      c.beginPath(); c.moveTo(-14, -10); c.lineTo(0, -24); c.lineTo(14, -10); c.closePath(); fs(c, '#E8F4FF', 2.5);
      c.beginPath(); c.moveTo(0, -24); c.lineTo(8, -30); c.lineTo(22, -16); c.lineTo(14, -10); c.closePath(); fs(c, '#C7D6E4', 2.5);
      rr(c, -14, -10, 28, 37, 2); fs(c, '#FFFFFF', 2.5);
      c.fillStyle = '#4EA8DE'; c.fillRect(-12.5, 8, 25, 11);
      c.beginPath(); c.moveTo(0, 9); c.quadraticCurveTo(5, 15, 0, 17.5); c.quadraticCurveTo(-5, 15, 0, 9); c.fillStyle = '#fff'; c.fill();
      cuteFace(c, 0, -1, 0.7);
    },
    chocolate: function (c) {
      c.save(); c.rotate(-0.22);
      rr(c, -17, -27, 34, 46, 5); fs(c, '#7B4A2E');
      for (var i = 0; i < 2; i++) for (var j = 0; j < 2; j++) { rr(c, -13 + i * 14, -23 + j * 12, 12, 10, 2); c.fillStyle = '#9A6240'; c.fill(); }
      rr(c, -19, 1, 38, 26, 4); fs(c, '#E63946');
      c.fillStyle = '#FFC93C'; c.fillRect(-18, 9, 36, 6);
      cuteFace(c, 0, -14, 0.7);
      c.restore();
    },
    strawberries: function (c) {
      berry(c, 10, -3, 1.25, 0.3);
      berry(c, -8, 5, 1.55, -0.2);
      cuteFace(c, -8, 6, 0.6);
    },
    sprinkles: function (c) {
      rr(c, -16, -12, 32, 39, 9); fs(c, 'rgba(225,245,255,0.95)');
      var cols = SPR_COL;
      c.lineWidth = 3; c.lineCap = 'round';
      for (var i = 0; i < 16; i++) {
        var x = -10 + (i % 4) * 7 + ((i * 7) % 3), y = -4 + Math.floor(i / 4) * 7, a = i * 1.3;
        c.strokeStyle = cols[i % cols.length]; c.beginPath(); c.moveTo(x - cos(a) * 2.5, y - sin(a) * 2.5); c.lineTo(x + cos(a) * 2.5, y + sin(a) * 2.5); c.stroke();
      }
      rr(c, -18, -23, 36, 13, 4); fs(c, '#FF5FA2');
      dot(c, -8, -17, 1.8, INK); dot(c, 0, -17, 1.8, INK); dot(c, 8, -17, 1.8, INK);
      c.strokeStyle = '#FFD23F'; c.beginPath(); c.moveTo(-14, -31); c.lineTo(-10, -28); c.stroke();
      c.strokeStyle = '#4EA8DE'; c.beginPath(); c.moveTo(4, -33); c.lineTo(8, -30); c.stroke();
      c.strokeStyle = '#2EC4B6'; c.beginPath(); c.moveTo(16, -28); c.lineTo(20, -31); c.stroke();
    }
  };
  var ICONS = null;
  function buildIcons() {
    var out = {};
    for (var i = 0; i < TYPES.length; i++) {
      var cv = makeCanvas(128, 128), c = cv.getContext('2d');
      c.scale(2, 2); c.translate(32, 32); c.lineJoin = 'round';
      ICON_PAINT[TYPES[i].id](c);
      out[TYPES[i].id] = cv;
    }
    return out;
  }

  // ---------- number candles: digits as thick striped strokes in a 54 x 92 box ----------
  var DIG = {
    '0': function (c) { c.beginPath(); c.ellipse(27, 46, 17, 36, 0, 0, TAU); },
    '1': function (c) { c.beginPath(); c.moveTo(13, 24); c.lineTo(30, 9); c.lineTo(30, 83); },
    '2': function (c) { c.beginPath(); c.arc(27, 28, 18, PI, PI * 2.25); c.lineTo(9, 83); c.lineTo(46, 83); },
    '3': function (c) { c.beginPath(); c.arc(26, 27, 17, PI * 1.1, PI * 2.5); c.arc(26, 63, 19, PI * 1.5, PI * 2.9); },
    '4': function (c) { c.beginPath(); c.moveTo(38, 83); c.lineTo(38, 9); c.lineTo(8, 60); c.lineTo(48, 60); },
    '5': function (c) { c.beginPath(); c.moveTo(44, 9); c.lineTo(14, 9); c.lineTo(11, 44); c.arc(26, 60, 21, PI * 1.25, PI * 2.85); },
    '6': function (c) { c.beginPath(); c.moveTo(40, 10); c.quadraticCurveTo(10, 24, 8, 60); c.moveTo(46, 62); c.arc(27, 62, 19, 0, TAU); },
    '7': function (c) { c.beginPath(); c.moveTo(8, 9); c.lineTo(46, 9); c.lineTo(22, 83); },
    '8': function (c) { c.beginPath(); c.moveTo(42, 26); c.arc(27, 26, 15, 0, TAU); c.moveTo(46, 63); c.arc(27, 63, 19, 0, TAU); },
    '9': function (c) { c.beginPath(); c.moveTo(46, 30); c.arc(27, 30, 19, 0, TAU); c.moveTo(46, 32); c.quadraticCurveTo(44, 68, 16, 83); }
  };
  var WICK = { '0': [27, 10], '1': [30, 9], '2': [27, 10], '3': [26, 10], '4': [38, 9], '5': [29, 9], '6': [40, 10], '7': [27, 9], '8': [27, 11], '9': [27, 11] };
  function drawDigit(c, d, col) {
    var p = DIG[d] || DIG['0'];
    c.lineJoin = 'round'; c.lineCap = 'round';
    p(c); c.lineWidth = 24; c.strokeStyle = INK; c.stroke();
    p(c); c.lineWidth = 17; c.strokeStyle = col; c.stroke();
    c.lineCap = 'butt'; c.setLineDash([6, 9]); p(c); c.lineWidth = 17; c.strokeStyle = 'rgba(255,255,255,0.8)'; c.stroke();
    c.setLineDash([]); c.lineCap = 'round';
  }
  function flameAt(c, x, y, k, lean, t) {
    k = Math.max(0.05, k);
    var fl = 1 + 0.12 * sin(t * 19) + 0.06 * sin(t * 31), h = 30 * k * fl, w = 9 * k, tipX = x + lean * h * 0.9 + sin(t * 13) * 1.5 * k;
    c.globalAlpha = 0.3; dot(c, x, y - h * 0.45, 26 * k, '#FFE066'); c.globalAlpha = 1;
    c.beginPath(); c.moveTo(x - w, y - w * 0.4);
    c.quadraticCurveTo(x - w, y - h * 0.55, tipX, y - h);
    c.quadraticCurveTo(x + w, y - h * 0.55, x + w, y - w * 0.4);
    c.arc(x, y - w * 0.4, w, 0, PI);
    c.fillStyle = '#FF8A1F'; c.fill(); c.lineWidth = 2; c.strokeStyle = '#C2410C'; c.stroke();
    var w2 = w * 0.55, h2 = h * 0.6;
    c.beginPath(); c.moveTo(x - w2, y - w2 * 0.4);
    c.quadraticCurveTo(x - w2, y - h2 * 0.6, lerp(x, tipX, 0.6), y - h2);
    c.quadraticCurveTo(x + w2, y - h2 * 0.6, x + w2, y - w2 * 0.4);
    c.arc(x, y - w2 * 0.4, w2, 0, PI);
    c.fillStyle = '#FFE066'; c.fill();
    dot(c, x, y - w * 0.5, w * 0.35, '#FFFFFF');
  }

  // ---------- the cake ----------
  function drawStand(c, x, y, s) {
    ell(c, x, y + 50 * s, 64 * s, 12 * s); fs(c, '#9ED6F0', 2.5 * s + 0.5);
    c.beginPath(); c.moveTo(x - 30 * s, y + 8 * s); c.quadraticCurveTo(x - 12 * s, y + 26 * s, x - 22 * s, y + 48 * s); c.lineTo(x + 22 * s, y + 48 * s);
    c.quadraticCurveTo(x + 12 * s, y + 26 * s, x + 30 * s, y + 8 * s); c.closePath();
    fs(c, '#BDE7F7', 2.5 * s + 0.5);
    ell(c, x, y + 5 * s, 166 * s, 26 * s); fs(c, '#9ED6F0', 2.5 * s + 0.5);
    ell(c, x, y, 166 * s, 26 * s); fs(c, '#EEF9FF', 2.5 * s + 0.5);
    c.globalAlpha = 0.6; ell(c, x - 90 * s, y - 6 * s, 40 * s, 7 * s); c.fillStyle = '#fff'; c.fill(); c.globalAlpha = 1;
  }
  function bodyPath(c, x, ty, by, rx, ry) {
    c.beginPath(); c.moveTo(x - rx, ty); c.lineTo(x - rx, by);
    c.ellipse(x, by, rx, ry, 0, PI, 0, true);
    c.lineTo(x + rx, ty); c.closePath();
  }
  // o: { sponge, spongeTop, icing, icingK, tops[3], digits, candleK, lit, flameK, lean, t, out, stand, wicks[] }
  function drawCake(c, x, y, s, o) {
    var rx = 128 * s, ry = 30 * s, h = 120 * s, lw = 3.5 * s + 0.5, i;
    if (o.stand) drawStand(c, x, y, s);
    var by = y - 6 * s, ty = by - h;
    bodyPath(c, x, ty, by, rx, ry); c.fillStyle = o.sponge; c.fill();
    c.save(); bodyPath(c, x, ty, by, rx, ry); c.clip();
    var my = ty + h * 0.55;
    c.beginPath(); c.ellipse(x, my, rx, ry, 0, 0, PI); c.lineWidth = 13 * s; c.strokeStyle = '#FFF4E0'; c.stroke();
    c.beginPath(); c.ellipse(x, my + 7 * s, rx, ry, 0, 0, PI); c.lineWidth = 4 * s; c.strokeStyle = '#E8394D'; c.stroke();
    c.fillStyle = 'rgba(0,0,0,0.08)'; c.fillRect(x + rx * 0.62, ty, rx * 0.4, h + ry + 2);
    c.restore();
    bodyPath(c, x, ty, by, rx, ry); c.lineWidth = lw; c.strokeStyle = INK; c.stroke();

    var ic = o.icing;
    if (ic) {
      var k = o.icingK == null ? 1 : clamp(o.icingK, 0, 1);
      c.fillStyle = ic.c;
      for (i = 0; i < DRIPS.length; i++) {
        var th = DRIPS[i] * PI, px = x + cos(th) * rx * 0.97, py = ty + sin(th) * ry, L = (6 + DRIPL[i] * k) * s, dw = 8.5 * s;
        c.beginPath(); c.moveTo(px - dw, py); c.lineTo(px - dw, py + L); c.arc(px, py + L, dw, PI, 0, true); c.lineTo(px + dw, py); c.closePath();
        c.fillStyle = ic.c; c.fill();
        c.beginPath(); c.arc(px, py + L, dw, 0.15, PI - 0.15); c.lineWidth = 2 * s; c.strokeStyle = ic.d; c.stroke();
      }
      ell(c, x, ty + 8 * s, rx * 0.995, ry); c.fillStyle = ic.c; c.fill();
      c.beginPath(); c.ellipse(x, ty + 8 * s, rx * 0.995, ry, 0, 0.05, PI - 0.05); c.lineWidth = 2 * s; c.strokeStyle = ic.d; c.stroke();
      ell(c, x, ty, rx, ry); fs(c, ic.c, lw);
      c.globalAlpha = 0.65; c.beginPath(); c.ellipse(x - rx * 0.3, ty - ry * 0.25, rx * 0.38, ry * 0.32, -0.08, 0, TAU); c.fillStyle = ic.hi; c.fill(); c.globalAlpha = 1;
    } else {
      ell(c, x, ty, rx, ry); fs(c, o.spongeTop || o.sponge, lw);
    }

    var T = o.tops;
    if (T && T[0]) {
      c.lineCap = 'round'; c.lineWidth = 3.4 * s;
      for (i = 0; i < SPR.length; i++) {
        var sp = SPR[i], sx = x + sp.u * rx * 0.9, sy = ty + sp.v * ry * 0.82, dx = cos(sp.a) * 4.2 * s, dy = sin(sp.a) * 2.2 * s;
        c.strokeStyle = sp.c; c.beginPath(); c.moveTo(sx - dx, sy - dy); c.lineTo(sx + dx, sy + dy); c.stroke();
      }
      for (i = 0; i < 16; i++) {
        var a = (i + 0.5) / 16 * PI, qx = x + cos(a) * rx * 0.92, qy = ty + sin(a) * ry + (34 + (i % 3) * 22) * s;
        c.strokeStyle = SPR_COL[(i * 3) % SPR_COL.length]; c.beginPath(); c.moveTo(qx - 3 * s, qy - 2 * s); c.lineTo(qx + 3 * s, qy + 2 * s); c.stroke();
      }
    }
    if (T && T[2]) {
      for (i = 0; i < STARS.length; i++) {
        var st = STARS[i];
        starPath(c, x + st.u * rx * 0.9, ty + st.v * ry * 0.82, 8 * s * st.s, 3.4 * s * st.s, 5, st.r); fs(c, '#FFD23F', 1.4 * s);
      }
      for (i = 0; i < 5; i++) {
        var a3 = (i + 0.5) / 5 * PI;
        starPath(c, x + cos(a3) * rx * 0.8, ty + sin(a3) * ry + 62 * s, 7 * s, 3 * s, 5, i); fs(c, '#FFD23F', 1.4 * s);
      }
    }
    if (T && T[1]) for (i = 0; i < BERRY_A.length; i++) if (sin(BERRY_A[i]) < 0) berry(c, x + cos(BERRY_A[i]) * rx * 0.8, ty + sin(BERRY_A[i]) * ry * 0.7 - 4 * s, 1.15 * s, cos(BERRY_A[i]) * 0.3);

    var D = o.digits, wk = o.wicks;
    if (wk) wk.length = 0;
    if (D && D.length) {
      var n = D.length, gw = 54 * s, gap = 10 * s, tw = n * gw + (n - 1) * gap;
      var drop = o.candleK == null || o.candleK >= 1 ? 0 : (1 - easeOutBack(o.candleK)) * 240 * s;
      for (var d = 0; d < n; d++) {
        var gx = x - tw / 2 + d * (gw + gap), gy = ty + 4 * s - 88 * s - drop, wp = WICK[D[d]] || WICK['0'];
        c.save(); c.translate(gx, gy); c.scale(s, s);
        drawDigit(c, D[d], CANDLE_COL[d % CANDLE_COL.length]);
        c.beginPath(); c.moveTo(wp[0], wp[1] - 9); c.lineTo(wp[0], wp[1] - 21); c.lineWidth = 3.5; c.strokeStyle = INK; c.lineCap = 'round'; c.stroke();
        c.restore();
        var wx = gx + wp[0] * s, wy = gy + (wp[1] - 21) * s;
        if (wk) wk.push(wx, wy);
        if (d < (o.lit | 0) && !o.out) flameAt(c, wx, wy, s * (o.flameK == null ? 1 : o.flameK), o.lean || 0, (o.t || 0) + d * 1.7);
      }
    }
    if (T && T[1]) for (i = 0; i < BERRY_A.length; i++) if (sin(BERRY_A[i]) >= 0) berry(c, x + cos(BERRY_A[i]) * rx * 0.8, ty + sin(BERRY_A[i]) * ry * 0.7 - 4 * s, 1.15 * s, cos(BERRY_A[i]) * 0.3);
  }

  // ---------- static scenery painters ----------
  function flower(c, x, y, r, petal, mid) {
    c.fillStyle = petal;
    for (var i = 0; i < 5; i++) { var a = i * TAU / 5; c.beginPath(); c.arc(x + cos(a) * r, y + sin(a) * r, r * 0.75, 0, TAU); c.fill(); }
    dot(c, x, y, r * 0.6, mid);
  }
  function stone(c, x, y, r) { ell(c, x, y, 30 + r() * 8, 16 + r() * 4); fs(c, '#E9DFCF', 2.5); ell(c, x - 6, y - 4, 12, 5); c.fillStyle = '#F7F1E6'; c.fill(); }
  function bed(c, x, y, rx, ry, r) {
    ell(c, x, y, rx, ry); fs(c, '#9C6B43', 3);
    var cols = ['#FF5FA2', '#FFD23F', '#8E44EC', '#FF8A1F', '#FFFFFF', '#4EA8DE'];
    for (var i = 0; i < 16; i++) {
      var a = r() * TAU, d = sqrt(r()) * 0.8, fx = x + cos(a) * rx * d, fy = y + sin(a) * ry * d;
      c.fillStyle = '#3FA34D'; ell(c, fx - 6, fy + 5, 7, 4); c.fill(); ell(c, fx + 6, fy + 5, 7, 4); c.fill();
      flower(c, fx, fy, 6, cols[i % cols.length], '#FFE066');
    }
  }
  function balloon(c, x, y, r, col, sx, sy) {
    c.beginPath(); c.moveTo(x, y + r); c.quadraticCurveTo(x + 10, y + r + (sy - y - r) * 0.5, sx, sy); c.lineWidth = 2; c.strokeStyle = '#6B5B53'; c.stroke();
    ell(c, x, y, r * 0.86, r); fs(c, col, 3);
    c.beginPath(); c.moveTo(x - 5, y + r + 6); c.lineTo(x, y + r - 2); c.lineTo(x + 5, y + r + 6); c.closePath(); fs(c, col, 2);
    c.globalAlpha = 0.55; ell(c, x - r * 0.3, y - r * 0.35, r * 0.18, r * 0.28); c.fillStyle = '#fff'; c.fill(); c.globalAlpha = 1;
  }
  function bunting(c, x0, x1, y0, sag, letters) {
    var n = letters.length;
    c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo((x0 + x1) / 2, y0 + sag * 2, x1, y0); c.lineWidth = 3; c.strokeStyle = '#6B5B53'; c.stroke();
    for (var i = 0; i < n; i++) {
      var u = (i + 0.5) / n, px = lerp(x0, x1, u), py = y0 + sin(u * PI) * sag;
      if (letters[i] === ' ') continue;
      c.beginPath(); c.moveTo(px - 25, py); c.lineTo(px + 25, py); c.lineTo(px, py + 58); c.closePath();
      fs(c, BALLOON_COL[i % BALLOON_COL.length], 2.5);
      c.font = 'bold 26px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = 4; c.strokeStyle = INK; c.lineJoin = 'round'; c.strokeText(letters[i], px, py + 19);
      c.fillStyle = '#fff'; c.fillText(letters[i], px, py + 19);
    }
  }
  function present(c, x, y, w, h, col, rib) {
    rr(c, x, y, w, h, 6); fs(c, col, 3);
    c.fillStyle = rib; c.fillRect(x + w / 2 - 7, y + 2, 14, h - 4);
    c.beginPath(); c.ellipse(x + w / 2 - 13, y - 6, 13, 8, -0.4, 0, TAU); fs(c, rib, 2.5);
    c.beginPath(); c.ellipse(x + w / 2 + 13, y - 6, 13, 8, 0.4, 0, TAU); fs(c, rib, 2.5);
    rr(c, x, y, w, h, 6); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
  }

  function paintGarden(c) {
    var r = lcg(20261128), i, x, y;
    for (y = 0; y < WH; y += 90) { c.fillStyle = (y / 90) % 2 ? '#8BD970' : '#7FCE66'; c.fillRect(0, y, WW, 90); }
    c.strokeStyle = '#5DAE4B'; c.lineWidth = 3; c.lineCap = 'round';
    for (i = 0; i < 280; i++) {
      x = r() * WW; y = 200 + r() * (WH - 200);
      c.beginPath(); c.moveTo(x - 5, y - 7); c.lineTo(x, y); c.lineTo(x + 5, y - 8); c.moveTo(x, y); c.lineTo(x + 1, y - 11); c.stroke();
    }
    for (i = 0; i < 80; i++) { x = r() * WW; y = 220 + r() * (WH - 220); flower(c, x, y, 4.5, '#FFFFFF', '#FFD23F'); }
    // stepping-stone paths: one down the middle, one across
    for (y = 310; y < WH - 40; y += 56) stone(c, 880 + sin(y / 170) * 150, y, r);
    for (x = 110; x < WW - 80; x += 62) {
      y = 640 + sin(x / 190) * 40;
      if (abs(x - (880 + sin(y / 170) * 150)) > 55) stone(c, x, y, r);
    }
    bed(c, 190, 420, 120, 58, r); bed(c, 1600, 560, 110, 60, r); bed(c, 320, 1110, 120, 42, r); bed(c, 940, 1120, 110, 38, r);
    // vegetable patch (carrot rows)
    rr(c, 300, 545, 330, 120, 14); fs(c, '#A0703F', 3);
    for (i = 0; i < 3; i++) for (var j = 0; j < 8; j++) {
      x = 326 + j * 40; y = 575 + i * 36;
      dot(c, x, y + 4, 5, '#FF8A1F');
      c.fillStyle = '#3FA34D'; ell(c, x - 5, y - 4, 4, 9); c.fill(); ell(c, x + 5, y - 4, 4, 9); c.fill(); ell(c, x, y - 7, 4, 10); c.fill();
    }
    // strawberry patch
    rr(c, 1075, 985, 300, 115, 14); fs(c, '#A0703F', 3);
    for (i = 0; i < 12; i++) {
      x = 1105 + (i % 6) * 48; y = 1015 + Math.floor(i / 6) * 52;
      c.fillStyle = '#3FA34D'; ell(c, x - 9, y, 11, 7); c.fill(); ell(c, x + 9, y, 11, 7); c.fill(); ell(c, x, y - 8, 10, 7); c.fill();
      berry(c, x + 10, y + 10, 0.7, 0.3);
    }
    // picnic blanket with a jug of squash
    c.save(); c.translate(1160, 770); c.rotate(-0.12);
    rr(c, -110, -72, 220, 144, 8); c.fillStyle = '#FFFFFF'; c.fill();
    c.fillStyle = '#FF6B6B';
    for (i = 0; i < 6; i++) for (j = 0; j < 4; j++) if ((i + j) % 2 === 0) c.fillRect(-110 + i * 36.6, -72 + j * 36, 36.6, 36);
    rr(c, -110, -72, 220, 144, 8); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
    ell(c, -40, -10, 26, 14); fs(c, '#FFFFFF', 2.5); dot(c, -48, -12, 6, '#FFD23F'); dot(c, -34, -8, 6, '#E8394D');
    rr(c, 30, -36, 30, 44, 8); fs(c, 'rgba(255,170,60,0.9)', 2.5);
    c.restore();
    // sandpit with a bucket and spade
    rr(c, 440, 790, 170, 100, 12); fs(c, '#C68B52', 3);
    rr(c, 452, 802, 146, 76, 8); c.fillStyle = '#F6DFA0'; c.fill();
    c.beginPath(); c.moveTo(560, 820); c.lineTo(588, 820); c.lineTo(582, 852); c.lineTo(566, 852); c.closePath(); fs(c, '#FF5F5F', 2.5);
    c.beginPath(); c.moveTo(480, 860); c.lineTo(520, 828); c.lineWidth = 5; c.strokeStyle = '#4EA8DE'; c.stroke();
    // the house wall along the top
    c.fillStyle = '#F6B98E'; c.fillRect(0, 0, WW, 205);
    c.strokeStyle = 'rgba(150,80,50,0.28)'; c.lineWidth = 2;
    for (y = 26; y < 205; y += 24) {
      c.beginPath(); c.moveTo(0, y); c.lineTo(WW, y); c.stroke();
      var off = ((y - 26) / 24) % 2 ? 26 : 0;
      c.beginPath();
      for (x = off; x < WW; x += 52) { c.moveTo(x, y); c.lineTo(x, y + 24); }
      c.stroke();
    }
    c.fillStyle = '#9B4A3A'; c.fillRect(0, 0, WW, 24);
    c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(0, 24, WW, 6);
    for (i = 0; i < 2; i++) {
      x = i ? 1040 : 520;
      rr(c, x, 50, 200, 110, 8); fs(c, '#FFFFFF', 3);
      rr(c, x + 10, 60, 180, 90, 4); c.fillStyle = '#BFE8FF'; c.fill();
      c.fillStyle = '#FFFFFF'; c.fillRect(x + 96, 60, 8, 90); c.fillRect(x + 10, 101, 180, 8);
      c.globalAlpha = 0.5; c.beginPath(); c.moveTo(x + 20, 140); c.lineTo(x + 60, 66); c.lineTo(x + 76, 66); c.lineTo(x + 36, 140); c.closePath(); c.fillStyle = '#fff'; c.fill(); c.globalAlpha = 1;
      rr(c, x - 6, 158, 212, 24, 6); fs(c, '#8E5A2E', 3);
      for (j = 0; j < 7; j++) flower(c, x + 14 + j * 29, 156, 6, BALLOON_COL[(j + i) % BALLOON_COL.length], '#FFE066');
    }
    rr(c, 832, 46, 96, 160, 10); fs(c, '#E2556B', 3);
    ell(c, 880, 86, 22, 22); fs(c, '#BFE8FF', 3);
    dot(c, 912, 130, 6, '#FFD23F');
    rr(c, 836, 18, 88, 26, 8); fs(c, '#FFF3A6', 2.5);
    c.font = 'bold 17px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = INK; c.fillText('Kitchen', 880, 32);
    bunting(c, 40, 500, 34, 22, 'HAPPY    ');
    bunting(c, 1260, 1720, 34, 22, 'BIRTHDAY');
    // patio
    c.fillStyle = '#E3DDD3'; c.fillRect(600, 205, 560, 95);
    c.strokeStyle = 'rgba(120,100,80,0.35)'; c.lineWidth = 2;
    c.beginPath();
    for (x = 600; x <= 1160; x += 70) { c.moveTo(x, 205); c.lineTo(x, 300); }
    for (y = 205; y <= 300; y += 47) { c.moveTo(600, y); c.lineTo(1160, y); }
    c.stroke();
    c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(0, 205, WW, 6);
    // balloons tied by the door
    for (i = 0; i < 3; i++) balloon(c, 760 + i * 22 - 22, 86 - (i % 2) * 26, 26, BALLOON_COL[i], 770, 236);
    for (i = 0; i < 3; i++) balloon(c, 1000 + i * 22 - 22, 86 - ((i + 1) % 2) * 26, 26, BALLOON_COL[i + 3], 990, 236);
    // fence: posts down the sides, pickets along the bottom
    c.fillStyle = '#C68B52';
    c.fillRect(18, 205, 14, WH - 205); c.fillRect(WW - 32, 205, 14, WH - 205);
    for (y = 230; y < WH; y += 70) { rr(c, 10, y, 30, 22, 6); fs(c, '#E0A86A', 2.5); rr(c, WW - 40, y, 30, 22, 6); fs(c, '#E0A86A', 2.5); }
    c.fillStyle = '#E8DCC8'; c.fillRect(0, WH - 34, WW, 8);
    for (x = 0; x < WW; x += 34) {
      c.beginPath(); c.moveTo(x + 4, WH); c.lineTo(x + 4, WH - 44); c.lineTo(x + 16, WH - 56); c.lineTo(x + 28, WH - 44); c.lineTo(x + 28, WH); c.closePath();
      fs(c, '#FFF8EE', 2.5);
    }
    // bushes in the bottom corners
    var bush = function (bx, by, br) {
      c.fillStyle = 'rgba(0,0,0,0.15)'; ell(c, bx + 8, by + 10, br, br * 0.7); c.fill();
      for (var q = 0; q < 5; q++) { var a = q * TAU / 5; ell(c, bx + cos(a) * br * 0.45, by + sin(a) * br * 0.35, br * 0.55, br * 0.5); fs(c, '#3E9B4F', 3); }
      ell(c, bx, by - br * 0.1, br * 0.55, br * 0.48); fs(c, '#4FB35E', 3);
      dot(c, bx - br * 0.3, by - br * 0.2, 6, '#FF5F5F'); dot(c, bx + br * 0.25, by + br * 0.1, 6, '#FF5F5F');
    };
    bush(50, WH - 40, 70); bush(WW - 50, WH - 40, 70);
  }

  function paintKitchenBack(c) {
    var i, j, x, y, W = 960, H = 640;
    c.fillStyle = '#FFF1C9'; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,183,3,0.13)';
    for (y = 20; y < 340; y += 44) for (x = (y / 44) % 2 ? 22 : 0; x < W; x += 44) { c.beginPath(); c.arc(x, y, 5, 0, TAU); c.fill(); }
    // window onto the garden
    rr(c, 60, 176, 230, 150, 10); fs(c, '#FFFFFF', 4);
    c.save(); rr(c, 72, 188, 206, 126, 6); c.clip();
    var g = c.createLinearGradient(0, 188, 0, 314); g.addColorStop(0, '#8ED8FF'); g.addColorStop(1, '#D9F4FF');
    c.fillStyle = g; c.fillRect(72, 188, 206, 126);
    dot(c, 110, 214, 16, '#FFE066');
    ell(c, 140, 330, 130, 50); c.fillStyle = '#7FCE66'; c.fill();
    ell(c, 250, 335, 110, 55); c.fillStyle = '#8BD970'; c.fill();
    c.restore();
    c.fillStyle = '#FFFFFF'; c.fillRect(172, 188, 6, 126); c.fillRect(72, 248, 206, 6);
    for (i = 0; i < 2; i++) {
      var sx = i ? 290 : 60, dir = i ? -1 : 1;
      c.beginPath(); c.moveTo(sx - dir * 10, 170); c.lineTo(sx + dir * 50, 170);
      c.quadraticCurveTo(sx + dir * 20, 250, sx + dir * 30, 336); c.lineTo(sx - dir * 10, 336); c.closePath();
      fs(c, '#FF8CC6', 3);
    }
    rr(c, 44, 158, 262, 22, 8); fs(c, '#FF5FA2', 3);
    for (i = 0; i < 9; i++) { c.beginPath(); c.arc(58 + i * 29, 180, 14, 0, PI); fs(c, '#FF8CC6', 2.5); }
    rr(c, 48, 324, 254, 14, 5); fs(c, '#FFFFFF', 3);
    c.beginPath(); c.moveTo(238, 296); c.lineTo(266, 296); c.lineTo(262, 324); c.lineTo(242, 324); c.closePath(); fs(c, '#E07A5F', 2.5);
    c.fillStyle = '#3FA34D'; ell(c, 244, 284, 8, 14); c.fill(); ell(c, 258, 282, 8, 15); c.fill(); ell(c, 252, 276, 7, 14); c.fill();
    // shelf with jars
    rr(c, 336, 268, 300, 14, 4); fs(c, '#C68B52', 3);
    var jar = [['#FFD23F', '#E63946'], ['#E8394D', '#4EA8DE'], ['#8A5233', '#2EC4B6'], ['#FF8CC6', '#8E44EC']];
    for (i = 0; i < 4; i++) {
      x = 372 + i * 76;
      rr(c, x - 24, 214, 48, 54, 9); fs(c, 'rgba(233,247,255,0.95)', 3);
      rr(c, x - 19, 236, 38, 28, 6); c.fillStyle = jar[i][0]; c.fill();
      for (j = 0; j < 5; j++) dot(c, x - 13 + j * 6.5, 238 + (j % 2) * 4, 3, 'rgba(255,255,255,0.55)');
      rr(c, x - 26, 204, 52, 14, 4); fs(c, jar[i][1], 2.5);
    }
    // tiles behind the counter
    for (y = 346; y < 440; y += 46) for (x = 0; x < 656; x += 46) {
      c.fillStyle = ((x + y) / 46) % 2 ? '#FFFFFF' : '#DFF5EE';
      c.fillRect(x, y, 46, 46);
    }
    c.strokeStyle = '#BFE3D8'; c.lineWidth = 2; c.beginPath();
    for (y = 346; y < 440; y += 46) { c.moveTo(0, y); c.lineTo(656, y); }
    for (x = 0; x < 656; x += 46) { c.moveTo(x, 346); c.lineTo(x, 440); }
    c.stroke();
    bunting(c, 16, 944, 92, 24, 'HAPPY BIRTHDAY');
  }
  function paintKitchenFront(c) {
    var i;
    rr(c, -10, 432, 668, 28, 8); fs(c, '#F2EBDD', 3);
    c.fillStyle = '#D8CDB9'; c.fillRect(0, 452, 652, 18);
    c.fillStyle = '#E6A86A'; c.fillRect(0, 470, 652, 170);
    c.lineWidth = 3; c.strokeStyle = INK; c.strokeRect(-2, 470, 654, 172);
    for (i = 0; i < 3; i++) {
      rr(c, 14 + i * 212, 486, 196, 150, 12); fs(c, '#F2BC85', 3);
      rr(c, 30 + i * 212, 502, 164, 118, 8); c.lineWidth = 2; c.strokeStyle = 'rgba(120,70,30,0.35)'; c.stroke();
      dot(c, 112 + i * 212, 498, 7, '#FFFFFF'); c.lineWidth = 2; c.strokeStyle = INK; c.stroke();
    }
    // oven body, control panel and drawer
    rr(c, 650, 196, 272, 460, 18); fs(c, '#F7F9FB', 4);
    rr(c, 662, 206, 248, 58, 12); fs(c, '#DCE3EA', 3);
    for (i = 0; i < 2; i++) {
      dot(c, 744 + i * 64, 235, 15, '#FFFFFF'); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
      c.beginPath(); c.moveTo(744 + i * 64, 235); c.lineTo(744 + i * 64 + 8, 224); c.stroke();
    }
    rr(c, 670, 540, 230, 90, 12); fs(c, '#EEF1F4', 3);
    rr(c, 720, 556, 130, 12, 6); fs(c, '#A9B2BC', 2);
  }
  function paintTable(c) {
    var i, x, W = 960;
    c.fillStyle = '#FFE6F2'; c.fillRect(0, 0, W, 640);
    c.fillStyle = '#FFD6EA'; for (x = 0; x < W; x += 64) c.fillRect(x, 0, 32, 520);
    // streamers
    for (i = 0; i < 2; i++) {
      c.beginPath(); c.moveTo(0, 210 + i * 30);
      for (x = 0; x <= W; x += 40) c.lineTo(x, 210 + i * 30 + sin(x / 60 + i * 2) * 14 + sin(x / W * PI) * 40);
      c.lineWidth = 8; c.strokeStyle = i ? '#7CC6F2' : '#FFD23F'; c.stroke();
    }
    bunting(c, 16, 944, 90, 24, 'HAPPY BIRTHDAY');
    for (i = 0; i < 3; i++) balloon(c, 80 + i * 40, 250 - (i % 2) * 40, 32, BALLOON_COL[i], 120, 420);
    for (i = 0; i < 3; i++) balloon(c, 800 + i * 40, 250 - ((i + 1) % 2) * 40, 32, BALLOON_COL[i + 3], 840, 420);
    // the party table
    present(c, 70, 470, 100, 64, '#4EA8DE', '#FFD23F');
    present(c, 790, 452, 110, 82, '#FFD23F', '#FF5FA2');
    present(c, 900, 484, 56, 50, '#8E44EC', '#FFFFFF');
    rr(c, -10, 512, 980, 30, 8); fs(c, '#FFB3D6', 3);
    c.fillStyle = '#FF8CC6'; c.fillRect(0, 542, W, 98);
    c.fillStyle = 'rgba(255,255,255,0.7)';
    for (i = 0; i < 34; i++) { c.beginPath(); c.arc((i % 17) * 60 + (i >= 17 ? 30 : 0) + 10, 572 + (i >= 17 ? 40 : 0), 9, 0, TAU); c.fill(); }
    for (x = 0; x < W + 40; x += 40) { c.beginPath(); c.arc(x, 541, 20, 0, PI); fs(c, '#FFB3D6', 2.5); }
  }

  // ---------- garden wanderers ----------
  function drawBall(c, w) {
    c.fillStyle = 'rgba(0,0,0,0.18)'; ell(c, w.x, w.y, 24 - w.hop * 0.18, 8 - w.hop * 0.06); c.fill();
    var cx = w.x, cy = w.y - 26 - w.hop, r = 25, rot = w.t * 3 * (w.vx >= 0 ? 1 : -1);
    var cols = ['#FF5F5F', '#FFFFFF', '#4EA8DE', '#FFFFFF', '#FFD23F', '#FFFFFF'];
    for (var i = 0; i < 6; i++) {
      c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, r, rot + i * TAU / 6, rot + (i + 1) * TAU / 6); c.closePath();
      c.fillStyle = cols[i]; c.fill();
    }
    c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
    dot(c, cx, cy, 5, '#FFFFFF'); c.lineWidth = 2; c.stroke();
    c.globalAlpha = 0.6; ell(c, cx - 9, cy - 10, 6, 4); c.fillStyle = '#fff'; c.fill(); c.globalAlpha = 1;
  }
  function drawDuck(c, w) {
    var moving = abs(w.vx) + abs(w.vy) > 5, wad = moving ? sin(w.t * 11) * 0.14 : sin(w.t * 2) * 0.04;
    c.fillStyle = 'rgba(0,0,0,0.18)'; ell(c, w.x, w.y, 26, 8); c.fill();
    c.save(); c.translate(w.x, w.y); c.scale(w.facing, 1);
    var step = moving ? sin(w.t * 11) * 4 : 0;
    ell(c, -7 + step, -3, 7, 3.5); fs(c, '#FF8A1F', 2); ell(c, 8 - step, -3, 7, 3.5); fs(c, '#FF8A1F', 2);
    c.rotate(wad);
    c.beginPath(); c.moveTo(-22, -26); c.lineTo(-34, -38); c.lineTo(-20, -34); c.closePath(); fs(c, '#FFE066', 2.5);
    ell(c, 0, -22, 26, 17); fs(c, '#FFE066', 3);
    ell(c, -4, -24, 13, 8); fs(c, '#FFD23F', 2);
    ell(c, 15, -44, 13, 13); fs(c, '#FFE066', 3);
    ell(c, 29, -42, 9, 4.5); fs(c, '#FF8A1F', 2);
    dot(c, 18, -47, 2.6, INK);
    c.restore();
  }
  function drawKitten(c, w, t) {
    var moving = abs(w.vx) + abs(w.vy) > 5, bob = moving ? abs(sin(w.t * 9)) * 3 : 0;
    c.fillStyle = 'rgba(0,0,0,0.18)'; ell(c, w.x, w.y, 24, 7); c.fill();
    c.save(); c.translate(w.x, w.y - bob); c.scale(w.facing, 1);
    c.beginPath(); c.moveTo(-18, -18); c.quadraticCurveTo(-36, -24, -30 + sin(t * 3) * 5, -46); c.lineWidth = 9; c.strokeStyle = INK; c.lineCap = 'round'; c.stroke();
    c.lineWidth = 5; c.strokeStyle = '#F4A259'; c.stroke();
    var leg = moving ? sin(w.t * 9) * 4 : 0;
    rr(c, -14 + leg, -10, 7, 10, 3); fs(c, '#F4A259', 2); rr(c, 8 - leg, -10, 7, 10, 3); fs(c, '#F4A259', 2);
    ell(c, 0, -18, 21, 13); fs(c, '#F4A259', 3);
    c.lineWidth = 3; c.strokeStyle = '#D9822B'; c.beginPath(); c.moveTo(-6, -29); c.lineTo(-4, -22); c.moveTo(2, -30); c.lineTo(3, -23); c.stroke();
    c.beginPath(); c.moveTo(8, -40); c.lineTo(10, -56); c.lineTo(18, -44); c.closePath(); fs(c, '#F4A259', 2.5);
    c.beginPath(); c.moveTo(22, -44); c.lineTo(31, -56); c.lineTo(32, -40); c.closePath(); fs(c, '#F4A259', 2.5);
    ell(c, 20, -34, 14, 12); fs(c, '#F4A259', 3);
    dot(c, 15, -36, 2.4, INK); dot(c, 25, -36, 2.4, INK); dot(c, 20, -31, 2, '#FF8CC6');
    c.lineWidth = 1.5; c.strokeStyle = INK; c.beginPath(); c.moveTo(26, -31); c.lineTo(36, -33); c.moveTo(26, -29); c.lineTo(36, -28); c.stroke();
    c.restore();
  }

  // ---------- page style for the decorate buttons ----------
  function injectStyle() {
    if (document.getElementById('l4-style')) return;
    var s = document.createElement('style');
    s.id = 'l4-style';
    s.textContent = '.pbtn.l4-choc{background:#7A4A2C;color:#fff;box-shadow:0 7px 0 #4A2A16}' +
      '.pbtn.l4-choc.hit,.pbtn.l4-choc:active{box-shadow:0 2px 0 rgba(0,0,0,0.3)}' +
      '.pbtn.l4-on{outline:6px solid #fff;outline-offset:3px;filter:brightness(1.1)}';
    document.head.appendChild(s);
  }
  function removeStyle() { var s = document.getElementById('l4-style'); if (s && s.parentNode) s.parentNode.removeChild(s); }

  Party.registerLevel(4, {
    title: 'Birthday Bake-Off',
    holiday: 'birthday',
    intro: ['Run around the garden and collect the ingredients', 'Then stir, bake and decorate a birthday cake!'],
    create: function (host) {
      var W = host.W, H = host.H, A = host.Audio, Chars = host.Chars, st = host.state, R = host.rand;
      var fast = !!(host.debug && host.debug.fast);
      var goal = fast ? FAST_GOAL : GOAL, stirGoal = fast ? FAST_STIRS : STIRS, bakeT = fast ? FAST_BAKE_T : BAKE_T;
      var charId = Chars.info[st.charId] ? st.charId : 'lily';
      var name = Party.util.cleanName(st.name) || Chars.info[charId].name;
      var age = Party.util.clampAge(st.age);
      var digits = String(age).split('');
      var types = TYPES.slice(0, goal), hasChoc = false, i;
      for (i = 0; i < types.length; i++) if (types[i].id === 'chocolate') hasChoc = true;
      var batterCol = hasChoc ? '#A8714A' : '#F3D58A', spongeCol = hasChoc ? '#8A5233' : '#F0C064';
      var spongeTop = mixHex(spongeCol, '#FFFFFF', 0.2);
      var touchy = (navigator.maxTouchPoints || 0) > 0 || ('ontouchstart' in window);
      var songDur = SONG_BEATS * 60 / SONG_BPM;
      if (!ICONS) ICONS = buildIcons();
      injectStyle();

      // ---------- state ----------
      var t = 0, phase = 'collect', pt = 0, scene = 'garden', done = false;
      var collected = 0, stirs = 0, icing = -1, icingT = 1, tops = [false, false, false];
      var litCount = 0, out = false, blowP = 0, holdBtn = false, holding = false, lastBlowK = -1;
      var spoonA = 0.6, spoonTarget = 0.6, swirlA = 0, stirPop = 0, landed = 0;
      var tinFill = 0, rise = 0, ovenOpen = 0, lightOn = false, tinX = 580, tinY = 425, tinS = 1, tinIn = false;
      var candleT = 0, songStart = -1, barIx = 0, yayShown = false, puffs = 0;
      var wipe = null, music = null, song = null, cakeCanvas = null;
      var btns = [], topBtns = [], icingBtns = [], blowBtn = null;
      var gardenCv = null, ws = 1, kBack = null, kFront = null, tableCv = null;
      var pose = { move: 'idle', t: 0, facing: 1 };
      var cakeO = { sponge: spongeCol, spongeTop: spongeTop, icing: null, icingK: 1, tops: tops, digits: null, candleK: 1, lit: 0, flameK: 1, lean: 0, t: 0, out: false, stand: true, wicks: [] };

      var items = [];
      for (i = 0; i < goal; i++) {
        var tp = types[i];
        items.push({ type: tp.id, name: tp.name, i: i, x: tp.spot[0] + (R() - 0.5) * 60, y: tp.spot[1] + (R() - 0.5) * 50, got: false, ph: R() * TAU });
      }
      var slotOn = [], slotPop = [];
      for (i = 0; i < goal; i++) { slotOn.push(false); slotPop.push(0); }
      var flyers = [];
      var P = { x: START_X, y: START_Y, vx: 0, vy: 0, facing: 1, moving: false, carryT: 0, carry: -1, mt: 0, isP: true };
      var wand = [
        { kind: 'ball', x: 1120, y: 600, vx: 140, vy: 95, t: 0, turn: 0, facing: 1, bump: 0, hop: 0 },
        { kind: 'duck', x: 430, y: 960, vx: 60, vy: 0, t: 0, turn: 2, facing: 1, bump: 0, hop: 0 },
        { kind: 'kitten', x: 1400, y: 640, vx: -70, vy: 20, t: 0, turn: 3, facing: -1, bump: 0, hop: 0 }
      ];
      var ents = [];
      var camX = clamp(P.x - W / 2, 0, WW - W), camY = clamp(P.y - H / 2 - 30, 0, WH - H);

      // particles (in the current scene's coordinates) and floating words
      var parts = [], partIx = 0;
      for (i = 0; i < 160; i++) parts.push({ on: false, kind: 0, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 4, c: '#fff', rot: 0 });
      var floats = [];
      for (i = 0; i < 8; i++) floats.push({ on: false, text: '', x: 0, y: 0, t: 0, c: '#fff' });

      function sfx(n) { if (A) A.sfx(n); }
      function note(f, d, o) { if (A) A.note(f, d, o); }
      function spawn(kind, x, y, vx, vy, life, size, col) {
        var p = parts[partIx]; partIx = (partIx + 1) % parts.length;
        p.on = true; p.kind = kind; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = p.max = life; p.size = size; p.c = col; p.rot = R() * TAU;
      }
      function burst(x, y, n, cols) {
        for (var k = 0; k < n; k++) {
          var a = R() * TAU, sp = 90 + R() * 220;
          spawn(k % 3 === 0 ? 1 : 0, x, y, cos(a) * sp, sin(a) * sp - 120, 0.7 + R() * 0.5, 4 + R() * 4, cols[k % cols.length]);
        }
      }
      function floatText(text, x, y, col) {
        for (var k = 0; k < floats.length; k++) if (!floats[k].on) { var f = floats[k]; f.on = true; f.text = text; f.x = x; f.y = y; f.t = 0; f.c = col || '#FFFFFF'; return; }
      }
      function clearFx() { for (var k = 0; k < parts.length; k++) parts[k].on = false; for (k = 0; k < floats.length; k++) floats[k].on = false; }

      function buildStatic(painter) {
        var k = (host.canvas.width / W) || 1;
        var cv = makeCanvas(Math.round(W * k), Math.round(H * k)), c = cv.getContext('2d');
        c.scale(k, k); c.lineJoin = 'round';
        painter(c);
        return cv;
      }
      function buildGarden() {
        ws = Math.min(1.5, (host.canvas.width / W) || 1);
        var cv = makeCanvas(Math.ceil(WW * ws), Math.ceil(WH * ws)), c = cv.getContext('2d');
        c.scale(ws, ws); c.lineJoin = 'round';
        paintGarden(c);
        return cv;
      }
      gardenCv = buildGarden();

      // ---------- buttons ----------
      function btn(o, tag) { var b = host.button(o); if (tag) b.setAttribute('data-l4', tag); btns.push(b); return b; }
      function clearBtns() {
        for (var k = 0; k < btns.length; k++) if (btns[k].parentNode) btns[k].parentNode.removeChild(btns[k]);
        btns.length = 0; topBtns.length = 0; icingBtns.length = 0; blowBtn = null;
      }
      function kitchenAction(label, tag, onPress) {
        clearBtns();
        btn({ label: label, x: 190, y: 530, w: 340, h: 100, cls: 'big', keys: ['Space', 'Enter', 'NumpadEnter'], onPress: onPress }, tag);
      }
      function setPhase(p) { phase = p; pt = 0; }
      function startWipe(mid) { wipe = { t: 0, dur: 0.7, fired: false, mid: mid }; }

      var pad = touchy ? host.dpad({ x: 150, y: H - 150 }) : null;
      host.hud({ label: 'Ingredients', value: 0, total: goal });
      if (A) music = A.melody(GARDEN_TUNE, { bpm: 132, type: 'triangle', vol: 0.05, loop: true });
      host.listen(window, 'pointerup', function () { holdBtn = false; });
      host.listen(window, 'pointercancel', function () { holdBtn = false; });
      host.listen(host.canvas, 'pointerdown', onTap);

      // ---------- part 1: the garden ----------
      function pick(it) {
        it.got = true; collected++;
        host.hud({ label: 'Ingredients', value: collected, total: goal });
        sfx('pop');
        note(523.25 * Math.pow(2, (collected - 1) * 2 / 12), 0.18, { type: 'triangle', vol: 0.16 });
        burst(it.x, it.y - 42, 18, ['#FFD23F', '#FF5FA2', '#FFFFFF', '#4EA8DE']);
        floatText(it.name + '!', it.x, it.y - 96, '#FFFFFF');
        P.carryT = 0.7; P.carry = it.i;
        flyers.push({ type: it.type, slot: it.i, x0: it.x - camX, y0: it.y - 42 - camY, t: 0 });
        if (collected >= goal) {
          setPhase('gathered');
          host.toast("Let's bake! 🎂", 1500);
          sfx('tada');
        }
      }
      function bumpWord(w) {
        if (w.kind === 'ball') { floatText('Boing!', P.x, P.y - 130, '#FFD23F'); note(180, 0.25, { type: 'sine', vol: 0.2, slide: 520 }); }
        else if (w.kind === 'duck') { floatText('Quack!', w.x, w.y - 70, '#FFE066'); note(560, 0.1, { type: 'square', vol: 0.06, slide: 380 }); note(560, 0.1, { type: 'square', vol: 0.06, slide: 380, when: 0.14 }); }
        else { floatText('Mew!', w.x, w.y - 70, '#FFB3D6'); note(900, 0.25, { type: 'triangle', vol: 0.12, slide: 620 }); }
      }
      function updWander(w, dt) {
        w.t += dt; if (w.bump > 0) w.bump -= dt;
        if (w.kind === 'ball') {
          w.x += w.vx * dt; w.y += w.vy * dt;
          if (w.x < MINX) { w.x = MINX; w.vx = abs(w.vx); } else if (w.x > MAXX) { w.x = MAXX; w.vx = -abs(w.vx); }
          if (w.y < MINY + 30) { w.y = MINY + 30; w.vy = abs(w.vy); } else if (w.y > MAXY) { w.y = MAXY; w.vy = -abs(w.vy); }
          w.hop = abs(sin(w.t * 4.2)) * 36;
        } else {
          w.turn -= dt;
          if (w.turn <= 0) {
            var sit = R() < (w.kind === 'kitten' ? 0.35 : 0.2), sp = sit ? 0 : (w.kind === 'duck' ? 70 : 95), a = R() * TAU;
            if (w.x < MINX + 140 || w.x > MAXX - 140 || w.y < MINY + 120 || w.y > MAXY - 120) a = Math.atan2(WH / 2 + 100 - w.y, WW / 2 - w.x) + (R() - 0.5);
            w.vx = cos(a) * sp; w.vy = sin(a) * sp * 0.7; w.turn = 1.5 + R() * 2.5;
          }
          w.x = clamp(w.x + w.vx * dt, MINX, MAXX); w.y = clamp(w.y + w.vy * dt, MINY + 30, MAXY);
          if (abs(w.vx) > 5) w.facing = w.vx > 0 ? 1 : -1;
        }
        var dx = P.x - w.x, dy = P.y - w.y, d2 = dx * dx + dy * dy;
        if (d2 < BUMP_R * BUMP_R) {
          var d = sqrt(d2), nx = d > 0.5 ? dx / d : 1, ny = d > 0.5 ? dy / d : 0;
          P.x = clamp(P.x + nx * (BUMP_R - d) * 0.5, MINX, MAXX); P.y = clamp(P.y + ny * (BUMP_R - d) * 0.5, MINY, MAXY);
          if (w.bump <= 0) {
            w.bump = 0.9; P.vx += nx * 260; P.vy += ny * 260;
            if (w.kind === 'ball') { var s2 = sqrt(w.vx * w.vx + w.vy * w.vy) || 140; w.vx = -nx * s2; w.vy = -ny * s2; }
            else { w.vx = -nx * 80; w.vy = -ny * 50; w.turn = 1.2; if (abs(w.vx) > 5) w.facing = w.vx > 0 ? 1 : -1; }
            bumpWord(w);
          }
        }
      }
      function updateGarden(dt) {
        var m = phase === 'collect' ? host.move() : null, mx = m ? m.dx : 0, my = m ? m.dy : 0;
        P.moving = mx * mx + my * my > 0.015;
        if (P.moving) { P.mt += dt; if (abs(mx) > 0.1) P.facing = mx > 0 ? 1 : -1; }
        var k = Math.min(1, 5 * dt);
        P.vx -= P.vx * k; P.vy -= P.vy * k;
        P.x = clamp(P.x + (mx * SPEED + P.vx) * dt, MINX, MAXX);
        P.y = clamp(P.y + (my * SPEED + P.vy) * dt, MINY, MAXY);
        if (P.carryT > 0) P.carryT -= dt;
        for (var q = 0; q < wand.length; q++) updWander(wand[q], dt);
        if (phase === 'collect') {
          for (q = 0; q < items.length; q++) {
            var it = items[q];
            if (it.got) continue;
            var dx = it.x - P.x, dy = it.y - P.y;
            if (dx * dx + dy * dy < PICK_R * PICK_R) { pick(it); if (phase !== 'collect') break; }
          }
        }
        var tx = clamp(P.x - W / 2, 0, WW - W), ty = clamp(P.y - H / 2 - 30, 0, WH - H), ck = Math.min(1, dt * 7);
        camX += (tx - camX) * ck; camY += (ty - camY) * ck;
        for (q = flyers.length - 1; q >= 0; q--) {
          var f = flyers[q];
          f.t += dt / 0.55;
          if (f.t >= 1) {
            slotOn[f.slot] = true; slotPop[f.slot] = 1;
            note(784 + f.slot * 60, 0.12, { type: 'sine', vol: 0.12 });
            flyers.splice(q, 1);
          }
        }
        for (q = 0; q < goal; q++) if (slotPop[q] > 0) slotPop[q] = Math.max(0, slotPop[q] - dt * 3);
      }
      function toKitchen() {
        if (music) { music.stop(); music = null; }
        if (pad && pad.el && pad.el.parentNode) pad.el.parentNode.removeChild(pad.el);
        for (var q = 0; q < goal; q++) slotOn[q] = true;
        flyers.length = 0;
        clearFx();
        kBack = buildStatic(paintKitchenBack); kFront = buildStatic(paintKitchenFront);
        gardenCv = null;
        scene = 'kitchen';
        setPhase('drop');
        host.hud({ label: 'Stir it up!', value: 0, total: stirGoal });
      }

      // ---------- part 2: bake ----------
      var BOWL_X = 350, BOWL_Y = 365, BOWL_RX = 150, BOWL_RY = 40, BOWL_D = 90;
      var dropDur = (goal - 1) * 0.12 + 0.6;
      function stir() {
        if (phase !== 'stir') return;
        stirs++; spoonTarget += 1.3; stirPop = 1;
        note(300 + stirs * 26, 0.12, { type: 'triangle', vol: 0.18, slide: 380 + stirs * 30 });
        for (var k = 0; k < 4; k++) spawn(0, BOWL_X + (R() - 0.5) * 200, BOWL_Y + 4, (R() - 0.5) * 160, -160 - R() * 160, 0.6, 5 + R() * 3, batterCol);
        host.hud({ label: 'Stir it up!', value: stirs, total: stirGoal });
        if (stirs >= stirGoal) {
          clearBtns(); setPhase('mixed');
          sfx('ding'); floatText('Smooth!', BOWL_X, BOWL_Y - 90, '#FFFFFF');
        }
      }
      function enterPour() {
        setPhase('pour'); host.hud({ label: 'Pour it into the tin!' });
        kitchenAction('Pour it in! 🥣', 'pour', doPour);
      }
      function doPour() { if (phase !== 'pour') return; clearBtns(); setPhase('pouring'); sfx('splash'); }
      function enterOven() {
        setPhase('oven'); host.hud({ label: 'Put it in the oven!' });
        kitchenAction('Into the oven! 🔥', 'oven', doOven);
      }
      function doOven() { if (phase !== 'oven') return; clearBtns(); setPhase('loading'); sfx('pop'); }
      function enterBake() { setPhase('bake'); lightOn = true; tinIn = true; host.hud({ label: 'Baking... 🔥' }); sfx('sizzle'); }
      function enterTakeout() {
        setPhase('takeout'); lightOn = false; rise = 1;
        sfx('ding'); floatText('Ding!', 785, 260, '#FFD23F');
        host.hud({ label: "It's ready!" });
        kitchenAction('Take it out! 🧤', 'takeout', doTakeout);
      }
      function doTakeout() { if (phase !== 'takeout') return; clearBtns(); setPhase('unloading'); sfx('pop'); }
      function toTable() {
        kBack = kFront = null;
        tableCv = buildStatic(paintTable);
        clearFx();
        scene = 'table';
        setPhase('decorate');
        host.hud({ label: 'Decorate your cake!' });
        makeDecorButtons();
      }

      // ---------- decorate ----------
      function refreshDecor() {
        for (var k = 0; k < icingBtns.length; k++) icingBtns[k].classList.toggle('l4-on', k === icing);
        for (k = 0; k < topBtns.length; k++) {
          topBtns[k].classList.toggle('l4-on', tops[k]);
          topBtns[k].textContent = (tops[k] ? '✓ ' : '') + TOPS[k].name + '\nkey ' + (k + 4);
        }
      }
      function pickIcing(k) {
        if (phase !== 'decorate') return;
        if (icing !== k) { icing = k; icingT = 0; }
        note(660 + k * 110, 0.15, { type: 'triangle', vol: 0.16, slide: 880 + k * 110 });
        sfx('splash');
        refreshDecor();
      }
      function toggleTop(k) {
        if (phase !== 'decorate') return;
        tops[k] = !tops[k];
        sfx(tops[k] ? 'stick' : 'pop');
        if (tops[k]) burst(480, 330, 12, k === 0 ? SPR_COL : k === 1 ? ['#E8394D', '#3FA34D'] : ['#FFD23F', '#FFFFFF']);
        refreshDecor();
      }
      function makeDecorButtons() {
        clearBtns();
        for (var k = 0; k < 3; k++) {
          icingBtns.push(btn({
            label: ICING[k].name + ' icing\nkey ' + (k + 1), x: 22, y: 150 + k * 112, w: 210, h: 96, cls: 'small ' + ICING[k].cls,
            keys: ['Digit' + (k + 1), 'Numpad' + (k + 1)], onPress: pickIcing.bind(null, k)
          }, 'icing' + (k + 1)));
          topBtns.push(btn({
            label: TOPS[k].name + '\nkey ' + (k + 4), x: 728, y: 150 + k * 112, w: 210, h: 96, cls: 'small ghost',
            keys: ['Digit' + (k + 4), 'Numpad' + (k + 4)], onPress: toggleTop.bind(null, k)
          }, 'top' + (k + 1)));
        }
        btn({ label: 'Candles! 🕯️', x: 330, y: 546, w: 300, h: 90, cls: 'big', keys: ['Enter', 'NumpadEnter', 'Space'], onPress: decorDone }, 'next');
      }
      function decorDone() {
        if (phase !== 'decorate') return;
        if (icing < 0) { host.toast('Pick an icing first!', 1200); sfx('oops'); return; }
        clearBtns(); setPhase('candles'); candleT = 0;
        host.hud({ label: 'Light the candles!' });
        sfx('pop');
        btn({ label: 'Light the candles! 🔥', x: 650, y: 494, w: 290, h: 120, cls: 'big orange', keys: ['Enter', 'NumpadEnter', 'Space', 'KeyL'], onPress: lightUp }, 'light');
      }
      function lightUp() {
        if (phase !== 'candles') return;
        clearBtns(); setPhase('lighting'); litCount = 0;
      }
      function enterSong() {
        setPhase('song'); host.hud({ label: 'Sing along! 🎵' });
        if (A) song = A.melody(A.tunes && A.tunes.birthday ? A.tunes.birthday : [], { bpm: SONG_BPM, type: 'triangle', vol: 0.17 });
        songStart = t; barIx = 0;
      }
      function enterBlow() {
        setPhase('blow'); lastBlowK = -1;
        blowBtn = btn({ label: 'Hold to blow! 💨\n(or hold B)', x: 640, y: 496, w: 300, h: 124, cls: 'sky', onPress: function () { holdBtn = true; } }, 'blow');
      }
      function blownOut() {
        out = true; holding = false; holdBtn = false;
        clearBtns();
        if (song) { song.stop(); song = null; }
        songStart = -1;
        sfx('tada'); sfx('cheer');
        var wk = cakeO.wicks;
        for (var k = 0; k + 1 < wk.length; k += 2) for (var j = 0; j < 6; j++) spawn(2, wk[k] + (R() - 0.5) * 6, wk[k + 1] - 10, (R() - 0.5) * 30, -40 - R() * 50, 1.2 + R() * 0.8, 6 + R() * 4, '#CFCFCF');
        host.confetti(480, 200, 120);
        host.hud(null);
        saveCake();
        setPhase('party');
      }
      function saveCake() {
        var cv = makeCanvas(240, 240), c = cv.getContext('2d');
        c.lineJoin = 'round';
        var g = c.createRadialGradient(120, 120, 20, 120, 120, 120);
        g.addColorStop(0, '#FFF6FB'); g.addColorStop(1, '#FFD6EA');
        c.fillStyle = g; c.beginPath(); c.arc(120, 120, 118, 0, TAU); c.fill();
        drawCake(c, 120, 172, 0.62, { sponge: spongeCol, spongeTop: spongeTop, icing: icing >= 0 ? ICING[icing] : null, icingK: 1, tops: tops, digits: digits, candleK: 1, lit: 0, out: true, stand: true, wicks: null });
        cakeCanvas = cv;
        if (!st.results) st.results = { cake: null, masks: [] };
        st.results.cake = cv;
      }
      function finish() { if (done) return; done = true; host.complete(); }

      // canvas taps: the bowl stirs, the bowl / tin pours, the oven loads / unloads, the cake lights
      function onTap(e) {
        var r = host.canvas.getBoundingClientRect();
        if (!r.width) return;
        var x = (e.clientX - r.left) * W / r.width, y = (e.clientY - r.top) * H / r.height;
        var inBowl = abs(x - BOWL_X) < BOWL_RX + 10 && y > BOWL_Y - 70 && y < BOWL_Y + BOWL_D + 10;
        var inOven = x > 650 && x < 922 && y > 196 && y < 640;
        if (phase === 'stir' && inBowl) stir();
        else if (phase === 'pour' && (inBowl || (abs(x - 580) < 80 && abs(y - 440) < 60))) doPour();
        else if (phase === 'oven' && (inOven || (abs(x - 580) < 80 && abs(y - 440) < 60))) doOven();
        else if (phase === 'takeout' && inOven) doTakeout();
        else if (phase === 'candles' && abs(x - 480) < 170 && y > 220 && y < 540) lightUp();
      }

      function songBass() {
        if (fast || songStart < 0 || !A) return;
        var beat = 60 / SONG_BPM, el = t - songStart;
        while (barIx < SONG_BASS.length) {
          var at = 0.05 + (1 + 3 * barIx) * beat;
          if (el < at - 0.2) break;
          var b = SONG_BASS[barIx], w0 = Math.max(0, at - el);
          A.note(b[0], beat * 0.9, { type: 'sine', vol: 0.16, when: w0 });
          A.note(b[1], beat * 0.45, { type: 'triangle', vol: 0.045, when: w0 + beat });
          A.note(b[2], beat * 0.45, { type: 'triangle', vol: 0.045, when: w0 + beat });
          A.note(b[1], beat * 0.45, { type: 'triangle', vol: 0.045, when: w0 + 2 * beat });
          A.note(b[2], beat * 0.45, { type: 'triangle', vol: 0.045, when: w0 + 2 * beat });
          barIx++;
        }
      }

      // ---------- update ----------
      function updParts(dt) {
        for (var k = 0; k < parts.length; k++) {
          var p = parts[k];
          if (!p.on) continue;
          p.life -= dt;
          if (p.life <= 0) { p.on = false; continue; }
          if (p.kind === 0 || p.kind === 1) p.vy += 520 * dt;
          else if (p.kind === 2) { p.size += dt * 10; p.vx *= (1 - dt); }
          p.x += p.vx * dt; p.y += p.vy * dt; p.rot += dt * 4;
        }
        for (k = 0; k < floats.length; k++) { var f = floats[k]; if (f.on) { f.t += dt; f.y -= 40 * dt; if (f.t > 1.1) f.on = false; } }
      }
      function update(dt) {
        t += dt; pt += dt;
        updParts(dt);
        if (wipe) {
          wipe.t += dt;
          if (!wipe.fired && wipe.t >= wipe.dur / 2) { wipe.fired = true; wipe.mid(); }
          if (wipe.t >= wipe.dur) wipe = null;
        }
        spoonA += (spoonTarget - spoonA) * Math.min(1, dt * 10);
        swirlA += dt * 0.6 + (spoonTarget - spoonA) * dt * 6;
        if (stirPop > 0) stirPop = Math.max(0, stirPop - dt * 3);
        if (icingT < 1) icingT = Math.min(1, icingT + dt * 2.2);
        candleT += dt;
        switch (phase) {
          case 'collect': updateGarden(dt); break;
          case 'gathered':
            updateGarden(dt);
            if (pt > 1.4 && !wipe) startWipe(toKitchen);
            break;
          case 'drop': {
            var nl = 0;
            for (var k = 0; k < goal; k++) if (pt >= k * 0.12 + 0.4) nl++;
            if (nl > landed) {
              landed = nl;
              note(220 + landed * 30, 0.12, { type: 'sine', vol: 0.18, slide: 140 });
              for (var j = 0; j < 4; j++) spawn(0, BOWL_X + (R() - 0.5) * 120, BOWL_Y, (R() - 0.5) * 140, -140 - R() * 120, 0.5, 4 + R() * 3, '#FFFFFF');
            }
            if (pt >= dropDur) {
              setPhase('stir');
              clearBtns();
              btn({ label: 'Stir! 🥄', x: 190, y: 530, w: 340, h: 100, cls: 'big', keys: ['Space', 'Enter', 'NumpadEnter'], onPress: stir }, 'stir');
            }
            break;
          }
          case 'mixed': if (pt > 0.8) enterPour(); break;
          case 'pouring':
            tinFill = ease((pt - 0.4) / 0.9);
            if (pt >= 1.7) enterOven();
            break;
          case 'loading': {
            ovenOpen = pt < 0.3 ? pt / 0.3 : pt < 0.9 ? 1 : Math.max(0, 1 - (pt - 0.9) / 0.3);
            var k2 = ease((pt - 0.3) / 0.6);
            tinX = lerp(580, 785, k2); tinY = lerp(425, 412, k2) - sin(k2 * PI) * 30; tinS = lerp(1, 0.8, k2); tinIn = pt >= 0.9;
            if (pt >= 1.25) { ovenOpen = 0; enterBake(); }
            break;
          }
          case 'bake':
            rise = ease(pt / bakeT);
            if (R() < dt * 3) spawn(4, 700 + R() * 170, 196, (R() - 0.5) * 10, -40 - R() * 30, 1.2, 5, 'rgba(255,190,120,0.8)');
            if (pt >= bakeT) enterTakeout();
            break;
          case 'unloading': {
            ovenOpen = Math.min(1, pt / 0.3);
            var k3 = ease((pt - 0.3) / 0.6);
            tinX = lerp(785, 560, k3); tinY = lerp(412, 425, k3) - sin(k3 * PI) * 30; tinS = lerp(0.8, 1.1, k3); tinIn = pt < 0.3;
            if (pt >= 0.9 && !wipe) startWipe(toTable);
            break;
          }
          case 'candles':
            break;
          case 'lighting': {
            var want = Math.min(digits.length, Math.floor(pt / 0.35) + 1);
            if (want > litCount) {
              litCount = want;
              note(1046.5 + litCount * 120, 0.15, { type: 'sine', vol: 0.15 });
              var wk = cakeO.wicks, wi = (litCount - 1) * 2;
              if (wk.length > wi + 1) for (var q = 0; q < 10; q++) spawn(4, wk[wi], wk[wi + 1] - 6, (R() - 0.5) * 160, (R() - 0.7) * 160, 0.4 + R() * 0.3, 3, '#FFD23F');
            }
            if (pt >= digits.length * 0.35 + 0.4) enterSong();
            break;
          }
          case 'song':
            songBass();
            if (R() < dt * 2.5) spawn(3, 320 + R() * 320, 300 + R() * 60, (R() - 0.5) * 40, -50 - R() * 30, 1.6, 26, BALLOON_COL[(R() * 6) | 0]);
            if (pt >= (fast ? 1.2 : songDur + 0.3)) enterBlow();
            break;
          case 'blow': {
            songBass();
            holding = holdBtn || host.keys.isDown('KeyB') || host.keys.isDown('Space');
            if (holding) blowP = Math.min(1, blowP + dt / BLOW_T);
            else blowP = Math.max(0, blowP - dt * 0.35);
            if (blowBtn) blowBtn.classList.toggle('hit', holding);
            if (holding) { puffs += dt; if (puffs > 0.06) { puffs = 0; note(140 + R() * 60, 0.08, { type: 'sine', vol: 0.05 }); } }
            var bk = Math.floor(blowP * 10);
            if (bk !== lastBlowK) { lastBlowK = bk; host.hud({ label: 'Hold to blow!', value: bk, total: 10 }); }
            if (blowP >= 1) blownOut();
            break;
          }
          case 'party':
            if (pt > 0.5 && pt - dt <= 0.5) host.confetti(240, 160, 70);
            if (pt > 1.0 && pt - dt <= 1.0) host.confetti(720, 160, 70);
            if (pt > 1.0 && !yayShown) {
              yayShown = true;
              btn({ label: 'Yay! ▶', x: 690, y: 520, w: 240, h: 100, cls: 'big mint', keys: ['Enter', 'NumpadEnter', 'Space'], onPress: finish }, 'yay');
            }
            if (pt >= (fast ? 1.6 : 4.5)) finish();
            break;
        }
      }

      // ---------- draw ----------
      function drawParts(c) {
        for (var k = 0; k < parts.length; k++) {
          var p = parts[k];
          if (!p.on) continue;
          var a = p.life / p.max;
          if (p.kind === 0) { c.globalAlpha = Math.min(1, a * 2); dot(c, p.x, p.y, p.size, p.c); }
          else if (p.kind === 1) { c.globalAlpha = Math.min(1, a * 2); starPath(c, p.x, p.y, p.size * 1.8, p.size * 0.8, 5, p.rot); c.fillStyle = p.c; c.fill(); }
          else if (p.kind === 2) { c.globalAlpha = a * 0.6; dot(c, p.x, p.y, p.size, p.c); }
          else if (p.kind === 3) {
            c.globalAlpha = Math.min(1, a * 1.5); c.font = 'bold ' + p.size + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle';
            c.lineWidth = 4; c.strokeStyle = INK; c.strokeText('♪', p.x, p.y); c.fillStyle = p.c; c.fillText('♪', p.x, p.y);
          } else { c.globalAlpha = a; dot(c, p.x, p.y, p.size, p.c); }
        }
        c.globalAlpha = 1;
      }
      function drawFloats(c) {
        for (var k = 0; k < floats.length; k++) {
          var f = floats[k];
          if (!f.on) continue;
          c.globalAlpha = f.t > 0.8 ? Math.max(0, (1.1 - f.t) / 0.3) : 1;
          outlined(c, f.text, f.x, f.y, 30 * (f.t < 0.15 ? 0.6 + f.t / 0.15 * 0.4 : 1), f.c);
        }
        c.globalAlpha = 1;
      }
      function drawItem(c, it) {
        var bob = sin(t * 3 + it.ph) * 5;
        c.fillStyle = 'rgba(0,0,0,0.16)'; ell(c, it.x, it.y, 24, 8); c.fill();
        c.globalAlpha = 0.35 + 0.2 * sin(t * 4 + it.ph);
        c.beginPath(); c.ellipse(it.x, it.y, 34, 12, 0, 0, TAU); c.lineWidth = 4; c.strokeStyle = '#FFFFFF'; c.stroke();
        c.globalAlpha = 1;
        c.drawImage(ICONS[it.type], it.x - 34, it.y - 78 + bob, 68, 68);
        var tw = sin(t * 5 + it.ph * 2);
        if (tw > 0) { starPath(c, it.x + 30, it.y - 74 + bob, 9 * tw, 3.5 * tw, 4, 0); c.fillStyle = '#FFF6C2'; c.fill(); }
      }
      function drawPlayer(c) {
        c.fillStyle = 'rgba(0,0,0,0.18)'; ell(c, P.x, P.y, 34, 10); c.fill();
        pose.t = t; pose.facing = P.facing;
        pose.move = phase === 'gathered' ? 'cheer' : P.carryT > 0 ? 'carry' : P.moving ? 'run' : 'idle';
        Chars.draw(c, charId, P.x, P.y, 0.62, pose);
        if (P.carryT > 0 && P.carry >= 0) {
          var hd = Chars.headAnchor(charId, P.x, P.y, 0.62, pose);
          c.drawImage(ICONS[TYPES[P.carry].id], hd.x - 26, hd.y - hd.r - 58, 52, 52);
        }
      }
      function drawTray(c) {
        var sw = 58, tw = goal * sw + 16, x0 = W / 2 - tw / 2, y0 = 74;
        rr(c, x0, y0, tw, 62, 18); c.fillStyle = 'rgba(255,255,255,0.88)'; c.fill(); c.lineWidth = 3; c.strokeStyle = 'rgba(44,34,30,0.35)'; c.stroke();
        for (var k = 0; k < goal; k++) {
          var cx = x0 + 8 + sw / 2 + k * sw, cy = y0 + 31;
          dot(c, cx, cy, 24, slotOn[k] ? '#FFF3A6' : '#FFE9F3');
          var sz = 44 * (1 + slotPop[k] * 0.35);
          c.globalAlpha = slotOn[k] ? 1 : 0.25;
          c.drawImage(ICONS[types[k].id], cx - sz / 2, cy - sz / 2, sz, sz);
          c.globalAlpha = 1;
        }
        for (k = 0; k < flyers.length; k++) {
          var f = flyers[k], e = ease(f.t), tx = x0 + 8 + sw / 2 + f.slot * sw, ty = y0 + 31;
          var fx = lerp(f.x0, tx, e), fy = lerp(f.y0, ty, e) - sin(f.t * PI) * 80, fz = lerp(68, 44, e);
          c.drawImage(ICONS[f.type], fx - fz / 2, fy - fz / 2, fz, fz);
        }
      }
      function drawArrow(c) {
        var best = null, bd = 1e12;
        for (var k = 0; k < items.length; k++) {
          var it = items[k];
          if (it.got) continue;
          var dx = it.x - P.x, dy = it.y - P.y, d = dx * dx + dy * dy;
          if (d < bd) { bd = d; best = it; }
        }
        if (!best) return;
        var sx = best.x - camX, sy = best.y - 44 - camY;
        if (sx > 40 && sx < W - 40 && sy > 150 && sy < H - 40) return;
        var cx = W / 2, cy = (150 + H - 40) / 2, ax = sx - cx, ay = sy - cy;
        var kx = ax ? (W / 2 - 60) / abs(ax) : 1e9, ky = ay ? ((H - 40 - 150) / 2 - 30) / abs(ay) : 1e9, kk = Math.min(kx, ky, 1);
        var bx = cx + ax * kk, by = cy + ay * kk, ang = Math.atan2(ay, ax), pulse = 1 + 0.08 * sin(t * 6);
        c.save(); c.translate(bx, by); c.scale(pulse, pulse);
        c.save(); c.rotate(ang);
        c.beginPath(); c.moveTo(48, 0); c.lineTo(28, -16); c.lineTo(28, 16); c.closePath(); fs(c, '#FFD23F', 3);
        c.restore();
        dot(c, 0, 0, 32, 'rgba(255,255,255,0.92)'); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
        c.drawImage(ICONS[best.type], -24, -24, 48, 48);
        c.restore();
      }
      function drawGarden(c) {
        if (gardenCv) c.drawImage(gardenCv, camX * ws, camY * ws, W * ws, H * ws, 0, 0, W, H);
        c.save(); c.translate(-camX, -camY);
        ents.length = 0;
        for (var k = 0; k < items.length; k++) if (!items[k].got) ents.push(items[k]);
        for (k = 0; k < wand.length; k++) ents.push(wand[k]);
        ents.push(P);
        ents.sort(byY);
        for (k = 0; k < ents.length; k++) {
          var e = ents[k];
          if (e.isP) drawPlayer(c);
          else if (e.type) drawItem(c, e);
          else if (e.kind === 'ball') drawBall(c, e);
          else if (e.kind === 'duck') drawDuck(c, e);
          else drawKitten(c, e, t);
        }
        drawParts(c); drawFloats(c);
        c.restore();
        if (phase === 'collect') drawArrow(c);
        drawTray(c);
        if (phase === 'collect' && P.mt < 1.2) {
          var msg = touchy ? 'Use the pad (or drag) to run!' : 'Arrow keys or WASD to run!';
          c.font = 'bold 26px ' + FONT;
          var mw = c.measureText(msg).width + 40;
          rr(c, W / 2 - mw / 2, 582, mw, 44, 22); c.fillStyle = 'rgba(255,255,255,0.9)'; c.fill();
          c.fillStyle = INK; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(msg, W / 2, 605);
        }
      }

      function drawBowl(c, x, y, rot, level, mix, spoon) {
        var rx = BOWL_RX, ry = BOWL_RY;
        c.save(); c.translate(x, y); c.rotate(rot);
        c.beginPath(); c.ellipse(0, 0, rx, BOWL_D, 0, 0, PI); c.closePath(); fs(c, '#7CC6F2', 4);
        c.beginPath(); c.ellipse(0, 0, rx * 0.94, BOWL_D * 0.62, 0, 0.18 * PI, 0.82 * PI); c.lineWidth = 9; c.strokeStyle = 'rgba(255,255,255,0.45)'; c.stroke();
        for (var k = 0; k < 5; k++) dot(c, -80 + k * 40, 40 + (k % 2) * 10, 7, 'rgba(255,255,255,0.6)');
        ell(c, 0, 0, rx, ry); c.fillStyle = '#4E9FD0'; c.fill();
        if (level > 0.01) {
          c.save(); ell(c, 0, 0, rx - 8, ry - 6); c.clip();
          var by = 6 + (1 - level) * 30, brx = rx - 12, bry = ry - 9;
          ell(c, 0, by, brx, bry); c.fillStyle = mixHex('#EFE3CC', batterCol, mix); c.fill();
          c.save(); c.translate(0, by); c.scale(1, bry / brx);
          c.beginPath();
          for (k = 0; k <= 40; k++) { var r2 = k / 40 * (brx - 14), a = swirlA * 2 + k * 0.38; c.lineTo(cos(a) * r2, sin(a) * r2); }
          c.lineWidth = 7; c.strokeStyle = 'rgba(255,255,255,' + (0.25 + 0.3 * mix) + ')'; c.stroke();
          c.restore();
          var ba = 1 - mix;
          if (ba > 0.02) {
            c.globalAlpha = ba;
            for (k = 0; k < landed && k < types.length; k++) {
              var ang = swirlA * 1.4 + k * 0.78, rr2 = (brx - 30) * (0.25 + (k % 3) * 0.27);
              var bx = cos(ang) * rr2, byy = by + sin(ang) * rr2 * (bry / brx);
              if (types[k].id === 'sprinkles') {
                c.lineWidth = 4; c.lineCap = 'round';
                for (var q = 0; q < 6; q++) { c.strokeStyle = SPR_COL[q]; c.beginPath(); c.moveTo(bx - 10 + q * 4, byy - 2 + (q % 2) * 4); c.lineTo(bx - 6 + q * 4, byy + (q % 2) * 4); c.stroke(); }
              } else { ell(c, bx, byy, 17, 8); c.fillStyle = types[k].blob; c.fill(); c.lineWidth = 1.5; c.strokeStyle = 'rgba(44,34,30,0.35)'; c.stroke(); }
            }
            c.globalAlpha = 1;
          }
          c.restore();
        }
        if (spoon) {
          var sx = cos(spoonA) * rx * 0.5, sy = 8 + sin(spoonA) * ry * 0.45, hx = sx + 40 + cos(spoonA) * 24, hy = sy - 160;
          ell(c, sx, sy, 20, 7); c.fillStyle = 'rgba(255,255,255,0.35)'; c.fill();
          c.lineCap = 'round';
          c.beginPath(); c.moveTo(sx, sy); c.lineTo(hx, hy); c.lineWidth = 17; c.strokeStyle = INK; c.stroke();
          c.beginPath(); c.moveTo(sx, sy); c.lineTo(hx, hy); c.lineWidth = 11; c.strokeStyle = '#D9A066'; c.stroke();
          c.beginPath(); c.moveTo(sx + 2, sy - 30); c.lineTo(hx - 1, hy + 10); c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,0.4)'; c.stroke();
        }
        ell(c, 0, 0, rx, ry); c.lineWidth = 9; c.strokeStyle = '#BDE7F7'; c.stroke();
        ell(c, 0, 0, rx + 4.5, ry + 4.5); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
        c.restore();
      }
      function drawTin(c, x, y, s, fill, rs) {
        var rx = 62 * s, ry = 17 * s, h = 34 * s;
        c.beginPath(); c.moveTo(x - rx, y); c.lineTo(x - rx, y + h); c.ellipse(x, y + h, rx, ry, 0, PI, 0, true); c.lineTo(x + rx, y); c.closePath();
        fs(c, '#B8C2CC', 3);
        c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(x - rx * 0.7, y + 4 * s, 8 * s, h);
        ell(c, x, y, rx, ry); fs(c, '#8D98A3', 3);
        if (fill > 0.01) { ell(c, x, y + (1 - fill) * 8 * s, (rx - 5 * s) * (0.75 + 0.25 * fill), (ry - 4 * s) * (0.75 + 0.25 * fill)); c.fillStyle = mixHex(batterCol, spongeCol, rs); c.fill(); }
        if (rs > 0.01) {
          c.beginPath(); c.ellipse(x, y + 2 * s, rx - 4 * s, ry + rs * 36 * s, 0, PI, TAU); c.closePath();
          fs(c, mixHex(batterCol, spongeCol, rs), 2.5);
          c.globalAlpha = 0.5; ell(c, x - rx * 0.3, y - rs * 22 * s, rx * 0.25, ry * 0.5); c.fillStyle = '#FFF4D6'; c.fill(); c.globalAlpha = 1;
        }
        c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, PI); c.lineWidth = 6 * s; c.strokeStyle = '#DDE4EA'; c.stroke();
        c.lineWidth = 2.5; c.strokeStyle = INK; c.stroke();
      }
      function drawOven(c) {
        var o = ovenOpen;
        dot(c, 690, 235, 9, lightOn ? '#FF6B35' : '#7A808A'); c.lineWidth = 2.5; c.strokeStyle = INK; c.stroke();
        if (lightOn) { c.globalAlpha = 0.35 + 0.15 * sin(t * 8); dot(c, 690, 235, 16, '#FFB36B'); c.globalAlpha = 1; }
        var prog = phase === 'bake' ? clamp(pt / bakeT, 0, 1) : (phase === 'takeout' || phase === 'unloading') ? 1 : 0;
        dot(c, 878, 235, 18, '#FFFFFF'); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
        c.beginPath(); c.moveTo(878, 235); c.arc(878, 235, 14, -PI / 2, -PI / 2 + prog * TAU); c.closePath(); c.fillStyle = 'rgba(255,107,53,0.55)'; c.fill();
        c.beginPath(); c.moveTo(878, 235); c.lineTo(878 + cos(-PI / 2 + prog * TAU) * 14, 235 + sin(-PI / 2 + prog * TAU) * 14); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
        if (o > 0.001) {
          rr(c, 672, 292, 226, 228, 12); fs(c, '#3B3F47', 3);
          rr(c, 684, 304, 202, 182, 10); c.fillStyle = '#4B515B'; c.fill();
          c.fillStyle = '#9AA3AD'; c.fillRect(684, 452, 202, 6);
          if (tinIn) drawTin(c, 785, 412, 0.8, 1, rise);
          var dh = 230 * (1 - o * 0.86);
          rr(c, 670, 520 - dh, 230, dh, Math.min(16, dh / 2)); fs(c, '#E2E7EC', 3);
          rr(c, 700, 520 - dh + Math.min(10, dh * 0.2), 170, Math.max(4, Math.min(12, dh * 0.3)), 6); fs(c, '#A9B2BC', 2);
        } else {
          rr(c, 670, 290, 230, 230, 16); fs(c, '#EEF1F4', 3);
          rr(c, 700, 300, 170, 12, 6); fs(c, '#A9B2BC', 2);
          rr(c, 695, 324, 180, 140, 12); c.fillStyle = '#262A31'; c.fill();
          c.save(); rr(c, 695, 324, 180, 140, 12); c.clip();
          if (lightOn) { c.globalAlpha = 0.55 + 0.12 * sin(t * 7); c.fillStyle = '#FF8A3D'; c.fillRect(695, 324, 180, 140); c.globalAlpha = 0.5; dot(c, 785, 360, 70, '#FFD27A'); c.globalAlpha = 1; }
          c.fillStyle = '#9AA3AD'; c.fillRect(695, 452, 180, 5);
          if (tinIn) drawTin(c, 785, 412, 0.8, 1, rise);
          c.globalAlpha = 0.14; c.beginPath(); c.moveTo(705, 460); c.lineTo(760, 328); c.lineTo(790, 328); c.lineTo(735, 460); c.closePath(); c.fillStyle = '#fff'; c.fill(); c.globalAlpha = 1;
          c.restore();
          rr(c, 695, 324, 180, 140, 12); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
        }
        if (lightOn) {
          c.lineWidth = 4; c.lineCap = 'round'; c.strokeStyle = 'rgba(255,170,90,0.5)';
          for (var k = 0; k < 3; k++) {
            c.beginPath();
            for (var j = 0; j <= 10; j++) { var yy = 188 - j * 5, xx = 715 + k * 70 + sin(j * 0.9 - t * 6 + k) * 6; if (j) c.lineTo(xx, yy); else c.moveTo(xx, yy); }
            c.stroke();
          }
        }
      }
      function drawKitchen(c) {
        if (kBack) c.drawImage(kBack, 0, 0, W, H);
        pose.t = t; pose.facing = 1;
        pose.move = (phase === 'stir' && stirPop > 0.25) ? 'carry' : (phase === 'mixed' || phase === 'takeout') ? 'cheer' : 'idle';
        Chars.draw(c, charId, 120, 548, 1.05, pose);
        if (kFront) c.drawImage(kFront, 0, 0, W, H);
        drawOven(c);
        var bx = BOWL_X, by = BOWL_Y, rot = 0, level = 1, mix = clamp(stirs / stirGoal, 0, 1);
        if (phase === 'drop') level = 0.3 + 0.7 * clamp(landed / goal, 0, 1);
        if (phase === 'pouring') {
          var k = pt < 0.35 ? ease(pt / 0.35) : pt < 1.3 ? 1 : 1 - ease((pt - 1.3) / 0.35);
          bx = lerp(BOWL_X, 400, k); by = lerp(BOWL_Y, 300, k); rot = 0.6 * k;
          level = 1 - clamp((pt - 0.35) / 0.95, 0, 1);
        } else if (phase !== 'drop' && phase !== 'stir' && phase !== 'mixed' && phase !== 'pour') level = 0;
        var spoon = phase === 'drop' || phase === 'stir' || phase === 'mixed' || phase === 'pour';
        drawBowl(c, bx, by, rot, level, mix, spoon);
        if (!tinIn) drawTin(c, tinX, tinY, tinS, phase === 'loading' || phase === 'unloading' ? 1 : tinFill, phase === 'unloading' ? 1 : 0);
        if (phase === 'pouring' && pt > 0.3 && pt < 1.35) {
          var lx = bx + cos(rot) * (BOWL_RX - 6), ly = by + sin(rot) * (BOWL_RX - 6), wob = sin(t * 20) * 3;
          c.lineCap = 'round';
          c.beginPath(); c.moveTo(lx, ly); c.quadraticCurveTo(570 + wob, ly + 4, 580, 428); c.lineWidth = 20; c.strokeStyle = INK; c.stroke();
          c.beginPath(); c.moveTo(lx, ly); c.quadraticCurveTo(570 + wob, ly + 4, 580, 428); c.lineWidth = 14; c.strokeStyle = batterCol; c.stroke();
        }
        if (phase === 'drop') {
          for (var q = 0; q < goal; q++) {
            var tt = (pt - q * 0.12) / 0.4;
            if (tt < 0 || tt >= 1) continue;
            var ix = BOWL_X + (q - (goal - 1) / 2) * 34, iy = lerp(-60, BOWL_Y - 10, tt * tt);
            c.drawImage(ICONS[types[q].id], ix - 28, iy - 28, 56, 56);
          }
        }
        drawParts(c); drawFloats(c);
      }

      function drawTable(c) {
        if (tableCv) c.drawImage(tableCv, 0, 0, W, H);
        var showChar = phase === 'candles' || phase === 'lighting' || phase === 'song' || phase === 'blow' || phase === 'party';
        cakeO.icing = icing >= 0 ? ICING[icing] : null; cakeO.icingK = icingT;
        cakeO.digits = showChar ? digits : null; cakeO.candleK = clamp(candleT / 0.6, 0, 1);
        cakeO.lit = litCount; cakeO.out = out; cakeO.t = t;
        cakeO.flameK = 1 - 0.75 * blowP; cakeO.lean = blowP * 0.9 + (holding ? 0.15 * sin(t * 25) : 0);
        drawCake(c, 480, 488, 1, cakeO);
        if (showChar) {
          pose.t = t; pose.facing = 1;
          pose.move = phase === 'party' ? 'cheer' : phase === 'song' ? 'dance4' : (phase === 'blow' && holding) ? 'boo' : 'idle';
          Chars.draw(c, charId, 175, 628, 1.25, pose);
          if (phase === 'blow' && holding && cakeO.wicks.length) {
            var hd = Chars.headAnchor(charId, 175, 628, 1.25, pose), mx = hd.x + hd.r * 0.9, my = hd.y + hd.r * 0.35;
            var tx = cakeO.wicks[0] - 20, ty = cakeO.wicks[1] + 10;
            c.save(); c.setLineDash([22, 16]); c.lineDashOffset = -t * 260; c.lineCap = 'round';
            for (var k = 0; k < 3; k++) {
              var off = (k - 1) * 22;
              c.beginPath(); c.moveTo(mx, my + off * 0.5); c.quadraticCurveTo((mx + tx) / 2, (my + ty) / 2 + off - 20, tx, ty + off * 0.6);
              c.lineWidth = 9; c.strokeStyle = 'rgba(44,34,30,0.25)'; c.stroke();
              c.lineWidth = 5; c.strokeStyle = 'rgba(255,255,255,0.95)'; c.stroke();
            }
            c.restore();
          }
        }
        drawParts(c);
        if (phase === 'song') {
          var b = (pt - 0.05) / (60 / SONG_BPM), line = b < LYRIC_AT[1] ? 0 : b < LYRIC_AT[2] ? 1 : b < LYRIC_AT[3] ? 2 : 3;
          var lyric = line === 2 ? 'Happy birthday dear ' + name : line === 3 ? 'Happy birthday to you!' : 'Happy birthday to you';
          rr(c, 90, 166, 780, 64, 32); c.fillStyle = 'rgba(255,255,255,0.72)'; c.fill();
          outlined(c, lyric, W / 2, 198, 40, '#FFFFFF', 740);
        } else if (phase === 'blow') {
          rr(c, 90, 166, 780, 64, 32); c.fillStyle = 'rgba(255,255,255,0.72)'; c.fill();
          outlined(c, 'Make a wish... and BLOW!', W / 2, 198, 40, '#FFFFFF', 740);
        } else if (phase === 'party') {
          var sc = easeOutBack(pt / 0.5);
          c.save(); c.translate(W / 2, 150); c.scale(sc, sc);
          rr(c, -400, -84, 800, 168, 44); c.fillStyle = 'rgba(255,255,255,0.78)'; c.fill();
          outlined(c, 'HAPPY BIRTHDAY', 0, -36, 64, '#FF5FA2', 880);
          outlined(c, name.toUpperCase() + '!', 0, 34, 60, '#FFD23F', 880);
          c.restore();
        }
        drawFloats(c);
      }

      return {
        update: update,
        draw: function (ctx) {
          ctx.lineJoin = 'round';
          if (scene === 'garden') drawGarden(ctx);
          else if (scene === 'kitchen') drawKitchen(ctx);
          else drawTable(ctx);
          if (wipe) {
            var h = wipe.dur / 2, a = wipe.t < h ? wipe.t / h : Math.max(0, 1 - (wipe.t - h) / h);
            ctx.globalAlpha = clamp(a, 0, 1); ctx.fillStyle = '#FFF3F8'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
          }
        },
        destroy: function () {
          if (music) { music.stop(); music = null; }
          if (song) { song.stop(); song = null; }
          songStart = -1;
          clearBtns();
          removeStyle();
          gardenCv = kBack = kFront = tableCv = null;
          flyers.length = 0; ents.length = 0;
        },
        getState: function () {
          var its = [];
          for (var k = 0; k < items.length; k++) its.push({ type: items[k].type, x: Math.round(items[k].x), y: Math.round(items[k].y), got: items[k].got });
          var tp2 = [];
          for (k = 0; k < 3; k++) if (tops[k]) tp2.push(TOPS[k].id);
          return {
            phase: phase, scene: scene, collected: collected, goal: goal, stirs: stirs, stirGoal: stirGoal,
            candles: digits.map(Number), lit: litCount > 0 && litCount === digits.length && !out, litCount: litCount, out: out,
            blow: Math.round(blowP * 100) / 100, icing: icing >= 0 ? ICING[icing].id : null, toppings: tp2,
            items: its, player: { x: Math.round(P.x), y: Math.round(P.y) },
            saved: !!(cakeCanvas && st.results && st.results.cake === cakeCanvas)
          };
        }
      };
    }
  });
})();
