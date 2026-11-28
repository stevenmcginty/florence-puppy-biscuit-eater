/* Florence's Gloom Dash - post.js (J0): GD.post
 *
 *   var P = GD.post.create(renderer, scene, camera [, {hdr:false, msaa:false} (test overrides)]);
 *   P.setTier('low'|'medium'|'high');  P.setSize(w, h, pixelRatio);  P.render(dt);
 *   P.setGrade(g, seconds);  P.lerpGrade(a, b, t);  P.flash(amount, hex);  P.setAberration(x);  P.dispose();
 *
 * Pipeline
 *   low     no composer. The scene is drawn straight to the canvas; every GD material tone-maps (ACES), grades and
 *           sRGB-encodes itself (GD.uniforms.tone = 1). Vignette + flash are two cheap CSS overlay divs (z-index 5).
 *   medium  RenderPass -> half-float linear HDR target -> UnrealBloomPass (quarter-res chain) -> final pass
 *           (ACES + sRGB + grade + vignette + flash), no MSAA, no grain, no aberration.
 *   high    same, but the scene target is a 4x multisampled target (WebGL2), full-res bloom, + film grain,
 *           chromatic aberration and dither.
 *   In the composer tiers GD.uniforms.tone = 0: materials emit raw linear HDR and the final pass does the identical
 *   maths from the same GLSL (GD.glsl.grade), so low / medium / high agree on brightness and colour.
 *
 * Bloom threshold/strength are in LINEAR scene units before tone-mapping: lit surfaces sit around 0.4-1.1, emissive and
 * over-bright (intensity 2-8) colours go well above and bloom. Only the energy above the threshold blooms, with a soft
 * knee, so use thresholds of ~1.1-1.5 (default 1.1 when a grade omits bloom.threshold; the spec example 0.82 also works
 * but lets bright snow glow). Check your grade in the viewer at the high tier.
 * renderer.toneMapping / toneMappingExposure are ignored by GD materials - exposure comes from the grade.
 * Pixel ratio is clamped per tier (low 1.25, medium 1.5, high 2). P.setSize does renderer.setPixelRatio + setSize.
 */
