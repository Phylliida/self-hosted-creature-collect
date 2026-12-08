// Tests Settings → "Completion first" (cc.completionFirst): the header's
// Dex button opens the Completion list instead of the pokédex.
//
//   - off (unset or '0'): Dex calls showPokedex with the same argument it
//     always got (the click event), nothing else;
//   - on: Dex pushes the completion view; pack mode keeps its own dex;
//   - the header wires Dex to _onDexButton, and the completion list's
//     Pokédex button starts hidden (inline, so .bag-craft's display:flex
//     can't show it);
//   - _viewBelowIs reads the frame under the top one.
//
// Same extraction trick as tests/egg-ready-bubble.test.js.
//
// Run: node tests/completion-first.test.js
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

function makeEnv(stored, packMode) {
  const store = new Map(stored == null ? [] : [['cc.completionFirst', stored]]);
  const calls = [];
  const ctx = {
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null) },
    global: { Packs: { isSoloMode: () => !!packMode } },
    pushView: (f) => calls.push(['pushView', f]),
    showPokedex: (a) => calls.push(['showPokedex', a]),
    _viewStack: [{ view: 'browse' }],
  };
  vm.createContext(ctx);
  vm.runInContext("var COMPLETION_FIRST_KEY = 'cc.completionFirst';\n"
    + extract('function _completionFirstOn(') + '\n' + extract('function _onDexButton(') + '\n'
    + extract('function _viewBelowIs('), ctx);
  return { ctx, calls };
}

const click = { type: 'click', marker: 42 };
for (const stored of [null, '0']) {
  const { ctx, calls } = makeEnv(stored, false);
  ctx._onDexButton(click);
  ok(calls.length === 1 && calls[0][0] === 'showPokedex' && calls[0][1] === click,
    `off (${stored}): Dex → showPokedex(the click event), as before`);
}
{
  const { ctx, calls } = makeEnv('1', false);
  ctx._onDexButton(click);
  ok(calls.length === 1 && calls[0][0] === 'pushView' && calls[0][1].view === 'completion'
    && Object.keys(calls[0][1]).length === 1, 'on: Dex → push the completion view');
}
{
  const { ctx, calls } = makeEnv('1', true);
  ctx._onDexButton(click);
  ok(calls.length === 1 && calls[0][0] === 'showPokedex', 'on, pack mode: Dex keeps its own dex');
}
{
  const { ctx } = makeEnv('1', false);
  ctx._viewStack = [{ view: 'browse' }, { view: 'completion' }, { view: 'pokedex' }];
  ok(ctx._viewBelowIs('completion') === true && ctx._viewBelowIs('pokedex') === false, '_viewBelowIs: the frame under the top');
  ctx._viewStack = [{ view: 'browse' }];
  ok(ctx._viewBelowIs('browse') === false, '_viewBelowIs: nothing under a single frame');
}

// Wiring.
ok(/cls: 'pokedex-link', label: 'Dex', svg: _ACTION_ICON_SVG\.dex, onClick: _onDexButton/.test(src),
  'the header Dex button uses _onDexButton');
ok(/<button class="bag-craft completion-dex-btn" type="button" style="display:none">/.test(src),
  'the completion list\'s Pokédex button starts hidden (inline)');
const apply = extract('function applyCompletionFirst(');
ok(/style\.display = _completionFirstOn\(\) \? '' : 'none'/.test(apply), 'applyCompletionFirst shows it only when on');

console.log(`completion-first: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
