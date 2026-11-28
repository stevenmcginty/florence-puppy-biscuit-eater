/* Florence's Gloom Dash - game-dance.js (J3): the Dance-Off rhythm HUD.
 * Self-contained DOM + injected CSS (spec section 8). Three columns (left / up / right), notes fall to a hit line,
 * windows Perfect +-120 ms / Good +-250 ms, misses are harmless. The engine owns the beat clock and the scoring;
 * this module owns the pattern, the DOM and the judging.
 *
 *   GD.Dance.begin({ bpm, seed, notes:16 })   builds the pattern, shows the HUD
 *   GD.Dance.update(beat)                     call every frame with GD.sound.danceBeat(); returns false once finished
 *   GD.Dance.press(col, beat)                 col 0|1|2 -> 'perfect'|'good'|null
 *   GD.Dance.stats()                          {perfects, goods, misses, combo, best, total, fullCombo}
 *   GD.Dance.setCoins(n) / GD.Dance.hide()
 *   GD.Dance.onJudge = function (col, judgement, noteIndex) {}      engine hook (animations, coins, sfx)
 */
(function () {
  'use strict';
  var GD = window.GD;
  if (!GD || !GD.util) { console.error('[GD.Dance] core.js missing'); return; }
  var U = GD.util;

  var TRAVEL = 3.0;            // beats a note takes from the top to the hit line
  var HIT_Y = 0.80;            // hit line, fraction of the board height
  var COLS = [
    { name: 'left', col: '#FF4F9A', glow: 'rgba(255,79,154,.55)', rot: -90 },
    { name: 'up', col: '#FFC83D', glow: 'rgba(255,200,61,.55)', rot: 0 },
    { name: 'right', col: '#9BD8FF', glow: 'rgba(155,216,255,.55)', rot: 90 }
  ];
  var ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 L22 14 H15.2 V21.5 H8.8 V14 H2 Z" fill="currentColor" stroke="rgba(20,16,43,.55)" stroke-width="1.2" stroke-linejoin="round"/></svg>';

  var CSS = [
    '#gd-dance{position:fixed;inset:0;z-index:9;pointer-events:none;display:none;font-family:ui-rounded,"Nunito","Trebuchet MS",system-ui,sans-serif;color:#F4EFE6;-webkit-user-select:none;user-select:none}',
    '#gd-dance.on{display:block}',
    '#gd-dance .gdd-top{position:absolute;left:0;right:0;top:calc(env(safe-area-inset-top,0px) + 3.2vmin);text-align:center;text-shadow:0 2px 0 #3A1F5C,0 0 14px rgba(194,24,91,.7)}',
    '#gd-dance .gdd-title{font-size:clamp(20px,5.4vmin,40px);font-weight:900;letter-spacing:.06em;color:#FFC83D}',
    '#gd-dance .gdd-sub{font-size:clamp(14px,3vmin,20px);font-weight:700;opacity:.92;margin-top:.15em}',
    '#gd-dance .gdd-board{position:absolute;left:50%;transform:translateX(-50%);width:min(92vw,max(300px,70vh));top:17%;bottom:7%;display:flex;gap:1.6%}',
    '@media (max-aspect-ratio:1/1){#gd-dance .gdd-board{top:47%;bottom:5%}}',
    '@media (min-aspect-ratio:1/1){#gd-dance .gdd-board{left:auto;right:3vw;transform:none;width:min(40vw,max(270px,64vh))}}',
    '#gd-dance .gdd-col{position:relative;flex:1;border-radius:18px;background:linear-gradient(180deg,rgba(20,16,43,0) 0%,rgba(20,16,43,.34) 38%,rgba(58,31,92,.5) 100%);border:1px solid rgba(244,239,230,.12);overflow:hidden;transition:background .08s}',
    '#gd-dance .gdd-col.hit{background:linear-gradient(180deg,rgba(20,16,43,0) 0%,var(--g) 100%)}',
    '#gd-dance .gdd-line{position:absolute;left:0;right:0;top:' + (HIT_Y * 100) + '%;height:0;border-top:2px dashed rgba(244,239,230,.45)}',
    '#gd-dance .gdd-target{position:absolute;left:50%;top:' + (HIT_Y * 100) + '%;width:78%;aspect-ratio:1;max-width:84px;transform:translate(-50%,-50%);border-radius:50%;border:3px solid var(--c);box-shadow:0 0 14px var(--g),inset 0 0 12px var(--g);opacity:.7}',
    '#gd-dance .gdd-target svg{position:absolute;inset:22%;width:56%;height:56%;color:var(--c);opacity:.5}',
    '#gd-dance .gdd-note{position:absolute;left:50%;top:0;width:78%;aspect-ratio:1;max-width:84px;border-radius:50%;color:#14102B;background:radial-gradient(circle at 35% 28%,#fff 0,var(--c) 38%,var(--c) 100%);box-shadow:0 3px 0 rgba(20,16,43,.55),0 0 18px var(--g);will-change:transform;display:none}',
    '#gd-dance .gdd-note svg{position:absolute;inset:18%;width:64%;height:64%}',
    '#gd-dance .gdd-note.done{opacity:0;transition:opacity .18s,transform .18s}',
    '#gd-dance .gdd-note.miss{filter:grayscale(1);opacity:.35}',
    '#gd-dance .gdd-judge{position:absolute;left:50%;top:' + (HIT_Y * 100 - 14) + '%;transform:translateX(-50%);font-size:clamp(22px,6vmin,46px);font-weight:900;letter-spacing:.04em;text-shadow:0 2px 0 #14102B,0 0 18px currentColor;opacity:0;white-space:nowrap}',
    '#gd-dance .gdd-judge.pop{animation:gddPop .6s ease-out}',
    '#gd-dance .gdd-count{position:absolute;left:50%;top:44%;transform:translate(-50%,-50%);font-size:clamp(70px,24vmin,200px);font-weight:900;color:#F4EFE6;text-shadow:0 5px 0 #3A1F5C,0 0 36px rgba(255,200,61,.8);opacity:0}',
    '#gd-dance .gdd-count.pop{animation:gddCount .5s ease-out}',
    '@keyframes gddPop{0%{opacity:0;transform:translateX(-50%) scale(.6)}18%{opacity:1;transform:translateX(-50%) scale(1.18)}100%{opacity:0;transform:translateX(-50%) translateY(-28px) scale(1)}}',
    '@keyframes gddCount{0%{opacity:0;transform:translate(-50%,-50%) scale(1.7)}25%{opacity:1;transform:translate(-50%,-50%) scale(1)}100%{opacity:0;transform:translate(-50%,-50%) scale(.82)}}',
    '@media (prefers-reduced-motion:reduce){#gd-dance .gdd-judge.pop,#gd-dance .gdd-count.pop{animation-duration:.01s;animation-fill-mode:forwards}#gd-dance .gdd-note.done{transition:none}}'
  ].join('\n');

  var root = null, boardEl, colEls = [], noteEls = [], judgeEl, countEl, titleEl, subEl;
  var notes = [], boardH = 1, bpm = 112, perfectWin = 0.224, goodWin = 0.467, lastCount = 99, active = false, total = 16, endBeat = 0;
  var st = { perfects: 0, goods: 0, misses: 0, combo: 0, best: 0, total: 16, fullCombo: false, coins: 0 };

  function build() {
    if (root) return;
    var style = document.createElement('style'); style.id = 'gd-dance-css'; style.textContent = CSS; document.head.appendChild(style);
    root = document.createElement('div'); root.id = 'gd-dance'; root.setAttribute('aria-hidden', 'true');
    root.innerHTML = '<div class="gdd-top"><div class="gdd-title">DANCE-OFF!</div><div class="gdd-sub"></div></div><div class="gdd-board"></div><div class="gdd-count"></div>';
    document.body.appendChild(root);
    boardEl = root.querySelector('.gdd-board'); countEl = root.querySelector('.gdd-count'); titleEl = root.querySelector('.gdd-title'); subEl = root.querySelector('.gdd-sub');
    for (var c = 0; c < 3; c++) {
      var col = document.createElement('div'); col.className = 'gdd-col';
      col.style.setProperty('--c', COLS[c].col); col.style.setProperty('--g', COLS[c].glow);
      col.innerHTML = '<div class="gdd-line"></div><div class="gdd-target"><div style="position:absolute;inset:0;transform:rotate(' + COLS[c].rot + 'deg)">' + ARROW + '</div></div>';
      boardEl.appendChild(col); colEls.push(col);
    }
    judgeEl = document.createElement('div'); judgeEl.className = 'gdd-judge'; boardEl.appendChild(judgeEl);
    window.addEventListener('resize', measure);
  }
  function measure() { if (boardEl) boardH = Math.max(1, boardEl.clientHeight); }
  function ensureNote(i) {
    while (noteEls.length <= i) {
      var n = document.createElement('div'); n.className = 'gdd-note'; n.innerHTML = '<div style="position:absolute;inset:0"></div>';
      noteEls.push(n);
    }
    return noteEls[i];
  }

  function pattern(seed, n) {
    var rng = U.rand((seed | 0) + 4242), cols = [], prev = -1, run = 0;
    for (var i = 0; i < n; i++) {
      var c = Math.floor(rng() * 3);
      if (c === prev) { run++; if (run >= 2) { c = (c + 1 + Math.floor(rng() * 2)) % 3; run = 0; } } else run = 0;
      cols.push(c); prev = c;
    }
    return cols;
  }

  function flashJudge(text, color) {
    judgeEl.textContent = text; judgeEl.style.color = color;
    judgeEl.classList.remove('pop'); void judgeEl.offsetWidth; judgeEl.classList.add('pop');
  }
  function updateSub() {
    subEl.textContent = (st.combo > 1 ? 'Combo x' + st.combo + '  ·  ' : '') + st.coins + ' coins';
  }

  var D = GD.Dance = { onJudge: null, active: function () { return active; } };

  D.begin = function (cfg) {
    cfg = cfg || {};
    build();
    bpm = cfg.bpm || 112; total = cfg.notes || 16;
    perfectWin = 0.12 * bpm / 60; goodWin = 0.25 * bpm / 60;
    var cols = pattern(cfg.seed, total), i;
    for (i = 0; i < noteEls.length; i++) { noteEls[i].style.display = 'none'; if (noteEls[i].parentNode) noteEls[i].parentNode.removeChild(noteEls[i]); }
    notes.length = 0;
    for (i = 0; i < total; i++) {
      var el = ensureNote(i), c = cols[i];
      el.className = 'gdd-note'; el.style.display = 'none';
      el.style.setProperty('--c', COLS[c].col); el.style.setProperty('--g', COLS[c].glow);
      el.firstChild.innerHTML = '<div style="position:absolute;inset:0;transform:rotate(' + COLS[c].rot + 'deg)">' + ARROW + '</div>';
      colEls[c].appendChild(el);
      notes.push({ beat: i, col: c, state: 0, el: el });       // state 0 pending, 1 perfect, 2 good, 3 miss
    }
    st.perfects = st.goods = st.misses = st.combo = st.best = st.coins = 0; st.total = total; st.fullCombo = false;
    endBeat = total - 1 + goodWin + 1.2;
    lastCount = 99; active = true;
    root.classList.add('on'); root.setAttribute('aria-hidden', 'false');
    judgeEl.style.opacity = '0'; titleEl.textContent = 'DANCE-OFF!';
    updateSub();
    measure();
    return D;
  };

  D.update = function (beat) {
    if (!active) return false;
    // count-in: beats -4..-1 show 4,3,2,1
    if (beat < 0) {
      var cnt = Math.ceil(-beat);
      if (cnt !== lastCount && cnt >= 1 && cnt <= 4) {
        lastCount = cnt; countEl.textContent = String(cnt);
        countEl.classList.remove('pop'); void countEl.offsetWidth; countEl.classList.add('pop');
      }
    } else if (lastCount !== 0) {
      lastCount = 0; countEl.textContent = 'GO!'; countEl.classList.remove('pop'); void countEl.offsetWidth; countEl.classList.add('pop');
    }
    var i, n, y;
    for (i = 0; i < notes.length; i++) {
      n = notes[i];
      if (n.state === 0 && beat > n.beat + goodWin) {
        n.state = 3; st.misses++; st.combo = 0; n.el.classList.add('miss');
        flashJudge('Miss', '#C2185B'); updateSub();
        if (D.onJudge) D.onJudge(n.col, 'miss', i);
      }
      if (n.state === 3 && beat > n.beat + goodWin + 0.7) { n.el.style.display = 'none'; continue; }
      var ahead = n.beat - beat;
      if (n.state === 0 || n.state === 3) {
        if (ahead > TRAVEL + 0.2) { n.el.style.display = 'none'; continue; }
        y = (HIT_Y - (ahead / TRAVEL) * HIT_Y) * boardH;
        n.el.style.display = 'block';
        n.el.style.transform = 'translate3d(-50%,' + Math.round(y - n.el.offsetHeight * 0.5) + 'px,0)';
      }
    }
    return beat < endBeat;
  };

  D.press = function (col, beat) {
    if (!active) return null;
    var best = -1, bd = 9, i, d;
    colEls[col].classList.add('hit');
    setTimeout(function () { if (colEls[col]) colEls[col].classList.remove('hit'); }, 110);
    for (i = 0; i < notes.length; i++) {
      if (notes[i].state !== 0 || notes[i].col !== col) continue;
      d = Math.abs(beat - notes[i].beat);
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0 || bd > goodWin) return null;
    var n = notes[best], j = bd <= perfectWin ? 'perfect' : 'good';
    n.state = j === 'perfect' ? 1 : 2;
    n.el.classList.add('done'); n.el.style.transform += ' scale(1.5)';
    if (j === 'perfect') { st.perfects++; flashJudge('PERFECT!', '#FFC83D'); } else { st.goods++; flashJudge('Good', '#9BD8FF'); }
    st.combo++; if (st.combo > st.best) st.best = st.combo;
    if (D.onJudge) D.onJudge(col, j, best);
    updateSub();
    return j;
  };

  D.setCoins = function (n) { st.coins = n; if (active) updateSub(); };
  D.stats = function () { st.fullCombo = st.misses === 0 && (st.perfects + st.goods) === st.total; return st; };
  D.hide = function () {
    active = false;
    if (root) { root.classList.remove('on'); root.setAttribute('aria-hidden', 'true'); }
  };
  D.noteCount = function () { return notes.length; };
  D.pendingBeat = function (col) {          // beat of the next unhit note in a column (the dev bot uses this)
    for (var i = 0; i < notes.length; i++) if (notes[i].state === 0 && (col === undefined || notes[i].col === col)) return { beat: notes[i].beat, col: notes[i].col };
    return null;
  };
})();
