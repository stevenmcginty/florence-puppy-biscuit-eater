/* Florence's Gloom Dash - game-gen.js (J3)
 * GD.gen: pattern-based obstacle / pickup / coin generation with the FAIRNESS GUARANTEE.
 *
 * Fairness model (everything below is built on it):
 *   - the track is cut into ROWS (a row = up to 3 lane cells at one track distance, depth = deepest obstacle);
 *   - every row has at least one PASSABLE lane p whose cell needs at most ONE action: nothing, a jump (low/zone/roller)
 *     or a slide (high). `full` and `train` cells are walls and are never placed in p;
 *   - the empty gap between two rows (rear of the deepest obstacle -> front of the next) is never shorter than
 *     MIN_GAP_T seconds of running at the speed that applies there, which is enough to change two lanes (2 x 0.13 s),
 *     land from a jump and start a slide or the next jump (see the timing derivation in game.js);
 *   - trains: the lane(s) they occupy are walls for their whole length; one lane `s` stays passable for the whole span
 *     (at most one jump/slide cell in it, never near either end), and nothing else is placed inside the span;
 *   - rollers get a row of their own (a roller is always passable by jumping, in whatever lane it is rolling through);
 *   - clear zones (season gates, the Dance-Off stage, the finale) contain no obstacles at all.
 * Pure logic: no THREE, no DOM. Units are metres of TRACK DISTANCE d (the +Z face of an obstacle is at d, its body
 * extends to d + depth, further from the player).
 */
