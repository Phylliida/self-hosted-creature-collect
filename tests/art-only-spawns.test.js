// Tests Settings → "Art only" (cc.artOnlySpawns): hide every spawn whose
// fusion has no custom art, and change nothing at all while it's off.
//
//   1. Spawns.nearestRadar(lat, lng, n, maxR, keep): no keep / keep-all give
//      the same result; a keep that rejects some widens the search and still
//      returns n, none of them rejected.
//   2. creatures.js's art-only block + _spawnsAround in a vm sandbox (stub
//      Sprites / localStorage):
//      - off (unset or '0'): keep is null, spawns untouched, no lookups;
//      - on: unknown counts are held back while one batched lookup runs,
//        then only fusions with art (and solos) pass;
//      - no art data (counts would all read 0): nothing hidden, and data
//        that turns up later switches the filter back on;
//      - a failed lookup waits before retrying (no hot loop);
//      - applyArtOnly drops now-hidden markers when on, none when off.
//   3. refreshRadarMarkers still makes the original 3-argument call when off.
//
// Run: node tests/art-only-spawns.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let failed = 0, passed = 0;
function ok(cond, msg) { if (cond) { passed++; } else { failed++; console.error('FAIL: ' + msg); } }

const root = path.join(__dirname, '..');
require(path.join(root, 'static', 'types.js'));
const namesArr = require(path.join(root, 'data', 'BundledData', 'species-names.json'));
const typesMap = require(path.join(root, 'data', 'BundledData', 'species-types.json'));
const evosMap = require(path.join(root, 'data', 'BundledData', 'species-evolutions.json'));
global.Species = {
  typesFor(idx) { const t = typesMap[String(idx)]; return t ? t.filter(Boolean) : []; },
  evolutionsFor(idx) {
    const raw = evosMap[String(idx)];
    if (!Array.isArray(raw)) return [];
    return raw.map((e) => ({ target: e[0], method: e[1], param: e[2] }));
  },
  allSpecies() {
    const out = [];
    for (let i = 0; i < namesArr.length; i++) if (namesArr[i]) out.push({ id: i + 1, name: namesArr[i] });
    return out;
  },
};
const NOW = Date.UTC(2026, 11, 7, 15, 0, 0);
Date.now = () => NOW;
require(path.join(root, 'static', 'spawns.js'));
const S = global.Spawns;
const MTL = [45.5017, -73.5673];

// --- 1. nearestRadar's keep ---------------------------------------------------
{
  const base = S.nearestRadar(MTL[0], MTL[1], 5);
  ok(base.length === 5, 'radar: 5 targets near Montreal');
  ok(JSON.stringify(S.nearestRadar(MTL[0], MTL[1], 5, undefined, undefined)) === JSON.stringify(base),
    'radar: an undefined keep changes nothing');
  ok(JSON.stringify(S.nearestRadar(MTL[0], MTL[1], 5, undefined, () => true)) === JSON.stringify(base),
    'radar: a keep-everything filter changes nothing');
  const banned = new Set(base.slice(0, 3).map((p) => p.id));
  const kept = S.nearestRadar(MTL[0], MTL[1], 5, undefined, (p) => !banned.has(p.id));
  ok(kept.length === 5, 'radar: a rejecting keep still returns 5 (search widens)');
  ok(kept.every((p) => !banned.has(p.id)), 'radar: no rejected target comes back');
  ok(base.slice(3).every((p) => kept.some((q) => q.id === p.id)), 'radar: the kept nearest ones stay');
}

// --- 2. the creatures.js block -----------------------------------------------
const src = fs.readFileSync(path.join(root, 'static', 'creatures.js'), 'utf8');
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
const blockStart = src.indexOf('  // ── Art-only spawns ──');
const blockEnd = src.indexOf('  // Uncaught spawns within radiusM');
ok(blockStart > 0 && blockEnd > blockStart, 'found the art-only block');
// Top-level const/let don't land on the vm global; make them vars.
const block = src.slice(blockStart, blockEnd).replace(/^ {2}(const|let) /gm, '  var ');

