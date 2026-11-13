// findCreature goes through _capStore's id index (static/creatures.js).
// It used to normalize the WHOLE collection and then .find one record —
// ~20 ms a call on Grak's iPhone at 60k captures, ~2,500 calls a session
// (daycare renders, the detail page's Daycare chip, pager neighbours).
// The live store, findCreature, getInventoryCreatures and _inventoryRecord
// are extracted verbatim and run in a vm sandbox:
//   (1) same result as the old scan (deep-equal) for every id, after each
//       kind of store mutation: load, add, update, replaceById, removeById,
//       replaceAll, and an in-place edit of a live record
//   (2) returns a fresh copy (callers mutate it freely)
//   (3) cheap at 66k captures
//   (4) readSeenFusions no longer counts the seen map per read; the dump's
//       size= is computed when it's read, and stays live
//
// Run: node tests/find-creature-index.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

let failed = 0, passed = 0;
function ok(cond, msg) { if (cond) { passed++; } else { failed++; console.error('FAIL: ' + msg); } }
function same(a, b, msg) {
  try { assert.deepStrictEqual(a, b); passed++; }
  catch { failed++; console.error('FAIL: ' + msg + '\n  got  ' + JSON.stringify(a) + '\n  want ' + JSON.stringify(b)); }
}

const src = fs.readFileSync(path.join(__dirname, '..', 'static', 'creatures.js'), 'utf8');
function sliceFn(marker) {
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
    else if (c === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced: ' + marker);
}
function between(a, b) {
  const s = src.indexOf(a), e = src.indexOf(b, s);
  if (s < 0 || e < 0) throw new Error('segment not found: ' + a);
  return src.slice(s, e);
}
const segCap = between('  const _capStore = (() => {', "  if (typeof window !== 'undefined') window._capStore");
const segSeen = between('  const _seenStore = (() => {', "  if (typeof window !== 'undefined') window._seenStore");
// The size= getter sits right after the window._seenStore line.
const segSeenSize = between("  Object.defineProperty(_invPerf.fn.readSeenFusions, 'lastSize'", '  _hydrateCStore();');

const ctx = { console, Map, Set, performance };
vm.createContext(ctx);
vm.runInContext(`
  const CAPTURED_KEY = 'cc.capturedCreatures';
  const SEEN_FUSIONS_KEY = 'cc.seenFusions';
  const CSTORE_CAPTURED = 'captured', CSTORE_SEEN = 'seen';
  const _invPerf = { fn: {
    readCaptured: { calls: 0, totalMs: 0, lastMs: 0, maxMs: 0, lastSize: 0 },
    getInventory: { calls: 0, totalMs: 0, lastMs: 0, maxMs: 0, lastSize: 0 },
    capStoreLoad: { calls: 0, totalMs: 0, lastMs: 0, maxMs: 0, lastSize: 0 },
    variantIndex: { calls: 0, totalMs: 0, lastMs: 0, maxMs: 0 },
    seenStoreLoad: { calls: 0, totalMs: 0, lastMs: 0, maxMs: 0, lastSize: 0 },
    readSeenFusions: { calls: 0, totalMs: 0, lastMs: 0, maxMs: 0, lastSize: 0 },
  } };
  ${sliceFn('function _perfMark(')}
  function _safeLsGet() { return null; }
  function _persistCapPut() {}
  function _persistCapDel() {}
  function _persistBulk() {}
  function _persistSeenKey() {}
  ${sliceFn('function isSoloCreature(')}
  function creatureKeyOf(c) { return 'solo:' + c.solo; }
  function creatureName(c) { return isSoloCreature(c) ? 'Solo ' + c.solo : c.speciesB + ' x ' + c.speciesA; }
  ${segCap}
  ${segSeen}
  ${segSeenSize}
  ${sliceFn('function readCapturedCreatures(')}
  ${sliceFn('function getInventoryCreatures(')}
  ${sliceFn('function _inventoryRecord(')}
  ${sliceFn('function findCreature(')}
  ${sliceFn('function readSeenFusions(')}
  // The pre-fix implementation, as the reference.
  function oldFindCreature(id) {
    return getInventoryCreatures().find((c) => c.id === id) || null;
  }
  this.api = { _capStore, _seenStore, _invPerf, findCreature, oldFindCreature, readSeenFusions };
`, ctx);
const { _capStore, _seenStore, _invPerf, findCreature, oldFindCreature, readSeenFusions } = ctx.api;

// A collection exercising every field _inventoryRecord normalizes.
function rec(i) {
  const r = {
    id: 'c' + i, speciesA: i % 400, speciesB: (i * 7) % 400, level: 1 + (i % 50),
    sizeM: (i % 13) / 4, caughtAt: { timestamp: 1e12 + i, lat: 45, lng: -73 },
  };
  if (i % 3 === 0) r.variant = i % 5;            // else legacy (no variant) → 'auto'
  if (i % 11 === 0) r.shinyVariant = i % 12;
  if (i % 7 === 0) r.tags = ['fav', 't' + (i % 4)];
  if (i % 17 === 0) r.fromEgg = true;
  if (i % 19 === 0) { r.fromIncense = true; r.incenseType = 'fire'; }
  if (i % 23 === 0) { r.fromCommunity = true; r.communitySpecies = 278; }
  if (i % 29 === 0) r.gift = { from: 'Bees', id: 'g' + i, receivedAt: 5 };
  if (i % 31 === 0) r.spawnId = 'E:cell:' + i;
  if (i % 37 === 0) r.pack = 'creature-if2';
  if (i % 41 === 0) { r.solo = 'missingno'; r.speciesA = null; r.speciesB = null; }
  return r;
}
const plain = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
function checkAll(label) {
  const ids = _capStore.list().map((c) => c.id).concat(['nope', '', undefined, null]);
  let mismatches = 0;
  for (const id of ids) {
    try { assert.deepStrictEqual(plain(findCreature(id)), plain(oldFindCreature(id))); }
    catch { if (mismatches++ < 3) console.error('  mismatch for id ' + id); }
  }
  ok(mismatches === 0, `1: findCreature == old scan for all ${ids.length} ids (${label})`);
}

// ── 1. equivalence across every mutation path ─────────────────────
_capStore.loadFromArray(Array.from({ length: 500 }, (_, i) => rec(i)));
checkAll('after load');

_capStore.add(rec(1000));
_capStore.add(Object.assign(rec(1001), { variant: null }));
checkAll('after add');
same(findCreature('c1001').variant, 'auto', '1: add normalizes a null variant');

_capStore.update('c5', (x) => { x.speciesA = 25; x.speciesB = 26; x.tags = ['new']; });
checkAll('after update');
same([findCreature('c5').speciesA, findCreature('c5').name], [25, '26 x 25'], '1: update visible');

_capStore.replaceById('c6', Object.assign(rec(6), { level: 99, shinyVariant: 3 }));
checkAll('after replaceById');
same(findCreature('c6').level, 99, '1: replaceById visible');

_capStore.removeById('c7');
checkAll('after removeById');
same(findCreature('c7'), null, '1: removed id is gone');

_capStore.list().find((c) => c.id === 'c8').tags = ['edited-in-place'];
checkAll('after in-place edit of a live record');
same(findCreature('c8').tags, ['edited-in-place'], '1: in-place edit visible');

_capStore.replaceAll(Array.from({ length: 300 }, (_, i) => rec(i + 2000)));
checkAll('after replaceAll');
same(findCreature('c1'), null, '1: replaceAll drops old ids');

// ── 2. a fresh copy each call ─────────────────────────────────────
const a = findCreature('c2001'), b = findCreature('c2001');
ok(a !== b, '2: distinct objects per call');
a.tags.push('caller-scribble'); a.level = -1;
same(findCreature('c2001').level, rec(2001).level, '2: mutating the result leaves the store alone');
ok(!findCreature('c2001').tags.includes('caller-scribble'), '2: tags array is a copy');

// ── 3. cheap at Grak's size ───────────────────────────────────────
const N = 66142;
_capStore.loadFromArray(Array.from({ length: N }, (_, i) => rec(i)));
// Up to 20k lookups, capped at ~1 s so a regression to a scan fails fast.
let t = performance.now(), R = 0;
while (R < 20000 && performance.now() - t < 1000) findCreature('c' + ((R++ * 7919) % N));
const perCall = (performance.now() - t) / R;
t = performance.now();
oldFindCreature('c' + (N - 3));
const oldMs = performance.now() - t;
ok(perCall < 0.05, `3: findCreature at ${N} captures ${(perCall * 1000).toFixed(1)} µs/call (old scan: ${oldMs.toFixed(1)} ms)`);
console.log(`  findCreature @${N}: ${(perCall * 1000).toFixed(2)} µs/call vs old ${oldMs.toFixed(1)} ms`);

// ── 4. seen-map size is counted lazily, and stays live ────────────
const seen = {};
for (let i = 0; i < 25000; i++) seen[`${i % 470}-${Math.floor(i / 470)}`] = { firstSeen: i };
_seenStore.loadFromMap(seen);
const realKeys = vm.runInContext('Object.keys', ctx);
let keysCalls = 0;
vm.runInContext('Object', ctx).keys = function (o) { keysCalls++; return realKeys(o); };
for (let r = 0; r < 1000; r++) readSeenFusions();
ok(keysCalls === 0, `4: 1000 readSeenFusions calls made ${keysCalls} Object.keys calls (want 0)`);
same(_invPerf.fn.readSeenFusions.calls, 1000, '4: reads still counted');
same(_invPerf.fn.readSeenFusions.lastSize, 25000, '4: dump size= reads the live count');
readSeenFusions()['999-999'] = { firstSeen: 1 };
same(_invPerf.fn.readSeenFusions.lastSize, 25001, '4: size= follows in-place additions');
vm.runInContext('Object', ctx).keys = realKeys;

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
