// Tests the Extender (static/creatures.js "── Extender ──"):
//   - crafted from 5 candy of ONE legendary family (never mixed, never a
//     non-legendary), giving one bag item;
//   - using one adds 8 h to a radar target's end, stacking, as a copy of
//     the spawn (species pinned) in cc.extendedSpawns.v1;
//   - the copies merge into the nearby spawns (_spawnsAround) and the
//     radar (_withExtended), drop out when they run out or are caught;
//   - the save import keeps the later end and only adopts well-formed,
//     unexpired copies;
//   - while picking, only a radar target takes it (the item is spent then).
//
// Same extraction trick as tests/art-only-spawns.test.js.
//
// Run: node tests/extender.test.js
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
const a = src.indexOf('  // ── Extender ──'), b = src.indexOf('  function typeChipsHtml(');
if (a < 0 || b < a) throw new Error('Extender block not found');
// Top-level const/let → var so the block's bindings land on the context.
const block = src.slice(a, b).replace(/^ {2}(const|let) /gm, '  var ');

const H = 3600000;
let NOW = Date.UTC(2026, 11, 8, 15);
const LEGENDARY = new Set([144, 145, 146, 150, 151]);

function makeEnv(opts = {}) {
  const store = new Map(Object.entries(opts.store || {}));
  const candy = Object.assign({}, opts.candy || {});
  const bag = Object.assign({}, opts.bag || {});
  const calls = { refresh: 0, radar: 0, hide: 0, radarOn: 0, alerts: [] };
  const bar = { cls: new Set(), hint: { textContent: '' }, cancel: { style: {}, addEventListener() {} } };
  bar.classList = { add: (c) => bar.cls.add(c), remove: (c) => bar.cls.delete(c) };
  bar.querySelector = () => bar.hint;
  // The panel + its scrolling sheet, and the catch screen (for the return to the bag).
  const sheet = { scrollTop: opts.scrollY || 0 };
  const panel = { cls: new Set(opts.panelOpen ? ['show'] : []), querySelector: () => sheet };
  panel.classList = { add: (c) => panel.cls.add(c), remove: (c) => panel.cls.delete(c), contains: (c) => panel.cls.has(c) };
  const battle = { classList: { contains: () => !!opts.battleOpen } };
  const ctx = {
    Date: { now: () => NOW },
    JSON, Math, Object, Map, Set, encodeURIComponent, String, Number,
    setTimeout: () => 1, clearTimeout: () => {},
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    document: {
      getElementById: (id) => (id === 'extenderBar' ? bar : id === 'extenderCancelBtn' ? bar.cancel
        : id === 'creatureInventory' ? panel : id === 'battleScreen' ? battle : null),
      querySelector: (sel) => (/\.sheet/.test(sel) ? sheet : null),
    },
    alert: (m) => calls.alerts.push(m),
    ITEMS: {},
    CANDY_SHEET_COLS: 10, CANDY_CELL_PX: 40,
    escapeHtml: (s) => String(s),
    readCandy: () => Object.assign({}, candy),
    readCandyRaw: () => Object.assign({}, candy),
    writeCandy: (m) => { for (const k of Object.keys(candy)) delete candy[k]; Object.assign(candy, m); },
    isLegendarySpecies: (id) => LEGENDARY.has(id),
    speciesNameFor: (k) => 'sp' + k,
    readBag: () => Object.assign({}, bag),
    grantItem: (k, n) => { bag[k] = (bag[k] || 0) + n; },
    consumeItem: (k, n) => { if ((bag[k] || 0) < n) return false; bag[k] -= n; if (!bag[k]) delete bag[k]; return true; },
    hide: () => { calls.hide++; panel.cls.delete('show'); },
    _radarActive: !!opts.radarOn,
    setRadarActive: (on) => { calls.radarOn++; ctx._radarActive = on; },
    refreshRadarMarkers: () => { calls.radar++; },
    _refreshSpawnsNow: () => { calls.refresh++; },
    fmtRemain: (ms) => Math.floor(ms / H) + 'h',
    _radarMarkers: new Map(),
    _viewStack: [{ view: 'browse' }, { view: 'bag' }],
    applyTopView: () => { calls.apply = (calls.apply || 0) + 1; },
  };
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  return { ctx, store, candy, bag, calls, bar, panel, sheet };
}
const spawn = (id, endH, extra) => Object.assign({ id, lat: 45.5, lng: -73.56, speciesA: 10, speciesB: 20,
  startMs: NOW - H, expireMs: NOW + endH * H, evolved: true }, extra || {});
const saved = (env) => JSON.parse(env.store.get('cc.extendedSpawns.v1') || '{}');

