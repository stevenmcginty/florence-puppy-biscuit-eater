/* Florence's Gloom Dash - GD.ui (J4): all DOM UI, economy, wardrobe, Advent Calendar, missions.
 *
 * Design language: "Gilded Gothic Christmas Card" - midnight/plum glass, gold-foil edges, bone type, cherry accents.
 * Everything is built from JS into #ui; styles live in index.html (<style>, "UI styles" block). No assets, no network.
 *
 * Contract (spec 9, 11, 12, 13, 17):
 *   GD.ui.init()  - builds the DOM, wires the bus, shows the title, calls GD.game.lobby(true).
 *   Reads GD.state once per animation frame (HUD), writes the DOM only when a value changed.
 *   Writes save keys: coins best owned equipped name settings missions advent unlockedSeasons tutorialDone
 *                     (+ hintsSeen, stats, nameAsked). Emits settings:changed, equipped:changed (+ coins:changed, shop:buy, mission:done).
 */
(function () {
  'use strict';
  var GD = window.GD = window.GD || {};
  var U = GD.util || {};
  var UI = GD.ui = GD.ui || {};

  /* ================================================================== small helpers */
  var doc = document;
  var root = null;                     // #ui
  var T = {};                          // element cache: T.title, T.hud ...
  var inited = false;

  function $(sel, ctx) { return (ctx || root || doc).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || root || doc).querySelectorAll(sel)); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function el(tag, cls, html) { var e = doc.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function fmt(n) { n = Math.round(n || 0); return n.toLocaleString ? n.toLocaleString('en-GB') : String(n); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function later(fn, ms) { return setTimeout(function () { try { fn(); } catch (e) { console.error('[GD.ui]', e); } }, ms); }
  function reduced() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  function isTouch() { return U.isTouch ? U.isTouch() : ('ontouchstart' in window); }
  var userActed = false;
  function vib(ms) { try { if (userActed && navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ } }
  function sfx(name, o) { try { if (GD.sound && GD.sound.sfx) GD.sound.sfx(name, o); } catch (e) { /* sound must never break the UI */ } }
  function music(id, o) { try { if (GD.sound && GD.sound.music) GD.sound.music(id, o); } catch (e) { /* ignore */ } }
  function snd(fn, a) { try { if (GD.sound && GD.sound[fn]) GD.sound[fn](a); } catch (e) { /* ignore */ } }
  /* call GD.game.<fn>(...) if it exists; never throws */
  function game(fn, a) {
    if (fn === 'preview' && a && typeof a === 'object') { var c = {}; for (var k in a) c[k] = a[k]; c.character = Eco.character(); a = c; }
    try { if (GD.game && typeof GD.game[fn] === 'function') return GD.game[fn](a); } catch (e) { console.error('[GD.ui] GD.game.' + fn + ' threw:', e); }
    return undefined;
  }
  function emit(n, d) { if (GD.bus) GD.bus.emit(n, d); }

  /* ================================================================== copy (gloomy, dry, loving) */
  var COPY = {
    greetings: ['Another day. Sigh.', 'Welcome back. Try not to enjoy it.', 'Oh good. More cheerfulness to avoid.', 'The gloom awaits.', 'Ready to be unimpressed?', 'Coats on. Smiles off.', 'Dark mornings, dark thoughts, lovely.', 'Gloomy and proud of it.'],
    caught: ['She smiled! The Crew is insufferable.', 'Oh no. It\'s... a grin.', 'Cheeriness levels: critical.', 'A smile was detected. Disgusting.', 'The Crew hugged her. Everyone suffered.', 'That was not a smile. That was a glitch.', 'Smile count: one. Dignity count: shaken.', 'Face muscles: betrayed her.', 'Smiles are free. She will be sending an invoice.', 'Tragic. Wonderful. Mostly tragic.', 'The Crew always did sound like they\'d won.', 'She will be gloomy again by teatime.', 'Somewhere, a bat sighed.', 'Cheerful people: 1. Florence: 0. Recount requested.', 'Her left cheek twitched. Bad sign.'],
    caughtD: ['Delilah giggled — the Crew is delighted!', 'Hugs all round. Delilah approves.', 'Caught! Mostly by cuddles.', 'The Crew said "boo-hoo". Delilah said "hee-hee".', 'That was the best chase ever, apparently.', 'Delilah got a hug. A big one. Two big ones.', 'Giggle count: loads. Dignity count: none needed.', 'The elves are thrilled. Delilah is thrilled. Everyone is thrilled.'],
    caughtS: ['Both sisters got a hug!', 'Group hug! Florence is pretending not to enjoy it.', 'Caught together. Delilah giggled; Florence sighed.', 'The Crew hugged them both. One sister cheered.', 'Two sisters, one huge cuddle.', 'Delilah: "Again!" Florence: "...Fine."'],
    kicker: { florence: 'Caught by the Cheery Crew', delilah: 'Hugged by the Cheery Crew', sisters: 'Group hug from the Cheery Crew' },
    heroName: { florence: 'Florence', delilah: 'Delilah', sisters: 'The Sisters' },
    heroTag: { florence: 'Gloomy', delilah: 'Giggly', sisters: 'Together' },
    heroLabel: { florence: 'GLOOM', delilah: 'GIGGLE', sisters: 'SISTERS' },
    sistersHint: 'Finish the Christmas Quest to unlock the Sisters!',
    finale: ['Merry Gloomy Christmas!', 'She ran the whole year. She did NOT smile. Mostly.'],
    ordinal: ['1st', '2nd', '3rd'],
    seasonTag: { winter: 'Snow. Fairy lights. Unavoidable.', spring: 'Flowers. Everywhere. Why.', summer: 'The sun is smiling again. Rude.', autumn: 'Finally. Proper weather.' },
    seasonIcon: { winter: 'snow', spring: 'flower', summer: 'sun', autumn: 'pumpkin' },
    eventSub: { iceslide: 'Ice rink. Steer gently.', storm: 'She loves it. Thunder!', heatwave: 'Parasol up. Grumble.', ghostparade: 'Friendly ghosts. Mind the bobbing.' },
    tips: ['Smiling is for other people.', 'Coins make the Boo meter fill. Collect them all.', 'Tombstones are just friendly stones.', 'Presents are mysterious. So is everything else.']
  };

  /* ================================================================== SVG icon library (48x48 viewBox) */
  var G_STROKE = 'fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"';
  var BAT_PATH = 'M24 17 22.5 10 20 17.500C16 14.500 9 13.500 3 19 6 19 8 20.500 9 23 10.500 21.500 13 21.500 14.500 24 16 22.500 18 22.500 19.500 25L21 32Q24 36 27 32L28.500 25C30 22.500 32 22.500 33.500 24 35 21.500 37.500 21.500 39 23 40 20.500 42 19 45 19 39 13.500 32 14.500 28 17.500L25.500 10z';
  var ICONS = {
    /* ---- line glyphs (inherit colour) ---- */
    pause: '<rect x="12" y="9" width="8" height="30" rx="3.2" fill="currentColor"/><rect x="28" y="9" width="8" height="30" rx="3.2" fill="currentColor"/>',
    play: '<path d="M16 10.5 38 24 16 37.5z" fill="currentColor" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/>',
    lock: '<rect x="11" y="21" width="26" height="20" rx="5" fill="currentColor"/><path d="M16.5 21v-5.5a7.5 7.5 0 0 1 15 0V21" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="24" cy="30" r="3" fill="#14102B"/><rect x="22.6" y="30" width="2.8" height="6" rx="1.4" fill="#14102B"/>',
    home: '<g ' + G_STROKE + '><path d="M6 24 24 8l18 16"/><path d="M12 20v19h24V20"/><path d="M20 39V28h8v11"/></g>',
    gear: '<g ' + G_STROKE + '><circle cx="24" cy="24" r="14.5" stroke-width="5.4" stroke-dasharray="5.7 5.7" stroke-linecap="butt"/><circle cx="24" cy="24" r="10"/><circle cx="24" cy="24" r="4"/></g>',
    help: '<g ' + G_STROKE + '><circle cx="24" cy="24" r="17"/><path d="M18.5 19.5a5.6 5.6 0 1 1 8.4 4.8c-1.9 1.1-2.9 2.1-2.9 4.2"/></g><circle cx="24" cy="34.3" r="2.3" fill="currentColor"/>',
    list: '<g ' + G_STROKE + '><rect x="9" y="8" width="30" height="34" rx="5"/><path d="M17 8V6.5h14V8"/><path d="m15 20 3 3 5-6M15 32l3 3 5-6" stroke-width="3.2"/><path d="M28 21h6M28 33h6" stroke-width="3.2"/></g>',
    hanger: '<g ' + G_STROKE + '><path d="M24 17.5v-1.2c0-2.5 3.8-2.8 3.8-6.2a3.8 3.8 0 0 0-7.6 0"/><path d="M24 17.5 6.5 31.5c-2.2 1.8-1 5 1.800 5h31.400c2.800 0 4-3.200 1.800-5z"/></g>',
    adventhouse: '<g ' + G_STROKE + '><path d="M7 23 24 9l17 14"/><path d="M11 20v21h26V20"/><path d="M20.500 41V30a3.500 3.500 0 0 1 7 0v11"/></g><path d="m24 2.800 1.300 2.700 3 .4-2.200 2.100.5 3-2.600-1.400-2.700 1.400.5-3-2.100-2.100 3-.4z" fill="currentColor"/>',
    full: '<g ' + G_STROKE + '><path d="M8 18V8h10M30 8h10v10M40 30v10H30M18 40H8V30"/></g>',
    fullexit: '<g ' + G_STROKE + '><path d="M18 8v10H8M40 18H30V8M30 40V30h10M8 30h10v10"/></g>',
    sound: '<g ' + G_STROKE + '><path d="M6 19h6l9-7v24l-9-7H6z" fill="currentColor"/><path d="M29 18.500a8 8 0 0 1 0 11M34 13.500a15 15 0 0 1 0 21"/></g>',
    soundoff: '<g ' + G_STROKE + '><path d="M6 19h6l9-7v24l-9-7H6z" fill="currentColor"/><path d="m30 19 10 10M40 19 30 29"/></g>',
    music: '<g ' + G_STROKE + '><path d="M18 35V11l20-4v24"/><circle cx="12.500" cy="35.500" r="5.500" fill="currentColor"/><circle cx="32.500" cy="31.500" r="5.500" fill="currentColor"/></g>',
    musicoff: '<g ' + G_STROKE + '><path d="M18 35V11l20-4v24"/><circle cx="12.500" cy="35.500" r="5.500" fill="currentColor"/><circle cx="32.500" cy="31.500" r="5.500" fill="currentColor"/><path d="M5 6l38 36" stroke="#14102B" stroke-width="8"/><path d="M5 6l38 36"/></g>',
    back: '<g ' + G_STROKE + ' stroke-width="4.4"><path d="M30 8 14 24l16 16"/></g>',
    close: '<g ' + G_STROKE + ' stroke-width="4.4"><path d="m11 11 26 26M37 11 11 37"/></g>',
    check: '<g ' + G_STROKE + ' stroke-width="5"><path d="m9 25 10 10 20-22"/></g>',
    star: '<path d="m24 4 5.800 12 13.200 1.700-9.700 9.100 2.500 13.100L24 33.500 12.200 39.900l2.500-13.100L5 17.700 18.200 16z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
    sparkle: '<path d="M24 3c1.500 9 4.500 16.500 21 21-16.500 4.500-19.500 12-21 21-1.500-9-4.500-16.500-21-21C19.500 19.500 22.500 12 24 3z" fill="currentColor"/>',
    run: '<g ' + G_STROKE + '><circle cx="29" cy="9" r="3.600" fill="currentColor"/><path d="m22 17 5-3 6 6 6 1M27 14l-4 10 7 5 2 11M23 24l-7 5-8-2"/></g>',
    infinity: '<g ' + G_STROKE + ' stroke-width="4.4"><path d="M24 24c-3-5-6-8-10-8a8 8 0 0 0 0 16c4 0 7-3 10-8 3-5 6-8 10-8a8 8 0 0 1 0 16c-4 0-7-3-10-8z"/></g>',
    flag: '<g ' + G_STROKE + '><path d="M11 42V6"/><path d="M11 8h26l-6 8 6 8H11z" fill="currentColor"/></g>',
    arrowup: '<g ' + G_STROKE + ' stroke-width="4.8"><path d="M24 40V9M11 21 24 8l13 13"/></g>',
    arrowdown: '<g ' + G_STROKE + ' stroke-width="4.8"><path d="M24 8v31M11 27l13 13 13-13"/></g>',
    arrowleft: '<g ' + G_STROKE + ' stroke-width="4.8"><path d="M40 24H9M21 11 8 24l13 13"/></g>',
    arrowright: '<g ' + G_STROKE + ' stroke-width="4.8"><path d="M8 24h31M27 11l13 13-13 13"/></g>',
    snow: '<g ' + G_STROKE + ' stroke-width="3.200"><path d="M24 5v38M7.500 14.500l33 19M7.500 33.500l33-19"/><path d="m19 8 5 4 5-4M19 40l5-4 5 4M9 21l6 1-1 6M39 21l-6 1 1 6M9 27l5 3M39 27l-5 3" stroke-width="2.600"/></g>',
    flower: '<g fill="currentColor"><circle cx="24" cy="10.500" r="7"/><circle cx="37" cy="20" r="7"/><circle cx="32" cy="35.500" r="7"/><circle cx="16" cy="35.500" r="7"/><circle cx="11" cy="20" r="7"/></g><circle cx="24" cy="24" r="7" fill="#FFC83D"/>',
    sun: '<g ' + G_STROKE + ' stroke-width="4"><circle cx="24" cy="24" r="9" fill="currentColor"/><path d="M24 4v6M24 38v6M4 24h6M38 24h6M9.900 9.900l4.200 4.200M33.900 33.900l4.200 4.200M9.900 38.100l4.200-4.200M33.900 14.100l4.200-4.200"/></g>',
    pumpkin: '<path d="M24 12c-3-2-8-1-12 3-5 5-5 15-1 20 3 4 8 6 13 6s10-2 13-6c4-5 4-15-1-20-4-4-9-5-12-3z" fill="currentColor"/><path d="M24 12c0-3 1-6 4-8" fill="none" stroke="#1B6B4A" stroke-width="4" stroke-linecap="round"/><path d="m16 22 5 4-9 .5zM32 22l-5 4 9 .5zM17 33c3 4 11 4 14 0-3 1-5 2-7 .5-2 1.500-4 .5-7-.5z" fill="#14102B"/>',
    bat: '<path d="' + BAT_PATH + '" fill="currentColor"/>',
    holly: '<path d="M24 24c-4-9-12-9-17-5 3 3 3 8 6 9 3 .8 5-1 6-2 1 1 3 2.500 6 2 3-1 3-6 6-9-5-4-13-4-17 5z" fill="#1B6B4A"/><circle cx="21" cy="26" r="4.500" fill="#E53935"/><circle cx="28" cy="25" r="4.500" fill="#E53935"/><circle cx="24.500" cy="31" r="4.500" fill="#E53935"/>',
    trophy: '<path d="M14 6h20v12c0 7-4.500 12-10 12S14 25 14 18z" fill="url(#g-gold)"/><path d="M14 10H6c0 8 3 12 9 13M34 10h8c0 8-3 12-9 13" fill="none" stroke="url(#g-gold)" stroke-width="3.600" stroke-linecap="round"/><rect x="21" y="29" width="6" height="8" fill="#E8A317"/><rect x="14" y="37" width="20" height="6" rx="2.500" fill="url(#g-gold)"/><path d="M19 11v8" stroke="#FFF6D0" stroke-width="2.600" stroke-linecap="round" opacity=".7"/>',
    /* ---- colourful emblems ---- */
    coin: '<circle cx="24" cy="24" r="21" fill="url(#g-silver)"/><circle cx="24" cy="24" r="16.800" fill="#1C1233"/><circle cx="24" cy="24" r="16.800" fill="url(#g-coinface)"/><path d="' + BAT_PATH + '" transform="translate(0 5) scale(1)" fill="#DCE3F5"/><path d="M10.500 17a15 15 0 0 1 20-6" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2.200" stroke-linecap="round"/>',
    boo: '<path d="M8 41V22C8 12 15 5 24 5s16 7 16 17v19l-5.300-4.500L29.500 41 24 36.500 18.500 41l-5.200-4.500z" fill="url(#g-ghost)" stroke="#fff" stroke-opacity=".6" stroke-width="1.200"/><ellipse cx="18" cy="21" rx="3.200" ry="4.200" fill="#14102B"/><ellipse cx="30" cy="21" rx="3.200" ry="4.200" fill="#14102B"/><ellipse cx="24" cy="31" rx="4.200" ry="5" fill="#14102B"/><circle cx="19" cy="19.500" r="1.200" fill="#fff"/><circle cx="31" cy="19.500" r="1.200" fill="#fff"/>',
    magnet: '<path d="M7 40V22a17 17 0 0 1 34 0v18H30.500V22a6.500 6.500 0 0 0-13 0v18z" fill="url(#g-cherry)"/><rect x="7" y="33" width="10.500" height="8" rx="1.500" fill="url(#g-silver)"/><rect x="30.500" y="33" width="10.500" height="8" rx="1.500" fill="url(#g-silver)"/><path d="M11 21a13 13 0 0 1 8-9" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2.600" stroke-linecap="round"/><path d="M24 3v4M13 6l2 3M35 6l-2 3" stroke="#FFC83D" stroke-width="2.600" stroke-linecap="round"/>',
    umbrella: '<path d="M24 5v3" stroke="#CFC8E0" stroke-width="3" stroke-linecap="round"/><path d="M3.500 26C4.500 15 13 8 24 8s19.500 7 20.500 18c-3-3.500-6.500-3.500-9.500-1-2.700-3.200-6.500-3.200-9.500-.2-3-3-6.500-3-9.500 0-3-2.500-6.500-2.500-9.500 1z" fill="url(#g-umb)"/><path d="M24 8c-4 4-5.500 10-5.500 17M24 8c4 4 5.500 10 5.500 17" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="2"/><path d="M24 26v13a4.500 4.500 0 0 1-9 0" fill="none" stroke="#FFC83D" stroke-width="3.400" stroke-linecap="round"/><path d="M11 17c2-4 6-6 10-6.500" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2.400" stroke-linecap="round"/>',
    sleigh: '<path d="M6 36h31a5 5 0 0 0 5-5" fill="none" stroke="#FFC83D" stroke-width="3.400" stroke-linecap="round"/><path d="M10 38V30M30 38V30" stroke="#FFC83D" stroke-width="2.600" stroke-linecap="round"/><path d="M8 17h16l4 6h9c3 0 4 1.500 4 4.500V30H11a4 4 0 0 1-3-6.700z" fill="url(#g-sleighbody)"/><path d="M8 17c0-4 3-6 7-6" fill="none" stroke="#FFC83D" stroke-width="3" stroke-linecap="round"/><circle cx="18" cy="9" r="3" fill="#FFC83D"/><circle cx="18" cy="9" r="5.500" fill="#FFC83D" opacity=".25"/><path d="M13 26h24" stroke="#FFC83D" stroke-width="1.800" opacity=".8"/>',
    x2: '<path d="M2.500 17c4-1 7 0 9 3 2-4 6-6 12.500-6s10.500 2 12.500 6c2-3 5-4 9-3-1 8-5 13-10 15l-4-6H17l-4 6C7.500 30 3.500 25 2.500 17z" fill="url(#g-batwing)"/><circle cx="24" cy="25" r="15" fill="url(#g-gold)" stroke="#fff3c0" stroke-width="1.600"/><text x="24" y="31.500" text-anchor="middle" font-family="Georgia, serif" font-weight="900" font-size="19" fill="#3A1F5C" stroke="#FFF6D0" stroke-width=".6">x2</text>',
    gift: '<rect x="8" y="22" width="32" height="20" rx="2.500" fill="url(#g-giftbody)"/><rect x="5.500" y="15" width="37" height="9" rx="2.500" fill="url(#g-giftlid)"/><rect x="21" y="15" width="6" height="27" fill="url(#g-gold)"/><path d="M24 15c-3-8-12-9-12-4 0 3 6 4 12 4zM24 15c3-8 12-9 12-4 0 3-6 4-12 4z" fill="none" stroke="url(#g-gold)" stroke-width="3.600" stroke-linejoin="round"/><path d="M10 25v13" stroke="#fff" stroke-opacity=".28" stroke-width="2.400" stroke-linecap="round"/>',
    smilecost: '<circle cx="24" cy="24" r="18" fill="#FFC83D"/><path d="M14 28c4 8 16 8 20 0" fill="none" stroke="#14102B" stroke-width="3.400" stroke-linecap="round"/><circle cx="17.500" cy="19" r="2.400" fill="#14102B"/><circle cx="30.500" cy="19" r="2.400" fill="#14102B"/>'
  };
  function ic(name, cls) {
    var b = ICONS[name]; if (b === undefined) b = ICONS.star;
    return '<svg class="ic ic-' + name + (cls ? ' ' + cls : '') + '" viewBox="0 0 48 48" aria-hidden="true" focusable="false">' + b + '</svg>';
  }
  /* shared gradient defs, referenced by url(#g-...) from every emblem (one hidden svg, never display:none) */
  var DEFS = '<svg class="defs" width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0"><defs>' +
    '<linearGradient id="g-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF1B0"/><stop offset=".45" stop-color="#FFC83D"/><stop offset="1" stop-color="#E38B12"/></linearGradient>' +
    '<linearGradient id="g-silver" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F4F7FF"/><stop offset=".5" stop-color="#9AA3C0"/><stop offset="1" stop-color="#5D6585"/></linearGradient>' +
    '<radialGradient id="g-coinface" cx=".35" cy=".3" r=".9"><stop offset="0" stop-color="#4A2D7A"/><stop offset=".6" stop-color="#1C1233"/><stop offset="1" stop-color="#0E0820"/></radialGradient>' +
    '<linearGradient id="g-ghost" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#C9B8F0"/></linearGradient>' +
    '<linearGradient id="g-cherry" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF6B8F"/><stop offset="1" stop-color="#B0123F"/></linearGradient>' +
    '<linearGradient id="g-umb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5B3F8C"/><stop offset=".5" stop-color="#241540"/><stop offset="1" stop-color="#120A24"/></linearGradient>' +
    '<linearGradient id="g-sleighbody" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4B3170"/><stop offset="1" stop-color="#1C1233"/></linearGradient>' +
    '<linearGradient id="g-batwing" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6B3FA3"/><stop offset="1" stop-color="#2A1648"/></linearGradient>' +
    '<linearGradient id="g-giftbody" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#F0484B"/><stop offset="1" stop-color="#A81B2E"/></linearGradient>' +
    '<linearGradient id="g-giftlid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF6A5E"/><stop offset="1" stop-color="#C62431"/></linearGradient>' +
    '</defs></svg>';

  /* ---------------------------------------------------------------- Florence's head (smile-o-meter, end screens, name prompt)
     stage 0 deadpan, 1 uneasy, 2 grimace, 3 caught (forced smile), 4 smug (finale) */
  function head(stage, cls, geom) {
    var mouth, brows, extra = '';
    if (stage === 0) {
      mouth = '<path d="M42.500 71h15" stroke="#14102B" stroke-width="2.800" stroke-linecap="round" fill="none"/>';
      brows = '<path d="M33 49h10M57 49h10" stroke="#14102B" stroke-width="2.400" stroke-linecap="round"/>';
    } else if (stage === 1) {
      mouth = '<path d="M41 72q3.200-3.600 6.500 0t6.500 0 6 -2" stroke="#14102B" stroke-width="2.800" stroke-linecap="round" fill="none"/>';
      brows = '<path d="M33 51l10-3M57 48l10 3" stroke="#14102B" stroke-width="2.400" stroke-linecap="round"/>';
      extra = '<path d="M73 38q4 6 0 9-4-3 0-9z" fill="#9BD8FF" stroke="#fff" stroke-width=".8"/>';
    } else if (stage === 2) {
      mouth = '<rect x="37" y="66" width="26" height="11" rx="3.500" fill="#F4EFE6" stroke="#14102B" stroke-width="2.600"/><path d="M45.500 66v11M54.500 66v11M37 71.500h26" stroke="#14102B" stroke-width="1.800"/>';
      brows = '<path d="M31 54l12-7M69 54 57 47" stroke="#14102B" stroke-width="2.800" stroke-linecap="round"/>';
      extra = '<path d="M76 34q5 7 0 11-5-4 0-11z" fill="#9BD8FF" stroke="#fff" stroke-width=".8"/><path d="M22 40l-4-3M20 47l-5 0" stroke="#FFC83D" stroke-width="2.200" stroke-linecap="round"/>';
    } else if (stage === 3) {
      mouth = '<path d="M33 66q17 22 34 0z" fill="#F4EFE6" stroke="#14102B" stroke-width="2.800" stroke-linejoin="round"/><path d="M41 68v6M50 68v8M59 68v6" stroke="#14102B" stroke-width="1.600"/>';
      brows = '<path d="M32 47l11 3M68 47l-11 3" stroke="#14102B" stroke-width="2.600" stroke-linecap="round"/>';
      extra = '<path d="M25 56q-2 4 0 6M75 56q2 4 0 6" stroke="#E7778C" stroke-width="2.600" stroke-linecap="round" fill="none"/><path d="M77 33l5-5M80 40h6M23 33l-5-5" stroke="#FFC83D" stroke-width="2.400" stroke-linecap="round"/>';
    } else {
      mouth = '<path d="M43 71q8 3.500 15-2" stroke="#14102B" stroke-width="2.800" stroke-linecap="round" fill="none"/>';
      brows = '<path d="M33 48h10M57 46l10 -1" stroke="#14102B" stroke-width="2.400" stroke-linecap="round"/>';
    }
    var eyeR = stage === 3 ? 3.500 : 2.800;
    var eyes = '<ellipse cx="38" cy="58" rx="' + eyeR + '" ry="' + (eyeR + .4) + '" fill="#14102B"/><ellipse cx="62" cy="58" rx="' + eyeR + '" ry="' + (eyeR + .4) + '" fill="#14102B"/>' +
      '<circle cx="39" cy="56.800" r="1" fill="#fff"/><circle cx="63" cy="56.800" r="1" fill="#fff"/>';
    if (stage === 4) eyes = '<path d="M33 58q5-3.500 10 0M57 58q5-3.500 10 0" stroke="#14102B" stroke-width="3" stroke-linecap="round" fill="none"/>';
    return (geom ? '<svg ' + geom + ' viewBox="0 0 100 100">' : '<svg class="head head-' + stage + (cls ? ' ' + cls : '') + '" viewBox="0 0 100 100" aria-hidden="true" focusable="false">') +
      '<path d="M17 52C12 70 14 88 22 96l6-2c-4-12-2-26 2-40z" fill="#14102B"/><path d="M83 52c5 18 3 36-5 44l-6-2c4-12 2-26-2-40z" fill="#14102B"/>' +
      '<rect x="12" y="76" width="9" height="20" rx="4.500" fill="#1B1432"/><rect x="79" y="76" width="9" height="20" rx="4.500" fill="#1B1432"/>' +
      '<circle cx="16.500" cy="94" r="4" fill="#C2185B"/><circle cx="83.500" cy="94" r="4" fill="#C2185B"/>' +
      '<ellipse cx="50" cy="58" rx="31" ry="30" fill="#DFE4F0"/><ellipse cx="50" cy="64" rx="27" ry="23" fill="#EEF1F8" opacity=".55"/>' +
      '<path d="M18 58C16 30 30 14 50 14s34 16 32 44c-3-9-6-14-9-18-14 6-32 6-46 0-3 4-6 9-9 18z" fill="#14102B"/>' +
      '<path d="M26 38q24 8 48 0" stroke="#2A2148" stroke-width="2" fill="none" opacity=".8"/>' +
      '<path d="M32 22q6-6 16-7" stroke="#fff" stroke-opacity=".22" stroke-width="3" stroke-linecap="round" fill="none"/>' +
      brows + eyes + '<circle cx="31" cy="68" r="4" fill="#E7B7C8" opacity=".35"/><circle cx="69" cy="68" r="4" fill="#E7B7C8" opacity=".35"/>' + mouth + extra + '</svg>';
  }

  /* ---------------------------------------------------------------- Delilah's head: happy face, blonde bunches, patchwork jacket collar
     stage 0 happy, 1 wobbly (worried), 2 oh-no (shocked), 3 giggle (hugged), 4 wink */
  function delilah(stage, cls, geom) {
    var mouth, eyes, brows = '<path d="M31 45q6-3 12-1M57 44q6-2 12 1" stroke="#9a6a1c" stroke-width="2.200" stroke-linecap="round" fill="none"/>', extra = '';
    var eye = function (cx, cy) { return '<ellipse cx="' + cx + '" cy="' + cy + '" rx="3.600" ry="4.400" fill="#3a2418"/><circle cx="' + (cx + 1.300) + '" cy="' + (cy - 1.600) + '" r="1.400" fill="#fff"/><circle cx="' + (cx - 1.200) + '" cy="' + (cy + 1.500) + '" r=".7" fill="#fff"/>'; };
    eyes = eye(38, 54) + eye(62, 54);
    if (stage === 1) {
      mouth = '<path d="M41 68q3-3.500 6 0t6 0 6 0" stroke="#7a3b2a" stroke-width="2.600" stroke-linecap="round" fill="none"/>';
      brows = '<path d="M31 47l12-4M57 43l12 4" stroke="#9a6a1c" stroke-width="2.200" stroke-linecap="round"/>';
      extra = '<path d="M76 36q4 6 0 9-4-3 0-9z" fill="#9BD8FF" stroke="#fff" stroke-width=".8"/>';
    } else if (stage === 2) {
      mouth = '<ellipse cx="50" cy="68" rx="5.500" ry="6.500" fill="#7a2330"/><ellipse cx="50" cy="70.500" rx="3.200" ry="2.600" fill="#ff7a8c"/>';
      eyes = eye(38, 54).replace('rx="3.600" ry="4.400"', 'rx="4.200" ry="5.200"') + eye(62, 54).replace('rx="3.600" ry="4.400"', 'rx="4.200" ry="5.200"');
      brows = '<path d="M31 42q6-4 12-1M57 41q6-3 12 1" stroke="#9a6a1c" stroke-width="2.200" stroke-linecap="round" fill="none"/>';
      extra = '<path d="M20 34l-4-3M16 42h-5M80 34l4-3M84 42h5" stroke="#FFC83D" stroke-width="2.400" stroke-linecap="round"/>';
    } else if (stage === 3) {
      eyes = '<path d="M32 55q6-7 12 0M56 55q6-7 12 0" stroke="#3a2418" stroke-width="3.200" stroke-linecap="round" fill="none"/>';
      mouth = '<path d="M33 62q17 24 34 0z" fill="#8a2a38" stroke="#7a3b2a" stroke-width="2.200" stroke-linejoin="round"/><path d="M36.500 63.500q13.500 4 27 0" stroke="#fff" stroke-width="3.400" fill="none"/><path d="M42 72q8-5 16 0q-4 5-8 5t-8-5z" fill="#ff7a8c"/>';
      extra = '<path d="M17 28l4 3M12 38l5 1M83 28l-4 3M88 38l-5 1" stroke="#FFC83D" stroke-width="2.400" stroke-linecap="round"/><path d="M26 66q-3 2 0 5M74 66q3 2 0 5" stroke="#ff8aa8" stroke-width="2.200" stroke-linecap="round" fill="none"/>';
    } else if (stage === 4) {
      eyes = eye(38, 54) + '<path d="M56 55q6-7 12 0" stroke="#3a2418" stroke-width="3.200" stroke-linecap="round" fill="none"/>';
      mouth = '<path d="M37 62q13 16 26 0z" fill="#fff" stroke="#7a3b2a" stroke-width="2.400" stroke-linejoin="round"/>';
    } else {
      mouth = '<path d="M38 62q12 15 24 0z" fill="#fff" stroke="#7a3b2a" stroke-width="2.400" stroke-linejoin="round"/><path d="M43 68.500q7 3.500 14 0q-3 4-7 4t-7-4z" fill="#ff7a8c"/>';
    }
    var a = geom ? '<svg ' + geom + ' viewBox="0 0 100 100">' : '<svg class="head head-d head-' + stage + (cls ? ' ' + cls : '') + '" viewBox="0 0 100 100" aria-hidden="true" focusable="false">';
    return a +
      '<circle cx="15" cy="44" r="12.500" fill="#F2C14E"/><circle cx="85" cy="44" r="12.500" fill="#F2C14E"/><path d="M9 48q4 6 10 4M91 48q-4 6-10 4" stroke="#C99422" stroke-width="1.600" fill="none" stroke-linecap="round"/>' +
      '<path d="M12 56q-6 14 2 24 6-4 6-14zM88 56q6 14-2 24-6-4-6-14z" fill="#F2C14E"/>' +
      '<path d="M5 41q9-4 12 6M95 41q-9-4-12 6" stroke="#fff4c0" stroke-width="2" fill="none" opacity=".5" stroke-linecap="round"/>' +
      '<path d="M7 38l11 4-1 7-9-2zM93 38l-11 4 1 7 9-2z" fill="#E8408A"/><circle cx="14" cy="45" r="3" fill="#B91F63"/><circle cx="86" cy="45" r="3" fill="#B91F63"/>' +
      '<path d="M14 100 16 88Q22 80 36 78l2 22z" fill="#EE5FA0"/><path d="M38 100 36 78l14 3v19z" fill="#FFD23F"/><path d="M50 100V81l14-3-2 22z" fill="#4FA8E8"/><path d="M62 100l2-22Q78 80 84 88l2 12z" fill="#9B5BD8"/>' +
      '<path d="M16 88Q22 80 36 78M36 78l14 3 14-3Q78 80 84 88M38 100 36 78M50 100V81M62 100l2-22" stroke="#4a2a66" stroke-width="1.300" fill="none" stroke-dasharray="3 2"/>' +
      '<path d="M40 79q10 9 20 0" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" opacity=".9"/>' +
      '<ellipse cx="50" cy="56" rx="31" ry="29" fill="#F9DCC6"/><ellipse cx="50" cy="62" rx="26" ry="20" fill="#FFEBDD" opacity=".5"/>' +
      '<path d="M19 54C17 24 31 10 50 10s33 14 31 44c-3-9-6-14-9-18-8 6-21 8-31 3-4-3-8-3-11-1-3 4-6 10-10 16z" fill="#F2C14E"/>' +
      '<path d="M26 28q10-14 30-14M62 20q10 3 15 12" stroke="#FFE69A" stroke-width="3" fill="none" stroke-linecap="round" opacity=".75"/>' +
      '<path d="M30 40q14 5 28-3" stroke="#D9A428" stroke-width="1.600" fill="none" opacity=".7"/>' +
      brows + eyes + '<circle cx="29" cy="64" r="5" fill="#FF8FA8" opacity=".55"/><circle cx="71" cy="64" r="5" fill="#FF8FA8" opacity=".55"/>' + mouth + extra + '</svg>';
  }
  /* both sisters, overlapping (Florence behind-left, Delilah front-right) */
  function sisters(stage, cls) {
    var f = head(Math.min(stage, 4), '', 'x="0" y="20" width="62" height="62"').replace('<svg class="head head-' + Math.min(stage, 4) + '" ', '<svg ');
    return '<svg class="head head-s head-' + stage + (cls ? ' ' + cls : '') + '" viewBox="0 0 100 100" aria-hidden="true" focusable="false">' + f + delilah(stage, '', 'x="38" y="10" width="64" height="64"') + '</svg>';
  }
  function heroFace(id, stage, cls) { return id === 'delilah' ? delilah(stage, cls) : id === 'sisters' ? sisters(stage, cls) : head(stage, cls); }

  /* ---------------------------------------------------------------- wardrobe item art (64x64 medallion pictograms) */
  var ART = {
    outfit: {
      classic: '<path d="M32 33c-6-9-17-12-20-6s6 11 20 6zM32 33c6-9 17-12 20-6s-6 11-20 6z" fill="#1B1432" stroke="#6B4FA0" stroke-width="1.600"/><circle cx="32" cy="33" r="5" fill="#C2185B" stroke="#FF7FA8" stroke-width="1.400"/><path d="M20 26q5-1 8 5M44 26q-5-1-8 5" stroke="#fff" stroke-opacity=".25" stroke-width="1.600" fill="none"/>',
      bobble: '<path d="M14 40c0-14 8-24 18-24s18 10 18 24z" fill="#14102B" stroke="#6B4FA0" stroke-width="1.600"/><path d="M15 33h34M16 26h32" stroke="#C2185B" stroke-width="5"/><rect x="11" y="39" width="42" height="10" rx="5" fill="#2A1648" stroke="#6B4FA0" stroke-width="1.600"/><circle cx="32" cy="15" r="7.500" fill="url(#g-silver)"/><circle cx="29.500" cy="14" r="1.800" fill="#14102B"/><circle cx="34.500" cy="14" r="1.800" fill="#14102B"/><path d="M30 18h4" stroke="#14102B" stroke-width="1.400" stroke-linecap="round"/>',
      santagloom: '<path d="M12 42c0-18 10-28 26-26 6 1 12 5 14 12 1 4-1 9-2 14z" fill="#14102B" stroke="#E53935" stroke-width="2"/><path d="M38 16c8-1 12 6 14 12" stroke="#E53935" stroke-width="6" fill="none" stroke-linecap="round"/><rect x="9" y="39" width="46" height="10" rx="5" fill="#F4EFE6"/><circle cx="53" cy="29" r="6" fill="#fff" stroke="#DCE3F5" stroke-width="1.400"/><path d="M20 28l8-3M24 20l10-1" stroke="#E53935" stroke-width="3" stroke-linecap="round"/>',
      elfgoth: '<path d="M10 44c4-14 14-22 22-38 5 16 16 22 22 38z" fill="#14102B" stroke="#6B4FA0" stroke-width="1.600"/><path d="M13 44c2-4 4-7 7-10l5 6 7-8 7 8 5-6c3 3 5 6 7 10z" fill="#1B6B4A"/><circle cx="32" cy="8" r="4" fill="#FFC83D"/><circle cx="20" cy="46" r="3.500" fill="#FFC83D"/><circle cx="44" cy="46" r="3.500" fill="#FFC83D"/>',
      snowqueen: '<path d="M8 48l4-22 9 11 7-17 7 17 9-11 4 22z" fill="url(#g-ice)" stroke="#E6F6FF" stroke-width="1.600" stroke-linejoin="round"/><path d="M12 48v6M22 48v9M32 48v7M42 48v9M52 48v6" stroke="#9BD8FF" stroke-width="3.200" stroke-linecap="round"/><circle cx="32" cy="22" r="3.200" fill="#fff"/><circle cx="14" cy="24" r="2.200" fill="#fff"/><circle cx="50" cy="24" r="2.200" fill="#fff"/><path d="M14 40l6-6M34 40l5-8" stroke="#fff" stroke-opacity=".7" stroke-width="2" stroke-linecap="round"/>',
      witchhat: '<path d="M32 4c2 14 7 24 13 36H19c6-12 11-22 13-36z" fill="#14102B" stroke="#6B4FA0" stroke-width="1.600"/><path d="M22 34h20l1.500 6h-23z" fill="#FF7A1A"/><path d="M4 46c10-4 20-6 28-6s18 2 28 6c0 4-12 8-28 8S4 50 4 46z" fill="#1B1432" stroke="#6B4FA0" stroke-width="1.600"/><rect x="27" y="34" width="10" height="6.500" rx="1.600" fill="none" stroke="#FFC83D" stroke-width="2"/>',
      bloomcrown: '<circle cx="14" cy="38" r="8.500" fill="#14102B" stroke="#C2185B" stroke-width="2"/><circle cx="14" cy="38" r="3.500" fill="#C2185B"/><circle cx="32" cy="28" r="10" fill="#14102B" stroke="#C2185B" stroke-width="2"/><circle cx="32" cy="28" r="4.500" fill="#C2185B"/><circle cx="50" cy="38" r="8.500" fill="#14102B" stroke="#C2185B" stroke-width="2"/><circle cx="50" cy="38" r="3.500" fill="#C2185B"/><g fill="#B993E8"><circle cx="23" cy="26" r="3.200"/><circle cx="41" cy="26" r="3.200"/><circle cx="24" cy="47" r="3.200"/><circle cx="40" cy="47" r="3.200"/><circle cx="32" cy="46" r="3.200"/></g><path d="M8 48c10 6 38 6 48 0" stroke="#1B6B4A" stroke-width="3" fill="none" stroke-linecap="round"/>',
      sunbrella: '<path d="M4 38c4 6 14 9 28 9s24-3 28-9c-6-3-14-4-28-4S10 35 4 38z" fill="#14102B" stroke="#6B4FA0" stroke-width="1.600"/><path d="M16 36c0-12 6-20 16-20s16 8 16 20z" fill="#14102B" stroke="#6B4FA0" stroke-width="1.600"/><path d="M16 31h32" stroke="#FFC83D" stroke-width="4"/><rect x="8" y="42" width="21" height="13" rx="6" fill="#0D0A1A" stroke="#FFC83D" stroke-width="2"/><rect x="35" y="42" width="21" height="13" rx="6" fill="#0D0A1A" stroke="#FFC83D" stroke-width="2"/><path d="M29 47h6" stroke="#FFC83D" stroke-width="2.400"/><path d="M12 45l5 3M39 45l5 3" stroke="#fff" stroke-opacity=".5" stroke-width="2" stroke-linecap="round"/>'
    },
    pet: {
      none: '<circle cx="32" cy="32" r="17" fill="none" stroke="#8C84AA" stroke-width="4" stroke-dasharray="4 5"/><path d="M20 44 44 20" stroke="#8C84AA" stroke-width="4" stroke-linecap="round"/>',
      raven: '<path d="M10 40c2-10 10-20 22-20 6 0 10 3 12 7l10 2-9 4c-1 11-8 17-18 17-9 0-16-4-17-10z" fill="#1B1432" stroke="#6B4FA0" stroke-width="1.600"/><path d="M44 27l11 3-11 3z" fill="#FFC83D"/><circle cx="40" cy="26" r="2.800" fill="#FFC83D"/><circle cx="40.500" cy="26" r="1.300" fill="#14102B"/><path d="M12 40c6 4 14 4 20-2" stroke="#6B4FA0" stroke-width="2" fill="none"/><path d="M26 56l-3 5M34 56l1 5" stroke="#FFC83D" stroke-width="2.200" stroke-linecap="round"/>',
      spider: '<g stroke="#8C84AA" stroke-width="2.800" stroke-linecap="round" fill="none"><path d="M26 28 12 18l-5 8M26 33 8 33l-3 10M26 38 12 48l-3 8M38 28l14-10 5 8M38 33l18 0 3 10M38 38l14 10 3 8"/></g><path d="M32 4v14" stroke="#CFC8E0" stroke-width="1.800"/><ellipse cx="32" cy="38" rx="11" ry="13" fill="#1B1432" stroke="#6B4FA0" stroke-width="1.600"/><circle cx="32" cy="24" r="8" fill="#241540" stroke="#6B4FA0" stroke-width="1.600"/><circle cx="29" cy="23" r="2.600" fill="#FFC83D"/><circle cx="35" cy="23" r="2.600" fill="#FFC83D"/><circle cx="29" cy="23" r="1.100" fill="#14102B"/><circle cx="35" cy="23" r="1.100" fill="#14102B"/><path d="M32 33v10M28 36l8 6M36 36l-8 6" stroke="#C2185B" stroke-width="2" stroke-linecap="round"/>',
      bat: '<path d="' + BAT_PATH + '" transform="translate(-1.600 1.500) scale(1.400)" fill="#2A1648" stroke="#8C5BD6" stroke-width="1.300" stroke-linejoin="round"/><circle cx="28.500" cy="30.500" r="1.900" fill="#FFC83D"/><circle cx="35.500" cy="30.500" r="1.900" fill="#FFC83D"/><path d="M30.500 35l1.500 3 1.500-3z" fill="#fff"/>',
      bonedeer: '<path d="M22 24 14 8l-5 2 6 12M42 24 50 8l5 2-6 12M17 14l-7 2M47 14l7 2" stroke="#F4EFE6" stroke-width="3.200" stroke-linecap="round" fill="none"/><path d="M32 12c-9 0-15 6-15 14 0 5 2 8 5 10v8c0 3 2 5 5 5h10c3 0 5-2 5-5v-8c3-2 5-5 5-10 0-8-6-14-15-14z" fill="#F4EFE6" stroke="#C9C1D8" stroke-width="1.600"/><ellipse cx="25.500" cy="28" rx="4.500" ry="5.500" fill="#14102B"/><ellipse cx="38.500" cy="28" rx="4.500" ry="5.500" fill="#14102B"/><circle cx="25.500" cy="28" r="1.800" fill="#FFC83D"/><circle cx="38.500" cy="28" r="1.800" fill="#FFC83D"/><path d="M29 41l3 4 3-4M28 46v6M32 46v6M36 46v6" stroke="#14102B" stroke-width="2" stroke-linecap="round"/><path d="M10 4v-0" stroke="#FFC83D"/><circle cx="55" cy="14" r="4.500" fill="#FFC83D"/><circle cx="55" cy="14" r="8" fill="#FFC83D" opacity=".25"/>',
      cat: '<path d="M12 28 10 8l14 9c5-2 11-2 16 0l14-9-2 20c3 4 4 9 3 14-2 8-12 12-23 12S11 50 9 42c-1-5 0-10 3-14z" transform="translate(0 0)" fill="#1B1432" stroke="#6B4FA0" stroke-width="1.600" stroke-linejoin="round"/><path d="M13 11l7 5M51 11l-7 5" stroke="#C2185B" stroke-width="2.200" stroke-linecap="round"/><ellipse cx="23" cy="34" rx="5.500" ry="6.500" fill="#7CFF5E"/><ellipse cx="41" cy="34" rx="5.500" ry="6.500" fill="#7CFF5E"/><ellipse cx="23" cy="34" rx="1.800" ry="5" fill="#14102B"/><ellipse cx="41" cy="34" rx="1.800" ry="5" fill="#14102B"/><path d="M30 42h4l-2 2.400z" fill="#E7778C"/><path d="M32 44.400v3M27 49q5 3 10 0" stroke="#8C84AA" stroke-width="1.600" fill="none" stroke-linecap="round"/><path d="M6 40l-8 1M6 44l-8 3M58 40l8 1M58 44l8 3" stroke="#8C84AA" stroke-width="1.400" stroke-linecap="round" opacity=".7"/>'
    },
    trail: {
      none: '<circle cx="32" cy="32" r="17" fill="none" stroke="#8C84AA" stroke-width="4" stroke-dasharray="4 5"/><path d="M20 44 44 20" stroke="#8C84AA" stroke-width="4" stroke-linecap="round"/>',
      snow: '<g stroke="#E6F6FF" stroke-width="3" stroke-linecap="round" fill="none"><path d="M20 14v14M13 18l14 6M13 24l14-6"/><path d="M44 30v14M37 34l14 6M37 40l14-6"/><path d="M18 42v8M14 44l8 4M14 48l8-4" stroke-width="2.400"/></g><circle cx="46" cy="14" r="2.500" fill="#fff"/><circle cx="30" cy="52" r="2" fill="#fff"/><circle cx="52" cy="52" r="2.500" fill="#fff"/>',
      stars: '<path d="m22 9 3.200 7.500 8 .7-6 5.300 1.800 7.900L22 26l-7 4.400 1.800-7.900-6-5.300 8-.7z" fill="#B993E8" stroke="#E5D3FF" stroke-width="1.400" stroke-linejoin="round"/><path d="m46 28 2.400 5.700 6 .5-4.600 4 1.400 6L46 41l-5.200 3.200 1.400-6-4.600-4 6-.5z" fill="#8C5BD6" stroke="#CDB4F5" stroke-width="1.200" stroke-linejoin="round"/><path d="m18 42 1.800 4.200 4.400.4-3.400 3 1 4.400-3.800-2.400-3.800 2.400 1-4.400-3.400-3 4.400-.4z" fill="#6B3FA3" stroke="#B993E8" stroke-width="1.200" stroke-linejoin="round"/>',
      petals: '<path d="M20 8c8 4 12 12 8 22-9-2-13-12-8-22z" fill="#1B1432" stroke="#8C5BD6" stroke-width="1.800"/><path d="M44 24c8 4 10 12 5 20-8-2-11-12-5-20z" fill="#241540" stroke="#C2185B" stroke-width="1.800"/><path d="M14 38c7 2 10 9 6 17-8-1-11-10-6-17z" fill="#14102B" stroke="#8C5BD6" stroke-width="1.800"/><path d="M22 14c2 5 3 9 2 13" stroke="#6B4FA0" stroke-width="1.400" fill="none"/>',
      embers: '<path d="M32 6c7 8 12 14 12 22a12 12 0 0 1-24 0c0-8 5-14 12-22z" fill="url(#g-flame)"/><path d="M32 22c4 5 6 8 6 12a6 6 0 0 1-12 0c0-4 2-7 6-12z" fill="#FFF3B0"/><circle cx="14" cy="38" r="2.600" fill="#FFB347"/><circle cx="52" cy="42" r="2.600" fill="#FF7A1A"/><circle cx="48" cy="12" r="2" fill="#FFC83D"/><circle cx="12" cy="18" r="2" fill="#FF7A1A"/><circle cx="40" cy="54" r="2" fill="#FFB347"/>',
      bats: '<g fill="#2A1648" stroke="#8C5BD6" stroke-width="1.400" stroke-linejoin="round"><path d="M20 14c-5-4-11-3-14 2 3 0 4 2 5 4 2-2 4-1 5 1l4-3 4 3c1-2 3-3 5-1 1-2 2-4 5-4-3-5-9-6-14-2z" transform="translate(1 0)"/><path d="M46 36c-4-3-9-2-11 2 2 0 3 1.600 4 3 1.600-1.600 3.200-.8 4 .8l3-2.400 3 2.400c.8-1.600 2.400-2.400 4-.8 1-1.400 2-3 4-3-2-4-7-5-11-2z" transform="translate(-4 0)"/><path d="M22 46c-3-2-7-1-9 1.600 1.600 0 2.400 1 3 2 1-1 2.400-.6 3 .6l2-1.600 2 1.600c.6-1.200 2-1.600 3-.6.600-1 1.400-2 3-2-2-2.600-6-3.600-9-1.600z"/></g><circle cx="20" cy="18" r="1.100" fill="#FFC83D"/>'
    }
  };
  var ART_DEFS = '<svg class="defs" width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0"><defs>' +
    '<linearGradient id="g-ice" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F2FBFF"/><stop offset="1" stop-color="#6DB9F0"/></linearGradient>' +
    '<linearGradient id="g-flame" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFC83D"/><stop offset="1" stop-color="#E53935"/></linearGradient></defs></svg>';
  function art(kind, id, cls) {
    var b = (ART[kind] && ART[kind][id]) || '<circle cx="32" cy="32" r="14" fill="#8C84AA"/>';
    return '<svg class="art ' + (cls || '') + '" viewBox="0 0 64 64" aria-hidden="true" focusable="false">' + b + '</svg>';
  }

  /* ================================================================== save / economy (J4 owns the writes) */
  var KIND = { outfit: 'outfits', pet: 'pets', trail: 'trails' };
  var KIND_LABEL = { outfit: 'outfit', pet: 'pet', trail: 'trail' };
  function defaults() {
    return {
      coins: 0,
      best: { quest: 0, endless: 0 },
      owned: { outfits: ['classic'], pets: ['none'], trails: ['none'] },
      equipped: { outfit: 'classic', pet: 'none', trail: 'none' },
      name: 'Florence',
      settings: { music: true, sfx: true, reduceFlash: reduced(), quality: 'auto' },
      unlockedSeasons: ['winter'],
      tutorialDone: false,
      character: 'florence',
      sistersUnlocked: false
    };
  }
  var S = {                       // save accessors. Always read fresh from GD.save: other modules (J3) read the same keys.
    get: function (k) { var d = defaults()[k]; return GD.save ? GD.save.get(k, d) : d; },
    set: function (k, v) { if (GD.save) GD.save.set(k, v); }
  };
  function cleanName(s) {
    s = String(s === undefined || s === null ? '' : s).replace(/[<>&"'`\\\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
    return s.slice(0, 14);
  }
  /* repair anything missing / corrupt so every later read can trust the shape */
  function normalise() {
    var d = defaults(), v, changed;
    function fix(k, ok, make) { v = GD.save.get(k, undefined); if (v === undefined || !ok(v)) GD.save.set(k, make(v)); }
    fix('coins', function (x) { return typeof x === 'number' && isFinite(x) && x >= 0; }, function () { return d.coins; });
    fix('best', function (x) { return x && typeof x === 'object'; }, function () { return d.best; });
    v = GD.save.get('best', d.best); changed = false;
    if (typeof v.quest !== 'number') { v.quest = 0; changed = true; } if (typeof v.endless !== 'number') { v.endless = 0; changed = true; }
    if (changed) GD.save.set('best', v);
    fix('owned', function (x) { return x && Array.isArray(x.outfits) && Array.isArray(x.pets) && Array.isArray(x.trails); }, function () { return d.owned; });
    v = GD.save.get('owned', d.owned); changed = false;
    [['outfits', 'classic'], ['pets', 'none'], ['trails', 'none']].forEach(function (p) { if (v[p[0]].indexOf(p[1]) < 0) { v[p[0]].unshift(p[1]); changed = true; } });
    if (changed) GD.save.set('owned', v);
    fix('equipped', function (x) { return x && typeof x === 'object'; }, function () { return d.equipped; });
    v = GD.save.get('equipped', d.equipped); changed = false; var own = GD.save.get('owned', d.owned);
    [['outfit', 'outfits', 'classic'], ['pet', 'pets', 'none'], ['trail', 'trails', 'none']].forEach(function (p) {
      if (!v[p[0]] || own[p[1]].indexOf(v[p[0]]) < 0 || !GD.catalog[p[1]][v[p[0]]]) { v[p[0]] = p[2]; changed = true; }
    });
    if (changed) GD.save.set('equipped', v);
    fix('settings', function (x) { return x && typeof x === 'object'; }, function () { return d.settings; });
    v = GD.save.get('settings', d.settings); changed = false;
    ['music', 'sfx', 'reduceFlash'].forEach(function (k) { if (typeof v[k] !== 'boolean') { v[k] = d.settings[k]; changed = true; } });
    if (['auto', 'low', 'medium', 'high'].indexOf(v.quality) < 0) { v.quality = 'auto'; changed = true; }
    if (changed) GD.save.set('settings', v);
    fix('unlockedSeasons', function (x) { return Array.isArray(x) && x.indexOf('winter') >= 0; }, function () { return d.unlockedSeasons; });
    var su = GD.save.get('sistersUnlocked', false); if (typeof su !== 'boolean') GD.save.set('sistersUnlocked', su = false);
    var ch = GD.save.get('character', 'florence'); if (HEROES.indexOf(ch) < 0 || (ch === 'sisters' && !su)) GD.save.set('character', 'florence');
    var nm = GD.save.get('name', 'Florence'); if (typeof nm !== 'string' || !cleanName(nm)) GD.save.set('name', 'Florence');
  }

  var HEROES = ['florence', 'delilah', 'sisters'];
  var Eco = {
    character: function () { var c = S.get('character'); return HEROES.indexOf(c) >= 0 && (c !== 'sisters' || Eco.sistersUnlocked()) ? c : 'florence'; },
    sistersUnlocked: function () { return S.get('sistersUnlocked') === true; },
    unlockSisters: function () { if (Eco.sistersUnlocked()) return false; S.set('sistersUnlocked', true); return true; },
    setCharacter: function (id) {
      if (HEROES.indexOf(id) < 0 || (id === 'sisters' && !Eco.sistersUnlocked())) return false;
      S.set('character', id); emit('character:changed', { character: id }); return true;
    },
    coins: function () { return Math.max(0, Math.floor(S.get('coins') || 0)); },
    addCoins: function (n, why) {
      n = Math.round(n || 0); if (!n) return Eco.coins();
      var c = Math.max(0, Eco.coins() + n); S.set('coins', c);
      emit('coins:changed', { coins: c, delta: n, why: why || '' });
      return c;
    },
    spend: function (n) { if (Eco.coins() < n) return false; Eco.addCoins(-n, 'spend'); return true; },
    owns: function (kind, id) { return S.get('owned')[KIND[kind]].indexOf(id) >= 0; },
    grant: function (kind, id) {
      var o = S.get('owned'), l = o[KIND[kind]];
      if (l.indexOf(id) < 0) { l.push(id); S.set('owned', o); return true; }
      return false;
    },
    equipped: function () { var e = S.get('equipped'), d = defaults().equipped; return { outfit: e.outfit || d.outfit, pet: e.pet || d.pet, trail: e.trail || d.trail }; },
    equip: function (kind, id) {
      if (!Eco.owns(kind, id)) return false;
      var e = Eco.equipped(); e[kind] = id; S.set('equipped', e);
      emit('equipped:changed', { outfit: e.outfit, pet: e.pet, trail: e.trail, kind: kind, id: id });
      return true;
    },
    item: function (kind, id) { return GD.catalog[KIND[kind]][id]; },
    name: function () { return cleanName(S.get('name')) || 'Florence'; },
    settings: function () { var s = S.get('settings'), d = defaults().settings, o = {}; for (var k in d) o[k] = (s && s[k] !== undefined) ? s[k] : d[k]; return o; },
    setSetting: function (k, v) {
      var s = Eco.settings(); s[k] = v; S.set('settings', s);
      emit('settings:changed', s);
      return s;
    },
    best: function () { var b = S.get('best'); return { quest: b.quest || 0, endless: b.endless || 0 }; },
    unlocked: function () { return S.get('unlockedSeasons'); },
    unlock: function (id) {
      var u = Eco.unlocked(); if (u.indexOf(id) >= 0 || GD.CONST.SEASONS.indexOf(id) < 0) return false;
      u.push(id); S.set('unlockedSeasons', u); return true;
    }
  };
  UI.eco = Eco;

  /* ================================================================== missions (the To-Do List) - driven purely by bus events */
  var RUN = { coins: 0, reached: [], stumbles: 0, lastStumbleDist: 0, missionsDone: [], active: false, mode: 'quest', startCoinsBank: 0, bankedMid: 0 };
  var MISSIONS = [
    { id: 'coins150', text: 'Collect 150 coins in one run', target: 150, reward: 60, scope: 'run', ev: 'run:coin', f: function (d, p) { return Math.max(p, (d && d.total) || p); } },
    { id: 'coins400', text: 'Collect 400 coins in one run. Greedy. Lovely.', target: 400, reward: 120, scope: 'run', ev: 'run:coin', f: function (d, p) { return Math.max(p, (d && d.total) || p); } },
    { id: 'coinsall', text: 'Collect 600 coins in total', target: 600, reward: 90, scope: 'life', ev: 'run:coin', f: function (d, p) { return p + Math.max(1, (d && d.n) || 1); } },
    { id: 'jump20', text: 'Jump over 20 snowmen... or whatever\'s in the way', target: 20, reward: 70, scope: 'life', ev: 'run:clear', f: function (d, p) { return d && (d.kind === 'low' || d.kind === 'zone') ? p + 1 : p; } },
    { id: 'slide10', text: 'Slide under 10 things. Dramatically.', target: 10, reward: 80, scope: 'life', ev: 'run:clear', f: function (d, p) { return d && d.kind === 'high' ? p + 1 : p; } },
    { id: 'dodge15', text: 'Sidestep 15 big things by changing lanes', target: 15, reward: 70, scope: 'life', ev: 'run:clear', f: function (d, p) { return d && (d.kind === 'full' || d.kind === 'train') ? p + 1 : p; } },
    { id: 'spring', text: 'Reach Bloom Bog. Wellies recommended.', target: 1, reward: 60, scope: 'life', ev: 'run:season', f: function (d, p) { return d && d.id === 'spring' ? 1 : p; } },
    { id: 'summer', text: 'Reach Sunburn Beach. Bring a parasol.', target: 1, reward: 90, scope: 'life', ev: 'run:season', f: function (d, p) { return d && d.id === 'summer' ? 1 : p; } },
    { id: 'autumn', text: 'Reach Pumpkin Hollow. Finally, proper weather.', target: 1, reward: 120, scope: 'life', ev: 'run:season', f: function (d, p) { return d && d.id === 'autumn' ? 1 : p; } },
    { id: 'boo3', text: 'Use Boo Burst 3 times', target: 3, reward: 80, scope: 'life', ev: 'run:boo', f: function (d, p) { return p + 1; } },
    { id: 'present5', text: 'Pick up 5 mystery presents', target: 5, reward: 90, scope: 'life', ev: 'run:present', f: function (d, p) { return p + 1; } },
    { id: 'topsy', text: 'Get Topsy-Turvy from a present. Hold on to your breakfast.', target: 1, reward: 100, scope: 'life', ev: 'run:present', f: function (d, p) { return d && d.effect && d.effect.id === 'topsy' ? 1 : p; } },
    { id: 'endless1000', text: 'Survive 1000 m in Endless', target: 1000, reward: 120, scope: 'run', poll: function (s) { return s.mode === 'endless' ? s.distance : 0; } },
    { id: 'quest900', text: 'Run 900 m in the Christmas Quest', target: 900, reward: 80, scope: 'run', poll: function (s) { return s.mode === 'quest' ? s.distance : 0; } },
    { id: 'score5k', text: 'Score 5,000 points in one run', target: 5000, reward: 100, scope: 'run', poll: function (s) { return s.score; } },
    { id: 'clean500', text: 'Run 500 m without a single stumble', target: 500, reward: 120, scope: 'run', poll: function (s) { return Math.max(0, s.distance - RUN.lastStumbleDist); } },
    { id: 'dance8', text: 'Get a Perfect on 8 dance notes', target: 8, reward: 100, scope: 'life', ev: 'dance:end', f: function (d, p) { return p + ((d && d.perfects) || 0); } },
    { id: 'quest', text: 'Finish the Christmas Quest', target: 1, reward: 150, scope: 'life', ev: 'run:end', f: function (d, p) { return d && d.reason === 'finale' ? 1 : p; } },
    { id: 'sleigh', text: 'Fly the Skeleton Sleigh', target: 1, reward: 90, scope: 'life', ev: 'run:power', f: function (d, p) { return d && d.id === 'sleigh' ? 1 : p; } },
    { id: 'magnet3', text: 'Pick up 3 Black Cat Magnets', target: 3, reward: 70, scope: 'life', ev: 'run:power', f: function (d, p) { return d && d.id === 'magnet' ? p + 1 : p; } },
    { id: 'shield2', text: 'Pick up 2 little black umbrellas', target: 2, reward: 60, scope: 'life', ev: 'run:power', f: function (d, p) { return d && d.id === 'shield' ? p + 1 : p; } },
    { id: 'x2', text: 'Grab a Double Gloom. Twice the gloom, twice the fun.', target: 1, reward: 60, scope: 'life', ev: 'run:power', f: function (d, p) { return d && d.id === 'x2' ? 1 : p; } },
    { id: 'lanes40', text: 'Change lanes 40 times. Commitment issues.', target: 40, reward: 70, scope: 'life', ev: 'run:lane', f: function (d, p) { return p + 1; } },
    { id: 'jumps30', text: 'Jump 30 times for no reason whatsoever', target: 30, reward: 60, scope: 'life', ev: 'run:jump', f: function (d, p) { return p + 1; } },
    { id: 'stumble3', text: 'Stumble 3 times. On purpose. Allegedly.', target: 3, reward: 50, scope: 'life', ev: 'run:stumble', f: function (d, p) { return p + 1; } },
    { id: 'caught', text: 'Get caught by the Cheery Crew. Once. For science.', target: 1, reward: 50, scope: 'life', ev: 'run:end', f: function (d, p) { return d && d.reason === 'caught' ? 1 : p; } },
    { id: 'buy1', text: 'Buy something from the Wardrobe', target: 1, reward: 60, scope: 'life', ev: 'shop:buy', f: function () { return 1; } },
    { id: 'advent1', text: 'Open an Advent door', target: 1, reward: 80, scope: 'life', ev: 'advent:open', f: function () { return 1; } }
  ];
  var MBY = {}; MISSIONS.forEach(function (m) { MBY[m.id] = m; });
  var MISSION_EVENTS = ['run:start', 'run:coin', 'run:jump', 'run:slide', 'run:lane', 'run:stumble', 'run:clear', 'run:boo', 'run:power', 'run:present', 'run:season', 'dance:end', 'run:end', 'shop:buy', 'advent:open'];
  var Missions = {
    st: null, dirty: false, saveT: 0,
    load: function () {
      var m = GD.save.get('missions', null);
      if (!m || !Array.isArray(m.active)) m = { active: [], done: 0, recent: [] };
      m.active = m.active.filter(function (a) { return a && MBY[a.id]; }).slice(0, 3);
      m.done = m.done | 0; m.recent = Array.isArray(m.recent) ? m.recent : [];
      Missions.st = m;
      while (m.active.length < 3) Missions.add();
      Missions.save();
    },
    save: function () { Missions.dirty = false; GD.save.set('missions', Missions.st); },
    saveSoon: function () { Missions.dirty = true; if (!Missions.saveT) Missions.saveT = later(function () { Missions.saveT = 0; if (Missions.dirty) Missions.save(); }, 1200); },
    add: function () {
      var st = Missions.st, taken = {}; st.active.forEach(function (a) { taken[a.id] = 1; });
      var cand = MISSIONS.filter(function (m) { return !taken[m.id] && st.recent.indexOf(m.id) < 0; });
      if (!cand.length) cand = MISSIONS.filter(function (m) { return !taken[m.id]; });
      var m = pick(cand), ent = { id: m.id, p: 0 }; if (RUN.active && m.scope === 'run') ent.lock = 1; st.active.push(ent);
      return st.active[st.active.length - 1];
    },
    list: function () { return Missions.st.active.map(function (a) { var m = MBY[a.id]; return { id: a.id, text: m.text, target: m.target, reward: m.reward, p: Math.min(a.p, m.target), scope: m.scope }; }); },
    progress: function (a, np) {
      var m = MBY[a.id]; if (np === undefined || np <= a.p) return;
      a.p = np; Missions.saveSoon();
      if (a.p >= m.target) Missions.complete(a);
      else if (T.missionsOpen) UI._refreshMissions && UI._refreshMissions();
    },
    complete: function (a) {
      var m = MBY[a.id], st = Missions.st, i = st.active.indexOf(a);
      if (i < 0) return;
      st.active.splice(i, 1); st.done++;
      st.recent.push(a.id); if (st.recent.length > 6) st.recent.shift();
      Missions.add(); Missions.save();
      Eco.addCoins(m.reward, 'mission');
      RUN.missionsDone.push({ id: m.id, text: m.text, reward: m.reward });
      emit('mission:done', { id: m.id, text: m.text, reward: m.reward });
      UI.toast('To-Do done: ' + m.text + '  +' + m.reward, { ms: 3600, kind: 'mission', icon: 'check' });
      sfx('power'); vib([12, 40, 18]);
      if (UI._refreshMissions) UI._refreshMissions(a.id);
      if (UI._refreshBank) UI._refreshBank();
    },
    onEvent: function (name, d) {
      var st = Missions.st; if (!st) return;
      var act = st.active.slice();
      for (var i = 0; i < act.length; i++) {
        var a = act[i], m = MBY[a.id];
        if (name === 'run:start') { a.lock = 0; if (m.scope === 'run' && a.p) { a.p = 0; Missions.saveSoon(); } continue; }
        if (a.lock) continue;
        if (m.ev !== name || !m.f) continue;
        Missions.progress(a, m.f(d, a.p));
      }
    },
    poll: function (s) {
      var st = Missions.st; if (!st) return;
      for (var i = 0; i < st.active.length; i++) {
        var a = st.active[i], m = MBY[a.id];
        if (m.poll && !a.lock) Missions.progress(a, Math.floor(m.poll(s)));
      }
    },
    reset: function () { GD.save.remove && GD.save.remove('missions'); Missions.load(); }
  };
  UI.missions = Missions;

  /* ================================================================== advent calendar logic */
  var ADVENT_ORDER = (function () {      // fixed shuffle: doors 1-24 scattered, golden 25 in the centre
    var rng = U.rand ? U.rand(1225) : Math.random, a = [], i, j, t;
    for (i = 1; i <= 24; i++) a.push(i);
    for (i = a.length - 1; i > 0; i--) { j = Math.floor(rng() * (i + 1)); t = a[i]; a[i] = a[j]; a[j] = t; }
    a.splice(12, 0, 25);
    return a;
  })();
  var Advent = {
    today: function () {          // ?advent=N pretends it is N December (testing)
      var q = U.qs ? U.qs('advent') : null, n = q !== null && /^\d{1,2}$/.test(q) ? parseInt(q, 10) : 0, d = new Date();
      if (n >= 1 && n <= 31) return { y: d.getFullYear(), m: 11, d: n, fake: true, date: new Date(d.getFullYear(), 11, n) };
      return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate(), fake: false, date: d };
    },
    sleeps: function () { var t = Advent.today(); return U.daysToChristmas ? U.daysToChristmas(t.date) : 0; },
    state: function () {
      var a = GD.save.get('advent', null), t = Advent.today();
      if (!a || typeof a !== 'object' || a.year !== t.y || !Array.isArray(a.opened)) { a = { year: t.y, opened: [] }; GD.save.set('advent', a); }
      return a;
    },
    isOpen: function (n) { return Advent.state().opened.indexOf(n) >= 0; },
    /* 'locked' | 'ready' | 'opened' */
    door: function (n) {
      if (Advent.isOpen(n)) return 'opened';
      var t = Advent.today();
      return (t.m === 11 && n <= t.d) ? 'ready' : 'locked';
    },
    readyCount: function () { var c = 0; for (var n = 1; n <= 25; n++) if (Advent.door(n) === 'ready') c++; return c; },
    isDecember: function () { return Advent.today().m === 11; },
    describe: function (n) {      // what the door holds
      var r = GD.catalog.advent[n] || { coins: 100 };
      if (r.coins) return { kind: 'coins', id: 'coins', amount: r.coins, name: fmt(r.coins) + ' Gloom Coins' };
      var kind = r.outfit ? 'outfit' : (r.pet ? 'pet' : 'trail'), id = r.outfit || r.pet || r.trail;
      return { kind: kind, id: id, name: Eco.item(kind, id).name };
    },
    /* open door n. Returns { ok, reward, duplicate, refund } - gives the gift exactly once. */
    open: function (n) {
      if (Advent.door(n) !== 'ready') return { ok: false };
      var a = Advent.state(), r = Advent.describe(n), out = { ok: true, n: n, reward: r, duplicate: false, refund: 0 };
      a.opened.push(n); GD.save.set('advent', a);
      if (r.kind === 'coins') Eco.addCoins(r.amount, 'advent');
      else if (!Eco.grant(r.kind, r.id)) {        // already owned: pay its price back instead (never nothing)
        out.duplicate = true; out.refund = Math.max(50, Eco.item(r.kind, r.id).price || 0);
        Eco.addCoins(out.refund, 'advent');
      }
      emit('advent:open', { n: n, reward: r });
      return out;
    },
    dateLabel: function (n) { return 'Opens ' + n + ' Dec'; }
  };
  UI.advent = Advent;

  /* ================================================================== logo (SVG: hand-lettered gothic Christmas card) */
  function frostPath(x0, x1, yTop, yBase, seed) {
    var r = U.rand ? U.rand(seed) : Math.random, x = x0, p = 'M' + (x0 - 6) + ' ' + (yTop - 20) + ' H' + (x1 + 6) + ' V' + yBase;
    var xs = [], cx = x1; while (cx > x0) { xs.push(cx); cx -= 12 + r() * 16; } xs.push(x0 - 6);
    for (var i = 0; i < xs.length - 1; i++) {
      var a = xs[i], b = xs[i + 1], m = (a + b) / 2, drip = r() < .55 ? 10 + r() * 20 : 3 + r() * 5;
      p += ' Q' + (a - (a - m) * .1).toFixed(1) + ' ' + (yBase + drip * .6).toFixed(1) + ' ' + m.toFixed(1) + ' ' + (yBase + drip).toFixed(1) + ' T' + b.toFixed(1) + ' ' + yBase;
    }
    return p + ' Z';
  }
  var _logo = null;
  function logo() {
    if (_logo) return _logo;
    var frost = frostPath(24, 388, 92, 112, 77);
    _logo = '<svg class="logo" viewBox="0 0 410 262" role="img" aria-label="Florence\'s Gloom Dash">' +
      '<defs>' +
      '<linearGradient id="lg-bone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset=".55" stop-color="#F4EFE6"/><stop offset="1" stop-color="#C7B8E8"/></linearGradient>' +
      '<linearGradient id="lg-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFF4B8"/><stop offset=".45" stop-color="#FFC83D"/><stop offset="1" stop-color="#F08A12"/></linearGradient>' +
      '<linearGradient id="lg-cherry" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF7AA3"/><stop offset=".5" stop-color="#E0245F"/><stop offset="1" stop-color="#8E0F3F"/></linearGradient>' +
      '<linearGradient id="lg-frost" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#BFE6FF"/></linearGradient>' +
      '<radialGradient id="lg-glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#C2185B" stop-opacity=".55"/><stop offset="1" stop-color="#C2185B" stop-opacity="0"/></radialGradient>' +
      '<clipPath id="lg-clip"><text x="205" y="176" text-anchor="middle" font-size="116" font-weight="900" textLength="372" lengthAdjust="spacingAndGlyphs" class="lg-font">GLOOM</text></clipPath>' +
      '</defs>' +
      '<ellipse cx="205" cy="130" rx="200" ry="105" fill="url(#lg-glow)"/>' +
      /* line 1 */
      '<g class="lg-l1" transform="rotate(-3.500 205 62)">' +
      '<text x="205" y="70" text-anchor="middle" font-size="52" font-style="italic" font-weight="800" textLength="300" lengthAdjust="spacingAndGlyphs" class="lg-font" fill="none" stroke="#2A1648" stroke-width="12" stroke-linejoin="round">Florence\'s</text>' +
      '<text x="205" y="70" text-anchor="middle" font-size="52" font-style="italic" font-weight="800" textLength="300" lengthAdjust="spacingAndGlyphs" class="lg-font" fill="none" stroke="#FFC83D" stroke-width="5" stroke-linejoin="round" opacity=".9">Florence\'s</text>' +
      '<text x="205" y="70" text-anchor="middle" font-size="52" font-style="italic" font-weight="800" textLength="300" lengthAdjust="spacingAndGlyphs" class="lg-font" fill="url(#lg-bone)">Florence\'s</text></g>' +
      /* line 2: GLOOM */
      '<g class="lg-l2">' +
      '<text x="205" y="186" text-anchor="middle" font-size="116" font-weight="900" textLength="372" lengthAdjust="spacingAndGlyphs" class="lg-font" fill="#14102B" stroke="#14102B" stroke-width="18" stroke-linejoin="round">GLOOM</text>' +
      '<text x="205" y="176" text-anchor="middle" font-size="116" font-weight="900" textLength="372" lengthAdjust="spacingAndGlyphs" class="lg-font" fill="#8E0F3F" stroke="#8E0F3F" stroke-width="12" stroke-linejoin="round" transform="translate(0 7)">GLOOM</text>' +
      '<text x="205" y="176" text-anchor="middle" font-size="116" font-weight="900" textLength="372" lengthAdjust="spacingAndGlyphs" class="lg-font" fill="none" stroke="#FFC83D" stroke-width="9" stroke-linejoin="round">GLOOM</text>' +
      '<text x="205" y="176" text-anchor="middle" font-size="116" font-weight="900" textLength="372" lengthAdjust="spacingAndGlyphs" class="lg-font" fill="url(#lg-cherry)" stroke="#5E0B2A" stroke-width="3" stroke-linejoin="round">GLOOM</text>' +
      '<g clip-path="url(#lg-clip)"><path d="' + frost + '" fill="url(#lg-frost)"/><path d="' + frost + '" fill="none" stroke="#fff" stroke-width="1.600" opacity=".8" transform="translate(0 -1.500)"/></g>' +
      '<path d="M44 126c30 4 70-3 100-1M210 120c40 5 90 0 140 3" stroke="#fff" stroke-opacity=".28" stroke-width="3.500" stroke-linecap="round" fill="none"/>' +
      '</g>' +
      /* line 3: DASH */
      '<g class="lg-l3" transform="rotate(-2 250 226)">' +
      '<text x="214" y="238" text-anchor="middle" font-size="76" font-weight="900" font-style="italic" textLength="210" lengthAdjust="spacingAndGlyphs" class="lg-font" fill="#14102B" stroke="#14102B" stroke-width="16" stroke-linejoin="round">DASH</text>' +
      '<text x="214" y="238" text-anchor="middle" font-size="76" font-weight="900" font-style="italic" textLength="210" lengthAdjust="spacingAndGlyphs" class="lg-font" fill="url(#lg-gold)" stroke="#7A3A00" stroke-width="3" stroke-linejoin="round">DASH</text>' +
      '<g class="lg-speed" stroke="#FFC83D" stroke-linecap="round"><path d="M52 206h64" stroke-width="5"/><path d="M30 221h90" stroke-width="5" opacity=".8"/><path d="M62 236h56" stroke-width="5" opacity=".6"/></g></g>' +
      /* umbrella, bat, holly, sparkles */
      '<g transform="translate(354 190) rotate(14)"><g class="lg-umb"><path d="M0 -4c0-26 22-40 40-40S80-30 80-4c-8-7-14-6-20-1-6-6-13-6-20 0-7-6-14-6-20 0-6-5-12-6-20 1z" transform="translate(-40 28) scale(.78)" fill="#241540" stroke="#8C5BD6" stroke-width="3"/><path d="M0 -4v46c0 8 -12 8 -12 0" transform="translate(0 4) scale(1)" fill="none" stroke="#FFC83D" stroke-width="5" stroke-linecap="round"/></g></g>' +
      '<g transform="translate(326 8)"><g class="lg-bat"><path d="' + BAT_PATH + '" transform="scale(1.350) translate(-6 -10)" fill="#241540" stroke="#8C5BD6" stroke-width="2"/><circle cx="14" cy="14.500" r="1.400" fill="#FFC83D"/><circle cx="20.500" cy="14.500" r="1.400" fill="#FFC83D"/></g></g>' +
      '<g class="lg-holly" transform="translate(4 170) scale(.95)">' + ICONS.holly + '</g>' +
      '<g class="lg-spark" fill="#fff"><path class="s1" d="M62 98l3 7 7 3-7 3-3 7-3-7-7-3 7-3z"/><path class="s2" d="M372 120l2.500 5.500 5.500 2.500-5.500 2.500-2.500 5.500-2.500-5.500-5.500-2.500 5.500-2.500z"/><path class="s3" d="M206 32l2 4.500 4.500 2-4.500 2-2 4.500-2-4.500-4.500-2 4.500-2z"/></g>' +
      '</svg>';
    return _logo;
  }

  /* ================================================================== effects: sparks, confetti, count-up, toasts */
  function burst(x, y, n, o) {
    if (!root) return; o = o || {};
    if (reduced()) n = Math.ceil(n / 3);
    var wrap = el('div', 'burst'); wrap.style.left = x + 'px'; wrap.style.top = y + 'px';
    var cols = o.colors || ['#FFC83D', '#FFF1B0', '#FF7AA3', '#9BD8FF', '#F4EFE6'];
    for (var i = 0; i < n; i++) {
      var s = el('i', 'sp'), a = Math.random() * Math.PI * 2, d = (o.r || 5) * (.55 + Math.random() * .7);
      s.style.setProperty('--dx', (Math.cos(a) * d).toFixed(2) + 'em'); s.style.setProperty('--dy', (Math.sin(a) * d - (o.lift || 1.2)).toFixed(2) + 'em');
      s.style.setProperty('--c', cols[i % cols.length]); s.style.setProperty('--s', (.4 + Math.random() * .7).toFixed(2));
      s.style.setProperty('--r', Math.round(Math.random() * 360) + 'deg'); s.style.animationDelay = (Math.random() * .08).toFixed(2) + 's';
      wrap.appendChild(s);
    }
    T.fx.appendChild(wrap); later(function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 1500);
  }
  function burstAt(elm, n, o) { if (!elm) return; var r = elm.getBoundingClientRect(), f = root.getBoundingClientRect(); burst(r.left - f.left + r.width / 2, r.top - f.top + r.height / 2, n, o); }
  function confetti(n) {
    if (!root || reduced()) n = Math.min(n || 40, 14); n = n || 60;
    var wrap = el('div', 'confetti'), cols = ['#FFC83D', '#E53935', '#C2185B', '#9BD8FF', '#1B6B4A', '#F4EFE6', '#FF7A1A'];
    for (var i = 0; i < n; i++) {
      var c = el('i', 'cf'); c.style.left = (Math.random() * 100).toFixed(1) + '%'; c.style.background = cols[i % cols.length];
      c.style.animationDelay = (Math.random() * 1.8).toFixed(2) + 's'; c.style.animationDuration = (3 + Math.random() * 2.5).toFixed(2) + 's';
      c.style.setProperty('--sw', (Math.random() * 6 - 3).toFixed(1) + 'em'); c.style.setProperty('--w', (.3 + Math.random() * .35).toFixed(2) + 'em');
      c.style.setProperty('--h', (.5 + Math.random() * .5).toFixed(2) + 'em');
      wrap.appendChild(c);
    }
    T.fx.appendChild(wrap); later(function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 7500);
  }
  /* count a number up inside an element (textContent only touched while counting) */
  function countUp(elm, to, ms, done) {
    if (!elm) return; to = Math.round(to || 0);
    if (to <= 0 || reduced()) { elm.textContent = fmt(to); if (done) done(); return; }
    var t0 = now(), cancelled = false; elm._cu = function () { cancelled = true; elm.textContent = fmt(to); };
    (function step() {
      if (cancelled) return;
      var p = clamp((now() - t0) / ms, 0, 1), e = 1 - Math.pow(1 - p, 3);
      elm.textContent = fmt(to * e);
      if (p < 1) requestAnimationFrame(step); else { elm._cu = null; if (done) done(); }
    })();
  }

  var toastLast = { text: '', t: 0 };
  UI.toast = function (text, o) {
    if (!T.toasts) return; o = o || {};
    var t = now(); if (toastLast.text === text && t - toastLast.t < 900) return; toastLast.text = text; toastLast.t = t;
    var d = el('div', 'toast' + (o.kind ? ' toast-' + o.kind : ''));
    d.innerHTML = (o.icon ? '<i class="toast-ic">' + ic(o.icon) + '</i>' : '') + '<span>' + esc(text) + '</span>';
    d.setAttribute('role', 'status');
    T.toasts.appendChild(d);
    while (T.toasts.children.length > 3) T.toasts.removeChild(T.toasts.firstChild);
    var ms = o.ms || 2600;
    later(function () { d.classList.add('out'); later(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 420); }, ms);
  };

  /* ================================================================== snow canvas (menus only, ~38 soft flakes, 30 fps) */
  var Snow = {
    c: null, g: null, flakes: [], on: false, last: 0, w: 0, h: 0, dpr: 1,
    init: function (canvas) {
      Snow.c = canvas; Snow.g = canvas.getContext && canvas.getContext('2d');
      var r = U.rand ? U.rand(99) : Math.random;
      for (var i = 0; i < 38; i++) Snow.flakes.push({ x: r(), y: r(), z: .25 + r() * .75, p: r() * 6.28, s: .6 + r() * .8 });
      Snow.resize();
    },
    resize: function () {
      if (!Snow.c) return; Snow.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      Snow.w = Math.max(1, window.innerWidth); Snow.h = Math.max(1, window.innerHeight);
      Snow.c.width = Math.round(Snow.w * Snow.dpr); Snow.c.height = Math.round(Snow.h * Snow.dpr);
    },
    start: function () { if (Snow.on || !Snow.g || reduced()) return; Snow.on = true; Snow.last = 0; requestAnimationFrame(Snow.tick); },
    stop: function () { Snow.on = false; if (Snow.g) Snow.g.clearRect(0, 0, Snow.c.width, Snow.c.height); },
    tick: function (t) {
      if (!Snow.on) return;
      requestAnimationFrame(Snow.tick);
      if (t - Snow.last < 32) return; var dt = Math.min(.1, (t - Snow.last) / 1000); Snow.last = t;
      var g = Snow.g, w = Snow.c.width, h = Snow.c.height, f = Snow.flakes, i;
      g.clearRect(0, 0, w, h);
      for (i = 0; i < f.length; i++) {
        var k = f[i]; k.y += dt * (.05 + k.z * .07) * k.s; k.p += dt * (.6 + k.z);
        k.x += Math.sin(k.p) * dt * .02 * k.z;
        if (k.y > 1.04) { k.y = -.04; k.x = Math.random(); } if (k.x > 1.02) k.x = -.02; if (k.x < -.02) k.x = 1.02;
        var r = (1.4 + k.z * 4.2) * Snow.dpr, x = k.x * w, y = k.y * h;
        var gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, 'rgba(255,255,255,' + (.35 + k.z * .5).toFixed(2) + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
      }
    }
  };

  /* ================================================================== navigation (screens) */
  var kbd = false, SCR = {}, view = 'none', hudOn = false, lastFocus = null, menuSince = 0;
  function mkScreen(id, cls, html) {
    var s = el('section', 'screen ' + (cls || '')); s.id = 'scr-' + id; s.innerHTML = html || ''; s.inert = true; s.setAttribute('aria-hidden', 'true');
    s.dataset.scr = id; T.screens.appendChild(s); return s;
  }
  function regScreen(id, cls, html, hooks) {
    var s = mkScreen(id, cls, html); SCR[id] = { id: id, el: s, enter: hooks && hooks.enter, leave: hooks && hooks.leave, back: (hooks && hooks.back) || 'title', menu: !hooks || hooks.menu !== false };
    return SCR[id];
  }
  function isMenuView(v) { return !!(SCR[v] && SCR[v].menu); }
  function show(name, o) {
    if (view === name && !(o && o.force)) return;
    var prev = SCR[view];
    if (prev) { prev.el.classList.remove('on'); prev.el.inert = true; prev.el.setAttribute('aria-hidden', 'true'); if (prev.leave) prev.leave(); }
    view = name; root.dataset.view = name; menuSince = now();
    var s = SCR[name];
    if (s) {
      if (s.enter) s.enter(o || {});
      s.el.inert = false; s.el.removeAttribute('aria-hidden');
      void s.el.offsetWidth;                         // restart entrance animations
      s.el.classList.add('on');
      var f = s.el.querySelector('[data-autofocus]') || s.el.querySelector('.btn');
      if (f && kbd && !(o && o.noFocus)) try { f.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
    var menu = isMenuView(name);
    if (menu) Snow.start(); else Snow.stop();
    root.classList.toggle('in-menu', menu);
  }
  function back() { var s = SCR[view]; sfx('uiback'); if (s && s.id === 'title') return; show((s && s.back) || 'title'); }
  UI.show = show;

  /* ================================================================== modal (advent reveal, confirms) */
  var modalOpen = null;
  function openModal(html, o) {
    closeModal(true); o = o || {};
    var m = T.modal; m.innerHTML = '<div class="modal-card ' + (o.cls || '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    m.inert = false; m.removeAttribute('aria-hidden'); void m.offsetWidth; m.classList.add('on'); modalOpen = o;
    SCR[view] && (SCR[view].el.inert = true);
    var f = m.querySelector('[data-autofocus]') || m.querySelector('.btn'); if (f) try { f.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    return m.firstChild;
  }
  function closeModal(silent) {
    var m = T.modal; if (!m || !modalOpen) { if (m) { m.classList.remove('on'); } return; }
    var o = modalOpen; modalOpen = null; m.classList.remove('on'); m.inert = true; m.setAttribute('aria-hidden', 'true');
    if (SCR[view]) SCR[view].el.inert = false;
    if (o.onClose && !silent) o.onClose();
  }

  /* ================================================================== shared fragments */
  function bankPill(cls) { return '<div class="bank ' + (cls || '') + '" aria-label="Gloom Coins"><i class="bank-ic">' + ic('coin') + '</i><b class="bank-n">' + fmt(Eco.coins()) + '</b></div>'; }
  function refreshBank(flash) {
    var c = fmt(Eco.coins());
    $$('.bank-n').forEach(function (n) { if (n.textContent !== c) { n.textContent = c; if (flash) { n.parentNode.classList.remove('pop'); void n.parentNode.offsetWidth; n.parentNode.classList.add('pop'); } } });
  }
  UI._refreshBank = function () { refreshBank(true); };
  function panelHead(title, o) {
    o = o || {};
    return '<header class="p-head"><button class="btn btn-icon btn-ghost back" data-act="back" aria-label="Back">' + ic('back') + '</button>' +
      '<h2 class="p-title">' + title + '</h2>' + (o.bank === false ? '<span class="p-head-sp"></span>' : bankPill('mini')) + '</header>';
  }

  /* ================================================================== hero picker ("Who's running?") */
  function heroPickHtml(compact) {
    var cur = Eco.character(), locked = !Eco.sistersUnlocked();
    return '<div class="hero-pick' + (compact ? ' compact' : '') + '" role="radiogroup" aria-label="Who is running?">' +
      (compact ? '' : '<p class="hero-h">Who&rsquo;s running?</p>') +
      HEROES.map(function (id) {
        var lk = id === 'sisters' && locked;
        return '<button class="hero hero-' + id + (id === cur ? ' sel' : '') + (lk ? ' locked' : '') + '" role="radio" aria-checked="' + (id === cur) + '" data-act="hero" data-id="' + id + '" aria-label="' + COPY.heroName[id] + (lk ? ', locked. ' + COPY.sistersHint : '') + '">' +
          '<span class="hero-face">' + heroFace(id, 0) + '</span><span class="hero-tx"><b>' + COPY.heroName[id] + '</b>' + (compact ? '' : '<small>' + (lk ? 'Locked' : COPY.heroTag[id]) + '</small>') + '</span>' +
          (lk ? '<i class="hero-lock">' + ic('lock') + '</i>' : '') + '</button>';
      }).join('') + '</div>';
  }
  function refreshHeroes() {
    var cur = Eco.character(), locked = !Eco.sistersUnlocked();
    $$('.hero').forEach(function (b) {
      var id = b.dataset.id, lk = id === 'sisters' && locked;
      b.classList.toggle('sel', id === cur); b.classList.toggle('locked', lk); b.setAttribute('aria-checked', id === cur ? 'true' : 'false');
      var lock = $('.hero-lock', b); if (lk && !lock) b.insertAdjacentHTML('beforeend', '<i class="hero-lock">' + ic('lock') + '</i>'); else if (!lk && lock) lock.parentNode.removeChild(lock);
      var sm = $('small', b); if (sm) sm.textContent = lk ? 'Locked' : COPY.heroTag[id];
    });
    refreshAvatar();
    if (view === 'wardrobe') renderWardrobe(false);
  }
  function pickHero(id, btn) {
    if (id === 'sisters' && !Eco.sistersUnlocked()) {
      sfx('deny'); vib([30, 40, 30]); if (btn) { btn.classList.remove('nope'); void btn.offsetWidth; btn.classList.add('nope'); }
      UI.toast(COPY.sistersHint, { kind: 'warn', icon: 'lock', ms: 3200 }); return;
    }
    if (Eco.character() !== id) { Eco.setCharacter(id); game('preview', view === 'wardrobe' ? W.sel : Eco.equipped()); refreshHeroes(); sfx('ui'); vib(10); burstAt(btn, 10, { r: 3 }); }
  }

  /* ================================================================== screen: TITLE */
  var fsSupported = !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
  function isFull() { return !!(doc.fullscreenElement || doc.webkitFullscreenElement); }
  function toggleFull() {
    try {
      var de = doc.documentElement;
      if (isFull()) (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
      else (de.requestFullscreen || de.webkitRequestFullscreen).call(de);
    } catch (e) { /* ignore */ }
  }
  function fsBtn(cls) {
    return fsSupported ? '<button class="btn btn-icon ' + (cls || '') + '" data-act="fullscreen" aria-label="Toggle fullscreen">' + ic('full') + '</button>' : '';
  }
  function buildTitle() {
    regScreen('title', 'scr-title',
      '<div class="t-top">' + bankPill('big') + '<div class="t-tools">' + fsBtn('t-fs') +
      '<button class="btn btn-icon" data-act="settings" aria-label="Settings">' + ic('gear') + '</button></div></div>' +
      '<div class="t-logo">' + logo() + '<p class="t-tag">Run through the whole year&hellip; and don&rsquo;t you dare <b>SMILE.</b></p></div>' +
      '<div class="t-menu">' +
      '<div class="hero-slot"></div><p class="t-greet" aria-live="polite"></p>' +
      '<button class="btn btn-gold btn-xl t-play" data-act="play" data-autofocus><span class="play-disc">' + ic('play') + '</span><span class="tile-tx"><b>PLAY</b><small>Christmas Quest</small></span></button>' +
      '<div class="t-grid">' +
      '<button class="btn btn-plum tile" data-act="endless"><i class="tile-ic">' + ic('infinity') + '</i><span class="tile-tx"><b>Endless Gloom</b><small class="t-endless-sub"></small></span></button>' +
      '<button class="btn btn-plum tile" data-act="wardrobe"><i class="tile-ic">' + ic('hanger') + '</i><span class="tile-tx"><b>Wardrobe</b><small>Get dressed. Sigh.</small></span></button>' +
      '<button class="btn btn-plum tile t-advent" data-act="advent"><i class="tile-ic">' + ic('adventhouse') + '</i><span class="tile-tx"><b>Advent Calendar</b><small class="t-advent-sub"></small></span><em class="badge" hidden></em></button>' +
      '<button class="btn btn-plum tile" data-act="missions"><i class="tile-ic">' + ic('list') + '</i><span class="tile-tx"><b>To-Do List</b><small class="t-todo-sub"></small></span></button>' +
      '</div>' +
      '<div class="t-foot"><button class="btn btn-ghost btn-sm" data-act="howto"><i>' + ic('help') + '</i>How to play</button>' +
      '<a class="btn btn-ghost btn-sm" href="../index.html"><i>' + ic('home') + '</i>Florence&rsquo;s Games</a></div>' +
      '<p class="t-best"></p></div>',
      { menu: true, enter: enterTitle });
  }
  function enterTitle() {
    var s = SCR.title.el, b = Eco.best(), un = Eco.unlocked();
    $('.t-greet', s).textContent = Eco.name() !== 'Florence' ? Eco.name() + '. ' + pick(COPY.greetings) : pick(COPY.greetings);
    $('.t-endless-sub', s).textContent = un.length > 1 ? 'Best ' + fmt(b.endless) : 'Never stops. Cosy.';
    var sl = Advent.sleeps(), ready = Advent.readyCount(), adv = $('.t-advent-sub', s), badge = $('.badge', s);
    adv.textContent = Advent.isDecember() ? (ready ? ready + ' door' + (ready > 1 ? 's' : '') + ' to open!' : sl === 0 ? 'It\'s today. Sigh.' : sl + ' sleep' + (sl > 1 ? 's' : '') + ' to go') : sl + ' sleeps to go';
    if (ready) { badge.hidden = false; badge.textContent = ready; } else badge.hidden = true;
    var act = Missions.list(), doneN = 0; $('.t-todo-sub', s).textContent = '3 things. Reluctantly.';
    $('.t-best', s).textContent = b.quest || b.endless ? 'Best  ·  Quest ' + fmt(b.quest) + '  ·  Endless ' + fmt(b.endless) : 'No scores yet. Gloom awaits.';
    refreshBank();
    $('.hero-slot', s).innerHTML = heroPickHtml(false);
    refreshAvatar();
    game('lobby', true); game('preview', Eco.equipped());
    if (!menuMusic) { menuMusic = true; music('menu'); }
    snd('duck', false);
  }
  var menuMusic = false;

  /* ================================================================== screen: ENDLESS season picker */
  var pickSeason = 'winter';
  function buildPicker() {
    regScreen('endless', 'scr-panel scr-picker',
      '<div class="panel">' + panelHead('Endless Gloom') +
      '<div class="p-body scroll"><p class="p-sub">Never stops. Never smiles. Choose where the gloom begins.</p><div class="season-grid"></div></div>' +
      '<footer class="p-foot"><button class="btn btn-gold btn-lg" data-act="startEndless"><span class="play-disc sm">' + ic('play') + '</span>Run!</button></footer></div>',
      { enter: enterPicker });
  }
  var SEASON_ART = {
    winter: { sky: 'linear-gradient(180deg,#1b2a6b,#4b3b9a 60%,#a8c8ff)', hint: 'Where it all begins' },
    spring: { sky: 'linear-gradient(180deg,#5b3d8f,#c77dba 60%,#ffd1e8)', hint: 'Reach Bloom Bog to unlock' },
    summer: { sky: 'linear-gradient(180deg,#ff9c2e,#ffd24d 55%,#6fe0dc)', hint: 'Reach Sunburn Beach to unlock' },
    autumn: { sky: 'linear-gradient(180deg,#3b1a5a,#a8421f 60%,#ff9a3c)', hint: 'Reach Pumpkin Hollow to unlock' }
  };
  function enterPicker() {
    var g = $('.season-grid', SCR.endless.el), un = Eco.unlocked(), html = '', best = Eco.best().endless;
    if (un.indexOf(pickSeason) < 0) pickSeason = 'winter';
    GD.CONST.SEASONS.forEach(function (id, i) {
      var ok = un.indexOf(id) >= 0, sa = SEASON_ART[id];
      html += '<button class="season-card' + (ok ? '' : ' locked') + (id === pickSeason ? ' sel' : '') + '" style="--i:' + i + ';--sky:' + sa.sky + '" data-act="pickSeason" data-id="' + id + '" ' + (ok ? '' : 'aria-disabled="true"') + '>' +
        '<span class="sc-art">' + ic(COPY.seasonIcon[id]) + '</span><span class="sc-tx"><b>' + esc(GD.SEASON_NAMES[id]) + '</b><small>' + (ok ? esc(COPY.seasonTag[id]) : sa.hint) + '</small></span>' +
        (ok ? '<i class="sc-tick">' + ic('check') + '</i>' : '<i class="sc-lock">' + ic('lock') + '</i>') + '</button>';
    });
    g.innerHTML = html;
  }

  /* ================================================================== screen: PAUSE */
  function buildPause() {
    regScreen('pause', 'scr-pause',
      '<div class="panel panel-sm"><h2 class="p-title center">Paused. <em>Finally, a rest.</em></h2>' +
      '<div class="pause-actions">' +
      '<button class="btn btn-gold btn-lg" data-act="resume" data-autofocus><span class="play-disc sm">' + ic('play') + '</span>Resume</button>' +
      '<div class="pause-row"><button class="btn btn-plum" data-act="restart">Restart</button><button class="btn btn-plum" data-act="quitAsk">Quit to menu</button></div>' +
      '<div class="pause-confirm" hidden><p>Quit this run? The coins you collected are kept.</p><div class="pause-row"><button class="btn btn-gold" data-act="resume">Keep running</button><button class="btn btn-ghost" data-act="quit">Quit</button></div></div>' +
      '</div>' +
      '<div class="toggles"><button class="btn btn-toggle" data-act="tMusic" aria-pressed="true"><i></i><span>Music</span></button>' +
      '<button class="btn btn-toggle" data-act="tSfx" aria-pressed="true"><i></i><span>Sound</span></button>' + fsBtn('btn-toggle-fs') + '</div>' +
      '<p class="p-keys">P or Esc to resume</p></div>',
      { menu: false, enter: function () { $('.pause-confirm', SCR.pause.el).hidden = true; $('.pause-actions .btn-lg', SCR.pause.el); syncToggles(); } });
  }
  function syncToggles() {
    var s = Eco.settings();
    $$('[data-act="tMusic"]').forEach(function (b) { b.setAttribute('aria-pressed', s.music ? 'true' : 'false'); $('i', b).innerHTML = ic(s.music ? 'music' : 'musicoff'); });
    $$('[data-act="tSfx"]').forEach(function (b) { b.setAttribute('aria-pressed', s.sfx ? 'true' : 'false'); $('i', b).innerHTML = ic(s.sfx ? 'sound' : 'soundoff'); });
    $$('[data-act="fullscreen"]').forEach(function (b) { b.innerHTML = ic(isFull() ? 'fullexit' : 'full'); });
  }

  /* ================================================================== screen: SETTINGS */
  function toggleRow(key, label, sub) {
    return '<div class="row"><div class="row-tx"><b>' + label + '</b><small>' + sub + '</small></div>' +
      '<button class="switch" role="switch" data-act="set" data-key="' + key + '" aria-label="' + label + '"><i></i></button></div>';
  }
  function buildSettings() {
    regScreen('settings', 'scr-panel scr-settings',
      '<div class="panel">' + panelHead('Settings', { bank: false }) +
      '<div class="p-body scroll">' +
      '<div class="row"><div class="row-tx"><b>Your name</b><small>Only ever stays in this browser</small></div><input class="field" id="set-name" type="text" maxlength="14" autocomplete="off" spellcheck="false" aria-label="Your name" placeholder="Florence"></div>' +
      toggleRow('music', 'Music', 'Spooky carols, mostly') + toggleRow('sfx', 'Sound effects', 'Boings, bonks and sighs') +
      toggleRow('reduceFlash', 'Reduce flashing', 'Softer lightning and Boo bursts') +
      '<div class="row row-col"><div class="row-tx"><b>Graphics quality</b><small>Auto picks for your device</small></div><div class="seg" role="radiogroup" aria-label="Graphics quality">' +
      ['auto', 'low', 'medium', 'high'].map(function (q) { return '<button class="seg-b" role="radio" data-act="quality" data-q="' + q + '">' + q.charAt(0).toUpperCase() + q.slice(1) + '</button>'; }).join('') + '</div></div>' +
      '<div class="row row-col danger"><div class="row-tx"><b>Reset progress</b><small>Coins, outfits, Advent doors &mdash; all of it</small></div>' +
      '<button class="btn btn-ghost btn-danger" data-act="resetAsk">Reset&hellip;</button>' +
      '<div class="reset-confirm" hidden><p><b>Really?</b> Everything goes. Florence will have nothing to wear except black.</p><div class="pause-row"><button class="btn btn-gold" data-act="resetNo">No, keep my stuff</button><button class="btn btn-ghost btn-danger" data-act="resetYes">Yes, wipe it</button></div></div></div>' +
      '</div></div>',
      { enter: enterSettings, back: 'title' });
    var inp = $('#set-name');
    inp.addEventListener('input', function () { var v = cleanName(inp.value); if (v) { GD.save.set('name', v); } });
    inp.addEventListener('blur', function () { inp.value = Eco.name(); });
    inp.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); });
  }
  function enterSettings() {
    var s = Eco.settings(), r = SCR.settings.el;
    $('#set-name').value = Eco.name();
    $$('.switch', r).forEach(function (b) { b.setAttribute('aria-checked', s[b.dataset.key] ? 'true' : 'false'); });
    $$('.seg-b', r).forEach(function (b) { b.setAttribute('aria-checked', b.dataset.q === s.quality ? 'true' : 'false'); });
    $('.reset-confirm', r).hidden = true; $('[data-act="resetAsk"]', r).hidden = false;
  }

  /* ================================================================== screen: HOW TO PLAY */
  function key(k, cls) { return '<kbd class="' + (cls || '') + '">' + k + '</kbd>'; }
  function buildHowto() {
    var touch = isTouch();
    regScreen('howto', 'scr-panel scr-howto',
      '<div class="panel">' + panelHead('How to play', { bank: false }) +
      '<div class="p-body scroll"><p class="p-sub">Run. Dodge. Collect. Do <b>not</b> smile.</p>' +
      '<div class="how-grid">' +
      '<div class="how-card"><div class="how-fig swipes"><span class="sw sw-l">' + ic('arrowleft') + '</span><span class="sw sw-u">' + ic('arrowup') + '</span><span class="sw sw-r">' + ic('arrowright') + '</span><span class="sw sw-d">' + ic('arrowdown') + '</span></div><h3>' + (touch ? 'Swipe' : 'Swipe or keys') + '</h3>' +
      '<ul><li><i>' + ic('arrowleft') + ic('arrowright') + '</i>Left / right: change lane</li><li><i>' + ic('arrowup') + '</i>Up: jump over low things</li><li><i>' + ic('arrowdown') + '</i>Down: slide under high things</li></ul></div>' +
      '<div class="how-card how-keys"><div class="how-fig keys">' + key('&larr;') + key('&uarr;') + key('&darr;') + key('&rarr;') + '</div><h3>Keyboard</h3>' +
      '<ul><li>' + key('A') + key('D') + ' or arrows: lanes</li><li>' + key('W') + key('Space') + ': jump &nbsp; ' + key('S') + ': slide</li><li>' + key('B') + ' or ' + key('Shift') + ': <b>Boo Burst</b></li><li>' + key('P') + ' or ' + key('Esc') + ': pause &nbsp; ' + key('M') + ': mute</li></ul></div>' +
      '<div class="how-card how-boo"><div class="how-fig"><i class="big-ic">' + ic('boo') + '</i></div><h3>Boo Burst</h3><p>Coins fill the Boo meter. When it glows, hit <b>BOO</b>: everything cheerful gets scared, obstacles turn into coins and the Crew drops back.</p></div>' +
      '<div class="how-card how-hero"><div class="how-fig">' + head(0, 'sm') + delilah(0, 'sm') + sisters(0, 'sm') + '</div><h3>Pick your hero</h3><p>Choose Florence (gloomy), Delilah (giggly) or &mdash; once you finish the Christmas Quest &mdash; the Sisters, from the title screen or the Wardrobe.</p></div>' +
      '<div class="how-card how-crew"><div class="how-fig">' + head(0, 'sm') + head(2, 'sm') + head(3, 'sm') + '</div><h3>Don&rsquo;t get caught</h3><p>A bump is only a stumble. Bump twice in a hurry in Endless and the Cheery Crew catches you. In the Quest you can&rsquo;t lose at all.</p></div>' +
      '</div>' +
      '<h3 class="how-h">Power-ups</h3><div class="how-pw">' +
      [['magnet', 'Black Cat Magnet', 'Coins fly to you'], ['umbrella', 'Little Black Umbrella', 'Blocks one bump'], ['x2', 'Double Gloom', 'Double score'], ['sleigh', 'Skeleton Sleigh', 'Fly above it all'], ['gift', 'Mystery Present', 'Random wild effect'], ['coin', 'Gloom Coin', 'The currency of sadness']]
        .map(function (p) { return '<div class="pw-row"><i>' + ic(p[0]) + '</i><span><b>' + p[1] + '</b><small>' + p[2] + '</small></span></div>'; }).join('') +
      '</div></div></div>', { enter: function () { var b = $('.p-body', SCR.howto.el); if (b) b.scrollTop = 0; } });
  }

  /* ================================================================== screen: NAME (first run) */
  function buildName() {
    regScreen('name', 'scr-name',
      '<div class="panel panel-sm"><div class="name-face">' + head(0) + '</div><h2 class="p-title center">What&rsquo;s your name, <em>gloomy one?</em></h2>' +
      '<input class="field field-big" id="name-in" type="text" maxlength="14" autocomplete="off" spellcheck="false" placeholder="Florence" aria-label="Your name" data-autofocus>' +
      '<div class="pause-actions"><button class="btn btn-gold btn-lg" data-act="nameOk">That&rsquo;s me</button><button class="btn btn-ghost" data-act="nameSkip">Skip (Florence)</button></div></div>',
      { menu: true });
    var inp = $('#name-in'); inp.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') acts.nameOk(); });
  }

  /* ================================================================== HUD */
  var QPOS = [0, 450 / 1950, 900 / 1950, 1350 / 1950];
  var PW = { magnet: { icon: 'magnet', label: 'Magnet' }, x2: { icon: 'x2', label: 'Double Gloom' }, shield: { icon: 'umbrella', label: 'Umbrella' }, sleigh: { icon: 'sleigh', label: 'Sleigh' } };
  var H = {};                 // cached values (write the DOM only when something changed)
  var hudEl = {};
  function buildHud() {
    var h = el('div', 'hud'); h.setAttribute('aria-hidden', 'true');
    var pw = '';
    ['sleigh', 'magnet', 'x2', 'shield'].forEach(function (k) {
      pw += '<div class="pw pw-' + k + '" data-pw="' + k + '" title="' + PW[k].label + '"><svg class="pw-ring" viewBox="0 0 48 48"><circle class="pw-bg" cx="24" cy="24" r="21"/><circle class="pw-rg" cx="24" cy="24" r="21" pathLength="100" transform="rotate(-90 24 24)"/></svg><i>' + ic(PW[k].icon) + '</i><b class="pw-t"></b></div>';
    });
    var pips = '';
    GD.CONST.SEASONS.forEach(function (id, i) { pips += '<span class="qp qp-' + id + '" style="--x:' + (QPOS[i] * 100).toFixed(2) + '%;--i:' + i + '">' + ic(COPY.seasonIcon[id]) + '</span>'; });
    h.innerHTML =
      '<div class="hud-tl"><div class="h-score"><span class="h-lbl">SCORE</span><b data-k="score">0</b></div>' +
      '<div class="h-chips"><span class="chip chip-coin"><i>' + ic('coin') + '</i><b data-k="coins">0</b></span><span class="chip"><i>' + ic('run') + '</i><b data-k="dist">0</b><small>m</small></span></div>' +
      '<div class="h-powers">' + pw + '</div></div>' +
      '<div class="hud-tc"><div class="h-quest" data-k="quest"><div class="qb"><i class="qb-fill" data-k="qfill"></i>' + pips + '<span class="qp qp-flag" style="--x:100%;--i:4">' + ic('flag') + '</span></div><span class="q-mode" data-k="qmode"></span></div>' +
      '<div class="h-effect" data-k="effect"><b data-k="effname"></b><span class="e-bar"><i data-k="effbar"></i></span></div></div>' +
      '<div class="hud-tr"><button class="btn btn-icon h-pause" data-act="pause" data-fast aria-label="Pause">' + ic('pause') + '</button>' +
      '<div class="h-smile" data-k="smile" title="Smile-o-meter"></div></div>' +
      '<button class="btn boo-btn" data-act="boo" data-fast aria-label="Boo Burst"><svg class="boo-ring" viewBox="0 0 100 100"><circle class="br-bg" cx="50" cy="50" r="45"/><circle class="br-fill" cx="50" cy="50" r="45" pathLength="100" transform="rotate(-90 50 50)"/></svg>' +
      '<i class="boo-ic">' + ic('boo') + '</i><b class="boo-tx">BOO</b><kbd class="boo-key">B</kbd></button>' +
      '<div class="h-keys"><span>' + key('&larr;') + key('&rarr;') + ' lane</span><span>' + key('&uarr;') + ' jump</span><span>' + key('&darr;') + ' slide</span><span>' + key('B') + ' Boo</span><span>' + key('P') + ' pause</span></div>';
    T.hud = h; root.appendChild(h);
    $$('[data-k]', h).forEach(function (n) { hudEl[n.dataset.k] = n; });
    hudEl.pw = {}; $$('.pw', h).forEach(function (n) { hudEl.pw[n.dataset.pw] = { el: n, rg: $('.pw-rg', n), t: $('.pw-t', n), max: 1, v: -1, r: -1, t0: -1 }; });
    hudEl.boo = $('.boo-btn', h); hudEl.booFill = $('.br-fill', h); refreshAvatar();
  }
  function hudReset() {
    H = { score: -1, coins: -1, dist: -1, boo: -1, ready: null, strikes: -1, stage: -1, prog: -1, effId: null, effR: -1, mode: '', season: '', scene: '', pt: 0, started: now() };
    for (var k in hudEl.pw) { hudEl.pw[k].max = 1; hudEl.pw[k].v = -1; hudEl.pw[k].r = -1; hudEl.pw[k].el.classList.remove('on'); }
    hudEl.effect.classList.remove('on'); hudEl.boo.classList.remove('ready', 'pointed'); hudEl.smile.dataset.stage = '0';
  }
  var avatarFor = '';
  function refreshAvatar() {
    var c = Eco.character(); if (!hudEl.smile || avatarFor === c) return; avatarFor = c;
    hudEl.smile.innerHTML = heroFace(c, 0) + heroFace(c, 1) + heroFace(c, 2) + '<span class="sm-lbl">' + COPY.heroLabel[c] + '</span>';
    hudEl.smile.title = c === 'delilah' ? 'Hug-o-meter' : c === 'sisters' ? 'Hug-o-meter (and smile-o-meter)' : 'Smile-o-meter';
    hudEl.smile.dataset.hero = c;
  }
  var lastPoll = 0;
  function hudFrame() {
    var st = GD.state; if (!st || !hudOn) return;
    var v;
    if (st.scene !== H.scene) { H.scene = st.scene; root.dataset.scene = st.scene; }
    if (st.mode !== H.mode) { H.mode = st.mode; root.dataset.mode = st.mode; hudEl.qmode.textContent = st.mode === 'endless' ? 'ENDLESS' : 'CHRISTMAS QUEST'; }
    v = Math.floor(st.score || 0); if (v !== H.score) { H.score = v; hudEl.score.textContent = fmt(v); }
    v = st.coins | 0; if (v !== H.coins) { if (H.coins >= 0 && v > H.coins) { hudEl.coins.parentNode.classList.remove('bump'); void hudEl.coins.offsetWidth; hudEl.coins.parentNode.classList.add('bump'); } H.coins = v; hudEl.coins.textContent = fmt(v); }
    v = Math.floor(st.distance || 0); if (v !== H.dist) { H.dist = v; hudEl.dist.textContent = fmt(v); }
    /* quest bar / season pips */
    if (st.mode === 'quest') {
      v = Math.round(clamp((st.quest && st.quest.progress) || 0, 0, 1) * 500); if (v !== H.prog) { H.prog = v; hudEl.qfill.style.transform = 'scaleX(' + (v / 500).toFixed(3) + ')'; var p = v / 500; $$('.qp', hudEl.quest).forEach(function (n, i) { n.classList.toggle('hit', p + .002 >= (i < 4 ? QPOS[i] : 1)); }); }
    } else if (st.season !== H.season) {
      H.season = st.season; var si = GD.CONST.SEASONS.indexOf(st.season); hudEl.qfill.style.transform = 'scaleX(0)';
      $$('.qp', hudEl.quest).forEach(function (n, i) { n.classList.toggle('hit', i === si); });
    }
    /* Boo */
    v = Math.round(clamp(st.boo || 0, 0, 1) * 200); if (v !== H.boo) { H.boo = v; hudEl.booFill.style.strokeDashoffset = (100 - v / 2).toFixed(1); }
    if (!!st.booReady !== H.ready) {
      H.ready = !!st.booReady; hudEl.boo.classList.toggle('ready', H.ready);
      if (H.ready && now() - H.started > 500) { sfx('booready'); vib(10); }
    }
    /* smile-o-meter: face reflects strikes (quest only ever shows the first stage) */
    v = Math.min(st.strikes | 0, st.mode === 'quest' ? 1 : 2); if (v !== H.stage) {
      if (H.stage >= 0 && v > H.stage) { hudEl.smile.classList.remove('shake'); void hudEl.smile.offsetWidth; hudEl.smile.classList.add('shake'); }
      H.stage = v; hudEl.smile.dataset.stage = String(v);
    }
    /* power-ups */
    var pwr = st.power || {};
    for (var k in hudEl.pw) {
      var c = hudEl.pw[k], val = +pwr[k] || 0;
      if (val !== c.v) {
        if (val > c.v && val > c.max) c.max = val; if (val <= 0) c.max = 1;
        if ((val > 0) !== (c.v > 0)) { c.el.classList.toggle('on', val > 0); if (val > 0) { c.el.classList.remove('pop'); void c.el.offsetWidth; c.el.classList.add('pop'); } }
        c.v = val;
        if (k === 'shield') { c.rg.style.strokeDashoffset = '0'; }
        else {
          var r = Math.round(clamp(val / c.max, 0, 1) * 60); if (r !== c.r) { c.r = r; c.rg.style.strokeDashoffset = (100 - r / .6).toFixed(1); }
          var t = Math.ceil(val); if (t !== c.t0) { c.t0 = t; c.t.textContent = t > 0 ? t : ''; }
        }
      }
    }
    var ef = pwr.effect;
    if (ef && ef.id) {
      if (H.effId !== ef.id) { H.effId = ef.id; hudEl.effname.textContent = ef.name || ef.id; hudEl.effect.classList.add('on'); hudEl.effect.classList.remove('pop'); void hudEl.effect.offsetWidth; hudEl.effect.classList.add('pop'); }
      v = Math.round(clamp(ef.t / (ef.dur || 8), 0, 1) * 100); if (v !== H.effR) { H.effR = v; hudEl.effbar.style.transform = 'scaleX(' + (v / 100).toFixed(2) + ')'; }
    } else if (H.effId) { H.effId = null; H.effR = -1; hudEl.effect.classList.remove('on'); }
    /* missions poll (4 Hz) */
    var t0 = now();
    if (t0 - lastPoll > 250 && st.scene === 'run') { lastPoll = t0; Missions.poll(st); }
  }

  /* ---------------------------------------------------------------- banners + hints */
  function banner(kind, icon, title, sub) {
    if (!T.banners) return;
    var b = el('div', 'banner banner-' + kind, '<i class="b-ic">' + ic(icon) + '</i><div class="b-tx"><b>' + esc(title) + '</b><small>' + esc(sub || '') + '</small></div>');
    while (T.banners.children.length > 1) T.banners.removeChild(T.banners.firstChild);
    T.banners.appendChild(b);
    later(function () { b.classList.add('out'); later(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 500); }, kind === 'season' ? 3300 : 2800);
  }
  var hintTimer = 0;
  function hintBody(id) {
    var t = isTouch();
    var f = '<svg class="finger" viewBox="0 0 48 64" aria-hidden="true"><path d="M20 6c3 0 5 2 5 5v18l3-1c3-1 5 1 5 3l3-1c3-1 5 1 5 3l1 14c0 8-6 14-14 14h-5c-5 0-8-3-11-7L6 38c-1-2 0-4 3-4 2 0 3 1 4 2l2 3V11c0-3 2-5 5-5z" fill="#F4EFE6" stroke="#14102B" stroke-width="2.400" stroke-linejoin="round"/></svg>';
    var map = {
      lane: [t ? 'Swipe left or right' : 'Left / right or A / D', 'Change lane. Dodge the cheerful.', 'lane', t ? f : key('&larr;') + key('&rarr;')],
      jump: [t ? 'Swipe up' : 'Up, W or Space', 'Jump over the low things.', 'jump', t ? f : key('&uarr;')],
      slide: [t ? 'Swipe down' : 'Down or S', 'Slide under the high things.', 'slide', t ? f : key('&darr;')],
      boo: ['Fill the meter, then BOO!', 'Coins charge it. It scares everything cheerful.', 'boo', '<i class="big-ic">' + ic('boo') + '</i>']
    };
    return map[id];
  }
  function showHint(id) {
    var hs = GD.save.get('hintsSeen', []); if (!Array.isArray(hs)) hs = [];
    if (GD.save.get('tutorialDone', false) || hs.indexOf(id) >= 0) return;
    var b = hintBody(id); if (!b) return;
    hs.push(id); GD.save.set('hintsSeen', hs);
    if (hs.length >= 4) GD.save.set('tutorialDone', true);
    var d = el('div', 'hint hint-' + id, '<div class="hint-fig">' + b[3] + '</div><div class="hint-tx"><b>' + b[0] + '</b><small>' + b[1] + '</small></div>');
    T.hints.innerHTML = ''; T.hints.appendChild(d);
    if (id === 'boo') { hudEl.boo.classList.add('pointed'); later(function () { hudEl.boo.classList.remove('pointed'); }, 4200); }
    clearTimeout(hintTimer); hintTimer = later(function () { d.classList.add('out'); later(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 450); }, 3600);
    sfx('ui');
  }
  UI.hint = showHint;

  /* ================================================================== screen: END (caught / finale) */
  var lastRun = { mode: 'quest', season: 'winter' };
  function buildEnd() {
    regScreen('end', 'scr-end',
      '<div class="panel panel-end"><div class="end-top"><div class="end-medal"></div><div class="end-titles"><p class="end-kicker"></p><h2 class="end-title"></h2><p class="end-sub"></p></div></div>' +
      '<div class="end-rows"></div><div class="end-extra"></div>' +
      '<div class="end-btns"><button class="btn btn-gold btn-lg" data-act="again" data-autofocus><span class="play-disc sm">' + ic('play') + '</span>Play again</button>' +
      '<div class="pause-row"><button class="btn btn-plum" data-act="wardrobe">Wardrobe</button><button class="btn btn-plum" data-act="menu">Menu</button></div></div></div>',
      { menu: false, back: 'title' });
  }
  function showSistersUnlock() {
    if (view !== 'end') return;
    openModal('<div class="rv-rays" aria-hidden="true"></div><p class="rv-kicker">New heroes!</p><div class="rv-gift sis">' + sisters(0) + '</div>' +
      '<h3 class="rv-name">You unlocked THE SISTERS!</h3><p class="rv-note">Florence and Delilah can run together.</p>' +
      '<div class="rv-btns"><button class="btn btn-gold" data-act="pickSisters" data-autofocus>Run as the Sisters</button><button class="btn btn-plum" data-act="modalClose">Lovely</button></div>', { cls: 'reveal' });
    sfx('win'); vib([20, 50, 20, 50, 30]); later(function () { var g = $('.rv-gift', T.modal); if (g) burstAt(g, 34, { r: 6 }); confetti(50); }, 150);
  }
  function endRow(label, valHtml, cls, i) { return '<div class="er ' + (cls || '') + '" style="--i:' + i + '"><span class="er-l">' + label + '</span><b class="er-v">' + valHtml + '</b></div>'; }
  function showEnd(d, res) {
    var s = SCR.end.el, finale = d.reason === 'finale', rows = '', i = 0;
    var hero = Eco.character();
    $('.end-medal', s).innerHTML = finale ? '<div class="trophy">' + ic('trophy') + '</div>' : heroFace(hero, 3, 'xl');
    s.dataset.hero = hero;
    $('.end-kicker', s).textContent = finale ? 'Christmas Quest complete' : COPY.kicker[hero];
    $('.end-title', s).textContent = finale ? COPY.finale[0] : pick(hero === 'delilah' ? COPY.caughtD : hero === 'sisters' ? COPY.caughtS : COPY.caught);
    $('.end-sub', s).textContent = finale ? COPY.finale[1] : '';
    s.classList.toggle('finale', finale);
    rows += endRow('Score', '<span class="cu" data-to="' + res.score + '">0</span>' + (res.newBest ? '<em class="newbest">New best!' + ic('sparkle') + '</em>' : ''), 'er-score', i++);
    rows += endRow('Distance', '<span class="cu" data-to="' + res.distance + '">0</span> m', '', i++);
    rows += endRow('Coins collected', '<i class="er-ic">' + ic('coin') + '</i><span class="cu" data-to="' + res.coins + '">0</span>', '', i++);
    if (res.bonus) rows += endRow('Merry Gloomy bonus', '<i class="er-ic">' + ic('coin') + '</i>+<span class="cu" data-to="' + res.bonus + '">0</span>', 'er-bonus', i++);
    if (res.missionCoins) rows += endRow('To-Do list rewards', '<i class="er-ic">' + ic('coin') + '</i>+<span class="cu" data-to="' + res.missionCoins + '">0</span>', '', i++);
    rows += endRow('Best (' + (res.mode === 'endless' ? 'Endless' : 'Quest') + ')', fmt(res.best), 'er-best', i++);
    $('.end-rows', s).innerHTML = rows;
    var ex = '';
    if (RUN.missionsDone.length) ex += '<div class="end-missions"><b>To-Do ticked off</b>' + RUN.missionsDone.map(function (m) { return '<span class="mchip"><i>' + ic('check') + '</i>' + esc(m.text) + '<em>+' + m.reward + '</em></span>'; }).join('') + '</div>';
    if (res.unlocked.length) ex += '<div class="end-unlock"><b>Unlocked for Endless</b>' + res.unlocked.map(function (id) { return '<span class="uchip">' + ic(COPY.seasonIcon[id]) + esc(GD.SEASON_NAMES[id]) + '</span>'; }).join('') + '</div>';
    $('.end-extra', s).innerHTML = ex;
    show('end');
    $$('.cu', s).forEach(function (n, k) { later(function () { countUp(n, +n.dataset.to, 900 + k * 150); if (+n.dataset.to > 0) sfx('coin2'); }, 500 + k * 280); });
    if (res.newBest) later(function () { var nb = $('.newbest', s); if (nb) burstAt(nb, 18, { r: 4 }); sfx('perfect'); }, 1300);
    if (finale) { confetti(70); later(function () { confetti(40); }, 1800); }
    if (res.sistersNew) later(showSistersUnlock, reduced() ? 400 : 2600);
    vib(finale ? [20, 60, 20, 60, 40] : 30);
  }

  /* ================================================================== screen: WARDROBE / SHOP */
  var TAGLINE = {
    outfit: { classic: 'Black. Obviously.', bobble: 'Warm. With a skull on top.', santagloom: 'Ho. Ho. Hmm.', elfgoth: 'Pointy, jingly, unimpressed.', snowqueen: 'Cold shoulder, officially.', witchhat: 'Orange tights. Don\'t ask.', bloomcrown: 'Roses, but the dark kind.', sunbrella: 'For when the sun smiles at her.' },
    pet: { none: 'Flying solo. Very on-brand.', raven: 'Hops. Judges. Collects shiny things.', spider: 'Dangles. Catches bumps. Very polite.', bat: 'Hangs about. Sticky with coins.', bonedeer: 'A skeleton foal with a lantern.', cat: 'Sleek. Smug. Glowing eyes.' },
    trail: { none: 'Clean and quiet.', snow: 'A little flurry follows her.', stars: 'Purple stars. Very goth.', petals: 'Black petals, drifting.', embers: 'Candle sparks. Cosy-spooky.', bats: 'A swarm of tiny bats.' }
  };
  var W = { tab: 'outfit', sel: { outfit: 'classic', pet: 'none', trail: 'none' } };
  var TABS = [['outfit', 'Outfits', 'hanger'], ['pet', 'Pets', 'bat'], ['trail', 'Trails', 'sparkle']];
  function buildWardrobe() {
    regScreen('wardrobe', 'scr-panel scr-wardrobe',
      '<div class="panel dock">' + panelHead('Wardrobe') +
      '<div class="hero-slot"></div>' +
      '<div class="tabs" role="tablist">' + TABS.map(function (t) { return '<button class="tab" role="tab" data-act="wtab" data-tab="' + t[0] + '"><i>' + ic(t[2]) + '</i>' + t[1] + '</button>'; }).join('') + '</div>' +
      '<div class="p-body scroll"><p class="w-note" hidden></p><div class="cards"></div></div>' +
      '<footer class="w-detail"><div class="wd-tx"><b class="wd-name"></b><small class="wd-sub"></small></div><button class="btn btn-gold wd-btn" data-act="wact"></button></footer></div>',
      { enter: enterWardrobe, leave: function () { game('preview', Eco.equipped()); } });
  }
  function cardHtml(kind, id, i) {
    var it = Eco.item(kind, id);
    return '<button class="card" style="--i:' + i + '" data-act="wsel" data-id="' + id + '" role="option"><span class="card-art">' + art(kind, id) + '</span>' +
      '<b class="card-name">' + esc(it.name) + '</b><span class="card-st"></span></button>';
  }
  function enterWardrobe(o) {
    var e = Eco.equipped(); W.sel = { outfit: e.outfit, pet: e.pet, trail: e.trail };
    if (o && o.tab) W.tab = o.tab;
    $('.hero-slot', SCR.wardrobe.el).innerHTML = heroPickHtml(true);
    renderWardrobe(true);
    game('preview', W.sel);
  }
  function renderWardrobe(rebuild) {
    var r = SCR.wardrobe.el, kind = W.tab, cat = GD.catalog[KIND[kind]];
    $$('.tab', r).forEach(function (t) { var on = t.dataset.tab === kind; t.classList.toggle('on', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); });
    var cards = $('.cards', r);
    if (rebuild || cards.dataset.kind !== kind) {
      var html = '', i = 0; for (var id in cat) html += cardHtml(kind, id, i++);
      cards.innerHTML = html; cards.dataset.kind = kind; cards.parentNode.scrollTop = 0;
    }
    var eq = Eco.equipped();
    $$('.card', cards).forEach(function (c) {
      var id = c.dataset.id, it = cat[id], owned = Eco.owns(kind, id), on = eq[kind] === id, st = $('.card-st', c);
      c.classList.toggle('owned', owned); c.classList.toggle('worn', on); c.classList.toggle('sel', W.sel[kind] === id); c.setAttribute('aria-selected', W.sel[kind] === id ? 'true' : 'false');
      st.innerHTML = on ? '<span class="st-worn">' + ic('check') + 'Wearing</span>' : owned ? '<span class="st-own">Owned</span>' : '<span class="st-price"><i>' + ic('coin') + '</i>' + fmt(it.price) + '</span>';
    });
    var na = kind === 'outfit' && Eco.character() === 'delilah', note = $('.w-note', r);
    note.hidden = !na; cards.classList.toggle('na', na);
    if (na) note.textContent = 'Delilah wears her rainbow jacket — pick Florence or the Sisters to change outfits.';
    var id = W.sel[kind], it = cat[id], owned = Eco.owns(kind, id), on = eq[kind] === id, btn = $('.wd-btn', r);
    $('.wd-name', r).textContent = it.name;
    var sub = kind === 'pet' && it.blurb ? it.blurb : (TAGLINE[kind][id] || '');
    if (!owned && kind === 'outfit' && it.advent) sub += ' · or open Advent door ' + it.advent;
    if (!owned && GD.catalog.advent) { for (var n in GD.catalog.advent) { var a = GD.catalog.advent[n]; if (a[kind] === id && !(kind === 'outfit' && it.advent)) sub += ' · also in Advent door ' + n; } }
    $('.wd-sub', r).textContent = sub;
    btn.classList.remove('btn-gold', 'btn-plum', 'btn-ghost', 'is-buy');
    if (na) { btn.innerHTML = 'Florence only'; btn.classList.add('btn-ghost'); btn.disabled = true; }
    else if (on) { btn.innerHTML = ic('check') + 'Wearing'; btn.classList.add('btn-ghost'); btn.disabled = true; }
    else if (owned) { btn.innerHTML = 'Wear it'; btn.classList.add('btn-gold'); btn.disabled = false; }
    else { btn.innerHTML = '<i class="wd-coin">' + ic('coin') + '</i>Buy ' + fmt(it.price); btn.classList.add('btn-gold', 'is-buy'); btn.disabled = false; btn.classList.toggle('poor', Eco.coins() < it.price); }
    refreshBank();
  }
  UI._refreshWardrobe = function () { if (view === 'wardrobe') renderWardrobe(false); };
  function wardrobeAct() {
    if (W.tab === 'outfit' && Eco.character() === 'delilah') { sfx('deny'); return; }
    var kind = W.tab, id = W.sel[kind], it = Eco.item(kind, id), btn = $('.wd-btn', SCR.wardrobe.el);
    if (Eco.owns(kind, id)) {
      if (Eco.equip(kind, id)) { sfx('ui'); vib(10); renderWardrobe(false); burstAt($('.card.sel', SCR.wardrobe.el), 8, { r: 3.2 }); }
      return;
    }
    if (Eco.coins() < it.price) {
      sfx('deny'); vib([30, 40, 30]);
      var need = it.price - Eco.coins();
      UI.toast('Need ' + fmt(need) + ' more coins. Go and be gloomy.', { kind: 'warn', icon: 'coin' });
      [btn, $('.bank', SCR.wardrobe.el)].forEach(function (n) { if (n) { n.classList.remove('nope'); void n.offsetWidth; n.classList.add('nope'); } });
      return;
    }
    Eco.spend(it.price); Eco.grant(kind, id); Eco.equip(kind, id);
    sfx('buy'); vib([14, 30, 24]);
    emit('shop:buy', { kind: kind, id: id, price: it.price });
    renderWardrobe(false);
    burstAt($('.card.sel', SCR.wardrobe.el), 26, { r: 5.5 }); burstAt($('.wd-btn', SCR.wardrobe.el), 10, { r: 3 });
    var c = $('.card.sel', SCR.wardrobe.el); if (c) { c.classList.remove('bought'); void c.offsetWidth; c.classList.add('bought'); }
    UI.toast(['Bought ' + it.name + '. Gloomy and fabulous.', it.name + ' is yours. Try not to look pleased.', 'Purchased. Florence approves. Silently.'][Math.floor(Math.random() * 3)], { kind: 'good', icon: 'sparkle' });
    refreshBank(true);
  }

  /* ================================================================== screen: ADVENT CALENDAR */
  var advCols = 5;
  function buildAdvent() {
    regScreen('advent', 'scr-panel scr-advent',
      '<div class="panel panel-house">' + panelHead('Advent Calendar') +
      '<p class="p-sub adv-sub"></p><div class="p-body scroll"><div class="house"><div class="roof"><svg viewBox="0 0 400 74" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="roofg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a3a8c"/><stop offset="1" stop-color="#2a1648"/></linearGradient></defs><path d="M0 74 L200 6 L400 74z" fill="url(#roofg)" stroke="#FFC83D" stroke-width="2.500"/><path d="M0 74 L200 6 L400 74 L400 62 Q380 50 360 62 Q340 48 320 62 Q300 46 280 62 Q260 46 240 62 Q220 44 200 62 Q180 44 160 62 Q140 46 120 62 Q100 46 80 62 Q60 48 40 62 Q20 50 0 62z" fill="#F4EFE6"/><rect x="288" y="14" width="26" height="34" fill="#3A1F5C" stroke="#FFC83D" stroke-width="2"/><rect x="284" y="10" width="34" height="8" rx="3" fill="#F4EFE6"/></svg><i class="roof-star">' + ic('star') + '</i></div><div class="doors"></div><div class="step"></div></div></div></div>',
      { enter: enterAdvent });
  }
  function doorHtml(n, i) {
    var st = Advent.door(n), gold = n === 25, r = Advent.describe(n);
    var gift = r.kind === 'coins' ? ic('coin') : art(r.kind, r.id, 'door-art');
    return '<div class="dcell c' + ((n * 3) % 5) + (gold ? ' gold' : '') + '" style="--i:' + i + '"><button class="door ' + st + '" data-act="door" data-n="' + n + '" aria-label="Door ' + n + (st === 'locked' ? ', locked' : st === 'ready' ? ', ready to open' : ', opened') + '">' +
      '<span class="d-in"><span class="d-gift">' + gift + '</span></span>' +
      '<span class="d-leaf"><b class="d-num">' + n + '</b>' + (gold ? '<i class="d-crown">' + ic('star') + '</i>' : '') + '<i class="d-knob"></i><span class="d-lock">' + ic('lock') + '</span></span>' +
      '<span class="d-cap">' + (st === 'locked' ? (Advent.isDecember() ? Advent.dateLabel(n) : '1 Dec') : st === 'ready' ? 'Open!' : '') + '</span></button></div>';
  }
  function enterAdvent() { $('.doors', SCR.advent.el).dataset.rendered = '0'; advLayout(); renderAdvent(); }
  function advLayout() { advCols = window.innerWidth > window.innerHeight * 1.15 ? 13 : 5; }
  function renderAdvent() {
    var r = SCR.advent.el, sl = Advent.sleeps(), t = Advent.today(), html = '';
    var sub = !Advent.isDecember() ? '<b>Opens 1 December</b> &mdash; ' + sl + ' sleeps to Christmas!' :
      sl === 0 ? '<b>It\'s Christmas Day.</b> Last door. Try to look surprised.' : '<b>' + sl + ' sleep' + (sl > 1 ? 's' : '') + ' to Christmas.</b> ' + (Advent.readyCount() ? 'Doors are waiting!' : 'All today\'s doors are open. Sigh. Back tomorrow.');
    $('.adv-sub', r).innerHTML = sub + (t.fake ? ' <em class="fake">(pretending it\'s ' + t.d + ' Dec)</em>' : '');
    var cells = ADVENT_ORDER.slice();
    if (advCols === 13) { var gi = cells.indexOf(25), tmp = cells[6]; cells[6] = 25; cells[gi] = tmp; cells.push(0); }
    cells.forEach(function (n, i) { html += n ? doorHtml(n, i) : '<div class="dcell pad" style="--i:' + i + '"><span class="wreath"></span></div>'; });
    var d = $('.doors', r); d.classList.toggle('again', d.dataset.rendered === '1'); d.dataset.rendered = '1'; d.style.setProperty('--cols', advCols); d.dataset.cols = advCols; d.innerHTML = html;
  }
  UI._refreshAdvent = function () { if (view === 'advent') renderAdvent(); };
  function openDoor(n, btn) {
    var res = Advent.open(n);
    if (!res.ok) { sfx('deny'); if (btn) { btn.classList.remove('nope'); void btn.offsetWidth; btn.classList.add('nope'); } if (Advent.door(n) === 'locked') UI.toast(Advent.isDecember() ? 'Door ' + n + ' opens on ' + n + ' December. Patience is gloomy.' : 'Opens 1 December. Not before. We checked.', { kind: 'warn', icon: 'lock' }); return; }
    sfx('door'); vib([12, 30, 20]);
    btn.classList.remove('ready'); btn.classList.add('opened', 'swing');
    burstAt(btn, 22, { r: 4.4 });
    refreshBank(true);
    later(function () { showReveal(res); renderAdvent(); }, reduced() ? 50 : 950);
  }
  function showReveal(res) {
    var r = res.reward, n = res.n, isItem = r.kind !== 'coins', worn = false;
    var name = r.name, extra = '';
    if (res.duplicate) extra = '<p class="rv-note">You already had this, so here are <b>' + fmt(res.refund) + ' coins</b> instead. Very fair.</p>';
    else if (isItem) extra = '<p class="rv-note">It\'s yours! Go on, put it on.</p>';
    else extra = '<p class="rv-note">Straight into the bank. Don\'t spend it all on cheerful things.</p>';
    var big = r.kind === 'coins' ? '<i class="rv-coin">' + ic('coin') + '</i>' : art(r.kind, r.id, 'rv-art');
    var m = openModal('<div class="rv-rays" aria-hidden="true"></div><p class="rv-kicker">Door ' + n + (n === 25 ? ' &middot; Christmas Day' : '') + '</p><div class="rv-gift">' + big + '</div>' +
      '<h3 class="rv-name">' + (r.kind === 'coins' ? '+' + fmt(r.amount) + ' coins' : esc(name)) + '</h3>' + extra +
      '<div class="rv-btns">' + (isItem && !res.duplicate ? '<button class="btn btn-gold" data-act="wearNow" data-kind="' + r.kind + '" data-id="' + r.id + '" data-autofocus>Wear it now</button>' : '') +
      '<button class="btn ' + (isItem && !res.duplicate ? 'btn-plum' : 'btn-gold') + '" data-act="modalClose" ' + (isItem && !res.duplicate ? '' : 'data-autofocus') + '>Lovely</button></div>', { cls: 'reveal', onClose: function () { UI._refreshAdvent(); } });
    sfx('power');
    later(function () { var g = $('.rv-gift', m); if (g) burstAt(g, 34, { r: 6 }); }, 120);
    if (n === 25) confetti(60);
  }

  /* ================================================================== screen: MISSIONS (To-Do List) */
  var TODO_JOKES = ['1. Be gloomy.  2. See 1.', '1. Run.  2. Don\'t smile.  3. Repeat.', '1. Sigh.  2. Sigh again.  3. Coins.', 'Today: avoid cheer. Tomorrow: ditto.'];
  function buildMissions() {
    regScreen('missions', 'scr-panel scr-missions',
      '<div class="panel">' + panelHead('To-Do List') +
      '<div class="p-body scroll"><div class="paper"><i class="tape tape-l"></i><i class="tape tape-r"></i><h3 class="paper-h"></h3><p class="paper-j"></p><ol class="todo"></ol><p class="paper-foot"></p></div></div></div>',
      { enter: function () { T.missionsOpen = true; renderMissions(); }, leave: function () { T.missionsOpen = false; } });
  }
  function renderMissions(justDone) {
    var r = SCR.missions.el, list = Missions.list(), html = '';
    $('.paper-h', r).textContent = Eco.name() + "'s To-Do";
    $('.paper-j', r).textContent = TODO_JOKES[Missions.st.done % TODO_JOKES.length];
    list.forEach(function (m, i) {
      var pct = Math.round(m.p / m.target * 100);
      html += '<li class="todo-i" style="--i:' + i + '"><span class="box"></span><div class="todo-tx"><b>' + esc(m.text) + '</b>' +
        '<span class="pbar"><i style="width:' + pct + '%"></i></span><small>' + fmt(m.p) + ' / ' + fmt(m.target) + (m.scope === 'run' ? ' &middot; in one run' : '') + '</small></div>' +
        '<span class="reward"><i>' + ic('coin') + '</i>' + m.reward + '</span></li>';
    });
    $('.todo', r).innerHTML = html;
    $('.paper-foot', r).textContent = Missions.st.done ? Missions.st.done + ' thing' + (Missions.st.done === 1 ? '' : 's') + ' ticked off so far. Alarming.' : 'Nothing ticked yet. Nobody\'s judging. (Florence is.)';
  }
  UI._refreshMissions = function () { if (view === 'missions') renderMissions(); };

  /* ================================================================== run lifecycle (bus -> UI) */
  var pendingTitle = 0, pausedAt = 0, audioUnlocked = false, hudStart = 0;
  function beginHud() {
    clearTimeout(pendingTitle); hudOn = true; hudStart = now(); hudReset(); root.dataset.hud = '1';
    show('hud'); snd('duck', false); menuMusic = false;
  }
  function startRun(mode, season) {
    unlockAudio(); lastRun = { mode: mode, season: season };
    if (typeof (GD.game && GD.game.start) !== 'function') { UI.toast('The game is still waking up. Try again in a second.', { kind: 'warn' }); return; }
    beginHud();
    game('start', { mode: mode, season: season });
  }
  function onRunStart(d) {
    d = d || {};
    RUN.coins = 0; RUN.reached = [d.season || 'winter']; RUN.stumbles = 0; RUN.lastStumbleDist = 0; RUN.missionsDone = []; RUN.active = true; RUN.mode = d.mode || 'quest';
    lastRun = { mode: RUN.mode, season: d.season || lastRun.season };
    if (d.season && Eco.unlocked().indexOf(d.season) < 0) Eco.unlock(d.season);
    beginHud();
  }
  function onRunEnd(d) {
    d = d || {};
    var reason = d.reason || 'quit', mode = d.mode || lastRun.mode || 'quest', finale = reason === 'finale';
    var wasActive = RUN.active; RUN.active = false;
    if (!wasActive && !hudOn && view === 'end') return;
    hudOn = false; root.dataset.hud = '0';
    var coins = Math.max(0, Math.floor(d.coins || 0)), score = Math.max(0, Math.floor(d.score || 0)), dist = Math.max(0, Math.floor(d.distance || 0));
    if (coins) Eco.addCoins(coins, 'run');
    var bonus = finale ? 250 : 0; if (bonus) Eco.addCoins(bonus, 'finale');
    var best = Eco.best(), prev = best[mode] || 0, newBest = score > prev && score > 0;
    if (newBest) { best[mode] = score; S.set('best', best); }
    var before = Eco.unlocked().slice();
    (RUN.reached || []).concat(d.season ? [d.season] : []).forEach(function (id) { Eco.unlock(id); });
    if (finale) GD.CONST.SEASONS.forEach(function (id) { Eco.unlock(id); });
    var unlocked = Eco.unlocked().filter(function (id) { return before.indexOf(id) < 0; });
    Missions.onEvent('run:end', d); Missions.save();
    var mcoins = 0; RUN.missionsDone.forEach(function (m) { mcoins += m.reward; });
    var sistersNew = finale && Eco.unlockSisters();
    var res = { sistersNew: sistersNew, score: score, distance: dist, coins: coins, bonus: bonus, newBest: newBest, best: Math.max(prev, score), mode: mode, unlocked: unlocked, missionCoins: mcoins };
    hudEl.effect.classList.remove('on'); T.banners.innerHTML = ''; T.hints.innerHTML = '';
    if (reason === 'caught' || finale) {
      showEnd(d, res); if (!finale) music('over');
    } else {
      pendingTitle = later(function () { if (!hudOn && (view === 'hud' || view === 'pause')) show('title'); }, 160);
    }
    refreshBank();
  }

  /* ================================================================== actions (event delegation) */
  function unlockAudio() {
    userActed = true; if (audioUnlocked) return; audioUnlocked = true;
    snd('unlock'); if (isMenuView(view)) music('menu');
  }
  function setToggle(key) { var s = Eco.settings(); Eco.setSetting(key, !s[key]); syncToggles(); var r = SCR.settings.el; $$('.switch', r).forEach(function (b) { b.setAttribute('aria-checked', Eco.settings()[b.dataset.key] ? 'true' : 'false'); }); }
  var acts = {
    back: function () { back(); },
    play: function () { startRun('quest', 'winter'); },
    endless: function () { show(Eco.unlocked().length > 1 ? 'endless' : 'endless'); },
    pickSeason: function (b) {
      var id = b.dataset.id; if (Eco.unlocked().indexOf(id) < 0) { sfx('deny'); b.classList.remove('nope'); void b.offsetWidth; b.classList.add('nope'); UI.toast(SEASON_ART[id].hint + '.', { kind: 'warn', icon: 'lock' }); return; }
      pickSeason = id; $$('.season-card', SCR.endless.el).forEach(function (c) { c.classList.toggle('sel', c.dataset.id === id); });
    },
    startEndless: function () { startRun('endless', pickSeason); },
    hero: function (b) { pickHero(b.dataset.id, b); },
    pickSisters: function (b) { closeModal(); Eco.setCharacter('sisters'); game('preview', Eco.equipped()); refreshHeroes(); sfx('buy'); UI.toast('The Sisters are running together!', { kind: 'good', icon: 'sparkle' }); },
    wardrobe: function () { show('wardrobe'); },
    advent: function () { show('advent'); },
    missions: function () { show('missions'); },
    settings: function () { show('settings'); },
    howto: function () { show('howto'); },
    fullscreen: function () { toggleFull(); },
    pause: function () { game('pause'); if (hudOn) { pausedAt = now(); show('pause'); snd('duck', true); } },
    resume: function () { game('resume'); show('hud'); snd('duck', false); },
    restart: function () { game('restart'); show('hud'); snd('duck', false); },
    quitAsk: function () { $('.pause-confirm', SCR.pause.el).hidden = false; $('.pause-row', SCR.pause.el).hidden = true; var f = $('.pause-confirm .btn', SCR.pause.el); if (f) f.focus(); },
    quit: function () { hudOn = false; root.dataset.hud = '0'; game('quit'); game('lobby', true); snd('duck', false); show('title'); music('menu'); },
    menu: function () { game('lobby', true); show('title'); music('menu'); },
    again: function () { startRun(lastRun.mode, lastRun.season); },
    boo: function (b) {
      var st = GD.state || {};
      if (!st.booReady) { sfx('deny'); b.classList.remove('nope'); void b.offsetWidth; b.classList.add('nope'); return; }
      game('boo'); vib(25);
    },
    tMusic: function () { setToggle('music'); },
    tSfx: function () { setToggle('sfx'); },
    set: function (b) { setToggle(b.dataset.key); },
    quality: function (b) { Eco.setSetting('quality', b.dataset.q); $$('.seg-b', SCR.settings.el).forEach(function (n) { n.setAttribute('aria-checked', n.dataset.q === b.dataset.q ? 'true' : 'false'); }); },
    resetAsk: function (b) { var c = $('.reset-confirm', SCR.settings.el); c.hidden = false; b.hidden = true; var f = $('[data-act="resetNo"]', c); if (f) f.focus(); },
    resetNo: function () { enterSettings(); },
    resetYes: function () {
      GD.save.clear(); normalise(); Missions.load(); Advent.state();
      var s = Eco.settings(); emit('settings:changed', s); var e = Eco.equipped(); emit('equipped:changed', { outfit: e.outfit, pet: e.pet, trail: e.trail });
      game('preview', e); refreshBank(); enterSettings(); syncToggles();
      UI.toast('Everything is gone. Fresh, gloomy start.', { kind: 'good', icon: 'check' }); sfx('uiback');
    },
    wtab: function (b) { W.tab = b.dataset.tab; renderWardrobe(false); game('preview', W.sel); sfx('ui'); },
    wsel: function (b) { W.sel[W.tab] = b.dataset.id; renderWardrobe(false); game('preview', W.sel); },
    wact: function () { wardrobeAct(); },
    door: function (b) { openDoor(+b.dataset.n, b); },
    wearNow: function (b) {
      var kind = b.dataset.kind, id = b.dataset.id; Eco.equip(kind, id); closeModal(); game('preview', Eco.equipped());
      UI.toast('Wearing it. Looking mildly less miserable.', { kind: 'good', icon: 'sparkle' }); sfx('buy');
    },
    modalClose: function () { closeModal(); },
    nameOk: function () { var v = cleanName($('#name-in').value) || 'Florence'; S.set('name', v); S.set('nameAsked', true); show('title'); },
    nameSkip: function () { S.set('name', 'Florence'); S.set('nameAsked', true); show('title'); }
  };
  UI.acts = acts;
  function runAct(b) {
    var f = acts[b.dataset.act]; if (!f) return;
    try { f(b); } catch (e) { console.error('[GD.ui] action ' + b.dataset.act + ' failed:', e); }
  }
  function wireDom() {
    root.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-act]') : null; if (!b || b.disabled) return;
      if (b.hasAttribute('data-fast') && e.detail !== 0) return;
      runAct(b);
    });
    root.addEventListener('pointerdown', function (e) {
      kbd = false;
      var b = e.target.closest ? e.target.closest('.btn,.card,.door,.season-card,.switch,.seg-b,.tab') : null; if (!b || b.disabled) return;
      unlockAudio();
      if (b.hasAttribute('data-fast')) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault(); runAct(b); return;
      }
      if (!b.hasAttribute('data-nosfx') && b.dataset.act !== 'door' && b.dataset.act !== 'wact') sfx('ui');
    });
    T.modal.addEventListener('pointerdown', function (e) { if (e.target === T.modal) { sfx('uiback'); closeModal(); } });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Tab' || e.key === 'Enter' || e.key.indexOf('Arrow') === 0) kbd = true;
      if (!audioUnlocked && !e.metaKey) unlockAudio();
      var tag = e.target && e.target.tagName; if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      var k = e.key;
      if (modalOpen) { if (k === 'Escape') { e.preventDefault(); closeModal(); } return; }
      if (view === 'pause') { if ((k === 'Escape' || k === 'p' || k === 'P') && !e.repeat && now() - pausedAt > 280) { e.preventDefault(); acts.resume(); } return; }
      if (hudOn && view === 'hud' && (k === 'b' || k === 'B' || k === 'Shift')) return;              // J3 owns run keys
      if (isMenuView(view) && view !== 'title' && view !== 'name' && k === 'Escape') { e.preventDefault(); back(); }
    }, false);
    doc.addEventListener('pointerdown', unlockAudio, { capture: true, once: true });
    var rz; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { Snow.resize(); if (view === 'advent') { advLayout(); renderAdvent(); } }, 120); });
    doc.addEventListener('fullscreenchange', syncToggles); doc.addEventListener('webkitfullscreenchange', syncToggles);
    doc.addEventListener('visibilitychange', function () { if (doc.hidden) Snow.stop(); else if (isMenuView(view)) Snow.start(); });
  }
  function wireBus() {
    var B = GD.bus; if (!B) return;
    B.on('run:start', onRunStart); B.on('run:end', onRunEnd);
    B.on('run:season', function (d) {
      if (!d) return; if (RUN.reached.indexOf(d.id) < 0) RUN.reached.push(d.id); if (Eco.unlock(d.id)) later(function () { UI.toast('Unlocked: ' + (GD.SEASON_NAMES[d.id] || d.id) + ' for Endless Gloom', { kind: 'good', icon: COPY.seasonIcon[d.id] || 'star', ms: 3200 }); }, 1600);
      if (hudOn) banner('season', COPY.seasonIcon[d.id] || 'star', (d.id ? d.id.charAt(0).toUpperCase() + d.id.slice(1) : 'Season') + ': ' + (d.name || GD.SEASON_NAMES[d.id] || ''), COPY.seasonTag[d.id]);
    });
    B.on('run:event', function (d) { if (d && hudOn) banner('event', d.id === 'storm' ? 'sparkle' : 'star', d.name || d.id, COPY.eventSub[d.id] || ''); });
    B.on('run:stumble', function () { RUN.lastStumbleDist = (GD.state && GD.state.distance) || 0; vib(15); });
    B.on('run:present', function (d) { if (hudOn && d && d.effect && d.effect.name) { /* the effect banner is driven by state.power.effect */ } });
    B.on('run:power', function (d) { if (hudOn && d && d.id === 'shield') sfx('shield'); });
    B.on('toast', function (d) { if (d && d.text) UI.toast(d.text, { ms: d.ms }); });
    B.on('hint', function (d) { if (d && d.id && hudOn) showHint(d.id); });
    B.on('game:pause', function () { if (hudOn && view !== 'pause') { pausedAt = now(); show('pause'); snd('duck', true); } });
    B.on('game:resume', function () { if (view === 'pause') { show('hud'); snd('duck', false); } });
    B.on('dance:start', function () { root.dataset.scene = 'dance'; });
    MISSION_EVENTS.forEach(function (n) { if (n !== 'run:end') B.on(n, function (d) { if (n === 'run:start') return; Missions.onEvent(n, d); }); });
    B.on('run:start', function (d) { Missions.onEvent('run:start', d); });
    B.on('coins:changed', function () { refreshBank(); });
    B.on('character:changed', function () { refreshAvatar(); });
  }

  /* ================================================================== frame loop + boot */
  var lobbyTries = 0, lobbyT = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    var st = GD.state;
    if (hudOn) hudFrame();
    if (!st) return;
    var sc = st.scene;
    if (!hudOn && (sc === 'run' || sc === 'dance' || sc === 'finale') && view !== 'end') beginHud();          // started without a run:start we saw (autostart, debug)
    else if (hudOn && sc === 'lobby' && now() - hudStart > 1500 && view === 'hud') { hudOn = false; root.dataset.hud = '0'; show('title'); }
    else if (sc === 'boot' && isMenuView(view) && lobbyTries < 24 && t - lobbyT > 500) { lobbyT = t; lobbyTries++; game('lobby', true); game('preview', Eco.equipped()); }
  }
  UI.init = function () {
    if (inited) return; inited = true;
    root = doc.getElementById('ui');
    if (!root) { console.error('[GD.ui] #ui not found'); return; }
    try { normalise(); } catch (e) { console.error('[GD.ui] save repair failed', e); }
    Missions.load(); Advent.state();
    root.innerHTML = ''; root.classList.add('ui-root'); root.dataset.view = 'none'; root.dataset.hud = '0'; root.dataset.touch = isTouch() ? '1' : '0';
    root.insertAdjacentHTML('beforeend', DEFS + ART_DEFS);
    var snow = el('canvas', 'snow'); snow.setAttribute('aria-hidden', 'true'); root.appendChild(snow);
    T.screens = el('div', 'screens'); root.appendChild(T.screens);
    buildHud(); hudReset();
    T.banners = el('div', 'banners'); T.hints = el('div', 'hints'); T.toasts = el('div', 'toasts'); T.toasts.setAttribute('aria-live', 'polite');
    T.modal = el('div', 'screen modal'); T.modal.inert = true; T.fx = el('div', 'fx');
    root.appendChild(T.banners); root.appendChild(T.hints); root.appendChild(T.toasts); root.appendChild(T.modal); root.appendChild(T.fx);
    Snow.init(snow);
    buildTitle(); buildPicker(); buildPause(); buildSettings(); buildHowto(); buildName(); buildEnd(); buildWardrobe(); buildAdvent(); buildMissions();
    wireDom(); wireBus();
    refreshBank();
    requestAnimationFrame(frame);
    if (U.qs && U.qs('unlock') === 'sisters') Eco.unlockSisters();
    var first = !S.get('nameAsked') && !GD.save.has('name');
    show(first ? 'name' : 'title');
    game('lobby', true); game('preview', Eco.equipped());
  };
  UI._t = { ICONS: ICONS, sheet: function () {
    var h = '', k, kind, id;
    for (k in ICONS) h += '<div style="text-align:center;color:#FFC83D"><div style="width:64px;height:64px;margin:auto">' + ic(k) + '</div>' + k + '</div>';
    for (kind in ART) for (id in ART[kind]) h += '<div style="text-align:center"><div style="width:72px;height:72px;margin:auto;border-radius:50%;background:#2d1b52">' + art(kind, id) + '</div>' + kind + ':' + id + '</div>';
    for (k = 0; k < 5; k++) h += '<div style="text-align:center"><div style="width:72px;height:72px;margin:auto">' + head(k) + '</div>head' + k + '</div>';
    ['delilah', 'sisters'].forEach(function (hid) { for (k = 0; k < 5; k++) h += '<div style="text-align:center"><div style="width:110px;height:110px;margin:auto">' + heroFace(hid, k) + '</div>' + hid + k + '</div>'; });
    return h;
  }, show: show, openModal: openModal, burst: burst, confetti: confetti, showEnd: showEnd, banner: banner, hudFrame: hudFrame, state: function () { return { view: view, hudOn: hudOn, modal: !!modalOpen }; }, normalise: normalise, MISSIONS: MISSIONS, COPY: COPY, advLayout: advLayout, renderAdvent: renderAdvent };
})();