// Art: a fusion has custom art when (a + b) is not a multiple of 3.
const artCount = (a, b) => ((a + b) % 3 === 0 ? 0 : 2);
function makeEnv(opts) {
  const store = new Map(Object.entries(opts.store || {}));
  const calls = { batch: 0, refresh: 0, radar: 0, removed: [] };
  const ctx = {
    console,
    global: {
      Spawns: S,
      Sprites: {
        hasVariantData: () => ctx._hasData,
        getCellVariantCountsBatch: async (cells) => {
          calls.batch++;
          if (ctx._batchThrows) throw new Error('boom');
          return new Map(cells.map(([a, b]) => [a + '-' + b, ctx._hasData ? artCount(a, b) : 0]));
        },
      },
    },
    _hasData: opts.hasData !== false,
    _batchThrows: false,
    VISIBILITY_RADIUS_M: 100,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    readCaughtSpawnIds: () => new Set(),
    _extendedSpawns: () => [],   // no Extender targets (tests/extender.test.js covers them)
    _logCreatureError: () => {},
    _refreshSpawnsNow: () => { calls.refresh++; },
    refreshRadarMarkers: () => { calls.radar++; },
    removeMarker: (id) => { calls.removed.push(id); ctx._markers.delete(id); },
    _markers: new Map(),
  };
  vm.createContext(ctx);
  vm.runInContext(extract('function metersBetween'), ctx);
  vm.runInContext(block, ctx);
  vm.runInContext(extract('function _spawnsAround'), ctx);
  return { ctx, store, calls };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const art = (s) => (typeof s.solo === 'string' && s.solo) || artCount(s.speciesA, s.speciesB) > 0;

(async () => {
  // A spot with a mix of art and autogen spawns in range.
  let spot = null, all = null;
  for (let i = 0; i < 200 && !spot; i++) {
    const lat = MTL[0] + (i % 20) * 0.001, lng = MTL[1] + Math.floor(i / 20) * 0.001;
    const { ctx } = makeEnv({});
    const list = ctx._spawnsAround(lat, lng, false, 300);   // key unset → off
    if (list.some(art) && list.some((s) => !art(s))) { spot = [lat, lng]; all = list; }
  }
  ok(!!spot, 'found a spot with both art and autogen spawns');

  // Off: unset and '0' both leave everything alone, with no lookups.
  for (const store of [{}, { 'cc.artOnlySpawns': '0' }]) {
    const { ctx, calls } = makeEnv({ store });
    ok(ctx._artOnlyKeep() === null, `off (${JSON.stringify(store)}): keep is null`);
    const got = ctx._spawnsAround(spot[0], spot[1], false, 300);
    ok(JSON.stringify(got) === JSON.stringify(all), `off (${JSON.stringify(store)}): spawns untouched`);
    await tick(); await tick();
    ok(calls.batch === 0 && ctx._artOnlyQueue.size === 0 && ctx._artOnlyCounts.size === 0,
      `off (${JSON.stringify(store)}): no lookups, nothing cached`);
    ok(calls.refresh === 0 && calls.radar === 0, `off (${JSON.stringify(store)}): no extra refreshes`);
  }

  // On: held back until the lookup lands, then art only.
  {
    const { ctx, calls } = makeEnv({ store: { 'cc.artOnlySpawns': '1' } });
    const first = ctx._spawnsAround(spot[0], spot[1], false, 300);
    ok(first.every((s) => typeof s.solo === 'string' && s.solo), 'on: unknown counts are held back at first');
    ok(ctx._artOnlyQueue.size > 0 || calls.batch > 0, 'on: a lookup is queued');
    await tick(); await tick(); await tick();
    ok(calls.batch === 1, `on: one batched lookup (${calls.batch})`);
    ok(calls.refresh === 1 && calls.radar === 1, 'on: the overlay and radar refresh when it lands');
    const second = ctx._spawnsAround(spot[0], spot[1], false, 300);
    ok(second.length > 0 && second.every(art), 'on: only spawns with art pass');
    ok(JSON.stringify(second) === JSON.stringify(all.filter(art)), 'on: exactly the art subset, same order');
    await tick(); await tick();
    ok(calls.batch === 1, 'on: no further lookups once counts are known');
    ok(ctx._artOnlyKeepSpawn({ solo: 'missingno', speciesA: 3, speciesB: 3 }) === true, 'on: solos always pass');

    // applyArtOnly while on: drops autogen markers, keeps art ones.
    const autogen = all.find((s) => !art(s)), withArt = all.find(art);
    ctx._markers.set(autogen.id, { spawn: autogen });
    ctx._markers.set(withArt.id, { spawn: withArt });
    ctx.applyArtOnly();
    ok(calls.removed.length === 1 && calls.removed[0] === autogen.id, 'on: applyArtOnly drops only the autogen marker');
  }

  // applyArtOnly straight after switching on, counts not looked up yet:
  // nothing is pulled (or refreshed) until they land, then only autogen goes.
  {
    const { ctx, calls } = makeEnv({ store: { 'cc.artOnlySpawns': '1' } });
    for (const s of all) ctx._markers.set(s.id, { spawn: s });
    ctx.applyArtOnly();
    ok(calls.removed.length === 0 && calls.refresh === 0, 'pending: nothing removed or refreshed before the lookup lands');
    await tick(); await tick(); await tick();
    ok(calls.batch === 1, 'pending: one lookup for the shown markers');
    const gone = new Set(calls.removed);
    ok(all.every((s) => gone.has(s.id) === !art(s)), 'pending: then exactly the autogen markers are removed');
    ok(calls.refresh === 1 && calls.radar === 1, 'pending: one refresh once it lands');
  }

  // applyArtOnly while off removes nothing.
  {
    const { ctx, calls } = makeEnv({ store: { 'cc.artOnlySpawns': '0' } });
    for (const s of all) ctx._markers.set(s.id, { spawn: s });
    ctx.applyArtOnly();
    await tick(); await tick();
    ok(calls.removed.length === 0 && calls.batch === 0, 'off: applyArtOnly removes nothing, looks nothing up');
  }

  // No art data: nothing hidden; data arriving later switches it back on.
  {
    const { ctx, calls } = makeEnv({ store: { 'cc.artOnlySpawns': '1' }, hasData: false });
    ctx._spawnsAround(spot[0], spot[1], false, 300);
    await tick(); await tick(); await tick();
    ok(ctx._artOnlyKeep() === null, 'no data: keep is null after the lookup');
    ok(JSON.stringify(ctx._spawnsAround(spot[0], spot[1], false, 300)) === JSON.stringify(all),
      'no data: every spawn shows');
    ok(ctx._artOnlyCounts.size === 0, 'no data: no (all-zero) counts cached');
    ctx._hasData = true;
    ok(typeof ctx._artOnlyKeep() === 'function', 'data arrives: the filter is back on');
    ctx._spawnsAround(spot[0], spot[1], false, 300);
    await tick(); await tick(); await tick();
    ok(JSON.stringify(ctx._spawnsAround(spot[0], spot[1], false, 300)) === JSON.stringify(all.filter(art)),
      'data arrives: art subset after its lookup');
    ok(calls.batch === 2, 'data arrives: one more lookup');
  }

  // A failing lookup backs off instead of retrying every pass.
  {
    const { ctx, calls } = makeEnv({ store: { 'cc.artOnlySpawns': '1' } });
    ctx._batchThrows = true;
    ctx._spawnsAround(spot[0], spot[1], false, 300);
    await tick(); await tick(); await tick();
    ok(calls.batch === 1, 'failure: one attempt');
    for (let i = 0; i < 5; i++) ctx._spawnsAround(spot[0], spot[1], false, 300);
    await tick(); await tick();
    ok(calls.batch === 1, 'failure: no retry inside the back-off window');
    ok(ctx._spawnsAround(spot[0], spot[1], false, 300).every((s) => typeof s.solo === 'string' && s.solo),
      'failure: unknown ones stay hidden meanwhile');
  }

  // --- 3. the radar call when off is the original one -------------------------
  const radar = extract('function refreshRadarMarkers');
  ok(radar.includes(': global.Spawns.nearestRadar(center.lat, center.lng, RADAR_COUNT);'),
    'radar: the off branch makes the original 3-argument call');

  console.log(`art-only-spawns: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
