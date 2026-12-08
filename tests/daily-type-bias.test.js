// Daily type (static/spawns.js currentWeather):
//   - before DAILY_BIAS_FROM_DAY: a per-day hash;
//   - DAILY_BIAS_FROM_DAY … DAILY_URN_FROM_DAY: a weighted draw by days since
//     each type was last the daily one (0 for that week's weekly) — these
//     days were shown and must never change;
//   - DAILY_URN_FROM_DAY … DAILY_MIX_FROM_DAY: an urn of 3 of every type,
//     drawn one a day in a seeded order (shown; must never change);
//   - from DAILY_MIX_FROM_DAY: each day a seeded coin — half the days a
//     lucky pick (any type, all equal), the rest the next ball from an urn
//     of 2 of every type (a fresh chain from the cut-over) that only gives
//     up balls on its own days. No type is ever below lucky / n.
// Everything is deterministic (every player agrees). Spawns.dailyForecast
// gives tomorrow's odds: each type's share of what's left in the urn, mixed
// with the lucky-pick chance in the new era.
//
// Run: node tests/daily-type-bias.test.js
'use strict';
const path = require('path');

let failed = 0, passed = 0;
function ok(cond, msg) { if (cond) { passed++; } else { failed++; console.error('FAIL: ' + msg); } }

const root = path.join(__dirname, '..');
const load = () => {
  for (const f of ['types.js', 'spawns.js']) delete require.cache[require.resolve(path.join(root, 'static', f))];
  require(path.join(root, 'static', 'types.js'));
  require(path.join(root, 'static', 'spawns.js'));
  return globalThis.Spawns;
};
const DAY = 86400000;
let S = load();
const CUT = S.DAILY_BIAS_FROM_DAY;
const URN = S.DAILY_URN_FROM_DAY;
const MIX = S.DAILY_MIX_FROM_DAY;
const TYPES = globalThis.Types.list();
const N = TYPES.length;
const LUCKY = S.DAILY_MIX_LUCKY, MSIZE = S.DAILY_MIX_COPIES * N;
ok(CUT === Math.floor(Date.UTC(2026, 9, 27) / DAY), 'weighted draws start on the 2026-10-27 UTC day boundary');
ok(URN === Math.floor(Date.UTC(2026, 10, 3) / DAY), 'the urn starts on the 2026-11-03 UTC day boundary');
ok(MIX === Math.floor(Date.UTC(2026, 11, 10) / DAY), 'the lucky / urn mix starts on the 2026-12-10 UTC day boundary');
ok(LUCKY === 0.5 && S.DAILY_MIX_COPIES === 2, 'the mix: half lucky days, an urn of 2 of every type');

const at = (d, h = 12) => S.currentWeather(d * DAY + h * 3600000);

// The weighted days already shown never change.
const shown = ['FLYING', 'GROUND', 'GHOST', 'ELECTRIC', 'DARK', 'DRAGON', 'FIGHTING'];
ok(URN - CUT === shown.length && shown.every((t, i) => at(CUT + i).daily === t),
  'Oct 27 – Nov 2 keep the daily types players already saw');

// ── The 3-copy urn (Nov 3 – Dec 9): shown, so pinned day by day ──
const shownUrn = ('GHOST FIRE FIGHTING DRAGON ELECTRIC ICE POISON FAIRY ROCK WATER WATER BUG BUG BUG GRASS FIRE '
  + 'FIGHTING NORMAL ICE DRAGON PSYCHIC DRAGON POISON NORMAL GROUND GROUND DARK NORMAL FIGHTING STEEL ELECTRIC '
  + 'FAIRY GRASS GROUND FLYING DARK FLYING').split(' ');
ok(MIX - URN === shownUrn.length && shownUrn.every((t, i) => at(URN + i).daily === t),
  'Nov 3 – Dec 9 keep the urn days players already saw');
ok([0, 5, 23.99].every((h) => at(URN + 10, h).daily === shownUrn[10]), 'one type for the whole UTC day');
ok(shownUrn.slice(11, 14).join() === 'BUG,BUG,BUG', 'the urn era could repeat (Bug three days running)');