// ── The item ──
{
  const { ctx } = makeEnv();
  const it = ctx.ITEMS.extender;
  ok(it && it.name === 'Extender' && it.extender === true && /^data:image\/svg\+xml,/.test(it.icon),
    'ITEMS.extender: named, flagged for the bag Use button, inline SVG icon');
  ok(decodeURIComponent(it.icon.slice('data:image/svg+xml,'.length)).startsWith("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'>"),
    'the icon is a 40-unit SVG like the other items');
}

// ── Crafting: 5 from ONE legendary ──
{
  const env = makeEnv({ candy: { 150: 12, 144: 3, 25: 40, 'solo:x': 9 } });
  const piles = env.ctx._legendaryCandyPiles();
  ok(piles.map((p) => p.root).join() === '144,150', 'only legendary families are offered, by name (rows don\'t move as counts drop)');
  ok(env.ctx.craftExtender('150') === true && env.candy[150] === 7 && env.bag.extender === 1,
    'crafting spends exactly 5 of that legendary and gives 1 Extender');
  ok(env.ctx.craftExtender('144') === false && env.candy[144] === 3 && env.bag.extender === 1,
    'a pile under 5 can\'t craft (and nothing is taken)');
  ok(env.ctx.craftExtender('25') === false && env.candy[25] === 40, 'a non-legendary family can never pay');
  env.ctx.craftExtender('150');
  ok(env.ctx.craftExtender('150') === false && env.candy[150] === 2 && env.bag.extender === 2,
    'never tops up from another pile: 2 Mewtwo + 3 Articuno can\'t make one');
  const e2 = makeEnv({ candy: { 151: 5 } });
  e2.ctx.craftExtender(151);
  ok(!(151 in e2.candy) && e2.bag.extender === 1, 'a pile spent to 0 is removed');
}

// ── Extending: +8 h, stacking, a pinned copy ──
{
  const env = makeEnv();
  const sp = spawn('E:1:2:3:0', 2);
  const e1 = env.ctx.extendSpawn(sp);
  ok(e1.expireMs === NOW + 10 * H && e1.speciesA === 10, 'first use: natural end + 8 h');
  ok(sp.expireMs === NOW + 2 * H, 'the original spawn object is untouched');
  const e2 = env.ctx.extendSpawn(Object.assign({}, sp, { speciesA: 99 }));
  ok(e2.expireMs === NOW + 18 * H, 'second use stacks: another 8 h on the extended end');
  ok(e2.speciesA === 10, 'the copy keeps the species it had (community day can\'t swap it)');
  ok(saved(env)['E:1:2:3:0'].expireMs === NOW + 18 * H, 'stored in cc.extendedSpawns.v1');
  // Legendaries are radar targets too: the copy keeps what makes them one
  // (gold outline, 10× shiny, 50 candy all read spawn.legendary / the L: id).
  const leg = env.ctx.extendSpawn(spawn('L:9:9:83181:0', 9, { legendary: true, evolved: undefined, speciesA: 146 }));
  ok(leg.legendary === true && leg.speciesA === 146 && leg.expireMs === NOW + 17 * H && saved(env)['L:9:9:83181:0'].legendary === true,
    'a legendary extends the same way and stays a legendary');
}

// ── Running out, merging, catching ──
{
  const env = makeEnv();
  env.ctx.extendSpawn(spawn('E:a', 1));      // ends at +9 h
  env.ctx.extendSpawn(spawn('L:b', 3));      // ends at +11 h
  ok(env.ctx._extendedSpawns().length === 2, 'both running');
  NOW += 10 * H;
  const live = env.ctx._extendedSpawns();
  ok(live.length === 1 && live[0].id === 'L:b' && !('E:a' in saved(env)), 'a run-out copy is dropped (and from storage)');
  const natural = [spawn('X:1', 1), spawn('L:b', -5), spawn('X:2', 1)];
  const merged = env.ctx._withExtended(natural, live);
  ok(merged.map((s) => s.id).join() === 'X:1,L:b,X:2' && merged[1].expireMs === live[0].expireMs,
    'merge: the extended copy replaces its natural spawn in place');
  const merged2 = env.ctx._withExtended([spawn('X:1', 1)], live);
  ok(merged2.map((s) => s.id).join() === 'X:1,L:b', 'merge: a copy past its natural end is appended');
  env.ctx._forgetExtended('L:b');
  ok(env.ctx._extendedSpawns().length === 0 && Object.keys(saved(env)).length === 0, 'forgetting removes it');
  NOW -= 10 * H;
}
ok(/function markSpawnCaught\(spawnId\) \{[^}]*_forgetExtended\(spawnId\);/.test(src),
  'markSpawnCaught forgets the extension (pruning goes by the natural window)');

