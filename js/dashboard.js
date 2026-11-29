// Parent dashboard: live, read-only view of the student's progress.
import * as C from './core.js';
import { WORLDS, STUDENT_UID, PARENT_UID, BOSS } from './config.js';
import { elementForLevel } from './elements.js';
import * as sync from './sync.js';

const $ = (s, r = document) => r.querySelector(s);
const root = $('#dash');
const tip = $('#tip');
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');
let DATA, CARDS = new Map(), DECKS = new Map();
let state = null, savedAt = null, unsub = null;
let viewing = STUDENT_UID; // the parent can switch to their own progress

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const plain = (s) => String(s ?? '').replace(/\*\*/g, '').replace(/\{\{(.+?)\}\}/g, '[$1]');
const today = () => C.dayKey();
const fmtShort = (k) => C.parseDay(k).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const fmtLong = (k) => C.parseDay(k).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
function ago(ts) {
  if (!ts) return 'never';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

// Sequential blue ramp (reference palette). Light: pale = low. Dark: recedes to the surface = low.
const RAMP = ['#cce3fd', '#b6d5f8', '#9dc8f7', '#84b9f3', '#6aabf1', '#519ced', '#338ced', '#257de0', '#2370cd', '#1b64be', '#1757ac', '#0f4a96', '#0e3d7e'];
const isDark = () => document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
function rampColor(p) {
  const r = isDark() ? RAMP.slice(3).reverse() : RAMP;
  return r[Math.round(Math.max(0, Math.min(1, p)) * (r.length - 1))];
}
function inkOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#0b0b0b' : '#ffffff';
}

// ---------- boot ----------
async function boot() {
  DATA = await fetch('data/cards.json').then((r) => r.json());
  for (const d of DATA.decks) DECKS.set(d.id, d);
  for (const c of DATA.cards) CARDS.set(c.id, c);
  if (DEMO) { state = demoState(); savedAt = new Date(); return render(); }
  const u = await sync.currentUser().catch(() => null);
  if (u && u.uid === PARENT_UID) watch(); else showLogin(u ? 'This dashboard is only for the parent account.' : '');
}
function showLogin(msg = '') {
  root.innerHTML = `<div class="login card">
    <h1>ChemQuest dashboard</h1><p class="sub">Parent sign-in</p>
    <form id="lf">
      <label>Email<input name="email" type="email" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
      <button class="btn primary">Sign in</button>
    </form></div>`;
  $('#lf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      const u = await sync.signIn(f.email, f.password);
      if (u.uid !== PARENT_UID) { await sync.signOut(); return showLogin('This dashboard is only for the parent account.'); }
      watch();
    } catch (err) { showLogin(sync.friendlyAuthError(err)); }
  });
}
async function watch() {
  root.innerHTML = '<p class="loading">Loading live progress…</p>';
  unsub?.();
  unsub = await sync.watchState(viewing, (s, at) => { state = s ? C.normalizeState(s) : null; savedAt = at; render(); },
    (err) => { root.innerHTML = `<div class="card"><h2>Couldn’t read progress</h2><p class="muted">${esc(err.code || err.message)}</p></div>`; });
}

