/* Florence's Gloom Dash - art-chars.js (J1)  ->  GD.ArtChars
 * Florence (8 outfits, 13 poses), 5 pets, 5 trails, the Cheery Crew (4 seasons), pickups, skeleton sleigh, pooled FX, coin, blob shadow.
 *
 * HOW IT IS BUILT
 *  - Characters are SkinnedMeshes: every part of a character is merged into ONE geometry (vertex-coloured, AO baked, rim-lit) that is
 *    rigidly / softly bound to a small procedural skeleton (THREE.Bone). Poses are written by code (no keyframes): each frame the
 *    animation code writes a TARGET pose, the poser damps toward it (free cross-fades), then spring chains (plaits, hem, scarf, ears,
 *    antlers, bells) add lagged secondary motion on top. Geometry is cached per character kind, so creating many is cheap.
 *  - Glowing bits (lanterns, eyes, bells, icicles...) go in a second glow mesh (emissive over-bright vertex colours -> bloom).
 *  - Particles (FX + trails) are Points with a tiny custom shader (size/rotation/shape atlas), patched with GD.mat.patch.
 *  - Models face -Z. Units are metres. L = -x side, R = +x side (as seen from behind).
 */
(function () {
  'use strict';
  var THREE = window.THREE, GD = window.GD;
  if (!THREE || !GD || !GD.geo || !GD.mat) { console.error('[ArtChars] needs three.js and core.js first'); return; }
  var G = GD.geo, M = GD.mat, U = GD.util;
  var PI = Math.PI, TAU = PI * 2, sin = Math.sin, cos = Math.cos, abs = Math.abs, min = Math.min, max = Math.max, sqrt = Math.sqrt, exp = Math.exp, pow = Math.pow;
  var A = GD.ArtChars = { version: '1.0.0' };

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function sstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function sat(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

  /* ------------------------------------------------------------------ geometry helpers */
  /* three geometry -> painted, flat, non-indexed, transformed. smooth: true | crease degrees => rounded normals */
  function mk(src, color, pos, rot, scale, smooth) {
    var g = src.index ? src.toNonIndexed() : src;
    if (g !== src) src.dispose();
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (g.attributes.uv2) g.deleteAttribute('uv2');
    g.computeVertexNormals();
    var c = U.color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    if (smooth) G.smooth(g, smooth === true ? 180 : smooth);
    return G.transform(g, pos, rot, scale);
  }
  /* ellipsoid */
  function ell(rx, ry, rz, color, pos, rot, ws, hs, smooth) {
    return mk(new THREE.SphereGeometry(1, ws || 8, hs || 6), color, pos, rot, [rx, ry, rz], smooth === undefined ? true : smooth);
  }
  function bx(w, h, d, color, pos, rot) { return mk(new THREE.BoxGeometry(w, h, d), color, pos, rot); }
  function cy(rt, rb, h, seg, color, pos, rot, scale, smooth) { return mk(new THREE.CylinderGeometry(rt, rb, h, seg || 8, 1), color, pos, rot, scale, smooth); }
  function cyo(rt, rb, h, seg, color, pos, rot, scale, smooth) { return mk(new THREE.CylinderGeometry(rt, rb, h, seg || 8, 1, true), color, pos, rot, scale, smooth); }
  function cn(r, h, seg, color, pos, rot, scale, smooth) { return mk(new THREE.ConeGeometry(r, h, seg || 8, 1), color, pos, rot, scale, smooth); }
  function ico(r, d, color, pos, rot, scale, smooth) { return mk(new THREE.IcosahedronGeometry(r, d || 0), color, pos, rot, scale, smooth); }
  /* torus arc: radius r, tube t, arc angle (rad), starts on +x going counter-clockwise in XY */
  function arc(r, t, a, color, pos, rot, rs, ts, scale) { return mk(new THREE.TorusGeometry(r, t, rs || 4, ts || 8, a), color, pos, rot, scale, true); }
  /* lathe: pts [[r,y],...] */
  function lat(pts, seg, color, pos, rot, scale, smooth) {
    var v = []; for (var i = 0; i < pts.length; i++) v.push(new THREE.Vector2(pts[i][0], pts[i][1]));
    var g = G.lathe(v, seg || 10, color); return smooth ? G.smooth(G.transform(g, pos, rot, scale), smooth === true ? 180 : smooth) : G.transform(g, pos, rot, scale);
  }
  /* flat shape from [[x,y],...] outline (XY plane, facing +Z), double sided optional */
  function shp(pts, color, pos, rot, scale, single) {
    var s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
    s.closePath();
    var g = mk(new THREE.ShapeGeometry(s), color, pos, rot, scale);
    return single ? g : dbl(g, 0.004);
  }
  /* extruded shape (thickness d, centred on z=0) */
  function ext(pts, d, color, pos, rot, scale) {
    var s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
    s.closePath();
    var g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, steps: 1 });
    g.translate(0, 0, -d / 2);
    return mk(g, color, pos, rot, scale);
  }
  function setCol(g, color) {
    var c = U.color(color), a = g.attributes.color.array;
    for (var i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
    return g;
  }
  /* per-triangle colour from the centroid: fn(cx,cy,cz,faceIndex) -> hex | undefined (keep) */
  function facePaint(g, fn) {
    var P = g.attributes.position.array, C = g.attributes.color.array, F = P.length / 9;
    for (var f = 0; f < F; f++) {
      var o = f * 9, h = fn((P[o] + P[o + 3] + P[o + 6]) / 3, (P[o + 1] + P[o + 4] + P[o + 7]) / 3, (P[o + 2] + P[o + 5] + P[o + 8]) / 3, f);
      if (h === undefined || h === null) continue;
      var c = U.color(h);
      for (var v = 0; v < 3; v++) { C[o + v * 3] = c.r; C[o + v * 3 + 1] = c.g; C[o + v * 3 + 2] = c.b; }
    }
    return g;
  }
  /* per-vertex colour edit: fn(x,y,z,nx,ny,nz,rgb) mutates the LINEAR rgb array */
  var _rgb = [0, 0, 0];
  function vPaint(g, fn) {
    var P = g.attributes.position.array, N = g.attributes.normal.array, C = g.attributes.color.array, n = P.length / 3;
    for (var i = 0; i < n; i++) {
      _rgb[0] = C[i * 3]; _rgb[1] = C[i * 3 + 1]; _rgb[2] = C[i * 3 + 2];
      fn(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N[i * 3], N[i * 3 + 1], N[i * 3 + 2], _rgb);
      C[i * 3] = _rgb[0]; C[i * 3 + 1] = _rgb[1]; C[i * 3 + 2] = _rgb[2];
    }
    return g;
  }
  /* move vertices: fn(p[3], i) mutates p. Recomputes flat normals (call G.smooth after if you want round). */
  var _wp = [0, 0, 0];
  function warp(g, fn) {
    var P = g.attributes.position.array;
    for (var i = 0; i < P.length; i += 3) { _wp[0] = P[i]; _wp[1] = P[i + 1]; _wp[2] = P[i + 2]; fn(_wp, i / 3); P[i] = _wp[0]; P[i + 1] = _wp[1]; P[i + 2] = _wp[2]; }
    g.attributes.position.needsUpdate = true; g.computeVertexNormals(); g.boundingBox = null; g.boundingSphere = null;
    return g;
  }
  /* back-face copy (reversed winding, nudged back) so thin cloth is visible from both sides with the single-sided material */
  function dbl(g, eps) {
    eps = eps === undefined ? 0.006 : eps;
    var c = g.clone(), P = c.attributes.position.array, C = c.attributes.color.array, i, k, t;
    for (i = 0; i < P.length; i += 9) for (k = 0; k < 3; k++) {
      t = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = t;
      t = C[i + 3 + k]; C[i + 3 + k] = C[i + 6 + k]; C[i + 6 + k] = t;
    }
    c.computeVertexNormals();
    var N = c.attributes.normal.array;
    for (i = 0; i < P.length; i++) P[i] += N[i] * eps;
    return G.merge([g, c]);
  }
  function mg(list) { return G.merge(list); }
  /* multiply colours by v (can exceed 1: HDR / bloom) */
  function boost(g, v) { var a = g.attributes.color.array; for (var i = 0; i < a.length; i++) a[i] *= v; return g; }
  /* colour helpers: mix two sRGB hex numbers */
  function mix(h1, h2, t) {
    var r1 = (h1 >> 16) & 255, g1 = (h1 >> 8) & 255, b1 = h1 & 255, r2 = (h2 >> 16) & 255, g2 = (h2 >> 8) & 255, b2 = h2 & 255;
    return (Math.round(lerp(r1, r2, t)) << 16) | (Math.round(lerp(g1, g2, t)) << 8) | Math.round(lerp(b1, b2, t));
  }
  /* cheap baked light: lift the top, cool the underside, optional sky/ground tint (linear multiply) */
  function bakeLight(g, o) {
    o = o || {};
    var top = o.top !== undefined ? o.top : 0.18, bot = o.bottom !== undefined ? o.bottom : 0.22;
    var y0 = o.y0, y1 = o.y1;
    return vPaint(g, function (x, y, z, nx, ny, nz, c) {
      var k = 1 + top * max(ny, 0) - bot * max(-ny, 0);
      if (y0 !== undefined) k *= lerp(0.8, 1.06, sat((y - y0) / (y1 - y0)));
      c[0] *= k; c[1] *= k; c[2] *= k * (1 + 0.04 * max(-ny, 0));
    });
  }

  /* ------------------------------------------------------------------ rig machinery */
  function RigDef() { this.n = []; this.par = []; this.w = []; this.idx = {}; this.rest = null; }
  RigDef.prototype.bone = function (name, parent, x, y, z) {
    var i = this.n.length; this.idx[name] = i; this.n.push(name);
    this.par.push(parent === null ? -1 : this.idx[parent]); this.w.push([x, y, z]);
    return i;
  };
  RigDef.prototype.finish = function () {
    var r = this.rest = new Float32Array(this.n.length * 3);
    for (var i = 0; i < this.n.length; i++) {
      var p = this.par[i], pw = p < 0 ? [0, 0, 0] : this.w[p];
      r[i * 3] = this.w[i][0] - pw[0]; r[i * 3 + 1] = this.w[i][1] - pw[1]; r[i * 3 + 2] = this.w[i][2] - pw[2];
    }
    return this;
  };
  /* a collection of parts bound to bones; build() merges them into a skinned geometry (+ optional glow geometry) */
  function PartSet(def, forceGlow) { this.def = def; this.list = []; this.fg = !!forceGlow; }
  PartSet.prototype.rigid = function (g, bone, glow) { this.list.push({ g: g, a: this.def.idx[bone], b: -1, fn: null, glow: !!glow || this.fg }); return this; };
  /* weight of bone b = fn(x,y,z) (0..1) */
  PartSet.prototype.blend = function (g, a, b, fn, glow) { this.list.push({ g: g, a: this.def.idx[a], b: this.def.idx[b], fn: fn, glow: !!glow || this.fg }); return this; };
  /* bones[] chain, fn(x,y,z) -> position along the chain 0..bones.length-1 (fractional) */
  PartSet.prototype.chain = function (g, names, fn, glow) {
    var ids = []; for (var i = 0; i < names.length; i++) ids.push(this.def.idx[names[i]]);
    this.list.push({ g: g, ids: ids, fn: fn, glow: !!glow || this.fg }); return this;
  };
  PartSet.prototype.add = function (other) { for (var i = 0; i < other.list.length; i++) this.list.push(other.list[i]); return this; };
  PartSet.prototype._geo = function (glow, ao) {
    var gs = [], items = [], i;
    for (i = 0; i < this.list.length; i++) if (this.list[i].glow === glow) { gs.push(this.list[i].g); items.push(this.list[i]); }
    if (!gs.length) return null;
    var g = G.merge(gs), n = g.attributes.position.count;
    if (ao && !glow) G.ao(g, { strength: ao.strength, ground: ao.ground === true, crevice: ao.crevice !== undefined ? ao.crevice : 0.55, radius: ao.radius, force: true });
    var SI = new Float32Array(n * 4), SW = new Float32Array(n * 4), o = 0, P = g.attributes.position.array;
    for (i = 0; i < items.length; i++) {
      var it = items[i], cnt = it.g.attributes.position.count;
      for (var v = 0; v < cnt; v++, o++) {
        var x = P[o * 3], y = P[o * 3 + 1], z = P[o * 3 + 2];
        if (it.ids) {
          var s = clamp(it.fn(x, y, z), 0, it.ids.length - 1), i0 = Math.floor(s), i1 = min(i0 + 1, it.ids.length - 1), t = s - i0;
          SI[o * 4] = it.ids[i0]; SI[o * 4 + 1] = it.ids[i1]; SW[o * 4] = 1 - t; SW[o * 4 + 1] = t;
        } else if (it.b >= 0) {
          var tb = clamp(it.fn(x, y, z), 0, 1);
          SI[o * 4] = it.a; SI[o * 4 + 1] = it.b; SW[o * 4] = 1 - tb; SW[o * 4 + 1] = tb;
        } else { SI[o * 4] = it.a; SW[o * 4] = 1; }
      }
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4));
    g.computeBoundingSphere();
    return g;
  };
  PartSet.prototype.build = function (ao) { return { main: this._geo(false, ao), glow: this._geo(true, null) }; };

  /* instance of a skeleton: group + bones + skeleton. Bones are in the bind pose when this returns. */
  function makeRig(def) {
    var group = new THREE.Group(), bones = [], i;
    for (i = 0; i < def.n.length; i++) {
      var b = new THREE.Bone(); b.name = def.n[i]; bones.push(b);
      b.position.set(def.rest[i * 3], def.rest[i * 3 + 1], def.rest[i * 3 + 2]);
      if (def.par[i] < 0) group.add(b); else bones[def.par[i]].add(b);
    }
    group.updateMatrixWorld(true);
    return { group: group, bones: bones, skeleton: new THREE.Skeleton(bones), meshes: [] };
  }
  function skinMesh(rig, geom, mat, cast) {
    var m = new THREE.SkinnedMesh(geom, mat);
    m.frustumCulled = false; m.castShadow = cast !== false; m.receiveShadow = false;
    rig.group.add(m);
    m.bind(rig.skeleton);
    rig.meshes.push(m);
    return m;
  }
  /* the render loop only re-skins when info.render.frame advances; force it */
  function touchRig(rig) { rig.skeleton.frame = -1; }

  /* ------------------------------------------------------------------ materials (skinned: r128 needs material.skinning = true) */
  var _mc = {};
  function skinMat(key, o) {
    if (_mc[key]) return _mc[key];
    o = o || {}; o.unique = true;
    var m = M.vc(o); m.skinning = true; _mc[key] = m; return m;
  }
  function bodyMat(ghost) {
    return ghost ? skinMat('bodyGhost', { rim: 0.9, rimColor: 0x9fe8ff, opacity: 0.42, emissive: 0x2a5a78, emissiveIntensity: 0.35 })
      : skinMat('body', { rim: 1.5, rimColor: 0xe0d2ff, vcGlow: 0.48, emissive: 0x000000 });
  }
  function glowMat() { return skinMat('glow', { vcGlow: 1, emissive: 0x000000, rim: 0.2, rimColor: 0xffffff }); }

  /* ------------------------------------------------------------------ poser: target pose -> damped current pose -> bones */
  function Poser(n) {
    this.n = n; this.T = new Float32Array(n * 9); this.C = new Float32Array(n * 9); this.E = new Float32Array(n * 3);
    this.X = new Float32Array(n * 3);   // extra position offsets (applied directly)
    this.first = true;
    this.begin();
  }
  Poser.prototype.begin = function () {
    var T = this.T, i, o;
    for (i = 0; i < this.n; i++) { o = i * 9; T[o] = T[o + 1] = T[o + 2] = 0; T[o + 3] = T[o + 4] = T[o + 5] = 0; T[o + 6] = T[o + 7] = T[o + 8] = 1; }
    this.E.fill(0); this.X.fill(0);
  };
  Poser.prototype.r = function (b, x, y, z) { var o = b * 9, T = this.T; T[o] = x; T[o + 1] = y; T[o + 2] = z; };
  Poser.prototype.ra = function (b, x, y, z) { var o = b * 9, T = this.T; T[o] += x; T[o + 1] += y; T[o + 2] += z; };
  Poser.prototype.p = function (b, x, y, z) { var o = b * 9 + 3, T = this.T; T[o] = x; T[o + 1] = y; T[o + 2] = z; };
  Poser.prototype.s = function (b, x, y, z) { var o = b * 9 + 6, T = this.T; T[o] = x; T[o + 1] = y; T[o + 2] = z; };
  Poser.prototype.e = function (b, x, y, z) { var o = b * 3, E = this.E; E[o] += x; E[o + 1] += y; E[o + 2] += z; };   // secondary rotation (not damped)
  Poser.prototype.apply = function (dt, lam, bones, rest) {
    var k = this.first ? 1 : 1 - exp(-lam * dt), T = this.T, C = this.C, E = this.E, i, o, b;
    this.first = false;
    for (i = 0; i < this.n; i++) {
      o = i * 9;
      C[o] += (T[o] - C[o]) * k; C[o + 1] += (T[o + 1] - C[o + 1]) * k; C[o + 2] += (T[o + 2] - C[o + 2]) * k;
      C[o + 3] += (T[o + 3] - C[o + 3]) * k; C[o + 4] += (T[o + 4] - C[o + 4]) * k; C[o + 5] += (T[o + 5] - C[o + 5]) * k;
      C[o + 6] += (T[o + 6] - C[o + 6]) * k; C[o + 7] += (T[o + 7] - C[o + 7]) * k; C[o + 8] += (T[o + 8] - C[o + 8]) * k;
      b = bones[i];
      b.rotation.set(C[o] + E[i * 3], C[o + 1] + E[i * 3 + 1], C[o + 2] + E[i * 3 + 2]);
      b.position.set(rest[i * 3] + C[o + 3], rest[i * 3 + 1] + C[o + 4], rest[i * 3 + 2] + C[o + 5]);
      b.scale.set(C[o + 6], C[o + 7], C[o + 8]);
    }
  };

  /* spring chain (plaits, tails, ears...). x/z angles per joint, driven by excitation + a base tilt on joint 0 */
  function Chain(n, k, c, kd) {
    this.n = n; this.k = k; this.c = c; this.kd = kd === undefined ? 0.75 : kd;
    this.ax = new Float32Array(n); this.az = new Float32Array(n); this.vx = new Float32Array(n); this.vz = new Float32Array(n);
  }
  Chain.prototype.reset = function () { this.ax.fill(0); this.az.fill(0); this.vx.fill(0); this.vz.fill(0); };
  /* exX/exZ: angular acceleration kicks (rad/s^2); tx/tz: where joint 0 wants to sit; sx/sz: where the rest of the chain wants to sit per joint (curl) */
  Chain.prototype.step = function (dt, exX, exZ, tx, tz, sx, sz) {
    var n = this.n, steps = dt > 0.012 ? Math.ceil(dt / 0.012) : 1, h = dt / steps, k = this.k, c = this.c, i, s, a;
    for (s = 0; s < steps; s++) {
      for (i = 0; i < n; i++) {
        var kk = k * (1 - i * 0.12), gx = i === 0 ? tx : sx, gz = i === 0 ? tz : sz, w = 1 + i * this.kd;
        a = -kk * (this.ax[i] - gx) - c * this.vx[i] + exX * w; this.vx[i] += a * h; this.ax[i] += this.vx[i] * h;
        a = -kk * (this.az[i] - gz) - c * this.vz[i] + exZ * w; this.vz[i] += a * h; this.az[i] += this.vz[i] * h;
        this.ax[i] = clamp(this.ax[i], -1.5, 1.5); this.az[i] = clamp(this.az[i], -1.5, 1.5);
      }
    }
  };
  Chain.prototype.write = function (P, bones, scale) {
    scale = scale === undefined ? 1 : scale;
    for (var i = 0; i < this.n; i++) P.e(bones[i], this.ax[i] * scale, 0, this.az[i] * scale);
  };

  /* little deterministic shared noise */
  function wob(t, f, ph) { return sin(t * f + ph) * 0.6 + sin(t * f * 2.17 + ph * 1.7) * 0.4; }

  /* ================================================================== FLORENCE */
  var C_SKIN = 0xd6dae6, C_HAIR = 0x3a3258, C_BLOUSE = 0x4a4062, C_DRESS = 0x282339, C_BOOT = 0x15111d, C_SILVER = 0xcdd2e4, C_TIE = 0xb5224d, C_WHITE = 0xf4f0eb, C_GOLD = 0xf2c14e;
  var FD = null, FB = null, FGEO = {}, FBODY = null;

  function florenceDef() {
    if (FD) return FD;
    var d = new RigDef();
    d.bone('root', null, 0, 0, 0); d.bone('hips', 'root', 0, 0.5, 0); d.bone('spine', 'hips', 0, 0.64, 0); d.bone('head', 'spine', 0, 1.0, 0);
    d.bone('eyeL', 'head', -0.115, 1.13, -0.318); d.bone('eyeR', 'head', 0.115, 1.13, -0.318);
    d.bone('browL', 'head', -0.115, 1.205, -0.32); d.bone('browR', 'head', 0.115, 1.205, -0.32);
    d.bone('mouth', 'head', 0, 0.995, -0.29); d.bone('smile', 'head', 0, 1.0, -0.29);
    d.bone('pL0', 'head', -0.30, 1.06, 0.10); d.bone('pL1', 'pL0', -0.31, 0.88, 0.12); d.bone('pL2', 'pL1', -0.31, 0.70, 0.12);
    d.bone('pR0', 'head', 0.30, 1.06, 0.10); d.bone('pR1', 'pR0', 0.31, 0.88, 0.12); d.bone('pR2', 'pR1', 0.31, 0.70, 0.12);
    d.bone('uArmL', 'spine', -0.255, 0.96, 0); d.bone('fArmL', 'uArmL', -0.262, 0.78, 0);
    d.bone('uArmR', 'spine', 0.255, 0.96, 0); d.bone('fArmR', 'uArmR', 0.262, 0.78, 0);
    d.bone('thighL', 'hips', -0.12, 0.5, 0); d.bone('shinL', 'thighL', -0.12, 0.27, 0); d.bone('footL', 'shinL', -0.12, 0.085, -0.03);
    d.bone('thighR', 'hips', 0.12, 0.5, 0); d.bone('shinR', 'thighR', 0.12, 0.27, 0); d.bone('footR', 'shinR', 0.12, 0.085, -0.03);
    d.bone('skirt', 'hips', 0, 0.62, 0);
    d.bone('cp0', 'spine', 0, 0.99, 0.14); d.bone('cp1', 'cp0', 0, 0.78, 0.17); d.bone('cp2', 'cp1', 0, 0.55, 0.19);
    d.bone('sc0', 'spine', 0.13, 0.96, 0.08); d.bone('sc1', 'sc0', 0.15, 0.78, 0.1); d.bone('sc2', 'sc1', 0.16, 0.6, 0.12);
    d.bone('ht0', 'head', 0, 1.38, 0); d.bone('ht1', 'ht0', 0, 1.56, 0); d.bone('ht2', 'ht1', 0, 1.74, 0);
    d.bone('dbL0', 'head', -0.37, 1.5, 0.06); d.bone('dbL1', 'dbL0', -0.41, 1.34, 0.08); d.bone('dbR0', 'head', 0.37, 1.5, 0.06); d.bone('dbR1', 'dbR0', 0.41, 1.34, 0.08);
    d.finish();
    FD = d; FB = d.idx;
    return d;
  }

  /* ---- the base body: head, face, hair, plaits, arms, boots, back umbrella */
  function florenceBody() {
    if (FBODY) return FBODY;
    var d = florenceDef(), ps = new PartSet(d), i, s, y;
    // head + face
    var head = ell(0.365, 0.335, 0.335, C_SKIN, [0, 1.17, 0], null, 16, 11);
    vPaint(head, function (x, yy, z, nx, ny, nz, c) { var k = 1 + 0.1 * max(ny, 0) - 0.12 * max(-ny, 0); c[0] *= k; c[1] *= k; c[2] *= k * 1.02; });
    ps.rigid(head, 'head');
    ps.rigid(cy(0.07, 0.078, 0.12, 8, C_SKIN, [0, 1.0, 0.0]), 'head');
    ps.rigid(ell(0.022, 0.02, 0.02, 0xc4c9da, [0, 1.085, -0.333], null, 6, 5), 'head');                 // nose
    for (s = -1; s <= 1; s += 2) {
      var en = s < 0 ? 'eyeL' : 'eyeR', ex = s * 0.115;
      ps.rigid(mg([ell(0.033, 0.047, 0.02, 0x0c0a12, [ex, 1.13, -0.318], null, 8, 6),
        ell(0.0085, 0.0085, 0.006, 0xb9bfdc, [ex - s * 0.008, 1.145, -0.334], null, 4, 3, false)]), en);
      ps.rigid(ell(0.045, 0.02, 0.01, 0x9ea4c0, [ex, 1.078, -0.306], [0.2, 0, 0], 8, 4), 'head');       // tired shadows under the eyes
      ps.rigid(bx(0.078, 0.014, 0.012, 0x1c1626, [ex, 1.205, -0.322], [0, 0, -s * 0.07]), s < 0 ? 'browL' : 'browR');
    }
    ps.rigid(bx(0.09, 0.013, 0.01, 0x3d2a45, [0, 0.995, -0.289]), 'mouth');
    // forced smile (hidden until caught): dark outline arc + white teeth arc
    var sm = mg([arc(0.075, 0.016, 2.1, 0x3d2a45, [0, 1.045, -0.285], [0, 0, -PI / 2 - 1.05], 4, 10),
      arc(0.07, 0.013, 1.9, 0xf4f0eb, [0, 1.047, -0.291], [0, 0, -PI / 2 - 0.95], 4, 10)]);
    ps.rigid(sm, 'smile');
    // hair: scalp + back/side mass, bangs, bunches
    var hs = [0.386, 0.355, 0.356], hc = [0, 1.172, 0.012];
    var scalp = mk(new THREE.SphereGeometry(1, 24, 6, 0, TAU, 0, 1.3), C_HAIR, hc, null, hs, false);
    var back = mk(new THREE.SphereGeometry(1, 16, 4, -0.5236, 4.1888, 1.3, 0.86), C_HAIR, hc, null, hs, false);
    warp(back, function (p) {
      var al = abs(Math.atan2(p[0], p[2])), yy0 = 1.172 + 0.355 * cos(1.3);
      if (p[1] < yy0 - 0.001) p[1] = yy0 + (p[1] - yy0) * (1 - 0.7 * sstep(0.9, 2.1, al));
    });
    var hair = mg([scalp, back]);
    G.smooth(hair, 180);
    vPaint(hair, function (x, yy, z, nx, ny, nz, c) {
      var ph2 = Math.atan2(x, z - 0.012), idx = Math.round(ph2 / 0.2618), k = (idx % 2 ? 0.8 : 1.12);
      if (abs(ph2) < 0.04 && yy > 1.0) k *= 0.55;                          // centre parting down the back
      var hl = max(0, ny * 0.8 + nz * 0.15) * (0.4 + 0.6 * sat((yy - 1.15) / 0.3));
      c[0] = c[0] * k + hl * 0.035; c[1] = c[1] * k + hl * 0.04; c[2] = c[2] * k + hl * 0.09;
    });
    ps.rigid(hair, 'head');
    for (s = -1; s <= 1; s += 2) {
      ps.rigid(mg([ell(0.082, 0.1, 0.085, C_HAIR, [s * 0.318, 1.07, 0.075], null, 7, 5),
        cy(0.058, 0.058, 0.03, 7, C_TIE, [s * 0.318, 1.0, 0.085], null, [1, 1, 1])]), 'head');
    }
    // plaits (braid links, smooth blend along the chain)
    for (s = -1; s <= 1; s += 2) {
      var nm = s < 0 ? ['pL0', 'pL1', 'pL2'] : ['pR0', 'pR1', 'pR2'], links = [];
      for (i = 0; i < 9; i++) {
        y = 1.0 - i * 0.07; var rr = lerp(0.066, 0.042, i / 8), off = (i % 2 ? 1 : -1) * 0.02;
        links.push(ell(rr, 0.052, rr * 0.95, C_HAIR, [s * (0.318 + 0.0 * i) + off, y, 0.115], [0, 0, off * 4], 6, 4));
      }
      links.push(ell(0.052, 0.075, 0.04, C_HAIR, [s * 0.318, 0.355, 0.115], null, 6, 4), ell(0.03, 0.07, 0.03, C_HAIR, [s * 0.318 - s * 0.03, 0.33, 0.115], [0, 0, s * 0.3], 5, 3), ell(0.03, 0.07, 0.03, C_HAIR, [s * 0.318 + s * 0.03, 0.33, 0.115], [0, 0, -s * 0.3], 5, 3));
      links.push(cy(0.05, 0.05, 0.03, 7, C_TIE, [s * 0.318, 0.405, 0.115]));
      links.push(ell(0.04, 0.03, 0.02, C_TIE, [s * 0.318 - s * 0.045, 0.4, 0.115], [0, 0, 0.4], 5, 4));
      links.push(ell(0.04, 0.03, 0.02, C_TIE, [s * 0.318 + s * 0.045, 0.4, 0.115], [0, 0, -0.4], 5, 4));
      var pg = mg(links); G.facets(pg, 0.12, 9 + s);
      vPaint(pg, function (x, yy, z, nx, ny, nz, c) { var hl = max(0, nz * 0.5 + ny * 0.3 + nx * 0.2); c[0] += hl * 0.02; c[1] += hl * 0.022; c[2] += hl * 0.06; });
      ps.chain(pg, nm, function (x, yy) { return clamp((1.0 - yy) / 0.2, 0, 2); });
    }
    // blouse + sleeves + hands
    ps.rigid(cy(0.17, 0.17, 0.2, 10, 0x1a1626, [0, 0.52, 0], null, [1.1, 1, 0.85]), 'hips');
    for (s = -1; s <= 1; s += 2) {
      var u = s < 0 ? 'uArmL' : 'uArmR', f = s < 0 ? 'fArmL' : 'fArmR', ax = s * 0.256;
      ps.rigid(mg([ell(0.078, 0.07, 0.078, C_BLOUSE, [ax, 0.955, 0], null, 7, 5), cy(0.054, 0.046, 0.21, 8, C_BLOUSE, [ax, 0.865, 0], null, null, true)]), u);
      ps.rigid(mg([cy(0.046, 0.04, 0.17, 8, C_BLOUSE, [ax + s * 0.006, 0.7, 0], null, null, true),
        cy(0.05, 0.05, 0.03, 8, C_WHITE, [ax + s * 0.007, 0.615, 0]), ell(0.052, 0.058, 0.05, C_SKIN, [ax + s * 0.008, 0.572, 0], null, 7, 5)]), f);
    }
    // boots
    for (s = -1; s <= 1; s += 2) {
      var sh = s < 0 ? 'shinL' : 'shinR', ft = s < 0 ? 'footL' : 'footR', bxx = s * 0.12;
      ps.rigid(mg([bx(0.14, 0.026, 0.23, 0x0a0810, [bxx, 0.013, -0.04]), ell(0.082, 0.062, 0.12, C_BOOT, [bxx, 0.078, -0.05], null, 9, 6),
        ell(0.07, 0.05, 0.05, C_BOOT, [bxx, 0.075, 0.03], null, 7, 5)]), ft);
      ps.rigid(mg([cy(0.072, 0.082, 0.14, 8, C_BOOT, [bxx, 0.158, 0], null, null, true), cy(0.088, 0.088, 0.02, 8, C_SILVER, [bxx, 0.205, 0]),
        bx(0.03, 0.04, 0.014, C_GOLD, [bxx, 0.205, -0.088])]), sh);
    }
    // umbrella strapped on the back (handle up over her right shoulder)
    var um = mg([lat([[0, 0], [0.018, 0.03], [0.05, 0.13], [0.058, 0.3], [0.05, 0.52], [0.034, 0.7], [0.012, 0.8], [0, 0.84]], 8, 0x0e0b14),
      cy(0.012, 0.012, 0.22, 5, 0x6b6f84, [0, 0.92, 0]), arc(0.055, 0.014, 3.4, C_GOLD, [0.055, 1.03, 0], [0, 0, 0.1]),
      cy(0.062, 0.062, 0.04, 8, 0x5b2f86, [0, 0.46, 0]), cy(0.06, 0.06, 0.03, 8, 0x5b2f86, [0, 0.22, 0]), cn(0.018, 0.06, 5, C_SILVER, [0, -0.02, 0], [PI, 0, 0])]);
    warp(um, function (p) { var a = Math.atan2(p[2], p[0]), r = sqrt(p[0] * p[0] + p[2] * p[2]); if (p[1] > 0.06 && p[1] < 0.8 && r > 0.03) { var k = 1 + 0.16 * sin(a * 4); p[0] *= k; p[2] *= k; } });
    G.transform(um, [0.03, 0.26, 0.235], [0.0, 0.0, -0.62], 0.86);
    ps.rigid(um, 'spine');
    ps.rigid(mg([mk(new THREE.TorusGeometry(0.19, 0.012, 4, 14), 0x7a1d3d, [0, 0.9, 0.0], [PI / 2, 0, 0], [1.0, 0.86, 1]),
      mk(new THREE.TorusGeometry(0.17, 0.012, 4, 14), 0x7a1d3d, [0, 0.7, 0.0], [PI / 2, 0, 0], [1.05, 0.86, 1])]), 'spine');
    FBODY = ps.build({ strength: 0.55 });
    bakeLight(FBODY.main, { top: 0.1, bottom: 0.15 });
    return FBODY;
  }

  /* ---- outfits: dress + legs + head-wear + extras. spec: [dress, hemTrim, tights1, tights2] */
  var OUTFIT_STYLE = {
    classic: { dress: 0x4e4866, trim: 0x6a3a96, t1: 0x1b1726, t2: 0xe4e1ee },
    bobble: { dress: 0x4a455f, trim: 0xb5224d, t1: 0x1b1726, t2: 0xe4e1ee },
    santagloom: { dress: 0x494051, trim: 0xd12c3f, t1: 0x1b1726, t2: 0xd9304a },
    elfgoth: { dress: 0x364d43, trim: 0xd12c3f, t1: 0x15201a, t2: 0x48b878 },
    snowqueen: { dress: 0x3c425e, trim: 0xe9f6ff, t1: 0x2a3466, t2: 0xcfeaff },
    witchhat: { dress: 0x453c51, trim: 0xff7a1a, t1: 0x1b1726, t2: 0xff8a22 },
    bloomcrown: { dress: 0x453d58, trim: 0x8b5fd0, t1: 0x1b1726, t2: 0xc9b6ec },
    sunbrella: { dress: 0x433e53, trim: 0xf4efe6, t1: 0x1b1726, t2: 0xf1e6a0 }
  };

  function tightsGeo(sx, st) {
    var pts = [], rows = 9, y0 = 0.53, y1 = 0.232;
    for (var i = 0; i <= rows; i++) { var t = i / rows; pts.push([lerp(0.064, 0.05, t), lerp(y0, y1, t)]); }
    var g = lat(pts, 8, st.t1, [sx, 0, 0], null, null, true);
    var step = (y0 - y1) / rows;
    facePaint(g, function (x, y) { return Math.floor((y0 - y) / step) % 2 ? st.t2 : st.t1; });
    return g;
  }

  function dressParts(ps, st, o) {
    o = o || {};
    var long = !!o.long;
    ps.blend(tightsGeo(-0.12, st), 'thighL', 'shinL', function (x, y) { return clamp((0.34 - y) / 0.14, 0, 1); });
    ps.blend(tightsGeo(0.12, st), 'thighR', 'shinR', function (x, y) { return clamp((0.34 - y) / 0.14, 0, 1); });
    // bodice
    var bod = cy(0.14, 0.18, 0.36, 10, st.dress, [0, 0.8, 0], null, [1.12, 1, 0.82], true);
    ps.rigid(bod, 'spine');
    ps.rigid(mg([cy(0.2, 0.2, 0.05, 12, st.trim, [0, 0.632, 0], null, [1.04, 1, 0.9])]), 'spine');
    // skirt (pleated, double-sided so the inside is dark not invisible)
    var hemY = long ? 0.13 : 0.4, rHem = long ? 0.44 : 0.33;
    var pts = long ? [[0.18, 0.66], [0.2, 0.6], [0.3, 0.42], [0.39, 0.26], [rHem, hemY]] : [[0.18, 0.66], [0.2, 0.62], [0.255, 0.51], [0.31, 0.43], [rHem, hemY]];
    var sk = lat(pts, 14, st.dress, null, null, null, false);
    warp(sk, function (p) {
      var a = Math.atan2(p[2], p[0]), r = sqrt(p[0] * p[0] + p[2] * p[2]), f = sat((0.58 - p[1]) / 0.2);
      var k = 1 + 0.07 * f * sin(a * 7), e = (p[1] <= hemY + 0.005) ? 0.014 * sin(a * 14) : 0;
      p[0] *= k; p[2] *= k; p[1] += e;
    });
    facePaint(sk, function (x, y) { return y < (long ? 0.26 : 0.43) ? st.trim : undefined; });
    if (o.skirtGrad) vPaint(sk, function (x, y, z, nx, ny, nz, c) { var t = sat((0.6 - y) / 0.46), k = U.color(o.skirtGrad); c[0] = lerp(c[0], k.r, t * 0.9); c[1] = lerp(c[1], k.g, t * 0.9); c[2] = lerp(c[2], k.b, t * 0.9); });
    bakeLight(sk, { top: 0.12, bottom: 0.2, y0: hemY, y1: 0.66 });
    ps.blend(dbl(sk, 0.008), 'hips', 'skirt', function (x, y) { return sstep(0.66, hemY + 0.02, y); });
    // back bow + front buttons + bat badge
    ps.rigid(mg([ell(0.1, 0.055, 0.035, st.dress, [-0.095, 0.7, 0.2], [0, 0, 0.35], 7, 5), ell(0.1, 0.055, 0.035, st.dress, [0.095, 0.7, 0.2], [0, 0, -0.35], 7, 5),
      ell(0.035, 0.035, 0.035, st.trim, [0, 0.69, 0.205], null, 5, 4), bx(0.05, 0.2, 0.014, st.dress, [-0.035, 0.57, 0.2], [0, 0, 0.14]), bx(0.05, 0.2, 0.014, st.dress, [0.035, 0.57, 0.2], [0, 0, -0.14])]), 'spine');
    ps.rigid(mg([ell(0.018, 0.018, 0.012, C_SILVER, [-0.07, 0.9, -0.138], null, 5, 4), ell(0.018, 0.018, 0.012, C_SILVER, [0.07, 0.9, -0.138], null, 5, 4),
      shp([[0, 0.03], [0.05, 0.05], [0.09, 0.02], [0.07, -0.02], [0.04, 0.0], [0.02, -0.03], [0, -0.01], [-0.02, -0.03], [-0.04, 0.0], [-0.07, -0.02], [-0.09, 0.02], [-0.05, 0.05]], 0x8f94ac, [0, 0.78, -0.143])]), 'spine');
    return ps;
  }

  function collarParts(ps, kind, st) {
    if (kind === 'jag') {
      var c = lat([[0.08, 1.02], [0.19, 1.0], [0.27, 0.94]], 20, 0xece8f2);
      warp(c, function (p) { var a = Math.atan2(p[2], p[0]) / TAU * 10, tri = abs((a - Math.floor(a)) * 2 - 1); if (p[1] < 0.95) { p[1] -= 0.09 * (1 - tri); var r = sqrt(p[0] * p[0] + p[2] * p[2]); p[0] *= 1 - 0.1 * tri; p[2] *= 1 - 0.1 * tri; } });
      ps.rigid(dbl(c, 0.008), 'spine');
    } else {
      var col = lat([[0.075, 1.025], [0.16, 1.012], [0.215, 0.985], [0.24, 0.94]], 14, C_WHITE);
      bakeLight(col, { top: 0.1, bottom: 0.1 }); boost(col, 1.35);
      ps.rigid(dbl(col, 0.008), 'spine');
      ps.rigid(mg([ell(0.04, 0.026, 0.02, 0x15101e, [-0.04, 0.975, -0.2], [0, 0, 0.3], 6, 4), ell(0.04, 0.026, 0.02, 0x15101e, [0.04, 0.975, -0.2], [0, 0, -0.3], 6, 4),
        ell(0.02, 0.02, 0.02, 0x15101e, [0, 0.972, -0.202], null, 5, 4)]), 'spine');
    }
  }

  /* hat building blocks */
  function floppyCone(base, h, r0, st, bendBack, bendSide, stripe) {
    var pts = [], n = 7;
    for (var i = 0; i <= n; i++) { var t = i / n; pts.push([lerp(r0, 0.0, pow(t, 0.85)), base + h * t]); }
    var g = lat(pts, 12, st[0]);
    warp(g, function (p) { var t = sat((p[1] - base) / h), k = t * t; p[2] += bendBack * k; p[0] += bendSide * k; p[1] -= abs(bendBack) * 0.45 * k + abs(bendSide) * 0.2 * k; });
    if (stripe) facePaint(g, function (x, y, z, f) { var a = Math.atan2(z, x), t = (y - base) / h; return Math.floor((a / TAU + 1 + t * stripe[1]) * stripe[0]) % 2 ? st[1] : st[0]; });
    return g;
  }

  function outfitGeo(id) {
    if (FGEO[id]) return FGEO[id];
    var d = florenceDef(), ps = new PartSet(d), gl = new PartSet(d, true), st = OUTFIT_STYLE[id] || OUTFIT_STYLE.classic, i, s, y, ang;
    var hatSh = function (rx, ry, rz, cyy, th, col, rotx) { return mk(new THREE.SphereGeometry(1, 16, 8, 0, TAU, 0, th), col, [0, cyy, 0.0], [rotx || 0, 0, 0], [rx, ry, rz], true); };
    if (id === 'snowqueen') dressParts(ps, st, { long: true, skirtGrad: 0x8fd2ff }); else dressParts(ps, st);
    collarParts(ps, id === 'elfgoth' ? 'jag' : 'pan', st);

    if (id === 'classic') {
      var bw = mg([ell(0.085, 0.055, 0.04, 0x17121f, [-0.085, 0, 0], [0, 0, 0.4], 7, 5), ell(0.085, 0.055, 0.04, 0x17121f, [0.085, 0, 0], [0, 0, -0.4], 7, 5),
        ell(0.04, 0.04, 0.04, 0x241b30, [0, 0, 0.0], null, 6, 4), bx(0.05, 0.14, 0.02, 0x17121f, [-0.04, -0.11, 0.0], [0, 0, 0.3]), bx(0.05, 0.14, 0.02, 0x17121f, [0.04, -0.11, 0.0], [0, 0, -0.3])]);
      vPaint(bw, function (x, yy, z, nx, ny, nz, c) { var hl = max(0, ny * 0.7 + nz * 0.4); c[0] += hl * 0.03; c[1] += hl * 0.025; c[2] += hl * 0.07; });
      G.transform(bw, [0.14, 1.485, 0.03], [-0.5, 0, -0.2]);
      ps.rigid(bw, 'head');
    }
    if (id === 'bobble') {
      var hat = hatSh(0.415, 0.37, 0.415, 1.19, 1.62, 0x211c2c, 0.3);
      facePaint(hat, function (x, yy, z) { return Math.floor((Math.atan2(z, x) / TAU + 1) * 22) % 2 ? 0x2a2438 : 0x1b1725; });
      var cuff = mk(new THREE.TorusGeometry(0.4, 0.075, 5, 18), 0x2b2538, [0, 1.173, 0.005], [PI / 2 + 0.3, 0, 0], [1, 1, 1], false);
      ps.rigid(hat, 'head'); ps.rigid(cuff, 'head');
      ps.chain(mg([ell(0.1, 0.1, 0.1, 0xc9cfe2, [0, 1.605, 0.115], null, 10, 7), ell(0.11, 0.07, 0.1, 0xd7dbea, [0, 1.57, 0.11], null, 8, 5)]), ['ht0', 'ht1', 'ht2'], function (x, yy) { return clamp((yy - 1.42) / 0.2, 0, 2); });
      // skull face on the bauble + glints
      ps.chain(mg([ell(0.026, 0.03, 0.02, 0x15121e, [-0.036, 1.615, 0.022], null, 5, 4), ell(0.026, 0.03, 0.02, 0x15121e, [0.036, 1.615, 0.022], null, 5, 4),
        cn(0.014, 0.03, 3, 0x15121e, [0, 1.585, 0.016], [0, 0, 0]), bx(0.07, 0.036, 0.05, 0xb8bed3, [0, 1.545, 0.05])]), ['ht0', 'ht1', 'ht2'], function (x, yy) { return clamp((yy - 1.42) / 0.2, 0, 2); });
      // red-black scarf
      var ring = mk(new THREE.TorusGeometry(0.17, 0.062, 6, 16), 0xb01c3c, [0, 0.97, 0], [PI / 2, 0, 0], [1.1, 0.95, 1], true);
      facePaint(ring, function (x, yy, z) { return Math.floor((Math.atan2(z, x) / TAU + 1) * 14) % 2 ? 0xb01c3c : 0x181320; });
      ps.rigid(ring, 'spine');
      var ft = bx(0.11, 0.36, 0.04, 0xb01c3c, [-0.07, 0.78, -0.19], [0, 0, 0.05]);
      facePaint(ft, function (x, yy) { return Math.floor((yy + 2) / 0.06) % 2 ? 0xb01c3c : 0x181320; });
      ps.rigid(ft, 'spine');
      var bt = mk(new THREE.BoxGeometry(0.11, 0.5, 0.035, 1, 4, 1), 0xb01c3c, [0.15, 0.74, 0.13]);
      facePaint(bt, function (x, yy) { return Math.floor((yy + 2) / 0.06) % 2 ? 0xb01c3c : 0x181320; });
      ps.chain(bt, ['sc0', 'sc1', 'sc2'], function (x, yy) { return clamp((0.97 - yy) / 0.19, 0, 2); });
    }
    if (id === 'santagloom') {
      var hat2 = floppyCone(1.36, 0.78, 0.395, [0x16111d, 0xc2203a], 0.5, 0.12, [6, 1.2]);
      var trim = mk(new THREE.TorusGeometry(0.385, 0.075, 5, 18), 0x211a2b, [0, 1.36, 0], [PI / 2, 0, 0], [1, 1, 1], false);
      ps.rigid(trim, 'head');
      ps.chain(hat2, ['ht0', 'ht1', 'ht2'], function (x, yy) { return clamp((yy - 1.45) / 0.22, 0, 2); });
      var pom = ico(0.115, 1, 0xf6f3f7, [0.12, 1.88, 0.5], null, null, true);
      ps.chain(pom, ['ht0', 'ht1', 'ht2'], function () { return 2; });
      // belt
      ps.rigid(mg([mk(new THREE.TorusGeometry(0.175, 0.03, 5, 16), 0x120e18, [0, 0.665, 0], [PI / 2, 0, 0], [1.1, 0.88, 1], false),
        bx(0.07, 0.065, 0.02, C_GOLD, [0, 0.665, -0.172])]), 'spine');
      gl.rigid(boost(bx(0.035, 0.03, 0.01, 0xfff3c0, [0, 0.665, -0.185]), 3), 'spine');
    }
    if (id === 'elfgoth') {
      var hat3 = floppyCone(1.36, 0.92, 0.37, [0x14101b, 0x5d2a8e], 0.25, 0.4, [8, 2.0]);
      ps.chain(hat3, ['ht0', 'ht1', 'ht2'], function (x, yy) { return clamp((yy - 1.5) / 0.22, 0, 2); });
      ps.rigid(mk(new THREE.TorusGeometry(0.375, 0.05, 5, 18), 0xd12c3f, [0, 1.36, 0], [PI / 2, 0, 0], [1, 1, 1], false), 'head');
      var bells = mg([ico(0.052, 1, 0xffe9a0, [0.4, 2.08, 0.25], null, null, true), ico(0.04, 1, 0xffe9a0, [-0.34, 1.4, -0.2], null, null, true), ico(0.04, 1, 0xffe9a0, [0.34, 1.4, -0.24], null, null, true)]);
      boost(bells, 3.6);
      gl.chain(bells, ['ht0', 'ht1', 'ht2'], function (x, yy) { return clamp((yy - 1.5) / 0.22, 0, 2); }, true);
      for (s = -1; s <= 1; s += 2) ps.rigid(cn(0.05, 0.2, 5, C_SKIN, [s * 0.4, 1.19, 0.0], [0, 0, -s * 1.3], null, true), 'head');
    }
    if (id === 'snowqueen') {
      // icicle crown
      var cr = [], crg = [];
      for (i = 0; i < 9; i++) {
        ang = i / 9 * TAU; var hh = i % 2 ? 0.16 : 0.27;
        crg.push(cn(0.036, hh, 5, 0xcfeeff, [cos(ang) * 0.3, 1.43 + hh / 2, sin(ang) * 0.3 + 0.01], [sin(ang) * 0.1, 0, -cos(ang) * 0.1]));
      }
      var cgeo = mg(crg); boost(cgeo, 2.3);
      gl.rigid(cgeo, 'head');
      ps.rigid(mk(new THREE.TorusGeometry(0.3, 0.024, 4, 18), 0xb7c8e6, [0, 1.43, 0.01], [PI / 2, 0, 0], [1, 1, 1], false), 'head');
      // cape
      var cape = mk(new THREE.PlaneGeometry(0.64, 0.8, 4, 6), 0x2c3a78, [0, 0.62, 0.15]);
      warp(cape, function (p) { var t = sat((0.99 - p[1]) / 0.85); p[2] += 0.06 + 0.2 * t * t - 0.05 * cos(p[0] * 7) * t; p[0] *= 1 + 0.5 * t; });
      vPaint(cape, function (x, yy, z, nx, ny, nz, c) { var t = sat((0.99 - yy) / 0.8), k = U.color(0x9fd8ff); c[0] = lerp(c[0], k.r, t * 0.85); c[1] = lerp(c[1], k.g, t * 0.85); c[2] = lerp(c[2], k.b, t * 0.85); });
      ps.chain(dbl(cape, 0.012), ['cp0', 'cp1', 'cp2'], function (x, yy) { return clamp((0.99 - yy) / 0.24, 0, 2); });
      ps.rigid(mg([ell(0.28, 0.06, 0.1, 0xf4fbff, [0, 0.99, 0.08], null, 9, 5), ell(0.04, 0.04, 0.03, 0xb7c8e6, [0, 0.97, -0.17], null, 6, 4)]), 'spine');
      var gg = [], gs2 = [], rg = U.rand(77);
      for (i = 0; i < 26; i++) {
        var gy = 0.2 + rg() * 0.75, ga = rg() * TAU;
        if (i < 12) gg.push(ico(0.018 + rg() * 0.012, 0, 0xe9f8ff, [(rg() - 0.5) * 0.7 * (1 + (0.99 - gy)), gy + 0.04, 0.2 + (0.99 - gy) * 0.2 + 0.03]));
        else { var rr = lerp(0.25, 0.44, sat((0.6 - gy) / 0.4)); gs2.push(ico(0.018 + rg() * 0.012, 0, 0xe9f8ff, [cos(ga) * rr, 0.14 + rg() * 0.4, sin(ga) * rr])); }
      }
      gl.chain(boost(mg(gg), 3.0), ['cp0', 'cp1', 'cp2'], function (x, yy) { return clamp((0.99 - yy) / 0.24, 0, 2); });
      gl.blend(boost(mg(gs2), 3.0), 'hips', 'skirt', function (x, yy) { return sstep(0.66, 0.15, yy); });
    }
    if (id === 'witchhat') {
      var brim = lat([[0.0, 1.405], [0.3, 1.405], [0.52, 1.42], [0.6, 1.47]], 16, 0x15101d);
      warp(brim, function (p) { var a = Math.atan2(p[2], p[0]), r = sqrt(p[0] * p[0] + p[2] * p[2]); if (r > 0.45) p[1] += 0.05 * sin(a * 3) * (r - 0.45); });
      ps.rigid(dbl(brim, 0.008), 'head');
      var cone = floppyCone(1.4, 0.82, 0.29, [0x17111f, 0x17111f], -0.32, 0.12, null);
      ps.chain(cone, ['ht0', 'ht1', 'ht2'], function (x, yy) { return clamp((yy - 1.7) / 0.2, 0, 2); });
      ps.rigid(mg([cy(0.3, 0.325, 0.1, 14, 0xff7a1a, [0, 1.46, 0]), bx(0.1, 0.1, 0.03, C_GOLD, [0, 1.46, -0.31])]), 'head');
      gl.rigid(mg([ico(0.058, 1, 0xff7a1a, [0.23, 1.5, -0.22], null, [1, 0.85, 1]), cy(0.01, 0.014, 0.05, 4, 0x3d9a58, [0.23, 1.555, -0.22])]), 'head');
      boost(gl.list[gl.list.length - 1].g, 1.9);
    }
    if (id === 'bloomcrown') {
      var rg2 = U.rand(5), parts = [], gparts = [];
      for (i = 0; i < 8; i++) {
        ang = i / 8 * TAU; var px = cos(ang) * 0.32, pz = sin(ang) * 0.32 + 0.01, py = 1.43 + 0.02 * sin(ang * 3);
        if (i % 2 === 0) {
          var rose = mg([ico(0.075, 1, 0x1a0f26, [px, py + 0.02, pz], null, [1, 0.8, 1], true), ico(0.045, 0, 0x3b2260, [px, py + 0.06, pz], null, null, true), ico(0.085, 0, 0x120a1c, [px, py - 0.01, pz], null, [1, 0.5, 1])]);
          parts.push(rose);
        } else {
          for (var k = 0; k < 5; k++) parts.push(ico(0.028, 0, 0xa275e6, [px + (rg2() - 0.5) * 0.09, py + 0.03 + k * 0.022, pz + (rg2() - 0.5) * 0.09]));
          parts.push(cn(0.04, 0.12, 4, 0x1f5238, [px, py - 0.02, pz], [0, ang, 0.9]));
        }
      }
      ps.rigid(mg(parts), 'head');
      ps.rigid(mg([mk(new THREE.TorusGeometry(0.31, 0.02, 4, 18), 0x1f5238, [0, 1.41, 0.01], [PI / 2, 0, 0], [1, 1, 1], false), bx(0.05, 0.26, 0.012, 0x15101e, [-0.16, 1.28, 0.3], [0.2, 0, 0.1]), bx(0.05, 0.3, 0.012, 0x15101e, [0.12, 1.26, 0.31], [0.2, 0, -0.1])]), 'head');
      gl.rigid(boost(mg([ico(0.014, 0, 0xe2d0ff, [0.1, 1.5, -0.3]), ico(0.012, 0, 0xe2d0ff, [-0.26, 1.46, -0.15]), ico(0.012, 0, 0xe2d0ff, [0.3, 1.46, 0.1])]), 3.5), 'head');
    }
    if (id === 'sunbrella') {
      var sb = lat([[0.0, 1.5], [0.26, 1.52], [0.34, 1.4], [0.5, 1.37], [0.72, 1.33], [0.82, 1.29]], 18, 0x14101c);
      warp(sb, function (p) { var a = Math.atan2(p[2], p[0]), r = sqrt(p[0] * p[0] + p[2] * p[2]); if (r > 0.5) { p[1] += 0.035 * sin(a * 5 + 1) * (r - 0.5) * 3; } });
      var sbd = sb; ps.rigid(dbl(sbd, 0.01), 'head');
      ps.rigid(mg([cy(0.275, 0.33, 0.1, 14, 0xf4efe6, [0, 1.42, 0]), bx(0.12, 0.05, 0.02, 0xb5224d, [0.0, 1.42, -0.325])]), 'head');
      for (s = -1; s <= 1; s += 2) {
        ps.rigid(mg([mk(new THREE.TorusGeometry(0.108, 0.014, 4, 14), 0x0b0910, [s * 0.118, 1.13, -0.335]), ell(0.1, 0.098, 0.016, 0x120a24, [s * 0.118, 1.13, -0.334], null, 10, 6),
          bx(0.02, 0.014, 0.34, 0x0b0910, [s * 0.345, 1.15, -0.17], [0, s * 0.06, 0])]), 'head');
        gl.rigid(boost(bx(0.012, 0.075, 0.006, 0xbfe0ff, [s * 0.118 - s * 0.045, 1.155, -0.352], [0, 0, 0.5]), 4), 'head');
      }
      ps.rigid(bx(0.06, 0.016, 0.014, 0x0b0910, [0, 1.15, -0.34]), 'head');
      ps.rigid(bx(0.04, 0.07, 0.012, 0xfaf7f2, [0, 1.1, -0.352], [0.15, 0, 0]), 'head');
    }
    var out = ps.add(gl).build({ strength: 0.5, crevice: 0.4 });
    FGEO[id] = out;
    return out;
  }

  /* ---- shield umbrella + parasol (shared geometry) */
  var UMBG = null, PARG = null, _glowStatic = null;
  function glowStatic() { return _glowStatic || (_glowStatic = M.vc({ vcGlow: 1, emissive: 0x000000, rim: 0.15, rimColor: 0xffffff })); }
  var UMBG2 = null, RAINBOW = [0xff6fae, 0xffd23f, 0x4aa8ff, 0x9a5cd6];
  function umbrellaGeo(rb) {
    if (rb && UMBG2) return UMBG2;
    if (!rb && UMBG) return UMBG;
    var segs = 12, R = 1.08;
    var dome = lat([[0, 0.52], [0.36, 0.47], [0.72, 0.34], [0.95, 0.17], [R, 0.04]], segs, 0x15101f);
    facePaint(dome, function (x, y, z) { if (rb) return RAINBOW[Math.floor((Math.atan2(z, x) / TAU + 1) * segs) % 4]; return Math.floor((Math.atan2(z, x) / TAU + 1) * segs) % 2 ? 0x34245a : 0x14101e; });
    warp(dome, function (p) { var a = Math.atan2(p[2], p[0]), r = sqrt(p[0] * p[0] + p[2] * p[2]); if (p[1] < 0.1) { var sc = abs(sin(a * segs / 2)); p[1] += (sc - 1) * 0.07; p[0] *= 1 - 0.04 * (1 - sc); p[2] *= 1 - 0.04 * (1 - sc); } });
    bakeLight(dome, { top: 0.25, bottom: 0.3 });
    var main = mg([dbl(dome, 0.01), cy(0.016, 0.016, 0.95, 5, 0x1a1522, [0, 0.0, 0]), arc(0.07, 0.018, 3.4, C_GOLD, [0.07, -0.46, 0], [0, 0, 0.1]),
      ico(0.04, 0, C_GOLD, [0, 0.54, 0]), cn(0.015, 0.1, 5, C_SILVER, [0, 0.6, 0])]);
    var gl = [], i;
    for (i = 0; i < segs; i++) { var a = (i + 0.5) / segs * TAU; gl.push(ico(0.032, 0, 0xe6d7ff, [cos(a) * R, 0.0, sin(a) * R])); }
    gl.push(mk(new THREE.TorusGeometry(R, 0.018, 4, 36), 0xb58cff, [0, 0.03, 0], [PI / 2, 0, 0], null, false));
    var glow = boost(mg(gl), 2.8);
    if (rb) { UMBG2 = { main: main, glow: glow }; return UMBG2; }
    UMBG = { main: main, glow: glow };
    return UMBG;
  }
  function parasolGeo() {
    if (PARG) return PARG;
    var segs = 10, R = 0.62;
    var dome = lat([[0, 0.3], [0.2, 0.28], [0.42, 0.18], [R, 0.02]], segs, 0xf1e6f0);
    facePaint(dome, function (x, y, z) { return Math.floor((Math.atan2(z, x) / TAU + 1) * segs) % 2 ? 0xf4ecf2 : 0x4a2a68; });
    warp(dome, function (p) { var a = Math.atan2(p[2], p[0]); if (p[1] < 0.06) p[1] += 0.03 * sin(a * segs / 2 * 2) - 0.03; });
    bakeLight(dome, { top: 0.2, bottom: 0.25 });
    var fr = [], i;
    for (i = 0; i < 20; i++) { var a2 = i / 20 * TAU; fr.push(ell(0.06, 0.035, 0.05, i % 2 ? 0xf4ecf2 : 0xe1cfe8, [cos(a2) * (R + 0.02), -0.01 + (i % 2) * 0.01, sin(a2) * (R + 0.02)], [0, -a2, 0], 5, 4)); }
    PARG = mg([dbl(dome, 0.008), mg(fr), cy(0.014, 0.014, 0.8, 5, 0x6a4a3a, [0, -0.25, 0]), ico(0.03, 0, C_GOLD, [0, 0.33, 0]), arc(0.05, 0.012, 3.4, C_GOLD, [0.05, -0.65, 0], [0, 0, 0.1])]);
    return PARG;
  }

  var ANIMS = { idle: 1, run: 1, jump: 1, fall: 1, slide: 1, stumble: 1, cheer: 1, sleigh: 1, dance_l: 1, dance_u: 1, dance_r: 1, dance_idle: 1, caught: 1 };
  function envw(t, a, b, c, d) { return sstep(a, b, t) * (1 - sstep(c, d, t)); }

  /* ================================================================== DELILAH (Florence's little sister) */
  var DK = { pink: 0xff6fae, purple: 0x9a5cd6, yellow: 0xffd23f, blue: 0x4aa8ff, cream: 0xfff1d6, skin: 0xffe1cf, hair: 0xefba50, hairD: 0xd29a34, white: 0xfffaf5 };
  var DGEO = null;
  function delilahGeo() {
    if (DGEO) return DGEO;
    var d = florenceDef(), ps = new PartSet(d), gl = new PartSet(d, true), s, i, K = DK;
    // head, face
    var hd = ell(0.425, 0.39, 0.395, K.skin, [0, 1.19, 0], null, 16, 11);
    vPaint(hd, function (x, y, z, nx, ny, nz, c) { var k = 1 + 0.08 * max(ny, 0) - 0.08 * max(-ny, 0); c[0] *= k; c[1] *= k * 0.99; c[2] *= k * 0.99; });
    ps.rigid(hd, 'head');
    ps.rigid(mg([cy(0.085, 0.095, 0.12, 8, K.skin, [0, 1.0, 0]), ell(0.05, 0.06, 0.03, 0xffc9b8, [-0.415, 1.15, 0.03], null, 5, 4), ell(0.05, 0.06, 0.03, 0xffc9b8, [0.415, 1.15, 0.03], null, 5, 4),
      ell(0.03, 0.026, 0.026, 0xffc3b0, [0, 1.12, -0.39], null, 6, 4)]), 'head');
    for (s = -1; s <= 1; s += 2) {
      var en = s < 0 ? 'eyeL' : 'eyeR', ex = s * 0.15;
      ps.rigid(mg([ell(0.052, 0.066, 0.024, 0x1b0f1a, [ex, 1.16, -0.368], null, 9, 7), ell(0.018, 0.02, 0.01, 0xffffff, [ex - s * 0.014, 1.185, -0.388], null, 5, 4), ell(0.009, 0.009, 0.006, 0xffffff, [ex + s * 0.016, 1.14, -0.39], null, 4, 3, false)]), en);
      ps.rigid(bx(0.075, 0.013, 0.012, 0xc4923a, [ex, 1.262, -0.372], [0, 0, -s * 0.16]), s < 0 ? 'browL' : 'browR');
      ps.rigid(ell(0.075, 0.05, 0.014, 0xff93b0, [s * 0.255, 1.07, -0.305], [0, -s * 0.5, 0], 7, 4), 'head');
    }
    // big open happy mouth (on the "smile" bone, always shown)
    var mouth = [[-0.1, 0.0], [-0.092, -0.03], [-0.065, -0.058], [0, -0.07], [0.065, -0.058], [0.092, -0.03], [0.1, 0.0]];
    ps.rigid(mg([shp(mouth, 0x82172f, [0, 1.025, -0.388], [0, PI, 0]), shp([[-0.05, -0.045], [-0.03, -0.063], [0, -0.068], [0.03, -0.063], [0.05, -0.045], [0.03, -0.035], [-0.03, -0.035]], 0xff7d9c, [0, 1.025, -0.391], [0, PI, 0]),
      bx(0.12, 0.022, 0.01, 0xffffff, [0, 1.018, -0.392])]), 'smile');
    // golden hair: scalp + short soft back, fringe, wisps
    var hs = [0.448, 0.412, 0.412], hc = [0, 1.2, 0.014];
    var scalp = mk(new THREE.SphereGeometry(1, 24, 6, 0, TAU, 0, 1.2), K.hair, hc, null, hs, false);
    var back = mk(new THREE.SphereGeometry(1, 16, 3, -0.5236, 4.1888, 1.2, 0.72), K.hair, hc, null, hs, false);
    var hair = mg([scalp, back]); G.smooth(hair, 180);
    vPaint(hair, function (x, yy, z, nx, ny, nz, c) {
      var ph2 = Math.atan2(x, z - 0.014), idx = Math.round(ph2 / 0.2618), k = (idx % 2 ? 0.88 : 1.08);
      var hl = max(0, ny * 0.7 + nz * 0.2) * (0.3 + 0.7 * sat((yy - 1.2) / 0.3));
      c[0] = c[0] * k + hl * 0.09; c[1] = c[1] * k + hl * 0.075; c[2] = c[2] * k + hl * 0.03;
    });
    ps.rigid(hair, 'head');
    var wisps = [];
    for (i = 0; i < 3; i++) { var wa = -0.5 + i * 0.5; wisps.push(cn(0.032, 0.085, 5, K.hair, [sin(wa) * 0.1, 1.6, cos(wa) * 0.06 - 0.02], [cos(wa) * 0.5, 0, -sin(wa) * 0.7])); }
    ps.rigid(mg(wisps), 'head');
    // two little bunches with bobbles (springy)
    for (s = -1; s <= 1; s += 2) {
      var bn = s < 0 ? ['dbL0', 'dbL1'] : ['dbR0', 'dbR1'], bp = [];
      bp.push(ell(0.062, 0.062, 0.062, s < 0 ? K.pink : K.yellow, [s * 0.375, 1.5, 0.06], null, 7, 5));
      for (i = 0; i < 4; i++) bp.push(ell(0.105 - i * 0.012, 0.085, 0.1 - i * 0.012, i % 2 ? K.hairD : K.hair, [s * (0.39 + i * 0.012), 1.43 - i * 0.075, 0.07], null, 7, 5));
      bp.push(cn(0.05, 0.1, 5, K.hair, [s * 0.405, 1.1, 0.075], [PI, 0, 0]), cy(0.075, 0.075, 0.025, 7, K.purple, [s * 0.388, 1.36, 0.068]));
      var bg = mg(bp); G.facets(bg, 0.1, 31 + s);
      ps.chain(bg, bn, function (x, yy) { return clamp((1.42 - yy) / 0.28, 0, 1); });
    }
    // patchwork jacket: colour-blocked body, A-line hem, collar, sleeves, pockets
    var jb = cy(0.165, 0.215, 0.4, 10, K.pink, [0, 0.8, 0], null, [1.18, 1, 0.98], false);
    facePaint(jb, function (x, y, z) { if (y > 0.93) return K.yellow; if (z < 0) return x < 0 ? K.pink : K.blue; return y > 0.78 ? (x < 0 ? K.blue : K.pink) : (x < 0 ? K.yellow : K.purple); });
    bakeLight(jb, { top: 0.1, bottom: 0.15 });
    ps.rigid(jb, 'spine');
    var jh = lat([[0.2, 0.7], [0.23, 0.64], [0.29, 0.54], [0.33, 0.46]], 12, K.purple);
    warp(jh, function (p) { var a = Math.atan2(p[2], p[0]), f = sat((0.62 - p[1]) / 0.16); var k = 1 + 0.05 * f * sin(a * 6); p[0] *= k; p[2] *= k; });
    facePaint(jh, function (x, y, z) { if (y < 0.54) return K.yellow; var a = Math.floor((Math.atan2(z, x) / TAU + 1) * 8) % 4; return [K.purple, K.pink, K.purple, K.blue][a]; });
    bakeLight(jh, { top: 0.1, bottom: 0.2, y0: 0.46, y1: 0.7 });
    ps.blend(dbl(jh, 0.008), 'hips', 'skirt', function (x, y) { return sstep(0.72, 0.48, y); });
    ps.rigid(mg([mk(new THREE.TorusGeometry(0.14, 0.05, 5, 12), K.pink, [0, 0.99, 0], [PI / 2, 0, 0], [1.1, 0.95, 1], false), bx(0.03, 0.4, 0.02, K.white, [0, 0.78, -0.2]),
      bx(0.1, 0.1, 0.025, K.yellow, [-0.12, 0.66, -0.225], [0, 0.0, 0.1]), bx(0.1, 0.1, 0.025, K.pink, [0.12, 0.66, -0.225], [0, 0.0, -0.1]), ell(0.03, 0.03, 0.02, K.purple, [0, 0.9, -0.215], null, 5, 4),
      ell(0.03, 0.03, 0.02, K.white, [0, 0.8, -0.215], null, 5, 4), ell(0.03, 0.03, 0.02, K.white, [0, 0.7, -0.215], null, 5, 4)]), 'spine');
    // hood hanging at the back (swings)
    var hood = mg([ell(0.25, 0.22, 0.13, K.purple, [0, 0.86, 0.2], null, 9, 7), mk(new THREE.TorusGeometry(0.17, 0.035, 4, 12, PI), K.pink, [0, 0.9, 0.12], [-0.5, 0, 0], [1.2, 1, 1], false), cn(0.07, 0.14, 5, K.blue, [0, 0.68, 0.22], [PI, 0, 0]), ell(0.1, 0.1, 0.05, K.pink, [0, 0.82, 0.3], null, 6, 5)]);
    bakeLight(hood, { top: 0.12, bottom: 0.2 });
    ps.chain(hood, ['cp0', 'cp1', 'cp2'], function (x, yy) { return clamp((1.0 - yy) / 0.25, 0, 2); });
    // sleeves, hands (chubby)
    var sl = [K.pink, K.blue], cf = [K.purple, K.yellow];
    for (s = -1; s <= 1; s += 2) {
      var u = s < 0 ? 'uArmL' : 'uArmR', f = s < 0 ? 'fArmL' : 'fArmR', ax = s * 0.262, si = s < 0 ? 0 : 1;
      ps.rigid(mg([ell(0.09, 0.08, 0.09, sl[si], [ax, 0.955, 0], null, 7, 5), cy(0.07, 0.062, 0.21, 8, sl[si], [ax, 0.865, 0], null, null, true)]), u);
      ps.rigid(mg([cy(0.062, 0.058, 0.17, 8, sl[si], [ax + s * 0.006, 0.7, 0], null, null, true), cy(0.068, 0.068, 0.04, 8, cf[si], [ax + s * 0.007, 0.615, 0]), ell(0.065, 0.068, 0.062, K.skin, [ax + s * 0.008, 0.565, 0], null, 7, 5)]), f);
    }
    // cream leggings + white/pink trainers
    for (s = -1; s <= 1; s += 2) {
      var th = lat([[0.075, 0.54], [0.072, 0.4], [0.068, 0.3], [0.064, 0.22]], 9, K.cream, [s * 0.12, 0, 0], null, null, true);
      ps.blend(th, s < 0 ? 'thighL' : 'thighR', s < 0 ? 'shinL' : 'shinR', function (x, y) { return clamp((0.34 - y) / 0.14, 0, 1); });
      var ft = s < 0 ? 'footL' : 'footR', sh = s < 0 ? 'shinL' : 'shinR', bxx = s * 0.12;
      ps.rigid(mg([bx(0.15, 0.032, 0.27, K.white, [bxx, 0.016, -0.045]), ell(0.088, 0.065, 0.125, K.white, [bxx, 0.08, -0.05], null, 9, 6), ell(0.08, 0.05, 0.06, K.pink, [bxx, 0.065, -0.14], null, 7, 5),
        bx(0.14, 0.03, 0.03, K.pink, [bxx, 0.12, -0.06]), bx(0.15, 0.01, 0.275, K.pink, [bxx, 0.032, -0.045]), ell(0.04, 0.04, 0.012, K.yellow, [bxx + s * 0.088, 0.09, -0.04], null, 5, 4)]), ft);
      ps.rigid(mg([cy(0.08, 0.085, 0.08, 8, K.white, [bxx, 0.2, 0]), cy(0.084, 0.084, 0.02, 8, K.pink, [bxx, 0.245, 0])]), sh);
    }
    DGEO = ps.add(gl).build({ strength: 0.5, crevice: 0.35 });
    return DGEO;
  }
  A.characters = { florence: { name: 'Florence' }, delilah: { name: 'Delilah' } };

  var D_HAS = { idle: 1, run: 1, jump: 1, slide: 1, stumble: 1, cheer: 1, caught: 1, dance_l: 1, dance_u: 1, dance_r: 1, dance_idle: 1 };
  A.makeFlorence = function (opts) {
    opts = opts || {};
    var isD = opts.character === 'delilah', baseS = isD ? 0.78 : 1;
    var def = florenceDef(), B = FB, rig = makeRig(def), bones = rig.bones, i;
    var outer = new THREE.Group(), inner = new THREE.Group();
    outer.name = isD ? 'Delilah' : 'Florence'; outer.add(inner); inner.add(rig.group);
    var mBody = isD ? null : skinMesh(rig, florenceBody().main, bodyMat(false));
    var mOut = null, mGlow = null, outfit = '', ghost = false;
    var P = new Poser(def.n.length), C = P.C;
    var chPL = new Chain(3, 70, 8.5, 0.7), chPR = new Chain(3, 70, 8.5, 0.7), chSk = new Chain(1, 60, 8), chCape = new Chain(3, 42, 6), chScarf = new Chain(3, 48, 5), chHat = new Chain(3, 62, 6), chDL = new Chain(2, 58, 6.5, 0.8), chDR = new Chain(2, 58, 6.5, 0.8), idDL = [B.dbL0, B.dbL1], idDR = [B.dbR0, B.dbR1];
    var idPL = [B.pL0, B.pL1, B.pL2], idPR = [B.pR0, B.pR1, B.pR2], idSk = [B.skirt], idCape = [B.cp0, B.cp1, B.cp2], idScarf = [B.sc0, B.sc1, B.sc2], idHat = [B.ht0, B.ht1, B.ht2];
    var rnd = U.rand(opts.seed || 4242);
    // state
    var anim = 'idle', t = 0, it = rnd() * 4, ph = 0, lam = 14, speedN = 0;
    var blinkT = 1.5, blinkClose = 0, smileOn = false, smileV = 0, bigHead = false, headS = 1, giant = false, giantS = 1;
    var umbOn = false, umbV = 0, parOn = false, parV = 0, flick = false, flickT = 0;
    var sq = 0, sqv = 0, hasPrev = false, px = 0, py = 0, pz = 0, vx = 0, vy = 0, vz = 0, pvx = 0, pvy = 0, pvz = 0, ax = 0, ay = 0, az = 0;
    var umbMesh = null, umbGlow = null, umbGroup = null, parMesh = null, parGroup = null, hatActive = false, capeActive = false, scarfActive = false, lastDance = '';
    var tip = new THREE.Vector3();

    function ensureOutfit(id) {
      if (isD) {
        var dg = delilahGeo();
        if (!mOut) mOut = skinMesh(rig, dg.main, bodyMat(ghost));
        outfit = 'jacket'; capeActive = true; hatActive = false; scarfActive = false; return;
      }
      if (!OUTFIT_STYLE[id]) id = 'classic';
      var g = outfitGeo(id);
      if (!mOut) mOut = skinMesh(rig, g.main, bodyMat(ghost)); else mOut.geometry = g.main;
      if (g.glow) { if (!mGlow) mGlow = skinMesh(rig, g.glow, glowMat(), false); else mGlow.geometry = g.glow; mGlow.visible = true; } else if (mGlow) mGlow.visible = false;
      outfit = id;
      hatActive = id === 'bobble' || id === 'santagloom' || id === 'elfgoth' || id === 'witchhat';
      capeActive = id === 'snowqueen'; scarfActive = id === 'bobble';
      chHat.reset(); chCape.reset(); chScarf.reset();
    }
    ensureOutfit(opts.outfit || 'classic');
    // shield umbrella & parasol (not skinned)
    function buildUmb() {
      var g = umbrellaGeo(isD); umbGroup = new THREE.Group(); umbGroup.visible = false; inner.add(umbGroup);
      umbMesh = new THREE.Mesh(g.main, M.vc({ rim: 0.7, rimColor: 0xbba2ff, emissive: 0x1d1236, emissiveIntensity: 0.6 })); umbMesh.castShadow = true;
      umbGlow = new THREE.Mesh(g.glow, glowStatic());
      umbGroup.add(umbMesh); umbGroup.add(umbGlow);
    }
    function buildPar() {
      parGroup = new THREE.Group(); parGroup.visible = false; bones[B.spine].add(parGroup);
      parMesh = new THREE.Mesh(parasolGeo(), M.vc({ rim: 0.5, rimColor: 0xfff1d0 })); parMesh.castShadow = true;
      parGroup.add(parMesh); parGroup.position.set(0.2, 1.15, 0.12);
    }

    function setAnim(name) {
      if (!ANIMS[name]) name = 'idle';
      var isDance = name.indexOf('dance_') === 0 && name !== 'dance_idle';
      if (name === anim && !isDance) return;
      var prev = anim;
      if ((prev === 'jump' || prev === 'fall') && (name === 'run' || name === 'idle' || name === 'slide')) { sqv -= 3.2; }
      if (name === 'jump' && prev !== 'jump') { sqv += 2.4; }
      if (name === 'stumble') { sqv -= 2.0; }
      anim = name; t = 0;
    }

    function update(dt, speed) {
      dt = dt > 0 ? (dt > 0.1 ? 0.1 : dt) : 0.0001; speed = speed || 0;
      t += dt; it += dt;
      speedN = clamp((speed - 4) / 28, 0, 1);
      // velocity / acceleration from the engine moving outer.position
      var pos = outer.position;
      if (!hasPrev) { px = pos.x; py = pos.y; pz = pos.z; hasPrev = true; }
      var nvx = (pos.x - px) / dt, nvy = (pos.y - py) / dt, nvz = (pos.z - pz) / dt; px = pos.x; py = pos.y; pz = pos.z;
      var kk = 1 - exp(-dt * 18);
      vx += (nvx - vx) * kk; vy += (nvy - vy) * kk; vz += (nvz - vz) * kk;
      var kA = 1 - exp(-dt * 12);
      ax += (clamp((vx - pvx) / dt, -60, 60) - ax) * kA; ay += (clamp((vy - pvy) / dt, -80, 80) - ay) * kA; az += (clamp((vz - pvz) / dt, -60, 60) - az) * kA;
      pvx = vx; pvy = vy; pvz = vz;

      P.begin();
      var T = P.T, s, c, s2, c2, a, b, ex = 0, exZ = 0;   // ex: extra bounce excitation for chains
      lam = 14;
      // ---------------------------------------------------- poses
      var key = (isD && D_HAS[anim]) ? 'D_' + anim : anim;
      switch (key) {
        case 'D_idle': {
          var dbn = abs(sin(it * 3.4)), dgg = (it % 4.5) > 3.3 ? 1 : 0, dsw = sin(it * 16) * dgg;
          P.p(B.hips, 0, dbn * 0.05 + abs(dsw) * 0.03, 0); P.r(B.hips, 0, sin(it * 1.7) * 0.12, sin(it * 2.2) * 0.04 + dsw * 0.08);
          P.r(B.spine, 0.02, 0, -dsw * 0.05); P.r(B.head, 0.04 - abs(dsw) * 0.1, sin(it * 1.1) * 0.32, sin(it * 2.4) * 0.12 + dgg * 0.1);
          P.r(B.uArmL, sin(it * 3.4) * 0.3, 0, -0.28 - dgg * 0.35); P.r(B.uArmR, -sin(it * 3.4) * 0.3, 0, 0.28 + dgg * 0.35); P.r(B.fArmL, 0.5, 0, 0); P.r(B.fArmR, 0.5, 0, 0);
          P.r(B.thighL, sin(it * 3.4) * 0.1, 0, -0.08); P.r(B.thighR, -sin(it * 3.4) * 0.1, 0, 0.08);
          ex = sin(it * 6.8) * 12 + dgg * sin(it * 16) * 30; lam = 14; break;
        }
        case 'D_run': {
          var dfreq = clamp(1.9 + speed * 0.095, 2.5, 5.1);
          ph += dt * TAU * dfreq; s = sin(ph); c = cos(ph); c2 = cos(2 * ph);
          var damp = 0.6 + 0.32 * speedN;
          P.p(B.hips, 0, (1 - c2) * 0.055 - 0.015, 0); P.r(B.hips, -0.1 - 0.08 * speedN, -s * 0.16, c * 0.09); P.r(B.spine, -0.03, s * 0.2, -c * 0.07);
          P.r(B.head, 0.06, -s * 0.14, c * 0.1 + sin(ph * 0.5) * 0.05);
          var dtl = s * 0.85 * damp, dtr = -s * 0.85 * damp, dfl = -(0.3 + 1.0 * max(0, cos(ph - 0.3))), dfr = -(0.3 + 1.0 * max(0, -cos(ph - 0.3)));
          P.r(B.thighL, dtl, 0, -0.08); P.r(B.thighR, dtr, 0, 0.08); P.r(B.shinL, dfl, 0, 0); P.r(B.shinR, dfr, 0, 0);
          P.r(B.footL, -(dtl + dfl) * 0.55 + 0.1, 0, 0); P.r(B.footR, -(dtr + dfr) * 0.55 + 0.1, 0, 0);
          P.r(B.uArmL, -s * 0.75 * damp, 0, -0.62); P.r(B.uArmR, s * 0.75 * damp, 0, 0.62); P.r(B.fArmL, 1.0 - s * 0.3, 0, 0); P.r(B.fArmR, 1.0 + s * 0.3, 0, 0);
          P.r(B.skirt, 0.05 + c2 * 0.06, 0, s * 0.1);
          ex = c2 * 36 * (0.4 + speedN); exZ = s * 16 * (0.4 + speedN);
          break;
        }
        case 'D_jump': {
          var dje = sstep(0, 0.16, t);
          P.p(B.hips, 0, 0.02, 0); P.r(B.hips, -0.05, 0, 0); P.r(B.head, -0.28 * dje, 0, 0);
          P.r(B.thighL, 0.95 * dje, 0, -0.15); P.r(B.shinL, -1.2 * dje, 0, 0); P.r(B.thighR, 0.5 * dje, 0, 0.15); P.r(B.shinR, -0.9 * dje, 0, 0); P.r(B.footL, 0.3, 0, 0); P.r(B.footR, 0.3, 0, 0);
          P.r(B.uArmL, 2.7 * dje, 0, -0.95 * dje); P.r(B.uArmR, 2.7 * dje, 0, 0.95 * dje); P.r(B.fArmL, 0.3, 0, 0); P.r(B.fArmR, 0.3, 0, 0);
          P.r(B.skirt, -0.35, 0, 0); lam = 18; break;
        }
        case 'D_slide': {
          var dse = sstep(0, 0.12, t), kick = sin(t * 11) * 0.3;
          P.p(B.hips, 0, -0.34 * dse, -0.06 * dse); P.r(B.hips, -1.3 * dse, 0, 0); P.r(B.spine, 0.05, 0, 0); P.r(B.head, 1.1 * dse, 0, 0);
          P.r(B.thighL, -0.35 + kick, 0, -0.18); P.r(B.thighR, -0.35 - kick, 0, 0.18); P.r(B.shinL, -1.0 + kick, 0, 0); P.r(B.shinR, -1.0 - kick, 0, 0);
          P.r(B.uArmL, 2.7, 0, -0.35); P.r(B.uArmR, 2.7, 0, 0.35); P.r(B.fArmL, 0.2, 0, 0); P.r(B.fArmR, 0.2, 0, 0);
          P.r(B.skirt, 0.2, 0, 0); lam = 20; break;
        }
        case 'D_stumble': {
          var dk2 = exp(-t * 3), dfl2 = sin(t * 24) * dk2, dplop = sstep(0.1, 0.25, t) * (1 - sstep(0.8, 1.1, t));
          P.p(B.hips, 0, -0.27 * dplop, 0.0); P.r(B.hips, 0.1 * dplop - 0.2 * (1 - sstep(0, 0.12, t)), 0, dfl2 * 0.12); P.r(B.spine, -0.1 * dplop, 0, -dfl2 * 0.08); P.r(B.head, -0.15 * dplop + 0.1, dfl2 * 0.2, 0.2 * sin(t * 20) * dk2);
          P.r(B.thighL, 1.5 * dplop + dfl2 * 0.5, 0, -0.35 * dplop); P.r(B.thighR, 1.5 * dplop - dfl2 * 0.5, 0, 0.35 * dplop); P.r(B.shinL, -0.15 * dplop, 0, 0); P.r(B.shinR, -0.15 * dplop, 0, 0); P.r(B.footL, 0.3 * dplop, 0, 0); P.r(B.footR, 0.3 * dplop, 0, 0);
          P.r(B.uArmL, 0.6 * dplop + dfl2 * 1.2 + 1.2 * dk2, 0, -1.0 * dplop - 0.6 * dk2); P.r(B.uArmR, 0.6 * dplop - dfl2 * 1.2 + 1.2 * dk2, 0, 1.0 * dplop + 0.6 * dk2);
          P.p(B.root, 0, sin(clamp((t - 0.85) / 0.3, 0, 1) * PI) * 0.2, 0); P.p(B.browL, 0, 0.03, 0); P.p(B.browR, 0, 0.03, 0);
          ex = dfl2 * 40; exZ = dfl2 * 30; lam = 24; break;
        }
        case 'D_cheer': {
          var dcb = abs(sin(t * 7)), dpm = sin(t * 14) * 0.2;
          P.p(B.root, 0, dcb * 0.28, 0); P.r(B.hips, 0, sin(t * 7) * 0.1, 0); P.r(B.head, -0.25, 0, sin(t * 7) * 0.12);
          P.r(B.uArmL, 2.75 + dpm, 0, -0.78); P.r(B.uArmR, 2.75 - dpm, 0, 0.78); P.r(B.thighL, 0.5 * dcb, 0, -0.1); P.r(B.shinL, -0.8 * dcb, 0, 0); P.r(B.thighR, 0.3 * dcb, 0, 0.1); P.r(B.shinR, -0.6 * dcb, 0, 0);
          ex = (dcb - 0.5) * -40; lam = 20; break;
        }
        case 'D_caught': {
          var dtr = sin(it * 26) * 0.045;
          P.p(B.hips, 0, -0.03 + abs(dtr) * 0.4, 0); P.r(B.hips, 0.05, dtr * 2, dtr); P.r(B.spine, 0.12, 0, -dtr); P.r(B.head, -0.05 + abs(dtr), 0, 0.22 + dtr * 2);
          P.r(B.uArmL, 1.55, 0, -0.1 + dtr * 3); P.r(B.uArmR, 1.55, 0, 0.1 - dtr * 3); P.r(B.fArmL, 1.7, 0, 0); P.r(B.fArmR, 1.7, 0, 0);
          P.r(B.thighL, 0.0, 0, -0.04); P.r(B.thighR, 0.0, 0, 0.04); ex = dtr * 400; lam = 16; break;
        }
        case 'D_dance_idle': {
          var dbt = it * 112 / 60, dbs = sin(dbt * PI), dbi = Math.floor(dbt), dod = dbi % 2 ? 1 : -1;
          P.p(B.hips, 0, abs(dbs) * 0.06, 0); P.r(B.hips, 0, 0, dbs * 0.2); P.r(B.spine, 0, dod * 0.1, -dbs * 0.1); P.r(B.head, 0, 0, dbs * 0.25);
          P.r(B.uArmL, 0.4, 0, -0.8 - dbs * 0.5); P.r(B.uArmR, 0.4, 0, 0.8 - dbs * 0.5); P.r(B.fArmL, 0.8, 0, 0); P.r(B.fArmR, 0.8, 0, 0);
          P.r(B.thighL, dod > 0 ? 0.4 : 0, 0, -0.1); P.r(B.thighR, dod > 0 ? 0 : 0.4, 0, 0.1); P.r(B.shinL, dod > 0 ? -0.6 : 0, 0, 0); P.r(B.shinR, dod > 0 ? 0 : -0.6, 0, 0);
          ex = dbs * 20; exZ = dod * 10; lam = 26; break;
        }
        case 'D_dance_l': case 'D_dance_r': {
          var dm = anim === 'dance_l' ? 1 : -1, de = sstep(0, 0.05, t) * (1 - sstep(0.36, 0.55, t)), dw = sin(t * 22) * de;
          P.p(B.hips, 0, 0.03 * de, 0); P.r(B.hips, 0, dm * 0.5 * de, dm * -0.15 * de + dw * 0.1); P.r(B.spine, 0, dm * 0.3 * de, dw * 0.1); P.r(B.head, 0, dm * 0.4 * de, dm * -0.3 * de);
          P.r(B.uArmL, 1.0 * de + dw * 0.6, 0, -(dm > 0 ? 1.4 : 0.5) * de); P.r(B.uArmR, 1.0 * de - dw * 0.6, 0, (dm > 0 ? 0.5 : 1.4) * de);
          P.r(B.thighL, 0.4 * de, 0, -0.2 * de); P.r(B.thighR, 0.2 * de, 0, 0.2 * de); P.r(B.shinL, -0.5 * de, 0, 0); P.r(B.shinR, -0.3 * de, 0, 0);
          ex = dw * 30; exZ = -dm * 20 * de; lam = 30;
          if (t > 0.6) { anim = 'dance_idle'; t = 0; }
          break;
        }
        case 'D_dance_u': {
          var du = sstep(0, 0.05, t) * (1 - sstep(0.36, 0.55, t)), dfp = sin(t * 26) * du;
          P.p(B.root, 0, abs(sin(t * 12)) * 0.14 * du, 0); P.r(B.head, -0.3 * du, 0, 0);
          P.r(B.uArmL, 2.8 * du + dfp * 0.3, 0, -0.9 * du); P.r(B.uArmR, 2.8 * du - dfp * 0.3, 0, 0.9 * du);
          P.r(B.thighL, 0.5 * du, 0, -0.15); P.r(B.thighR, 0.35 * du, 0, 0.15); P.r(B.shinL, -0.8 * du, 0, 0); P.r(B.shinR, -0.6 * du, 0, 0);
          ex = 24 * du; lam = 30;
          if (t > 0.6) { anim = 'dance_idle'; t = 0; }
          break;
        }
        case 'run': {
          var freq = clamp(1.7 + speed * 0.09, 2.3, 4.9);
          ph += dt * TAU * freq;
          s = sin(ph); c = cos(ph); s2 = sin(2 * ph); c2 = cos(2 * ph);
          var amp = 0.62 + 0.4 * speedN;
          P.p(B.hips, 0, (1 - c2) * 0.0375 - 0.012, 0);
          P.r(B.hips, -0.14 - 0.12 * speedN, -s * 0.12, c * 0.05);
          P.r(B.spine, -0.05, s * 0.16, -c * 0.04);
          P.r(B.head, 0.12 + 0.05 * speedN, -s * 0.1, c * 0.03);
          var thL = s * 0.95 * amp, thR = -s * 0.95 * amp;
          var fxL = -(0.22 + 1.2 * max(0, cos(ph - 0.3))) * (0.7 + 0.3 * speedN), fxR = -(0.22 + 1.2 * max(0, -cos(ph - 0.3))) * (0.7 + 0.3 * speedN);
          P.r(B.thighL, thL, 0, -0.03); P.r(B.thighR, thR, 0, 0.03);
          P.r(B.shinL, fxL, 0, 0); P.r(B.shinR, fxR, 0, 0);
          P.r(B.footL, -(thL + fxL) * 0.55 + 0.1, 0, 0); P.r(B.footR, -(thR + fxR) * 0.55 + 0.1, 0, 0);
          P.r(B.uArmL, -s * 0.95 * amp, 0, -0.2); P.r(B.uArmR, s * 0.95 * amp, 0, 0.2);
          P.r(B.fArmL, 0.8 - s * 0.35, 0, 0); P.r(B.fArmR, 0.8 + s * 0.35, 0, 0);
          P.r(B.skirt, 0.02 - 0.07 * speedN + c2 * 0.04, 0, s * 0.05);
          ex = c2 * 26 * (0.3 + speedN); exZ = s * 10 * (0.3 + speedN);
          break;
        }
        case 'jump': {
          var e = sstep(0, 0.18, t);
          P.p(B.hips, 0, 0.02, 0); P.r(B.hips, -0.1, 0, 0); P.r(B.spine, -0.1, 0, 0); P.r(B.head, 0.12, 0, 0);
          P.r(B.thighL, 0.95 * e, 0, -0.06); P.r(B.shinL, -1.35 * e, 0, 0); P.r(B.footL, 0.3, 0, 0);
          P.r(B.thighR, -0.4 * e, 0, 0.06); P.r(B.shinR, -0.7 * e, 0, 0); P.r(B.footR, 0.5, 0, 0);
          P.r(B.uArmL, 2.4 * e + 0.0, 0, -0.55 * e); P.r(B.uArmR, 2.4 * e, 0, 0.55 * e); P.r(B.fArmL, 0.25, 0, 0); P.r(B.fArmR, 0.25, 0, 0);
          P.r(B.skirt, -0.5, 0, 0);
          lam = 18; break;
        }
        case 'fall': {
          var wv = sin(t * 15);
          P.r(B.hips, -0.05, 0, 0); P.r(B.spine, -0.05, 0, 0); P.r(B.head, -0.12, 0, 0);
          P.r(B.thighL, 0.45 + wv * 0.25, 0, -0.1); P.r(B.shinL, -0.5, 0, 0); P.r(B.thighR, 0.25 - wv * 0.25, 0, 0.1); P.r(B.shinR, -0.35, 0, 0);
          P.r(B.footL, 0.5, 0, 0); P.r(B.footR, 0.5, 0, 0);
          P.r(B.uArmL, 2.85 + wv * 0.2, 0, -0.5); P.r(B.uArmR, 2.85 - wv * 0.2, 0, 0.5); P.r(B.fArmL, 0.3, 0, 0); P.r(B.fArmR, 0.3, 0, 0);
          P.r(B.skirt, -0.7, 0, 0);
          lam = 16; break;
        }
        case 'slide': {
          var e2 = sstep(0, 0.12, t);
          P.p(B.hips, 0, -0.27 * e2, 0.0); P.r(B.hips, 1.28 * e2, 0, 0); P.r(B.spine, -0.1, 0, 0); P.r(B.head, -1.15 * e2, 0, 0);
          P.r(B.thighL, 0.05, 0, -0.12); P.r(B.thighR, 0.0, 0, 0.12); P.r(B.shinL, -0.25, 0, 0); P.r(B.shinR, -0.2, 0, 0);
          P.r(B.footL, -0.1, 0, 0); P.r(B.footR, -0.1, 0, 0);
          P.r(B.uArmL, -1.3, 0, -0.5); P.r(B.uArmR, -1.4, 0, 0.5); P.r(B.fArmL, 0.3, 0, 0); P.r(B.fArmR, 0.3, 0, 0);
          P.r(B.skirt, -0.3, 0, 0);
          lam = 20; break;
        }
        case 'stumble': {
          var dk = exp(-t * 2.2), fl = sin(t * 24) * dk, fl2 = sin(t * 19 + 1) * dk;
          var stiff = t < 0.14 ? 1 : 0;
          P.p(B.hips, 0, -0.04 * dk, 0); P.r(B.hips, (stiff ? 0.2 : -0.25) * dk + fl * 0.06, fl2 * 0.2, fl * 0.14);
          P.r(B.spine, 0.1 * dk, fl * 0.2, fl2 * 0.1); P.r(B.head, -0.18 * dk, fl2 * 0.3, fl * 0.12);
          P.r(B.uArmL, 1.6 * dk + fl * 1.3, 0, -0.9 * dk); P.r(B.uArmR, 1.6 * dk - fl * 1.3, 0, 0.9 * dk); P.r(B.fArmL, 0.6 * dk, 0, 0); P.r(B.fArmR, 0.6 * dk, 0, 0);
          P.r(B.thighL, 0.5 * dk + fl2 * 0.9, 0, -0.1); P.r(B.thighR, 0.3 * dk - fl2 * 0.9, 0, 0.1); P.r(B.shinL, -0.7 * dk * (0.5 + 0.5 * fl), 0, 0); P.r(B.shinR, -0.7 * dk * (0.5 - 0.5 * fl), 0, 0);
          P.p(B.browR, 0, 0.06 * (dk > 0.15 ? 1 : dk / 0.15), 0); P.r(B.browR, 0, 0, -0.35); P.p(B.browL, 0, 0.012, 0);
          P.s(B.mouth, 0.6, 1.4, 1);
          ex = fl * 40; exZ = fl2 * 40;
          lam = 26; break;
        }
        case 'cheer': {
          var pump = Math.floor(t * 2.4) % 2;
          s = sin(it * 1.9);
          P.p(B.hips, 0, pump ? -0.015 : 0, 0); P.r(B.spine, pump ? 0.03 : -0.02, 0, 0); P.r(B.head, pump ? 0.06 : -0.04, 0, 0.0);
          P.r(B.uArmR, pump ? 2.35 : 2.75, 0, 0.62); P.r(B.fArmR, pump ? 0.5 : 0.05, 0, 0);
          P.r(B.uArmL, 0.0, 0, -0.1); P.r(B.fArmL, 0.12, 0, 0);
          P.r(B.thighL, 0.0, 0, -0.04); P.r(B.thighR, 0.0, 0, 0.04);
          P.p(B.browL, 0, -0.004, 0); P.p(B.browR, 0, -0.004, 0);
          ex = pump ? -12 : 0;
          lam = 22; break;
        }
        case 'sleigh': {
          var sw = sin(it * 2.2) * 0.02;
          P.p(B.hips, 0, -0.13, 0.0); P.r(B.hips, -0.06 + sw, 0, 0); P.r(B.spine, -0.08, 0, 0); P.r(B.head, 0.1, 0, 0);
          P.r(B.thighL, 1.5, 0, -0.1); P.r(B.thighR, 1.5, 0, 0.1); P.r(B.shinL, -1.5, 0, 0); P.r(B.shinR, -1.5, 0, 0); P.r(B.footL, 0.2, 0, 0); P.r(B.footR, 0.2, 0, 0);
          P.r(B.uArmL, 0.95, 0, -0.2); P.r(B.uArmR, 0.95, 0, 0.2); P.r(B.fArmL, 0.85, 0, 0); P.r(B.fArmR, 0.85, 0, 0);
          P.r(B.skirt, -0.45, 0, 0);
          lam = 12; break;
        }
        case 'dance_idle': {
          var beat = it * 112 / 60, bi = Math.floor(beat), odd = bi % 2 ? 1 : -1, pulse = 1 - sstep(0, 0.3, beat - bi);
          P.p(B.hips, 0, -0.035 * pulse, 0); P.r(B.hips, 0.0, 0, -odd * 0.07); P.r(B.spine, 0.0, odd * 0.12, odd * 0.05);
          P.r(B.head, 0.0, -odd * 0.1, odd * 0.2);
          P.r(B.uArmL, 0.35, 0, -0.35); P.r(B.uArmR, 0.35, 0, 0.35); P.r(B.fArmL, 1.5 - 0.15 * odd, 0, 0); P.r(B.fArmR, 1.5 + 0.15 * odd, 0, 0);
          P.r(B.thighL, odd > 0 ? 0.35 : 0.0, 0, -0.08); P.r(B.thighR, odd > 0 ? 0.0 : 0.35, 0, 0.08); P.r(B.shinL, odd > 0 ? -0.5 : 0, 0, 0); P.r(B.shinR, odd > 0 ? 0 : -0.5, 0, 0);
          P.r(B.skirt, 0, 0, odd * 0.1);
          ex = pulse * -14; exZ = odd * 6;
          lam = 30; break;
        }
        case 'dance_l': case 'dance_r': {
          var m = anim === 'dance_l' ? 1 : -1;   // +1 = move to her left (-x)
          var ee = sstep(0, 0.05, t) * (1 - sstep(0.36, 0.55, t));
          var uO = m > 0 ? B.uArmL : B.uArmR, fO = m > 0 ? B.fArmL : B.fArmR, uI = m > 0 ? B.uArmR : B.uArmL, fI = m > 0 ? B.fArmR : B.fArmL;
          var tO = m > 0 ? B.thighL : B.thighR, tI = m > 0 ? B.thighR : B.thighL, sO = m > 0 ? B.shinL : B.shinR;
          P.p(B.hips, -m * 0.0, -0.02 * ee, 0); P.r(B.hips, 0, m * 0.2 * ee, m * -0.1 * ee); P.r(B.spine, 0, m * 0.3 * ee, m * -0.08 * ee);
          P.r(B.head, 0.0, m * 0.55 * ee, m * -0.18 * ee);
          P.r(uO, 0, 0, -m * 1.55 * ee); P.r(fO, 0.0, 0, 0);
          P.r(uI, 1.35 * ee, 0, m * 0.25 * ee); P.r(fI, 2.0 * ee, 0, 0);
          P.r(tO, 0.25 * ee, 0, -m * 0.42 * ee); P.r(sO, -0.25 * ee, 0, 0); P.r(tI, 0.1 * ee, 0, m * 0.08 * ee);
          P.r(B.skirt, 0, 0, -m * 0.2 * ee);
          ex = -10 * ee; exZ = -m * 22 * ee;
          lam = 34;
          if (t > 0.6) { anim = 'dance_idle'; t = 0; }
          break;
        }
        case 'dance_u': {
          var eu = sstep(0, 0.05, t) * (1 - sstep(0.36, 0.55, t));
          P.p(B.root, 0, 0.1 * sin(clamp(t / 0.5, 0, 1) * PI), 0);
          P.r(B.hips, 0, 0, 0); P.r(B.head, -0.28 * eu, 0, 0); P.r(B.spine, -0.1 * eu, 0, 0);
          P.r(B.uArmL, 2.9 * eu, 0, -0.55 * eu); P.r(B.uArmR, 2.9 * eu, 0, 0.55 * eu);
          P.r(B.thighL, 0.5 * eu, 0, -0.1); P.r(B.thighR, 0.35 * eu, 0, 0.1); P.r(B.shinL, -0.9 * eu, 0, 0); P.r(B.shinR, -0.6 * eu, 0, 0);
          P.r(B.skirt, -0.35 * eu, 0, 0);
          ex = 22 * eu; lam = 34;
          if (t > 0.6) { anim = 'dance_idle'; t = 0; }
          break;
        }
        case 'caught': {
          var tr = sin(it * 38) * 0.012, wb = sin(it * 21);
          P.p(B.hips, 0, -0.02, 0); P.r(B.hips, 0.08, 0, wb * 0.02 + 0.03); P.r(B.spine, 0.05, 0, -0.04); P.r(B.head, 0.04, wb * 0.04, 0.17 + wb * 0.04);
          P.r(B.uArmL, 0.3, 0, -0.55 + tr * 4); P.r(B.uArmR, 0.3, 0, 0.55 - tr * 4); P.r(B.fArmL, 0.9, 0, 0); P.r(B.fArmR, 0.9, 0, 0);
          P.r(B.thighL, 0, 0, -0.05); P.r(B.thighR, 0.0, 0, 0.05); P.p(B.browL, 0, 0.02, 0); P.p(B.browR, 0, 0.02, 0); P.r(B.browL, 0, 0, 0.3); P.r(B.browR, 0, 0, -0.3);
          P.s(B.eyeL, 1.08, 1.08, 1); P.s(B.eyeR, 1.08, 1.08, 1);
          ex = tr * 200; lam = 16; break;
        }
        default: {   // idle: deadpan, sighs, side-eyes, taps a foot
          var cyc = it % 12, br = sin(it * 1.8);
          var se = envw(cyc, 3.3, 3.9, 5.8, 6.4), tap = envw(cyc, 0.6, 1.1, 3.0, 3.4);
          var inh = sstep(7.2, 8.2, cyc) * (1 - sstep(8.25, 8.4, cyc)), exh = sstep(8.25, 8.5, cyc) * (1 - sstep(8.5, 10.4, cyc));
          P.p(B.hips, 0, br * 0.006 - 0.008, 0); P.r(B.hips, 0, sin(it * 0.5) * 0.04, sin(it * 0.7) * 0.015);
          P.r(B.spine, 0.06 + br * 0.012 - 0.12 * inh + 0.1 * exh, 0, 0);
          P.r(B.head, 0.1 - 0.2 * inh + 0.2 * exh + 0.03 * br, 0.55 * se, 0.06 * se);
          P.p(B.eyeL, -0.012 * se, 0, 0.0); P.p(B.eyeR, -0.012 * se, 0, 0);
          P.r(B.uArmL, 0.03 + 0.03 * br, 0, -0.07 - 0.18 * inh + 0.05 * exh); P.r(B.uArmR, 0.03 - 0.03 * br, 0, 0.07 + 0.18 * inh - 0.05 * exh);
          P.p(B.uArmL, 0, 0.025 * inh, 0); P.p(B.uArmR, 0, 0.025 * inh, 0);
          P.r(B.fArmL, 0.12, 0, 0); P.r(B.fArmR, 0.12, 0, 0);
          P.r(B.thighR, 0.06 * tap, 0, 0.03); P.r(B.thighL, 0, 0, -0.03);
          P.r(B.footR, 0.38 * tap * max(0, sin(it * 13)), 0, 0);
          P.p(B.browL, 0, 0.008 * exh - 0.004, 0); P.p(B.browR, 0, 0.008 * exh - 0.004, 0);
          ex = 0; lam = 9; break;
        }
      }
      // ---------------------------------------------------- face
      blinkT -= dt;
      if (blinkT <= 0 && blinkClose <= 0) { blinkClose = 0.13; blinkT = 2.2 + rnd() * 3.5; }
      var bl = 1, dOpen = 1;
      if (blinkClose > 0) { blinkClose -= dt; var bp = 1 - abs(blinkClose / 0.13 * 2 - 1); bl = 1 - 0.93 * clamp(bp * 1.6, 0, 1); }
      if (isD && (anim === 'caught' || anim === 'cheer')) dOpen = 0;
      var wantSmile = isD || smileOn || anim === 'caught';
      smileV += ((wantSmile ? 1 : 0) - smileV) * (1 - exp(-dt * 20));
      // ---------------------------------------------------- big head / giant / squash
      headS += ((bigHead ? 1.85 : 1) - headS) * (1 - exp(-dt * 9));
      giantS += ((giant ? 1.9 : 1) - giantS) * (1 - exp(-dt * 7));
      P.s(B.head, headS, headS, headS);
      if (headS > 1.001) { var ih = 1 / headS; P.s(B.pL0, ih, ih, ih); P.s(B.pR0, ih, ih, ih); }
      // ---------------------------------------------------- spring chains
      var leanX = C[B.hips * 9] + C[B.spine * 9] + C[B.head * 9], leanZ = C[B.hips * 9 + 2] + C[B.spine * 9 + 2] + C[B.head * 9 + 2];
      var stream = speedN * 0.5 + (anim === 'sleigh' ? 0.7 : 0) + (anim === 'run' ? 0.05 : 0), flare = clamp(-vy * 0.07, 0, 0.7) + ((anim === 'fall' || anim === 'jump') ? 0.18 : 0) + (anim === 'slide' ? 0.0 : 0);
      var exA = az * 0.5 + ex, exL = -ax * 0.5 + exZ;
      var fz = ay * -0.0;
      chPL.step(dt, exA, exL, -leanX * 0.85 - stream, -leanZ * 0.8 - flare, -stream * 0.3, 0); chPL.write(P, idPL);
      chPR.step(dt, exA, exL, -leanX * 0.85 - stream, -leanZ * 0.8 + flare, -stream * 0.3, 0); chPR.write(P, idPR);
      chSk.step(dt, exA * 0.7, exL * 0.7, 0, 0, 0, 0); chSk.write(P, idSk, 0.8);
      if (hatActive) { chHat.step(dt, exA * 0.8, exL * 0.8, -leanX * 0.5 - stream * 0.4, 0, -0.25 - stream * 0.2, 0); chHat.write(P, idHat); }
      if (scarfActive) { chScarf.step(dt, exA, exL + sin(it * 9) * 8 * speedN, -0.2 - stream * 1.1, 0.05, -0.25, 0.0); chScarf.write(P, idScarf); }
      if (capeActive) { chCape.step(dt, exA * 0.7, exL * 0.7, -0.1 - stream * 0.9 - leanX * 0.5, 0, -0.15, 0); chCape.write(P, idCape); }
      if (isD) {
        chDL.step(dt, exA * 0.9, exL * 0.9 + sin(it * 5) * 3, -leanX * 0.4 - stream * 0.45, -leanZ * 0.3 - flare * 0.6, -0.1, 0); chDL.write(P, idDL);
        chDR.step(dt, exA * 0.9, exL * 0.9 + sin(it * 5 + 1) * 3, -leanX * 0.4 - stream * 0.45, -leanZ * 0.3 + flare * 0.6, -0.1, 0); chDR.write(P, idDR);
      }
      // ---------------------------------------------------- go
      P.apply(dt, lam, bones, def.rest);
      // squash & stretch spring (overrides the root scale)
      sqv += (-sq * 190 - sqv * 15) * dt; sq += sqv * dt; sq = clamp(sq, -0.35, 0.3);
      bones[B.root].scale.set(1 - sq * 0.5, 1 + sq, 1 - sq * 0.5);
      // face overrides (snappy)
      bones[B.eyeL].scale.y = bones[B.eyeR].scale.y = bl * (anim === 'caught' ? 1.08 : 1);
      if (isD && dOpen === 0) bones[B.eyeL].scale.y = bones[B.eyeR].scale.y = 0.2;
      var mS = 1 - smileV;
      bones[B.mouth].scale.set(max(0.001, mS), max(0.001, mS), 1);
      var sm = bones[B.smile]; var sv = max(0.001, smileV);
      if (isD) { var op = (anim === 'jump' || anim === 'cheer' || anim === 'dance_u' || anim === 'caught') ? 1.3 : 1; sm.scale.set(sv * (1 + 0.04 * sin(it * 9)) * (1 + 0.1 * (op - 1)), sv * (op + 0.06 * sin(it * 11 + 1)), 1); sm.rotation.z = 0; }
      else { sm.scale.set(sv * (1 + 0.1 * sin(it * 13)), sv * (1 + 0.12 * sin(it * 17 + 1)), 1);
      sm.rotation.z = smileV * 0.07 * sin(it * 23); }
      inner.scale.setScalar(giantS * baseS);
      // umbrella shield / parasol
      umbV += ((umbOn ? 1 : 0) - umbV) * (1 - exp(-dt * (umbOn ? 14 : 22)));
      if (umbGroup) {
        umbGroup.visible = umbV > 0.02;
        if (umbGroup.visible) {
          var us = easeBack(umbV), bobU = sin(it * 2.4) * 0.03;
          umbGroup.scale.set(us, us * (0.7 + 0.3 * umbV), us); umbGroup.position.set(0, 1.78 + bobU, 0.0); umbGroup.rotation.y = it * 0.6; umbGroup.rotation.x = sin(it * 1.7) * 0.03;
        }
      }
      parV += ((parOn ? 1 : 0) - parV) * (1 - exp(-dt * 12));
      if (parGroup) {
        parGroup.visible = parV > 0.02;
        if (parGroup.visible) { var ps2 = easeBack(parV); parGroup.scale.set(ps2, ps2, ps2); parGroup.rotation.set(0.45 + sin(it * 1.3) * 0.04, it * 0.9, -0.5); }
      }
      if (flick) { flickT += dt; var vis = (Math.floor(flickT * 14) % 2) === 0; for (i = 0; i < rig.meshes.length; i++) rig.meshes[i].visible = vis && !(rig.meshes[i] === mGlow && !(outfitGeo(outfit).glow)); }
      touchRig(rig);
    }
    function easeBack(v) { return v < 1 ? 1 - Math.pow(1 - v, 3) + (v > 0.7 ? sin((v - 0.7) / 0.3 * PI) * 0.06 : 0) : 1; }

    var F = {
      object3d: outer, height: 1.5 * baseS, rig: rig, character: isD ? 'delilah' : 'florence',
      play: function (name) { setAnim(name); },
      update: update,
      setOutfit: function (id) { if (isD) return; if (id !== outfit) ensureOutfit(id); },
      getOutfit: function () { return outfit; },
      setGhost: function (on) {
        ghost = !!on; var mt = bodyMat(ghost);
        if (mBody) mBody.material = mt; if (mOut) mOut.material = mt; if (mGlow) mGlow.material = ghost ? mt : glowMat();
        for (var k = 0; k < rig.meshes.length; k++) rig.meshes[k].castShadow = !ghost;
      },
      setBigHead: function (on) { bigHead = !!on; },
      setGiant: function (on) { giant = !!on; },
      setSmile: function (on) { if (!isD) smileOn = !!on; },
      setUmbrella: function (on) { if (on && !umbGroup) buildUmb(); umbOn = !!on; if (!on && !umbGroup) umbV = 0; },
      setParasol: function (on) { if (on && !parGroup) buildPar(); parOn = !!on; },
      setBlink: function (on) {
        flick = !!on; flickT = 0;
        if (!flick) for (var k = 0; k < rig.meshes.length; k++) rig.meshes[k].visible = true;
        if (!flick && mGlow && !outfitGeo(outfit).glow) mGlow.visible = false;
      },
      squash: function (v) { sqv += v; },
      anim: function () { return anim; },
      dispose: function () { rig.skeleton.dispose(); if (parGroup) parGroup.parent && parGroup.parent.remove(parGroup); if (outer.parent) outer.parent.remove(outer); }
    };
    F.play(opts.anim || 'idle');
    update(0.016, 0);
    return F;
  };

  /* ================================================================== COIN + BLOB SHADOW */
  var _coinG = null, _coinM = null, _shadowM = null;
  function dropDegenerate(g) {
    var P = g.attributes.position.array, N = g.attributes.normal.array, C = g.attributes.color.array, keep = [], f, F = P.length / 9;
    for (f = 0; f < F; f++) {
      var o = f * 9, ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2], vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
      var cx = uy * vz - uz * vy, cy2 = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      if (cx * cx + cy2 * cy2 + cz * cz > 1e-10) keep.push(f);
    }
    function pick(src) { var out = new Float32Array(keep.length * 9); for (var i = 0; i < keep.length; i++) for (var k = 0; k < 9; k++) out[i * 9 + k] = src[keep[i] * 9 + k]; return out; }
    var out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pick(P), 3)); out.setAttribute('normal', new THREE.BufferAttribute(pick(N), 3)); out.setAttribute('color', new THREE.BufferAttribute(pick(C), 3));
    return out;
  }
  function buildCoin() {
    // lathe around Y (faces at y = +-0.04) then stood up so the faces point -Z / +Z. ~120 triangles.
    var g = lat([[0, 0.04], [0.31, 0.04], [0.38, 0.053], [0.38, -0.053], [0.31, -0.04], [0, -0.04]], 12, 0x15101e, null, [PI / 2, 0, 0]);
    facePaint(g, function (x, y, z) { return sqrt(x * x + y * y) > 0.3 ? 0xdfe3f2 : 0x15101e; });
    vPaint(g, function (x, y, z, nx, ny, nz, c) { var r = sqrt(x * x + y * y); if (r > 0.29) { c[0] *= 1.5; c[1] *= 1.5; c[2] *= 1.6; } else { c[0] += 0.008; c[2] += 0.03; } });
    g = dropDegenerate(g);
    var bat = [[0, 0.07], [0.03, 0.105], [0.06, 0.07], [0.13, 0.085], [0.2, 0.04], [0.15, -0.015], [0.1, -0.07], [0, -0.04]];
    var outline = [], i2;
    for (i2 = 0; i2 < bat.length; i2++) outline.push(bat[i2]);
    for (i2 = bat.length - 2; i2 >= 1; i2--) outline.push([-bat[i2][0], bat[i2][1]]);
    var f1 = shp(outline, 0xc9a6ff, [0, 0, -0.046], [0, PI, 0], 1.3, true), f2 = shp(outline, 0xc9a6ff, [0, 0, 0.046], null, 1.3, true);
    boost(f1, 1.9); boost(f2, 1.9);
    return G.merge([g, f1, f2]);
  }
  Object.defineProperty(A, 'coinGeometry', { get: function () { return _coinG || (_coinG = buildCoin()); }, enumerable: true });
  Object.defineProperty(A, 'coinMaterial', {
    get: function () { return _coinM || (_coinM = M.vc({ emissive: 0x3a1670, emissiveIntensity: 0.28, rim: 0.8, rimColor: 0xc9a0ff, vcGlow: 0.12 })); }, enumerable: true
  });
  A.makeBlobShadow = function () {
    if (!_shadowM) {
      var m = new THREE.MeshBasicMaterial({ color: 0x000000, map: M.softTex(), transparent: true, opacity: 0.55, depthWrite: false });
      m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; m.fog = false;
      _shadowM = M.patch(m, {});
    }
    var g = new THREE.PlaneGeometry(1.2, 1.2); g.rotateX(-PI / 2);
    var mesh = new THREE.Mesh(g, _shadowM); mesh.position.y = 0.025; mesh.castShadow = false; mesh.receiveShadow = false; mesh.renderOrder = 1; mesh.name = 'blobShadow';
    return mesh;
  };

  /* ================================================================== PARTICLES */
  var ATLAS = null, _sz2 = new THREE.Vector2();
  function atlasTex() {
    if (ATLAS) return ATLAS;
    var cv = document.createElement('canvas'); cv.width = 256; cv.height = 192;
    var x = cv.getContext('2d');
    function cell(i, fn) { x.save(); x.translate((i % 4) * 64 + 32, Math.floor(i / 4) * 64 + 32); fn(); x.restore(); }
    function halo(r, a) { var g = x.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, 'rgba(255,255,255,' + a + ')'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(-32, -32, 64, 64); }
    cell(0, function () { var g = x.createRadialGradient(0, 0, 0, 0, 0, 30); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.75)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(-32, -32, 64, 64); });
    cell(1, function () {
      halo(30, 0.35); x.fillStyle = '#fff'; x.beginPath();
      for (var i = 0; i < 10; i++) { var r = i % 2 ? 11 : 27, a = -PI / 2 + i * PI / 5; x.lineTo(cos(a) * r, sin(a) * r); }
      x.closePath(); x.fill();
    });
    cell(2, function () {
      x.strokeStyle = '#fff'; x.lineCap = 'round'; x.lineWidth = 3.4;
      for (var i = 0; i < 6; i++) { x.save(); x.rotate(i * PI / 3); x.beginPath(); x.moveTo(0, 0); x.lineTo(0, -26); x.moveTo(0, -15); x.lineTo(-8, -22); x.moveTo(0, -15); x.lineTo(8, -22); x.stroke(); x.restore(); }
      halo(14, 0.7);
    });
    cell(3, function () {
      var g = x.createLinearGradient(0, -26, 0, 26); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(150,150,150,1)');
      x.fillStyle = g; x.beginPath(); x.moveTo(0, -27); x.bezierCurveTo(22, -14, 18, 16, 0, 27); x.bezierCurveTo(-18, 16, -22, -14, 0, -27); x.fill();
      x.strokeStyle = 'rgba(255,255,255,0.9)'; x.lineWidth = 1.6; x.beginPath(); x.moveTo(0, -20); x.lineTo(0, 20); x.stroke();
    });
    function bat(up) {
      x.fillStyle = '#fff'; x.beginPath(); x.ellipse(0, 3, 5.5, 9, 0, 0, TAU); x.fill();
      x.beginPath(); x.arc(0, -8, 5, 0, TAU); x.fill(); x.beginPath(); x.moveTo(-4.5, -11); x.lineTo(-4, -18); x.lineTo(-1, -12); x.moveTo(4.5, -11); x.lineTo(4, -18); x.lineTo(1, -12); x.fill();
      for (var s = -1; s <= 1; s += 2) {
        x.beginPath(); x.moveTo(s * 4, -2);
        if (up) { x.lineTo(s * 14, -18); x.lineTo(s * 28, -24); x.lineTo(s * 25, -12); x.lineTo(s * 21, -15); x.lineTo(s * 17, -6); x.lineTo(s * 12, -9); x.lineTo(s * 6, 4); }
        else { x.lineTo(s * 16, -4); x.lineTo(s * 29, 8); x.lineTo(s * 24, 10); x.lineTo(s * 21, 15); x.lineTo(s * 15, 9); x.lineTo(s * 11, 14); x.lineTo(s * 6, 5); }
        x.closePath(); x.fill();
      }
    }
    cell(4, function () { bat(true); }); cell(5, function () { bat(false); });
    cell(6, function () {
      halo(18, 0.5); x.fillStyle = '#fff'; x.beginPath(); x.moveTo(0, -30); x.quadraticCurveTo(2, -2, 30, 0); x.quadraticCurveTo(2, 2, 0, 30); x.quadraticCurveTo(-2, 2, -30, 0); x.quadraticCurveTo(-2, -2, 0, -30); x.fill(); halo(7, 1);
    });
    cell(7, function () {
      var pts = [[0, 0, 22], [-12, 6, 15], [12, 5, 16], [-5, -10, 14], [8, -9, 13]];
      for (var i = 0; i < pts.length; i++) { var p = pts[i], g = x.createRadialGradient(p[0], p[1], 0, p[0], p[1], p[2]); g.addColorStop(0, 'rgba(255,255,255,0.75)'); g.addColorStop(0.7, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(-32, -32, 64, 64); }
    });
    cell(8, function () { x.fillStyle = '#fff'; x.fillRect(-16, -9, 32, 18); x.fillStyle = 'rgba(0,0,0,0.12)'; x.fillRect(-16, -9, 32, 6); });
    cell(9, function () { x.strokeStyle = '#fff'; x.lineWidth = 5; x.beginPath(); x.arc(0, 0, 24, 0, TAU); x.stroke(); halo(30, 0.15); });
    cell(10, function () {
      x.fillStyle = '#fff'; x.beginPath(); x.moveTo(0, -26); x.bezierCurveTo(16, -4, 18, 8, 0, 18); x.bezierCurveTo(-18, 8, -16, -4, 0, -26); x.fill();
    });
    cell(11, function () { x.fillStyle = '#fff'; x.beginPath(); x.arc(0, 0, 20, 0, TAU); x.fill(); x.fillStyle = 'rgba(0,0,0,0.0)'; halo(30, 0.2); });
    ATLAS = M.tex(cv, { linear: true, mipmaps: false });
    ATLAS.flipY = false; ATLAS.needsUpdate = true;
    return ATLAS;
  }
  var PS_VERT = [
    'attribute vec4 aCol;', 'attribute vec4 aPar;', 'uniform float uScale;', 'varying vec4 vCol;', 'varying vec2 vRS;',
    'void main() {',
    '  vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  gl_PointSize = clamp( aPar.x * uScale / max( 0.3, -mvPosition.z ), 0.0, 400.0 );',
    '  vCol = aCol; vRS = aPar.yz;',
    '}'
  ].join('\n');
  var PS_FRAG = [
    'uniform sampler2D uTex;', 'varying vec4 vCol;', 'varying vec2 vRS;',
    'void main() {',
    '  vec2 uv = gl_PointCoord - 0.5; float c = cos( vRS.x ), s = sin( vRS.x );',
    '  uv = vec2( c * uv.x - s * uv.y, s * uv.x + c * uv.y ) + 0.5;',
    '  if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) discard;',
    '  float id = floor( vRS.y + 0.5 ); vec2 cell = vec2( mod( id, 4.0 ), floor( id / 4.0 ) );',
    '  vec4 t = texture2D( uTex, ( cell + uv ) * vec2( 0.25, 0.3333333 ) );',
    '  float a = vCol.a * t.a; if ( a < 0.01 ) discard;',
    '  gl_FragColor = vec4( vCol.rgb * t.rgb, a );',
    '}'
  ].join('\n');

  /* pooled particle system: ring buffer, zero allocation per spawn */
  function PS(n, additive) {
    var self = this;
    this.n = n; this.cur = 0; this.add = additive;
    this.pos = new Float32Array(n * 3); this.col = new Float32Array(n * 4); this.par = new Float32Array(n * 4);
    this.vel = new Float32Array(n * 3); this.life = new Float32Array(n); this.max = new Float32Array(n);
    this.s0 = new Float32Array(n); this.s1 = new Float32Array(n); this.c0 = new Float32Array(n * 3); this.c1 = new Float32Array(n * 3);
    this.a0 = new Float32Array(n); this.grav = new Float32Array(n); this.drag = new Float32Array(n); this.spin = new Float32Array(n);
    this.shape = new Float32Array(n); this.mode = new Float32Array(n); this.ph = new Float32Array(n); this.ang = new Float32Array(n); this.rad = new Float32Array(n); this.hgt = new Float32Array(n);
    this.rot = new Float32Array(n);
    // spawn template
    this.r0 = 1; this.g0 = 1; this.b0 = 1; this.r1 = 1; this.g1 = 1; this.b1 = 1; this.alpha = 1; this.gravity = 0; this.dragv = 0; this.spinv = 0; this.modev = 0; this.twinkle = 0;
    this.fx = 0; this.fy = 0; this.fz = 0; this.alive = 0;
    var geo = this.geometry = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3); this.aCol = new THREE.BufferAttribute(this.col, 4); this.aPar = new THREE.BufferAttribute(this.par, 4);
    this.aPos.setUsage(THREE.DynamicDrawUsage); this.aCol.setUsage(THREE.DynamicDrawUsage); this.aPar.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos); geo.setAttribute('aCol', this.aCol); geo.setAttribute('aPar', this.aPar);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    this.uScale = { value: 400 };
    var mat = this.material = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: atlasTex() }, uScale: this.uScale }, vertexShader: PS_VERT, fragmentShader: PS_FRAG,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    M.patch(mat, {});
    var pts = this.object3d = new THREE.Points(geo, mat);
    pts.frustumCulled = false; pts.renderOrder = 5;
    pts.onBeforeRender = function (renderer, scene, camera) { renderer.getDrawingBufferSize(_sz2); self.uScale.value = _sz2.y * 0.5 * camera.projectionMatrix.elements[5]; };
    for (var i = 0; i < n; i++) this.par[i * 4] = 0;
  }
  /* colours: start/end sRGB hex with HDR intensity multipliers */
  PS.prototype.colors = function (h0, k0, h1, k1) {
    var a = U.color(h0), b = U.color(h1 === undefined ? h0 : h1);
    k1 = k1 === undefined ? k0 : k1;
    this.r0 = a.r * k0; this.g0 = a.g * k0; this.b0 = a.b * k0; this.r1 = b.r * k1; this.g1 = b.g * k1; this.b1 = b.b * k1;
    return this;
  };
  PS.prototype.look = function (alpha, gravity, drag, spin, twinkle) { this.alpha = alpha; this.gravity = gravity; this.dragv = drag; this.spinv = spin; this.twinkle = twinkle || 0; return this; };
  PS.prototype.spawn = function (x, y, z, vx, vy, vz, life, s0, s1, shape) {
    var i = this.cur; this.cur = (i + 1) % this.n;
    var o = i * 3;
    this.pos[o] = x; this.pos[o + 1] = y; this.pos[o + 2] = z; this.vel[o] = vx; this.vel[o + 1] = vy; this.vel[o + 2] = vz;
    this.life[i] = life; this.max[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.shape[i] = shape;
    this.c0[o] = this.r0; this.c0[o + 1] = this.g0; this.c0[o + 2] = this.b0; this.c1[o] = this.r1; this.c1[o + 1] = this.g1; this.c1[o + 2] = this.b1;
    this.a0[i] = this.alpha; this.grav[i] = this.gravity; this.drag[i] = this.dragv; this.spin[i] = (Math.random() - 0.5) * 2 * this.spinv;
    this.rot[i] = Math.random() * TAU; this.mode[i] = this.modev; this.ph[i] = Math.random() * 100;
    this.par[i * 4] = s0; this.col[i * 4 + 3] = 0.001;
    return i;
  };
  PS.prototype.update = function (dt, scroll) {
    var n = this.n, P = this.pos, V = this.vel, L = this.life, MX = this.max, C = this.col, R = this.par, i, o, k, a, sz, alive = 0;
    scroll = scroll || 0;
    for (i = 0; i < n; i++) {
      if (L[i] <= 0) { if (R[i * 4] !== 0) { R[i * 4] = 0; C[i * 4 + 3] = 0; } continue; }
      L[i] -= dt; if (L[i] <= 0) { R[i * 4] = 0; C[i * 4 + 3] = 0; continue; }
      alive++;
      o = i * 3; k = 1 - L[i] / MX[i];
      if (this.mode[i] === 1) {            // follow: orbit around the anchor
        this.ang[i] += this.spin[i] * dt * 0.5 + dt * 1.8;
        var an = this.ang[i], rr = this.rad[i];
        var tx = this.fx + cos(an) * rr, ty = this.fy + this.hgt[i] + sin(an * 2.0 + this.ph[i]) * 0.18, tz = this.fz + 1.1 + sin(an) * rr * 0.8;
        P[o] += (tx - P[o]) * (1 - exp(-dt * 5)); P[o + 1] += (ty - P[o + 1]) * (1 - exp(-dt * 5)); P[o + 2] += (tz - P[o + 2]) * (1 - exp(-dt * 5));
      } else {
        if (this.drag[i] > 0) { var dm = exp(-this.drag[i] * dt); V[o] *= dm; V[o + 1] *= dm; V[o + 2] *= dm; }
        V[o + 1] -= this.grav[i] * dt;
        P[o] += V[o] * dt; P[o + 1] += V[o + 1] * dt; P[o + 2] += (V[o + 2] + scroll) * dt;
      }
      this.rot[i] += this.spin[i] * dt;
      sz = this.s0[i] + (this.s1[i] - this.s0[i]) * k;
      a = this.a0[i] * sstep(0, 0.12, k) * (1 - sstep(0.55, 1, k));
      if (this.twinkle > 0) a *= 1 - this.twinkle + this.twinkle * (0.5 + 0.5 * sin(this.ph[i] + k * 40));
      C[i * 4] = this.c0[o] + (this.c1[o] - this.c0[o]) * k; C[i * 4 + 1] = this.c0[o + 1] + (this.c1[o + 1] - this.c0[o + 1]) * k; C[i * 4 + 2] = this.c0[o + 2] + (this.c1[o + 2] - this.c0[o + 2]) * k;
      C[i * 4 + 3] = a; R[i * 4] = sz > 0.0005 ? sz : 0.0005; R[i * 4 + 1] = this.rot[i]; R[i * 4 + 2] = this.shape[i];
    }
    this.alive = alive;
    this.aPos.needsUpdate = true; this.aCol.needsUpdate = true; this.aPar.needsUpdate = true;
  };
  PS.prototype.dispose = function () { this.geometry.dispose(); this.material.dispose(); };

  /* ================================================================== FX (pooled: 2 particle draw calls + 1 ring/wall draw call) */
  var RING_VERT = [
    'attribute float aK;', 'uniform float uR;', 'uniform float uW;', 'uniform float uH;', 'varying float vK;',
    'void main() {',
    '  vK = aK;',
    '  float R = uR - ( aK < 0.5 ? uW : 0.0 );',
    '  float y = aK < 1.5 ? 0.25 : 0.25 + ( aK - 2.0 ) * uH;',
    '  vec3 q = vec3( position.x * R, y, position.z * R );',
    '  vec4 mvPosition = modelViewMatrix * vec4( q, 1.0 );',
    '  gl_Position = projectionMatrix * mvPosition;',
    '}'
  ].join('\n');
  var RING_FRAG = [
    'uniform float uFade;', 'varying float vK;',
    'void main() {',
    '  float a, w;',
    '  if ( vK < 1.5 ) { w = clamp( vK, 0.0, 1.0 ); a = w * w * w; gl_FragColor = vec4( mix( vec3( 0.55, 0.25, 1.0 ), vec3( 1.0, 0.95, 1.0 ), w ) * 3.2, a * uFade ); }',
    '  else { w = clamp( 3.0 - vK, 0.0, 1.0 ); a = w * w * 0.55; gl_FragColor = vec4( vec3( 0.55, 0.3, 1.0 ) * 2.4, a * uFade ); }',
    '}'
  ].join('\n');
  function buildRingGeo() {
    var seg = 72, pos = [], ak = [], idx = [], i, a;
    for (i = 0; i <= seg; i++) { a = i / seg * TAU; var cx = cos(a), sz = sin(a); pos.push(cx, 0, sz, cx, 0, sz, cx, 0, sz, cx, 0, sz); ak.push(0, 1, 2, 3); }
    for (i = 0; i < seg; i++) { var b = i * 4, c = b + 4; idx.push(b, b + 1, c, b + 1, c + 1, c); idx.push(b + 2, b + 3, c + 2, b + 3, c + 3, c + 2); }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aK', new THREE.Float32BufferAttribute(ak, 1)); g.setIndex(idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    return g;
  }

  A.createFX = function () {
    var alphaPS = new PS(1100, false), addPS = new PS(1000, true), group = new THREE.Group(), scroll = 0;
    group.name = 'FX'; group.add(alphaPS.object3d); group.add(addPS.object3d);
    var ringMat = new THREE.ShaderMaterial({
      uniforms: { uR: { value: 1 }, uW: { value: 2 }, uH: { value: 1.6 }, uFade: { value: 0 } }, vertexShader: RING_VERT, fragmentShader: RING_FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending
    });
    M.patch(ringMat, {});
    var ring = new THREE.Mesh(buildRingGeo(), ringMat); ring.visible = false; ring.frustumCulled = false; ring.renderOrder = 6; group.add(ring);
    var ringT = 99, ringDur = 0.6, rnd = Math.random;
    var W = { x: 0, y: 0, z: 0 };
    function R(a, b) { return a + (b - a) * rnd(); }
    var PAL = [0xffd24a, 0xff4f8b, 0x9bd8ff, 0x7dff9a, 0xc27bff, 0xffffff];
    var CONF = [0xe53935, 0xffc83d, 0x1fae6a, 0x9bd8ff, 0xc2185b, 0xf4efe6, 0xff7a1a];

    function burst(kind, p, o) {
      o = o || {}; var sc = o.scale || 1, cn = o.count || 1, i, n, x = p.x, y = p.y, z = p.z, a, sp, h;
      switch (kind) {
        case 'coin':
          addPS.colors(0xffd24a, 3.2, 0xff9a2a, 1.2).look(1, 2, 2.5, 3, 0.4); n = Math.round(9 * cn);
          for (i = 0; i < n; i++) { a = rnd() * TAU; sp = R(1.2, 3.4) * sc; addPS.spawn(x, y, z, cos(a) * sp, R(0.5, 2.8) * sc, sin(a) * sp * 0.6, R(0.3, 0.55), R(0.2, 0.3) * sc, 0.02, 6); }
          addPS.colors(0xb48cff, 2.4, 0x6a3ab0, 0.6).look(0.9, 0, 3, 0, 0);
          for (i = 0; i < 3; i++) addPS.spawn(x, y, z, R(-0.6, 0.6), R(0.2, 1.2), R(-0.4, 0.4), 0.4, 0.35 * sc, 0.08, 0);
          break;
        case 'stumble':
          addPS.colors(o.color || 0xffe066, 2.6, 0xff9a2a, 1.2).look(1, 0, 0.9, 6, 0.3); n = Math.round(6 * cn);
          for (i = 0; i < n; i++) { a = i / n * TAU + rnd() * 0.5; addPS.spawn(x + cos(a) * 0.3 * sc, y + 0.25, z + sin(a) * 0.3 * sc, cos(a) * 1.6 * sc, R(1.4, 2.6) * sc, sin(a) * 1.6 * sc, R(0.7, 1.0), R(0.34, 0.46) * sc, 0.12, 1); }
          alphaPS.colors(0xf4efe6, 1, 0xc8c0e0, 1).look(0.7, -0.5, 2.2, 1, 0); n = Math.round(6 * cn);
          for (i = 0; i < n; i++) { a = rnd() * TAU; alphaPS.spawn(x, y - 0.3, z, cos(a) * 1.6, R(0.4, 1.4), sin(a) * 1.6, 0.5, 0.2 * sc, 0.6 * sc, 7); }
          break;
        case 'poof':
          alphaPS.colors(o.color || 0xf0e8fb, 1, 0xb8aed6, 1).look(0.75, -0.4, 2.6, 1.2, 0); n = Math.round(9 * cn);
          for (i = 0; i < n; i++) { a = rnd() * TAU; sp = R(0.6, 2.2) * sc; alphaPS.spawn(x, y + 0.1, z, cos(a) * sp, R(0.3, 1.5), sin(a) * sp, R(0.5, 0.85), R(0.25, 0.4) * sc, R(0.8, 1.3) * sc, 7); }
          break;
        case 'confetti':
          n = Math.round(46 * cn);
          for (i = 0; i < n; i++) {
            a = rnd() * TAU; sp = R(1.5, 5.5) * sc; h = CONF[(rnd() * CONF.length) | 0];
            alphaPS.colors(o.color || h, 1.5, o.color || h, 1.1).look(1, 6.2, 1.1, 14, 0);
            alphaPS.spawn(x, y, z, cos(a) * sp, R(3.5, 8) * sc, sin(a) * sp, R(1.4, 2.3), R(0.12, 0.2) * sc, R(0.1, 0.16) * sc, 8);
          }
          break;
        case 'snow':
          alphaPS.colors(0xeaf5ff, 1.15, 0xcfe3ff, 1).look(0.9, -0.8, 1.6, 2, 0); n = Math.round(15 * cn);
          for (i = 0; i < n; i++) { a = rnd() * TAU; sp = R(0.4, 2.2) * sc; alphaPS.spawn(x, y + 0.1, z, cos(a) * sp, R(0.8, 2.6), sin(a) * sp, R(0.8, 1.4), R(0.14, 0.26) * sc, R(0.06, 0.16) * sc, rnd() < 0.45 ? 2 : 0); }
          break;
        case 'splash':
          alphaPS.colors(o.color || 0xb8e4ff, 1.5, 0x6fb4e8, 1.1).look(0.95, 13, 0.4, 2, 0); n = Math.round(16 * cn);
          for (i = 0; i < n; i++) { a = rnd() * TAU; sp = R(0.5, 2.2) * sc; alphaPS.spawn(x, y, z, cos(a) * sp, R(3, 5.4) * sc, sin(a) * sp, R(0.5, 0.85), R(0.16, 0.24) * sc, 0.07, 10); }
          alphaPS.colors(0xe8f6ff, 1.2, 0xb8e4ff, 1).look(0.6, -0.2, 2, 1, 0);
          for (i = 0; i < 4; i++) { a = rnd() * TAU; alphaPS.spawn(x, y + 0.05, z, cos(a) * 1.1, 0.5, sin(a) * 1.1, 0.5, 0.2 * sc, 0.7 * sc, 7); }
          break;
        case 'bats':
          alphaPS.colors(0x2b1b46, 1.6, 0x1a1030, 1).look(1, -1.2, 0.5, 0, 0); n = Math.round(9 * cn);
          for (i = 0; i < n; i++) { a = rnd() * TAU; sp = R(2.2, 5.2) * sc; var ix = alphaPS.spawn(x, y, z, cos(a) * sp, R(1.5, 4.0) * sc, sin(a) * sp, R(1.1, 1.6), R(0.4, 0.55) * sc, R(0.5, 0.7) * sc, 4); alphaPS.rot[ix] = 0; alphaPS.spin[ix] = 0; }
          addPS.colors(0xc27bff, 2.2, 0x6a3ab0, 0.8).look(0.9, 0, 2, 0, 0.3);
          for (i = 0; i < 6; i++) { a = rnd() * TAU; addPS.spawn(x, y, z, cos(a) * 2, R(0.5, 2), sin(a) * 2, 0.6, 0.2 * sc, 0.0, 6); }
          break;
        case 'sparkle':
          addPS.colors(o.color || 0xfff2c0, 3.4, 0xffc83d, 1.4).look(1, -0.4, 1.5, 2.5, 0.5); n = Math.round(12 * cn);
          for (i = 0; i < n; i++) { a = rnd() * TAU; sp = R(0.1, 0.8) * sc; addPS.spawn(x + R(-0.45, 0.45) * sc, y + R(-0.3, 0.5) * sc, z + R(-0.45, 0.45) * sc, cos(a) * sp, R(0.1, 0.9), sin(a) * sp, R(0.55, 1.0), R(0.2, 0.42) * sc, 0.03, 6); }
          break;
        case 'smoke':
          alphaPS.colors(o.color || 0x4a3d5e, 1, 0x241a34, 1).look(0.55, -0.8, 1.2, 0.8, 0); n = Math.round(8 * cn);
          for (i = 0; i < n; i++) { a = rnd() * TAU; sp = R(0.2, 0.9) * sc; alphaPS.spawn(x + cos(a) * 0.15, y, z + sin(a) * 0.15, cos(a) * sp, R(0.9, 1.9), sin(a) * sp, R(1.0, 1.6), R(0.3, 0.45) * sc, R(0.9, 1.6) * sc, 7); }
          break;
        case 'firework': {
          n = Math.round(54 * cn); var base = o.color || PAL[(rnd() * PAL.length) | 0], alt = PAL[(rnd() * PAL.length) | 0];
          for (i = 0; i < n; i++) {
            a = rnd() * TAU; var b = Math.acos(rnd() * 2 - 1); sp = R(4.5, 8.5) * sc; h = rnd() < 0.7 ? base : alt;
            addPS.colors(h, 4.2, h, 0.8).look(1, 3.2, 1.35, 0, 0.25);
            addPS.spawn(x, y, z, sin(b) * cos(a) * sp, cos(b) * sp, sin(b) * sin(a) * sp, R(1.1, 1.7), R(0.28, 0.4) * sc, 0.05, rnd() < 0.5 ? 6 : 0);
          }
          addPS.colors(0xffffff, 3.2, h, 1).look(1, 1.4, 1.2, 4, 0.7);
          for (i = 0; i < 24; i++) { a = rnd() * TAU; var b2 = Math.acos(rnd() * 2 - 1); sp = R(1.2, 4.2) * sc; addPS.spawn(x, y, z, sin(b2) * cos(a) * sp, cos(b2) * sp, sin(b2) * sin(a) * sp, R(1.5, 2.4), R(0.16, 0.26) * sc, 0.03, 6); }
          break;
        }
        default: break;
      }
    }
    var FX = {
      object3d: group,
      burst: burst,
      shockwave: function (p) {
        ring.position.set(p.x, p.y, p.z); ring.visible = true; ringT = 0;
        alphaPS.colors(0xe8dcff, 1, 0x9a8cc8, 1).look(0.7, -0.3, 2.4, 1, 0);
        for (var i = 0; i < 12; i++) { var a = rnd() * TAU, sp = R(2, 6); alphaPS.spawn(p.x, p.y + 0.3, p.z, cos(a) * sp, R(0.3, 1.2), sin(a) * sp, 0.7, 0.35, 1.3, 7); }
        addPS.colors(0xffffff, 4, 0xb48cff, 1.5).look(1, 0, 1.5, 3, 0.2);
        for (i = 0; i < 16; i++) { a = i / 16 * TAU; addPS.spawn(p.x, p.y + 0.6, p.z, cos(a) * 14, 1.0, sin(a) * 14, 0.5, 0.5, 0.05, 6); }
      },
      setScroll: function (s) { scroll = s || 0; },
      update: function (dt) {
        dt = dt > 0.05 ? 0.05 : dt;
        alphaPS.update(dt, scroll); addPS.update(dt, scroll);
        if (ring.visible) {
          ringT += dt; var k = ringT / ringDur;
          if (k >= 1) { ring.visible = false; ringMat.uniforms.uFade.value = 0; }
          else {
            var e = 1 - pow(1 - k, 2.4), u = ringMat.uniforms;
            u.uR.value = 1.2 + 70 * e; u.uW.value = Math.min(u.uR.value, 3.2 + 3 * e); u.uH.value = 1.7 * (1 - k * 0.5); u.uFade.value = pow(1 - k, 1.3);
          }
        }
      },
      alive: function () { return alphaPS.alive + addPS.alive + (ring.visible ? 1 : 0); },
      dispose: function () { alphaPS.dispose(); addPS.dispose(); ring.geometry.dispose(); ringMat.dispose(); if (group.parent) group.parent.remove(group); }
    };
    return FX;
  };

  /* ================================================================== TRAILS */
  A.makeTrail = function (id) {
    if (!id || id === 'none') return null;
    var rnd = Math.random, acc = 0, t = 0, group = new THREE.Group(), ps = null, i;
    function R(a, b) { return a + (b - a) * rnd(); }
    var T = { object3d: group, id: id };
    if (id === 'snow') ps = new PS(120, false);
    else if (id === 'stars') ps = new PS(90, false);
    else if (id === 'petals') ps = new PS(80, false);
    else if (id === 'embers') ps = new PS(130, false);
    else if (id === 'bats') ps = new PS(24, false);
    else return null;
    group.add(ps.object3d);
    T.update = function (dt, p, speed, active) {
      dt = dt > 0.05 ? 0.05 : dt; t += dt; speed = speed || 0;
      ps.fx = p.x; ps.fy = p.y; ps.fz = p.z;
      var rate = 0, k;
      if (active) {
        if (id === 'snow') { rate = 24; ps.colors(0xeef7ff, 1.2, 0xcfe3ff, 1).look(0.9, 0.05, 0.4, 2, 0); }
        else if (id === 'stars') { rate = 20; ps.colors(0xc78cff, 2.8, 0x6a3ab0, 0.8).look(1, -0.3, 0.6, 3, 0.5); }
        else if (id === 'petals') { rate = 13; ps.colors(0x34264a, 1.5, 0x1d1430, 1.2).look(0.95, 0.35, 0.3, 2.4, 0); }
        else if (id === 'embers') { rate = 38; ps.colors(0xffb347, 3.4, 0xc2330a, 0.8).look(1, -1.2, 0.6, 2, 0.55); }
        else if (id === 'bats') { rate = 3.2; ps.colors(0x2e1c4c, 1.7, 0x1c1030, 1.2).look(1, 0, 0, 0, 0); ps.modev = 1; }
      }
      acc += rate * dt;
      while (acc >= 1) {
        acc -= 1;
        var x = p.x + R(-0.35, 0.35), y = p.y + R(-0.5, 0.7), z = p.z + R(-0.2, 0.5);
        if (id === 'snow') ps.spawn(x, y, z, R(-0.3, 0.3), R(-0.2, 0.2), R(-0.3, 0.3), R(1.3, 2.0), R(0.13, 0.24), 0.08, rnd() < 0.5 ? 2 : 0);
        else if (id === 'stars') ps.spawn(x, y, z, R(-0.4, 0.4), R(0.2, 0.9), R(-0.2, 0.2), R(0.9, 1.4), R(0.26, 0.42), 0.0, 1);
        else if (id === 'petals') ps.spawn(x, y + 0.3, z, R(-0.5, 0.5), R(0.0, 0.5), R(-0.2, 0.4), R(1.8, 2.6), R(0.2, 0.3), R(0.15, 0.22), 3);
        else if (id === 'embers') ps.spawn(x, y, z, R(-0.3, 0.3), R(0.6, 1.8), R(-0.2, 0.2), R(0.6, 1.0), R(0.13, 0.2), 0.0, rnd() < 0.5 ? 0 : 6);
        else if (id === 'bats' && ps.alive < 11) {
          var ix = ps.spawn(p.x + R(-1, 1), p.y + 1.2, p.z + 1.2, 0, 0, 0, R(3.5, 6), R(0.28, 0.4), R(0.28, 0.4), 4);
          ps.ang[ix] = rnd() * TAU; ps.rad[ix] = R(0.7, 1.6); ps.hgt[ix] = R(0.5, 1.7); ps.spin[ix] = R(-1.5, 1.5); ps.rot[ix] = 0;
        }
      }
      if (id === 'bats') for (i = 0; i < ps.n; i++) if (ps.life[i] > 0) { ps.shape[i] = 4 + (Math.floor(t * 9 + ps.ph[i]) % 2); ps.spin[i] = ps.spin[i]; ps.rot[i] = Math.sin(t * 3 + ps.ph[i]) * 0.2; }
      ps.update(dt, id === 'bats' ? 0 : speed);
    };
    T.dispose = function () { ps.dispose(); if (group.parent) group.parent.remove(group); };
    return T;
  };

  /* ================================================================== PICKUPS */
  var PKG = {};
  function pickupGeo(kind) {
    if (PKG[kind]) return PKG[kind];
    var m = [], g = [], i, a;
    if (kind === 'gift') {
      m.push(bx(0.62, 0.5, 0.62, 0xc2185b, [0, 0.3, 0]), bx(0.66, 0.12, 0.66, 0x9e1048, [0, 0.55, 0]));
      m.push(bx(0.12, 0.52, 0.66, C_GOLD, [0, 0.3, 0]), bx(0.66, 0.52, 0.12, C_GOLD, [0, 0.3, 0]), bx(0.12, 0.13, 0.68, C_GOLD, [0, 0.55, 0]), bx(0.68, 0.13, 0.12, C_GOLD, [0, 0.55, 0]));
      m.push(ell(0.17, 0.11, 0.08, C_GOLD, [-0.14, 0.7, 0], [0, 0, 0.5], 7, 5), ell(0.17, 0.11, 0.08, C_GOLD, [0.14, 0.7, 0], [0, 0, -0.5], 7, 5), ico(0.07, 0, 0xffd96a, [0, 0.66, 0]));
      // tag with a question mark
      m.push(bx(0.2, 0.22, 0.02, 0xf4efe6, [0.0, 0.36, -0.335]));
      m.push(arc(0.045, 0.014, 4.2, 0x2a1a44, [0, 0.4, -0.35], [0, 0, -0.5], 4, 8), bx(0.014, 0.04, 0.014, 0x2a1a44, [0.0, 0.32, -0.35]), ico(0.014, 0, 0x2a1a44, [0, 0.28, -0.35]));
      m.push(bx(0.2, 0.22, 0.02, 0xf4efe6, [0.0, 0.36, 0.335]));
      for (i = 0; i < 4; i++) { a = i / 4 * TAU; g.push(boost(shp([[0, 0.12], [0.03, 0.03], [0.12, 0], [0.03, -0.03], [0, -0.12], [-0.03, -0.03], [-0.12, 0], [-0.03, 0.03]], 0xffe9a0, [cos(a) * 0.55, 0.45 + 0.15 * sin(a * 2), sin(a) * 0.55], [0, -a + PI / 2, 0]), 3.2)); }
    } else if (kind === 'magnet') {
      m.push(arc(0.38, 0.1, 3.5, 0xe53935, [0, 0.38, 0.12], [0, 0, -PI / 2 - 1.75 + PI], 5, 12));
      m.push(bx(0.22, 0.12, 0.2, C_SILVER, [-0.38, 0.62, 0.12]), bx(0.22, 0.12, 0.2, C_SILVER, [0.38, 0.62, 0.12]));
      var head = [ell(0.27, 0.24, 0.23, 0x14101c, [0, 0.35, -0.04], null, 10, 8), cn(0.1, 0.2, 4, 0x14101c, [-0.17, 0.57, -0.04], [0, 0, 0.25]), cn(0.1, 0.2, 4, 0x14101c, [0.17, 0.57, -0.04], [0, 0, -0.25]),
        cn(0.05, 0.1, 4, 0xc2185b, [-0.17, 0.56, -0.08], [0, 0, 0.25]), cn(0.05, 0.1, 4, 0xc2185b, [0.17, 0.56, -0.08], [0, 0, -0.25]), ell(0.04, 0.03, 0.03, 0xc2185b, [0, 0.31, -0.26], null, 5, 4)];
      for (i = -1; i <= 1; i += 2) { head.push(bx(0.2, 0.012, 0.012, 0xe8e6f4, [i * 0.2, 0.3, -0.26], [0, 0, i * 0.2]), bx(0.2, 0.012, 0.012, 0xe8e6f4, [i * 0.2, 0.26, -0.26], [0, 0, -i * 0.2])); }
      m.push(mg(head));
      g.push(boost(mg([ell(0.062, 0.07, 0.03, 0xc8ff5a, [-0.1, 0.4, -0.255], null, 6, 5), ell(0.062, 0.07, 0.03, 0xc8ff5a, [0.1, 0.4, -0.255], null, 6, 5)]), 3.0));
      m.push(bx(0.025, 0.08, 0.02, 0x14101c, [-0.1, 0.4, -0.27]), bx(0.025, 0.08, 0.02, 0x14101c, [0.1, 0.4, -0.27]));
    } else if (kind === 'sleigh') {
      m.push(bx(0.56, 0.1, 0.9, 0x15101e, [0, 0.2, 0.0]), bx(0.06, 0.3, 0.9, 0x15101e, [-0.26, 0.38, 0.0]), bx(0.06, 0.3, 0.9, 0x15101e, [0.26, 0.38, 0.0]), bx(0.56, 0.36, 0.06, 0x15101e, [0, 0.42, 0.42]));
      m.push(bx(0.04, 0.05, 0.92, C_GOLD, [-0.26, 0.55, 0]), bx(0.04, 0.05, 0.92, C_GOLD, [0.26, 0.55, 0]), bx(0.5, 0.05, 0.04, C_GOLD, [0, 0.58, 0.42]));
      for (i = -1; i <= 1; i += 2) { m.push(bx(0.05, 0.05, 1.1, 0xd7dbea, [i * 0.28, 0.06, 0]), arc(0.12, 0.025, 1.6, 0xd7dbea, [i * 0.28, 0.18, -0.55], [0, PI / 2, 0.0], 4, 6)); }
      m.push(ell(0.17, 0.12, 0.2, 0xf1ead8, [0, 0.62, -0.62], null, 8, 6), ell(0.09, 0.09, 0.12, 0xf1ead8, [0, 0.58, -0.82], null, 6, 5), bx(0.09, 0.05, 0.1, 0xf1ead8, [0, 0.54, -0.92]));
      m.push(ell(0.03, 0.04, 0.02, 0x15101e, [-0.05, 0.63, -0.92], null, 4, 3), ell(0.03, 0.04, 0.02, 0x15101e, [0.05, 0.63, -0.92], null, 4, 3));
      for (i = -1; i <= 1; i += 2) { m.push(cy(0.012, 0.016, 0.28, 4, 0xf1ead8, [i * 0.1, 0.8, -0.64], [0, 0, -i * 0.5]), cy(0.01, 0.012, 0.14, 4, 0xf1ead8, [i * 0.23, 0.9, -0.64], [0, 0, i * 0.4]), cy(0.01, 0.012, 0.14, 4, 0xf1ead8, [i * 0.18, 0.92, -0.64], [0, 0, -i * 0.6])); }
      g.push(boost(mg([ico(0.07, 1, 0xffc060, [0, 0.98, -0.64]), ico(0.05, 0, 0xffd870, [-0.26, 0.64, 0.42]), ico(0.05, 0, 0xffd870, [0.26, 0.64, 0.42])]), 3.2));
      m.push(arc(0.06, 0.01, 3.4, 0x6b6f84, [0, 0.9, -0.64], [0, 0, 0.1], 3, 6));
    } else if (kind === 'shield') {
      var ug = umbrellaGeo();
      var dm = lat([[0, 0.5], [0.3, 0.46], [0.6, 0.33], [0.78, 0.16], [0.86, 0.04]], 10, 0x15101f);
      facePaint(dm, function (x, y, z) { return Math.floor((Math.atan2(z, x) / TAU + 1) * 10) % 2 ? 0x4a2f82 : 0x14101e; });
      warp(dm, function (p) { var an = Math.atan2(p[2], p[0]); if (p[1] < 0.08) p[1] += (abs(sin(an * 5)) - 1) * 0.06; });
      m.push(dbl(G.transform(dm, [0, 0.18, 0], null, 0.7), 0.01));
      m.push(cy(0.013, 0.013, 0.7, 5, 0x1a1522, [0, 0.25, 0]), arc(0.06, 0.016, 3.4, C_GOLD, [0.06, -0.1, 0], [0, 0, 0.1], 4, 8), ico(0.035, 0, C_GOLD, [0, 0.74, 0]));
      g.push(boost(mk(new THREE.TorusGeometry(0.46, 0.022, 4, 28), 0xb58cff, [0, 0.12, 0], [PI / 2, 0, 0], null, false), 2.6));
      g.push(boost(mg([ico(0.03, 0, 0xe6d7ff, [0.44, 0.15, 0.0]), ico(0.03, 0, 0xe6d7ff, [-0.44, 0.15, 0.0]), ico(0.03, 0, 0xe6d7ff, [0, 0.15, 0.44]), ico(0.03, 0, 0xe6d7ff, [0, 0.15, -0.44])]), 3.0));
      void ug;
    } else if (kind === 'x2') {
      m.push(cy(0.36, 0.36, 0.1, 18, 0x2a1d3e, [0, 0.45, 0], [PI / 2, 0, 0]), mk(new THREE.TorusGeometry(0.36, 0.045, 5, 20), C_GOLD, [0, 0.45, 0], null, null, false));
      for (var s = -1; s <= 1; s += 2) {
        m.push(ext([[0.0, 0.1], [0.2, 0.2], [0.42, 0.22], [0.62, 0.12], [0.55, 0.0], [0.5, -0.1], [0.42, 0.0], [0.36, -0.12], [0.26, -0.02], [0.0, -0.1]].map(function (q) { return [q[0] * s, q[1]]; }), 0.04, 0x1a1226, [s * 0.34, 0.45, 0.0]));
        g.push(boost(shp([[0.0, 0.1], [0.2, 0.2], [0.42, 0.22], [0.5, 0.17], [0.2, 0.14], [0.0, 0.05]].map(function (q) { return [q[0] * s, q[1]]; }), 0xffd24a, [s * 0.34, 0.45, -0.025]), 2.4));
      }
      var xg = [bx(0.19, 0.045, 0.04, 0xfff0b0, [-0.12, 0.45, -0.07], [0, 0, 0.9]), bx(0.19, 0.045, 0.04, 0xfff0b0, [-0.12, 0.45, -0.07], [0, 0, -0.9])];
      xg.push(bx(0.15, 0.045, 0.04, 0xfff0b0, [0.17, 0.57, -0.07]), bx(0.15, 0.045, 0.04, 0xfff0b0, [0.17, 0.33, -0.07]), bx(0.15, 0.045, 0.04, 0xfff0b0, [0.17, 0.45, -0.07]),
        bx(0.045, 0.14, 0.04, 0xfff0b0, [0.235, 0.51, -0.07]), bx(0.045, 0.14, 0.04, 0xfff0b0, [0.105, 0.39, -0.07]));
      g.push(boost(mg(xg), 2.8));
    }
    var main = mg(m); bakeLight(main, { top: 0.12, bottom: 0.2 });
    G.ao(main, { strength: 0.4, ground: false, crevice: 0.4 });
    PKG[kind] = { main: main, glow: g.length ? mg(g) : null };
    return PKG[kind];
  }
  var PICKUP_KINDS = { gift: 1, magnet: 1, sleigh: 1, shield: 1, x2: 1 };
  A.makePickup = function (kind) {
    if (!PICKUP_KINDS[kind]) kind = 'gift';
    var geo = pickupGeo(kind), group = new THREE.Group(), body = new THREE.Group(), seed = Math.random() * 6.28;
    group.name = 'pickup_' + kind; group.add(body);
    var mesh = new THREE.Mesh(geo.main, M.vc({ rim: 0.7, rimColor: kind === 'x2' ? 0xffe9a0 : 0xd6c8ff, vcGlow: kind === 'x2' ? 0.5 : 0.15, emissive: 0x000000 }));
    mesh.castShadow = true; body.add(mesh);
    var gm = null; if (geo.glow) { gm = new THREE.Mesh(geo.glow, glowStatic()); body.add(gm); }
    var halo = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), M.glow(kind === 'x2' ? 0xffc83d : kind === 'gift' ? 0xff7ab8 : kind === 'magnet' ? 0xc8ff5a : kind === 'shield' ? 0xb58cff : 0xffb060, { additive: true, opacity: 0.0, intensity: 1.6 }));
    halo.material.map = M.softTex(); halo.material.opacity = 0.35; halo.material.needsUpdate = true; halo.position.y = 0.45; halo.renderOrder = 4;
    group.add(halo);
    var K = {
      object3d: group, kind: kind, height: 0.9,
      update: function (dt, t) {
        t = t === undefined ? 0 : t;
        var bob = sin(t * 2.6 + seed) * 0.08;
        body.position.y = 0.15 + bob;
        if (kind === 'x2') { body.rotation.y = PI + sin(t * 1.6 + seed) * 0.5; }
        else if (kind === 'gift') { body.rotation.y = t * 1.1 + seed; body.rotation.z = sin(t * 3.1) * 0.06; }
        else body.rotation.y = t * 1.3 + seed;
        if (gm) { var s2 = 1 + 0.1 * sin(t * 6 + seed); gm.scale.set(s2, s2, s2); }
        halo.quaternion.copy(haloQ); halo.material.opacity = 0.3 + 0.12 * sin(t * 4 + seed);
        halo.position.y = 0.55 + bob;
      }
    };
    var haloQ = new THREE.Quaternion();   // billboard toward the camera is done by the engine looking down -Z: face +Z
    return K;
  };

  /* ================================================================== PETS (skinned like Florence; geometry cached per kind) */
  var PETS = {};
  function fanWing(s, pts, color, y0) {
    return ext(pts.map(function (q) { return [q[0] * s, q[1]]; }), 0.022, color, [0, y0 || 0, 0], [PI / 2, 0, 0]);
  }
  function bindAll(ps, list) { for (var i = 0; i < list.length; i++) ps.rigid(list[i][0], list[i][1], list[i][2]); }

  /* ---------------- raven Crumpet */
  PETS.raven = {
    build: function () {
      var d = new RigDef();
      d.bone('root', null, 0, 0, 0); d.bone('body', 'root', 0, 0.3, 0); d.bone('head', 'body', 0, 0.47, -0.12);
      d.bone('wingL', 'body', -0.12, 0.36, 0); d.bone('wingR', 'body', 0.12, 0.36, 0); d.bone('tail', 'body', 0, 0.3, 0.2); d.bone('legL', 'body', -0.06, 0.2, 0), d.bone('legR', 'body', 0.06, 0.2, 0);
      d.finish();
      var ps = new PartSet(d), gl = new PartSet(d, true), s, navy = 0x231d3d;
      var body = ell(0.17, 0.155, 0.23, navy, [0, 0.31, 0.02], null, 10, 8);
      vPaint(body, function (x, y, z, nx, ny, nz, c) { var hl = max(0, ny * 0.7 + nz * 0.3); c[0] += hl * 0.02; c[1] += hl * 0.015; c[2] += hl * 0.09; });
      ps.rigid(body, 'body');
      ps.rigid(mg([ell(0.125, 0.12, 0.12, 0x2a2348, [0, 0.5, -0.13], null, 9, 7), cn(0.036, 0.13, 5, 0x8c8068, [0, 0.48, -0.27], [-PI / 2, 0, 0]), cn(0.03, 0.08, 4, 0x2a2348, [-0.03, 0.62, -0.1], [0.3, 0, 0.2]), cn(0.03, 0.08, 4, 0x2a2348, [0.03, 0.62, -0.1], [0.3, 0, -0.2]),
        ell(0.03, 0.03, 0.02, 0x0c0a12, [-0.065, 0.52, -0.222], null, 5, 4), ell(0.03, 0.03, 0.02, 0x0c0a12, [0.065, 0.52, -0.222], null, 5, 4)]), 'head');
      gl.rigid(boost(mg([ell(0.022, 0.026, 0.01, 0xffd040, [-0.066, 0.525, -0.238], null, 5, 4), ell(0.022, 0.026, 0.01, 0xffd040, [0.066, 0.525, -0.238], null, 5, 4)]), 3.2), 'head');
      var wp = [[0, -0.07], [0.12, -0.1], [0.26, -0.06], [0.4, 0.04], [0.35, 0.1], [0.31, 0.15], [0.27, 0.12], [0.22, 0.2], [0.15, 0.16], [0.08, 0.2], [0, 0.14]];
      ps.rigid(G.transform(fanWing(-1, wp, 0x2c2450, 0.36), [-0.12, 0, 0]), 'wingL'); ps.rigid(G.transform(fanWing(1, wp, 0x2c2450, 0.36), [0.12, 0, 0]), 'wingR');
      ps.rigid(mg([ell(0.04, 0.025, 0.17, 0x2a2348, [0, 0.29, 0.34], [0.2, 0, 0], 6, 4), ell(0.035, 0.022, 0.15, 0x2a2348, [-0.05, 0.28, 0.33], [0.2, -0.3, 0], 6, 4), ell(0.035, 0.022, 0.15, 0x2a2348, [0.05, 0.28, 0.33], [0.2, 0.3, 0], 6, 4)]), 'tail');
      for (s = -1; s <= 1; s += 2) ps.rigid(mg([cy(0.011, 0.011, 0.2, 4, 0x6a5440, [s * 0.06, 0.1, 0]), bx(0.07, 0.012, 0.1, 0x6a5440, [s * 0.06, 0.012, -0.03])]), s < 0 ? 'legL' : 'legR');
      return { def: d, geo: ps.add(gl).build({ strength: 0.5, crevice: 0.3 }), hover: 0 };
    },
    init: function (S) { S.chain = new Chain(1, 50, 7); },
    anim: function (S, P, B, dt, speed) {
      var m = S.mood, t = S.t, fly = m === 'fly', run = m === 'run', cheer = m === 'cheer', dance = m === 'dance', idle = m === 'idle';
      var flap = sin(t * (fly ? 17 : (run ? 15 : 22))), up = fly || run || cheer;
      if (fly) S.lift = 1.4 + sin(t * 2.2) * 0.1; else if (run) { S.lift = 0.12 + abs(sin(t * 5.5)) * 0.32; } else if (cheer) S.lift = abs(sin(t * 7)) * 0.4; else if (dance) S.lift = abs(sin(t * 7.8)) * 0.07; else S.lift = 0;
      P.r(B.body, (fly || run) ? -0.3 : 0.1, dance ? sin(t * 3.9) * 0.3 : 0, dance ? sin(t * 3.9) * 0.1 : 0);
      var wz = up ? (flap * 0.8 - 0.1) : (dance ? 1.2 : 1.15 + (idle ? max(0, sin(t * 0.9)) * 0.0 + (S.t % 7 > 6.2 ? sin(t * 30) * 0.15 : 0) : 0));
      P.r(B.wingL, 0, 0, -wz); P.r(B.wingR, 0, 0, wz);
      var tiltA = idle ? sin(t * 0.7) * 0.5 * (sin(t * 0.3) > 0 ? 1 : 0.15) : sin(t * 3) * 0.1;
      P.r(B.head, 0.05 + (idle ? 0 : 0.1), idle ? sin(t * 0.9) * 0.4 : 0, tiltA);
      P.r(B.tail, up ? -0.2 : 0.2 + sin(t * 2) * 0.05, 0, 0);
      var tuck = up ? 1.1 : 0; P.r(B.legL, tuck, 0, 0); P.r(B.legR, tuck, 0, 0);
      S.chain.step(dt, S.ay * -0.2, 0, 0, 0, 0, 0);
      S.lam = 16;
    }
  };

  /* ---------------- bat Batley */
  PETS.bat = {
    build: function () {
      var d = new RigDef();
      d.bone('root', null, 0, 0, 0); d.bone('body', 'root', 0, 1.1, 0); d.bone('head', 'body', 0, 1.22, -0.04); d.bone('wingL', 'body', -0.12, 1.12, 0); d.bone('wingR', 'body', 0.12, 1.12, 0);
      d.bone('wtL', 'wingL', -0.4, 1.1, 0.02); d.bone('wtR', 'wingR', 0.4, 1.1, 0.02); d.finish();
      var ps = new PartSet(d), gl = new PartSet(d, true), s, pur = 0x4a3470;
      ps.rigid(mg([ell(0.15, 0.17, 0.14, pur, [0, 1.1, 0.0], null, 9, 7), ell(0.1, 0.1, 0.06, 0x8a6cc0, [0, 1.07, -0.1], null, 7, 5)]), 'body');
      ps.rigid(mg([ell(0.15, 0.13, 0.13, pur, [0, 1.27, -0.04], null, 9, 7), cn(0.065, 0.2, 4, pur, [-0.095, 1.43, -0.04], [0, 0, 0.18]), cn(0.065, 0.2, 4, pur, [0.095, 1.43, -0.04], [0, 0, -0.18]),
        cn(0.035, 0.12, 4, 0xe879a8, [-0.095, 1.42, -0.07], [0, 0, 0.18]), cn(0.035, 0.12, 4, 0xe879a8, [0.095, 1.42, -0.07], [0, 0, -0.18]),
        ell(0.045, 0.05, 0.03, 0xfaf7ff, [-0.058, 1.285, -0.155], null, 6, 5), ell(0.045, 0.05, 0.03, 0xfaf7ff, [0.058, 1.285, -0.155], null, 6, 5),
        ell(0.025, 0.03, 0.02, 0x0c0a12, [-0.058, 1.285, -0.178], null, 5, 4), ell(0.025, 0.03, 0.02, 0x0c0a12, [0.058, 1.285, -0.178], null, 5, 4),
        cn(0.012, 0.035, 3, 0xffffff, [-0.025, 1.2, -0.17], [PI, 0, 0]), cn(0.012, 0.035, 3, 0xffffff, [0.025, 1.2, -0.17], [PI, 0, 0]), ell(0.03, 0.02, 0.02, 0xe879a8, [0, 1.235, -0.165], null, 5, 4)]), 'head');
      gl.rigid(boost(mg([ell(0.012, 0.014, 0.006, 0xffffff, [-0.066, 1.3, -0.195], null, 4, 3), ell(0.012, 0.014, 0.006, 0xffffff, [0.05, 1.3, -0.195], null, 4, 3)]), 3), 'head');
      var inner = [[0, -0.1], [0.14, -0.14], [0.26, -0.12], [0.2, -0.05], [0.22, 0.08], [0.14, 0.03], [0.1, 0.12], [0.04, 0.06], [0, 0.1]];
      var outerP = [[0.26, -0.12], [0.44, -0.2], [0.58, -0.08], [0.5, 0.0], [0.52, 0.12], [0.42, 0.06], [0.36, 0.16], [0.28, 0.08], [0.22, 0.08], [0.2, -0.05]];
      ps.rigid(G.transform(fanWing(-1, inner, 0x3a2a5c, 1.12), [-0.1, 0, 0]), 'wingL'); ps.rigid(G.transform(fanWing(1, inner, 0x3a2a5c, 1.12), [0.1, 0, 0]), 'wingR');
      ps.rigid(G.transform(fanWing(-1, outerP, 0x55398a, 1.12), [-0.1, 0, 0]), 'wtL'); ps.rigid(G.transform(fanWing(1, outerP, 0x55398a, 1.12), [0.1, 0, 0]), 'wtR');
      ps.rigid(mg([cy(0.01, 0.01, 0.5, 4, 0x6b5a30, [0, 1.62, 0.0], [0, 0, PI / 2])]), 'root');
      return { def: d, geo: ps.add(gl).build({ strength: 0.5, crevice: 0.3 }), hover: 1.4 };
    },
    init: function (S) { },
    anim: function (S, P, B, dt, speed) {
      var m = S.mood, t = S.t, hang = m === 'idle';
      if (hang) {
        S.lift = 0.15 + sin(t * 1.5) * 0.02; P.r(B.body, PI, 0, sin(t * 1.3) * 0.08); P.p(B.body, 0, 0.25, 0); P.r(B.wingL, 0, 0, 1.25); P.r(B.wingR, 0, 0, -1.25); P.r(B.wtL, 0, 0, 1.0); P.r(B.wtR, 0, 0, -1.0);
        P.r(B.head, S.t % 8 > 6.5 ? 0.0 : 0.0, sin(t * 0.8) * 0.5, 0);
      } else {
        var fr = (m === 'run' || m === 'fly') ? 13 : (m === 'dance' ? 9 : 16), fl = sin(t * fr);
        S.lift = 0.3 + sin(t * 2.3) * 0.12 + (m === 'cheer' ? abs(sin(t * 6)) * 0.3 : 0);
        P.r(B.body, -0.25 + fl * 0.06, m === 'dance' ? sin(t * 4) * 0.4 : 0, sin(t * 1.7) * 0.1);
        P.r(B.wingL, 0, 0, -(fl * 0.85 - 0.0)); P.r(B.wingR, 0, 0, (fl * 0.85)); P.r(B.wtL, 0, 0, -(sin(t * fr - 0.9) * 0.5)); P.r(B.wtR, 0, 0, (sin(t * fr - 0.9) * 0.5));
        P.r(B.head, 0.2 - fl * 0.05, sin(t * 1.2) * 0.2, 0);
      }
      S.lam = 14;
    }
  };

  /* ---------------- spider Sir Cobweb */
  PETS.spider = {
    build: function () {
      var d = new RigDef(), i, s;
      d.bone('root', null, 0, 0, 0); d.bone('sway', 'root', 0, 2.5, 0); d.bone('body', 'sway', 0, 1.15, 0); d.bone('head', 'body', 0, 1.16, -0.2);
      var legs = [];
      for (i = 0; i < 8; i++) { var side = i < 4 ? -1 : 1, k = i % 4; legs.push('leg' + i); d.bone('leg' + i, 'body', side * 0.13, 1.15, -0.12 + k * 0.1); }
      d.finish();
      var ps = new PartSet(d), gl = new PartSet(d, true);
      var vio = 0x2b1d44;
      ps.rigid(mg([ell(0.2, 0.19, 0.24, vio, [0, 1.16, 0.12], null, 9, 7), ell(0.1, 0.06, 0.06, 0xc2185b, [0, 1.3, 0.2], null, 6, 4), ell(0.15, 0.14, 0.14, 0x34244f, [0, 1.17, -0.12], null, 9, 7)]), 'body');
      var vv = 0x34244f;
      ps.rigid(mg([ell(0.055, 0.065, 0.04, 0xfaf7ff, [-0.065, 1.2, -0.25], null, 6, 5), ell(0.055, 0.065, 0.04, 0xfaf7ff, [0.065, 1.2, -0.25], null, 6, 5), ell(0.03, 0.04, 0.02, 0x0c0a12, [-0.065, 1.2, -0.285], null, 5, 4), ell(0.03, 0.04, 0.02, 0x0c0a12, [0.065, 1.2, -0.285], null, 5, 4),
        ell(0.018, 0.02, 0.014, 0x0c0a12, [-0.12, 1.25, -0.2], null, 4, 3), ell(0.018, 0.02, 0.014, 0x0c0a12, [0.12, 1.25, -0.2], null, 4, 3), arc(0.065, 0.008, TAU, C_GOLD, [-0.065, 1.2, -0.29], null, 3, 10),
        cy(0.15, 0.15, 0.02, 10, 0x15101e, [0, 1.32, -0.12]), cy(0.09, 0.1, 0.12, 10, 0x15101e, [0, 1.39, -0.12]), cy(0.1, 0.1, 0.02, 10, C_GOLD, [0, 1.35, -0.12]),
        ell(0.04, 0.025, 0.02, 0xc2185b, [-0.04, 1.06, -0.26], [0, 0, 0.3], 5, 4), ell(0.04, 0.025, 0.02, 0xc2185b, [0.04, 1.06, -0.26], [0, 0, -0.3], 5, 4)]), 'head');
      gl.rigid(boost(mg([ell(0.012, 0.014, 0.006, 0xffffff, [-0.07, 1.215, -0.3], null, 4, 3), ell(0.012, 0.014, 0.006, 0xffffff, [0.06, 1.215, -0.3], null, 4, 3)]), 3), 'head');
      for (i = 0; i < 8; i++) {
        var sd = i < 4 ? -1 : 1, kk = i % 4, spread = (kk - 1.5) * 0.55, z0 = -0.12 + kk * 0.1;
        ps.rigid(mg([cy(0.014, 0.012, 0.3, 4, vio, [sd * 0.28, 1.2, z0 + spread * 0.12], [0, 0, sd * 1.15 + 0.0]), cy(0.012, 0.008, 0.34, 4, vio, [sd * 0.46, 0.95, z0 + spread * 0.2], [spread * 0.3, 0, -sd * 0.28]), ell(0.02, 0.02, 0.02, 0xc2185b, [sd * 0.5, 0.78, z0 + spread * 0.25], null, 4, 3)]), 'leg' + i);
      }
      ps.rigid(cy(0.006, 0.006, 1.4, 3, 0xe8e6f4, [0, 1.85, 0.0]), 'root');
      return { def: d, geo: ps.add(gl).build({ strength: 0.45, crevice: 0.3 }), hover: 0 };
    },
    init: function (S) { S.thread = 0; },
    anim: function (S, P, B, dt, speed) {
      var m = S.mood, t = S.t, sc = (m === 'run' || m === 'dance' || m === 'cheer') ? 1 : 0.35;
      P.r(B.sway, 0.05 * sin(t * 2.1), m === 'cheer' ? t * 9 : 0, 0.1 * sin(t * 1.7) * (m === 'run' ? 1.6 : 1));
      var dz = m === 'idle' ? sin(t * 0.9) * 0.18 : 0; P.p(B.body, 0, dz, 0);
      for (var i = 0; i < 8; i++) { var f = sin(t * 14 * sc + i * 1.6 + (i < 4 ? 0 : PI)); P.r(B['leg' + i] === undefined ? 0 : B['leg' + i], f * 0.35 * sc, 0, f * 0.2 * sc + (i < 4 ? -0.1 : 0.1) * 0); }
      P.r(B.head, 0.05, sin(t * 1.3) * 0.25, 0);
      S.lift = 0; S.lam = 14;
    }
  };

  /* ---------------- cat Midnight */
  PETS.cat = {
    build: function () {
      var d = new RigDef(), i;
      d.bone('root', null, 0, 0, 0); d.bone('body', 'root', 0, 0.3, 0.05); d.bone('head', 'body', 0, 0.42, -0.2); d.bone('earL', 'head', -0.09, 0.56, -0.2); d.bone('earR', 'head', 0.09, 0.56, -0.2);
      d.bone('tail0', 'body', 0, 0.32, 0.3); d.bone('tail1', 'tail0', 0, 0.4, 0.45); d.bone('tail2', 'tail1', 0, 0.5, 0.55); d.bone('tail3', 'tail2', 0, 0.6, 0.6);
      d.bone('fL', 'body', -0.09, 0.25, -0.12); d.bone('fR', 'body', 0.09, 0.25, -0.12); d.bone('bL', 'body', -0.09, 0.25, 0.22); d.bone('bR', 'body', 0.09, 0.25, 0.22);
      d.finish();
      var ps = new PartSet(d), gl = new PartSet(d, true), blk = 0x1b1626, blk2 = 0x2a2238;
      var body = ell(0.15, 0.15, 0.3, blk, [0, 0.3, 0.05], null, 9, 7);
      vPaint(body, function (x, y, z, nx, ny, nz, c) { var hl = max(0, ny * 0.8); c[0] += hl * 0.015; c[1] += hl * 0.012; c[2] += hl * 0.06; });
      ps.rigid(body, 'body');
      ps.rigid(mg([ell(0.15, 0.13, 0.12, blk2, [0, 0.43, -0.2], null, 9, 7), ell(0.05, 0.04, 0.035, 0x4a3a58, [0, 0.4, -0.31], null, 6, 4), ell(0.02, 0.016, 0.014, 0xe879a8, [0, 0.415, -0.34], null, 4, 3),
        cy(0.115, 0.115, 0.03, 10, 0x6a2fa0, [0, 0.31, -0.13]), ell(0.03, 0.03, 0.03, C_GOLD, [0, 0.29, -0.2], null, 5, 4), bx(0.2, 0.006, 0.006, 0xe8e6f4, [-0.17, 0.41, -0.3], [0, 0, 0.15]), bx(0.2, 0.006, 0.006, 0xe8e6f4, [0.17, 0.41, -0.3], [0, 0, -0.15]),
        bx(0.2, 0.006, 0.006, 0xe8e6f4, [-0.17, 0.38, -0.3], [0, 0, -0.15]), bx(0.2, 0.006, 0.006, 0xe8e6f4, [0.17, 0.38, -0.3], [0, 0, 0.15])]), 'head');
      gl.rigid(boost(mg([ell(0.05, 0.062, 0.025, 0xc8ff5a, [-0.065, 0.46, -0.292], null, 7, 5), ell(0.05, 0.062, 0.025, 0xc8ff5a, [0.065, 0.46, -0.292], null, 7, 5)]), 3.4), 'head');
      ps.rigid(mg([ell(0.012, 0.05, 0.012, 0x0c0a12, [-0.065, 0.46, -0.31], null, 4, 3), ell(0.012, 0.05, 0.012, 0x0c0a12, [0.065, 0.46, -0.31], null, 4, 3)]), 'head');
      ps.rigid(mg([cn(0.07, 0.17, 4, blk2, [-0.09, 0.56, -0.2], [0, 0, 0.12]), cn(0.035, 0.1, 4, 0xe879a8, [-0.09, 0.55, -0.23], [0, 0, 0.12])]), 'earL');
      ps.rigid(mg([cn(0.07, 0.17, 4, blk2, [0.09, 0.56, -0.2], [0, 0, -0.12]), cn(0.035, 0.1, 4, 0xe879a8, [0.09, 0.55, -0.23], [0, 0, -0.12])]), 'earR');
      var tl = []; for (i = 0; i < 4; i++) tl.push(cy(0.035 - i * 0.004, 0.04 - i * 0.004, 0.2, 6, blk, [0, 0.36 + i * 0.1, 0.3 + i * 0.045], [0.0, 0, 0]));
      ps.chain(mg(tl), ['tail0', 'tail1', 'tail2', 'tail3'], function (x, y) { return clamp((y - 0.34) / 0.1, 0, 3); });
      var lg = [['fL', -0.09, -0.12], ['fR', 0.09, -0.12], ['bL', -0.09, 0.22], ['bR', 0.09, 0.22]];
      lg.forEach(function (l) { ps.rigid(mg([cy(0.032, 0.026, 0.26, 6, blk, [l[1], 0.14, l[2]]), ell(0.04, 0.025, 0.055, blk2, [l[1], 0.02, l[2] - 0.02], null, 6, 4)]), l[0]); });
      return { def: d, geo: ps.add(gl).build({ strength: 0.5, crevice: 0.3 }), hover: 0 };
    },
    init: function (S) { S.chain = new Chain(4, 38, 4.5, 0.6); },
    anim: function (S, P, B, dt, speed) {
      var m = S.mood, t = S.t, run = m === 'run', f = sin(t * 13), g = cos(t * 13), idle = m === 'idle';
      S.lift = run ? abs(f) * 0.06 : (m === 'cheer' ? abs(sin(t * 7)) * 0.45 : 0);
      if (run) {
        P.r(B.fL, f * 0.9, 0, 0); P.r(B.fR, g * 0.9, 0, 0); P.r(B.bL, -g * 0.9, 0, 0); P.r(B.bR, -f * 0.9, 0, 0); P.r(B.body, -0.08 + f * 0.05, 0, 0); P.r(B.head, 0.12, 0, 0); P.r(B.earL, 0.5, 0, 0.15); P.r(B.earR, 0.5, 0, -0.15);
      } else if (idle) {
        P.r(B.body, 0.5, 0, 0); P.p(B.body, 0, -0.02, 0.0); P.r(B.bL, -1.1, 0, 0); P.r(B.bR, -1.1, 0, 0); P.r(B.head, -0.5 + sin(t * 0.6) * 0.04, sin(t * 0.5) * 0.4, 0);
        P.r(B.earL, 0, 0, sin(t * 0.9) > 0.9 ? 0.4 : 0); P.r(B.earR, 0, 0, 0);
      } else if (m === 'dance') { P.r(B.body, 0, sin(t * 3.9) * 0.3, sin(t * 3.9) * 0.1); P.r(B.fL, sin(t * 7.8) * 0.4, 0, 0); P.r(B.fR, -sin(t * 7.8) * 0.4, 0, 0); P.r(B.head, 0, 0, sin(t * 3.9) * 0.3); }
      else { P.r(B.fL, -0.5, 0, 0); P.r(B.fR, -0.5, 0, 0); P.r(B.body, -0.2, 0, 0); }
      var sw = idle ? sin(t * 1.8) * 6 : sin(t * 5) * 3;
      S.chain.step(dt, (run ? 6 : 0), sw, run ? -0.5 : 0.2, 0, 0.12, 0); S.chain.write(P, [B.tail0, B.tail1, B.tail2, B.tail3]);
      S.lam = 16;
    }
  };

  /* ---------------- bonedeer Dasher Bones (skeleton reindeer foal; also pulls the sleigh) */
  var DEER = null;
  function deerBuild() {
    if (DEER) return DEER;
    var d = new RigDef(), i;
    d.bone('root', null, 0, 0, 0); d.bone('body', 'root', 0, 0.5, 0.0); d.bone('neck', 'body', 0, 0.62, -0.28); d.bone('head', 'neck', 0, 0.84, -0.4);
    d.bone('antL', 'head', -0.09, 0.98, -0.4); d.bone('antR', 'head', 0.09, 0.98, -0.4); d.bone('lamp', 'antR', 0.26, 1.18, -0.4); d.bone('tail', 'body', 0, 0.55, 0.32);
    d.bone('fL', 'body', -0.1, 0.48, -0.22); d.bone('fLk', 'fL', -0.1, 0.27, -0.22); d.bone('fR', 'body', 0.1, 0.48, -0.22); d.bone('fRk', 'fR', 0.1, 0.27, -0.22);
    d.bone('bL', 'body', -0.1, 0.5, 0.26); d.bone('bLk', 'bL', -0.1, 0.28, 0.3); d.bone('bR', 'body', 0.1, 0.5, 0.26); d.bone('bRk', 'bR', 0.1, 0.28, 0.3);
    d.finish();
    var ps = new PartSet(d), gl = new PartSet(d, true), bone = 0xece5d2, dk = 0x2b2142, s;
    var tor = [ell(0.15, 0.17, 0.32, dk, [0, 0.52, 0.0], null, 9, 7)];
    for (i = 0; i < 5; i++) { var rz = -0.18 + i * 0.1; for (s = -1; s <= 1; s += 2) tor.push(arc(0.17 - abs(i - 2) * 0.012, 0.016, 2.6, bone, [0, 0.5, rz], [0, PI / 2, s > 0 ? 0 : PI], 3, 7, [1, 1.1, 1])); }
    tor.push(cy(0.012, 0.012, 0.6, 4, bone, [0, 0.69, 0.0], [PI / 2, 0, 0]), ell(0.05, 0.04, 0.05, bone, [0, 0.46, 0.34], null, 5, 4), ell(0.1, 0.07, 0.09, bone, [0, 0.4, 0.28], null, 6, 5));
    ps.rigid(mg(tor), 'body');
    ps.chain(mg([cy(0.045, 0.07, 0.34, 6, bone, [0, 0.74, -0.34], [0.5, 0, 0])]), ['body', 'neck'], function (x, y) { return clamp((y - 0.58) / 0.2, 0, 1); });
    ps.rigid(mg([ell(0.14, 0.12, 0.15, bone, [0, 0.87, -0.43], null, 9, 7), ell(0.075, 0.065, 0.12, bone, [0, 0.82, -0.56], null, 7, 5), ell(0.03, 0.025, 0.02, 0x15101e, [0, 0.83, -0.66], null, 5, 4),
      ell(0.052, 0.058, 0.04, 0x15101e, [-0.075, 0.9, -0.53], null, 6, 5), ell(0.052, 0.058, 0.04, 0x15101e, [0.075, 0.9, -0.53], null, 6, 5),
      cn(0.04, 0.14, 4, bone, [-0.15, 0.95, -0.4], [0, 0, 1.0]), cn(0.04, 0.14, 4, bone, [0.15, 0.95, -0.4], [0, 0, -1.0])]), 'head');
    gl.rigid(boost(mg([ell(0.024, 0.028, 0.02, 0xffb347, [-0.075, 0.9, -0.55], null, 5, 4), ell(0.024, 0.028, 0.02, 0xffb347, [0.075, 0.9, -0.55], null, 5, 4)]), 3.6), 'head');
    for (s = -1; s <= 1; s += 2) {
      var an = s < 0 ? 'antL' : 'antR';
      ps.rigid(mg([cy(0.016, 0.022, 0.3, 5, bone, [s * 0.1, 1.1, -0.4], [0, 0, -s * 0.35]), cy(0.012, 0.016, 0.2, 5, bone, [s * 0.2, 1.2, -0.4], [0, 0, s * 0.5]), cy(0.011, 0.014, 0.16, 5, bone, [s * 0.09, 1.2, -0.45], [0.5, 0, -s * 0.1]), cy(0.011, 0.013, 0.14, 5, bone, [s * 0.15, 1.12, -0.33], [-0.5, 0, -s * 0.3])]), an);
    }
    ps.rigid(mg([cy(0.008, 0.008, 0.14, 4, 0x15101e, [0.26, 1.2, -0.4]), cy(0.06, 0.07, 0.02, 6, 0x15101e, [0.26, 1.0, -0.4]), cy(0.06, 0.05, 0.02, 6, 0x15101e, [0.26, 1.12, -0.4])]), 'lamp');
    gl.rigid(boost(ico(0.055, 1, 0xffb347, [0.26, 1.06, -0.4], null, [1, 1.3, 1]), 4.2), 'lamp');
    ps.rigid(ell(0.05, 0.05, 0.1, bone, [0, 0.56, 0.4], [0.5, 0, 0], 5, 4), 'tail');
    [['fL', 'fLk', -0.1, -0.22], ['fR', 'fRk', 0.1, -0.22], ['bL', 'bLk', -0.1, 0.27], ['bR', 'bRk', 0.1, 0.27]].forEach(function (l) {
      ps.rigid(mg([cy(0.026, 0.02, 0.26, 5, bone, [l[2], 0.36, l[3]]), ico(0.032, 0, bone, [l[2], 0.49, l[3]])]), l[0]);
      ps.rigid(mg([cy(0.018, 0.015, 0.26, 5, bone, [l[2], 0.14, l[3] + 0.015]), ell(0.04, 0.025, 0.05, 0x3a2e55, [l[2], 0.02, l[3] - 0.005], null, 5, 4), ico(0.026, 0, bone, [l[2], 0.27, l[3]])]), l[1]);
    });
    DEER = { def: d, geo: ps.add(gl).build({ strength: 0.5, crevice: 0.3 }) };
    return DEER;
  }
  function deerPose(S, P, B, dt, run, gallop, t) {
    var f = sin(t * gallop), g = cos(t * gallop);
    if (run) {
      P.r(B.fL, f * 0.8, 0, 0); P.r(B.fLk, -(0.5 + 0.5 * g) * 0.9, 0, 0); P.r(B.fR, -f * 0.8, 0, 0); P.r(B.fRk, -(0.5 - 0.5 * g) * 0.9, 0, 0);
      P.r(B.bL, -f * 0.8, 0, 0); P.r(B.bLk, (0.5 + 0.5 * g) * 0.9, 0, 0); P.r(B.bR, f * 0.8, 0, 0); P.r(B.bRk, (0.5 - 0.5 * g) * 0.9, 0, 0);
      P.r(B.body, -0.06 + f * 0.05, 0, 0); P.p(B.body, 0, abs(f) * 0.05, 0);
    }
  }
  PETS.bonedeer = {
    build: function () { var D = deerBuild(); return { def: D.def, geo: D.geo, hover: 0 }; },
    init: function (S) { S.chain = new Chain(1, 36, 3.5); },
    anim: function (S, P, B, dt, speed) {
      var m = S.mood, t = S.t, run = m === 'run';
      S.lift = m === 'cheer' ? abs(sin(t * 6)) * 0.35 : (m === 'dance' ? abs(sin(t * 7.8)) * 0.1 : (m === 'fly' ? 1.4 : 0));
      deerPose(S, P, B, dt, run || m === 'fly', 12, t);
      if (m === 'cheer') { P.r(B.body, -0.5, 0, 0); P.r(B.fL, 1.1, 0, 0); P.r(B.fR, 1.1, 0, 0); }
      if (m === 'idle') { P.r(B.neck, 0.1 + sin(t * 0.9) * 0.08, sin(t * 0.5) * 0.3, 0); P.r(B.head, sin(t * 0.7) * 0.15, 0, 0); P.r(B.antR, 0, 0, sin(t * 1.5) * 0.04); }
      if (m === 'dance') { P.r(B.body, 0, sin(t * 3.9) * 0.2, sin(t * 3.9) * 0.1); P.r(B.head, 0, 0, sin(t * 3.9) * 0.3); }
      S.chain.step(dt, (run ? 5 : 0) + sin(t * 1.5) * 1.5, sin(t * 1.9) * (m === 'idle' ? 5 : 2), run ? -0.4 : 0.0, 0, 0, 0); S.chain.write(P, [B.lamp], 1);
      P.r(B.tail, sin(t * 6) * 0.3, 0, 0);
      S.lam = 16;
    }
  };

  A.makePet = function (id) {
    var K = PETS[id]; if (!K) return null;
    if (!K.cache) K.cache = K.build();
    var cache = K.cache, def = cache.def, rig = makeRig(def), bones = rig.bones, B = def.idx;
    var inner = new THREE.Group(), outer = new THREE.Group(); outer.name = 'pet_' + id; outer.add(inner); inner.add(rig.group);
    var m1 = skinMesh(rig, cache.geo.main, bodyMat(false)), m2 = cache.geo.glow ? skinMesh(rig, cache.geo.glow, glowMat(), false) : null;
    var P = new Poser(def.n.length);
    var S = { mood: 'idle', t: Math.random() * 5, lift: 0, lam: 14, ay: 0, chain: null };
    if (K.init) K.init(S);
    var py = 0, pvy = 0, curLift = 0, hasPrev = false;
    var pet = {
      object3d: outer, id: id,
      setMood: function (m) { if (m !== S.mood) { S.mood = m; if (id === 'bat' || id === 'raven') S.t += 0; } },
      update: function (dt, speed) {
        dt = dt > 0 ? (dt > 0.1 ? 0.1 : dt) : 0.0001; S.t += dt;
        if (!hasPrev) { py = outer.position.y; hasPrev = true; }
        var vy = (outer.position.y - py) / dt; py = outer.position.y; S.ay += ((vy - pvy) / dt - S.ay) * 0.2; pvy = vy;
        P.begin(); S.lift = 0; K.anim(S, P, B, dt, speed || 0);
        P.apply(dt, S.lam, bones, def.rest);
        var want = S.lift + (cache.hover || 0) * (S.mood === 'idle' && id === 'bat' ? 0 : 0);
        curLift += (want - curLift) * (1 - exp(-dt * 10));
        inner.position.y = id === 'bat' ? curLift - 0.0 : curLift;
        touchRig(rig);
      },
      dispose: function () { rig.skeleton.dispose(); if (outer.parent) outer.parent.remove(outer); }
    };
    pet.update(0.016, 0);
    return pet;
  };
  A._deer = function () { return { build: deerBuild, pose: deerPose }; };

  /* ================================================================== THE CHEERY CREW */
  var KD = null, KB = null, KGEO = {};
  function kidDef() {
    if (KD) return KD;
    var d = new RigDef();
    d.bone('root', null, 0, 0, 0); d.bone('hips', 'root', 0, 0.45, 0); d.bone('torso', 'hips', 0, 0.62, 0); d.bone('head', 'torso', 0, 0.98, 0);
    d.bone('eL0', 'head', -0.17, 1.28, 0.02); d.bone('eL1', 'eL0', -0.2, 1.58, 0.02); d.bone('eR0', 'head', 0.17, 1.28, 0.02); d.bone('eR1', 'eR0', 0.2, 1.58, 0.02);
    d.bone('hat0', 'head', 0, 1.34, 0.0); d.bone('hat1', 'hat0', 0, 1.62, 0.0); d.bone('tail', 'hips', 0, 0.55, 0.26);
    d.bone('armL', 'torso', -0.3, 0.92, 0); d.bone('armR', 'torso', 0.3, 0.92, 0); d.bone('legL', 'hips', -0.13, 0.45, 0); d.bone('legR', 'hips', 0.13, 0.45, 0);
    d.finish(); KD = d; KB = d.idx; return d;
  }
  var SEASON_KID = {
    winter: { name: 'elf', skin: 0xf3c9aa, v: [{ top: 0x1f8f4f, hat: 0xd32f2f, belt: 0xd32f2f }, { top: 0xd32f2f, hat: 0x1f8f4f, belt: 0x1f8f4f }, { top: 0x6a3aa8, hat: 0xd32f2f, belt: 0xffc83d }] },
    spring: { name: 'bunny', skin: 0xf6f0f3, v: [{ fur: 0xf6f0f3, top: 0xf9c4d8 }, { fur: 0xf7b4cc, top: 0xc8f0d4 }, { fur: 0xd4c0f2, top: 0xfff0a8 }] },
    summer: { name: 'sun', skin: 0xe9b88c, v: [{ top: 0xff5a8a, hat: 0xe9c46a, mode: 'hat' }, { top: 0x2ec4b6, mode: 'ball' }, { top: 0xffa62b, hat: 0xffe066, mode: 'ring' }] },
    autumn: { name: 'pumpkin', skin: 0xff8a1f, v: [{ top: 0x5b3a8c, hat: 0, size: 1.0 }, { top: 0x7a4a24, hat: 0x2a1d3e, size: 1.0 }, { top: 0x2f6d4a, hat: 0, size: 0.82 }] }
  };
  function candyCane(len) {
    var shaft = cy(0.03, 0.03, len, 6, 0xf4efe6, [0, len / 2, 0]);
    facePaint(shaft, function (x, y) { return Math.floor(y / 0.09) % 2 ? 0xe53935 : 0xf4efe6; });
    var hook = arc(0.1, 0.03, 3.4, 0xe53935, [0.1, len, 0], [0, 0, 0.0], 5, 10);
    facePaint(hook, function (x, y, z, f) { return f % 2 ? 0xe53935 : 0xf4efe6; });
    return mg([shaft, hook]);
  }
  function kidGeo(season, vi) {
    var key = season + vi; if (KGEO[key]) return KGEO[key];
    var d = kidDef(), ps = new PartSet(d), gl = new PartSet(d, true), S = SEASON_KID[season], v = S.v[vi], s, i;
    var skin = v.fur || S.skin, headSz = season === 'autumn' ? (v.size || 1) : 1;
    var teeth = 0xfffaf0, grinC = 0x6a1020;
    function grin(zf, y, sc, glowFace) {
      var f = [arc(0.2 * sc, 0.035 * sc, 2.7, grinC, [0, y + 0.17 * sc, zf], [0, 0, -PI / 2 - 1.35], 4, 12), arc(0.185 * sc, 0.03 * sc, 2.4, teeth, [0, y + 0.165 * sc, zf - 0.012], [0, 0, -PI / 2 - 1.2], 4, 11)];
      for (s = -1; s <= 1; s += 2) {
        f.push(arc(0.06 * sc, 0.015 * sc, PI, 0x201020, [s * 0.14 * sc, y + 0.2 * sc, zf + 0.005], [0, 0, 0], 3, 7));
        f.push(ell(0.05 * sc, 0.035 * sc, 0.012, 0xf08aa0, [s * 0.25 * sc, y + 0.08 * sc, zf + 0.01], null, 5, 4));
      }
      return f;
    }
    // ---- body (shared)
    var topC = v.top, legC = season === 'winter' ? 0xf4efe6 : (season === 'spring' ? (v.fur) : (season === 'summer' ? 0x2a2f55 : 0x3a2a4a));
    ps.rigid(mg([cy(0.2, 0.26, 0.5, 9, topC, [0, 0.78, 0], null, [1.05, 1, 0.9], true)]), 'torso');
    ps.rigid(cy(0.25, 0.24, 0.16, 9, topC, [0, 0.52, 0], null, [1.05, 1, 0.9]), 'hips');
    for (s = -1; s <= 1; s += 2) {
      var arm = mg([cy(0.06, 0.055, 0.46, 6, season === 'summer' ? skin : topC, [s * 0.3, 0.72, 0], null, null, true), ell(0.075, 0.075, 0.075, season === 'winter' ? 0xf4efe6 : skin, [s * 0.3, 0.47, 0], null, 6, 5)]);
      ps.rigid(arm, s < 0 ? 'armL' : 'armR');
      var leg = mg([cy(0.07, 0.065, 0.36, 6, legC, [s * 0.13, 0.27, 0], null, null, true), ell(0.09, 0.06, 0.15, season === 'winter' ? 0x15602f : (season === 'autumn' ? 0x2a1d3e : (season === 'spring' ? 0xf0a0c0 : 0xfff1c2)), [s * 0.13, 0.05, -0.04], null, 6, 5)]);
      if (season === 'winter') facePaint(leg, function (x, y) { return y > 0.1 && Math.floor(y / 0.06) % 2 ? 0xe53935 : undefined; });
      ps.rigid(leg, s < 0 ? 'legL' : 'legR');
    }
    // ---- head / face per season
    var headG = [], hz = -0.33;
    if (season === 'autumn') {
      var pk = ell(0.47 * headSz, 0.41 * headSz, 0.44 * headSz, 0xff8a1f, [0, 1.2, 0], null, 14, 9);
      facePaint(pk, function (x, y, z) { return Math.floor((Math.atan2(z, x) / TAU + 1) * 14) % 2 ? 0xff7a14 : 0xff9a2e; });
      bakeLight(pk, { top: 0.15, bottom: 0.25 });
      ps.rigid(pk, 'head');
      ps.chain(mg([cy(0.06, 0.09, 0.2, 6, 0x4a7a2a, [0, 1.64 * headSz + (1 - headSz) * -0.1, 0.0]), arc(0.1, 0.035, 2.4, 0x4a7a2a, [0.1, 1.78, 0], [0, 0, 1.6], 4, 7)]), ['hat0', 'hat1'], function (x, y) { return clamp((y - 1.55) / 0.2, 0, 1); });
      var cf = [];   // carved face (glows)
      for (s = -1; s <= 1; s += 2) cf.push(shp([[0, 0.1], [0.09, -0.07], [-0.09, -0.07]], 0xffd24a, [s * 0.17 * headSz, 1.3, -0.44 * headSz], null, [headSz, headSz, 1]));
      cf.push(shp([[0, 0.02], [0.06, -0.05], [-0.06, -0.05]], 0xffd24a, [0, 1.2, -0.45 * headSz]));
      var gz = [[-0.3, 1.14], [-0.2, 1.1], [-0.1, 1.06], [0, 1.04], [0.1, 1.06], [0.2, 1.1], [0.3, 1.14]];
      var mouth = [[-0.3, 1.14], [-0.22, 1.0], [-0.13, 1.1], [-0.06, 0.98], [0.0, 1.08], [0.06, 0.98], [0.13, 1.1], [0.22, 1.0], [0.3, 1.14], [0.2, 1.17], [0, 1.1], [-0.2, 1.17]];
      cf.push(shp(mouth.map(function (q) { return [q[0] * headSz, q[1] - 0.0]; }), 0xffc030, [0, 0, -0.455 * headSz]));
      gl.rigid(boost(mg(cf), 4.0), 'head');
      if (v.hat) ps.chain(mg([cy(0.62 * headSz, 0.62 * headSz, 0.03, 12, v.hat, [0, 1.58 * headSz, 0]), cn(0.34, 0.8, 8, v.hat, [0, 2.0 * headSz, 0.0], [0.12, 0, 0]), cy(0.36, 0.36, 0.1, 8, 0xff7a1a, [0, 1.65 * headSz, 0])]), ['hat0', 'hat1'], function (x, y) { return clamp((y - 1.9) / 0.3, 0, 1); });
    } else if (season === 'summer' && v.mode === 'ball') {
      var ball = ell(0.5, 0.5, 0.5, 0xffffff, [0, 1.22, 0], null, 12, 9);
      facePaint(ball, function (x, y, z) { var k = Math.floor((Math.atan2(z, x) / TAU + 1) * 6) % 6; return [0xff5a3a, 0xffffff, 0xffd23a, 0xffffff, 0x2ec4ff, 0xffffff][k]; });
      bakeLight(ball, { top: 0.15, bottom: 0.2 }); ps.rigid(ball, 'head');
      ps.rigid(mg(grin(-0.48, 1.04, 1.3).concat([cy(0.06, 0.06, 0.04, 6, 0xffffff, [0, 1.72, 0]), cy(0.04, 0.04, 0.05, 6, 0xe53935, [0, 1.74, 0])])), 'head');
    } else {
      var hd = ell(0.4, 0.37, 0.37, skin, [0, 1.17, 0], null, 12, 9); bakeLight(hd, { top: 0.12, bottom: 0.15 }); ps.rigid(hd, 'head');
      ps.rigid(mg(grin(-0.34, 1.0, 1.0)), 'head');
      if (season === 'winter') {
        ps.rigid(mg([cn(0.07, 0.24, 4, skin, [-0.44, 1.22, 0.0], [0, 0, 1.25]), cn(0.07, 0.24, 4, skin, [0.44, 1.22, 0.0], [0, 0, -1.25])]), 'head');
        var hatG = floppyCone(1.3, 0.62, 0.42, [v.hat, vi === 2 ? 0xf4efe6 : v.hat], -0.34, 0.1, vi === 2 ? [6, 1.5] : null);
        ps.chain(hatG, ['hat0', 'hat1'], function (x, y) { return clamp((y - 1.55) / 0.3, 0, 1); });
        ps.rigid(mk(new THREE.TorusGeometry(0.4, 0.06, 5, 16), 0xf6f3f7, [0, 1.3, 0], [PI / 2, 0, 0], null, false), 'head');
        ps.chain(ico(0.09, 1, 0xf6f3f7, [0, 1.78, 0.32], null, null, true), ['hat0', 'hat1'], function () { return 1; });
        gl.chain(boost(ico(0.05, 1, 0xffe9a0, [0.0, 1.86, 0.34]), 3.4), ['hat0', 'hat1'], function () { return 1; });
        ps.rigid(mg([cy(0.22, 0.27, 0.06, 9, v.belt, [0, 0.64, 0], null, [1.05, 1, 0.9]), bx(0.1, 0.09, 0.03, C_GOLD, [0, 0.64, -0.24])]), 'torso');
      } else if (season === 'spring') {
        for (s = -1; s <= 1; s += 2) {
          var en = s < 0 ? ['eL0', 'eL1'] : ['eR0', 'eR1'];
          ps.chain(mg([ell(0.09, 0.3, 0.05, skin, [s * 0.2, 1.62, 0.0], [0, 0, -s * 0.15], 7, 5), ell(0.05, 0.22, 0.02, 0xf5a0b8, [s * 0.2, 1.62, -0.04], [0, 0, -s * 0.15], 6, 4)]), en, function (x, y) { return clamp((y - 1.4) / 0.25, 0, 1); });
        }
        ps.rigid(mg([bx(0.06, 0.1, 0.02, 0xffffff, [-0.04, 0.92, -0.335]), bx(0.06, 0.1, 0.02, 0xffffff, [0.04, 0.92, -0.335])]), 'head');
        var fl = [], fc = [0xff7ab8, 0xffe066, 0xffffff, 0xc27bff, 0xff7ab8];
        for (i = 0; i < 9; i++) { var a = i / 9 * TAU; fl.push(ico(0.06, 0, fc[i % 5], [cos(a) * 0.36, 1.43 + 0.02 * sin(a * 3), sin(a) * 0.34], null, [1, 0.7, 1]), ico(0.025, 0, 0xffd23a, [cos(a) * 0.36, 1.46, sin(a) * 0.34])); }
        ps.rigid(mg(fl), 'head');
        ps.rigid(mg([ell(0.13, 0.13, 0.13, 0xffffff, [0, 0.6, 0.38], null, 7, 5)]), 'hips');
        ps.rigid(mg([ell(0.13, 0.13, 0.13, 0xffffff, [0, 0.6, 0.38], null, 7, 5)]), 'tail');
      } else if (season === 'summer') {
        if (v.hat) ps.rigid(mg([lat([[0, 1.5], [0.26, 1.52], [0.34, 1.42], [0.5, 1.38], [0.72, 1.34], [0.8, 1.3]], 14, v.hat), cy(0.34, 0.34, 0.07, 12, 0xe53935, [0, 1.42, 0])]), 'head');
        if (v.mode === 'ring') ps.rigid(mg([mk(new THREE.TorusGeometry(0.3, 0.1, 6, 14), 0xffe066, [0, 0.56, 0], [PI / 2, 0, 0], [1.05, 0.9, 1]), ell(0.07, 0.06, 0.07, 0xffa62b, [0, 0.62, -0.38], null, 5, 4)]), 'hips');
        ps.rigid(mg([bx(0.25, 0.07, 0.04, 0x15101e, [0, 1.3, -0.345]), bx(0.1, 0.04, 0.04, 0x15101e, [0, 1.3, -0.345])]), 'head');
      }
    }
    var geo = ps.add(gl).build({ strength: 0.5, crevice: 0.3 });
    KGEO[key] = geo;
    return geo;
  }

  function makeKid(season, vi, phase) {
    var def = kidDef(), rig = makeRig(def), B = KB, bones = rig.bones, P = new Poser(def.n.length);
    var cache = kidGeo(season, vi), m1 = skinMesh(rig, cache.main, bodyMat(false)), m2 = cache.glow ? skinMesh(rig, cache.glow, glowMat(), false) : null;
    var chE = [new Chain(2, 34, 3.5, 0.9), new Chain(2, 34, 3.5, 0.9)], chH = new Chain(2, 40, 4.5, 0.9), chT = new Chain(1, 50, 5);
    var staff = null;
    var kid = { rig: rig, P: P, phase: phase, t: 0, m1: m1, m2: m2, season: season, vi: vi, staff: null };
    kid.setSeason = function (sn, v2) {
      var g = kidGeo(sn, v2); m1.geometry = g.main;
      if (g.glow) { if (!m2) kid.m2 = m2 = skinMesh(rig, g.glow, glowMat(), false); else m2.geometry = g.glow; m2.visible = true; } else if (m2) m2.visible = false;
      kid.season = sn; kid.vi = v2;
      if (kid.staff) kid.staff.visible = sn === 'winter';
      if (sn === 'winter' && !kid.staff) { var sm = new THREE.Mesh(candyGeo(), M.vc({ rim: 0.5, rimColor: 0xffffff })); sm.castShadow = true; bones[B.armR].add(sm); sm.position.set(0, -0.45, -0.07); kid.staff = sm; }
    };
    kid.setSeason(season, vi);
    kid.update = function (dt, mode, speed, ctx) {
      var t = kid.t += dt, ph = t * 11 + phase * 2.3, f = sin(ph), g = cos(ph), bounce, i;
      P.begin();
      var pr = phase * 6.28;
      switch (mode) {
        case 'scared': {
          var sh = sin(t * 38 + pr) * 0.06;
          P.r(B.hips, 0.25, 0, sh); P.r(B.torso, 0.2, 0, -sh); P.r(B.head, -0.2, 0, 0); P.p(B.hips, 0, -0.1, 0);
          P.r(B.armL, 2.5 + sh * 3, 0, -0.3); P.r(B.armR, 2.5 - sh * 3, 0, 0.3); P.r(B.legL, 0.2, 0, -0.1); P.r(B.legR, -0.2, 0, 0.1);
          break; }
        case 'catch': {
          var lp = (sin(t * 6 + pr) * 0.5 + 0.5);
          P.p(B.root, 0, 0.4 + lp * 0.35, 0); P.r(B.hips, -0.45, 0, 0); P.r(B.torso, -0.2, 0, 0); P.r(B.head, 0.35, 0, 0);
          P.r(B.armL, 1.55, 0, -1.1 - lp * 0.3); P.r(B.armR, 1.55, 0, 1.1 + lp * 0.3); P.r(B.legL, 1.0, 0, -0.2); P.r(B.legR, 0.7, 0, 0.2);
          break; }
        case 'dance': {
          var b = t * 112 / 60 * PI, bs = sin(b), bc = cos(b);
          P.p(B.hips, 0, abs(bs) * 0.12, 0); P.r(B.hips, 0, bc * 0.2, bs * 0.1); P.r(B.head, 0, 0, bs * 0.25);
          P.r(B.armL, 1.5 + bs * 1.2, 0, -0.5 - bc * 0.4); P.r(B.armR, 1.5 - bs * 1.2, 0, 0.5 + bc * 0.4); P.r(B.legL, bs * 0.5, 0, 0); P.r(B.legR, -bs * 0.5, 0, 0);
          break; }
        case 'cheer': {
          var cb = abs(sin(t * 7 + pr));
          P.p(B.root, 0, cb * 0.3, 0); P.r(B.hips, 0, 0, 0); P.r(B.armL, 2.9 + sin(t * 12 + pr) * 0.3, 0, -0.5); P.r(B.armR, 2.9 - sin(t * 12 + pr) * 0.3, 0, 0.5); P.r(B.legL, 0.2, 0, 0); P.r(B.legR, -0.2, 0, 0);
          break; }
        case 'idle': {
          var ib = abs(sin(t * 3 + pr));
          P.p(B.hips, 0, ib * 0.06, 0); P.r(B.head, 0.0, sin(t * 1.3 + pr) * 0.3, sin(t * 2 + pr) * 0.1);
          P.r(B.armL, 0.0, 0, -0.35); P.r(B.armR, 2.6 + sin(t * 6) * 0.4, 0, 0.4); break; }
        default: {   // chase: over-eager bouncy run, arms out for a hug
          bounce = abs(sin(ph));
          P.p(B.hips, 0, bounce * 0.13, 0); P.r(B.hips, -0.22, g * 0.1, f * 0.06); P.r(B.torso, -0.1, 0, 0); P.r(B.head, 0.2 + bounce * 0.1, 0, sin(ph * 0.5) * 0.12);
          P.r(B.legL, f * 1.0, 0, -0.04); P.r(B.legR, -f * 1.0, 0, 0.04);
          P.r(B.armL, 1.5 + g * 0.35, 0, -0.45); P.r(B.armR, 1.5 - g * 0.35, 0, 0.45);
          break; }
      }
      var ex = mode === 'chase' ? sin(ph * 2) * 30 : (mode === 'catch' ? -20 : sin(t * 5 + pr) * 6);
      var wantE = kid.season === 'spring';
      chE[0].step(dt, ex, sin(t * 3 + pr) * 5, -0.15, -0.2, 0, 0); chE[1].step(dt, ex, sin(t * 3 + pr + 1) * 5, -0.15, 0.2, 0, 0);
      chE[0].write(P, [B.eL0, B.eL1]); chE[1].write(P, [B.eR0, B.eR1]);
      chH.step(dt, ex * 0.7, sin(t * 2.3 + pr) * 5, -0.25, 0, -0.2, 0); chH.write(P, [B.hat0, B.hat1]);
      P.apply(dt, mode === 'dance' ? 26 : 15, bones, def.rest);
      if (kid.staff) kid.staff.rotation.x = -P.C[B.armR * 9] * 0.92 + 0.15;
      touchRig(rig);
    };
    return kid;
  }
  var _candy = null;
  function candyGeo() { return _candy || (_candy = candyCane(1.4)); }

  A.makeCrew = function (seasonId) {
    var group = new THREE.Group(); group.name = 'crew';
    var season = SEASON_KID[seasonId] ? seasonId : 'winter', mode = 'chase', kids = [], i;
    var X = [-1.5, 0.2, 1.6], Z = [0.5, -0.7, 1.0];
    for (i = 0; i < 3; i++) { var k = makeKid(season, i, i * 0.37); k.rig.group.position.set(X[i], 0, Z[i]); k.rig.group.rotation.y = 0; group.add(k.rig.group); kids.push(k); }
    var C = {
      object3d: group, season: season,
      update: function (dt, speed) { dt = dt > 0 ? (dt > 0.1 ? 0.1 : dt) : 0.0001; for (var j = 0; j < 3; j++) kids[j].update(dt, mode, speed || 0); },
      setMode: function (m) { mode = m; },
      setSeason: function (s) { if (!SEASON_KID[s]) return; C.season = season = s; for (var j = 0; j < 3; j++) kids[j].setSeason(s, j); },
      dispose: function () { for (var j = 0; j < 3; j++) kids[j].rig.skeleton.dispose(); if (group.parent) group.parent.remove(group); }
    };
    C.update(0.016, 0);
    return C;
  };

  /* ================================================================== SKELETON SLEIGH */
  var SLG = null;
  function sleighGeo() {
    if (SLG) return SLG;
    var m = [], g = [], s, i, blk = 0x17111f, gold = C_GOLD;
    m.push(bx(1.3, 0.12, 2.3, blk, [0, 0.3, 0.1]));
    for (s = -1; s <= 1; s += 2) {
      m.push(bx(0.1, 0.5, 2.1, blk, [s * 0.62, 0.62, 0.15]), bx(0.12, 0.07, 2.15, gold, [s * 0.62, 0.9, 0.15]), bx(0.08, 0.05, 2.0, gold, [s * 0.62, 0.38, 0.15]));
      m.push(bx(0.06, 0.06, 2.9, 0xd7dbea, [s * 0.52, 0.08, 0.0]), arc(0.34, 0.04, 1.7, 0xd7dbea, [s * 0.52, 0.42, -1.45], [0, PI / 2, -0.1], 4, 8), bx(0.04, 0.34, 0.04, 0xd7dbea, [s * 0.52, 0.2, 0.7]), bx(0.04, 0.34, 0.04, 0xd7dbea, [s * 0.52, 0.2, -0.7]));
      m.push(ell(0.14, 0.2, 0.14, blk, [s * 0.62, 0.95, -1.15], null, 6, 5));   // front scroll posts
      m.push(cy(0.025, 0.03, 0.9, 5, 0x3a2e55, [s * 0.62, 1.35, -1.05]), cy(0.085, 0.07, 0.04, 6, blk, [s * 0.62, 1.24, -1.05]), cy(0.07, 0.085, 0.04, 6, blk, [s * 0.62, 1.52, -1.05]), arc(0.1, 0.02, 3.2, gold, [s * 0.62 + s * 0.1, 1.82, -1.05], [0, 0, PI / 2], 3, 7));
      g.push(boost(ico(0.075, 1, 0xffb347, [s * 0.62, 1.38, -1.05], null, [1, 1.3, 1]), 4.2));
      for (i = 0; i < 7; i++) g.push(boost(ico(0.04, 0, 0xffe08a, [s * 0.66, 0.84 + 0.0, -0.8 + i * 0.32 + (i % 2) * 0.0]), 3.4));
    }
    m.push(bx(1.2, 0.6, 0.1, blk, [0, 0.7, 1.2]), arc(0.62, 0.05, PI, gold, [0, 1.0, 1.2], [0, 0, 0], 4, 14), bx(1.0, 0.28, 0.7, 0x4a1a36, [0, 0.52, 0.45]), bx(1.0, 0.1, 0.72, gold, [0, 0.68, 0.45]));
    m.push(bx(1.1, 0.5, 0.16, blk, [0, 0.62, -1.2]), arc(0.55, 0.06, PI, gold, [0, 0.86, -1.2], [0, 0, 0], 4, 14));
    m.push(ell(0.28, 0.4, 0.25, 0xd9304a, [0.0, 0.62, 0.95], null, 7, 5), ell(0.25, 0.3, 0.2, 0xffc83d, [0.3, 0.55, 0.85], null, 6, 5));   // presents in the back
    var a = mg(m); bakeLight(a, { top: 0.12, bottom: 0.2 }); G.ao(a, { strength: 0.45, ground: false, crevice: 0.4 });
    SLG = { main: a, glow: mg(g) };
    return SLG;
  }
  A.makeSleigh = function () {
    var group = new THREE.Group(), body = new THREE.Group(), mode = 'fly', i; group.name = 'sleigh'; group.add(body);
    var sg = sleighGeo(), sm = new THREE.Mesh(sg.main, M.vc({ rim: 0.55, rimColor: 0xc8c0ff, vcGlow: 0.12, emissive: 0x000000 })); sm.castShadow = true; body.add(sm);
    var gm = new THREE.Mesh(sg.glow, glowStatic()); body.add(gm);
    var seat = new THREE.Object3D(); seat.position.set(0, 0.36, 0.0); body.add(seat);
    var deer = [], DX = [-0.8, 0.8, -0.8, 0.8], DZ = [-3.6, -3.6, -6.0, -6.0], harness = [];
    var hm = [];
    for (i = 0; i < 4; i++) {
      var dr = A.makePet('bonedeer'); dr.setMood('fly'); dr.object3d.scale.setScalar(1.3); dr.object3d.position.set(DX[i], -1.4 * 1.3 + 0.2, DZ[i]); dr.object3d.rotation.y = 0;
      for (var k = 0; k < 40; k++) dr.update(0.016, 20);
      body.add(dr.object3d); deer.push(dr);
    }
    // harness lines + jingle bells on the traces
    for (i = 0; i < 4; i++) { var x0 = DX[i], z0 = DZ[i] + 0.6; hm.push(bx(0.025, 0.025, Math.abs(z0 + 1.2), 0x2a1d3e, [x0 * 0.5 + (i < 2 ? x0 * 0.0 : 0), 0.78, (z0 - 1.2) / 2], [0, Math.atan2(x0 * 0.5 - 0.0, 1) * 0.0, 0])); }
    var bellsG = [];
    for (i = 0; i < 10; i++) bellsG.push(ico(0.045, 1, 0xffe08a, [(i % 2 ? 0.8 : -0.8) * 0.9, 0.72 - (i % 2) * 0.1, -1.8 - i * 0.4]));
    var hmesh = new THREE.Mesh(mg(hm), M.vc()); body.add(hmesh);
    var bells = new THREE.Mesh(boost(mg(bellsG), 3.4), glowStatic()); body.add(bells);
    // finale: ribbons + sparkles
    var finale = new THREE.Group(); finale.visible = false; body.add(finale);
    var RIB = 4, SEG = 14, rpos = new Float32Array(RIB * (SEG + 1) * 2 * 3), rcol = new Float32Array(RIB * (SEG + 1) * 2 * 3), ridx = [], rc = [0xe53935, 0xffc83d, 0x1fae6a, 0x9bd8ff];
    for (var r = 0; r < RIB; r++) {
      var c = U.color(rc[r]);
      for (i = 0; i <= SEG; i++) { var o = (r * (SEG + 1) + i) * 6; for (var q = 0; q < 2; q++) { rcol[o + q * 3] = c.r * (1 + 0.8 * (1 - i / SEG)); rcol[o + q * 3 + 1] = c.g * (1 + 0.8 * (1 - i / SEG)); rcol[o + q * 3 + 2] = c.b * (1 + 0.8 * (1 - i / SEG)); } }
      for (i = 0; i < SEG; i++) { var b0 = (r * (SEG + 1) + i) * 2; ridx.push(b0, b0 + 1, b0 + 2, b0 + 1, b0 + 3, b0 + 2); }
    }
    var rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(rpos, 3)); rg.setAttribute('color', new THREE.BufferAttribute(rcol, 3)); rg.setIndex(ridx);
    rg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(rpos.length).map(function (v, ix) { return ix % 3 === 1 ? 1 : 0; }), 3)); rg.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 4), 10);
    var rmesh = new THREE.Mesh(rg, M.vc({ side: THREE.DoubleSide, vcGlow: 0.5, emissive: 0x000000 })); rmesh.frustumCulled = false; finale.add(rmesh);
    var spark = new PS(120, true); finale.add(spark.object3d);
    var acc = 0, T = 0, rx = [-0.62, 0.62, -0.62, 0.62], ry = [1.52, 1.52, 0.9, 0.9];
    var S = {
      object3d: group, seat: seat,
      setMode: function (m) { mode = m === 'finale' ? 'finale' : 'fly'; finale.visible = mode === 'finale'; },
      update: function (dt, t) {
        dt = dt > 0 ? (dt > 0.1 ? 0.1 : dt) : 0.0001; T += dt; t = t === undefined ? T : t;
        body.position.y = sin(t * 2.0) * 0.12; body.rotation.z = sin(t * 1.3) * 0.04; body.rotation.x = sin(t * 1.7) * 0.025 - 0.03;
        for (var d = 0; d < 4; d++) { deer[d].update(dt, 20); }
        bells.scale.setScalar(1 + 0.05 * sin(t * 14));
        if (mode === 'finale') {
          for (var r2 = 0; r2 < RIB; r2++) {
            for (var i2 = 0; i2 <= SEG; i2++) {
              var u = i2 / SEG, w = sin(t * 5 - u * 7 + r2 * 1.7) * 0.28 * u, o2 = (r2 * (SEG + 1) + i2) * 6;
              var px2 = rx[r2] + w + (rx[r2] < 0 ? -1 : 1) * u * 0.6, py2 = ry[r2] + sin(t * 4.2 - u * 6 + r2) * 0.22 * u - u * 0.3, pz2 = 1.1 + u * 4.5;
              rpos[o2] = px2; rpos[o2 + 1] = py2 + 0.07; rpos[o2 + 2] = pz2; rpos[o2 + 3] = px2; rpos[o2 + 4] = py2 - 0.07; rpos[o2 + 5] = pz2;
            }
          }
          rg.attributes.position.needsUpdate = true;
          spark.colors(0xffe9a0, 3.4, 0xff9a2a, 1).look(1, 0, 0.5, 3, 0.4); acc += dt * 40;
          while (acc >= 1) { acc -= 1; spark.spawn((Math.random() - 0.5) * 1.6, 0.5 + Math.random() * 1.2, 1.2 + Math.random() * 0.6, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6, 4 + Math.random() * 2, 0.8 + Math.random() * 0.8, 0.14 + Math.random() * 0.14, 0.02, Math.random() < 0.5 ? 6 : 0); }
          spark.update(dt, 0);
        }
      },
      dispose: function () { for (var d = 0; d < 4; d++) deer[d].dispose(); rg.dispose(); spark.dispose(); if (group.parent) group.parent.remove(group); }
    };
    S.update(0.016, 0);
    return S;
  };
})();
