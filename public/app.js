// Cyber Roadmap front end: an inbox for Microsoft feature news.
//
// One list on the left, a reading pane on the right. Selecting a row marks it
// read; read state is per item and lives in this browser. Everything from the
// feed is treated as text (esc() everywhere) and only https links are clickable.
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('cr2.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('cr2.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const DAY = 864e5;
const VIEWS = [['inbox', 'Inbox'], ['saved', 'Saved'], ['roadmap', 'Roadmap'], ['releases', 'Releases'], ['posts', 'Posts']];
const AREAS = { endpoint: ['Endpoint', 'Endpoint security'], xdr: ['XDR', 'XDR'], identity: ['Identity', 'Identity'], mgmt: ['Management', 'Endpoint management'] };
const TIERS = [['plan', 'Plan for it'], ['shipped', 'Shipped'], ['preview', 'In preview'], ['roadmap', 'Roadmap moves'], ['posts', 'Posts']];
const PHASE = { preview: 'Preview', ga: 'Generally available', retire: 'Retiring', change: 'Plan for change' };

// On a first visit, the last 30 days count as unread; anything older is history.
let base = store.get('base', null);
if (!base) { base = Date.now() - 30 * DAY; store.set('base', base); }

const state = {
  feed: null,
  areas: new Set(store.get('areas', Object.keys(AREAS))),
  read: new Set(store.get('read', [])),
  saved: store.get('saved', {}),
  session: new Set(),   // read during this visit: stays on screen, dimmed, until reload
  groups: {},           // group key -> item ids, from the last draw
  expand: new Set(),
  picked: new Set(),    // rows ticked for emailing or saving in one go
  q: '', sel: null, product: '', source: '',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
const fmt = (d, o) => new Date(d).toLocaleDateString(undefined, o);
const shortDate = (d) => fmt(d, { month: 'short', day: 'numeric' });
const clock = (d) => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthOf = (key, o) => new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1).toLocaleDateString(undefined, o);
const monthName = (key) => monthOf(key, { month: 'long', year: 'numeric' });
const mon = (key) => monthOf(key, { month: 'short' });
const thisMonth = () => monthKey(new Date());

const view = () => { const v = location.hash.slice(1); return VIEWS.some(([k]) => k === v) ? v : 'inbox'; };
const isUnread = (i) => !!i.date && Date.parse(i.date) > base && !state.read.has(i.id);
const find = (id) => state.feed?.items.find((i) => i.id === id) || state.saved[id] || null;
const inAreas = (kinds) => state.feed.items.filter((i) => state.areas.has(i.area) && (!kinds || kinds.includes(i.kind)));
const save = () => { store.set('read', [...state.read]); store.set('saved', state.saved); store.set('base', base); };

// Which kind of attention an item needs. This is how the inbox is sorted.
function tier(i) {
  if (i.phase === 'retire' || i.phase === 'change') return 'plan';
  if (i.kind === 'post') return 'posts';
  if (i.kind === 'roadmap' || i.kind === 'planned') return i.status === 'Launched' ? 'shipped' : 'roadmap';
  return i.phase === 'preview' ? 'preview' : 'shipped';
}

// The most recent date or status change we recorded for a roadmap entry.
function describeMove(h) {
  if (h.what === 'status') return { short: h.to, long: `Status changed from ${h.from} to ${h.to}.` };
  if (!h.to) return { short: 'Date removed', long: `Target date removed. It was ${monthName(h.from)}.`, slip: true };
  if (!h.from) return { short: `Now due ${mon(h.to)}`, long: `Target date set to ${monthName(h.to)}.` };
  return h.to > h.from
    ? { short: `Slipped to ${mon(h.to)}`, long: `Slipped from ${monthName(h.from)} to ${monthName(h.to)}.`, slip: true }
    : { short: `Pulled in to ${mon(h.to)}`, long: `Pulled in from ${monthName(h.from)} to ${monthName(h.to)}.` };
}
const lastMove = (i) => (i.history?.length ? describeMove(i.history.at(-1)) : null);

function stat(i, v) {
  if (i.phase === 'retire') return { text: i.status === 'Cancelled' ? 'Cancelled' : 'Retiring', hot: true };
  if (i.phase === 'change') return { text: 'Plan for change', hot: true };
  if (i.kind === 'post') return { text: i.author || i.sourceName };
  if (i.kind === 'planned') return { text: 'In development' };
  if (i.kind === 'roadmap') {
    const m = lastMove(i);
    if (m?.slip) return { text: m.short, hot: true };
    if (i.status === 'Rolling out' || i.status === 'Launched') return { text: i.status };
    if (v === 'roadmap') return { text: i.target && i.target < thisMonth() ? `Overdue since ${mon(i.target)}` : i.phase === 'preview' ? 'Preview' : 'Planned' };
    return { text: m ? m.short : i.added ? 'New on roadmap' : 'Details edited' };
  }
  return { text: i.phase === 'ga' ? 'GA' : PHASE[i.phase] || 'Released' };
}

function dcol(i, v) {
  if (v === 'roadmap') return i.target ? mon(i.target) : 'TBA';
  // Release notes carry a month or a week, not a day, until we see one arrive ourselves.
  if (i.periodStart && (v === 'releases' || i.date === i.periodStart)) return i.exact ? shortDate(Date.parse(i.periodStart) + DAY / 2) : mon(i.periodStart.slice(0, 7));
  return i.date ? shortDate(i.date) : '';
}

function row(i, v) {
  const st = stat(i, v), a = AREAS[i.area] || ['?', ''];
  return `<li class="item"><label class="ck"><input type="checkbox" data-pick="${esc(i.id)}"${state.picked.has(i.id) ? ' checked' : ''}><span class="vh">Select: ${esc(i.title)}</span></label><button type="button" class="row${isUnread(i) ? ' unread' : ''}${state.sel === i.id ? ' sel' : ''}" data-id="${esc(i.id)}" data-area="${esc(i.area)}"><span class="u"></span><span class="t">${esc(i.title)}</span><span class="d">${esc(dcol(i, v))}</span><span class="m"><span class="g" title="${esc(a[1])}">${esc(a[0])}</span><span class="p">${esc(i.product)}</span><span class="s${st.hot ? ' hot' : ''}">${esc(st.text)}</span>${state.saved[i.id] ? '<span class="star" title="Saved">★ Saved</span>' : ''}</span></button></li>`;
}

function group(key, title, items, v, { cls = '', limit = 40 } = {}) {
  if (!items.length) return '';
  state.groups[key] = items.map((i) => i.id);
  const shown = state.expand.has(key) ? items : items.slice(0, limit);
  return `<section class="grp ${cls}" id="g-${esc(key)}"><div class="gh"><h2>${esc(title)}</h2><span class="n">${items.length}</span>${
    key === 'saved' ? '<button type="button" class="mini" data-mailall>Email all saved</button>' : ''}<button type="button" class="mini" data-pickall="${esc(key)}">${items.every((i) => state.picked.has(i.id)) ? 'Select none' : 'Select all'}</button>${
    items.some(isUnread) ? `<button type="button" class="mini" data-clear="${esc(key)}">Mark these read</button>` : ''}</div><ul class="rows">${
    shown.map((i) => row(i, v)).join('')}</ul>${shown.length < items.length ? `<p class="more"><button type="button" class="btn" data-more="${esc(key)}">Show ${items.length - shown.length} more</button></p>` : ''}</section>`;
}

const clearBox = (title, text) => `<div class="clear"><h2>${esc(title)}</h2><p>${esc(text)}</p></div>`;
const options = (values, current, all) => `<option value="">${all}</option>` + values.map((x) => `<option value="${esc(x)}"${x === current ? ' selected' : ''}>${esc(x)}</option>`).join('');

// ------------------------------------------------------------------ lists
function drawInbox() {
  const items = inAreas().filter((i) => isUnread(i) || state.session.has(i.id));
  if (!items.length) {
    const next = state.feed.nextCheck && Date.parse(state.feed.nextCheck) > Date.now() ? ` The next check is around ${clock(state.feed.nextCheck)}.` : '';
    return clearBox('All clear', `Nothing unread. Sources are checked through the day.${next} Roadmap, Releases and Posts hold everything you have already seen.`);
  }
  return TIERS.map(([k, t]) => group(k, t, items.filter((i) => tier(i) === k), 'inbox', { cls: k })).join('');
}

function drawSaved() {
  const items = Object.values(state.saved).map((s) => state.feed.items.find((i) => i.id === s.id) || s).filter((i) => state.areas.has(i.area))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return items.length ? group('saved', 'Saved', items, 'saved', { limit: 200 })
    : clearBox('Nothing saved', 'Open any row and press S, or tick several rows and choose Save, to keep them here. Saved items stay even after they age out of the other lists, and you can email the whole list from here.');
}

function drawRoadmap() {
  const items = inAreas(['roadmap', 'planned']).filter((i) => i.status !== 'Launched' && i.status !== 'Cancelled');
  if (!items.length) return clearBox('Nothing here', 'No upcoming feature matches the areas you have switched on.');
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, k) => monthKey(new Date(now.getFullYear(), now.getMonth() + k, 1)));
  const bucket = (i) => !i.target ? 'none' : i.target < months[0] ? 'past' : i.target > months.at(-1) ? 'later' : i.target;
  const cols = [['past', 'Past due', 'Past due, not shipped'], ...months.map((m) => [m, mon(m), monthName(m)]), ['later', 'Later', `After ${monthName(months.at(-1))}`], ['none', 'No date', 'In development, no date given']];
  const by = (k) => items.filter((i) => bucket(i) === k)
    .sort((a, b) => (b.status === 'Rolling out') - (a.status === 'Rolling out') || (b.target || '').localeCompare(a.target || '') || a.product.localeCompare(b.product));
  const runway = `<div class="runway">${cols.map(([k, short]) => {
    const cell = by(k);
    return `<button type="button" class="rw${k === months[0] ? ' now' : ''}" data-jump="g-${k}"${cell.length ? '' : ' disabled'}><span class="stack">${cell.map((i) => `<i data-area="${esc(i.area)}"></i>`).join('')}</span><b>${esc(short)}</b><small>${cell.length}</small></button>`;
  }).join('')}</div><p class="legend">One square per feature, coloured by area. Choose a month to jump to it.</p>`;
  return runway + cols.map(([k, , long]) => group(k, long, by(k), 'roadmap', { limit: k === 'past' ? 8 : 40 })).join('');
}

