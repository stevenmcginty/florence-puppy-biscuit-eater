/* Holiday Party - chars.js
 * Party.Chars: the three party stars, drawn in code (bold-outline flat cartoon, skeleton animation).
 *  Chars.info.{lily,billy,florence} = { name, blurb, color }
 *  Chars.draw(ctx, id, x, y, scale, pose)       x,y = the point between the feet; ~200 px tall at scale 1
 *  Chars.portrait(ctx, id, x, y, size, pose)    head and shoulders; x,y = CENTRE of a size x size box (clipped to it)
 *  Chars.headAnchor(id, x, y, scale, pose)      -> { x, y, r } face centre and radius, matching draw()
 *  pose = { move, t, facing (1 right / -1 left), mask (canvas over the face) }
 *  moves: idle dance1 dance2 dance3 dance4 dance5 freeze run scared sooty cheer carry boo
 *         (dance1 shake, dance2 spin, dance3 jump, dance4 wiggle, dance5 flap)
 *
 * How it works: pose() turns (character, move, t) into joint angles in one scratch object J,
 * solve() turns those into hip / neck / head positions (G), then draw() paints the parts
 * (legs, torso, head, arms) with canvas paths. headAnchor() runs the same pose() + solve(),
 * so it always matches draw(). No allocations per call apart from headAnchor's result object.
 * Personality lives in the timing: Lily = springy sine bounces, Billy = loose out-of-phase
 * wobble, Florence = stiff stepped "tick" moves and one small eyebrow lift.
 */
