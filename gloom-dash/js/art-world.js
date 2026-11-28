/* Florence's Gloom Dash - art-world.js (J2): GD.ArtWorld
 *
 * Four handcrafted miniature worlds (winter / spring / summer / autumn), the sky dome, 25 obstacles (the 24 of spec 6 + a_ghost for the
 * ghost parade), season gates, weather, the dance stage and the finale set. Everything is code: vertex-coloured low poly merged per chunk,
 * custom shaders for sky / water / ice / mist / rain / disco floor, all through GD.mat.patch (curved world, fog, shared tone-map + grade).
 *
 * Contract notes for the engine (J3):
 *   - seasons[id].sunDir is the direction TOWARDS the light (light.position = sunDir * k). Colours are sRGB hex numbers: hand them to three
 *     with GD.util.color(hex). seasons[id].grade is the GD.post grade object (lerp two of them with P.lerpGrade).
 *   - createChunk(season, rng, {index, event}) : `index` is the global chunk number (continuity of terrain/noise across chunk seams, landmark every
 *     5th chunk). Chunks are built from per-season prefab libraries that are baked on first use; call GD.ArtWorld.prewarm() (or prewarm(id)) at
 *     load time so the first createChunk is cheap.
 *   - createWeather(): the camera does not move much in this game, so W.object3d simply sits at the origin; W.update(dt, speed) streams the
 *     particles toward +Z like the world. Lightning = a full-screen additive wash inside W.object3d (HDR, so it blooms) + W.lightLevel (0..1)
 *     the engine may add to hemi intensity. W.setEvent() also drives the sky (storm darkening, heat glare, ghost glow) and the wet-look of water.
 *   - createObstacle: roller kind is 'roller' (w=h=d=1.6). Extra id 'a_ghost' (kind 'high', 2.4 x 2.6 x 0.6) = a friendly bobbing ghost for the
 *     ghost parade. Trains: O.rampLen = 3 when ramp, else 0. O.object3d origin: ground, +Z face at z=0, body toward -Z.
 *   - createDanceStage(): origin = centre-front. The floor runs from z=+4 (apron) to z=-24, 14 m wide. D.update(dt, beat).
 *   - createFinale(): a 150 m long lit-up strip (z 0 .. -150). Place it like a chunk where the finale starts; V.length = 150.
 */