(function () {
  'use strict';
  var GD = window.GD;
  if (!GD || !GD.util) { console.error('[GD.gen] core.js missing'); return; }
  var U = GD.util, LANE_W = GD.CONST.LANE_W;

  var IDS = {
    winter: { low: 'w_present', zone: 'w_icepatch', full: 'w_snowman', high: 'w_candycane', train: 'w_sleds', roller: 'w_snowball' },
    spring: { low: 's_bunny', zone: 's_puddle', full: 's_flower', high: 's_vines', train: 's_picnic', roller: 's_egg' },
    summer: { low: 'm_sandcastle', zone: 'm_sunbeam', full: 'm_lifeguard', high: 'm_surfgate', train: 'm_huts', roller: 'm_beachball' },
    autumn: { low: 'a_pumpkin', zone: 'a_potion', full: 'a_tombstone', high: 'a_cobweb', train: 'a_hayride', roller: 'a_pumpkinroll' }
  };
  /* spec section 6 sizes (w x h x d). train depth = length, roller = diameter. */
  var SIZE = {
    low: { w: 2.0, h: 1.0, d: 1.4 }, zone: { w: 2.2, h: 0.05, d: 2.4 }, full: { w: 2.0, h: 3.0, d: 1.6 },
    high: { w: 2.4, h: 2.6, d: 0.6 }, train: { w: 2.2, h: 1.8, d: 12 }, roller: { w: 1.6, h: 1.6, d: 1.6 }
  };
  var KIND_BY_ID = {};
  Object.keys(IDS).forEach(function (s) { Object.keys(IDS[s]).forEach(function (k) { KIND_BY_ID[IDS[s][k]] = k; }); });

  var MIN_GAP_T = 0.68;       // seconds, rear of one row to front of the next, at the local running speed
  var RAMP_LEN = 3;
  var ROLL_SPEED = 3.0;
  var ROLL_LIMIT = LANE_W * 1.5 + 1.1;     // rollers bounce between +-this

  /* base running speed by distance run (m/s). quest 13 -> 22, endless 13 -> 34 */
  function speedAt(mode, runDist) {
    if (runDist < 0) runDist = 0;
    if (mode === 'endless') return 13 + 21 * U.smooth(runDist / 7000);
    return 13 + 9 * U.smooth(runDist / 1800);
  }
  /* deterministic roller lateral position: a triangle wave in time (the bot and the engine share it) */
  function rollerX(x0, dir, t) {
    var L = ROLL_LIMIT, p = (x0 + L) + dir * ROLL_SPEED * t, P = 4 * L;
    p = ((p % P) + P) % P;
    return (p <= 2 * L ? p : P - p) - L;
  }

  function wpick(rng, table) {
    var tot = 0, i;
    for (i = 0; i < table.length; i++) tot += table[i][1];
    var r = rng() * tot;
    for (i = 0; i < table.length; i++) { r -= table[i][1]; if (r <= 0) return table[i][0]; }
    return table[table.length - 1][0];
  }

  /* o: { mode, seed, startD, offset (run distance origin), tutorial, giftRate, sink:{ob,coin,pickup},
          seasonAt(d)->id, eventAt(d)->name|null, nextZone(d)->[a,b]|null, coinsOnly(d)->bool, sleighAt:[d..] (quest) } */
  function create(o) {
    var G = { version: 1 };
    var mode = o.mode === 'endless' ? 'endless' : 'quest', quest = mode === 'quest';
    var rng = U.rand((o.seed | 0) * 2654435761 + 17), offset = o.offset || 0, sink = o.sink;
    var d = o.startD + 40, lastRear = d, safe = 0, giftRate = o.giftRate || 1;
    var nextGift = d + (quest ? 80 : 130) / giftRate, nextPower = d + 190, nextSleigh = quest ? 560 : d + 700, sleighList = o.sleighAt || null;
    var powerKinds = ['magnet', 'x2', 'shield'], powerIdx = Math.floor(rng() * 3);
    var tutorial = !!o.tutorial, tutStep = 0;
    var stats = { rows: 0, trains: 0, rollers: 0, coins: 0, obs: 0 };
    G.stats = stats;

    function d01() { return U.clamp((d - offset) / (quest ? 1800 : 6000), 0, 1); }
    function speedHere(dd) { return speedAt(mode, dd - offset); }
    function gapTime() {
      var t = quest ? 1.95 - 0.55 * d01() : 1.55 - 0.85 * d01();
      return Math.max(MIN_GAP_T + 0.02, t);
    }
    function gapMeters(dRear) { return Math.max(gapTime() * speedHere(dRear), 8.5); }
    function zoneHit(a, b) {
      if (!o.nextZone) return false;
      var z = o.nextZone(a - 8);
      return !!(z && z[0] < b + 8 && z[1] > a - 8);
    }

    /* ------------------------------------------------------------ emitters */
    function addOb(kind, lane, dd, extra) {
      var s = SIZE[kind], sid = o.seasonAt(dd);
      var rec = {
        id: IDS[sid][kind], kind: kind, lane: lane, d: dd, w: s.w, h: s.h, dep: s.d, length: 0, ramp: false,
        x0: lane * LANE_W, dir: 0, bob: false, hint: null, season: sid
      };
      if (extra) for (var k in extra) rec[k] = extra[k];
      if (kind === 'train') { rec.length = rec.length || 12; rec.dep = rec.length; }
      sink.ob(rec); stats.obs++;
      return rec;
    }
    function coin(x, y, dd) { sink.coin(x, y, dd); stats.coins++; }
    function coinLine(lane, d0, d1, y, step) {
      step = step || 1.8;
      for (var q = d0; q <= d1 + 0.001; q += step) coin(lane * LANE_W, y, q);
    }
    /* arc of coins over [d0,d1] in a lane, peak y0+amp (follows a jump) */
    function coinArc(lane, d0, d1, y0, amp, step) {
      step = step || 1.5;
      var n = Math.max(2, Math.round((d1 - d0) / step));
      for (var i = 0; i <= n; i++) { var u = i / n; coin(lane * LANE_W, y0 + amp * Math.sin(Math.PI * u), d0 + (d1 - d0) * u); }
    }
    function coinWave(d0, len, y, amp, periods) {
      for (var q = 0; q <= len; q += 1.6) coin(Math.sin(q / len * Math.PI * 2 * periods) * LANE_W * amp, y, d0 + q);
    }
    function coinV(d0, len, y, flip) {
      var n = Math.round(len / 1.6);
      for (var i = 0; i <= n; i++) { var u = i / n, k = Math.abs(u * 2 - 1); coin((flip ? 1 - k : k) * LANE_W * 2 - LANE_W, y, d0 + len * u); }
    }
    function pickLane(avoid) {
      var l = Math.floor(rng() * 3) - 1;
      if (avoid !== undefined && l === avoid && rng() < 0.7) { var alt = otherLanes(l); l = alt[rng() < 0.5 ? 0 : 1]; }
      return l;
    }
    function wander(p) {            // step to a neighbouring lane (never stays put)
      var n = p + (rng() < 0.5 ? -1 : 1);
      return n < -1 || n > 1 ? p - (n - p) : n;
    }
    function otherLanes(p) { return p === -1 ? [0, 1] : (p === 0 ? [-1, 1] : [-1, 0]); }

    /* ------------------------------------------------------------ rows */
    function passKind() {
      return quest ? wpick(rng, [['', 56], ['low', 24], ['zone', 10], ['high', 10]])
                   : wpick(rng, [['', 30 - 8 * d01()], ['low', 30], ['zone', 15], ['high', 25 + 8 * d01()]]);
    }
    function wallKind() {
      return quest ? wpick(rng, [['', 46], ['low', 18], ['full', 16], ['high', 8], ['zone', 12]])
                   : wpick(rng, [['', 22], ['low', 16], ['full', 32 + 6 * d01()], ['high', 14], ['zone', 12]]);
    }

    /* opts: p (passable lane), pk (its kind), others (kind for the 2 other lanes, or function(lane)), hint, bob, coins:bool */
    function row(opts) {
      opts = opts || {};
      var d0 = d, p = opts.p !== undefined ? opts.p : pickLane(safe), pk = opts.pk !== undefined ? opts.pk : passKind();
      var cells = {}, depth = 0, lanes = otherLanes(p), i, kind, rec;
      cells[p] = pk;
      for (i = 0; i < 2; i++) {
        kind = typeof opts.others === 'function' ? opts.others(lanes[i]) : (opts.others !== undefined ? opts.others : wallKind());
        cells[lanes[i]] = kind;
      }
      for (var l = -1; l <= 1; l++) { var k = cells[l]; if (k) depth = Math.max(depth, SIZE[k].d); }
      var end = d0 + depth;
      if (zoneHit(d0, end + gapMeters(end))) return false;
      for (l = -1; l <= 1; l++) {
        k = cells[l];
        if (!k) continue;
        rec = addOb(k, l, d0, { bob: !!opts.bob });
        if (opts.hint && l === opts.hintLane) rec.hint = opts.hint;
      }
      // coins on the skill path
      if (opts.coins !== false && rng() < (quest ? 0.92 : 0.8)) {
        if (pk === 'low' || pk === 'zone') coinArc(p, d0 - 3.2, end + 3.2, 0.95, 1.15);
        else if (pk === 'high') coinLine(p, d0 - 4.5, end + 4.5, 0.5);
        else coinLine(p, d0 - 4.5, end + 4.5, 0.95);
      }
      stats.rows++;
      safe = p; lastRear = end;
      d = end + gapMeters(end);
      return true;
    }

    /* ------------------------------------------------------------ segments */
    function segRow() { row(); }
    function segZig() {
      var n = 2 + Math.floor(rng() * (quest ? 2 : 3)), p = pickLane();
      for (var i = 0; i < n; i++) {
        if (!row({ p: p })) return;
        p = wander(p);
      }
    }
    function segLowLine() {      // a hedge of lows in all three lanes: jump (arcs of coins)
      var d0 = d, depth = SIZE.low.d;
      if (zoneHit(d0, d0 + depth + gapMeters(d0 + depth))) return;
      for (var l = -1; l <= 1; l++) { addOb('low', l, d0); if (rng() < 0.85) coinArc(l, d0 - 3, d0 + depth + 3, 0.95, 1.15); }
      safe = pickLane(); lastRear = d0 + depth; d = d0 + depth + gapMeters(d0 + depth); stats.rows++;
    }
    function segHighLine() {     // bars across the whole track: slide
      var d0 = d, depth = SIZE.high.d;
      if (zoneHit(d0, d0 + depth + gapMeters(d0 + depth))) return;
      for (var l = -1; l <= 1; l++) addOb('high', l, d0);
      for (l = -1; l <= 1; l++) if (l === safe || rng() < 0.4) coinLine(l, d0 - 3.5, d0 + depth + 3.5, 0.5, 1.6);
      lastRear = d0 + depth; d = d0 + depth + gapMeters(d0 + depth); stats.rows++;
    }
    function segSlalom() {       // 3-4 tight rows of walls with a moving gap
      var n = 3 + Math.floor(rng() * 2), p = pickLane();
      for (var i = 0; i < n; i++) {
        if (!row({ p: p, pk: '', others: 'full' })) return;
        p = wander(p);
      }
    }
    function segRoller() {
      var d0 = d, depth = SIZE.roller.d;
      if (zoneHit(d0, d0 + depth + gapMeters(d0 + depth))) return;
      var side = rng() < 0.5 ? -1 : 1, x0 = side * ROLL_LIMIT * (0.2 + 0.8 * rng());
      addOb('roller', side, d0, { x0: x0, dir: -side });
      stats.rollers++; stats.rows++;
      coinLine(0, d0 - 7, d0 - 2, 0.95);
      lastRear = d0 + depth;
      d = d0 + depth + gapMeters(d0 + depth);
      if (!quest && d01() > 0.3 && rng() < 0.45) {           // a second one right behind (mind the gap rule: it already has it)
        var d1 = d; if (!zoneHit(d1, d1 + depth + gapMeters(d1 + depth))) { addOb('roller', -side, d1, { x0: -x0, dir: side }); stats.rollers++; d = d1 + depth + gapMeters(d1 + depth); }
      }
    }
    function segTrain() {
      var Ls = quest ? [8, 10, 12] : [8, 10, 12, 14, 16], L = Ls[Math.floor(rng() * Ls.length)];
      var two = !quest && d01() > 0.25 && rng() < 0.35;
      var s = pickLane(safe), tl = otherLanes(s), tlanes = two ? tl : [tl[Math.floor(rng() * 2)]];
      var d0 = d, ramp = rng() < (quest ? 0.9 : 0.72), end = d0 + L;
      if (zoneHit(d0, end + gapMeters(end))) return;
      for (var i = 0; i < tlanes.length; i++) {
        addOb('train', tlanes[i], d0, { length: L, ramp: ramp });
        if (ramp) coinLine(tlanes[i], d0 + RAMP_LEN + 1.2, end - 1.2, 2.45, 1.7);
        else if (rng() < 0.6) coinLine(tlanes[i], d0 + 1.2, end - 1.2, 2.45, 1.7);
        if (ramp) coinLine(tlanes[i], d0 - 1, d0 + RAMP_LEN, 0.9, 1.5);
      }
      // lane s stays passable all along: at most one jump/slide cell, well inside the span
      var mid = null;
      if (L >= 12 && rng() < (quest ? 0.35 : 0.55)) {
        var k = quest ? 'low' : wpick(rng, [['low', 45], ['zone', 20], ['high', 35]]);
        mid = d0 + L * 0.5 - SIZE[k].d * 0.5;
        addOb(k, s, mid);
        if (k === 'low' || k === 'zone') coinArc(s, mid - 3, mid + SIZE[k].d + 3, 0.95, 1.15); else coinLine(s, mid - 3.5, mid + SIZE[k].d + 3.5, 0.5, 1.6);
      } else coinLine(s, d0 + 1, end - 1, 0.95, 2.0);
      safe = s; stats.trains++; stats.rows++;
      lastRear = end;
      d = end + gapMeters(end);
    }
    function segCoins() {
      var len = 22 + rng() * 14, t = Math.floor(rng() * 4), d0 = d;
      if (zoneHit(d0, d0 + len)) return;
      if (t === 0) coinLine(pickLane(), d0, d0 + len, 0.95);
      else if (t === 1) coinWave(d0, len, 0.95, 0.92, 1.5);
      else if (t === 2) { for (var l = -1; l <= 1; l++) coinLine(l, d0 + 4, d0 + 4 + 5 * 1.8, 0.95); }
      else coinV(d0, len, 0.95, rng() < 0.5);
      lastRear = d0 + len; d = d0 + len + 2;
    }
    /* ---- event segments */
    function segStorm() {         // puddle-only hazards + coin V lines
      if (rng() < 0.4) { var d0 = d, len = 24; if (zoneHit(d0, d0 + len)) return; coinV(d0, len, 0.95, rng() < 0.5); lastRear = d0 + len; d = d0 + len + 3; return; }
      row({ p: pickLane(safe), pk: rng() < 0.5 ? '' : 'zone', others: function () { return rng() < 0.65 ? 'zone' : ''; } });
    }
    function segHeat() {          // sunbeam zones + beach rollers
      if (rng() < 0.35) segRoller();
      else row({ others: function () { return rng() < 0.7 ? 'zone' : (quest ? '' : 'low'); }, pk: rng() < 0.5 ? '' : 'zone' });
    }
    function segGhosts() {        // the conga line: bobbing high obstacles, a free lane that wanders, coin trails
      var n = 3 + Math.floor(rng() * 2), p = pickLane();
      for (var i = 0; i < n; i++) {
        if (!row({ p: p, pk: '', others: 'high', bob: true })) return;
        p = wander(p);
      }
    }
    function segIce() { if (rng() < 0.55) row({ pk: rng() < 0.6 ? 'zone' : passKind(), others: function () { return rng() < 0.5 ? 'zone' : wallKind(); } }); else segRow(); }

    function pickSegment() {
      var dv = d01(), ev = o.eventAt ? o.eventAt(d) : null, w;
      if (ev === 'storm') return rng() < 0.12 ? segCoins : segStorm;
      if (ev === 'heatwave') return rng() < 0.12 ? segCoins : segHeat;
      if (ev === 'ghostparade') return rng() < 0.15 ? segCoins : segGhosts;
      w = quest
        ? [[segRow, 38], [segZig, 14], [segCoins, 22], [segTrain, 12 + 4 * dv], [segRoller, 6 + 4 * dv], [segLowLine, 5], [segHighLine, 4]]
        : [[segRow, 26 - 8 * dv], [segZig, 16], [segCoins, 10 - 4 * dv], [segTrain, 14 + 6 * dv], [segRoller, 8 + 6 * dv], [segLowLine, 8], [segHighLine, 7],
           [segSlalom, dv > 0.25 ? 6 + 14 * dv : 0]];
      if (ev === 'iceslide') w.push([segIce, 24]);
      return wpick(rng, w);
    }

    function tutorialStep() {
      // 3 scripted rows on a fresh profile: dodge (lane), jump, slide. Only one lane is ever blocked.
      var lanes = [0, -1 + Math.floor(rng() * 3), 1 - Math.floor(rng() * 3)];
      if (tutStep === 0) { row({ p: -1, pk: '', others: function (l) { return l === 0 ? 'full' : ''; }, hint: 'lane', hintLane: 0, coins: true }); }
      else if (tutStep === 1) { row({ p: lanes[1], pk: 'low', others: '', hint: 'jump', hintLane: lanes[1] }); }
      else if (tutStep === 2) { row({ p: lanes[2], pk: 'high', others: '', hint: 'slide', hintLane: lanes[2] }); }
      tutStep++;
      if (tutStep >= 3) tutorial = false;
    }

    /* ------------------------------------------------------------ pickups, placed in the empty gap after a segment */
    function pickups(a, b) {
      if (b - a < 12) return;
      var mid = (a + b) / 2 - 1.5, spread = 0;
      function put(kind, y) { if (mid + spread > b - 4) return; sink.pickup(kind, pickLane(), y || 0.9, mid + spread); spread += 3.4; }
      if (a >= nextGift) { put('gift'); nextGift = a + (230 + rng() * 170) / giftRate; }
      if (a >= nextPower) {
        put(powerKinds[powerIdx++ % 3]);
        nextPower = a + 170 + rng() * 150;
      }
      if (sleighList) {
        while (sleighList.length && sleighList[0] < a - 40) sleighList.shift();
        if (sleighList.length && a >= sleighList[0]) { put('sleigh'); sleighList.shift(); }
      } else if (a >= nextSleigh) { put('sleigh'); nextSleigh = a + 800 + rng() * 300; }
    }

    /* ------------------------------------------------------------ main */
    G.fill = function (upTo) {
      var guard = 0;
      while (d < upTo && guard++ < 400) {
        var z = o.nextZone ? o.nextZone(d) : null;
        if (z && d > z[0] - 40) {                       // approach / inside a clear zone: coins only
          var d0 = Math.max(d, z[0] - 40), d1 = Math.min(z[1], d0 + 120);
          if (d1 > d0 + 4) {
            if (rng() < 0.5) coinLine(pickLane(), d0 + 2, d1 - 6, 0.95); else coinWave(d0 + 2, d1 - d0 - 8, 0.95, 0.9, 1);
          }
          lastRear = d; d = z[1] + 6; continue;
        }
        if (o.coinsOnly && o.coinsOnly(d)) { var c0 = d, len = 30; coinLine(pickLane(), c0, c0 + len, 0.95); lastRear = d; d = c0 + len + 4; continue; }
        var before = d;
        if (tutorial) tutorialStep(); else pickSegment()();
        if (d <= before) d = before + 12;               // a refused segment (zone edge): make progress
        pickups(lastRear, d);
      }
    };
    G.getD = function () { return d; };
    return G;
  }

  GD.gen = {
    create: create, speedAt: speedAt, rollerX: rollerX, wpick: wpick,
    IDS: IDS, SIZE: SIZE, KIND_BY_ID: KIND_BY_ID, MIN_GAP_T: MIN_GAP_T, RAMP_LEN: RAMP_LEN, ROLL_SPEED: ROLL_SPEED, ROLL_LIMIT: ROLL_LIMIT
  };
})();
