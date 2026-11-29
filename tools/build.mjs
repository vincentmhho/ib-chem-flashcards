// Builds data/cards.json from the Obsidian vault's Flashcards/*.md, then stamps a new version into sw.js.
// Usage: node tools/build.mjs [path/to/Flashcards]
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = resolve(process.argv[2] || join(APP, '..', 'Flashcards'));
const TYPES = new Set(['qa', 'cloze', 'mcq', 'tf', 'type']);
const errors = [];

export function parseDeck(text, file) {
  const fm = {};
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (m) for (const line of m[1].split('\n')) {
    const kv = line.match(/^(\w+):\s*(.*?)\s*(#.*)?$/);
    if (kv) fm[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  const body = m ? text.slice(m[0].length) : text;
  const id = basename(file, '.md').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const deck = { id, name: fm.deck || basename(file, '.md'), topic: fm.topic, badge: fm.badge, icon: fm.icon };
  const cards = [];
  const chunks = body.split(/^## /m).slice(1);
  for (const chunk of chunks) {
    const [head, ...lines] = chunk.split('\n');
    const h = head.trim().match(/^([A-Za-z0-9_-]+)\s*[·|]\s*(\w+)$/);
    if (!h) { errors.push(`${file}: bad card heading "## ${head.trim()}" (want "## id · type")`); continue; }
    const card = { id: h[1], type: h[2].toLowerCase(), deck: id, topic: fm.topic, q: '', a: '', e: '', tags: [] };
    let field = null; const options = [];
    for (const raw of lines) {
      const line = raw.trimEnd();
      let mm;
      if ((mm = line.match(/^- \[( |x|X)\]\s+(.*)$/))) { options.push({ t: mm[2], ok: mm[1] !== ' ' }); field = null; }
      else if ((mm = line.match(/^(Q|A|E):\s*(.*)$/))) { field = mm[1].toLowerCase(); card[field] = mm[2]; }
      else if ((mm = line.match(/^tags:\s*(.*)$/i))) { card.tags = mm[1].split(/[,\s]+/).filter(Boolean).map((t) => t.toLowerCase()); field = null; }
      else if ((mm = line.match(/^order:\s*(\w+)/i))) { card.fixed = mm[1].toLowerCase() === 'fixed'; field = null; }
      else if ((mm = line.match(/^topic:\s*(\S+)/i))) { card.topic = mm[1]; field = null; }
      else if (field && line.trim()) card[field] += '\n' + line.trim();
    }
    const where = `${file} → ${card.id}`;
    if (!TYPES.has(card.type)) errors.push(`${where}: unknown type "${card.type}"`);
    if (!card.q) errors.push(`${where}: missing Q:`);
    if (!card.topic) errors.push(`${where}: no topic (set "topic:" in the file header)`);
    if (card.type === 'mcq') {
      if (options.length < 2) errors.push(`${where}: mcq needs at least 2 options`);
      if (options.filter((o) => o.ok).length !== 1) errors.push(`${where}: mcq needs exactly one [x] correct option`);
      card.options = options;
    }
    if (card.type === 'tf') {
      const v = card.a.trim().toLowerCase();
      if (v !== 'true' && v !== 'false') errors.push(`${where}: tf answer must be "true" or "false"`);
      card.answer = v === 'true';
    }
    if (card.type === 'type') {
      card.answers = card.a.split('|').map((s) => s.trim()).filter(Boolean);
      if (!card.answers.length) errors.push(`${where}: type card needs A: answers`);
      card.a = card.answers[0];
    }
    if (card.type === 'cloze' && !/\{\{.+?\}\}/.test(card.q)) errors.push(`${where}: cloze needs {{blanks}}`);
    if (card.type === 'qa' && !card.a) errors.push(`${where}: qa needs A:`);
    if (!card.e) delete card.e;
    if (!card.tags.length) delete card.tags;
    if (card.type !== 'qa') delete card.a;
    cards.push(card);
  }
  return { deck, cards };
}

function readVersionOr(v) { return `export const VERSION = '${v}';\n`; }

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f.startsWith('.') || ['tools', 'node_modules'].includes(f)) return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = readdirSync(SRC).filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md').sort();
const decks = [], cards = [], ids = new Map();
for (const f of files) {
  const { deck, cards: cs } = parseDeck(readFileSync(join(SRC, f), 'utf8'), f);
  if (!cs.length) continue;
  decks.push(deck);
  for (const c of cs) {
    if (ids.has(c.id)) errors.push(`duplicate card id "${c.id}" in ${f} and ${ids.get(c.id)}`);
    ids.set(c.id, f); cards.push(c);
  }
}
if (errors.length) { console.error('✗ Build failed:\n  ' + errors.join('\n  ')); process.exit(1); }

const json = JSON.stringify({ decks, cards });
writeFileSync(join(APP, 'data', 'cards.json'), json);

// Version = hash of every shipped file; the service worker precaches exactly this list.
writeFileSync(join(APP, 'js', 'version.js'), readVersionOr('dev'));
const shipped = walk(APP).map((p) => relative(APP, p).split('\\').join('/'))
  .filter((p) => !/^(sw\.js|README\.md|package\.json|\.gitignore|\.nojekyll|CNAME)$/.test(p) && !p.startsWith('tools/')).sort();
const h = createHash('sha256');
for (const p of shipped) if (p !== 'js/version.js') h.update(p).update(readFileSync(join(APP, p)));
const version = h.digest('hex').slice(0, 10);
writeFileSync(join(APP, 'js', 'version.js'), `export const VERSION = '${version}';\n`);
const swPath = join(APP, 'sw.js');
let sw = readFileSync(swPath, 'utf8');
sw = sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`)
  .replace(/const SHELL = \[[\s\S]*?\];/, `const SHELL = [\n  './',\n${shipped.map((p) => `  '${p}',`).join('\n')}\n];`);
writeFileSync(swPath, sw);

const byType = cards.reduce((m, c) => ((m[c.type] = (m[c.type] || 0) + 1), m), {});
console.log(`✓ ${cards.length} cards in ${decks.length} decks → data/cards.json  (${Object.entries(byType).map(([k, v]) => `${k} ${v}`).join(', ')})`);
console.log(`✓ service worker version ${version}, ${shipped.length} files precached`);