function drawReleases() {
  const all = inAreas(['release']);
  const products = [...new Set(all.map((i) => i.product))].sort();
  const items = all.filter((i) => !state.product || i.product === state.product);
  const keys = [...new Set(items.map((i) => i.periodStart.slice(0, 7)))].sort().reverse();
  const shown = state.expand.has('older') ? keys : keys.slice(0, 3);
  let h = `<div class="filters"><label for="fProduct">Product</label><select id="fProduct">${options(products, state.product, 'All products')}</select></div>`;
  if (!items.length) return h + clearBox('Nothing here', 'No release note matches. Choose “All products” to widen the list.');
  for (const k of shown) {
    h += group(k, monthName(k), items.filter((i) => i.periodStart.startsWith(k))
      .sort((a, b) => b.periodStart.localeCompare(a.periodStart) || a.product.localeCompare(b.product)), 'releases', { limit: 60 });
  }
  if (shown.length < keys.length) h += `<p class="more"><button type="button" class="btn" data-more="older">Show ${plural(keys.length - shown.length, 'older month')}</button></p>`;
  return h;
}

function drawPosts() {
  const all = inAreas(['post']);
  const sources = [...new Set(all.map((i) => i.sourceName))].sort();
  const items = all.filter((i) => !state.source || i.sourceName === state.source);
  const age = (i) => (Date.now() - Date.parse(i.date)) / DAY;
  let h = `<div class="filters"><label for="fSource">Blog</label><select id="fSource">${options(sources, state.source, 'All blogs')}</select></div>`;
  if (!items.length) return h + clearBox('Nothing here', 'No post matches. Choose “All blogs” to widen the list.');
  return h + group('w0', 'This week', items.filter((i) => age(i) <= 7), 'posts')
    + group('w1', 'Last week', items.filter((i) => age(i) > 7 && age(i) <= 14), 'posts')
    + group('w2', 'Earlier', items.filter((i) => age(i) > 14), 'posts');
}