// ── Nearby spawns + radar use the merge only when there's something ──
{
  const sa = extract('function _spawnsAround(');
  ok(/const ext = _extendedSpawns\(\);\s*if \(ext\.length\) list = _withExtended\(list, ext\);/.test(sa),
    '_spawnsAround merges extended copies only when there are some');
  ok(/let list = global\.Spawns\.spawnsInBbox\(bbox\);/.test(sa) && /return list\.filter\(\(s\) =>/.test(sa),
    '…and still filters caught / focus / radius / art-only on the result');
  const rr = extract('function refreshRadarMarkers(');
  ok(/const ext = _extendedSpawns\(now\);\s*if \(ext\.length\) near = _withExtended\(near, ext\);/.test(rr),
    'the radar adds extended targets on top of the nearest ones');
  // Run _spawnsAround for real: radius still applies, caught still hides.
  const env = makeEnv();
  const ctx = env.ctx;
  ctx.VISIBILITY_RADIUS_M = 100;
  ctx._artOnlyKeep = () => null;
  let caught = new Set();
  ctx.readCaughtSpawnIds = () => caught;
  const base = [spawn('X:near', 1, { lat: 45.5001 }), spawn('X:far', 1, { lat: 45.6 })];
  ctx.global = { Spawns: { spawnsInBbox: () => base.slice() } };
  vm.runInContext(extract('function metersBetween') + '\n' + sa, ctx);
  const ids = () => ctx._spawnsAround(45.5, -73.56, false).map((s) => s.id).join();
  ok(ids() === 'X:near', 'no extensions: the same spawns as before');
  ctx.extendSpawn(spawn('E:old', 0.5, { lat: 45.5002 }));
  ctx.extendSpawn(spawn('E:away', 0.5, { lat: 45.7 }));
  ok(ids() === 'X:near,E:old', 'an extended target in range is catchable; one out of range isn\'t');
  caught = new Set(['E:old']);
  ok(ids() === 'X:near', 'a caught one stays hidden');
}

// ── Picking a target ──
{
  const env = makeEnv({ bag: { extender: 2 } });
  env.ctx.startExtender();
  ok(env.calls.hide === 1 && env.calls.radarOn === 1 && env.ctx._extenderPicking === true && env.bar.cls.has('show'),
    'Use: panel closes, radar turns on, the bar asks for a radar pokémon');
  env.ctx._extenderTap('X:not-radar');
  ok(env.bag.extender === 2 && env.ctx._extenderPicking === true && /isn't on your radar/.test(env.bar.hint.textContent),
    'a non-radar tap: nothing spent, still picking, with a nudge');
  env.ctx._radarMarkers.set('E:r', { spawn: spawn('E:r', 3) });
  env.ctx._extenderTap('E:r');
  ok(env.bag.extender === 1 && env.ctx._extenderPicking === false && saved(env)['E:r'].expireMs === NOW + 11 * H,
    'a radar tap: one Extender spent, 8 h added, picking over');
  ok(env.calls.radar === 1 && env.calls.refresh === 1 && /Extended: 11h left/.test(env.bar.hint.textContent),
    'radar + spawns refreshed, the bar says how long is left');
  const e2 = makeEnv({ radarOn: true });
  e2.ctx.startExtender();
  ok(e2.calls.alerts.length === 1 && e2.calls.hide === 0 && e2.ctx._extenderPicking === false, 'none in the bag: says so, no pick mode');
  const e3 = makeEnv({ bag: { extender: 1 }, radarOn: true });
  e3.ctx.startExtender();
  ok(e3.calls.radarOn === 0, 'the radar is left alone when it\'s already on');
  e3.ctx._stopExtender();
  ok(e3.ctx._extenderPicking === false && !e3.bar.cls.has('show') && e3.bag.extender === 1, 'Cancel: nothing spent');
}

// ── Back to the bag, scrolled where it was ──
{
  // Cancel: the bag reopens at the same scroll.
  const env = makeEnv({ bag: { extender: 1 }, radarOn: true, panelOpen: true, scrollY: 640 });
  env.ctx.startExtender();
  ok(!env.panel.cls.has('show'), 'Use closes the panel');
  env.sheet.scrollTop = 0;   // (a hidden sheet doesn't keep its scroll)
  env.ctx._stopExtender();
  ok(env.panel.cls.has('show') && env.calls.apply === 1 && env.sheet.scrollTop === 640,
    'Cancel: back in the bag (re-rendered), at the scroll it had');
  // A pick: the confirmation, then (timer) back to the bag the same way.
  const e2 = makeEnv({ bag: { extender: 1 }, radarOn: true, panelOpen: true, scrollY: 300 });
  let fire = null;
  e2.ctx.setTimeout = (fn) => { fire = fn; return 1; };
  e2.ctx.startExtender();
  e2.ctx._radarMarkers.set('E:r', { spawn: spawn('E:r', 3) });
  e2.ctx._extenderTap('E:r');
  ok(!e2.panel.cls.has('show') && typeof fire === 'function', 'a pick: the map stays up for the confirmation');
  e2.sheet.scrollTop = 0;
  fire();
  ok(e2.panel.cls.has('show') && e2.sheet.scrollTop === 300 && e2.bag.extender === undefined,
    '…then back to the bag at its scroll, one Extender fewer');
  // Moved on meanwhile: no yanking back.
  const e3 = makeEnv({ bag: { extender: 1 }, radarOn: true, panelOpen: true });
  e3.ctx.startExtender();
  e3.ctx._viewStack = [{ view: 'browse' }];   // opened the panel: a fresh stack
  e3.ctx._stopExtender();
  ok(!e3.panel.cls.has('show') && !e3.calls.apply, 'not if the panel was opened elsewhere meanwhile (the stack moved on)');
  const e4 = makeEnv({ bag: { extender: 1 }, radarOn: true, panelOpen: true, battleOpen: true });
  e4.ctx.startExtender();
  e4.ctx._stopExtender();
  ok(!e4.panel.cls.has('show'), 'not over a catch screen');
}

// ── Save import ──
{
  const env = makeEnv();
  env.ctx.extendSpawn(spawn('E:k', 2));                    // ends +10 h
  env.ctx.setExtendedSpawns({
    'E:k': spawn('E:k', 6),                                // earlier than ours → ignored
    'E:n': spawn('E:n', 20),                               // new → adopted
    'E:x': spawn('E:x', -1),                               // run out → ignored
    'E:bad': { id: 'E:other', expireMs: NOW + H, lat: 1, lng: 1 },   // id mismatch → ignored
    'E:nolat': { id: 'E:nolat', expireMs: NOW + H },       // no position → ignored
  });
  const s = saved(env);
  ok(Object.keys(s).sort().join() === 'E:k,E:n' && s['E:k'].expireMs === NOW + 10 * H && s['E:n'].expireMs === NOW + 20 * H,
    'import keeps the later end per target and drops bad or run-out entries');
  env.ctx.setExtendedSpawns({ 'E:k': spawn('E:k', 30) });
  ok(saved(env)['E:k'].expireMs === NOW + 30 * H, 'a later end from the save wins');
  ok(Object.keys(env.ctx.getExtendedSpawns()).length === 2, 'getExtendedSpawns hands back every running copy');
}

// ── Wiring ──
ok(/<button class="bag-craft bag-incense" type="button">Incense<\/button>`\n\s*\+ `<button class="bag-craft bag-recipes" type="button">Craft<\/button>`/.test(src),
  'the bag has Craft right after Incense');
ok(/case 'recipes': \{[\s\S]{0,400}?else renderRecipes\(top\.item\);/.test(src) && /querySelector\('\.recipes-back'\)\.addEventListener\('click', popView\)/.test(src),
  'the Craft view is on the view stack (Back pops it), frames carry the recipe');

// ── Craft menu → recipe ──
{
  const env = makeEnv({ candy: { 150: 12, 144: 3 }, bag: { extender: 2 } });
  const ctx = env.ctx;
  const pushed = [];
  ctx.pushView = (f) => pushed.push(f);
  const handlers = [];
  const body = { innerHTML: '', querySelectorAll: (sel) => (sel === '.recipe-open'
    ? [{ dataset: { item: 'extender' }, addEventListener: (ev, fn) => handlers.push(fn) }] : []) };
  const title = { textContent: 'Craft' };
  ctx.document.querySelector = (sel) => (/recipes-body/.test(sel) ? body : /subview-title/.test(sel) ? title : null);
  ctx.renderRecipes();
  ok(title.textContent === 'Craft' && /class="bag-row recipe-open" data-item="extender"/.test(body.innerHTML)
    && /Costs 5 candy from one legendary/.test(body.innerHTML) && /×2/.test(body.innerHTML) && !/candy-row/.test(body.innerHTML),
    'menu: one row per recipe (name, cost, how many you have), no candy choices yet');
  handlers[0]();
  ok(pushed.length === 1 && pushed[0].view === 'recipes' && pushed[0].item === 'extender', 'tapping it pushes the recipe as its own frame');
  ctx.renderRecipes('extender');
  ok(title.textContent === 'Extender' && /Adds 8 hours/.test(body.innerHTML) && /×2/.test(body.innerHTML)
    && (body.innerHTML.match(/class="candy-row"/g) || []).length === 2 && !/recipe-open/.test(body.innerHTML),
    'recipe: the Extender with its count on top, then the legendary candy to pay with');
}
ok(/if \(_extenderPicking\) \{ _extenderTap\(sp\.id\); return; \}/.test(src)
  && /if \(_extenderPicking\) \{ _extenderTap\(spawn\.id\); return; \}/.test(src),
  'blips and in-range markers both route taps to the Extender while picking');

console.log(`extender: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