// ---------- render ----------
function render() {
  if (!state) {
    root.innerHTML = `${headerHtml()}<div class="card"><h2>No progress yet</h2><p class="muted">${viewing === STUDENT_UID ? 'Once your son signs in to ChemQuest on his phone and answers a card, his progress will appear here live.' : 'Sign in to the ChemQuest app with your parent account and answer a card to see your own progress here.'}</p></div>`;
    bindHeader(); return;
  }
  const t = today();
  const sv = C.streakView(state, t);
  const lp = C.levelProgress(state.xp);
  const el = elementForLevel(lp.level);
  const week = sumDays(t, 0, 7), prev = sumDays(t, 7, 14);
  const acc7 = week.r ? Math.round((week.c / week.r) * 100) : null;
  const lastTs = Math.max(0, ...Object.values(state.cards).map((c) => c.t || 0));
  const days = C.daysToExam(t);
  const ready = Math.round(C.examReadiness(state, DATA.cards) * 100);
  const delta = week.r - prev.r;

  root.innerHTML = `${headerHtml()}
  <div class="tiles">
    ${tile('Current streak', `${sv.count} day${sv.count === 1 ? '' : 's'}`, `${sv.doneToday ? '✓ done today' : sv.atRisk ? 'not yet today' : ''} · best ${state.streak.best} · 🧊 ${sv.freezes}`)}
    ${tile('Level', `${lp.level} · ${el.sym}`, `${el.name} · ${state.xp.toLocaleString()} XP`)}
    ${tile('Cards this week', week.r.toLocaleString(), `<span class="delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}">${delta > 0 ? '▲' : delta < 0 ? '▼' : '='} ${Math.abs(delta)}</span> vs previous 7 days`)}
    ${tile('Minutes this week', Math.round(week.s / 60), `${week.days} of 7 days active`)}
    ${tile('Accuracy (7 days)', acc7 === null ? '–' : acc7 + '%', `${week.c} of ${week.r} correct`)}
    ${tile('Last studied', ago(lastTs), lastTs ? new Date(lastTs).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '')}
    ${tile('Exam countdown', `${Math.max(0, days)} days`, `Deck mastery ${ready}% · ${Object.keys(state.cards).length}/${DATA.cards.length} cards started`)}
  </div>
  <section class="card">
    <h2>Daily activity</h2><p class="sub">Cards answered per day, last 28 days. Dots under the axis mark days the daily goal was met.</p>
    <div class="legend"><span><i style="background:var(--series-1)"></i>Correct</span><span><i style="background:var(--series-2)"></i>Missed</span></div>
    <div class="chart" id="activity"></div>
    <details class="tableview"><summary>Show as table</summary><div class="tablewrap">${activityTable(t)}</div></details>
  </section>
  <section class="card">
    <h2>Mastery by subtopic</h2><p class="sub">Share of the way to long-term memory (box 4) across each subtopic’s cards. 🥉 all seen · 🥈 all box 2+ · 🥇 all box 4.</p>
    ${heatmap()}
    <div class="ramp"><span>0%</span><i style="background:linear-gradient(90deg, ${rampColor(0)}, ${rampColor(0.5)}, ${rampColor(1)})"></i><span>100%</span></div>
  </section>
  <div class="grid2">
    <section class="card"><h2>Weakest cards</h2><p class="sub">Most often missed. Good topics for your next session together.</p>${weakTable()}</section>
    <section class="card"><h2>Traps he falls for</h2><p class="sub">Classic exam gotchas (⚠️ cards) he has missed.</p>${trapTable()}</section>
  </div>
  <div class="grid2" style="margin-top:16px">
    <section class="card"><h2>Boss battles</h2><p class="sub">Timed exam-style rounds, ${BOSS.questions} questions at ${BOSS.seconds}s each.</p>${bossTable()}</section>
    <section class="card"><h2>Badges</h2><p class="sub">${Object.keys(state.badges).length} earned</p>${badgePills()}</section>
  </div>`;
  bindHeader();
  drawActivity(t);
  bindHeat();
}
function headerHtml() {
  const fresh = savedAt && Date.now() - savedAt.getTime() < 36 * 3600e3;
  return `<div class="head"><div><h1>${esc(state?.nickname || 'ChemQuest')}: progress</h1>
    <div class="live"><span class="dot ${fresh ? '' : 'stale'}"></span>${DEMO ? 'Demo data' : 'Live'} · last sync ${savedAt ? ago(savedAt.getTime()) : '–'}</div></div>
    ${DEMO ? '' : `<div class="seg" role="group" aria-label="Whose progress"><button class="${viewing === STUDENT_UID ? 'on' : ''}" data-v="${STUDENT_UID}">Son</button><button class="${viewing === PARENT_UID ? 'on' : ''}" data-v="${PARENT_UID}">Me</button></div><button class="btn" id="so">Sign out</button>`}</div>`;
}
function bindHeader() {
  $('#so')?.addEventListener('click', async () => { unsub?.(); await sync.signOut(); showLogin(); });
  root.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => { if (b.dataset.v !== viewing) { viewing = b.dataset.v; state = null; watch(); } }));
}
const tile = (label, value, note) => `<div class="tile"><div class="label">${label}</div><div class="value">${value}</div><div class="note">${note}</div></div>`;

function sumDays(t, from, to) {
  const out = { r: 0, c: 0, s: 0, x: 0, days: 0 };
  for (let i = from; i < to; i++) {
    const L = state.log[C.addDays(t, -i)];
    if (!L) continue;
    out.r += L.r || 0; out.c += L.c || 0; out.s += L.s || 0; out.x += L.x || 0;
    if (L.r) out.days++;
  }
  return out;
}
function series(t, n = 28) {
  return Array.from({ length: n }, (_, k) => {
    const day = C.addDays(t, k - n + 1), L = state.log[day] || {};
    return { day, c: L.c || 0, w: (L.r || 0) - (L.c || 0), min: Math.round((L.s || 0) / 60), x: L.x || 0, g: !!L.g && !L.rest, rest: !!L.rest, frozen: state.streak.frozen?.includes(day) };
  });
}