function drawSearch() {
  const q = state.q.trim().toLowerCase();
  const hits = inAreas().filter((i) => `${i.title} ${i.summary} ${i.product} ${i.category || ''} ${i.author || ''}`.toLowerCase().includes(q));
  if (!hits.length) return clearBox('No match', `Nothing mentions “${state.q.trim()}” in the areas you have switched on. Search covers six months of release notes, the roadmap and ten weeks of posts.`);
  return group('q-rel', 'Release notes', hits.filter((i) => i.kind === 'release'), 'releases')
    + group('q-road', 'Roadmap', hits.filter((i) => i.kind === 'roadmap' || i.kind === 'planned'), 'roadmap')
    + group('q-post', 'Posts', hits.filter((i) => i.kind === 'post'), 'posts');
}

// ------------------------------------------------------------------ chrome
function drawBand() {
  const unread = state.feed ? inAreas().filter(isUnread) : [];
  const cell = (k, label, n, cls = '') => `<button type="button" class="${cls}${n ? '' : ' zero'}" data-tier="${k}"><b>${n}</b><span>${label}</span></button>`;
  $('#tally').innerHTML = cell('all', 'Unread', unread.length, 'total') + TIERS.map(([k, t]) => cell(k, t, unread.filter((i) => tier(i) === k).length)).join('');
  $('#allRead').hidden = !unread.length;
  document.title = unread.length ? `(${unread.length}) Cyber Roadmap` : 'Cyber Roadmap';
  const v = view(), counts = { inbox: unread.length, saved: Object.keys(state.saved).length };
  $('#tabs').innerHTML = VIEWS.map(([k, t]) => `<a href="#${k}"${k === v && !state.q.trim() ? ' aria-current="page"' : ''}>${t}${counts[k] ? `<small>${counts[k]}</small>` : ''}</a>`).join('');
}

