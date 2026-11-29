import * as C from './core.js';
import { WORLDS, SESSION_SIZE, BOSS, PARENT_UID, EXAM_DATE, APP_NAME } from './config.js';
import { elementForLevel } from './elements.js';
import { VERSION } from './version.js';
import { sfx, setSound, unlockAudio, confetti, floater, toast } from './fx.js';
import * as sync from './sync.js';

const $ = (s, r = document) => r.querySelector(s);
const root = $('#app');
const params = new URLSearchParams(location.search);
const LOCAL = params.has('local');      // dev/offline mode: no Firebase
const DEMO = params.has('demo');        // seed fake progress (with ?local) for previews

let DATA = { decks: [], cards: [] };
const CARDS = new Map(), DECKS = new Map();
let uid = null, state = null;
let tab = 'home', screen = null;        // screen: 'login' | 'onboard' | 'session' | 'summary' | 'boss' | 'bossEnd'
let session = null, boss = null, sheet = null, loginMsg = '', busy = false, resetOpen = false;
let syncStatus = LOCAL ? 'local' : 'offline', lastSynced = null;
let pulled = LOCAL; // never upload before we've merged with the cloud copy (protects resets and other devices' progress)
let updateWorker = null, updateRequested = false;
const celebrations = [];
const today = () => C.dayKey();

// ---------- utils ----------
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const MEDAL = { gold: '🥇', silver: '🥈', bronze: '🥉' };
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
const LS = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const topicName = (code) => { for (const w of WORLDS) for (const [t, n] of w.topics) if (t === code) return n; return code; };
const deckName = (card) => DECKS.get(card.deck)?.name || card.topic;

// ---------- persistence + sync ----------
let pushTimer = null;
function save() {
  state.updatedAt = Date.now();
  LS.set('cq.state.' + uid, state);
  if (!LOCAL) { clearTimeout(pushTimer); syncStatus = 'saving'; updateSyncDot(); pushTimer = setTimeout(pushNow, 4000); }
}
async function pushNow() {
  clearTimeout(pushTimer);
  if (LOCAL || !uid || !state) return;
  if (!pulled) return pullAndMerge();
  try {
    syncStatus = 'saving'; updateSyncDot();
    // Merge with the cloud copy before writing, so a reset (or another device's progress) is never overwritten.
    const remote = await withTimeout(sync.pullState(uid), 12000);
    const merged = C.mergeStates(state, remote);
    if (merged.epoch !== state.epoch) { state = merged; LS.set('cq.state.' + uid, state); if (!screen) render(); }
    else { state = merged; LS.set('cq.state.' + uid, state); }
    await withTimeout(sync.pushState(uid, state, VERSION), 15000);
    syncStatus = 'synced'; lastSynced = Date.now();
  } catch (e) {
    console.warn('sync push failed', e);
    syncStatus = navigator.onLine === false || e.message === 'timeout' ? 'offline' : 'error';
  }
  updateSyncDot();
}
async function pullAndMerge() {
  try {
    const remote = await withTimeout(sync.pullState(uid), 12000);
    state = C.mergeStates(state, remote) || C.newState();
    LS.set('cq.state.' + uid, state);
    pulled = true;
    syncStatus = 'synced'; lastSynced = Date.now();
    if (!screen) render();
    await pushNow();
  } catch (e) {
    console.warn('sync pull failed', e);
    syncStatus = navigator.onLine === false || e.message === 'timeout' ? 'offline' : 'error';
    updateSyncDot();
  }
}
function updateSyncDot() {
  const el = $('.sync-dot'); if (el) { el.dataset.s = syncStatus; el.title = syncLabel(); }
  const lbl = $('#sync-label'); if (lbl) lbl.textContent = syncLabel();
}
function syncLabel() {
  return { synced: 'Synced ✓', saving: 'Saving…', offline: 'Offline: progress saved on this phone, will sync later', error: 'Sync problem: progress saved on this phone', local: 'Local test mode (not synced)' }[syncStatus];
}

// ---------- boot ----------
async function boot() {
  registerSW();
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
  DATA = await fetch('data/cards.json').then((r) => r.json());
  for (const d of DATA.decks) DECKS.set(d.id, d);
  for (const c of DATA.cards) CARDS.set(c.id, c);

  if (LOCAL) {
    uid = 'local';
    state = C.normalizeState(LS.get('cq.state.local'));
    if (DEMO && !state.stats.reviews) seedDemo();
    if (!state.nickname) state.nickname = 'Tester';
    return startApp();
  }
  const saved = LS.get('cq.uid');
  if (saved) {
    uid = saved;
    state = C.normalizeState(LS.get('cq.state.' + uid));
    if (!state.nickname) { screen = 'onboard'; render(); } else startApp();
    sync.currentUser().then((u) => {
      if (!u) { loginMsg = 'Please sign in again to keep syncing.'; screen = 'login'; render(); }
      else pullAndMerge();
    }).catch(() => { syncStatus = 'offline'; updateSyncDot(); });
  } else {
    screen = 'login'; render();
  }
}

function startApp() {
  setSound(state.settings.sound);
  screen = null;
  dayRollover();
  render();
  const v = params.get('view'); // preview helper: ?local&demo&view=session|map|badges|me|boss-S2
  if (v === 'session') startSession('review');
  else if (v?.startsWith('boss-')) startBoss(v.slice(5));
  else if (['map', 'badges', 'me'].includes(v)) { tab = v; render(); }
}
let lastDay = null;
function dayRollover() {
  const t = today();
  if (lastDay === t) return;
  lastDay = t;
  C.refreshDay(state, t, C.buildQueue(state, DATA.cards, t).length);
  LS.set('cq.state.' + uid, state);
}
addEventListener('online', () => { if (state && uid && !LOCAL) (pulled ? pushNow() : pullAndMerge()); });
document.addEventListener('visibilitychange', () => {
  if (!state) return;
  if (document.visibilityState === 'hidden') { LS.set('cq.state.' + uid, state); pushNow(); }
  else { if (!pulled && uid) pullAndMerge(); const before = lastDay; dayRollover(); if (before !== lastDay && !screen) render(); swReg?.update().catch(() => {}); }
});

