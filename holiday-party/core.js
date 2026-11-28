/* Holiday Party - core.js
 * Owns the stage, the loop, input, HUD chrome, level cards and the level sequence.
 * Every level file talks only to window.Party. The contract is in .dev/SPEC.md ("Core contract").
 *
 * Details the contract leaves open (decided here, keep them stable):
 *  - All x/y are logical stage px (960 x 640), whatever the window size.
 *  - host.button({x,y,w,h}): x,y = TOP-LEFT corner. onPress fires on pointer DOWN (fast for little fingers),
 *    on a keyboard click of the focused button, or on any of its `keys`. A removed or disabled button never fires.
 *    cls may hold: big small pink mint sky purple orange ghost (or your own class).
 *  - host.dpad({x,y}): x,y = CENTRE of the round pad (230 px wide). Defaults to bottom-left.
 *    It returns { dx, dy } getters (same numbers as host.move()) and { el } (the pad element).
 *  - host.move() also reads a drag-joystick: on touch, drag anywhere on the canvas (not on a button).
 *    The joystick is only live once the level has called host.move() or host.dpad().
 *  - host.hud() with no argument hides the HUD. host.toast(text, ms = 1200).
 *  - host.confetti(x, y, n) defaults to the top middle, 40 pieces.
 *  - host.complete() on level 1 starts the sequence from Party.state; on level 6 it means "play again".
 *  - DOM in host.ui: direct children get pointer events; give a child class "passthru" to let taps through.
 *  - Canvas pointer input in stage px: r = host.canvas.getBoundingClientRect();
 *    x = (e.clientX - r.left) * host.W / r.width, y = (e.clientY - r.top) * host.H / r.height.
 *  - The canvas is cleared before every draw(ctx); ctx arrives with an identity stage transform (dpr folded in).
 *  - Extras on Party (safe to use): Party.holidays (name/icon/level per holiday), Party.util.cleanName / clampAge.
 */