function drawAreas() {
  $('#areas').innerHTML = Object.entries(AREAS).map(([k, [, name]]) => `<button type="button" data-area="${k}" aria-pressed="${state.areas.has(k)}"><span class="dot"></span><span class="nm">${name}</span></button>`).join('');
}

function drawStatus() {
  const f = state.feed, bad = f.sources.filter((s) => !s.ok);
  let t = `Checked ${plural(f.sources.length, 'source')} at ${clock(f.generatedAt)}${new Date(f.generatedAt).toDateString() === new Date().toDateString() ? '' : ' on ' + shortDate(f.generatedAt)}. `;
  t += bad.length ? `${plural(bad.length, 'source')} did not answer (${bad.map((s) => s.name).join(', ')}), so those show what they had last time. ` : 'All answered. ';
  if (f.nextCheck && Date.parse(f.nextCheck) > Date.now()) t += `Next check around ${clock(f.nextCheck)}.`;
  $('#status').textContent = t;
  $('#refresh').hidden = !f.nextCheck;   // the hosted copy is a static file: there is no server to ask
}

function drawPane() {
  const pane = $('#pane'), i = state.sel && find(state.sel);
  pane.dataset.area = i?.area || '';
  if (!i) {
    pane.classList.remove('open'); document.body.classList.remove('sheet');
    pane.innerHTML = `<div class="idle"><h2>Reading pane</h2><dl class="keys">
<dt><kbd>J</kbd> <kbd>K</kbd></dt><dd>Next and previous row. Selecting a row marks it read.</dd>
<dt><kbd>O</kbd></dt><dd>Open the source in a new tab.</dd>
<dt><kbd>S</kbd></dt><dd>Save the row, or remove it from Saved.</dd>
<dt><kbd>U</kbd></dt><dd>Mark the row unread again.</dd>
<dt><kbd>X</kbd></dt><dd>Tick the row, to email or save several at once.</dd>
<dt><kbd>E</kbd></dt><dd>Email the ticked rows, or the open one.</dd>
<dt><kbd>/</kbd></dt><dd>Search everything.</dd>
<dt><kbd>1</kbd> to <kbd>5</kbd></dt><dd>Switch between Inbox, Saved, Roadmap, Releases and Posts.</dd>
<dt><kbd>Shift</kbd> <kbd>A</kbd></dt><dd>Mark everything read.</dd></dl></div>`;
    return;
  }
  const a = AREAS[i.area] || ['?', ''];
  const where = { release: `Release notes, ${i.period}`, planned: 'In-development list', roadmap: 'Microsoft 365 roadmap', post: i.author ? `${i.sourceName}, by ${i.author}` : i.sourceName }[i.kind];
  let flags = '';
  if (i.phase) flags += `<span class="flag${i.phase === 'retire' || i.phase === 'change' ? ' hot' : ''}">${esc(i.status === 'Cancelled' ? 'Cancelled' : PHASE[i.phase])}</span>`;
  if (i.kind === 'release' && !i.phase) flags += '<span class="flag">Released</span>';
  if (i.kind === 'planned') flags += '<span class="flag">In development</span>';
  let track = '';
  if (i.kind === 'roadmap') {
    const overdue = i.target && i.target < thisMonth() && i.status === 'In development';
    track = `<ol class="track"><li><b>Preview</b><span>${i.previewTarget ? esc(monthName(i.previewTarget)) : 'Not announced'}</span></li><li><b>General availability</b><span>${i.target ? esc(monthName(i.target)) : 'Not announced'}</span></li><li><b>Status</b><span>${esc(i.status)}${overdue ? ', overdue' : ''}</span></li></ol>`;
    if (i.history?.length) track += `<ul class="hist">${i.history.slice().reverse().map((h) => `<li>${esc(shortDate(h.at))}: ${esc(describeMove(h).long)}</li>`).join('')}</ul>`;
  }
  const facts = [];
  if (i.date) facts.push(`${i.kind === 'post' ? 'Published' : i.kind === 'roadmap' ? 'Last changed' : 'Listed'} ${shortDate(i.date)}.`);
  if (i.category) facts.push(`Category: ${i.category}.`);
  if (i.platforms?.length) facts.push(`Applies to: ${i.platforms.join(', ')}.`);
  const open = { release: 'Open the release note', planned: 'Open on Microsoft Learn', roadmap: 'Open the roadmap entry', post: 'Read the post' }[i.kind];
  pane.innerHTML = `<article class="card" data-area="${esc(i.area)}">
<div class="top"><span class="g">${esc(a[0])}</span><span>${esc(i.product)}</span><span class="where">${esc(where)}</span><button type="button" class="btn back" data-act="back">Back</button></div>
<h2>${esc(i.title)}</h2>${flags ? `<div class="flags">${flags}</div>` : ''}${track}
${i.summary ? `<p>${esc(i.summary)}</p>` : ''}${facts.length ? `<p class="facts">${esc(facts.join(' '))}</p>` : ''}
<div class="acts">${safeUrl(i.url) ? `<a class="act main" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">${esc(open)} <kbd>O</kbd></a>` : ''}${
  safeUrl(i.more) ? `<a class="act" href="${esc(i.more)}" target="_blank" rel="noopener noreferrer">Related documentation</a>` : ''}
