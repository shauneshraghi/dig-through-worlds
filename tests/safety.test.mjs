// Tests for save version 8 (calm, smashHold), hardened loading, nextGoal and lockBreak in js/logic.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../js/logic.js', import.meta.url), 'utf8'), ctx, { filename: 'js/logic.js' });
const D = ctx.DTW;
const T = D.TILE;
const run = (s, secs) => { for (let t = 0; t < secs; t += 0.05) D.step(s, 0.05); };
const at = (g, x, y, z) => g.t[D.idx(x, y, z)];

// ---- save version 8 ----
test('calm and smashHold round-trip and default to the device setting and one second', () => {
  const s = D.newState(3);
  assert.equal(s.calm, null); assert.equal(s.smashHold, 1);
  assert.equal(JSON.parse(D.serialize(s)).v, 8);
  for (const calm of [true, false, null]) {
    s.calm = calm; s.smashHold = 1.5;
    const b = D.deserialize(D.serialize(s));
    assert.equal(b.calm, calm); assert.equal(b.smashHold, 1.5);
  }
});

test('smashHold is clamped to 0.5-2 and calm only takes true, false or null', () => {
  const o = JSON.parse(D.serialize(D.newState(3)));
  const load = (calm, hold) => D.deserialize(JSON.stringify({ ...o, calm, smashHold: hold }));
  assert.equal(load(true, 9).smashHold, 2);
  assert.equal(load(true, 0.1).smashHold, 0.5);
  assert.equal(load(true, 'x').smashHold, 1);
  assert.equal(load('yes', 1).calm, null);
  assert.equal(load(1, 1).calm, null);
});

test('a version 7 save loads with the new settings at their defaults', () => {
  const o = JSON.parse(D.serialize(D.newState(3)));
  o.v = 7; delete o.calm; delete o.smashHold; o.coins = 321;
  const s = D.deserialize(JSON.stringify(o));
  assert.ok(s); assert.equal(s.coins, 321); assert.equal(s.calm, null); assert.equal(s.smashHold, 1);
});

test('a save that cannot be used loads as null', () => {
  const good = JSON.parse(D.serialize(D.newState(3)));
  assert.ok(D.deserialize(JSON.stringify(good)));
  const bad = [
    { museum: 5 }, { museum: [] }, { unlocked: [true] }, { unlocked: 'no' }, { relics: {} }, { sites: null }, { sites: [null] },
    { coins: 'lots' }, { coins: null, world: 7 }, { world: -1 }, { world: 1.5 }, { upgrades: [] }, { workers: 3 }, { v: 99 }
  ];
  for (const b of bad) assert.equal(D.deserialize(JSON.stringify({ ...good, ...b })), null, JSON.stringify(b));
  assert.equal(D.deserialize('not json'), null);
  assert.equal(D.deserialize('null'), null);
  assert.equal(D.deserialize('5'), null);
  assert.equal(D.deserialize(''), null);
});

// ---- nextGoal ----
const fresh = () => { const s = D.newState(4); s.sites[0] = D.site(s, 0); return s; };
const rich = s => { s.coins = 1e12; s.mats = s.mats.map(() => 1e9); };

test('nextGoal: a carried bone first', () => {
  const s = fresh(); rich(s); s.carry = [{ kind: 'fossil', world: 0, idx: 1 }];
  assert.equal(D.nextGoal(s).kind, 'museum');
});

test('nextGoal: open a new world, a friend, or buy an upgrade, in that order', () => {
  const s = fresh();
  assert.notEqual(D.nextGoal(s).kind, 'world'); // never the world you stand in
  s.unlocked[1] = true;
  assert.deepEqual({ ...D.nextGoal(s) }.kind, 'world');
  assert.match(D.nextGoal(s).text, /Sunken Ocean Floor/);
  s.sites[1] = D.site(s, 1);
  assert.equal(D.nextGoal(s).kind, 'bone');
  rich(s);
  const g = D.nextGoal(s);
  assert.equal(g.kind, 'friend'); assert.equal(g.text, 'Ask Baron to join');
  D.hire(s, 'diggers'); D.hire(s, 'diggers'); D.hire(s, 'diggers');
  assert.equal(D.nextGoal(s).kind, 'shop');
  assert.match(D.nextGoal(s).text, /^Buy /);
});

test('nextGoal: the creature nearest to done, singular for one bone, then the relic', () => {
  const s = fresh();
  s.museum[0].pieces[0] = 1; s.museum[0].pieces[5] = s.museum[0].pieces[6] = s.museum[0].pieces[7] = 1; s.museum[0].pieces[8] = 1;
  let g = D.nextGoal(s);
  assert.equal(g.kind, 'bone'); assert.equal(g.text, '1 bone to finish Raptor');
  s.museum[0].pieces[9] = 1;
  s.museum[0].pieces[1] = 1;
  assert.match(D.nextGoal(s).text, /^3 bones/);
  assert.match(D.nextGoal(s).text, /Woolly Mammoth/);
  for (let i = 0; i < 15; i++) s.museum[0].pieces[i] = 1;
  g = D.nextGoal(s); assert.equal(g.kind, 'relic'); assert.match(g.text, /Heartwood Acorn/);
  s.relics[0] = true; s.unlocked[1] = true; s.sites[1] = D.site(s, 1);
  assert.equal(D.nextGoal(s), null);
});

