/* Florence's Gloom Dash - core.js (J0)
 * Everything lives under window.GD. Classic script, no modules, r128-compatible APIs only.
 *
 * COLOUR PIPELINE (read this once, it matters for every job):
 *   - Every colour you hand to GD.geo / GD.mat / GD.util.color is SRGB-AUTHORED (hex number, css string or a
 *     THREE.Color holding the sRGB values you would pick in a paint program). It is converted to LINEAR for you.
 *   - Anything you give directly to three (scene.fog.color, light colours, material.color/emissive, shader
 *     uniforms, renderer clear colour) must be LINEAR: use GD.util.color(0xRRGGBB) (cached, do not mutate it).
 *     GD.util.colorRaw(hex) gives the un-converted value (UI, CSS, grade tables).
 *   - All GD materials do tone-mapping (ACES), grading and the sRGB encode THEMSELVES (see GD.mat.patch):
 *       low tier  -> the material shader outputs display-ready colour straight to the canvas (GD.uniforms.tone = 1)
 *       med/high  -> materials output raw linear HDR into the post-process target (tone = 0) and GD.post's final
 *                    pass does the identical maths (same GLSL string, GD.glsl.grade). renderer.toneMapping is ignored.
 *   - Fog is mixed in linear space BEFORE tone-mapping so sky horizon and distant scenery match on every tier.
 *   - CURVED WORLD: long flat things (ground ribbons, rivers, fences) must be tessellated along z (<= 4 m), because
 *     the bend is applied per vertex. GD.geo.ground() does that for you. InstancedMesh needs frustumCulled=false
 *     (r128 has no instanced bounds).
 */
