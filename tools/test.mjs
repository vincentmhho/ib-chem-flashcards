// Logic tests: node tools/test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../js/core.js';
import { INTERVALS, DAILY_GOAL } from '../js/config.js';

const { cards, decks } = JSON.parse(readFileSync(new URL('../data/cards.json', import.meta.url)));
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { console.error('✗', name, '\n ', e.message); process.exitCode = 1; } };
const T0 = '2026-12-01';
const card = (id) => cards.find((c) => c.id === id);

test('dates', () => {
  assert.equal(C.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(C.diffDays('2026-12-01', '2027-03-01'), 90);
  assert.equal(C.diffDays('2027-03-27', '2027-03-29'), 2); // across a DST change
  assert.equal(C.weekKey('2026-12-03'), '2026-11-30');   // Thursday → Monday
});

test('Leitner promotion follows the vault schedule (3, 7, 16, 35 days)', () => {
  const s = C.newState(); const c = card('sol-01'); let day = T0;
  const expect = [INTERVALS[1], INTERVALS[2], INTERVALS[3], INTERVALS[4], INTERVALS[4]];
  for (const gap of expect) {
    C.recordAnswer(s, c, true, { today: day });
    assert.equal(s.cards[c.id].d, C.addDays(day, gap));
    day = s.cards[c.id].d;
  }
  assert.equal(s.cards[c.id].b, 4);
});

test('miss resets to box 0 and comes back tomorrow', () => {
  const s = C.newState(); const c = card('sol-01');
  C.recordAnswer(s, c, true, { today: T0 });
  C.recordAnswer(s, c, true, { today: '2026-12-04' });
  C.recordAnswer(s, c, false, { today: '2026-12-11' });
  assert.deepEqual([s.cards[c.id].b, s.cards[c.id].d], [0, '2026-12-12']);
});

test('reviewing early (cram) never promotes', () => {
  const s = C.newState(); const c = card('sol-01');
  C.recordAnswer(s, c, true, { today: T0 });
  const before = { ...s.cards[c.id] };
  C.recordAnswer(s, c, true, { today: T0, mode: 'cram' });
  C.recordAnswer(s, c, true, { today: T0, mode: 'review' }); // not due yet
  assert.equal(s.cards[c.id].b, before.b);
  assert.equal(s.cards[c.id].d, before.d);
});

test('intervals shrink near the exam so every card gets a final look', () => {
  const s = C.newState(); const c = card('sol-01');
  s.cards[c.id] = { b: 3, d: '2027-04-20', n: 3, c: 3, w: 0, t: 1 };
  C.recordAnswer(s, c, true, { today: '2027-04-20' }); // 11 days before 2027-05-01
  assert.equal(s.cards[c.id].d, '2027-04-28');
});

test('XP: base, trap bonus, new bonus, mastery bonus', () => {
  const s = C.newState();
  assert.equal(C.recordAnswer(s, card('sol-01'), true, { today: T0 }).xp, 15);       // new
  assert.equal(C.recordAnswer(s, card('sa-03'), true, { today: T0 }).xp, 20);        // new + trap
  assert.equal(C.recordAnswer(s, card('sol-02'), false, { today: T0 }).xp, 2);
  s.cards['sol-05'] = { b: 3, d: T0, n: 3, c: 3, w: 0, t: 1 };
  const r = C.recordAnswer(s, card('sol-05'), true, { today: T0 });
  assert.equal(r.mastered, true); assert.equal(r.xp, 30);
});

test('levels follow elements and Krypton is reachable', () => {
  assert.equal(C.levelForXp(0), 1);
  assert.equal(C.levelForXp(35), 2);
  assert.equal(C.levelForXp(C.xpForLevel(36)), 36);
  assert.equal(C.levelForXp(C.xpForLevel(36) - 1), 35);
});

test('daily queue: due first, new limited, interleaved, round-robin decks', () => {
  const s = C.newState();
  let q = C.buildQueue(s, cards, T0);
  assert.equal(q.length, 10);
  assert.equal(new Set(q.map((c) => c.deck)).size, Math.min(10, decks.length));
  for (const c of q.slice(0, 4)) C.recordAnswer(s, c, true, { today: T0 });
  q = C.buildQueue(s, cards, T0);
  assert.equal(q.length, 6); // 10 new per day minus 4 seen
  q = C.buildQueue(s, cards, C.addDays(T0, 3));
  assert.equal(q.filter((c) => s.cards[c.id]).length, 4); // the 4 are due on day 3
});

test('streak: goal, freeze covers one missed day, two misses break it', () => {
  const s = C.newState();
  const play = (day, n = DAILY_GOAL) => { C.refreshDay(s, day, 50); for (let i = 0; i < n; i++) { C.recordAnswer(s, cards[i], true, { today: day, mode: 'cram' }); C.checkGoal(s, day); } };
  play('2026-12-01'); play('2026-12-02');
  assert.equal(s.streak.count, 2);
  const f = s.streak.freezes;
  play('2026-12-04'); // missed the 3rd
  assert.equal(s.streak.count, 3); assert.equal(s.streak.freezes, f - 1);
  assert.ok(s.streak.frozen.includes('2026-12-03'));
  C.refreshDay(s, '2026-12-08', 50);
  assert.equal(C.streakView(s, '2026-12-08').count, 0);
  play('2026-12-08'); assert.equal(s.streak.count, 1);
  assert.equal(s.streak.best, 3);
});

test('rest day (nothing due) keeps the streak', () => {
  const s = C.newState();
  C.refreshDay(s, T0, 20); for (let i = 0; i < DAILY_GOAL; i++) { C.recordAnswer(s, cards[i], true, { today: T0, mode: 'cram' }); C.checkGoal(s, T0); }
  C.refreshDay(s, C.addDays(T0, 1), 0);
  assert.equal(s.streak.count, 2);
});

test('goal awards +50 once', () => {
  const s = C.newState(); C.refreshDay(s, T0, 30);
  let hits = 0;
  for (let i = 0; i < 15; i++) { C.recordAnswer(s, cards[i], true, { today: T0 }); if (C.checkGoal(s, T0)) hits++; }
  assert.equal(hits, 1);
});

test('merge keeps the newest answer per card and never loses XP or badges', () => {
  const a = C.newState(), b = C.newState();
  C.recordAnswer(a, card('sol-01'), true, { today: T0, now: 1000 });
  C.recordAnswer(b, card('sol-01'), false, { today: T0, now: 2000 });
  C.recordAnswer(b, card('sol-02'), true, { today: T0, now: 2000 });
  a.badges.first = 500; b.badges.s3 = 900; a.xp = 999;
  a.updatedAt = 3000; b.updatedAt = 2000;
  const m = C.mergeStates(a, b);
  assert.equal(m.cards['sol-01'].w, 1);
  assert.ok(m.cards['sol-02']);
  assert.equal(m.xp, 999);
  assert.deepEqual(Object.keys(m.badges).sort(), ['first', 's3']);
  assert.equal(C.mergeStates(a, null).xp, 999);
});

test('reset (newer epoch) wins a merge in both directions, even against newer progress', () => {
  const old = C.newState(); C.recordAnswer(old, card('sol-01'), true, { today: T0 }); old.xp = 5000; old.badges.first = 1; old.updatedAt = 9e12;
  const fresh = C.newState(); fresh.epoch = 1000; fresh.updatedAt = 2000;
  for (const m of [C.mergeStates(old, fresh), C.mergeStates(fresh, old)]) {
    assert.equal(m.xp, 0); assert.deepEqual(m.cards, {}); assert.deepEqual(m.badges, {}); assert.equal(m.epoch, 1000);
  }
});

test('typed answers ignore case, spaces, super/subscripts and degree signs', () => {
  const cr = card('ec-04');
  for (const ok of ['[Ar] 4s¹ 3d⁵', '[ar]4s13d5', '[Ar] 3d5 4s1']) assert.ok(C.checkTyped(cr, ok), ok);
  assert.ok(!C.checkTyped(cr, '[Ar] 4s2 3d4'));
  assert.ok(C.checkTyped(card('vs-13'), '104.5°'));
  assert.ok(C.checkTyped(card('fg-15'), 'CₙH₂ₙ₊₁OH'));
  assert.ok(C.checkTyped(card('sa-14'), 'hf'));
  assert.ok(!C.checkTyped(card('sa-14'), ''));
});

test('mastery medals', () => {
  const s = C.newState(); const deck = cards.filter((c) => c.topic === 'R3.2');
  assert.equal(C.topicMastery(s, cards, 'R3.2').medal, null);
  for (const c of deck) s.cards[c.id] = { b: 2, d: T0, n: 1, c: 1, w: 0, t: 1 };
  assert.equal(C.topicMastery(s, cards, 'R3.2').medal, 'silver');
  for (const c of deck) s.cards[c.id].b = 4;
  assert.equal(C.topicMastery(s, cards, 'R3.2').medal, 'gold');
  const got = C.checkBadges(s, cards, decks).map((b) => b.id);
  assert.ok(got.includes('deck-R3-2-Reactivity-Trends'));
});

test('bosses unlock after 80% of a world is seen', () => {
  const s = C.newState();
  const { WORLDS } = { WORLDS: [{ id: 'S2', topics: [['S2.1'], ['S2.2'], ['S2.3'], ['S2.4']] }] };
  assert.ok(C.bossInfo(s, cards, WORLDS[0]).locked);
  for (const c of cards.filter((c) => ['S2.1', 'S2.2'].includes(c.topic))) s.cards[c.id] = { b: 1, d: T0, n: 1, c: 1, w: 0, t: 1 };
  assert.equal(C.bossInfo(s, cards, WORLDS[0]).locked, null);
});

test('card bank sanity', () => {
  assert.ok(cards.length >= 100);
  for (const c of cards) {
    if (c.type === 'mcq') assert.equal(c.options.filter((o) => o.ok).length, 1, c.id);
    assert.match(c.topic, /^[SR][123]\.\d$/, c.id);
  }
});

console.log(process.exitCode ? `✗ some tests failed (${passed} passed)` : `✓ all ${passed} tests passed`);