test('nextGoal is read-only and short for every world, creature, friend and upgrade', () => {
  const s = fresh();
  const check = g => { assert.ok(g.text.length <= 30, g.text); assert.ok(g.icon.length >= 1); };
  for (let w = 0; w < 5; w++) {
    s.world = w; s.unlocked.fill(true); s.sites = s.sites.map((x, i) => x || D.site(s, i));
    for (let c = 0; c < 3; c++) for (let n = 0; n < 5; n++) {
      s.museum = s.museum.map(() => ({ pieces: new Array(15).fill(1), gold: new Array(15).fill(0) }));
      for (let p = 0; p < 5; p++) s.museum[w].pieces[c * 5 + p] = p < n ? 1 : 0;
      const before = JSON.stringify([s.rng, s.coins, s.events.length]);
      s.coins = 0; s.mats = s.mats.map(() => 0);
      const g = D.nextGoal(s); if (g) check(g);
      for (let c2 = 0; c2 < 3; c2++) if (c2 !== c) for (let p = 0; p < 5; p++) s.museum[w].pieces[c2 * 5 + p] = 0;
      if (n < 5) { const g2 = D.nextGoal(s); check(g2); }
      assert.equal(JSON.stringify([s.rng, s.coins, s.events.length]), JSON.stringify([s.rng, 0, s.events.length]));
      void before;
    }
  }
  for (let k = 0; k < D.FRIENDS.length; k++) { s.workers.diggers = k; rich(s); check(D.nextGoal(s)); s.coins = 1e12; }
  s.workers.diggers = 0;
  for (const key of Object.keys(D.UPGRADES)) { s.unlocked.fill(true); s.workers.diggers = D.maxDiggers(s); rich(s); check(D.nextGoal(s)); }
  const snap = JSON.stringify(s), rng = s.rng; D.nextGoal(s);
  assert.equal(JSON.stringify(s), snap); assert.equal(s.rng, rng);
});

// ---- lockBreak ----
function chestAt(extra) {
  const s = D.newState(9); D.startDig(s, 0); D.step(s, 5);
  D._clearLayer(s, 10); D._teleport(s, 3, 10, 3);
  D._setTile(s, 4, 10, 3, T.CHEST);
  for (const [x, z] of extra || []) D._setTile(s, x, 10, z, T.DIRT === undefined ? 1 : T.DIRT);
  return s;
}

test('lockBreak closes the puzzle with no reward and leaves the chest in the ground', () => {
  const s = chestAt(); D._lockKind('pins'); run(s, 2); D._lockKind(null);
  assert.ok(s.run.lock, 'the lock opened');
  const coins = s.coins, bag = s.run.bag.length, loot = s.run.loot.length;
  assert.equal(D.lockBreak(s), true);
  assert.equal(s.run.lock, null);
  assert.equal(at(s.run.grid, 4, 10, 3), T.CHEST);
  assert.equal(s.coins, coins); assert.equal(s.run.bag.length, bag); assert.equal(s.run.loot.length, loot);
  assert.ok(s.events.some(e => e.type === 'lockBreak'));
  assert.equal(D.lockBreak(s), false, 'nothing to close');
});

test('after a break, auto-mining clears the other blocks first, then reopens the chest after the wait', () => {
  const s = chestAt(); D._setTile(s, 6, 10, 6, T.DIRT); D._setTile(s, 0, 10, 0, T.DIRT);
  D._lockKind('pins'); run(s, 2); D._lockKind(null);
  assert.ok(s.run.lock);
  D.lockBreak(s);
  let reopened = -1, dirtAtReopen = -1;
  for (let t = 0; t < 120 && reopened < 0; t += 0.05) {
    D.step(s, 0.05);
    if (s.run.lock) { reopened = t; dirtAtReopen = (at(s.run.grid, 6, 10, 6) === T.DIRT) + (at(s.run.grid, 0, 10, 0) === T.DIRT); }
  }
  assert.ok(reopened >= 0, 'the chest opened again');
  assert.equal(dirtAtReopen, 0, 'every other block was cleared first');
  D.lockSmash(s);
  run(s, 1);
  assert.equal(at(s.run.grid, 4, 10, 3), T.AIR);
  assert.equal(D.layerHasBlocks(s.run.grid, 10), false, 'the layer cleared');
});

test('a lone chest waits LATER_WAIT seconds before its puzzle comes back', () => {
  const s = chestAt(); D._lockKind('pins'); run(s, 2); D._lockKind(null);
  D.lockBreak(s);
  run(s, D.LATER_WAIT - 0.5); assert.equal(s.run.lock, null);
  run(s, 3); assert.ok(s.run.lock, 'back after the wait');
});

test('steering onto a set-aside chest opens it at once', () => {
  const s = chestAt(); D._setTile(s, 0, 10, 0, T.DIRT); D.setAuto(s, false);
  D._lockKind('pins'); D.steer(s, 'e'); run(s, 2); D._lockKind(null);
  assert.ok(s.run.lock); D.lockBreak(s);
  D.steer(s, 'e'); run(s, 0.3);
  assert.ok(s.run.lock, 'deliberate steer reopens');
});

test('a room chest has no puzzle to break out of', () => {
  const s = chestAt(); D._setTile(s, 4, 10, 3, T.CHEST, 1);
  run(s, 2);
  assert.equal(D.lockBreak(s), false);
});