// ---------- activity chart (stacked columns) ----------
function niceMax(v) {
  if (v <= 5) return 5;
  const step = [5, 10, 20, 25, 50, 100].find((s) => v / s <= 5) || 100;
  return Math.ceil(v / step) * step;
}
function drawActivity(t) {
  const host = $('#activity');
  const data = series(t);
  const W = Math.max(520, host.clientWidth), H = 230;
  const m = { l: 34, r: 8, t: 10, b: 38 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const max = niceMax(Math.max(...data.map((d) => d.c + d.w), 1));
  const step = max / 5;
  const y = (v) => m.t + ph - (v / max) * ph;
  const band = pw / data.length;
  const bw = Math.min(24, band * 0.68);
  const GAP = 2;
  const topRounded = (x, y0, w, h, r) => {
    if (h <= 0) return '';
    r = Math.min(r, h, w / 2);
    return `M${x},${y0 + h}V${y0 + r}Q${x},${y0} ${x + r},${y0}H${x + w - r}Q${x + w},${y0} ${x + w},${y0 + r}V${y0 + h}Z`;
  };
  let svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cards answered per day, last 28 days">`;
  for (let v = 0; v <= max; v += step) {
    svg += `<line class="${v === 0 ? 'baseline' : 'gridline'}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/>`;
    svg += `<text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  }
  data.forEach((d, i) => {
    const x = m.l + i * band + (band - bw) / 2;
    const hc = (d.c / max) * ph, hw = (d.w / max) * ph;
    const base = y(0);
    if (d.c) svg += d.w ? `<rect x="${x}" y="${base - hc}" width="${bw}" height="${hc}" fill="var(--series-1)"/>` : `<path d="${topRounded(x, base - hc, bw, hc, 4)}" fill="var(--series-1)"/>`;
    if (d.w) { const top = base - hc - (d.c ? GAP : 0) - hw; svg += `<path d="${topRounded(x, top, bw, hw, 4)}" fill="var(--series-2)"/>`; }
    if (d.g) svg += `<circle class="goal" cx="${x + bw / 2}" cy="${base + 8}" r="2.5"/>`;
    if (i % 7 === 6 || i === data.length - 1 || i === 0) svg += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${i === data.length - 1 ? 'Today' : fmtShort(d.day)}</text>`;
    svg += `<rect class="hit" data-i="${i}" tabindex="0" x="${m.l + i * band}" y="${m.t}" width="${band}" height="${ph + 14}"/>`;
  });
  svg += '</svg>';
  host.innerHTML = svg;
  const show = (el, ev) => {
    const d = data[Number(el.dataset.i)];
    tip.replaceChildren();
    const title = document.createElement('div'); title.className = 't'; title.textContent = fmtLong(d.day); tip.append(title);
    const row = (color, val, label) => {
      const r = document.createElement('div'); r.className = 'row';
      if (color) { const k = document.createElement('i'); k.style.background = color; r.append(k); }
      const b = document.createElement('b'); b.textContent = val; r.append(b, document.createTextNode(label)); tip.append(r);
    };
    row('var(--series-1)', d.c, 'correct'); row('var(--series-2)', d.w, 'missed');
    row(null, d.min, 'minutes · ' + d.x + ' XP');
    if (d.g) row(null, '✓', 'daily goal met'); else if (d.frozen) row(null, '🧊', 'streak freeze used'); else if (d.rest) row(null, '–', 'rest day (nothing due)');
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const px = ev?.clientX ?? r.left + r.width / 2;
    tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, px + 12)) + 'px';
    tip.style.top = Math.max(8, r.top + 10) + 'px';
  };
  host.querySelectorAll('.hit').forEach((el) => {
    el.addEventListener('pointermove', (e) => show(el, e));
    el.addEventListener('focus', () => show(el));
    el.addEventListener('pointerleave', () => (tip.hidden = true));
    el.addEventListener('blur', () => (tip.hidden = true));
  });
}
function activityTable(t) {
  const rows = series(t).reverse().filter((d) => d.c + d.w > 0 || d.frozen);
  if (!rows.length) return '<p class="muted">No activity in the last 28 days.</p>';
  return `<table><thead><tr><th>Day</th><th class="num">Correct</th><th class="num">Missed</th><th class="num">Minutes</th><th class="num">XP</th><th>Goal</th></tr></thead><tbody>${rows.map((d) =>
    `<tr><td>${fmtLong(d.day)}</td><td class="num">${d.c}</td><td class="num">${d.w}</td><td class="num">${d.min}</td><td class="num">${d.x}</td><td>${d.g ? '✓ met' : d.frozen ? '🧊 freeze' : ''}</td></tr>`).join('')}</tbody></table>`;
}

