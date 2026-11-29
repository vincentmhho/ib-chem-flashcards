// Pure game + spaced-repetition logic. No DOM, so it runs in Node tests and in both pages.
import { INTERVALS, MAX_BOX, DAILY_GOAL, NEW_PER_DAY_DEFAULT, EXAM_DATE, WORLDS, BOSS } from './config.js';

// ---------- dates (local calendar days as 'YYYY-MM-DD') ----------
export function dayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function parseDay(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(k, n) { const d = parseDay(k); d.setDate(d.getDate() + n); return dayKey(d); }
export function diffDays(a, b) { return Math.round((parseDay(b) - parseDay(a)) / 86400000); } // b − a
export function weekKey(k) { const d = parseDay(k); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayKey(d); }
export function daysToExam(today) { return diffDays(today, EXAM_DATE); }

// ---------- state ----------
export function newState() {
  return {
    v: 1, nickname: '', createdAt: Date.now(), updatedAt: 0,
    epoch: 0,           // set to the reset time by "Reset all progress"; a newer epoch always wins a merge
    xp: 0,
    cards: {},          // id -> { b: box, d: due day, n: seen, c: correct, w: wrong, t: last ts }
    log: {},            // day -> { r: answers, c: correct, n: new, x: xp, s: seconds, g: goal met, q0: queue at first open }
    streak: { count: 0, best: 0, last: null, freezes: 1, week: null, frozen: [] },
    badges: {},         // id -> ts earned
    bosses: {},         // worldId -> { plays, wins, best, flawless, last }
    stats: { reviews: 0, correct: 0, traps: 0, bestCombo: 0, mastered: 0 },
    settings: { newPerDay: NEW_PER_DAY_DEFAULT, sound: true },
  };
}
export function normalizeState(s) {
  const base = newState();
  if (!s || typeof s !== 'object') return base;
  const out = { ...base, ...s };
  for (const k of ['streak', 'stats', 'settings']) out[k] = { ...base[k], ...(s[k] || {}) };
  for (const k of ['cards', 'log', 'badges', 'bosses']) out[k] = { ...(s[k] || {}) };
  if (!Array.isArray(out.streak.frozen)) out.streak.frozen = [];
  return out;
}
const clone = (o) => JSON.parse(JSON.stringify(o));

// Merge two copies of the same student's progress (e.g. phone vs cloud). Nothing earned is ever lost.
export function mergeStates(a, b) {
  if (!a) return b ? normalizeState(b) : null;
  if (!b) return normalizeState(a);
  const A = normalizeState(a), B = normalizeState(b);
  if ((A.epoch || 0) !== (B.epoch || 0)) return clone((A.epoch || 0) > (B.epoch || 0) ? A : B); // a reset discards older progress everywhere
  const newer = A.updatedAt >= B.updatedAt ? A : B;
  const older = newer === A ? B : A;
  const m = clone(newer);
  for (const [id, o] of Object.entries(older.cards)) { const n = m.cards[id]; if (!n || (o.t || 0) > (n.t || 0)) m.cards[id] = o; }
  for (const [day, o] of Object.entries(older.log)) { const n = m.log[day]; if (!n || (o.r || 0) > (n.r || 0) || (o.g && !n.g && (o.r || 0) >= (n.r || 0))) m.log[day] = o; }
  m.xp = Math.max(A.xp, B.xp);
  for (const k of Object.keys(m.stats)) m.stats[k] = Math.max(A.stats[k] || 0, B.stats[k] || 0);
  for (const [id, ts] of Object.entries(older.badges)) m.badges[id] = Math.min(ts, m.badges[id] ?? Infinity);
  for (const [w, o] of Object.entries(older.bosses)) { const n = m.bosses[w]; if (!n || (o.plays || 0) > (n.plays || 0)) m.bosses[w] = o; }
  const sa = A.streak, sb = B.streak;
  const pick = (sa.last || '') > (sb.last || '') ? sa : (sb.last || '') > (sa.last || '') ? sb : (sa.count >= sb.count ? sa : sb);
  m.streak = clone(pick);
  m.streak.best = Math.max(sa.best, sb.best);
  if (!m.nickname) m.nickname = older.nickname;
  m.createdAt = Math.min(A.createdAt || Date.now(), B.createdAt || Date.now());
  m.updatedAt = Math.max(A.updatedAt, B.updatedAt);
  return m;
}

// ---------- levels (Level n = element Z = n) ----------
export const XP_PER_LEVEL_SQ = 35; // XP needed to reach level n = 35·(n−1)²  → Krypton (36) ≈ 43k XP ≈ a steady 5 months
export function levelForXp(xp) { return Math.min(118, Math.floor(Math.sqrt(Math.max(0, xp) / XP_PER_LEVEL_SQ)) + 1); }
export function xpForLevel(n) { return XP_PER_LEVEL_SQ * (n - 1) ** 2; }
export function levelProgress(xp) {
  const lv = levelForXp(xp), lo = xpForLevel(lv), hi = xpForLevel(lv + 1);
  return { level: lv, into: xp - lo, need: hi - lo, pct: (xp - lo) / (hi - lo) };
}

// ---------- typed-answer normalisation ----------
const SUPSUB = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-',
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', '₊': '+', '₋': '-', 'ₙ': 'n',
  '–': '-', '—': '-', '−': '-' };