<button type="button" class="act" data-act="save">${state.saved[i.id] ? 'Remove from Saved' : 'Save'} <kbd>S</kbd></button>
<button type="button" class="act" data-act="email">Email <kbd>E</kbd></button>
<button type="button" class="act" data-act="unread">Mark unread <kbd>U</kbd></button></div></article>`;
}

function draw() {
  drawBand();
  if (!state.feed) return;
  state.groups = {};
  const v = view();
  $('#list').innerHTML = state.q.trim() ? drawSearch() : { inbox: drawInbox, saved: drawSaved, roadmap: drawRoadmap, releases: drawReleases, posts: drawPosts }[v]();
  drawPane();
  drawPick();
  drawStatus();
}

// ------------------------------------------------------------------ actions
const rowEl = (id) => $$('.row').find((r) => r.dataset.id === id);

function select(id, focus) {
  const i = find(id);
  if (!i) return;
  state.sel = id;
  if (isUnread(i)) { state.read.add(id); state.session.add(id); save(); }
  $$('.row.sel').forEach((r) => r.classList.remove('sel'));
  const el = rowEl(id);
  if (el) { el.classList.add('sel'); el.classList.remove('unread'); if (focus) el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' }); }
  drawPane(); drawBand();
  $('#pane').classList.add('open'); document.body.classList.add('sheet');
  $('#pane').scrollTop = 0;
}

function step(d) {
  const rows = $$('.row');
  if (!rows.length) return;
  const at = rows.findIndex((r) => r.dataset.id === state.sel);
  const next = rows[at < 0 ? (d > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + d))];
  select(next.dataset.id, true);
}

function redrawKeepingFocus() { draw(); rowEl(state.sel)?.focus({ preventScroll: true }); }

// A saved row keeps its own copy, so it survives ageing out of the feed.
const snap = ({ id, kind, area, product, title, summary, url, more, sourceName, author, phase, status, target, previewTarget, period, periodStart, exact, category, platforms, date, history }) =>
  ({ id, kind, area, product, title, summary, url, more, sourceName, author, phase, status, target, previewTarget, period, periodStart, exact, category, platforms, date, history });

function toggleSave() {
  const i = state.sel && find(state.sel);
  if (!i) return;
  if (state.saved[i.id]) delete state.saved[i.id];
  else state.saved[i.id] = snap(i);
  save(); redrawKeepingFocus();
}

// ------------------------------------------------------------------ ticked rows and email
const pickedItems = () => [...state.picked].map(find).filter(Boolean);

function drawPick() {
  const n = pickedItems().length, bar = $('#pickbar');
  bar.hidden = !n;
  bar.innerHTML = n ? `<span>${n} selected</span><button type="button" class="act main" data-pick-act="email">Email</button><button type="button" class="act" data-pick-act="save">Save</button><button type="button" class="act" data-pick-act="clear">Clear</button>` : '';
}

function togglePick(id, on = !state.picked.has(id)) {
  on ? state.picked.add(id) : state.picked.delete(id);
  $$('input[data-pick]').filter((c) => c.dataset.pick === id).forEach((c) => { c.checked = on; });
  drawPick();
}

// Plain text, because it is handed to whatever mail app the browser opens.
function mailBody(items, brief) {
  return items.map((i) => {
    const road = i.kind === 'roadmap' || i.kind === 'planned';
    const when = road ? (i.target ? `due ${monthName(i.target)}` : 'no date given') : dcol(i, 'inbox');
    const line = [i.product, stat(i, road ? 'roadmap' : 'inbox').text, when].filter(Boolean).join(', ');
    const sum = !brief && i.summary ? `\n${i.summary.length > 280 ? i.summary.slice(0, 277).trimEnd() + '...' : i.summary}` : '';
    return `${i.title}\n${line}${sum}\n${safeUrl(i.url) || ''}`;
  }).join('\n\n');
}

let mailSubject = '', mailItems = [], mailFull = '';
function mailLink() {
  const enc = (s) => encodeURIComponent(s.replace(/\r?\n/g, '\r\n'));
  const to = $('#mTo').value.split(/[,;\s]+/).filter(Boolean).map((a) => encodeURIComponent(a).replace(/%40/g, '@')).join(',');
  const head = `mailto:${to}?subject=${enc(mailSubject)}`;
  const body = $('#mBody').value, full = `${head}&body=${enc(body)}`;
  if (full.length <= 1900) return { href: full };
  // Mail apps refuse very long links. First try without the summaries; failing
  // that, the list travels by clipboard.
  const brief = `${head}&body=${enc(mailBody(mailItems, true))}`;
  if (body === mailFull && brief.length <= 1900) return { href: brief, brief: true };
  return { href: `${head}&body=${enc('Paste the list here.')}`, long: true };
}
const mailNote = (t) => {
  const m = mailLink();
  $('#mNote').textContent = t ?? (m.long ? 'This list is too long to pass straight to a mail app. “Open in mail app” copies it first, then you paste it into the message.'
    : m.brief ? 'To fit, the mail app gets titles and links only. “Copy text” has the version with summaries.' : '');
};

function openMail(items) {
  if (!items.length) return;
  mailSubject = items.length === 1 ? items[0].title : `Microsoft updates: ${items.length} items`;
  mailItems = items; mailFull = mailBody(items).replace(/\r\n?/g, '\n');
  const d = $('#mail');
  d.innerHTML = `<button type="button" class="btn close" data-close>Close</button><h2>Email ${plural(items.length, 'item')}</h2>