// ---------- mastery heat map ----------
const MEDAL = { gold: '🥇', silver: '🥈', bronze: '🥉' };
function heatmap() {
  return `<div class="heat">${WORLDS.map((w) => `<div class="wl">${w.name}<small>${esc(w.title)}</small></div><div class="cells">${w.topics.map(([code, name]) => {
    const m = C.topicMastery(state, DATA.cards, code);
    if (!m) return `<div class="hc none" tabindex="0" data-tip="${esc(`${code} ${name}|No cards yet`)}"><b>${code}</b>no cards yet</div>`;
    const bg = rampColor(m.seen ? m.pct : 0), ink = inkOn(bg);
    return `<div class="hc" tabindex="0" style="background:${bg};color:${ink}" data-tip="${esc(`${code} ${name}|${Math.round(m.pct * 100)}% mastery|${m.seen} of ${m.n} cards started${m.medal ? '|' + m.medal + ' medal' : ''}`)}"><b>${code} ${m.medal ? MEDAL[m.medal] : ''}</b>${Math.round(m.pct * 100)}% · ${m.seen}/${m.n}</div>`;
  }).join('')}</div>`).join('')}</div>`;
}
function bindHeat() {
  root.querySelectorAll('.hc').forEach((el) => {
    const show = () => {
      const [title, ...lines] = el.dataset.tip.split('|');
      tip.replaceChildren();
      const t = document.createElement('div'); t.className = 't'; t.textContent = title; tip.append(t);
      for (const l of lines) { const d = document.createElement('div'); d.textContent = l; tip.append(d); }
      tip.hidden = false;
      const r = el.getBoundingClientRect();
      tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, r.left)) + 'px';
      tip.style.top = r.bottom + 6 + 'px';
    };
    el.addEventListener('pointerenter', show); el.addEventListener('focus', show);
    el.addEventListener('pointerleave', () => (tip.hidden = true)); el.addEventListener('blur', () => (tip.hidden = true));
  });
}

// ---------- tables ----------
function cardRows(list) {
  if (!list.length) return '<p class="muted">Nothing here yet 👍</p>';
  return `<div class="tablewrap"><table><thead><tr><th>Card</th><th>Topic</th><th class="num">Missed</th><th class="num">Box</th></tr></thead><tbody>${list.map((c) => {
    const s = state.cards[c.id];
    return `<tr><td>${esc(plain(c.q)).slice(0, 110)}${C.isTrap(c) ? ' <span class="trap">⚠️ trap</span>' : ''}</td><td>${c.topic}</td><td class="num">${s.w}/${s.n}</td><td class="num">${s.b}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
const weakTable = () => cardRows(C.weakCards(state, DATA.cards, 10));
const trapTable = () => cardRows(DATA.cards.filter((c) => C.isTrap(c) && state.cards[c.id]?.w > 0).sort((a, b) => state.cards[b.id].w - state.cards[a.id].w).slice(0, 10));
function bossTable() {
  return `<div class="tablewrap"><table><thead><tr><th>Boss</th><th class="num">Fights</th><th class="num">Wins</th><th class="num">Best</th><th>Last</th></tr></thead><tbody>${WORLDS.map((w) => {
    const b = state.bosses[w.id], info = C.bossInfo(state, DATA.cards, w);
    return `<tr><td>${w.boss.emoji} ${esc(w.boss.name)}<br><span class="muted">${w.name}${info.locked ? ' · 🔒 ' + esc(info.locked) : ''}</span></td><td class="num">${b?.plays || 0}</td><td class="num">${b?.wins || 0}${b?.flawless ? ' 🛡️' : ''}</td><td class="num">${b ? `${b.best}/${BOSS.questions}` : '–'}</td><td>${b?.last ? fmtShort(b.last) : '–'}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function badgePills() {
  const list = C.badgeList(DATA.decks).filter((b) => state.badges[b.id]).sort((a, b) => state.badges[b.id] - state.badges[a.id]);
  return list.length ? list.map((b) => `<span class="pill" title="${esc(b.desc)}">${b.icon} ${esc(b.name)}</span>`).join('') : '<p class="muted">None yet.</p>';
}

// ---------- demo ----------
function demoState() {
  const s = C.newState(); s.nickname = 'Captain Carbon';
  for (let d = 27; d >= 1; d--) {
    if ([20, 19, 11].includes(d)) continue;
    const day = C.addDays(today(), -d);
    C.refreshDay(s, day, 1);
    const q = C.buildQueue(s, DATA.cards, day).slice(0, 8 + Math.floor(Math.random() * 14));
    for (const c of q) { C.recordAnswer(s, c, Math.random() < 0.78, { today: day, seconds: 6 + Math.random() * 25, now: C.parseDay(day).getTime() + 18 * 3600e3 }); C.checkGoal(s, day); }
  }
  s.bosses.S2 = { plays: 3, wins: 1, best: 8, flawless: false, last: C.addDays(today(), -2) };
  C.checkBadges(s, DATA.cards, DATA.decks);
  return s;
}

let rz;
addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => state && drawActivity(today()), 150); });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => state && render());
boot().catch((e) => { root.innerHTML = `<div class="card"><h2>Couldn’t start</h2><p class="muted">${esc(e.message)}</p></div>`; });
