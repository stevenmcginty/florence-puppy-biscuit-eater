/* Holiday Party - level1.js: the party setup.
 * Pick a character -> type your name -> your age (1-50) -> all holidays or just one -> (which holiday) -> Let's party!
 * Fills Party.state, then host.complete() starts the level sequence.
 * The typed name is only ever shown with textContent / fillText, and lives only in memory.
 */
(function () {
  'use strict';

  var W = 960, H = 640, TAU = Math.PI * 2;
  var ORDER = ['lily', 'billy', 'florence'];
  var HOL_ORDER = ['christmas', 'halloween', 'birthday', 'newyear'];
  var HOL_KEYS = { christmas: 'KeyC', halloween: 'KeyH', birthday: 'KeyB', newyear: 'KeyN' };
  var HOL_CLS = { christmas: 'l1-hol-christmas', halloween: 'l1-hol-halloween', birthday: 'l1-hol-birthday', newyear: 'l1-hol-newyear' };
  var SIGNATURE = { lily: 'dance4', billy: 'dance5', florence: 'boo' };
  var BIG_MOVES = ['idle', 'dance1', 'idle', 'dance3', 'idle', 'cheer'];
  var BALLOONS = [['#FF5FA2', 70, 300], ['#FFB703', 150, 380], ['#2EC4B6', 890, 320], ['#4EA8DE', 820, 410], ['#8E44EC', 40, 470], ['#FF8A1F', 930, 500]];
  var HOL_TINT = { christmas: ['#B3122E', '#0F5C46'], halloween: ['#2A1240', '#7A2E00'], birthday: ['#FF8CC6', '#7CC6F2'], newyear: ['#141A4D', '#3B2F8F'] };

  function injectStyle() {
    if (document.getElementById('l1-style')) return;
    var s = document.createElement('style');
    s.id = 'l1-style';
    s.textContent = [
      '.l1-title{position:absolute;left:90px;width:780px;text-align:center;font-weight:bold;color:#fff;pointer-events:none;',
      'text-shadow:0 5px 0 rgba(0,0,0,.28);line-height:1.05}',
      '.l1-big{top:16px;font-size:62px;letter-spacing:1px}',
      '.l1-sub{top:88px;font-size:28px;color:#FFF3A6}',
      '.l1-q{position:absolute;font-size:44px;font-weight:bold;color:#fff;text-shadow:0 4px 0 rgba(0,0,0,.28);line-height:1.1;pointer-events:none}',
      '.l1-hint{position:absolute;font-family:var(--font-body);font-size:20px;color:#FFF3A6;pointer-events:none}',
      '.l1-card{background:#FFFBF2;color:#2C221E;border:7px solid var(--cc);box-shadow:0 9px 0 var(--cc);justify-content:flex-start;padding:14px 14px 10px;border-radius:30px}',
      '.l1-card:active,.l1-card.hit{box-shadow:0 3px 0 var(--cc)}',
      '.l1-card canvas{width:210px;height:210px;border-radius:50%;background:var(--cc);flex:none;pointer-events:none}',
      '.l1-card .nm{font-size:38px;color:var(--cc);margin-top:6px;pointer-events:none}',
      '.l1-card .bl{font-family:var(--font-body);font-size:18px;font-weight:normal;line-height:1.25;margin-top:4px;pointer-events:none}',
      '.l1-card .ky{position:absolute;top:10px;left:12px;width:40px;height:40px;border-radius:50%;background:var(--cc);color:#fff;font-size:22px;line-height:40px;pointer-events:none}',
      '.l1-input{position:absolute;font-family:var(--font-display);font-size:46px;font-weight:bold;text-align:center;color:#2C221E;',
      'background:#fff;border:6px solid #FFB703;border-radius:24px;box-shadow:0 7px 0 #C98A00;outline:none;padding:0 16px}',
      '.l1-input:focus{border-color:#FF5FA2}',
      '.l1-age{font-size:64px;padding:0}',
      '.l1-choice{font-size:30px}',
      '.l1-choice .ic{font-size:64px;line-height:1;pointer-events:none}',
      '.l1-choice .sm{font-family:var(--font-body);font-size:19px;font-weight:normal;margin-top:6px;pointer-events:none}',
      '.l1-hol-christmas{background:#D7263D;color:#fff;box-shadow:0 7px 0 #0F7A5C}',
      '.l1-hol-halloween{background:#FF7A00;color:#fff;box-shadow:0 7px 0 #5B2A86}',
      '.l1-hol-birthday{background:#FF5FA2;color:#fff;box-shadow:0 7px 0 #2A8FD0}',
      '.l1-hol-newyear{background:#2B2F77;color:#FFC93C;box-shadow:0 7px 0 #E0A400}',
      '.l1-sum{position:absolute;left:380px;width:540px;font-size:30px;color:#fff;text-shadow:0 3px 0 rgba(0,0,0,.25);pointer-events:none;text-align:center}',
      '.l1-credit{position:absolute;left:0;width:960px;top:578px;text-align:center;font-family:var(--font-body);font-size:18px;color:rgba(255,255,255,.8);pointer-events:none}'
    ].join('');
    document.head.appendChild(s);
  }

  function el(tag, cls, text, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    if (parent) parent.appendChild(e);
    return e;
  }
  function place(e, x, y, w, h) {
    e.style.left = x + 'px'; e.style.top = y + 'px';
    if (w != null) e.style.width = w + 'px';
    if (h != null) e.style.height = h + 'px';
    return e;
  }

  Party.registerLevel(1, {
    title: 'Party Setup',
    holiday: null,
    intro: [],
    create: function (host) {
      injectStyle();
      var Chars = host.Chars, A = host.Audio, st = host.state, U = Party.util, HOL = Party.holidays, ui = host.ui;
      var touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      var draft = {
        charId: Chars.info[st.charId] ? st.charId : 'lily',
        name: st.name || '', age: U.clampAge(st.age || 8),
        mode: st.mode === 'one' ? 'one' : 'all',
        holiday: HOL[st.holiday] ? st.holiday : 'christmas'
      };
      var step = '', t = 0, stepT = 0, portraits = [], focusTimer = 0, liveName = null;
      var bg = makeBg(host);

      function sfx(n) { if (A) A.sfx(n); }
      function charName() { return Chars.info[draft.charId].name; }
      function shownName() { return draft.name || charName(); }
      function focusLater(input) {
        if (touch) return; // on phones the child taps the box, which opens the on-screen keyboard
        clearTimeout(focusTimer);
        focusTimer = setTimeout(function () { if (input.isConnected) { input.focus(); input.select(); } }, 60);
      }
      function backBtn(x, y, to) {
        return host.button({ label: '◀ Back', x: x, y: y, w: 150, h: 96, cls: 'ghost small', keys: ['Escape'], onPress: function () { sfx('pop'); show(to); } });
      }
      function question(text, x, y, w) { return place(el('div', 'l1-q', text, ui), x, y, w); }
      function hint(text, x, y) { return place(el('div', 'l1-hint', text, ui), x, y); }

      function show(s) {
        clearTimeout(focusTimer);
        ui.textContent = '';
        portraits.length = 0; liveName = null;
        step = s; stepT = 0;
        STEPS[s]();
      }

      var STEPS = {
        char: function () {
          place(el('div', 'l1-title l1-big', 'Holiday Party', ui), 90, 16);
          place(el('div', 'l1-title l1-sub', 'Who do you want to be?', ui), 90, 88);
          for (var i = 0; i < ORDER.length; i++) (function (id, i) {
            var inf = Chars.info[id];
            var c = host.button({
              label: '', x: 45 + i * 300, y: 140, w: 270, h: 410, cls: 'l1-card',
              keys: ['Digit' + (i + 1), 'Numpad' + (i + 1)],
              onPress: function () { draft.charId = id; sfx('pop'); show('name'); }
            });
            c.setAttribute('data-char', id);
            c.setAttribute('aria-label', inf.name + ': ' + inf.blurb);
            c.style.setProperty('--cc', inf.color);
            var cv = el('canvas', null, null, c);
            cv.width = cv.height = 420;
            el('div', 'nm', inf.name, c);
            el('div', 'bl', inf.blurb, c);
            el('div', 'ky', String(i + 1), c);
            portraits.push({ id: id, i: i, cv: cv, c2: cv.getContext('2d') });
          })(ORDER[i], i);
          el('div', 'l1-credit', 'A game by Florence. Tap a card, or press 1, 2 or 3.', ui);
        },
        name: function () {
          question('What is your name?', 380, 110, 540);
          var input = place(el('input', 'l1-input', null, ui), 390, 200, 520, 100);
          input.type = 'text';
          input.maxLength = 14;
          input.setAttribute('autocomplete', 'off');
          input.setAttribute('autocorrect', 'off');
          input.setAttribute('autocapitalize', 'words');
          input.setAttribute('spellcheck', 'false');
          input.setAttribute('enterkeyhint', 'next');
          input.setAttribute('aria-label', 'Your name');
          input.setAttribute('data-l1', 'name');
          input.placeholder = charName();
          input.value = draft.name;
          liveName = input;
          function go() { draft.name = U.cleanName(input.value); sfx('ding2'); show('age'); }
          host.listen(input, 'input', function () { if (input.value.length > 14) input.value = input.value.slice(0, 14); });
          host.listen(input, 'keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); go(); }
            else if (e.key === 'Escape') { e.preventDefault(); sfx('pop'); show('char'); }
          });
          hint('Type it, then press Enter. No name? We will call you ' + charName() + '.', 390, 318);
          backBtn(390, 380, 'char');
          host.button({ label: 'Next ▶', x: 560, y: 380, w: 350, h: 110, cls: 'big mint', keys: ['Enter', 'NumpadEnter'], onPress: go });
          focusLater(input);
        },
        age: function () {
          question('How old are you, ' + shownName() + '?', 380, 90, 540);
          var input = place(el('input', 'l1-input l1-age', null, ui), 560, 210, 180, 120);
          input.type = 'text';
          input.inputMode = 'numeric';
          input.maxLength = 2;
          input.setAttribute('pattern', '[0-9]*');
          input.setAttribute('autocomplete', 'off');
          input.setAttribute('enterkeyhint', 'next');
          input.setAttribute('aria-label', 'Your age, 1 to 50');
          input.setAttribute('data-l1', 'age');
          input.value = String(draft.age);
          function read() { var v = parseInt(input.value, 10); return isFinite(v) ? U.clampAge(v) : draft.age; }
          function bump(d) { draft.age = U.clampAge(read() + d); input.value = String(draft.age); sfx(d > 0 ? 'ding2' : 'pop'); }
          function go() { draft.age = read(); input.value = String(draft.age); sfx('ding2'); show('mode'); }
          host.listen(input, 'input', function () { var v = input.value.replace(/[^0-9]/g, '').slice(0, 2); if (v !== input.value) input.value = v; });
          host.listen(input, 'focus', function () { input.select(); });
          host.listen(input, 'blur', function () { if (input.isConnected) { draft.age = read(); input.value = String(draft.age); } });
          host.listen(input, 'keydown', function (e) {
            if (e.key === 'Enter') { e.preventDefault(); go(); }
            else if (e.key === 'Escape') { e.preventDefault(); sfx('pop'); show('name'); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); bump(1); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); bump(-1); }
          });
          var minus = host.button({ label: '−', x: 410, y: 215, w: 130, h: 110, cls: 'big pink', keys: ['Minus', 'NumpadSubtract', 'ArrowDown', 'ArrowLeft'], onPress: function () { bump(-1); } });
          minus.setAttribute('aria-label', 'Younger'); minus.setAttribute('data-l1', 'minus'); minus.style.fontSize = '70px';
          var plus = host.button({ label: '+', x: 760, y: 215, w: 130, h: 110, cls: 'big mint', keys: ['Equal', 'NumpadAdd', 'ArrowUp', 'ArrowRight'], onPress: function () { bump(1); } });
          plus.setAttribute('aria-label', 'Older'); plus.setAttribute('data-l1', 'plus'); plus.style.fontSize = '70px';
          hint('Any age from 1 to 50. Type it, or tap − and +', 420, 345);
          backBtn(390, 400, 'name');
          host.button({ label: 'Next ▶', x: 560, y: 400, w: 350, h: 110, cls: 'big mint', keys: ['Enter', 'NumpadEnter'], onPress: go });
          focusLater(input);
        },
        mode: function () {
          question('All the holidays, or just one?', 330, 80, 610).style.fontSize = '38px';
          var all = host.button({
            label: '', x: 330, y: 180, w: 290, h: 275, cls: 'l1-choice purple', keys: ['Digit1', 'Numpad1', 'KeyA'],
            onPress: function () { draft.mode = 'all'; sfx('ding2'); show('go'); }
          });
          all.setAttribute('data-l1', 'all');
          el('div', 'ic', '🎉', all); el('div', null, 'ALL the holidays', all); el('div', 'sm', 'Christmas, New Year, Birthday and Halloween. Press 1', all);
          var one = host.button({
            label: '', x: 640, y: 180, w: 290, h: 275, cls: 'l1-choice orange', keys: ['Digit2', 'Numpad2', 'KeyJ', 'KeyO'],
            onPress: function () { draft.mode = 'one'; sfx('ding2'); show('holiday'); }
          });
          one.setAttribute('data-l1', 'one');
          el('div', 'ic', '⭐', one); el('div', null, 'JUST ONE', one); el('div', 'sm', 'You pick which holiday. Press 2', one);
          backBtn(330, 480, 'age');
        },
        holiday: function () {
          question('Which holiday?', 340, 60, 600);
          for (var i = 0; i < HOL_ORDER.length; i++) (function (h, i) {
            var info = HOL[h];
            var b = host.button({
              label: '', x: 330 + (i % 2) * 310, y: 140 + Math.floor(i / 2) * 175, w: 290, h: 155,
              cls: 'l1-choice ' + HOL_CLS[h], keys: ['Digit' + (i + 1), 'Numpad' + (i + 1), HOL_KEYS[h]],
              onPress: function () { draft.holiday = h; sfx('ding2'); show('go'); }
            });
            b.setAttribute('data-hol', h);
            el('div', 'ic', info.icon, b); el('div', null, (i + 1) + '  ' + info.name, b);
          })(HOL_ORDER[i], i);
          backBtn(330, 500, 'mode');
        },
        go: function () {
          question('Ready, ' + shownName() + '?', 380, 70, 540).style.textAlign = 'center';
          var lines = [charName() + ', age ' + draft.age];
          if (draft.mode === 'all') lines.push('🎉 ALL the holidays!', '🎄 🎆 🎂 🎃');
          else lines.push(HOL[draft.holiday].icon + ' ' + HOL[draft.holiday].name + ' party!');
          for (var i = 0; i < lines.length; i++) place(el('div', 'l1-sum', lines[i], ui), 380, 150 + i * 48);
          backBtn(390, 420, draft.mode === 'one' ? 'holiday' : 'mode');
          var cls = draft.mode === 'one' ? 'big l1-choice ' + HOL_CLS[draft.holiday] : 'big pink';
          var b = host.button({ label: 'Let\'s party! 🎉', x: 560, y: 405, w: 360, h: 125, cls: cls, keys: ['Enter', 'NumpadEnter', 'Space'], onPress: start });
          b.setAttribute('data-l1', 'party');
        }
      };

      var started = false;
      function start() {
        if (started) return;
        started = true;
        st.charId = draft.charId;
        st.name = U.cleanName(draft.name) || charName();
        st.age = U.clampAge(draft.age);
        st.mode = draft.mode;
        st.holiday = draft.mode === 'one' ? draft.holiday : 'christmas';
        st.results.cake = null;
        st.results.masks = [];
        sfx('tada');
        host.confetti(740, 460, 120);
        host.complete();
      }

      show('char');

      function drawBalloon(ctx, c, x, y) {
        ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, y + 44); ctx.quadraticCurveTo(x + 8, y + 90, x - 4, y + 140); ctx.stroke();
        ctx.fillStyle = c; ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(x, y, 32, 42, 0, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath(); ctx.ellipse(x - 11, y - 14, 7, 12, -0.4, 0, TAU); ctx.fill();
      }

      return {
        update: function (dt) { t += dt; stepT += dt; },
        draw: function (ctx) {
          ctx.drawImage(bg, 0, 0, W, H);
          if (step === 'go' && draft.mode === 'one') { // the chosen holiday themes the last card
            var tint = HOL_TINT[draft.holiday];
            ctx.globalAlpha = Math.min(0.75, stepT * 2);
            ctx.fillStyle = tint[0]; ctx.fillRect(0, 0, W, H / 2);
            ctx.fillStyle = tint[1]; ctx.fillRect(0, H / 2, W, H / 2);
            ctx.globalAlpha = 1;
            ctx.font = '54px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            for (var k = 0; k < 7; k++) ctx.fillText(HOL[draft.holiday].icon, 120 + k * 125, 590 + Math.sin(t * 2 + k) * 12);
          }
          for (var i = 0; i < BALLOONS.length; i++) {
            var bl = BALLOONS[i];
            if (step !== 'char' && bl[1] < 300) continue; // keep the left side clear for the big character
            drawBalloon(ctx, bl[0], bl[1], bl[2] + Math.sin(t * 1.3 + i) * 10);
          }
          if (step === 'char') {
            for (var p = 0; p < portraits.length; p++) {
              var pr = portraits[p], c2 = pr.c2;
              var ph = (t + pr.i * 1.4) % 5;
              c2.setTransform(2, 0, 0, 2, 0, 0);
              c2.clearRect(0, 0, 210, 210);
              Chars.portrait(c2, pr.id, 105, 112, 200, { move: ph < 1.6 ? SIGNATURE[pr.id] : 'idle', t: t });
            }
          } else {
            var mv = BIG_MOVES[Math.floor(t / 1.6) % BIG_MOVES.length];
            if (draft.charId === 'florence' && mv === 'dance3') mv = 'boo';
            Chars.draw(ctx, draft.charId, 175, 560, 1.45, { move: step === 'go' ? 'cheer' : mv, t: t });
            var nm = liveName ? (U.cleanName(liveName.value) || charName()) : shownName();
            ctx.font = 'bold 34px "Comic Sans MS", "Chalkboard SE", sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.fillStyle = '#fff';
            ctx.strokeText(nm, 175, 600); ctx.fillText(nm, 175, 600);
          }
        },
        destroy: function () { clearTimeout(focusTimer); portraits.length = 0; },
        getState: function () { return { step: step, draft: draft }; }
      };
    }
  });

  // Static party-room backdrop, drawn once.
  function makeBg(host) {
    var k = Math.max(1, Math.min(2, host.canvas.width / W));
    var c = document.createElement('canvas');
    c.width = W * k; c.height = H * k;
    var g = c.getContext('2d');
    g.scale(k, k);
    var grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, '#7B3FE4'); grd.addColorStop(0.6, '#C2306F'); grd.addColorStop(1, '#FF8A5B');
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.08)';
    for (var i = 0; i < 14; i++) { g.beginPath(); g.arc((i * 173) % W, (i * 97) % H, 30 + (i % 4) * 25, 0, TAU); g.fill(); }
    var cols = ['#FFB703', '#2EC4B6', '#FF5FA2', '#4EA8DE', '#FFFFFF'];
    g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, 6); g.quadraticCurveTo(W / 2, 46, W, 6); g.stroke();
    for (var f = 0; f < 24; f++) { // bunting
      var x = 20 + f * 40, y = 6 + 40 * (1 - Math.pow((x - W / 2) / (W / 2), 2)) * 0.97;
      g.fillStyle = cols[f % cols.length];
      g.beginPath(); g.moveTo(x - 15, y); g.lineTo(x + 15, y); g.lineTo(x, y + 30); g.closePath(); g.fill();
    }
    for (var d = 0; d < 70; d++) { // confetti dots
      g.fillStyle = cols[d % cols.length];
      g.globalAlpha = 0.5;
      g.fillRect((d * 211) % W, 60 + (d * 131) % (H - 60), 6, 4);
    }
    g.globalAlpha = 1;
    return c;
  }
})();