<label for="mTo">To (optional, remembered in this browser)</label><input id="mTo" type="text" inputmode="email" autocomplete="email" value="${esc(store.get('mailto', ''))}">
<label for="mBody">Message</label><textarea id="mBody" rows="14">${esc(mailFull)}</textarea>
<p id="mNote" class="note" role="status"></p>
<div class="acts"><button type="button" class="act main" data-mail="open">Open in mail app</button><button type="button" class="act" data-mail="copy">Copy text</button></div>`;
  d.showModal(); mailNote();
}

async function copyMail() {
  try { await navigator.clipboard.writeText($('#mBody').value); mailNote('Copied.'); return true; }
  catch { $('#mBody').select(); mailNote('Copying was blocked. The text is selected: press Ctrl+C.'); return false; }
}

async function sendMail() {
  const m = mailLink();
  store.set('mailto', $('#mTo').value.trim());
  if (m.long && !(await copyMail())) return;
  if (m.long) mailNote('Copied. Paste it into the message that opens.');
  location.href = m.href;
}

function emailShortcut() {
  const items = pickedItems();
  openMail(items.length ? items : [state.sel && find(state.sel)].filter(Boolean));
}

function markUnread() {
  if (!state.sel) return;
  state.read.delete(state.sel); state.session.add(state.sel); save();
  rowEl(state.sel)?.classList.toggle('unread', isUnread(find(state.sel)));
  drawBand();
}

function markAllRead() {
  base = Date.now(); state.read.clear(); state.session.clear(); state.sel = null; save(); draw();
}

function closeSheet() { $('#pane').classList.remove('open'); document.body.classList.remove('sheet'); }

function showSources() {
  const d = $('#sources');
  d.innerHTML = `<button type="button" class="btn close" data-close>Close</button><h2>Sources</h2><table><thead><tr><th>Source</th><th>Type</th><th>Items</th><th>Last answered</th></tr></thead><tbody>${
    state.feed.sources.map((s) => `<tr><td>${safeUrl(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.name)}</a>` : esc(s.name)}</td><td>${esc(s.kind)}</td><td>${esc(s.count)}</td><td class="${s.ok ? '' : 'bad'}">${s.ok ? clock(s.lastOk) : `Failed: ${esc(s.error)}`}</td></tr>`).join('')}</tbody></table>`;
  d.showModal();
}