export function normAnswer(s) {
  return String(s ?? '').toLowerCase()
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉₊₋ₙ–—−]/g, (ch) => SUPSUB[ch])
    .replace(/degrees?|°/g, '')
    .replace(/[\s.,;'"`]/g, '');
}
export function checkTyped(card, input) {
  const n = normAnswer(input);
  return n.length > 0 && card.answers.some((a) => normAnswer(a) === n);
}

// ---------- Leitner scheduling ----------
export function intervalFor(box, today) {
  let i = INTERVALS[Math.min(box, INTERVALS.length - 1)];
  const toExam = daysToExam(today);
  if (toExam > 4) i = Math.min(i, toExam - 3); // make sure every card gets one last look just before the exam
  return Math.max(1, i);
}
export const isTrap = (card) => card.tags?.includes('trap');
export const autoGraded = (card) => card.type === 'mcq' || card.type === 'tf' || card.type === 'type';

function dayLog(state, today) {
  return (state.log[today] ||= { r: 0, c: 0, n: 0, x: 0, s: 0, g: false });
}

/**
 * Record one answer. mode: 'review' (normal spaced review), 'relearn' (second try in the same round),
 * 'cram' (extra practice, can't promote) or 'boss'.
 * Returns { xp, isNew, mastered, prevBox, box }.
 */
export function recordAnswer(state, card, correct, { today, mode = 'review', seconds = 0, now = Date.now() } = {}) {
  let cs = state.cards[card.id];
  const isNew = !cs;
  if (!cs) cs = state.cards[card.id] = { b: 0, d: today, n: 0, c: 0, w: 0, t: 0 };
  const wasDue = isNew || cs.d <= today;
  const prevBox = cs.b;
  cs.n++; cs.t = now;
  if (correct) cs.c++; else cs.w++;

  if (!correct) { cs.b = 0; cs.d = addDays(today, 1); }
  else if (mode === 'review' && wasDue) {
    cs.b = isNew ? 1 : Math.min(cs.b + 1, MAX_BOX);
    cs.d = addDays(today, intervalFor(cs.b, today));
  }

  let xp = 0;
  if (mode === 'relearn') xp = correct ? 2 : 0;
  else if (mode === 'boss') xp = 0;
  else if (correct) xp = 10 + (isTrap(card) ? 5 : 0) + (isNew ? 5 : 0);
  else xp = 2; // effort still counts
  const mastered = correct && prevBox === MAX_BOX - 1 && cs.b === MAX_BOX;
  if (mastered) { xp += 20; state.stats.mastered++; }

  const L = dayLog(state, today);
  L.r++; if (correct) L.c++; if (isNew) L.n++;
  L.s += Math.min(Math.max(0, seconds), 120);
  L.x += xp;
  state.stats.reviews++;
  if (correct) state.stats.correct++;
  if (correct && isTrap(card) && mode !== 'relearn') state.stats.traps++;
  state.xp += xp;
  state.updatedAt = now;
  return { xp, isNew, mastered, prevBox, box: cs.b };
}

export function addXp(state, today, xp) {
  state.xp += xp; dayLog(state, today).x += xp; state.updatedAt = Date.now();
}

// ---------- daily queue ----------
function roundRobin(cards) {
  const byDeck = new Map();
  for (const c of cards) { if (!byDeck.has(c.deck)) byDeck.set(c.deck, []); byDeck.get(c.deck).push(c); }
  const lists = [...byDeck.values()], out = [];
  for (let i = 0; out.length < cards.length; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}
export function buildQueue(state, cards, today, { topic = null } = {}) {
  const due = [], fresh = [];
  for (const c of cards) {
    if (topic && c.topic !== topic) continue;
    const cs = state.cards[c.id];
    if (!cs) fresh.push(c); else if (cs.d <= today) due.push(c);
  }
  due.sort((a, b) => state.cards[a.id].d.localeCompare(state.cards[b.id].d) || state.cards[a.id].b - state.cards[b.id].b);
  const newLeft = topic ? fresh.length : Math.max(0, (state.settings.newPerDay ?? NEW_PER_DAY_DEFAULT) - (state.log[today]?.n || 0));
  const picks = roundRobin(fresh).slice(0, newLeft);
  const out = []; let i = 0, j = 0;
  while (i < due.length || j < picks.length) { // two reviews, then one new card
    if (i < due.length) out.push(due[i++]);
    if (i < due.length) out.push(due[i++]);
    if (j < picks.length) out.push(picks[j++]);
  }
  return out;
}
export function weakCards(state, cards, limit = 15) {
  return cards.filter((c) => state.cards[c.id]?.w > 0)
    .map((c) => { const s = state.cards[c.id]; return { c, score: s.w / s.n + s.w * 0.05 + (MAX_BOX - s.b) * 0.05 }; })
    .sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.c);
}

// ---------- streak + daily goal ----------
export function refreshDay(state, today, queueSize) {
  const s = state.streak;
  const wk = weekKey(today);
  if (s.week !== wk) { // one streak freeze per week, banked up to 2
    if (s.week) s.freezes = Math.min(2, s.freezes + Math.max(1, Math.round(diffDays(s.week, wk) / 7)));
    s.week = wk;
  }
  if (s.last && diffDays(s.last, today) - 1 > s.freezes) s.count = 0;
  const L = dayLog(state, today);
  if (L.q0 === undefined) L.q0 = queueSize;
  if (!L.g && L.q0 === 0) { L.g = true; L.rest = true; completeDay(state, today); } // nothing due: rest day keeps the streak
}
export function dailyGoal(state, today) {
  const q0 = state.log[today]?.q0;
  return Math.max(1, Math.min(DAILY_GOAL, q0 ?? DAILY_GOAL));
}
function completeDay(state, today) {
  const s = state.streak;
  if (s.last === today) return;
  if (!s.last) s.count = 1;
  else {
    const gap = diffDays(s.last, today);
    if (gap === 1) s.count++;
    else if (gap - 1 <= s.freezes) {
      for (let i = 1; i < gap; i++) s.frozen.push(addDays(s.last, i));
      s.frozen = s.frozen.slice(-60);
      s.freezes -= gap - 1; s.count++;
    } else s.count = 1;
  }
  s.last = today; s.best = Math.max(s.best, s.count);
}
/** Call after every answer. Returns true the moment today's goal is reached. */
export function checkGoal(state, today) {
  const L = dayLog(state, today);
  if (L.g || L.r < dailyGoal(state, today)) return false;
  L.g = true; completeDay(state, today); addXp(state, today, 50);
  return true;
}
export function streakView(state, today) {
  const s = state.streak;
  if (!s.last) return { count: 0, doneToday: false, atRisk: false, freezes: s.freezes };
  const gap = diffDays(s.last, today);
  const alive = gap - 1 <= s.freezes;
  return { count: alive ? s.count : 0, doneToday: gap === 0, atRisk: alive && gap >= 1, freezes: s.freezes, willFreeze: alive && gap >= 2 ? gap - 1 : 0 };
}

// ---------- mastery ----------
export function mastery(state, list) {
  if (!list.length) return null;
  let seen = 0, sum = 0, minB = MAX_BOX;
  for (const c of list) {
    const cs = state.cards[c.id];
    if (cs) { seen++; sum += Math.min(cs.b, MAX_BOX); minB = Math.min(minB, cs.b); } else minB = -1;
  }
  const medal = seen === list.length ? (minB >= MAX_BOX ? 'gold' : minB >= 2 ? 'silver' : 'bronze') : null;
  return { n: list.length, seen, pct: sum / (MAX_BOX * list.length), medal };
}
export const topicMastery = (state, cards, topic) => mastery(state, cards.filter((c) => c.topic === topic));
export const deckMastery = (state, cards, deckId) => mastery(state, cards.filter((c) => c.deck === deckId));
export function examReadiness(state, cards) { const m = mastery(state, cards); return m ? m.pct : 0; }

// ---------- bosses ----------
export function worldOf(topic) { return WORLDS.find((w) => w.topics.some(([t]) => t === topic)); }
export function bossInfo(state, cards, world) {
  const ids = new Set(world.topics.map(([t]) => t));
  const all = cards.filter((c) => ids.has(c.topic));
  const pool = all.filter(autoGraded);
  const seen = all.filter((c) => state.cards[c.id]).length;
  const need = Math.ceil(all.length * 0.8);
  let locked = null;
  if (pool.length < 8) locked = all.length ? 'More cards coming soon' : 'No cards yet';
  else if (seen < need) locked = `Study ${need - seen} more card${need - seen === 1 ? '' : 's'} in this world to unlock`;
  return { pool, total: all.length, seen, locked, record: state.bosses[world.id] || null };
}
export function bossReward(win, heartsLeft, firstWin) {
  if (!win) return 20;
  return 150 + (heartsLeft === BOSS.hearts ? 50 : 0) + (firstWin ? 100 : 0);
}

// ---------- badges ----------
export function badgeList(decks) {
  const B = [
    { id: 'first', icon: '🧫', name: 'First Reaction', desc: 'Answer your first card', test: (s) => s.stats.reviews >= 1 },
    { id: 'r100', icon: '💯', name: 'Centurion', desc: 'Answer 100 cards', test: (s) => s.stats.reviews >= 100 },
    { id: 'r500', icon: '⚡', name: 'Catalyst', desc: 'Answer 500 cards', test: (s) => s.stats.reviews >= 500 },
    { id: 'r1000', icon: '🔗', name: 'Chain Reaction', desc: 'Answer 1,000 cards', test: (s) => s.stats.reviews >= 1000 },
    { id: 'r2500', icon: '🧮', name: 'Avogadro', desc: 'Answer 2,500 cards', test: (s) => s.stats.reviews >= 2500 },
    { id: 's3', icon: '✨', name: 'Spark', desc: '3-day streak', test: (s) => s.streak.best >= 3 },
    { id: 's7', icon: '🔥', name: 'Bunsen Burner', desc: '7-day streak', test: (s) => s.streak.best >= 7 },
    { id: 's14', icon: '🌋', name: 'Thermite', desc: '14-day streak', test: (s) => s.streak.best >= 14 },
    { id: 's30', icon: '☀️', name: 'Fusion', desc: '30-day streak', test: (s) => s.streak.best >= 30 },
    { id: 's60', icon: '🌟', name: 'Supernova', desc: '60-day streak', test: (s) => s.streak.best >= 60 },
    { id: 't10', icon: '⚠️', name: 'Trap Spotter', desc: 'Dodge 10 trap cards', test: (s) => s.stats.traps >= 10 },
    { id: 't50', icon: '🪤', name: 'Trap Master', desc: 'Dodge 50 trap cards', test: (s) => s.stats.traps >= 50 },
    { id: 'c10', icon: '🎯', name: 'Combo ×10', desc: '10 correct in a row', test: (s) => s.stats.bestCombo >= 10 },
    { id: 'c25', icon: '🚀', name: 'Combo ×25', desc: '25 correct in a row', test: (s) => s.stats.bestCombo >= 25 },
    { id: 'm25', icon: '🏅', name: 'Long-Term Memory', desc: 'Master 25 cards (box 4)', test: (s) => s.stats.mastered >= 25 },
    { id: 'm100', icon: '🧠', name: 'Total Recall', desc: 'Master 100 cards', test: (s) => s.stats.mastered >= 100 },
    { id: 'boss1', icon: '⚔️', name: 'Boss Slayer', desc: 'Defeat any boss', test: (s) => Object.values(s.bosses).some((b) => b.wins > 0) },
    { id: 'flawless', icon: '🛡️', name: 'Flawless', desc: 'Defeat a boss without losing a heart', test: (s) => Object.values(s.bosses).some((b) => b.flawless) },
    { id: 'bossall', icon: '👑', name: 'World Conqueror', desc: 'Defeat all six bosses', test: (s) => WORLDS.every((w) => s.bosses[w.id]?.wins > 0) },
    { id: 'lv6', icon: '🪨', name: 'Carbon Based', desc: 'Reach Level 6 (Carbon)', test: (s) => levelForXp(s.xp) >= 6 },
    { id: 'lv26', icon: '🔩', name: 'Iron Will', desc: 'Reach Level 26 (Iron)', test: (s) => levelForXp(s.xp) >= 26 },
    { id: 'lv36', icon: '💎', name: 'Krypton Champion', desc: 'Reach Level 36 (Krypton)', test: (s) => levelForXp(s.xp) >= 36 },
  ];
  const deckBadges = decks.map((d) => ({ id: `deck-${d.id}`, icon: d.icon || '🏆', name: d.badge || `${d.name} Master`, desc: `Get every ${d.name} card to gold`, deck: d.id }));
  return [...deckBadges, ...B];
}
/** Awards any newly earned badges; returns them. */
export function checkBadges(state, cards, decks) {
  const earned = [];
  for (const b of badgeList(decks)) {
    if (state.badges[b.id]) continue;
    const ok = b.deck ? deckMastery(state, cards, b.deck)?.medal === 'gold' : b.test(state);
    if (ok) { state.badges[b.id] = Date.now(); earned.push(b); }
  }
  return earned;
}

// ---------- helpers ----------
export function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