(function () {
  'use strict';

  var THREE = window.THREE, GD = window.GD;
  if (!THREE || !GD || !GD.geo || !GD.mat) { console.error('[GD.ArtWorld] needs three.js and core.js first'); return; }
  var G = GD.geo, M = GD.mat, U = GD.util;
  var CHUNK = GD.CONST.CHUNK_LEN, LW = GD.CONST.LANE_W, PI = Math.PI, TAU = Math.PI * 2;
  var sin = Math.sin, cos = Math.cos, abs = Math.abs, min = Math.min, max = Math.max, floor = Math.floor, sqrt = Math.sqrt, pow = Math.pow;
  var AW = GD.ArtWorld = {};

  /* ============================================================ small helpers */
  var B = G.box, CY = G.cyl, CO = G.cone, SP = G.sphere, IC = G.ico, TO = G.torus, CA = G.capsule, LA = G.lathe, PL = G.plane;
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function mix(a, b, t) { return a + (b - a) * t; }
  function sstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function lc(hex) { return U.color(hex); }                         // shared LINEAR colour - never mutate
  function mixInto(out, a, b, t) { var A = lc(a), Bc = lc(b); out.set(A.r + (Bc.r - A.r) * t, A.g + (Bc.g - A.g) * t, A.b + (Bc.b - A.b) * t); return out; }
  function lv3(hex, k) { var c = lc(hex); k = k || 1; return new THREE.Vector3(c.r * k, c.g * k, c.b * k); }
  /* multiply vertex colours (emissive / over-bright parts: bloom threshold is ~1.2 in linear) */
  function hot(g, k) { var c = g.attributes.color.array; for (var i = 0; i < c.length; i++) c[i] *= k; return g; }
  /* merge + finish a prefab: o = {smooth, jit, grad:[cb,ct,y0,y1], ao (strength, 0 = off), gh, crev, facets, seed, ground} */
  function prep(list, o) {
    o = o || {};
    var g = G.merge(list);
    if (o.smooth) G.smooth(g, o.smooth);
    if (o.jit) G.jitter(g, o.jit, o.seed || 1, { ground: o.ground !== false });
    if (o.grad) G.gradient(g, o.grad[0], o.grad[1], o.grad[2], o.grad[3]);
    if (o.ao !== 0) G.ao(g, { strength: o.ao === undefined ? 0.6 : o.ao, groundHeight: o.gh, crevice: o.crev === undefined ? 0.7 : o.crev, ground: o.ground !== false });
    if (o.facets !== 0) G.facets(g, o.facets === undefined ? 0.05 : o.facets, o.seed || 1);
    return g;
  }
  function T3(g, pos, rot, sc) { return G.transform(g, pos, rot, sc); }
  function geomOf(list) { return G.merge(list); }
  function R(a, b, rng) { return a + (b - a) * rng(); }

  /* ---- integer hash / value noise for terrain and colour fields (continuous in (x, distance)) */
  function h2(ix, iy, s) {
    var h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s | 0, 1274126177)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function vn(x, y, s) {
    var ix = floor(x), iy = floor(y), fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var a = h2(ix, iy, s), b = h2(ix + 1, iy, s), c = h2(ix, iy + 1, s), d = h2(ix + 1, iy + 1, s);
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }
  function fbm2(x, y, s) { return vn(x, y, s) * 0.55 + vn(x * 2.1 + 7.3, y * 2.1 + 3.1, s + 5) * 0.3 + vn(x * 4.3 + 1.7, y * 4.3 + 9.2, s + 9) * 0.15; }

  /* ============================================================ shared uniforms (water reflection, mist, rain, lightning) */
  var SH = {
    refl: { value: new THREE.Vector3(0.2, 0.2, 0.5) },        // sky colour water reflects (linear)
    lightDir: { value: new THREE.Vector3(0.3, 0.8, 0.3) },
    lightCol: { value: new THREE.Vector3(1, 1, 1) },
    mist: { value: new THREE.Vector3(0.5, 0.5, 0.6) },
    rain: { value: 0 },
    boltU: { value: new THREE.Vector3(0, 0, 0) },
    flash: { value: 0 },
    glare: { value: 0 },
    event: null,
    ev: { ice: 0, storm: 0, heat: 0, ghost: 0 }               // eased 0..1 targets (Sky reads them)
  };
  var EVENT_KEY = { iceslide: 'ice', storm: 'storm', heatwave: 'heat', ghostparade: 'ghost' };

  /* ============================================================ season table (spec 16) */
  var RIM = { winter: 0x9fb4ff, spring: 0xffb8e0, summer: 0xfff0b0, autumn: 0xff9a50 };
  var SEASONS = AW.seasons = {
    winter: {
      name: 'Frostbite Village',
      skyTop: 0x080826, skyMid: 0x241d6b, skyBottom: 0x4a3f9c, fogColor: 0x383283, fogNear: 26, fogFar: 150,
      hemiSky: 0x8190e8, hemiGround: 0x2c1f50, hemiIntensity: 0.68, sunColor: 0xbfcaff, sunIntensity: 0.9, sunDir: [-0.42, 0.78, 0.46], bend: 0.0017,
      grade: { exposure: 1.05, contrast: 1.1, saturation: 1.14, tint: [0.97, 1.0, 1.04], shadows: [0.012, 0.0, 0.055], highlights: [0.06, 0.035, -0.03], vignette: 0.4, grain: 0.3, bloom: { strength: 0.7, radius: 0.6, threshold: 1.2 } }
    },
    spring: {
      name: 'Bloom Bog',
      skyTop: 0x3b2f7a, skyMid: 0xa56fc4, skyBottom: 0xf3b4cf, fogColor: 0xdca3cc, fogNear: 22, fogFar: 135,
      hemiSky: 0xe6c4ff, hemiGround: 0x4f7a3a, hemiIntensity: 0.8, sunColor: 0xffd9c0, sunIntensity: 0.95, sunDir: [0.5, 0.55, 0.5], bend: 0.0016,
      grade: { exposure: 1.08, contrast: 0.97, saturation: 1.1, tint: [1.02, 0.99, 1.03], shadows: [0.035, 0.0, 0.05], highlights: [0.05, 0.04, 0.0], vignette: 0.3, grain: 0.25, bloom: { strength: 0.78, radius: 0.8, threshold: 1.1 } }
    },
    summer: {
      name: 'Sunburn Beach',
      skyTop: 0x1688dc, skyMid: 0x66cdf0, skyBottom: 0xffe6a0, fogColor: 0xffe4a6, fogNear: 40, fogFar: 170,
      hemiSky: 0xfff0c8, hemiGround: 0xe0aa60, hemiIntensity: 0.66, sunColor: 0xfff2cf, sunIntensity: 0.9, sunDir: [0.25, 0.85, 0.35], bend: 0.0016,
      grade: { exposure: 0.98, contrast: 1.1, saturation: 1.32, tint: [1.05, 1.0, 0.92], shadows: [0.04, 0.0, 0.03], highlights: [0.08, 0.05, -0.04], vignette: 0.22, grain: 0.2, bloom: { strength: 0.8, radius: 0.7, threshold: 1.3 } }
    },
    autumn: {
      name: 'Pumpkin Hollow',
      skyTop: 0x170c3a, skyMid: 0x74296b, skyBottom: 0xff8a3c, fogColor: 0x8c4658, fogNear: 24, fogFar: 140,
      hemiSky: 0xd08bb0, hemiGround: 0x3a1c2e, hemiIntensity: 0.52, sunColor: 0xffa050, sunIntensity: 0.6, sunDir: [-0.45, 0.45, 0.5], bend: 0.0016,
      grade: { exposure: 1.0, contrast: 1.14, saturation: 1.12, tint: [1.04, 0.98, 0.97], shadows: [0.05, 0.0, 0.07], highlights: [0.09, 0.04, -0.05], vignette: 0.45, grain: 0.35, bloom: { strength: 0.72, radius: 0.65, threshold: 1.15 } }
    }
  };
  var SEASON_IDS = ['winter', 'spring', 'summer', 'autumn'];
  var SEASON_INDEX = { winter: 0, spring: 1, summer: 2, autumn: 3 };

  /* ============================================================ merge accumulator: place prefab geometries into one chunk mesh (fast typed-array copy) */
  function Acc() { this.q = []; this.n = 0; }
  Acc.prototype.add = function (g, x, y, z, ry, s, k, rx, rz) {
    if (!g) return;
    var sx = 1, sy = 1, sz = 1;
    if (s !== undefined && s !== null) { if (typeof s === 'number') sx = sy = sz = s; else { sx = s[0]; sy = s[1]; sz = s[2]; } }
    this.q.push(g, x, y, z, ry || 0, sx, sy, sz, k === undefined || k === null ? 1 : k, rx || 0, rz || 0);
    this.n += g.attributes.position.count;
  };
  Acc.prototype.build = function () {
    if (!this.n) return null;
    var P = new Float32Array(this.n * 3), N = new Float32Array(this.n * 3), C = new Float32Array(this.n * 3), o = 0, q = this.q;
    for (var i = 0; i < q.length; i += 11) {
      var g = q[i], x = q[i + 1], y = q[i + 2], z = q[i + 3], ry = q[i + 4], sx = q[i + 5], sy = q[i + 6], sz = q[i + 7], k = q[i + 8], rx = q[i + 9], rz = q[i + 10];
      var cy = cos(ry), sY = sin(ry), cx = cos(rx), sX = sin(rx), cz = cos(rz), sZ = sin(rz);
      var m00 = cy * cz + sY * sX * sZ, m01 = -cy * sZ + sY * sX * cz, m02 = sY * cx;
      var m10 = cx * sZ, m11 = cx * cz, m12 = -sX;
      var m20 = -sY * cz + cy * sX * sZ, m21 = sY * sZ + cy * sX * cz, m22 = cy * cx;
      var gp = g.attributes.position.array, gn = g.attributes.normal.array, gc = g.attributes.color.array, cnt = g.attributes.position.count;
      for (var v = 0; v < cnt; v++) {
        var a = v * 3, px = gp[a] * sx, py = gp[a + 1] * sy, pz = gp[a + 2] * sz, nx = gn[a], ny = gn[a + 1], nz = gn[a + 2], b = (o + v) * 3;
        P[b] = m00 * px + m01 * py + m02 * pz + x; P[b + 1] = m10 * px + m11 * py + m12 * pz + y; P[b + 2] = m20 * px + m21 * py + m22 * pz + z;
        N[b] = m00 * nx + m01 * ny + m02 * nz; N[b + 1] = m10 * nx + m11 * ny + m12 * nz; N[b + 2] = m20 * nx + m21 * ny + m22 * nz;
        C[b] = gc[a] * k; C[b + 1] = gc[a + 1] * k; C[b + 2] = gc[a + 2] * k;
      }
      o += cnt;
    }
    var out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(P, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    out.setAttribute('color', new THREE.BufferAttribute(C, 3));
    return out;
  };

  /* ============================================================ materials per channel */
  function chanMat(season, ch) {
    var rc = RIM[season];
    switch (ch) {
      case 'ground': return M.vc({ rim: 0.22, rimColor: rc });
      case 'body': return M.vc({ rim: 0.5, rimColor: rc });
      case 'sway': return M.vc({ sway: 0.3, rim: 0.45, rimColor: rc });
      case 'grass': return M.vc({ sway: 1.3, rim: 0.35, rimColor: rc });
      case 'glow': return M.vc({ vcGlow: 1, flicker: 0.35 });
      case 'glowSway': return M.vc({ vcGlow: 1, flicker: 0.4, sway: 0.3 });
      case 'steady': return M.vc({ vcGlow: 1 });
    }
    return M.vc();
  }
  var CH_CAST = { body: true, sway: true };

  /* ============================================================ custom shader materials */
  var FOG_FADE = '#ifdef USE_FOG\n  float gdFF = smoothstep( fogNear, fogFar, fogDepth );\n#else\n  float gdFF = 0.0;\n#endif\n';

  function shaderMat(o) {
    var uni = THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uk;      // fog uniforms are cloned; every other uniform is kept BY REFERENCE (shared time / sky colours)
    for (uk in (o.uniforms || {})) uni[uk] = o.uniforms[uk];
    var m = new THREE.ShaderMaterial({
      uniforms: uni, vertexShader: o.vs, fragmentShader: o.fs, fog: o.fog !== false, vertexColors: !!o.vertexColors,
      transparent: !!o.transparent, depthWrite: o.depthWrite !== false, side: o.side === undefined ? THREE.FrontSide : o.side,
      blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    return M.patch(m, { bend: o.bend !== false });
  }

  /* ---- water / ice / potion / puddle: one shader, params per kind. Geometry carries `color` (r = shore foam, g = depth) and `gp` (ground-attached xy). */
  var WATER_VS = [
    'attribute vec2 gp;',
    'varying vec3 vW; varying vec2 vG; varying vec3 vC;',
    '#include <fog_pars_vertex>',
    'void main() {',
    '  vG = gp; vC = color;',
    '  vec4 wp = modelMatrix * vec4( position, 1.0 ); vW = wp.xyz;',
    '  vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  #include <fog_vertex>',
    '}'
  ].join('\n');
  var WATER_FS = [
    'uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSky; uniform vec3 uLightCol; uniform vec3 uLightDir;',
    'uniform vec4 uP1; uniform vec4 uP2; uniform vec4 uP3; uniform float uRain; uniform float uTime; uniform float uFlash;',
    'varying vec3 vW; varying vec2 vG; varying vec3 vC;',
    '#include <fog_pars_fragment>',
    'float hs( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }',
    'void main() {',
    '  float t = uTime * uP3.z;',
    '  vec3 V = normalize( cameraPosition - vW );',
    '  vec2 p = vG * uP2.y;',
    '  vec2 g = vec2( cos( p.x * 1.7 + p.y * 0.9 + t * 1.3 ), cos( p.y * 2.1 - p.x * 0.7 + t * 1.1 ) );',
    '  g += 0.6 * vec2( cos( p.x * 3.9 - t * 1.9 + p.y * 1.1 ), cos( p.y * 4.3 + t * 1.7 - p.x * 0.8 ) );',
    '  g += 0.35 * vec2( cos( p.x * 7.7 + t * 2.3 - p.y * 2.3 ), cos( p.y * 8.9 - t * 2.1 + p.x * 1.7 ) );',
    '  float rainK = uP2.w * max( uRain, 0.18 );',
    '  vec2 cp = vG * 1.7; vec2 ci = floor( cp ); vec2 cf = fract( cp ) - 0.5;',
    '  float ph = fract( uTime * 0.9 + hs( ci ) ); vec2 jt = ( vec2( hs( ci + 3.1 ), hs( ci + 7.7 ) ) - 0.5 ) * 0.45;',
    '  float rd = length( cf - jt ); float ring = smoothstep( 0.05, 0.0, abs( rd - ph * 0.5 ) ) * ( 1.0 - ph ) * step( hs( ci + 1.3 ), 0.55 ) * rainK;',
    '  g += normalize( cf - jt + vec2( 0.0001 ) ) * ring * 1.6;',
    '  vec3 n = normalize( vec3( g.x * uP2.x, 1.0, g.y * uP2.x ) );',
    '  float depth = clamp( vC.g, 0.0, 1.0 );',
    '  vec3 col = mix( uShallow, uDeep, depth );',
    '  float fres = pow( 1.0 - clamp( dot( n, V ), 0.0, 1.0 ), 3.0 );',
    '  col = mix( col, uSky, clamp( fres * uP1.x + 0.06, 0.0, 1.0 ) );',
    '  vec3 H = normalize( normalize( uLightDir ) + V );',
    '  col += uLightCol * pow( max( dot( n, H ), 0.0 ), uP1.z ) * uP1.y;',
    '  vec2 sc = vG * uP2.y * 8.0; vec2 si = floor( sc ); float sr = hs( si );',
    '  float tw = max( 0.0, sin( uTime * 3.0 + sr * 40.0 ) );',
    '  col += uLightCol * 3.2 * step( 0.93, sr ) * smoothstep( 0.45, 0.0, length( fract( sc ) - 0.5 ) ) * tw * uP1.w;',
    '  if ( uP2.z > 0.0 ) {',
    '    vec2 cc = vG * 0.85; vec2 c0 = floor( cc ); vec2 cf2 = fract( cc ); float md = 8.0; float md2 = 8.0;',
    '    for ( int j = -1; j <= 1; j++ ) { for ( int i = -1; i <= 1; i++ ) {',
    '      vec2 b = vec2( float( i ), float( j ) ); vec2 r = b + vec2( hs( c0 + b ), hs( c0 + b + 9.7 ) ) - cf2; float d = dot( r, r );',
    '      if ( d < md ) { md2 = md; md = d; } else if ( d < md2 ) { md2 = d; } } }',
    '    float edge = sqrt( md2 ) - sqrt( md ); float crack = 1.0 - smoothstep( 0.0, 0.06, edge );',
    '    col = mix( col, uSky * 1.3 + 0.25, crack * 0.45 * uP2.z );',
    '  }',
    '  float shore = vC.r;',
    '  float foam = smoothstep( 0.5, 0.95, shore + 0.12 * sin( vG.y * 1.1 + uTime * 0.9 ) + 0.07 * sin( shore * 26.0 - uTime * 2.0 ) );',
    '  col = mix( col, vec3( 1.0 ), foam * uP3.x * 0.92 );',
    '  col += uShallow * uP3.y * ( 0.55 + 0.45 * sin( uTime * 2.2 + vG.x * 1.7 + vG.y * 1.3 ) );',
    '  col += vec3( 0.9, 0.95, 1.0 ) * uFlash * 0.6;',
    '  gl_FragColor = vec4( col, 1.0 );',
    '  #include <fog_fragment>',
    '}'
  ].join('\n');
  /* kinds: deep, shallow, fres, spec, specPow, spark, ripAmp, ripScale, crack, rings, foam, glow, speed */
  var WATER = {
    sea: { deep: 0x0a8aa6, shallow: 0x3ee0cf, fres: 0.8, spec: 1.3, sp: 80, spark: 1.0, ra: 0.3, rs: 0.9, crack: 0, rings: 0.4, foam: 1, glow: 0, speed: 1 },
    ice: { deep: 0x3f7fe0, shallow: 0x9fd4ff, fres: 0.6, spec: 1.6, sp: 22, spark: 3.4, ra: 0.0, rs: 1.0, crack: 1, rings: 0.0, foam: 0, glow: 0, speed: 1 },
    puddle: { deep: 0x1c1236, shallow: 0x514074, fres: 1.0, spec: 1.8, sp: 110, spark: 0, ra: 0.06, rs: 1.0, crack: 0, rings: 1.0, foam: 0, glow: 0, speed: 1 },
    mud: { deep: 0x3a2a30, shallow: 0x6b5348, fres: 0.5, spec: 0.5, sp: 40, spark: 0, ra: 0.05, rs: 1.0, crack: 0, rings: 0.7, foam: 0, glow: 0, speed: 0.6 },
    bog: { deep: 0x143a4a, shallow: 0x58b08a, fres: 0.9, spec: 1.2, sp: 70, spark: 0.4, ra: 0.1, rs: 0.8, crack: 0, rings: 0.8, foam: 0, glow: 0.05, speed: 0.7 },
    potion: { deep: 0x1fa83a, shallow: 0xb6ff4a, fres: 0.3, spec: 1.0, sp: 40, spark: 0.5, ra: 0.18, rs: 1.6, crack: 0, rings: 0, foam: 0, glow: 0.55, speed: 1.7 },
    pond: { deep: 0x1a2b6b, shallow: 0x7fb4ff, fres: 0.7, spec: 1.5, sp: 70, spark: 0.7, ra: 0.12, rs: 0.9, crack: 0, rings: 0.3, foam: 0, glow: 0, speed: 0.8 }
  };
  var _waterMats = {};
  function waterMat(kind) {
    if (_waterMats[kind]) return _waterMats[kind];
    var k = WATER[kind];
    var m = shaderMat({
      vs: WATER_VS, fs: WATER_FS, vertexColors: true,
      uniforms: {
        uDeep: { value: lv3(k.deep) }, uShallow: { value: lv3(k.shallow) }, uSky: SH.refl, uLightCol: SH.lightCol, uLightDir: SH.lightDir,
        uP1: { value: new THREE.Vector4(k.fres, k.spec, k.sp, k.spark) }, uP2: { value: new THREE.Vector4(k.ra, k.rs, k.crack, k.rings) },
        uP3: { value: new THREE.Vector4(k.foam, k.glow, k.speed, 0) }, uRain: SH.rain, uTime: GD.uniforms.time, uFlash: SH.flash
      }
    });
    _waterMats[kind] = m;
    return m;
  }
  /* flat / sloped water grid: x0..x1, local z from zl0 down to zl1 (zl0 > zl1), y, global distance offset d0 (for continuity), colour fn (x,d)->[shore,depth] */
  function waterGeom(x0, x1, zl0, zl1, y, segX, segZ, d0, cfn, yfn) {
    var nx = segX + 1, nz = segZ + 1, cnt = nx * nz, P = new Float32Array(cnt * 3), C = new Float32Array(cnt * 3), GP = new Float32Array(cnt * 2), i, j;
    for (j = 0; j < nz; j++) {
      var zl = zl0 + (zl1 - zl0) * j / segZ;
      for (i = 0; i < nx; i++) {
        var x = x0 + (x1 - x0) * i / segX, o = j * nx + i, d = d0 - zl, c = cfn ? cfn(x, d) : [0, 0.5];
        P[o * 3] = x; P[o * 3 + 1] = yfn ? yfn(x, d) : y; P[o * 3 + 2] = zl;
        C[o * 3] = c[0]; C[o * 3 + 1] = c[1]; C[o * 3 + 2] = 0;
        GP[o * 2] = x; GP[o * 2 + 1] = d;
      }
    }
    var idx = [];
    for (j = 0; j < nz - 1; j++) for (i = 0; i < nx - 1; i++) { var a = j * nx + i, b = a + 1, c2 = a + nx, d2 = c2 + 1; idx.push(a, c2, b, b, c2, d2); }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('gp', new THREE.BufferAttribute(GP, 2));
    g.setIndex(idx);
    return g;
  }
  /* round puddle / pond disc (fan), radius rx, rz, centred (cx, cz local), edge shore 1 at rim */
  function waterDisc(cx, cz, rx, rz, y, seg, d0, wob, seed) {
    var P = [], C = [], GP = [], idx = [], i;
    P.push(cx, y, cz); C.push(0, 1, 0); GP.push(cx, d0 - cz);
    for (i = 0; i < seg; i++) {
      var a = i / seg * TAU, w = 1 + (wob || 0) * (h2(i, seed | 0, 3) - 0.5) * 2, x = cx + cos(a) * rx * w, z = cz + sin(a) * rz * w;
      P.push(x, y, z); C.push(1, 0.2, 0); GP.push(x, d0 - z);
    }
    for (i = 0; i < seg; i++) idx.push(0, 1 + (i + 1) % seg, 1 + i);
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3)); g.setAttribute('gp', new THREE.BufferAttribute(new Float32Array(GP), 2));
    g.setIndex(idx);
    return g;
  }
  function mergeWater(list) {   // merge indexed water geometries (same attributes)
    var P = [], C = [], GP = [], I = [], off = 0;
    for (var i = 0; i < list.length; i++) {
      var g = list[i], p = g.attributes.position.array, c = g.attributes.color.array, q = g.attributes.gp.array, ix = g.index.array, k;
      for (k = 0; k < p.length; k++) P.push(p[k]);
      for (k = 0; k < c.length; k++) C.push(c[k]);
      for (k = 0; k < q.length; k++) GP.push(q[k]);
      for (k = 0; k < ix.length; k++) I.push(ix[k] + off);
      off += p.length / 3;
    }
    var out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); out.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3)); out.setAttribute('gp', new THREE.BufferAttribute(new Float32Array(GP), 2));
    out.setIndex(off > 65000 ? new THREE.BufferAttribute(new Uint32Array(I), 1) : I);
    return out;
  }

  /* ---- additive glow cards (light shafts, beams, halos) with fog fade. vertex colour = HDR rgb */
  var FX_VS = [
    'varying vec3 vC;',
    '#include <fog_pars_vertex>',
    'void main() {',
    '  vC = color;',
    '  vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  #include <fog_vertex>',
    '}'
  ].join('\n');
  var FX_FS = [
    'uniform float uK; uniform float uPulse; uniform float uTime;',
    'varying vec3 vC;',
    '#include <fog_pars_fragment>',
    'void main() {',
    FOG_FADE,
    '  vec3 c = vC * uK * ( 1.0 + uPulse * sin( uTime * 2.3 ) ) * ( 1.0 - gdFF );',
    '  gl_FragColor = vec4( c, 1.0 );',
    '}'
  ].join('\n');
  var _fxMats = {};
  function fxMat(k, pulse, nofog) {
    var key = k + '|' + (pulse || 0) + (nofog ? '|nf' : '');
    if (_fxMats[key]) return _fxMats[key];
    return (_fxMats[key] = shaderMat({ vs: FX_VS, fs: FX_FS, vertexColors: true, transparent: true, depthWrite: false, additive: true, side: THREE.DoubleSide, fog: !nofog, uniforms: { uK: { value: k }, uPulse: { value: pulse || 0 }, uTime: GD.uniforms.time } }));
  }
  /* soft vertical shaft: tapered quad pair (cross) from (x,y0,z) size w0 at the bottom to w1 at the top, colour fades from cb to ct (rgb arrays, HDR) */
  function shaftGeom(w0, w1, h, cb, ct, cross) {
    var parts = [], n = cross ? 2 : 1;
    for (var s = 0; s < n; s++) {
      var a = s * PI / 2, ca = cos(a), sa = sin(a);
      var p = [[-w0 / 2, 0], [w0 / 2, 0], [w1 / 2, h], [-w1 / 2, h]];
      var pos = [], col = [];
      var idx = [0, 1, 2, 0, 2, 3];
      for (var i = 0; i < 6; i++) {
        var q = p[idx[i]], top = idx[i] >= 2;
        pos.push(q[0] * ca, q[1], q[0] * sa);
        var c = top ? ct : cb; col.push(c[0], c[1], c[2]);
      }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(18).fill(0), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
      parts.push(g);
    }
    return G.merge(parts);
  }
  /* a soft round halo (hex-fan disc facing +Z) with a centre colour fading to black at the rim */
  function haloGeom(r, seg, cc, rc) {
    var pos = [], col = [];
    for (var i = 0; i < seg; i++) {
      var a0 = i / seg * TAU, a1 = (i + 1) / seg * TAU;
      pos.push(0, 0, 0, cos(a0) * r, sin(a0) * r, 0, cos(a1) * r, sin(a1) * r, 0);
      col.push(cc[0], cc[1], cc[2], rc[0], rc[1], rc[2], rc[0], rc[1], rc[2]);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).fill(0), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    return g;
  }

  /* ---- mist sheets: noisy translucent planes near the ground (fog colour tracks the sky) */
  var MIST_VS = [
    'attribute float aoff; varying vec3 vW0; varying vec2 vQ;',
    '#include <fog_pars_vertex>',
    'void main() {',
    '  vQ = vec2( position.x, position.z + aoff );',
    '  vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  vW0 = position;',
    '  #include <fog_vertex>',
    '}'
  ].join('\n');
  var MIST_FS = [
    'uniform vec3 uMist; uniform float uTime; uniform float uAmt;',
    'varying vec3 vW0; varying vec2 vQ;',
    '#include <fog_pars_fragment>',
    'float hs( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }',
    'float vn( vec2 p ) { vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( hs( i ), hs( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hs( i + vec2( 0.0, 1.0 ) ), hs( i + 1.0 ), f.x ), f.y ); }',
    'void main() {',
    FOG_FADE,
    '  vec2 q = vQ * 0.07 + vec2( uTime * 0.012, 0.0 );',
    '  float n = vn( q ) * 0.6 + vn( q * 2.3 + 4.0 + vec2( 0.0, uTime * 0.02 ) ) * 0.4;',
    '  float edge = smoothstep( 32.0, 8.0, abs( vW0.x ) );',
    '  float nf = smoothstep( 12.0, 36.0, fogDepth );',
    '  float a = smoothstep( 0.35, 0.8, n ) * edge * uAmt * ( 1.0 - gdFF * 0.6 ) * nf;',
    '  gl_FragColor = vec4( uMist, a );',
    '}'
  ].join('\n');
  var _mistMat = null;
  function mistMat() {
    if (_mistMat) return _mistMat;
    _mistMat = shaderMat({ vs: MIST_VS, fs: MIST_FS, transparent: true, depthWrite: false, uniforms: { uMist: SH.mist, uTime: GD.uniforms.time, uAmt: { value: 0.5 } } });
    return _mistMat;
  }
  function mistGeom(idx, y) {
    var g = new THREE.PlaneGeometry(64, CHUNK, 4, 8);
    g.rotateX(-PI / 2); g.translate(0, y, -CHUNK / 2);
    var n = g.attributes.position.count, a = new Float32Array(n);
    for (var i = 0; i < n; i++) a[i] = idx * CHUNK;
    g.setAttribute('aoff', new THREE.BufferAttribute(a, 1));
    return g;
  }

  /* ============================================================ terrain: heights + colours from (x, d) so seams match */
  var GX = [-100, -62, -42, -30, -22, -16, -11.5, -8.5, -6.3, -4.9, -4.1, -3.6, -1.2, 1.2, 3.6, 4.1, 4.9, 6.3, 8.5, 11.5, 16, 22, 30, 42, 62, 100];
  /* hFn(x, d) -> y ; cFn(x, d, y, out) fills out=[r,g,b] linear. Returns BufferGeometry (non-indexed, flat normals, vertex colours) */
  function groundGrid(idx, hFn, cFn, seed) {
    var nx = GX.length, nz = 21, i, j, H = new Float32Array(nx * nz), Cc = new Float32Array(nx * nz * 3), tmp = [0, 0, 0];
    for (j = 0; j < nz; j++) {
      var d = idx * CHUNK + j * 2;
      for (i = 0; i < nx; i++) {
        var x = GX[i], y = (x >= -3.6 && x <= 3.6) ? 0 : hFn(x, d), o = j * nx + i;
        H[o] = y; cFn(x, d, y, tmp);
        Cc[o * 3] = tmp[0]; Cc[o * 3 + 1] = tmp[1]; Cc[o * 3 + 2] = tmp[2];
      }
    }
    var cells = (nx - 1) * (nz - 1), P = new Float32Array(cells * 18), C = new Float32Array(cells * 18), w = 0;
    var corner = function (ii, jj) { var o = jj * nx + ii; return o; };
    for (j = 0; j < nz - 1; j++) {
      for (i = 0; i < nx - 1; i++) {
        var o00 = corner(i, j), o10 = corner(i + 1, j), o01 = corner(i, j + 1), o11 = corner(i + 1, j + 1);
        var x0 = GX[i], x1 = GX[i + 1], z0 = -j * 2, z1 = -(j + 1) * 2;
        var fk = 1 + (h2(i, j + idx * 20, (seed | 0) + 5) - 0.5) * 0.09;      // facet brightness
        var tris = ((i + j) & 1) ? [[o00, x0, z0], [o10, x1, z0], [o01, x0, z1], [o10, x1, z0], [o11, x1, z1], [o01, x0, z1]] :
          [[o00, x0, z0], [o10, x1, z0], [o11, x1, z1], [o00, x0, z0], [o11, x1, z1], [o01, x0, z1]];
        for (var t = 0; t < 6; t++) {
          var tt = tris[t], oo = tt[0], b = w * 3;
          P[b] = tt[1]; P[b + 1] = H[oo]; P[b + 2] = tt[2];
          C[b] = Cc[oo * 3] * fk; C[b + 1] = Cc[oo * 3 + 1] * fk; C[b + 2] = Cc[oo * 3 + 2] * fk;
          w++;
        }
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('color', new THREE.BufferAttribute(C, 3));
    g.computeVertexNormals();
    return g;
  }
  /* long thin ribbon on the ground (tessellated along z for the curved world). x centre, width, local z range, y */
  function ribbon(xc, w, color, y, z0, z1, segZ) { return G.ground(w, z0 - z1, color, segZ || Math.max(1, Math.ceil((z0 - z1) / 4)), 1, [xc, y, z0 - 0]); }
  /* flat quad lying on the ground at (x,y,z) rotated by ry */
  function decal(w, d, color, x, y, z, ry) { return PL(w, d, color, [x, y, z], [-PI / 2, 0, ry || 0]); }

  /* ============================================================ SKY DOME
   * One shader dome that follows the camera. Weights uW = (winter, spring, summer, autumn) blend the four skies while the engine
   * crosses a gate. Elevation y=0 is camera height; the curved world drops the far ground ~12 degrees below that, so the band
   * from y=-0.2 to y=0.1 holds the distant landscape silhouettes (mountains, forest, a huge Christmas tree, lighthouse, a haunted hill). */
  var SKY_VS = [
    'varying vec3 vD;',
    'void main() {',
    '  vD = position;',
    '  vec4 mv = modelViewMatrix * vec4( position, 1.0 );',
    '  gl_Position = projectionMatrix * mv; gl_Position.z = gl_Position.w * 0.9999;',
    '}'
  ].join('\n');
  var SKY_FS = [
    'uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uBot; uniform vec4 uW; uniform vec4 uEv; uniform float uTime; uniform float uFlash; uniform vec3 uBolt;',
    'varying vec3 vD;',
    'float hs( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }',
    'float vn( vec2 p ) { vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); return mix( mix( hs( i ), hs( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hs( i + vec2( 0.0, 1.0 ) ), hs( i + vec2( 1.0, 1.0 ) ), f.x ), f.y ); }',
    'float fbm( vec2 p ) { float s = 0.0; float a = 0.5; for ( int i = 0; i < 4; i++ ) { s += a * vn( p ); p = p * 2.03 + 7.1; a *= 0.5; } return s; }',
    'float az;',
    'float NZ( float f ) { return floor( f * 6.2831853 + 0.5 ); }',
    'float AZ( float f ) { return az * NZ( f ) / 6.2831853; }',
    'float vnp( vec2 p, float N ) { vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); float i0 = mod( i.x, N ); float i1 = mod( i.x + 1.0, N ); return mix( mix( hs( vec2( i0, i.y ) ), hs( vec2( i1, i.y ) ), f.x ), mix( hs( vec2( i0, i.y + 1.0 ) ), hs( vec2( i1, i.y + 1.0 ) ), f.x ), f.y ); }',
    'float batShape( vec2 p, float flap ) {',
    '  float body = smoothstep( 0.22, 0.12, length( p * vec2( 2.2, 1.0 ) ) );',
    '  float wy = ( 0.5 - 0.8 * abs( p.x ) ) + flap * 0.55 * abs( p.x );',
    '  float wing = smoothstep( 0.2, 0.1, abs( p.y - wy ) ) * step( abs( p.x ), 0.95 ) * step( 0.08, abs( p.x ) );',
    '  return max( body, wing );',
    '}',
    'vec3 starField( vec3 d, float y ) {',
    '  vec2 sp = vec2( AZ( 62.0 ), asin( clamp( d.y, -1.0, 1.0 ) ) * 62.0 );',
    '  vec2 cell = floor( sp ); cell.x = mod( cell.x, NZ( 62.0 ) ); float r = hs( cell ); vec2 f = fract( sp ) - 0.5;',
    '  vec2 jit = ( vec2( hs( cell + 1.7 ), hs( cell + 3.1 ) ) - 0.5 ) * 0.5;',
    '  float star = step( 0.964, r ) * smoothstep( 0.2, 0.0, length( f - jit ) );',
    '  float tw = 0.55 + 0.45 * sin( uTime * 2.2 + r * 60.0 );',
    '  vec3 c = mix( vec3( 1.0, 0.95, 0.85 ), vec3( 0.7, 0.8, 1.0 ), hs( cell + 5.5 ) );',
    '  return c * star * tw * 3.2 * smoothstep( 0.03, 0.3, y );',
    '}',
    'void main() {',
    '  vec3 d = normalize( vD );',
    '  float y = d.y;',
    '  az = atan( d.x, -d.z );',
    '  y += sin( az * 70.0 + uTime * 4.0 ) * 0.0016 * uEv.z * smoothstep( 0.12, 0.0, abs( y ) );',
    '  vec3 fogc = uBot;',
    '  vec3 col = mix( uBot, uMid, smoothstep( -0.02, 0.2, y ) );',
    '  col = mix( col, uTop, smoothstep( 0.12, 0.8, y ) );',
    '  col = mix( col, uBot, smoothstep( 0.0, -0.1, y ) );',

    /* ---- stars (winter, autumn, faint spring) */
    '  float starW = uW.x + uW.w * 0.75 + uW.y * 0.15;',
    '  if ( starW > 0.004 && y > 0.0 ) col += starField( d, y ) * starW * ( 1.0 - uEv.y );',

    /* ---- clouds */
    '  if ( y > 0.0 ) {',
    '    vec2 cuv = d.xz / ( y + 0.28 ) * 1.5;',
    '    float storm = uEv.y;',
    '    if ( uW.z > 0.004 ) {',
    '      float c = fbm( cuv * 0.62 + vec2( uTime * 0.012, 0.0 ) );',
    '      float puff = smoothstep( 0.54 - storm * 0.12, 0.62 - storm * 0.1, c ); float shade = smoothstep( 0.52, 0.8, c );',
    '      vec3 cc = mix( vec3( 1.0, 0.99, 0.95 ), vec3( 0.6, 0.76, 0.95 ), shade * 0.75 );',
    '      col = mix( col, cc * 1.18, puff * smoothstep( 0.0, 0.07, y ) * uW.z * 0.96 );',
    '    }',
    '    if ( uW.y > 0.004 ) {',
    '      float c = fbm( cuv * 0.5 + vec2( uTime * 0.01, 3.0 ) );',
    '      float puff = smoothstep( 0.42 - storm * 0.15, 0.78, c ) * 0.6;',
    '      vec3 cc = mix( vec3( 1.0, 0.72, 0.84 ), vec3( 0.45, 0.28, 0.62 ), smoothstep( 0.45, 0.75, c ) );',
    '      col = mix( col, cc * mix( 1.1, 0.4, storm ), puff * smoothstep( 0.0, 0.08, y ) * uW.y );',
    '    }',
    '    if ( uW.w > 0.004 ) {',
    '      float c = vnp( vec2( AZ( 3.0 ) + uTime * 0.01, y * 11.0 ), NZ( 3.0 ) ) * 0.55 + vnp( vec2( AZ( 6.0 ) + uTime * 0.02, y * 22.0 + 7.0 ), NZ( 6.0 ) ) * 0.3 + vnp( vec2( AZ( 12.0 ) + uTime * 0.04, y * 44.0 + 3.0 ), NZ( 12.0 ) ) * 0.15;',
    '      float puff = smoothstep( 0.5, 0.72, c ) * smoothstep( 0.0, 0.05, y ) * smoothstep( 0.7, 0.2, y );',
    '      vec3 cc = mix( vec3( 0.07, 0.025, 0.14 ), vec3( 1.0, 0.45, 0.12 ), smoothstep( 0.62, 0.5, c ) * smoothstep( 0.35, 0.0, y ) * 0.7 );',
    '      col = mix( col, cc, puff * uW.w * 0.9 );',
    '    }',
    '    if ( uW.x > 0.004 ) {',
    '      float c = fbm( cuv * 0.7 + vec2( uTime * 0.008, 9.0 ) );',
    '      float puff = smoothstep( 0.55, 0.8, c ) * 0.28 * smoothstep( 0.0, 0.1, y );',
    '      col = mix( col, vec3( 0.14, 0.14, 0.4 ) + vec3( 0.2, 0.22, 0.4 ) * smoothstep( 0.7, 0.55, c ), puff * uW.x );',
    '    }',
    '  }',

    /* ---- WINTER: enormous moon, aurora, mountains, forest, village lights, giant Christmas tree */
    '  if ( uW.x > 0.004 ) {',
    '    vec3 m = vec3( -0.259, 0.236, -0.936 );',
    '    float R = 0.105; vec3 rg = normalize( vec3( -m.z, 0.0, m.x ) ); vec3 up = cross( rg, m );',
    '    vec3 q = d - m * dot( d, m ); vec2 sp = vec2( dot( q, rg ), dot( q, up ) ) / R; float rr = length( sp ); float ad = length( d - m );',
    '    float disc = smoothstep( 1.0, 0.985, rr ) * step( 0.0, dot( d, m ) );',
    '    float maria = smoothstep( 0.45, 0.7, fbm( sp * 2.1 + 3.0 ) );',
    '    float crat = smoothstep( 0.09, 0.0, abs( length( fract( sp * 3.3 ) - 0.5 ) - 0.2 ) ) * 0.12;',
    '    vec3 mc = vec3( 1.0, 0.95, 0.82 ) * ( 1.0 - 0.3 * maria - crat ) * ( 0.78 + 0.22 * sqrt( max( 1.0 - rr * rr, 0.0 ) ) ) * 0.95;',
    '    vec3 add = vec3( 0.42, 0.52, 1.0 ) * exp( -ad * ad / 0.0075 ) * 0.3 + vec3( 0.25, 0.3, 0.65 ) * exp( -ad * ad / 0.09 ) * 0.22;',
    '    col += add * uW.x;',
    '    col = mix( col, mc, disc * uW.x );',
    /* aurora curtains */
    '    float aur = 0.0; vec3 ac = vec3( 0.0 );',
    '    if ( y > 0.02 ) {',
    '      for ( int k = 0; k < 3; k++ ) {',
    '        float kf = float( k );',
    '        float base = 0.2 + 0.07 * kf + 0.05 * sin( az * 2.0 + uTime * 0.06 + kf * 2.0 ) + 0.02 * sin( az * 5.0 - uTime * 0.1 );',
    '        float ay = ( y - base ) / ( 0.07 + 0.02 * kf );',
    '        float band = exp( -ay * ay * ( ay < 0.0 ? 5.0 : 1.4 ) );',
    '        float ray = 0.3 + 0.7 * vnp( vec2( AZ( 22.0 + kf * 6.0 ) + kf * 7.0 + uTime * 0.08, y * 2.0 ), NZ( 22.0 + kf * 6.0 ) );',
    '        float pulse = 0.65 + 0.35 * sin( uTime * 0.35 + az * 3.0 + kf * 1.7 );',
    '        vec3 cc = mix( vec3( 0.08, 1.0, 0.5 ), vec3( 0.6, 0.3, 1.0 ), smoothstep( 0.26, 0.5, y + kf * 0.02 ) );',
    '        ac += cc * band * ray * pulse * ( 0.9 - kf * 0.2 );',
    '      }',
    '      aur = smoothstep( 0.02, 0.14, y ) * ( 1.0 + uEv.x * 0.8 );',
    '    }',
    '    col += ac * aur * 0.62 * uW.x;',
    /* mountains / forest / village / tree */
    '    if ( y < 0.45 ) {',
    '      float rA = 0.0 + 0.07 * vnp( vec2( AZ( 3.0 ) + 2.0, 1.3 ), NZ( 3.0 ) ) + 0.028 * vnp( vec2( AZ( 9.0 ), 4.0 ), NZ( 9.0 ) );',
    '      float mA = smoothstep( rA + 0.003, rA - 0.003, y );',
    '      float snowA = smoothstep( rA - 0.03, rA, y );',
    '      vec3 cA = mix( vec3( 0.035, 0.04, 0.2 ), vec3( 0.42, 0.5, 0.95 ), snowA * snowA * 0.9 );',
    '      cA = mix( cA, fogc, 0.12 + 0.88 * smoothstep( rA - 0.06, rA - 0.2, y ) );',
    '      col = mix( col, cA, mA * uW.x );',
    '      float tri = 1.0 - abs( fract( AZ( 64.0 ) ) * 2.0 - 1.0 );',
    '      float hv = 0.4 + 0.6 * hs( vec2( mod( floor( AZ( 64.0 ) ), NZ( 64.0 ) ), 3.0 ) );',
    '      float rB = -0.045 + 0.025 * vnp( vec2( AZ( 6.0 ) + 9.0, 2.0 ), NZ( 6.0 ) ) + 0.024 * tri * hv;',
    '      float mB = smoothstep( rB + 0.002, rB - 0.002, y );',
    '      vec3 cB = mix( vec3( 0.025, 0.03, 0.1 ), fogc, 0.18 + 0.7 * smoothstep( rB - 0.03, rB - 0.15, y ) );',
    '      vec2 wc = floor( vec2( AZ( 190.0 ), y * 190.0 ) ); wc.x = mod( wc.x, NZ( 190.0 ) );',
    '      float win = step( 0.982, hs( wc ) ) * smoothstep( 0.42, 0.0, length( fract( vec2( AZ( 190.0 ), y * 190.0 ) ) - 0.5 ) ) * step( y, rB - 0.006 ) * step( rB - 0.05, y ) * ( 0.7 + 0.3 * sin( uTime * 3.0 + hs( wc + 2.0 ) * 30.0 ) );',
    '      cB += vec3( 1.0, 0.62, 0.2 ) * win * 3.0;',
    '      col = mix( col, cB, mB * uW.x );',
    /* giant tree dead ahead */
    '      float ty = ( y + 0.065 ) / 0.3;',
    '      float tier = fract( ty * 4.6 );',
    '      float tw = 0.085 * ( 1.0 - ty ) * ( 0.62 + 0.38 * tier );',
    '      float inT = step( 0.0, ty ) * step( ty, 1.0 ) * step( abs( az - 0.02 ), tw );',
    '      vec3 tc = mix( vec3( 0.01, 0.07, 0.07 ), fogc, 0.25 * ( 1.0 - ty ) );',
    '      vec2 oc = floor( vec2( az * 420.0, y * 420.0 ) ); float orr = hs( oc );',
    '      float orn = step( 0.9, orr ) * ( 0.55 + 0.45 * sin( uTime * 2.6 + orr * 90.0 ) );',
    '      vec3 oC = orr < 0.93 ? vec3( 1.0, 0.18, 0.28 ) : ( orr < 0.96 ? vec3( 1.0, 0.8, 0.25 ) : ( orr < 0.98 ? vec3( 0.3, 0.7, 1.0 ) : vec3( 0.9, 0.4, 1.0 ) ) );',
    '      tc += oC * orn * 3.2;',
    '      col = mix( col, tc, inT * uW.x );',
    '      float stg = exp( -( pow( ( az - 0.02 ) * 18.0, 2.0 ) + pow( ( y - 0.232 ) * 18.0, 2.0 ) ) );',
    '      col += vec3( 1.0, 0.82, 0.35 ) * stg * 1.6 * uW.x;',
    '    }',
    '  }',

    /* ---- SPRING: dusk glow, lilac hills, round-canopy groves, glowing flower tips */
    '  if ( uW.y > 0.004 ) {',
    '    float ga = az - 0.35;',
    '    col += vec3( 1.0, 0.5, 0.55 ) * exp( -( ga * ga / 0.18 + pow( ( y - 0.0 ) / 0.16, 2.0 ) ) ) * 0.5 * uW.y * ( 1.0 - uEv.y * 0.8 );',
    '    if ( y < 0.2 ) {',
    '      float rA = 0.005 + 0.06 * vnp( vec2( AZ( 2.0 ) + 3.0, 8.0 ), NZ( 2.0 ) ) + 0.02 * vnp( vec2( AZ( 7.0 ), 2.0 ), NZ( 7.0 ) );',
    '      float mA = smoothstep( rA + 0.003, rA - 0.003, y );',
    '      vec3 cA = mix( vec3( 0.62, 0.42, 0.78 ), fogc, 0.4 + 0.6 * smoothstep( rA - 0.04, rA - 0.15, y ) );',
    '      col = mix( col, cA, mA * uW.y );',
    '      float fq = AZ( 11.0 ) + 0.4 * vnp( vec2( AZ( 4.0 ), 2.0 ), NZ( 4.0 ) ); float cell = mod( floor( fq ), NZ( 11.0 ) ); float rn = hs( vec2( cell, 5.0 ) );',
    '      float bump = pow( max( 0.0, 1.0 - pow( abs( fract( fq ) - 0.5 ) * 2.0, 2.4 ) ), 0.7 );',
    '      float rB = -0.04 + 0.022 * vnp( vec2( AZ( 5.0 ), 6.0 ), NZ( 5.0 ) ) + 0.028 * bump * ( 0.5 + 0.8 * rn ) + 0.012 * vnp( vec2( AZ( 17.0 ), 3.0 ), NZ( 17.0 ) );',
    '      float mB = smoothstep( rB + 0.002, rB - 0.002, y );',
    '      vec3 cB = mix( vec3( 0.2, 0.1, 0.32 ), fogc, 0.18 + 0.75 * smoothstep( rB - 0.02, rB - 0.14, y ) );',
    '      col = mix( col, cB, mB * uW.y );',
    '      float fq2 = AZ( 30.0 ); float c2 = mod( floor( fq2 ), NZ( 30.0 ) ); float r2 = hs( vec2( c2, 9.0 ) );',
    '      float tipY = 0.006 + 0.05 * r2; vec2 fp = vec2( ( fract( fq2 ) - 0.5 ) * 0.033, y - tipY );',
    '      float tip = step( 0.72, r2 ) * smoothstep( 0.012, 0.0, length( fp ) );',
    '      col += mix( vec3( 1.0, 0.3, 0.7 ), vec3( 0.3, 0.9, 1.0 ), step( 0.86, r2 ) ) * tip * 3.0 * ( 0.7 + 0.3 * sin( uTime * 2.0 + r2 * 40.0 ) ) * uW.y;',
    '    }',
    '  }',

    /* ---- SUMMER: grinning sun in sunglasses, sea band, islands + lighthouse */
    '  if ( uW.z > 0.004 ) {',
    '    vec3 m = vec3( 0.157, 0.255, -0.955 );',
    '    float R = 0.085 * ( 1.0 + 0.3 * uEv.z ); vec3 rg = normalize( vec3( -m.z, 0.0, m.x ) ); vec3 up = cross( rg, m );',
    '    vec3 q = d - m * dot( d, m ); vec2 sp = vec2( dot( q, rg ), dot( q, up ) ) / R; float rr = length( sp ); float ad = length( d - m );',
    '    float fwd = step( 0.0, dot( d, m ) );',
    '    col += vec3( 1.0, 0.8, 0.3 ) * exp( -ad * ad / 0.012 ) * ( 1.0 + uEv.z * 0.8 ) * 0.5 * uW.z + vec3( 1.0, 0.8, 0.4 ) * exp( -ad * ad / 0.2 ) * 0.22 * ( 1.0 + uEv.z ) * uW.z;',
    '    float ang = atan( sp.y, sp.x );',
    '    float rays = pow( 0.5 + 0.5 * sin( ang * 14.0 + uTime * 0.5 ), 3.0 );',
    '    col += vec3( 1.0, 0.75, 0.25 ) * rays * exp( -( rr - 1.0 ) * 2.4 ) * step( 1.0, rr ) * 0.95 * fwd * uW.z;',
    '    float disc = smoothstep( 1.0, 0.975, rr ) * fwd;',
    '    vec3 sc = mix( vec3( 1.0, 0.82, 0.2 ) * 2.3, vec3( 1.0, 0.45, 0.06 ) * 1.8, smoothstep( 0.1, 1.0, rr ) );',
    '    vec2 l1 = abs( sp - vec2( -0.4, 0.14 ) ) - vec2( 0.22, 0.12 ); float lens1 = 1.0 - smoothstep( 0.0, 0.03, length( max( l1, 0.0 ) ) - 0.12 );',
    '    vec2 l2 = abs( sp - vec2( 0.4, 0.14 ) ) - vec2( 0.22, 0.12 ); float lens2 = 1.0 - smoothstep( 0.0, 0.03, length( max( l2, 0.0 ) ) - 0.12 );',
    '    float lens = max( lens1, lens2 );',
    '    float bridge = step( abs( sp.x ), 0.12 ) * step( abs( sp.y - 0.22 ), 0.035 );',
    '    float arm = step( abs( sp.y - 0.2 ), 0.03 ) * step( 0.7, abs( sp.x ) );',
    '    float hi = smoothstep( 0.03, 0.0, abs( ( abs( sp.x ) - 0.4 ) * 0.8 - ( sp.y - 0.14 ) * 0.6 + 0.1 ) ) * lens * 0.9;',
    '    vec3 lensC = vec3( 0.015, 0.015, 0.04 ) + vec3( 0.8, 0.9, 1.0 ) * hi;',
    '    float sx = sp.x; float y1 = -0.3 + 0.28 * ( sx / 0.62 ) * ( sx / 0.62 ); float y2 = -0.64 + 0.62 * ( sx / 0.62 ) * ( sx / 0.62 );',
    '    float mouth = step( abs( sx ), 0.62 ) * step( y2, sp.y ) * step( sp.y, y1 );',
    '    float mouthEdge = step( abs( sx ), 0.66 ) * step( y2 - 0.045, sp.y ) * step( sp.y, y1 + 0.045 );',
    '    vec3 mc = mix( vec3( 0.28, 0.02, 0.04 ), vec3( 2.2, 2.1, 1.9 ), step( y1 - 0.15, sp.y ) );',
    '    vec3 face = sc;',
    '    face = mix( face, vec3( 0.3, 0.08, 0.02 ), mouthEdge * 0.9 );',
    '    face = mix( face, mc, mouth );',
    '    face = mix( face, lensC, max( lens, max( bridge, arm ) ) );',
    '    face = mix( face, vec3( 1.0, 0.45, 0.3 ) * 3.0, smoothstep( 0.22, 0.0, length( vec2( abs( sp.x ) - 0.66, sp.y + 0.12 ) ) ) * 0.45 );',
    '    col = mix( col, face, disc * uW.z );',
    /* sea + islands */
    '    if ( y < 0.03 ) {',
    '      float band = smoothstep( -0.14, -0.07, y ) * smoothstep( 0.0, -0.006, y );',
    '      vec3 seaC = mix( vec3( 0.02, 0.55, 0.62 ), vec3( 0.2, 0.85, 0.85 ), smoothstep( -0.07, -0.005, y ) );',
    '      float glit = exp( -pow( ( az - 0.16 ) / 0.1, 2.0 ) ) * step( 0.86, hs( floor( vec2( AZ( 260.0 ), y * 520.0 ) ) + floor( uTime * 4.0 ) ) ) * smoothstep( -0.12, -0.01, y );',
    '      seaC += vec3( 3.0, 2.6, 1.4 ) * glit;',
    '      col = mix( col, seaC, band * uW.z );',
    '      float isl = 0.014 * smoothstep( 0.25, 0.0, abs( az + 0.55 ) ) + 0.011 * smoothstep( 0.2, 0.0, abs( az - 0.85 ) );',
    '      float mI = smoothstep( isl + 0.002, isl - 0.002, y ) * step( -0.004, y ) * step( 0.0005, isl );',
    '      col = mix( col, mix( vec3( 0.18, 0.5, 0.35 ), fogc, 0.55 ), mI * uW.z );',
    '      float lh = step( abs( az + 0.53 ), 0.0045 * ( 1.0 - clamp( ( y - 0.002 ) / 0.04, 0.0, 1.0 ) * 0.4 ) ) * step( 0.004, y ) * step( y, 0.046 );',
    '      vec3 lhc = mix( vec3( 0.95, 0.95, 0.95 ), vec3( 0.85, 0.15, 0.15 ), step( 0.5, fract( y * 90.0 ) ) );',
    '      col = mix( col, mix( lhc, fogc, 0.3 ), lh * uW.z );',
    '      col += vec3( 3.0, 2.5, 1.2 ) * smoothstep( 0.008, 0.0, length( vec2( az + 0.53, y - 0.05 ) ) ) * uW.z;',
    '    }',
    '  }',

    /* ---- AUTUMN: gigantic orange moon with bats, spooky hills, haunted castle */
    '  if ( uW.w > 0.004 ) {',
    '    vec3 m = vec3( 0.2, 0.17, -0.964 );',
    '    float R = 0.145; vec3 rg = normalize( vec3( -m.z, 0.0, m.x ) ); vec3 up = cross( rg, m );',
    '    vec3 q = d - m * dot( d, m ); vec2 sp = vec2( dot( q, rg ), dot( q, up ) ) / R; float rr = length( sp ); float ad = length( d - m );',
    '    float disc = smoothstep( 1.0, 0.985, rr ) * step( 0.0, dot( d, m ) );',
    '    col += vec3( 1.0, 0.45, 0.1 ) * exp( -ad * ad / 0.02 ) * 0.4 * uW.w + vec3( 0.8, 0.3, 0.15 ) * exp( -ad * ad / 0.16 ) * 0.5 * uW.w;',
    '    float maria = smoothstep( 0.45, 0.7, fbm( sp * 2.4 + 8.0 ) );',
    '    vec3 mc = mix( vec3( 1.0, 0.72, 0.28 ), vec3( 1.0, 0.45, 0.12 ), smoothstep( 0.2, 1.0, rr ) ) * ( 1.0 - 0.25 * maria ) * 1.7;',
    '    float bats = 0.0;',
    '    for ( int k = 0; k < 4; k++ ) {',
    '      float kf = float( k );',
    '      float px = fract( uTime * 0.018 * ( 1.0 + kf * 0.25 ) + kf * 0.31 ) * 3.2 - 1.6;',
    '      vec2 bp = vec2( px, 0.18 + 0.2 * kf - 0.5 + 0.07 * sin( uTime * 1.4 + kf * 2.0 ) + 0.3 );',
    '      bats = max( bats, batShape( ( sp - bp ) * ( 7.0 + kf ), sin( uTime * 9.0 + kf * 2.5 ) ) );',
    '    }',
    '    mc = mix( mc, vec3( 0.02, 0.005, 0.04 ), bats );',
    '    col = mix( col, mc, disc * uW.w );',
    '    float aBats = 0.0;',
    '    for ( int k = 0; k < 3; k++ ) {',
    '      float kf = float( k );',
    '      vec2 bq = vec2( az - ( fract( uTime * 0.012 + kf * 0.37 ) * 1.6 - 0.8 ), y - ( 0.2 + 0.05 * kf + 0.02 * sin( uTime * 1.2 + kf ) ) );',
    '      aBats = max( aBats, batShape( bq * vec2( 70.0, 70.0 ), sin( uTime * 10.0 + kf ) ) * step( 0.0, y ) );',
    '    }',
    '    col = mix( col, vec3( 0.03, 0.01, 0.06 ), aBats * ( 1.0 - disc ) * uW.w * 0.9 );',
    '    if ( y < 0.2 ) {',
    '      float rA = 0.0 + 0.06 * vnp( vec2( AZ( 3.0 ) + 11.0, 3.0 ), NZ( 3.0 ) ) + 0.02 * vnp( vec2( AZ( 8.0 ), 1.0 ), NZ( 8.0 ) );',
    '      float mA = smoothstep( rA + 0.003, rA - 0.003, y );',
    '      vec3 cA = mix( vec3( 0.25, 0.07, 0.25 ), fogc, 0.4 + 0.6 * smoothstep( rA - 0.04, rA - 0.15, y ) );',
    '      col = mix( col, cA, mA * uW.w );',
    '      float tw = pow( 1.0 - abs( fract( AZ( 38.0 ) ) * 2.0 - 1.0 ), 3.0 ); float hv = hs( vec2( mod( floor( AZ( 38.0 ) ), NZ( 38.0 ) ), 7.0 ) );',
    '      float rB = -0.04 + 0.022 * vnp( vec2( AZ( 5.0 ), 5.0 ), NZ( 5.0 ) ) + 0.05 * tw * hv * step( 0.35, hv );',
    '      float cx = az + 0.34;',
    '      float tower1 = step( abs( cx ), 0.03 ) * step( y, 0.045 );',
    '      float roof1 = step( abs( cx ), 0.03 * ( 1.0 - ( y - 0.045 ) / 0.04 ) ) * step( 0.045, y ) * step( y, 0.085 );',
    '      float tower2 = step( abs( cx - 0.07 ), 0.018 ) * step( y, 0.06 );',
    '      float roof2 = step( abs( cx - 0.07 ), 0.018 * ( 1.0 - ( y - 0.06 ) / 0.035 ) ) * step( 0.06, y ) * step( y, 0.095 );',
    '      float hall = step( abs( cx + 0.06 ), 0.05 ) * step( y, 0.02 );',
    '      float castle = max( max( tower1, roof1 ), max( max( tower2, roof2 ), hall ) );',
    '      float mB = max( smoothstep( rB + 0.002, rB - 0.002, y ), castle * step( -0.04, y ) );',
    '      vec3 cB = mix( vec3( 0.03, 0.01, 0.07 ), fogc, 0.12 + 0.7 * smoothstep( -0.04, -0.15, y ) );',
    '      vec2 wc = floor( vec2( cx * 520.0, y * 520.0 ) );',
    '      float win = castle * step( 0.88, hs( wc ) ) * step( 0.004, y ) * ( 0.6 + 0.4 * sin( uTime * 5.0 + hs( wc + 3.0 ) * 40.0 ) );',
    '      cB += vec3( 1.0, 0.55, 0.12 ) * win * 3.0;',
    '      col = mix( col, cB, mB * uW.w );',
    '    }',
    '  }',

    /* ---- events */
    '  float lum = dot( col, vec3( 0.333 ) );',
    '  col = mix( col, vec3( lum ) * 0.4 + vec3( 0.02, 0.015, 0.05 ), uEv.y * 0.72 );',
    '  col += vec3( 0.1, 0.55, 0.38 ) * uEv.w * 0.4 * exp( -abs( y ) * 7.0 );',
    '  float bw = abs( az - uBolt.x - 0.02 * sin( y * 38.0 + uBolt.z ) - 0.012 * sin( y * 91.0 + uBolt.z * 2.3 ) );',
    '  col += vec3( 0.8, 0.88, 1.0 ) * 7.0 * smoothstep( 0.007, 0.0, bw ) * step( -0.05, y ) * smoothstep( 0.55, 0.15, y ) * uBolt.y;',
    '  col += vec3( 0.55, 0.62, 0.95 ) * uFlash * 0.75;',
    '  gl_FragColor = vec4( col, 1.0 );',
    '}'
  ].join('\n');

  var SKY_LIGHT = {            // what water glints toward: direction (towards the moon / sun) and colour (linear-ish HDR)
    winter: { dir: [-0.259, 0.236, -0.936], col: [0.55, 0.66, 1.0, 1.1] },
    spring: { dir: [0.6, 0.12, -0.8], col: [1.0, 0.62, 0.78, 1.0] },
    summer: { dir: [0.157, 0.255, -0.955], col: [1.0, 0.92, 0.7, 1.7] },
    autumn: { dir: [0.2, 0.17, -0.964], col: [1.0, 0.55, 0.22, 1.3] }
  };

  AW.createSky = function () {
    var uni = {
      uTop: { value: new THREE.Vector3() }, uMid: { value: new THREE.Vector3() }, uBot: { value: new THREE.Vector3() },
      uW: { value: new THREE.Vector4(1, 0, 0, 0) }, uEv: { value: new THREE.Vector4() }, uTime: GD.uniforms.time, uFlash: SH.flash, uBolt: SH.boltU
    };
    var mat = new THREE.ShaderMaterial({ uniforms: uni, vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false });
    M.patch(mat, { bend: false });
    var mesh = new THREE.Mesh(new THREE.SphereGeometry(120, 40, 24), mat);
    mesh.frustumCulled = false; mesh.renderOrder = -10; mesh.name = 'GD.sky';
    var Sky = { object3d: mesh, uniforms: uni, _last: null };
    var W4 = [0, 0, 0, 0], tmpDir = new THREE.Vector3(), tmpCol = new THREE.Vector3();
    Sky.update = function (dt, camera, fromId, toId, t) {
      if (camera) mesh.position.copy(camera.position);
      var A = SEASONS[fromId] || SEASONS.winter, Bs = SEASONS[toId || fromId] || A;
      t = t === undefined ? 0 : clamp(t, 0, 1);
      mixInto(uni.uTop.value, A.skyTop, Bs.skyTop, t); mixInto(uni.uMid.value, A.skyMid, Bs.skyMid, t); mixInto(uni.uBot.value, A.skyBottom, Bs.skyBottom, t);
      W4[0] = W4[1] = W4[2] = W4[3] = 0;
      W4[SEASON_INDEX[fromId] || 0] += 1 - t; W4[SEASON_INDEX[toId || fromId] || 0] += t;
      uni.uW.value.set(W4[0], W4[1], W4[2], W4[3]);
      /* shared lighting hints for water + mist (reads the same blend) */
      var LA_ = SKY_LIGHT[fromId] || SKY_LIGHT.winter, LB_ = SKY_LIGHT[toId || fromId] || LA_;
      tmpDir.set(mix(LA_.dir[0], LB_.dir[0], t), mix(LA_.dir[1], LB_.dir[1], t), mix(LA_.dir[2], LB_.dir[2], t));
      SH.lightDir.value.copy(tmpDir).normalize();
      SH.lightCol.value.set(mix(LA_.col[0], LB_.col[0], t), mix(LA_.col[1], LB_.col[1], t), mix(LA_.col[2], LB_.col[2], t)).multiplyScalar(mix(LA_.col[3], LB_.col[3], t));
      mixInto(tmpCol, A.skyMid, Bs.skyMid, t); SH.refl.value.copy(tmpCol);
      var ft = mixInto(SH.mist.value, A.fogColor, Bs.fogColor, t); ft.multiplyScalar(1.08);
      SH.refl.value.lerp(uni.uBot.value, 0.35);
      /* eased event state */
      var tgt = SH.event, k = min(1, (dt || 0.016) * 1.2), ev = SH.ev;
      ev.ice += ((tgt === 'ice' ? 1 : 0) - ev.ice) * k; ev.storm += ((tgt === 'storm' ? 1 : 0) - ev.storm) * k;
      ev.heat += ((tgt === 'heat' ? 1 : 0) - ev.heat) * k; ev.ghost += ((tgt === 'ghost' ? 1 : 0) - ev.ghost) * k;
      uni.uEv.value.set(ev.ice, ev.storm, ev.heat, ev.ghost);
      SH.glare.value = ev.heat;
    };
    Sky.setEvent = function (name) { SH.event = EVENT_KEY[name] || null; };
    Sky.update(0, null, 'winter', 'winter', 0);
    return Sky;
  };

  /* ============================================================ WEATHER
   * Two Points draws (alpha: snow / petals / leaves / bubbles / bats / butterflies; additive: glow motes) + one rain-streak quad draw + a lightning wash.
   * All motion is in the vertex shader (time + scroll uniforms) so update() writes a handful of uniforms and nothing else. */
  var WX_VS = [
    'attribute vec4 aP;',
    'uniform float uTime; uniform float uScroll; uniform float uScale; uniform vec4 uD0; uniform vec4 uD1; uniform float uMulti;',
    'varying vec4 vS;',
    'void main() {',
    '  float kind = aP.x; float rk = aP.y; float sz = aP.z; float spd = aP.w;',
    '  float ph = fract( rk * 91.7 ) * 6.2831; float t = uTime;',
    '  vec3 q = position; vec3 v = vec3( 0.0 );',
    '  float dens = 0.0;',
    '  if ( kind < 0.5 ) { v = vec3( 0.0, -spd * 1.1, 0.0 ); q.x += sin( t * 0.6 + ph ) * 0.9; q.z += cos( t * 0.5 + ph * 1.3 ) * 0.6; dens = uD0.x; }',
    '  else if ( kind < 1.5 ) { v = vec3( 0.4 * spd, -0.7 * spd, 0.0 ); q.x += sin( t * 1.3 + ph ) * 0.8; q.z += cos( t * 1.1 + ph * 1.7 ) * 0.7; dens = uD0.y; }',
    '  else if ( kind < 2.5 ) { v = vec3( 0.0, 0.25 * spd, 0.0 ); q.x += sin( t * 0.4 + ph ) * 1.2; q.z += cos( t * 0.35 + ph * 1.4 ) * 1.2; dens = uD0.z; }',
    '  else if ( kind < 3.5 ) { v = vec3( -0.6 * spd, -0.9 * spd, 0.0 ); q.x += sin( t * 1.7 + ph ) * 1.0; q.z += cos( t * 1.2 + ph * 2.1 ) * 0.9; dens = uD0.w; }',
    '  else if ( kind < 4.5 ) { v = vec3( 0.0, 0.5 * spd, 0.0 ); q.x += sin( t * 1.5 + ph ) * 0.5; dens = uD1.x; }',
    '  else if ( kind < 5.5 ) { v = vec3( 2.4 * spd * ( rk < 0.5 ? -1.0 : 1.0 ), 0.0, 0.0 ); q.y += sin( t * 1.7 + ph ) * 1.2; dens = uD1.y; }',
    '  else { q += vec3( sin( t * 0.7 + ph ) * 3.0, sin( t * 1.9 + ph * 2.0 ) * 0.6, cos( t * 0.6 + ph * 1.3 ) * 3.0 ); dens = uD1.z; }',
    '  q += v * t;',
    '  q.z += uScroll;',
    '  q.x = mod( q.x + 22.0, 44.0 ) - 22.0;',
    '  q.y = mod( q.y, 18.0 );',
    '  q.z = mod( q.z + 74.0, 86.0 ) - 74.0;',
    '  float vis = step( fract( rk * 13.7 + 0.31 ), dens * uMulti );',
    '  vis *= smoothstep( 0.0, 1.2, q.y ) * smoothstep( 18.0, 16.0, q.y ) * smoothstep( 22.0, 18.0, abs( q.x ) ) * smoothstep( 12.0, 5.5, q.z ) * smoothstep( -74.0, -52.0, q.z );',
    '  vec4 mvPosition = modelViewMatrix * vec4( q, 1.0 );',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  gl_PointSize = clamp( sz * uScale / max( -mvPosition.z, 0.5 ), 1.0, 70.0 ) * step( 0.001, vis );',
    '  vS = vec4( kind, vis, ph + t * ( kind > 2.5 && kind < 3.5 ? 2.0 : 0.5 ), fract( rk * 7.31 ) );',
    '}'
  ].join('\n');
  var WX_FS = [
    'uniform vec3 uMote; uniform float uTime; uniform float uOp;',
    'varying vec4 vS;',
    'float batShape( vec2 p, float flap ) {',
    '  float body = smoothstep( 0.22, 0.12, length( p * vec2( 2.2, 1.0 ) ) );',
    '  float wy = ( 0.5 - 0.8 * abs( p.x ) ) + flap * 0.55 * abs( p.x );',
    '  float wing = smoothstep( 0.2, 0.1, abs( p.y - wy ) ) * step( abs( p.x ), 0.95 ) * step( 0.08, abs( p.x ) );',
    '  return max( body, wing );',
    '}',
    'void main() {',
    '  vec2 c = gl_PointCoord - 0.5;',
    '  float cr = cos( vS.z ); float sr = sin( vS.z );',
    '  vec2 p = vec2( cr * c.x - sr * c.y, sr * c.x + cr * c.y );',
    '  float k = vS.x; float a = 0.0; vec3 col = vec3( 1.0 );',
    '  if ( k < 0.5 ) { float d = length( c ); a = smoothstep( 0.5, 0.12, d ); col = vec3( 0.93, 0.96, 1.0 ) * 1.1; }',
    '  else if ( k < 1.5 ) { float d = length( p * vec2( 1.0, 2.1 ) ); a = smoothstep( 0.5, 0.38, d ); col = mix( vec3( 1.0, 0.5, 0.74 ), vec3( 1.0, 0.86, 0.93 ), vS.w ); }',
    '  else if ( k < 2.5 ) { float d = length( c ); a = pow( max( 0.0, 1.0 - d * 2.0 ), 2.0 ); col = uMote * 2.2 * ( 0.65 + 0.35 * sin( uTime * 3.0 + vS.w * 40.0 ) ); }',
    '  else if ( k < 3.5 ) { float d = abs( p.x * 1.5 ) + abs( p.y * 0.95 ); a = smoothstep( 0.5, 0.4, d ) * step( abs( p.x ), 0.17 + 0.32 * ( 0.5 - abs( p.y ) ) ); col = mix( mix( vec3( 1.0, 0.42, 0.06 ), vec3( 0.85, 0.12, 0.1 ), step( 0.4, vS.w ) ), vec3( 1.0, 0.75, 0.12 ), step( 0.75, vS.w ) ); }',
    '  else if ( k < 4.5 ) { float d = length( c ); a = smoothstep( 0.5, 0.44, d ) * ( 0.1 + smoothstep( 0.3, 0.46, d ) * 0.9 ); col = vec3( 0.75, 0.95, 1.0 ) + vec3( 0.25, -0.1, 0.2 ) * sin( vS.w * 20.0 + d * 8.0 ); }',
    '  else if ( k < 5.5 ) { a = batShape( c * 2.1, sin( uTime * 11.0 + vS.w * 30.0 ) ); col = vec3( 0.05, 0.02, 0.09 ); }',
    '  else {',
    '    float f = abs( cos( uTime * 9.0 + vS.w * 30.0 ) );',
    '    vec2 w = vec2( abs( c.x ) - 0.14 * f - 0.03, c.y ); float d1 = length( w * vec2( 1.0 / ( 0.18 + 0.2 * f ), 1.8 ) );',
    '    a = smoothstep( 0.62, 0.5, d1 ) * step( 0.02, abs( c.x ) ); a = max( a, smoothstep( 0.1, 0.05, length( c * vec2( 4.0, 0.9 ) ) ) );',
    '    col = 0.55 + 0.5 * cos( 6.2831 * ( vS.w + vec3( 0.0, 0.33, 0.67 ) ) ); col *= 1.15;',
    '  }',
    '  gl_FragColor = vec4( col, a * vS.y * uOp );',
    '}'
  ].join('\n');

  var RAIN_VS = [
    'attribute vec2 aC; attribute vec4 aR;',
    'uniform float uTime; uniform float uScroll; uniform float uAmt; uniform float uLen;',
    'varying float vA;',
    'void main() {',
    '  float spd = 16.0 + aR.w * 8.0;',
    '  vec3 dir = normalize( vec3( 0.12, -1.0, 0.04 ) );',
    '  float y = 18.0 - mod( aR.z * 18.0 + uTime * spd, 18.0 );',
    '  vec3 head = vec3( aR.x, y, aR.y + uScroll );',
    '  head.z = mod( head.z + 74.0, 86.0 ) - 74.0;',
    '  head.x += ( 18.0 - y ) * 0.0;',
    '  vec3 p = head - dir * ( uLen * aC.y ) ; p.x += aC.x * 0.018 * ( 1.0 + aC.y * 0.0 );',
    '  float vis = step( fract( aR.z * 7.7 + aR.x * 0.13 ), uAmt ) * smoothstep( 12.0, 5.0, head.z ) * smoothstep( -74.0, -40.0, head.z ) * smoothstep( 0.0, 1.0, y ) * smoothstep( 22.0, 18.0, abs( head.x ) );',
    '  vA = vis * ( 1.0 - aC.y * 0.85 );',
    '  vec4 mvPosition = modelViewMatrix * vec4( p, 1.0 );',
    '  gl_Position = projectionMatrix * mvPosition;',
    '}'
  ].join('\n');
  var RAIN_FS = [
    'uniform vec3 uCol; varying float vA;',
    'void main() { gl_FragColor = vec4( uCol, vA * 0.42 ); }'
  ].join('\n');

  var FLASH_VS = 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }';
  var FLASH_FS = 'uniform float uAmt; uniform vec3 uCol; void main() { gl_FragColor = vec4( uCol * uAmt, 1.0 ); }';

  var WX_KIND = { snow: 0, petal: 1, mote: 2, leaf: 3, bubble: 4, bat: 5, butterfly: 6 };
  /* per-season density for kinds [snow, petal, mote, leaf, bubble, bat, butterfly], rain drizzle, mote colour */
  var WX_SEASON = {
    winter: { d: [1.0, 0, 0.18, 0, 0, 0, 0], rain: 0, mote: 0x9fd0ff },
    spring: { d: [0, 0.5, 0.45, 0, 0, 0, 0.7], rain: 0.22, mote: 0xff9ad8 },
    summer: { d: [0, 0, 0.5, 0, 0.55, 0, 0.1], rain: 0, mote: 0xffd870 },
    autumn: { d: [0, 0, 0.3, 1.0, 0, 0.75, 0], rain: 0, mote: 0xff8a30 }
  };

  AW.createWeather = function () {
    var rng = U.rand(9001);
    var counts = [1500, 260, 380, 300, 120, 40, 36], i, k;
    function buildPoints(kinds) {
      var n = 0; kinds.forEach(function (kk) { n += counts[kk]; });
      var pos = new Float32Array(n * 3), ap = new Float32Array(n * 4), o = 0;
      kinds.forEach(function (kk) {
        for (var j = 0; j < counts[kk]; j++, o++) {
          pos[o * 3] = (rng() - 0.5) * 44; pos[o * 3 + 1] = rng() * 18; pos[o * 3 + 2] = -74 + rng() * 86;
          var sz = 0.14, spd = 1.0;
          if (kk === 0) { sz = 0.1 + rng() * 0.12; spd = 0.9 + rng() * 1.3; }
          else if (kk === 1) { sz = 0.2 + rng() * 0.16; spd = 0.7 + rng() * 0.6; }
          else if (kk === 2) { sz = 0.2 + rng() * 0.34; spd = 0.6 + rng() * 0.8; }
          else if (kk === 3) { sz = 0.3 + rng() * 0.22; spd = 0.8 + rng() * 0.9; }
          else if (kk === 4) { sz = 0.2 + rng() * 0.3; spd = 0.7 + rng() * 0.6; }
          else if (kk === 5) { sz = 0.9 + rng() * 0.5; spd = 0.6 + rng() * 0.6; }
          else { sz = 0.34 + rng() * 0.18; spd = 1; }
          ap[o * 4] = kk; ap[o * 4 + 1] = rng(); ap[o * 4 + 2] = sz; ap[o * 4 + 3] = spd;
        }
      });
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aP', new THREE.BufferAttribute(ap, 4));
      return g;
    }
    var shared = { uTime: GD.uniforms.time, uScroll: { value: 0 }, uScale: { value: 500 }, uD0: { value: new THREE.Vector4() }, uD1: { value: new THREE.Vector4() }, uMulti: { value: 1 }, uMote: { value: new THREE.Vector3(1, 1, 1) }, uOp: { value: 1 } };
    var matA = shaderMat({ vs: WX_VS, fs: WX_FS, transparent: true, depthWrite: false, bend: true, uniforms: shared });
    var matB = shaderMat({ vs: WX_VS, fs: WX_FS, transparent: true, depthWrite: false, additive: true, bend: true, uniforms: shared });
    var ptsA = new THREE.Points(buildPoints([0, 1, 3, 4, 5, 6]), matA), ptsB = new THREE.Points(buildPoints([2]), matB);
    ptsA.frustumCulled = ptsB.frustumCulled = false; ptsA.renderOrder = 5; ptsB.renderOrder = 6;
    /* resolution-aware point scale (pixels per metre at 1 m) */
    var _sz = new THREE.Vector2();
    var onBefore = function (renderer, scene, camera) {
      var rt = renderer.getRenderTarget(), h;
      if (rt) h = rt.height; else { renderer.getDrawingBufferSize(_sz); h = _sz.y; }
      shared.uScale.value = h * 0.5 / Math.tan(camera.fov * 0.5 * PI / 180);
    };
    ptsA.onBeforeRender = onBefore; ptsB.onBeforeRender = onBefore;

    /* rain streaks */
    var RN = 1500, rp = new Float32Array(RN * 4 * 3), rc = new Float32Array(RN * 4 * 2), rr = new Float32Array(RN * 4 * 4), ri = new Uint16Array(RN * 6);
    for (i = 0; i < RN; i++) {
      var x0 = (rng() - 0.5) * 44, z0 = -74 + rng() * 86, ph = rng(), sp = rng();
      for (k = 0; k < 4; k++) {
        var o = i * 4 + k;
        rc[o * 2] = (k & 1) ? 1 : -1; rc[o * 2 + 1] = k < 2 ? 0 : 1;
        rr[o * 4] = x0; rr[o * 4 + 1] = z0; rr[o * 4 + 2] = ph; rr[o * 4 + 3] = sp;
      }
      var b = i * 4; ri.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6);
    }
    var rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(rp, 3)); rg.setAttribute('aC', new THREE.BufferAttribute(rc, 2)); rg.setAttribute('aR', new THREE.BufferAttribute(rr, 4)); rg.setIndex(new THREE.BufferAttribute(ri, 1));
    var rainU = { uTime: GD.uniforms.time, uScroll: { value: 0 }, uAmt: { value: 0 }, uLen: { value: 0.9 }, uCol: { value: lv3(0xb8c8ff, 1.0) } };
    var rainMat = shaderMat({ vs: RAIN_VS, fs: RAIN_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: rainU });
    var rain = new THREE.Mesh(rg, rainMat); rain.frustumCulled = false; rain.renderOrder = 7; rain.visible = false;

    /* lightning wash (HDR additive, full screen) */
    var fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    var flashU = { uAmt: { value: 0 }, uCol: { value: new THREE.Vector3(0.6, 0.7, 1.0) } };
    var fmat = shaderMat({ vs: FLASH_VS, fs: FLASH_FS, transparent: true, depthWrite: false, additive: true, bend: false, uniforms: flashU });
    fmat.depthTest = false;
    var wash = new THREE.Mesh(fg, fmat); wash.frustumCulled = false; wash.renderOrder = 1000; wash.visible = false;

    var root = new THREE.Group(); root.name = 'GD.weather';
    root.add(ptsA); root.add(ptsB); root.add(rain); root.add(wash);

    var W = { object3d: root, lightLevel: 0, intensity: 1, _from: 'winter', _to: 'winter', _t: 0, _event: null, _bolt: 0, _boltDur: 0, _boltPeak: 0, _reduce: false, _boltFlick: 0 };
    var dcur = [0, 0, 0, 0, 0, 0, 0], rainBase = 0, rainEv = 0, rainK = 0, moteHex = 0x9fd0ff, scroll = 0;
    function recompute() {
      var A = WX_SEASON[W._from] || WX_SEASON.winter, Bq = WX_SEASON[W._to] || A, t = W._t, e = W._event;
      for (var q = 0; q < 7; q++) dcur[q] = mix(A.d[q], Bq.d[q], t);
      rainBase = mix(A.rain, Bq.rain, t); rainEv = 0;
      if (e === 'iceslide') { dcur[0] *= 1.35; dcur[2] = max(dcur[2], 0.55); }
      else if (e === 'storm') { dcur[1] = max(dcur[1], 0.8); dcur[2] *= 0.3; dcur[6] = 0; rainEv = 1; }
      else if (e === 'heatwave') { dcur[2] = max(dcur[2], 0.9); dcur[4] = max(dcur[4], 0.9); }
      else if (e === 'ghostparade') { dcur[2] = max(dcur[2], 0.85); dcur[3] *= 0.7; }
      var mh = (A.mote === Bq.mote || t < 0.5) ? A.mote : Bq.mote;
      if (e === 'iceslide') mh = 0xbfeaff; else if (e === 'ghostparade') mh = 0x7dffc0; else if (e === 'heatwave') mh = 0xffe08a;
      mixInto(shared.uMote.value, mh, mh, 0);
      moteHex = mh;
      shared.uD0.value.set(dcur[0], dcur[1], dcur[2], dcur[3]); shared.uD1.value.set(dcur[4], dcur[5], dcur[6], 0);
    }
    W.setSeason = function (fromId, toId, t) {
      var nf = fromId || 'winter', nt = toId || nf, ntt = clamp(t || 0, 0, 1);
      if (nf === W._from && nt === W._to && abs(ntt - W._t) < 0.002) return;
      W._from = nf; W._to = nt; W._t = ntt; recompute();
    };
    W.setEvent = function (name) { W._event = name || null; SH.event = EVENT_KEY[name] || null; recompute(); };
    W.setIntensity = function (x) { W.intensity = x < 0 ? 0 : x; shared.uMulti.value = min(W.intensity, 1.6); };
    W.lightning = function (reduceFlash) {
      W._bolt = 1; W._reduce = !!reduceFlash; W._boltDur = reduceFlash ? 1.1 : 0.75; W._boltPeak = reduceFlash ? 0.06 : 0.3; W._boltAge = 0;
      SH.boltU.value.set((Math.random() - 0.5) * 1.1, 1, Math.random() * 100);
    };
    W.update = function (dt, speed) {
      dt = dt || 0.016;
      scroll = (scroll + (speed || 0) * dt) % 86;
      shared.uScroll.value = scroll; rainU.uScroll.value = scroll;
      var target = clamp(rainBase + rainEv, 0, 1) * min(W.intensity, 1.5);
      rainK += (target - rainK) * min(1, dt * 1.6);
      rainU.uAmt.value = rainK; rain.visible = rainK > 0.01;
      SH.rain.value = rainK;
      /* lightning envelope */
      var lvl = 0;
      if (W._bolt) {
        W._boltAge += dt;
        var a = W._boltAge, D = W._boltDur;
        if (W._reduce) lvl = a < D ? sstep(0, 0.25, a) * (1 - sstep(0.25, D, a)) : 0;
        else lvl = a < 0.09 ? 1 : (a < 0.16 ? 0.15 : (a < D ? 0.85 * (1 - sstep(0.16, D, a)) : 0));
        if (a >= D) { W._bolt = 0; SH.boltU.value.y = 0; }
        else SH.boltU.value.y = W._reduce ? 0.0 : (a < 0.4 ? 1 : 1 - sstep(0.4, D, a));
      }
      W.lightLevel = lvl;
      var amt = lvl * W._boltPeak;
      flashU.uAmt.value = amt; wash.visible = amt > 0.002;
      SH.flash.value = lvl * (W._reduce ? 0.2 : 0.55);
    };
    W.dispose = function () { [ptsA.geometry, ptsB.geometry, rg, fg, matA, matB, rainMat, fmat].forEach(function (x) { x.dispose(); }); };
    recompute();
    return W;
  };

  /* ============================================================ CHUNK FRAMEWORK */
  function lcArr(hex) { var c = lc(hex); return [c.r, c.g, c.b]; }
  function mixArr(a, b, t, o) { o[0] = a[0] + (b[0] - a[0]) * t; o[1] = a[1] + (b[1] - a[1]) * t; o[2] = a[2] + (b[2] - a[2]) * t; return o; }
  function bump(u, c, w) { var q = 1 - abs(u - c) / w; return q > 0 ? q * q * (3 - 2 * q) : 0; }

  var _mistMats = {};
  function mistMatAmt(a) { var k = Math.round(a * 100); if (_mistMats[k]) return _mistMats[k]; return (_mistMats[k] = shaderMat({ vs: MIST_VS, fs: MIST_FS, transparent: true, depthWrite: false, uniforms: { uMist: SH.mist, uTime: GD.uniforms.time, uAmt: { value: k / 100 } } })); }

  var CHANNELS = ['body', 'sway', 'grass', 'glow', 'glowSway', 'steady', 'fx'];
  function Ctx(season, rng, idx, ev) {
    this.season = season; this.rng = rng; this.idx = idx; this.ev = ev;
    this.acc = {}; for (var i = 0; i < CHANNELS.length; i++) this.acc[CHANNELS[i]] = new Acc();
    this.decals = []; this.extras = []; this.updaters = []; this.hFn = null;
    this.rngP = U.rand(idx * 7919 + 17);          // index-only rng: things that must not depend on the engine's rng stream
  }
  Ctx.prototype.put = function (prop, x, y, z, ry, s, k, rx, rz) {
    for (var ch in prop) { var a = this.acc[ch]; if (a && prop[ch]) a.add(prop[ch], x, y, z, ry, s, k, rx, rz); }
  };
  Ctx.prototype.h = function (x, zl) { return this.hFn ? this.hFn(x, this.idx * CHUNK - zl) : 0; };
  Ctx.prototype.decal = function (g) { this.decals.push(g); };
  Ctx.prototype.extra = function (mesh) { this.extras.push(mesh); };
  Ctx.prototype.finish = function (groundGeom) {
    var grp = new THREE.Group(), season = this.season, i, geom, m;
    grp.name = 'GD.chunk.' + season + '.' + this.idx;
    if (groundGeom) {
      geom = this.decals.length ? G.merge([groundGeom].concat(this.decals)) : groundGeom;
      if (geom !== groundGeom) groundGeom.dispose();
      m = new THREE.Mesh(geom, chanMat(season, 'ground')); m.receiveShadow = true; m.castShadow = false; m.frustumCulled = false; m.name = 'ground'; grp.add(m);
    }
    for (i = 0; i < CHANNELS.length; i++) {
      var ch = CHANNELS[i]; geom = this.acc[ch].build(); if (!geom) continue;
      m = new THREE.Mesh(geom, ch === 'fx' ? fxMat(1, 0) : chanMat(season, ch));
      m.castShadow = !!CH_CAST[ch]; m.receiveShadow = ch === 'body' || ch === 'sway'; m.frustumCulled = false; m.name = ch;
      if (ch === 'fx') m.renderOrder = 3;
      grp.add(m);
    }
    for (i = 0; i < this.extras.length; i++) { this.extras[i].frustumCulled = false; grp.add(this.extras[i]); }
    var ups = this.updaters;
    if (ups.length) grp.userData.update = function (dt, t) { for (var u = 0; u < ups.length; u++) ups[u](dt, t); };
    grp.userData.season = season; grp.userData.index = this.idx; grp.userData.event = this.ev;
    return grp;
  };
  /* shared lane/track pieces ---------------------------------------------------- */
  function lanePositions() { return [-LW, 0, LW]; }

  var LIBS = {}, BUILD = {}, COMPOSE = {}, GROUND = {};
  function lib(season) { return LIBS[season] || (LIBS[season] = BUILD[season]()); }
  AW._lib = lib;
  AW.prewarm = function (id) { var ids = id ? [id] : SEASON_IDS; ids.forEach(function (s) { lib(s); }); return true; };

  AW.createChunk = function (seasonId, rng, opts) {
    opts = opts || {};
    var season = SEASONS[seasonId] ? seasonId : 'winter', idx = opts.index | 0, ev = opts.event || null;
    rng = rng || U.rand(idx + 1);
    var L = lib(season), C = new Ctx(season, rng, idx, ev);
    var gf = GROUND[season](C);
    COMPOSE[season](C, L);
    return C.finish(gf);
  };
  AW.disposeChunk = function (grp) {
    if (!grp) return;
    grp.traverse(function (o) { if (o.geometry) o.geometry.dispose(); });
    grp.userData.update = null;
    while (grp.children.length) grp.remove(grp.children[0]);
  };

  /* ---- generic small parts used by several seasons */
  var FRAME = 0x2f1d2c;
  /* window with glow, frame and optional carol-singer silhouettes; wall surface at z (front = +z) */
  function windowParts(gl, dk, x, y, z, ww, hh, col, k, singers, lod) {
    gl.push(hot(B(ww, hh, 0.1, col, [x, y, z + 0.03]), k));
    if (lod) { dk.push(B(ww + 0.2, hh + 0.2, 0.06, FRAME, [x, y, z + 0.0])); return; }
    gl.push(hot(B(ww * 0.55, hh * 0.1, 0.12, 0xfff3c4, [x, y + hh * 0.3, z + 0.05]), k * 0.8));
    dk.push(B(ww + 0.24, 0.12, 0.18, FRAME, [x, y + hh / 2 + 0.04, z + 0.06]), B(ww + 0.3, 0.14, 0.26, 0xf1f6ff, [x, y - hh / 2 - 0.07, z + 0.1]));
    dk.push(B(0.12, hh + 0.16, 0.18, FRAME, [x - ww / 2 - 0.02, y, z + 0.06]), B(0.12, hh + 0.16, 0.18, FRAME, [x + ww / 2 + 0.02, y, z + 0.06]));
    dk.push(B(0.07, hh, 0.14, FRAME, [x, y, z + 0.09]), B(ww, 0.07, 0.14, FRAME, [x, y + hh * 0.08, z + 0.09]));
    if (singers) {
      var n = singers;
      for (var i = 0; i < n; i++) {
        var sx = x + (i - (n - 1) / 2) * ww * 0.26 / Math.max(1, (n - 1) * 0.5 + 0.5), sh = 0.16 + (i % 2) * 0.05;
        dk.push(B(0.15, sh + 0.2, 0.08, 0x0e0816, [sx, y - hh * 0.22 + 0.04, z + 0.11]), SP(0.085, 5, 3, 0x0e0816, [sx, y - hh * 0.22 + sh * 0.5 + 0.2, z + 0.11]));
      }
    }
  }
  /* a row of fairy-light beads along a straight edge */
  function beads(gl, p0, p1, n, sag, size, cols, k, phase) {
    for (var i = 0; i <= n; i++) {
      var t = i / n, x = p0[0] + (p1[0] - p0[0]) * t, y = p0[1] + (p1[1] - p0[1]) * t - Math.sin(t * PI) * sag, z = p0[2] + (p1[2] - p0[2]) * t;
      gl.push(hot(CO(size, size * 2.2, 3, cols[(i + (phase || 0)) % cols.length], [x, y, z]), k));
    }
  }
  function sagWire(dk, p0, p1, sag, col, w, nseg) {
    var n = nseg || 6;
    for (var i = 0; i < n; i++) {
      var t0 = i / n, t1 = (i + 1) / n;
      dk.push(bar([p0[0] + (p1[0] - p0[0]) * t0, p0[1] + (p1[1] - p0[1]) * t0 - Math.sin(t0 * PI) * sag, p0[2] + (p1[2] - p0[2]) * t0],
                  [p0[0] + (p1[0] - p0[0]) * t1, p0[1] + (p1[1] - p0[1]) * t1 - Math.sin(t1 * PI) * sag, p0[2] + (p1[2] - p0[2]) * t1], w, col));
    }
  }
  /* oriented thin box between two points (cables, ropes, branches, legs) */
  function bar(p0, p1, w, col) {
    var dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2], len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
    var gg = B(w, w, len, col);
    var q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.atan2(dy, Math.sqrt(dx * dx + dz * dz)), Math.atan2(dx, dz), 0, 'YXZ'));
    gg.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2), q, new THREE.Vector3(1, 1, 1)));
    return gg;
  }
  /* tapered limb: from p0 (radius r0) to p1 (radius r1) as a 5-sided prism. Good for twisty trees / palm trunks / legs */
  function limb(p0, p1, r0, r1, col, seg) {
    var dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2], len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
    var gg = CY(r1, r0, len, seg || 5, col);
    var up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(dx / len, dy / len, dz / len);
    var q = new THREE.Quaternion().setFromUnitVectors(up, dir);
    gg.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2), q, new THREE.Vector3(1, 1, 1)));
    return gg;
  }

  /* ============================================================ WINTER: Frostbite Village */
  var WIN = { snow: 0xf3f7ff, snowS: 0xc4d2f0, wall: 0xa4674c, wall2: 0x8d4f45, trim: 0x3b2430, plum: 0x4b2d4b, pine: 0x1b5846, pine2: 0x2a7358, gold: 0xffc83d, red: 0xe0243c, win: 0xffb24a, ginger: 0xb5723a, icing: 0xfff6ea };
  var WINCOLS = [0xff3a55, 0xffc83d, 0x59b8ff, 0xc77dff, 0x7dffb0];

  GROUND.winter = function (C) {
    var shade = lcArr(0x98a9e2), lite = lcArr(0xf4f8ff), far = lcArr(0x8d9fe0), trk = lcArr(0xd9e4fa), trk2 = lcArr(0xb9c8ef), tmp = [0, 0, 0], tmp2 = [0, 0, 0];
    var idx = C.idx, ev = C.ev, pondD = (idx % 10 === 7) ? 1 : 0;
    C.hFn = function (x, d) {
      var u = abs(x) - 3.6, y = 0.42 * bump(u, 0.95, 0.95);
      y += (vn(x * 0.12, d * 0.1, 11) - 0.5) * 1.8 * sstep(1.6, 10, u) + (vn(x * 0.4, d * 0.33, 5) - 0.5) * 0.45 * sstep(1.0, 5, u);
      y += vn(x * 0.045 + 3, d * 0.035, 21) * 9 * sstep(18, 62, u);
      if (pondD) { var di = d - idx * CHUNK; if (x < -6.5 && x > -23 && di > 5 && di < 35) y -= 0.55 * sstep(0, 1, bump(x, -14.5, 9)) * bump(di, 20, 15); }
      return y;
    };
    return groundGrid(idx, C.hFn, function (x, d, y, o) {
      var u = abs(x) - 3.6;
      if (u <= 0) {
        var n = vn(x * 0.7, d * 0.18, 8);
        mixArr(trk, trk2, clamp(n * 1.2 - 0.2 + (abs(x) % LW > 1.0 ? 0.0 : 0.05), 0, 1), o);
        if (ev === 'iceslide') { o[0] *= 0.85; o[1] *= 0.95; }
      } else {
        var t = clamp(0.55 + (vn(x * 0.33, d * 0.33, 3) - 0.5) * 1.5 + y * 0.25 + (fbm2(x * 0.9, d * 0.9, 6) - 0.5) * 0.5, 0, 1);
        mixArr(shade, lite, t, o); mixArr(o, far, sstep(8, 46, u) * 0.6, o);
        if (u < 1.2) { o[0] *= 0.94; o[1] *= 0.97; }
      }
    }, 1);
  };

  BUILD.winter = function () {
    var L = {}, i, j;
    /* ---- houses */
    function house(style, w, d, h, wall, rh, seed, lod) {
      var b = [], gl = [], dk = [], sn = [];
      var lean = style === 'tower' ? 0.04 : 0;
      b.push(B(w, h, d, wall, [0, h / 2 - 0.1, 0]));
      b.push(B(w * 1.05, 0.55, d * 1.05, 0x4b2d34, [0, 0.05, 0]));
      if (style === 'ginger') {
        for (i = 0; i < Math.round(w / 0.55); i++) { b.push(B(0.34, 0.2, 0.14, WIN.icing, [-w / 2 + 0.3 + i * 0.55, h - 0.14, d / 2 + 0.03])); if (!lod) b.push(B(0.16, 0.16, 0.1, WINCOLS[i % 4], [-w / 2 + 0.3 + i * 0.55, h * 0.18, d / 2 + 0.06])); }
        for (i = 0; i < 2; i++) { var cx = i ? w / 2 : -w / 2; b.push(CY(0.1, 0.1, h, 5, 0xe0243c, [cx, h / 2, d / 2 - 0.02]), B(0.06, h, 0.06, 0xf6f0f0, [cx, h / 2, d / 2 + 0.07])); }
      } else {
        [-1, 0, 1].forEach(function (q) { dk.push(B(0.17, h, 0.1, WIN.trim, [q * w * 0.47, h / 2 - 0.1, d / 2 + 0.03])); });
        dk.push(B(w * 1.01, 0.16, 0.1, WIN.trim, [0, h * 0.62, d / 2 + 0.03]), B(w * 1.03, 0.2, 0.12, WIN.trim, [0, h - 0.12, d / 2 + 0.04]));
      }
      /* pyramid / hip roof with snow, eaves, icicles */
      var rw = Math.max(w, d) * 0.82;
      var roof = CO(rw, rh, 4, style === 'ginger' ? 0xfff4e4 : WIN.snow, [0, h + rh / 2 - 0.1, 0], [0, PI / 4, 0], [1.0 * w / Math.max(w, d) * 1.02, 1, d / Math.max(w, d) * 1.02]);
      sn.push(roof);
      b.push(CO(rw * 1.05, rh * 0.5, 4, style === 'ginger' ? 0x9a5a32 : 0x4b2d4b, [0, h - 0.05, 0], [0, PI / 4, 0], [w / Math.max(w, d) * 1.02, 0.55, d / Math.max(w, d) * 1.02]));
      sn.push(SP(w * 0.17, 5, 3, WIN.snow, [-w * 0.2, h + rh * 0.35, d * 0.14], undefined, [1.4, 0.55, 1.1]));
      sn.push(SP(w * 0.12, 5, 3, WIN.snow, [w * 0.24, h + rh * 0.22, d * 0.2], undefined, [1.3, 0.5, 1.0]));
      if (!lod) for (i = 0; i < 5; i++) b.push(CO(0.06, 0.24 + (i % 3) * 0.12, 4, 0xdff0ff, [-w / 2 + 0.3 + i * (w - 0.6) / 4, h - 0.28, d / 2 + 0.2], [PI, 0, 0]));
      /* chimney (crooked) */
      var chx = w * 0.26, chz = -d * 0.1;
      b.push(B(0.7, 1.5, 0.7, WIN.wall2, [chx, h + rh * 0.55, chz], [0.03, 0, 0.07]), B(0.88, 0.24, 0.88, WIN.snow, [chx + 0.04, h + rh * 0.55 + 0.82, chz], [0.03, 0, 0.07]));
      if (!lod) gl.push(hot(SP(0.16, 5, 4, 0xff8a30, [chx + 0.04, h + rh * 0.55 + 1.0, chz], undefined, [1, 0.6, 1]), 1.6));
      /* door + wreath */
      var dw = 0.95, dh = 1.7, dx = -w * 0.2;
      b.push(B(dw + 0.2, dh + 0.14, 0.14, WIN.trim, [dx, dh / 2, d / 2 + 0.03]), B(dw, dh, 0.16, 0x6a2c3a, [dx, dh / 2 - 0.02, d / 2 + 0.06]));
      if (!lod) {
        b.push(TO(0.3, 0.07, 4, 8, 0x1f7a4d, [dx, dh * 0.62, d / 2 + 0.2]), B(0.3, 0.1, 0.05, 0xe0243c, [dx, dh * 0.62 - 0.3, d / 2 + 0.24]));
        gl.push(hot(IC(0.1, 0, 0xffc44a, [dx + dw * 0.7, dh * 0.82, d / 2 + 0.14]), 2.6));
        b.push(B(1.4, 0.2, 0.9, WIN.snow, [dx, 0.18, d / 2 + 0.5]));
      }
      /* windows */
      var nw = Math.max(2, Math.round(w / 1.9)), wy = h * 0.55;
      for (i = 0; i < nw; i++) { var wx = -w / 2 + w * (i + 0.5) / nw; if (abs(wx - dx) < 0.9) continue; windowParts(gl, dk, wx, wy, d / 2, 0.8, 0.95, WIN.win, 2.9, (i + seed) % 3 === 0 ? 3 : (i + seed) % 3 === 1 ? 2 : 0, lod); }
      if (h > 3.2) windowParts(gl, dk, w * 0.28, h * 0.84, d / 2, 0.6, 0.62, 0xffcf70, 2.6, 0, lod);
      /* roof edge fairy lights */
      if (!lod) beads(gl, [-w / 2 + 0.1, h - 0.1, d / 2 + 0.22], [w / 2 - 0.1, h - 0.1, d / 2 + 0.22], Math.round(w * 1.1), 0.12, 0.05, WINCOLS, 3.0, seed);
      /* attic window */
      gl.push(hot(B(0.55, 0.7, 0.1, 0xffd27a, [0, h + rh * 0.38, d * 0.2 + 0.1]), 2.5));
      var geoms = { body: prep(b, { ao: 0.7, gh: 1.3, jit: 0.03, seed: seed, facets: 0.06 }), sway: null, glow: G.merge(gl) };
      geoms.dark = prep(dk, { ao: 0.2, crev: 0, facets: 0.03, seed: seed + 1 });
      geoms.snow = prep(sn, { ao: 0.3, crev: 0, facets: 0.05, seed: seed + 2, grad: [0x9fb2e6, 0xffffff] });
      /* merge dark + snow into body */
      var bodyM = G.merge([geoms.body, geoms.dark, geoms.snow]);
      return { body: bodyM, glow: geoms.glow, _w: w, _d: d, _h: h };
    }
    L.houseA = house('timber', 4.8, 4.0, 3.0, WIN.wall, 1.7, 1);
    L.houseA2 = house('timber', 5.8, 4.4, 3.4, 0xb07a58, 1.9, 4);
    L.houseB = house('ginger', 4.4, 4.0, 3.2, WIN.ginger, 1.8, 2);
    L.houseC = house('tower', 3.6, 3.6, 5.2, 0x7e5a8a, 2.0, 3);
    L.farA = house('timber', 4.8, 4.0, 3.0, 0x9a6a56, 1.7, 6, true); L.farA2 = house('timber', 5.8, 4.4, 3.4, 0xb07a58, 1.9, 7, true);
    L.farB = house('ginger', 4.4, 4.0, 3.2, WIN.ginger, 1.8, 8, true); L.farC = house('tower', 3.6, 3.6, 5.2, 0x7e5a8a, 2.0, 9, true);

    /* ---- trees */
    function pine(tiers, rBase, deco, seed) {
      var tr = [], fo = [], sn = [], gl = [], rng = U.rand(seed);
      tr.push(CY(0.22, 0.34, 1.2, 6, 0x4f322c, [0, 0.55, 0]));
      for (i = 0; i < tiers; i++) {
        var f = i / Math.max(1, tiers - 1), r = rBase * (1 - f * 0.62), hh = 1.7 - f * 0.25, y = 0.9 + i * (hh * 0.62);
        var c = CO(r, hh, 9, i % 2 ? WIN.pine2 : WIN.pine, [0, y + hh / 2, 0], [0, i * 0.5, 0]); G.jitter(c, 0.06, 11 + i + seed); fo.push(c);
        sn.push(CO(r * 0.82, hh * 0.52, 9, WIN.snow, [0, y + hh * 0.66, 0], [0, i * 0.5, 0]));
        if (deco) for (j = 0; j < 3; j++) {
          var a = rng() * TAU, rr = r * (0.5 + rng() * 0.3), by = y + hh * (0.15 + rng() * 0.15);
          gl.push(hot(IC(0.17, 0, WINCOLS[(i + j) % 5], [Math.cos(a) * rr, by, Math.sin(a) * rr]), 2.6));
        }
        if (deco && tiers >= 5 && i < tiers - 1) sn.push(TO(r * 0.62, 0.05, 3, 10, 0xffc83d, [0, y + hh * 0.3, 0], [PI / 2, 0, 0]));
      }
      var top = 0.9 + (tiers - 1) * 1.05 + 1.7;
      if (deco) gl.push(hot(IC(0.34, 0, 0xffe27a, [0, top + 0.1, 0], [0.4, 0.2, 0.3], [1, 1.5, 1]), 3.4));
      var t1 = prep(tr, { ao: 0.5, crev: 0 }), f1 = prep(fo, { ao: 0.7, gh: 1.6, facets: 0.07, seed: seed, grad: [0x4a6a8a, 0xffffff, 0, top] }), s1 = prep(sn, { ao: 0.2, crev: 0, facets: 0.05, seed: seed });
      return { body: G.merge([t1, s1]), sway: f1, glow: gl.length ? G.merge(gl) : null, _top: top };
    }
    L.pineBig = pine(5, 1.9, true, 31);
    L.pineBig2 = pine(4, 1.7, true, 32);
    L.pineMid = pine(3, 1.5, false, 33);
    L.pineSmall = pine(2, 1.1, false, 34);
    L.pineTiny = pine(1, 1.0, false, 35);

    /* ---- snowman (decor) and the shared snowman builder (obstacle uses a bigger one) */
    L.snowmanParts = function (s, hatCol, scarfCol, bored) {
      var p = [], f = [];
      var sg1 = bored ? 12 : 8, sg2 = bored ? 9 : 6;
      p.push(SP(0.9 * s, sg1, sg2, WIN.snow, [0, 0.8 * s, 0]), SP(0.66 * s, sg1, sg2, WIN.snow, [0, 1.95 * s, 0]), SP(0.46 * s, sg1, sg2, WIN.snow, [0, 2.8 * s, 0]));
      p.push(CY(0.46 * s, 0.5 * s, 0.14 * s, 10, 0x241a3a, [0, 3.2 * s, 0]), CY(0.3 * s, 0.32 * s, 0.55 * s, 10, 0x241a3a, [0, 3.53 * s, 0]), CY(0.33 * s, 0.33 * s, 0.1 * s, 10, hatCol, [0, 3.33 * s, 0]));
      p.push(CO(0.07 * s, 0.55 * s, 6, 0xff7a1a, [0, 2.78 * s, 0.6 * s], [PI / 2, 0, 0]));
      p.push(TO(0.5 * s, 0.14 * s, bored ? 6 : 4, bored ? 14 : 9, scarfCol, [0, 2.36 * s, 0], [PI / 2, 0, 0.1]), B(0.2 * s, 0.7 * s, 0.1 * s, scarfCol, [0.18 * s, 1.95 * s, 0.62 * s], [0, 0, 0.12]));
      /* face: coal eyes with heavy lids (deadpan), flat coal mouth */
      [-0.17, 0.17].forEach(function (x) { f.push(bored ? SP(0.06 * s, 6, 4, 0x15101f, [x * s, 2.9 * s, 0.4 * s]) : B(0.1 * s, 0.1 * s, 0.06 * s, 0x15101f, [x * s, 2.9 * s, 0.44 * s])); if (bored) p.push(B(0.17 * s, 0.045 * s, 0.1 * s, WIN.snowS, [x * s, 2.95 * s, 0.43 * s])); });
      if (bored) for (i = 0; i < 5; i++) f.push(SP(0.034 * s, 4, 3, 0x15101f, [(i - 2) * 0.075 * s, 2.64 * s, 0.44 * s]));
      [0, 1, 2].forEach(function (q) { f.push(bored ? SP(0.065 * s, 5, 4, 0x15101f, [0, 2.1 * s - q * 0.33 * s, 0.64 * s - q * 0.05 * s]) : B(0.1 * s, 0.1 * s, 0.06 * s, 0x15101f, [0, 2.1 * s - q * 0.33 * s, 0.6 * s - q * 0.05 * s])); });
      [-1, 1].forEach(function (sd) { p.push(limb([sd * 0.55 * s, 2.05 * s, 0], [sd * 1.35 * s, 2.5 * s, 0.1 * s], 0.05 * s, 0.03 * s, 0x5b3a2a, 4)); if (bored) p.push(limb([sd * 1.1 * s, 2.35 * s, 0.05 * s], [sd * 1.3 * s, 2.95 * s, 0.1 * s], 0.025 * s, 0.015 * s, 0x5b3a2a, 3)); });
      return p.concat(f);
    };
    var smn = L.snowmanParts(0.62, 0xc2185b, 0xe0243c, false), sg = G.merge(smn); G.smooth(sg, 35); G.ao(sg, { strength: 0.75, groundHeight: 1.0 }); G.facets(sg, 0.03, 5);
    L.snowman = { body: sg };
    var sm2 = G.merge(L.snowmanParts(0.4, 0x1b6b4a, 0xffc83d, false)); G.smooth(sm2, 35); G.ao(sm2, { strength: 0.75, groundHeight: 0.7 }); L.snowmanS = { body: sm2 };

    /* ---- candy-cane lamp + halo */
    (function () {
      var b = [], gl = [], fx = [];
      for (i = 0; i < 6; i++) b.push(CY(0.08, 0.085, 0.6, 6, i % 2 ? 0xf8f2f2 : 0xe0243c, [0, 0.3 + i * 0.6, 0]));
      b.push(TO(0.46, 0.085, 4, 8, 0xe0243c, [-0.46, 3.62, 0], [0, 0, 0], 1));       // hook towards -x (mirrored by ry)
      b.push(CY(0.04, 0.04, 0.3, 5, 0x3b2430, [-0.92, 3.4, 0]), CO(0.2, 0.2, 6, 0x3b2430, [-0.92, 3.17, 0], [PI, 0, 0]));
      b.push(CO(0.3, 0.26, 6, 0xf6f0f0, [-0.92, 3.68, 0]));
      b.push(CY(0.36, 0.42, 0.14, 6, 0x3b2430, [0, 0.07, 0]));
      gl.push(hot(SP(0.2, 7, 5, 0xffc65a, [-0.92, 3.28, 0]), 3.0), hot(SP(0.33, 7, 5, 0xff9c3a, [-0.92, 3.28, 0], undefined, [1, 1, 1]), 1.2));
      fx.push(G.transform(haloGeom(1.3, 10, [0.9, 0.5, 0.14], [0, 0, 0]), [-0.92, 3.28, 0.05]));
      L.lamp = { body: prep(b, { ao: 0.5, crev: 0 }), glow: G.merge(gl), fx: G.merge(fx) };
    })();
    /* chunk-wide fairy light strings: lamps sit at z=-5,-15,-25,-35 (x = +-4.7), hang tips at (+-3.78, 3.28) */
    (function () {
      var gl = [], dk = [], zs = [-5, -15, -25, -35, -45], q;
      for (var side = -1; side <= 1; side += 2) {
        var tipx = side * 3.78;
        for (q = 0; q < 4; q++) {
          var a = [tipx, 3.28, zs[q]], b2 = [tipx, 3.28, zs[q + 1]];
          beads(gl, a, b2, 10, 0.85, 0.07, WINCOLS, 3.0, q + (side > 0 ? 2 : 0));
          sagWire(dk, a, b2, 0.85, 0x2a1830, 0.03, 4);
        }
      }
      L.lights = { glow: G.merge(gl), body: G.merge(dk) };
    })();

    /* ---- small stuff */
    L.holly = (function () {
      var p = [], gl = [];
      for (i = 0; i < 5; i++) p.push(CO(0.09, 0.4, 3, 0x1f7a4d, [Math.cos(i * 1.26) * 0.15, 0.04, Math.sin(i * 1.26) * 0.15], [PI / 2 - 0.1, i * 1.26 + 0.5, 0], [1, 1, 0.3]));
      for (i = 0; i < 3; i++) gl.push(hot(SP(0.05, 4, 3, 0xe0243c, [Math.cos(i * 2.1) * 0.06, 0.1, Math.sin(i * 2.1) * 0.06]), 1.6));
      return { body: prep(p, { ao: 0, facets: 0.05 }), glow: G.merge(gl) };
    })();
    L.bush = (function () {
      var p = [], gl = [], rng = U.rand(77);
      for (i = 0; i < 4; i++) p.push(SP(0.5 + rng() * 0.3, 7, 5, i % 2 ? 0x1f6a4a : 0x2a7a55, [(rng() - 0.5) * 1.1, 0.45, (rng() - 0.5) * 0.8], undefined, [1, 0.8, 1]));
      for (i = 0; i < 8; i++) { var a = rng() * TAU; gl.push(hot(SP(0.07, 4, 3, 0xe0243c, [Math.cos(a) * 0.6, 0.55 + rng() * 0.4, Math.sin(a) * 0.5 + 0.2]), 1.7)); }
      p.push(SP(0.55, 7, 4, WIN.snow, [0, 0.82, 0], undefined, [1.5, 0.4, 1.1]));
      return { body: prep(p, { ao: 0.7, gh: 0.7, facets: 0.06, smooth: 40 }), glow: G.merge(gl) };
    })();
    L.rock = (function () { var r = IC(0.8, 1, 0x7a86a8, [0, 0.35, 0], undefined, [1.3, 0.8, 1]); G.jitter(r, 0.12, 4); var c = SP(0.7, 7, 4, WIN.snow, [0, 0.65, 0], undefined, [1.2, 0.35, 0.95]); return { body: prep([r, c], { ao: 0.7, gh: 0.7, facets: 0.07 }) }; })();
    L.gifts = (function () {
      var p = [], cols = [0xe0243c, 0x1b8a5a, 0x3a6ee0, 0xc2185b];
      [[0, 0, 0, 0.8, 0.6, 0.8, 0], [0.7, 0, 0.3, 0.55, 0.45, 0.55, 1], [-0.3, 0.6, 0, 0.5, 0.4, 0.5, 2]].forEach(function (g) {
        var c = cols[g[6]]; p.push(B(g[3], g[4], g[5], c, [g[0], g[1] + g[4] / 2, g[2]]), B(g[3] + 0.02, g[4] + 0.02, 0.1, 0xffc83d, [g[0], g[1] + g[4] / 2, g[2]]), B(0.1, g[4] + 0.02, g[5] + 0.02, 0xffc83d, [g[0], g[1] + g[4] / 2, g[2]]), SP(0.1, 5, 4, 0xffc83d, [g[0], g[1] + g[4] + 0.06, g[2]]));
      });
      return { body: prep(p, { ao: 0.6, gh: 0.5 }) };
    })();
    L.fence = (function () {
      var p = [];
      for (i = 0; i < 6; i++) { p.push(B(0.16, 1.0 + (i % 2) * 0.1, 0.1, 0xa07050, [-1.5 + i * 0.6, 0.5, 0]), CO(0.11, 0.2, 4, 0xa07050, [-1.5 + i * 0.6, 1.1 + (i % 2) * 0.1, 0]), B(0.2, 0.1, 0.16, WIN.snow, [-1.5 + i * 0.6, 1.05 + (i % 2) * 0.1 + 0.2, 0])); }
      p.push(B(3.3, 0.1, 0.08, 0x8a5c40, [0, 0.35, 0.06]), B(3.3, 0.1, 0.08, 0x8a5c40, [0, 0.7, 0.06]), B(3.3, 0.08, 0.14, WIN.snow, [0, 0.77, 0.06]));
      return { body: prep(p, { ao: 0.6, gh: 0.6, crev: 0.3 }) };
    })();
    L.lollipop = (function () {
      var p = [], gl = [], cs = [0xff3a8c, 0x3ad0ff, 0xffd23a, 0xa24aff];
      for (i = 0; i < 3; i++) { var x = (i - 1) * 0.8, h = 1.3 + (i % 3) * 0.35, c = cs[i]; p.push(CY(0.04, 0.04, h, 4, 0xf3ece6, [x, h / 2, 0])); p.push(CY(0.38, 0.38, 0.1, 8, c, [x, h + 0.2, 0], [PI / 2, 0, 0])); p.push(TO(0.22, 0.05, 3, 8, 0xffffff, [x, h + 0.2, 0.07])); }
      return { body: prep(p, { ao: 0.4, gh: 0.6 }) };
    })();
    L.sled = (function () {
      var p = [];
      p.push(B(1.4, 0.18, 2.6, 0xc2185b, [0, 0.45, 0]), B(0.12, 0.5, 2.8, 0x3b2430, [-0.55, 0.22, 0], [0, 0, 0]), B(0.12, 0.5, 2.8, 0x3b2430, [0.55, 0.22, 0]), CO(0.08, 0.3, 4, 0x3b2430, [-0.55, 0.5, -1.4]));
      p.push(B(1.4, 0.5, 0.14, 0xe0243c, [0, 0.8, 0.9]), B(1.4, 0.5, 0.14, 0xe0243c, [0, 0.8, -1.0]), B(0.14, 0.5, 1.9, 0xe0243c, [-0.7, 0.8, 0]), B(0.14, 0.5, 1.9, 0xe0243c, [0.7, 0.8, 0]));
      p.push(B(1.1, 0.6, 1.5, 0x1b8a5a, [0, 0.95, 0]), B(1.12, 0.1, 1.52, 0xffc83d, [0, 1.0, 0]), B(0.14, 0.62, 1.52, 0xffc83d, [0, 0.95, 0]));
      return { body: prep(p, { ao: 0.6, gh: 0.5 }) };
    })();
    L.iceSpire = (function () { var p = []; for (i = 0; i < 5; i++) { var h = 0.8 + (i % 3) * 0.7, a = i * 1.4; p.push(CO(0.18 + (i % 2) * 0.08, h, 5, 0xbfe6ff, [Math.cos(a) * 0.3, h / 2, Math.sin(a) * 0.3], [0.08 * i - 0.1, i, 0.1 * (i % 2)])); } return { body: prep(p, { ao: 0.5, gh: 0.6, facets: 0.1 }), glow: hot(G.merge([IC(0.07, 0, 0xbfe6ff, [0, 1.1, 0])]), 2) }; })();

    /* ---- landmark: the giant village Christmas tree + gazebo square */
    (function () {
      var tr = [], fo = [], sn = [], gl = [], b = [], rng = U.rand(555), tiers = 8, rr0 = 6.4;
      tr.push(CY(0.9, 1.3, 3.0, 8, 0x4f322c, [0, 1.3, 0]));
      for (i = 0; i < tiers; i++) {
        var f = i / (tiers - 1), r = rr0 * (1 - f * 0.78), hh = 3.6 - f * 1.0, y = 2.2 + i * 1.9;
        var c = CO(r, hh, 9, i % 2 ? WIN.pine2 : WIN.pine, [0, y + hh / 2, 0], [0, i * 0.4, 0]); G.jitter(c, 0.12, 31 + i); fo.push(c);
        sn.push(CO(r * 0.8, hh * 0.46, 9, WIN.snow, [0, y + hh * 0.7, 0], [0, i * 0.4, 0]));
        sn.push(TO(r * 0.7, 0.1, 3, 14, 0xffc83d, [0, y + hh * 0.34, 0], [PI / 2, 0, 0]));
        for (j = 0; j < 5; j++) { var a = rng() * TAU, rr = r * (0.45 + rng() * 0.4), by = y + hh * (0.12 + rng() * 0.2); gl.push(hot(IC(0.32, 0, WINCOLS[(i + j) % 5], [Math.cos(a) * rr, by, Math.sin(a) * rr]), 2.8)); }
        /* light string ring */
        for (j = 0; j < 8; j++) { var a2 = j / 8 * TAU + i; gl.push(hot(CO(0.12, 0.26, 3, WINCOLS[(i + j) % 5], [Math.cos(a2) * r * 0.78, y + hh * 0.38, Math.sin(a2) * r * 0.78]), 3.2)); }
      }
      var top = 2.2 + (tiers - 1) * 1.9 + 2.6;
      gl.push(hot(IC(0.9, 0, 0xffe27a, [0, top + 0.5, 0], [0.4, 0.2, 0.3], [1, 1.5, 1]), 4.5));
      b.push(CY(2.2, 2.4, 0.5, 14, 0x6a4a5a, [0, 0.0, 0]), CY(1.6, 1.8, 0.2, 14, WIN.snow, [0, 0.3, 0]));
      for (i = 0; i < 7; i++) { var ag = i / 7 * TAU; b.push(B(0.9, 0.7, 0.9, [0xe0243c, 0x1b8a5a, 0x3a6ee0][i % 3], [Math.cos(ag) * 3.4, 0.3, Math.sin(ag) * 3.4], [0, ag, 0]), B(0.92, 0.1, 0.14, 0xffc83d, [Math.cos(ag) * 3.4, 0.3, Math.sin(ag) * 3.4], [0, ag, 0])); }
      var fg = [G.transform(haloGeom(7.5, 14, [0.5, 0.36, 0.1], [0, 0, 0]), [0, top + 0.5, 0.2]), G.transform(haloGeom(4, 12, [1.0, 0.7, 0.2], [0, 0, 0]), [0, top + 0.5, 0.25])];
      L.bigTree = { body: G.merge([prep(tr, { ao: 0.5, crev: 0 }), prep(sn, { ao: 0.2, crev: 0, facets: 0.05 }), prep(b, { ao: 0.5, gh: 0.5 })]), sway: prep(fo, { ao: 0.7, gh: 3, crev: 0.0, facets: 0.07, grad: [0x4a6a8a, 0xffffff, 0, top] }), glow: G.merge(gl), fx: G.merge(fg), _top: top };
    })();
    /* ---- landmark 2: frozen pond with skaters and a bench */
    L.pondProps = (function () {
      var p = [], gl = [], rng = U.rand(808);
      for (i = 0; i < 14; i++) { var a = i / 14 * TAU; p.push(CO(0.07, 1.0 + rng() * 0.6, 4, 0xa9d8e6, [Math.cos(a) * 8.3, 0.5, Math.sin(a) * 6.3])); }
      p.push(B(1.8, 0.14, 0.6, 0x6a3f3a, [0, 0.55, 7.2]), B(1.8, 0.5, 0.1, 0x6a3f3a, [0, 0.85, 7.5]), B(0.1, 0.55, 0.5, 0x3b2430, [-0.8, 0.28, 7.2]), B(0.1, 0.55, 0.5, 0x3b2430, [0.8, 0.28, 7.2]), B(2.0, 0.1, 0.7, WIN.snow, [0, 0.66, 7.2]));
      [[-2, -1, 0.5], [3, 1.5, 2.3]].forEach(function (s) {
        p.push(CA(0.17, 0.5, 0x2a1e44, [s[0], 0.5, s[1]], [0.1, s[2], 0.06]), SP(0.17, 7, 5, 0xe9d3c8, [s[0], 1.05, s[1]]), CY(0.17, 0.18, 0.14, 7, 0xc2185b, [s[0], 1.25, s[1]]), B(0.34, 0.1, 0.1, 0xc2185b, [s[0], 0.98, s[1] + 0.12]));
        p.push(B(0.12, 0.05, 0.3, 0x9fb2c8, [s[0] - 0.12, 0.03, s[1] + 0.06]), B(0.12, 0.05, 0.3, 0x9fb2c8, [s[0] + 0.12, 0.03, s[1] - 0.02]));
      });
      gl.push(hot(SP(0.14, 5, 4, 0xffc44a, [-0.7, 1.4, 7.5]), 2.8));
      return { body: prep(p, { ao: 0.5, gh: 0.6, crev: 0.2 }), glow: G.merge(gl) };
    })();
    L.pool = flatPool(2.6, [1, 0.55, 0.15], 0.5);
    return L;
  };

  /* ---- shared composition helpers */
  /* walk z from near to far on one side calling fn(z) which returns the z advance (>0) */
  function walk(rng, z0, z1, fn) { var z = z0; var guard = 0; while (z > z1 && guard++ < 60) { var adv = fn(z); z -= Math.max(0.5, adv); } }
  function flatPool(w, col, k) { var g = haloGeom(w, 10, [col[0] * k, col[1] * k, col[2] * k], [0, 0, 0]); return G.transform(g, [0, 0, 0], [-PI / 2, 0, 0]); }
  /* ice / water ribbon over the whole track */
  function trackWater(C, kind, y) {
    var g = waterGeom(-3.6, 3.6, 0, -CHUNK, y, 3, 10, C.idx * CHUNK, function (x, d) { return [0, 0.35 + 0.35 * vn(x * 0.3, d * 0.2, 4)]; });
    var m = new THREE.Mesh(g, waterMat(kind)); m.name = 'trackWater'; m.receiveShadow = true; C.extra(m);
    return m;
  }
  function addMist(C, amt, y) { var m = new THREE.Mesh(mistGeom(C.idx, y), mistMatAmt(amt)); m.renderOrder = 2; m.name = 'mist'; C.extra(m); }

  COMPOSE.winter = function (C, L) {
    var rng = C.rng, idx = C.idx, ev = C.ev, i, side;
    var tile = idx % 10, treeLandmark = (idx % 5 === 2) && (idx % 10 !== 7), pond = (idx % 10 === 7);
    /* ---- lamps + lights */
    [-5, -15, -25, -35].forEach(function (z) { C.put(L.lamp, -4.7, 0, z, PI); C.put(L.lamp, 4.7, 0, z, 0); });
    C.put(L.lights, 0, 0, 0, 0);
    /* ---- track decor */
    var gr = [];
    if (ev !== 'iceslide') {
      [-LW, 0, LW].forEach(function (lx) {
        gr.push(ribbon(lx - 0.34, 0.15, 0x8b9ed2, 0.04, 0, -CHUNK, 10), ribbon(lx + 0.34, 0.15, 0x8b9ed2, 0.04, 0, -CHUNK, 10));
        gr.push(ribbon(lx - 0.34 + 0.11, 0.05, 0xf6f9ff, 0.045, 0, -CHUNK, 10), ribbon(lx + 0.34 - 0.11, 0.05, 0xf6f9ff, 0.045, 0, -CHUNK, 10));
      });
      gr.forEach(function (g) { C.decal(g); });
    } else {
      trackWater(C, 'ice', 0.05);
      [-LW * 0.5, LW * 0.5].forEach(function (lx) { C.decal(ribbon(lx, 0.05, 0x7fb0ff, 0.0, 0, -CHUNK, 10)); });
    }
    for (i = 0; i < 5; i++) { var hx = (rng() - 0.5) * 6.2, hz = -2 - rng() * 36; C.put(L.holly, hx, 0.06, hz, rng() * TAU, 0.8 + rng() * 0.5); }
    /* ---- houses (two rows) */
    var skipSide = treeLandmark ? (idx % 2 ? 1 : -1) : (pond ? -1 : 0);
    for (side = -1; side <= 1; side += 2) {
      var houses = [L.houseA, L.houseA2, L.houseB, L.houseC, L.houseA, L.houseB];
      walk(rng, -1 - rng() * 3, -40, function (z) {
        var p = houses[Math.floor(rng() * houses.length)], s = 0.92 + rng() * 0.4, w = p._w * s;
        if (side === skipSide && z < -6 && z > -34) return w + 2;
        var xc = side * (9.2 + p._d * s / 2 + rng() * 1.6), y = C.h(xc, z - w / 2) - 0.25;
        C.put(p, xc, y, z - w / 2, (side < 0 ? PI / 2 : -PI / 2) + (rng() - 0.5) * 0.16, s, 0.92 + rng() * 0.16);
        C.put({ fx: L.pool }, xc - side * (p._d * s / 2 + 1.7), C.h(xc - side * 6, z - w / 2) + 0.1, z - w / 2, 0, 1.0 + rng() * 0.4);
        return w + 2.4 + rng() * 5;
      });
      /* far row: bigger houses behind + trees */
      walk(rng, -3 - rng() * 6, -40, function (z) {
        var p = [L.farC, L.farA2, L.farB, L.farA][Math.floor(rng() * 4)], s = 1.3 + rng() * 0.5, w = p._w * s;
        if ((side === skipSide && z < -4 && z > -36) || treeLandmark) return w + 2;
        var xc = side * (19 + rng() * 6);
        C.put(p, xc, C.h(xc, z - w / 2) - 0.3, z - w / 2, (side < 0 ? PI / 2 : -PI / 2) + (rng() - 0.5) * 0.3, s, 0.85);
        return w + 8 + rng() * 12;
      });
      /* near band: trees, snowmen, bushes, props */
      walk(rng, -1.5 - rng() * 3, -40, function (z) {
        var r = rng(), x = side * (5.6 + rng() * 2.6), y = C.h(x, z) - 0.05;
        if ((treeLandmark || pond) && r < 0.3) return 2.5;          // landmark chunks carry the big prop, so thin the near band (triangle budget)
        if (r < 0.2) C.put(rng() < 0.4 ? L.pineBig : L.pineBig2, x + side * 0.6, y, z, rng() * TAU, 0.9 + rng() * 0.45, 0.95 + rng() * 0.1);
        else if (r < 0.36) C.put(L.pineMid, x + side * 0.4, y, z, rng() * TAU, 0.9 + rng() * 0.4);
        else if (r < 0.52) { C.put(L.snowman, x, y, z, side < 0 ? 0.5 : -0.5, 0.9 + rng() * 0.3); if (rng() < 0.4) C.put(L.snowmanS, x + side * 0.9, C.h(x + side * 0.9, z + 0.6) - 0.05, z + 0.8, side < 0 ? 0.3 : -0.3); }
        else if (r < 0.7) C.put(L.bush, x, y, z, rng() * TAU, 0.9 + rng() * 0.5);
        else if (r < 0.77) C.put(L.gifts, x, y, z, rng() * TAU, 1.0 + rng() * 0.4);
        else if (r < 0.83) C.put(L.lollipop, x, y, z, rng() * 0.6 - 0.3, 1.1);
        else if (r < 0.89) C.put(L.sled, x, y, z, side * 0.5 + rng() * 0.4, 1.0);
        else if (r < 0.95) C.put(L.fence, x, y, z, PI / 2 + (rng() - 0.5) * 0.2, 1.0);
        else C.put(L.rock, x, y, z, rng() * TAU, 1 + rng() * 0.6);
        return 3.2 + rng() * 3.6;
      });
      /* forest backdrop */
      for (i = 0; i < 9; i++) {
        var fx = side * (14 + rng() * 34), fz = -rng() * 40, pp = rng() < 0.5 ? L.pineSmall : (rng() < 0.5 ? L.pineMid : L.pineTiny);
        if (side === skipSide && abs(fx) < 26 && fz < -4 && fz > -36) continue;
        C.put(pp, fx, C.h(fx, fz) - 0.1, fz, rng() * TAU, 1.0 + rng() * 1.1, 0.85 + rng() * 0.15);
      }
    }
    /* ---- landmarks */
    if (treeLandmark) { var ts = idx % 2 ? 1 : -1, tx = ts * 17; C.put(L.bigTree, tx, C.h(tx, -22) - 0.5, -22, 0, 1.0); }
    if (pond) {
      var cx = -14.5, cz = -20, iceG = waterDisc(cx, cz, 8.4, 7.2, -0.1, 20, idx * CHUNK, 0.05, idx);
      var im = new THREE.Mesh(iceG, waterMat('ice')); im.name = 'pond'; C.extra(im);
      C.put(L.pondProps, cx, -0.12, cz, 0, 1);
    }
    /* distant glow haze + mist */
    addMist(C, ev === 'iceslide' ? 0.55 : 0.4, 0.6);
  };

  /* ============================================================ SPRING: Bloom Bog */
  var SPR = { moss: 0x86d44c, moss2: 0x3f8f3a, mud: 0x5a4262, stone: 0x9a92b8, pink: 0xff5fb0, purple: 0xa56bff, yellow: 0xffd23a, cyan: 0x4ae0e8, white: 0xfff0fa, bark: 0x4a2f45, blossom: 0xffa6d5, blossom2: 0xff7fc0 };
  var SPRCOLS = [0xff5fb0, 0xa56bff, 0xffd23a, 0x4ae0e8, 0xff8a4a];

  GROUND.spring = function (C) {
    var lime = lcArr(0x8fdc50), moss = lcArr(0x3f8f3a), dark = lcArr(0x2d6a3a), far = lcArr(0xc78ad0), mud = lcArr(0x6b4a74), mud2 = lcArr(0x543a62), idx = C.idx, ev = C.ev, storm = ev === 'storm';
    C.hFn = function (x, d) {
      var u = abs(x) - 3.6, y = 0.22 * bump(u, 0.8, 0.8);
      y += (vn(x * 0.16, d * 0.12, 13) - 0.5) * 2.2 * sstep(1.2, 9, u) + (vn(x * 0.5, d * 0.4, 7) - 0.5) * 0.5 * sstep(0.8, 4, u);
      y += vn(x * 0.05 + 8, d * 0.04, 29) * 8 * sstep(16, 60, u);
      if (idx % 10 === 3 && x > 6.5 && x < 22) { var di = d - idx * CHUNK; if (di > 6 && di < 34) y -= 0.5 * bump(x, 14, 8) * bump(di, 20, 14); }   // bog hollow (right)
      return y;
    };
    return groundGrid(idx, C.hFn, function (x, d, y, o) {
      var u = abs(x) - 3.6, k = storm ? 0.7 : 1;
      if (u <= 0) {
        var n = vn(x * 0.8, d * 0.2, 9); mixArr(mud, mud2, clamp(n * 1.3 - 0.15, 0, 1), o);
      } else {
        var t = clamp(0.5 + (vn(x * 0.3, d * 0.3, 3) - 0.5) * 1.4 + y * 0.2 + (fbm2(x * 0.8, d * 0.8, 6) - 0.5) * 0.6, 0, 1);
        mixArr(moss, lime, t, o); if (u < 1.4) mixArr(o, dark, 0.4 * (1 - u / 1.4), o);
        mixArr(o, far, sstep(10, 50, u) * 0.55, o);
      }
      o[0] *= k; o[1] *= k; o[2] *= k * (storm ? 1.05 : 1);
    }, 2);
  };

  BUILD.spring = function () {
    var L = {}, i, j;
    function flowerHead(col, r, smile, glowK) {
      var pet = [], ctr = [], face = [];
      for (i = 0; i < 8; i++) { var a = i / 8 * TAU; pet.push(SP(0.5 * r, 5, 3, col, [Math.cos(a) * 0.62 * r, Math.sin(a) * 0.62 * r, 0], [0, 0, a], [1.0, 0.55, 0.35])); }
      for (i = 0; i < 8; i++) { var a2 = (i + 0.5) / 8 * TAU; pet.push(SP(0.4 * r, 5, 3, col, [Math.cos(a2) * 0.5 * r, Math.sin(a2) * 0.5 * r, 0.06], [0, 0, a2], [1.0, 0.5, 0.3])); }
      ctr.push(SP(0.5 * r, 8, 6, 0xffb21a, [0, 0, 0.1 * r], undefined, [1, 1, 0.6]));
      if (smile) {
        face.push(SP(0.075 * r, 5, 4, 0x2a1020, [-0.18 * r, 0.12 * r, 0.42 * r]), SP(0.075 * r, 5, 4, 0x2a1020, [0.18 * r, 0.12 * r, 0.42 * r]));
        for (i = 0; i < 5; i++) { var q = (i - 2) / 2; face.push(B(0.1 * r, 0.05 * r, 0.04, 0x2a1020, [q * 0.24 * r, -0.14 * r + q * q * 0.1 * r, 0.44 * r], [0, 0, q * -0.45])); }
        face.push(SP(0.07 * r, 5, 3, 0xff5f7a, [-0.3 * r, -0.02 * r, 0.4 * r], undefined, [1, 0.6, 0.4]), SP(0.07 * r, 5, 3, 0xff5f7a, [0.3 * r, -0.02 * r, 0.4 * r], undefined, [1, 0.6, 0.4]));
      }
      var p = G.merge(pet); G.ao(p, { strength: 0.5, ground: false, crevice: 0 }); G.gradient(p, 0xe8a0d0, 0xffffff);
      return { glowSway: hot(G.merge([p, G.merge(ctr)]), glowK || 1.0), sway: face.length ? G.merge(face) : null };
    }
    function flower(col, h, smile, seed) {
      var st = [], lv = [];
      st.push(limb([0, 0, 0], [0.12, h * 0.5, 0.06], 0.1, 0.08, 0x3f9a45, 5), limb([0.12, h * 0.5, 0.06], [0, h, 0], 0.08, 0.07, 0x3f9a45, 5));
      lv.push(SP(0.5, 5, 3, 0x57c05a, [0.5, h * 0.3, 0.1], [0, 0, -0.5], [1, 0.12, 0.45]), SP(0.45, 5, 3, 0x4aae52, [-0.46, h * 0.45, 0], [0, 0.4, 0.5], [1, 0.12, 0.4]));
      var hd = flowerHead(col, 0.55 + (h - 2) * 0.06, smile);
      var stg = G.merge(st.concat(lv)); G.ao(stg, { strength: 0.6, groundHeight: 1.0, crevice: 0 });
      var head = { glowSway: T3(hd.glowSway, [0, h, 0.0], [-0.15, 0, 0]), sway: hd.sway ? T3(hd.sway, [0, h, 0.0], [-0.15, 0, 0]) : null };
      var sw = head.sway ? G.merge([stg, head.sway]) : stg;
      return { sway: sw, glowSway: head.glowSway, _h: h };
    }
    L.flowers = SPRCOLS.map(function (c, k) { return flower(c, 2.0 + (k % 3) * 0.8, false, k); });
    L.smileys = [flower(0xffd23a, 3.2, true, 1), flower(0xff7fc0, 2.6, true, 2), flower(0xa56bff, 3.8, true, 3)];
    L.tulip = (function () {
      var p = [], g = [];
      for (i = 0; i < 3; i++) {
        var x = (i - 1) * 0.5, h = 1.0 + i * 0.25 % 0.6, st = limb([x, 0, 0], [x + 0.05, h, 0], 0.045, 0.04, 0x2c6a3a, 4);
        p.push(st, LA([[0.0, 0], [0.12, 0.05], [0.22, 0.22], [0.2, 0.38], [0.12, 0.42], [0.04, 0.3]], 6, 0x1c0f2a, [x + 0.05, h, 0]));
        g.push(hot(SP(0.05, 4, 3, 0xff4fa0, [x + 0.05, h + 0.16, 0]), 1.6));
      }
      return { sway: prep(p, { ao: 0.4, crev: 0, facets: 0.04 }), glowSway: G.merge(g) };
    })();
    function mushroom(capCol, h, r, glowCol, spots) {
      var b = [], gl = [], cap = [];
      b.push(limb([0, 0, 0], [0.05, h, 0], r * 0.3, r * 0.22, 0xf3e6e0, 6));
      cap.push(LA([[0.0, h + r * 0.5], [r * 0.45, h + r * 0.45], [r * 0.9, h + r * 0.2], [r, h], [r * 0.7, h - 0.05], [0.1, h - 0.08]], 8, capCol, [0.05, 0, 0]));
      if (spots) for (i = 0; i < 6; i++) { var a = i * 2.4, rr = r * (0.2 + 0.4 * ((i * 37) % 10) / 10); cap.push(SP(r * 0.13, 4, 3, 0xfff6f0, [0.05 + Math.cos(a) * rr, h + r * 0.45 - rr * 0.35, Math.sin(a) * rr], undefined, [1, 0.5, 1])); }
      gl.push(hot(CY(r * 0.85, r * 0.6, 0.06, 8, glowCol, [0.05, h - 0.06, 0]), 2.4));
      var capG = G.merge(cap); G.ao(capG, { strength: 0.4, ground: false, crevice: 0 });
      var base = prep(b, { ao: 0.6, gh: 0.5, crev: 0 });
      return { body: G.merge([base, capG]), glow: G.merge(gl) };
    }
    L.mushPink = mushroom(0xff4f8b, 0.9, 0.8, 0xffa0d0, true); L.mushPink2 = mushroom(0xe83a7a, 1.5, 1.1, 0xffa0d0, true);
    L.mushBlue = mushroom(0x2fb8b0, 1.2, 0.9, 0x6af0e0, true); L.mushBig = mushroom(0xd23a70, 3.2, 2.0, 0xff90c0, true);
    L.lampMush = (function () {      // tall glowing track-side lamp mushrooms
      var m = mushroom(0x38d6c4, 2.3, 0.9, 0xaaffee, false), fx = [G.transform(haloGeom(1.6, 10, [0.06, 0.32, 0.28], [0, 0, 0]), [0.05, 2.3, 0.2])];
      m.glow = hot(G.merge([m.glow, SP(0.5, 8, 5, 0x66ffe8, [0.05, 2.45, 0], undefined, [1.3, 0.5, 1.3])]), 1.0); m.fx = G.merge(fx); return m;
    })();
    L.blossom = (function () {
      var tr = [], cn = [], gl = [], rng = U.rand(91);
      tr.push(limb([0, 0, 0], [0.3, 1.8, 0.1], 0.38, 0.28, SPR.bark, 6), limb([0.3, 1.8, 0.1], [-0.4, 3.2, 0], 0.28, 0.18, SPR.bark, 6), limb([0.3, 1.8, 0.1], [1.2, 3.0, -0.2], 0.2, 0.12, SPR.bark, 5));
      for (i = 0; i < 6; i++) { var a = i * 1.05, rr = 1.2 + rng() * 0.8; cn.push(SP(1.3 + rng() * 0.6, 6, 4, i % 2 ? SPR.blossom : SPR.blossom2, [Math.cos(a) * rr * 0.9, 3.4 + rng() * 1.4, Math.sin(a) * rr * 0.7], undefined, [1, 0.8, 1])); }
      for (i = 0; i < 5; i++) { var a3 = rng() * TAU; gl.push(hot(SP(0.09, 4, 3, 0xffe9a0, [Math.cos(a3) * 1.8, 3.0 + rng() * 1.6, Math.sin(a3) * 1.5 + 0.6]), 2.6)); }
      var c = G.merge(cn); G.smooth(c, 50); G.gradient(c, 0xc86a9a, 0xffffff, 2.2, 5.6); G.ao(c, { strength: 0.6, ground: false, crevice: 0.3 }); G.facets(c, 0.07, 3);
      return { body: prep(tr, { ao: 0.6, gh: 1.2, crev: 0 }), sway: c, glowSway: G.merge(gl) };
    })();
    L.reeds = (function () {
      var p = [], rng = U.rand(55);
      for (i = 0; i < 9; i++) { var h = 0.9 + rng() * 1.0, a = rng() * TAU, o = rng() * 0.4; p.push(CO(0.05, h, 3, 0x4aa04a, [Math.cos(a) * o, h / 2, Math.sin(a) * o], [(rng() - 0.5) * 0.3, rng() * 3, (rng() - 0.5) * 0.3])); if (i % 3 === 0) p.push(CY(0.06, 0.06, 0.32, 4, 0x6a3a2a, [Math.cos(a) * o, h + 0.1, Math.sin(a) * o])); }
      var g = G.merge(p); G.gradient(g, 0x2a6a3a, 0xa8e070, 0, 1.8); return { grass: g };
    })();
    L.tuft = (function () {
      var p = [], rng = U.rand(66);
      for (i = 0; i < 5; i++) { var h = 0.35 + rng() * 0.5, a = rng() * TAU, o = rng() * 0.16; p.push(CO(0.05, h, 3, 0xffffff, [Math.cos(a) * o, h / 2, Math.sin(a) * o], [(rng() - 0.5) * 0.4, rng() * 3, (rng() - 0.5) * 0.4])); }
      var g = G.merge(p); G.gradient(g, 0x2a7a3a, 0xb8f070, 0, 0.8); return { grass: g };
    })();
    L.smallFlowers = (function () {
      var p = [], g = [], rng = U.rand(44);
      for (i = 0; i < 6; i++) { var x = (rng() - 0.5) * 1.4, z = (rng() - 0.5) * 1.0, h = 0.35 + rng() * 0.3; p.push(CO(0.02, h, 3, 0x3f9a45, [x, h / 2, z])); g.push(hot(SP(0.1, 5, 3, SPRCOLS[i % 5], [x, h + 0.04, z], undefined, [1, 0.6, 1]), 1.8)); }
      return { grass: G.merge(p), glowSway: G.merge(g) };
    })();
    L.stone = (function () { var s = CY(0.62, 0.7, 0.14, 6, SPR.stone, [0, 0.04, 0]); G.jitter(s, 0.05, 3); return prep([s, SP(0.3, 5, 3, 0x6ab04a, [0.1, 0.1, 0.1], undefined, [1.4, 0.3, 1])], { ao: 0.5, ground: false, crev: 0, facets: 0.08 }); })();
    L.mossRock = (function () { var r = IC(0.9, 1, 0x8a84a6, [0, 0.4, 0], undefined, [1.3, 0.8, 1]); G.jitter(r, 0.12, 2); return { body: prep([r, SP(0.8, 6, 3, 0x6ab04a, [0, 0.75, 0], undefined, [1.2, 0.35, 0.95])], { ao: 0.7, gh: 0.7, facets: 0.07 }) }; })();
    L.pad = (function () {
      var p = [], g = [];
      for (i = 0; i < 4; i++) p.push(CY(0.45, 0.45, 0.03, 7, 0x3fae5a, [Math.cos(i * 1.7) * 0.9, 0.0, Math.sin(i * 1.7) * 0.7]));
      g.push(hot(SP(0.14, 5, 3, 0xff79c0, [0.3, 0.12, 0.1], undefined, [1, 1.2, 1]), 2.2), hot(SP(0.1, 5, 3, 0xffe27a, [-0.7, 0.1, -0.3]), 2.2));
      return { body: G.merge(p), glow: G.merge(g) };
    })();
    /* cottage with a flower roof (landmark) */
    L.cottage = (function () {
      var b = [], fl = [], gl = [], dk = [], rng = U.rand(71);
      b.push(CY(2.6, 2.8, 2.6, 10, 0xe9d6c0, [0, 1.3, 0]), CY(2.9, 2.9, 0.4, 10, 0x6a5a6a, [0, 0.1, 0]));
      var roof = CO(3.7, 3.0, 10, 0x4f9a4a, [0, 4.0, 0]); G.jitter(roof, 0.12, 4); b.push(roof);
      for (i = 0; i < 36; i++) { var a = rng() * TAU, f = 0.12 + rng() * 0.8, r = 3.5 * (1 - f) * 0.98, y = 2.55 + f * 2.9; fl.push(SP(0.2 + rng() * 0.12, 4, 3, SPRCOLS[i % 5], [Math.cos(a) * r, y, Math.sin(a) * r], undefined, [1, 0.7, 1])); }
      b.push(limb([1.0, 4.4, 0.0], [1.0, 6.0, 0.0], 0.42, 0.38, 0x8a5a5a, 6));
      dk.push(CY(0.7, 0.7, 0.14, 10, 0x6a3a5a, [0, 1.0, 2.62], [PI / 2, 0, 0]), TO(0.74, 0.08, 4, 10, 0x3b2430, [0, 1.0, 2.66], [0, 0, 0]));
      gl.push(hot(SP(0.1, 5, 3, 0xffc44a, [0.8, 1.4, 2.7]), 2.6));
      [-1, 1].forEach(function (s) { gl.push(hot(CY(0.42, 0.42, 0.1, 8, 0xffc060, [s * 1.7, 1.7, 2.1], [PI / 2, 0, 0.0], undefined), 2.6)); dk.push(TO(0.46, 0.07, 4, 10, 0x3b2430, [s * 1.7, 1.7, 2.14])); });
      var bg = prep(b, { ao: 0.6, gh: 1.2 });
      return { body: G.merge([bg, G.merge(dk)]), sway: G.merge(fl), glow: G.merge(gl), _r: 3.7 };
    })();
    L.flowerHeadFn = flowerHead;
    L.pool = flatPool(2.2, [0.2, 0.9, 0.7], 0.5);
    return L;
  };

  COMPOSE.spring = function (C, L) {
    var rng = C.rng, idx = C.idx, ev = C.ev, i, side, storm = ev === 'storm';
    var cottageLm = (idx % 5 === 2) && (idx % 10 !== 3 || true) && (idx % 10 === 2 || idx % 10 === 7), bogLm = idx % 10 === 3;
    var skip = cottageLm ? (idx % 2 ? 1 : -1) : (bogLm ? 1 : 0);
    /* lamp mushrooms */
    [-5, -15, -25, -35].forEach(function (z, k) {
      C.put(L.lampMush, -4.9, C.h(-4.9, z) - 0.05, z, 0.3 * k, 1.0 + (k % 2) * 0.15); C.put(L.lampMush, 4.9, C.h(4.9, z - 5) - 0.05, z - 5, -0.3 * k, 1.1 - (k % 2) * 0.12);
    });
    /* stepping stones + moss on the track */
    for (i = 0; i < 16; i++) { var sx = (rng() - 0.5) * 6.6, sz = -1 - rng() * 38; C.put({ body: L.stone }, sx, 0.02, sz, rng() * TAU, 0.8 + rng() * 0.6, 0.85 + rng() * 0.3); }
    for (i = 0; i < 8; i++) C.put(L.tuft, (rng() - 0.5) * 6.4, 0.0, -1 - rng() * 38, rng() * TAU, 1.0 + rng());
    if (storm) {
      for (i = 0; i < 9; i++) {
        var px = (rng() - 0.5) * 5.6, pz = -3 - rng() * 34, rx = 0.8 + rng() * 1.1;
        C.extra(Object.assign(new THREE.Mesh(waterDisc(px, pz, rx, rx * 1.3, 0.045, 12, idx * CHUNK, 0.15, i + idx * 5), waterMat('puddle')), { name: 'puddle' }));
      }
    } else {
      for (i = 0; i < 2; i++) { var qx = (rng() < 0.5 ? -1 : 1) * (4.1 + rng() * 1.2), qz = -6 - rng() * 28; C.extra(Object.assign(new THREE.Mesh(waterDisc(qx, qz, 1.0, 1.5, C.h(qx, qz) + 0.05, 12, idx * CHUNK, 0.2, i + 3), waterMat('mud')), { name: 'mud' })); }
    }
    for (side = -1; side <= 1; side += 2) {
      /* near band: flowers, tulips, mushrooms, reeds */
      walk(rng, -1 - rng() * 2, -40, function (z) {
        var r = rng(), x = side * (5.4 + rng() * 3.2), y = C.h(x, z) - 0.05;
        if (r < 0.2) C.put(L.flowers[Math.floor(rng() * 5)], x, y, z, side < 0 ? 0.35 : -0.35, 0.9 + rng() * 0.5);
        else if (r < 0.28) C.put(L.smileys[Math.floor(rng() * 3)], x, y, z, side < 0 ? 0.5 : -0.5, 1.0 + rng() * 0.3);
        else if (r < 0.42) C.put(L.tulip, x, y, z, rng() * TAU, 1.0 + rng() * 0.5);
        else if (r < 0.58) C.put([L.mushPink, L.mushBlue, L.mushPink2][Math.floor(rng() * 3)], x, y, z, rng() * TAU, 0.9 + rng() * 0.6);
        else if (r < 0.7) C.put(L.reeds, x, y, z, rng() * TAU, 1.0 + rng() * 0.6);
        else if (r < 0.8) C.put(L.mossRock, x, y, z, rng() * TAU, 0.8 + rng() * 0.7);
        else if (r < 0.9) C.put(L.smallFlowers, x, y, z, rng() * TAU, 1.0 + rng() * 0.6);
        else C.put(L.pad, x, y + 0.03, z, rng() * TAU, 1.0);
        if (rng() < 0.5) C.put(L.tuft, x + (rng() - 0.5) * 2, y, z + (rng() - 0.5) * 2, rng() * TAU, 1 + rng());
        return 2.6 + rng() * 3.2;
      });
      /* mid band: blossom trees, tall flowers, big mushrooms */
      walk(rng, -2 - rng() * 4, -40, function (z) {
        var r = rng(), x = side * (9.5 + rng() * 7), y = C.h(x, z) - 0.1;
        if (side === skip && z < -5 && z > -35 && abs(x) > 12) return 5;
        if (r < 0.4) C.put(L.blossom, x, y, z, rng() * TAU, 1.0 + rng() * 0.6, 0.9 + rng() * 0.15);
        else if (r < 0.65) C.put(L.smileys[Math.floor(rng() * 3)], x, y, z, side < 0 ? 0.5 : -0.5, 1.4 + rng() * 0.8);
        else if (r < 0.85) C.put(L.flowers[Math.floor(rng() * 5)], x, y, z, side < 0 ? 0.4 : -0.4, 1.3 + rng() * 0.8);
        else C.put(L.mushBig, x, y, z, rng() * TAU, 1.0 + rng() * 0.8);
        return 4 + rng() * 5;
      });
      /* far: trees + bigger mushrooms + tufts */
      for (i = 0; i < 9; i++) {
        var fx = side * (18 + rng() * 34), fz = -rng() * 40;
        if (side === skip && abs(fx) < 28 && fz < -4 && fz > -36) continue;
        C.put(rng() < 0.65 ? L.blossom : L.mushBig, fx, C.h(fx, fz) - 0.1, fz, rng() * TAU, 1.2 + rng() * 1.2, 0.8 + rng() * 0.15);
      }
      for (i = 0; i < 9; i++) { var tx = side * (4.4 + rng() * 14), tz = -rng() * 40; C.put(L.tuft, tx, C.h(tx, tz), tz, rng() * TAU, 1.0 + rng() * 1.2); }
    }
    if (cottageLm) { var cs = idx % 2 ? 1 : -1, cx = cs * 17; C.put(L.cottage, cx, C.h(cx, -22) - 0.3, -22, cs < 0 ? PI / 2 : -PI / 2, 1.0); C.put({ fx: L.pool }, cx - cs * 6, C.h(cx - cs * 6, -22) + 0.1, -22, 0, 2.2); }
    if (bogLm) {
      var bx = 14, bz = -20;
      C.extra(Object.assign(new THREE.Mesh(waterDisc(bx, bz, 8.4, 7.2, -0.18, 20, idx * CHUNK, 0.06, idx), waterMat('bog')), { name: 'bog' }));
      for (i = 0; i < 9; i++) { var a = rng() * TAU, rr = rng() * 6; C.put(L.pad, bx + Math.cos(a) * rr, -0.15, bz + Math.sin(a) * rr * 0.8, rng() * TAU, 1.0 + rng() * 0.6); }
      for (i = 0; i < 6; i++) { var a2 = rng() * TAU; C.put(L.reeds, bx + Math.cos(a2) * 8.6, -0.1, bz + Math.sin(a2) * 7.4, rng() * TAU, 1.3); }
      C.put(L.mushBlue, bx - 3, -0.1, bz + 1, 0.5, 1.6); C.put(L.mushBlue, bx + 2, -0.1, bz - 3, 0.2, 1.3);
    }
    addMist(C, storm ? 0.5 : 0.62, 0.8);
  };

  /* ============================================================ SUMMER: Sunburn Beach */
  var SUM = { sand: 0xeec070, sand2: 0xd4964a, wet: 0xc99a58, trunk: 0x8a5a3a, frond: 0x2fae5a, frond2: 0x58cf5a, white: 0xfff6ea, red: 0xe83a4a, teal: 0x1fc4c0, yellow: 0xffd23a, orange: 0xff8a2a, pink: 0xff5fa0 };
  var SUMCOLS = [0xe83a4a, 0xffd23a, 0x1fc4c0, 0xff8a2a, 0xff5fa0, 0x3a8ae8];
  /* colour alternate facets by azimuth (striped umbrellas / awnings) */
  function stripeAz(g, colA, colB, n, cx, cz) {
    var P = g.attributes.position.array, C = g.attributes.color.array, A = lc(colA), Bc = lc(colB), F = P.length / 9;
    for (var f = 0; f < F; f++) {
      var o = f * 9, x = (P[o] + P[o + 3] + P[o + 6]) / 3 - (cx || 0), z = (P[o + 2] + P[o + 5] + P[o + 8]) / 3 - (cz || 0), k = (Math.floor((Math.atan2(z, x) + PI) / (TAU / n)) & 1) ? Bc : A;
      for (var v = 0; v < 3; v++) { C[o + v * 3] = k.r; C[o + v * 3 + 1] = k.g; C[o + v * 3 + 2] = k.b; }
    }
    return g;
  }
  /* shore line x as a function of distance (left side sea) */
  function shoreX(d) { return -17.5 + 1.6 * sin(d * 0.07) + 0.8 * sin(d * 0.19 + 1.0); }

  GROUND.summer = function (C) {
    var sand = lcArr(SUM.sand), sand2 = lcArr(SUM.sand2), wet = lcArr(SUM.wet), trk = lcArr(0xebbd6c), trk2 = lcArr(0xd9a35a), haze = lcArr(0xfff0b8), idx = C.idx, ev = C.ev;
    C.hFn = function (x, d) {
      var u = abs(x) - 3.6, y = 0.16 * bump(u, 0.8, 0.8);
      y += (vn(x * 0.14, d * 0.11, 15) - 0.5) * 1.8 * sstep(1.4, 9, u) + (vn(x * 0.45, d * 0.35, 7) - 0.5) * 0.4 * sstep(0.8, 4, u);
      if (x < 0) { var sx = shoreX(d); y -= 2.6 * sstep(sx + 5, sx - 1.5, x); y += 1.2 * sstep(sx - 4, sx - 18, x) * 0; }
      else y += vn(x * 0.05 + 2, d * 0.04, 31) * 6 * sstep(14, 60, u);
      return y;
    };
    return groundGrid(idx, C.hFn, function (x, d, y, o) {
      var u = abs(x) - 3.6;
      if (u <= 0) { mixArr(trk, trk2, clamp(vn(x * 0.9, d * 0.25, 9) * 1.3 - 0.2, 0, 1), o); if (ev === 'heatwave') { o[0] *= 1.04; o[1] *= 0.96; o[2] *= 0.86; } }
      else {
        var t = clamp(0.5 + (vn(x * 0.3, d * 0.3, 3) - 0.5) * 1.5 + y * 0.18 + (fbm2(x, d, 6) - 0.5) * 0.5, 0, 1);
        mixArr(sand2, sand, t, o);
        if (x < 0) { var wd = clamp((shoreX(d) + 3.0 - x) / -3.0, 0, 1); if (x < shoreX(d) + 2) mixArr(o, wet, clamp((shoreX(d) + 2 - x) / 3, 0, 1) * 0.9, o); }
        mixArr(o, haze, sstep(10, 60, u) * 0.3, o);
      }
    }, 3);
  };

  BUILD.summer = function () {
    var L = {}, i, j;
    function palm(h, lean, seed) {
      var tr = [], fr = [], gl = [], rng = U.rand(seed), segs = 6, prev = [0, 0, 0], cur;
      for (i = 1; i <= segs; i++) { var f = i / segs; cur = [lean * f * f * h * 0.4, h * f, 0.1 * Math.sin(f * 3)]; tr.push(limb(prev, cur, 0.34 - (i - 1) * 0.03, 0.34 - i * 0.03, i % 2 ? 0x8a5a3a : 0x9a6a46, 6)); prev = cur; }
      for (i = 0; i < 9; i++) {
        var a = i / 9 * TAU + rng() * 0.3, L0 = 2.0 + rng() * 0.8;
        var leaf = SP(1, 5, 3, i % 2 ? SUM.frond : SUM.frond2, [0, 0, 0], undefined, [0.34, 0.05, L0]);
        G.transform(leaf, [0, 0, L0 * 0.75], [0.0, 0, 0]);
        G.transform(leaf, [0, 0, 0], [0.6, 0, 0]);           // droop outward
        G.transform(leaf, [0, 0, 0], [0, a, 0]);
        G.transform(leaf, [cur[0], cur[1] + 0.1, cur[2]]);
        fr.push(leaf);
      }
      for (i = 0; i < 3; i++) tr.push(SP(0.2, 5, 4, 0x6a4a2a, [cur[0] + (i - 1) * 0.22, cur[1] - 0.2, 0.2 * (i % 2)]));
      var t = prep(tr, { ao: 0.5, gh: 1.2, crev: 0, facets: 0.06, seed: seed }), f2 = G.merge(fr); G.gradient(f2, 0x1f8a46, 0x9be86a, cur[1] - 0.6, cur[1] + 1.2); G.facets(f2, 0.08, seed);
      return { body: t, sway: f2 };
    }
    L.palm1 = palm(6.5, 0.9, 11); L.palm2 = palm(8.5, -0.8, 12); L.palm3 = palm(5, 0.5, 13);
    L.umbrella = (function () {
      var p = [], cap = CO(1.5, 0.9, 8, 0xffffff, [0, 2.3, 0]); stripeAz(cap, 0xe83a4a, 0xfff6ea, 8, 0, 0); cap.translate(0, 0, 0);
      p.push(CY(0.04, 0.05, 2.6, 5, 0xf3ece6, [0, 1.3, 0]), CY(0.05, 0.05, 0.18, 5, 0xf3ece6, [0, 2.78, 0]));
      p.push(B(1.2, 0.03, 2.2, 0xfff6ea, [0.9, 0.02, 0.5], [0, 0.3, 0]), B(1.2, 0.034, 0.5, 0x3a8ae8, [0.9, 0.025, 0.5], [0, 0.3, 0]));
      p.push(SP(0.2, 6, 4, 0xe83a4a, [-1.2, 0.2, 1.0]));
      return { body: G.merge([prep(p, { ao: 0.4, gh: 0.5, crev: 0 }), cap]) };
    })();
    L.umbrella2 = (function () {
      var cap = CO(1.4, 0.8, 8, 0xffffff, [0, 2.2, 0]); stripeAz(cap, 0xffd23a, 0x1fc4c0, 8, 0, 0);
      return { body: G.merge([prep([CY(0.04, 0.05, 2.4, 5, 0xf3ece6, [0, 1.2, 0]), B(1.1, 0.03, 2.0, 0xff8a2a, [-0.9, 0.02, 0.2], [0, -0.3, 0])], { ao: 0.4, gh: 0.5, crev: 0 }), cap]) };
    })();
    L.iceVan = (function () {
      var b = [], gl = [], fx = [];
      b.push(B(2.6, 1.4, 4.4, 0x7fe0d0, [0, 1.15, 0]), B(2.4, 0.9, 1.7, 0x7fe0d0, [0, 2.2, 1.2]), B(2.7, 0.14, 4.5, 0xfff6ea, [0, 0.5, 0]), B(2.7, 0.14, 4.5, 0xe83a4a, [0, 1.15, 0]));
      b.push(B(2.8, 0.16, 3.0, 0xfff6ea, [0, 1.95, -0.7]));
      for (i = 0; i < 6; i++) b.push(B(0.46, 0.5, 0.5, i % 2 ? 0xfff6ea : 0xe83a4a, [-1.15 + i * 0.46, 1.62, -2.4], [0.4, 0, 0]));
      [-1, 1].forEach(function (s) { [1.4, -1.3].forEach(function (z) { b.push(CY(0.5, 0.5, 0.3, 8, 0x241a3a, [s * 1.3, 0.5, z], [0, 0, PI / 2]), CY(0.22, 0.22, 0.34, 6, 0xd8d8e8, [s * 1.3, 0.5, z], [0, 0, PI / 2])); }); });
      b.push(CO(0.45, 1.1, 8, 0xe8b46a, [0, 3.0, -0.7], [PI, 0, 0]), SP(0.5, 8, 6, 0xff9ac8, [0, 3.7, -0.7]), SP(0.4, 7, 5, 0xfff0c0, [0, 4.2, -0.7]), SP(0.1, 4, 3, 0xe83a4a, [0, 4.55, -0.7]));
      b.push(B(1.6, 0.14, 0.05, 0xffffff, [0, 0.95, 2.22]), B(0.35, 0.3, 0.05, 0x241a3a, [-0.9, 2.2, 2.05]));
      gl.push(hot(B(1.8, 0.7, 0.1, 0xffe9a0, [-0.2, 1.5, -2.2]), 1.5), hot(SP(0.2, 5, 4, 0xfff0b0, [-0.9, 1.1, 2.2]), 3), hot(SP(0.2, 5, 4, 0xfff0b0, [0.9, 1.1, 2.2]), 3));
      return { body: prep(b, { ao: 0.6, gh: 1.0, crev: 0.4 }), glow: G.merge(gl) };
    })();
    L.lighthouse = (function () {
      var b = [], gl = [], hgt = 15;
      for (i = 0; i < 6; i++) b.push(CY(1.5 - (i + 1) * 0.12, 1.5 - i * 0.12, hgt / 6, 10, i % 2 ? 0xfff6ea : 0xe83a4a, [0, i * hgt / 6 + hgt / 12, 0]));
      b.push(CY(2.0, 1.8, 0.5, 10, 0x3b2430, [0, hgt + 0.2, 0]), CY(1.6, 1.6, 0.18, 10, 0x6a5a6a, [0, hgt + 0.55, 0]), CO(1.9, 1.5, 10, 0xe83a4a, [0, hgt + 2.1, 0]), SP(0.2, 5, 4, 0x3b2430, [0, hgt + 3.0, 0]));
      b.push(CY(2.8, 3.2, 1.0, 9, 0x8a7a8a, [0, 0.3, 0]));
      for (i = 0; i < 4; i++) b.push(B(0.2, 1.1, 0.2, 0x3b2430, [Math.cos(i * 1.57 + 0.78) * 1.2, hgt + 1.3, Math.sin(i * 1.57 + 0.78) * 1.2]));
      gl.push(hot(CY(1.1, 1.1, 1.1, 10, 0xfff0a8, [0, hgt + 1.3, 0]), 3.4));
      var g = prep(b, { ao: 0.6, gh: 2, crev: 0.3 });
      return { body: g, glow: G.merge(gl), _h: hgt };
    })();
    L.skeleChair = (function () {
      var p = [], gl = [];
      p.push(B(0.9, 0.06, 1.3, 0xfff6ea, [0, 0.55, 0], [0.35, 0, 0]), B(0.9, 0.06, 0.8, 0x3a8ae8, [0, 0.78, 0.55], [-0.5, 0, 0]));
      [-1, 1].forEach(function (s) { p.push(limb([s * 0.4, 0, 0.8], [s * 0.4, 0.6, 0.1], 0.04, 0.04, 0x8a5a3a, 4), limb([s * 0.4, 0, -0.5], [s * 0.4, 0.5, -0.3], 0.04, 0.04, 0x8a5a3a, 4)); });
      p.push(SP(0.22, 7, 5, 0xf1ece6, [0, 1.05, -0.15]), B(0.34, 0.1, 0.06, 0x120c1a, [0, 1.1, -0.34]), B(0.12, 0.1, 0.05, 0x120c1a, [-0.1, 1.1, -0.35]), B(0.12, 0.1, 0.05, 0x120c1a, [0.1, 1.1, -0.35]));
      p.push(CA(0.07, 0.5, 0xf1ece6, [0, 0.75, 0.3], [1.2, 0, 0]), limb([-0.14, 0.75, 0.55], [-0.14, 0.45, 0.95], 0.05, 0.04, 0xf1ece6, 4), limb([0.14, 0.75, 0.55], [0.14, 0.45, 0.95], 0.05, 0.04, 0xf1ece6, 4));
      for (i = 0; i < 3; i++) p.push(B(0.34 - i * 0.04, 0.04, 0.05, 0xf1ece6, [0, 0.88 - i * 0.07, 0.1 + i * 0.02]));
      p.push(CY(0.08, 0.06, 0.22, 6, 0xff7a3a, [0.6, 0.12, -0.2]), CY(0.01, 0.01, 0.35, 3, 0xffffff, [0.6, 0.38, -0.2], [0, 0, 0.3]));
      return { body: prep(p, { ao: 0.5, gh: 0.5, crev: 0.2 }) };
    })();
    L.surfRack = (function () {
      var p = [];
      for (i = 0; i < 4; i++) { var b = SP(1, 6, 4, SUMCOLS[i], [0, 0, 0], undefined, [0.34, 1.7, 0.08]); G.gradient(b, 0xffffff, 0xffffff); p.push(G.transform(b, [(i - 1.5) * 0.7, 1.55, 0], [0.0, 0.2 * i, 0.08 * (i - 1.5)])); p.push(B(0.05, 1.3, 0.02, 0xfff6ea, [(i - 1.5) * 0.7, 1.55, 0.09])); }
      p.push(B(3.2, 0.1, 0.1, 0x8a5a3a, [0, 0.7, -0.2]), B(0.12, 0.9, 0.12, 0x8a5a3a, [-1.7, 0.35, -0.2]), B(0.12, 0.9, 0.12, 0x8a5a3a, [1.7, 0.35, -0.2]));
      return { body: prep(p, { ao: 0.5, gh: 0.6, crev: 0.2 }) };
    })();
    L.boat = (function () {
      var b = [], sail = [];
      b.push(B(1.3, 0.5, 3.8, 0xe83a4a, [0, 0.3, 0]), CO(0.62, 1.2, 4, 0xe83a4a, [0, 0.3, -2.4], [-PI / 2, PI / 4, 0], [1, 1, 0.45]), B(1.35, 0.1, 3.9, 0xfff6ea, [0, 0.58, 0]), CY(0.05, 0.06, 4.4, 5, 0x6a4a3a, [0, 2.4, 0.2]));
      sail.push(G.transform(PL(2.0, 3.2, 0xfff6ea), [0.0, 2.6, -0.1], [0, PI / 2, 0]), G.transform(PL(2.0, 3.2, 0xfff6ea), [0.0, 2.6, -0.1], [0, -PI / 2, 0]));
      return { body: prep(b, { ao: 0.5, gh: 0.5, crev: 0 }), sway: G.merge(sail) };
    })();
    L.hut = (function () {
      var b = [];
      for (i = 0; i < 6; i++) b.push(B(0.5, 2.0, 2.0, i % 2 ? 0xfff6ea : SUMCOLS[(i / 2 | 0) % 6], [-1.25 + i * 0.5, 1.0, 0]));
      b.push(B(3.4, 0.2, 2.4, 0x3b2430, [0, 2.1, 0], [0, 0, 0.05]), B(0.8, 1.5, 0.12, 0x3a8ae8, [0, 0.8, 1.04]), SP(0.07, 4, 3, 0xffd23a, [0.25, 0.8, 1.12]));
      return { body: prep(b, { ao: 0.5, gh: 0.8, crev: 0.2 }) };
    })();
    L.buoy = (function () { var p = []; p.push(TO(0.5, 0.18, 6, 12, 0xff4a4a, [0, 0.7, 0], [PI / 2, 0, 0])); for (i = 0; i < 4; i++) p.push(B(0.22, 0.18, 0.2, 0xffffff, [Math.cos(i * 1.57) * 0.5, 0.7, Math.sin(i * 1.57) * 0.5 * 0 + 0], [0, 0, 0])); p.push(CY(0.05, 0.05, 1.4, 5, 0xf3ece6, [0.7, 0.7, 0])); return { body: prep(p, { ao: 0.3, gh: 0.4, crev: 0 }) }; })();
    L.shrub = (function () {
      var p = [], rng = U.rand(21);
      for (i = 0; i < 9; i++) { var h = 0.6 + rng() * 0.9, a = rng() * TAU, o = rng() * 0.3; p.push(CO(0.06, h, 3, 0xffffff, [Math.cos(a) * o, h / 2, Math.sin(a) * o], [(rng() - 0.5) * 0.7, rng() * 3, (rng() - 0.5) * 0.7])); }
      var g = G.merge(p); G.gradient(g, 0x6a8a3a, 0xf0e070, 0, 1.4); return { grass: g };
    })();
    L.shell = prep([SP(0.2, 6, 4, 0xffb0b0, [0, 0.05, 0], undefined, [1, 0.5, 0.8]), CO(0.2, 0.2, 5, 0xffe0e0, [0.2, 0.05, 0.1], [PI / 2, 0, 0.6], [1, 1, 0.5])], { ao: 0, facets: 0.06 });
    L.rock = (function () { var r = IC(0.8, 1, 0xa88a6a, [0, 0.35, 0], undefined, [1.3, 0.8, 1]); G.jitter(r, 0.12, 4); return { body: prep([r], { ao: 0.7, gh: 0.7, facets: 0.07 }) }; })();
    L.sandcastle = (function () {
      var b = [], fl = [];
      b.push(CY(1.6, 1.8, 0.8, 8, 0xf0c070, [0, 0.4, 0]), CY(0.5, 0.55, 1.5, 7, 0xf0c070, [-0.9, 1.1, 0.5]), CY(0.5, 0.55, 1.3, 7, 0xf0c070, [0.9, 1.0, -0.5]), CY(0.7, 0.7, 1.4, 8, 0xf0c070, [0, 1.1, 0]));
      for (i = 0; i < 6; i++) b.push(B(0.2, 0.22, 0.2, 0xe8b460, [Math.cos(i * 1.05) * 0.7, 1.9, Math.sin(i * 1.05) * 0.7]));
      b.push(CO(0.55, 0.7, 7, 0xe83a4a, [-0.9, 2.2, 0.5]), CY(0.025, 0.025, 0.7, 4, 0x6a4a3a, [0.9, 2.1, -0.5]));
      fl.push(B(0.34, 0.24, 0.02, 0x241a3a, [1.08, 2.32, -0.5]));
      return { body: prep(b, { ao: 0.6, gh: 0.7, facets: 0.07 }), sway: G.merge(fl) };
    })();
    /* bunting on posts: posts at x=+-4.7 every 10 m, flags strung down each side + across */
    L.bunting = (function () {
      var post = [], flags = [], k;
      var zs = [-5, -15, -25, -35, -45];
      for (var side = -1; side <= 1; side += 2) {
        for (k = 0; k < 4; k++) post.push(limb([side * 4.7, -0.3, zs[k]], [side * 4.6, 3.6, zs[k]], 0.13, 0.1, 0x8a6a4a, 5), SP(0.18, 5, 3, SUMCOLS[(k + (side > 0 ? 2 : 0)) % 6], [side * 4.6, 3.75, zs[k]]));
        for (k = 0; k < 4; k++) {
          var a = [side * 4.6, 3.6, zs[k]], b = [side * 4.6, 3.6, zs[k + 1]];
          post.push(bar(a.map(function (v, ii) { return ii === 1 ? v - 0.02 : v; }), b, 0.025, 0x4a3a2a));
          for (i = 1; i < 9; i++) { var t = i / 9, y = 3.6 - sin(t * PI) * 0.7; flags.push(CO(0.2, 0.42, 3, SUMCOLS[(i + k) % 6], [side * 4.6, y - 0.2, zs[0 + k] + (zs[k + 1] - zs[k]) * t], [PI, 0, 0], [1, 1, 0.25])); }
        }
      }
      return { body: prep(post, { ao: 0.3, crev: 0, facets: 0.04 }), sway: G.merge(flags) };
    })();
    L.pool = flatPool(2.0, [1.0, 0.8, 0.3], 0.35);
    return L;
  };

  COMPOSE.summer = function (C, L) {
    var rng = C.rng, idx = C.idx, ev = C.ev, i, side, heat = ev === 'heatwave';
    var lhLm = (idx % 5 === 2) && (idx % 10 === 2), vanLm = (idx % 5 === 2) && (idx % 10 === 7);
    /* sea (left): vertex colours carry shore foam (r) and depth (g) */
    var sea = waterGeom(-100, -12, 0, -CHUNK, -1.75, 30, 10, idx * CHUNK, function (x, d) { var sx = shoreX(d), s = clamp(1 - (sx - x) / 3.8, 0, 1); return [x > sx ? 1 : s * s, clamp((sx - x) / 26, 0, 1)]; });
    var sm = new THREE.Mesh(sea, waterMat('sea')); sm.name = 'sea'; C.extra(sm);
    C.put(L.bunting, 0, 0, 0, 0);
    /* track decor: ripples, footprints, cracks */
    for (i = 0; i < 5; i++) C.decal(ribbon(-3.3 + i * 1.65 + (rng() - 0.5) * 0.4, 0.07, 0xe0aa5a, 0.04, -rng() * 10, -30 - rng() * 10, 8));
    for (i = 0; i < 14; i++) {
      var fx = (rng() - 0.5) * 5.6, fz = -1.5 - rng() * 37, fr = (rng() - 0.5) * 0.3;
      C.decal(decal(0.17, 0.3, 0xc99250, fx - 0.16, 0.05, fz, fr)); C.decal(decal(0.17, 0.3, 0xc99250, fx + 0.16, 0.05, fz - 0.7, fr));
    }
    if (heat) {
      for (i = 0; i < 14; i++) { var cx = (rng() - 0.5) * 6.4, cz = -1 - rng() * 38, ca = rng() * TAU; for (var s = 0; s < 3; s++) { C.decal(decal(0.1, 0.9 + rng() * 0.8, 0x6a3a1e, cx, 0.055, cz, ca + (rng() - 0.5) * 0.9)); cx += Math.sin(ca) * 0.9; cz += Math.cos(ca) * 0.9; } }
    }
    for (side = -1; side <= 1; side += 2) {
      /* near band: umbrellas, chairs, shrubs, rocks, shells */
      walk(rng, -1 - rng() * 2, -40, function (z) {
        var r = rng(), x = side * (5.6 + rng() * 3.2), y = C.h(x, z) - 0.05;
        if (side < 0 && x < shoreX(C.idx * CHUNK - z) + 3) return 2;
        if (r < 0.24) C.put(rng() < 0.5 ? L.umbrella : L.umbrella2, x, y, z, rng() * TAU, 0.9 + rng() * 0.3, 0.95);
        else if (r < 0.32) C.put(L.skeleChair, x, y, z, side < 0 ? 0.6 : -0.6 + PI, 1.2);
        else if (r < 0.46) C.put(L.shrub, x, y, z, rng() * TAU, 1.0 + rng() * 0.6);
        else if (r < 0.54) C.put(L.sandcastle, x, y, z, rng() * 0.6, 0.55 + rng() * 0.25);
        else if (r < 0.62) C.put(L.surfRack, x, y, z, PI / 2 + (rng() - 0.5) * 0.3, 1.0);
        else if (r < 0.72) C.put(L.rock, x, y, z, rng() * TAU, 0.7 + rng() * 0.6);
        else if (r < 0.8) C.put(L.buoy, x, y, z, rng() * TAU, 1.0);
        else if (r < 0.9) C.put({ body: L.shell }, x, y + 0.02, z, rng() * TAU, 1.2 + rng());
        else C.put(L.palm3, x + side * 0.5, y, z, rng() * TAU, 0.9 + rng() * 0.3);
        if (rng() < 0.5) C.put(L.shrub, x + (rng() - 0.5) * 2, C.h(x, z), z + (rng() - 0.5) * 2, rng() * TAU, 0.8 + rng());
        return 3 + rng() * 3.5;
      });
      /* mid band: palms, huts, ice-cream van */
      walk(rng, -2 - rng() * 4, -40, function (z) {
        var r = rng(), x = side * (9 + rng() * 6), y;
        if (side < 0 && x < shoreX(C.idx * CHUNK - z) + 4) { x = shoreX(C.idx * CHUNK - z) + 4 + rng() * 2; }
        y = C.h(x, z) - 0.1;
        if (r < 0.6) C.put([L.palm1, L.palm2, L.palm3][Math.floor(rng() * 3)], x, y, z, rng() * TAU, 0.9 + rng() * 0.4, 0.95);
        else if (r < 0.78) C.put(L.hut, x, y, z, side < 0 ? PI / 2 : -PI / 2, 1.0 + rng() * 0.2);
        else C.put(L.umbrella2, x, y, z, rng() * TAU, 1.2);
        return 5 + rng() * 5;
      });
      for (i = 0; i < 8; i++) {
        var px = side * (16 + rng() * 36), pz = -rng() * 40;
        if (side < 0 && px > -22) continue;
        C.put(rng() < 0.7 ? [L.palm1, L.palm2][Math.floor(rng() * 2)] : L.palm3, px, C.h(px, pz) - 0.1, pz, rng() * TAU, 1.0 + rng() * 0.6, 0.9);
      }
      for (i = 0; i < 8; i++) { var tx = side * (4.4 + rng() * 14), tz = -rng() * 40; if (side > 0 || tx > -shoreX(C.idx * CHUNK - tz) * -1 + 4) C.put(L.shrub, tx, C.h(tx, tz), tz, rng() * TAU, 1.0 + rng()); }
    }
    /* boats on the sea */
    for (i = 0; i < 2; i++) { var bz = -6 - rng() * 28, bx = shoreX(idx * CHUNK - bz) - 8 - rng() * 22; C.put(L.boat, bx, -1.72, bz, rng() * TAU, 1.0 + rng() * 0.5); }
    if (vanLm) { var vz = -20; C.put(L.iceVan, 8.0, C.h(8.0, vz) - 0.05, vz, -PI / 2 + 0.1, 1.0); C.put(L.umbrella, 11.2, C.h(11.2, vz), vz + 3, 0.4, 1.0); C.put(L.umbrella2, 11.2, C.h(11.2, vz), vz - 3, 1.0, 1.0); C.put({ fx: L.pool }, 6.0, C.h(6, vz) + 0.1, vz, 0, 1.6); }
    if (lhLm) {
      var lx = -13.5, lz = -22; C.put(L.lighthouse, lx, C.h(lx, lz) - 0.2, lz, 0, 1.0);
      var beamG = G.merge([shaftGeom(0.2, 4, 18, [1.2, 1.1, 0.5], [0, 0, 0], true)]); G.transform(beamG, [0, 0, 0], [PI / 2, 0, 0]);
      var bm = new THREE.Mesh(beamG, fxMat(1, 0)); bm.position.set(lx, C.h(lx, lz) + 16.4, lz); bm.renderOrder = 3; bm.name = 'beam'; C.extra(bm);
      C.updaters.push(function (dt, t) { bm.rotation.y = t * 0.8; });
    }
    if (heat) {   // shimmering sun-glare patches on the verge
      for (i = 0; i < 6; i++) { var gx = (rng() < 0.5 ? -1 : 1) * (6 + rng() * 6), gz = -4 - rng() * 32; C.put({ fx: L.pool }, gx, C.h(gx, gz) + 0.1, gz, 0, 2.0 + rng()); }
    }
  };

  /* ============================================================ AUTUMN: Pumpkin Hollow */
  var AUT = { dark: 0x2a1a30, bark: 0x3a2535, pump: 0xff7a1a, pump2: 0xe85a10, leaf1: 0xff7a1a, leaf2: 0xc83a2a, leaf3: 0xffb81a, iron: 0x1c1424, stone: 0x8f8a9c, moss: 0x5a7a4a, hay: 0xe8b84a, wood: 0x5a3a30 };
  var AUTLEAF = [0xff7a1a, 0xc83a2a, 0xffb81a, 0xd8601a];

  GROUND.autumn = function (C) {
    var dk = lcArr(0x4a2a34), ochre = lcArr(0x8a5236), far = lcArr(0xa04a5a), trk = lcArr(0x5c3a3a), trk2 = lcArr(0x452a34), dead = lcArr(0xc27a30), idx = C.idx;
    C.hFn = function (x, d) {
      var u = abs(x) - 3.6, y = 0.25 * bump(u, 0.9, 0.9);
      y += (vn(x * 0.14, d * 0.11, 17) - 0.5) * 2.2 * sstep(1.4, 9, u) + (vn(x * 0.45, d * 0.35, 9) - 0.5) * 0.55 * sstep(0.8, 4, u);
      y += vn(x * 0.05 + 4, d * 0.04, 33) * 8 * sstep(16, 60, u);
      return y;
    };
    return groundGrid(idx, C.hFn, function (x, d, y, o) {
      var u = abs(x) - 3.6;
      if (u <= 0) mixArr(trk, trk2, clamp(vn(x * 0.9, d * 0.22, 5) * 1.4 - 0.25, 0, 1), o);
      else {
        var t = clamp(0.5 + (vn(x * 0.3, d * 0.3, 3) - 0.5) * 1.4 + y * 0.18 + (fbm2(x * 0.9, d * 0.9, 6) - 0.5) * 0.6, 0, 1);
        mixArr(dk, ochre, t, o); mixArr(o, dead, clamp((vn(x * 0.7 + 5, d * 0.6, 8) - 0.55) * 3, 0, 1) * 0.6, o); mixArr(o, far, sstep(10, 50, u) * 0.5, o);
      }
    }, 4);
  };

  BUILD.autumn = function () {
    var L = {}, i, j;
    function bat(x, y, z, s, rot) { var p = [SP(0.09 * s, 4, 3, 0x120a18, [x, y, z], undefined, [1, 1.2, 1]), CO(0.12 * s, 0.26 * s, 3, 0x120a18, [x - 0.15 * s, y + 0.02, z], [0, 0, 1.2], [1, 1, 0.3]), CO(0.12 * s, 0.26 * s, 3, 0x120a18, [x + 0.15 * s, y + 0.02, z], [0, 0, -1.2], [1, 1, 0.3])]; return p; }
    function deadTree(h, seed, bats) {
      var tr = [], rng = U.rand(seed), gl = [];
      function branch(p0, dir, len, r, depth) {
        var p1 = [p0[0] + dir[0] * len, p0[1] + dir[1] * len, p0[2] + dir[2] * len];
        tr.push(limb(p0, p1, r, r * 0.68, AUT.bark, 5));
        if (depth <= 0) return;
        var n = depth > 2 ? 2 : 2 + (rng() < 0.4 ? 1 : 0);
        for (var k = 0; k < n; k++) {
          var a = rng() * TAU, sp = 0.5 + rng() * 0.5, nd = [dir[0] * 0.6 + Math.cos(a) * sp, dir[1] * 0.7 + 0.35, dir[2] * 0.6 + Math.sin(a) * sp * 0.6], l = Math.sqrt(nd[0] * nd[0] + nd[1] * nd[1] + nd[2] * nd[2]);
          branch(p1, [nd[0] / l, nd[1] / l, nd[2] / l], len * (0.72 + rng() * 0.1), r * 0.68, depth - 1);
        }
      }
      branch([0, -0.3, 0], [0.05, 1, 0.02], h * 0.32, 0.4, 3);
      var g = G.merge(tr); G.ao(g, { strength: 0.6, groundHeight: 1.4, crevice: 0, tint: [0.6, 0.45, 0.7] }); G.facets(g, 0.06, seed);
      var bt = []; if (bats) for (i = 0; i < 3; i++) { var bb = bat((rng() - 0.5) * 2, h * (0.55 + rng() * 0.35), (rng() - 0.5) * 1.5, 1.6, 0); bt = bt.concat(bb); }
      return { sway: bt.length ? G.merge([g, G.merge(bt)]) : g };
    }
    L.tree1 = deadTree(7, 5, true); L.tree2 = deadTree(9, 6, false); L.tree3 = deadTree(5.5, 7, true); L.tree4 = deadTree(11, 8, true);
    function pumpkinFace(s, y0) {
      var f = [];
      [-1, 1].forEach(function (sd) { f.push(CO(0.14 * s, 0.22 * s, 3, 0xffd04a, [sd * 0.22 * s, y0 + 0.12 * s, 0.5 * s], [0, 0, sd * 0.2 + 0.0], [1, 1, 0.3])); });
      f.push(CO(0.07 * s, 0.12 * s, 3, 0xffd04a, [0, y0 - 0.02 * s, 0.55 * s], [0, 0, PI], [1, 1, 0.3]));
      for (i = 0; i < 5; i++) f.push(B(0.11 * s, 0.1 * s, 0.08 * s, 0xffd04a, [(i - 2) * 0.12 * s, y0 - 0.2 * s - ((i % 2) * 0.07 * s), 0.52 * s - Math.abs(i - 2) * 0.03 * s]));
      return f;
    }
    function pumpkin(s, faceOn) {
      var b = [], gl = [], body = [];
      for (i = -2; i <= 2; i++) { var a = i * 0.7; body.push(SP(0.62 * s, 7, 5, i % 2 ? AUT.pump : AUT.pump2, [Math.sin(a) * 0.28 * s, 0.5 * s, Math.cos(a) * 0.16 * s - 0.1 * s], undefined, [0.72, 0.78, 0.7])); }
      body.push(SP(0.6 * s, 8, 5, AUT.pump, [0, 0.5 * s, 0], undefined, [1, 0.8, 0.9]));
      b.push(CY(0.07 * s, 0.1 * s, 0.26 * s, 5, 0x4a6a2a, [0, 0.98 * s, 0], [0.1, 0, 0.15]), CO(0.2 * s, 0.14 * s, 4, 0x4a8a2a, [0.14 * s, 0.9 * s, 0], [0, 0, -1.3], [1, 1, 0.3]));
      if (faceOn) gl = pumpkinFace(s, 0.55 * s);
      var bg = G.merge(body.concat(b)); G.smooth(bg, 60); G.ao(bg, { strength: 0.5, groundHeight: 0.4, crevice: 0 });
      return { body: bg, glow: gl.length ? hot(G.merge(gl), 3.0) : null };
    }
    L.pump1 = pumpkin(1.0, true); L.pump2 = pumpkin(0.7, true); L.pump3 = pumpkin(1.3, true); L.pumpPlain = pumpkin(0.8, false);
    L.pumpPatch = (function () { var a = pumpkin(1.0, true), b = pumpkin(0.65, false), c = pumpkin(0.5, true); return { body: G.merge([T3(G.merge([a.body]), [0, 0, 0]), T3(b.body.clone(), [0.9, 0, 0.5]), T3(c.body.clone(), [-0.7, 0, 0.6])]), glow: G.merge([a.glow, T3(c.glow.clone(), [-0.7, 0, 0.6])]) }; })();
    L.jackPost = (function () {
      var b = [], gl = [], fx = [];
      b.push(limb([0, -0.2, 0], [0, 3.0, 0], 0.12, 0.09, 0x4a3030, 5), CY(0.34, 0.3, 0.1, 6, AUT.iron, [0, 3.0, 0]));
      var pm = pumpkin(0.62, true), bp = T3(pm.body.clone(), [0, 3.04, 0]), fg = T3(pm.glow.clone(), [0, 3.04, 0]);
      gl.push(hot(SP(0.22, 5, 4, 0xffa030, [0, 3.4, 0]), 1.8), fg);
      fx.push(G.transform(haloGeom(1.6, 10, [0.8, 0.38, 0.08], [0, 0, 0]), [0, 3.4, 0.5]));
      return { body: G.merge([prep(b, { ao: 0.4, gh: 0.5, crev: 0 }), bp]), glow: G.merge(gl), fx: G.merge(fx) };
    })();
    L.hay = (function () {
      var p = [];
      p.push(CY(0.7, 0.7, 1.3, 9, AUT.hay, [0, 0.7, 0], [0, 0, PI / 2]), TO(0.7, 0.04, 3, 9, 0x8a5a2a, [-0.3, 0.7, 0], [0, PI / 2, 0]), TO(0.7, 0.04, 3, 9, 0x8a5a2a, [0.3, 0.7, 0], [0, PI / 2, 0]));
      for (i = 0; i < 6; i++) p.push(CO(0.04, 0.4, 3, 0xf2cc60, [(i - 2.5) * 0.25, 1.35, (i % 3 - 1) * 0.1], [0.4, i, 0.4]));
      var g = G.merge(p); G.facets(g, 0.1, 3); G.ao(g, { strength: 0.5, groundHeight: 0.5, crevice: 0 }); return { body: g };
    })();
    L.scarecrow = (function () {
      var b = [];
      b.push(limb([0, 0, 0], [0, 2.4, 0], 0.07, 0.07, 0x6a4a30, 5), limb([-1.0, 1.9, 0], [1.0, 1.9, 0], 0.06, 0.06, 0x6a4a30, 5));
      b.push(CY(0.38, 0.5, 1.1, 7, 0x8a5a8a, [0, 1.45, 0]), B(0.4, 0.4, 0.05, 0xff7a1a, [0.15, 1.4, 0.45]), SP(0.36, 7, 5, 0xe0c890, [0, 2.45, 0]), CY(0.5, 0.5, 0.05, 8, 0x2a1a30, [0, 2.7, 0]), CY(0.28, 0.3, 0.5, 8, 0x2a1a30, [0, 2.95, 0]), CY(0.3, 0.3, 0.08, 8, 0xff7a1a, [0, 2.76, 0]));
      b.push(B(0.08, 0.08, 0.04, 0x1a1020, [-0.13, 2.5, 0.34]), B(0.08, 0.08, 0.04, 0x1a1020, [0.13, 2.5, 0.34]));
      for (i = 0; i < 5; i++) b.push(B(0.05, 0.1, 0.04, 0x1a1020, [(i - 2) * 0.07, 2.32 + (i % 2) * 0.04, 0.35]));
      for (i = 0; i < 6; i++) b.push(CO(0.04, 0.35, 3, 0xf2cc60, [(i < 3 ? -1.05 : 1.05) + (i % 3) * 0.04, 1.75, 0.0], [0, 0, i < 3 ? 1.9 : -1.9]));
      return { body: prep(b, { ao: 0.5, gh: 0.8, crev: 0.2, facets: 0.06 }) };
    })();
    function tomb(kind, seed) {
      var b = [];
      if (kind === 0) { b.push(B(1.1, 1.3, 0.34, AUT.stone, [0, 0.65, 0]), CY(0.55, 0.55, 0.34, 8, AUT.stone, [0, 1.3, 0], [PI / 2, 0, 0])); }
      else if (kind === 1) { b.push(B(0.34, 1.9, 0.3, AUT.stone, [0, 0.95, 0]), B(1.1, 0.34, 0.3, AUT.stone, [0, 1.45, 0], [0, 0, 0.06])); }
      else { b.push(B(0.9, 0.5, 0.9, AUT.stone, [0, 0.25, 0]), B(0.6, 1.5, 0.6, AUT.stone, [0, 1.2, 0]), CO(0.5, 0.6, 4, AUT.stone, [0, 2.25, 0], [0, PI / 4, 0])); }
      b.push(SP(0.35, 5, 3, AUT.moss, [0.2, 0.2, 0.1], undefined, [1.6, 0.6, 1]), B(1.2, 0.14, 0.7, 0x4a3a40, [0, 0.07, 0.1]));
      var g = prep(b, { ao: 0.6, gh: 0.8, facets: 0.07, jit: 0.02, seed: seed }); return { body: g };
    }
    L.tomb0 = tomb(0, 1); L.tomb1 = tomb(1, 2); L.tomb2 = tomb(2, 3);
    L.fence = (function () {
      var p = [];
      for (i = 0; i < 7; i++) { p.push(B(0.07, 1.5, 0.07, AUT.iron, [-1.8 + i * 0.6, 0.75, 0]), CO(0.08, 0.22, 4, AUT.iron, [-1.8 + i * 0.6, 1.62, 0])); }
      p.push(B(3.8, 0.07, 0.07, AUT.iron, [0, 0.45, 0]), B(3.8, 0.07, 0.07, AUT.iron, [0, 1.1, 0]), B(0.24, 1.8, 0.24, 0x3a2a40, [-1.95, 0.9, 0]), SP(0.2, 5, 4, 0x3a2a40, [-1.95, 1.9, 0]));
      return { body: prep(p, { ao: 0.3, gh: 0.5, crev: 0 }) };
    })();
    L.hauntedHouse = (function () {
      var b = [], gl = [], dk = [], rng = U.rand(333);
      b.push(B(6.0, 5.0, 4.6, 0x5a4a6a, [0, 2.4, 0], [0, 0, 0.03]), B(6.4, 0.5, 5.0, 0x2a1f30, [0, 0.2, 0]));
      b.push(CO(5.2, 3.0, 4, 0x2a1f3a, [0, 6.4, 0], [0, PI / 4, 0.03], [1.15, 1, 0.9]));
      b.push(B(2.4, 8.2, 2.4, 0x4a3a5a, [-3.3, 4.0, -0.4], [0, 0, -0.07]), CO(2.1, 3.6, 8, 0x2a1f3a, [-3.0, 9.8, -0.4], [0, 0, -0.07]), SP(0.2, 5, 3, 0xff7a1a, [-3.0, 11.8, -0.4]));
      b.push(B(1.4, 3.6, 1.4, 0x3a2f46, [2.7, 6.8, -1.0], [0, 0, 0.1]), B(1.7, 0.2, 1.7, 0x2a1f30, [2.75, 8.7, -1.0], [0, 0, 0.1]));
      b.push(B(1.5, 2.2, 0.3, 0x2a1a24, [0.2, 1.1, 2.4]), B(2.8, 0.2, 1.4, 0x3a2a30, [0.2, 0.15, 3.0]), CY(0.08, 0.08, 2.8, 5, 0x2a1a24, [-1.0, 1.4, 3.5]), CY(0.08, 0.08, 2.8, 5, 0x2a1a24, [1.4, 1.4, 3.5]), B(2.8, 0.14, 0.3, 0x2a1a24, [0.2, 2.8, 3.5]));
      [[-1.7, 3.2], [1.9, 3.2], [-1.9, 1.3], [2.0, 1.3], [-3.2, 6.2], [-3.2, 8.0]].forEach(function (w, k) {
        var s = k > 3 ? 0.9 : 1.0, z = k > 3 ? 0.9 : 2.34, x = w[0];
        gl.push(hot(B(0.85 * s, 1.15 * s, 0.1, k % 2 ? 0xffb030 : 0x9aff7a, [x, w[1], z + 0.02]), 2.9));
        dk.push(B(0.12, 1.3 * s, 0.14, 0x1a1020, [x, w[1], z + 0.07]), B(1.0 * s, 0.1, 0.14, 0x1a1020, [x, w[1] + 0.2, z + 0.07]), B(1.0 * s, 0.1, 0.14, 0x1a1020, [x, w[1] - 0.58 * s, z + 0.07]));
        if (k < 4) dk.push(CA(0.1, 0.4, 0x0e0816, [x + 0.15, w[1] - 0.25, z + 0.1]), SP(0.12, 5, 3, 0x0e0816, [x + 0.15, w[1] + 0.12, z + 0.1]));
      });
      gl.push(hot(B(1.3, 2.0, 0.1, 0xffa030, [0.2, 1.05, 2.58]), 2.2));
      for (i = 0; i < 5; i++) bat(Math.cos(i * 1.7) * 3 - 1, 8.5 + (i % 3), 1.5 + Math.sin(i) * 2, 2.2, 0).forEach(function (q) { b.push(q); });
      var bg = prep(b, { ao: 0.7, gh: 2, jit: 0.04, seed: 5 }), dg = G.merge(dk);
      return { body: G.merge([bg, dg]), glow: G.merge(gl), _r: 4 };
    })();
    L.cauldron = (function () {
      var b = [], gl = [];
      b.push(SP(0.8, 8, 6, 0x2a2430, [0, 0.7, 0], undefined, [1, 0.85, 1]), TO(0.7, 0.1, 4, 10, 0x1a1420, [0, 1.3, 0], [PI / 2, 0, 0]), limb([-0.5, 0.1, 0.4], [-0.45, 0.6, 0.3], 0.07, 0.06, 0x1a1420, 4), limb([0.5, 0.1, 0.4], [0.45, 0.6, 0.3], 0.07, 0.06, 0x1a1420, 4), limb([0, 0.1, -0.6], [0, 0.6, -0.4], 0.07, 0.06, 0x1a1420, 4));
      gl.push(hot(CY(0.65, 0.65, 0.05, 8, 0x7aff3a, [0, 1.28, 0]), 2.6), hot(SP(0.16, 5, 3, 0xb6ff4a, [0.2, 1.45, 0.1]), 2.6), hot(SP(0.1, 5, 3, 0xb6ff4a, [-0.25, 1.52, -0.1]), 2.6), hot(CO(0.28, 0.5, 6, 0xff6a1a, [0, 0.12, 0], [0, 0, 0]), 2.2));
      return { body: prep(b, { ao: 0.6, gh: 0.7, crev: 0.2 }), glow: G.merge(gl) };
    })();
    L.leafPile = (function () {
      var p = [], rng = U.rand(15);
      for (i = 0; i < 5; i++) p.push(SP(0.5 + rng() * 0.4, 5, 3, AUTLEAF[i % 4], [(rng() - 0.5) * 1.2, 0.1, (rng() - 0.5) * 0.9], undefined, [1.3, 0.55, 1.0]));
      for (i = 0; i < 9; i++) p.push(PL(0.28, 0.28, AUTLEAF[(i + 2) % 4], [(rng() - 0.5) * 2.2, 0.03, (rng() - 0.5) * 1.8], [-PI / 2, 0, rng() * TAU]));
      return { body: prep(p, { ao: 0.5, gh: 0.5, crev: 0, facets: 0.1 }) };
    })();
    L.eyesBush = (function () {
      var p = [], gl = [], rng = U.rand(19);
      for (i = 0; i < 4; i++) p.push(SP(0.6 + rng() * 0.3, 6, 4, 0x2a1a30, [(rng() - 0.5) * 1.0, 0.5, (rng() - 0.5) * 0.7], undefined, [1, 0.8, 1]));
      gl.push(hot(SP(0.07, 4, 3, 0xfff060, [-0.18, 0.62, 0.7]), 3.0), hot(SP(0.07, 4, 3, 0xfff060, [0.18, 0.62, 0.7]), 3.0));
      return { body: prep(p, { ao: 0.7, gh: 0.7, smooth: 40, facets: 0.06 }), glow: G.merge(gl) };
    })();
    L.ghost = (function () {
      var g = LA([[0.0, 1.9], [0.36, 1.78], [0.6, 1.4], [0.64, 0.8], [0.7, 0.35], [0.5, 0.15], [0.0, 0.15]], 9, 0xd8f8ff, [0, 0, 0]);
      var b = [g, SP(0.13, 5, 4, 0x1a1030, [-0.2, 1.35, 0.55], undefined, [0.8, 1.3, 0.6]), SP(0.13, 5, 4, 0x1a1030, [0.2, 1.35, 0.55], undefined, [0.8, 1.3, 0.6]), SP(0.14, 6, 4, 0x1a1030, [0, 0.95, 0.58], undefined, [1.2, 0.8, 0.6])];
      for (i = 0; i < 4; i++) b.push(CO(0.2, 0.3, 5, 0xd8f8ff, [Math.cos(i * 1.57) * 0.5, 0.12, Math.sin(i * 1.57) * 0.5], [PI, 0, 0]));
      b.push(limb([-0.62, 1.0, 0.0], [-1.0, 1.4, 0.2], 0.1, 0.06, 0xd8f8ff, 5), limb([0.62, 1.0, 0.0], [1.0, 1.4, 0.2], 0.1, 0.06, 0xd8f8ff, 5));
      var m = G.merge(b); G.smooth(m, 70); G.gradient(m, 0x9ad0e8, 0xffffff, 0, 2); return { glow: hot(m, 1.35), _h: 2.0 };
    })();
    L.pumpkinFn = pumpkin;
    L.pool = flatPool(2.2, [1.0, 0.45, 0.1], 0.45);
    return L;
  };

  COMPOSE.autumn = function (C, L) {
    var rng = C.rng, idx = C.idx, ev = C.ev, i, side, parade = ev === 'ghostparade';
    var houseLm = (idx % 10 === 2), graveLm = (idx % 10 === 7), lmSide = idx % 2 ? 1 : -1, skip = houseLm ? lmSide : (graveLm ? lmSide : 0);
    /* jack-o-lantern posts */
    [-5, -15, -25, -35].forEach(function (z, k) {
      C.put(L.jackPost, -4.7, C.h(-4.7, z) - 0.05, z, 0.35, 1.0); C.put(L.jackPost, 4.7, C.h(4.7, z - 5) - 0.05, z - 5, -0.35, 1.0);
      C.put({ fx: L.pool }, -3.4, 0.08, z, 0, 1.1); C.put({ fx: L.pool }, 3.4, 0.08, z - 5, 0, 1.1);
    });
    /* leaves on the track and verges */
    for (i = 0; i < 46; i++) C.decal(decal(0.26 + rng() * 0.14, 0.26 + rng() * 0.12, AUTLEAF[Math.floor(rng() * 4)], (rng() - 0.5) * 7, 0.05, -rng() * 40, rng() * TAU));
    for (i = 0; i < 4; i++) C.put(L.leafPile, (rng() < 0.5 ? -1 : 1) * (3.3 + rng() * 1.8), 0.0, -2 - rng() * 36, rng() * TAU, 0.9 + rng() * 0.6);
    for (side = -1; side <= 1; side += 2) {
      walk(rng, -1 - rng() * 2, -40, function (z) {
        var r = rng(), x = side * (5.5 + rng() * 3.2), y = C.h(x, z) - 0.05;
        if (r < 0.22) C.put([L.pump1, L.pump2, L.pump3, L.pumpPatch][Math.floor(rng() * 4)], x, y, z, side < 0 ? 0.4 : -0.4, 0.9 + rng() * 0.4);
        else if (r < 0.34) C.put(L.hay, x, y, z, rng() * 0.8, 0.9 + rng() * 0.4);
        else if (r < 0.42) C.put(L.scarecrow, x, y, z, side < 0 ? 0.4 : -0.4, 1.0);
        else if (r < 0.58) C.put([L.tomb0, L.tomb1, L.tomb2][Math.floor(rng() * 3)], x, y, z, (side < 0 ? 0.2 : -0.2) + (rng() - 0.5) * 0.4, 0.9 + rng() * 0.4);
        else if (r < 0.66) C.put(L.eyesBush, x, y, z, rng() * TAU, 0.9 + rng() * 0.6);
        else if (r < 0.74) C.put(L.cauldron, x, y, z, rng() * TAU, 0.9 + rng() * 0.3);
        else if (r < 0.84) C.put(L.leafPile, x, y, z, rng() * TAU, 1.0 + rng() * 0.8);
        else C.put(L.fence, x, y, z, PI / 2 + (rng() - 0.5) * 0.15, 1.0);
        return 3 + rng() * 3.4;
      });
      walk(rng, -2 - rng() * 5, -40, function (z) {
        var r = rng(), x = side * (9.5 + rng() * 8);
        if (side === skip && z < -5 && z > -35 && abs(x) > 12) return 5;
        var y = C.h(x, z) - 0.1;
        if (r < 0.6) C.put([L.tree1, L.tree2, L.tree3, L.tree4][Math.floor(rng() * 4)], x, y, z, rng() * TAU, 0.9 + rng() * 0.5);
        else if (r < 0.8) C.put([L.pump3, L.hay][Math.floor(rng() * 2)], x, y, z, rng() * TAU, 1.2 + rng() * 0.6);
        else C.put(L.scarecrow, x, y, z, side < 0 ? 0.5 : -0.5, 1.2);
        return 4.5 + rng() * 5;
      });
      for (i = 0; i < 10; i++) {
        var fx = side * (17 + rng() * 36), fz = -rng() * 40;
        if (side === skip && abs(fx) < 28 && fz < -4 && fz > -36) continue;
        C.put([L.tree1, L.tree2, L.tree4, L.tree3][Math.floor(rng() * 4)], fx, C.h(fx, fz) - 0.1, fz, rng() * TAU, 1.0 + rng() * 1.0, 0.85);
      }
    }
    if (houseLm) { var hx = lmSide * 18; C.put(L.hauntedHouse, hx, C.h(hx, -22) - 0.4, -22, lmSide < 0 ? PI / 2 : -PI / 2, 1.1); C.put({ fx: L.pool }, hx - lmSide * 7.5, C.h(hx - lmSide * 7.5, -22) + 0.1, -22, 0, 3.4);
      for (i = 0; i < 6; i++) { var gx = hx - lmSide * 9, gz = -14 - i * 2.4; C.put(L.fence, gx, C.h(gx, gz), gz, PI / 2, 1.0); } }
    if (graveLm) {
      for (i = 0; i < 6; i++) C.put(L.fence, lmSide * 8.6, C.h(lmSide * 8.6, -8 - i * 3.6), -8 - i * 3.6, PI / 2, 1.0);
      for (i = 0; i < 16; i++) { var tx = lmSide * (10 + (i % 4) * 2.4 + rng()), tz = -9 - Math.floor(i / 4) * 6 - rng() * 2; C.put([L.tomb0, L.tomb1, L.tomb2][i % 3], tx, C.h(tx, tz) - 0.05, tz, (rng() - 0.5) * 0.5 + (lmSide < 0 ? 0.3 : -0.3), 0.9 + rng() * 0.4); }
      C.put(L.scarecrow, lmSide * 12, C.h(lmSide * 12, -34), -34, 0.3, 1.1);
    }
    if (parade) {
      /* friendly ghosts bobbing along the verges (two merged groups bobbing out of phase) + lantern bunting across the track */
      var ga = new Acc(), gb = new Acc();
      for (i = 0; i < 6; i++) { var sd = i % 2 ? 1 : -1, gx2 = sd * (5.4 + rng() * 2.4), gz2 = -3 - i * 6 - rng() * 3, gy = 0.6 + rng() * 1.8; (i % 2 ? ga : gb).add(L.ghost.glow, gx2, gy, gz2, sd < 0 ? 0.5 : -0.5, 1.0 + rng() * 0.5, 1.0); }
      var ma = new THREE.Mesh(ga.build(), chanMat('autumn', 'steady')), mb = new THREE.Mesh(gb.build(), chanMat('autumn', 'steady'));
      ma.name = mb.name = 'ghosts'; C.extra(ma); C.extra(mb);
      C.updaters.push(function (dt, t) { ma.position.y = Math.sin(t * 1.6) * 0.35; mb.position.y = Math.sin(t * 1.6 + 2.4) * 0.35; });
      var gl = [], dk = [];
      [-1, 1].forEach(function (sd) {
        for (var k = 0; k < 4; k++) {
          var z0 = -5 - k * 10 - (sd > 0 ? 5 : 0), a = [sd * 4.7, 3.3, z0], b = [sd * 4.7, 3.3, z0 - 10];
          sagWire(dk, a, b, 0.5, 0x2a1830, 0.03, 5);
          for (var q = 1; q < 6; q++) { var t = q / 6, y = 3.3 - Math.sin(t * PI) * 0.5; gl.push(hot(SP(0.15, 5, 4, q % 2 ? 0xff8a2a : 0xffd04a, [sd * 4.7, y - 0.28, z0 - 10 * t], undefined, [1, 1.25, 1]), 3.0)); }
        }
      });
      C.acc.glowSway.add(G.merge(gl), 0, 0, 0, 0); C.acc.body.add(G.merge(dk), 0, 0, 0, 0);
    }
    addMist(C, parade ? 0.75 : 0.62, 0.7);
  };

  /* ============================================================ OBSTACLES (spec 6)
   * Each builder returns { body:[geoms], sway:[], glow:[], steady:[], fx:[], water:[{kind, geom}], pivot:true (rollers), anim:fn(parts) } authored in a frame
   * centred on (x=0, z=0) with the runner-facing face at z=+d/2; createObstacle shifts it so the face sits at z=0 and the body extends to -d. */
  var OBS_KIND = {
    w_present: 'low', w_icepatch: 'zone', w_snowman: 'full', w_candycane: 'high', w_sleds: 'train', w_snowball: 'roller',
    s_bunny: 'low', s_puddle: 'zone', s_flower: 'full', s_vines: 'high', s_picnic: 'train', s_egg: 'roller',
    m_sandcastle: 'low', m_sunbeam: 'zone', m_lifeguard: 'full', m_surfgate: 'high', m_huts: 'train', m_beachball: 'roller',
    a_pumpkin: 'low', a_potion: 'zone', a_tombstone: 'full', a_cobweb: 'high', a_hayride: 'train', a_pumpkinroll: 'roller', a_ghost: 'high'
  };
  var OBS_SIZE = { low: [2.0, 1.0, 1.4], zone: [2.2, 0.05, 2.4], full: [2.0, 3.0, 1.6], high: [2.4, 2.6, 0.6], roller: [1.6, 1.6, 1.6] };
  var OBS_SEASON = { w: 'winter', s: 'spring', m: 'summer', a: 'autumn' };
  var OBS = {};

  /* convex solid from points + faces (index lists); faces are auto-oriented outward */
  function convexSolid(pts, faces, color) {
    var cx = 0, cy = 0, cz = 0, i, P = [];
    pts.forEach(function (p) { cx += p[0]; cy += p[1]; cz += p[2]; }); cx /= pts.length; cy /= pts.length; cz /= pts.length;
    faces.forEach(function (f) {
      for (var k = 1; k < f.length - 1; k++) {
        var a = pts[f[0]], b = pts[f[k]], c = pts[f[k + 1]];
        var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        var d = nx * ((a[0] + b[0] + c[0]) / 3 - cx) + ny * ((a[1] + b[1] + c[1]) / 3 - cy) + nz * ((a[2] + b[2] + c[2]) / 3 - cz);
        if (d >= 0) P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); else P.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
      }
    });
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.computeVertexNormals();
    var col = lc(color), C = new Float32Array(P.length);
    for (i = 0; i < P.length; i += 3) { C[i] = col.r; C[i + 1] = col.g; C[i + 2] = col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(C, 3));
    return g;
  }
  /* ramp wedge: front at z=zf (y=0) rising to height h at z=zf-len, width w */
  function wedge(w, h, len, zf, color) {
    var x = w / 2, z1 = zf - len;
    return convexSolid([[-x, 0, zf], [x, 0, zf], [-x, h, z1], [x, h, z1], [-x, 0, z1], [x, 0, z1]], [[0, 1, 3, 2], [0, 2, 4], [1, 5, 3], [4, 2, 3, 5], [0, 4, 5, 1]], color);
  }
  /* flat checker/stripe top: x in [-w/2,w/2], z in [z0 (front), z0-len], at y; cells alternate colA/colB */
  function checkerTop(w, len, y, colA, colB, cell, z0) {
    var nx = Math.max(1, Math.round(w / cell)), nz = Math.max(1, Math.round(len / cell)), P = [], C = [], A = lc(colA), Bc = lc(colB), cw = w / nx, cl = len / nz;
    for (var j = 0; j < nz; j++) for (var i = 0; i < nx; i++) {
      var c = ((i + j) & 1) ? Bc : A, x0 = -w / 2 + i * cw, x1 = x0 + cw, za = z0 - j * cl, zb = za - cl;
      P.push(x0, y, za, x0, y, zb, x1, y, za, x1, y, za, x0, y, zb, x1, y, zb);
      for (var k = 0; k < 6; k++) C.push(c.r, c.g, c.b);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
    g.computeVertexNormals();
    return g;
  }
  /* colour each triangle by fn(cx, cy, cz) -> hex (for eggs, balls, pumpkins) */
  function paintFaces(g, fn) {
    var P = g.attributes.position.array, C = g.attributes.color.array, F = P.length / 9;
    for (var f = 0; f < F; f++) {
      var o = f * 9, c = lc(fn((P[o] + P[o + 3] + P[o + 6]) / 3, (P[o + 1] + P[o + 4] + P[o + 7]) / 3, (P[o + 2] + P[o + 5] + P[o + 8]) / 3));
      for (var v = 0; v < 3; v++) { C[o + v * 3] = c.r; C[o + v * 3 + 1] = c.g; C[o + v * 3 + 2] = c.b; }
    }
    return g;
  }
  function mergeList(a, o) { return a && a.length ? prep(a, o) : null; }

  /* text on a canvas, for tombstones / banners */
  var _texCache = {};
  function textTex(key, w, h, draw) {
    if (_texCache[key]) return _texCache[key];
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    draw(cv.getContext('2d'), w, h);
    return (_texCache[key] = M.tex(cv));
  }

  /* train helper: body from z (front) to -len, optional ramp wedge at the front */
  function trainFrame(o, h) { var ramp = o.ramp, L = o.length; return { ramp: ramp, L: L, z0: L / 2, bodyZ0: ramp ? L / 2 - 3 : L / 2, bodyLen: ramp ? L - 3 : L }; }

  /* ramp dressing: side rails + glowing cross bars so the ramp reads at a glance */
  function rampDeco(t, base, accent, k) {
    var b = [], gl = [], ang = Math.atan2(1.8, 3), len = Math.sqrt(1.8 * 1.8 + 9), i;
    if (!t.ramp) return { b: b, gl: gl };
    for (i = 0; i < 5; i++) { var f = (i + 0.5) / 5; gl.push(hot(B(1.55, 0.05, 0.14, accent, [0, 1.8 * f + 0.05, t.z0 - 3 * f], [ang, 0, 0]), k)); }
    [-1, 1].forEach(function (sd) { b.push(B(0.12, 0.12, len, base, [sd * 1.0, 0.94, t.z0 - 1.5], [ang, 0, 0])); });
    return { b: b, gl: gl };
  }

  /* ------------------------------------------------ WINTER */
  OBS.w_present = function () {
    var b = [], gl = [], i;
    b.push(B(1.9, 0.58, 1.3, 0xd8243c, [0, 0.29, 0]), B(1.3, 0.3, 1.0, 0x1b8a5a, [-0.25, 0.73, 0.0], [0, 0.12, 0]), B(0.52, 0.52, 0.52, 0x3a6ee0, [0.62, 0.84, 0.15], [0, 0.4, 0.04]));
    b.push(B(0.18, 0.61, 1.32, 0xfff6ea, [0.0, 0.29, 0]), B(1.92, 0.61, 0.16, 0xfff6ea, [0, 0.29, 0.1]), B(0.14, 0.32, 1.02, 0xffc83d, [-0.25, 0.73, 0], [0, 0.12, 0]), B(0.54, 0.54, 0.12, 0xffc83d, [0.62, 0.84, 0.15], [0, 0.4, 0.04]));
    b.push(SP(0.2, 6, 4, 0xffc83d, [-0.45, 0.98, 0.05], undefined, [1.3, 0.7, 1]), SP(0.2, 6, 4, 0xffc83d, [-0.05, 0.98, 0.05], undefined, [1.3, 0.7, 1]), SP(0.1, 5, 3, 0xe8a81d, [-0.25, 0.96, 0.05]));
    b.push(B(0.34, 0.24, 0.03, 0xfff6ea, [0.65, 0.4, 0.72], [0, 0, -0.2]), B(0.02, 0.02, 0.26, 0xffc83d, [0.5, 0.52, 0.66]));
    gl.push(hot(B(0.08, 0.06, 0.02, 0xffc83d, [0.65, 0.4, 0.745], [0, 0, -0.2]), 2));
    for (i = 0; i < 3; i++) gl.push(hot(SP(0.05, 4, 3, 0xffffff, [-0.6 + i * 0.6, 0.62, 0.55]), 2.2));
    return { body: [prep(b, { ao: 0.6, gh: 0.5 })], glow: gl.length ? [G.merge(gl)] : [] };
  };
  OBS.w_icepatch = function () {
    var b = [], gl = [], i;
    for (i = 0; i < 14; i++) { var a = i / 14 * TAU, rx = 1.08 + 0.05 * Math.sin(i * 3), rz = 1.18 + 0.05 * Math.cos(i * 2); b.push(SP(0.22, 5, 3, WIN.snow, [Math.cos(a) * rx, 0.05, Math.sin(a) * rz], undefined, [1.3, 0.5, 1.3])); }
    for (i = 0; i < 5; i++) { var a2 = i * 1.3 + 0.4; b.push(CO(0.09, 0.3 + (i % 3) * 0.08, 5, 0xbfe6ff, [Math.cos(a2) * 0.7, 0.14, Math.sin(a2) * 0.8], [0.12 * (i - 2), i, 0.1])); gl.push(hot(IC(0.05, 0, 0xbfe6ff, [Math.cos(a2) * 0.7, 0.34, Math.sin(a2) * 0.8]), 2.4)); }
    for (i = 0; i < 18; i++) { var a3 = i / 18 * TAU; gl.push(hot(B(0.3, 0.03, 0.06, 0x7fd8ff, [Math.cos(a3) * 0.93, 0.04, Math.sin(a3) * 1.03], [0, -a3, 0]), 2.2)); }
    return { body: [prep(b, { ao: 0.3, ground: false, crev: 0 })], glow: [G.merge(gl)], water: [{ kind: 'ice', geom: waterDisc(0, 0, 1.0, 1.1, 0.05, 20, 0, 0.03, 4) }] };
  };
  OBS.w_snowman = function () {
    var L0 = lib('winter'), parts = L0.snowmanParts(0.8, 0xc2185b, 0xe0243c, true), g = G.merge(parts);
    G.smooth(g, 35); G.ao(g, { strength: 0.75, groundHeight: 1.0 }); G.facets(g, 0.03, 5);
    return { body: [g] };
  };
  OBS.w_candycane = function () {
    var b = [], gl = [], i, k;
    [-1, 1].forEach(function (s) {
      for (i = 0; i < 9; i++) b.push(CY(0.15, 0.15, 0.3, 7, i % 2 ? 0xf8f2f2 : 0xe0243c, [s * 1.1, 0.15 + i * 0.29, 0]));
      for (k = 0; k < 6; k++) { var a = k / 6 * PI; b.push(CY(0.15, 0.15, 0.3, 7, k % 2 ? 0xf8f2f2 : 0xe0243c, [s * (1.1 - (1 - Math.cos(a)) * 0.3), 2.62 + Math.sin(a) * 0.26, 0], [0, 0, s * (a - PI / 2) * -1])); }
      b.push(CY(0.3, 0.34, 0.12, 7, 0x3b2430, [s * 1.1, 0.05, 0]));
    });
    for (i = 0; i < 9; i++) b.push(B(0.245, 1.55, 0.34, i % 2 ? 0xf8f2f2 : 0xe0243c, [-1.0 + i * 0.25, 1.72, 0]));
    for (i = 0; i < 10; i++) b.push(SP(0.17, 5, 3, 0xfff6ea, [-1.08 + i * 0.24, 0.96, 0.05], undefined, [1.1, 0.9, 1.1]));
    b.push(B(2.3, 0.1, 0.4, 0x1f7a4d, [0, 2.52, 0.05]), B(2.0, 0.34, 0.1, 0x1b6a45, [0, 1.72, 0.2]));
    for (i = 0; i < 9; i++) b.push(SP(0.1, 4, 3, 0x2a8a55, [-0.96 + i * 0.24, 2.4 - (i % 2) * 0.08, 0.2]));
    for (i = 0; i < 7; i++) gl.push(hot(SP(0.07, 4, 3, 0xe0243c, [-0.72 + i * 0.24, 2.5, 0.28]), 1.8));
    for (i = 0; i < 12; i++) gl.push(hot(CO(0.07, 0.15, 3, WINCOLS[i % 5], [-1.0 + i * 0.18, 0.88 - (i % 2) * 0.1, 0.1], [PI, 0, 0]), 3.0));
    return { body: [prep(b, { ao: 0.5, gh: 0.8, crev: 0.3 })], glow: [G.merge(gl)] };
  };
  OBS.w_sleds = function (o) {
    var t = trainFrame(o), b = [], gl = [], i, z;
    if (t.ramp) { b.push(wedge(2.1, 1.8, 3, t.z0, 0xdfe8fb)); var rd = rampDeco(t, 0xe0243c, 0xffc83d, 2.2); b.push.apply(b, rd.b); gl.push.apply(gl, rd.gl); }
    var n = Math.max(1, Math.round(t.bodyLen / 3.2)), sl = t.bodyLen / n;
    for (i = 0; i < n; i++) {
      var zc = t.bodyZ0 - sl * (i + 0.5), cols = [0xe0243c, 0xc2185b, 0xe0243c][i % 3], g2 = [0x1b8a5a, 0x3a6ee0, 0xffc83d][i % 3];
      b.push(B(0.14, 0.4, sl - 0.1, 0x2a1a30, [-0.8, 0.2, zc]), B(0.14, 0.4, sl - 0.1, 0x2a1a30, [0.8, 0.2, zc]), CO(0.1, 0.5, 4, 0x2a1a30, [-0.8, 0.45, zc + sl / 2 - 0.05], [0, 0, 0]), CO(0.1, 0.5, 4, 0x2a1a30, [0.8, 0.45, zc + sl / 2 - 0.05], [0, 0, 0]));
      b.push(B(2.0, 0.9, sl - 0.1, cols, [0, 0.8, zc]), B(2.06, 0.1, sl - 0.06, 0xffc83d, [0, 1.28, zc]), B(2.04, 0.12, sl - 0.08, 0xffc83d, [0, 0.5, zc]));
      b.push(B(2.04, 0.46, sl - 0.2, g2, [0, 1.56, zc]));                   // gift pile top deck (flat, runnable)
      b.push(B(0.2, 0.5, sl - 0.18, 0xfff6ea, [0, 1.58, zc]), B(2.06, 0.48, 0.2, 0xfff6ea, [0, 1.58, zc]));
      b.push(CY(0.08, 0.08, 0.3, 4, 0x2a1a30, [0, 0.9, zc - sl / 2 + 0.05], [PI / 2, 0, 0]));
      [-1, 1].forEach(function (s) { gl.push(hot(IC(0.1, 0, 0xffe27a, [s * 1.0, 1.08, zc + sl / 2 - 0.2]), 3.0)); });
      [-1, 1].forEach(function (s) { b.push(SP(0.2, 5, 3, 0xffc83d, [s * 0.55, 1.88, zc], undefined, [1.4, 0.5, 1.0]), SP(0.1, 5, 3, 0xe8a81d, [s * 0.55, 1.9, zc])); });
    }
    var g = prep(b, { ao: 0.55, gh: 0.8, crev: 0.25, facets: 0.05 });
    return { body: [g], glow: [G.merge(gl)] };
  };
  OBS.w_snowball = function () {
    var b = [], i, ball = SP(0.8, 9, 7, WIN.snow, [0, 0, 0]); G.jitter(ball, 0.05, 6, { ground: false }); b.push(ball);
    for (i = 0; i < 5; i++) b.push(SP(0.09, 4, 3, 0x1a1428, [Math.cos(i * 2.2) * 0.78, Math.sin(i * 2.2) * 0.3 + (i - 2) * 0.2, 0.2 * Math.sin(i * 1.7)], undefined, [1, 1, 0.6]));
    b.push(limb([0.6, 0.5, 0.2], [1.0, 0.9, 0.3], 0.04, 0.025, 0x5b3a2a, 4), limb([-0.5, -0.4, 0.5], [-0.9, -0.65, 0.7], 0.04, 0.025, 0x5b3a2a, 4), limb([0.1, 0.78, 0.1], [0.2, 1.1, 0.0], 0.03, 0.02, 0x5b3a2a, 4));
    b.push(CO(0.07, 0.4, 5, 0xff7a1a, [-0.2, 0.4, 0.74], [PI / 2, 0, 0]), TO(0.74, 0.1, 5, 12, 0xe0243c, [0, 0, 0], [PI / 2, 0.2, 0]), B(0.2, 0.5, 0.08, 0xe0243c, [0.5, -0.45, 0.58], [0, 0, 0.4]));
    b.push(CY(0.18, 0.22, 0.28, 8, 0x241a3a, [0.0, 0.84, 0.0], [0.0, 0, 0.1]));
    var g = G.merge(b); G.smooth(g, 40); G.ao(g, { strength: 0.5, ground: false, crevice: 0 }); G.facets(g, 0.04, 6);
    return { body: [g], pivot: true };
  };

  /* ------------------------------------------------ SPRING */
  OBS.s_bunny = function () {
    var b = [], gl = [], i, body = SP(0.7, 9, 6, 0xe9e0f6, [0, 0.52, -0.1], undefined, [1.25, 0.72, 1.0]), head = SP(0.45, 8, 6, 0xf1eaf9, [0, 0.62, 0.62], undefined, [1.1, 0.95, 1.0]);
    b.push(body, head, SP(0.3, 6, 4, 0xe9e0f6, [-0.55, 0.28, 0.3], undefined, [0.8, 0.7, 1.4]), SP(0.3, 6, 4, 0xe9e0f6, [0.55, 0.28, 0.3], undefined, [0.8, 0.7, 1.4]));
    b.push(SP(0.26, 6, 4, 0xf7f2fc, [0, 0.48, -0.95]), SP(0.1, 5, 3, 0xff9ac8, [0, 0.55, 1.05]), B(0.03, 0.12, 0.03, 0x6a4a7a, [0, 0.46, 1.02]));
    b.push(limb([0.22, 0.88, 0.5], [0.34, 1.0, 0.4], 0.12, 0.1, 0xf1eaf9, 5), limb([0.34, 1.0, 0.4], [0.56, 0.78, 0.6], 0.1, 0.07, 0xf1eaf9, 5), limb([-0.22, 0.88, 0.5], [-0.3, 0.95, 0.35], 0.12, 0.1, 0xf1eaf9, 5), limb([-0.3, 0.95, 0.35], [-0.8, 0.58, 0.6], 0.1, 0.07, 0xf1eaf9, 5));
    b.push(SP(0.06, 4, 3, 0xff9ac8, [0.4, 0.92, 0.47], undefined, [0.6, 1.4, 0.4]));
    /* button eyes (one X), bow tie, stitches */
    b.push(CY(0.09, 0.09, 0.05, 8, 0x1a1020, [-0.18, 0.7, 1.04], [PI / 2, 0, 0]), B(0.2, 0.04, 0.03, 0x1a1020, [0.18, 0.7, 1.06], [0, 0, 0.78]), B(0.2, 0.04, 0.03, 0x1a1020, [0.18, 0.7, 1.06], [0, 0, -0.78]));
    b.push(CO(0.2, 0.3, 3, 0xc2185b, [-0.2, 0.3, 0.95], [0, 0, PI / 2], [1, 1, 0.4]), CO(0.2, 0.3, 3, 0xc2185b, [0.2, 0.3, 0.95], [0, 0, -PI / 2], [1, 1, 0.4]), SP(0.08, 5, 3, 0xffc83d, [0, 0.3, 0.97]));
    for (i = 0; i < 7; i++) b.push(B(0.05, 0.14, 0.03, 0x6a4a7a, [(i - 3) * 0.1, 0.8 - Math.abs(i - 3) * 0.04, 0.3 - 0.0], [0.9, 0, 0]));
    var g = G.merge(b); G.ao(g, { strength: 0.55, groundHeight: 0.4, crevice: 0.3 }); G.facets(g, 0.04, 2);
    return { body: [g] };
  };
  OBS.s_puddle = function () {
    var b = [], gl = [], i;
    for (i = 0; i < 14; i++) { var a = i / 14 * TAU; b.push(SP(0.2, 5, 3, 0x3a2830, [Math.cos(a) * 1.03, 0.05, Math.sin(a) * 1.13], undefined, [1.4, 0.45, 1.4])); }
    b.push(CY(0.42, 0.42, 0.03, 8, 0x3fae5a, [0.3, 0.07, 0.2]), CY(0.3, 0.3, 0.03, 7, 0x58c05a, [-0.45, 0.07, -0.35]), CO(0.06, 0.1, 4, 0x2a6a3a, [0.5, 0.1, 0.0], [0, 0, 0]));
    gl.push(hot(SP(0.11, 5, 3, 0xff79c0, [0.28, 0.14, 0.2], undefined, [1, 1.2, 1]), 2.2), hot(SP(0.07, 5, 3, 0xffe27a, [-0.45, 0.12, -0.35]), 2.2));
    return { body: [prep(b, { ao: 0.3, ground: false, crev: 0 })], glow: [G.merge(gl)], water: [{ kind: 'mud', geom: waterDisc(0, 0, 1.0, 1.1, 0.045, 20, 0, 0.05, 9) }] };
  };
  OBS.s_flower = function () {
    var Ls = lib('spring'), hd = Ls.flowerHeadFn(0xff5fb0, 0.92, true, 1.0), st = [], i;
    st.push(limb([0, 0, 0], [0.06, 1.4, 0.0], 0.14, 0.11, 0x3f9a45, 5), limb([0.06, 1.4, 0.0], [0, 2.55, 0.0], 0.11, 0.1, 0x3f9a45, 5));
    st.push(SP(0.7, 5, 3, 0x57c05a, [0.65, 0.5, 0.0], [0, 0, -0.6], [1, 0.12, 0.5]), SP(0.65, 5, 3, 0x4aae52, [-0.62, 0.9, 0.0], [0, 0, 0.6], [1, 0.12, 0.5]), SP(0.6, 5, 3, 0x57c05a, [0.0, 0.35, 0.6], [0.5, 0, 0], [0.5, 0.12, 1]));
    var stg = G.merge(st); G.ao(stg, { strength: 0.5, groundHeight: 1.2, crevice: 0 });
    var head = T3(hd.glowSway, [0, 2.6, 0.15], [-0.1, 0, 0]), face = hd.sway ? T3(hd.sway, [0, 2.6, 0.15], [-0.1, 0, 0]) : null;
    return { sway: [face ? G.merge([stg, face]) : stg], glow: [head], swayGlow: true };
  };
  OBS.s_vines = function () {
    var b = [], sw = [], gl = [], i, k, rng = U.rand(44);
    [-1, 1].forEach(function (s) { b.push(limb([s * 1.15, 0, 0], [s * 1.05, 1.4, 0.05], 0.18, 0.14, 0x5a3a4a, 5), limb([s * 1.05, 1.4, 0.05], [s * 1.12, 2.75, 0], 0.14, 0.12, 0x5a3a4a, 5)); });
    b.push(B(2.5, 0.16, 0.22, 0x5a3a4a, [0, 2.68, 0]), B(2.5, 0.12, 0.2, 0x4a2a3a, [0, 2.9, 0]));
    for (i = 0; i < 12; i++) {
      var x = -1.0 + i * 0.18 + (rng() - 0.5) * 0.06, n = 5 + Math.floor(rng() * 2);
      sw.push(B(0.03, 1.8, 0.03, 0x3f9a45, [x, 1.78, 0]));
      for (k = 0; k < n; k++) { var y = 2.5 - k * 0.3, r = 0.15 - k * 0.012; gl.push(hot(SP(r, 5, 3, [0xb48aff, 0xd6a8ff, 0x9a6aef][(i + k) % 3], [x + (rng() - 0.5) * 0.06, y, (rng() - 0.5) * 0.1], undefined, [1, 1.3, 1]), 1.1)); }
    }
    return { body: [prep(b, { ao: 0.5, gh: 0.8, crev: 0 })], sway: [G.merge(sw)], glow: [G.merge(gl)], swayGlow: true };
  };
  OBS.s_picnic = function (o) {
    var t = trainFrame(o), b = [], gl = [], i, z;
    if (t.ramp) { b.push(wedge(2.1, 1.8, 3, t.z0, 0xd8f0c8)); var rd = rampDeco(t, 0x7a5a8a, 0xff79c0, 2.0); b.push.apply(b, rd.b); gl.push.apply(gl, rd.gl); }
    var topLen = t.bodyLen, top = checkerTop(2.2, topLen, 1.8, 0xe83a5a, 0xfff6ea, 0.275, t.bodyZ0);
    b.push(B(2.2, 1.7, topLen, 0xfff6ea, [0, 0.85, t.bodyZ0 - topLen / 2]));
    for (i = 0; i < Math.round(topLen / 0.55); i++) { b.push(SP(0.17, 5, 3, 0xe83a5a, [-1.1 + 0.0, 1.62, t.bodyZ0 - 0.2 - i * 0.55], undefined, [0.6, 1.0, 1.4]), SP(0.17, 5, 3, 0xe83a5a, [1.1, 1.62, t.bodyZ0 - 0.2 - i * 0.55], undefined, [0.6, 1.0, 1.4])); }
    var n = Math.max(1, Math.floor(topLen / 4));
    for (i = 0; i < n; i++) {
      var zc = t.bodyZ0 - (i + 0.5) * topLen / n, sd = i % 2 ? 1 : -1;
      b.push(CY(0.26, 0.2, 0.08, 7, 0xf8e8f8, [sd * 0.5, 1.85, zc]), CY(0.07, 0.07, 0.3, 5, 0xe8d0e8, [sd * 0.5, 1.7, zc]));
      b.push(CY(0.2, 0.2, 0.2, 8, 0xffb0d0, [sd * 0.5, 2.0, zc]), SP(0.05, 4, 3, 0xe83a5a, [sd * 0.5, 2.15, zc]));
      b.push(SP(0.16, 6, 4, 0xfff0d8, [-sd * 0.4, 1.92, zc + 0.3], undefined, [1, 0.8, 1]), CY(0.07, 0.07, 0.12, 5, 0xffb0d0, [-sd * 0.8, 1.88, zc - 0.2]), CY(0.07, 0.07, 0.12, 5, 0xffb0d0, [-sd * 0.1, 1.88, zc - 0.3]));
      [-1, 1].forEach(function (s) { b.push(CY(0.04, 0.04, 2.2, 4, 0x6a4a5a, [s * 1.2, 1.1, zc + 0.9])); });
    }
    var g = prep(b, { ao: 0.5, gh: 0.8, crev: 0.2 });
    return { body: [G.merge([g, top])], glow: [] };
  };
  OBS.s_egg = function () {
    var e = SP(0.8, 12, 9, 0xffffff, [0, 0, 0], undefined, [0.95, 1.0, 0.95]), cols = [0xff9ac8, 0xb48aff, 0x8aefd8, 0xffe27a];
    paintFaces(e, function (x, y, z) { var az = Math.atan2(z, x), band = Math.floor((y + 0.9 + 0.12 * Math.sin(az * 5)) / 0.36); return band % 5 === 2 ? 0xfff6ea : cols[((band % 5) + 5) % 5 % 4]; });
    var b = [e];
    for (var i = 0; i < 8; i++) { var a = i * 0.8, y = (i % 3 - 1) * 0.36; b.push(SP(0.06, 4, 3, 0xffffff, [Math.cos(a) * 0.78 * Math.sqrt(1 - y * y / 0.64), y, Math.sin(a) * 0.78 * Math.sqrt(1 - y * y / 0.64)])); }
    var g = G.merge(b); G.ao(g, { strength: 0.35, ground: false, crevice: 0 });
    return { body: [g], pivot: true };
  };

  /* ------------------------------------------------ SUMMER */
  OBS.m_sandcastle = function () {
    var b = [], sw = [], i, sand = 0xf0c070, sand2 = 0xe3a85a;
    b.push(CY(0.95, 1.05, 0.5, 9, sand, [0, 0.25, 0]), B(1.9, 0.5, 1.3, sand, [0, 0.25, 0]), B(1.3, 0.55, 0.9, sand2, [0, 0.75, 0]));
    [[-0.8, 0.45], [0.85, -0.2], [-0.7, -0.45]].forEach(function (t, k) { b.push(CY(0.3, 0.34, 0.9 + k * 0.1, 8, k % 2 ? sand : sand2, [t[0], 0.7 + k * 0.05, t[1]])); for (i = 0; i < 5; i++) b.push(B(0.12, 0.14, 0.12, sand, [t[0] + Math.cos(i * 1.26) * 0.28, 1.22 + k * 0.1, t[1] + Math.sin(i * 1.26) * 0.28])); b.push(CO(0.36, 0.34, 8, [0xe83a4a, 0x1fc4c0, 0xffd23a][k], [t[0], 1.4 + k * 0.1, t[1]])); });
    for (i = 0; i < 6; i++) b.push(B(0.18, 0.18, 0.12, sand, [-0.5 + i * 0.2, 1.1, 0.3]));
    b.push(B(0.34, 0.5, 0.1, 0x6a4a3a, [0, 0.35, 0.68]), SP(0.1, 5, 3, 0xe83a4a, [0.55, 0.12, 0.8]), CY(0.16, 0.12, 0.2, 7, 0xe83a4a, [-0.35, 0.1, 0.88]));
    b.push(SP(0.08, 4, 3, 0xffb0b0, [0.2, 0.06, 0.95], undefined, [1, 0.5, 0.8]), SP(0.08, 4, 3, 0xffe0e0, [-0.1, 0.06, 1.0], undefined, [1, 0.5, 0.8]));
    /* skull flag */
    b.push(CY(0.03, 0.03, 1.4, 4, 0x6a4a3a, [0.85, 1.55, -0.2]));
    sw.push(B(0.6, 0.4, 0.03, 0x1a1428, [1.17, 2.0, -0.2]), SP(0.1, 5, 4, 0xf8f4ee, [1.17, 2.04, -0.17], undefined, [1, 1, 0.5]), B(0.06, 0.05, 0.03, 0x1a1428, [1.14, 2.02, -0.14]), B(0.06, 0.05, 0.03, 0x1a1428, [1.2, 2.02, -0.14]), B(0.34, 0.04, 0.03, 0xf8f4ee, [1.17, 1.9, -0.17], [0, 0, 0.5]), B(0.34, 0.04, 0.03, 0xf8f4ee, [1.17, 1.9, -0.17], [0, 0, -0.5]));
    return { body: [prep(b, { ao: 0.6, gh: 0.6, facets: 0.08, jit: 0.012, seed: 3 })], sway: [G.merge(sw)] };
  };
  OBS.m_sunbeam = function () {
    var gl = [], i;
    gl.push(hot(CY(0.62, 0.62, 0.05, 14, 0xffd23a, [0, 0.04, 0]), 2.2), hot(CY(0.45, 0.45, 0.06, 14, 0xfff2a0, [0, 0.06, 0]), 2.6));
    for (i = 0; i < 12; i++) {
      var a = i / 12 * TAU, len = i % 2 ? 0.7 : 0.95, r0 = 0.6 + len / 2;
      var ray = CO(0.17, len, 3, 0xffb21a, [0, 0.04, r0], [PI / 2, 0, 0], [1, 1, 0.12]);
      G.transform(ray, [0, 0, 0], [0, a, 0]); gl.push(hot(ray, 2.3));
    }
    return { steady: [G.merge(gl)], pulse: true };
  };
  OBS.m_lifeguard = function () {
    var b = [], sw = [], gl = [], i, wh = 0xfff6ea, rd = 0xe83a4a;
    [[-0.8, -0.6], [0.8, -0.6], [-0.8, 0.6], [0.8, 0.6]].forEach(function (p) { b.push(limb([p[0] * 1.05, 0, p[1] * 1.05], [p[0], 1.4, p[1]], 0.1, 0.09, 0x8a5a3a, 5)); });
    b.push(limb([-0.9, 0.3, 0.65], [0.8, 1.2, 0.6], 0.04, 0.04, 0x8a5a3a, 4), limb([0.9, 0.3, 0.65], [-0.8, 1.2, 0.6], 0.04, 0.04, 0x8a5a3a, 4));
    b.push(B(1.95, 0.14, 1.5, 0x8a5a3a, [0, 1.42, 0]));
    b.push(B(1.7, 1.1, 0.12, wh, [0, 2.05, -0.62]), B(0.12, 1.1, 1.3, wh, [-0.8, 2.05, 0]), B(0.12, 1.1, 1.3, wh, [0.8, 2.05, 0]), B(1.7, 0.2, 0.12, rd, [0, 1.62, 0.62]), B(1.7, 0.2, 0.12, rd, [0, 2.0, -0.62]), B(1.7, 0.16, 0.14, wh, [0, 1.62 + 0.0, 0.62]));
    b.push(B(2.1, 0.14, 1.7, rd, [0, 2.7, 0], [0, 0, 0.0]), B(1.9, 0.5, 1.5, rd, [0, 2.9, 0]), CO(1.4, 0.4, 4, wh, [0, 3.0, 0], [0, PI / 4, 0], [1.0, 0.5, 0.9]));
    for (i = 0; i < 6; i++) b.push(B(0.7, 0.07, 0.07, 0x8a5a3a, [0, 0.25 + i * 0.22, 0.68]));
    b.push(B(0.07, 1.4, 0.08, 0x8a5a3a, [-0.35, 0.72, 0.68]), B(0.07, 1.4, 0.08, 0x8a5a3a, [0.35, 0.72, 0.68]));
    b.push(TO(0.28, 0.1, 5, 10, rd, [0.0, 2.0, 0.7], [0, 0, 0]), B(0.14, 0.06, 0.06, wh, [0, 2.28, 0.72]), B(0.14, 0.06, 0.06, wh, [0, 1.72, 0.72]));
    b.push(SP(0.26, 6, 4, wh, [-0.5, 3.4, 0.0], undefined, [1.2, 0.8, 0.8]), SP(0.14, 5, 4, wh, [-0.25, 3.5, 0.0]), CO(0.05, 0.14, 4, 0xff8a2a, [-0.12, 3.5, 0.0], [0, 0, -PI / 2]), B(0.1, 0.03, 0.03, 0x1a1428, [-0.28, 3.54, 0.1]));
    b.push(CY(0.03, 0.03, 1.2, 4, 0x6a4a3a, [0.7, 3.4, -0.5]));
    sw.push(B(0.7, 0.4, 0.03, 0xffd23a, [1.05, 3.8, -0.5]), B(0.5, 0.1, 0.035, rd, [1.05, 3.8, -0.5]));
    gl.push(hot(B(1.3, 0.55, 0.06, 0x8aefff, [0, 2.1, 0.62]), 1.4));
    return { body: [prep(b, { ao: 0.6, gh: 1.2, crev: 0.3, facets: 0.05 })], sway: [G.merge(sw)], glow: [G.merge(gl)] };
  };
  OBS.m_surfgate = function () {
    var b = [], sw = [], gl = [], i, cols = [0xe83a4a, 0x1fc4c0, 0xffd23a, 0xff5fa0];
    [-1, 1].forEach(function (s, k) {
      var bd = SP(1, 8, 6, cols[k], [0, 0, 0], undefined, [0.36, 1.35, 0.08]); G.gradient(bd, 0xffffff, 0xffffff);
      paintFaces(bd, function (x, y, z) { return Math.abs(x) < 0.07 ? 0xfff6ea : cols[k]; });
      G.transform(bd, [s * 1.1, 1.35, 0], [0, 0, s * 0.03]); b.push(bd);
      b.push(B(0.1, 1.2, 0.12, 0x8a5a3a, [s * 1.1, 0.6, -0.05]), CY(0.12, 0.16, 0.12, 6, 0x6a4a3a, [s * 1.1, 0.04, -0.05]));
    });
    b.push(B(1.9, 1.1, 0.16, 0x8a5a3a, [0, 1.92, 0]));
    for (i = 0; i < 5; i++) b.push(B(1.9, 0.07, 0.17, 0x6a4a2a, [0, 1.46 + i * 0.22, 0]));
    for (i = 0; i < 6; i++) b.push(B(0.3, 0.1, 0.18, 0xfff6ea, [-0.8 + i * 0.32, 1.95 + Math.sin(i * 1.3) * 0.12, 0.02]), B(0.18, 0.1, 0.18, 0x1fc4c0, [-0.64 + i * 0.32, 1.85 + Math.sin(i * 1.3 + 1) * 0.12, 0.03]));
    for (i = 0; i < 9; i++) sw.push(CO(0.07, 0.4 + (i % 3) * 0.1, 3, 0x2a8a4a, [-0.9 + i * 0.225, 1.2, 0.05], [PI, 0, 0.1 * (i % 3 - 1)]));
    for (i = 0; i < 8; i++) gl.push(hot(IC(0.08, 0, [0xff3a55, 0xffd23a, 0x3ad0ff, 0xff8a2a][i % 4], [-0.95 + i * 0.27, 1.38, 0.12]), 3.0));
    return { body: [prep(b, { ao: 0.5, gh: 0.8, crev: 0.2, facets: 0.05 })], sway: [G.merge(sw)], glow: [G.merge(gl)] };
  };
  OBS.m_huts = function (o) {
    var t = trainFrame(o), b = [], gl = [], i, k;
    if (t.ramp) { b.push(wedge(2.1, 1.8, 3, t.z0, 0xf3d79a)); var rd = rampDeco(t, 0xe83a4a, 0x1fc4c0, 2.0); b.push.apply(b, rd.b); gl.push.apply(gl, rd.gl); }
    var n = Math.max(1, Math.round(t.bodyLen / 3.0)), sl = t.bodyLen / n, pal = [[0xe83a4a, 0xfff6ea], [0x1fc4c0, 0xfff6ea], [0xffd23a, 0xfff6ea], [0xff5fa0, 0xfff6ea]];
    for (i = 0; i < n; i++) {
      var zc = t.bodyZ0 - sl * (i + 0.5), pl = pal[i % 4], strips = Math.max(3, Math.round(sl / 0.3));
      for (k = 0; k < strips; k++) { var zz = zc - sl / 2 + (k + 0.5) * sl / strips; b.push(B(2.2, 1.64, sl / strips, k % 2 ? pl[1] : pl[0], [0, 0.82, zz])); }
      b.push(B(2.34, 0.16, sl - 0.04, 0x3b2430, [0, 1.72, zc]));
      [-1, 1].forEach(function (s) {
        b.push(B(0.1, 1.2, 0.8, 0x3a8ae8, [s * 1.12, 0.65, zc + 0.6 * 0]), SP(0.07, 4, 3, 0xffd23a, [s * 1.18, 0.65, zc + 0.25]));
        gl.push(hot(B(0.06, 0.4, 0.5, 0xfff0a0, [s * 1.14, 1.2, zc - sl * 0.32]), 1.6));
      });
      b.push(B(2.26, 0.1, sl, 0xf3ece6, [0, 0.05, zc]));
    }
    b.push(B(2.3, 0.14, 0.14, 0xfff6ea, [0, 1.74, t.bodyZ0 - 0.07]));
    return { body: [prep(b, { ao: 0.5, gh: 0.8, crev: 0.2, facets: 0.04 })], glow: [G.merge(gl)] };
  };
  OBS.m_beachball = function () {
    var g = SP(0.8, 12, 9, 0xffffff, [0, 0, 0]), cols = [0xe83a4a, 0xfff6ea, 0x1f9ae8, 0xffd23a, 0x1fc4a0, 0xff8a2a];
    paintFaces(g, function (x, y, z) { if (Math.abs(y) > 0.7) return 0xfff6ea; var a = Math.atan2(z, x); return cols[((Math.floor((a + PI) / (TAU / 6))) % 6 + 6) % 6]; });
    var b = [g, CY(0.08, 0.1, 0.06, 6, 0xffd23a, [0, 0.8, 0]), CY(0.08, 0.1, 0.06, 6, 0xffd23a, [0, -0.8, 0])];
    var m = G.merge(b); G.ao(m, { strength: 0.3, ground: false, crevice: 0 });
    return { body: [m], pivot: true };
  };

  /* ------------------------------------------------ AUTUMN */
  OBS.a_pumpkin = function () {
    var A = lib('autumn'), pm = A.pumpkinFn(1.15, true), s1 = A.pumpkinFn(0.62, true), s2 = A.pumpkinFn(0.5, false), b = [], gl = [], i;
    b.push(pm.body, T3(s1.body, [0.88, 0, 0.3], [0, -0.4, 0]), T3(s2.body, [-0.85, 0, 0.2]));
    gl.push(pm.glow, T3(s1.glow, [0.88, 0, 0.3], [0, -0.4, 0]));
    b.push(CO(0.1, 0.22, 4, 0xfff6ea, [-0.5, 0.11, 0.6], [0, 0, 0], [1, 1, 1]), CO(0.1, 0.22, 4, 0xff9a1a, [-0.38, 0.11, 0.6]), CO(0.1, 0.22, 4, 0xffd23a, [-0.62, 0.11, 0.62]));
    for (i = 0; i < 4; i++) b.push(limb([0.5 + i * 0.15, 0.1, -0.5], [0.4 + i * 0.3, 0.2, -0.7], 0.025, 0.02, 0x4a6a2a, 3));
    return { body: [G.merge(b)], glow: [G.merge(gl)] };
  };
  OBS.a_potion = function () {
    var b = [], gl = [], bub = [], i;
    for (i = 0; i < 14; i++) { var a = i / 14 * TAU; b.push(IC(0.2, 0, 0x4a3a52, [Math.cos(a) * 1.05, 0.08, Math.sin(a) * 1.15], [i, i * 2, 0], [1.3, 0.7, 1.3])); }
    b.push(SP(0.14, 6, 4, 0xf1ece6, [0.9, 0.12, 0.7], undefined, [1, 0.9, 1.1]), B(0.1, 0.07, 0.04, 0x1a1428, [0.85, 0.15, 0.82]), B(0.1, 0.07, 0.04, 0x1a1428, [0.95, 0.15, 0.82]), limb([-0.8, 0.06, 0.75], [-0.4, 0.1, 0.9], 0.04, 0.04, 0xf1ece6, 4));
    for (i = 0; i < 6; i++) { var a2 = i * 1.1; bub.push(hot(SP(0.12 + (i % 3) * 0.04, 6, 4, 0xb6ff4a, [Math.cos(a2) * 0.5, 0.1 + (i % 2) * 0.1, Math.sin(a2) * 0.55]), 2.8)); }
    gl.push(hot(CO(0.06, 0.2, 4, 0x7aff3a, [0.0, 0.1, 0.0]), 2.6));
    return { body: [prep(b, { ao: 0.3, ground: false, crev: 0 })], glow: [G.merge(gl)], bubbles: G.merge(bub), water: [{ kind: 'potion', geom: waterDisc(0, 0, 1.0, 1.1, 0.045, 20, 0, 0.04, 6) }] };
  };
  OBS.a_tombstone = function () {
    var b = [], i, st = 0x8f8a9c;
    b.push(B(1.8, 2.3, 0.5, st, [0, 1.15, 0]), CY(0.9, 0.9, 0.5, 12, st, [0, 2.3, 0], [PI / 2, 0, 0]), B(2.0, 0.34, 0.9, 0x6a6678, [0, 0.17, 0.05]), B(1.9, 0.14, 0.8, 0x7a7688, [0, 0.4, 0.05]));
    b.push(SP(0.5, 6, 3, AUT.moss, [-0.7, 0.4, 0.4], undefined, [1.5, 0.6, 1]), SP(0.4, 6, 3, AUT.moss, [0.8, 2.4, 0.2], undefined, [1.2, 0.5, 1]));
    b.push(B(0.04, 0.9, 0.08, 0x2a2430, [0.5, 1.5, 0.27], [0, 0, 0.2]), B(0.04, 0.5, 0.08, 0x2a2430, [0.56, 1.7, 0.27], [0, 0, -0.5]));
    for (i = 0; i < 6; i++) b.push(CO(0.05, 0.4, 3, 0x6a8a3a, [-0.9 + i * 0.36, 0.25, 0.65], [0.2, i, 0.1]));
    b.push(SP(0.1, 4, 3, 0xc77dff, [-0.4, 0.15, 0.7]), SP(0.1, 4, 3, 0xff9a1a, [0.4, 0.14, 0.72]));
    b.push(SP(0.26, 7, 5, 0xf1ece6, [0.0, 3.0, 0.1], undefined, [1, 0.9, 1]));
    var g = prep(b, { ao: 0.6, gh: 1.0, facets: 0.07, jit: 0.015, seed: 4 });
    return { body: [g], tomb: true };
  };
  OBS.a_cobweb = function () {
    var b = [], gl = [], web = [], i, k, cx = 0, cy = 1.78;
    function tree(s) {
      var rng = U.rand(s > 0 ? 9 : 10);
      b.push(limb([s * 1.2, -0.2, 0], [s * 1.1, 1.5, 0], 0.26, 0.2, AUT.bark, 5), limb([s * 1.1, 1.5, 0], [s * 1.0, 3.0, 0], 0.2, 0.12, AUT.bark, 5));
      b.push(limb([s * 1.1, 1.3, 0], [s * 0.45, 2.1, 0.1], 0.1, 0.05, AUT.bark, 4), limb([s * 1.05, 2.2, 0], [s * 0.5, 2.7, -0.1], 0.08, 0.04, AUT.bark, 4), limb([s * 1.0, 2.8, 0], [s * 1.6, 3.3, 0], 0.08, 0.04, AUT.bark, 4), limb([s * 1.15, 0.8, 0], [s * 1.7, 1.3, 0.1], 0.08, 0.04, AUT.bark, 4));
    }
    tree(-1); tree(1);
    var NS = 14;
    for (i = 0; i < NS; i++) {
      var a = i / NS * TAU, dx = Math.cos(a), dy = Math.sin(a), t = Math.min(1.05 / Math.max(Math.abs(dx), 1e-3), 0.82 / Math.max(Math.abs(dy), 1e-3));
      web.push(bar([cx, cy, 0.0], [cx + dx * t, cy + dy * t, 0.0], 0.03, 0xf2f0ff));
    }
    for (k = 1; k <= 5; k++) {
      var f = k / 5.2;
      for (i = 0; i < NS; i++) {
        var a0 = i / NS * TAU, a1 = (i + 1) / NS * TAU, d0x = Math.cos(a0), d0y = Math.sin(a0), d1x = Math.cos(a1), d1y = Math.sin(a1);
        var t0 = Math.min(1.05 / Math.max(Math.abs(d0x), 1e-3), 0.82 / Math.max(Math.abs(d0y), 1e-3)) * f, t1 = Math.min(1.05 / Math.max(Math.abs(d1x), 1e-3), 0.82 / Math.max(Math.abs(d1y), 1e-3)) * f;
        var mx = (d0x * t0 + d1x * t1) / 2 * 0.93, my = (d0y * t0 + d1y * t1) / 2 * 0.93;
        web.push(bar([cx + d0x * t0, cy + d0y * t0, 0.0], [cx + mx, cy + my, 0.0], 0.022, 0xe8e6fa), bar([cx + mx, cy + my, 0.0], [cx + d1x * t1, cy + d1y * t1, 0.0], 0.022, 0xe8e6fa));
      }
    }
    /* cute spider hanging in the web */
    var sy = 1.55;
    b.push(bar([0, 2.6, 0], [0, sy + 0.3, 0.05], 0.015, 0xf2f0ff), SP(0.26, 7, 5, 0x241a34, [0, sy, 0.05], undefined, [1, 0.85, 1.1]), SP(0.17, 7, 5, 0x2f2442, [0, sy + 0.22, 0.2]));
    for (i = 0; i < 4; i++) [-1, 1].forEach(function (s) { b.push(limb([s * 0.2, sy + 0.05, 0.05], [s * 0.55, sy + 0.25 - i * 0.05, 0.05 + (i - 1.5) * 0.12], 0.03, 0.02, 0x241a34, 3), limb([s * 0.55, sy + 0.25 - i * 0.05, 0.05 + (i - 1.5) * 0.12], [s * 0.7, sy - 0.2 - i * 0.04, 0.05 + (i - 1.5) * 0.16], 0.025, 0.015, 0x241a34, 3)); });
    gl.push(hot(SP(0.06, 5, 4, 0xfff060, [-0.07, sy + 0.28, 0.34]), 3.2), hot(SP(0.06, 5, 4, 0xfff060, [0.07, sy + 0.28, 0.34]), 3.2));
    for (i = 0; i < 3; i++) b.push(SP(0.1, 5, 4, 0xf4f0ff, [-0.7 + i * 0.5, 1.2 + (i % 2) * 0.4, 0.0], undefined, [1, 1.3, 1]));
    var wg = G.merge(web); hot(wg, 1.5);
    return { body: [prep(b, { ao: 0.5, gh: 0.9, crev: 0, facets: 0.06 })], glow: [G.merge(gl)], steady: [wg] };
  };
  OBS.a_hayride = function (o) {
    var t = trainFrame(o), b = [], gl = [], i, k;
    if (t.ramp) { b.push(wedge(2.1, 1.8, 3, t.z0, 0xb8863e)); var rd = rampDeco(t, 0x4a2a22, 0xff9a2a, 2.2); b.push.apply(b, rd.b); gl.push.apply(gl, rd.gl); }
    var n = Math.max(1, Math.round(t.bodyLen / 3.6)), sl = t.bodyLen / n;
    for (i = 0; i < n; i++) {
      var zc = t.bodyZ0 - sl * (i + 0.5);
      b.push(B(2.1, 0.8, sl - 0.2, 0x6a4030, [0, 1.0, zc]), B(2.16, 0.12, sl - 0.16, 0x4a2a22, [0, 0.62, zc]), B(2.14, 0.4, sl - 0.2, AUT.hay, [0, 1.6, zc]), B(2.2, 0.1, sl - 0.1, 0x8a5a3a, [0, 1.42, zc]));
      for (k = 0; k < 6; k++) b.push(B(2.12, 0.05, 0.06, 0x4a2a22, [0, 0.72 + (k % 2) * 0.0 + k * 0.1, zc - sl / 2 + 0.15 + k * 0.0 + 0.0]));
      [-1, 1].forEach(function (s) { [0.8, -0.8].forEach(function (zo) { b.push(CY(0.62, 0.62, 0.14, 12, 0x5a3a2a, [s * 1.15, 0.62, zc + zo * sl / 3.6], [0, 0, PI / 2]), CY(0.16, 0.16, 0.2, 6, 0x2a1a22, [s * 1.2, 0.62, zc + zo * sl / 3.6], [0, 0, PI / 2])); for (k = 0; k < 4; k++) b.push(B(0.1, 1.2, 0.08, 0x4a2a22, [s * 1.23, 0.62, zc + zo * sl / 3.6], [k * PI / 4, 0, 0])); }); });
      for (k = 0; k < 8; k++) b.push(CO(0.06, 0.34, 3, 0xf2cc60, [(k % 2 ? 1 : -1) * 1.07, 1.82, zc + (k - 4) * sl / 9], [0.2 * (k % 3 - 1), k, (k % 2 ? -1 : 1) * 0.5]));
      [-1, 1].forEach(function (s) { b.push(limb([s * 1.08, 1.8, zc + sl / 2 - 0.25], [s * 1.08, 2.4, zc + sl / 2 - 0.25], 0.04, 0.04, 0x2a1a22, 4)); gl.push(hot(SP(0.12, 5, 4, 0xff9a2a, [s * 1.08, 2.5, zc + sl / 2 - 0.25]), 3.0)); });
      b.push(SP(0.2, 6, 4, AUT.pump, [-0.55, 1.95, zc + 0.2], undefined, [1.1, 0.8, 1.1]), SP(0.16, 6, 4, AUT.pump2, [0.6, 1.93, zc - 0.5], undefined, [1.1, 0.8, 1.1]));
      b.push(limb([0, 0.7, zc - sl / 2], [0, 0.8, zc - sl / 2 - 0.35], 0.07, 0.07, 0x2a1a22, 4));
    }
    return { body: [prep(b, { ao: 0.5, gh: 0.8, crev: 0.2, facets: 0.06 })], glow: [G.merge(gl)] };
  };
  OBS.a_pumpkinroll = function () {
    var A = lib('autumn'), body = [], i, fc = [];
    for (i = -3; i <= 3; i++) { var a = i * 0.5; body.push(SP(0.8, 8, 6, i % 2 ? AUT.pump : AUT.pump2, [Math.sin(a) * 0.3, 0, Math.cos(a) * 0.16], undefined, [0.82, 1.0, 0.82])); }
    body.push(SP(0.8, 9, 6, AUT.pump, [0, 0, 0], undefined, [1, 1, 0.95]));
    body.push(CY(0.09, 0.12, 0.3, 5, 0x4a6a2a, [0, 0.0, 0.8], [PI / 2, 0, 0]));
    var g = G.merge(body); G.smooth(g, 60); G.ao(g, { strength: 0.4, ground: false, crevice: 0 });
    var gl = [];
    for (i = 0; i < 3; i++) {
      var faceParts = [], s = 0.95;
      [-1, 1].forEach(function (sd) { faceParts.push(CO(0.14 * s, 0.22 * s, 3, 0xffd04a, [sd * 0.22 * s, 0.12 * s, 0.0], [0, 0, sd * 0.2], [1, 1, 0.3])); });
      faceParts.push(CO(0.07 * s, 0.12 * s, 3, 0xffd04a, [0, -0.02 * s, 0.0], [0, 0, PI], [1, 1, 0.3]));
      for (var q = 0; q < 5; q++) faceParts.push(B(0.11 * s, 0.1 * s, 0.05, 0xffd04a, [(q - 2) * 0.12 * s, -0.2 * s - (q % 2) * 0.07 * s, 0.0]));
      var fg = G.merge(faceParts);
      /* face plane faces +z; lay it on the sphere surface facing the radial direction at angle ang around the roll axis (z) */
      G.transform(fg, [0, 0, 0.0], [0, 0, 0]);
      G.transform(fg, [0, 0.78, 0.0], [-PI / 2, 0, 0]);
      G.transform(fg, [0, 0, 0], [0, 0, i * TAU / 3]);
      gl.push(hot(fg, 3.0));
    }
    return { body: [g], glow: [G.merge(gl)], pivot: true };
  };
  OBS.a_ghost = function () {
    var A = lib('autumn'), g = A.ghost.glow.clone();
    G.transform(g, [0, 0.8, 0], [0, 0, 0], 1.0);
    var fx = G.transform(haloGeom(1.6, 10, [0.18, 0.5, 0.45], [0, 0, 0]), [0, 1.9 + 0.8, 0.5]);
    return { glow: [g], steady: [], fxg: fx, bob: true, steadyGlow: true };
  };

  /* ------------------------------------------------ assembler */
  var _obsCache = {}, _tombVariant = 0;
  function tombTexture(v) {
    var txt = v ? ['BOO', ''] : ['R.I.P.', 'Fun'];
    return textTex('tomb' + v, 256, 256, function (c, w, h) {
      c.clearRect(0, 0, w, h);
      c.textAlign = 'center'; c.fillStyle = '#2a2433'; c.shadowColor = 'rgba(255,255,255,0.35)'; c.shadowOffsetX = 2; c.shadowOffsetY = 2;
      if (v) { c.font = 'bold 96px "Trebuchet MS", system-ui, sans-serif'; c.fillText('BOO', w / 2, h * 0.62); }
      else { c.font = 'bold 62px "Trebuchet MS", system-ui, sans-serif'; c.fillText('R.I.P.', w / 2, h * 0.4); c.font = 'bold 84px "Trebuchet MS", system-ui, sans-serif'; c.fillText('Fun', w / 2, h * 0.75); }
    });
  }
  var _tombMats = {};
  function tombMat(v) {
    if (_tombMats[v]) return _tombMats[v];
    var m = new THREE.MeshLambertMaterial({ map: tombTexture(v), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    return (_tombMats[v] = M.patch(m, { rim: 0 }));
  }

  AW.createObstacle = function (id, opts) {
    opts = opts || {};
    var kind = OBS_KIND[id]; if (!kind) { console.warn('[ArtWorld] unknown obstacle ' + id); id = 'w_present'; kind = 'low'; }
    var season = OBS_SEASON[id.charAt(0)], size = OBS_SIZE[kind] || [2.2, 1.8, 12], w, h, d, rampLen = 0, length, ramp;
    if (kind === 'train') { length = Math.max(6, Math.round((opts.length || 10) * 2) / 2); ramp = opts.ramp !== false && opts.ramp !== 0; w = 2.2; h = 1.8; d = length; rampLen = ramp ? 3 : 0; }
    else { w = size[0]; h = size[1]; d = size[2]; }
    var key = id + '|' + (kind === 'train' ? length + '|' + (ramp ? 1 : 0) : '');
    var spec = _obsCache[key];
    if (!spec) {
      var raw = OBS[id]({ length: length, ramp: ramp, d: d }), out = { pivot: !!raw.pivot, pulse: !!raw.pulse, bob: !!raw.bob, swayGlow: !!raw.swayGlow, tomb: !!raw.tomb, steadyGlow: !!raw.steadyGlow, geoms: {} };
      ['body', 'sway', 'glow', 'steady'].forEach(function (ch) { var l = raw[ch]; if (l && l.length) { var g = l.length > 1 ? G.merge(l) : l[0]; out.geoms[ch] = g; } });
      if (raw.fxg) out.geoms.fx = raw.fxg;
      if (raw.bubbles) out.geoms.bubbles = raw.bubbles;
      if (raw.water) out.water = raw.water.map(function (wt) { return { kind: wt.kind, geom: wt.geom }; });
      var shiftZ = kind === 'roller' ? 0 : -d / 2;
      for (var ch in out.geoms) { if (ch === 'steady' && out.pulse) continue; G.transform(out.geoms[ch], [0, 0, shiftZ]); }
      if (out.water) out.water.forEach(function (wt) { var p = wt.geom.attributes.position.array; for (var i = 2; i < p.length; i += 3) p[i] += shiftZ; });
      _obsCache[key] = spec = out;
    }
    var root = new THREE.Group(); root.name = 'GD.obstacle.' + id;
    var holder = root, pivot = null, meshes = {};
    if (spec.pivot) { pivot = new THREE.Group(); pivot.position.set(0, 0.8, -0.8); root.add(pivot); holder = pivot; }
    function addMesh(ch, geom, mat) {
      var m = new THREE.Mesh(geom, mat); m.castShadow = ch === 'body' || ch === 'sway'; m.receiveShadow = ch === 'body'; m.frustumCulled = false; m.name = ch;
      if (spec.pulse && ch === 'steady') m.position.z = -d / 2;
      holder.add(m); meshes[ch] = m; return m;
    }
    var gm = spec.geoms;
    if (gm.body) addMesh('body', gm.body, chanMat(season, 'body'));
    if (gm.sway) addMesh('sway', gm.sway, chanMat(season, 'sway'));
    if (gm.glow) addMesh('glow', gm.glow, chanMat(season, spec.steadyGlow ? 'steady' : (spec.swayGlow ? 'glowSway' : 'glow')));
    if (gm.steady) addMesh('steady', gm.steady, chanMat(season, 'steady'));
    if (gm.fx) { var fm = addMesh('fx', gm.fx, fxMat(1, 0)); fm.renderOrder = 3; }
    if (gm.bubbles) addMesh('bubbles', gm.bubbles, chanMat(season, 'steady'));
    if (spec.water) spec.water.forEach(function (wt, i) { var wm = new THREE.Mesh(wt.geom, waterMat(wt.kind)); wm.frustumCulled = false; wm.receiveShadow = true; wm.name = 'water'; root.add(wm); meshes['water' + i] = wm; });
    if (spec.tomb) {
      var v = (_tombVariant++) & 1, plane = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), tombMat(v));
      plane.position.set(0, 1.45, -d / 2 + 0.27); plane.renderOrder = 2; plane.frustumCulled = false; root.add(plane); meshes.text = plane;
    }
    /* animations (no allocation) */
    var t = 0, baseGlowY = meshes.glow ? meshes.glow.position.y : 0, phase = Math.random() * 6;
    var O = { object3d: root, kind: kind, w: w, h: h, d: d, rampLen: rampLen, id: id, length: length || 0, meshes: meshes };
    O.update = function (dt, rollDir) {
      t += dt || 0;
      if (pivot && rollDir) pivot.rotation.z -= rollDir * (3 / 0.8) * dt;
      if (spec.pulse && meshes.steady) { var sc = 1 + 0.07 * Math.sin(t * 4 + phase); meshes.steady.scale.set(sc, 1, sc); }
      if (spec.bob && meshes.glow) { var by = 0.1 + 0.1 * Math.sin(t * 2.2 + phase); meshes.glow.position.y = by; if (meshes.fx) meshes.fx.position.y = by; }
      if (id === 'a_potion' && meshes.bubbles) { meshes.bubbles.scale.y = 1 + 0.5 * Math.max(0, Math.sin(t * 3 + phase)); meshes.bubbles.position.y = 0.04 * Math.sin(t * 5); }
    };
    return O;
  };

  /* ============================================================ GATES */
  var GATE_TEXT = { spring: 'Spring is coming… ugh', summer: 'Summer?! Seriously?', autumn: 'Autumn. Finally.', winter: 'Back to Christmas!' };
  var GATE_STYLE = {
    winter: { bg: ['#9c1a38', '#5e0f26'], fg: '#fff3c4', border: '#ffc83d', stroke: '#3a0a18', deco: '*' },
    spring: { bg: ['#6a3f8a', '#3a2358'], fg: '#ffe6f6', border: '#ff79c0', stroke: '#241238', deco: '*' },
    summer: { bg: ['#ff9a2a', '#e8541a'], fg: '#fff9e0', border: '#1fc4c0', stroke: '#7a2a0a', deco: '*' },
    autumn: { bg: ['#3a1f4a', '#1c0f2a'], fg: '#ffb04a', border: '#ff7a1a', stroke: '#0e0616', deco: '*' }
  };
  function bannerTex(toId) {
    return textTex('banner-' + toId, 1024, 256, function (c, w, h) {
      var st = GATE_STYLE[toId] || GATE_STYLE.winter, g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, st.bg[0]); g.addColorStop(1, st.bg[1]);
      function rr(x, y, ww, hh, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + ww, y, x + ww, y + hh, r); c.arcTo(x + ww, y + hh, x, y + hh, r); c.arcTo(x, y + hh, x, y, r); c.arcTo(x, y, x + ww, y, r); c.closePath(); }
      c.clearRect(0, 0, w, h);
      rr(4, 4, w - 8, h - 8, 36); c.fillStyle = g; c.fill();
      c.lineWidth = 10; c.strokeStyle = st.border; c.stroke();
      rr(22, 22, w - 44, h - 44, 24); c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,0.35)'; c.stroke();
      var txt = GATE_TEXT[toId] || '', size = 110;
      c.font = 'bold ' + size + 'px "Trebuchet MS", "Segoe UI", system-ui, sans-serif';
      while (c.measureText(txt).width > w - 110 && size > 40) { size -= 4; c.font = 'bold ' + size + 'px "Trebuchet MS", "Segoe UI", system-ui, sans-serif'; }
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineJoin = 'round'; c.lineWidth = 14; c.strokeStyle = st.stroke; c.strokeText(txt, w / 2, h / 2 + 6);
      c.fillStyle = st.fg; c.fillText(txt, w / 2, h / 2 + 6);
    });
  }
  var _bannerMats = {};
  function bannerMat(toId) {
    if (_bannerMats[toId]) return _bannerMats[toId];
    var m = new THREE.MeshBasicMaterial({ map: bannerTex(toId), side: THREE.DoubleSide, alphaTest: 0.4 });
    m.color.setRGB(1.25, 1.25, 1.25);
    return (_bannerMats[toId] = M.patch(m, { sway: 0.22 }));
  }
  var GATE_BANNER_Y = 7.2;     // banner centre; lowest point of its sag is ~6.0 m, above the chase camera
  var _gateGeoms = {};
  function gateGeoms(toId) {
    if (_gateGeoms[toId]) return _gateGeoms[toId];
    var b = [], sw = [], gl = [], i, k, rng = U.rand(toId.length * 97 + toId.charCodeAt(0)), PW = 4.55, TOP = 8.6;
    if (toId === 'winter') {
      [-1, 1].forEach(function (s) {
        for (i = 0; i < 12; i++) b.push(CY(0.32, 0.32, 0.5, 8, i % 2 ? 0xf8f2f2 : 0xe0243c, [s * PW, 0.25 + i * 0.48, 0]));
        b.push(SP(0.5, 8, 6, 0xe0243c, [s * PW, TOP + 0.35, 0]), CY(0.5, 0.45, 0.2, 8, 0xf6f0f0, [s * PW, TOP + 0.1, 0]), CY(0.5, 0.55, 0.3, 8, 0x3b2430, [s * PW, 0.1, 0]));
        for (i = 0; i < 4; i++) b.push(SP(0.34, 5, 3, 0xf3f7ff, [s * (PW + 0.1) + (i - 1.5) * 0.18, 0.12, 0.3 * (i % 2)], undefined, [1.2, 0.6, 1.2]));
      });
      b.push(B(2 * PW + 0.6, 0.8, 0.9, 0x1b6b4a, [0, TOP - 0.1, 0]), B(2 * PW, 0.4, 0.95, 0x2a8a5a, [0, TOP + 0.35, 0]));
      for (i = 0; i < 14; i++) { var x = -PW + 0.3 + i * (2 * PW - 0.6) / 13; sw.push(CO(0.3, 0.7, 5, i % 2 ? 0x1f7a4d : 0x2a8a5a, [x, TOP + 0.55, 0.0], [0, i, 0.3 * (i % 3 - 1)]), CO(0.28, 0.5, 5, 0x1f7a4d, [x, TOP - 0.7, 0.2], [PI, i, 0.2])); }
      for (i = 0; i < 12; i++) b.push(SP(0.18, 5, 3, 0xf3f7ff, [-PW + 0.5 + i * 0.75, TOP + 0.82, 0], undefined, [1.3, 0.6, 1.0]));
      for (i = 0; i < 11; i++) gl.push(hot(IC(0.2, 0, [0xff3a55, 0xffc83d, 0x59b8ff, 0xc77dff][i % 4], [-PW + 0.6 + i * 0.82, TOP - 0.55 - (i % 2) * 0.25, 0.5]), 3.0));
      for (i = 0; i < 26; i++) gl.push(hot(CO(0.08, 0.17, 3, WINCOLS[i % 5], [-PW + 0.2 + i * (2 * PW - 0.4) / 25, TOP - 0.6 - Math.sin(i / 25 * PI) * 0.35 * 0, 0.52]), 3.2));
      gl.push(hot(IC(0.8, 0, 0xffe27a, [0, TOP + 1.25, 0], [0.4, 0.2, 0.3], [1, 1.35, 0.5]), 4.0));
      for (i = 0; i < 5; i++) { var a = i / 5 * TAU; gl.push(hot(CO(0.22, 0.9, 4, 0xffd27a, [Math.sin(a) * 0.55, TOP + 1.25 + Math.cos(a) * 0.55, 0], [0, 0, -a], [1, 1, 0.5]), 3.0)); }
    } else if (toId === 'spring') {
      var Ls = lib('spring');
      [-1, 1].forEach(function (s) {
        b.push(limb([s * PW, -0.3, 0], [s * (PW - 0.15), 2.6, 0.1], 0.5, 0.38, 0x4a2f45, 6), limb([s * (PW - 0.15), 2.6, 0.1], [s * (PW + 0.1), TOP, 0], 0.38, 0.3, 0x4a2f45, 6));
        for (i = 0; i < 7; i++) sw.push(SP(0.3 + (i % 3) * 0.06, 5, 3, i % 2 ? 0x4aae52 : 0x3f9a45, [s * PW + Math.sin(i * 2) * 0.4, 0.6 + i * 0.7, 0.4 * Math.cos(i * 1.7)], undefined, [1, 0.8, 1]));
        b.push(SP(0.5, 6, 4, 0x6a8a5a, [s * (PW + 0.9), 0.15, 0.4], undefined, [1.2, 0.7, 1]));
      });
      b.push(limb([-PW - 0.1, TOP - 0.2, 0], [0, TOP + 0.9, 0], 0.3, 0.25, 0x4a2f45, 5), limb([PW + 0.1, TOP - 0.2, 0], [0, TOP + 0.9, 0], 0.3, 0.25, 0x4a2f45, 5));
      for (i = 0; i < 14; i++) { var f = i / 13, x2 = -PW + f * 2 * PW, y = TOP + 0.1 + Math.sin(f * PI) * 0.8; sw.push(SP(0.3, 5, 3, 0x4aae52, [x2, y, 0.05], undefined, [1.5, 0.5, 1])); }
      var cols = SPRCOLS;
      for (i = 0; i < 9; i++) {
        var f2 = (i + 0.5) / 9, x3 = -PW + 0.3 + f2 * (2 * PW - 0.6), y3 = TOP + 0.35 + Math.sin(f2 * PI) * 0.85;
        var hd = Ls.flowerHeadFn(cols[i % 5], 0.5 + (i % 3) * 0.12, i === 4, 1.0);
        gl.push(T3(hd.glowSway.clone(), [x3, y3, 0.25], [0, 0, 0])); if (hd.sway) sw.push(T3(hd.sway.clone(), [x3, y3, 0.25], [0, 0, 0]));
      }
      for (i = 0; i < 16; i++) { var xw = -PW + 0.4 + i * (2 * PW - 0.8) / 15; for (k = 0; k < 3; k++) gl.push(hot(SP(0.1 - k * 0.015, 5, 3, [0xb48aff, 0xd6a8ff, 0x9a6aef][(i + k) % 3], [xw, TOP - 0.55 - k * 0.22, 0.3 + (i % 2) * 0.05], undefined, [1, 1.3, 1]), 1.15)); }
    } else if (toId === 'summer') {
      [-1, 1].forEach(function (s, kk) {
        var bd = SP(1, 8, 6, 0xffffff, [0, 0, 0], undefined, [0.55, 2.7, 0.12]); var c1 = [0xe83a4a, 0x1fc4c0][kk];
        paintFaces(bd, function (x, y, z) { return Math.abs(x) < 0.1 ? 0xfff6ea : c1; }); G.transform(bd, [s * PW, 2.8, 0], [0, 0, s * -0.05]); b.push(bd);
        b.push(limb([s * PW, -0.2, -0.2], [s * PW, TOP - 0.2, -0.2], 0.2, 0.18, 0x8a5a3a, 6), CY(0.4, 0.5, 0.3, 7, 0xe8c070, [s * PW, 0.0, 0]));
        for (i = 0; i < 5; i++) b.push(SP(0.25, 5, 3, [0xe83a4a, 0xffd23a, 0x1fc4c0, 0xff8a2a, 0xff5fa0][i], [s * (PW + 0.9) + Math.cos(i) * 0.25, 0.25, 0.4 + Math.sin(i) * 0.3]));
      });
      b.push(CY(0.38, 0.38, 2 * PW + 1.0, 8, 0x9a6a3a, [0, TOP + 0.1, 0], [0, 0, PI / 2]));
      for (i = 0; i < 12; i++) b.push(TO(0.4, 0.05, 3, 8, 0x6a4a2a, [-PW - 0.2 + i * 0.85, TOP + 0.1, 0], [0, PI / 2, 0]));
      for (i = 0; i < 12; i++) { var a3 = i / 12 * PI, lf = SP(1, 5, 3, i % 2 ? 0x2fae5a : 0x58cf5a, [0, 0, 0], undefined, [0.3, 0.05, 1.5]); G.transform(lf, [0, 0, 1.4], [0.35, 0, 0]); G.transform(lf, [0, 0, 0], [0, (i / 12 - 0.5) * 0.9 + (i % 2) * 0.1, (i % 2 ? 1 : -1) * 0.3]); G.transform(lf, [-PW + 0.6 + i * 0.7, TOP + 0.4, 0.0]); sw.push(lf); }
      for (i = 0; i < 24; i++) { var f3 = i / 23; sw.push(CO(0.2, 0.42, 3, [0xe83a4a, 0xffd23a, 0x1fc4c0, 0xff5fa0, 0xff8a2a][i % 5], [-PW + f3 * 2 * PW, TOP - 0.45 - Math.sin(f3 * PI) * 0.45, 0.45], [PI, 0, 0], [1, 1, 0.25])); }
      for (i = 0; i < 4; i++) { var xb = -PW + 1.1 + i * 2.5; b.push(SP(0.42, 8, 6, 0xffffff, [xb, TOP + 0.95, 0.1])); paintFaces(b[b.length - 1], function (x, y, z) { var a = Math.atan2(z, x - xb); return [0xe83a4a, 0xfff6ea, 0x1f9ae8, 0xffd23a, 0x1fc4a0, 0xff8a2a][((Math.floor((a + PI) / (TAU / 6))) % 6 + 6) % 6]; }); }
      for (i = 0; i < 5; i++) gl.push(hot(SP(0.14, 5, 4, 0xffe27a, [-PW + 0.5 + i * 2.1, TOP - 0.2, 0.55], undefined, [1, 1.3, 1]), 3.0));
    } else {
      var Au = lib('autumn');
      [-1, 1].forEach(function (s) {
        b.push(limb([s * PW, -0.3, 0], [s * (PW - 0.1), 2.6, 0.1], 0.5, 0.4, 0x3a2535, 6), limb([s * (PW - 0.1), 2.6, 0.1], [s * (PW + 0.05), TOP, 0], 0.4, 0.32, 0x3a2535, 6), CY(0.7, 0.8, 0.4, 6, 0x2a1a30, [s * PW, 0.0, 0]), CY(0.6, 0.5, 0.25, 6, 0x2a1a30, [s * PW, TOP, 0]));
        var pm = Au.pumpkinFn(1.0, true); b.push(T3(pm.body.clone(), [s * PW, TOP + 0.1, 0.1], [0, s * -0.3, 0])); gl.push(T3(pm.glow.clone(), [s * PW, TOP + 0.1, 0.1], [0, s * -0.3, 0]));
        for (i = 0; i < 3; i++) { var pp = Au.pumpkinFn(0.6 + i * 0.1, i !== 1); b.push(T3(pp.body.clone(), [s * (PW + 0.9 + i * 0.1), 0.0, 0.3 + i * 0.5], [0, i, 0])); if (pp.glow) gl.push(T3(pp.glow.clone(), [s * (PW + 0.9 + i * 0.1), 0.0, 0.3 + i * 0.5], [0, i, 0])); }
      });
      b.push(limb([-PW, TOP - 0.1, 0], [-PW * 0.5, TOP + 0.8, 0], 0.3, 0.25, 0x3a2535, 5), limb([-PW * 0.5, TOP + 0.8, 0], [0, TOP + 0.3, 0], 0.25, 0.2, 0x3a2535, 5), limb([PW, TOP - 0.1, 0], [PW * 0.5, TOP + 0.8, 0], 0.3, 0.25, 0x3a2535, 5), limb([PW * 0.5, TOP + 0.8, 0], [0, TOP + 0.3, 0], 0.25, 0.2, 0x3a2535, 5));
      b.push(B(2 * PW, 0.5, 0.6, 0x2a1a30, [0, TOP - 0.2, 0]));
      for (i = 0; i < 9; i += 2) { var bx = -PW + 0.5 + i * 1.0; b.push(SP(0.1, 4, 3, 0x120a18, [bx, TOP - 0.6, 0.3], undefined, [1, 1.2, 1]), CO(0.12, 0.26, 3, 0x120a18, [bx - 0.15, TOP - 0.58, 0.3], [0, 0, 1.2], [1, 1, 0.3]), CO(0.12, 0.26, 3, 0x120a18, [bx + 0.15, TOP - 0.58, 0.3], [0, 0, -1.2], [1, 1, 0.3])); }
      for (i = 0; i < 9; i++) gl.push(hot(SP(0.2, 5, 4, i % 2 ? 0xff8a2a : 0xffd04a, [-PW + 0.7 + i * 0.95, TOP - 1.0 - Math.sin(i / 8 * PI) * 0.0 + (i % 2) * 0.15, 0.55], undefined, [1, 1.25, 1]), 3.0));
      for (i = 0; i < 9; i++) b.push(bar([-PW + 0.2 + i * 0.99, TOP - 0.4, 0.5], [-PW + 0.7 + i * 0.95, TOP - 0.85, 0.55], 0.025, 0x2a1830));
      for (k = 0; k < 2; k++) { var sx2 = k ? PW : -PW; for (i = 1; i < 5; i++) b.push(bar([sx2, TOP - 0.5, 0.35], [sx2 - (k ? 1 : -1) * i * 0.45, TOP - 0.5 - i * 0.18, 0.35], 0.03, 0xe9e6fa)); }
    }
    var out = { body: prep(b, { ao: 0.55, gh: 1.5, crev: 0.2, facets: 0.06 }), sway: sw.length ? G.merge(sw) : null, glow: gl.length ? G.merge(gl) : null };
    return (_gateGeoms[toId] = out);
  }
  var _bannerGeom = null;
  function bannerGeom() {
    if (_bannerGeom) return _bannerGeom;
    var g = new THREE.PlaneGeometry(7.6, 1.9, 18, 4), p = g.attributes.position;
    for (var i = 0; i < p.count; i++) { var x = p.getX(i); p.setY(i, p.getY(i) - 0.28 * (1 - (x / 3.8) * (x / 3.8))); p.setZ(i, 0.05 * Math.cos(x * 0.9)); }
    g.computeVertexNormals(); g.userData.shared = true;
    return (_bannerGeom = g);
  }
  AW.createGate = function (fromId, toId) {
    toId = SEASONS[toId] ? toId : 'winter';
    var gg = gateGeoms(toId), grp = new THREE.Group(); grp.name = 'GD.gate.' + toId;
    var mb = new THREE.Mesh(gg.body, chanMat(toId, 'body')); mb.castShadow = true; mb.frustumCulled = false; grp.add(mb);
    if (gg.sway) { var ms = new THREE.Mesh(gg.sway, chanMat(toId, 'sway')); ms.frustumCulled = false; grp.add(ms); }
    if (gg.glow) { var mg = new THREE.Mesh(gg.glow, chanMat(toId, 'glowSway')); mg.frustumCulled = false; grp.add(mg); }
    var ban = new THREE.Mesh(bannerGeom(), bannerMat(toId)); ban.position.set(0, GATE_BANNER_Y, 0.55); ban.frustumCulled = false; ban.name = 'banner'; grp.add(ban);
    var rope = G.merge([bar([-3.6, 8.1, 0.5], [-3.7, GATE_BANNER_Y + 0.75, 0.55], 0.04, 0xe8d8b0), bar([3.6, 8.1, 0.5], [3.7, GATE_BANNER_Y + 0.75, 0.55], 0.04, 0xe8d8b0)]);
    var mr = new THREE.Mesh(rope, chanMat(toId, 'body')); mr.frustumCulled = false; mr.userData.own = true; grp.add(mr);
    var G_ = { object3d: grp, from: fromId, to: toId, text: GATE_TEXT[toId] };
    G_.update = function (dt) { };
    return G_;
  };

  /* ============================================================ DANCE STAGE
   * Floor z in [-12, +12] (24 m), 14 m wide, origin at the centre (Florence's spot). Dressed identically at both ends so it works whichever way the camera looks.
   * Everything pulses on D.update(dt, beat): neon tiles (shader), glow emissive, woofers, sweeping spotlight cones, a spinning mirror ball with moving light spots. */
  var FLOOR_VS = [
    'varying vec2 vP; varying vec3 vW;',
    '#include <fog_pars_vertex>',
    'void main() {',
    '  vP = position.xz;',
    '  vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  #include <fog_vertex>',
    '}'
  ].join('\n');
  var FLOOR_FS = [
    'uniform float uBeat; uniform float uTime; uniform float uKick;',
    'varying vec2 vP;',
    '#include <fog_pars_fragment>',
    'float hs( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }',
    'vec3 pal( float h ) { return 0.5 + 0.5 * cos( 6.2831 * ( h + vec3( 0.0, 0.33, 0.67 ) ) ); }',
    'void main() {',
    '  vec2 c = floor( vP ); vec2 f = fract( vP ) - 0.5;',
    '  float r = hs( c );',
    '  float chase = 0.5 + 0.5 * sin( uBeat * 3.1416 * 0.5 + ( c.x + c.y ) * 0.9 );',
    '  float pulse = mix( 0.28, 1.0, chase ) * ( 0.7 + 0.5 * uKick ) * ( 0.6 + 0.4 * sin( uBeat * 6.2831 * 0.25 + r * 20.0 ) );',
    '  vec3 base = pal( r * 0.65 + 0.82 + uBeat * 0.02 );',
    '  float edge = smoothstep( 0.5, 0.44, max( abs( f.x ), abs( f.y ) ) );',
    '  vec3 col = base * pulse * 1.7 * edge + base * 0.05;',
    '  col += base * smoothstep( 0.46, 0.5, max( abs( f.x ), abs( f.y ) ) ) * 0.2;',
    '  for ( int i = 0; i < 6; i++ ) {',
    '    float k = float( i );',
    '    float a = uTime * ( 0.35 + 0.05 * k ) + k * 1.05;',
    '    vec2 sp = vec2( cos( a ) * ( 3.0 + 1.4 * sin( k * 2.0 ) ), 1.0 + sin( a * 1.2 + k ) * 6.0 );',
    '    float d = length( vP - sp );',
    '    col += vec3( 1.0, 0.95, 0.85 ) * smoothstep( 0.9, 0.2, d ) * 2.2;',
    '  }',
    '  col *= smoothstep( 8.0, 5.8, abs( vP.x ) );',
    '  gl_FragColor = vec4( col, 1.0 );',
    '  #include <fog_fragment>',
    '}'
  ].join('\n');
  var _floorMat = null, _floorU = null;
  function floorMat() {
    if (_floorMat) return _floorMat;
    _floorU = { uBeat: { value: 0 }, uTime: GD.uniforms.time, uKick: { value: 0 } };
    return (_floorMat = shaderMat({ vs: FLOOR_VS, fs: FLOOR_FS, fog: false, uniforms: _floorU }));
  }
  /* open cone (apex at origin, widening toward -Y) with vertex colours fading from the apex colour to black */
  function coneBeam(len, r, seg, col) {
    var pos = [], c = [], i;
    for (i = 0; i < seg; i++) {
      var a0 = i / seg * TAU, a1 = (i + 1) / seg * TAU;
      pos.push(0, 0, 0, Math.cos(a0) * r, -len, Math.sin(a0) * r, Math.cos(a1) * r, -len, Math.sin(a1) * r);
      c.push(col[0], col[1], col[2], 0, 0, 0, 0, 0, 0);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c), 3));
    return g;
  }

  AW.createDanceStage = function () {
    var grp = new THREE.Group(); grp.name = 'GD.danceStage';
    var b = [], gl = [], sw = [], i, k, rng = U.rand(2112);
    var NEON = [0xff2fa8, 0x2fe0ff, 0xb44aff, 0xffa02f, 0x6aff7a];
    /* floor */
    var fg = new THREE.PlaneGeometry(14, 28, 4, 14); fg.rotateX(-PI / 2); fg.translate(0, 0.03, 2);
    var fm = new THREE.Mesh(fg, floorMat()); fm.receiveShadow = true; fm.frustumCulled = false; fm.name = 'floor'; grp.add(fm);
    /* dark gloss ground all around the dance floor */
    b.push(G.ground(120, 120, 0x1a1030, 24, 8, [0, -0.24, 60]));
    /* plinth + neon edge */
    b.push(B(14.8, 0.3, 28.8, 0x1a1030, [0, -0.13, 2]), B(15.2, 0.12, 29.2, 0x2a1840, [0, -0.2, 2]));
    [-1, 1].forEach(function (zs, q) { gl.push(hot(B(14.6, 0.08, 0.14, NEON[q], [0, 0.05, 2 + zs * 14.2]), 3.0)); });
    [-1, 1].forEach(function (s, q) { gl.push(hot(B(0.14, 0.08, 28.4, NEON[q + 2], [s * 7.3, 0.05, 2]), 3.0)); });
    /* truss arches + stacks at both ends */
    [-1, 1].forEach(function (zs) {
      var z = zs * 12.6;
      [-1, 1].forEach(function (s) {
        b.push(B(0.5, 9.6, 0.5, 0x2a2438, [s * 7.4, 4.8, z]), B(0.9, 0.5, 0.9, 0x120c1c, [s * 7.4, 0.25, z]));
        for (i = 0; i < 9; i++) b.push(B(0.12, 0.7, 0.12, 0x3a3250, [s * 7.4 + (i % 2 ? 0.2 : -0.2), 0.9 + i, z], [0, 0, (i % 2 ? 1 : -1) * 0.3]));
        /* speaker stack */
        b.push(B(1.6, 2.4, 1.4, 0x15101f, [s * 6.2, 1.2, z - zs * 0.2]), B(1.5, 0.2, 1.3, 0x2a2438, [s * 6.2, 2.5, z - zs * 0.2]));
        gl.push(hot(B(0.5, 0.06, 0.04, NEON[(zs + 1 + (s + 1)) % 5], [s * 6.2, 2.28, z - zs * 0.2 - zs * 0.72]), 3));
      });
      b.push(B(15.2, 0.5, 0.6, 0x2a2438, [0, 9.6, z]), B(15.2, 0.14, 0.14, 0x3a3250, [0, 9.0, z]));
      b.push(B(14.6, 8.8, 0.2, 0x2a1240, [0, 4.4, z + zs * 0.8]));
      for (i = 0; i < 14; i++) b.push(B(0.42, 8.8, 0.16, i % 2 ? 0x3a1a58 : 0x24103a, [-6.5 + i * 1.0, 4.4, z + zs * 0.66]));
      for (i = 0; i < 7; i++) gl.push(hot(CY(0.16, 0.2, 0.3, 6, NEON[(i + (zs > 0 ? 2 : 0)) % 5], [-6.0 + i * 2.0, 9.25, z - zs * 0.2]), 3.4));
    });
    /* bunting across the stage */
    [-9, -3, 3, 9].forEach(function (z, q) { for (i = 1; i < 14; i++) { var t = i / 14; sw.push(CO(0.28, 0.6, 3, [0xff2fa8, 0x2fe0ff, 0xffa02f, 0xb44aff, 0xffe02f][(i + q) % 5], [-7.2 + 14.4 * t, 7.5 - Math.sin(t * PI) * 1.0 - 0.3, z], [PI, 0, 0], [1, 1, 0.25])); } b.push(bar([-7.4, 7.5, z], [7.4, 7.5, z], 0.03, 0x2a1830)); });
    /* pumpkin lanterns along the edges (the stage lives in Pumpkin Hollow) */
    var Au = lib('autumn');
    for (i = 0; i < 10; i++) {
      var sd = i % 2 ? 1 : -1, z2 = -10.5 + Math.floor(i / 2) * 5.2, pk = Au.pumpkinFn(0.8, true);
      b.push(T3(pk.body.clone(), [sd * 7.9, 0.0, z2], [0, sd * -1.2, 0])); gl.push(T3(pk.glow.clone(), [sd * 7.9, 0.0, z2], [0, sd * -1.2, 0]));
    }
    /* mirror-ball: hung from the middle of the room */
    var bg = prep(b, { ao: 0.45, gh: 1.2, crev: 0, facets: 0.04 });
    var body = new THREE.Mesh(bg, M.vc({ rim: 0.5, rimColor: 0xff9a50, fog: false })); body.castShadow = true; body.frustumCulled = false; body.name = 'body'; grp.add(body);
    var glowMat = M.vc({ vcGlow: 1, unique: true, fog: false }); glowMat.userData.gd.vcGlow.value = 1;
    var glowM = new THREE.Mesh(G.merge(gl), glowMat); glowM.frustumCulled = false; glowM.name = 'glow'; grp.add(glowM);
    var swm = new THREE.Mesh(G.merge(sw), M.vc({ sway: 0.3, rim: 0.45, rimColor: 0xff9a50, fog: false })); swm.frustumCulled = false; grp.add(swm);
    var ball = SP(1.0, 12, 8, 0xffffff, [0, 0, 0]);
    paintFaces(ball, function (x, y, z) { var h = h2(Math.round(x * 20), Math.round(y * 20) + Math.round(z * 20), 3); return h > 0.8 ? 0xffe0ff : (h > 0.55 ? 0xb8e8ff : (h > 0.3 ? 0xd8d0ff : 0xfff6e6)); });
    var ballMesh = new THREE.Mesh(hot(G.merge([ball, CY(0.06, 0.06, 2.0, 4, 0x9a9ab0, [0, 1.8, 0])]), 1.5), M.vc({ vcGlow: 0.6, rim: 0.9, rimColor: 0xffffff, unique: true }));
    ballMesh.position.set(0, 7.2, 1.0); ballMesh.frustumCulled = false; ballMesh.name = 'discoBall'; grp.add(ballMesh);
    /* light cones from the truss lights */
    var cones = [];
    for (i = 0; i < 6; i++) {
      var zs2 = i < 3 ? -1 : 1, x = -4.5 + (i % 3) * 4.5, c = lc(NEON[(i * 2) % 5]);
      var cm = new THREE.Mesh(coneBeam(11, 1.1, 12, [c.r * 0.34, c.g * 0.34, c.b * 0.34]), fxMat(1, 0, true));
      cm.position.set(x, 9.0, zs2 * 12.2); cm.renderOrder = 3; cm.frustumCulled = false; cm.userData.ph = i * 0.9; cm.userData.zs = zs2; grp.add(cm); cones.push(cm);
    }
    /* woofers pulse */
    var wf = [];
    [-1, 1].forEach(function (zs) { [-1, 1].forEach(function (s) {
      var big = G.merge([CY(0.55, 0.55, 0.12, 12, 0x2a2438, [0, 0.55, 0], [PI / 2, 0, 0]), CY(0.55, 0.55, 0.12, 12, 0x2a2438, [0, -0.45, 0], [PI / 2, 0, 0]), CY(0.28, 0.28, 0.16, 8, 0x4a4468, [0, 0.55, 0.0], [PI / 2, 0, 0]), CY(0.28, 0.28, 0.16, 8, 0x4a4468, [0, -0.45, 0.0], [PI / 2, 0, 0])]);
      var m = new THREE.Mesh(G.merge([big]), M.vc({ rim: 0.3, fog: false })); m.position.set(s * 6.2, 1.5, 12.6 * zs - zs * 0.2 - zs * 0.72); m.frustumCulled = false; grp.add(m); wf.push(m);
    }); });
    var D = { object3d: grp, length: 24, width: 14 };
    var lastBeat = 0;
    D.update = function (dt, beat) {
      beat = beat || 0;
      var fr = beat - Math.floor(beat), kick = Math.exp(-fr * 4.5);
      floorMat(); _floorU.uBeat.value = beat; _floorU.uKick.value = kick;
      glowMat.userData.gd.vcGlow.value = 0.75 + 0.7 * kick;
      ballMesh.rotation.y += (dt || 0.016) * 0.9;
      for (var q = 0; q < wf.length; q++) { var s = 1 + 0.16 * kick; wf[q].scale.set(s, s, 1 + 0.4 * kick); }
      for (q = 0; q < cones.length; q++) {
        var cm = cones[q], ph = cm.userData.ph, sweep = Math.sin(beat * 0.5 + ph);
        cm.rotation.z = sweep * 0.55; cm.rotation.x = cm.userData.zs * (0.45 + 0.25 * Math.sin(beat * 0.25 + ph * 2)) + Math.cos(beat * 0.5 + ph) * 0.2;
        cm.scale.set(1 + 0.3 * kick, 1, 1 + 0.3 * kick);
      }
    };
    D.update(0, 0);
    return D;
  };

  /* ============================================================ FINALE SET: 150 m of the lit-up village (z 0 .. -150) */
  GATE_TEXT.finale = 'Merry Gloomy Christmas!';
  GATE_STYLE.finale = { bg: ['#a81c3c', '#5a0c24'], fg: '#fff3c4', border: '#ffc83d', stroke: '#2a0612', deco: '*' };
  var LANT_VS = [
    'attribute vec4 aS; uniform float uTime; uniform float uScale;',
    'varying float vA; varying float vK;',
    'void main() {',
    '  vec3 p = position; float sp = 0.5 + aS.x * 0.9;',
    '  p.y = mod( aS.y * 26.0 + uTime * sp, 26.0 ); p.x += sin( uTime * 0.4 + aS.z * 20.0 ) * 0.8;',
    '  vA = smoothstep( 0.0, 3.0, p.y ) * smoothstep( 26.0, 20.0, p.y ); vK = aS.w;',
    '  vec4 mvPosition = modelViewMatrix * vec4( p, 1.0 );',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  gl_PointSize = clamp( ( 0.7 + aS.x * 0.5 ) * uScale / max( -mvPosition.z, 0.5 ), 1.0, 40.0 );',
    '}'
  ].join('\n');
  var LANT_FS = [
    'varying float vA; varying float vK;',
    'void main() {',
    '  vec2 c = gl_PointCoord - 0.5; float d = max( abs( c.x ) * 1.1, abs( c.y ) );',
    '  float body = smoothstep( 0.42, 0.3, d ); float glow = pow( max( 0.0, 1.0 - length( c ) * 2.0 ), 2.0 );',
    '  vec3 col = mix( vec3( 1.0, 0.45, 0.12 ), vec3( 1.0, 0.8, 0.3 ), vK ) * ( 1.8 * body + 1.2 * glow );',
    '  gl_FragColor = vec4( col, ( body * 0.9 + glow * 0.5 ) * vA );',
    '}'
  ].join('\n');

  AW.createFinale = function () {
    var grp = new THREE.Group(); grp.name = 'GD.finale';
    var Lw = lib('winter'), gg = gateGeoms('winter'), i, k, rng = U.rand(1225);
    var accB = new Acc(), accS = new Acc(), accG = new Acc();
    [-30, -80, -130].forEach(function (z) { accB.add(gg.body, 0, 0, z, 0, 1); if (gg.sway) accS.add(gg.sway, 0, 0, z, 0, 1); if (gg.glow) accG.add(gg.glow, 0, 0, z, 0, 1); });
    var gl = [], dk = [], zs = [];
    for (var zz0 = -8; zz0 > -150; zz0 -= 10) zs.push(zz0);
    zs.forEach(function (zz, q) {
      var a = [-6.4, 7.4, zz], b = [6.4, 7.4, zz];
      dk.push(bar([a[0], a[1], zz], [b[0], b[1] - 0.0, zz], 0.03, 0x2a1830));
      for (i = 1; i < 10; i++) { var t = i / 10, y = 7.4 - Math.sin(t * PI) * 0.9; gl.push(hot(SP(0.3, 6, 4, [0xe0243c, 0xffc83d, 0xfff3c4, 0xc2185b][(i + q) % 4], [-6.4 + 12.8 * t, y - 0.35, zz], undefined, [1, 1.3, 1]), 3.2)); gl.push(hot(CY(0.08, 0.12, 0.1, 5, 0xffc83d, [-6.4 + 12.8 * t, y - 0.02, zz]), 2.0)); }
      [-1, 1].forEach(function (s) { dk.push(limb([s * 6.4, -0.2, zz], [s * 6.4, 7.5, zz], 0.16, 0.11, 0x6a3a3a, 5)); gl.push(hot(IC(0.3, 0, 0xffc83d, [s * 6.4, 7.8, zz]), 3.6)); });
    });
    accB.add(G.merge(dk), 0, 0, 0, 0, 1); accG.add(G.merge(gl), 0, 0, 0, 0, 1);
    var mb = new THREE.Mesh(accB.build(), chanMat('winter', 'body')); mb.frustumCulled = false; grp.add(mb);
    var ms = new THREE.Mesh(accS.build(), chanMat('winter', 'sway')); ms.frustumCulled = false; grp.add(ms);
    var mgl = new THREE.Mesh(accG.build(), chanMat('winter', 'glowSway')); mgl.frustumCulled = false; grp.add(mgl);
    [-30, -80, -130].forEach(function (zb) { var ban = new THREE.Mesh(bannerGeom(), bannerMat('finale')); ban.position.set(0, GATE_BANNER_Y, zb + 0.55); ban.frustumCulled = false; grp.add(ban); });
    /* the huge tree and two village trees, glowing */
    var accT = new Acc(), accTS = new Acc(), accTG = new Acc(), accTF = new Acc();
    [[0, -168, 1.8], [-17, -60, 1.0], [17, -112, 1.0]].forEach(function (p) {
      var T = Lw.bigTree; accT.add(T.body, p[0], -0.4, p[1], 0, p[2]); accTS.add(T.sway, p[0], -0.4, p[1], 0, p[2]); accTG.add(T.glow, p[0], -0.4, p[1], 0, p[2]); accTF.add(T.fx, p[0], -0.4, p[1], 0, p[2]);
    });
    [[accT, 'body'], [accTS, 'sway'], [accTG, 'glowSway']].forEach(function (e) { var g = e[0].build(); if (!g) return; var m = new THREE.Mesh(g, chanMat('winter', e[1])); m.frustumCulled = false; grp.add(m); });
    var fxg = accTF.build(); if (fxg) { var fxm = new THREE.Mesh(fxg, fxMat(1.2, 0.1)); fxm.renderOrder = 3; fxm.frustumCulled = false; grp.add(fxm); }
    /* light shafts + warm pools along the road */
    var sh = [];
    for (i = 0; i < 10; i++) { var sd = i % 2 ? 1 : -1, sg = shaftGeom(0.8, 3.4, 22, [0.5, 0.34, 0.1], [0, 0, 0], true); sh.push(G.transform(sg, [sd * (7.5 + (i % 3)), 0, -12 - i * 14])); }
    var shm = new THREE.Mesh(G.merge(sh), fxMat(1, 0.15)); shm.renderOrder = 3; shm.frustumCulled = false; grp.add(shm);
    var pools = new Acc(), pg = flatPool(2.4, [1.0, 0.55, 0.15], 0.55);
    zs.forEach(function (zz) { pools.add(pg, -6.4, 0.1, zz, 0, 1.2); pools.add(pg, 6.4, 0.1, zz, 0, 1.2); });
    var pm = new THREE.Mesh(pools.build(), fxMat(1, 0)); pm.renderOrder = 3; pm.frustumCulled = false; grp.add(pm);
    /* rising sky lanterns */
    var N = 220, pos = new Float32Array(N * 3), aS = new Float32Array(N * 4);
    for (i = 0; i < N; i++) { pos[i * 3] = (rng() - 0.5) * 90; pos[i * 3 + 2] = 10 - rng() * 170; aS[i * 4] = rng(); aS[i * 4 + 1] = rng(); aS[i * 4 + 2] = rng(); aS[i * 4 + 3] = rng(); }
    var pgm = new THREE.BufferGeometry(); pgm.setAttribute('position', new THREE.BufferAttribute(pos, 3)); pgm.setAttribute('aS', new THREE.BufferAttribute(aS, 4));
    var lu = { uTime: GD.uniforms.time, uScale: { value: 500 } };
    var lpts = new THREE.Points(pgm, shaderMat({ vs: LANT_VS, fs: LANT_FS, transparent: true, depthWrite: false, additive: true, uniforms: lu }));
    lpts.frustumCulled = false; lpts.renderOrder = 6; var _s2 = new THREE.Vector2();
    lpts.onBeforeRender = function (renderer, scene, camera) { var rt = renderer.getRenderTarget(), h; if (rt) h = rt.height; else { renderer.getDrawingBufferSize(_s2); h = _s2.y; } lu.uScale.value = h * 0.5 / Math.tan(camera.fov * 0.5 * PI / 180); };
    grp.add(lpts);
    var V = { object3d: grp, length: 150, text: GATE_TEXT.finale };
    V.update = function (dt, t) { };
    return V;
  };

  /* ============================================================ API helpers */
  AW.version = '1.0.0';
  AW.obstacleIds = Object.keys(OBS_KIND);
  AW.obstacleKind = function (id) { return OBS_KIND[id]; };
  AW.setEvent = function (name) { SH.event = EVENT_KEY[name] || null; };
})();