// Days before the weighted era are unchanged (the old per-day hash).
const before = [];
for (let d = CUT - 30; d < CUT; d++) before.push(at(d).daily);
let anyRepeatOfWeekly = false;
for (let d = CUT - 400; d < CUT; d++) { const w = at(d); if (w.daily === w.weekly) anyRepeatOfWeekly = true; }
ok(anyRepeatOfWeekly, 'before the cut-over the old hash still applies (it could match the weekly)');

// ── The mix (from Dec 10) ──
const isLucky = S._dailyMixTest.isLucky;
const YEARS = 40, DAYS = YEARS * 365;
const chain = [], lucky = [];
for (let d = MIX; d < MIX + DAYS; d++) { chain.push(at(d).daily); lucky.push(isLucky(d)); }
const luckyShare = lucky.filter(Boolean).length / DAYS;
ok(luckyShare > 0.48 && luckyShare < 0.52, `about half the days are lucky picks (${(100 * luckyShare).toFixed(1)}%)`);
let same = 0;
for (let i = 1; i < DAYS; i++) if (lucky[i] === lucky[i - 1]) same++;
ok(same / (DAYS - 1) > 0.47 && same / (DAYS - 1) < 0.53, `the coin doesn't follow a pattern day to day (${(100 * same / (DAYS - 1)).toFixed(1)}% same as yesterday)`);
const luckyCounts = new Map();
chain.forEach((t, i) => { if (lucky[i]) luckyCounts.set(t, (luckyCounts.get(t) || 0) + 1); });
const nLucky = lucky.filter(Boolean).length, expLucky = nLucky / N;
ok(luckyCounts.size === N && [...luckyCounts.values()].every((c) => Math.abs(c - expLucky) < 0.15 * expLucky),
  'lucky picks are spread evenly over every type');
// Urn days, in order: every urn of 2n draws has each type exactly twice, and
// the first urn starts fresh at the cut-over.
const urnSeq = chain.filter((_, i) => !lucky[i]);
let urnsExact = true;
for (let u = 0; (u + 1) * MSIZE <= urnSeq.length; u++) {
  const c = new Map();
  for (const t of urnSeq.slice(u * MSIZE, (u + 1) * MSIZE)) c.set(t, (c.get(t) || 0) + 1);
  if (c.size !== N || [...c.values()].some((x) => x !== 2)) urnsExact = false;
}
ok(urnsExact, `every urn (${MSIZE} urn days) has each of the ${N} types exactly twice, from the cut-over`);
ok(urnSeq.slice(0, MSIZE).join() !== urnSeq.slice(MSIZE, 2 * MSIZE).join(), 'each refill is drawn in a new order');
const counts = new Map();
for (const t of chain) counts.set(t, (counts.get(t) || 0) + 1);
// The lucky half alone varies by about ±2.4% per type over 40 years; 12% is
// 5 of those, so this only trips on a real skew.
ok([...counts.values()].every((c) => Math.abs(c - DAYS / N) < 0.12 * DAYS / N), 'in the long run every type is the daily type equally often');
const gaps = [], last = new Map();
chain.forEach((t, i) => { if (last.has(t)) gaps.push(i - last.get(t)); last.set(t, i); });
console.log(`mix chain (${YEARS} y): max gap ${gaps.reduce((a, b) => (b > a ? b : a), 0)} days, back-to-back repeats ${(gaps.filter((g) => g === 1).length / gaps.length * 100).toFixed(1)}%`);

// ── Forecast ──
const fc = (d) => S.dailyForecast((d - 1) * DAY + 5 * 3600000);
ok(S.dailyForecast((CUT - 2) * DAY) === null, 'no forecast before the weighted draws');
ok(fc(CUT + 3).urn === null && Math.abs(fc(CUT + 3).odds.reduce((a, o) => a + o.p, 0) - 1) < 1e-9,
  'a weighted-era day still gets its weighted odds');