async function load() {
  try {
    const res = await fetch('feed.json', { cache: 'no-store' });
    if (res.status === 503) { $('#status').textContent = 'The first fetch from Microsoft is still running. The list will fill in shortly.'; setTimeout(load, 4000); return; }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.feed = await res.json();
    const ids = new Set(state.feed.items.map((i) => i.id));
    state.read = new Set([...state.read].filter((id) => ids.has(id)));
    drawAreas(); draw();
  } catch (e) {
    if (!state.feed) $('#list').innerHTML = clearBox('No feed', 'The page could not reach its own server. Reload to try again.');
    $('#status').textContent = `Could not load the feed (${e.message}).`;
  }
}

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, dialog');
  if (!t) return;
  if (t.tagName === 'DIALOG') { if (e.target === t) t.close(); return; }
  if (t.dataset.close !== undefined) return t.closest('dialog').close();
  if (t.id === 'theme') {
    const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'light' : 'dark';
    store.set('theme', document.documentElement.dataset.theme);
    t.textContent = dark ? 'Dark theme' : 'Light theme';
    return;
  }
  if (!state.feed) return;
  if (t.id === 'showSources') return showSources();
  if (t.id === 'refresh') {
    t.disabled = true; t.textContent = 'Checking sources';
    try {
      const res = await fetch('api/refresh', { method: 'POST' });
      if (res.status === 429) { const { waitSeconds } = await res.json(); $('#status').textContent = `Sources were checked moments ago. Try again in ${plural(waitSeconds, 'second')}.`; }
      else await load();
    } catch { $('#status').textContent = 'The check did not go through. Try again.'; }
    t.disabled = false; t.textContent = 'Check sources now';
    return;
  }
  if (t.id === 'allRead') return markAllRead();
  if (t.classList.contains('row')) return select(t.dataset.id, false);
  if (t.closest('#areas')) {
    const a = t.dataset.area;
    state.areas.has(a) ? state.areas.delete(a) : state.areas.add(a);
    if (!state.areas.size) state.areas = new Set(Object.keys(AREAS));
    store.set('areas', [...state.areas]); drawAreas(); return draw();
  }
  if (t.dataset.tier) {
    state.q = ''; $('#q').value = '';
    if (view() !== 'inbox') location.hash = '#inbox'; else draw();
    return setTimeout(() => (t.dataset.tier === 'all' ? $('#list') : $(`#g-${t.dataset.tier}`))?.scrollIntoView({ block: 'start' }), 0);
  }
  if (t.dataset.clear) {
    for (const id of state.groups[t.dataset.clear] || []) { const i = find(id); if (i && isUnread(i)) { state.read.add(id); state.session.add(id); } }
    save(); return draw();
  }
  if (t.dataset.more) { state.expand.add(t.dataset.more); return draw(); }
  if (t.dataset.jump) return document.getElementById(t.dataset.jump)?.scrollIntoView({ block: 'start' });
  if (t.dataset.mail === 'open') return sendMail();
  if (t.dataset.mail === 'copy') return copyMail();
  if (t.dataset.mailall !== undefined) return openMail((state.groups.saved || []).map(find).filter(Boolean));
  if (t.dataset.pickall) {
    const ids = state.groups[t.dataset.pickall] || [], on = !ids.every((id) => state.picked.has(id));
    ids.forEach((id) => (on ? state.picked.add(id) : state.picked.delete(id)));
    return draw();
  }
  if (t.dataset.pickAct === 'email') return openMail(pickedItems());
  if (t.dataset.pickAct === 'clear') { state.picked.clear(); return draw(); }
  if (t.dataset.pickAct === 'save') {
    for (const i of pickedItems()) state.saved[i.id] = snap(i);
    state.picked.clear(); save(); return draw();
  }
  if (t.dataset.act === 'email') return openMail([find(state.sel)].filter(Boolean));
  if (t.dataset.act === 'save') return toggleSave();
  if (t.dataset.act === 'unread') return markUnread();
  if (t.dataset.act === 'back') return closeSheet();
});