(function () {
  'use strict';

  var W = 960, H = 640, TAU = Math.PI * 2;
  var HOLIDAYS = {
    christmas: { name: 'Christmas', icon: '🎄', level: 2 },
    newyear: { name: 'New Year', icon: '🎆', level: 3 },
    birthday: { name: 'Birthday', icon: '🎂', level: 4 },
    halloween: { name: 'Halloween', icon: '🎃', level: 5 }
  };
  var THEME = {
    christmas: ['#B3122E', '#0F5C46', '#FFE9C7'],
    newyear: ['#141A4D', '#3B2F8F', '#FFC93C'],
    birthday: ['#FF8CC6', '#7CC6F2', '#FFF3A6'],
    halloween: ['#2A1240', '#7A2E00', '#FF9A2E'],
    party: ['#5B22A8', '#C2306F', '#FFB703']
  };
  var CONFETTI = ['#FF5FA2', '#FFB703', '#2EC4B6', '#4EA8DE', '#8E44EC', '#FF8A1F', '#FFFFFF', '#7BE07B'];

  // ---------- URL params ----------
  var params = new URLSearchParams(location.search);
  function pInt(k) { var v = parseInt(params.get(k), 10); return isFinite(v) ? v : null; }
  function pOn(k) { var v = params.get(k); return v === '1' || v === 'true' || v === ''; }

  var seed = pInt('seed');
  var rand = Math.random;
  if (seed !== null) {
    var sd = seed >>> 0;
    rand = function () { // mulberry32
      sd = (sd + 0x6D2B79F5) >>> 0;
      var t = sd;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var debug = { fast: pOn('fast'), seed: seed, skipIntro: pOn('skipintro'), level: pInt('level') };

  function cleanName(s) {
    s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
    return s.slice(0, 14).trim();
  }
  function clampAge(a) {
    a = Math.round(Number(a));
    if (!isFinite(a)) return 8;
    return Math.max(1, Math.min(50, a));
  }

  // Lives only in memory: never stored, never sent anywhere.
  var state = { name: '', charId: 'florence', age: 8, mode: 'all', holiday: 'christmas', results: { cake: null, masks: [] } };
  var defs = {};

  var Party = window.Party = {
    W: W, H: H, state: state, debug: debug,
    registerLevel: function (n, def) { defs[n] = def; },
    Chars: null, Audio: null,
    holidays: HOLIDAYS,
    util: { cleanName: cleanName, clampAge: clampAge }
  };

  // ---------- DOM ----------
  var stage, canvas, ctx, ui, hudEl, hudLabel, hudVal, hudPips, toastEl, cardsEl, chipEl, muteBtn, hintEl;
  var dpr = 1;
  function $(id) { return document.getElementById(id); }
  function mk(tag, cls, text, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    if (parent) parent.appendChild(e);
    return e;
  }
  function au() { return Party.Audio; }
  function sfx(name) { var A = au(); if (A) A.sfx(name); }
  function resumeAudio() { var A = au(); if (A) A.resume(); }

  function fit() {
    var k = Math.min(window.innerWidth / W, window.innerHeight / H) || 1;
    stage.style.setProperty('--k', k);
    var portrait = window.innerWidth < 600 && window.innerHeight > window.innerWidth;
    hintEl.classList.toggle('show', portrait);
  }
  function sizeCanvas() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }

  // ---------- Input ----------
  var keys = new Set();
  var bindings = []; // { codes, el, fire }
  var levelListeners = [];
  var wantsMove = false;
  var dpadVec = { x: 0, y: 0 };
  var joy = { on: false, id: -1, ox: 0, oy: 0, x: 0, y: 0 };

  function isTyping(t) {
    var tag = t && t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!(t && t.isContentEditable);
  }
  function onKeyDown(e) {
    resumeAudio();
    if (isTyping(e.target)) return;
    keys.add(e.code);
    if (card) {
      if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) cardPress();
      }
      return;
    }
    var handled = false;
    if (!e.repeat && bindings.length) {
      var list = bindings.slice(); // a fire may add new bindings; they must not fire on this same key press
      for (var i = 0; i < list.length; i++) {
        var b = list[i];
        if (b.codes.indexOf(e.code) >= 0 && b.el.isConnected && !b.el.disabled) { b.fire(); handled = true; }
      }
      if (handled) bindings = bindings.filter(function (x) { return x.el.isConnected; });
    } else if (e.repeat) {
      for (var j = 0; j < bindings.length; j++) if (bindings[j].codes.indexOf(e.code) >= 0) { handled = true; break; }
    }
    if (handled || e.code === 'Space' || String(e.code).indexOf('Arrow') === 0) e.preventDefault();
  }
  function onKeyUp(e) { keys.delete(e.code); }

  function keyVec() {
    var x = 0, y = 0;
    if (keys.has('ArrowLeft') || keys.has('KeyA')) x -= 1;
    if (keys.has('ArrowRight') || keys.has('KeyD')) x += 1;
    if (keys.has('ArrowUp') || keys.has('KeyW')) y -= 1;
    if (keys.has('ArrowDown') || keys.has('KeyS')) y += 1;
    return [x, y];
  }
  function move() {
    wantsMove = true;
    var k = keyVec();
    var x = k[0] + dpadVec.x, y = k[1] + dpadVec.y;
    if (joy.on) {
      var jx = (joy.x - joy.ox) / 64, jy = (joy.y - joy.oy) / 64;
      var jl = Math.sqrt(jx * jx + jy * jy);
      if (jl > 0.15) { x += jx; y += jy; }
    }
    var l = Math.sqrt(x * x + y * y);
    if (l > 1) { x /= l; y /= l; }
    return { dx: x, dy: y };
  }
  function toStage(e) {
    var r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height];
  }
  function joyDown(e) {
    if (!inst || !wantsMove || e.pointerType === 'mouse' || joy.on) return;
    var p = toStage(e);
    joy.on = true; joy.id = e.pointerId; joy.ox = joy.x = p[0]; joy.oy = joy.y = p[1];
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }
  function joyMove(e) {
    if (!joy.on || e.pointerId !== joy.id) return;
    var p = toStage(e);
    var dx = p[0] - joy.ox, dy = p[1] - joy.oy, l = Math.sqrt(dx * dx + dy * dy);
    if (l > 64) { joy.ox += dx * (1 - 64 / l); joy.oy += dy * (1 - 64 / l); } // the base follows a long drag
    joy.x = p[0]; joy.y = p[1];
  }
  function joyUp(e) { if (joy.on && e.pointerId === joy.id) joy.on = false; }

  // ---------- Juice ----------
  var parts = [], partIx = 0;
  for (var pi = 0; pi < 500; pi++) parts.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, rot: 0, vr: 0, c: '#fff', w: 8, h: 5 });
  function confetti(x, y, n) {
    x = x == null ? W / 2 : x; y = y == null ? 60 : y; n = Math.min(300, n == null ? 40 : n);
    for (var i = 0; i < n; i++) {
      var p = parts[partIx]; partIx = (partIx + 1) % parts.length;
      var a = Math.random() * TAU, sp = 120 + Math.random() * 360;
      p.on = true; p.x = x; p.y = y;
      p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp - 220;
      p.life = 1.8 + Math.random() * 1.4; p.rot = Math.random() * TAU; p.vr = (Math.random() - 0.5) * 14;
      p.c = CONFETTI[(Math.random() * CONFETTI.length) | 0]; p.w = 8 + Math.random() * 8; p.h = 5 + Math.random() * 5;
    }
  }
  function updateParts(dt) {
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p.on) continue;
      p.vy += 620 * dt; p.vx *= (1 - 1.6 * dt); p.vy *= (1 - 0.9 * dt);
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.life -= dt;
      if (p.life <= 0 || p.y > H + 30) p.on = false;
    }
  }
  function drawParts() {
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (!p.on) continue;
      var c = Math.cos(p.rot), s = Math.sin(p.rot), f = 0.35 + 0.65 * Math.abs(Math.cos(p.rot * 1.7));
      ctx.setTransform(dpr * c * f, dpr * s * f, -dpr * s, dpr * c, dpr * p.x, dpr * p.y);
      ctx.globalAlpha = p.life < 0.5 ? p.life * 2 : 1;
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    }
    ctx.globalAlpha = 1;
  }
  var shakeAmt = 0, shakeT = 0, shakeDur = 0;
  function shake(amount, secs) {
    amount = amount == null ? 10 : amount; secs = secs == null ? 0.3 : secs;
    if (amount >= shakeAmt * (shakeT / (shakeDur || 1))) { shakeAmt = amount; shakeT = shakeDur = secs; }
  }

  // ---------- HUD, toast, chip ----------
  var hudTotal = -1, toastTimer = 0;
  function setHud(o) {
    if (!o) { hudEl.classList.remove('show'); return; }
    hudEl.classList.add('show');
    hudLabel.textContent = o.label == null ? '' : String(o.label);
    var v = o.value == null ? 0 : o.value, tot = o.total;
    hudVal.textContent = tot == null ? (o.value == null ? '' : String(v)) : (v + '/' + tot);
    if (tot == null || !(tot > 0)) { hudPips.textContent = ''; hudPips.className = ''; hudTotal = -1; return; }
    if (tot !== hudTotal) {
      hudTotal = tot; hudPips.textContent = '';
      if (tot <= 12) { hudPips.className = ''; for (var i = 0; i < tot; i++) mk('i', null, null, hudPips); }
      else { hudPips.className = 'bar'; mk('b', null, null, hudPips); }
    }
    if (tot <= 12) {
      var kids = hudPips.children, f = Math.floor(v);
      for (var j = 0; j < kids.length; j++) kids[j].className = j < f ? 'on' : '';
    } else hudPips.firstChild.style.width = Math.max(0, Math.min(100, v / tot * 100)) + '%';
  }
  function toast(text, ms) {
    toastEl.textContent = String(text == null ? '' : text);
    toastEl.classList.remove('show');
    void toastEl.offsetWidth; // restart the pop animation
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, ms || 1200);
  }
  function hideToast() { clearTimeout(toastTimer); toastEl.classList.remove('show'); }
  function updateChip() {
    var h = defs[cur] && HOLIDAYS[defs[cur].holiday];
    var theme = (defs[cur] && defs[cur].holiday) || state.holiday || 'party';
    chipEl.style.setProperty('--c1', THEME[theme] ? THEME[theme][0] : THEME.party[0]);
    if (cur >= 2 && cur <= 5) {
      chipEl.textContent = state.mode === 'all' ? ('Level ' + cur + ' of 5') : (h ? h.icon + ' ' + h.name : (defs[cur] ? defs[cur].title : ''));
      chipEl.classList.add('show');
    } else chipEl.classList.remove('show'); // no chip on the menu or the trophy (the trophy title needs the room)
  }

  // ---------- Level cards ----------
  var card = null;
  function showCard(o) {
    cardsEl.textContent = '';
    cardsEl.className = 'show';
    cardsEl.setAttribute('data-theme', THEME[o.theme] ? o.theme : 'party');
    var box = mk('div', 'card', null, cardsEl);
    if (o.kicker) mk('div', 'card-kicker', o.kicker, box);
    mk('div', 'card-title', o.title, box);
    if (o.sub) mk('div', 'card-sub', o.sub, box);
    if (o.portrait && Party.Chars) {
      var cv = mk('canvas', 'card-portrait', null, box);
      cv.width = cv.height = 240;
      var c2 = cv.getContext('2d');
      c2.fillStyle = (Party.Chars.info[state.charId] || {}).color || '#8E44EC';
      c2.beginPath(); c2.arc(120, 120, 116, 0, TAU); c2.fill();
      c2.fillStyle = 'rgba(255,255,255,0.35)';
      c2.beginPath(); c2.arc(120, 120, 100, 0, TAU); c2.fill();
      try { Party.Chars.portrait(c2, state.charId, 120, 124, 220, { move: o.pose || 'cheer', t: 0.3 }); } catch (e) { console.error(e); }
    }
    if (o.lines) for (var i = 0; i < o.lines.length; i++) mk('div', 'card-line', o.lines[i], box);
    var b = mk('button', 'pbtn big card-go', o.btn, box);
    b.type = 'button';
    mk('div', 'card-hint', 'or press Enter', box);
    var me = card = { go: o.onGo, armed: false, btn: b };
    setTimeout(function () { if (card === me) { me.armed = true; cardsEl.classList.add('armed'); } }, 450);
    cardsEl.onpointerdown = function (e) { e.preventDefault(); cardPress(); };
    b.onclick = function (e) { if (e.detail === 0) cardPress(); };
  }
  function cardPress() {
    if (!card || !card.armed) return;
    var go = card.go;
    card.btn.classList.add('hit');
    hideCards();
    resumeAudio();
    go();
  }
  function hideCards() {
    card = null;
    cardsEl.className = '';
    cardsEl.textContent = '';
    cardsEl.onpointerdown = null;
  }

  // ---------- Levels ----------
  var cur = 0, inst = null, levelT = 0, gen = 0, completing = false, errLogged = false;
  var seq = [], seqPos = -1, played = [];

  function teardown() {
    if (inst) {
      var old = inst; inst = null;
      try { if (old.destroy) old.destroy(); } catch (e) { console.error('Level ' + cur + ' destroy failed:', e); }
    }
    gen++;
    for (var i = 0; i < levelListeners.length; i++) {
      var l = levelListeners[i];
      try { l[0].removeEventListener(l[1], l[2], l[3]); } catch (e) { /* ignore */ }
    }
    levelListeners.length = 0;
    bindings = [];
    ui.textContent = '';
    setHud(null); hideToast();
    wantsMove = false; joy.on = false; dpadVec.x = dpadVec.y = 0;
    shakeT = 0; shakeAmt = 0;
    keys.clear();
  }

  function makeHost(n) {
    var myGen = gen;
    function live() { return myGen === gen; }
    function button(o) {
      o = o || {};
      var b = mk('button', 'pbtn' + (o.cls ? ' ' + o.cls : ''), o.label == null ? '' : o.label);
      b.type = 'button';
      var x = o.x || 0, y = o.y || 0, w = o.w || 200, h = o.h || 90;
      b.style.left = x + 'px'; b.style.top = y + 'px'; b.style.width = w + 'px'; b.style.height = h + 'px';
      var hitTimer = 0;
      function fire() {
        if (!live() || b.disabled || !b.isConnected) return;
        b.classList.add('hit'); clearTimeout(hitTimer);
        hitTimer = setTimeout(function () { b.classList.remove('hit'); }, 130);
        if (o.onPress) o.onPress(b);
      }
      b.addEventListener('pointerdown', function (e) {
        if (e.button) return;
        e.preventDefault(); // keeps focus off the button, so SPACE goes to the game, not to this button
        resumeAudio();
        fire();
      });
      b.addEventListener('click', function (e) { if (e.detail === 0) fire(); }); // keyboard click (Tab + Enter)
      if (live()) {
        if (o.keys && o.keys.length) bindings.push({ codes: o.keys.slice(), el: b, fire: fire });
        ui.appendChild(b);
      }
      return b;
    }
    function dpad(o) {
      o = o || {};
      var R = 115, cx = o.x == null ? 150 : o.x, cy = o.y == null ? H - 150 : o.y;
      var pad = mk('div', 'pdpad');
      pad.style.left = (cx - R) + 'px'; pad.style.top = (cy - R) + 'px';
      var arrows = [['▲', 100, 8], ['▼', 100, 186], ['◀', 10, 98], ['▶', 192, 98]];
      for (var i = 0; i < arrows.length; i++) {
        var a = mk('span', 'arr', arrows[i][0], pad);
        a.style.left = arrows[i][1] + 'px'; a.style.top = arrows[i][2] + 'px';
      }
      var knob = mk('div', 'knob', null, pad);
      var pid = -1;
      function setFrom(e) {
        var r = pad.getBoundingClientRect();
        var x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
        var y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
        var l = Math.sqrt(x * x + y * y);
        if (l > 1) { x /= l; y /= l; }
        if (l < 0.18) { x = 0; y = 0; }
        dpadVec.x = x; dpadVec.y = y;
        knob.style.transform = 'translate(' + (x * 70) + 'px,' + (y * 70) + 'px)';
      }
      function release(e) {
        if (e.pointerId !== pid) return;
        pid = -1; dpadVec.x = dpadVec.y = 0; knob.style.transform = '';
      }
      pad.addEventListener('pointerdown', function (e) {
        e.preventDefault(); resumeAudio();
        pid = e.pointerId;
        try { pad.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        setFrom(e);
      });
      pad.addEventListener('pointermove', function (e) { if (e.pointerId === pid) setFrom(e); });
      pad.addEventListener('pointerup', release);
      pad.addEventListener('pointercancel', release);
      if (live()) { ui.appendChild(pad); wantsMove = true; }
      return {
        el: pad,
        get dx() { return move().dx; },
        get dy() { return move().dy; }
      };
    }
    return {
      W: W, H: H, ctx: ctx, canvas: canvas, ui: ui, state: state,
      Chars: Party.Chars, Audio: Party.Audio, debug: debug, level: n,
      keys: { isDown: function (code) { return keys.has(code); } },
      listen: function (target, type, fn, opts) {
        if (!live()) return fn;
        target.addEventListener(type, fn, opts);
        levelListeners.push([target, type, fn, opts]);
        return fn;
      },
      button: button,
      dpad: dpad,
      move: move,
      hud: function (o) { if (live()) setHud(o); },
      toast: function (text, ms) { if (live()) toast(text, ms); },
      confetti: function (x, y, n) { if (live()) confetti(x, y, n); },
      shake: function (a, s) { if (live()) shake(a, s); },
      complete: function () { if (live()) complete(); },
      rand: rand
    };
  }

  function startLevel(n) {
    teardown();
    hideCards();
    cur = n;
    var def = defs[n];
    if (n >= 2 && n <= 5 && def && HOLIDAYS[def.holiday]) state.holiday = def.holiday;
    updateChip();
    if (!def) {
      if (n === 1) { console.error('Holiday Party: level1.js is missing'); return; }
      showCard({ theme: 'party', kicker: '🚧', title: 'Coming soon!', sub: 'Level ' + n, btn: 'Next ▶', onGo: next });
      return;
    }
    if (n === 1 || n === 6 || debug.skipIntro) play(n);
    else showIntro(n);
  }
  function showIntro(n) {
    var def = defs[n], h = HOLIDAYS[def.holiday], hName = h ? h.name : def.title;
    showCard({
      theme: def.holiday, kicker: h ? h.icon : '🎉',
      title: state.mode === 'all' ? ('Level ' + n + ' — ' + hName + '!') : (hName + '!'),
      sub: def.title, lines: def.intro || [], portrait: true, pose: 'cheer',
      btn: 'Start! ▶', onGo: function () { sfx('pop'); play(n); }
    });
  }
  function play(n) {
    hideCards();
    keys.clear();
    if (n === 1) { played = []; seq = []; seqPos = -1; }
    played.push(n);
    completing = false; errLogged = false; levelT = 0;
    var host = makeHost(n), g = gen, made = null;
    try { made = defs[n].create(host); } catch (e) { console.error('Level ' + n + ' create failed:', e); }
    if (g === gen) inst = made || {};
    else if (made && made.destroy) { try { made.destroy(); } catch (e) { /* ignore */ } }
  }
  function complete() {
    if (completing) return;
    completing = true;
    var n = cur;
    Promise.resolve().then(function () { finish(n); }); // let the level finish its own update/handler first
  }
  function finish(n) {
    if (cur !== n) return;
    if (n === 1) {
      teardown();
      state.name = cleanName(state.name) || (Party.Chars && Party.Chars.info[state.charId] ? Party.Chars.info[state.charId].name : 'Friend');
      state.age = clampAge(state.age);
      if (state.mode !== 'one') state.mode = 'all';
      if (!HOLIDAYS[state.holiday]) state.holiday = 'christmas';
      state.results.cake = null; state.results.masks = [];
      seq = state.mode === 'one' ? [HOLIDAYS[state.holiday].level, 6] : [2, 3, 4, 5, 6];
      seqPos = -1;
      next();
      return;
    }
    if (n === 6) { goto(1); return; }
    teardown();
    var def = defs[n] || {}, nx = seq[seqPos + 1];
    sfx('tada');
    confetti(W / 2, 140, 90);
    showCard({
      theme: def.holiday, kicker: '⭐', title: 'Level done!',
      sub: 'Brilliant, ' + state.name + '!',
      lines: [(def.title || 'Level ' + n) + ' — finished!'],
      btn: nx === 6 ? 'Get your trophy! 🏆' : 'Next level ▶', onGo: next
    });
  }
  function next() {
    seqPos++;
    if (seqPos < seq.length) startLevel(seq[seqPos]);
    else goto(1);
  }
  function seqFrom(n) {
    if (n >= 6) return [6];
    if (state.mode === 'one') return [n, 6];
    var s = [];
    for (var i = n; i <= 5; i++) s.push(i);
    s.push(6);
    return s;
  }
  function goto(n) {
    n = n | 0;
    if (n < 1 || n > 6) n = 1;
    if (n === 1) {
      state.results.cake = null; state.results.masks = [];
      seq = []; seqPos = -1;
      startLevel(1);
      return;
    }
    var i = seq.indexOf(n);
    if (i < 0) { seq = seqFrom(n); i = 0; }
    seqPos = i;
    startLevel(n);
  }

  // ---------- Loop ----------
  var rafId = 0, last = 0, clock = 0;
  var bgCache = {};
  function backdrop(theme) {
    if (bgCache[theme]) return bgCache[theme];
    var c = THEME[theme] || THEME.party;
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, c[0]); g.addColorStop(1, c[1]);
    return (bgCache[theme] = g);
  }
  function drawBackdrop() {
    var theme = (defs[cur] && defs[cur].holiday) || 'party';
    ctx.fillStyle = backdrop(theme);
    ctx.fillRect(0, 0, W, H);
    var c = (THEME[theme] || THEME.party)[2];
    ctx.fillStyle = c;
    for (var i = 0; i < 26; i++) {
      var x = (i * 137.5 + clock * (12 + (i % 5) * 6)) % (W + 40) - 20;
      var y = (i * 89.3 + Math.sin(clock * 0.8 + i) * 30 + clock * (20 + (i % 3) * 10)) % (H + 40) - 20;
      ctx.globalAlpha = 0.25 + 0.2 * Math.sin(clock * 2 + i);
      ctx.beginPath(); ctx.arc(x, y, 4 + (i % 4) * 3, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  function step(dt) {
    clock += dt;
    if (inst) {
      levelT += dt;
      if (inst.update) {
        try { inst.update(dt, levelT); }
        catch (e) { if (!errLogged) { errLogged = true; console.error('Level ' + cur + ' update failed:', e); } }
      }
    }
    if (shakeT > 0) shakeT = Math.max(0, shakeT - dt);
    updateParts(dt);
  }
  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 1;
    var sx = 0, sy = 0;
    if (shakeT > 0 && shakeDur > 0) {
      var k = shakeT / shakeDur;
      sx = (Math.random() * 2 - 1) * shakeAmt * k; sy = (Math.random() * 2 - 1) * shakeAmt * k;
    }
    ctx.setTransform(dpr, 0, 0, dpr, sx * dpr, sy * dpr);
    if (inst && inst.draw) {
      ctx.save();
      try { inst.draw(ctx); }
      catch (e) { if (!errLogged) { errLogged = true; console.error('Level ' + cur + ' draw failed:', e); } }
      ctx.restore();
    } else drawBackdrop();
    drawParts();
    if (joy.on) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(joy.ox, joy.oy, 64, 0, TAU); ctx.stroke();
      var jx = joy.x - joy.ox, jy = joy.y - joy.oy, jl = Math.sqrt(jx * jx + jy * jy);
      if (jl > 64) { jx *= 64 / jl; jy *= 64 / jl; }
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(joy.ox + jx, joy.oy + jy, 28, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  function frame(now) {
    rafId = requestAnimationFrame(frame);
    var dt = last ? (now - last) / 1000 : 0;
    last = now;
    if (dt > 0.05) dt = 0.05;
    if (dt < 0) dt = 0;
    step(dt);
    render();
  }
  function startLoop() { if (!rafId) { last = 0; rafId = requestAnimationFrame(frame); } }
  function stopLoop() { if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } }

  // ---------- Boot ----------
  function boot() {
    stage = $('stage'); canvas = $('cv'); ctx = canvas.getContext('2d'); ui = $('ui');
    hudEl = $('hud'); hudLabel = $('hud-label'); hudVal = $('hud-val'); hudPips = $('hud-pips');
    toastEl = $('toast'); cardsEl = $('cards'); chipEl = $('chip'); muteBtn = $('mute'); hintEl = $('hint');
    sizeCanvas(); fit();
    window.addEventListener('resize', function () { sizeCanvas(); fit(); });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', function () { keys.clear(); });
    window.addEventListener('pointerdown', resumeAudio, true);
    canvas.addEventListener('pointerdown', joyDown);
    canvas.addEventListener('pointermove', joyMove);
    canvas.addEventListener('pointerup', joyUp);
    canvas.addEventListener('pointercancel', joyUp);
    stage.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    function toggleMute() {
      var A = au(); if (!A) return;
      A.resume(); A.mute(!A.muted);
      muteBtn.textContent = A.muted ? '🔇' : '🔊';
      muteBtn.setAttribute('aria-label', A.muted ? 'Sound off' : 'Sound on');
    }
    muteBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); toggleMute(); });
    muteBtn.addEventListener('click', function (e) { if (e.detail === 0) toggleMute(); });
    document.addEventListener('visibilitychange', function () {
      var A = au();
      if (document.hidden) { stopLoop(); keys.clear(); if (A && A._pause) A._pause(true); }
      else { if (A && A._pause) A._pause(false); startLoop(); }
    });

    window.__party = {
      state: state,
      get level() { return inst; },
      goto: goto,
      complete: function () { if (inst) complete(); else if (card) { card.armed = true; cardPress(); } },
      get current() { return cur; },
      get played() { return played.slice(); },
      get seq() { return seq.slice(); },
      get onCard() { return !!card; }
    };

    var L = debug.level;
    if (L !== null && L >= 2 && L <= 6) {
      var ch = params.get('char'), hol = params.get('holiday'), md = params.get('mode');
      state.charId = (ch === 'lily' || ch === 'billy' || ch === 'florence') ? ch : 'florence';
      state.name = cleanName(params.get('name')) || 'Test';
      state.age = params.get('age') != null ? clampAge(params.get('age')) : 10;
      state.mode = md === 'all' ? 'all' : 'one';
      state.holiday = HOLIDAYS[hol] ? hol : (L <= 5 && defs[L] && HOLIDAYS[defs[L].holiday] ? defs[L].holiday : 'christmas');
      seq = seqFrom(L); seqPos = 0;
      startLevel(L);
    } else startLevel(1);
    if (!document.hidden) startLoop();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