(function () {
  'use strict';

  var THREE = window.THREE;
  if (!THREE) { console.error('[GD] three.js is missing - load vendor/three.min.js first'); return; }
  var GD = window.GD = window.GD || {};
  GD.version = '1.0.0';

  /* ------------------------------------------------------------------ constants */
  GD.CONST = {
    LANE_W: 2.4, CHUNK_LEN: 40, VIEW_DIST: 180,
    SEASONS: ['winter', 'spring', 'summer', 'autumn'],
    QUEST_SEASON_LEN: 450, ENDLESS_SEASON_LEN: 600, FINALE_LEN: 150
  };
  GD.SEASON_NAMES = { winter: 'Frostbite Village', spring: 'Bloom Bog', summer: 'Sunburn Beach', autumn: 'Pumpkin Hollow' };

  /* Shared uniforms. bend/time/wind are in the spec; the rest drive the shared tone-map/grade (owned by GD.post). */
  GD.uniforms = {
    bend: { value: 0.0016 },
    time: { value: 0 },
    wind: { value: 1 },
    tone: { value: 1 },            // 1 = materials tone-map + grade + encode themselves (low tier), 0 = raw linear (composer)
    exposure: { value: 1 },
    contrast: { value: 1 },
    saturation: { value: 1 },
    tint: { value: new THREE.Vector3(1, 1, 1) },
    shadows: { value: new THREE.Vector3(0, 0, 0) },
    highlights: { value: new THREE.Vector3(0, 0, 0) }
  };
  GD.setBend = function (v) { GD.uniforms.bend.value = v; };

  GD.fx = GD.fx || {};

  GD.state = {
    scene: 'boot', paused: false, mode: 'quest', season: 'winter', seasonIndex: 0, distance: 0, score: 0, coins: 0, speed: 0,
    boo: 0, booReady: false, strikes: 0, mult: 1,
    power: { magnet: 0, x2: 0, shield: 0, sleigh: 0, effect: null },
    quest: { total: 1950, progress: 0 }
  };

  /* ------------------------------------------------------------------ util */
  var U = GD.util = {};

  U.lerp = function (a, b, t) { return a + (b - a) * t; };
  U.clamp = function (v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); };
  U.smooth = function (t) { t = t < 0 ? 0 : (t > 1 ? 1 : t); return t * t * (3 - 2 * t); };
  U.smoothstep = function (a, b, x) { var t = (x - a) / (b - a); t = t < 0 ? 0 : (t > 1 ? 1 : t); return t * t * (3 - 2 * t); };
  U.easeInQuad = function (t) { return t * t; };
  U.easeOutQuad = function (t) { return t * (2 - t); };
  U.easeInOutQuad = function (t) { return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; };
  U.easeInCubic = function (t) { return t * t * t; };
  U.easeOutCubic = function (t) { var u = 1 - t; return 1 - u * u * u; };
  U.easeInOutCubic = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  U.easeOutBack = function (t) { var c1 = 1.70158, c3 = c1 + 1, u = t - 1; return 1 + c3 * u * u * u + c1 * u * u; };
  U.easeOutElastic = function (t) {
    if (t <= 0) return 0; if (t >= 1) return 1;
    return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI) / 3) + 1;
  };
  /* frame-rate independent exponential smoothing: x = damp(x, target, lambda, dt) */
  U.damp = function (a, b, lambda, dt) { return b + (a - b) * Math.exp(-lambda * dt); };

  /* mulberry32. seed may be a number or a string */
  U.rand = function (seed) {
    var a;
    if (typeof seed === 'string') { a = 2166136261; for (var i = 0; i < seed.length; i++) { a ^= seed.charCodeAt(i); a = Math.imul(a, 16777619); } }
    else a = (seed === undefined ? 1 : seed) | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  U.pick = function (rng, arr) { return arr[Math.floor(rng() * arr.length) % arr.length]; };
  U.range = function (rng, a, b) { return a + (b - a) * rng(); };
  U.int = function (rng, a, b) { return a + Math.floor(rng() * (b - a + 1)); };     // inclusive
  U.chance = function (rng, p) { return rng() < p; };
  U.shuffle = function (rng, arr) { for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)), t = arr[i]; arr[i] = arr[j]; arr[j] = t; } return arr; };

  /* ---- colours (sRGB-authored in, linear out) */
  function srgb2lin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  var _rawCache = Object.create(null), _linCache = Object.create(null);
  function colorKey(c) {
    var t = typeof c;
    if (t === 'number') return c;
    if (t === 'string') return 's' + c;
    if (c && c.isColor) return c.getHex();
    if (Array.isArray(c)) return 'a' + c.join(',');
    return String(c);
  }
  function parseRaw(c, out) {
    var t = typeof c;
    if (t === 'number') out.setHex(c);
    else if (t === 'string') out.set(c);
    else if (c && c.isColor) out.copy(c);
    else if (Array.isArray(c)) out.setRGB(c[0], c[1], c[2]);
    else out.setRGB(1, 0, 1);
    return out;
  }
  /* un-converted colour (sRGB values as authored). Shared instance - do not mutate. */
  U.colorRaw = function (c) {
    var k = colorKey(c), r = _rawCache[k];
    if (!r) r = _rawCache[k] = parseRaw(c, new THREE.Color());
    return r;
  };
  /* LINEAR working-space colour from an sRGB-authored value. Shared instance - copy it if you need to change it. */
  U.color = function (c) {
    var k = colorKey(c), r = _linCache[k];
    if (!r) {
      r = new THREE.Color(); parseRaw(c, r);
      r.r = srgb2lin(r.r); r.g = srgb2lin(r.g); r.b = srgb2lin(r.b);
      _linCache[k] = r;
    }
    return r;
  };
  U.hex = U.color;   // alias used in the spec text ("hex->THREE.Color cache")
  U.col = U.color;
  U.srgbToLinear = srgb2lin;

  /* ---- calendar */
  U.daysToChristmas = function (now) {
    now = now || new Date();
    var y = now.getFullYear();
    var today = Date.UTC(y, now.getMonth(), now.getDate());
    var xmas = Date.UTC(y, 11, 25);
    if (today > xmas) xmas = Date.UTC(y + 1, 11, 25);
    return Math.round((xmas - today) / 86400000);
  };

  /* ---- device / url / time */
  U.isTouch = function () {
    try {
      return ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0 ||
        (window.matchMedia && window.matchMedia('(pointer:coarse)').matches);
    } catch (e) { return false; }
  };
  U.isMobile = function () {
    try {
      var ua = navigator.userAgent || '';
      if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua)) return true;
      // iPadOS pretends to be a Mac
      if (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1) return true;
      return !!(window.matchMedia && window.matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 900);
    } catch (e) { return false; }
  };
  U.qs = function (name) {
    try { return new URLSearchParams(window.location.search).get(name); } catch (e) { return null; }
  };
  U.nowMs = function () { return (window.performance && performance.now) ? performance.now() : Date.now(); };

  /* get()/release(obj). reset(obj) runs on release. all[] holds every object ever made. */
  U.pool = function (factory, reset) {
    var free = [], all = [];
    return {
      free: free, all: all,
      get: function () {
        if (free.length) return free.pop();
        var o = factory(); all.push(o); return o;
      },
      release: function (o) { if (reset) reset(o); free.push(o); },
      get size() { return all.length; },
      get available() { return free.length; }
    };
  };

  /* cheap scene stats for viewers: { meshes, tris, calls } (calls ~ visible draw calls, ignores shadow passes) */
  U.stats = function (root) {
    var s = { meshes: 0, tris: 0, calls: 0 };
    root.traverse(function (o) {
      if (!(o.isMesh || o.isPoints || o.isLine) || o.visible === false) return;
      var p = o.parent, vis = true;
      while (p) { if (p.visible === false) { vis = false; break; } p = p.parent; }
      if (!vis || !o.geometry) return;
      var g = o.geometry, cnt = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
      var inst = o.isInstancedMesh ? o.count : 1;
      s.meshes++; s.calls++;
      if (o.isMesh) s.tris += (cnt / 3) * inst;
    });
    return s;
  };

  /* ------------------------------------------------------------------ bus */
  (function () {
    var listeners = Object.create(null);
    function on(name, fn) {
      if (typeof fn !== 'function') return function () {};
      listeners[name] = (listeners[name] || []).concat([fn]);        // copy-on-write: emit never copies
      return function () { off(name, fn); };
    }
    function off(name, fn) {
      var l = listeners[name];
      if (!l) return;
      if (fn === undefined) { delete listeners[name]; return; }
      var n = [];
      for (var i = 0; i < l.length; i++) if (l[i] !== fn && l[i].__orig !== fn) n.push(l[i]);
      if (n.length) listeners[name] = n; else delete listeners[name];
    }
    function once(name, fn) {
      var unsub, wrap = function (d) { unsub(); fn(d); };
      wrap.__orig = fn;
      unsub = on(name, wrap);
      return unsub;
    }
    function emit(name, data) {
      var l = listeners[name];
      if (!l) return;
      for (var i = 0; i < l.length; i++) {
        try { l[i](data); } catch (e) { console.error('[GD.bus] handler for "' + name + '" threw:', e); }
      }
    }
    GD.bus = { on: on, once: once, off: off, emit: emit };
  })();

  /* ------------------------------------------------------------------ save */
  (function () {
    var PREFIX = 'flo_gd_v1_';
    var mem = Object.create(null);          // JSON strings; used when localStorage is unavailable or full
    function ls() { try { return window.localStorage || null; } catch (e) { return null; } }
    function readRaw(key) {
      var s = ls();
      if (s) { try { var v = s.getItem(PREFIX + key); if (v !== null && v !== undefined) return v; } catch (e) { /* fall through */ } }
      return key in mem ? mem[key] : null;
    }
    function get(key, def) {
      var raw = readRaw(key);
      if (raw === null) return def;
      try { return JSON.parse(raw); } catch (e) { return def; }       // corrupt JSON -> default
    }
    function set(key, value) {
      var raw;
      try { raw = JSON.stringify(value); } catch (e) { return false; }
      if (raw === undefined) { remove(key); return true; }
      mem[key] = raw;
      var s = ls();
      if (s) { try { s.setItem(PREFIX + key, raw); } catch (e) { return false; } }
      return true;
    }
    function remove(key) {
      delete mem[key];
      var s = ls();
      if (s) { try { s.removeItem(PREFIX + key); } catch (e) { /* ignore */ } }
    }
    function update(key, fn, def) {
      var v = get(key, def), r = fn(v);
      if (r === undefined) r = v;
      set(key, r);
      return r;
    }
    function clear() {
      mem = Object.create(null);
      var s = ls();
      if (!s) return;
      try {
        var del = [];
        for (var i = 0; i < s.length; i++) { var k = s.key(i); if (k && k.indexOf(PREFIX) === 0) del.push(k); }
        for (var j = 0; j < del.length; j++) s.removeItem(del[j]);
      } catch (e) { /* ignore */ }
    }
    GD.save = { get: get, set: set, update: update, clear: clear, remove: remove, has: function (k) { return readRaw(k) !== null; }, PREFIX: PREFIX };
  })();

  /* ------------------------------------------------------------------ catalogue (spec section 12, verbatim) */
  GD.catalog = {
    outfits: {
      classic: { name: 'Gloomy Classic', price: 0 }, bobble: { name: 'Frosty Bobble', price: 300 }, santagloom: { name: 'Santa Gloom', price: 600, advent: 24 },
      elfgoth: { name: 'Goth Elf', price: 450 }, snowqueen: { name: 'Ice Queen', price: 900 }, witchhat: { name: 'Pumpkin Witch', price: 450 },
      bloomcrown: { name: 'Black Rose Crown', price: 450 }, sunbrella: { name: 'Sun-Hater', price: 450 }
    },
    pets: {
      none: { name: 'No pet', price: 0 },
      raven: { name: 'Crumpet the Raven', price: 500, perk: { coinBonus: 0.15 }, blurb: '+15% coins' },
      spider: { name: 'Sir Cobweb', price: 400, perk: { shieldEvery: 30 }, blurb: 'Catches your first bump every 30 s' },
      bat: { name: 'Batley', price: 400, perk: { magnetBonus: 0.5, passiveMagnet: 2.2 }, blurb: 'Longer magnets + a little pull' },
      bonedeer: { name: 'Dasher Bones', price: 600, perk: { sleighBonus: 4, booRate: 1.25 }, blurb: 'Longer sleigh, faster Boo meter' },
      cat: { name: 'Midnight the Cat', price: 500, perk: { giftRate: 1.6 }, blurb: 'More mystery presents' }
    },
    trails: {
      none: { name: 'No trail', price: 0 }, snow: { name: 'Snow Flurry', price: 200 }, stars: { name: 'Purple Stars', price: 250 }, petals: { name: 'Black Petals', price: 250 },
      embers: { name: 'Candle Sparks', price: 300 }, bats: { name: 'Bat Swarm', price: 300 }
    },
    advent: {
      1: { coins: 100 }, 2: { trail: 'snow' }, 3: { coins: 150 }, 4: { outfit: 'bobble' }, 5: { coins: 150 }, 6: { pet: 'spider' }, 7: { coins: 200 }, 8: { trail: 'stars' }, 9: { coins: 200 }, 10: { outfit: 'elfgoth' },
      11: { coins: 250 }, 12: { pet: 'bat' }, 13: { coins: 250 }, 14: { trail: 'embers' }, 15: { coins: 300 }, 16: { outfit: 'snowqueen' }, 17: { coins: 300 }, 18: { pet: 'raven' }, 19: { coins: 350 },
      20: { trail: 'bats' }, 21: { coins: 400 }, 22: { pet: 'cat' }, 23: { pet: 'bonedeer' }, 24: { outfit: 'santagloom' }, 25: { coins: 1000 }
    },
    effects: {
      bighead: { name: 'Big Head!' }, topsy: { name: 'Topsy-Turvy!' }, disco: { name: 'Disco Fever!' },
      giant: { name: 'Giant Florence!' }, ghost: { name: 'Ghost Mode!' }, moonjump: { name: 'Moon Jump!' }
    }
  };

  /* ------------------------------------------------------------------ geometry kit */
  var G = GD.geo = {};
  var _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _eu = new THREE.Euler(), _p = new THREE.Vector3(), _sc = new THREE.Vector3(1, 1, 1);

  function v3(a, out, dx, dy, dz) {
    if (a === undefined || a === null) return out.set(dx, dy, dz);
    if (typeof a === 'number') return out.set(a, a, a);
    if (a.isVector3) return out.copy(a);
    return out.set(a[0], a[1], a[2]);
  }
  /* bake position (Vector3|[x,y,z]), rotation (Euler radians [x,y,z]) and scale (number|[x,y,z]) into the vertices */
  function bake(g, pos, rot, scale) {
    if (pos === undefined && rot === undefined && scale === undefined) return g;
    v3(pos, _p, 0, 0, 0);
    if (rot) _eu.set(rot.isVector3 ? rot.x : rot[0], rot.isVector3 ? rot.y : rot[1], rot.isVector3 ? rot.z : rot[2]); else _eu.set(0, 0, 0);
    _q.setFromEuler(_eu);
    v3(scale, _sc, 1, 1, 1);
    _m4.compose(_p, _q, _sc);
    g.applyMatrix4(_m4);
    return g;
  }
  function paint(g, color) {
    var c = U.color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  }
  /* indexed three geometry -> flat-shaded, non-indexed, position/normal/color only */
  function finish(src, color, pos, rot, scale) {
    var g = src.index ? src.toNonIndexed() : src;
    if (g !== src) src.dispose();
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (g.attributes.uv2) g.deleteAttribute('uv2');
    g.computeVertexNormals();                       // non-indexed => per-face (flat) normals
    paint(g, color);
    bake(g, pos, rot, scale);
    return g;
  }
  /* flip triangle winding if the surface is inside-out (sum of n . (centroid - centre) < 0) */
  function fixWinding(g) {
    var p = g.attributes.position, a = p.array, n = p.count;
    g.computeBoundingBox();
    var c = g.boundingBox.getCenter(_p), score = 0, i, ux, uy, uz, vx, vy, vz, nx, ny, nz, cx, cy, cz;
    for (i = 0; i < n; i += 3) {
      var o = i * 3;
      ux = a[o + 3] - a[o]; uy = a[o + 4] - a[o + 1]; uz = a[o + 5] - a[o + 2];
      vx = a[o + 6] - a[o]; vy = a[o + 7] - a[o + 1]; vz = a[o + 8] - a[o + 2];
      nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
      cx = (a[o] + a[o + 3] + a[o + 6]) / 3 - c.x; cy = (a[o + 1] + a[o + 4] + a[o + 7]) / 3 - c.y; cz = (a[o + 2] + a[o + 5] + a[o + 8]) / 3 - c.z;
      score += nx * cx + ny * cy + nz * cz;
    }
    if (score < 0) {
      for (i = 0; i < n; i += 3) {
        var q = i * 3;
        for (var k = 0; k < 3; k++) { var t = a[q + 3 + k]; a[q + 3 + k] = a[q + 6 + k]; a[q + 6 + k] = t; }
      }
      p.needsUpdate = true;
    }
    return g;
  }
  function vec2s(points) {
    var out = [];
    for (var i = 0; i < points.length; i++) { var q = points[i]; out.push(q.isVector2 ? q : new THREE.Vector2(q[0], q[1])); }
    return out;
  }

  G.box = function (w, h, d, color, pos, rot, scale) { return finish(new THREE.BoxGeometry(w, h, d), color, pos, rot, scale); };
  G.cyl = function (rTop, rBot, h, seg, color, pos, rot, scale) { return finish(new THREE.CylinderGeometry(rTop, rBot, h, seg || 8, 1), color, pos, rot, scale); };
  G.cone = function (r, h, seg, color, pos, rot, scale) { return finish(new THREE.ConeGeometry(r, h, seg || 8, 1), color, pos, rot, scale); };
  G.sphere = function (r, wSeg, hSeg, color, pos, rot, scale) { return finish(new THREE.SphereGeometry(r, wSeg || 8, hSeg || 6), color, pos, rot, scale); };
  G.ico = function (r, detail, color, pos, rot, scale) { return finish(new THREE.IcosahedronGeometry(r, detail || 0), color, pos, rot, scale); };
  G.torus = function (r, tube, rSeg, tSeg, color, pos, rot, scale) { return finish(new THREE.TorusGeometry(r, tube, rSeg || 6, tSeg || 12), color, pos, rot, scale); };
  /* capsule along Y: total height = len + 2r */
  G.capsule = function (r, len, color, pos, rot, scale, seg) {
    var hs = 3, pts = [], half = len / 2, i, a;
    for (i = 0; i <= hs; i++) { a = -Math.PI / 2 + (i / hs) * (Math.PI / 2); pts.push(new THREE.Vector2(i === 0 ? 0 : Math.cos(a) * r, -half + Math.sin(a) * r)); }
    for (i = 0; i <= hs; i++) { a = (i / hs) * (Math.PI / 2); pts.push(new THREE.Vector2(i === hs ? 0 : Math.cos(a) * r, half + Math.sin(a) * r)); }
    var g = finish(new THREE.LatheGeometry(pts, seg || 10), color);
    fixWinding(g); g.computeVertexNormals();
    return bake(g, pos, rot, scale);
  };
  /* points = [[radius, y], ...] (or Vector2) in any order; revolved around Y */
  G.lathe = function (points, seg, color, pos, rot, scale) {
    var g = finish(new THREE.LatheGeometry(vec2s(points), seg || 10), color);
    fixWinding(g); g.computeVertexNormals();
    return bake(g, pos, rot, scale);
  };
  /* PlaneGeometry in the XY plane facing +Z (rotate it yourself: rot [-Math.PI/2,0,0] makes a floor) */
  G.plane = function (w, h, color, pos, rot, scale) { return finish(new THREE.PlaneGeometry(w, h), color, pos, rot, scale); };
  /* Tessellated floor: x in [-w/2, w/2], z from 0 to -len, y = 0, normal +Y. Use for ground ribbons (the bend is per vertex). */
  G.ground = function (w, len, color, segZ, segX, pos) {
    segZ = segZ || Math.max(1, Math.ceil(len / 3)); segX = segX || 1;
    var g = finish(new THREE.PlaneGeometry(w, len, segX, segZ), color, undefined, [-Math.PI / 2, 0, 0]);
    bake(g, [0, 0, -len / 2]);
    return pos ? bake(g, pos) : g;
  };

  G.merge = function (list) {
    var gs = [], n = 0, i, g;
    for (i = 0; i < list.length; i++) {
      g = list[i];
      if (!g) continue;
      if (g.index) g = g.toNonIndexed();
      if (!g.attributes.normal) g.computeVertexNormals();
      gs.push(g); n += g.attributes.position.count;
    }
    var P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3), o = 0;
    for (i = 0; i < gs.length; i++) {
      g = gs[i];
      var cnt = g.attributes.position.count;
      P.set(g.attributes.position.array, o * 3);
      N.set(g.attributes.normal.array, o * 3);
      if (g.attributes.color) C.set(g.attributes.color.array, o * 3);
      else C.fill(1, o * 3, (o + cnt) * 3);
      o += cnt;
    }
    var out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(P, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    out.setAttribute('color', new THREE.BufferAttribute(C, 3));
    return out;
  };

  function hash3(x, y, z, s) {
    var h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(s, 1274126177)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = Math.imul(h ^ (h >>> 16), 2246822519);
    h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }
  /* hand-made wobble: every vertex at the same position moves identically so the mesh stays welded.
     o = { x:1, y:1, z:1 } axis weights, ground:true keeps vertices at y<=0.001 on the floor. */
  G.jitter = function (g, amount, seed, o) {
    o = o || {}; seed = seed | 0;
    var ax = o.x !== undefined ? o.x : 1, ay = o.y !== undefined ? o.y : 1, az = o.z !== undefined ? o.z : 1;
    var p = g.attributes.position, a = p.array, n = p.count;
    for (var i = 0; i < n; i++) {
      var x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
      var qx = Math.round(x * 500), qy = Math.round(y * 500), qz = Math.round(z * 500);
      var dx = (hash3(qx, qy, qz, seed * 3 + 1) - 0.5) * 2 * amount * ax;
      var dy = (hash3(qx, qy, qz, seed * 3 + 2) - 0.5) * 2 * amount * ay;
      var dz = (hash3(qx, qy, qz, seed * 3 + 3) - 0.5) * 2 * amount * az;
      if (o.ground && y <= 0.001) dy = 0;
      a[i * 3] = x + dx; a[i * 3 + 1] = y + dy; a[i * 3 + 2] = z + dz;
    }
    p.needsUpdate = true;
    g.computeVertexNormals();
    g.boundingBox = null; g.boundingSphere = null;
    return g;
  };

  /* multiply the vertex colours by a colour */
  G.tint = function (g, color) {
    var c = U.color(color), a = g.attributes.color.array, n = g.attributes.color.count;
    for (var i = 0; i < n; i++) { a[i * 3] *= c.r; a[i * 3 + 1] *= c.g; a[i * 3 + 2] *= c.b; }
    g.attributes.color.needsUpdate = true;
    return g;
  };
  /* vertical colour gradient (multiplies the existing colours). y0/y1 default to the bounding box. */
  G.gradient = function (g, colorBottom, colorTop, y0, y1) {
    g.computeBoundingBox();
    if (y0 === undefined) y0 = g.boundingBox.min.y;
    if (y1 === undefined) y1 = g.boundingBox.max.y;
    var cb = U.color(colorBottom), ct = U.color(colorTop), span = Math.max(1e-5, y1 - y0);
    var pos = g.attributes.position.array, col = g.attributes.color.array, n = g.attributes.position.count;
    for (var i = 0; i < n; i++) {
      var t = (pos[i * 3 + 1] - y0) / span; t = t < 0 ? 0 : (t > 1 ? 1 : t);
      col[i * 3] *= cb.r + (ct.r - cb.r) * t; col[i * 3 + 1] *= cb.g + (ct.g - cb.g) * t; col[i * 3 + 2] *= cb.b + (ct.b - cb.b) * t;
    }
    g.attributes.color.needsUpdate = true;
    return g;
  };

  /* painterly baked ambient occlusion in the vertex colours.
     o = { strength:0..1 (0.6), y0, y1 (default: bounding box), ground:true (darken where the prop meets y0),
           groundHeight (m), crevice:0..1 (0.7: darkens concave corners, skipped above ~8000 triangles unless force),
           radius (crevice search radius), tint:[r,g,b] (shadow tint, default cool violet) } */
  G.ao = function (g, o) {
    o = o || {};
    var S = o.strength !== undefined ? o.strength : 0.6;
    var pos = g.attributes.position, nor = g.attributes.normal, col = g.attributes.color, n = pos.count, i, j;
    g.computeBoundingBox();
    var bb = g.boundingBox;
    var y0 = o.y0 !== undefined ? o.y0 : bb.min.y, y1 = o.y1 !== undefined ? o.y1 : bb.max.y;
    var span = Math.max(1e-4, y1 - y0);
    var ground = o.ground !== false;
    var gh = o.groundHeight || Math.min(span * 0.35, 1.2);
    var tint = o.tint || [0.55, 0.5, 0.78];
    var crev = o.crevice !== undefined ? o.crevice : 0.7;
    var P = pos.array, N = nor.array, C = col.array;
    var occ = null, F = n / 3;
    if (crev > 0 && F > 0 && (F <= 8000 || o.force)) {
      var sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z;
      var R = o.radius || Math.max(0.02, Math.max(sx, sy, sz) * 0.2), inv = 1 / R;
      var fc = new Float32Array(F * 3), fnv = new Float32Array(F * 3), fa = new Float32Array(F), grid = new Map();
      var gk = function (ix, iy, iz) { return ((ix + 1024) * 2048 + (iy + 1024)) * 2048 + (iz + 1024); };
      for (i = 0; i < F; i++) {
        var o9 = i * 9;
        var ux = P[o9 + 3] - P[o9], uy = P[o9 + 4] - P[o9 + 1], uz = P[o9 + 5] - P[o9 + 2];
        var vx = P[o9 + 6] - P[o9], vy = P[o9 + 7] - P[o9 + 1], vz = P[o9 + 8] - P[o9 + 2];
        var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        var len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        fnv[i * 3] = nx / len; fnv[i * 3 + 1] = ny / len; fnv[i * 3 + 2] = nz / len; fa[i] = len * 0.5;
        var cx = (P[o9] + P[o9 + 3] + P[o9 + 6]) / 3, cy = (P[o9 + 1] + P[o9 + 4] + P[o9 + 7]) / 3, cz = (P[o9 + 2] + P[o9 + 5] + P[o9 + 8]) / 3;
        fc[i * 3] = cx; fc[i * 3 + 1] = cy; fc[i * 3 + 2] = cz;
        var key = gk(Math.floor(cx * inv), Math.floor(cy * inv), Math.floor(cz * inv)), cell = grid.get(key);
        if (cell) cell.push(i); else grid.set(key, [i]);
      }
      occ = new Float32Array(n);
      var norm = 1 / (R * R * 0.5);
      for (i = 0; i < n; i++) {
        var px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2], mx = N[i * 3], my = N[i * 3 + 1], mz = N[i * 3 + 2], own = (i / 3) | 0, sum = 0;
        var ix = Math.floor(px * inv), iy = Math.floor(py * inv), iz = Math.floor(pz * inv);
        for (var a = -1; a <= 1; a++) for (var b = -1; b <= 1; b++) for (var c = -1; c <= 1; c++) {
          var cell2 = grid.get(gk(ix + a, iy + b, iz + c));
          if (!cell2) continue;
          for (j = 0; j < cell2.length; j++) {
            var f = cell2[j];
            if (f === own) continue;
            var dx = fc[f * 3] - px, dy = fc[f * 3 + 1] - py, dz = fc[f * 3 + 2] - pz, d2 = dx * dx + dy * dy + dz * dz;
            if (d2 >= R * R || d2 < 1e-10) continue;
            var d = Math.sqrt(d2), k1 = (mx * dx + my * dy + mz * dz) / d;
            if (k1 <= 0) continue;
            var k2 = -(fnv[f * 3] * dx + fnv[f * 3 + 1] * dy + fnv[f * 3 + 2] * dz) / d;
            if (k2 <= 0) continue;
            sum += k1 * k2 * (1 - d / R) * fa[f] * norm;
          }
        }
        occ[i] = sum > 1 ? 1 : sum;
      }
    }
    for (i = 0; i < n; i++) {
      var y = P[i * 3 + 1] - y0, t = y / span; t = t < 0 ? 0 : (t > 1 ? 1 : t);
      var gt = ground ? 1 - U.smoothstep(0, gh, y) : 0;
      var ny2 = N[i * 3 + 1], under = ny2 < 0 ? -ny2 : 0, top = ny2 > 0 ? ny2 : 0;
      var dark = 0.55 * gt + 0.3 * under + (occ ? 0.6 * crev * occ[i] : 0);
      var ao = 1 - S * dark + S * (0.1 * t + 0.05 * top);
      ao = ao < 0.1 ? 0.1 : (ao > 1.15 ? 1.15 : ao);
      var cool = ao < 1 ? 1 - ao : 0;                       // shadows lean violet instead of going grey
      C[i * 3] *= ao * (1 - cool * (1 - tint[0])); C[i * 3 + 1] *= ao * (1 - cool * (1 - tint[1])); C[i * 3 + 2] *= ao * (1 - cool * (1 - tint[2]));
    }
    col.needsUpdate = true;
    return g;
  };

  /* hand-painted facets: random brightness per triangle (amount 0..0.5, seed int) */
  G.facets = function (g, amount, seed) {
    amount = amount === undefined ? 0.08 : amount; seed = seed | 0;
    var P = g.attributes.position.array, C = g.attributes.color.array, F = g.attributes.position.count / 3;
    for (var f = 0; f < F; f++) {
      var o = f * 9, cx = (P[o] + P[o + 3] + P[o + 6]) / 3, cy = (P[o + 1] + P[o + 4] + P[o + 7]) / 3, cz = (P[o + 2] + P[o + 5] + P[o + 8]) / 3;
      var k = 1 + (hash3(Math.round(cx * 200), Math.round(cy * 200), Math.round(cz * 200), seed + 77) - 0.5) * 2 * amount;
      for (var v = 0; v < 3; v++) { var q = (f * 3 + v) * 3; C[q] *= k; C[q + 1] *= k; C[q + 2] *= k; }
    }
    g.attributes.color.needsUpdate = true;
    return g;
  };

  /* round off: average the normals of vertices that share a position (creaseDeg: keep edges sharper than this, default 180 = fully smooth) */
  G.smooth = function (g, creaseDeg) {
    var cosT = Math.cos((creaseDeg === undefined ? 180 : creaseDeg) * Math.PI / 180);
    var P = g.attributes.position.array, N = g.attributes.normal.array, n = g.attributes.position.count, groups = new Map(), i;
    for (i = 0; i < n; i++) {
      var k = Math.round(P[i * 3] * 1000) + ',' + Math.round(P[i * 3 + 1] * 1000) + ',' + Math.round(P[i * 3 + 2] * 1000), l = groups.get(k);
      if (l) l.push(i); else groups.set(k, [i]);
    }
    var out = new Float32Array(N.length);
    groups.forEach(function (l) {
      for (var a = 0; a < l.length; a++) {
        var ia = l[a], sx = 0, sy = 0, sz = 0;
        for (var b = 0; b < l.length; b++) {
          var ib = l[b];
          if (N[ia * 3] * N[ib * 3] + N[ia * 3 + 1] * N[ib * 3 + 1] + N[ia * 3 + 2] * N[ib * 3 + 2] >= cosT - 1e-6) { sx += N[ib * 3]; sy += N[ib * 3 + 1]; sz += N[ib * 3 + 2]; }
        }
        var len = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
        out[ia * 3] = sx / len; out[ia * 3 + 1] = sy / len; out[ia * 3 + 2] = sz / len;
      }
    });
    g.attributes.normal.array.set(out);
    g.attributes.normal.needsUpdate = true;
    return g;
  };

  /* bake a transform into an existing geometry (in place) */
  G.transform = function (g, pos, rot, scale) { return bake(g, pos, rot, scale); };
  /* original + its mirror image across x=0 (for symmetrical parts) */
  G.mirrorX = function (g) {
    var m = g.clone(); m.applyMatrix4(_m4.makeScale(-1, 1, 1));
    var P = m.attributes.position.array, N = m.attributes.normal.array, C = m.attributes.color.array, n = m.attributes.position.count;
    for (var i = 0; i < n; i += 3) {                       // reflection flips the winding: swap vertices 1 and 2
      for (var k = 0; k < 3; k++) {
        var a = (i + 1) * 3 + k, b = (i + 2) * 3 + k, t;
        t = P[a]; P[a] = P[b]; P[b] = t; t = N[a]; N[a] = N[b]; N[b] = t; t = C[a]; C[a] = C[b]; C[b] = t;
      }
    }
    return G.merge([g, m]);
  };
  G.tris = function (g) { return (g.index ? g.index.count : g.attributes.position.count) / 3; };

  /* Mesh with a default vertex-colour material. cast/receive shadows default to true. */
  G.mesh = function (geom, mat, o) {
    var m = new THREE.Mesh(geom, mat || GD.mat.vc());
    m.castShadow = !(o && o.cast === false);
    m.receiveShadow = !(o && o.receive === false);
    return m;
  };

  /* ------------------------------------------------------------------ shared GLSL (tone-map + grade) */
  /* c in -> display-ready colour out. Used by every GD material (low tier) AND by GD.post's final pass (med/high),
     so the tiers cannot drift apart. ACES copied from three r128 (toneMappingExposure / 0.6 convention). */
  var GLSL_GRADE = [
    'uniform float uGdTone;',
    'uniform float uGdExposure;',
    'uniform float uGdContrast;',
    'uniform float uGdSat;',
    'uniform vec3 uGdTint;',
    'uniform vec3 uGdShadows;',
    'uniform vec3 uGdHighlights;',
    'vec3 gdRRT( vec3 v ) {',
    '  vec3 a = v * ( v + 0.0245786 ) - 0.000090537;',
    '  vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;',
    '  return a / b;',
    '}',
    'vec3 gdACES( vec3 color, float exposure ) {',
    '  const mat3 inM = mat3( vec3( 0.59719, 0.07600, 0.02840 ), vec3( 0.35458, 0.90834, 0.13383 ), vec3( 0.04823, 0.01566, 0.83777 ) );',
    '  const mat3 outM = mat3( vec3( 1.60475, -0.10208, -0.00327 ), vec3( -0.53108, 1.10813, -0.07276 ), vec3( -0.07367, -0.00605, 1.07602 ) );',
    '  color *= exposure / 0.6;',
    '  color = inM * color;',
    '  color = gdRRT( color );',
    '  color = outM * color;',
    '  return clamp( color, 0.0, 1.0 );',
    '}',
    'vec3 gdSRGB( vec3 v ) {',
    '  return mix( pow( v, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), v * 12.92, vec3( lessThanEqual( v, vec3( 0.0031308 ) ) ) );',
    '}',
    'vec3 gdGrade( vec3 c ) {',
    '  float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );',
    '  c += uGdShadows * ( 1.0 - smoothstep( 0.0, 0.55, l ) ) + uGdHighlights * smoothstep( 0.35, 1.0, l );',
    '  c = ( c - 0.5 ) * uGdContrast + 0.5;',
    '  l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );',
    '  c = mix( vec3( l ), c, uGdSat );',
    '  return clamp( c * uGdTint, 0.0, 1.0 );',
    '}',
    'vec3 gdDisplay( vec3 lin ) {',
    '  return gdGrade( gdSRGB( gdACES( max( lin, vec3( 0.0 ) ), uGdExposure ) ) );',
    '}'
  ].join('\n');
  GD.glsl = { grade: GLSL_GRADE };

  /* ------------------------------------------------------------------ materials */
  var M = GD.mat = {};
  var _warned = {};
  function warnOnce(k, msg) { if (!_warned[k]) { _warned[k] = 1; console.warn('[GD.mat] ' + msg); } }
  function insertBeforeMain(src, text) {
    var i = src.search(/void\s+main\s*\(/);
    return i < 0 ? text + src : src.slice(0, i) + text + '\n' + src.slice(i);
  }

  /* patch(material, opts) - curved world + shared tone/grade, optional wind sway / rim / vertex-colour glow / flicker.
     opts: { bend:true (false for sky domes that follow the camera), grade:true, sway:0..1, rim:0..1, rimColor,
             vcGlow:0.. (emissive = vertex colour * n), flicker:0..1 (per-object candle flicker of the emissive) }
     Works on Lambert/Basic/Points and on ShaderMaterial (custom shaders write LINEAR colour to gl_FragColor and
     may keep or omit the tonemapping/encodings includes - they are replaced). Live-tweak via mat.userData.gd.*.value. */
  function patch(mat, o) {
    o = o || {};
    if (mat.userData && mat.userData.gdPatched) return mat;
    mat.userData = mat.userData || {};
    mat.userData.gdPatched = true;
    var cfg = {
      bend: o.bend !== false, grade: o.grade !== false,
      sway: (o.sway || 0) > 0, rim: !!mat.isMeshLambertMaterial && (o.rim || 0) > 0,
      glow: (o.vcGlow || 0) > 0 && !!mat.isMeshLambertMaterial, flicker: (o.flicker || 0) > 0 && !!mat.isMeshLambertMaterial
    };
    var own = mat.userData.gd = {
      sway: { value: o.sway || 0 }, rim: { value: o.rim || 0 }, rimCol: { value: new THREE.Color().copy(U.color(o.rimColor !== undefined ? o.rimColor : 0x9fb4ff)) },
      vcGlow: { value: o.vcGlow || 0 }, flicker: { value: o.flicker || 0 }
    };
    var key = 'gd1|' + (cfg.bend ? 'b' : '') + (cfg.grade ? 'g' : '') + (cfg.sway ? 's' : '') + (cfg.rim ? 'r' : '') + (cfg.glow ? 'v' : '') + (cfg.flicker ? 'f' : '');
    var prev = mat.onBeforeCompile;
    mat.onBeforeCompile = function (shader, renderer) {
      if (prev && prev !== THREE.Material.prototype.onBeforeCompile) prev.call(mat, shader, renderer);
      var u = shader.uniforms, X = GD.uniforms;
      u.uBend = X.bend; u.uGdTime = X.time; u.uGdWind = X.wind;
      u.uGdTone = X.tone; u.uGdExposure = X.exposure; u.uGdContrast = X.contrast; u.uGdSat = X.saturation;
      u.uGdTint = X.tint; u.uGdShadows = X.shadows; u.uGdHighlights = X.highlights;
      u.uGdSway = own.sway; u.uGdRim = own.rim; u.uGdRimCol = own.rimCol; u.uGdVcGlow = own.vcGlow; u.uGdFlicker = own.flicker;
      shader.vertexShader = patchVertex(shader.vertexShader, cfg);
      shader.fragmentShader = patchFragment(shader.fragmentShader, cfg);
    };
    mat.customProgramCacheKey = function () { return key; };
    mat.needsUpdate = true;
    return mat;
  }

  function patchVertex(vs, c) {
    var decl = '';
    if (c.bend) decl += 'uniform float uBend;\n';
    if (c.sway || c.flicker) decl += 'uniform float uGdTime;\n';
    if (c.sway) decl += 'uniform float uGdWind;\nuniform float uGdSway;\n';
    if (c.rim) decl += 'uniform float uGdRim;\nvarying float vGdRim;\n';
    if (c.flicker) decl += 'uniform float uGdFlicker;\nvarying float vGdFlick;\n';
    if (decl) vs = insertBeforeMain(vs, decl);

    if (c.sway || c.flicker) {
      var b = '\n\tvec4 gdWp = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\n\tgdWp = instanceMatrix * gdWp;\n#endif\n' +
        '\tfloat gdPh = dot( gdWp.xyz, vec3( 0.55, 0.2, 0.35 ) );\n';
      if (c.sway) {
        b += '\tfloat gdH = max( ( modelMatrix * gdWp ).y, 0.0 );\n' +
          '\tfloat gdAmp = uGdSway * uGdWind * ( 0.08 * gdH + 0.006 * gdH * gdH );\n' +
          '\ttransformed.x += gdAmp * ( sin( uGdTime * 1.9 + gdPh ) * 0.65 + sin( uGdTime * 3.1 + gdPh * 1.9 + 1.3 ) * 0.35 );\n' +
          '\ttransformed.z += gdAmp * 0.45 * sin( uGdTime * 1.4 + gdPh * 0.8 + 2.1 );\n';
      }
      if (c.flicker) {
        b += '\tvGdFlick = 1.0 + uGdFlicker * ( sin( uGdTime * 11.0 + gdPh * 1.7 ) * 0.35 + sin( uGdTime * 23.0 + gdPh * 2.3 ) * 0.2 + sin( uGdTime * 3.7 + gdPh ) * 0.25 - 0.1 );\n';
      }
      if (vs.indexOf('#include <begin_vertex>') >= 0) vs = vs.replace('#include <begin_vertex>', '#include <begin_vertex>' + b);
      else warnOnce('begin_vertex', 'patch(): sway/flicker needs #include <begin_vertex>; skipped on a custom shader');
    }

    if (c.bend || c.rim) {
      var bend = '\n\tmvPosition.y -= uBend * mvPosition.z * mvPosition.z;\n\tgl_Position = projectionMatrix * mvPosition;';
      var rim = c.rim ? '\n\tvGdRim = pow( 1.0 - clamp( dot( normalize( transformedNormal ), normalize( -mvPosition.xyz ) ), 0.0, 1.0 ), 2.5 ) * uGdRim;' : '';
      if (vs.indexOf('#include <project_vertex>') >= 0) {
        vs = vs.replace('#include <project_vertex>', '#include <project_vertex>' + (c.bend ? bend : '') + rim);
      } else if (c.bend) {
        var re1 = /gl_Position\s*=\s*projectionMatrix\s*\*\s*modelViewMatrix\s*\*\s*vec4\s*\(\s*position\s*,\s*1\.0\s*\)\s*;/;
        var re2 = /gl_Position\s*=\s*projectionMatrix\s*\*\s*mvPosition\s*;/;
        if (re1.test(vs)) vs = vs.replace(re1, 'vec4 gdMv = modelViewMatrix * vec4( position, 1.0 );\n\tgdMv.y -= uBend * gdMv.z * gdMv.z;\n\tgl_Position = projectionMatrix * gdMv;');
        else if (re2.test(vs)) vs = vs.replace(re2, 'mvPosition.y -= uBend * mvPosition.z * mvPosition.z;\n\tgl_Position = projectionMatrix * mvPosition;');
        else warnOnce('gl_Position', 'patch(): could not find gl_Position to bend; custom shader left unbent (use #include <project_vertex> or the standard gl_Position line)');
      }
    }
    return vs;
  }

  function patchFragment(fs, c) {
    var decl = '';
    if (c.grade) decl += GLSL_GRADE + '\n';
    if (c.rim) decl += 'uniform vec3 uGdRimCol;\nvarying float vGdRim;\n';
    if (c.glow) decl += 'uniform float uGdVcGlow;\n';
    if (c.flicker) decl += 'varying float vGdFlick;\n';
    if (decl) fs = insertBeforeMain(fs, decl);

    if (c.rim) fs = fs.replace('gl_FragColor = vec4( outgoingLight, diffuseColor.a );', 'outgoingLight += uGdRimCol * vGdRim;\n\tgl_FragColor = vec4( outgoingLight, diffuseColor.a );');
    if (c.glow || c.flicker) {
      var e = '';
      if (c.glow) e += '\n\ttotalEmissiveRadiance += diffuseColor.rgb * uGdVcGlow;';
      if (c.flicker) e += '\n\ttotalEmissiveRadiance *= vGdFlick;';
      if (fs.indexOf('#include <emissivemap_fragment>') >= 0) fs = fs.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>' + e);
    }
    if (c.grade) {
      var hasFog = fs.indexOf('#include <fog_fragment>') >= 0;
      if (hasFog) fs = fs.replace('#include <fog_fragment>', '');          // fog is mixed in linear space, before tone-mapping
      var block = (hasFog ? '#include <fog_fragment>\n\t' : '') + 'if ( uGdTone > 0.5 ) gl_FragColor.rgb = gdDisplay( gl_FragColor.rgb );';
      var hasTone = fs.indexOf('#include <tonemapping_fragment>') >= 0, hasEnc = fs.indexOf('#include <encodings_fragment>') >= 0;
      if (hasTone || hasEnc) {
        if (hasTone) { fs = fs.replace('#include <tonemapping_fragment>', block); fs = fs.replace('#include <encodings_fragment>', ''); }
        else fs = fs.replace('#include <encodings_fragment>', block);
      } else {
        var last = fs.lastIndexOf('}');
        fs = last < 0 ? fs : fs.slice(0, last) + '\n\t' + block + '\n' + fs.slice(last);
      }
    }
    return fs;
  }

  M.patch = patch;

  var _vcCache = Object.create(null);
  /* vertex-colour Lambert. opts: emissive (sRGB hex), emissiveIntensity, vcGlow, flicker, sway, rim, rimColor, side, opacity,
     fog (true), unique (skip the shared cache - needed if you will mutate the material). Cached by options. */
  M.vc = function (o) {
    o = o || {};
    var ck = o.unique ? null : JSON.stringify(o);
    if (ck && _vcCache[ck]) return _vcCache[ck];
    var m = new THREE.MeshLambertMaterial({ vertexColors: true });
    if (o.side !== undefined) m.side = o.side;
    if (o.emissive !== undefined) m.emissive.copy(U.color(o.emissive));
    if (o.emissiveIntensity !== undefined) m.emissiveIntensity = o.emissiveIntensity;
    if (o.opacity !== undefined && o.opacity < 1) { m.transparent = true; m.opacity = o.opacity; m.depthWrite = o.depthWrite === true; }
    if (o.fog === false) m.fog = false;
    patch(m, o);
    if (ck) _vcCache[ck] = m;
    return m;
  };

  /* unlit basic material, curved. opts: opacity, additive, intensity (>1 = HDR, will bloom), fog (false), side, vertexColors, depthWrite */
  M.glow = function (color, o) {
    o = o || {};
    var m = new THREE.MeshBasicMaterial({ color: 0xffffff });
    m.color.copy(U.color(color === undefined ? 0xffffff : color));
    if (o.intensity !== undefined && o.intensity !== 1) m.color.multiplyScalar(o.intensity);
    var op = o.opacity !== undefined ? o.opacity : 1;
    if (o.additive) { m.blending = THREE.AdditiveBlending; m.transparent = true; m.depthWrite = false; }
    else if (op < 1) { m.transparent = true; }
    m.opacity = op;
    if (o.depthWrite !== undefined) m.depthWrite = o.depthWrite;
    if (o.side !== undefined) m.side = o.side;
    if (o.vertexColors) m.vertexColors = true;
    m.fog = o.fog === true;
    return patch(m, { sway: o.sway });
  };

  /* lit translucent (Lambert, plain colour). */
  M.alpha = function (color, opacity, o) {
    o = o || {};
    var m = new THREE.MeshLambertMaterial({ transparent: true, opacity: opacity === undefined ? 0.5 : opacity, depthWrite: o.depthWrite === true });
    m.color.copy(U.color(color === undefined ? 0xffffff : color));
    if (o.side !== undefined) m.side = o.side;
    if (o.emissive !== undefined) m.emissive.copy(U.color(o.emissive));
    if (o.vertexColors) m.vertexColors = true;
    return patch(m, o);
  };

  /* canvas -> texture. canvasFactory() returns a canvas (or pass a canvas). o.linear for data textures. Colour textures are sRGB. */
  M.tex = function (canvasFactory, o) {
    o = o || {};
    var c = typeof canvasFactory === 'function' ? canvasFactory() : canvasFactory;
    var t = new THREE.CanvasTexture(c);
    t.encoding = o.linear ? THREE.LinearEncoding : THREE.sRGBEncoding;
    t.generateMipmaps = o.mipmaps !== false;
    t.minFilter = t.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.anisotropy = o.anisotropy || 4;
    t.needsUpdate = true;
    return t;
  };

  var _soft = null;
  /* shared soft round sprite texture (white, radial alpha falloff) */
  M.softTex = function () {
    if (_soft) return _soft;
    var cv = document.createElement('canvas'); cv.width = cv.height = 64;
    var x = cv.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.85)'); g.addColorStop(0.7, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    _soft = M.tex(cv, { linear: true, mipmaps: false });
    return _soft;
  };

  /* soft round particles. opts: size, color, opacity, additive (true), vertexColors, sizeAttenuation (true), intensity (HDR), fog */
  M.points = function (o) {
    o = o || {};
    var additive = o.additive !== false;
    var m = new THREE.PointsMaterial({
      size: o.size || 0.3, map: M.softTex(), transparent: true, depthWrite: false,
      sizeAttenuation: o.sizeAttenuation !== false, vertexColors: !!o.vertexColors, opacity: o.opacity !== undefined ? o.opacity : 1
    });
    m.color.copy(U.color(o.color !== undefined ? o.color : 0xffffff));
    if (o.intensity !== undefined && o.intensity !== 1) m.color.multiplyScalar(o.intensity);
    if (additive) m.blending = THREE.AdditiveBlending;
    m.fog = o.fog === undefined ? !additive : !!o.fog;
    return patch(m, {});
  };

  /* ------------------------------------------------------------------ boot helpers */
  GD.hasWebGL = function () {
    if (GD._webgl !== undefined) return GD._webgl;
    var ok = false;
    try {
      var c = document.createElement('canvas');
      var gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
      ok = !!gl;
      if (gl) { var ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); }
    } catch (e) { ok = false; }
    GD._webgl = ok;
    return ok;
  };

  window.GD_hideBoot = function () {
    if (GD.noWebGL) return;
    var b = document.getElementById('boot');
    if (!b) return;
    b.classList.add('hide');
    setTimeout(function () { b.style.display = 'none'; }, 700);
  };
  window.GD_bootFail = function (html, detail) {
    var b = document.getElementById('boot');
    if (!b) return;
    b.classList.remove('hide'); b.style.display = '';
    b.classList.add('failed');
    var f = document.getElementById('boot-fail');
    if (f) { f.innerHTML = html; f.hidden = false; }
    var d = document.getElementById('boot-detail');
    if (d && detail) { d.textContent = String(detail).slice(0, 300); d.hidden = false; }
  };
  GD.bootFail = window.GD_bootFail;

  function bootChecks() {
    if (!GD.hasWebGL()) {
      GD.noWebGL = true;
      window.GD_bootFail('Oh dear. This browser cannot do 3D, and Florence refuses to be flat.<br>Try Chrome, Edge, Firefox or Safari on a newer phone or computer.<br><a href="../index.html">Back to Florence&rsquo;s Games</a>');
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootChecks); else bootChecks();

  /* a script that throws while the boot panel is still up should say so, not hang on "loading" forever */
  window.addEventListener('error', function (e) {
    var b = document.getElementById('boot');
    if (!b || b.style.display === 'none' || b.classList.contains('hide') || b.classList.contains('failed')) return;
    if (GD._bootErrTimer) return;
    GD._bootErrTimer = setTimeout(function () {
      var bb = document.getElementById('boot');
      if (bb && !bb.classList.contains('hide') && bb.style.display !== 'none') {
        window.GD_bootFail('Something went wrong while loading the game. Try reloading the page.<br><a href="../index.html">Back to Florence&rsquo;s Games</a>',
          (e && (e.message || (e.error && e.error.message))) || 'script error');
      }
    }, 4000);
  });
})();