// The 3-copy urn era (tomorrow before Dec 10): its share of the balls left.
let sumsOk = true, actualOk = true, shareOk = true, goneOk = true, noLuckyOk = true;
for (let d = URN; d < MIX; d++) {
  const f = fc(d), actual = at(d).daily, pos = d - URN;
  if (Math.abs(f.odds.reduce((a, o) => a + o.p, 0) - 1) > 1e-9) sumsOk = false;
  if (!f.odds.some((o) => o.type === actual)) actualOk = false;
  if (f.urn.left !== 3 * N - pos || f.odds.some((o) => Math.abs(o.p - o.left / f.urn.left) > 1e-12)) shareOk = false;
  const drawn = new Map();
  for (const t of shownUrn.slice(0, pos)) drawn.set(t, (drawn.get(t) || 0) + 1);
  if (TYPES.filter((t) => drawn.get(t) === 3).join() !== f.urn.gone.join()) goneOk = false;
  if ('lucky' in f.urn) noLuckyOk = false;
}
ok(sumsOk, 'urn era: forecast odds sum to 1');
ok(actualOk, 'urn era: tomorrow\'s actual type is always among the forecast');
ok(shareOk, 'urn era: each type\'s chance is its share of the balls left (tomorrow\'s included)');
ok(goneOk, 'urn era: the types listed as used up are the ones drawn 3 times already');
ok(noLuckyOk, 'urn era: the forecast is shaped as before (no lucky share)');
// The mix: lucky / n + (1 − lucky) × share of the urn, for every type.
const first = fc(MIX);
ok(first.urn && first.urn.lucky === LUCKY && first.urn.fresh && first.odds.length === N
  && first.odds.every((o) => Math.abs(o.p - 1 / N) < 1e-12), 'Dec 9 forecasts Dec 10 under the mix: a fresh urn, every type 1/n');
let mSums = true, mFloor = true, mShare = true, mFresh = true, mGone = true;
for (let d = MIX; d < MIX + 4 * 2 * MSIZE; d++) {
  const f = fc(d), i = d - MIX;
  const urnBefore = lucky.slice(0, i).filter((x) => !x).length, pos = urnBefore % MSIZE;
  if (Math.abs(f.odds.reduce((a, o) => a + o.p, 0) - 1) > 1e-9) mSums = false;
  if (f.odds.length !== N || f.odds.some((o) => o.p < LUCKY / N - 1e-12)) mFloor = false;
  if (f.urn.left !== MSIZE - pos
      || f.odds.some((o) => Math.abs(o.p - (LUCKY / N + (1 - LUCKY) * o.left / f.urn.left)) > 1e-12)) mShare = false;
  if ((pos === 0) !== f.urn.fresh) mFresh = false;
  const drawn = new Map();
  for (const t of urnSeq.slice(urnBefore - pos, urnBefore)) drawn.set(t, (drawn.get(t) || 0) + 1);
  if (TYPES.filter((t) => drawn.get(t) === 2).join() !== f.urn.gone.join()) mGone = false;
}
ok(mSums, 'mix: forecast odds sum to 1');
ok(mFloor, `mix: every type is listed, none below ${(100 * LUCKY / N).toFixed(1)}%`);
ok(mShare, 'mix: each type\'s chance is lucky / n + (1 − lucky) × its share of the urn');
ok(mFresh, 'mix: "fresh" exactly when the next urn draw starts a new urn');
ok(mGone, 'mix: the types out of the urn are the ones it drew twice already');

// Deterministic: a fresh load, asked out of order, gives the same days and forecast.
const fc500 = fc(MIX + 500), fcUrn = fc(URN + 20);
S = load();
ok(at(MIX + 2000).daily === chain[2000], 'asking a far day first gives the same answer');
ok(JSON.stringify(fc(MIX + 500)) === JSON.stringify(fc500), 'a fresh load gives the same forecast');
ok(JSON.stringify(fc(URN + 20)) === JSON.stringify(fcUrn), 'and the same urn-era forecast');
ok(chain.every((t, i) => at(MIX + i).daily === t), 'a fresh load reproduces the whole mixed chain');
ok(shownUrn.every((t, i) => at(URN + i).daily === t), 'and the urn days');
ok(before.every((t, i) => at(CUT - 30 + i).daily === t), 'and the pre-cut-over days');
ok(shown.every((t, i) => at(CUT + i).daily === t), 'and the weighted days');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
