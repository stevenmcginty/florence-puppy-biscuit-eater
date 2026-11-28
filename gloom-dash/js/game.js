/* Florence's Gloom Dash - game.js (J3): GD.game, the engine and all gameplay (spec sections 4-8, 11, 13, 16, 17).
 *
 * Layout of this file
 *   1  constants, helpers, settings
 *   2  renderer / scene / lights / post / quality governor
 *   3  world streaming: chunks, obstacles, pickups, coins (instanced), gates, seasons, events
 *   4  player: input, physics, collisions, strikes, crew, power-ups, Mystery Present effects, Boo Burst
 *   5  scenes: lobby, run, sleigh, caught, Dance-Off, finale
 *   6  camera + juice (shake, FOV kick, roll, speed lines, slow-mo, hit-stop)
 *   7  frame loop, public API (GD.game), debug API (GD.debug) incl. the bot, boot
 * World model: Florence stays at z = 0; the world scrolls toward +Z. `td` is the absolute TRACK DISTANCE run so far; an
 * object whose front (+Z) face sits at track distance d is at z = td - d (negative = ahead of her).
 * Hit tests run at 120 Hz sub-steps; everything per frame is allocation free (scratch vectors, typed arrays, pools).
 */
(function () {
  'use strict';
  var THREE = window.THREE, GD = window.GD;
  if (!THREE || !GD || !GD.util || !GD.gen) { console.error('[GD.game] needs three.js, core.js and game-gen.js first'); return; }
  var U = GD.util, CONST = GD.CONST, S = GD.state, GEN = GD.gen, LANE_W = CONST.LANE_W, SEASONS = CONST.SEASONS;

  /* ================================================================ 1. constants, helpers, settings */
  var HZ = 1 / 120, MAX_STEPS = 8;
  var G_NORM = 41.6, V_NORM = 12.9;            // apex 2.0 m, air time 0.62 s
  var G_MOON = 22, V_MOON = 11.4;              // apex 2.95 m, air time 1.04 s
  var FAST_FALL = 3.2;
  var BODY_H = 1.5, SLIDE_H = 0.6, HALF_W = 0.4, SHR = 0.88;
  var SLIDE_T = 0.65, LANE_T = 0.13, LANE_T_ICE = 0.32;
  var STUMBLE_SLOW_T = 1.2, INVULN_T = 1.5, STRIKE_CLEAR_T = 12, HIT_STOP = 0.07;
  var DANCE_BPM = 112, DANCE_NOTES = 16;
  var EVENT_OF = { winter: 'iceslide', spring: 'storm', summer: 'heatwave', autumn: 'ghostparade' };
  var EVENT_NAME = { iceslide: 'Ice Rink', storm: 'Thunder Storm', heatwave: 'Heat Wave', ghostparade: 'Ghost Parade' };
  var GATE_BLEND = 30;
  var COIN_CAP = 2048, COIN_MASK = 2047, FREE_CAP = 640, DRAW_CAP = 1536;
  var CHUNK_LEN = CONST.CHUNK_LEN, VIEW = CONST.VIEW_DIST;
  var PRESENT_IDS = ['bighead', 'topsy', 'disco', 'giant', 'ghost', 'moonjump'];
  var PRESENT_DUR = 8;

  var lerp = U.lerp, clamp = U.clamp, damp = U.damp;
  function sfx(name, o) { if (headless) return; try { if (GD.sound && GD.sound.sfx) GD.sound.sfx(name, o); } catch (e) { /* sound must never break the game */ } }
  function music(id, o) { if (headless) return; try { if (GD.sound && GD.sound.music) GD.sound.music(id, o); } catch (e) { /* ignore */ } }
  function snd(fn, a, b) { if (headless) return; try { if (GD.sound && GD.sound[fn]) return GD.sound[fn](a, b); } catch (e) { /* ignore */ } }
  function emit(name, data) { GD.bus.emit(name, data); }
  function vibrate(ms) { try { if (navigator.vibrate && !document.hidden) navigator.vibrate(ms); } catch (e) { /* ignore */ } }
  var _w = {};
  function warnOnce(k, m) { if (!_w[k]) { _w[k] = 1; console.warn('[GD.game] ' + m); } }

  var settings = { music: true, sfx: true, reduceFlash: false, quality: 'auto' };
  function loadSettings(src) {
    var s = src || GD.save.get('settings', null);
    if (s && typeof s === 'object') for (var k in settings) if (s[k] !== undefined) settings[k] = s[k];
  }

  /* scratch objects (allocated once) */
  var V3a = new THREE.Vector3(), V3b = new THREE.Vector3(), V3c = new THREE.Vector3(), V3d = new THREE.Vector3();
  var tmpC = new THREE.Color(), tmpC2 = new THREE.Color();

  /* ================================================================ module state */
  var AC = null, AW = null;                      // GD.ArtChars / GD.ArtWorld
  var canvas, renderer, scene, camera, P = null;
  var hemi, sun, sky, weather, fxs, flo = null, floRoot, petObj = null, petId = 'none', trailObj = null, trailId = 'none', crew = null;
  var sleighObj = null, stageObj = null, finaleObj = null, finaleOn = false;
  var worldRoot, chunkRoot, obRoot, pkRoot, gateRoot, coinMesh, speedLines = null;
  var blobFlo = null, blobPet = null, blobSis = null, blobCrew = [null, null, null];
  var character = 'florence', heroCache = {}, sis = null, sisRoot = null;     // round 2: 'florence' | 'delilah' | 'sisters'
  var inited = false, rafId = 0, lastTs = 0, started = false;
  var Qs = {};                                    // URL params
  var tierNow = 'medium', tierTop = 'high', tierAuto = true;
  var vw = 1, vh = 1, basePR = 1;
  var DEV_FPS = null;

  /* run state */
  var mode = 'quest', seasonLen = CONST.QUEST_SEASON_LEN, seed = 1, offset = 0, startTd = 0, td = 0, gt = 0, speed = 0, speedMul = 1;
  var runActive = false, tutorial = false, runEnded = false, lastStartCfg = { mode: 'quest', season: 'winter' };
  var blockIdx = 0, seasonId = 'winter', fromId = 'winter', toId = 'winter', blendT = 0, gatesCrossed = 0, reached = [];
  var curEvent = null, eventStartedAt = -1, lightningT = 0, iceMode = false;
  var gen = null, genTo = 0;
  var rngPlay = U.rand(1);
  var timeScale = 1, slowmoT = 0, slowmoV = 1, hitStopT = 0, frameDtReal = 0.016;
  var acc = 0;
  var debugOn = { god: false, bot: false, botBoo: false, timeScale: 1, noGen: false };

  /* ================================================================ 2. renderer, scene, lights, quality */
  function readParams() {
    var q = U.qs;
    Qs.autostart = q('autostart') === '1'; Qs.mode = q('mode'); Qs.season = q('season'); Qs.god = q('god') === '1';
    Qs.dist = q('dist') !== null ? parseFloat(q('dist')) : null; Qs.give = q('give'); Qs.seed = q('seed') !== null ? parseInt(q('seed'), 10) : null;
    Qs.fps = q('fps') === '1'; Qs.quality = q('quality'); Qs.dyn = q('dyn') !== '0'; Qs.bot = q('bot') === '1'; Qs.dance = q('dance') === '1';
    Qs.ts = q('timescale') !== null ? parseFloat(q('timescale')) : 1;
    Qs.char = q('char');
  }

  function qualityWanted() {
    var q = Qs.quality || settings.quality || 'auto';
    return (q === 'low' || q === 'medium' || q === 'high') ? q : 'auto';
  }

  function createRenderer() {
    var q = qualityWanted();
    renderer = new THREE.WebGLRenderer({
      canvas: canvas, antialias: q === 'low', alpha: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false
    });
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;       // GD materials tone-map themselves; kept for any stray non-GD material
    renderer.shadowMap.enabled = false;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x14102B, 1);
    renderer.info.autoReset = true;
  }

  function mobile() { return U.isMobile(); }

  function pickTier() {
    var q = qualityWanted();
    tierAuto = q === 'auto';
    tierTop = tierAuto ? 'high' : q;
    return tierAuto ? (mobile() ? 'medium' : 'high') : q;
  }

  var shadowSize = 0;
  function applyTier(t) {
    tierNow = P.setTier(t);
    var shadows = tierNow === 'high';
    renderer.shadowMap.enabled = shadows;
    if (sun) {
      var want = mobile() ? 1024 : 2048;
      if (sun.castShadow !== shadows || shadowSize !== want) {
        sun.castShadow = shadows;
        if (shadowSize !== want && sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
        shadowSize = want; sun.shadow.mapSize.set(want, want);
      }
    }
    if (blobFlo) blobFlo.visible = !shadows;
    blobsOn = !shadows;
    prLevel = Math.min(prLevel, maxPRLevel());
    doResize(true);
  }
  var blobsOn = true;

  /* ---- dynamic resolution + tier governor (step DOWN fast, UP slowly, never flip-flop) */
  var prLevel = 0, PR_STEP = 0.125, PR_MIN = 0.75;
  var gov = { ema: 16, slowT: 0, fastT: 0, sinceChange: 0, upCooldown: 8, lastDir: 0, lastUpAt: -999, clock: 0, settle: 1.2 };
  function basePRNow() { return Math.min(window.devicePixelRatio || 1, P ? GD.post.tierCaps[tierNow] : 1.5, mobile() ? 1.75 : 2); }
  function currentPR() { return Math.max(PR_MIN, basePRNow() - PR_STEP * prLevel); }
  function maxPRLevel() { return Math.max(0, Math.ceil((basePRNow() - PR_MIN) / PR_STEP - 1e-6)); }
  function governor(dtReal) {
    if (!Qs.dyn || !P) return;
    gov.clock += dtReal; gov.sinceChange += dtReal;
    if (dtReal > 2 || gov.settle > 0) { gov.settle -= dtReal; return; }       // ignore hiccups (tab switches, tier compile)
    gov.ema += (dtReal * 1000 - gov.ema) * 0.08;
    if (gov.ema > 20) { gov.slowT += dtReal; gov.fastT = 0; } else if (gov.ema < 12.5) { gov.fastT += dtReal; gov.slowT = 0; } else { gov.slowT = 0; gov.fastT = 0; }
    if (gov.slowT > 2) {
      gov.slowT = 0; gov.fastT = 0;
      if (gov.clock - gov.lastUpAt < 30 && gov.lastDir > 0) gov.upCooldown = Math.min(120, gov.upCooldown * 2);       // we went up and it did not hold: wait longer next time
      gov.lastDir = -1; gov.sinceChange = 0;
      if (prLevel < maxPRLevel()) { prLevel++; doResize(true); }
      else if (tierAuto && tierNow !== 'low') { applyTier(tierNow === 'high' ? 'medium' : 'low'); prLevel = 1; doResize(true); }
      gov.settle = 1.0; gov.ema = 16.5;
    } else if (gov.fastT > gov.upCooldown && gov.sinceChange > gov.upCooldown) {
      gov.fastT = 0; gov.lastDir = 1; gov.lastUpAt = gov.clock; gov.sinceChange = 0;
      if (prLevel > 0) { prLevel--; doResize(true); }
      else if (tierAuto && tierNow !== tierTop && gov.ema < 10.5) { applyTier(tierNow === 'low' ? 'medium' : 'high'); prLevel = 1; doResize(true); }
      gov.settle = 1.0; gov.ema = 13;
    }
  }

  var lastSized = '';
  function doResize(force) {
    if (!renderer || !P) return;
    vw = Math.max(1, window.innerWidth | 0); vh = Math.max(1, window.innerHeight | 0);
    var pr = currentPR(), key = vw + 'x' + vh + '@' + pr + tierNow;
    camera.aspect = vw / vh;
    if (key !== lastSized || force) { lastSized = key; P.setSize(vw, vh, pr); }
    camera.updateProjectionMatrix();
  }

  function createScene() {
    scene = new THREE.Scene();
    scene.background = new THREE.Color().copy(U.color(0x14102B));
    scene.fog = new THREE.Fog(U.color(0x2b2560), 28, 150);
    camera = new THREE.PerspectiveCamera(60, 1, 0.1, 480);
    camera.position.set(0, 4.4, 7.6);
    hemi = new THREE.HemisphereLight(U.color(0x7f8fe0), U.color(0x2a1d4a), 0.62);
    sun = new THREE.DirectionalLight(U.color(0xb9c6ff), 0.85);
    sun.position.set(-8, 14, 6);
    sun.shadow.camera.left = -13; sun.shadow.camera.right = 13; sun.shadow.camera.top = 16; sun.shadow.camera.bottom = -16;
    sun.shadow.camera.near = 1; sun.shadow.camera.far = 120;
    sun.shadow.bias = -0.0007; sun.shadow.normalBias = 0.03;
    scene.add(hemi, sun, sun.target);
    worldRoot = new THREE.Group(); chunkRoot = new THREE.Group(); obRoot = new THREE.Group(); pkRoot = new THREE.Group(); gateRoot = new THREE.Group();
    worldRoot.add(chunkRoot, gateRoot, obRoot, pkRoot);
    scene.add(worldRoot);
  }

  /* ================================================================ 3. world streaming */
  /* ---- seasons / events (pure functions of track distance) */
  function blockOf(d) { return Math.floor(d / seasonLen); }
  function seasonAt(d) { var j = blockOf(d); return SEASONS[((j % 4) + 4) % 4]; }
  function questFinaleD() { return seasonLen * 4; }
  function eventWindow(j) {
    if (mode === 'quest' && (j >= 4 || j < 0)) return null;
    // starts ~40% into the season and is clipped so it ends well before the next gate / Dance-Off clear zone (12-18 s at the local speed)
    var r = U.rand(seed * 131 + j * 977 + 5), s = j * seasonLen + seasonLen * (0.36 + 0.08 * r()), secs = 12 + 6 * r();
    return { s: s, e: Math.min(s + secs * GEN.speedAt(mode, s - offset), (j + 1) * seasonLen - 80), name: EVENT_OF[SEASONS[((j % 4) + 4) % 4]] };
  }
  function eventAt(d) {
    var w = eventWindow(blockOf(d));
    return (w && d >= w.s && d <= w.e) ? w.name : null;
  }
  function eventInRange(a, b) {
    var w = eventWindow(blockOf(a)), w2 = blockOf(b) !== blockOf(a) ? eventWindow(blockOf(b)) : null;
    if (w && a <= w.e && b >= w.s) return w.name;
    if (w2 && a <= w2.e && b >= w2.s) return w2.name;
    return null;
  }
  /* clear zones: gates (+-12 m), and the Dance-Off approach (-62 .. +30) before every winter block that follows autumn */
  function zoneOf(j) {
    var B = j * seasonLen;
    return (j % 4 === 0) ? [B - 62, B + 30] : [B - 12, B + 12];
  }
  function nextZone(d) {
    var j0 = Math.round(d / seasonLen), best = null;
    for (var j = Math.max(1, j0 - 1); j <= j0 + 1; j++) {
      var z = zoneOf(j);
      if (z[1] > d && (!best || z[0] < best[0])) best = z;
    }
    return best;
  }
  function danceDistanceFor(j) { return j * seasonLen - 30; }

  /* ---- chunks */
  var chunks = [];      // {idx, group}
  function chunkRng(i) { return U.rand(seed * 1000003 + (i + 1000) * 7919 + 13); }
  function makeChunk(i) {
    var ev = eventInRange(i * CHUNK_LEN, i * CHUNK_LEN + CHUNK_LEN);
    var sid = seasonAt(i * CHUNK_LEN + CHUNK_LEN * 0.5);
    if (i * CHUNK_LEN + CHUNK_LEN * 0.5 < 0) sid = 'winter';
    var g = null;
    try { g = AW.createChunk(sid, chunkRng(i), { index: i, event: ev }); } catch (e) { console.error('[GD.game] createChunk failed', e); }
    if (!g) g = new THREE.Group();
    chunkRoot.add(g);
    chunks.push({ idx: i, group: g });
  }
  function disposeChunkAt(k) {
    var c = chunks[k];
    chunkRoot.remove(c.group);
    try { AW.disposeChunk(c.group); } catch (e) { console.error('[GD.game] disposeChunk failed', e); }
    chunks.splice(k, 1);
  }
  function clearChunks() { while (chunks.length) disposeChunkAt(chunks.length - 1); }
  function haveChunk(i) { for (var k = 0; k < chunks.length; k++) if (chunks[k].idx === i) return true; return false; }
  /* keep chunks [first..last] alive; build at most `budget` new ones per call (nearest first) */
  function streamChunks(budget, lo, hi) {
    var k, i;
    for (k = chunks.length - 1; k >= 0; k--) if (chunks[k].idx < lo || chunks[k].idx > hi) disposeChunkAt(k);
    for (i = lo; i <= hi && budget > 0; i++) if (!haveChunk(i)) { makeChunk(i); budget--; }
  }
  function chunkRange() {
    if (S.scene === 'lobby') return [-3, 3];
    return [Math.floor((td - 58) / CHUNK_LEN), Math.floor((td + VIEW + 24) / CHUNK_LEN)];
  }
  function updateChunks(dt, t) {
    var k, c;
    for (k = 0; k < chunks.length; k++) {
      c = chunks[k];
      c.group.position.z = td - c.idx * CHUNK_LEN;
      var u = c.group.userData && c.group.userData.update;
      if (u) u(dt, t);
    }
  }

  /* ---- obstacle pool + live list */
  var obs = [];           // live records sorted by d ascending
  var obPool = {};        // key -> [free art objects]
  function obKey(r) { return r.id + (r.kind === 'train' ? '|' + r.length + (r.ramp ? 'r' : 'b') : ''); }
  function acquireOb(r) {
    var key = obKey(r), pool = obPool[key] || (obPool[key] = []), o = pool.pop();
    if (!o) {
      try { o = AW.createObstacle(r.id, { length: r.length, ramp: r.ramp }); } catch (e) { o = null; warnOnce('ob' + r.id, 'createObstacle(' + r.id + ') failed: ' + e); }
      if (!o) o = { object3d: new THREE.Group(), update: function () {} };
    }
    var g = o.object3d; g.visible = true; g.scale.set(1, 1, 1); g.rotation.set(0, 0, 0); g.position.set(0, 0, -9999);
    obRoot.add(g);
    r.o = o; r.key = key;
  }
  function releaseOb(r) {
    if (!r.o) return;
    obRoot.remove(r.o.object3d);
    (obPool[r.key] || (obPool[r.key] = [])).push(r.o);
    r.o = null;
  }
  function addObstacle(rec) {
    rec.hit = false; rec.dead = false; rec.dieT = 0; rec.near = false; rec.passed = false; rec.o = null; rec.hinted = false; rec.bobPh = (rec.d * 0.37) % 6.28;
    // keep the list sorted by d (generation is nearly ordered; insertion from the tail)
    var k = obs.length;
    obs.push(rec);
    while (k > 0 && obs[k - 1].d > rec.d) { obs[k] = obs[k - 1]; k--; }
    obs[k] = rec;
  }
  function obX(r) { return r.kind === 'roller' ? GEN.rollerX(r.x0, r.dir, gt) : r.lane * LANE_W; }

  /* ---- pickups */
  var pks = [], pkPool = {};
  function addPickup(kind, lane, y, d) {
    var p = { kind: kind, lane: lane, x: lane * LANE_W, y: y, d: d, K: null, alive: true, ph: d * 0.31 };
    pks.push(p);
    return p;
  }
  function acquirePk(p) {
    var pool = pkPool[p.kind] || (pkPool[p.kind] = []), K = pool.pop();
    if (!K) {
      try { K = AC.makePickup(p.kind); } catch (e) { K = null; warnOnce('pk' + p.kind, 'makePickup(' + p.kind + ') failed: ' + e); }
      if (!K) K = { object3d: new THREE.Group(), update: function () {} };
    }
    K.object3d.visible = true; K.object3d.scale.set(1, 1, 1);
    pkRoot.add(K.object3d); p.K = K;
  }
  function releasePk(p) {
    if (!p.K) return;
    pkRoot.remove(p.K.object3d);
    (pkPool[p.kind] || (pkPool[p.kind] = [])).push(p.K); p.K = null;
  }

  /* ---- coins: sorted ring of static coins + a small list of "free" coins (flying, falling, burst) */
  var cd = new Float32Array(COIN_CAP), cx = new Float32Array(COIN_CAP), cy = new Float32Array(COIN_CAP), cs = new Uint8Array(COIN_CAP);
  var cHead = 0, cTail = 0, cNear = 0;
  function addCoin(x, y, d) {
    if (cTail - cHead >= COIN_CAP - 2) return;
    var j = cTail++;
    while (j > cHead && cd[(j - 1) & COIN_MASK] > d) {
      var a = j & COIN_MASK, b = (j - 1) & COIN_MASK;
      cd[a] = cd[b]; cx[a] = cx[b]; cy[a] = cy[b]; cs[a] = cs[b]; j--;
    }
    var w = j & COIN_MASK;
    cd[w] = d; cx[w] = x; cy[w] = y; cs[w] = 0;
    if (j < cNear) cNear = j;
  }
  var fN = 0, fx_ = new Float32Array(FREE_CAP), fy_ = new Float32Array(FREE_CAP), fz_ = new Float32Array(FREE_CAP), fvy = new Float32Array(FREE_CAP),
    fmode = new Uint8Array(FREE_CAP), fage = new Float32Array(FREE_CAP), fdelay = new Float32Array(FREE_CAP);
  /* mode 0 static (scrolls with the world), 1 falling, 2 flying to Florence */
  function addFree(x, y, z, m, delay) {
    if (fN >= FREE_CAP) return;
    fx_[fN] = x; fy_[fN] = y; fz_[fN] = z; fvy[fN] = 0; fmode[fN] = m; fage[fN] = 0; fdelay[fN] = delay || 0; fN++;
  }
  function removeFree(i) {
    fN--;
    fx_[i] = fx_[fN]; fy_[i] = fy_[fN]; fz_[i] = fz_[fN]; fvy[i] = fvy[fN]; fmode[i] = fmode[fN]; fage[i] = fage[fN]; fdelay[i] = fdelay[fN];
  }

  /* generator sink */
  var sink = {
    ob: function (rec) { addObstacle(rec); },
    coin: addCoin,
    pickup: function (kind, lane, y, d) { addPickup(kind, lane, y, d); }
  };

  /* ---- gates */
  var gates = [];       // {j, G}
  var gatePool = {};
  function updateGates() {
    var k, g, j, B, key;
    var jMin = Math.ceil((td - 30) / seasonLen), jMax = Math.floor((td + VIEW + 60) / seasonLen);
    for (j = Math.max(1, jMin); j <= jMax; j++) {
      B = j * seasonLen;
      if (B <= startTd + 1) continue;
      var have = false;
      for (k = 0; k < gates.length; k++) if (gates[k].j === j) { have = true; break; }
      if (have) continue;
      var f = seasonAt(B - 1), t = seasonAt(B + 1);
      key = f + '>' + t;
      var pool = gatePool[key] || (gatePool[key] = []), G = pool.pop();
      if (!G) { try { G = AW.createGate(f, t); } catch (e) { G = null; warnOnce('gate', 'createGate failed: ' + e); } }
      if (!G) G = { object3d: new THREE.Group(), update: function () {} };
      gateRoot.add(G.object3d); gates.push({ j: j, G: G, key: key });
    }
    for (k = gates.length - 1; k >= 0; k--) {
      g = gates[k];
      var z = td - g.j * seasonLen;
      g.G.object3d.position.set(0, 0, z);
      if (z > 26) { gateRoot.remove(g.G.object3d); (gatePool[g.key] || (gatePool[g.key] = [])).push(g.G); gates.splice(k, 1); }
      else if (g.G.update) g.G.update(frameDtV, gt);
    }
  }
  function clearGates() {
    for (var k = gates.length - 1; k >= 0; k--) { var g = gates[k]; gateRoot.remove(g.G.object3d); (gatePool[g.key] || (gatePool[g.key] = [])).push(g.G); }
    gates.length = 0;
  }

  /* ---- generation top-up and recycling */
  function topUpGen() {
    if (!gen || debugOn.noGen) return;
    var want = td + VIEW + 50;
    if (gen.getD() < want) gen.fill(want);
  }
  var frameDtV = 0.016;     // scaled frame dt used for art updates
  function releaseBehind() {
    var k;
    for (k = 0; k < obs.length; k++) {
      var r = obs[k];
      if (td - r.d - r.dep > 18) { releaseOb(r); obs.splice(k, 1); k--; }
      else break;          // sorted by d; later records may still be long trains, handled next frame
    }
    // trains sorted among others by front distance: scan for any remaining expired record
    for (k = 0; k < obs.length; k++) {
      var q = obs[k];
      if (q.o && td - q.d - q.dep > 18) { releaseOb(q); obs.splice(k, 1); k--; }
      if (td - q.d < -400) break;
    }
    for (k = pks.length - 1; k >= 0; k--) if (td - pks[k].d > 18) { releasePk(pks[k]); pks.splice(k, 1); }
    while (cHead < cTail && (td - cd[cHead & COIN_MASK] > 18 || cs[cHead & COIN_MASK] === 1)) cHead++;
    if (cNear < cHead) cNear = cHead;
    for (k = fN - 1; k >= 0; k--) if (fz_[k] > 20) removeFree(k);
  }

  function resetWorldLists() {
    var k;
    for (k = 0; k < obs.length; k++) releaseOb(obs[k]);
    obs.length = 0;
    for (k = 0; k < pks.length; k++) releasePk(pks[k]);
    pks.length = 0;
    cHead = cTail = cNear = 0; fN = 0;
    clearGates();
  }

  /* ---- coins drawn through one InstancedMesh */
  function syncCoinMesh() {
    if (!coinMesh) return;
    var arr = coinMesh.instanceMatrix.array, n = 0, i, z, c, s, ang, t = GD.uniforms.time.value, bob;
    var hideBehind = 14, hideAhead = -(VIEW + 12);
    for (i = cNear; i < cTail; i++) {
      var q = i & COIN_MASK;
      if (cs[q] !== 0) continue;
      z = td - cd[q];
      if (z < hideAhead) break;
      if (z > hideBehind) continue;
      ang = t * 2.6 + cd[q] * 0.7; c = Math.cos(ang); s = Math.sin(ang);
      bob = Math.sin(t * 2.2 + cd[q] * 0.5) * 0.06;
      var o = n * 16;
      arr[o] = c; arr[o + 1] = 0; arr[o + 2] = -s; arr[o + 3] = 0; arr[o + 4] = 0; arr[o + 5] = 1; arr[o + 6] = 0; arr[o + 7] = 0;
      arr[o + 8] = s; arr[o + 9] = 0; arr[o + 10] = c; arr[o + 11] = 0; arr[o + 12] = cx[q]; arr[o + 13] = cy[q] + bob; arr[o + 14] = z; arr[o + 15] = 1;
      if (++n >= DRAW_CAP - 128) break;
    }
    for (i = 0; i < fN && n < DRAW_CAP; i++) {
      if (fdelay[i] > 0) continue;
      ang = t * 4.2 + i * 1.3; c = Math.cos(ang); s = Math.sin(ang);
      var o2 = n * 16;
      arr[o2] = c; arr[o2 + 1] = 0; arr[o2 + 2] = -s; arr[o2 + 3] = 0; arr[o2 + 4] = 0; arr[o2 + 5] = 1; arr[o2 + 6] = 0; arr[o2 + 7] = 0;
      arr[o2 + 8] = s; arr[o2 + 9] = 0; arr[o2 + 10] = c; arr[o2 + 11] = 0; arr[o2 + 12] = fx_[i]; arr[o2 + 13] = fy_[i]; arr[o2 + 14] = fz_[i]; arr[o2 + 15] = 1;
      n++;
    }
    coinMesh.count = n;
    coinMesh.instanceMatrix.needsUpdate = true;
  }

  /* ---- sync obstacle / pickup art to the world each frame */
  function syncActors(dtv) {
    var k, r, z, o;
    for (k = 0; k < obs.length; k++) {
      r = obs[k]; z = td - r.d;
      if (z < -(VIEW + 70)) break;                     // sorted: everything after is further away
      if (!r.o) { if (r.dead) continue; acquireOb(r); }
      o = r.o; if (!o) continue;
      var g = o.object3d, x = obX(r), y = 0;
      if (r.bob) y = Math.sin(gt * 3 + r.bobPh) * 0.16 + 0.1;
      if (r.dead) {
        r.dieT += dtv;
        var u = clamp(r.dieT / 0.32, 0, 1), sc = Math.max(0.001, 1 - u * u);
        g.scale.set(sc, sc, sc);
        if (u >= 1) { g.visible = false; continue; }
      }
      g.position.set(x, y, z);
      if (g.visible) {
        if (o.update) o.update(dtv, r.kind === 'roller' ? r.dir : 0);
      }
      if (!r.hinted && !r.dead && r.hint && z > -16 && S.scene === 'run') { r.hinted = true; emit('hint', { id: r.hint }); }
    }
    for (k = 0; k < pks.length; k++) {
      var p = pks[k]; z = td - p.d;
      if (z < -(VIEW + 70)) break;
      if (!p.alive) continue;
      if (!p.K) acquirePk(p);
      p.K.object3d.position.set(p.x, p.y, z);
      if (p.K.update) p.K.update(dtv, gt);
    }
  }

  /* ================================================================ 4. player: state, input, physics, collisions */
  var pl = { lane: 0, prevLane: 0, fromX: 0, toX: 0, x: 0, laneT: 1, laneDur: LANE_T, y: 0, vy: 0, grounded: true, slideT: 0, fast: false, jumpBuf: 0, slideBuf: 0, coyote: 0, sup: 0 };
  var sl = { on: false, phase: 0, t: 0, y: 0, left: 0, dur: 0, ringAcc: 0, outT: 0, hx: 0, hy: 0, hz: 0, finale: false };
  var caught = { on: false, t: 0 };
  var fin = { on: false, t: 0, phase: 0, fw: 0, ringAcc: 0, slow: false };
  var strikesTimer = 0, stumbleAnim = 0, slowT = 0, invulnT = 0, landSq = 0, stretch = 0, startT = 0, cheerT = 0;
  var pw = { magnet: 0, x2: 0, shield: 0, shieldTimer: 0 };
  var eff = { id: null, name: '', t: 0, dur: 0 };
  var perks = { coinBonus: 0, shieldEvery: 0, magnetBonus: 0, passiveMagnet: 0, sleighBonus: 0, booRate: 1, giftRate: 1 };
  var coinsF = 0, scoreF = 0, coinChain = 0, coinChainT = 0, sparkBudget = 0;
  var inputSign = 1, camRoll = 0, camRollTarget = 0, flyY = 3.2;
  var stats = { stumbles: 0, clears: 0, jumps: 0, slides: 0, boos: 0, presents: 0, giantSmash: 0 };
  var speedTarget = 13;
  var nextDanceJ = 4, finaleLock = false;
  var curAnim = '', animLock = 0;
  var petSide = 1, lastFloX = 0, leanZ = 0, yawY = 0, crewGap = 24, crewX = 0, crewScared = 0, crewMode = '';
  var fovKick = 0;

  function canControl() { return (S.scene === 'run' || (S.scene === 'finale' && fin.phase === 0 && !sl.on)) && !S.paused && !runEnded && !caught.on && !finaleLock; }
  function setAnim(name) { if (flo && name !== curAnim) { curAnim = name; try { flo.play(name); } catch (e) { warnOnce('anim' + name, 'play(' + name + ') failed'); } } }
  function gravityNow() { return eff.id === 'moonjump' ? G_MOON : G_NORM; }

  function loadPerks() {
    perks.coinBonus = 0; perks.shieldEvery = 0; perks.magnetBonus = 0; perks.passiveMagnet = 0; perks.sleighBonus = 0; perks.booRate = 1; perks.giftRate = 1;
    var eq = GD.save.get('equipped', null), pid = (eq && eq.pet) || 'none', def = GD.catalog.pets[pid];
    if (def && def.perk) for (var k in def.perk) perks[k] = def.perk[k];
  }

  /* ---- actions (input and bot both come through here; doLane takes SCREEN directions, setLane takes world lanes) */
  function setLane(l, quiet) {
    l = clamp(l, -1, 1);
    if (l === pl.lane) return false;
    pl.prevLane = pl.lane; pl.fromX = pl.x; pl.lane = l; pl.toX = l * LANE_W; pl.laneT = 0; pl.laneDur = iceMode ? LANE_T_ICE : LANE_T;
    if (!quiet) { emit('run:lane', { lane: l }); sfx('lane', { pan: l * 0.5 }); }
    return true;
  }
  function doLane(dirScreen) { if (!canControl()) return; setLane(pl.lane + dirScreen * inputSign); }
  function jumpNow() {
    pl.vy = eff.id === 'moonjump' ? V_MOON : V_NORM;
    pl.grounded = false; pl.coyote = 0; pl.slideT = 0; pl.jumpBuf = 0; pl.fast = false; stretch = 1;
    stats.jumps++; emit('run:jump', null); sfx('jump');
    setAnim('jump');
  }
  function doJump() {
    if (!canControl() || sl.on) return;
    if (pl.grounded || pl.coyote > 0) jumpNow(); else pl.jumpBuf = 0.12;
  }
  function slideNow() {
    pl.slideT = SLIDE_T; pl.slideBuf = 0; stats.slides++;
    emit('run:slide', null); sfx('slide'); setAnim('slide');
  }
  function doSlide() {
    if (!canControl() || sl.on) return;
    if (pl.grounded) slideNow(); else { pl.fast = true; pl.slideBuf = 0.14; }
  }

  /* ---- coins & scoring */
  function addScore(n) { scoreF += n * S.mult; }
  function gainCoins(value, x, y, z, quiet) {
    var before = S.coins;
    coinsF += value;
    S.coins = Math.floor(coinsF + 1e-6);
    var gained = S.coins - before;
    addScore(5 * value);
    S.boo = Math.min(1, S.boo + 0.01 * perks.booRate * value);
    if (!S.booReady && S.boo >= 1) {
      S.booReady = true; sfx('booready');
      if (!GD.save.get('tutorialDone', false)) emit('hint', { id: 'boo' });
    }
    if (!quiet) {
      coinChain = Math.min(14, coinChain + 1); coinChainT = 0.45;
      sfx('coin', { rate: 1 + coinChain * 0.045, pan: clamp(x / 4, -0.6, 0.6) });
      if (fxs && sparkBudget > 0) { sparkBudget--; V3a.set(x, y, z); fxs.burst('coin', V3a); }
    }
    emit('run:coin', { n: gained, total: S.coins });
  }
  function coinValue() { return (1 + perks.coinBonus) * (eff.id === 'bighead' ? 2 : 1); }

  function collectStatic() {
    while (cNear < cTail && td - cd[cNear & COIN_MASK] > 0.75) cNear++;
    var cyc = pl.y + (sl.on ? 0.3 : (pl.slideT > 0 ? 0.35 : 0.75)), hy = sl.on ? 1.55 : (pl.slideT > 0 ? 0.9 : 1.25), hx = sl.on ? 1.55 : 1.0;
    for (var i = cNear; i < cTail; i++) {
      var q = i & COIN_MASK;
      if (cs[q] !== 0) continue;
      var z = td - cd[q];
      if (z < -0.75) break;
      if (Math.abs(cx[q] - pl.x) < hx && Math.abs(cy[q] - cyc) < hy) { cs[q] = 1; gainCoins(coinValue(), cx[q], cy[q], z); }
    }
  }
  function stepFree(h) {
    var i, tx = pl.x, ty = pl.y + (sl.on ? 0.5 : 0.8), cyc = pl.y + (sl.on ? 0.3 : 0.75), hy = sl.on ? 1.55 : 1.25;
    for (i = fN - 1; i >= 0; i--) {
      fz_[i] += speed * h;
      if (fdelay[i] > 0) { fdelay[i] -= h; continue; }
      var m = fmode[i];
      if (m === 1) {
        fvy[i] -= 16 * h; fy_[i] += fvy[i] * h;
        if (fy_[i] <= 0.95) { fy_[i] = 0.95; fmode[i] = 0; }
      } else if (m === 2) {
        fage[i] += h;
        var dx = tx - fx_[i], dy = ty - fy_[i], dz = -fz_[i], dist = Math.sqrt(dx * dx + dy * dy + dz * dz), sp = (22 + fage[i] * 80 + speed) * h;
        if (dist < sp + 0.35) { gainCoins(coinValue(), fx_[i], fy_[i], fz_[i], true); removeFree(i); continue; }
        var k = sp / dist; fx_[i] += dx * k; fy_[i] += dy * k; fz_[i] += dz * k;
      } else if (Math.abs(fz_[i]) < 0.75 && Math.abs(fx_[i] - pl.x) < 1.0 && Math.abs(fy_[i] - cyc) < hy) {
        gainCoins(coinValue(), fx_[i], fy_[i], fz_[i]); removeFree(i);
      }
    }
  }
  /* magnet / passive pull: static coins ahead within R metres become flying coins (per frame, not per sub-step) */
  function pullCoins(R) {
    if (R <= 0) return;
    var R2 = R * R, ty = pl.y + 0.8;
    for (var i = cNear; i < cTail; i++) {
      var q = i & COIN_MASK;
      if (cs[q] !== 0) continue;
      var z = td - cd[q];
      if (z < -R) break;
      if (z > 1.5) continue;
      var dx = cx[q] - pl.x, dy = cy[q] - ty;
      if (dx * dx + dy * dy + z * z < R2) {
        cs[q] = 1; addFree(cx[q], cy[q], z, 2, 0);
        if (fxs && sparkBudget > 0 && (i & 3) === 0) { sparkBudget--; V3a.set(cx[q], cy[q], z); fxs.burst('sparkle', V3a); }
      }
    }
  }

  /* ---- pickups */
  function collectPickups() {
    var cyc = pl.y + (sl.on ? 0.3 : 0.75), hy = sl.on ? 1.8 : 1.5;
    for (var k = 0; k < pks.length; k++) {
      var p = pks[k];
      if (!p.alive) continue;
      var z = td - p.d;
      if (z < -0.9) break;
      if (z > 0.9) continue;
      if (Math.abs(p.x - pl.x) < 1.15 && Math.abs(p.y - cyc) < hy) { p.alive = false; releasePk(p); onPickup(p); }
    }
  }
  function onPickup(p) {
    V3a.set(p.x, p.y + 0.4, 0);
    if (fxs) fxs.burst('sparkle', V3a);
    var kind = p.kind, dur;
    if (kind === 'gift') { sfx('gift'); startEffect(PRESENT_IDS[Math.floor(rngPlay() * PRESENT_IDS.length) % PRESENT_IDS.length]); }
    else if (kind === 'magnet') { dur = 10 * (1 + perks.magnetBonus); pw.magnet = dur; S.power.magnet = dur; sfx('magnet'); emit('run:power', { id: 'magnet', dur: dur }); }
    else if (kind === 'x2') { pw.x2 = 12; S.power.x2 = 12; sfx('power'); emit('run:power', { id: 'x2', dur: 12 }); }
    else if (kind === 'shield') { giveShield(); sfx('shield'); emit('run:power', { id: 'shield', dur: 0 }); }
    else if (kind === 'sleigh') { startSleigh(8 + perks.sleighBonus); }
  }
  function giveShield() { pw.shield = 1; S.power.shield = 1; pw.shieldTimer = 0; if (flo) flo.setUmbrella(true); }

  /* ---- obstacles */
  function killOb(r, fxKind) {
    if (r.dead) return;
    r.dead = true; r.dieT = 0;
    if (fxs && fxKind) { V3a.set(obX(r), 0.9, td - r.d - Math.min(r.dep, 4) * 0.5); fxs.burst(fxKind, V3a); }
  }
  function clearedOb(r) {
    stats.clears++; addScore(12);
    emit('run:clear', { id: r.id, kind: r.kind });
  }
  function smashOb(r) {
    stats.giantSmash++; killOb(r, 'confetti'); r.passed = true; addScore(25);
    sfx('cheer', { vol: 0.5 }); shakeAdd(0.18);
    emit('run:clear', { id: r.id, kind: r.kind });
  }

  function collide() {
    var sup = 0, ghost = eff.id === 'ghost', giant = eff.id === 'giant';
    var inv = invulnT > 0 || debugOn.god || sl.on || ghost || caught.on;
    var hp = pl.slideT > 0 ? SLIDE_H : BODY_H, hitOb = null, side = false;
    for (var k = 0; k < obs.length; k++) {
      var r = obs[k], zf = td - r.d;
      if (zf < -2.5) break;
      if (r.dead) continue;
      var rear = zf - r.dep;
      if (rear > 0.4) { if (!r.passed) { r.passed = true; if (r.near && !r.hit && !sl.on) clearedOb(r); } continue; }
      if (!(zf > -0.28 && rear < 0.28)) continue;
      var ox = obX(r), dx = pl.x - ox, hwO = r.w * 0.5 * SHR;
      if (Math.abs(dx) >= HALF_W * SHR + hwO) continue;
      r.near = true;
      if (r.kind === 'train') {
        if (ghost || giant) continue;
        var s = zf > 0 ? zf : 0, top = r.ramp ? r.h * clamp(s / GEN.RAMP_LEN, 0, 1) : r.h;
        if (pl.y >= top - 0.34) { if (top > sup) sup = top; }
        else if (!inv) { hitOb = r; side = pl.laneT < 1 && Math.abs(dx) > hwO + HALF_W * SHR - 0.55; break; }
        continue;
      }
      var hit = false;
      switch (r.kind) {
        case 'low': case 'roller': hit = pl.y < r.h * SHR; break;
        case 'zone': hit = pl.y < 0.28; break;
        case 'full': hit = pl.y < r.h; break;
        case 'high': hit = pl.y + hp * SHR > 0.9 && pl.y < r.h; break;
      }
      if (!hit) continue;
      if (giant) { smashOb(r); continue; }
      if (inv) continue;
      hitOb = r; break;
    }
    pl.sup = sup;
    if (hitOb) onHit(hitOb, side);
  }

  function onHit(r, side) {
    if (pw.shield > 0) {
      pw.shield = 0; S.power.shield = 0; pw.shieldTimer = 0; invulnT = 1.0;
      if (flo) flo.setUmbrella(false);
      sfx('shieldbreak'); killOb(r, 'poof'); r.hit = true; shakeAdd(0.3); fovKick = Math.max(fovKick, 4); hitStopT = Math.max(hitStopT, 0.04);
      emit('run:power', { id: 'shield', dur: -1 });
      return;
    }
    r.hit = true;
    if (side && r.kind === 'train') { setLane(pl.prevLane, true); pl.laneT = 0; pl.fromX = pl.x; pl.toX = pl.lane * LANE_W; }
    else killOb(r, 'poof');
    stumble();
  }

  function stumble() {
    stats.stumbles++;
    var cap = mode === 'quest' ? 1 : 2;
    if (mode === 'endless' && S.strikes >= 1) S.strikes = 2;
    else S.strikes = Math.min(cap, S.strikes + 1);
    strikesTimer = 0; slowT = STUMBLE_SLOW_T; invulnT = INVULN_T; stumbleAnim = 0.7; pl.slideT = 0;
    hitStopT = HIT_STOP; shakeAdd(0.55); fovKick = 7; vibrate(15);
    sfx('stumble');
    if (fxs) { V3a.set(pl.x, pl.y + 1.5, 0.2); fxs.burst('stumble', V3a); }
    setAnim('stumble'); animLock = 0.7;
    emit('run:stumble', { strikes: S.strikes });
    if (mode === 'endless' && S.strikes >= 2) startCaught();
  }

  function resolveGround() {
    var sup = pl.sup;
    if (sl.on) return;
    if (pl.y <= sup + 1e-4) {
      if (!pl.grounded && pl.vy < -3) landFX(sup);
      pl.y = sup; pl.vy = 0; pl.grounded = true; pl.fast = false; pl.coyote = 0.1;
    } else if (pl.grounded) { pl.grounded = false; pl.vy = 0; pl.coyote = 0.1; pl.slideT = 0; }
  }
  function landFX(sup) {
    landSq = clamp(0.4 + (-pl.vy) / 22, 0.4, 1); sfx('land', { vol: 0.6 });
    if (fxs) { V3a.set(pl.x, sup + 0.05, 0.3); fxs.burst(S.season === 'winter' ? 'snow' : 'poof', V3a); }
    if (animLock <= 0 && pl.slideT <= 0) setAnim('run');
  }

  /* one physics sub-step (h game seconds) */
  function simStep(h) {
    gt += h;
    speed = damp(speed, speedTarget, speedTarget > speed ? 2.6 : 5, h);
    if (speed < 0.01 && speedTarget === 0) speed = 0;
    td += speed * h;
    scoreF += speed * h * S.mult;
    if (debugOn.bot) botTick(h);
    // lane tween
    if (pl.laneT < 1) {
      pl.laneT = Math.min(1, pl.laneT + h / pl.laneDur);
      var e = iceMode ? U.easeOutCubic(pl.laneT) : U.easeOutQuad(pl.laneT);
      pl.x = pl.fromX + (pl.toX - pl.fromX) * e;
    } else pl.x = pl.toX;
    // timers
    if (pl.slideT > 0) { pl.slideT -= h; if (pl.slideT <= 0) { pl.slideT = 0; if (animLock <= 0 && pl.grounded) setAnim('run'); } }
    pl.jumpBuf -= h; pl.slideBuf -= h; pl.coyote -= h;
    if (sl.on) { collide(); collectStatic(); collectPickups(); stepFree(h); return; }
    // vertical
    if (!pl.grounded) {
      pl.vy -= (pl.fast ? gravityNow() * FAST_FALL : gravityNow()) * h;
      pl.y += pl.vy * h;
      if (pl.y < 0) pl.y = 0;
      if (pl.vy < 0 && animLock <= 0 && curAnim === 'jump') setAnim('fall');
    }
    collide();
    resolveGround();
    if (pl.grounded) {
      if (pl.jumpBuf > 0) jumpNow();
      else if (pl.slideBuf > 0 && pl.slideT <= 0) slideNow();
    }
    collectStatic();
    collectPickups();
    stepFree(h);
  }

  /* ---- the Cheery Crew behind her */
  function crewGapTarget() {
    if (caught.on) return 0.9;
    if (S.scene === 'dance') return 3.2;
    if (crewScared > 0) return 28;
    if (S.strikes >= 1) return 5.4;
    return 24;
  }
  function crewModeWanted() {
    if (caught.on) return 'catch';
    if (S.scene === 'dance') return 'dance';
    if (crewScared > 0) return 'scared';
    if (S.scene === 'over' || S.scene === 'lobby') return 'idle';
    return 'chase';
  }
  function updateCrew(dtv, rdt) {
    if (!crew) return;
    if (crewScared > 0) crewScared -= rdt;
    var tg = crewGapTarget();
    crewGap = damp(crewGap, tg, caught.on ? 7 : (tg > crewGap ? 1.6 : 2.4), rdt);
    crewX = damp(crewX, pl.x * 0.55, 3, rdt);
    var vis = crewGap < 21 && S.scene !== 'lobby' && !sl.on && !(fin.on && fin.phase >= 1);
    crew.object3d.visible = vis;
    if (!vis) return;
    var m = crewModeWanted();
    if (m !== crewMode) { crewMode = m; try { crew.setMode(m); } catch (e) { warnOnce('crewmode', 'crew.setMode failed'); } }
    crew.object3d.position.set(crewX, 0, crewGap);
    crew.update(dtv, speed);
  }

  /* ---- Mystery Present effects */
  var rollT = 0;      // topsy roll progress 0..1 (camera rolls 180 deg over 0.8 s, input mirrors past the half-way point)
  function startEffect(id) {
    endEffect();
    var def = GD.catalog.effects[id] || { name: id };
    eff.id = id; eff.name = def.name; eff.dur = PRESENT_DUR; eff.t = PRESENT_DUR;
    S.power.effect = eff; stats.presents++;
    if (flo) {
      if (id === 'bighead') flo.setBigHead(true);
      else if (id === 'giant') flo.setGiant(true);
      else if (id === 'ghost') flo.setGhost(true);
    }
    if (id === 'disco') { snd('intensity', 1); snd('tempoScale', 1.12); }
    if (fxs) { V3a.set(pl.x, pl.y + 1.4, 0); fxs.burst('confetti', V3a); }
    shakeAdd(0.15);
    emit('run:present', { effect: { id: id, name: def.name } });
    emit('run:power', { id: 'effect:' + id, dur: PRESENT_DUR });
  }
  function endEffect() {
    var id = eff.id;
    if (!id) return;
    if (flo) {
      if (id === 'bighead') flo.setBigHead(false);
      else if (id === 'giant') flo.setGiant(false);
      else if (id === 'ghost') flo.setGhost(false);
    }
    if (id === 'disco') { snd('intensity', 0.3); snd('tempoScale', 1); }
    eff.id = null; eff.t = 0; S.power.effect = null;
  }

  /* ---- per-frame power timers */
  function updatePowers(dt) {
    var k;
    if (pw.magnet > 0) { pw.magnet = Math.max(0, pw.magnet - dt); S.power.magnet = pw.magnet; }
    if (pw.x2 > 0) { pw.x2 = Math.max(0, pw.x2 - dt); S.power.x2 = pw.x2; }
    if (eff.id) {
      eff.t -= dt; S.power.effect = eff;
      if (eff.t <= 0) endEffect();
    }
    if (perks.shieldEvery > 0 && pw.shield <= 0 && !sl.on) {
      pw.shieldTimer += dt;
      if (pw.shieldTimer >= perks.shieldEvery) { giveShield(); sfx('shield'); emit('toast', { text: 'Sir Cobweb caught a bump for you.', ms: 1800 }); }
    }
    S.mult = (pw.x2 > 0 ? 2 : 1) * (eff.id === 'disco' ? 2 : 1);
    if (coinChainT > 0) { coinChainT -= dt; if (coinChainT <= 0) coinChain = 0; }
    // strikes clear after STRIKE_CLEAR_T seconds of clean running
    if (S.strikes > 0 && !caught.on) {
      strikesTimer += dt;
      if (strikesTimer >= STRIKE_CLEAR_T) { S.strikes--; strikesTimer = 0; }
    }
    if (slowT > 0) slowT -= dt;
    if (invulnT > 0) invulnT -= dt;
    if (stumbleAnim > 0) stumbleAnim -= dt;
    if (animLock > 0) animLock -= dt;
    if (cheerT > 0) cheerT -= dt;
    sparkBudget = 6;
    k = (eff.id === 'topsy') ? 1 : 0;
    rollT += clamp(k - rollT, -dt / 0.8, dt / 0.8);
    camRoll = U.smooth(rollT) * Math.PI;
    inputSign = rollT > 0.5 ? -1 : 1;
  }

  /* ---- Boo Burst */
  function boo() {
    if (S.scene !== 'run' || S.paused || runEnded || caught.on || !S.booReady) return false;
    S.boo = 0; S.booReady = false; S.strikes = 0; strikesTimer = 0;
    var n = 0, k, r, z, c, m;
    for (k = 0; k < obs.length; k++) {
      r = obs[k]; z = td - r.d;
      if (z < -70) break;
      if (r.dead || z - r.dep > 0.5) continue;
      n++;
      m = r.kind === 'train' ? 7 : 4;
      var x = obX(r), dl = clamp(-z / 70, 0, 1) * 0.35;
      for (c = 0; c < m; c++) addFree(x + (c - m / 2) * 0.25, 0.9 + (c % 3) * 0.25, z - (r.dep * (c / m)) , 2, dl + c * 0.03);
      killOb(r, 'poof'); r.passed = true;
    }
    if (fxs) { V3a.set(pl.x, 0.4, 0); fxs.shockwave(V3a); V3a.set(pl.x, 1.2, 0); fxs.burst('bats', V3a); }
    flashScreen(settings.reduceFlash ? 0.12 : 0.5, 0xFFFFFF);
    slowmo(0.35, 0.3);
    crewScared = 2.6; shakeAdd(0.4); fovKick = 9; vibrate(25);
    sfx('boo'); stats.boos++;
    setAnim('cheer'); animLock = 0.9; cheerT = 0.9;
    emit('run:boo', { cleared: n });
    return true;
  }
  function flashScreen(a, hex) { if (P) P.flash(a, hex); }
  function slowmo(v, t) { slowmoV = v; slowmoT = t; }

  /* ---- Skeleton Sleigh power-up (and the finale flight, which reuses it with sl.finale) */
  function startSleigh(dur, finale) {
    if (sl.on) { if (!finale) { sl.left = Math.max(sl.left, dur); S.power.sleigh = sl.left; } return; }
    if (!sleighObj) return;
    sl.on = true; sl.phase = 0; sl.t = 0; sl.dur = dur; sl.left = dur; sl.finale = !!finale; sl.ringAcc = 0; sl.y = pl.y;
    sl.hx = pl.x; sl.hy = pl.y; sl.hz = 0; sl.outT = 0;
    var o = sleighObj.object3d;
    o.visible = true; o.position.set(pl.x, pl.y + 7, 14); o.rotation.set(0, 0, 0);
    if (!o.parent) scene.add(o);
    try { sleighObj.setMode(finale ? 'finale' : 'fly'); } catch (e) { warnOnce('slmode', 'sleigh.setMode failed'); }
    pl.slideT = 0; pl.vy = 0; pl.grounded = false; pl.fast = false;
    if (!finale) { S.power.sleigh = dur; emit('run:power', { id: 'sleigh', dur: dur }); }
    sfx('sleigh'); sfx('bell');
    setAnim('jump');
  }
  function clearLaneAhead(len) {
    for (var k = 0; k < obs.length; k++) {
      var r = obs[k], z = td - r.d;
      if (z < -len) break;
      if (r.dead || r.kind === 'train' || z - r.dep > 1.5) continue;
      if (Math.abs(obX(r) - pl.x) < 2.0) { killOb(r, 'poof'); r.passed = true; }
    }
  }
  function spawnRing(x, y, d, n, rad) {
    for (var i = 0; i < n; i++) { var a = (i / n) * Math.PI * 2; addCoin(x + Math.cos(a) * rad, y + Math.sin(a) * rad, d); }
  }
  function updateSleigh(dtv, rdt) {
    var o = sleighObj ? sleighObj.object3d : null;
    if (!sleighObj) return;
    if (sl.outT > 0) {
      sl.outT -= rdt; o.position.y += 10 * rdt; o.position.z += 16 * rdt; o.rotation.x = -0.25;
      sleighObj.update(dtv, gt);
      if (sl.outT <= 0) o.visible = false;
    }
    if (!sl.on) return;
    sl.t += rdt;
    var bob = Math.sin(gt * 2.1) * 0.12;
    if (sl.phase === 0) {                       // she hops aboard while the sleigh swoops in
      var u = clamp(sl.t / 0.65, 0, 1), e = U.easeOutCubic(u);
      o.position.set(pl.x, lerp(sl.hy + 7, flyY, e), lerp(14, 0, e));
      o.updateMatrixWorld(true);
      sleighObj.seat.getWorldPosition(V3b);
      floRoot.position.set(lerp(sl.hx, V3b.x, e), lerp(sl.hy, V3b.y, e) + Math.sin(u * Math.PI) * 0.9, lerp(sl.hz, V3b.z, e));
      pl.y = floRoot.position.y;
      if (u >= 1) {
        sl.phase = 1; sl.t = 0; sleighObj.seat.add(flo.object3d); flo.object3d.position.set(0, 0, 0); flo.object3d.rotation.set(0, 0, 0); setAnim('sleigh');
        if (sl.finale) slowmo(0.4, 0.6);
      }
    } else if (sl.phase === 1) {
      if (!sl.finale) {
        sl.left -= rdt; S.power.sleigh = Math.max(0, sl.left);
        sl.ringAcc += speed * dtv;
        if (sl.ringAcc >= 12) {                 // rings of coins (and now and then a floating present) in random lanes ahead
          sl.ringAcc -= 12;
          var lane = Math.floor(rngPlay() * 3) - 1, dd = td + 56;
          spawnRing(lane * LANE_W, flyY, dd, 9, 1.15);
          if (rngPlay() < 0.28) addPickup('gift', Math.floor(rngPlay() * 3) - 1, flyY - 0.2, dd + 12);
        }
        if (sl.left <= 1.5) { sl.phase = 2; sl.t = 0; clearLaneAhead(40); }
      }
      pl.y = flyY; sl.y = flyY;
      o.position.set(pl.x, flyY + bob, 0);
    } else if (sl.phase === 2) {                // soft landing
      clearLaneAhead(34);
      var target = pl.sup;
      pl.y = damp(pl.y, target, 3.2, rdt);
      o.position.set(pl.x, pl.y + bob * 0.5, 0);
      if (pl.y - target < 0.1 || sl.t > 2.0) {
        pl.y = target; pl.vy = 0; pl.grounded = true; sl.on = false; sl.outT = 0.9; invulnT = Math.max(invulnT, 1.5);
        floRoot.add(flo.object3d); flo.object3d.position.set(0, 0, 0);
        S.power.sleigh = 0; setAnim('run'); animLock = 0.1;
        if (fxs) { V3a.set(pl.x, target + 0.1, 0.3); fxs.burst('snow', V3a); }
        sfx('land');
        return;
      }
    }
    // bank into turns
    var vx = (pl.x - lastFloX) / Math.max(rdt, 1e-3);
    o.rotation.z = damp(o.rotation.z, -clamp(vx * 0.03, -0.3, 0.3), 10, rdt);
    o.rotation.x = damp(o.rotation.x, 0, 8, rdt);
    sleighObj.update(dtv, gt);
  }

  /* ---- caught (endless): the Crew leaps, she is forced to smile, a short beat, then run:end */
  function startCaught() {
    if (caught.on) return;
    caught.on = true; caught.t = 0; caught.smiled = false;
    pl.slideT = 0; shakeAdd(0.5);
    slowmo(0.35, 0.6);
    sfx('caught'); music('over');
    if (flo) setAnim('stumble');
  }
  function updateCaught(rdt) {
    if (!caught.on) return;
    caught.t += rdt;
    if (!caught.smiled && caught.t > 0.3) {
      caught.smiled = true;
      if (flo) { if (character !== 'delilah') flo.setSmile(true); setAnim('caught'); }
      if (fxs) { V3a.set(pl.x, 1.4, 0.2); fxs.burst('confetti', V3a); }
    }
    if (caught.t > 1.7 && !runEnded) endRun('caught');
  }

  /* ---- run lifecycle */
  function endRun(reason) {
    if (runEnded) return;
    runEnded = true; runActive = false;
    var payload = {
      reason: reason, score: Math.floor(scoreF), coins: S.coins, distance: Math.floor(S.distance), mode: mode, season: S.season,
      seasonsPassed: gatesCrossed, reached: reached.slice()
    };
    S.score = payload.score;
    if (reason === 'finale') { S.quest.progress = 1; sfx('win'); }
    S.scene = 'over';
    S.paused = false;
    emit('run:end', payload);
  }

  /* ================================================================ 5. scenes: Dance-Off, finale */
  var dn = { on: false, t: 0, clock0: 0, coins: 0, moveT: 0, stageY: -1.3, stageD: 0, hold: 0, retT: 0, ret: false, perfectCoins: 0 };
  function danceBeatNow() {
    if (headless) return vbeat;
    var b = GD.sound && GD.sound.danceBeat ? GD.sound.danceBeat() : NaN;
    if (typeof b === 'number' && isFinite(b)) return b;
    return (U.nowMs() - dn.clock0) / 60000 * DANCE_BPM - 4;
  }
  function awardCoins(n) {
    var before = S.coins;
    coinsF += n; S.coins = Math.floor(coinsF + 1e-6);
    addScore(3 * n);
    emit('run:coin', { n: S.coins - before, total: S.coins });
  }
  function startDance() {
    if (dn.on || !GD.Dance) return;
    S.scene = 'dance'; dn.on = true; dn.t = 0; dn.coins = 0; dn.moveT = 0; dn.ret = false; dn.hold = 99;
    dn.stageD = td + speed / 4.6;
    dn.stageY = -1.3;
    if (stageObj) { var o = stageObj.object3d; o.position.set(0, -1.3, td - dn.stageD); if (!o.parent) scene.add(o); o.visible = true; }
    if (pw.shield > 0 && flo) flo.setUmbrella(true);
    endEffectForDance();
    dn.clock0 = U.nowMs(); vbeat = -4;
    snd('danceStart', DANCE_BPM);
    GD.Dance.onJudge = onDanceJudge;
    GD.Dance.begin({ bpm: DANCE_BPM, seed: seed, notes: DANCE_NOTES });
    emit('dance:start', null);
    crewScared = 0;
  }
  function endEffectForDance() { if (eff.id) endEffect(); }
  function onDanceJudge(col, j) {
    if (!dn.on) return;
    if (j === 'miss') { sfx('miss'); setAnim('dance_idle'); return; }
    var names = ['dance_l', 'dance_u', 'dance_r'];
    setAnim(names[col]); dn.moveT = 0.5;
    var v = j === 'perfect' ? 20 : 10;
    dn.coins += v; awardCoins(v); GD.Dance.setCoins(dn.coins);
    sfx(j === 'perfect' ? 'perfect' : 'good');
    if (fxs) { V3a.set(pl.x + (col - 1) * 0.6, 1.5, 0.2); fxs.burst(j === 'perfect' ? 'firework' : 'sparkle', V3a); }
  }
  function dancePress(col) {
    if (!dn.on || S.paused) return;
    GD.Dance.press(col, danceBeatNow());
  }
  function updateDance(rdt) {
    dn.t += rdt;
    var beat = danceBeatNow();
    if (dn.t < 1.2) { dn.stageY = lerp(-1.3, 0, U.easeOutCubic(clamp(dn.t / 0.9, 0, 1))); }
    if (stageObj) { stageObj.object3d.position.set(0, dn.stageY, td - dn.stageD); stageObj.update(rdt, beat); }
    if (dn.moveT > 0) { dn.moveT -= rdt; if (dn.moveT <= 0) setAnim('dance_idle'); }
    else if (curAnim === 'run' && speed < 3) setAnim('dance_idle');
    if (debugOn.bot) botDance(beat);
    var alive = GD.Dance.update(beat);
    if (!alive) endDance();
  }
  function endDance() {
    var st = GD.Dance.stats(), bonus = st.fullCombo ? 100 : 0;
    if (bonus) awardCoins(bonus);
    var payload = { perfects: st.perfects, goods: st.goods, misses: st.misses, coins: dn.coins + bonus, fullCombo: st.fullCombo };
    GD.Dance.hide(); snd('danceStop');
    dn.on = false; dn.ret = true; dn.retT = 0; dn.hold = 1.3;
    nextDanceJ = mode === 'quest' ? 1e9 : nextDanceJ + 4;
    S.scene = 'run';
    setAnim('cheer'); animLock = 1.2; cheerT = 1.2;
    if (crew) { try { crew.setMode('cheer'); crewMode = 'cheer'; } catch (e) { /* ignore */ } }
    sfx('cheer');
    if (fxs) { V3a.set(pl.x, 1.6, 0); fxs.burst('confetti', V3a); }
    music(seasonId);
    emit('dance:end', payload);
  }
  function updateDanceReturn(rdt) {
    if (!dn.ret) return;
    dn.retT += rdt;
    if (dn.hold > 0) dn.hold -= rdt;
    if (stageObj) {
      var u = clamp((dn.retT - 0.9) / 0.9, 0, 1);
      stageObj.object3d.position.set(0, lerp(0, -1.4, U.easeInCubic(u)), td - dn.stageD);
      if (stageObj.update) stageObj.update(rdt, danceBeatNow());
      if (u >= 1) { stageObj.object3d.visible = false; dn.ret = false; }
    } else if (dn.retT > 2) dn.ret = false;
    if (dn.hold <= 0 && crewMode === 'cheer') crewMode = '';
  }

  /* ---- finale (quest): village lights up, sleigh swoops in, scripted 8 s flight over the village with fireworks */
  var FIN_FLIGHT = 8;
  function startFinale() {
    if (fin.on) return;
    fin.on = true; fin.t = 0; fin.phase = 0; fin.fw = 0; fin.ringAcc = 0; fin.slow = false; fin.fwT = 0;
    S.scene = 'finale';
    music('finale'); sfx('bell');
    emit('toast', { text: 'Is that... Christmas? Sigh.', ms: 2600 });
    if (finaleObj) { var o = finaleObj.object3d; if (!o.parent) scene.add(o); o.visible = true; }
    if (crew) crewScared = 0;
  }
  function finalePathX(w) { return 2.7 * Math.sin(w * 0.75); }
  function finalePathY(w) { return 4.4 + 0.9 * Math.sin(w * 1.25 + 0.6) + Math.min(w, 2) * 0.35; }
  function updateFinale(dtv, rdt) {
    fin.t += rdt;
    if (fin.phase === 0) {
      speedTarget = 15;
      if (!sl.on && fin.t > 0.9) { startSleigh(99, true); }
      if (sl.on && sl.phase === 1) { fin.phase = 1; fin.fw = 0; finaleLock = true; }
    }
    if (fin.phase === 1) {
      fin.fw += rdt;
      speedTarget = 14;
      var x = finalePathX(fin.fw), y = finalePathY(fin.fw);
      pl.x = x; pl.toX = x; pl.fromX = x; pl.laneT = 1; flyY = y;
      fin.ringAcc += speed * dtv;
      if (fin.ringAcc >= 9) {
        fin.ringAcc -= 9;
        var ahead = 40, wf = fin.fw + ahead / 14;
        spawnRing(finalePathX(wf), finalePathY(wf), td + ahead, 10, 1.4);
      }
      fin.fwT -= rdt;
      if (fin.fwT <= 0 && fxs) {
        fin.fwT = 0.34 + rngPlay() * 0.25;
        V3a.set((rngPlay() - 0.5) * 30, 9 + rngPlay() * 7, -22 - rngPlay() * 40); fxs.burst('firework', V3a);
        if (rngPlay() < 0.4) sfx('cheer', { vol: 0.35 });
      }
      if (fin.fw >= FIN_FLIGHT && !runEnded) endRun('finale');
    }
  }

  /* ================================================================ 5b. lobby, run start, teardown */
  var lobbyT = 0, previewCfg = null, camSnap = true;

  function seasonData(id) { return (AW && AW.seasons && AW.seasons[id]) || FALLBACK_SEASON; }
  var FALLBACK_SEASON = {
    name: 'Season', skyTop: 0x0b0a26, skyMid: 0x2b2370, skyBottom: 0x2b2560, fogColor: 0x2b2560, fogNear: 28, fogFar: 150,
    hemiSky: 0x7f8fe0, hemiGround: 0x2a1d4a, hemiIntensity: 0.62, sunColor: 0xb9c6ff, sunIntensity: 0.85, sunDir: [-0.5, 0.8, 0.4], bend: 0.0016,
    grade: { exposure: 1, contrast: 1.05, saturation: 1.05, tint: [1, 1, 1], shadows: [0, 0, 0.02], highlights: [0.02, 0.01, 0], vignette: 0.3, grain: 0.25, bloom: { strength: 0.6, radius: 0.6, threshold: 1.25 } }
  };

  function teardownRun() {
    if (GD.Dance) { GD.Dance.hide(); }
    if (dn.on) snd('danceStop');
    dn.on = false; dn.ret = false; dn.hold = 0;
    endEffect();
    rollT = 0; camRoll = 0; inputSign = 1;
    if (flo) {
      if (flo.object3d.parent !== floRoot) floRoot.add(flo.object3d);
      flo.object3d.position.set(0, 0, 0); flo.object3d.rotation.set(0, 0, 0);
      flo.setSmile(false); flo.setUmbrella(false); flo.setBlink(false); flo.setParasol(false); flo.setBigHead(false); flo.setGiant(false); flo.setGhost(false);
    }
    if (sis) { sis.setBlink(false); sis.setParasol(false); sisBlink = sisParasol = false; sisCur = ''; sisWant = ''; sisSnap = true; }
    sl.on = false; sl.outT = 0; fin.on = false; fin.phase = 0; caught.on = false; finaleLock = false;
    if (sleighObj) sleighObj.object3d.visible = false;
    if (finaleObj) finaleObj.object3d.visible = false;
    if (stageObj) stageObj.object3d.visible = false;
    if (curEvent && weather) weather.setEvent(null);
    curEvent = null; iceMode = false;
    pw.magnet = pw.x2 = pw.shield = pw.shieldTimer = 0;
    slowmoT = 0; hitStopT = 0; slowT = 0; invulnT = 0; stumbleAnim = 0; animLock = 0; cheerT = 0; crewScared = 0; crewMode = '';
    runEnded = false; runActive = false; acc = 0;
    curAnim = '';
    snd('intensity', 0.3); snd('tempoScale', 1);
  }

  function resetStateFields() {
    S.paused = false; S.distance = 0; S.score = 0; S.coins = 0; S.speed = 0; S.boo = 0; S.booReady = false; S.strikes = 0; S.mult = 1;
    S.power.magnet = 0; S.power.x2 = 0; S.power.shield = 0; S.power.sleigh = 0; S.power.effect = null;
    S.quest.total = 1950; S.quest.progress = 0;
    scoreF = 0; coinsF = 0; coinChain = 0; coinChainT = 0; strikesTimer = 0; startT = 0; landSq = 0; stretch = 0; fovKick = 0;
    stats.stumbles = stats.clears = stats.jumps = stats.slides = stats.boos = stats.presents = stats.giantSmash = 0;
  }
  function resetPlayer() {
    pl.lane = 0; pl.prevLane = 0; pl.fromX = pl.toX = pl.x = 0; pl.laneT = 1; pl.y = 0; pl.vy = 0; pl.grounded = true; pl.slideT = 0; pl.fast = false;
    pl.jumpBuf = pl.slideBuf = pl.coyote = 0; pl.sup = 0; lastFloX = 0; leanZ = 0; yawY = 0; petSide = 1;
  }

  function applyEquipment(eq) {
    eq = eq || GD.save.get('equipped', null) || {};
    var outfit = eq.outfit || 'classic';
    setCharacter(resolveCharacter(eq.character));
    if (flo && flo.__outfit !== outfit) { try { flo.setOutfit(outfit); } catch (e) { warnOnce('outfit', 'setOutfit failed'); } flo.__outfit = outfit; }
    setPet(eq.pet || 'none'); setTrail(eq.trail || 'none');
  }
  var petCache = {}, trailCache = {};
  function setPet(id) {
    if (id === petId && (petObj || id === 'none')) return;
    if (petObj) { scene.remove(petObj.object3d); petObj = null; }
    petId = id;
    if (id && id !== 'none') {
      var p = petCache[id];
      if (!p) { try { p = AC.makePet(id); } catch (e) { p = null; warnOnce('pet' + id, 'makePet(' + id + ') failed: ' + e); } petCache[id] = p; }
      if (p) { petObj = p; scene.add(p.object3d); }
    }
  }
  function setTrail(id) {
    if (id === trailId && (trailObj || id === 'none')) return;
    if (trailObj) { scene.remove(trailObj.object3d); trailObj = null; }
    trailId = id;
    if (id && id !== 'none') {
      var t = trailCache[id];
      if (t === undefined) { try { t = AC.makeTrail(id); } catch (e) { t = null; warnOnce('trail' + id, 'makeTrail(' + id + ') failed: ' + e); } trailCache[id] = t; }
      if (t) { trailObj = t; scene.add(t.object3d); }
    }
  }


  /* ================================================================ characters (Florence / Delilah / the sisters duo) */
  var sisSide = 1, sisX = 0, sisY = 0, sisZ = 0.7, sisVx = 0, sisWant = '', sisCur = '', sisT = 0, sisSnap = true, sisBlink = false, sisParasol = false, sighT = 6;
  function resolveCharacter(id) {
    var c = id || Qs.char || GD.save.get('character', 'florence');
    if (c !== 'delilah' && c !== 'sisters') c = 'florence';
    if (c === 'sisters' && !id && !Qs.char && !GD.save.get('sistersUnlocked', false)) c = 'florence';
    return c;
  }
  function getModel(kind) {
    var m = heroCache[kind];
    if (m === undefined) {
      var eq = GD.save.get('equipped', null) || {}, outfit = kind === 'florence' ? (eq.outfit || 'classic') : 'classic';
      try { m = AC.makeFlorence(kind === 'florence' ? { outfit: outfit } : { outfit: outfit, character: kind }); } catch (e) { m = null; warnOnce('model' + kind, 'makeFlorence(' + kind + ') failed: ' + e); }
      if (m) m.__outfit = outfit;
      heroCache[kind] = m;
    }
    return m;
  }
  function cleanModel(m) {
    if (!m) return;
    m.setSmile(false); m.setUmbrella(false); m.setBlink(false); m.setParasol(false); m.setBigHead(false); m.setGiant(false); m.setGhost(false);
  }
  function setCharacter(c) {
    character = c; S.character = c;
    var m = getModel(c === 'delilah' ? 'delilah' : 'florence') || getModel('florence');
    if (m && m !== flo) {
      if (flo) { cleanModel(flo); floRoot.remove(flo.object3d); }
      flo = m; floRoot.add(flo.object3d); flo.object3d.position.set(0, 0, 0); flo.object3d.rotation.set(0, 0, 0);
      curAnim = ''; blinkOn = false;
    }
    var sm = c === 'sisters' ? getModel('delilah') : null;
    if (sis && sis !== sm) { cleanModel(sis); sisRoot.remove(sis.object3d); }
    if (sm && sm !== sis) { sisRoot.add(sm.object3d); sm.object3d.position.set(0, 0, 0); sm.object3d.rotation.set(0, 0, 0); }
    sis = sm; sisRoot.visible = !!sis; sisSnap = true; sisCur = ''; sisWant = ''; sisBlink = false; sisParasol = false;
  }
  function updateSister(dtv, rdt) {
    if (!sis) return;
    var sc = S.scene, hx, hy, hz, tx, tz, seated = sl.on && sl.phase >= 1 && sleighObj;
    if (seated) { sleighObj.seat.getWorldPosition(V3b); hx = V3b.x; hy = V3b.y; hz = V3b.z; }
    else { hx = floRoot.position.x; hy = floRoot.position.y; hz = floRoot.position.z; }
    if (sc === 'lobby') { tx = hx + 0.95; tz = hz - 0.1; sisSide = 1; }
    else if (sc === 'dance') { tx = hx - 1.1; tz = hz + 0.2; sisSide = -1; }
    else if (sl.on) { tx = hx + 0.9; tz = hz + 0.25; sisSide = 1; }
    else { sisSide = damp(sisSide, hx > 0.2 ? -1 : 1, 6, rdt); tx = hx + sisSide * 0.95; tz = hz + 0.7; }
    var h = Math.min(rdt, 0.03);
    if (sisSnap) { sisX = tx; sisY = hy; sisZ = tz; sisVx = 0; sisSnap = false; }
    else {
      sisVx += ((tx - sisX) * 70 - sisVx * 9) * h; sisX += sisVx * h;              // springy lag
      sisY = damp(sisY, hy, 18, rdt); sisZ = damp(sisZ, tz, 8, rdt);
    }
    sisRoot.position.set(sisX, sisY, sisZ);
    var seatedNow = !!seated;
    sisRoot.rotation.set(0, seatedNow ? 0 : -clamp(Math.atan2(sisVx, Math.max(speed, 5)), -0.45, 0.45), seatedNow ? 0 : -clamp(sisVx * 0.04, -0.3, 0.3));
    if (sc === 'lobby') sisRoot.scale.set(1, 1, 1); else sisRoot.scale.copy(floRoot.scale);
    // she copies the hero's pose a moment later (a whole beat later in the Dance-Off)
    var cur = curAnim;
    if (cur && cur !== sisWant) { sisWant = cur; sisT = sc === 'dance' ? 60 / DANCE_BPM : 0.12; if (sisCur === '') sisT = 0; }
    if (sisT > 0) { sisT -= rdt; if (sisT <= 0 && sisWant) { sisCur = sisWant; try { sis.play(sisWant); } catch (e) { warnOnce('sisanim', 'sister play failed'); } } }
    else if (sisCur === '' && sisWant) { sisCur = sisWant; try { sis.play(sisWant); } catch (e) { /* ignore */ } }
    if (blinkOn !== sisBlink) { sisBlink = blinkOn; sis.setBlink(blinkOn); }
    var pr = curEvent === 'heatwave';
    if (pr !== sisParasol) { sisParasol = pr; sis.setParasol(pr); }
    sis.update(dtv, speed);
  }

  function enterLobby() {
    teardownRun();
    mode = 'quest'; seasonLen = CONST.QUEST_SEASON_LEN; offset = 0; startTd = 0; td = 0; gt = 0; speed = 0; speedTarget = 0; seed = 1;
    resetStateFields(); resetPlayer(); resetWorldLists(); clearChunks();
    S.scene = 'lobby'; S.mode = 'quest'; S.season = 'winter'; S.seasonIndex = 0;
    seasonId = fromId = toId = 'winter'; blendT = 0; blockIdx = 0;
    gen = null;
    applyEquipment(previewCfg);
    if (flo) { setAnim('idle'); floRoot.position.set(0, 0, 0); floRoot.rotation.set(0, 0, 0); floRoot.scale.set(1, 1, 1); }
    if (crew) { crew.object3d.visible = false; crewMode = ''; }
    var r = chunkRange(); streamChunks(99, r[0], r[1]);
    if (weather) { weather.setSeason('winter', 'winter', 0); weather.setEvent(null); }
    music('menu');
    lobbyT = 0;
    if (!started) camSnap = true;
  }

  function startRun(cfg) {
    cfg = cfg || {};
    var prev = S.scene;
    teardownRun();
    mode = cfg.mode === 'endless' ? 'endless' : 'quest';
    lastStartCfg = { mode: mode, season: cfg.season || 'winter' };
    seasonLen = mode === 'endless' ? CONST.ENDLESS_SEASON_LEN : CONST.QUEST_SEASON_LEN;
    var si = mode === 'endless' ? Math.max(0, SEASONS.indexOf(cfg.season || 'winter')) : 0;
    offset = si * seasonLen; startTd = offset; td = offset; gt = 0; speed = 5; speedTarget = 13;
    seed = Qs.seed !== null && Qs.seed !== undefined && !isNaN(Qs.seed) ? Qs.seed : ((Math.random() * 2147483647) | 0);
    if (cfg.seed !== undefined) seed = cfg.seed | 0;
    rngPlay = U.rand(seed + 99);
    resetStateFields(); resetPlayer(); resetWorldLists(); clearChunks();
    loadPerks();
    applyEquipment(null);
    var tut = !GD.save.get('tutorialDone', false);
    tutorial = tut && !cfg.noTutorial;
    seasonId = SEASONS[si]; fromId = toId = seasonId; blendT = 0; blockIdx = blockOf(td);
    S.mode = mode; S.season = seasonId; S.seasonIndex = si; S.scene = 'run';
    reached = [seasonId]; gatesCrossed = 0;
    nextDanceJ = mode === 'quest' ? 4 : 4 * (Math.floor(td / (4 * seasonLen)) + 1);
    gen = makeGen(td, tutorial);
    var r = chunkRange(); streamChunks(99, r[0], r[1]);
    gen.fill(td + VIEW + 50);
    if (crew) { try { crew.setSeason(seasonId); } catch (e) { /* ignore */ } crewGap = 24; crewMode = ''; }
    if (weather) { weather.setSeason(seasonId, seasonId, 0); weather.setEvent(null); }
    setAnim('run');
    runActive = true; runEnded = false;
    camSnap = prev === 'boot';
    gov.settle = 1.5;
    music(seasonId); snd('intensity', 0.3);
    emit('run:start', { mode: mode, season: seasonId });
    if (Qs.dist) setDistanceNow(Qs.dist);
    return true;
  }

  /* ---- season state, gates, events */
  function updateSeasonState() {
    var j = blockOf(td);
    if (j !== blockIdx && j > blockIdx) {
      blockIdx = j; seasonId = seasonAt(td);
      var idx = SEASONS.indexOf(seasonId);
      S.season = seasonId; S.seasonIndex = idx; gatesCrossed++;
      if (reached.indexOf(seasonId) < 0) reached.push(seasonId);
      if (crew) { try { crew.setSeason(seasonId); } catch (e) { /* ignore */ } }
      sfx('season');
      if (!(mode === 'quest' && j >= 4)) music(seasonId);
      emit('run:season', { id: seasonId, name: GD.SEASON_NAMES[seasonId] || seasonId, index: idx });
    }
    var B = Math.round(td / seasonLen) * seasonLen;
    if (B > startTd + 1 && Math.abs(td - B) < GATE_BLEND) {
      fromId = seasonAt(B - 1); toId = seasonAt(B + 1); blendT = U.smooth((td - (B - GATE_BLEND)) / (2 * GATE_BLEND));
    } else { fromId = toId = seasonAt(td); blendT = 0; }
  }
  function startEvent(name) {
    curEvent = name; iceMode = name === 'iceslide';
    if (weather) weather.setEvent(name);
    if (name === 'heatwave' && flo) flo.setParasol(true);
    if (name === 'storm') lightningT = 1.2 + rngPlay() * 1.6;
    sfx(name === 'storm' ? 'thunder' : 'bell');
    emit('run:event', { id: name, name: EVENT_NAME[name] || name });
  }
  function endEvent() {
    if (curEvent === 'heatwave' && flo) flo.setParasol(false);
    curEvent = null; iceMode = false;
    if (weather) weather.setEvent(null);
  }
  function updateEvents(dtv) {
    var ev = (S.scene === 'run' && !runEnded) ? eventAt(td) : null;
    if (ev !== curEvent) { if (curEvent) endEvent(); if (ev) startEvent(ev); }
    if (curEvent === 'storm' && weather) {
      lightningT -= dtv;
      if (lightningT <= 0) {
        lightningT = 2.2 + rngPlay() * 3;
        weather.lightning(settings.reduceFlash);
        flashScreen(settings.reduceFlash ? 0.1 : 0.42, 0xDDE6FF);
        sfx('thunder');
      }
    }
  }

  /* ================================================================ 6. environment, camera, juice */
  var gScratch = { exposure: 1, contrast: 1, saturation: 1, tint: [1, 1, 1], shadows: [0, 0, 0], highlights: [0, 0, 0], vignette: 0.3, grain: 0.25, bloom: { strength: 0.6, radius: 0.6, threshold: 1.25 } };
  var GM = { exp: 0, sat: 0, vig: 0, tr: 0, tg: 0, tb: 0, bloom: 0 };
  function gv(g, k, def) { return g && g[k] !== undefined ? g[k] : def; }
  function gv3(g, k, i, def) { return g && g[k] && g[k][i] !== undefined ? g[k][i] : def; }
  function gbloom(g, k, def) { return g && g.bloom && g.bloom[k] !== undefined ? g.bloom[k] : def; }
  function mixGradeScratch(a, b, t) {
    var o = gScratch, i;
    o.exposure = lerp(gv(a, 'exposure', 1), gv(b, 'exposure', 1), t) + GM.exp;
    o.contrast = lerp(gv(a, 'contrast', 1), gv(b, 'contrast', 1), t);
    o.saturation = Math.max(0, lerp(gv(a, 'saturation', 1), gv(b, 'saturation', 1), t) + GM.sat);
    for (i = 0; i < 3; i++) {
      o.tint[i] = lerp(gv3(a, 'tint', i, 1), gv3(b, 'tint', i, 1), t) + (i === 0 ? GM.tr : (i === 1 ? GM.tg : GM.tb));
      o.shadows[i] = lerp(gv3(a, 'shadows', i, 0), gv3(b, 'shadows', i, 0), t);
      o.highlights[i] = lerp(gv3(a, 'highlights', i, 0), gv3(b, 'highlights', i, 0), t);
    }
    o.vignette = clamp(lerp(gv(a, 'vignette', 0.3), gv(b, 'vignette', 0.3), t) + GM.vig, 0, 1.4);
    o.grain = lerp(gv(a, 'grain', 0.25), gv(b, 'grain', 0.25), t);
    o.bloom.strength = lerp(gbloom(a, 'strength', 0.6), gbloom(b, 'strength', 0.6), t) + GM.bloom;
    o.bloom.radius = lerp(gbloom(a, 'radius', 0.6), gbloom(b, 'radius', 0.6), t);
    o.bloom.threshold = lerp(gbloom(a, 'threshold', 1.25), gbloom(b, 'threshold', 1.25), t);
    return o;
  }

  var pausedLook = 0;
  function updateEnvironment(dtv, rdt) {
    var A = seasonData(fromId), B = seasonData(toId), t = blendT;
    scene.fog.color.copy(U.color(A.fogColor)); if (t > 0) scene.fog.color.lerp(U.color(B.fogColor), t);
    scene.fog.near = lerp(A.fogNear, B.fogNear, t); scene.fog.far = lerp(A.fogFar, B.fogFar, t);
    scene.background.copy(U.color(A.skyBottom)); if (t > 0) scene.background.lerp(U.color(B.skyBottom), t);
    hemi.color.copy(U.color(A.hemiSky)); if (t > 0) hemi.color.lerp(U.color(B.hemiSky), t);
    hemi.groundColor.copy(U.color(A.hemiGround)); if (t > 0) hemi.groundColor.lerp(U.color(B.hemiGround), t);
    hemi.intensity = lerp(A.hemiIntensity, B.hemiIntensity, t) + (weather && weather.lightLevel ? weather.lightLevel * 0.9 : 0);
    sun.color.copy(U.color(A.sunColor)); if (t > 0) sun.color.lerp(U.color(B.sunColor), t);
    sun.intensity = lerp(A.sunIntensity, B.sunIntensity, t);
    var sa = A.sunDir || FALLBACK_SEASON.sunDir, sb = B.sunDir || sa;
    V3c.set(lerp(sa[0], sb[0], t), lerp(sa[1], sb[1], t), lerp(sa[2], sb[2], t));
    if (V3c.y < 0) V3c.negate();
    V3c.normalize();
    sun.target.position.set(pl.x * 0.6, 0, -4);
    sun.position.set(sun.target.position.x + V3c.x * 60, V3c.y * 60, sun.target.position.z + V3c.z * 60);
    GD.setBend(lerp(gv(A, 'bend', 0.0016), gv(B, 'bend', 0.0016), t));
    // grade modifiers (pause, slow-mo, events, disco)
    var pz = S.paused ? 1 : 0;
    pausedLook = damp(pausedLook, pz, 7, Math.max(rdt, 1e-3));
    GM.exp = 0; GM.sat = 0; GM.vig = 0; GM.tr = 0; GM.tg = 0; GM.tb = 0; GM.bloom = 0;
    if (pausedLook > 0.01) { GM.vig += 0.55 * pausedLook; GM.exp -= 0.2 * pausedLook; GM.sat -= 0.35 * pausedLook; }
    if (slowmoT > 0.05) { GM.sat -= 0.1; GM.vig += 0.08; }
    if (curEvent === 'heatwave') { GM.exp += 0.06; GM.sat += 0.08; GM.tr += 0.03; }
    else if (curEvent === 'storm') { GM.exp -= 0.08; GM.sat -= 0.06; }
    else if (curEvent === 'iceslide') { GM.tb += 0.03; GM.bloom += 0.1; }
    if (eff.id === 'disco') {
      var ph = GD.uniforms.time.value * 5.0;
      GM.tr += 0.16 * Math.sin(ph); GM.tg += 0.16 * Math.sin(ph + 2.1); GM.tb += 0.16 * Math.sin(ph + 4.2); GM.bloom += 0.25; GM.sat += 0.15;
    }
    if (caught.on && caught.t > 0.25) { GM.sat += 0.12; GM.tr += 0.04; }
    if (GM.exp === 0 && GM.sat === 0 && GM.vig === 0 && GM.tr === 0 && GM.tg === 0 && GM.tb === 0 && GM.bloom === 0) P.lerpGrade(A.grade, B.grade, t);
    else P.setGrade(mixGradeScratch(A.grade, B.grade, t), 0);
  }

  /* ---- camera */
  var cam = { px: 0, py: 4.4, pz: 7.6, lx: 0, ly: 1.3, lz: -10, fov: 60, shake: 0 };
  var ct = { px: 0, py: 4.4, pz: 7.6, lx: 0, ly: 1.3, lz: -10, fov: 60, lam: 7 };
  var chaseS = 1, chaseFov = 60;
  function chaseRig() {
    var a = camera.aspect, vfov = 56 + 14 * (1 - U.smoothstep(0.5, 1.5, a));
    var tanH = Math.tan(vfov * Math.PI / 360) * a;
    var D = clamp(3.65 / tanH, 8.8, 17);
    chaseS = D / 8.8; chaseFov = vfov;
  }
  function shakeAdd(a) { cam.shake = Math.min(1, Math.max(cam.shake, a)); }
  function camTarget() {
    var sc = S.scene, a = camera.aspect, portrait = a < 0.9;
    chaseRig();
    var s = chaseS * (eff.id === 'giant' ? 1.18 : 1);
    ct.lam = 7;
    if (sc === 'lobby') {
      var ang = 0.42 * Math.sin(lobbyT * 0.28), d = portrait ? 6.0 : 3.8;
      ct.px = Math.sin(ang) * d + (portrait ? 0 : 0.9); ct.py = (portrait ? 1.7 : 1.35) + 0.1 * Math.sin(lobbyT * 0.37); ct.pz = -Math.cos(ang) * d;
      ct.lx = portrait ? 0 : -0.15; ct.ly = portrait ? 0.62 : 1.0; ct.lz = 0; ct.fov = portrait ? 52 : 44; ct.lam = 3;
    } else if (caught.on || (sc === 'over' && !fin.on)) {
      var bk = sis ? 1.4 : 1;           // the sisters both stay in frame
      ct.px = 1.25 * bk; ct.py = 1.65; ct.pz = -3.5 * bk; ct.lx = sis ? sisX * 0.5 : 0; ct.ly = 1.15; ct.lz = 0; ct.fov = portrait ? 56 : 46; ct.lam = 3.2;
    } else if (sc === 'dance') {
      var f = portrait ? 1.4 : 1;
      ct.px = 2.3 * f; ct.py = 1.9 + 0.2 * f; ct.pz = -5.6 * f; ct.lx = portrait ? 0 : -1.5; ct.ly = portrait ? 0.15 : 1.1; ct.lz = 1.0; ct.fov = portrait ? 56 : 46; ct.lam = 2.6;
    } else if ((sc === 'finale' || sc === 'over') && fin.on && fin.phase >= 1) {
      var w = fin.fw, orb = Math.sin(w * 0.35) * 5.5;
      ct.px = orb + pl.x * 0.4; ct.py = flyY + 3.0 + w * 0.12; ct.pz = (portrait ? 17 : 12.5) + Math.min(w, 8) * 0.5;
      ct.lx = pl.x * 0.4; ct.ly = flyY - 0.2; ct.lz = -12; ct.fov = chaseFov + 4; ct.lam = 2.8;
    } else {
      var lift = sl.on ? 1.4 : 0, back = sl.on ? 1.6 : 0;
      ct.px = pl.x * 0.62; ct.py = 1.0 + 3.4 * s + lift; ct.pz = 7.6 * s + back;
      ct.lx = pl.x * 0.35; ct.ly = 1.3 + (sl.on ? (pl.y - 0.6) * 0.5 : Math.min(pl.y, 1.8) * 0.25); ct.lz = -10;
      ct.fov = chaseFov + clamp((speed - 13) * 0.2, 0, 5);
      ct.lam = 7;
    }
  }
  function updateCamera(rdt) {
    camTarget();
    var k = camSnap ? 1 : 1 - Math.exp(-ct.lam * rdt);
    camSnap = false;
    cam.px += (ct.px - cam.px) * k; cam.py += (ct.py - cam.py) * k; cam.pz += (ct.pz - cam.pz) * k;
    cam.lx += (ct.lx - cam.lx) * k; cam.ly += (ct.ly - cam.ly) * k; cam.lz += (ct.lz - cam.lz) * k;
    cam.fov += (ct.fov + fovKick - cam.fov) * (1 - Math.exp(-9 * rdt));
    fovKick *= Math.exp(-6.5 * rdt);
    cam.shake = Math.max(0, cam.shake - rdt * 2.4);
    var sh = cam.shake * cam.shake, sx = 0, sy = 0;
    if (sh > 0.001) { sx = (Math.random() - 0.5) * sh * 0.7; sy = (Math.random() - 0.5) * sh * 0.5; }
    camera.position.set(cam.px + sx, cam.py + sy, cam.pz);
    camera.lookAt(cam.lx, cam.ly, cam.lz);
    var vx = S.scene === 'run' ? (pl.toX - pl.x) : 0;
    camera.rotateZ(camRoll + clamp(vx * 0.012, -0.05, 0.05) * (camRoll > 1.5 ? -1 : 1) + sx * 0.02);
    if (Math.abs(camera.fov - cam.fov) > 0.02) { camera.fov = cam.fov; camera.updateProjectionMatrix(); }
  }

  /* ---- speed lines: one draw call, a shader streams ~40 thin quads past the camera edges */
  function makeSpeedLines() {
    var N = 44, rng = U.rand(77), pos = new Float32Array(N * 4 * 3), info = new Float32Array(N * 4 * 4), cor = new Float32Array(N * 4 * 2), idx = new Uint16Array(N * 6);
    for (var i = 0; i < N; i++) {
      var th = rng() * Math.PI * 2, R = 4.2 + rng() * 5.5, ph = rng(), len = 1.6 + rng() * 2.6;
      for (var v = 0; v < 4; v++) {
        var o = i * 4 + v;
        info[o * 4] = th; info[o * 4 + 1] = R; info[o * 4 + 2] = ph; info[o * 4 + 3] = len;
        cor[o * 2] = (v & 1) ? 1 : -1; cor[o * 2 + 1] = (v >> 1) ? 1 : 0;
      }
      var b = i * 4, q = i * 6;
      idx[q] = b; idx[q + 1] = b + 1; idx[q + 2] = b + 2; idx[q + 3] = b + 2; idx[q + 4] = b + 1; idx[q + 5] = b + 3;
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
    g.setAttribute('aCorner', new THREE.BufferAttribute(cor, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    var m = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uSpeed: { value: 0 }, uAlpha: { value: 0 } },
      vertexShader: [
        'attribute vec4 aInfo; attribute vec2 aCorner; uniform float uTime; uniform float uSpeed; varying float vA; varying float vE;',
        'void main() {',
        '  float t = fract( aInfo.z - uTime * ( 0.22 + uSpeed * 0.012 ) );',
        '  float depth = 2.6 + t * 38.0;',
        '  float len = aInfo.w * ( 0.5 + uSpeed * 0.035 );',
        '  float d = depth + aCorner.y * len;',
        '  vec2 dir = vec2( cos( aInfo.x ), sin( aInfo.x ) );',
        '  vec2 perp = vec2( -dir.y, dir.x );',
        '  vec3 p = vec3( dir * aInfo.y + perp * aCorner.x * ( 0.012 * d + 0.015 ), -d );',
        '  gl_Position = projectionMatrix * vec4( p, 1.0 );',
        '  vA = smoothstep( 0.0, 0.08, t ) * ( 1.0 - smoothstep( 0.55, 1.0, t ) );',
        '  vE = aCorner.y;',
        '}'].join('\n'),
      fragmentShader: [
        'uniform float uAlpha; varying float vA; varying float vE;',
        'void main() { float a = vA * ( 1.0 - vE * 0.9 ) * uAlpha; gl_FragColor = vec4( vec3( 0.75, 0.86, 1.0 ) * 0.9, a ); }'].join('\n'),
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    });
    GD.mat.patch(m, { bend: false });
    var mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false; mesh.renderOrder = 999; mesh.visible = false;
    return mesh;
  }
  function updateSpeedLines(rdt) {
    if (!speedLines) return;
    var a = U.smoothstep(17, 30, speed) * 0.6 + (sl.on ? 0.25 : 0);
    if (S.scene === 'lobby' || S.scene === 'dance' || S.scene === 'over' || S.paused) a = 0;
    a = Math.min(a, 0.7);
    var vis = a > 0.02 && tierNow !== 'low';
    if (speedLines.visible !== vis) speedLines.visible = vis;
    if (!vis) return;
    var u = speedLines.material.uniforms;
    u.uTime.value = GD.uniforms.time.value; u.uSpeed.value = speed; u.uAlpha.value = a;
  }

  /* ================================================================ 6b. per-frame visuals */
  var blinkOn = false, headless = false, fxSaved = null, vbeat = -4;

  function makeGen(startD, tut) {
    return GEN.create({
      mode: mode, seed: seed, startD: startD, offset: offset, tutorial: !!tut, giftRate: perks.giftRate, sink: sink,
      seasonAt: seasonAt, eventAt: eventAt, nextZone: nextZone, coinsOnly: function (d) { return mode === 'quest' && d >= questFinaleD(); },
      sleighAt: mode === 'quest' ? [560, 1240].filter(function (x) { return x > startD; }) : null
    });
  }

  function resolveAnim() {
    if (!flo) return;
    var sc = S.scene;
    if (sc === 'lobby') { setAnim('idle'); return; }
    if (caught.on) return;                               // startCaught / updateCaught drive it
    if (sc === 'dance') { if (curAnim === 'run' || curAnim === 'slide' || curAnim === 'jump' || curAnim === 'fall' || curAnim === 'idle') setAnim('dance_idle'); return; }
    if (sl.on) { if (sl.phase >= 1) setAnim('sleigh'); return; }
    if (sc === 'over') return;
    if (animLock > 0 && (curAnim === 'stumble' || curAnim === 'cheer')) return;
    if (!pl.grounded) setAnim(pl.vy > 0 ? 'jump' : 'fall');
    else if (pl.slideT > 0) setAnim('slide');
    else setAnim('run');
  }

  function updatePlayerVisuals(dtv, rdt) {
    if (!flo) return;
    var vx = (pl.x - lastFloX) / Math.max(rdt, 1e-3);
    lastFloX = pl.x;
    leanZ = damp(leanZ, clamp(-vx * 0.028, -0.32, 0.32), 14, rdt);
    yawY = damp(yawY, -clamp(Math.atan2(vx, Math.max(speed, 5)), -0.45, 0.45), 16, rdt);
    landSq = damp(landSq, 0, 9, rdt); stretch = damp(stretch, 0, 7, rdt);
    var sy = 1 + 0.16 * stretch - 0.22 * landSq, sxz = 1 - 0.07 * stretch + 0.12 * landSq;
    if (!(sl.on && sl.phase === 0)) floRoot.position.set(pl.x, pl.y, 0);
    var seated = sl.on && sl.phase >= 1;
    floRoot.rotation.set(0, seated ? 0 : yawY, seated ? 0 : leanZ);
    if (S.scene === 'lobby') floRoot.scale.set(1, 1, 1); else floRoot.scale.set(sxz, sy, sxz);
    flo.update(dtv, speed);
    var bl = invulnT > 0 && !caught.on && !sl.on && S.scene === 'run';
    if (bl !== blinkOn) { blinkOn = bl; flo.setBlink(bl); }
  }

  function updatePetTrail(dtv, rdt) {
    var sc = S.scene, gy = sl.on ? 0 : pl.sup;
    if (petObj) {
      var want = pl.x > 1.4 ? -1 : (pl.x < -1.4 ? 1 : petSide);
      if (sis) want = sisSide >= 0 ? -1 : 1;                       // the sister takes the near side, the pet the far one
      petSide = damp(petSide, want >= 0 ? 1 : -1, 5, rdt);
      var o = petObj.object3d;
      o.visible = !sl.on;
      if (sc === 'lobby') o.position.set(sis ? -0.95 : 0.95, 0, -0.1);
      else if (sc === 'dance') o.position.set(pl.x + 1.1, 0, 0.4);
      else o.position.set(pl.x + petSide * 0.95, gy, -0.3);
      o.rotation.y = sc === 'lobby' ? -0.35 : (sc === 'dance' ? Math.PI * 0.8 : 0);
      var mood = sc === 'lobby' ? 'idle' : (sc === 'dance' ? 'dance' : (cheerT > 0 || (S.scene === 'over' && !caught.on) ? 'cheer' : (caught.on ? 'idle' : 'run')));
      if (petObj.__mood !== mood) { petObj.__mood = mood; try { petObj.setMood(mood); } catch (e) { /* ignore */ } }
      petObj.update(dtv, speed);
    }
    if (trailObj) {
      var active = sc === 'lobby' || ((sc === 'run' || sc === 'finale') && speed > 2 && !S.paused);
      V3a.set(pl.x, sl.on ? pl.y : pl.y + 0.1, 0);
      trailObj.update(dtv, V3a, sc === 'lobby' ? 4 : speed, active);
    }
  }

  function updateBlobs() {
    if (!blobFlo) return;
    var on = blobsOn && S.scene !== 'boot';
    var gy = sl.on ? 0 : pl.sup;
    blobFlo.visible = on;
    if (on) {
      var s = 1 - clamp((pl.y - gy) * 0.16, 0, 0.55);
      blobFlo.position.set(pl.x, gy + 0.03, 0); blobFlo.scale.set(s, s, s);
    }
    if (blobPet) {
      var pv = on && petObj && petObj.object3d.visible;
      blobPet.visible = !!pv;
      if (pv) { blobPet.position.set(petObj.object3d.position.x, gy + 0.03, petObj.object3d.position.z); blobPet.scale.set(0.55, 0.55, 0.55); }
    }
    if (blobSis) {
      var sv = on && sis;
      blobSis.visible = !!sv;
      if (sv) { var ss = 0.85 * (1 - clamp((sisY - gy) * 0.16, 0, 0.55)); blobSis.position.set(sisX, gy + 0.03, sisZ); blobSis.scale.set(ss, ss, ss); }
    }
    var cv = on && crew && crew.object3d.visible;
    for (var i = 0; i < 3; i++) {
      var b = blobCrew[i]; if (!b) continue;
      b.visible = !!cv;
      if (cv) { b.position.set(crew.object3d.position.x + (i - 1) * 1.2, 0.03, crew.object3d.position.z + (i === 1 ? 0.5 : -0.2)); b.scale.set(0.9, 0.9, 0.9); }
    }
  }

  function updateVisuals(gdt, rdt, bulk) {
    var sc = S.scene, t = GD.uniforms.time.value, r = chunkRange();
    streamChunks(bulk ? 99 : 1, r[0], r[1]);
    updateChunks(gdt, t);
    if (sc !== 'lobby') updateGates();
    syncActors(gdt); syncCoinMesh();
    resolveAnim();
    updatePlayerVisuals(gdt, rdt);
    updateSister(gdt, rdt);
    updatePetTrail(gdt, rdt);
    updateCrew(gdt, rdt);
    updateBlobs();
    if (sky) sky.update(gdt, camera, fromId, toId, blendT);
    if (weather) {
      if (blendT > 0 || wasBlend) weather.setSeason(fromId, toId, blendT);
      wasBlend = blendT > 0;
      weather.update(gdt, speed);
    }
    if (finaleObj) {
      var fv = mode === 'quest' && sc !== 'lobby' && td >= questFinaleD() - 110;
      if (finaleObj.object3d.visible !== fv) finaleObj.object3d.visible = fv;
      if (fv) { finaleObj.object3d.position.set(0, 0, td - questFinaleD()); if (finaleObj.update) finaleObj.update(gdt, t); }
    }
    if (fxs) fxs.update(gdt);
    updateEnvironment(gdt, rdt);
    updateSpeedLines(rdt);
    updateCamera(rdt);
  }
  var wasBlend = false;

  /* ================================================================ 7. frame loop */
  function computeSpeedTarget() {
    var sc = S.scene;
    if (caught.on || sc === 'dance' || dn.hold > 0) return 0;
    if (sc === 'over') return fin.on ? 14 : 0;
    if (sc === 'finale') return fin.phase >= 1 ? 14 : 15;
    var t = GEN.speedAt(mode, td - offset) * (slowT > 0 ? 0.62 : 1) * (sl.on ? 1.3 : 1);
    if (startT < 1.4) t *= 0.55 + 0.45 * U.smooth(startT / 1.4);
    return t;
  }

  var intensityT = 0;
  function advanceFrame(gdt, rdt) {
    var sc = S.scene;
    if (!runEnded) { updatePowers(gdt); startT += gdt; }
    speedTarget = computeSpeedTarget();
    acc += gdt;
    var n = 0;
    while (acc >= HZ && n < MAX_STEPS) { simStep(HZ); acc -= HZ; n++; }
    if (n >= MAX_STEPS) acc = 0;
    S.speed = speed; S.distance = td - offset; S.score = Math.floor(scoreF);
    S.quest.progress = mode === 'quest' ? clamp((td - offset) / 1950, 0, 1) : 0;
    if (!runEnded) {
      topUpGen(); releaseBehind();
      var R = pw.magnet > 0 ? 8.5 : 0;
      if (perks.passiveMagnet > R) R = perks.passiveMagnet;
      if (R > 0 && !caught.on) pullCoins(R);
      updateSeasonState(); updateEvents(gdt);
      if (S.scene === 'run' && !caught.on && !sl.on) {
        if (td >= danceDistanceFor(nextDanceJ)) startDance();
        else if (mode === 'quest' && td >= questFinaleD() && !fin.on) startFinale();
      }
    }
    if (S.scene === 'dance') updateDance(rdt);
    updateDanceReturn(rdt);
    if (fin.on) updateFinale(gdt, rdt);
    updateSleigh(gdt, rdt);
    updateCaught(rdt);
    if (!runEnded && S.scene === 'run') {
      intensityT -= rdt;
      if (intensityT <= 0) { intensityT = 0.6; if (!eff.id) snd('intensity', clamp((speed - 12) / 22, 0.15, 0.9)); }
    }
    if (headless) vbeat += rdt * DANCE_BPM / 60;
  }

  function update(rdt) {
    var sc = S.scene;
    if (sc === 'boot') return;
    var gdt = 0;
    if (!S.paused) {
      var ts = 1;
      if (hitStopT > 0) { hitStopT -= rdt; ts = 0; }
      else if (slowmoT > 0) { slowmoT -= rdt; ts = lerp(1, slowmoV, clamp(slowmoT / 0.18, 0, 1)); }
      gdt = rdt * ts * debugOn.timeScale;
      frameDtV = gdt;
      GD.uniforms.time.value += gdt;
      lobbyT += rdt;
      if (sc === 'lobby') { sighT -= rdt; if (sighT <= 0) { sighT = 9 + Math.random() * 6; sfx(character === 'delilah' ? 'giggle' : 'sigh', { vol: 0.6 }); } }
      if (sc !== 'lobby') advanceFrame(gdt, rdt);
    }
    updateVisuals(gdt, rdt, false);
  }

  function frame(ts) {
    rafId = requestAnimationFrame(frame);
    var rdt = lastTs ? Math.min((ts - lastTs) / 1000, 0.05) : 1 / 60;
    lastTs = ts;
    if (rdt <= 0) return;
    frameDtReal = rdt;
    update(rdt);
    P.render(rdt);
    governor(rdt);
    if (DEV_FPS) devFps(rdt);
  }
  var fpsAcc = 0, fpsN = 0, fpsShown = 0;
  function devFps(rdt) {
    fpsAcc += rdt; fpsN++;
    if (fpsAcc >= 0.5) {
      fpsShown = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0;
      var inf = renderer.info;
      DEV_FPS.textContent = fpsShown + ' fps  ' + tierNow + ' pr' + currentPR().toFixed(2) + '  calls ' + inf.render.calls + '  tris ' + inf.render.triangles + '  geo ' + inf.memory.geometries + '  tex ' + inf.memory.textures +
        '\n' + S.scene + ' ' + S.season + ' d' + Math.round(S.distance) + ' v' + speed.toFixed(1) + ' coins ' + S.coins + ' strikes ' + S.strikes;
    }
  }

  /* ================================================================ input */
  var IGNORE = 'button, a, input, select, textarea, label, .btn, .screen';
  function ignorable(t) { return !!(t && t.closest && t.closest(IGNORE)); }
  var ptr = { id: -1, ox: 0, oy: 0, ignore: false, swiped: false, sx: 0, sy: 0 };
  function sceneAcceptsInput() { return !S.paused && (S.scene === 'run' || S.scene === 'dance' || (S.scene === 'finale' && fin.phase === 0)); }
  function pressDir(d) {          // d: 'left'|'right'|'up'|'down'
    if (S.scene === 'dance') {
      if (d === 'left') dancePress(0); else if (d === 'up') dancePress(1); else if (d === 'right') dancePress(2);
      return;
    }
    if (d === 'left') doLane(-1); else if (d === 'right') doLane(1); else if (d === 'up') doJump(); else if (d === 'down') doSlide();
  }
  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    ptr.ignore = ignorable(e.target) || !sceneAcceptsInput();
    ptr.id = e.pointerId; ptr.ox = ptr.sx = e.clientX; ptr.oy = ptr.sy = e.clientY; ptr.swiped = false;
  }
  function onPointerMove(e) {
    if (e.pointerId !== ptr.id || ptr.ignore) return;
    if (!sceneAcceptsInput()) return;
    var dx = e.clientX - ptr.ox, dy = e.clientY - ptr.oy, ax = Math.abs(dx), ay = Math.abs(dy);
    if (ax < 28 && ay < 28) return;
    ptr.swiped = true; ptr.ox = e.clientX; ptr.oy = e.clientY;
    if (ax > ay) pressDir(dx < 0 ? 'left' : 'right'); else pressDir(dy < 0 ? 'up' : 'down');
  }
  function onPointerUp(e) {
    if (e.pointerId !== ptr.id) return;
    var tap = !ptr.swiped && !ptr.ignore && S.scene === 'dance' && !S.paused;
    ptr.id = -1;
    if (tap) { var third = clamp(Math.floor(e.clientX / Math.max(1, window.innerWidth) * 3), 0, 2); dancePress(third); }
  }
  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (ignorable(e.target)) return;
    var c = e.code, k = e.key, used = true;
    if (c === 'KeyM' || k === 'm' || k === 'M') { toggleMute(); return; }
    if (c === 'KeyP' || c === 'Escape' || k === 'Escape') { if (S.scene === 'run' || S.scene === 'dance' || S.scene === 'finale') { pause(); e.preventDefault(); } return; }
    if (!sceneAcceptsInput()) return;
    if (c === 'ArrowLeft' || c === 'KeyA') pressDir('left');
    else if (c === 'ArrowRight' || c === 'KeyD') pressDir('right');
    else if (c === 'ArrowUp' || c === 'KeyW' || c === 'Space') pressDir('up');
    else if (c === 'ArrowDown' || c === 'KeyS') pressDir('down');
    else if (c === 'KeyB' || c === 'ShiftLeft' || c === 'ShiftRight') boo();
    else used = false;
    if (used) e.preventDefault();
  }
  function toggleMute() {
    var s = GD.save.get('settings', null) || {};
    var on = !(settings.music || settings.sfx);
    var next = {};
    for (var k in settings) next[k] = s[k] !== undefined ? s[k] : settings[k];
    next.music = on; next.sfx = on;
    GD.save.set('settings', next);
    loadSettings(next);
    snd('setMusic', on); snd('setSfx', on);
    emit('settings:changed', next);
  }
  function autoPause() { if (!S.paused && (S.scene === 'run' || S.scene === 'dance' || S.scene === 'finale')) pause(); }

  /* ================================================================ public API */
  var pendingLobby = true;
  function pause() {
    if (S.paused || !(S.scene === 'run' || S.scene === 'dance' || S.scene === 'finale')) return;
    if (S.scene === 'dance') endDance();           // the beat clock is the music: a paused Dance-Off simply ends
    S.paused = true; snd('duck', true); emit('game:pause', null);
  }
  function resume() {
    if (!S.paused) return;
    S.paused = false; lastTs = 0; snd('duck', false); emit('game:resume', null);
  }
  function quit() {
    if (!inited) return;
    if (S.scene === 'run' || S.scene === 'dance' || S.scene === 'finale') {
      if (S.paused) { S.paused = false; snd('duck', false); }
      endRun('quit');
    }
    S.paused = false; snd('duck', false);
    enterLobby();
  }
  function restart() { return startRun(lastStartCfg); }
  function lobby(on) {
    if (!inited) { pendingLobby = on !== false; return; }
    if (on === false) return;
    if (S.scene === 'lobby') return;
    S.paused = false; snd('duck', false);
    enterLobby();
  }
  function preview(cfg) {
    var eq = GD.save.get('equipped', null) || {}, m = {};
    for (var k in eq) m[k] = eq[k];
    if (cfg) for (var j in cfg) if (cfg[j] !== undefined) m[j] = cfg[j];
    previewCfg = m;
    if (inited && (S.scene === 'lobby' || S.scene === 'boot')) applyEquipment(m);
  }
  function start(cfg) { if (!inited) return false; S.paused = false; previewCfg = null; return startRun(cfg); }

  /* ================================================================ debug API (+ the bot) */
  function setDistanceNow(m) {
    if (!(S.scene === 'run' || S.scene === 'finale' || S.scene === 'over') ) return;
    td = offset + m;
    var fx = fxSaved;
    resetWorldLists(); clearChunks();
    blockIdx = blockOf(td); seasonId = seasonAt(td);
    S.season = seasonId; S.seasonIndex = SEASONS.indexOf(seasonId);
    if (reached.indexOf(seasonId) < 0) reached.push(seasonId);
    nextDanceJ = mode === 'quest' ? (td + 30 > 4 * seasonLen ? 1e9 : 4) : 4 * Math.ceil((td + 30) / (4 * seasonLen));
    gen = makeGen(td, false);
    updateSeasonState();
    if (crew) { try { crew.setSeason(seasonId); } catch (e) { /* ignore */ } }
    var r = chunkRange(); streamChunks(99, r[0], r[1]);
    gen.fill(td + VIEW + 50);
    if (weather) weather.setSeason(fromId, toId, blendT);
    music(seasonId);
    if (fx) fxs = fx;
  }
  function giveNow(id, arg) {
    if (S.scene !== 'run') return false;
    if (id === 'boo') { S.boo = 1; S.booReady = true; return true; }
    if (id === 'gift') { startEffect(arg || PRESENT_IDS[Math.floor(rngPlay() * PRESENT_IDS.length)]); return true; }
    if (id.indexOf('effect:') === 0) { startEffect(id.slice(7)); return true; }
    onPickup({ kind: id, x: pl.x, y: 1 });
    return true;
  }
  function spawnNow(id, lane, o) {
    var kind = GEN.KIND_BY_ID[id];
    if (!kind) return false;
    o = o || {};
    var s = GEN.SIZE[kind], rec = {
      id: id, kind: kind, lane: lane | 0, d: td + (o.ahead || 32), w: s.w, h: s.h, dep: s.d, length: 0, ramp: false, x0: (lane | 0) * LANE_W, dir: o.dir || 0, bob: false, hint: null, season: seasonAt(td)
    };
    if (kind === 'train') { rec.length = o.length || 10; rec.ramp = o.ramp !== false; rec.dep = rec.length; }
    if (kind === 'roller') { rec.x0 = o.x0 !== undefined ? o.x0 : -GEN.ROLL_LIMIT; rec.dir = o.dir || 1; }
    addObstacle(rec);
    return rec;
  }

  /* ---- fast-forward (no rendering): runs the same logic as the live game, with sound and FX muted */
  function stepFor(sec, opts) {
    opts = opts || {};
    var dt = 1 / 60, n = Math.round(sec / dt), i, savedHL = headless;
    headless = true; fxSaved = fxs; fxs = null; vbeat = dn.on ? vbeat : -4;
    var savedTs = debugOn.timeScale; debugOn.timeScale = 1;
    var startStumbles = stats.stumbles;
    for (i = 0; i < n; i++) {
      if (S.scene === 'lobby' || S.scene === 'boot' || S.scene === 'over') break;
      if (S.paused) break;
      if (opts.untilEnd && runEnded) break;
      if (hitStopT > 0) hitStopT = 0;
      if (slowmoT > 0) slowmoT = 0;
      GD.uniforms.time.value += dt; frameDtV = dt; lobbyT += dt;
      advanceFrame(dt, dt);
      if (cam.shake > 0) cam.shake = Math.max(0, cam.shake - dt * 2.4);
    }
    debugOn.timeScale = savedTs;
    fxs = fxSaved; fxSaved = null; headless = savedHL;
    if (!headless && opts.sync !== false) { updateVisuals(0, 1 / 60, true); }
    return { steps: i, stumbles: stats.stumbles - startStumbles, td: td, scene: S.scene };
  }

  /* ---- the bot: reads the real obstacle list and dodges perfectly.
     Lane choice = dynamic programming over the upcoming rows (an obstacle front = a row): c[row][lane] is 100 for a wall
     (full / train, trains also block every row inside their span) and 2 for a jump or slide; the cheapest path decides the
     next lane. Jumps and slides are timed from the obstacle's real distance. */
  var bt = { dz: [1e9, 1e9, 1e9], kind: ['', '', ''], dep: [0, 0, 0], now: [0, 0, 0], inside: false, cool: 0, lastBoo: 0, rowD: [], rowC: [], nRows: 0, f: [[0, 0, 0]] };
  function botRow(d) {
    for (var i = bt.nRows - 1; i >= 0 && i >= bt.nRows - 3; i--) if (Math.abs(bt.rowD[i] - d) < 0.6) return i;
    var n = bt.nRows++;
    if (!bt.rowC[n]) bt.rowC[n] = [0, 0, 0];
    bt.rowD[n] = d; bt.rowC[n][0] = bt.rowC[n][1] = bt.rowC[n][2] = 0;
    return n;
  }
  function botScan() {
    var v = Math.max(speed, 6), H = Math.max(80, v * 3.2), li, k, r, dz, rear, i, c;
    for (li = 0; li < 3; li++) { bt.dz[li] = 1e9; bt.kind[li] = ''; bt.dep[li] = 0; }
    bt.inside = false; bt.nRows = 0; bt.now[0] = bt.now[1] = bt.now[2] = 0;
    for (k = 0; k < obs.length; k++) {
      r = obs[k]; dz = r.d - td;
      if (dz > H) break;
      if (r.dead || r.passed) continue;
      rear = -dz - r.dep;
      if (rear > 0.5) continue;
      var wall = (r.kind === 'full' || r.kind === 'train'), row = dz > 0.2 ? botRow(r.d) : -1;
      for (li = 0; li < 3; li++) {
        var lx = (li - 1) * LANE_W, hit0;
        if (r.kind === 'roller') hit0 = Math.abs(GEN.rollerX(r.x0, r.dir, gt + Math.max(dz, 0) / v) - lx) < r.w * 0.5 * SHR + HALF_W * SHR + 0.55;
        else hit0 = r.lane === li - 1;
        if (!hit0) continue;
        if (row >= 0) { c = wall ? 100 : 2; if (c > bt.rowC[row][li]) bt.rowC[row][li] = c; }
        else bt.now[li] = 1;
        if (dz < bt.dz[li]) { bt.dz[li] = dz; bt.kind[li] = r.kind; bt.dep[li] = r.dep; }
        if (li - 1 === pl.lane && dz < 0.9 && rear < 0.9) bt.inside = true;
      }
      if (r.kind === 'train') {                 // a train blocks its lane in every row inside its span
        for (i = 0; i < bt.nRows; i++) if (bt.rowD[i] > r.d + 0.3 && bt.rowD[i] < r.d + r.dep) bt.rowC[i][r.lane + 1] = 100;
      }
    }
  }
  function botCross(l, m, dFrom, dTo) {      // may we pass from lane l to lane m between two rows? (a train in the middle lane forbids the 2-lane hop)
    if (Math.abs(l - m) < 2) return true;
    for (var k = 0; k < obs.length; k++) {
      var r = obs[k];
      if (r.kind !== 'train' || r.dead || r.lane !== 0) continue;
      if (r.d <= dTo + 0.5 && r.d + r.dep >= dFrom - 0.5) return false;
    }
    return true;
  }
  function botTarget() {
    var n = bt.nRows, cur = pl.lane, l, m, r, best, c;
    if (!n) return cur;
    var f = bt.f;
    while (f.length < n) f.push([0, 0, 0]);
    for (l = 0; l < 3; l++) f[n - 1][l] = bt.rowC[n - 1][l];
    for (r = n - 2; r >= 0; r--) {
      for (l = 0; l < 3; l++) {
        best = 1e9;
        for (m = 0; m < 3; m++) {
          if (!botCross(l - 1, m - 1, bt.rowD[r], bt.rowD[r + 1])) continue;
          c = 0.35 * Math.abs(l - m) + f[r + 1][m];
          if (c < best) best = c;
        }
        f[r][l] = bt.rowC[r][l] + best;
      }
    }
    var tl = cur, tc = 1e9;
    for (l = -1; l <= 1; l++) {
      if (!botCross(cur, l, td, bt.rowD[0])) continue;
      c = 0.5 * Math.abs(l - cur) + f[0][l + 1];
      if (c < tc - 1e-6 || (Math.abs(c - tc) < 1e-6 && l === cur)) { tc = c; tl = l; }
    }
    return tl;
  }
  function botTick(h) {
    if (S.scene !== 'run' || sl.on || caught.on || runEnded) return;
    bt.cool -= h;
    if (debugOn.botBoo && S.booReady && gt - bt.lastBoo > 3) { bt.lastBoo = gt; boo(); }
    botScan();
    var v = Math.max(speed, 6), cur = pl.lane;
    if (bt.cool <= 0 && pl.laneT >= 0.55 && !bt.inside) {
      var tl = botTarget();
      if (tl !== cur) {
        var step = tl > cur ? 1 : -1, m = cur + step, ok = bt.now[m + 1] === 0, ri;
        for (ri = 0; ri < bt.nRows; ri++) {            // never slide sideways into something that is about to be under our feet
          if (bt.rowD[ri] - td > v * 0.3 + 1.3) break;
          if (bt.rowC[ri][m + 1] > 0) { ok = false; break; }
        }
        if (ok && setLane(m)) { bt.cool = 0.07; botScan(); }
      }
    }
    // actions for the nearest obstacle in the (possibly new) lane
    var ci = pl.lane + 1, kind = bt.kind[ci], dz = bt.dz[ci], apexT = (eff.id === 'moonjump' ? V_MOON / G_MOON : V_NORM / G_NORM);
    if (kind === 'low' || kind === 'zone' || kind === 'roller') {
      var dep = bt.dep[ci];
      if (dz <= v * apexT - dep * 0.5 + 0.1 && dz > -0.2 && pl.grounded && pl.slideT <= 0) doJump();
    } else if (kind === 'high') {
      if (dz <= 0.3 + v * 0.3 && dz > -0.4 && pl.slideT <= 0.15 && pl.grounded) doSlide();
    }
    // land early when the next thing in this lane wants us on the ground
    if (!pl.grounded && pl.vy < 0 && !bt.inside && !pl.fast && (kind === 'high' || kind === 'low' || kind === 'zone' || kind === 'roller') && dz < v * 1.0) doSlide();
  }
  function botDance(beat) {
    var nx = GD.Dance.pendingBeat();
    if (nx && beat >= nx.beat - 0.02) GD.Dance.press(nx.col, nx.beat);
  }

  var debug = {
    setDistance: function (m) { setDistanceNow(m); },
    give: giveNow,
    god: function (on) { debugOn.god = on !== false; },
    season: function (id) {
      var idx = SEASONS.indexOf(id); if (idx < 0 || S.scene !== 'run') return;
      var lap = Math.floor(blockOf(td) / 4), j = lap * 4 + idx;
      setDistanceNow(j * seasonLen + 3 - offset);
    },
    danceNow: function () {
      if (S.scene !== 'run') return;
      var d = danceDistanceFor(nextDanceJ);
      if (td < d) setDistanceNow(d - offset + 0.2);
      startDance();
    },
    finaleNow: function () {
      if (mode !== 'quest' || (S.scene !== 'run')) return;
      if (dn.on) return;
      setDistanceNow(questFinaleD() + 0.2 - offset);
      startFinale();
    },
    spawn: spawnNow,
    clear: function () { for (var i = 0; i < obs.length; i++) { obs[i].dead = true; obs[i].passed = true; } cHead = cTail = cNear = 0; fN = 0; pks.forEach(function (p) { p.alive = false; releasePk(p); }); },
    noGen: function (on) { debugOn.noGen = on !== false; },
    coin: function (x, y, ahead) { addCoin(x, y, td + ahead); },
    step: stepFor,
    bot: function (on, o) { debugOn.bot = on !== false; debugOn.botBoo = !!(o && o.boo); bt.cool = 0; },
    timeScale: function (x) { debugOn.timeScale = x > 0 ? x : 1; },
    pause: pause, resume: resume,
    setTier: function (t) { tierAuto = false; applyTier(t); },
    obstacles: function () { return obs; },
    pickups: function () { return pks; },
    player: function () { return pl; },
    stats: function () { return stats; },
    gen: function () { return gen ? gen.stats : null; },
    seed: function () { return seed; },
    info: function () {
      var i = renderer.info;
      return {
        tier: tierNow, pr: currentPR(), prLevel: prLevel, calls: i.render.calls, tris: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures,
        programs: i.programs ? i.programs.length : 0, td: td, speed: speed, scene: S.scene, chunks: chunks.length, obstacles: obs.length, coinsAlive: cTail - cHead, free: fN,
        character: character, sister: !!(sis && sisRoot.visible), shadows: renderer.shadowMap.enabled, post: P ? P.info() : null, fps: fpsShown, bot: debugOn.bot
      };
    },
    character: function (id) { Qs.char = id; var c = resolveCharacter(id); if (!sl.on) setCharacter(c); return c; },
    obCount: function () { return obs.length; },
    scene: function () { return scene; }, camera: function () { return camera; },
    sleighNow: function () { startSleigh(8 + perks.sleighBonus); },
    caughtNow: function () { startCaught(); },
    snapshot: function () {
      return { scene: S.scene, td: td, lane: pl.lane, x: pl.x, y: pl.y, grounded: pl.grounded, slide: pl.slideT, strikes: S.strikes, coins: S.coins, score: S.score, speed: speed,
        invuln: invulnT, shield: pw.shield, magnet: pw.magnet, x2: pw.x2, sleigh: sl.on, effect: eff.id, inputSign: inputSign, paused: S.paused, boo: S.boo, booReady: S.booReady };
    }
  };

  /* ================================================================ init / boot */
  function safe(name, fn) { try { return fn(); } catch (e) { console.error('[GD.game] ' + name + ' failed', e); return null; } }

  function init() {
    if (inited) return;
    readParams(); loadSettings();
    AC = GD.ArtChars; AW = GD.ArtWorld;
    if (GD.hasWebGL && !GD.hasWebGL()) return;
    if (!AC || !AW || !GD.post) {
      if (window.GD_bootFail) window.GD_bootFail('Something went missing while loading the game. Try reloading the page.<br><a href="../index.html">Back to Florence&rsquo;s Games</a>', 'missing: ' + (!AC ? 'ArtChars ' : '') + (!AW ? 'ArtWorld ' : '') + (!GD.post ? 'post' : ''));
      return;
    }
    canvas = document.getElementById('gl');
    if (!canvas) { console.error('[GD.game] #gl missing'); return; }
    try { createRenderer(); } catch (e) { if (window.GD_bootFail) window.GD_bootFail('This browser could not start 3D graphics.<br><a href="../index.html">Back to Florence&rsquo;s Games</a>', String(e && e.message || e)); return; }
    createScene();
    P = GD.post.create(renderer, scene, camera);
    sky = safe('createSky', function () { return AW.createSky(); }); if (sky) scene.add(sky.object3d);
    weather = safe('createWeather', function () { return AW.createWeather(); }); if (weather) scene.add(weather.object3d);
    fxs = safe('createFX', function () { return AC.createFX(); }); if (fxs) scene.add(fxs.object3d);
    floRoot = new THREE.Group(); scene.add(floRoot);
    sisRoot = new THREE.Group(); sisRoot.visible = false; scene.add(sisRoot);
    safe('setCharacter', function () { setCharacter(resolveCharacter()); });
    if (!flo) { if (window.GD_bootFail) window.GD_bootFail('Florence could not get dressed.<br><a href="../index.html">Back to Florence&rsquo;s Games</a>'); return; }
    crew = safe('makeCrew', function () { return AC.makeCrew('winter'); }); if (crew) { crew.object3d.visible = false; scene.add(crew.object3d); }
    sleighObj = safe('makeSleigh', function () { return AC.makeSleigh(); }); if (sleighObj) { sleighObj.object3d.visible = false; scene.add(sleighObj.object3d); }
    stageObj = safe('createDanceStage', function () { return AW.createDanceStage(); }); if (stageObj) { stageObj.object3d.visible = false; scene.add(stageObj.object3d); }
    finaleObj = safe('createFinale', function () { return AW.createFinale(); }); if (finaleObj) { finaleObj.object3d.visible = false; scene.add(finaleObj.object3d); }
    if (AC.coinGeometry && AC.coinMaterial) {
      coinMesh = new THREE.InstancedMesh(AC.coinGeometry, AC.coinMaterial, DRAW_CAP);
      coinMesh.frustumCulled = false; coinMesh.count = 0; coinMesh.castShadow = false; coinMesh.receiveShadow = false;
      coinMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(coinMesh);
    }
    var blobRoot = new THREE.Group(); scene.add(blobRoot);
    var mkBlob = function () { var b = safe('makeBlobShadow', function () { return AC.makeBlobShadow(); }); if (b) blobRoot.add(b); return b; };
    blobFlo = mkBlob(); blobPet = mkBlob(); blobSis = mkBlob(); blobCrew[0] = mkBlob(); blobCrew[1] = mkBlob(); blobCrew[2] = mkBlob();
    speedLines = safe('speedLines', makeSpeedLines); if (speedLines) scene.add(speedLines);
    if (Qs.fps) { DEV_FPS = document.createElement('div'); DEV_FPS.style.cssText = 'position:fixed;left:6px;top:4px;z-index:40;color:#fff;font:11px/1.3 monospace;white-space:pre;pointer-events:none;text-shadow:0 1px 2px #000'; document.body.appendChild(DEV_FPS); }
    applyTier(pickTier());
    doResize(true);

    window.addEventListener('resize', function () { doResize(false); });
    window.addEventListener('orientationchange', function () { setTimeout(function () { doResize(false); }, 120); });
    document.addEventListener('visibilitychange', function () { if (document.hidden) autoPause(); else lastTs = 0; });
    window.addEventListener('blur', autoPause);
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerup', onPointerUp, { passive: true });
    document.addEventListener('pointercancel', onPointerUp, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    var lastQ = qualityWanted();
    GD.bus.on('settings:changed', function (s) {
      loadSettings(s);
      var q = qualityWanted();
      if (q !== lastQ && P) { lastQ = q; applyTier(pickTier()); gov.settle = 1.5; prLevel = 0; doResize(true); }
    });
    GD.bus.on('equipped:changed', function () { if (S.scene === 'lobby') applyEquipment(previewCfg); });
    GD.bus.on('character:changed', function (d) {
      if (d && d.character) { var m = {}; if (previewCfg) for (var k in previewCfg) m[k] = previewCfg[k]; m.character = d.character; previewCfg = m; }
      if (S.scene === 'lobby') applyEquipment(previewCfg);
    });

    /* build every season's prefab library now, while the loading panel is still up, so the first run has no hitch */
    safe('prewarm', function () { if (AW.prewarm) AW.prewarm(); });

    inited = true;
    S.scene = 'boot';
    debugOn.timeScale = Qs.ts > 0 ? Qs.ts : 1;
    debugOn.god = Qs.god;
    enterLobby();
    started = true;
    if (Qs.autostart) {
      startRun({ mode: Qs.mode === 'endless' ? 'endless' : 'quest', season: Qs.season || 'winter', noTutorial: Qs.give || Qs.bot ? true : undefined });
      if (Qs.give) giveNow(Qs.give);
      if (Qs.bot) debug.bot(true);
      if (Qs.dance) debug.danceNow();
    }
    lastTs = 0;
    rafId = requestAnimationFrame(frame);
  }

  GD.game = {
    init: init, lobby: lobby, preview: preview, start: start, pause: pause, resume: resume, quit: quit, restart: restart, boo: boo,
    resize: function () { doResize(true); }, debug: debug, version: '1.0.0',
    isReady: function () { return inited; }
  };
  GD.debug = debug;

  function boot() {
    try { if (GD.ui && typeof GD.ui.init === 'function') GD.ui.init(); } catch (e) { console.error('[GD.ui] init failed', e); }
    try { GD.game.init(); } catch (e) { console.error('[GD.game] init failed', e); if (window.GD_bootFail) window.GD_bootFail('Something went wrong while starting the game. Try reloading the page.<br><a href="../index.html">Back to Florence&rsquo;s Games</a>', String(e && e.message || e)); return; }
    if (window.GD_hideBoot) window.GD_hideBoot();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