(function () {
  'use strict';

  var PI = Math.PI, TAU = PI * 2, sin = Math.sin, cos = Math.cos, abs = Math.abs;
  var min = Math.min, max = Math.max, floor = Math.floor;
  var INK = '#2B1B2E';
  var LW = 4.2; // outline width at scale 1 (local units)

  var info = {
    lily: { name: 'Lily', blurb: 'Very pink, loves kittens and is really, really nice.', color: '#FF5FA2' },
    billy: { name: 'Billy', blurb: 'Really silly! Does quite dumb things and doesn\'t get the meaning of life.', color: '#FF8A1F' },
    florence: { name: 'Florence', blurb: 'Really spooky. Loves spooky things and booing people. Boo!', color: '#6A3D9A' }
  };
  var MOVES = ['idle', 'dance1', 'dance2', 'dance3', 'dance4', 'dance5', 'freeze', 'run', 'scared', 'sooty', 'cheer', 'carry', 'boo'];

  // ---------- body plans (local units, scale 1 = ~200 px tall) ----------
  // T/S thigh/shin, HW half hip width, TL torso, SW shoulder half width, RX/RY head radii,
  // UA/FA upper/fore arm, HX/TILT built-in head offset (Billy's wonk), WONK left/right arm length difference.
  var BODY = {
    lily: { T: 30, S: 28, HW: 9, TL: 40, SW: 15, NECK: 2, RX: 41, RY: 39, UA: 21, FA: 20, HAND: 7.5, LEGW: 9, ARMW: 8, FOOT: 7, HX: 0, TILT: 0, WONK: 0, SHOEX: 11, SHOEY: 6.5, SPLAY: 2 },
    billy: { T: 27, S: 25, HW: 10, TL: 37, SW: 16, NECK: 9, RX: 42, RY: 45, UA: 22, FA: 22, HAND: 8.5, LEGW: 7, ARMW: 7, FOOT: 8, HX: 2.5, TILT: 0.07, WONK: 0.07, SHOEX: 14.5, SHOEY: 8, SPLAY: 4.5 },
    florence: { T: 31, S: 30, HW: 8, TL: 42, SW: 14, NECK: 3, RX: 37, RY: 41, UA: 22, FA: 21, HAND: 7, LEGW: 9, ARMW: 8, FOOT: 7, HX: 0, TILT: 0, WONK: 0, SHOEX: 11, SHOEY: 6.5, SPLAY: 2.5 }
  };
  var COL = {
    lily: { skin: '#FFE2D2', skinD: '#F4BBA3', hair: '#8A4A2F', hairL: '#C07A52', dress: '#FF5FA8', dressD: '#E0408C', dressL: '#FFC2DE',
      band: '#FF4F9A', earIn: '#FFC6E0', bow: '#FF2E86', shoe: '#E5267B', sock: '#FFFFFF', cheek: '#FF9CC6', eye: '#3B1F3F', mouth: '#C2275B', tongue: '#FF8FB0' },
    billy: { skin: '#FFD3A8', skinD: '#EDAA78', hair: '#FFCF3A', hairD: '#E3A01F', shirt: '#25C2B3', stripe: '#FFE14D', shorts: '#3E6FD6', patch: '#FF6464',
      sockL: '#FF4D5A', sockR: '#8EE04A', sockDot: '#2E8B3A', shoe: '#F6F2EA', sole: '#3E6FD6', freckle: '#E0884F', tongue: '#FF7A92', mouth: '#7A1E34' },
    florence: { skin: '#F2EEF7', skinD: '#DCD3EA', under: '#CBBFE0', hair: '#241D2E', hairL: '#5E5084', dress: '#30273A', dressL: '#4B3F5C', sleeve: '#463A56', collar: '#FFFFFF',
      tights: '#30273A', stripe: '#7A6AA0', shoe: '#17121D', tie: '#9C8AC4', mouth: '#4A1A2E' }
  };
  var SMOKE = '#9A93A3', SOOT = '#3D3540';

  var H_MITT = 0, H_FIST = 1, H_CLAW = 2, H_PAW = 3, H_SPREAD = 4;

  // Billy's hair: a shock of spikes (x in RX units, y in RY units); odd entries of the first 13 are tips.
  var BILLY_HAIR = [
    -1.0, -0.2, -1.2, -0.6, -0.82, -0.66, -0.88, -1.12, -0.5, -0.9, -0.32, -1.4, -0.12, -0.98, 0.14, -1.44,
    0.3, -0.98, 0.6, -1.28, 0.68, -0.86, 1.12, -0.92, 0.98, -0.3,
    0.74, -0.56, 0.44, -0.68, 0.22, -0.56, 0.0, -0.72, -0.26, -0.58, -0.48, -0.74, -0.72, -0.56, -0.84, -0.42
  ];
  var BH_OUTER = 13; // first 13 points are the outer edge

  var DASH_SOCK = [3.6, 3.6], DASH_TIGHTS = [3.4, 4.4], NO_DASH = [];
  var IDLE_POSE = { move: 'idle', t: 0 };

  // ---------- scratch state (no garbage per frame) ----------
  var J = {
    lift: 0, rootX: 0, lean: 0, sx: 1, sy: 1, tsy: 1, tilt: 0, hsx: 1, hsy: 1, look: 1, eyeX: 0, eyeY: 0,
    lA: 0, lK: 0, rA: 0, rK: 0, hipFix: 0, aLA: 0, aLK: 0, aRA: 0, aRK: 0, armS: 1, handL: 0, handR: 0,
    face: 'normal', brow: 0, flare: 0, swing: 0, float: 0, jiggle: 0, hairUp: 0, soot: false, back: false,
    blinkL: false, blinkR: false, t: 0, facing: 1
  };
  var G = { hipX: 0, hipY: 0, nl: 0, hcx: 0, hcy: 0, p1x: 0, p1y: 0, p1a: 0, p2x: 0, p2y: 0, p2a: 0 };
  var lw = LW;

  // ---------- small maths ----------
  function mod(v, p) { v = v % p; return v < 0 ? v + p : v; }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function smooth(v) { v = clamp01(v); return v * v * (3 - 2 * v); }
  function mix(a, b, k) { return a + (b - a) * k; }
  function env(v, a, b, ramp) { return (v < a || v > b) ? 0 : smooth(min((v - a) / ramp, (b - v) / ramp)); }
  function backOut(v) { var u = v - 1; return 1 + 2.70158 * u * u * u + 1.70158 * u * u; }
  function pow6(v) { var u = v * v * v; return u * u; }
  // Florence's clockwork: snaps from -1 to 1 (and back) on every beat, then holds still.
  function tick(t, rate) {
    var k = t * rate, i = floor(k), f = k - i, e = f < 0.2 ? f / 0.2 : 1;
    e = 1 - (1 - e) * (1 - e) * (1 - e);
    return (i & 1) ? 1 - 2 * e : -1 + 2 * e;
  }
  function arms(a, k) { J.aLA = -a; J.aLK = -k; J.aRA = a; J.aRK = k; } // symmetric arms (a = outward)
  function legs(a, k) { J.lA = -a; J.lK = -k; J.rA = a; J.rK = k; }

  function reset() {
    J.lift = 0; J.rootX = 0; J.lean = 0; J.sx = 1; J.sy = 1; J.tsy = 1; J.tilt = 0; J.hsx = 1; J.hsy = 1;
    J.look = 1; J.eyeX = 0; J.eyeY = 0;
    J.lA = -0.04; J.lK = 0; J.rA = 0.04; J.rK = 0; J.hipFix = 0;
    J.aLA = -0.2; J.aLK = 0.15; J.aRA = 0.2; J.aRK = -0.15; J.armS = 1; J.handL = H_MITT; J.handR = H_MITT;
    J.face = 'normal'; J.brow = 0; J.flare = 0.15; J.swing = 0; J.float = 0; J.jiggle = 0; J.hairUp = 0;
    J.soot = false; J.back = false;
  }

  // ---------- poses: (character, move, t) -> joint angles ----------
  function pose(id, ps) {
    var m = (ps && ps.move) || 'idle', t = (ps && +ps.t) || 0;
    reset();
    J.t = t; J.facing = (ps && ps.facing === -1) ? -1 : 1;
    var L = id === 'lily', B = id === 'billy', F = id === 'florence';
    if (F) J.look = 0.4;
    var k, b, h, p, q, s, c, w, e, cr, tk, tr;
    switch (m) {
      case 'dance1': // shake
        if (L) { // shoulder shimmy, bouncy knees
          k = sin(t * 16); b = abs(sin(t * 8));
          J.lean = k * 0.06; J.rootX = sin(t * 8) * 4; J.tilt = -k * 0.09;
          J.aLA = -(1.05 + k * 0.22); J.aLK = -1.45; J.aRA = 1.05 - k * 0.22; J.aRK = 1.45;
          legs(0.12, -0.32 * b); J.flare = 0.4 + 0.6 * b; J.sy = 1 - 0.03 * b; J.face = 'happy';
        } else if (B) { // jelly: everything wobbles a beat behind everything else
          k = sin(t * 19);
          J.rootX = k * 5; J.lean = k * 0.12; J.tilt = -sin(t * 19 - 1.1) * 0.22;
          J.sx = 1 + k * 0.04; J.sy = 1 - k * 0.04;
          J.aLA = -(1.5 + sin(t * 19 + 0.5) * 0.6); J.aLK = -sin(t * 19 + 1.6) * 0.9;
          J.aRA = 1.5 + sin(t * 19 + 2.1) * 0.6; J.aRK = sin(t * 19 + 3.2) * 0.9;
          J.lA = -0.2; J.lK = sin(t * 19) * 0.4; J.rA = 0.2; J.rK = sin(t * 19 + 1.3) * 0.4;
          J.face = 'silly'; J.jiggle = 1; J.handL = J.handR = H_SPREAD;
        } else { // rigid buzz, head snaps on the beat, eyes snap the other way
          tk = tick(t, 2.2);
          J.rootX = sin(t * 70) * 1.1; J.look = 0;
          arms(0.32, -0.12); J.handL = J.handR = H_FIST;
          J.tilt = tk * 0.13; J.eyeX = -tk; J.tsy = 1 + 0.02 * tk;
          J.brow = env(mod(t, 3.6), 2.6, 3.4, 0.1);
        }
        break;

      case 'dance2': // spin (the back of the head shows when sx < 0)
        if (L) { // pirouette, one foot up at the knee
          J.sx = cos(t * TAU / 1.1);
          arms(1.75, 0.35); J.armS = 1.1;
          J.lA = 0.02; J.rA = 0.55; J.rK = -1.45; J.lift = 3; J.hipFix = 0.2;
          J.flare = 1; J.face = 'happy'; J.swing = sin(t * 5.7) * 0.3;
        } else if (B) { // too fast, flung arms, dizzy
          q = t * TAU / 0.75;
          J.sx = cos(q);
          arms(1.5 + sin(q * 2) * 0.15, 0.15); J.armS = 1.15; legs(0.25, 0);
          J.lean = sin(t * 3) * 0.15; J.face = 'dizzy'; J.jiggle = 1; J.handL = J.handR = H_SPREAD;
        } else { // music-box doll: eight stiff steps per turn, arms crossed like a vampire's nap
          k = floor(t * 5);
          J.sx = cos((k + 0.5) * TAU / 8);
          J.aLA = 0.5; J.aLK = 1.95; J.aRA = -0.5; J.aRK = -1.95;
          J.lA = 0.02; J.rA = -0.02; J.lift = 2; J.look = 0; J.swing = ((k & 1) ? 0.15 : -0.15);
        }
        break;

      case 'dance3': // jump
        if (L) { // star jump, squash on landing
          p = mod(t / 0.7, 1); h = sin(p * PI);
          J.lift = h * 44; J.hipFix = min(1, h * 3);
          J.sy = 1 + 0.1 * h - 0.1 * pow6(1 - h); J.sx = 2 - J.sy;
          arms(0.5 + h * 1.9, 0.15); J.armS = 1 + 0.3 * h;
          legs(0.06 + h * 0.42, 0);
          J.flare = h; J.face = h > 0.3 ? 'cheer' : 'happy'; J.swing = cos(p * PI) * 0.3;
        } else if (B) { // tuck jump, arms everywhere, big splat landing
          p = mod(t / 0.8, 1); h = sin(p * PI);
          J.lift = h * 54; J.hipFix = min(1, h * 3);
          J.lA = -1.25 * h - 0.1; J.lK = 2.0 * h; J.rA = 1.15 * h + 0.1; J.rK = -1.9 * h;
          J.aLA = -(1.6 + sin(t * 22) * 0.6); J.aLK = -0.6 + sin(t * 17) * 0.5;
          J.aRA = 2.4 + sin(t * 19 + 1) * 0.5; J.aRK = 0.4 + sin(t * 23) * 0.5; J.armS = 1.15;
          J.sy = 1 + 0.14 * h - 0.18 * pow6(1 - h); J.sx = 2 - J.sy;
          J.tilt = sin(t * 9) * 0.15; J.face = h > 0.6 ? 'cheer' : 'silly'; J.jiggle = 1;
          J.handL = J.handR = H_SPREAD;
        } else { // a lift, not a jump: straight up, straight down, no squash at all
          p = mod(t, 1); h = min(1, (1 - abs(2 * p - 1)) * 1.3);
          J.lift = h * 36; J.hipFix = 1;
          arms(0.08, 0); J.lA = 0.02; J.rA = -0.02;
          J.float = h; J.look = 0; J.brow = h > 0.85 ? 1 : 0;
        }
        break;

      case 'dance4': // wiggle
        if (L) { // kitten paws by the cheeks, hip wiggle, cat mouth
          k = sin(t * 7);
          J.rootX = k * 8; J.lean = -k * 0.1; J.tilt = k * 0.15;
          J.aLA = -2.0; J.aLK = -1.3; J.aRA = 2.0; J.aRK = 1.3; J.handL = J.handR = H_PAW;
          J.lA = -0.12 + k * 0.1; J.rA = 0.12 + k * 0.1;
          J.flare = 0.4 + 0.4 * abs(k); J.face = 'kitty'; J.swing = -k * 0.3;
        } else if (B) { // noodle: an S-curve that never stops
          k = sin(t * 6.5);
          J.lean = k * 0.22; J.tilt = -sin(t * 6.5 - 0.8) * 0.35; J.rootX = -k * 6;
          J.aLA = -(2.3 + sin(t * 6.5 + 1) * 0.35); J.aLK = 0.35 - sin(t * 6.5 + 2) * 0.6;
          J.aRA = 2.3 + sin(t * 6.5 + 2.5) * 0.35; J.aRK = -0.35 + sin(t * 6.5 + 3.5) * 0.6; J.armS = 1.3;
          J.lA = -0.15 + k * 0.15; J.lK = 0.3 * k; J.rA = 0.15 + k * 0.15; J.rK = 0.3 * k;
          J.face = 'silly'; J.jiggle = 1; J.handL = J.handR = H_SPREAD;
        } else { // clockwork hips + one arm up, one arm down, swapping on the beat
          tk = tick(t, 2.4);
          J.rootX = tk * 7; J.lean = -tk * 0.06; J.tilt = -tk * 0.1; J.eyeX = tk; J.look = 0;
          J.aRA = 1.57; J.aRK = 1.57 * tk; J.aLA = -1.57; J.aLK = 1.57 * tk;
          J.lA = 0.02 + tk * 0.04; J.rA = -0.02 + tk * 0.04;
          J.brow = env(mod(t, 3.3), 2.5, 3.2, 0.1);
        }
        break;

      case 'dance5': // flap
        if (L) { // butterfly: soft flaps, floating on tiptoe
          k = sin(t * 7);
          arms(1.45 + k * 0.6, -sin(t * 7 - 1) * 0.45); J.armS = 1.12;
          J.lift = 6 + k * 4; J.hipFix = 0.5; J.lA = -0.04; J.rA = 0.25; J.rK = 0.15;
          J.tilt = k * 0.05; J.flare = 0.5 + 0.3 * k; J.face = 'happy'; J.swing = k * 0.2;
        } else if (B) { // chicken dance
          k = sin(t * 12); s = sin(t * 6);
          arms(0.85 + k * 0.5, -2.45); J.handL = J.handR = H_FIST;
          J.lean = abs(s) * 0.18 - 0.04; J.tilt = s * 0.2;
          legs(0.3, -(0.5 + 0.3 * s));
          J.face = 'silly'; J.jiggle = 1;
        } else { // bat wings, stiff jerky flaps, hovering a little
          tk = tick(t, 3);
          arms(1.4 + tk * 0.38, 0.2 + tk * 0.12); J.armS = 1.12; J.handL = J.handR = H_CLAW;
          J.lift = (tk + 1) * 3; J.hipFix = 0.6; J.lA = 0.03; J.rA = -0.03;
          J.float = 0.25 + 0.15 * tk; J.look = 0;
          J.brow = env(mod(t, 4), 3.1, 3.9, 0.1);
        }
        break;

      case 'freeze': // silly held pose
        if (L) { // ta-da! leg out, arm up, hand on hip, wink (a tiny wobble: she is trying hard)
          tr = sin(t * 31) * 0.012;
          J.lean = 0.1 + tr; J.tilt = 0.22 + tr;
          J.lA = 0.02; J.rA = 0.95; J.rK = 0.25; J.hipFix = 0;
          J.aRA = 2.45; J.aRK = 0.15; J.armS = 1.2; J.aLA = -0.75; J.aLK = 2.1;
          J.flare = 0.6; J.face = 'wink';
        } else if (B) { // flamingo, wobbling and about to fall over
          J.lA = 0.05; J.lK = 0; J.rA = 1.05; J.rK = -2.3;
          J.lean = -0.14 + sin(t * 2.7) * 0.07; J.rootX = sin(t * 2.7) * 3; J.tilt = 0.22 + sin(t * 3.3) * 0.06;
          J.aLA = -1.9 + sin(t * 5) * 0.25; J.aLK = -0.4; J.aRA = 1.3 + sin(t * 5.6) * 0.3; J.aRK = 0.9;
          J.handL = J.handR = H_SPREAD; J.face = 'freeze'; J.jiggle = 0.5;
        } else { // a statue. Perfectly still. One eyebrow up.
          J.aRA = 2.5; J.aRK = 0; J.armS = 1.4; J.aLA = -0.75; J.aLK = 2.1;
          J.lA = 0.03; J.rA = -0.03; J.brow = 1; J.look = 0;
        }
        break;

      case 'run':
        if (L) { // light skipping run
          q = t * 11; s = sin(q); c = cos(q);
          J.lA = 0.65 * s; J.lK = -0.15 - 1.1 * max(0, c);
          J.rA = -0.65 * s; J.rK = -0.15 - 1.1 * max(0, -c);
          J.aLA = -0.15 - 0.75 * s; J.aLK = 1.1; J.aRA = 0.15 + 0.75 * s; J.aRK = 1.1;
          J.lean = 0.12; J.lift = abs(c) * 8; J.tilt = sin(q * 2) * 0.04;
          J.flare = 0.5 + 0.3 * abs(c); J.swing = -0.3 - 0.1 * c;
        } else if (B) { // flailing, leaning back, head bobbling
          q = t * 12; s = sin(q); c = cos(q); w = t * 13;
          J.lA = 0.85 * s; J.lK = -0.1 - 1.5 * max(0, c);
          J.rA = -0.85 * s; J.rK = -0.1 - 1.5 * max(0, -c);
          J.aLA = -1.2 - sin(w) * 1.1; J.aLK = sin(w * 1.3) * 0.8;
          J.aRA = 1.2 + sin(w + 1.7) * 1.1; J.aRK = sin(w * 1.3 + 2) * 0.8;
          J.lean = -0.06; J.lift = abs(c) * 9; J.tilt = s * 0.2;
          J.face = 'silly'; J.jiggle = 1; J.handL = J.handR = H_SPREAD;
        } else { // upright, stiff legs, arms swinging like a clock pendulum
          q = t * 10; s = sin(q); c = cos(q);
          J.lA = 0.5 * s; J.lK = -0.35 * max(0, c);
          J.rA = -0.5 * s; J.rK = -0.35 * max(0, -c);
          J.aLA = -0.08 - 0.75 * s; J.aLK = 0; J.aRA = 0.08 + 0.75 * s; J.aRK = 0;
          J.lift = abs(c) * 3; J.look = 0.8; J.swing = -0.45 + 0.1 * sin(q * 2);
        }
        break;

      case 'scared':
        if (L) { // hands to cheeks, knocking knees
          tr = sin(t * 45);
          J.lA = -0.12; J.lK = 0.5 + tr * 0.08; J.rA = 0.12; J.rK = -0.5 + tr * 0.08;
          J.aLA = -2.0; J.aLK = -1.3; J.aRA = 2.0; J.aRK = 1.3;
          J.rootX = tr * 1.2; J.tilt = sin(t * 3) * 0.05; J.sy = 0.97; J.face = 'scared';
        } else if (B) { // hair on end, arms up, running on the spot
          J.lift = abs(sin(t * 9)) * 14; J.hipFix = 0.3;
          J.aLA = -(2.6 + sin(t * 30) * 0.15); J.aLK = -0.15 + sin(t * 25) * 0.3;
          J.aRA = 2.6 + sin(t * 30 + 1) * 0.15; J.aRK = 0.15 + sin(t * 27) * 0.3; J.armS = 1.3;
          s = sin(t * 18);
          J.lA = -0.1 + 0.35 * s; J.lK = -0.6 * max(0, cos(t * 18));
          J.rA = 0.1 - 0.35 * s; J.rK = -0.6 * max(0, -cos(t * 18));
          J.face = 'scared'; J.hairUp = 1; J.jiggle = 1; J.handL = J.handR = H_SPREAD;
        } else { // barely bothered: half a step back, palms up, eyes a touch wider
          tr = sin(t * 38) * 0.7;
          J.lean = -0.07; arms(1.0, 1.45); J.rootX = tr;
          J.lA = -0.06; J.rA = 0.14; J.face = 'scared'; J.look = 0;
        }
        break;

      case 'sooty': // bonked by a firework: dazed, soot, smoke
        J.soot = true; J.face = 'sooty';
        if (L) { // little coughs
          c = mod(t, 1.7); cr = env(c, 0, 0.36, 0.08);
          J.lean = 0.13 * cr - 0.02; J.lift = cr * 4; J.tsy = 1 - 0.05 * cr;
          arms(0.12, 0.05); J.tilt = sin(t * 2.2) * 0.1;
        } else if (B) { // swirly eyes, swaying in circles
          J.rootX = sin(t * 3) * 4; J.lean = sin(t * 3) * 0.12; J.tilt = cos(t * 3) * 0.22;
          J.aLA = -0.05 + sin(t * 3) * 0.15; J.aLK = 0.05; J.aRA = 0.05 + sin(t * 3) * 0.15; J.aRK = -0.05;
          J.lA = -0.12; J.lK = 0.25 + sin(t * 3) * 0.1; J.rA = 0.12; J.rK = -0.25;
          J.jiggle = 0.4;
        } else { // unimpressed. Slow blink.
          arms(0.1, 0); J.lA = 0.03; J.rA = -0.03; J.look = 0;
        }
        break;

      case 'cheer':
        if (L) { // happy hops, arms up waving
          p = mod(t / 0.6, 1); h = sin(p * PI);
          J.lift = h * 28; J.hipFix = min(1, h * 3);
          J.sy = 1 + 0.06 * h - 0.08 * pow6(1 - h); J.sx = 2 - J.sy;
          arms(2.45 + sin(t * 12) * 0.12, 0.25); J.armS = 1.3;
          J.lA = -0.05 - 0.25 * h; J.lK = 0.6 * h; J.rA = 0.05 + 0.25 * h; J.rK = -0.6 * h;
          J.face = 'cheer'; J.flare = h; J.swing = cos(p * PI) * 0.3;
        } else if (B) { // jumping, arms flapping out of time, one leg kicking
          p = mod(t / 0.55, 1); h = sin(p * PI);
          J.lift = h * 34; J.hipFix = min(1, h * 3);
          J.aLA = -(2.25 + sin(t * 14) * 0.3); J.aLK = 0.25 + sin(t * 14 + 1) * 0.3;
          J.aRA = 2.35 + sin(t * 14 + 2) * 0.3; J.aRK = -0.2 + sin(t * 14 + 3) * 0.3; J.armS = 1.4;
          J.lA = -0.1 - 0.5 * h; J.lK = 0.2; J.rA = 0.15;
          J.face = 'cheer'; J.jiggle = 1; J.handL = J.handR = H_SPREAD;
        } else { // one fist up, one eyebrow up. That's it. That's the celebration.
          tk = tick(t, 1.6);
          J.aRA = 2.42 + 0.1 * tk; J.aRK = 0.15; J.armS = 1.38; J.handR = H_FIST;
          J.aLA = -0.1; J.aLK = 0.05; J.lA = 0.03; J.rA = -0.03;
          J.lift = max(0, tk) * 2; J.brow = 1; J.face = 'cheer'; J.look = 0;
        }
        break;

      case 'carry': // both hands up at the top of the head, holding something
        q = t * 8; s = sin(q); c = cos(q);
        arms(2.62, 0.62); J.armS = B ? 2.0 : 1.7;
        J.lA = -0.04 + 0.22 * s; J.lK = -0.35 * max(0, c); J.rA = 0.04 - 0.22 * s; J.rK = -0.35 * max(0, -c);
        J.lift = abs(c) * 2;
        if (L) { J.face = 'happy'; J.tilt = s * 0.04; J.flare = 0.3 + 0.2 * abs(c); }
        else if (B) { // wobbly, tongue out with effort
          J.lean = sin(t * 3) * 0.09; J.rootX = sin(t * 3) * 3; J.aRA += sin(t * 30) * 0.03; J.aLA += sin(t * 31) * 0.03;
          J.lK -= 0.3; J.rK += 0.3; J.face = 'focus'; J.jiggle = 0.5;
        } else { // perfectly balanced, steps on the beat
          q = floor(t * 4) * PI * 0.5; s = sin(q); c = cos(q);
          J.lA = -0.03 + 0.18 * s; J.lK = 0; J.rA = 0.03 - 0.18 * s; J.rK = 0; J.lift = 0; J.look = 0;
        }
        break;

      case 'boo': // jump-scare lunge: wind up, lunge, hold, settle (1.4 s loop)
        p = mod(t, 1.4);
        cr = p < 0.22 ? smooth(p / 0.22) : p < 0.32 ? 1 - (p - 0.22) / 0.1 : 0;
        e = p < 0.22 ? 0 : p < 0.34 ? backOut((p - 0.22) / 0.12) : p < 0.95 ? 1 : 1 - smooth((p - 0.95) / 0.45);
        s = L ? 0.8 : F ? 1.25 : 1;
        if (F) cr *= 0.3; // Florence does not wind up. She just arrives.
        J.lean = -0.1 * cr + 0.26 * e * s; J.rootX = 13 * e * s;
        J.sy = 1 - 0.07 * cr + 0.05 * e; J.sx = 1 + 0.05 * cr + 0.05 * e;
        J.lA = -0.08 - 0.32 * e; J.lK = 0.3 * cr; J.rA = 0.08 + 0.45 * e; J.rK = -0.3 * cr - 0.2 * e;
        if (L) { // kitten pounce: paws up, "rawr"
          arms(mix(0.3, 1.75, e), mix(0.2, 1.0, e)); J.handL = J.handR = H_PAW;
          J.face = e > 0.4 ? 'boo' : 'normal';
        } else if (B) { // thumbs in ears, tongue out, waggling
          arms(mix(0.3, 2.2, e), mix(0.2, 0.55 + sin(t * 25) * 0.25, e)); J.armS = 1 + 0.25 * e; J.handL = J.handR = H_SPREAD;
          J.face = e > 0.4 ? 'boo' : 'silly'; J.jiggle = e;
        } else { // claws high, mouth wide, plaits flying
          arms(mix(0.3, 2.25, e), mix(0.2, 0.75, e)); J.armS = 1 + 0.25 * e; J.handL = J.handR = H_CLAW;
          J.face = e > 0.4 ? 'boo' : 'normal'; J.float = e * 0.9; J.look = 0; J.swing = -0.3 * e;
        }
        break;

      default: // idle
        if (L) { // gentle sway, a friendly wave now and then
          k = sin(t * 2.2);
          J.sy = 1 + 0.016 * k; J.sx = 1 - 0.008 * k;
          J.tilt = sin(t * 1.1) * 0.07; J.rootX = sin(t * 1.1) * 1.5; J.lean = sin(t * 1.1) * 0.025;
          arms(0.22 + 0.03 * k, -0.3); J.flare = 0.15 + 0.08 * k;
          w = env(mod(t + 4, 6), 0, 1.6, 0.3);
          if (w > 0) { J.aRA = mix(J.aRA, 2.55, w); J.aRK = mix(J.aRK, 0.35 + sin(t * 13) * 0.45, w); J.armS = 1 + 0.15 * w; J.face = 'happy'; J.tilt += 0.08 * w; }
        } else if (B) { // knock-kneed, loose arms, eyes wandering; scratches his head
          k = sin(t * 1.9);
          J.lean = sin(t * 0.9) * 0.04; J.rootX = sin(t * 0.9) * 2; J.tilt = sin(t * 1.7) * 0.07;
          J.aLA = -0.12 + k * 0.08; J.aLK = 0.1 + sin(t * 1.9 - 0.7) * 0.14;
          J.aRA = 0.14 - sin(t * 1.9 + 1) * 0.08; J.aRK = -0.1 - sin(t * 1.9 + 0.3) * 0.14;
          J.lA = -0.12; J.lK = 0.16; J.rA = 0.14; J.rK = -0.18;
          J.eyeX = sin(t * 0.7) * 0.8; J.jiggle = 0.3;
          w = env(mod(t + 2.5, 5.5), 0, 1.8, 0.3);
          if (w > 0) { J.aRA = mix(J.aRA, 2.75, w); J.aRK = mix(J.aRK, 1.3 + sin(t * 22) * 0.25, w); J.armS = 1 + 0.2 * w; J.face = 'puzzled'; J.tilt -= 0.12 * w; }
        } else { // hands folded, staring; eyes slide sideways, then one eyebrow lifts
          J.sy = 1 + 0.006 * sin(t * 1.5); J.look = 0;
          arms(0.07, -0.04); J.lA = 0.03; J.rA = -0.03;
          c = mod(t + 3.1, 7);
          J.eyeX = (c > 2.6 && c < 4.6) ? 1 : 0;
          J.brow = env(c, 5.0, 6.1, 0.12);
        }
    }
    if (L) J.blinkL = J.blinkR = mod(t + 0.4, 3.4) < 0.13;
    else if (B) { J.blinkL = mod(t + 1.1, 2.9) < 0.14; J.blinkR = mod(t + 0.94, 2.9) < 0.14; } // one eye late
    else J.blinkL = J.blinkR = mod(t + 2.3, 5.2) < 0.22; // slow and rare
    if (abs(J.sx) < 0.2) J.sx = J.sx < 0 ? -0.2 : 0.2; // spins never go paper-thin
    J.back = J.sx < 0;
  }

  // joints -> hip, neck and head-centre positions (root-local units, feet at 0,0)
  function solve(id) {
    var Bd = BODY[id];
    var dL = Bd.T * cos(J.lA) + Bd.S * cos(J.lA + J.lK), dR = Bd.T * cos(J.rA) + Bd.S * cos(J.rA + J.rK);
    var drop = max(dL, dR);
    drop += (Bd.T + Bd.S - drop) * J.hipFix;
    G.hipX = J.rootX; G.hipY = -(drop + Bd.FOOT) - J.lift;
    G.nl = Bd.TL * J.tsy;
    var nx = G.hipX + G.nl * sin(J.lean), ny = G.hipY - G.nl * cos(J.lean);
    var a = J.lean + J.tilt + Bd.TILT, ca = cos(a), sa = sin(a), hx = Bd.HX, hy = -(Bd.NECK + Bd.RY);
    G.hcx = nx + hx * ca - hy * sa; G.hcy = ny + hx * sa + hy * ca;
  }

  // ---------- path helpers ----------
  function ell(ctx, x, y, rx, ry, rot) { // one closed ellipse sub-path, no joining line
    ctx.moveTo(x + rx * cos(rot), y + rx * sin(rot)); ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
  }
  function circ(ctx, x, y, r) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); }
  function fillStroke(ctx, fill, w) {
    ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = w; ctx.strokeStyle = INK; ctx.stroke();
  }
  function line(ctx, x1, y1, x2, y2) { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }

  // ---------- legs, socks, shoes ----------
  function drawLegs(ctx, id, Bd, c) {
    var hy = G.hipY, rx = J.rootX, T = Bd.T, S = Bd.S;
    var a1 = J.lA, a2 = J.lA + J.lK, b1 = J.rA, b2 = J.rA + J.rK;
    var s2 = sin(a2), c2 = cos(a2), t2 = sin(b2), d2 = cos(b2);
    var hlx = rx - Bd.HW, hrx = rx + Bd.HW;
    var klx = hlx + T * sin(a1), kly = hy + T * cos(a1), alx = klx + S * s2, aly = kly + S * c2;
    var krx = hrx + T * sin(b1), kry = hy + T * cos(b1), arx = krx + S * t2, ary = kry + S * d2;
    ctx.beginPath();
    ctx.moveTo(hlx, hy); ctx.lineTo(klx, kly); ctx.lineTo(alx, aly);
    ctx.moveTo(hrx, hy); ctx.lineTo(krx, kry); ctx.lineTo(arx, ary);
    ctx.strokeStyle = INK; ctx.lineWidth = Bd.LEGW + lw * 2; ctx.stroke();
    ctx.strokeStyle = id === 'florence' ? c.tights : c.skin; ctx.lineWidth = Bd.LEGW; ctx.stroke();
    if (id === 'florence') { // striped tights
      ctx.setLineDash(DASH_TIGHTS); ctx.lineCap = 'butt'; ctx.strokeStyle = c.stripe; ctx.stroke();
      ctx.setLineDash(NO_DASH); ctx.lineCap = 'round';
    } else if (id === 'lily') { // white frilly socks
      ctx.beginPath(); line(ctx, alx - s2 * 10, aly - c2 * 10, alx, aly); line(ctx, arx - t2 * 10, ary - d2 * 10, arx, ary);
      ctx.strokeStyle = c.sock; ctx.lineWidth = Bd.LEGW; ctx.stroke();
      ctx.beginPath(); ell(ctx, alx - s2 * 10, aly - c2 * 10, 7, 3.2, -a2); ell(ctx, arx - t2 * 10, ary - d2 * 10, 7, 3.2, -b2);
      fillStroke(ctx, c.sock, lw * 0.5);
    } else { // Billy: one long stripy sock, one short slouchy spotty one
      var ls = S * 0.85;
      ctx.beginPath(); line(ctx, alx - s2 * ls, aly - c2 * ls, alx, aly);
      ctx.strokeStyle = c.sockL; ctx.lineWidth = Bd.LEGW; ctx.stroke();
      ctx.setLineDash(DASH_SOCK); ctx.lineCap = 'butt'; ctx.strokeStyle = '#FFFFFF'; ctx.stroke();
      ctx.setLineDash(NO_DASH); ctx.lineCap = 'round';
      ctx.beginPath(); line(ctx, arx - t2 * 9, ary - d2 * 9, arx, ary);
      ctx.strokeStyle = INK; ctx.lineWidth = Bd.LEGW + 4 + lw * 2; ctx.stroke();
      ctx.strokeStyle = c.sockR; ctx.lineWidth = Bd.LEGW + 4; ctx.stroke();
      ctx.beginPath(); circ(ctx, arx - t2 * 6 - 2, ary - d2 * 6, 1.6); circ(ctx, arx - t2 * 3 + 2.5, ary - d2 * 3, 1.6);
      ctx.fillStyle = c.sockDot; ctx.fill();
    }
    // shoes (toes point toward the facing side)
    var rl = -a2 * 0.5, rr = -b2 * 0.5, sx = Bd.SHOEX, sy = Bd.SHOEY, ol = 2.5 - Bd.SPLAY, or = 2.5 + Bd.SPLAY;
    var lcx = alx + ol * cos(rl) - 4 * sin(rl), lcy = aly + ol * sin(rl) + 4 * cos(rl);
    var rcx = arx + or * cos(rr) - 4 * sin(rr), rcy = ary + or * sin(rr) + 4 * cos(rr);
    ctx.beginPath(); ell(ctx, lcx, lcy, sx, sy, rl); ell(ctx, rcx, rcy, sx, sy, rr);
    fillStroke(ctx, c.shoe, lw);
    if (id === 'billy') { // blue soles + one untied lace
      ctx.beginPath();
      ctx.moveTo(lcx + (sx - 2) * cos(rl + 0.5), lcy + (sy - 2) * sin(rl + 0.5)); ctx.ellipse(lcx, lcy, sx - 2, sy - 2, rl, 0.25, PI - 0.25);
      ctx.moveTo(rcx + (sx - 2) * cos(rr + 0.5), rcy + (sy - 2) * sin(rr + 0.5)); ctx.ellipse(rcx, rcy, sx - 2, sy - 2, rr, 0.25, PI - 0.25);
      ctx.strokeStyle = c.sole; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(lcx - 1, lcy - sy + 1);
      ctx.quadraticCurveTo(lcx - 8, lcy - sy - 6 + sin(J.t * 9) * 2, lcx - 14, lcy + 1);
      ctx.moveTo(lcx - 1, lcy - sy + 1); ctx.quadraticCurveTo(lcx + 4, lcy - sy - 5, lcx + 6, lcy - sy - 1);
      ctx.strokeStyle = INK; ctx.lineWidth = 1.8; ctx.stroke();
    } else { // shine (+ Lily's strap)
      ctx.beginPath(); ell(ctx, lcx + 4, lcy - 2.5, 3, 1.6, rl); ell(ctx, rcx + 4, rcy - 2.5, 3, 1.6, rr);
      ctx.fillStyle = id === 'lily' ? '#FFFFFF' : c.hairL || '#5E5084'; ctx.fill();
      if (id === 'lily') {
        ctx.beginPath(); line(ctx, lcx - 4, lcy - sy + 1, lcx - 1, lcy + 1); line(ctx, rcx - 4, rcy - sy + 1, rcx - 1, rcy + 1);
        ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.stroke();
      }
    }
  }

  // ---------- torso (frame: origin at hip, upright) ----------
  function drawTorso(ctx, id, Bd, c) {
    var TL = Bd.TL;
    // neck
    ctx.beginPath(); ctx.moveTo(0, -TL + 4); ctx.lineTo(0, -TL - Bd.NECK - 8);
    ctx.strokeStyle = INK; ctx.lineWidth = 9 + lw * 2; ctx.stroke();
    ctx.strokeStyle = c.skin; ctx.lineWidth = 9; ctx.stroke();
    if (id === 'lily') {
      var fl = J.flare, hw = 30 + fl * 8, hy = 13 - fl * 4, st = hw * 0.4, i, x0;
      ctx.beginPath(); ctx.moveTo(-12, -19); ctx.lineTo(-hw, hy);
      for (i = 0; i < 5; i++) { x0 = -hw + i * st; ctx.quadraticCurveTo(x0 + st * 0.5, hy + 8, x0 + st, hy); }
      ctx.lineTo(12, -19); ctx.closePath();
      fillStroke(ctx, c.dress, lw);
      ctx.beginPath(); line(ctx, -hw * 0.38, hy + 2, -5, -13); line(ctx, hw * 0.38, hy + 2, 5, -13);
      ctx.strokeStyle = c.dressD; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.beginPath(); circ(ctx, -hw * 0.62, hy - 6, 2.6); circ(ctx, 0, hy - 3, 2.6); circ(ctx, hw * 0.62, hy - 6, 2.6); circ(ctx, -hw * 0.3, hy - 15, 2.2); circ(ctx, hw * 0.3, hy - 15, 2.2);
      ctx.fillStyle = c.dressL; ctx.fill();
      ctx.beginPath(); ctx.moveTo(-11, -TL + 1); ctx.lineTo(11, -TL + 1); ctx.lineTo(13, -17); ctx.lineTo(-13, -17); ctx.closePath();
      fillStroke(ctx, c.dress, lw);
      ctx.beginPath(); ctx.rect(-14, -22, 28, 6); fillStroke(ctx, c.dressL, lw * 0.6);
      var hx = 0, hy2 = -30; // little white heart
      ctx.beginPath(); ctx.moveTo(hx, hy2 + 5);
      ctx.bezierCurveTo(hx - 8, hy2 - 1, hx - 4, hy2 - 8, hx, hy2 - 3.5);
      ctx.bezierCurveTo(hx + 4, hy2 - 8, hx + 8, hy2 - 1, hx, hy2 + 5);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
    } else if (id === 'billy') {
      ctx.beginPath(); ctx.moveTo(-17, -14); ctx.lineTo(17, -14); ctx.lineTo(22, 10); ctx.lineTo(3, 10);
      ctx.lineTo(0, 3); ctx.lineTo(-3, 10); ctx.lineTo(-22, 10); ctx.closePath();
      fillStroke(ctx, c.shorts, lw);
      ctx.beginPath(); ctx.rect(9, -3, 8, 7); fillStroke(ctx, c.patch, lw * 0.5);
      ctx.beginPath(); ctx.moveTo(-13, -TL + 1); ctx.lineTo(13, -TL + 1); ctx.quadraticCurveTo(22, -25, 19, -9);
      ctx.lineTo(-19, -5); ctx.quadraticCurveTo(-21, -25, -13, -TL + 1); ctx.closePath();
      ctx.fillStyle = c.shirt; ctx.fill();
      ctx.save(); ctx.clip(); // stripes stay inside the shirt
      ctx.fillStyle = c.stripe; ctx.fillRect(-24, -29, 48, 5); ctx.fillRect(-24, -19, 48, 5);
      ctx.restore();
      ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.stroke();
    } else {
      ctx.beginPath(); ctx.moveTo(-11, -TL + 1); ctx.lineTo(11, -TL + 1);
      ctx.quadraticCurveTo(17, -8, 25, 21); ctx.lineTo(-25, 21); ctx.quadraticCurveTo(-17, -8, -11, -TL + 1); ctx.closePath();
      fillStroke(ctx, c.dress, lw);
      ctx.beginPath(); line(ctx, -9, 4, -11, 20); line(ctx, 0, 5, 0, 20); line(ctx, 9, 4, 11, 20); line(ctx, -14, -12, 14, -12);
      ctx.strokeStyle = c.dressL; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.beginPath(); // white collar
      ctx.moveTo(0, -TL + 1); ctx.quadraticCurveTo(-19, -TL - 1, -17, -TL + 11); ctx.quadraticCurveTo(-7, -TL + 15, 0, -TL + 6); ctx.closePath();
      ctx.moveTo(0, -TL + 1); ctx.quadraticCurveTo(19, -TL - 1, 17, -TL + 11); ctx.quadraticCurveTo(7, -TL + 15, 0, -TL + 6); ctx.closePath();
      fillStroke(ctx, c.collar, lw * 0.75);
    }
  }

  // ---------- arms + hands (frame: torso, unscaled) ----------
  function hand(ctx, Bd, c, x, y, ang, type) {
    var r = Bd.HAND, dx = sin(ang), dy = cos(ang), cx = x + dx * r * 0.4, cy = y + dy * r * 0.4, i, a;
    if (type === H_CLAW) { // three pointy claws
      ctx.beginPath();
      for (i = -1; i <= 1; i++) {
        a = ang + i * 0.5;
        ctx.moveTo(cx + sin(a - 0.28) * r * 0.8, cy + cos(a - 0.28) * r * 0.8);
        ctx.lineTo(cx + sin(a) * r * 2.1, cy + cos(a) * r * 2.1);
        ctx.lineTo(cx + sin(a + 0.28) * r * 0.8, cy + cos(a + 0.28) * r * 0.8);
      }
      fillStroke(ctx, c.skin, lw * 0.6);
    } else if (type === H_SPREAD) { // waggly fingers
      ctx.beginPath();
      for (i = 0; i < 4; i++) {
        a = ang - 1.0 + i * 0.66;
        line(ctx, cx, cy, cx + sin(a) * r * 1.75, cy + cos(a) * r * 1.75);
      }
      ctx.strokeStyle = INK; ctx.lineWidth = 3.4 + lw; ctx.stroke();
      ctx.strokeStyle = c.skin; ctx.lineWidth = 3.4; ctx.stroke();
    }
    ctx.beginPath(); circ(ctx, cx, cy, r); fillStroke(ctx, c.skin, lw * 0.8);
    if (type === H_FIST) {
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.55, ang + PI * 0.6, ang + PI * 1.4);
      ctx.lineWidth = 1.8; ctx.stroke();
    } else if (type === H_PAW) { // toe beans
      ctx.beginPath(); circ(ctx, cx, cy + 1.5, 2.6); circ(ctx, cx - 3.4, cy - 2.8, 1.5); circ(ctx, cx, cy - 4, 1.5); circ(ctx, cx + 3.4, cy - 2.8, 1.5);
      ctx.fillStyle = '#FF8FC0'; ctx.fill();
    }
  }

  function drawArms(ctx, id, Bd, c) {
    var shy = (-Bd.TL + 6) * J.tsy, sw = Bd.SW, wl = 1 + Bd.WONK, wr = 1 - Bd.WONK;
    var ua = Bd.UA * J.armS, fa = Bd.FA * J.armS;
    var l1 = J.aLA, l2 = J.aLA + J.aLK, r1 = J.aRA, r2 = J.aRA + J.aRK;
    var sl1 = sin(l1), cl1 = cos(l1), sr1 = sin(r1), cr1 = cos(r1);
    var elx = -sw + ua * wl * sl1, ely = shy + ua * wl * cl1, wlx = elx + fa * wl * sin(l2), wly = ely + fa * wl * cos(l2);
    var erx = sw + ua * wr * sr1, ery = shy + ua * wr * cr1, wrx = erx + fa * wr * sin(r2), wry = ery + fa * wr * cos(r2);
    ctx.beginPath();
    ctx.moveTo(-sw, shy); ctx.lineTo(elx, ely); ctx.lineTo(wlx, wly);
    ctx.moveTo(sw, shy); ctx.lineTo(erx, ery); ctx.lineTo(wrx, wry);
    ctx.strokeStyle = INK; ctx.lineWidth = Bd.ARMW + lw * 2; ctx.stroke();
    ctx.strokeStyle = id === 'florence' ? c.sleeve : c.skin; ctx.lineWidth = Bd.ARMW; ctx.stroke();
    if (id === 'lily') { // puff sleeves
      ctx.beginPath(); circ(ctx, -sw + sl1 * 3, shy + cl1 * 3, 8.5); circ(ctx, sw + sr1 * 3, shy + cr1 * 3, 8.5);
      fillStroke(ctx, c.dress, lw * 0.8);
      ctx.beginPath(); circ(ctx, -sw + sl1 * 3 - 2.5, shy + cl1 * 3 - 2.5, 2.2); circ(ctx, sw + sr1 * 3 - 2.5, shy + cr1 * 3 - 2.5, 2.2);
      ctx.fillStyle = c.dressL; ctx.fill();
    } else if (id === 'billy') { // t-shirt sleeves
      ctx.beginPath(); line(ctx, -sw, shy, -sw + sl1 * 7, shy + cl1 * 7); line(ctx, sw, shy, sw + sr1 * 7, shy + cr1 * 7);
      ctx.strokeStyle = INK; ctx.lineWidth = Bd.ARMW + 4 + lw * 2; ctx.stroke();
      ctx.strokeStyle = c.shirt; ctx.lineWidth = Bd.ARMW + 4; ctx.stroke();
    } else { // white cuffs
      var ls = sin(l2), lc = cos(l2), rs = sin(r2), rc = cos(r2);
      ctx.beginPath(); line(ctx, wlx - ls * 4, wly - lc * 4, wlx - ls * 2, wly - lc * 2); line(ctx, wrx - rs * 4, wry - rc * 4, wrx - rs * 2, wry - rc * 2);
      ctx.strokeStyle = INK; ctx.lineWidth = Bd.ARMW + 2 + lw * 1.4; ctx.stroke();
      ctx.strokeStyle = c.collar; ctx.lineWidth = Bd.ARMW + 2; ctx.stroke();
    }
    hand(ctx, Bd, c, wlx, wly, l2, J.handL);
    hand(ctx, Bd, c, wrx, wry, r2, J.handR);
  }

  // ---------- faces (frame: head centre, upright) ----------
  function lilyEye(ctx, c, x, y, kind) {
    if (kind === 'open') {
      ctx.beginPath(); ell(ctx, x, y, 6.2, 8.2, 0); ctx.fillStyle = c.eye; ctx.fill();
      ctx.beginPath(); circ(ctx, x + 2.1, y - 3.2, 2.6); circ(ctx, x - 2.2, y + 3.4, 1.2); ctx.fillStyle = '#FFFFFF'; ctx.fill();
    } else if (kind === 'wide') {
      ctx.beginPath(); circ(ctx, x, y, 8.5); ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.lineWidth = 2.4; ctx.stroke();
      ctx.beginPath(); circ(ctx, x, y + 0.5, 3.4); ctx.fillStyle = c.eye; ctx.fill();
    } else {
      ctx.beginPath();
      if (kind === 'happy') ctx.arc(x, y + 3.5, 6.5, PI * 1.15, PI * 1.85);
      else if (kind === 'shut') ctx.arc(x, y - 2, 6, PI * 0.15, PI * 0.85);
      else { var d = x < 0 ? 1 : -1; ctx.moveTo(x - 5 * d, y - 5); ctx.lineTo(x + 4 * d, y); ctx.lineTo(x - 5 * d, y + 5); } // > <
      ctx.lineWidth = 3; ctx.stroke();
    }
  }

  function faceLily(ctx, c) {
    var f = J.face, ox = J.look * 3.5 + J.eyeX * 1.5, ey = 4, my = 21, kL, kR, t = J.t;
    ctx.strokeStyle = INK;
    if (f !== 'sooty') { ctx.beginPath(); ell(ctx, ox - 25, ey + 13, 7, 4.5, 0); ell(ctx, ox + 25, ey + 13, 7, 4.5, 0); ctx.fillStyle = c.cheek; ctx.fill(); }
    kL = kR = (J.blinkL ? 'shut' : 'open');
    if (f === 'happy' || f === 'cheer' || f === 'kitty') kL = kR = 'happy';
    else if (f === 'wink') { kL = 'open'; kR = 'happy'; }
    else if (f === 'scared') kL = kR = 'wide';
    else if (f === 'sooty') kL = kR = 'cross';
    else if (f === 'boo') { kL = 'open'; kR = 'happy'; }
    lilyEye(ctx, c, ox - 15, ey, kL); lilyEye(ctx, c, ox + 15, ey, kR);
    ctx.beginPath(); // lashes
    if (kL === 'open') line(ctx, ox - 20.5, ey - 4.5, ox - 24, ey - 8);
    if (kR === 'open') line(ctx, ox + 20.5, ey - 4.5, ox + 24, ey - 8);
    var by = ey - 14 - (f === 'scared' ? 3 : 0) - J.brow * 3, tiltB = f === 'scared' ? 3 : f === 'boo' ? -2.5 : 0;
    ctx.moveTo(ox - 20, by + 1 + tiltB * 0.3); ctx.quadraticCurveTo(ox - 15, by - 3, ox - 10, by + 1 - tiltB);
    ctx.moveTo(ox + 10, by + 1 - tiltB); ctx.quadraticCurveTo(ox + 15, by - 3, ox + 20, by + 1 + tiltB * 0.3);
    ctx.lineWidth = 2.4; ctx.stroke();
    ctx.beginPath();
    if (f === 'happy' || f === 'cheer' || f === 'wink') {
      var mw = f === 'cheer' ? 10 : 8;
      ctx.moveTo(ox - mw, my - 2); ctx.quadraticCurveTo(ox, my + mw * 1.6, ox + mw, my - 2); ctx.closePath();
      fillStroke(ctx, c.mouth, 2.6);
      ctx.beginPath(); ell(ctx, ox, my + mw * 0.5, mw * 0.45, mw * 0.25, 0); ctx.fillStyle = c.tongue; ctx.fill();
    } else if (f === 'kitty') { // :3 + whiskers
      ctx.arc(ox - 3.5, my - 1, 3.5, 0.1, PI - 0.1); ctx.moveTo(ox + 7, my - 1); ctx.arc(ox + 3.5, my - 1, 3.5, 0.1, PI - 0.1);
      line(ctx, ox - 31, ey + 9, ox - 40, ey + 7); line(ctx, ox - 31, ey + 13, ox - 40, ey + 14);
      line(ctx, ox + 31, ey + 9, ox + 40, ey + 7); line(ctx, ox + 31, ey + 13, ox + 40, ey + 14);
      ctx.lineWidth = 2.4; ctx.stroke();
    } else if (f === 'scared' || f === 'sooty') {
      ell(ctx, ox, my + 1, 4, 5 + (f === 'sooty' ? sin(t * 4) : 0), 0); fillStroke(ctx, c.mouth, 2.4);
    } else if (f === 'boo') { // "rawr" with one tiny fang
      ctx.moveTo(ox - 9, my - 3); ctx.quadraticCurveTo(ox, my + 15, ox + 9, my - 3); ctx.quadraticCurveTo(ox, my, ox - 9, my - 3);
      fillStroke(ctx, c.mouth, 2.6);
      ctx.beginPath(); ctx.moveTo(ox - 6, my - 1.6); ctx.lineTo(ox - 4, my + 3); ctx.lineTo(ox - 2, my - 1); ctx.closePath();
      fillStroke(ctx, '#FFFFFF', 1.4);
    } else {
      ctx.arc(ox, my - 5, 6, PI * 0.2, PI * 0.8); ctx.lineWidth = 2.8; ctx.stroke();
    }
  }

  function billyEye(ctx, x, y, r, px, py, pr, shut) {
    ctx.beginPath();
    if (shut) { ctx.arc(x, y - r * 0.3, r * 0.8, PI * 0.15, PI * 0.85); ctx.lineWidth = 3; ctx.stroke(); return; }
    circ(ctx, x, y, r); fillStroke(ctx, '#FFFFFF', 2.6);
    ctx.beginPath(); circ(ctx, x + px, y + py, pr); ctx.fillStyle = INK; ctx.fill();
    ctx.beginPath(); circ(ctx, x + px + pr * 0.35, y + py - pr * 0.4, pr * 0.32); ctx.fillStyle = '#FFFFFF'; ctx.fill();
  }

  function faceBilly(ctx, c) {
    var f = J.face, t = J.t, ox = J.look * 3 + 2, ex = ox - 15, ey = -5, fx = ox + 15, fy = -3, i, a;
    var exx = J.eyeX * 2, eyy = J.eyeY * 2;
    ctx.strokeStyle = INK;
    // freckles
    ctx.beginPath(); circ(ctx, ox - 25, 11, 1.6); circ(ctx, ox - 21, 15, 1.6); circ(ctx, ox - 28, 16, 1.6); circ(ctx, ox + 22, 12, 1.6); circ(ctx, ox + 26, 8, 1.6); circ(ctx, ox + 27, 15, 1.6);
    ctx.fillStyle = c.freckle; ctx.fill();
    // eyes: one big, one small, never quite pointing the same way
    if (f === 'dizzy' || f === 'sooty') {
      for (i = 0; i < 2; i++) {
        var cx = i ? fx : ex, cy = i ? fy : ey, rr = i ? 8 : 10.5;
        ctx.beginPath(); circ(ctx, cx, cy, rr); fillStroke(ctx, '#FFFFFF', 2.6);
        a = t * 9 * (i ? -1 : 1);
        ctx.beginPath(); ctx.arc(cx, cy, rr * 0.62, a, a + PI * 1.3); ctx.arc(cx, cy, rr * 0.28, a + PI * 1.3, a + PI * 2.4);
        ctx.lineWidth = 2; ctx.stroke();
      }
    } else if (f === 'scared') {
      billyEye(ctx, ex, ey, 12.5, 0, 0, 2.4, false); billyEye(ctx, fx, fy, 9.5, 0, 0, 2, false);
    } else if (f === 'silly' || f === 'freeze' || f === 'boo') { // cross-eyed
      billyEye(ctx, ex, ey, 10.5, 5.5, 1 + sin(t * 7) * 1, 4.4, false); billyEye(ctx, fx, fy, 8, -4, 0, 3.4, f === 'freeze');
    } else if (f === 'cheer') {
      ctx.beginPath(); ctx.arc(ex, ey + 4, 8, PI * 1.15, PI * 1.85); ctx.lineWidth = 3.2; ctx.stroke();
      billyEye(ctx, fx, fy, 8, 1, -1, 3.4, false);
    } else {
      var up = f === 'puzzled' ? -4 : 0;
      billyEye(ctx, ex, ey, 10.5, 3 + exx + sin(t * 1.3) * 1.3, -2 + eyy + up, 4.4, J.blinkL);
      billyEye(ctx, fx, fy, 7.8, -1.5 + exx, 2 + eyy + up * 0.6, 3.4, J.blinkR);
    }
    // bushy wonky brows
    var wig = sin(t * 7) * (f === 'silly' || f === 'boo' ? 1.8 : 0.4), sc = f === 'scared' ? -4 : 0;
    ctx.beginPath(); line(ctx, ex - 8, ey - 14 + wig + sc, ex + 6, ey - 18 + wig + sc); line(ctx, fx - 5, fy - 13 - wig + sc, fx + 7, fy - 11 - wig + sc);
    ctx.lineWidth = 4.6; ctx.stroke();
    // nose
    ctx.beginPath(); ell(ctx, ox + 2, 9, 6.5, 5.5, 0); fillStroke(ctx, c.skinD, lw * 0.6);
    // mouth
    var my = 22, wag = sin(t * 5) * (f === 'silly' || f === 'boo' ? 0.35 : 0.15);
    ctx.beginPath();
    if (f === 'scared') {
      ell(ctx, ox, my + 4, 10, 12.5, 0); fillStroke(ctx, c.mouth, lw * 0.8);
      ctx.beginPath(); ell(ctx, ox, my + 11, 5.5, 3.5, 0); ctx.fillStyle = c.tongue; ctx.fill();
    } else if (f === 'focus') { // concentrating: tongue poking out of the corner
      ctx.moveTo(ox - 11, my); ctx.quadraticCurveTo(ox, my + 3, ox + 10, my - 1);
      ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ell(ctx, ox + 11, my + 3, 4.5, 6, -0.6 + wag); fillStroke(ctx, c.tongue, 2.2);
    } else if (f === 'puzzled') {
      ell(ctx, ox + 5, my + 1, 5, 4, 0.2); fillStroke(ctx, c.mouth, 2.6);
    } else { // the big goofy grin, two buck teeth, tongue out
      var big = (f === 'cheer' || f === 'boo') ? 4 : 0;
      ctx.moveTo(ox - 21 - big, my - 4); ctx.quadraticCurveTo(ox - 3, my + 24 + big * 2, ox + 18 + big, my - 7);
      ctx.quadraticCurveTo(ox - 2, my + 3, ox - 21 - big, my - 4); ctx.closePath();
      fillStroke(ctx, c.mouth, lw * 0.8);
      ctx.beginPath(); ctx.rect(ox - 7, my - 1.5, 5.5, 6); ctx.rect(ox - 1.5, my - 1.8, 5.5, 6); fillStroke(ctx, '#FFFFFF', 1.6);
      var tl = f === 'boo' ? 14 : f === 'sooty' ? 10 : 9;
      ctx.beginPath(); ell(ctx, ox + 6, my + 9 + tl * 0.45, 6.5, tl, 0.3 + wag); fillStroke(ctx, c.tongue, 2.4);
      ctx.beginPath(); line(ctx, ox + 5.5, my + 8, ox + 6.5 + sin(0.3 + wag) * -tl * 0.4, my + 8 + tl * 0.7);
      ctx.strokeStyle = '#E0506E'; ctx.lineWidth = 1.6; ctx.stroke(); ctx.strokeStyle = INK;
    }
  }

  function faceFlorence(ctx, c) {
    var f = J.face, ox = J.look * 2.5, ey = 4, gx = J.eyeX * 2.2, i, x, lidY;
    ctx.strokeStyle = INK;
    // tired lavender shadows under the eyes
    ctx.beginPath(); ctx.arc(ox - 12.5, ey + 3, 6.5, PI * 0.2, PI * 0.8); ctx.moveTo(ox + 12.5 + 6.5 * cos(PI * 0.2), ey + 3 + 6.5 * sin(PI * 0.2)); ctx.arc(ox + 12.5, ey + 3, 6.5, PI * 0.2, PI * 0.8);
    ctx.strokeStyle = c.under; ctx.lineWidth = 2.2; ctx.stroke(); ctx.strokeStyle = INK;
    for (i = -1; i <= 1; i += 2) {
      x = ox + i * 12.5 + gx;
      // heavy, bored eyelids: the eye is cut flat across the top
      lidY = f === 'boo' || f === 'scared' ? -9 : f === 'sooty' ? 1.6 : -1.4;
      if ((i < 0 ? J.blinkL : J.blinkR) && f !== 'boo') {
        ctx.beginPath(); ctx.arc(x, ey - 2, 6, PI * 0.2, PI * 0.8); ctx.lineWidth = 2.6; ctx.stroke(); continue;
      }
      ctx.beginPath();
      if (lidY < -6) ell(ctx, x, ey, 5, 6.5, 0);
      else { var a0 = Math.asin(lidY / 6.5); ctx.moveTo(x - 5 * cos(a0), ey + lidY); ctx.ellipse(x, ey, 5, 6.5, 0, PI - a0, TAU + a0, true); ctx.closePath(); }
      ctx.fillStyle = INK; ctx.fill();
      if (lidY >= -6) { ctx.beginPath(); line(ctx, x - 6.5, ey + lidY, x + 6.5, ey + lidY); ctx.lineWidth = 2.4; ctx.stroke(); }
      ctx.beginPath(); circ(ctx, x + 1.6, ey + (lidY < -6 ? -2.4 : 2), 1.3); ctx.fillStyle = '#FFFFFF'; ctx.fill();
    }
    // thick straight eyebrows (the right one does all the talking)
    var bl = ox - 12.5, br = ox + 12.5, by = ey - 11, rz = J.brow * 4.5;
    ctx.beginPath(); ctx.lineCap = 'butt';
    if (f === 'boo') { line(ctx, bl - 7.5, by - 2, bl + 6, by + 3); line(ctx, br - 6, by + 3, br + 7.5, by - 2); }
    else if (f === 'scared') { line(ctx, bl - 7.5, by - 3, bl + 6, by - 3.5); line(ctx, br - 6, by - 3.5, br + 7.5, by - 3); }
    else { line(ctx, bl - 7.5, by, bl + 6, by); line(ctx, br - 6, by - rz * 0.5, br + 7.5, by - rz); }
    ctx.lineWidth = 5; ctx.stroke(); ctx.lineCap = 'round';
    // tiny mouth. It does not smile.
    var my = 21;
    ctx.beginPath();
    if (f === 'boo') {
      ell(ctx, ox, my + 1, 7.5, 9.5, 0); fillStroke(ctx, c.mouth, 2.6);
      ctx.beginPath(); ctx.moveTo(ox - 5.5, my - 6.5); ctx.lineTo(ox - 3.5, my - 1); ctx.lineTo(ox - 1.5, my - 7.5); ctx.closePath();
      ctx.moveTo(ox + 5.5, my - 6.5); ctx.lineTo(ox + 3.5, my - 1); ctx.lineTo(ox + 1.5, my - 7.5); ctx.closePath();
      fillStroke(ctx, '#FFFFFF', 1.3);
    } else if (f === 'scared') {
      ell(ctx, ox, my, 2.4, 3, 0); ctx.fillStyle = INK; ctx.fill();
    } else {
      line(ctx, ox - 4, my, ox + 4, my); ctx.lineWidth = 2.8; ctx.stroke();
    }
  }

  // ---------- heads ----------
  function drawHead(ctx, id, Bd, c) {
    var RX = Bd.RX, RY = Bd.RY, t = J.t, back = J.back, i, x, y;
    ctx.strokeStyle = INK;

    // ---- behind the face ----
    if (id === 'lily') {
      var fy = RY * 0.55 + J.swing * 4 + J.flare * 2;
      ctx.beginPath(); ell(ctx, 0, 3, RX + 5, RY + 4, 0); circ(ctx, -RX - 3, fy, 9.5); circ(ctx, RX + 3, fy, 9.5);
      fillStroke(ctx, c.hair, lw);
    } else if (id === 'billy') {
      ctx.beginPath(); ell(ctx, -RX - 1, 6, 10, 13, 0); ell(ctx, RX, 8, 7.5, 10, 0); fillStroke(ctx, c.skin, lw);
      ctx.beginPath(); ctx.arc(-RX - 1, 6, 5.5, PI * 0.6, PI * 1.4); ctx.moveTo(RX + 4 * cos(-PI * 0.4), 8 + 4 * sin(-PI * 0.4)); ctx.arc(RX, 8, 4, -PI * 0.4, PI * 0.4);
      ctx.strokeStyle = c.skinD; ctx.lineWidth = 2.4; ctx.stroke(); ctx.strokeStyle = INK;
    } else {
      ctx.beginPath(); ell(ctx, 0, 0, RX + 4, RY + 1, 0); fillStroke(ctx, c.hair, lw);
      // plaits: hang with gravity (undo the body/head tilt), swing, float up when weightless
      var g = -(J.lean + J.tilt) * 0.85, side, a, px, py, k2;
      ctx.beginPath();
      for (side = -1; side <= 1; side += 2) {
        px = side * RX * 0.8; py = RY * 0.42;
        for (i = 0; i < 6; i++) {
          a = g + J.swing * (0.35 + i * 0.12) + side * J.float * (0.5 + i * 0.16);
          px += sin(a) * (i ? 10.5 : 4); py += cos(a) * (i ? 10.5 : 4);
          ell(ctx, px + ((i & 1) ? 1.2 : -1.2) * side, py, 7.4, 6.3, -a);
        }
        if (side < 0) { G.p1x = px; G.p1y = py; G.p1a = a; } else { G.p2x = px; G.p2y = py; G.p2a = a; }
      }
      fillStroke(ctx, c.hair, lw * 0.8);
      ctx.beginPath(); // tufts below the ties
      for (k2 = 0; k2 < 2; k2++) {
        px = k2 ? G.p2x : G.p1x; py = k2 ? G.p2y : G.p1y; a = k2 ? G.p2a : G.p1a;
        x = px + sin(a) * 8; y = py + cos(a) * 8;
        ctx.moveTo(x + cos(a) * 4.5, y - sin(a) * 4.5); ctx.lineTo(x + sin(a) * 11, y + cos(a) * 11); ctx.lineTo(x - cos(a) * 4.5, y + sin(a) * 4.5); ctx.closePath();
      }
      fillStroke(ctx, c.hair, lw * 0.7);
      ctx.beginPath();
      for (k2 = 0; k2 < 2; k2++) {
        px = k2 ? G.p2x : G.p1x; py = k2 ? G.p2y : G.p1y; a = k2 ? G.p2a : G.p1a;
        ell(ctx, px + sin(a) * 7, py + cos(a) * 7, 5.5, 3.2, -a);
      }
      fillStroke(ctx, c.tie, lw * 0.6);
    }

    // ---- the face itself ----
    ctx.beginPath(); ell(ctx, 0, 0, RX, RY, 0); fillStroke(ctx, c.skin, lw);

    if (back) { // spinning: we see the back of the head
      ctx.beginPath();
      if (id === 'billy') { ell(ctx, 0, -RY * 0.18, RX * 1.02, RY * 0.86, 0); }
      else ell(ctx, 0, 1, RX + 2, RY + 2, 0);
      fillStroke(ctx, c.hair, lw);
    } else if (id === 'lily') faceLily(ctx, c);
    else if (id === 'billy') faceBilly(ctx, c);
    else faceFlorence(ctx, c);

    // ---- hair on top + headwear ----
    if (id === 'lily') {
      if (!back) {
        ctx.beginPath();
        ctx.moveTo(-RX - 2, 2); ctx.ellipse(0, 0, RX + 2, RY + 2, 0, PI, TAU);
        ctx.quadraticCurveTo(RX * 0.8, -RY * 0.12, RX * 0.45, -RY * 0.46);
        ctx.quadraticCurveTo(RX * 0.25, -RY * 0.2, -RX * 0.1, -RY * 0.42);
        ctx.quadraticCurveTo(-RX * 0.45, -RY * 0.22, -RX * 0.62, -RY * 0.5);
        ctx.quadraticCurveTo(-RX * 0.85, -RY * 0.2, -RX - 2, 2);
        ctx.closePath(); fillStroke(ctx, c.hair, lw);
      }
      ctx.beginPath(); ctx.ellipse(0, -2, RX * 0.76, RY * 0.8, 0, PI * 1.22, PI * 1.46);
      ctx.strokeStyle = c.hairL; ctx.lineWidth = 3.6; ctx.stroke();
      // kitten ears (behind the band), inner ear = the outer triangle shrunk toward its middle
      var tw = env(mod(t + 0.7, 4.3), 0, 0.3, 0.1) * 0.05 + J.jiggle * 0.02; // ear twitch
      var ea, eb, ec, sgn, x1, y1, x2, y2, x3, y3, mx, my2, pass;
      for (pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (sgn = -1; sgn <= 1; sgn += 2) {
          ea = sgn < 0 ? PI * 1.2 : PI * 1.8; eb = sgn < 0 ? PI * 1.27 - tw : PI * 1.73 + tw; ec = sgn < 0 ? PI * 1.4 : PI * 1.6;
          x1 = RX * 0.9 * cos(ea); y1 = RY * 0.9 * sin(ea); x2 = RX * 1.62 * cos(eb); y2 = RY * 1.62 * sin(eb); x3 = RX * 0.94 * cos(ec); y3 = RY * 0.94 * sin(ec);
          if (pass) { mx = (x1 + x2 + x3) / 3; my2 = (y1 + y2 + y3) / 3; mx += (x2 - mx) * 0.18; my2 += (y2 - my2) * 0.18; x1 = mx + (x1 - mx) * 0.55; y1 = my2 + (y1 - my2) * 0.55; x2 = mx + (x2 - mx) * 0.55; y2 = my2 + (y2 - my2) * 0.55; x3 = mx + (x3 - mx) * 0.55; y3 = my2 + (y3 - my2) * 0.55; }
          ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath();
        }
        if (pass) { ctx.fillStyle = c.earIn; ctx.fill(); } else fillStroke(ctx, c.band, lw);
      }
      ctx.beginPath(); ctx.ellipse(0, 0, RX * 0.97, RY * 0.97, 0, PI * 1.12, PI * 1.88);
      ctx.strokeStyle = INK; ctx.lineWidth = 6 + lw * 2; ctx.stroke();
      ctx.strokeStyle = c.band; ctx.lineWidth = 6; ctx.stroke();
      // bow on the band
      ctx.save(); ctx.translate(RX * 0.9, -RY * 0.37); ctx.rotate(-0.75); ctx.scale(0.88, 0.88);
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(-13, -8); ctx.quadraticCurveTo(-17, 0, -13, 8); ctx.closePath();
      ctx.moveTo(0, 0); ctx.lineTo(13, -8); ctx.quadraticCurveTo(17, 0, 13, 8); ctx.closePath();
      fillStroke(ctx, c.bow, lw * 0.85);
      ctx.beginPath(); circ(ctx, 0, 0, 4.5); fillStroke(ctx, c.bow, lw * 0.7);
      ctx.restore();
    } else if (id === 'billy') {
      var jg = J.jiggle * 2.6, up = 1 + J.hairUp * 0.28, n = BILLY_HAIR.length / 2;
      ctx.beginPath();
      for (i = 0; i < n; i++) {
        x = BILLY_HAIR[i * 2] * RX; y = BILLY_HAIR[i * 2 + 1] * RY;
        if (i < BH_OUTER && (i & 1)) { y = y * up + sin(t * 13 + i * 1.7) * jg; x += sin(t * 11 + i) * jg * 0.6; }
        if (back && i >= BH_OUTER) y = -RY * 0.1;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath(); fillStroke(ctx, c.hair, lw);
      ctx.beginPath(); line(ctx, -RX * 0.62, -RY * 0.8, -RX * 0.7, -RY * 0.95); line(ctx, RX * 0.1, -RY * 0.92, RX * 0.13, -RY * 1.12); line(ctx, RX * 0.58, -RY * 0.86, RX * 0.6, -RY * 1.02);
      ctx.strokeStyle = c.hairD; ctx.lineWidth = 2.6; ctx.stroke(); ctx.strokeStyle = INK;
    } else {
      if (!back) { // blunt fringe + side curtains framing the face
        ctx.beginPath();
        ctx.moveTo(-RX * 0.7, RY * 0.48); ctx.lineTo(-RX * 0.8, -RY * 0.37); ctx.lineTo(RX * 0.8, -RY * 0.37); ctx.lineTo(RX * 0.7, RY * 0.48);
        ctx.lineTo(RX * 1.03, RY * 0.4);
        ctx.ellipse(0, 0, RX * 1.07, RY * 1.06, 0, PI * 0.12, PI * 0.88, true);
        ctx.closePath(); fillStroke(ctx, c.hair, lw);
      }
      ctx.beginPath(); ctx.ellipse(0, -2, RX * 0.8, RY * 0.84, 0, PI * 1.24, PI * 1.56); // gloss
      ctx.moveTo(RX * 1.07 - 3, 0); ctx.ellipse(0, 0, RX * 1.07 - 3, RY * 1.06 - 3, 0, 0, -PI * 0.4, true); // moonlight rim
      ctx.strokeStyle = c.hairL; ctx.lineWidth = 3.2; ctx.stroke(); ctx.strokeStyle = INK;
    }

    // ---- soot + smoke ----
    if (J.soot) {
      ctx.globalAlpha = 0.5; ctx.fillStyle = SOOT;
      ctx.beginPath(); ell(ctx, -RX * 0.45, RY * 0.38, 9, 6, 0.2); ell(ctx, RX * 0.52, -RY * 0.02, 7, 5, -0.3); ell(ctx, RX * 0.05, RY * 0.72, 6, 4, 0); ctx.fill();
      ctx.globalAlpha = 1; ctx.strokeStyle = INK;
      ctx.beginPath(); // frazzled strands
      for (i = -1; i <= 1; i++) {
        x = i * 11; y = -RY - (id === 'billy' ? 18 : 2);
        ctx.moveTo(x, y); ctx.lineTo(x - 4, y - 6); ctx.lineTo(x + 3, y - 10); ctx.lineTo(x - 2, y - 15);
      }
      ctx.lineWidth = 2.4; ctx.stroke();
      ctx.fillStyle = SMOKE;
      for (i = 0; i < 3; i++) {
        var ph = mod(t * 0.7 + i / 3, 1);
        ctx.globalAlpha = (1 - ph) * 0.6;
        ctx.beginPath(); circ(ctx, sin(t * 2 + i * 2) * 8 + (i - 1) * 12, -RY - 20 - ph * 42, 5 + ph * 8); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ---------- public ----------
  function draw(ctx, id, x, y, scale, ps) {
    if (!BODY[id]) id = 'lily';
    scale = scale || 1;
    pose(id, ps); solve(id);
    var Bd = BODY[id], c = COL[id];
    lw = max(LW, 1.3 / scale);
    var kx = scale * J.facing * J.sx, ky = scale * J.sy;
    // ground shadow (shrinks and fades when airborne)
    var sh = 1 - min(0.55, J.lift / 110);
    ctx.save();
    ctx.globalAlpha = 0.07 + 0.16 * sh; ctx.fillStyle = INK;
    ctx.beginPath(); ctx.ellipse(x + J.rootX * kx * 0.6, y, 36 * scale * sh, 7.5 * scale * sh, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.translate(x, y); ctx.scale(kx, ky);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    drawLegs(ctx, id, Bd, c);
    ctx.save(); // torso frame
    ctx.translate(G.hipX, G.hipY); ctx.rotate(J.lean);
    ctx.save(); ctx.scale(1, J.tsy); drawTorso(ctx, id, Bd, c); ctx.restore();
    ctx.save(); // head frame
    ctx.translate(0, -G.nl); ctx.rotate(J.tilt + Bd.TILT); ctx.translate(Bd.HX, -(Bd.NECK + Bd.RY));
    if (J.hsx !== 1 || J.hsy !== 1) ctx.scale(J.hsx, J.hsy);
    drawHead(ctx, id, Bd, c);
    if (ps && ps.mask) {
      var mr = (Bd.RX + Bd.RY) * 0.5 * 1.2;
      if (kx < 0) ctx.scale(-1, 1); // never show the mask mirrored
      try { ctx.drawImage(ps.mask, -mr, -mr, mr * 2, mr * 2); } catch (e) { /* not drawable */ }
    }
    ctx.restore();
    drawArms(ctx, id, Bd, c);
    ctx.restore();
    ctx.restore();
  }

  function headAnchor(id, x, y, scale, ps) {
    if (!BODY[id]) id = 'lily';
    scale = scale || 1;
    pose(id, ps); solve(id);
    var Bd = BODY[id];
    return { x: x + G.hcx * scale * J.facing * J.sx, y: y + G.hcy * scale * J.sy, r: (Bd.RX + Bd.RY) * 0.5 * scale * abs(J.sy) * J.hsy };
  }

  // where the head sits in the idle pose (portrait framing follows only part of any move)
  var IDLE_HEAD = {};
  (function () {
    for (var id in BODY) { pose(id, IDLE_POSE); solve(id); IDLE_HEAD[id] = { x: G.hcx, y: G.hcy }; }
  })();

  function portrait(ctx, id, x, y, size, ps) {
    if (!BODY[id]) id = 'lily';
    ps = ps || IDLE_POSE;
    var s = size / 150;
    pose(id, ps); solve(id);
    var hx = G.hcx * s * J.facing * J.sx, hy = G.hcy * s * J.sy, ih = IDLE_HEAD[id];
    var tx = x + (hx - ih.x * s * J.facing) * 0.3, ty = y - size * 0.04 + (hy - ih.y * s) * 0.3;
    ctx.save();
    ctx.beginPath(); ctx.rect(x - size / 2, y - size / 2, size, size); ctx.clip();
    draw(ctx, id, tx - hx, ty - hy, s, ps);
    ctx.restore();
  }

  var Chars = { info: info, moves: MOVES, draw: draw, portrait: portrait, headAnchor: headAnchor };
  if (window.Party) window.Party.Chars = Chars;
})();