// ---------- service worker updates ----------
let swReg = null;
function registerSW() {
  if (!('serviceWorker' in navigator) || params.has('nosw')) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    swReg = reg;
    const watch = (w) => w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w); });
    if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => watch(reg.installing));
  }).catch((e) => console.warn('SW registration failed', e));
  // Reload only when the user tapped "update". The first install also fires controllerchange
  // (clients.claim), and reloading then would wipe a half-typed sign-in form.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (updateRequested) { updateRequested = false; location.reload(); } });
}
function offerUpdate(w) { updateWorker = w; if (!screen) render(); }

// ---------- rendering ----------
function render() {
  if (screen === 'login') return renderLogin();
  if (screen === 'onboard') return renderOnboard();
  if (screen === 'session') return renderSession();
  if (screen === 'summary') return renderSummary();
  if (screen === 'boss') return renderBoss();
  if (screen === 'bossEnd') return renderBossEnd();
  const views = { home: viewHome, map: viewMap, badges: viewBadges, me: viewMe };
  root.innerHTML = `
    <div class="shell">
      ${header()}
      <main class="view view-${tab}">${views[tab]()}</main>
      <nav class="tabs">
        ${[['home', '🏠', 'Home'], ['map', '🗺️', 'Map'], ['badges', '🏆', 'Badges'], ['me', '👤', 'Me']].map(([id, ic, label]) =>
          `<button data-act="tab" data-tab="${id}" class="${tab === id ? 'on' : ''}"><span>${ic}</span>${label}</button>`).join('')}
      </nav>
    </div>
    ${sheet ? renderSheet() : ''}`;
}

function elementTile(level, big = false) {
  const el = elementForLevel(level);
  return `<div class="tile ${big ? 'big' : ''}"><span class="z">${el.z}</span><span class="sym">${el.sym}</span><span class="nm">${el.name}</span></div>`;
}
function header() {
  const lp = C.levelProgress(state.xp);
  const sv = C.streakView(state, today());
  return `<header class="top">
    ${elementTile(lp.level)}
    <div class="who">
      <div class="name">${esc(state.nickname)} <span class="sync-dot" data-s="${syncStatus}" title="${esc(syncLabel())}"></span></div>
      <div class="lvl">Level ${lp.level} · ${elementForLevel(lp.level).name}</div>
      <div class="xpbar"><i style="width:${(lp.pct * 100).toFixed(1)}%"></i></div>
      <div class="xptext">${lp.into.toLocaleString()} / ${lp.need.toLocaleString()} XP</div>
    </div>
    <div class="streak ${sv.doneToday ? 'done' : sv.atRisk ? 'risk' : ''}" title="Day streak">
      <span class="flame">🔥</span><b>${sv.count}</b>
      <small>${'🧊'.repeat(sv.freezes)}</small>
    </div>
  </header>`;
}

function ring(value, max, label) {
  const r = 34, c = 2 * Math.PI * r, p = Math.min(1, value / max);
  return `<svg class="ring" viewBox="0 0 80 80" aria-label="${esc(label)}">
    <circle cx="40" cy="40" r="${r}" class="track"/>
    <circle cx="40" cy="40" r="${r}" class="fill" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p)}"/>
    <text x="40" y="38" class="big">${Math.min(value, max)}</text><text x="40" y="54" class="small">of ${max}</text>
  </svg>`;
}

