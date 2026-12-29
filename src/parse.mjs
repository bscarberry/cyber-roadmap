// Pure parsing: text in, plain objects out. No Node-only APIs, so this file runs
// unchanged in a Cloudflare Worker.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_RE = MONTHS.join('|');

export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

// The anchor Microsoft Learn gives a heading.
export function slug(s) {
  return mdToText(s).toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s+/g, '-');
}

export function decodeEntities(s) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return named[e.toLowerCase()] ?? m;
  });
}

export function htmlToText(s) {
  const once = decodeEntities(s)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|h\d|li|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(once).replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

export function mdToText(s) {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/^#+\s*/gm, '')
    .replace(/\\([*_[\]()<>#|])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

// Shorten at a sentence end where there is one.
export function clip(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
  if (stop > max * 0.5) return cut.slice(0, stop + 1);
  return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:]$/, '') + '…';
}

function firstLink(md, base) {
  const m = md.match(/\[[^\]]+\]\(([^)\s]+)\)/);
  if (!m) return null;
  try {
    const u = new URL(m[1], base);
    return u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
}

// "December 2026" or "Week of December 14, 2026" -> the span it covers (UTC).
export function parsePeriod(heading) {
  const m = mdToText(heading).match(new RegExp(`^(?:week of\\s+)?(${MONTH_RE})\\s+(?:(\\d{1,2}),?\\s+)?(\\d{4})\\b`, 'i'));
  if (!m) return null;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  const year = +m[3];
  if (m[2]) {
    const start = Date.UTC(year, month, +m[2]);
    return { start, end: start + 6 * 864e5, week: true };
  }
  return { start: Date.UTC(year, month, 1), end: Date.UTC(year, month + 1, 0), week: false };
}

function parseDay(text) {
  const m = text.match(new RegExp(`(${MONTH_RE})\\s+(\\d{1,2}),?\\s+(\\d{4})`, 'i'));
  return m ? Date.UTC(+m[3], MONTHS.indexOf(m[1].toLowerCase()), +m[2]) : null;
}

// What stage a change is at, read from its title and any explicit label.
//   preview | ga | retire (going away) | change (needs planning) | null
export function phaseOf(title, label = '') {
  const t = `${label} ${title}`;
  if (/\b(retir|deprecat|end of (support|life)|no longer support|will be removed|removal of|sunset)/i.test(t)) return 'retire';
  if (/\b(plan for change|action required|action recommended|breaking change|upcoming change|changes? to\b)/i.test(t)) return 'change';
  if (/\b(general(ly)? availab|GA)\b/.test(t) || /\bgenerally available\b/i.test(t)) return 'ga';
  if (/\bpreview\b/i.test(t)) return 'preview';
  return null;
}

function cleanTitle(t) {
  return mdToText(t)
    .replace(/^\(?(public preview|private preview|preview|general availability|generally available|GA|plan for change|deprecated|deprecation|retirement)\)?\s*[-–—:]\s*/i, '')
    .replace(/^\((preview|GA)\)\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function h2Sections(lines) {
  const out = [];
  let cur = null, fence = false;
  for (const ln of lines) {
    if (/^\s*(```|~~~)/.test(ln)) fence = !fence;
    const m = !fence && ln.match(/^##\s+(.+?)\s*$/);
    if (m) { cur = { title: m[1], lines: [] }; out.push(cur); }
    else if (cur) cur.lines.push(ln);
  }
  return out;
}

// Headings with nothing nested under them are the items; the ones above are categories.
function headingItems(lines) {
  const heads = [];
  let fence = false;
  lines.forEach((ln, i) => {
    if (/^\s*(```|~~~)/.test(ln)) fence = !fence;
    const m = !fence && ln.match(/^(#{3,5})\s+(.+?)\s*$/);
    if (m) heads.push({ i, level: m[1].length, title: m[2] });
  });
  const items = [], stack = [];
  heads.forEach((h, k) => {
    const next = heads[k + 1];
    while (stack.length && stack.at(-1).level >= h.level) stack.pop();
    if (!next || next.level <= h.level) {
      items.push({ rawTitle: h.title, category: stack.at(-1) ? mdToText(stack.at(-1).title) : null,
        body: lines.slice(h.i + 1, next ? next.i : lines.length).join('\n'), anchor: slug(h.title) });
    } else stack.push(h);
  });
  return items;
}

function bulletItems(lines) {
  const raw = [];
  let cur = null;
  for (const ln of lines) {
    if (/^[-*]\s+/.test(ln)) { cur = [ln.replace(/^[-*]\s+/, '')]; raw.push(cur); }
    else if (cur && (/^\s+\S/.test(ln) || ln.trim() === '')) cur.push(ln);
    else cur = null;
  }
  return raw.map((a) => {
    let t = a.join('\n').trim(), label = '';
    const pm = t.match(/^\((public preview|preview|GA|general availability)\)\s*/i);
    if (pm) { label = pm[1]; t = t.slice(pm[0].length); }
    const bm = t.match(/^\*\*(.+?)\*\*\s*[:.–-]?\s*/);
    if (bm) return { rawTitle: bm[1].replace(/[:.]\s*$/, ''), label, body: t.slice(bm[0].length) || t };
    const plain = mdToText(t);
    const stop = plain.search(/[.:]\s/);
    const title = stop > 20 && stop < 130 ? plain.slice(0, stop) : clip(plain, 110);
    return { rawTitle: title, label, body: t };
  });
}

function tableItems(lines) {
  const rows = lines.filter((l) => /^\s*\|/.test(l))
    .map((l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim()));
  if (rows.length < 3) return [];
  const head = rows[0].map((h) => mdToText(h).toLowerCase());
  const col = (re) => head.findIndex((h) => re.test(h));
  const fi = Math.max(col(/feature|title|name/), 0), di = col(/description|detail/), pi = col(/preview|\bga\b|status|phase/), ti = col(/^type$/);
  return rows.slice(1)
    .filter((r) => !r.every((c) => /^:?-*:?$/.test(c)) && mdToText(r[0] || '').toLowerCase() !== head[0])
    .filter((r) => r[fi])
    .map((r) => ({ rawTitle: r[fi], label: [pi >= 0 ? r[pi] : '', ti >= 0 ? r[ti] : ''].join(' '),
      body: (di >= 0 ? r[di] : '') || '', linkFrom: r[fi] }));
}

// Entra puts "Type / Service category / Product capability" on one line under each title.
function entraMeta(body) {
  const m = body.match(/\*\*Type:\*\*\s*(.*?)\s*\*\*Service category:\*\*\s*(.*?)\s*\*\*Product capability:\*\*\s*(.*)/);
  if (!m) return { body };
  return { body: body.replace(m[0], ''), type: m[1].trim(), category: m[2].trim() };
}

// One Learn page -> items. Dates are filled in later, from `period`.
export function parseDoc(markdown, src) {
  const md = markdown.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  const out = [];
  const add = (raw, period, sectionAnchor) => {
    const meta = entraMeta(raw.body || '');
    const title = cleanTitle(raw.rawTitle);
    if (!title || title.length < 4) return;
    const text = mdToText(meta.body);
    const applies = text.match(/Applies to:\s*((?:\n?• [^\n]+)+)/);
    out.push({
      title: clip(title, 160),
      summary: clip(text.replace(/\n?Applies to:\s*((?:\n?• [^\n]+)+)/, '').trim(), 900),
      platforms: applies ? applies[1].split('\n').map((s) => s.replace(/^• /, '').trim()).filter(Boolean).slice(0, 8) : undefined,
      category: raw.category || meta.category || undefined,
      phase: phaseOf(raw.rawTitle, `${raw.label || ''} ${meta.type || ''}`),
      url: `${src.url}#${raw.anchor || sectionAnchor}`,
      more: firstLink(raw.linkFrom || '', src.url) || firstLink(meta.body, src.url) || undefined,
      period,
    });
  };

  for (const sec of h2Sections(md.split(/\r?\n/))) {
    const heading = mdToText(sec.title);
    if (/^(in this article|next steps|related content|see also|notices?|overview|additional resources|feedback)$/i.test(heading)) continue;
    const anchor = slug(sec.title);

    if (src.shape === 'items') {
      const day = parseDay(sec.lines.slice(0, 6).join(' ').match(/Date added:[^\n]*/i)?.[0] || '');
      if (!day) continue;
      add({ rawTitle: sec.title, body: sec.lines.join('\n').replace(/Date added:[^\n]*/i, ''), anchor },
        { start: day, end: day, exact: true,
          label: new Date(day).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }, anchor);
      continue;
    }

    if (src.shape === 'category') {
      for (const it of headingItems(sec.lines)) add({ ...it, category: it.category || heading }, null, anchor);
      continue;
    }

    const span = parsePeriod(sec.title);
    if (!span) continue;
    const period = { ...span, label: heading };
    let items = headingItems(sec.lines);
    if (!items.length) items = tableItems(sec.lines);
    if (!items.length) items = bulletItems(sec.lines);
    for (const it of items) add(it, period, anchor);
  }
  return out;
}

export function parseRss(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const tag = (n) => {
      const r = new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)</${n}>`).exec(b);
      return r ? r[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim() : '';
    };
    items.push({
      title: htmlToText(tag('title')),
      link: decodeEntities(tag('link')),
      date: tag('pubDate') || tag('dc:date'),
      author: htmlToText(tag('dc:creator')),
      description: htmlToText(tag('description')).replace(/\n?The post [\s\S]* appeared first on [\s\S]*$/, '').trim(),
      categories: [...b.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/g)]
        .map((c) => htmlToText(c[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1'))),
    });
  }
  return items;
}

// "February CY2027" -> "2027-02"
export function parseTarget(s) {
  const m = (s || '').match(new RegExp(`(${MONTH_RE})\\s+(?:CY)?(\\d{4})`, 'i'));
  return m ? `${m[2]}-${String(MONTHS.indexOf(m[1].toLowerCase()) + 1).padStart(2, '0')}` : null;
}
