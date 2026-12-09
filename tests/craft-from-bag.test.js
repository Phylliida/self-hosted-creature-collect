// Tests the bag's incense grid → Craft incense shortcut (static/creatures.js
// showCraftFor / _craftBack): tapping an incense you're out of opens Craft
// incense straight at that type's egg list, and Back from there returns to
// the bag, even after a Cancel on the confirm step resets the craft state.
// The Bag → Incense route (grid first) steps back through the grid as
// before. Craft screens open at the top; Use Now asks like the bag's Use.
//
// Run: node tests/craft-from-bag.test.js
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

function makeEnv() {
  const ctx = { renders: 0 };
  ctx._viewStack = [{ view: 'browse' }, { view: 'bag' }];
  ctx.pushView = (f) => { ctx._viewStack.push(f); ctx.renders++; };
  ctx.popView = () => { ctx._viewStack.pop(); };
  ctx.renderCraft = () => { ctx.renders++; };
  vm.createContext(ctx);
  vm.runInContext('var _craftState = { step: 1, type: null, eggId: null };\n'
    + extract('function showCraft()') + '\n' + extract('function showCraftFor(') + '\n'
    + extract('function _craftBack()'), ctx);
  return ctx;
}
const top = (ctx) => ctx._viewStack[ctx._viewStack.length - 1].view;
const state = (ctx) => vm.runInContext('JSON.stringify(_craftState)', ctx);
const setState = (ctx, s) => vm.runInContext('_craftState = ' + JSON.stringify(s), ctx);

// From the bag's grid: straight to the egg list; Back → the bag.
{
  const ctx = makeEnv();
  ctx.showCraftFor('GRASS');
  ok(top(ctx) === 'craft' && state(ctx) === JSON.stringify({ step: 2, type: 'GRASS', eggId: null }),
    'an incense you\'re out of opens Craft incense at its egg list (step 2)');
  ctx._craftBack();
  ok(top(ctx) === 'bag', 'Back from there is the bag (not the incense grid)');
}
// …through the confirm step and its Cancel (which resets the state).
{
  const ctx = makeEnv();
  ctx.showCraftFor('FIRE');
  setState(ctx, { step: 3, type: 'FIRE', eggId: 'e1' });   // tapped an egg
  ctx._craftBack();
  ok(top(ctx) === 'craft' && JSON.parse(state(ctx)).step === 2, 'Back from confirm → the egg list');
  ctx._craftBack();
  ok(top(ctx) === 'bag', '…then the bag');
  const c2 = makeEnv();
  c2.showCraftFor('FIRE');
  setState(c2, { step: 2, type: 'FIRE', eggId: null });    // confirm's Cancel resets like this
  c2._craftBack();
  ok(top(c2) === 'bag', 'after a Cancel on confirm, Back is still the bag (the frame remembers)');
  const c3 = makeEnv();
  c3.showCraftFor('FIRE');
  setState(c3, { step: 1, type: null, eggId: null });      // "More" after crafting
  c3._craftBack();
  ok(top(c3) === 'bag', '"More" shows the grid; Back from it is the bag');
}
// Bag → Incense (unchanged): the grid first, Back steps through it.
{
  const ctx = makeEnv();
  ctx.showCraft();
  ok(top(ctx) === 'craft' && JSON.parse(state(ctx)).step === 1 && !ctx._viewStack[2].first, 'Bag → Incense opens the grid, as before');
  setState(ctx, { step: 2, type: 'WATER', eggId: null });  // tapped Water
  ctx._craftBack();
  ok(top(ctx) === 'craft' && JSON.stringify(JSON.parse(state(ctx))) === JSON.stringify({ step: 1, type: null, eggId: null }),
    'Back from the egg list → the grid');
  ctx._craftBack();
  ok(top(ctx) === 'bag', 'Back from the grid → the bag');
}
// The bag grid decides at tap time: have one → use, out → craft.
ok(/if \(\(readBag\(\)\[_incenseKey\(t\)\] \|\| 0\) > 0\) _confirmUseIncense\(t\);\s*else showCraftFor\(t\);/.test(src),
  'bag grid tap: have one → use it, out of it → craft it');
ok(!/bag-incense-orb[^`]*disabled/.test(src) && /bag-incense-orb\$\{n \? '' : ' bag-incense-out'\}/.test(src),
  'faded orbs are tappable (a class, not disabled)');

// Craft screens open at the top, whatever the bag's scroll (it used to
// carry over when the grid sent you there from mid-list).
{
  const at = src.indexOf("      case 'craft':\n      case 'recipes': {");
  const block = at >= 0 ? src.slice(at, src.indexOf('        return;', at)) : '';
  ok(/sheet\.scrollTop = \(top\.scrollY \|\| 0\);[\s\S]*renderCraft\(\)/.test(block),
    'craft / recipes set the sheet scroll (a fresh frame: the top) before rendering');
}
// Use Now (after crafting) asks exactly like the bag's Use.
{
  const ctx = { msgs: [], answer: false, used: 0, bagRenders: 0, active: null };
  ctx.global = { Types: { isValid: () => true, displayName: (t) => t[0] + t.slice(1).toLowerCase() } };
  ctx.readActiveIncense = () => ctx.active;
  ctx.incenseRemainingMs = () => 12 * 60000;
  ctx.confirm = (m) => { ctx.msgs.push(m); return ctx.answer; };
  ctx.alert = () => {};
  ctx.activateIncense = () => { ctx.used++; return true; };
  ctx.renderBag = () => { ctx.bagRenders++; };
  ctx.Math = Math;
  vm.createContext(ctx);
  vm.runInContext(extract('function _confirmUseIncense('), ctx);
  ok(ctx._confirmUseIncense('FIRE') === false && ctx.used === 0 && /^Use Fire Incense\?\n\nFor 30 minutes/.test(ctx.msgs[0]),
    'it asks "Use Fire Incense? For 30 minutes…"; No uses nothing and reports false');
  ctx.answer = true;
  ok(ctx._confirmUseIncense('FIRE') === true && ctx.used === 1, 'Yes uses it and reports true');
  ctx.active = { type: 'WATER' };
  ctx._confirmUseIncense('FIRE');
  ok(/This replaces your active Water Incense \(~12 min left\)/.test(ctx.msgs[2]), 'and mentions the one it would replace');
  ok(/querySelector\('\.craft-use'\)\.addEventListener\('click', \(\) => \{\s*if \(_confirmUseIncense\(st\.type\)\) popView\(\);\s*\}\);/.test(src),
    'Use Now goes through that same confirm, then back to the bag');
}

console.log(`craft-from-bag: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