function viewHome() {
  const t = today();
  const q = C.buildQueue(state, DATA.cards, t);
  const L = state.log[t] || { r: 0, c: 0, x: 0 };
  const goal = C.dailyGoal(state, t);
  const sv = C.streakView(state, t);
  const due = q.filter((c) => state.cards[c.id]).length, fresh = q.length - due;
  const days = C.daysToExam(t);
  const ready = Math.round(C.examReadiness(state, DATA.cards) * 100);
  const weak = C.weakCards(state, DATA.cards);
  const bossesReady = WORLDS.map((w) => ({ w, info: C.bossInfo(state, DATA.cards, w) })).filter((x) => !x.info.locked);
  const nextDue = Object.values(state.cards).map((s) => s.d).filter((d) => d > t).sort()[0];
  let html = '';
  if (updateWorker) html += `<button class="banner update" data-act="update">✨ New cards and features are ready. Tap to update.</button>`;
  if (sv.atRisk && !sv.doneToday && L.r < goal) {
    html += `<div class="banner risk">🔥 Keep your <b>${sv.count}-day</b> streak alive: ${plural(goal - L.r, 'more card')} today.${sv.willFreeze ? ` 🧊 A freeze will cover the missed day${sv.willFreeze > 1 ? 's' : ''}.` : ''}</div>`;
  }
  html += `<section class="panel quest">
    <div class="quest-l">${ring(L.r, goal, 'Daily goal')}<div class="cap">${L.g ? 'Goal done ✓' : 'Daily goal'}</div></div>
    <div class="quest-r">
      <h2>Daily Quest</h2>
      ${q.length ? `<p><b>${due}</b> review${due === 1 ? '' : 's'} · <b>${fresh}</b> new card${fresh === 1 ? '' : 's'}</p>
        <button class="btn primary big" data-act="start">▶ Start round <small>(${Math.min(q.length, SESSION_SIZE)})</small></button>`
      : `<p>All caught up! 🎉${nextDue ? `<br><span class="muted">Next reviews: ${fmtDay(nextDue)}</span>` : ''}</p>`}
    </div>
  </section>`;
  html += `<section class="panel countdown">
    <div><div class="kpi">${days > 0 ? days : 0}</div><div class="muted">days to exams</div></div>
    <div><div class="kpi">${ready}%</div><div class="muted">deck mastery</div></div>
    <div><div class="kpi">${L.x || 0}</div><div class="muted">XP today</div></div>
  </section>`;
  if (bossesReady.length) {
    html += `<section class="panel"><h3>⚔️ Bosses ready to fight</h3><div class="boss-row">${bossesReady.map(({ w, info }) =>
      `<button class="boss-chip" data-act="boss" data-world="${w.id}" style="--wc:${w.color}"><span>${w.boss.emoji}</span><b>${esc(w.boss.name)}</b><small>${info.record?.wins ? '✓ defeated' : w.name}</small></button>`).join('')}</div></section>`;
  }
  if (weak.length) {
    html += `<section class="panel"><h3>🎯 Weak spots</h3>
      <ul class="weak">${weak.slice(0, 3).map((c) => `<li>${md(c.q).replace(/<br>.*/, '')}</li>`).join('')}</ul>
      <button class="btn" data-act="weak">Practise ${plural(Math.min(weak.length, 15), 'weak card')}</button>
      <p class="muted small">Extra practice doesn't change the review schedule, except that misses come back tomorrow.</p></section>`;
  }
  return html;
}
function fmtDay(k) {
  const d = C.diffDays(today(), k);
  if (d === 1) return 'tomorrow';
  return C.parseDay(k).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function viewMap() {
  return `<p class="lead">Each subtopic earns 🥉 when every card is seen, 🥈 when all are in box 2+, and 🥇 when all reach box 4 (long-term memory).</p>` +
    WORLDS.map((w) => {
      const info = C.bossInfo(state, DATA.cards, w);
      const rows = w.topics.map(([code, name]) => {
        const m = C.topicMastery(state, DATA.cards, code);
        if (!m) return `<div class="topic empty"><span class="code">${code}</span><span class="tname">${esc(name)}</span><span class="soon">Coming soon</span></div>`;
        return `<button class="topic" data-act="topic" data-topic="${code}">
          <span class="code">${code}</span>
          <span class="tname">${esc(name)}<span class="bar"><i style="width:${(m.pct * 100).toFixed(0)}%"></i></span></span>
          <span class="medal">${m.medal ? MEDAL[m.medal] : `<small>${m.seen}/${m.n}</small>`}</span>
        </button>`;
      }).join('');
      return `<section class="world" style="--wc:${w.color}">
        <div class="whead"><div><div class="wname">${w.name}</div><div class="wtitle">${esc(w.title)}</div></div></div>
        ${rows}
        <button class="bossbtn ${info.locked ? 'locked' : ''}" data-act="boss" data-world="${w.id}" ${info.locked ? 'disabled' : ''}>
          <span class="bemoji">${info.locked ? '🔒' : w.boss.emoji}</span>
          <span><b>${esc(w.boss.name)}</b><small>${info.locked ? esc(info.locked) : info.record?.wins ? `Defeated ${plural(info.record.wins, 'time')} · best ${info.record.best}/${BOSS.questions}` : 'Boss battle ready!'}</small></span>
        </button>
      </section>`;
    }).join('');
}

function viewBadges() {
  const list = C.badgeList(DATA.decks);
  const got = list.filter((b) => state.badges[b.id]).length;
  return `<p class="lead"><b>${got}</b> of ${list.length} badges earned</p><div class="badges">${list.map((b) => {
    const ts = state.badges[b.id];
    return `<div class="badge ${ts ? 'got' : ''}"><div class="bicon">${b.icon}</div><div class="bname">${esc(b.name)}</div><div class="bdesc">${ts ? 'Earned ' + new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : esc(b.desc)}</div></div>`;
  }).join('')}</div>`;
}

function viewMe() {
  const s = state.stats;
  const acc = s.reviews ? Math.round((s.correct / s.reviews) * 100) : 0;
  const mins = Math.round(Object.values(state.log).reduce((a, l) => a + (l.s || 0), 0) / 60);
  const npd = state.settings.newPerDay;
  return `<section class="panel stats">
      ${[['Cards answered', s.reviews.toLocaleString()], ['Accuracy', acc + '%'], ['Mastered', s.mastered], ['Best streak', state.streak.best + ' days'], ['Best combo', '×' + s.bestCombo], ['Minutes studied', mins], ['Traps dodged', s.traps], ['Total XP', state.xp.toLocaleString()]]
        .map(([k, v]) => `<div><div class="kpi sm">${v}</div><div class="muted">${k}</div></div>`).join('')}
    </section>
    <section class="panel settings">
      <h3>Settings</h3>
      <form class="row" data-form="nick"><label>Nickname</label><input name="nick" value="${esc(state.nickname)}" maxlength="24" autocomplete="off"><button class="btn sm">Save</button></form>
      <div class="row"><label>New cards per day</label><div class="seg">${[5, 10, 15, 20].map((n) => `<button data-act="npd" data-n="${n}" class="${npd === n ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="row"><label>Sound effects</label><button class="toggle ${state.settings.sound ? 'on' : ''}" data-act="sound" aria-pressed="${state.settings.sound}"><i></i></button></div>
    </section>
    <section class="panel">
      <h3>Sync</h3>
      <p><span class="sync-dot" data-s="${syncStatus}"></span> <span id="sync-label">${esc(syncLabel())}</span></p>
      ${lastSynced ? `<p class="muted small">Last synced ${new Date(lastSynced).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>` : ''}
      ${LOCAL ? '' : `<div class="btnrow"><button class="btn" data-act="syncnow">Sync now</button><button class="btn ghost" data-act="signout">Sign out</button></div>`}
    </section>
    ${uid === PARENT_UID ? `<section class="panel"><h3>👨‍🏫 Parent tools</h3><p class="muted small">Your own progress is separate from your son's.</p><a class="btn" href="dashboard.html">📊 Open parent dashboard</a></section>` : ''}
    ${!standalone && isIOS ? installHint() : ''}
    <section class="panel danger"><h3>Reset progress</h3>
      ${resetOpen
        ? `<form data-form="reset" class="resetform"><p class="small">This erases <b>all XP, levels, streaks, badges, boss records and card history</b> for this account on every device. Your nickname stays. Type <b>RESET</b> to confirm.</p>
            <input name="confirm" autocomplete="off" autocapitalize="characters" placeholder="RESET"><div class="btnrow"><button class="btn bad">Erase everything</button><button type="button" class="btn ghost" data-act="resetcancel">Cancel</button></div></form>`
        : `<p class="muted small">Start again from Level 1 with no history.</p><button class="btn ghost" data-act="resetopen">Reset all progress…</button>`}
    </section>
    <p class="muted small center">${APP_NAME} · version ${esc(VERSION)} · ${DATA.cards.length} cards</p>`;
}
function installHint() {
  return `<section class="panel install"><h3>📲 Install on your iPhone</h3><ol>
    <li>Open this page in <b>Safari</b></li><li>Tap the <b>Share</b> button <span class="shareicon">⬆︎</span></li>
    <li>Choose <b>Add to Home Screen</b></li><li>Open ${APP_NAME} from the new icon and sign in there</li></ol>
    <p class="muted small">The home-screen app works offline and keeps its own saved login.</p></section>`;
}

function renderSheet() {
  const code = sheet.topic;
  const cards = DATA.cards.filter((c) => c.topic === code);
  const t = today();
  const due = cards.filter((c) => state.cards[c.id] && state.cards[c.id].d <= t).length;
  const fresh = cards.filter((c) => !state.cards[c.id]).length;
  const m = C.topicMastery(state, DATA.cards, code);
  const decks = [...new Set(cards.map((c) => c.deck))].map((d) => DECKS.get(d)?.name).join(', ');
  const boxes = [0, 1, 2, 3, 4].map((b) => cards.filter((c) => state.cards[c.id]?.b === b).length);
  return `<div class="sheet-bg" data-act="closesheet"></div>
  <div class="sheet">
    <div class="grab"></div>
    <h2>${code} · ${esc(topicName(code))}</h2>
    <p class="muted">${esc(decks)} · ${cards.length} cards ${m.medal ? MEDAL[m.medal] : ''}</p>
    <div class="boxes">${['New', 'Box 1', 'Box 2', 'Box 3', 'Box 4'].map((l, i) => `<div><b>${i === 0 ? fresh + boxes[0] : boxes[i]}</b><small>${i === 0 ? 'New/missed' : l}</small></div>`).join('')}</div>
    ${due + fresh ? `<button class="btn primary big" data-act="studytopic" data-topic="${code}">▶ Study ${due ? `${due} due` : ''}${due && fresh ? ' + ' : ''}${fresh ? `${fresh} new` : ''}</button>` : `<p class="center">Nothing due here right now ✓</p>`}
    <button class="btn" data-act="cramtopic" data-topic="${code}">Practise all ${cards.length} (doesn't change the schedule)</button>
    <button class="btn ghost" data-act="closesheet">Close</button>
  </div>`;
}

// ---------- login / onboarding ----------
function renderLogin() {
  root.innerHTML = `<div class="auth">
    <div class="logo">${elementTile(1, true)}</div>
    <h1>${APP_NAME}</h1>
    <p class="muted">IB Chemistry SL · Road to May 2027</p>
    ${isIOS && !standalone ? installHint() : ''}
    <form data-form="login" class="panel">
      <label>Email<input name="email" type="email" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      ${loginMsg ? `<p class="err">${esc(loginMsg)}</p>` : ''}
      <button class="btn primary big" ${busy ? 'disabled' : ''}>${busy ? 'Signing in…' : 'Sign in'}</button>
      <button type="button" class="linkbtn" data-act="reset">Forgot password?</button>
    </form>
  </div>`;
}
function renderOnboard() {
  root.innerHTML = `<div class="auth">
    <div class="logo">${elementTile(1, true)}</div>
    <h1>Welcome, chemist!</h1>
    <form data-form="onboard" class="panel">
      <label>Choose a nickname<input name="nick" maxlength="24" placeholder="e.g. Captain Carbon" autocomplete="off" required></label>
      <ul class="how">
        <li>📅 <b>Daily Quest</b>: about 10 minutes of cards a day. Missed cards come back tomorrow; known cards come back later and later.</li>
        <li>🔥 <b>Streak</b>: answer ${C.dailyGoal(state, today())} cards a day. You get a 🧊 freeze each week for a missed day.</li>
        <li>⚗️ <b>Level up</b> through the periodic table. Can you reach Krypton (36) by May?</li>
        <li>⚔️ <b>Bosses</b>: beat each world's boss in a timed exam-style battle.</li>
      </ul>
      <button class="btn primary big">Let's go!</button>
    </form>
  </div>`;
}

// ---------- study session ----------
function startSession(mode, opts = {}) {
  const t = today();
  let list;
  if (mode === 'review') list = C.buildQueue(state, DATA.cards, t, { topic: opts.topic });
  else if (mode === 'weak') list = C.weakCards(state, DATA.cards);
  else list = C.shuffle(DATA.cards.filter((c) => c.topic === opts.topic));
  list = list.slice(0, SESSION_SIZE);
  if (!list.length) { toast('Nothing to study here right now ✓'); return; }
  session = {
    mode: mode === 'review' ? 'review' : 'cram', topic: opts.topic || null,
    queue: list.map((c) => ({ id: c.id, order: c.options ? (c.fixed ? c.options.map((_, i) => i) : C.shuffle(c.options.map((_, i) => i))) : null })),
    i: 0, correct: 0, answered: 0, xp: 0, combo: 0, best: 0, fresh: 0, mastered: 0,
    relearns: {}, badges: [], goal: false, levelFrom: C.levelForXp(state.xp),
    revealed: false, feedback: null, cardStart: Date.now(),
  };
  sheet = null; screen = 'session'; render();
}

function cardChips(card, item, extra = '') {
  const isNew = !state.cards[card.id] && !item.relearn;
  return `<div class="chips"><span class="chip">${card.topic} · ${esc(deckName(card))}</span>
    ${isNew ? '<span class="chip new">NEW</span>' : ''}${item.relearn ? '<span class="chip again">Try again</span>' : ''}
    ${C.isTrap(card) ? '<span class="chip trap">⚠️ Trap</span>' : ''}${extra}</div>`;
}
function clozeHtml(q, revealed) {
  return q.split(/(\{\{.+?\}\})/).map((part) => {
    const m = part.match(/^\{\{(.+)\}\}$/);
    if (!m) return md(part);
    return revealed ? `<span class="fill">${esc(m[1])}</span>` : '<span class="blank">?</span>';
  }).join('');
}

/** Shared question renderer for study rounds and boss fights. fb = feedback after answering (or null). */
function questionBody(card, item, fb, revealed) {
  let q = card.type === 'cloze' ? clozeHtml(card.q, revealed) : md(card.q);
  if (card.type === 'tf') q = `<span class="tflabel">True or false?</span>${q}`;
  let body = `<div class="q">${q}</div>`;
  const expl = card.e ? `<div class="expl">💡 ${md(card.e)}</div>` : '';
  if (card.type === 'qa' || card.type === 'cloze') {
    if (revealed) body += (card.type === 'qa' ? `<div class="ans">${md(card.a)}</div>` : '') + expl;
  } else if (card.type === 'mcq') {
    body += `<div class="opts">${item.order.map((oi) => {
      const o = card.options[oi];
      let cls = '';
      if (fb) cls = o.ok ? 'right' : fb.pick === oi ? 'wrong' : 'dim';
      return `<button class="opt ${cls}" data-act="pick" data-i="${oi}" ${fb ? 'disabled' : ''}>${md(o.t)}</button>`;
    }).join('')}</div>`;
    if (fb) body += expl;
  } else if (card.type === 'tf') {
    body += `<div class="opts tf">${[true, false].map((v) => {
      let cls = '';
      if (fb) cls = v === card.answer ? 'right' : fb.pick === v ? 'wrong' : 'dim';
      return `<button class="opt ${cls}" data-act="tf" data-v="${v}" ${fb ? 'disabled' : ''}>${v ? '✓ True' : '✗ False'}</button>`;
    }).join('')}</div>`;
    if (fb) body += expl;
  } else if (card.type === 'type') {
    body += fb
      ? `<div class="typed ${fb.correct ? 'right' : 'wrong'}">${fb.correct ? '✓' : '✗'} ${esc(fb.input || '(blank)')}</div>
         ${fb.correct ? '' : `<div class="ans">Answer: <b>${esc(card.answers[0])}</b></div>`}${expl}`
      : `<form data-form="typed" class="typeform"><input name="ans" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Type your answer"><button class="btn primary">Check</button></form>
         <p class="muted small">Superscripts aren’t needed: type 4s1 3d5 for 4s¹ 3d⁵.</p>`;
  }
  return body;
}

function renderSession() {
  const s = session, item = s.queue[s.i], card = CARDS.get(item.id);
  const fb = s.feedback;
  let actions = '', hint = '';
  if (card.type === 'qa' || card.type === 'cloze') {
    actions = s.revealed
      ? `<button class="btn bad big" data-act="grade" data-ok="0">✗ Missed</button><button class="btn good big" data-act="grade" data-ok="1">✓ Got it</button>`
      : `<button class="btn primary big wide" data-act="reveal">Show answer</button>`;
    if (!s.revealed) hint = `<p class="hint">🧠 No typing needed. Say your answer in your head or out loud, then tap <b>Show answer</b> and mark yourself honestly.</p>`;
  } else if (fb) {
    actions = card.type === 'type' && !fb.correct && !fb.recorded
      ? `<button class="btn ghost big" data-act="override">I was right</button><button class="btn primary big" data-act="typedcontinue">Continue</button>`
      : `<button class="btn primary big wide" data-act="next">Continue</button>`;
  }
  root.innerHTML = `<div class="session ${fb ? (fb.correct ? 'was-right' : 'was-wrong') : ''}">
    <div class="sbar">
      <button class="iconbtn" data-act="quit" aria-label="End round">✕</button>
      <div class="prog"><i style="width:${(s.i / s.queue.length) * 100}%"></i></div>
      <span class="combo ${s.combo >= 3 ? 'hot' : ''}">${s.combo >= 2 ? `🔥×${s.combo}` : ''}</span>
      <span class="sxp">+${s.xp} XP</span>
    </div>
    <div class="cardwrap"><article class="card t-${card.type}">
      ${cardChips(card, item, s.mode === 'cram' ? '<span class="chip">Practice</span>' : '')}
      ${questionBody(card, item, fb, s.revealed)}
      ${hint}
    </article></div>
    <div class="actions">${actions}</div>
  </div>`;
  if (card.type === 'type' && !fb) setTimeout(() => $('.typeform input')?.focus(), 50);
}

function answer(correct, anchor) {
  const s = session, item = s.queue[s.i], card = CARDS.get(item.id);
  const t = today();
  const secs = (Date.now() - s.cardStart) / 1000;
  const mode = item.relearn ? 'relearn' : s.mode;
  const res = C.recordAnswer(state, card, correct, { today: t, mode, seconds: secs });
  s.answered++;
  if (res.isNew) s.fresh++;
  if (correct) {
    s.correct++; s.combo++;
    s.best = Math.max(s.best, s.combo);
    state.stats.bestCombo = Math.max(state.stats.bestCombo, s.combo);
    if (s.combo % 5 === 0) { C.addXp(state, t, 10); res.xp += 10; setTimeout(() => { sfx.combo(); floater(`Combo ×${s.combo}! +10`, $('.combo'), 'combo'); }, 250); }
    sfx.correct();
  } else {
    s.combo = 0; sfx.wrong();
    const n = s.relearns[card.id] || 0;
    if (n < 2) { // bring the missed card back a few cards later in this round
      s.relearns[card.id] = n + 1;
      s.queue.splice(Math.min(s.i + 4, s.queue.length), 0, { id: card.id, relearn: true, order: item.order });
    }
  }
  if (res.mastered) { s.mastered++; setTimeout(() => floater('Mastered! +20', anchor, 'gold'), 400); }
  s.xp += res.xp;
  if (res.xp) floater(`+${res.xp} XP`, anchor || $('.sxp'), correct ? 'good' : '');
  afterAnswer(s);
  save();
  return res;
}
function afterAnswer(holder) {
  const t = today();
  if (C.checkGoal(state, t)) {
    holder.xp = (holder.xp || 0) + 50;
    celebrations.push({ kind: 'goal', streak: state.streak.count });
  }
  for (const b of C.checkBadges(state, DATA.cards, DATA.decks)) { celebrations.push({ kind: 'badge', b }); (holder.badges ||= []).push(b); }
  const lv = C.levelForXp(state.xp);
  if (lv > (holder.levelSeen ?? holder.levelFrom ?? lv)) { celebrations.push({ kind: 'level', lv }); }
  holder.levelSeen = lv;
}
function flushCelebrations() {
  if (!celebrations.length) return;
  const c = celebrations.shift();
  if (c.kind === 'level') {
    sfx.level(); confetti();
    const el = elementForLevel(c.lv);
    overlay(`<div class="celebrate">${elementTile(c.lv, true)}<h2>Level ${c.lv}!</h2><p>You’ve reached <b>${el.name}</b>.${c.lv === 36 ? ' Krypton: the end of the SL periodic table! 💎' : ''}</p></div>`);
  } else if (c.kind === 'badge') {
    sfx.badge(); confetti(40);
    overlay(`<div class="celebrate"><div class="bigicon">${c.b.icon}</div><h2>Badge unlocked!</h2><p><b>${esc(c.b.name)}</b><br><span class="muted">${esc(c.b.desc)}</span></p></div>`);
  } else if (c.kind === 'goal') {
    sfx.badge();
    toast(`🔥 Daily goal done! <b>${c.streak}-day streak</b> · +50 XP`, 3200);
    flushCelebrations();
  }
}
function overlay(html) {
  const o = document.createElement('div');
  o.className = 'overlay';
  o.innerHTML = `<div class="overlay-card">${html}<button class="btn primary big wide">Awesome!</button></div>`;
  o.addEventListener('click', () => { o.remove(); flushCelebrations(); });
  document.body.appendChild(o);
}
function nextCard() {
  const s = session;
  s.i++; s.revealed = false; s.feedback = null; s.cardStart = Date.now();
  if (s.i >= s.queue.length) { screen = 'summary'; pushNow(); }
  render();
  flushCelebrations();
}

function renderSummary() {
  const s = session;
  const lp = C.levelProgress(state.xp);
  const acc = s.answered ? Math.round((s.correct / s.answered) * 100) : 0;
  const left = s.mode === 'review' ? C.buildQueue(state, DATA.cards, today(), { topic: s.topic }).length : 0;
  root.innerHTML = `<div class="summary">
    <div class="trophy">${acc >= 90 ? '🏆' : acc >= 70 ? '🎉' : '💪'}</div>
    <h1>Round complete!</h1>
    <div class="panel sumgrid">
      <div><div class="kpi">+${s.xp}</div><div class="muted">XP</div></div>
      <div><div class="kpi">${acc}%</div><div class="muted">correct</div></div>
      <div><div class="kpi">×${s.best}</div><div class="muted">best combo</div></div>
      <div><div class="kpi">${s.fresh}</div><div class="muted">new cards</div></div>
    </div>
    ${s.mastered ? `<p class="center">🏅 ${plural(s.mastered, 'card')} reached long-term memory!</p>` : ''}
    <div class="panel lvlbox">${elementTile(lp.level)}<div class="grow"><b>Level ${lp.level} · ${elementForLevel(lp.level).name}</b>
      <div class="xpbar"><i style="width:${(lp.pct * 100).toFixed(1)}%"></i></div><small class="muted">${(lp.need - lp.into).toLocaleString()} XP to ${elementForLevel(lp.level + 1).name}</small></div></div>
    ${s.badges?.length ? `<div class="panel"><h3>New badges</h3>${s.badges.map((b) => `<span class="bpill">${b.icon} ${esc(b.name)}</span>`).join(' ')}</div>` : ''}
    <div class="btncol">
      ${left ? `<button class="btn primary big" data-act="${s.topic ? 'studytopic' : 'start'}" data-topic="${s.topic || ''}">▶ Next round (${Math.min(left, SESSION_SIZE)} of ${left} left)</button>` : ''}
      <button class="btn big ${left ? '' : 'primary'}" data-act="home">Back to home</button>
    </div>
  </div>`;
  if (acc >= 90 && s.answered >= 5) confetti(50);
}

// ---------- boss battles ----------
let bossTimer = null;
function startBoss(worldId) {
  const w = WORLDS.find((x) => x.id === worldId);
  const info = C.bossInfo(state, DATA.cards, w);
  if (!w || (info.locked && !LOCAL)) return;
  const qs = C.shuffle(info.pool).slice(0, BOSS.questions);
  boss = {
    w, qs: qs.map((c) => ({ id: c.id, order: c.options ? (c.fixed ? c.options.map((_, i) => i) : C.shuffle(c.options.map((_, i) => i))) : null })),
    i: 0, hp: BOSS.hp, hearts: BOSS.hearts, correct: 0, xp: 0, feedback: null, start: Date.now(), intro: true, levelFrom: C.levelForXp(state.xp),
  };
  sheet = null; screen = 'boss'; render();
}
function renderBoss() {
  const b = boss, w = b.w;
  if (b.intro) {
    root.innerHTML = `<div class="boss intro" style="--wc:${w.color}">
      <div class="bossface idle">${w.boss.emoji}</div>
      <h1>${esc(w.boss.name)}</h1>
      <p class="muted">${w.name} · ${esc(w.title)}</p>
      <div class="panel rules">
        <p>⚔️ ${BOSS.questions} exam-style questions · ⏱ ${BOSS.seconds}s each (Paper 1 pace)</p>
        <p>💥 Correct = ${BOSS.dmg} damage · answer within ${BOSS.critWithin}s for a <b>critical hit</b> (${BOSS.crit})</p>
        <p>❤️ You have ${BOSS.hearts} hearts. A wrong answer or timeout costs one.</p>
      </div>
      <div class="btncol"><button class="btn primary big" data-act="bossgo">Fight!</button><button class="btn ghost" data-act="home">Not now</button></div>
    </div>`;
    return;
  }
  const item = b.qs[b.i], card = CARDS.get(item.id), fb = b.feedback;
  root.innerHTML = `<div class="boss" style="--wc:${w.color}">
    <div class="sbar"><button class="iconbtn" data-act="bossquit" aria-label="Run away">✕</button>
      <div class="hearts">${'❤️'.repeat(b.hearts)}${'🖤'.repeat(BOSS.hearts - b.hearts)}</div>
      <span class="muted">${b.i + 1}/${b.qs.length}</span></div>
    <div class="bossbar"><div class="bossface ${fb ? (fb.correct ? 'hit' : 'laugh') : 'idle'}">${w.boss.emoji}</div>
      <div class="grow"><b>${esc(w.boss.name)}</b><div class="hp"><i style="width:${Math.max(0, (b.hp / BOSS.hp) * 100)}%"></i></div></div></div>
    <div class="timer"><i class="${fb ? 'stopped' : 'run'}" style="animation-duration:${BOSS.seconds}s"></i></div>
    <div class="cardwrap"><article class="card t-${card.type}">
      ${cardChips(card, item)}
      ${questionBody(card, item, fb, true)}
    </article></div>
    <div class="actions">${fb ? `<button class="btn primary big wide" data-act="bossnext">${b.hp <= 0 || b.hearts <= 0 || b.i + 1 >= b.qs.length ? 'See result' : 'Next question'}</button>` : ''}</div>
  </div>`;
  if (!fb) {
    clearTimeout(bossTimer);
    bossTimer = setTimeout(() => bossAnswer(false, null, true), BOSS.seconds * 1000);
    if (card.type === 'type') setTimeout(() => $('.typeform input')?.focus(), 50);
  }
}
function bossAnswer(correct, fbExtra = {}, timeout = false) {
  clearTimeout(bossTimer);
  const b = boss, item = b.qs[b.i], card = CARDS.get(item.id);
  const secs = (Date.now() - b.qStart) / 1000;
  C.recordAnswer(state, card, correct, { today: today(), mode: 'boss', seconds: secs });
  let dmg = 0;
  if (correct) { b.correct++; dmg = secs <= BOSS.critWithin ? BOSS.crit : BOSS.dmg; b.hp -= dmg; sfx.hit(); }
  else { b.hearts--; sfx.hurt(); }
  b.feedback = { correct, ...(fbExtra || {}), timeout };
  afterAnswer(b);
  save();
  render();
  if (correct) floater(dmg === BOSS.crit ? `CRIT −${dmg}!` : `−${dmg}`, $('.bossface'), dmg === BOSS.crit ? 'crit' : 'good');
  else { floater(timeout ? '⏱ Too slow!' : '−❤️', $('.hearts'), 'bad'); document.body.classList.add('shake'); setTimeout(() => document.body.classList.remove('shake'), 400); }
}
function bossNext() {
  const b = boss;
  if (b.hp <= 0 || b.hearts <= 0 || b.i + 1 >= b.qs.length) return bossFinish();
  b.i++; b.feedback = null; b.qStart = Date.now();
  render();
  flushCelebrations();
}
function bossFinish() {
  clearTimeout(bossTimer);
  const b = boss, win = b.hp <= 0 && b.hearts > 0;
  const rec = state.bosses[b.w.id] || { plays: 0, wins: 0, best: 0, flawless: false, last: null };
  const firstWin = win && !rec.wins;
  rec.plays++; if (win) rec.wins++;
  rec.best = Math.max(rec.best, b.correct);
  if (win && b.hearts === BOSS.hearts) rec.flawless = true;
  rec.last = today();
  state.bosses[b.w.id] = rec;
  const reward = C.bossReward(win, b.hearts, firstWin);
  C.addXp(state, today(), reward);
  b.reward = reward; b.win = win; b.firstWin = firstWin;
  afterAnswer(b);
  save(); pushNow();
  screen = 'bossEnd'; render();
  if (win) { sfx.win(); confetti(90); } else sfx.lose();
  setTimeout(flushCelebrations, 900);
}
function renderBossEnd() {
  const b = boss, w = b.w;
  root.innerHTML = `<div class="boss end" style="--wc:${w.color}">
    <div class="bossface ${b.win ? 'dead' : 'laugh'}">${w.boss.emoji}</div>
    <h1>${b.win ? 'Victory!' : 'Defeated…'}</h1>
    <p>${b.win ? `You beat <b>${esc(w.boss.name)}</b>${b.hearts === BOSS.hearts ? ' without losing a heart! 🛡️' : '!'}` : `${esc(w.boss.name)} survived with ${Math.max(0, b.hp)} HP. Review the missed cards and try again!`}</p>
    <div class="panel sumgrid">
      <div><div class="kpi">${b.correct}/${b.i + 1}</div><div class="muted">correct</div></div>
      <div><div class="kpi">+${b.reward}</div><div class="muted">XP${b.firstWin ? ' (first win!)' : ''}</div></div>
      <div><div class="kpi">${'❤️'.repeat(Math.max(0, b.hearts)) || '🖤'}</div><div class="muted">hearts left</div></div>
    </div>
    <p class="muted small center">Questions you missed are back in tomorrow’s reviews.</p>
    <div class="btncol"><button class="btn primary big" data-act="boss" data-world="${w.id}">Rematch</button><button class="btn big" data-act="home">Back to home</button></div>
  </div>`;
}

// ---------- events ----------
function onClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const act = el.dataset.act;
  const A = actions[act];
  if (A) { e.preventDefault(); A(el); }
}
const actions = {
  tab: (el) => { tab = el.dataset.tab; sfx.tap(); render(); root.querySelector('.view')?.scrollTo(0, 0); },
  start: () => startSession('review'),
  weak: () => startSession('weak'),
  topic: (el) => { sheet = { topic: el.dataset.topic }; render(); },
  closesheet: () => { sheet = null; render(); },
  studytopic: (el) => (el.dataset.topic ? startSession('review', { topic: el.dataset.topic }) : startSession('review')),
  cramtopic: (el) => startSession('cram', { topic: el.dataset.topic }),
  home: () => { screen = null; session = null; boss = null; tab = 'home'; render(); },
  quit: () => { screen = session.answered ? 'summary' : null; pushNow(); render(); },
  reveal: () => { session.revealed = true; sfx.tap(); render(); },
  grade: (el) => { answer(el.dataset.ok === '1', el); setTimeout(nextCard, 220); },
  pick: (el) => {
    const card = CARDS.get(current().id), i = Number(el.dataset.i), ok = card.options[i].ok;
    if (screen === 'boss') return bossAnswer(ok, { pick: i });
    answer(ok, el); session.feedback = { correct: ok, pick: i }; render();
  },
  tf: (el) => {
    const card = CARDS.get(current().id), v = el.dataset.v === 'true', ok = v === card.answer;
    if (screen === 'boss') return bossAnswer(ok, { pick: v });
    answer(ok, el); session.feedback = { correct: ok, pick: v }; render();
  },
  override: () => { const fb = session.feedback; fb.recorded = true; fb.correct = true; answer(true, $('.typed')); nextCard(); },
  typedcontinue: () => { const fb = session.feedback; fb.recorded = true; answer(false, $('.typed')); nextCard(); },
  next: () => nextCard(),
  boss: (el) => startBoss(el.dataset.world),
  bossgo: () => { boss.intro = false; boss.qStart = Date.now(); render(); },
  bossnext: () => bossNext(),
  bossquit: () => { clearTimeout(bossTimer); boss.hearts = 0; bossFinish(); },
  npd: (el) => { state.settings.newPerDay = Number(el.dataset.n); save(); render(); },
  sound: () => { state.settings.sound = !state.settings.sound; setSound(state.settings.sound); save(); render(); if (state.settings.sound) sfx.correct(); },
  syncnow: () => pullAndMerge().then(() => render()),
  signout: async () => {
    await pushNow();
    try { await sync.signOut(); } catch { /* offline */ }
    LS.del('cq.uid'); uid = null; state = null; pulled = false; screen = 'login'; loginMsg = ''; render();
  },
  resetopen: () => { resetOpen = true; render(); },
  resetcancel: () => { resetOpen = false; render(); },
  update: () => { updateRequested = true; updateWorker?.postMessage('skipWaiting'); },
  reset: async () => {
    const email = $('input[name=email]')?.value;
    if (!email) { loginMsg = 'Type your email above first, then tap “Forgot password?”.'; return render(); }
    try { await sync.sendReset(email); loginMsg = 'Password reset email sent. Check your inbox.'; } catch (e) { loginMsg = sync.friendlyAuthError(e); }
    render();
  },
};
const current = () => (screen === 'boss' ? boss.qs[boss.i] : session.queue[session.i]);

async function onSubmit(e) {
  e.preventDefault();
  const f = e.target, kind = f.dataset.form, data = Object.fromEntries(new FormData(f));
  if (kind === 'typed') {
    const card = CARDS.get(current().id), ok = C.checkTyped(card, data.ans);
    if (screen === 'boss') return bossAnswer(ok, { input: data.ans });
    session.feedback = { correct: ok, input: data.ans };
    if (ok) { session.feedback.recorded = true; answer(true, f); }
    else sfx.wrong();
    render();
  } else if (kind === 'reset') {
    if (String(data.confirm || '').trim().toUpperCase() !== 'RESET') { toast('Type RESET to confirm'); return; }
    const nick = state.nickname;
    state = C.newState();
    state.nickname = nick; state.epoch = Date.now(); state.updatedAt = Date.now();
    LS.set('cq.state.' + uid, state);
    resetOpen = false; lastDay = null; tab = 'home';
    dayRollover(); render();
    await pushNow();
    toast(syncStatus === 'synced' || LOCAL ? 'All progress erased. Fresh start! 🧪' : 'Erased on this phone; will sync when online.');
  } else if (kind === 'nick') {
    state.nickname = data.nick.trim() || state.nickname; save(); toast('Saved ✓'); render();
  } else if (kind === 'onboard') {
    state.nickname = data.nick.trim(); save(); startApp(); confetti(40); sfx.level();
  } else if (kind === 'login') {
    busy = true; loginMsg = ''; render();
    try {
      const u = await sync.signIn(data.email, data.password);
      uid = u.uid; LS.set('cq.uid', uid);
      state = C.normalizeState(LS.get('cq.state.' + uid));
      try { state = C.mergeStates(state, await withTimeout(sync.pullState(uid), 12000)); pulled = true; syncStatus = 'synced'; lastSynced = Date.now(); } catch (err) { console.warn(err); }
      LS.set('cq.state.' + uid, state);
      busy = false;
      if (!state.nickname) { screen = 'onboard'; render(); } else startApp();
    } catch (err) {
      busy = false; loginMsg = sync.friendlyAuthError(err); render();
    }
  }
}

// ---------- demo data for previews (?local&demo) ----------
function seedDemo() {
  state.nickname = 'Captain Carbon';
  const cards = DATA.cards;
  for (let d = 13; d >= 1; d--) {
    if (d === 6) continue; // a missed day, covered by a freeze
    const day = C.addDays(today(), -d);
    C.refreshDay(state, day, 1);
    const q = C.buildQueue(state, cards, day).slice(0, 16);
    for (const c of q) {
      const ok = Math.random() < 0.8;
      C.recordAnswer(state, c, ok, { today: day, seconds: 8 + Math.random() * 20, now: C.parseDay(day).getTime() + 3600e3 * 17 });
      C.checkGoal(state, day);
    }
  }
  state.bosses.S2 = { plays: 2, wins: 1, best: 8, flawless: false, last: C.addDays(today(), -2) };
  C.checkBadges(state, cards, DATA.decks);
}

boot().catch((e) => {
  console.error(e);
  root.innerHTML = `<div class="auth"><h1>Couldn’t start</h1><p>${esc(e.message)}</p><p class="muted">Check your internet connection and reopen the app.</p></div>`;
});
