// Tests the time-left ring on the map's active-boost bubbles (incense /
// berry): its fill steps and how often it wakes to redraw.
//
//   - _boostRingLeft: full at the start, half-percent steps rounded up,
//     clamped to 0–100%, 0% for a missing window.
//   - _boostRingWakeMs: one step (1/200 of the window) kept to 1–30 s, or
//     just past the end of the window, whichever is sooner.
//   - A whole 30-min incense / 1-min Hawkeye Berry wakes a few hundred /
//     about 60 times at most: steps, never a per-frame loop.
//   - The ring is drawn with no CSS animation (only --cc-left changes).
//
// Same extraction trick as tests/egg-ready-bubble.test.js.
//
// Run: node tests/boost-ring.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let failed = 0, passed = 0;
function ok(cond, msg) { if (cond) { passed++; } else { failed++; console.error('FAIL: ' + msg); } }

const src = fs.readFileSync(path.join(__dirname, '..', 'static', 'creatures.js'), 'utf8');
function extract(marker) {
  const start = src.indexOf(marker);
  if (start < 0) throw new Error('marker not found: ' + marker);
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 1; continue; }
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      for (i++; i < src.length && src[i] !== q; i++) { if (src[i] === '\\') i++; }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(start, i + 1);
}
const ctx = {};
vm.createContext(ctx);
vm.runInContext(extract('function _boostRingLeft(') + '\n' + extract('function _boostRingWakeMs('), ctx);
const { _boostRingLeft: left, _boostRingWakeMs: wake } = ctx;

const MIN = 60000;
// --- fill ------------------------------------------------------------------
ok(left(30 * MIN, 30 * MIN) === '100%', 'full at the start');
ok(left(15 * MIN, 30 * MIN) === '50%', 'half way');
ok(left(1, 30 * MIN) === '0.5%', 'a sliver still shows until the very end');
ok(left(0, 30 * MIN) === '0%', 'empty at the end');
ok(left(40 * MIN, 30 * MIN) === '100%', 'clamped above (start in the future)');
ok(left(-5, 30 * MIN) === '0%', 'clamped below');
ok(left(5, 0) === '0%', 'no window → empty');
ok(left(0.3 * 30 * MIN + 1, 30 * MIN) === '30.5%', 'rounds up to the next half percent');

// --- wake times --------------------------------------------------------------
ok(wake(20 * MIN, 30 * MIN) === 9000, '30-min incense: a step every 9 s');
ok(wake(10 * MIN, 15 * MIN) === 4500, '15-min berry: every 4.5 s');
ok(wake(50000, MIN) === 1000, '1-min berry: no faster than once a second');
ok(wake(10 * 60 * MIN, 24 * 60 * MIN) === 30000, 'long windows: no slower than every 30 s');
ok(wake(2000, 30 * MIN) === 2250, 'wakes just after the end when that comes first');

// Whole windows, simulated: how many wakes until expiry.
function wakesOver(totalMs) {
  let t = 0, n = 0;
  while (t < totalMs + 250) { t += wake(Math.max(0, totalMs - t), totalMs); n++; if (n > 100000) break; }
  return n;
}
const inc = wakesOver(30 * MIN), hawk = wakesOver(MIN);
ok(inc >= 190 && inc <= 210, `30-min incense: ~200 wakes over the whole window (${inc})`);
ok(hawk >= 55 && hawk <= 62, `1-min Hawkeye Berry: ~60 wakes (${hawk})`);

// --- drawing -----------------------------------------------------------------
const ctrl = extract('class _BoostBubbleControl');
ok(/cc-boost-ring/.test(ctrl) && /border-radius:inherit/.test(ctrl) && /conic-gradient/.test(ctrl),
  'the control draws a ring that follows its border radius');
ok(!/(animation|transition)\s*:/.test(ctrl), 'the ring has no CSS animation / transition');
const setter = extract('function _setBoostBubble(');
ok(/ctrl\._ringLeft !== ringLeft/.test(setter), 'the ring style is only touched when its step changes');

// --- order: the bubbles stay on top of the cluster ------------------------------
// MapLibre inserts every bottom-right control as the cluster's first child;
// at startup focus / zoom / locate come after install, where a boost that's
// already burning makes its bubble (the reported bug: it ended up just
// above the radar). _boostBubblesToTop must put them back: incense, berry.
{
  function makeCluster(names) {
    const cluster = { kids: [] };
    const node = (name) => ({ name, get parentNode() { return cluster.kids.includes(this) ? cluster : null; },
      get nextSibling() { const i = cluster.kids.indexOf(this); return cluster.kids[i + 1] || null; } });
    Object.defineProperty(cluster, 'firstChild', { get() { return cluster.kids[0] || null; } });
    let moves = 0;
    cluster.insertBefore = (n, ref) => {
      moves++;
      const i = cluster.kids.indexOf(n);
      if (i >= 0) cluster.kids.splice(i, 1);
      const j = ref ? cluster.kids.indexOf(ref) : -1;
      if (j >= 0) cluster.kids.splice(j, 0, n); else cluster.kids.push(n);
    };
    cluster.add = (name) => { const n = node(name); cluster.insertBefore(n, cluster.firstChild); return n; };   // MapLibre's bottom-* rule
    cluster.order = () => cluster.kids.map((k) => k.name).join(' ');
    cluster.moves = () => moves;
    for (const n of names.slice().reverse()) cluster.add(n);
    moves = 0;
    return cluster;
  }
  const cluster = makeCluster(['radar', 'creatures', 'settings']);
  const oc = { _boostBubbles: { incense: null, bonus: null },
    _installedMap: { getContainer: () => ({ querySelector: () => cluster }) } };
  vm.createContext(oc);
  vm.runInContext(extract('function _boostBubblesToTop('), oc);
  const toTop = () => vm.runInContext('_boostBubblesToTop()', oc);
  // Startup with both burning: the bubbles are made, then three controls land on top.
  oc._boostBubbles.incense = { _container: cluster.add('incense') };
  oc._boostBubbles.bonus = { _container: cluster.add('berry') };
  toTop();
  ok(cluster.order() === 'incense berry radar creatures settings', 'made: incense, berry on top (' + cluster.order() + ')');
  for (const n of ['focus', 'zoom', 'locate']) { cluster.add(n); toTop(); }
  ok(cluster.order() === 'incense berry locate zoom focus radar creatures settings',
    'controls added later go under them (' + cluster.order() + ')');
  const m = cluster.moves();
  toTop(); toTop();
  ok(cluster.moves() === m, 'already in place: nothing moves (the watcher settles)');
  // Only the incense burning (no berry bubble yet), then a berry later.
  const c2 = makeCluster(['locate', 'zoom', 'focus', 'radar']);
  oc._installedMap.getContainer = () => ({ querySelector: () => c2 });
  oc._boostBubbles.incense = { _container: c2.add('incense') };
  oc._boostBubbles.bonus = null;
  c2.add('daycare'); toTop();
  ok(c2.order() === 'incense daycare locate zoom focus radar', 'incense alone stays first (' + c2.order() + ')');
  oc._boostBubbles.bonus = { _container: c2.add('berry') }; toTop();
  ok(c2.order() === 'incense berry daycare locate zoom focus radar', 'a later berry goes right under it (' + c2.order() + ')');
}

console.log(`boost-ring: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
