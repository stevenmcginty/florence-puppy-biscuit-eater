/* Holiday Party - level2.js: Christmas Disco (dance, then FREEZE when the music stops).
 * Jingle Bells plays for a random 4-7 s, then stops dead with a record scratch. Press SPACE (or the FREEZE button)
 * inside the window (1.6 s, shrinking a little over the level). Keys 1-5 / Numpad 1-5 / the five buttons = five dances.
 * Goal 20 freezes (?fast=1: 3). Nothing is ever lost: too early, moving after the stop, or too slow is a comic oops.
 * Too early: a wobble and the music round starts its 4-7 s again. Moved / too slow: the round replays.
 * getState() -> { music, freezes, goal, phase, move, windowLeft, musicLeft }
 *   phase: 'ready' | 'music' | 'stop' | 'frozen' | 'oops' | 'finale' | 'done'
 */
(function () {
  'use strict';

  var GOAL = 20, FAST_GOAL = 3;
  var TAU = Math.PI * 2;
  var BPM = 184;
  var WIN0 = 1.6, WIN_SHRINK = 0.25;   // freeze window: 1.6 s at the start, 1.35 s for the last freeze
  var GRACE = 0.15;                      // a dance key this soon after the stop is ignored (it was pressed "with" the music)
  var FONT = '"Comic Sans MS", "Comic Sans", "Chalkboard SE", "Marker Felt", sans-serif';
  var BODY = '"Trebuchet MS", "Segoe UI", sans-serif';
  var INK = '#2C221E';
  var PX = 480, PY = 500, PS = 0.95;     // the player: point between the feet, and scale
  var RING_Y = 392;
  var MOVES = [
    { name: 'Shake', icon: '⚡', cls: 'pink' },
    { name: 'Spin', icon: '🌀', cls: 'sky' },
    { name: 'Jump', icon: '⭐', cls: 'mint' },
    { name: 'Wiggle', icon: '💖', cls: 'purple' },
    { name: 'Flap', icon: '🐔', cls: 'orange' }
  ];
  var PRAISE = ['Brilliant freeze!', 'Ice cold!', 'Total statue!', 'Super still!', 'Frosty!', 'Perfect freeze!'];
  var BAUBLE_COLS = ['#E63946', '#FFC93C', '#4EA8DE', '#FF5FA2', '#E8E8F0', '#8E44EC', '#2EC4B6'];
  var LIGHT_COLS = ['#FF4D4D', '#FFD23F', '#5CE17A', '#5BC0FF', '#FF7EDB'];
  var DASH = [4, 4], NODASH = [];

  // The tree (body pre-rendered) and its 20 bauble spots, filled bottom to top.
  var TX = 805, STAR_Y = 98;
  var TIERS = [[250, 432, 122], [165, 322, 92], [108, 222, 62]]; // apex y, base y, half width at the base
  var SLOTS = [[-95, 414], [-47, 418], [0, 413], [47, 418], [95, 414],
    [-62, 372], [-21, 377], [21, 372], [62, 377],
    [-60, 306], [-20, 311], [20, 306], [60, 311],
    [-36, 266], [0, 261], [36, 266],
    [-34, 206], [0, 211], [34, 206],
    [0, 168]];
  var TREE_WIRES = [[393, 92], [345, 60], [287, 66], [240, 40], [188, 36], [146, 16]]; // y, half width
  var GUESTS = [
    { k: 'snowman', x: 92, y: 522, ph: 0 },
    { k: 'elf', x: 208, y: 516, ph: 1.3 },
    { k: 'penguin', x: 326, y: 524, ph: 2.1 },
    { k: 'reindeer', x: 648, y: 520, ph: 0.7 },
    { k: 'ginger', x: 778, y: 524, ph: 1.9 }
  ];

  // Jingle Bells (public domain): bass notes per 4-beat bar, chords C C C C F C D G | C C C C F C G C
  var BASS = { C: ['C3', 'G2'], F: ['F2', 'C3'], D: ['D3', 'A2'], G: ['G2', 'D3'] };
  var CHORDS = 'CCCCFCDGCCCCFCGC';
  var FALLBACK_TUNE = [['E4', 1], ['E4', 1], ['E4', 2], ['E4', 1], ['E4', 1], ['E4', 2], ['E4', 1], ['G4', 1], ['C4', 1.5], ['D4', 0.5], ['E4', 4]];

  function toBars(notes) {
    var bars = [], cur = [], b = 0;
    for (var i = 0; i < notes.length; i++) {
      cur.push(notes[i]); b += notes[i][1];
      if (b >= 4 - 1e-6) { bars.push(cur); cur = []; b = 0; }
    }
    if (cur.length) bars.push(cur);
    return bars;
  }

  // ---------- drawing helpers ----------
  function starPath(ctx, x, y, r, rot, inner) {
    inner = inner || 0.45;
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var a = rot + i * Math.PI / 5 - Math.PI / 2, rr = i % 2 ? r * inner : r;
      if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
  }
  function heartPath(ctx, x, y, s) {
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.9);
    ctx.bezierCurveTo(x - s * 1.5, y - s * 0.1, x - s * 0.7, y - s * 1.2, x, y - s * 0.35);
    ctx.bezierCurveTo(x + s * 0.7, y - s * 1.2, x + s * 1.5, y - s * 0.1, x, y + s * 0.9);
    ctx.closePath();
  }
  function rrect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function circle(ctx, x, y, r) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); }
  function fillStroke(ctx, fill, lw) {
    ctx.fillStyle = fill; ctx.fill();
    ctx.lineWidth = lw || 4; ctx.strokeStyle = INK; ctx.stroke();
  }
  function limb(ctx, x1, y1, x2, y2, w, col) {
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.strokeStyle = INK; ctx.lineWidth = w + 7; ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke();
  }
  function bigText(ctx, text, x, y, size, fill, stroke) {
    ctx.font = 'bold ' + size + 'px ' + FONT;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(6, size * 0.16);
    ctx.strokeStyle = stroke || INK;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }

  // ---------- the room, pre-rendered once ----------
  function buildRoom(W, H, k) {
    var c = document.createElement('canvas');
    c.width = Math.round(W * k); c.height = Math.round(H * k);
    var g = c.getContext('2d');
    g.scale(k, k);
    g.lineJoin = 'round'; g.lineCap = 'round';
    var i, x, y;

    // wall: warm red with soft stripes and little gold diamonds
    var wall = g.createLinearGradient(0, 0, 0, 440);
    wall.addColorStop(0, '#5E1621'); wall.addColorStop(1, '#9E3140');
    g.fillStyle = wall; g.fillRect(0, 0, W, 440);
    g.fillStyle = 'rgba(255,220,180,0.06)';
    for (x = 0; x < W; x += 48) g.fillRect(x, 0, 20, 440);
    g.fillStyle = 'rgba(255,205,120,0.16)';
    for (y = 130, i = 0; y < 360; y += 58, i++) {
      for (x = 34 + (i % 2) * 24; x < W; x += 48) {
        g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x + 5, y); g.lineTo(x, y + 6); g.lineTo(x - 5, y); g.closePath(); g.fill();
      }
    }
    // lower panel, rail and skirting
    g.fillStyle = '#4A101A'; g.fillRect(0, 366, W, 70);
    g.fillStyle = 'rgba(255,255,255,0.05)';
    for (x = 14; x < W; x += 120) { rrect(g, x, 378, 96, 46, 6); g.fill(); }
    g.fillStyle = '#E2B868'; g.fillRect(0, 360, W, 8);
    g.fillStyle = '#331A12'; g.fillRect(0, 432, W, 16);

    // floor: wooden boards
    var fl = g.createLinearGradient(0, 446, 0, H);
    fl.addColorStop(0, '#9A5E30'); fl.addColorStop(1, '#C88A50');
    g.fillStyle = fl; g.fillRect(0, 446, W, H - 446);
    g.strokeStyle = 'rgba(60,30,10,0.35)'; g.lineWidth = 2;
    var rows = [446, 468, 494, 524, 558, 596, 640];
    for (i = 0; i < rows.length - 1; i++) {
      g.beginPath(); g.moveTo(0, rows[i]); g.lineTo(W, rows[i]); g.stroke();
      for (x = (i % 2) * 90 + 40; x < W; x += 180) { g.beginPath(); g.moveTo(x, rows[i]); g.lineTo(x, rows[i + 1]); g.stroke(); }
    }

    // window with a snowy night outside (the falling snow is drawn live)
    var sky = g.createLinearGradient(0, 132, 0, 316);
    sky.addColorStop(0, '#0B1F4A'); sky.addColorStop(1, '#3A63A8');
    g.fillStyle = sky; g.fillRect(66, 132, 168, 184);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    for (i = 0; i < 14; i++) { circle(g, 72 + (i * 53) % 156, 140 + (i * 37) % 80, i % 3 ? 1.2 : 1.8); g.fill(); }
    g.fillStyle = '#FFF6C9'; circle(g, 204, 162, 15); g.fill();
    g.fillStyle = '#16305F'; circle(g, 212, 156, 13); g.fill();
    // rooftops
    g.fillStyle = '#18264A';
    g.beginPath(); g.moveTo(66, 316); g.lineTo(66, 262); g.lineTo(104, 236); g.lineTo(142, 262); g.lineTo(142, 280);
    g.lineTo(170, 256); g.lineTo(204, 280); g.lineTo(204, 268); g.lineTo(234, 248); g.lineTo(234, 316); g.closePath(); g.fill();
    g.fillStyle = '#FFE08A'; g.fillRect(96, 272, 14, 14); g.fillRect(178, 288, 12, 12);
    g.fillStyle = '#F4F8FF';
    g.beginPath(); g.moveTo(66, 266); g.lineTo(104, 240); g.lineTo(142, 266); g.lineTo(142, 260); g.lineTo(104, 233); g.lineTo(66, 259); g.fill();
    g.beginPath(); g.moveTo(142, 284); g.lineTo(170, 260); g.lineTo(204, 284); g.lineTo(204, 278); g.lineTo(170, 253); g.lineTo(142, 278); g.fill();
    g.beginPath(); g.ellipse(150, 318, 100, 14, 0, 0, TAU); g.fill();
    // frame + sill
    g.lineWidth = 14; g.strokeStyle = '#F4E9D8'; g.strokeRect(59, 125, 182, 198);
    g.lineWidth = 3; g.strokeStyle = INK; g.strokeRect(52, 118, 196, 212); g.strokeRect(66, 132, 168, 184);
    g.fillStyle = '#F4E9D8'; rrect(g, 40, 326, 220, 16, 4); g.fill(); g.lineWidth = 3; g.stroke();
    // curtains + rod
    for (i = 0; i < 2; i++) {
      var cx = i ? 252 : 48, dir = i ? 1 : -1;
      g.fillStyle = '#B3122E';
      g.beginPath(); g.moveTo(cx - 26 * dir, 106); g.lineTo(cx + 22 * dir, 106);
      g.quadraticCurveTo(cx + 2 * dir, 230, cx + 16 * dir, 356); g.lineTo(cx - 26 * dir, 356); g.closePath();
      g.fill(); g.lineWidth = 3; g.strokeStyle = INK; g.stroke();
      g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(cx - 10 * dir, 112); g.lineTo(cx - 12 * dir, 350); g.stroke();
      g.fillStyle = '#FFC93C'; rrect(g, cx - 24, 232, 48, 10, 5); g.fill(); g.lineWidth = 2; g.strokeStyle = INK; g.stroke();
    }
    g.fillStyle = '#FFC93C'; rrect(g, 14, 100, 272, 9, 4); g.fill(); g.lineWidth = 2.5; g.strokeStyle = INK; g.stroke();
    circle(g, 14, 104, 8); fillStroke(g, '#FFC93C', 2.5); circle(g, 286, 104, 8); fillStroke(g, '#FFC93C', 2.5);

    // wreath
    g.fillStyle = '#1C6B35'; circle(g, 600, 205, 40); g.fill();
    g.fillStyle = '#5E1621'; circle(g, 600, 205, 20); g.fill();
    for (i = 0; i < 16; i++) {
      var a = i / 16 * TAU;
      g.fillStyle = i % 2 ? '#2A8F49' : '#16582B';
      circle(g, 600 + Math.cos(a) * 30, 205 + Math.sin(a) * 30, 12); g.fill();
    }
    g.fillStyle = '#E63946';
    for (i = 0; i < 6; i++) { a = i / 6 * TAU + 0.3; circle(g, 600 + Math.cos(a) * 31, 205 + Math.sin(a) * 31, 4.5); g.fill(); }
    g.fillStyle = '#E63946';
    g.beginPath(); g.ellipse(588, 240, 13, 8, -0.4, 0, TAU); g.fill(); g.lineWidth = 2.5; g.strokeStyle = INK; g.stroke();
    g.beginPath(); g.ellipse(612, 240, 13, 8, 0.4, 0, TAU); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(596, 244); g.lineTo(588, 268); g.moveTo(604, 244); g.lineTo(612, 268); g.lineWidth = 6; g.strokeStyle = '#E63946'; g.stroke();
    circle(g, 600, 241, 6); fillStroke(g, '#C21E2E', 2.5);

    // the fairy-light wire along the top (the bulbs are drawn live)
    g.strokeStyle = '#1E3B1E'; g.lineWidth = 3;
    g.beginPath();
    for (x = 0; x <= W; x += 8) { y = 70 + 24 * Math.sin(Math.PI * ((x % 190) / 190)); if (x) g.lineTo(x, y); else g.moveTo(x, y); }
    g.stroke();

    // rug
    g.fillStyle = '#8E1426'; g.beginPath(); g.ellipse(480, 512, 252, 46, 0, 0, TAU); g.fill();
    g.strokeStyle = '#FFC93C'; g.lineWidth = 5; g.beginPath(); g.ellipse(480, 512, 236, 38, 0, 0, TAU); g.stroke();
    g.fillStyle = '#1C6B35'; g.beginPath(); g.ellipse(480, 512, 214, 30, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.5)';
    for (i = 0; i < 18; i++) { a = i / 18 * TAU; circle(g, 480 + Math.cos(a) * 186, 512 + Math.sin(a) * 22, 3); g.fill(); }

    // tree: pot, tiers, light wires
    g.fillStyle = '#6B3E1E'; g.fillRect(TX - 14, 420, 28, 20);
    g.beginPath(); g.moveTo(TX - 38, 430); g.lineTo(TX + 38, 430); g.lineTo(TX + 28, 478); g.lineTo(TX - 28, 478); g.closePath();
    fillStroke(g, '#C21E2E', 4);
    g.fillStyle = '#FFC93C'; g.fillRect(TX - 34, 446, 68, 8);
    for (i = 0; i < TIERS.length; i++) {
      var T = TIERS[i], top = T[0], base = T[1], hw = T[2];
      g.beginPath();
      g.moveTo(TX, top);
      g.lineTo(TX + hw, base);
      var n = 5, step = hw * 2 / n;
      for (var s = 0; s < n; s++) {
        var x1 = TX + hw - step * s, x2 = x1 - step;
        g.quadraticCurveTo((x1 + x2) / 2, base + 12, x2, base);
      }
      g.closePath();
      fillStroke(g, i % 2 ? '#1F8442' : '#18733A', 4);
      g.fillStyle = 'rgba(0,0,0,0.13)';
      g.beginPath(); g.moveTo(TX, top + 6); g.lineTo(TX + hw - 6, base - 2); g.lineTo(TX + hw * 0.35, base + 4); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.beginPath(); g.moveTo(TX - 4, top + 10); g.lineTo(TX - hw * 0.75, base - 6); g.lineTo(TX - hw * 0.45, base - 6); g.closePath(); g.fill();
    }
    g.strokeStyle = 'rgba(20,40,20,0.8)'; g.lineWidth = 2;
    for (i = 0; i < TREE_WIRES.length; i++) {
      var wy = TREE_WIRES[i][0], wh = TREE_WIRES[i][1];
      g.beginPath(); g.moveTo(TX - wh, wy - 6); g.quadraticCurveTo(TX, wy + 12, TX + wh, wy - 6); g.stroke();
    }

    // presents
    var P = [[690, 486, 62, 46, '#E63946', '#FFC93C'], [748, 492, 50, 34, '#2EC4B6', '#E63946'], [842, 490, 52, 38, '#8E44EC', '#FFC93C'],
      [896, 488, 46, 50, '#4EA8DE', '#FFFFFF'], [668, 496, 34, 26, '#FFC93C', '#1C6B35']];
    for (i = 0; i < P.length; i++) {
      var p = P[i], px = p[0], py = p[1] - p[3], pw = p[2], ph = p[3];
      rrect(g, px, py, pw, ph, 4); fillStroke(g, p[4], 3.5);
      g.fillStyle = p[5];
      g.fillRect(px + pw / 2 - 5, py, 10, ph); g.fillRect(px, py + ph * 0.4 - 4, pw, 8);
      g.strokeStyle = INK; g.lineWidth = 2.5;
      g.beginPath(); g.ellipse(px + pw / 2 - 10, py - 6, 10, 7, -0.5, 0, TAU); g.fillStyle = p[5]; g.fill(); g.stroke();
      g.beginPath(); g.ellipse(px + pw / 2 + 10, py - 6, 10, 7, 0.5, 0, TAU); g.fill(); g.stroke();
      circle(g, px + pw / 2, py - 2, 5); g.fill(); g.stroke();
    }
    return c;
  }

  // ---------- party guests (cute, bop on the beat) ----------
  function drawGuest(ctx, kind, x, y, hop, sq, arm, rot, gt) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.beginPath(); ctx.ellipse(0, 0, 34 * (1 - Math.min(0.4, hop / 80)), 7, 0, 0, TAU); ctx.fill();
    ctx.translate(0, -hop);
    if (rot) ctx.rotate(rot);
    ctx.scale(1 + sq, 1 - sq);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    var up = arm * 18;
    switch (kind) {
      case 'snowman':
        ctx.strokeStyle = '#6B3E1E'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(-24, -60); ctx.lineTo(-50, -70 - up); ctx.lineTo(-58, -78 - up); ctx.moveTo(-46, -68 - up); ctx.lineTo(-52, -58 - up);
        ctx.moveTo(24, -60); ctx.lineTo(50, -70 + up); ctx.lineTo(58, -78 + up); ctx.moveTo(46, -68 + up); ctx.lineTo(52, -58 + up); ctx.stroke();
        circle(ctx, 0, -34, 34); fillStroke(ctx, '#FFFFFF');
        circle(ctx, 0, -86, 24); fillStroke(ctx, '#FFFFFF');
        ctx.fillStyle = INK;
        circle(ctx, 0, -44, 3.5); ctx.fill(); circle(ctx, 0, -30, 3.5); ctx.fill(); circle(ctx, 0, -16, 3.5); ctx.fill();
        rrect(ctx, -25, -68, 50, 12, 6); fillStroke(ctx, '#E63946', 3);
        rrect(ctx, 8, -62, 11, 24, 4); fillStroke(ctx, '#E63946', 3);
        rrect(ctx, -18, -134, 36, 30, 3); fillStroke(ctx, '#2C2C3A', 3);
        rrect(ctx, -27, -107, 54, 7, 3); fillStroke(ctx, '#2C2C3A', 3);
        ctx.fillStyle = '#E63946'; ctx.fillRect(-16, -114, 32, 6);
        ctx.fillStyle = INK; circle(ctx, -8, -92, 3); ctx.fill(); circle(ctx, 8, -92, 3); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-1, -86); ctx.lineTo(22, -82); ctx.lineTo(-1, -79); ctx.closePath(); fillStroke(ctx, '#FF8A1F', 2);
        ctx.beginPath(); ctx.arc(0, -82, 10, 0.25 * Math.PI, 0.75 * Math.PI); ctx.lineWidth = 2.5; ctx.strokeStyle = INK; ctx.stroke();
        break;
      case 'elf':
        limb(ctx, -9, -30, -10, -6, 9, '#E63946'); limb(ctx, 9, -30, 10, -6, 9, '#E63946');
        ctx.beginPath(); ctx.ellipse(-14, -3, 11, 5, 0, 0, TAU); fillStroke(ctx, '#2E9E4E', 3);
        ctx.beginPath(); ctx.ellipse(14, -3, 11, 5, 0, 0, TAU); fillStroke(ctx, '#2E9E4E', 3);
        limb(ctx, -20, -64, -38, -50 - up * 1.2, 8, '#2E9E4E'); limb(ctx, 20, -64, 38, -50 + up * 1.2, 8, '#2E9E4E');
        circle(ctx, -38, -50 - up * 1.2, 6); fillStroke(ctx, '#FFD9B8', 3); circle(ctx, 38, -50 + up * 1.2, 6); fillStroke(ctx, '#FFD9B8', 3);
        rrect(ctx, -24, -76, 48, 48, 14); fillStroke(ctx, '#2E9E4E');
        ctx.fillStyle = INK; ctx.fillRect(-24, -46, 48, 7);
        ctx.fillStyle = '#FFC93C'; ctx.fillRect(-6, -48, 12, 11);
        ctx.beginPath(); ctx.moveTo(-18, -98); ctx.lineTo(-34, -108); ctx.lineTo(-20, -86); ctx.closePath(); fillStroke(ctx, '#FFD9B8', 3);
        ctx.beginPath(); ctx.moveTo(18, -98); ctx.lineTo(34, -108); ctx.lineTo(20, -86); ctx.closePath(); fillStroke(ctx, '#FFD9B8', 3);
        circle(ctx, 0, -94, 22); fillStroke(ctx, '#FFD9B8');
        ctx.beginPath(); ctx.moveTo(-24, -106); ctx.lineTo(24, -106); ctx.quadraticCurveTo(14, -134, 30, -150); ctx.quadraticCurveTo(-4, -140, -24, -106); ctx.closePath();
        fillStroke(ctx, '#2E9E4E', 3.5);
        circle(ctx, 30, -150, 6); fillStroke(ctx, '#FFC93C', 2.5);
        rrect(ctx, -27, -112, 54, 10, 5); fillStroke(ctx, '#FFFFFF', 3);
        ctx.fillStyle = 'rgba(255,95,162,0.45)'; circle(ctx, -12, -86, 5); ctx.fill(); circle(ctx, 12, -86, 5); ctx.fill();
        ctx.fillStyle = INK; circle(ctx, -7, -96, 3); ctx.fill(); circle(ctx, 7, -96, 3); ctx.fill();
        ctx.beginPath(); ctx.arc(0, -88, 8, 0.2 * Math.PI, 0.8 * Math.PI); ctx.lineWidth = 2.5; ctx.strokeStyle = INK; ctx.stroke();
        break;
      case 'reindeer':
        limb(ctx, -12, -28, -13, -4, 10, '#7A4A24'); limb(ctx, 12, -28, 13, -4, 10, '#7A4A24');
        ctx.fillStyle = INK; rrect(ctx, -20, -8, 14, 8, 3); ctx.fill(); rrect(ctx, 6, -8, 14, 8, 3); ctx.fill();
        limb(ctx, -22, -58, -36, -44 - up, 8, '#9A6234'); limb(ctx, 22, -58, 36, -44 + up, 8, '#9A6234');
        ctx.beginPath(); ctx.ellipse(0, -46, 30, 27, 0, 0, TAU); fillStroke(ctx, '#9A6234');
        ctx.fillStyle = '#D9A86C'; ctx.beginPath(); ctx.ellipse(0, -40, 17, 16, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#6B3E1E'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(-10, -106); ctx.lineTo(-22, -132); ctx.moveTo(-17, -122); ctx.lineTo(-33, -126); ctx.moveTo(-20, -128); ctx.lineTo(-16, -142);
        ctx.moveTo(10, -106); ctx.lineTo(22, -132); ctx.moveTo(17, -122); ctx.lineTo(33, -126); ctx.moveTo(20, -128); ctx.lineTo(16, -142); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(-22, -100, 10, 5, -0.5, 0, TAU); fillStroke(ctx, '#9A6234', 3);
        ctx.beginPath(); ctx.ellipse(22, -100, 10, 5, 0.5, 0, TAU); fillStroke(ctx, '#9A6234', 3);
        ctx.beginPath(); ctx.ellipse(0, -90, 21, 20, 0, 0, TAU); fillStroke(ctx, '#9A6234');
        ctx.fillStyle = '#D9A86C'; ctx.beginPath(); ctx.ellipse(0, -79, 13, 9, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = INK; circle(ctx, -8, -95, 3); ctx.fill(); circle(ctx, 8, -95, 3); ctx.fill();
        ctx.fillStyle = 'rgba(255,60,60,' + (0.25 + 0.2 * Math.sin(gt * 5)) + ')'; circle(ctx, 0, -83, 11); ctx.fill();
        circle(ctx, 0, -83, 6.5); fillStroke(ctx, '#FF2D2D', 2.5);
        ctx.fillStyle = '#fff'; circle(ctx, -2, -85, 2); ctx.fill();
        break;
      case 'penguin':
        ctx.beginPath(); ctx.ellipse(-12, -3, 11, 5, 0, 0, TAU); fillStroke(ctx, '#FF9A2E', 3);
        ctx.beginPath(); ctx.ellipse(12, -3, 11, 5, 0, 0, TAU); fillStroke(ctx, '#FF9A2E', 3);
        ctx.beginPath(); ctx.ellipse(-29, -52, 8, 22, 0.5 + arm * 0.6, 0, TAU); fillStroke(ctx, '#2B2B3A', 3);
        ctx.beginPath(); ctx.ellipse(29, -52, 8, 22, -0.5 - arm * 0.6, 0, TAU); fillStroke(ctx, '#2B2B3A', 3);
        ctx.beginPath(); ctx.ellipse(0, -48, 30, 46, 0, 0, TAU); fillStroke(ctx, '#2B2B3A');
        ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.ellipse(0, -40, 20, 34, 0, 0, TAU); ctx.fill();
        circle(ctx, -9, -76, 6); ctx.fill(); circle(ctx, 9, -76, 6); ctx.fill();
        ctx.fillStyle = INK; circle(ctx, -8, -76, 3); ctx.fill(); circle(ctx, 8, -76, 3); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-7, -68); ctx.lineTo(7, -68); ctx.lineTo(0, -59); ctx.closePath(); fillStroke(ctx, '#FF9A2E', 2);
        ctx.fillStyle = 'rgba(255,95,162,0.5)'; circle(ctx, -16, -66, 4); ctx.fill(); circle(ctx, 16, -66, 4); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-22, -88); ctx.quadraticCurveTo(-2, -132, 32, -112); ctx.lineTo(20, -88); ctx.closePath(); fillStroke(ctx, '#E63946', 3.5);
        rrect(ctx, -26, -93, 52, 10, 5); fillStroke(ctx, '#FFFFFF', 3);
        circle(ctx, 32, -112, 6); fillStroke(ctx, '#FFFFFF', 2.5);
        break;
      default: // gingerbread friend
        limb(ctx, -10, -34, -17, -7, 15, '#C27A3A'); limb(ctx, 10, -34, 17, -7, 15, '#C27A3A');
        limb(ctx, -14, -60, -36, -66 - up, 14, '#C27A3A'); limb(ctx, 14, -60, 36, -66 + up, 14, '#C27A3A');
        rrect(ctx, -19, -74, 38, 46, 14); fillStroke(ctx, '#C27A3A');
        circle(ctx, 0, -92, 21); fillStroke(ctx, '#C27A3A');
        ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-34, -72 - up); ctx.lineTo(-30, -60 - up); ctx.moveTo(34, -72 + up); ctx.lineTo(30, -60 + up);
        ctx.moveTo(-22, -12); ctx.lineTo(-12, -10); ctx.moveTo(22, -12); ctx.lineTo(12, -10);
        ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -88, 9, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
        ctx.fillStyle = '#E63946'; circle(ctx, 0, -60, 4.5); ctx.fill();
        ctx.fillStyle = '#2EC4B6'; circle(ctx, 0, -46, 4.5); ctx.fill();
        ctx.fillStyle = INK; circle(ctx, -7, -96, 3); ctx.fill(); circle(ctx, 7, -96, 3); ctx.fill();
        ctx.fillStyle = 'rgba(255,95,162,0.5)'; circle(ctx, -13, -86, 4); ctx.fill(); circle(ctx, 13, -86, 4); ctx.fill();
    }
    ctx.restore();
  }

  Party.registerLevel(2, {
    title: 'Christmas Disco',
    holiday: 'christmas',
    intro: ['Press 1-5 (or tap the buttons) to dance!', 'When the music stops, press SPACE to FREEZE!'],
    create: function (host) {
      var W = host.W, H = host.H, A = host.Audio, Chars = host.Chars;
      var goal = host.debug.fast ? FAST_GOAL : GOAL;
      var charId = host.state.charId;
      var name = host.state.name || (Chars && Chars.info[charId] ? Chars.info[charId].name : 'You');
      var touch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

      var tune = (A && A.tunes && A.tunes.jingle) || FALLBACK_TUNE;
      var bars = toBars(tune);

      var room = buildRoom(W, H, Math.max(1, host.canvas.width / W));

      // game state
      var phase = 'ready', phaseT = 0, readyLen = 1.4, round = 0;
      var freezes = 0, shown = 0, clock = 0;
      var musicLeft = 0, musicT = 0, winLen = WIN0, winLeft = 0, earlyCool = 0;
      var barPos = 0, startBar = 0, melH = null, bassH = null, endH = null;
      var beat = 0, danceT = 0, move = -1, moveIdle = 0, wob = 0, holdT = 0;
      var praise = PRAISE[0], burstIx = 0;
      var flyT = -1, FLY = 0.6;
      var popAge = new Float32Array(SLOTS.length);
      var pose = { move: 'idle', t: 0, facing: 1 };

      // fairy-light bulb spots along the top wire, and on the tree
      var bulbs = [];
      for (var bx = 12; bx < W; bx += 38) bulbs.push([bx, 70 + 24 * Math.sin(Math.PI * ((bx % 190) / 190)) + 9]);
      var tbulbs = [];
      for (var wi = 0; wi < TREE_WIRES.length; wi++) {
        var wy = TREE_WIRES[wi][0], wh = TREE_WIRES[wi][1];
        for (var tx = -wh + 8; tx <= wh - 8; tx += 22) {
          var u = (tx + wh) / (2 * wh);
          tbulbs.push([TX + tx, (1 - u) * (1 - u) * (wy - 6) + 2 * u * (1 - u) * (wy + 12) + u * u * (wy - 6) + 5]);
        }
      }
      // which of the 20 spots each freeze fills (fast mode spreads its 3 over the whole tree)
      function slotOf(j) { return goal >= SLOTS.length ? j : (goal > 1 ? Math.round(j * (SLOTS.length - 1) / (goal - 1)) : 0); }
      var slotCount = Math.min(goal, SLOTS.length);

      // ---------- particles ----------
      var parts = [], pix = 0;
      for (var pi = 0; pi < 240; pi++) parts.push({ on: false, k: '', x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, c: '#fff', s: 6, rot: 0, vr: 0, a: 0, r: 0, va: 0, ox: 0, oy: 0 });
      function R() { return Math.random(); } // looks only; game timing uses host.rand()
      function spawn(k, x, y, vx, vy, life, c, s) {
        var p = parts[pix]; pix = (pix + 1) % parts.length;
        p.on = true; p.k = k; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = p.max = life; p.c = c; p.s = s;
        p.rot = R() * TAU; p.vr = (R() - 0.5) * 8; p.a = 0; p.r = 0; p.va = 0; p.ox = x; p.oy = y;
        return p;
      }
      function burst(i) {
        var cx = PX, cy = PY - 110 * PS, n, p, a, sp;
        if (i === 0) { // shake: zig-zag shake lines + a pop of yellow stars
          spawn('zap', cx - 78, cy - 10, 0, 0, 0.35, '#FFE14D', 22); spawn('zap', cx + 78, cy - 10, 0, 0, 0.35, '#FFE14D', 22);
          spawn('zap', cx - 70, cy + 40, 0, 0, 0.3, '#FFFFFF', 16); spawn('zap', cx + 70, cy + 40, 0, 0, 0.3, '#FFFFFF', 16);
          for (n = 0; n < 12; n++) { a = R() * TAU; sp = 220 + R() * 180; spawn('star', cx, cy, Math.cos(a) * sp, Math.sin(a) * sp - 60, 0.7, n % 2 ? '#FFD23F' : '#FFF2A8', 8 + R() * 5); }
        } else if (i === 1) { // spin: a whirl of snowflakes
          for (n = 0; n < 14; n++) {
            p = spawn('flake', cx, cy, 0, 0, 0.95, n % 3 ? '#BDEBFF' : '#FFFFFF', 7 + R() * 4);
            p.a = n / 14 * TAU; p.r = 26; p.va = 7;
          }
        } else if (i === 2) { // jump: boing ring at the feet + stars shooting up
          spawn('ring', PX, PY, 0, 0, 0.5, '#FFFFFF', 20);
          for (n = 0; n < 10; n++) spawn('star', cx + (R() - 0.5) * 60, PY - 20, (R() - 0.5) * 240, -380 - R() * 260, 0.9, n % 2 ? '#FFC93C' : '#FFFFFF', 7 + R() * 6);
        } else if (i === 3) { // wiggle: floating hearts
          for (n = 0; n < 8; n++) { p = spawn('heart', cx + (n % 2 ? 1 : -1) * (40 + R() * 40), cy - 10 + R() * 50, 0, -70 - R() * 60, 1.3, n % 3 ? '#FF5FA2' : '#E63946', 9 + R() * 5); p.a = R() * TAU; }
        } else { // flap: feathers flying out to the sides
          for (n = 0; n < 10; n++) { var d = n % 2 ? 1 : -1; spawn('feather', cx + d * 50, cy - 10, d * (160 + R() * 160), -60 - R() * 120, 1.4, n % 3 ? '#FFFFFF' : '#FFE3B0', 10 + R() * 4); }
        }
      }
      function sparkle(x, y, n, col) {
        for (var k = 0; k < n; k++) { var a = R() * TAU, sp = 60 + R() * 160; spawn('star', x, y, Math.cos(a) * sp, Math.sin(a) * sp - 40, 0.6, col || '#FFF2A8', 5 + R() * 4); }
      }
      function updateParts(dt) {
        for (var i = 0; i < parts.length; i++) {
          var p = parts[i];
          if (!p.on) continue;
          p.life -= dt;
          if (p.life <= 0) { p.on = false; continue; }
          switch (p.k) {
            case 'flake': p.a += p.va * dt; p.r += 130 * dt; p.x = p.ox + Math.cos(p.a) * p.r; p.y = p.oy + Math.sin(p.a) * p.r * 0.75; p.rot += 4 * dt; break;
            case 'heart': p.x += Math.sin(p.life * 7 + p.a) * 50 * dt; p.y += p.vy * dt; break;
            case 'feather': p.vx *= (1 - 1.8 * dt); p.vy += 140 * dt; p.vy *= (1 - 1.2 * dt); p.x += p.vx * dt; p.y += p.vy * dt; p.rot = Math.sin(p.life * 6) * 0.8; break;
            case 'ring': p.s += 260 * dt; break;
            case 'zap': break;
            default: p.vy += 420 * dt; p.vx *= (1 - 1.5 * dt); p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
          }
        }
      }
      function drawParts(ctx) {
        for (var i = 0; i < parts.length; i++) {
          var p = parts[i];
          if (!p.on) continue;
          var al = Math.min(1, p.life / p.max * 1.6);
          ctx.globalAlpha = al;
          switch (p.k) {
            case 'flake':
              ctx.strokeStyle = p.c; ctx.lineWidth = 2.5;
              ctx.beginPath();
              for (var k = 0; k < 3; k++) {
                var a = p.rot + k * Math.PI / 3, dx = Math.cos(a) * p.s, dy = Math.sin(a) * p.s;
                ctx.moveTo(p.x - dx, p.y - dy); ctx.lineTo(p.x + dx, p.y + dy);
              }
              ctx.stroke();
              break;
            case 'heart': heartPath(ctx, p.x, p.y, p.s); ctx.fillStyle = p.c; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke(); break;
            case 'feather':
              ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
              ctx.beginPath(); ctx.ellipse(0, 0, p.s * 0.45, p.s, 0, 0, TAU); ctx.fillStyle = p.c; ctx.fill();
              ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(44,34,30,0.6)'; ctx.stroke();
              ctx.beginPath(); ctx.moveTo(0, -p.s); ctx.lineTo(0, p.s * 1.3); ctx.stroke();
              ctx.restore();
              break;
            case 'ring':
              ctx.beginPath(); ctx.ellipse(p.x, p.y, p.s, p.s * 0.28, 0, 0, TAU); ctx.lineWidth = 5; ctx.strokeStyle = p.c; ctx.stroke(); break;
            case 'zap':
              ctx.beginPath(); ctx.moveTo(p.x - 6, p.y - p.s); ctx.lineTo(p.x + 6, p.y - p.s / 3); ctx.lineTo(p.x - 6, p.y + p.s / 3); ctx.lineTo(p.x + 6, p.y + p.s);
              ctx.lineWidth = 5; ctx.strokeStyle = p.c; ctx.stroke(); break;
            default: starPath(ctx, p.x, p.y, p.s, p.rot); ctx.fillStyle = p.c; ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
      }

      // ---------- sounds per dance ----------
      function note(f, d, o) { if (A) A.note(f, d, o); }
      function sfx(n) { if (A) A.sfx(n); }
      function danceSound(i) {
        var k;
        if (i === 0) { for (k = 0; k < 6; k++) note(2400 + (k % 3) * 420, 0.06, { type: 'square', vol: 0.035, when: k * 0.04 }); }
        else if (i === 1) note(380, 0.4, { type: 'sine', vol: 0.18, slide: 1500 });
        else if (i === 2) { note(200, 0.28, { type: 'square', vol: 0.07, slide: 900 }); note(1046.5, 0.12, { type: 'triangle', vol: 0.12, when: 0.18 }); }
        else if (i === 3) { note(660, 0.11, { type: 'triangle', vol: 0.18 }); note(554, 0.11, { type: 'triangle', vol: 0.18, when: 0.1 }); note(660, 0.14, { type: 'triangle', vol: 0.18, when: 0.2 }); }
        else { note(900, 0.09, { type: 'sine', vol: 0.15, slide: 1700 }); note(900, 0.09, { type: 'sine', vol: 0.15, slide: 1700, when: 0.12 }); }
      }

      // ---------- music ----------
      function stopTune() {
        if (melH) { melH.stop(); melH = null; }
        if (bassH) { bassH.stop(); bassH = null; }
      }
      function startMusic() {
        phase = 'music'; phaseT = 0; round++;
        musicLeft = 4 + host.rand() * 3;
        musicT = 0; beat = 0;
        startBar = barPos % bars.length;
        var mel = [], bass = [];
        for (var k = 0; k < bars.length; k++) {
          var bi = (startBar + k) % bars.length, bar = bars[bi], ch = BASS[CHORDS.charAt(bi % CHORDS.length)] || BASS.C;
          for (var j = 0; j < bar.length; j++) mel.push(bar[j]);
          bass.push([ch[0], 1], [ch[1], 1], [ch[0], 1], [ch[1], 1]);
        }
        stopTune();
        if (A && A.melody) {
          melH = A.melody(mel, { bpm: BPM, type: 'square', vol: 0.075, loop: true });
          bassH = A.melody(bass, { bpm: BPM, type: 'triangle', vol: 0.2, loop: true });
        }
      }
      function stopMusic() {
        stopTune();
        sfx('scratch');
        barPos = startBar + Math.floor(musicT * BPM / 60 / 4) + 1;
        phase = 'stop'; phaseT = 0;
        winLen = WIN0 - WIN_SHRINK * (goal > 1 ? freezes / (goal - 1) : 0);
        winLeft = winLen;
        host.shake(3, 0.15);
        styleFreezeBtn(true);
      }

      // ---------- player actions ----------
      function dance(i) {
        if (phase === 'stop') {
          if (phaseT < GRACE) return;
          fail('moved');
          return;
        }
        if (phase !== 'music' && phase !== 'ready') return;
        if (move !== i) danceT = 0;
        move = i; moveIdle = 0;
        burst(i); danceSound(i);
      }
      function freezePress() {
        if (phase === 'stop') { success(); return; }
        if (phase === 'music' && earlyCool <= 0) { // too early: comic wobble, the music round starts again
          earlyCool = 0.45; wob = 0.7;
          musicLeft = 4 + host.rand() * 3;
          sfx('oops'); host.toast('Too early!', 1000); host.shake(4, 0.2);
        }
      }
      function success() {
        freezes++;
        phase = 'frozen'; phaseT = 0; holdT = 0;
        praise = PRAISE[(freezes * 7 + Math.floor(clock)) % PRAISE.length];
        sfx('ding');
        host.hud({ label: 'Freezes', value: freezes, total: goal });
        host.confetti(PX, 300, 30);
        for (var n = 0; n < 12; n++) { var p = spawn('flake', PX, PY - 110 * PS, 0, 0, 0.8, '#BDEBFF', 8); p.a = n / 12 * TAU; p.r = 70; p.va = 2; }
        flyT = 0;
        styleFreezeBtn(false);
      }
      function fail(kind) {
        phase = 'oops'; phaseT = 0; wob = 0.9;
        sfx('oops');
        host.toast(kind === 'moved' ? 'You moved!' : 'Too slow!', 1200);
        if (kind === 'moved') host.shake(6, 0.25);
        styleFreezeBtn(false);
      }
      function startFinale() {
        phase = 'finale'; phaseT = 0; burstIx = 0;
        sfx('tada');
        if (A && A.melody) endH = A.melody([].concat(bars[12] || [], bars[13] || [], bars[14] || [], bars[15] || []), { bpm: BPM + 16, type: 'square', vol: 0.07 });
      }

      // ---------- buttons (and the keys 1-5 / Numpad 1-5 / SPACE) ----------
      function twoLine(b, top, bottom, s1, s2) {
        b.textContent = '';
        var a = document.createElement('span'), c = document.createElement('span');
        a.textContent = top; a.style.fontSize = s1 + 'px'; a.style.lineHeight = '1.05';
        c.textContent = bottom; c.style.fontSize = s2 + 'px'; c.style.lineHeight = '1.05'; c.style.opacity = '0.92';
        b.appendChild(a); b.appendChild(c);
      }
      MOVES.forEach(function (m, i) {
        var b = host.button({
          label: m.name, x: 14 + i * 120, y: 538, w: 110, h: 92, cls: m.cls,
          keys: ['Digit' + (i + 1), 'Numpad' + (i + 1)],
          onPress: function () { dance(i); }
        });
        twoLine(b, (i + 1) + ' ' + m.icon, m.name, 28, 20);
        b.setAttribute('data-l2', 'd' + (i + 1));
        b.setAttribute('aria-label', 'Dance ' + (i + 1) + ': ' + m.name);
      });
      var freezeBtn = host.button({ label: 'FREEZE!', x: 626, y: 534, w: 320, h: 96, cls: 'big', keys: ['Space'], onPress: freezePress });
      twoLine(freezeBtn, '❄ FREEZE!', touch ? 'tap when the music stops' : 'SPACE', 38, 18);
      freezeBtn.setAttribute('data-l2', 'freeze');
      function styleFreezeBtn(on) {
        freezeBtn.style.background = on ? '#8FE0FF' : '';
        freezeBtn.style.color = on ? '#0B2F55' : '';
      }

      host.hud({ label: 'Freezes', value: 0, total: goal });

      // ---------- update ----------
      function update(dt) {
        clock += dt; phaseT += dt;
        updateParts(dt);
        if (wob > 0) wob = Math.max(0, wob - dt);
        if (earlyCool > 0) earlyCool -= dt;
        for (var j = 0; j < shown; j++) popAge[j] += dt;
        if (flyT >= 0) {
          flyT += dt;
          if (flyT >= FLY) {
            flyT = -1;
            if (shown < freezes && shown < slotCount) {
              popAge[shown] = 0;
              var s = SLOTS[slotOf(shown)];
              sparkle(TX + s[0], s[1], 8);
              shown++;
              sfx('pop');
            }
          }
        }
        switch (phase) {
          case 'ready':
            danceT += dt; moveIdle += dt;
            if (moveIdle > 1.2) move = -1;
            if (phaseT >= readyLen) startMusic();
            break;
          case 'music':
            musicT += dt; danceT += dt; moveIdle += dt;
            beat = musicT * BPM / 60;
            if (moveIdle > 1.2) move = -1;
            musicLeft -= dt;
            if (musicLeft <= 0) stopMusic();
            break;
          case 'stop':
            winLeft -= dt;
            if (winLeft <= 0) { winLeft = 0; fail('slow'); }
            break;
          case 'frozen':
            holdT += dt;
            if (phaseT >= 1.5) {
              if (freezes >= goal) startFinale();
              else { phase = 'ready'; phaseT = 0; readyLen = 0.8; move = -1; }
            }
            break;
          case 'oops':
            danceT += dt;
            if (phaseT >= 1.5) { phase = 'ready'; phaseT = 0; readyLen = 0.8; move = -1; }
            break;
          case 'finale':
            beat += dt * (BPM + 16) / 60; danceT += dt;
            if (burstIx < 5 && phaseT >= burstIx * 0.7) {
              host.confetti(burstIx === 0 ? TX : 140 + host.rand() * 680, burstIx === 0 ? 120 : 160, burstIx === 0 ? 90 : 60);
              if (burstIx === 1) sfx('cheer');
              if (burstIx % 2 === 0) sparkle(TX, STAR_Y, 14, '#FFE14D');
              burstIx++;
            }
            if (phaseT >= 4.8) { phase = 'done'; host.complete(); }
            break;
        }
      }

      // ---------- draw ----------
      function drawSnow(ctx) {
        ctx.save();
        ctx.beginPath(); ctx.rect(72, 132, 156, 184); ctx.clip();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        for (var i = 0; i < 46; i++) {
          var sp = 16 + (i % 5) * 8;
          var x = 72 + ((((i * 47.3 + Math.sin(clock * 0.9 + i) * 10) % 156) + 156) % 156);
          var y = 126 + ((i * 29.7 + clock * sp) % 196);
          var r = 1.4 + (i % 3);
          ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
        }
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = '#F4E9D8'; ctx.fillRect(146, 132, 8, 184); ctx.fillRect(66, 220, 168, 8);
        ctx.strokeStyle = 'rgba(44,34,30,0.5)'; ctx.lineWidth = 1.5;
        ctx.strokeRect(146, 132, 8, 184); ctx.strokeRect(66, 220, 168, 8);
      }
      function drawBulb(ctx, x, y, col, b, glow) {
        if (glow > 0) { ctx.globalAlpha = glow * b; ctx.fillStyle = col; circle(ctx, x, y + 2, 12); ctx.fill(); }
        ctx.globalAlpha = 0.35 + 0.65 * b;
        ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(x, y + 3, 4.5, 6.5, 0, 0, TAU); ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#2C3A2C'; ctx.fillRect(x - 2.5, y - 5, 5, 4);
      }
      function drawLights(ctx) {
        var fin = phase === 'finale' || phase === 'done', i, b;
        for (i = 0; i < bulbs.length; i++) {
          b = fin ? (Math.sin(clock * 9 - i * 0.9) > 0 ? 1 : 0.35) : 0.55 + 0.45 * Math.sin(clock * 2.6 + i * 1.7);
          drawBulb(ctx, bulbs[i][0], bulbs[i][1], LIGHT_COLS[i % LIGHT_COLS.length], b, 0.28);
        }
        var prog = goal ? shown / slotCount : 0;
        for (i = 0; i < tbulbs.length; i++) {
          b = fin ? 0.75 + 0.25 * Math.sin(clock * 7 + i) : (0.15 + 0.35 * prog) + 0.2 * Math.sin(clock * 3 + i * 2.3);
          drawBulb(ctx, tbulbs[i][0], tbulbs[i][1], LIGHT_COLS[(i + 2) % LIGHT_COLS.length], Math.max(0, Math.min(1, b)), fin ? 0.45 : 0.12);
        }
      }
      function drawBauble(ctx, x, y, r, col, shine) {
        ctx.fillStyle = '#FFC93C'; ctx.fillRect(x - r * 0.35, y - r - 4, r * 0.7, 5);
        circle(ctx, x, y, r); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = INK; ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,' + (0.55 + 0.4 * shine) + ')';
        circle(ctx, x - r * 0.35, y - r * 0.35, r * 0.28); ctx.fill();
      }
      function drawTreeTop(ctx) {
        var fin = phase === 'finale' || phase === 'done', j, s;
        // empty spots still to fill
        ctx.setLineDash(DASH); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        for (j = shown; j < slotCount; j++) { s = SLOTS[slotOf(j)]; circle(ctx, TX + s[0], s[1], 9); ctx.stroke(); }
        ctx.setLineDash(NODASH);
        for (j = 0; j < shown; j++) {
          s = SLOTS[slotOf(j)];
          var age = popAge[j], sc = Math.min(1, age / 0.12) * (1 + 0.4 * Math.sin(Math.min(1, age / 0.45) * Math.PI));
          var shine = fin ? 0.5 + 0.5 * Math.sin(clock * 8 + j) : 0.3;
          drawBauble(ctx, TX + s[0], s[1], 11 * sc, BAUBLE_COLS[j % BAUBLE_COLS.length], shine);
        }
        // the star brightens as the tree fills, and blazes in the finale
        var prog = shown / slotCount, glow = fin ? 1 : prog * 0.6;
        if (glow > 0) {
          ctx.save(); ctx.translate(TX, STAR_Y); ctx.rotate(clock * 0.6);
          ctx.fillStyle = 'rgba(255,230,120,' + (0.22 * glow) + ')';
          for (j = 0; j < 12; j++) {
            ctx.rotate(TAU / 12);
            ctx.beginPath(); ctx.moveTo(-6, 0); ctx.lineTo(0, -(40 + 40 * glow)); ctx.lineTo(6, 0); ctx.closePath(); ctx.fill();
          }
          ctx.restore();
          ctx.fillStyle = 'rgba(255,240,150,' + (0.35 * glow) + ')'; circle(ctx, TX, STAR_Y, 30 + 8 * glow); ctx.fill();
        }
        var ss = fin ? 1.15 + 0.08 * Math.sin(clock * 6) : 1;
        starPath(ctx, TX, STAR_Y, 22 * ss, 0, 0.48); ctx.fillStyle = '#FFD23F'; ctx.fill(); ctx.lineWidth = 3.5; ctx.strokeStyle = INK; ctx.stroke();
        // a bauble flying from the player to its spot
        if (flyT >= 0 && shown < slotCount) {
          var t2 = Math.min(1, flyT / FLY), e = t2 * t2 * (3 - 2 * t2), tgt = SLOTS[slotOf(shown)];
          var fx = PX + (TX + tgt[0] - PX) * e, fy = (PY - 160) + (tgt[1] - (PY - 160)) * e - Math.sin(t2 * Math.PI) * 120;
          drawBauble(ctx, fx, fy, 12, BAUBLE_COLS[shown % BAUBLE_COLS.length], 1);
          if (R() < 0.6) spawn('star', fx, fy, (R() - 0.5) * 60, (R() - 0.5) * 60, 0.35, '#FFF2A8', 4);
        }
      }
      function drawGuests(ctx) {
        for (var i = 0; i < GUESTS.length; i++) {
          var G = GUESTS[i], hop = 0, sq = 0, arm = 0, rot = 0, b;
          if (phase === 'music') {
            b = beat + G.ph * 0.25;
            hop = Math.abs(Math.sin(b * Math.PI)) * 12; sq = 0.05 * Math.cos(b * TAU); arm = Math.sin(b * Math.PI + G.ph);
          } else if (phase === 'stop') { // musical statues: everyone freezes mid-bop
            b = beat + G.ph * 0.25;
            hop = Math.abs(Math.sin(b * Math.PI)) * 12; sq = 0.05 * Math.cos(b * TAU); arm = Math.sin(b * Math.PI + G.ph);
          } else if (phase === 'frozen' || phase === 'finale' || phase === 'done') {
            var sp = phase === 'frozen' ? 9 : 7;
            hop = Math.abs(Math.sin(clock * sp + G.ph)) * (phase === 'frozen' ? 22 : 30); arm = 1;
            sq = -0.04 * Math.cos(clock * sp * 2 + G.ph);
          } else if (phase === 'oops') { // giggling
            rot = Math.sin(clock * 22 + G.ph) * 0.09; hop = Math.abs(Math.sin(clock * 11 + G.ph)) * 5; arm = 0.4;
          } else { // ready: gentle sway
            hop = 0; sq = 0.025 * Math.sin(clock * 3 + G.ph); arm = 0.3 * Math.sin(clock * 2 + G.ph);
          }
          drawGuest(ctx, G.k, G.x, G.y, hop, sq, arm, rot, clock + G.ph);
        }
      }
      function drawPlayer(ctx) {
        var mv;
        if (phase === 'frozen') { mv = 'freeze'; pose.t = 0.5; }
        else if (phase === 'oops') { mv = 'scared'; pose.t = phaseT; }
        else if (phase === 'finale' || phase === 'done') { mv = 'cheer'; pose.t = phaseT; }
        else { mv = move >= 0 ? 'dance' + (move + 1) : 'idle'; pose.t = danceT; } // danceT stands still in 'stop': a statue
        pose.move = mv;
        var rot = wob > 0 ? Math.sin(wob * 30) * 0.16 * (wob / 0.9) : 0;
        ctx.save();
        ctx.translate(PX, PY);
        if (rot) ctx.rotate(rot);
        if (Chars) Chars.draw(ctx, charId, 0, 0, PS, pose);
        ctx.restore();
        if (phase === 'frozen') { // frosty sparkle outline while holding the freeze
          ctx.globalAlpha = 0.5 + 0.3 * Math.sin(holdT * 10);
          ctx.fillStyle = '#E8FAFF';
          for (var k = 0; k < 6; k++) {
            var a = k / 6 * TAU + holdT * 1.5;
            starPath(ctx, PX + Math.cos(a) * 82, PY - 105 + Math.sin(a) * 100, 7, holdT * 2, 0.4); ctx.fill();
          }
          ctx.globalAlpha = 1;
        }
      }
      function drawRing(ctx) {
        var f = winLen > 0 ? Math.max(0, winLeft / winLen) : 0, r = 100 + 38 * f;
        ctx.fillStyle = 'rgba(160,225,255,0.2)'; circle(ctx, PX, RING_Y, r); ctx.fill();
        ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(255,255,255,0.35)'; circle(ctx, PX, RING_Y, r); ctx.stroke();
        ctx.strokeStyle = f > 0.35 ? '#7FD8FF' : '#FF9AA8'; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(PX, RING_Y, r, -Math.PI / 2, -Math.PI / 2 + TAU * f); ctx.stroke();
        ctx.lineCap = 'butt';
      }
      function drawCue(ctx) {
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        if (phase === 'ready') {
          bigText(ctx, round === 0 ? 'Get ready to dance!' : (freezes ? 'Here comes the music!' : 'Let\'s go again!'), 480, 140, 46, '#FFE9A8');
          if (round < 2) {
            ctx.font = 'bold 22px ' + BODY; ctx.fillStyle = '#FFFFFF';
            ctx.fillText(touch ? 'Tap the dance buttons  •  FREEZE when the music stops' : 'Keys 1-5 to dance  •  SPACE when the music stops', 480, 188);
          }
        } else if (phase === 'music') {
          var pulse = 1 + 0.1 * Math.max(0, Math.cos(beat * TAU)), col = LIGHT_COLS[Math.floor(beat) % LIGHT_COLS.length];
          ctx.save(); ctx.translate(480, 140); ctx.scale(pulse, pulse); ctx.rotate(Math.sin(beat * Math.PI) * 0.04);
          bigText(ctx, 'DANCE!', 0, 0, 66, col);
          ctx.restore();
          ctx.font = 'bold 40px ' + FONT; ctx.fillStyle = '#FFFFFF';
          ctx.fillText('♪', 340, 132 - Math.abs(Math.sin(beat * Math.PI)) * 14);
          ctx.fillText('♫', 620, 132 - Math.abs(Math.cos(beat * Math.PI)) * 14);
          if (round < 2) { ctx.font = 'bold 22px ' + BODY; ctx.fillText(touch ? 'Tap a dance button!' : 'Press 1-5 to dance!', 480, 192); }
        } else if (phase === 'stop') {
          var jx = Math.sin(clock * 40) * 3;
          ctx.save(); ctx.translate(480 + jx, 140);
          var pop = Math.min(1, phaseT / 0.12), sc = 0.6 + 0.4 * pop + 0.06 * Math.sin(phaseT * 18);
          ctx.scale(sc, sc);
          bigText(ctx, 'FREEZE!', 0, 0, 100, '#BDEBFF', '#0B2F55');
          ctx.restore();
          bigText(ctx, touch ? 'Tap FREEZE!' : 'Press SPACE!', 480, 212, 30, '#FFFFFF', '#0B2F55');
        } else if (phase === 'frozen') {
          var s2 = Math.min(1, phaseT / 0.15);
          ctx.save(); ctx.translate(480, 140); ctx.scale(0.7 + 0.3 * s2, 0.7 + 0.3 * s2);
          bigText(ctx, praise, 0, 0, 58, '#FFD23F');
          ctx.restore();
        } else if (phase === 'finale' || phase === 'done') {
          var s3 = Math.min(1, phaseT / 0.3);
          ctx.save(); ctx.translate(470, 140); ctx.scale(s3, s3); ctx.rotate(Math.sin(clock * 3) * 0.03);
          bigText(ctx, 'Merry Christmas,', 0, -30, 54, '#FFD23F');
          bigText(ctx, name + '!', 0, 34, 60, '#FFFFFF', '#B3122E');
          ctx.restore();
        }
      }
      function draw(ctx) {
        ctx.drawImage(room, 0, 0, W, H);
        drawSnow(ctx);
        drawLights(ctx);
        drawTreeTop(ctx);
        if (phase === 'stop') drawRing(ctx);
        drawGuests(ctx);
        drawPlayer(ctx);
        drawParts(ctx);
        drawCue(ctx);
      }

      return {
        update: update,
        draw: draw,
        destroy: function () {
          stopTune();
          if (endH) { endH.stop(); endH = null; }
        },
        getState: function () {
          return {
            music: phase === 'music', freezes: freezes, goal: goal, phase: phase,
            move: phase === 'frozen' ? 'freeze' : (move >= 0 ? 'dance' + (move + 1) : 'idle'),
            windowLeft: phase === 'stop' ? winLeft : 0, musicLeft: phase === 'music' ? musicLeft : 0
          };
        }
      };
    }
  });
})();
