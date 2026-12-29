// Fetch every source and fold the result into one feed. Uses only fetch and plain
// JS, so the same function can run on a schedule in a Cloudflare Worker.
//
// `prev` is the feed from the last run. It is what makes "new" mean something:
// an item we have not seen before is dated now, and a source that fails keeps the
// items it had.

import { AREAS, DOCS, BLOGS, ROADMAP, areaFor } from './sources.mjs';
import { parseDoc, parseRss, parseTarget, htmlToText, clip, hash, slug, phaseOf } from './parse.mjs';

const DAY = 864e5;
const UA = 'roadmap-tracker/1.0';
const KEEP_RELEASE_DAYS = 200;
const KEEP_POST_DAYS = 75;
const KEEP_LAUNCHED_DAYS = 120;

async function get(url, accept, fetchImpl) {
  const res = await fetchImpl(url, {
    headers: { 'User-Agent': UA, Accept: accept },
    redirect: 'follow',
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

async function fromDoc(src, fetchImpl, now) {
  const res = await get(src.url, 'text/markdown', fetchImpl);
  if (!/markdown/i.test(res.headers.get('content-type') || '')) throw new Error('page did not come back as Markdown');
  const parsed = parseDoc(await res.text(), src);
  if (!parsed.length) throw new Error('no items found; the page layout may have changed');
  return parsed
    .filter((p) => !p.period || p.period.end >= now - KEEP_RELEASE_DAYS * DAY)
    .map((p) => ({
      id: `${src.id}-${hash(`${slug(p.title)}|${p.period?.label || ''}`)}`,
      kind: p.period ? 'release' : 'planned',
      source: src.id, sourceName: src.name, product: src.product,
      area: src.id.startsWith('intune') && /device security|endpoint security/i.test(p.category || '') ? 'endpoint' : src.area,
      title: p.title, summary: p.summary, url: p.url, more: p.more,
      category: p.category, platforms: p.platforms, phase: p.phase,
      period: p.period?.label,
      periodStart: p.period ? new Date(p.period.start).toISOString() : undefined,
      exact: p.period?.exact || p.period?.week || undefined,
    }));
}

async function fromBlog(src, fetchImpl, now) {
  const res = await get(src.url, 'application/rss+xml, application/xml, text/xml', fetchImpl);
  const posts = parseRss(await res.text());
  if (!posts.length) throw new Error('feed had no posts');
  const out = [];
  for (const p of posts) {
    const when = Date.parse(p.date);
    if (!p.title || !/^https:\/\//.test(p.link) || !Number.isFinite(when)) continue;
    if (when < now - KEEP_POST_DAYS * DAY) continue;
    const text = `${p.title} ${p.categories.join(' ')} ${p.description.slice(0, 600)}`;
    if (src.match && !src.match.test(text)) continue;
    out.push({
      id: `${src.id}-${hash(p.link)}`,
      kind: 'post',
      source: src.id, sourceName: src.name, product: src.product,
      area: src.sort ? areaFor(`${p.title} ${p.categories.join(' ')}`, src.area) : src.area,
      title: clip(p.title, 200), summary: clip(p.description, 600), url: p.link,
      author: p.author || undefined,
      phase: phaseOf(p.title),
      date: new Date(when).toISOString(),
    });
  }
  return out;
}

async function fromRoadmap(fetchImpl, now) {
  const res = await get(ROADMAP.url, 'application/json', fetchImpl);
  const rows = await res.json();
  if (!Array.isArray(rows) || !rows.length) throw new Error('roadmap came back empty');
  const out = [];
  for (const r of rows) {
    const products = (r.tagsContainer?.products || []).map((t) => t.tagName);
    const ours = products.find((p) => ROADMAP.products.test(p));
    if (!ours) continue;
    const modified = Date.parse(`${r.modified}Z`), created = Date.parse(`${r.created}Z`);
    if (r.status === 'Launched' && modified < now - KEEP_LAUNCHED_DAYS * DAY) continue;
    const product = ours.replace(/^Microsoft (365 )?/, '').replace(/^Defender$/, 'Defender XDR');
    const fallback = /intune/i.test(ours) ? 'mgmt' : /entra|identity/i.test(ours) ? 'identity' : /endpoint/i.test(ours) ? 'endpoint' : 'xdr';
    const phases = (r.tagsContainer?.releasePhase || []).map((t) => t.tagName).join(' ');
    out.push({
      id: `rm-${r.id}`,
      kind: 'roadmap',
      source: ROADMAP.id, sourceName: ROADMAP.name, product,
      area: /intune|entra/i.test(ours) ? fallback : areaFor(r.title, fallback),
      title: clip(String(r.title).replace(/^Microsoft (Intune|Entra[^:]*|Defender[^:]*):\s*/i, ''), 200),
      summary: clip(htmlToText(r.description || ''), 900),
      url: ROADMAP.link(r.id),
      more: /^https:\/\//.test(r.moreInfoLink || '') ? r.moreInfoLink : undefined,
      status: r.status,
      phase: r.status === 'Cancelled' ? 'retire' : phaseOf(r.title, /preview/i.test(phases) && !/general/i.test(phases) ? 'preview' : ''),
      target: parseTarget(r.publicDisclosureAvailabilityDate) || undefined,
      previewTarget: parseTarget(r.publicPreviewDate) || undefined,
      platforms: (r.tagsContainer?.platforms || []).map((t) => t.tagName).slice(0, 8),
      added: Math.abs(modified - created) < DAY || undefined,
      date: new Date(Number.isFinite(modified) ? modified : now).toISOString(),
    });
  }
  return out;
}

export async function collect(prev, { now = Date.now(), fetchImpl = fetch } = {}) {
  const nowIso = new Date(now).toISOString();
  const prevById = new Map((prev?.items || []).map((i) => [i.id, i]));
  const prevSources = new Map((prev?.sources || []).map((s) => [s.id, s]));

  const jobs = [
    ...DOCS.map((s) => ({ src: s, kind: 'Release notes', run: () => fromDoc(s, fetchImpl, now) })),
    ...BLOGS.map((s) => ({ src: s, kind: 'Blog', run: () => fromBlog(s, fetchImpl, now) })),
    { src: ROADMAP, kind: 'Roadmap', run: () => fromRoadmap(fetchImpl, now) },
  ];
  const results = await Promise.allSettled(jobs.map((j) => j.run()));

  const items = [], sources = [];
  results.forEach((res, k) => {
    const { src, kind } = jobs[k];
    const before = prevSources.get(src.id);
    const page = src.link ? 'https://www.microsoft.com/microsoft-365/roadmap' : src.url.replace(/^(https:\/\/techcommunity[^?]+)\/rss\/board\?board\.id=.*/, 'https://techcommunity.microsoft.com');
    if (res.status === 'rejected') {
      // Keep what we had, so one bad fetch never empties a section.
      const kept = (prev?.items || []).filter((i) => i.source === src.id);
      items.push(...kept);
      sources.push({ id: src.id, name: src.name, kind, url: page, ok: false, count: kept.length,
        error: String(res.reason?.message || res.reason).slice(0, 200), checked: nowIso, lastOk: before?.lastOk || null });
      return;
    }
    // The first time we read a source, its items keep their published dates.
    // After that, anything unseen is news as of now.
    const firstRead = !before?.lastOk;
    for (const it of res.value) {
      const old = prevById.get(it.id);
      if (it.kind === 'release' || it.kind === 'planned') {
        if (old) it.date = old.date;
        else if (firstRead) it.date = it.periodStart || null;
        else it.date = nowIso;
      }
      // Remember when a roadmap entry's date or status moves, so the site can say
      // "slipped to April" rather than just "updated".
      if (it.kind === 'roadmap' && old) {
        const history = [...(old.history || [])];
        if ((old.target || null) !== (it.target || null)) history.push({ at: nowIso, what: 'target', from: old.target || null, to: it.target || null });
        if (old.status !== it.status) history.push({ at: nowIso, what: 'status', from: old.status, to: it.status });
        if (history.length) it.history = history.slice(-8);
      }
      it.firstSeen = old?.firstSeen || (firstRead ? it.date : nowIso);
      items.push(it);
    }
    sources.push({ id: src.id, name: src.name, kind, url: page, ok: true, count: res.value.length, checked: nowIso, lastOk: nowIso });
  });

  items.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return { generatedAt: nowIso, areas: AREAS, sources, items };
}
