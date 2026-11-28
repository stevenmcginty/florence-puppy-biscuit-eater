/* Holiday Party - level6.js: the trophy.
 * Podium, a gold trophy drawn in code, the player cheering, "WELL DONE <NAME>!", the headline,
 * a little gallery of what was made (cake / masks, only if present), confetti and fireworks.
 * [Play again] -> host.complete() (core goes back to level 1). [Home] -> ../index.html
 */
(function () {
  'use strict';

  var W = 960, H = 640, TAU = Math.PI * 2;
  var FW_COLS = ['#FF5FA2', '#FFB703', '#2EC4B6', '#4EA8DE', '#B784FF', '#FF8A1F', '#FFFFFF'];

  function injectStyle() {
    if (document.getElementById('l6-style')) return;
    var s = document.createElement('style');
    s.id = 'l6-style';
    s.textContent = [
      '.l6-head{position:absolute;left:90px;width:780px;text-align:center;font-weight:bold;pointer-events:none;line-height:1.05;white-space:nowrap}',
      '.l6-well{top:14px;font-size:56px;color:#FFD23F;text-shadow:0 5px 0 #8A4B00,0 0 22px rgba(255,210,63,.55)}',
      '.l6-line{top:84px;font-size:34px;color:#fff;text-shadow:0 4px 0 rgba(0,0,0,.35)}',
      '.l6-made{position:absolute;left:700px;top:150px;width:240px;text-align:center;font-size:24px;color:#fff;pointer-events:none;text-shadow:0 3px 0 rgba(0,0,0,.35)}'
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
  function isPic(c) { return !!c && typeof c === 'object' && c.width > 0 && c.height > 0 && typeof c.getContext === 'function'; }

  Party.registerLevel(6, {
    title: 'Trophy Time',
    holiday: null,
    intro: ['You did it!'],
    create: function (host) {
      injectStyle();
      var st = host.state, Chars = host.Chars, A = host.Audio, HOL = Party.holidays, ui = host.ui;
      var name = Party.util.cleanName(st.name) || (Chars.info[st.charId] || Chars.info.lily).name;
      var charId = Chars.info[st.charId] ? st.charId : 'lily';
      var headline = st.mode === 'one'
        ? 'Best ' + (HOL[st.holiday] ? HOL[st.holiday].name : 'party') + ' ever!'
        : 'Holiday Party Champion!';

      var well = el('div', 'l6-head l6-well', 'WELL DONE ' + name.toUpperCase() + '!', ui);
      if (name.length > 10) well.style.fontSize = '46px';
      well.setAttribute('data-l6', 'well');
      el('div', 'l6-head l6-line', headline, ui).setAttribute('data-l6', 'headline');

      var res = st.results || {};
      var cake = isPic(res.cake) ? res.cake : null;
      var masks = [];
      if (res.masks && res.masks.length) for (var i = 0; i < res.masks.length && masks.length < 6; i++) if (isPic(res.masks[i])) masks.push(res.masks[i]);
      var gallery = !!(cake || masks.length);
      if (gallery) el('div', 'l6-made', 'You made:', ui);

      host.button({ label: 'Play again 🔁', x: 20, y: 530, w: 250, h: 96, cls: 'mint', keys: ['Enter', 'NumpadEnter', 'KeyR'], onPress: function () { host.complete(); } })
        .setAttribute('data-l6', 'again');
      var home = el('a', 'pbtn sky', 'Home 🏠', ui);
      home.href = '../index.html';
      home.setAttribute('data-l6', 'home');
      home.style.left = '690px'; home.style.top = '530px'; home.style.width = '250px'; home.style.height = '96px';
      host.listen(window, 'keydown', function (e) {
        if (e.code === 'KeyH' && !e.repeat && !(e.target && e.target.tagName === 'INPUT')) location.href = '../index.html';
      });

      // fireworks: a fixed pool, no per-frame garbage
      var sparks = [], rockets = [];
      for (var s = 0; s < 360; s++) sparks.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, c: '#fff' });
      for (var r = 0; r < 6; r++) rockets.push({ on: false, x: 0, y: 0, vy: 0, ty: 0, c: '#fff' });
      var sparkIx = 0, t = 0, nextRocket = 0.4, nextConfetti = 0.1, cheered = false;

      function launch() {
        for (var i = 0; i < rockets.length; i++) if (!rockets[i].on) {
          var k = rockets[i];
          k.on = true; k.x = 80 + Math.random() * (W - 160); k.y = H + 10; k.vy = -520 - Math.random() * 160;
          k.ty = 90 + Math.random() * 200; k.c = FW_COLS[(Math.random() * FW_COLS.length) | 0];
          return;
        }
      }
      function burst(x, y, c) {
        var n = 46;
        for (var i = 0; i < n; i++) {
          var p = sparks[sparkIx]; sparkIx = (sparkIx + 1) % sparks.length;
          var a = i / n * TAU, sp = 120 + Math.random() * 120;
          p.on = true; p.x = x; p.y = y; p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
          p.max = p.life = 1 + Math.random() * 0.6; p.c = c;
        }
        if (A) A.sfx('crackle');
      }

      if (A) A.sfx('tada');
      host.confetti(W / 2, 120, 140);

      function drawTrophy(ctx, x, y, sc) { // x,y = bottom centre of the base
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(sc, sc);
        ctx.rotate(Math.sin(t * 1.6) * 0.03);
        ctx.lineJoin = 'round'; ctx.lineWidth = 6; ctx.strokeStyle = '#7A4A00';
        // base
        ctx.fillStyle = '#5B3A29';
        ctx.beginPath(); ctx.rect(-62, -36, 124, 36); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#FFD23F';
        ctx.beginPath(); ctx.rect(-36, -28, 72, 20); ctx.fill();
        ctx.fillStyle = '#7A4A00'; ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('No. 1', 0, -18);
        ctx.fillStyle = '#E8A800';
        ctx.beginPath(); ctx.rect(-40, -58, 80, 22); ctx.fill(); ctx.stroke();
        // stem
        ctx.fillStyle = '#FFC93C';
        ctx.beginPath(); ctx.moveTo(-14, -58); ctx.lineTo(-9, -100); ctx.lineTo(9, -100); ctx.lineTo(14, -58); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(0, -104, 26, 9, 0, 0, TAU); ctx.fill(); ctx.stroke();
        // handles
        ctx.strokeStyle = '#7A4A00'; ctx.lineWidth = 20;
        ctx.beginPath(); ctx.arc(-74, -170, 30, Math.PI * 0.45, Math.PI * 1.6); ctx.stroke();
        ctx.beginPath(); ctx.arc(74, -170, 30, Math.PI * 1.4, Math.PI * 0.55); ctx.stroke();
        ctx.strokeStyle = '#FFC93C'; ctx.lineWidth = 11;
        ctx.beginPath(); ctx.arc(-74, -170, 30, Math.PI * 0.45, Math.PI * 1.6); ctx.stroke();
        ctx.beginPath(); ctx.arc(74, -170, 30, Math.PI * 1.4, Math.PI * 0.55); ctx.stroke();
        // cup
        ctx.lineWidth = 6; ctx.strokeStyle = '#7A4A00'; ctx.fillStyle = '#FFC93C';
        ctx.beginPath();
        ctx.moveTo(-80, -210);
        ctx.bezierCurveTo(-80, -140, -50, -108, 0, -108);
        ctx.bezierCurveTo(50, -108, 80, -140, 80, -210);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#FFE58A';
        ctx.beginPath(); ctx.ellipse(0, -210, 80, 14, 0, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#E8A800';
        ctx.beginPath(); ctx.ellipse(0, -210, 66, 8, 0, 0, TAU); ctx.fill();
        // shine
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.beginPath(); ctx.moveTo(-56, -196); ctx.bezierCurveTo(-58, -160, -44, -134, -24, -124); ctx.lineTo(-34, -126);
        ctx.bezierCurveTo(-58, -140, -66, -168, -64, -196); ctx.closePath(); ctx.fill();
        // star
        ctx.fillStyle = '#FF5FA2'; ctx.strokeStyle = '#7A4A00'; ctx.lineWidth = 3;
        ctx.beginPath();
        for (var i = 0; i < 10; i++) {
          var rr = i % 2 ? 11 : 26, a = -Math.PI / 2 + i * Math.PI / 5;
          ctx.lineTo(Math.cos(a) * rr, -160 + Math.sin(a) * rr);
        }
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.restore();
        // twinkles
        ctx.fillStyle = '#fff';
        for (var k = 0; k < 4; k++) {
          var tw = (t * 1.3 + k * 0.37) % 1, sz = Math.sin(tw * Math.PI) * 9 * sc;
          var tx = x + Math.cos(k * 1.9) * 95 * sc, ty = y - 170 * sc + Math.sin(k * 2.7) * 70 * sc;
          ctx.beginPath(); ctx.moveTo(tx, ty - sz); ctx.lineTo(tx + sz * 0.3, ty); ctx.lineTo(tx, ty + sz); ctx.lineTo(tx - sz * 0.3, ty); ctx.closePath(); ctx.fill();
          ctx.beginPath(); ctx.moveTo(tx - sz, ty); ctx.lineTo(tx, ty + sz * 0.3); ctx.lineTo(tx + sz, ty); ctx.lineTo(tx, ty - sz * 0.3); ctx.closePath(); ctx.fill();
        }
      }
      function block(ctx, x, y, w, h, top, side, label) {
        ctx.fillStyle = top; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.rect(x, y, w, h); ctx.fill(); ctx.stroke();
        ctx.fillStyle = side; ctx.fillRect(x + 2, y + 2, w - 4, 14);
        ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.font = 'bold 54px "Comic Sans MS", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, x + w / 2, y + h / 2 + 8);
      }
      function frame(ctx, pic, x, y, size) {
        ctx.fillStyle = '#FFFBF2'; ctx.strokeStyle = '#FFB703'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.rect(x - 4, y - 4, size + 8, size + 8); ctx.fill(); ctx.stroke();
        var k = Math.min(size / pic.width, size / pic.height), w = pic.width * k, h = pic.height * k;
        try { ctx.drawImage(pic, x + (size - w) / 2, y + (size - h) / 2, w, h); } catch (e) { /* not drawable */ }
      }

      return {
        update: function (dt) {
          t += dt;
          nextRocket -= dt;
          if (nextRocket <= 0) { launch(); nextRocket = 0.55 + Math.random() * 0.7; }
          nextConfetti -= dt;
          if (nextConfetti <= 0) { host.confetti(120 + Math.random() * (W - 240), 40, 30); nextConfetti = 1.6 + Math.random(); }
          if (!cheered && t > 0.8) { cheered = true; if (A) A.sfx('cheer'); }
          for (var i = 0; i < rockets.length; i++) {
            var k = rockets[i];
            if (!k.on) continue;
            k.y += k.vy * dt;
            if (k.y <= k.ty) { k.on = false; burst(k.x, k.y, k.c); }
          }
          for (var j = 0; j < sparks.length; j++) {
            var p = sparks[j];
            if (!p.on) continue;
            p.vy += 120 * dt; p.vx *= (1 - 1.2 * dt); p.vy *= (1 - 1.2 * dt);
            p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
            if (p.life <= 0) p.on = false;
          }
        },
        draw: function (ctx) {
          // night stage
          ctx.fillStyle = '#1A0F3A'; ctx.fillRect(0, 0, W, H);
          ctx.fillStyle = '#2A1650'; ctx.fillRect(0, 300, W, H - 300);
          // spotlight beams
          ctx.globalAlpha = 0.13; ctx.fillStyle = '#FFE58A';
          for (var b = 0; b < 3; b++) {
            var a = Math.sin(t * 0.7 + b * 2.1) * 0.35, sx = 180 + b * 300;
            ctx.beginPath(); ctx.moveTo(sx, -10);
            ctx.lineTo(480 + Math.sin(a) * 600 - 90, 470); ctx.lineTo(480 + Math.sin(a) * 600 + 90, 470); ctx.closePath(); ctx.fill();
          }
          ctx.globalAlpha = 1;
          // stars
          ctx.fillStyle = '#fff';
          for (var s = 0; s < 40; s++) {
            ctx.globalAlpha = 0.35 + 0.35 * Math.sin(t * 2 + s * 1.7);
            ctx.fillRect((s * 233) % W, (s * 71) % 280, 3, 3);
          }
          ctx.globalAlpha = 1;
          // fireworks
          for (var i = 0; i < rockets.length; i++) {
            var k = rockets[i];
            if (!k.on) continue;
            ctx.fillStyle = k.c; ctx.fillRect(k.x - 2, k.y - 2, 4, 12);
          }
          for (var j = 0; j < sparks.length; j++) {
            var p = sparks[j];
            if (!p.on) continue;
            ctx.globalAlpha = Math.max(0, p.life / p.max);
            ctx.fillStyle = p.c; ctx.fillRect(p.x - 2.5, p.y - 2.5, 5, 5);
          }
          ctx.globalAlpha = 1;
          // curtains
          ctx.fillStyle = '#B3122E';
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(70, 0); ctx.quadraticCurveTo(40, 300, 60, 640); ctx.lineTo(0, 640); ctx.closePath(); ctx.fill();
          ctx.beginPath(); ctx.moveTo(W, 0); ctx.lineTo(W - 70, 0); ctx.quadraticCurveTo(W - 40, 300, W - 60, 640); ctx.lineTo(W, 640); ctx.closePath(); ctx.fill();
          // podium
          block(ctx, 300, 520, 120, 120, '#C9D3DD', '#E8EEF3', '2');
          block(ctx, 540, 550, 120, 90, '#D98B4A', '#EDB07D', '3');
          block(ctx, 420, 470, 120, 170, '#FFC93C', '#FFE58A', '1');
          ctx.globalAlpha = 0.22; ctx.fillStyle = '#FFF3C4'; // spotlight on the winner
          ctx.beginPath(); ctx.ellipse(480, 345, 120, 150, 0, 0, TAU); ctx.fill();
          ctx.globalAlpha = 1;
          Chars.draw(ctx, charId, 480, 472, 1.12, { move: 'cheer', t: t, facing: 1 });
          // the big trophy
          var tx = gallery ? 165 : 190, ty = 500;
          ctx.fillStyle = '#5B22A8'; ctx.fillRect(tx - 80, ty, 160, 26);
          drawTrophy(ctx, tx, ty, gallery ? 1.0 : 1.15);
          // gallery
          if (gallery) {
            var y = 190;
            if (cake) { frame(ctx, cake, 745, y, 150); y += 172; }
            var n = masks.length, size = n > 2 ? 64 : 96, per = Math.max(1, Math.floor(220 / (size + 14)));
            for (var m = 0; m < n; m++) {
              var col = m % per, row = Math.floor(m / per);
              var cols = Math.min(per, n - row * per), x0 = 820 - (cols * (size + 14) - 14) / 2;
              frame(ctx, masks[m], x0 + col * (size + 14), y + row * (size + 16), size);
            }
          } else {
            ctx.font = '64px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('🎉', 790 + Math.sin(t * 2) * 8, 300);
            ctx.fillText('⭐', 860, 400 + Math.sin(t * 2.4) * 8);
          }
        },
        destroy: function () { sparks.length = 0; rockets.length = 0; },
        getState: function () { return { name: name, headline: headline, gallery: gallery, masks: masks.length, cake: !!cake }; }
      };
    }
  });
})();
