// Fetch every source and fold the result into one feed. Uses only fetch and plain
// JS, so the same function runs under Node, in a GitHub Action or in a Worker.
//
// `prev` is the feed from the last run. It is what makes "new" mean something:
// an item we have not seen before is dated now, and a source that fails keeps the
// items it had.
//
// Fetching happens here; turning the text into items happens in items.mjs, through
// `parse`. By default that is a direct call. A host that can run the parsers where
// it can stop them passes its own (see host/isolate.mjs).

import { AREAS, DOCS, BLOGS, ROADMAP } from './sources.mjs';
import { JOBS } from './items.mjs';

const UA = 'roadmap-tracker/1.0';
// The largest file today is the roadmap at 3.5 MB; pages and blogs are under 0.5 MB.
const MAX_ROADMAP_BYTES = 16e6;
const MAX_PAGE_BYTES = 4e6;

const inline = async (job, args) => JOBS[job](...args);

async function get(url, accept, fetchImpl) {
  const res = await fetchImpl(url, {
    headers: { 'User-Agent': UA, Accept: accept },
    redirect: 'follow',
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

// The body as text, refusing anything over `max` bytes rather than reading on.
async function readText(res, max) {
  const tooLarge = () => new Error(`response was larger than ${Math.round(max / 1e6)} MB`);
  if (+res.headers.get('content-length') > max) throw tooLarge();
  if (!res.body?.getReader) {
    const text = await res.text();
    if (text.length > max) throw tooLarge();
    return text;
  }
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let text = '', size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); throw tooLarge(); }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function fromDoc(src, fetchImpl, now, parse) {
  const res = await get(src.url, 'text/markdown', fetchImpl);
  if (!/markdown/i.test(res.headers.get('content-type') || '')) throw new Error('page did not come back as Markdown');
  return parse('doc', [await readText(res, MAX_PAGE_BYTES), src.id, now]);
}

async function fromBlog(src, fetchImpl, now, parse) {
  const res = await get(src.url, 'application/rss+xml, application/xml, text/xml', fetchImpl);
  return parse('blog', [await readText(res, MAX_PAGE_BYTES), src.id, now]);
}

async function fromRoadmap(fetchImpl, now, parse) {
  const res = await get(ROADMAP.url, 'application/json', fetchImpl);
  return parse('roadmap', [await readText(res, MAX_ROADMAP_BYTES), now]);
}

export async function collect(prev, { now = Date.now(), fetchImpl = fetch, parse = inline } = {}) {
  const nowIso = new Date(now).toISOString();
  const prevById = new Map((prev?.items || []).map((i) => [i.id, i]));
  const prevSources = new Map((prev?.sources || []).map((s) => [s.id, s]));

  const jobs = [
    ...DOCS.map((s) => ({ src: s, kind: 'Release notes', run: () => fromDoc(s, fetchImpl, now, parse) })),
    ...BLOGS.map((s) => ({ src: s, kind: 'Blog', run: () => fromBlog(s, fetchImpl, now, parse) })),
    { src: ROADMAP, kind: 'Roadmap', run: () => fromRoadmap(fetchImpl, now, parse) },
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