(function () {
  'use strict';
  var THREE = window.THREE, GD = window.GD;
  if (!THREE || !GD) { console.error('[GD.post] needs three.js and core.js first'); return; }
  if (!THREE.EffectComposer || !THREE.UnrealBloomPass || !THREE.ShaderPass || !THREE.RenderPass) {
    console.error('[GD.post] vendor/three-post.js missing - post-processing disabled'); }

  var TIER_CAP = { low: 1.25, medium: 1.5, high: 2 };
  var KEYS = ['exposure', 'contrast', 'saturation', 'tr', 'tg', 'tb', 'sr', 'sg', 'sb', 'hr', 'hg', 'hb', 'vignette', 'grain', 'bs', 'br', 'bt'];

  function newGrade() {
    return { exposure: 1, contrast: 1, saturation: 1, tr: 1, tg: 1, tb: 1, sr: 0, sg: 0, sb: 0, hr: 0, hg: 0, hb: 0, vignette: 0.3, grain: 0.3, bs: 0.6, br: 0.6, bt: 1.1 };
  }
  var DEF = newGrade();

  /* spec grade object -> flat struct (no allocation; missing fields fall back to defaults) */
  function readGrade(g, o) {
    if (!g) { copyGrade(DEF, o); return o; }
    o.exposure = g.exposure !== undefined ? g.exposure : DEF.exposure;
    o.contrast = g.contrast !== undefined ? g.contrast : DEF.contrast;
    o.saturation = g.saturation !== undefined ? g.saturation : DEF.saturation;
    var t = g.tint; o.tr = t ? t[0] : 1; o.tg = t ? t[1] : 1; o.tb = t ? t[2] : 1;
    var s = g.shadows; o.sr = s ? s[0] : 0; o.sg = s ? s[1] : 0; o.sb = s ? s[2] : 0;
    var h = g.highlights; o.hr = h ? h[0] : 0; o.hg = h ? h[1] : 0; o.hb = h ? h[2] : 0;
    o.vignette = g.vignette !== undefined ? g.vignette : DEF.vignette;
    o.grain = g.grain !== undefined ? g.grain : DEF.grain;
    var b = g.bloom;
    o.bs = b && b.strength !== undefined ? b.strength : DEF.bs;
    o.br = b && b.radius !== undefined ? b.radius : DEF.br;
    o.bt = b && b.threshold !== undefined ? b.threshold : DEF.bt;
    return o;
  }
  function copyGrade(a, o) { for (var i = 0; i < KEYS.length; i++) o[KEYS[i]] = a[KEYS[i]]; return o; }
  function mixGrade(a, b, t, o) { for (var i = 0; i < KEYS.length; i++) { var k = KEYS[i]; o[k] = a[k] + (b[k] - a[k]) * t; } return o; }

  /* ---------------------------------------------------------------- shaders */
  var FINAL_VERT = 'varying vec2 vUv;\nvoid main() {\n  vUv = uv;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );\n}';
  var FINAL_FRAG = [
    'uniform sampler2D tDiffuse;',
    'uniform float uVig;', 'uniform float uGrain;', 'uniform float uAberr;', 'uniform float uFlash;', 'uniform float uSeed;',
    'uniform vec2 uRes;', 'uniform vec3 uFlashCol;',
    'varying vec2 vUv;',
    GD.glsl.grade,
    'float gdHash( vec2 p ) {',
    '  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );',
    '  p3 += dot( p3, p3.yzx + 33.33 );',
    '  return fract( ( p3.x + p3.y ) * p3.z );',
    '}',
    'void main() {',
    '  vec2 d = vUv - 0.5;',
    '  vec3 hdr;',
    '  if ( uAberr > 0.0 ) {',
    '    vec2 off = d * dot( d, d ) * uAberr;',
    '    hdr = vec3( texture2D( tDiffuse, vUv + off ).r, texture2D( tDiffuse, vUv ).g, texture2D( tDiffuse, vUv - off ).b );',
    '  } else {',
    '    hdr = texture2D( tDiffuse, vUv ).rgb;',
    '  }',
    '  vec3 c = gdDisplay( hdr );',
    '  float vv = smoothstep( 0.6, 1.5, length( d * 2.0 ) );',
    '  c *= mix( vec3( 1.0 ), vec3( 0.42, 0.38, 0.58 ), uVig * vv );',
    '  if ( uGrain > 0.0 ) {',
    '    float n = gdHash( vUv * uRes + uSeed ) - 0.5;',
    '    c += n * uGrain * 0.09 * ( 1.0 - dot( c, vec3( 0.333 ) ) * 0.7 );',
    '    c += ( gdHash( vUv * uRes + uSeed * 1.7 + 11.0 ) - 0.5 ) * ( 1.0 / 255.0 );',
    '  }',
    '  c += uFlashCol * uFlash;',
    '  gl_FragColor = vec4( clamp( c, 0.0, 1.0 ), 1.0 );',
    '}'
  ].join('\n');

  /* bloom high-pass: soft knee, only the energy ABOVE the threshold goes into the bloom chain (HDR targets);
     LDR fallback keeps the whole texel above the threshold. */
  var HP_FRAG = [
    'uniform sampler2D tDiffuse;', 'uniform float luminosityThreshold;', 'uniform float smoothWidth;', 'uniform float uHDR;',
    'varying vec2 vUv;',
    'void main() {',
    '  vec4 t = texture2D( tDiffuse, vUv );',
    '  float l = dot( t.rgb, vec3( 0.299, 0.587, 0.114 ) );',
    '  float k = max( smoothWidth, 0.001 );',
    '  float soft = clamp( l - luminosityThreshold + k, 0.0, 2.0 * k );',
    '  soft = soft * soft / ( 4.0 * k + 0.0001 );',
    '  float contrib = max( soft, l - luminosityThreshold ) / max( l, 0.0001 );',
    '  if ( uHDR < 0.5 ) contrib = smoothstep( luminosityThreshold, luminosityThreshold + k, l );',
    '  gl_FragColor = vec4( min( t.rgb * contrib, vec3( 8.0 ) ), 1.0 );',
    '}'
  ].join('\n');

  /* can we render into an RGBA16F target? (probe with the real context, then resync three's state cache) */
  function probeHalfFloat(renderer) {
    try {
      if (!renderer.capabilities.isWebGL2) return false;
      if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) return false;
      var gl = renderer.getContext(), tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
      var fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.deleteFramebuffer(fb); gl.deleteTexture(tex);
      renderer.state.reset();
      return ok;
    } catch (e) { return false; }
  }

  /* ---------------------------------------------------------------- create */
  function create(renderer, scene, camera, opts) {
    opts = opts || {};
    var X = GD.uniforms;
    var caps = renderer.capabilities;
    var hdr = opts.hdr === false ? false : probeHalfFloat(renderer);
    var msSamples = caps.isWebGL2 ? Math.min(4, caps.maxSamples || 4) : 0;
    var canMS = msSamples > 1 && opts.msaa !== false;

    var P = {
      scene: scene, camera: camera, tier: 'medium', hdr: hdr, msaa: canMS,
      pixelRatio: 1, width: 1, height: 1, disposed: false
    };

    var tier = 'medium';
    var reqW = 1, reqH = 1, reqPR = 1, pw = 1, ph = 1, sized = false, lastW = -1, lastH = -1, lastPR = -1;
    var cur = newGrade(), from = newGrade(), to = newGrade(), A = newGrade(), B = newGrade();
    var tweening = false, tweenT = 0, tweenDur = 0;
    var flashAmt = 0, flashR = 1, flashG = 1, flashB = 1, timeAcc = 0, aberr = 0.25;
    var composer = null, renderPass = null, bloom = null, finalPass = null, finalMat = null, hpMat = null, tinyRT = null;
    var rtPlain = null, rtMS = null, activeRT = null;
    var overlay = null, ovVig = -1, ovFlash = -1, ovColKey = '';

    /* ---- uniform plumbing (GD.uniforms holds the grade used by every GD material AND the final pass) */
    function applyGrade() {
      var g = cur;
      X.exposure.value = g.exposure; X.contrast.value = g.contrast; X.saturation.value = g.saturation;
      X.tint.value.set(g.tr, g.tg, g.tb); X.shadows.value.set(g.sr, g.sg, g.sb); X.highlights.value.set(g.hr, g.hg, g.hb);
      if (finalMat) {
        var u = finalMat.uniforms;
        u.uVig.value = g.vignette;
        u.uGrain.value = tier === 'high' ? g.grain : 0;
      }
      if (bloom) { bloom.strength = g.bs; bloom.radius = g.br; bloom.threshold = g.bt; }
    }

    /* ---- low tier overlays (vignette + flash) */
    function ensureOverlay() {
      if (overlay || typeof document === 'undefined' || !document.body) return;
      var mk = function (css) { var d = document.createElement('div'); d.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;pointer-events:none;z-index:5;opacity:0;' + css; d.setAttribute('aria-hidden', 'true'); document.body.appendChild(d); return d; };
      overlay = {
        vig: mk('background:radial-gradient(ellipse at 50% 50%,rgba(26,20,48,0) 40%,rgba(26,20,48,0.95) 135%);'),
        flash: mk('background:#fff;')
      };
      ovVig = ovFlash = -1;
    }
    function updateOverlay() {
      if (!overlay) return;
      var v = Math.round(cur.vignette * 100) / 100;
      if (v !== ovVig) { ovVig = v; overlay.vig.style.opacity = String(v); }
      var f = Math.round(flashAmt * 100) / 100;
      if (f !== ovFlash) {
        ovFlash = f; overlay.flash.style.opacity = String(f);
        var k = flashR + ',' + flashG + ',' + flashB;
        if (k !== ovColKey) { ovColKey = k; overlay.flash.style.background = 'rgb(' + Math.round(flashR * 255) + ',' + Math.round(flashG * 255) + ',' + Math.round(flashB * 255) + ')'; }
      }
    }
    function showOverlay(on) {
      if (on) { ensureOverlay(); if (overlay) { overlay.vig.style.display = ''; overlay.flash.style.display = ''; ovVig = ovFlash = -1; } }
      else if (overlay) { overlay.vig.style.display = 'none'; overlay.flash.style.display = 'none'; }
    }

    /* ---- composer (built lazily, first time a non-low tier is requested) */
    function makeRT(ms) {
      var o = {
        minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat,
        type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: true, stencilBuffer: false, encoding: THREE.LinearEncoding
      };
      var rt = ms ? new THREE.WebGLMultisampleRenderTarget(pw, ph, o) : new THREE.WebGLRenderTarget(pw, ph, o);
      if (ms) rt.samples = msSamples;
      rt.texture.generateMipmaps = false;
      rt.texture.name = ms ? 'GD.post.sceneMS' : 'GD.post.scene';
      return rt;
    }
    function ensureComposer() {
      if (composer) return true;
      if (!THREE.EffectComposer || !THREE.UnrealBloomPass || !THREE.ShaderPass || !THREE.RenderPass) return false;
      tinyRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false });   // write buffer; never drawn into
      composer = new THREE.EffectComposer(renderer, tinyRT);
      composer.renderTarget2.dispose();                       // replace the clone with the real (scene) target on activation
      renderPass = new THREE.RenderPass(scene, camera);
      bloom = new THREE.UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.6, 0.82);
      bloom.highPassUniforms.smoothWidth.value = 0.25;
      bloom.highPassUniforms.uHDR = { value: hdr ? 1 : 0 };
      hpMat = new THREE.ShaderMaterial({ uniforms: bloom.highPassUniforms, vertexShader: THREE.LuminosityHighPassShader.vertexShader, fragmentShader: HP_FRAG });
      bloom.materialHighPassFilter.dispose();
      bloom.materialHighPassFilter = hpMat;
      finalMat = new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: null }, uVig: { value: 0.3 }, uGrain: { value: 0 }, uAberr: { value: 0 }, uFlash: { value: 0 }, uSeed: { value: 0 },
          uRes: { value: new THREE.Vector2(1, 1) }, uFlashCol: { value: new THREE.Vector3(1, 1, 1) },
          uGdTone: X.tone, uGdExposure: X.exposure, uGdContrast: X.contrast, uGdSat: X.saturation,
          uGdTint: X.tint, uGdShadows: X.shadows, uGdHighlights: X.highlights
        },
        vertexShader: FINAL_VERT, fragmentShader: FINAL_FRAG, depthTest: false, depthWrite: false
      });
      finalPass = new THREE.ShaderPass(finalMat);
      finalPass.needsSwap = false;                            // keep the scene target as the permanent read buffer
      composer.addPass(renderPass); composer.addPass(bloom); composer.addPass(finalPass);
      rtPlain = makeRT(false);
      rtMS = canMS ? makeRT(true) : null;
      return true;
    }
    function activateRT(rt) {
      activeRT = rt;
      composer.renderTarget2 = rt; composer.readBuffer = rt; composer.writeBuffer = composer.renderTarget1;
    }
    function freeTargets() {
      if (!composer) return;
      rtPlain.dispose(); if (rtMS) rtMS.dispose(); bloom.dispose();
    }

    /* ---- sizing */
    function applySize() {
      if (!sized) return;
      var pr = Math.min(reqPR, TIER_CAP[tier]);
      P.pixelRatio = pr; P.width = reqW; P.height = reqH;
      if (pr !== lastPR || reqW !== lastW || reqH !== lastH) {          // never touch the canvas if nothing changed (it would clear)
        lastPR = pr; lastW = reqW; lastH = reqH;
        renderer.setPixelRatio(pr);
        renderer.setSize(reqW, reqH);
      }
      pw = Math.max(1, Math.floor(reqW * pr)); ph = Math.max(1, Math.floor(reqH * pr));
      if (!composer) return;
      rtPlain.setSize(pw, ph); if (rtMS) rtMS.setSize(pw, ph);
      var bs = tier === 'high' ? 1 : 0.5;
      bloom.setSize(Math.max(2, Math.floor(pw * bs)), Math.max(2, Math.floor(ph * bs)));
      finalMat.uniforms.uRes.value.set(pw, ph);
    }

    /* ---- public API */
    P.setSize = function (w, h, pixelRatio) {
      reqW = Math.max(1, w | 0); reqH = Math.max(1, h | 0); reqPR = pixelRatio > 0 ? pixelRatio : 1;
      sized = true;
      applySize();
    };

    P.setTier = function (t) {
      if (P.disposed) return tier;
      if (t !== 'low' && t !== 'medium' && t !== 'high') t = 'medium';
      if (t !== 'low' && !ensureComposer()) t = 'low';        // no vendor/three-post.js -> fall back to plain rendering
      tier = P.tier = t;
      if (t === 'low') {
        freeTargets();
        activeRT = null;
        X.tone.value = 1;
        showOverlay(true);
      } else {
        activateRT(t === 'high' && canMS ? rtMS : rtPlain);
        if (activeRT === rtMS) rtPlain.dispose(); else if (rtMS) rtMS.dispose();
        X.tone.value = 0;
        showOverlay(false);
        finalMat.uniforms.uAberr.value = t === 'high' ? aberr * 0.035 : 0;
      }
      applySize();
      applyGrade();
      return tier;
    };

    P.setGrade = function (g, seconds) {
      readGrade(g, to);
      if (!(seconds > 0)) { copyGrade(to, cur); tweening = false; applyGrade(); return; }
      copyGrade(cur, from); tweenT = 0; tweenDur = seconds; tweening = true;
    };
    P.lerpGrade = function (a, b, t) {
      readGrade(a, A); readGrade(b, B);
      mixGrade(A, B, t < 0 ? 0 : (t > 1 ? 1 : t), cur);
      tweening = false;
      applyGrade();
    };
    P.getGrade = function () { return cur; };

    P.flash = function (amount, colorHex) {
      if (amount > flashAmt) flashAmt = amount > 1 ? 1 : amount;
      if (colorHex !== undefined) { var c = GD.util.colorRaw(colorHex); flashR = c.r; flashG = c.g; flashB = c.b; }
      else { flashR = flashG = flashB = 1; }
    };
    P.setAberration = function (x) {
      aberr = x < 0 ? 0 : x;
      if (finalMat) finalMat.uniforms.uAberr.value = tier === 'high' ? aberr * 0.035 : 0;
    };

    P.render = function (dt) {
      if (P.disposed) return;
      dt = dt > 0 ? (dt > 0.25 ? 0.25 : dt) : 1 / 60;
      timeAcc += dt;
      if (tweening) {
        tweenT += dt;
        var k = tweenT >= tweenDur ? 1 : GD.util.smooth(tweenT / tweenDur);
        mixGrade(from, to, k, cur);
        if (k >= 1) tweening = false;
        applyGrade();
      }
      if (flashAmt > 0) { flashAmt *= Math.exp(-dt * 6.5); if (flashAmt < 0.004) flashAmt = 0; }

      if (tier === 'low' || !composer) {
        X.tone.value = 1;
        renderer.render(P.scene, P.camera);
        updateOverlay();
        return;
      }
      X.tone.value = 0;
      renderPass.scene = P.scene; renderPass.camera = P.camera;
      var u = finalMat.uniforms;
      u.uFlash.value = flashAmt; u.uFlashCol.value.set(flashR, flashG, flashB);
      u.uSeed.value = (timeAcc * 61.0) % 997.0;
      composer.render(dt);
    };

    P.info = function () {
      return { tier: tier, hdr: hdr, msaa: canMS && tier === 'high', pixelRatio: P.pixelRatio, target: [pw, ph], composer: !!composer };
    };

    P.dispose = function () {
      if (P.disposed) return;
      P.disposed = true;
      if (composer) {
        freeTargets();
        [bloom.materialCopy, bloom.compositeMaterial, bloom.basic, hpMat, finalMat].forEach(function (m) { if (m) m.dispose(); });
        bloom.separableBlurMaterials.forEach(function (m) { m.dispose(); });
        tinyRT.dispose();
        if (finalPass.fsQuad && finalPass.fsQuad.dispose) finalPass.fsQuad.dispose();
        composer = null;
      }
      if (overlay) { overlay.vig.remove(); overlay.flash.remove(); overlay = null; }
      X.tone.value = 1;
    };

    // defaults: medium look, spec default grade
    copyGrade(DEF, cur); copyGrade(DEF, to);
    P.setTier('medium');
    return P;
  }

  GD.post = { create: create, version: 1, tierCaps: TIER_CAP };
})();