document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
  if (e.key === 'Escape') {
    if (e.target.id === 'q') { state.q = ''; e.target.value = ''; e.target.blur(); return draw(); }
    if ($('dialog[open]')) return;
    state.sel = null; closeSheet(); $$('.row.sel').forEach((r) => r.classList.remove('sel')); return drawPane();
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey || $('dialog[open]') || !state.feed) return;
  const k = e.key.toLowerCase(), onRow = e.target.classList?.contains('row');
  if (k === 'j' || (onRow && e.key === 'ArrowDown')) { e.preventDefault(); return step(1); }
  if (k === 'k' || (onRow && e.key === 'ArrowUp')) { e.preventDefault(); return step(-1); }
  if (e.key === '/') { e.preventDefault(); return $('#q').focus(); }
  if (e.shiftKey && k === 'a') return markAllRead();
  if (k === 's') return toggleSave();
  if (k === 'u') return markUnread();
  if (k === 'x') { if (state.sel) togglePick(state.sel); return; }
  if (k === 'e') { e.preventDefault(); return emailShortcut(); }
  if (k === 'o') { const u = safeUrl(find(state.sel)?.url); if (u) window.open(u, '_blank', 'noopener,noreferrer'); return; }
  if (/^[1-5]$/.test(e.key)) { state.q = ''; $('#q').value = ''; location.hash = '#' + VIEWS[+e.key - 1][0]; if (view() === VIEWS[+e.key - 1][0]) draw(); }
});

document.addEventListener('input', (e) => { if (e.target.id === 'mBody' || e.target.id === 'mTo') mailNote(); });
document.addEventListener('change', (e) => {
  if (e.target.dataset.pick) return togglePick(e.target.dataset.pick, e.target.checked);
  const m = { fProduct: 'product', fSource: 'source' }[e.target.id];
  if (m) { state[m] = e.target.value; draw(); $('#' + e.target.id)?.focus(); }
});
$('#q').addEventListener('input', (e) => { state.q = e.target.value; state.sel = null; if (state.feed) draw(); });
addEventListener('hashchange', () => { state.sel = null; closeSheet(); draw(); scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.feed && Date.now() - Date.parse(state.feed.generatedAt) > 15 * 60000) load(); });

const savedTheme = store.get('theme', null);
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
$('#theme').textContent = (savedTheme ? savedTheme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches) ? 'Light theme' : 'Dark theme';
draw();
load();
