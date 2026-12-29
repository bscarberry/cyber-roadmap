// Raw text from one source -> the items the site shows. Pure functions: text in,
// plain objects out, no network and no Node-only APIs.
//
// This is the one place where text we do not control meets our regular
// expressions, so a host can choose to run these jobs somewhere it can stop them.
// The Node hosts do: host/isolate.mjs gives each job its own worker thread with a
// time limit and a memory limit. Anywhere else, collect() calls them directly.

import { DOCS, BLOGS, ROADMAP, areaFor } from './sources.mjs';
import { parseDoc, parseRss, parseTarget, htmlToText, clip, hash, slug, phaseOf } from './parse.mjs';

const DAY = 864e5;
const KEEP_RELEASE_DAYS = 200;
const KEEP_POST_DAYS = 75;
const KEEP_LAUNCHED_DAYS = 120;

// Ceilings, several times anything Microsoft publishes today, so one odd page
// cannot bloat the feed. Titles and summaries are already clipped where they are read.
const MAX_ITEMS = 800;        // per source
const MAX_URL = 600;
const short = (s, max) => { const t = String(s ?? ''); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const okUrl = (u) => typeof u === 'string' && u.length <= MAX_URL && /^https:\/\//.test(u);

function docItems(markdown, srcId, now) {
  const src = DOCS.find((s) => s.id === srcId);
  const parsed = parseDoc(markdown, src);
  if (!parsed.length) throw new Error('no items found; the page layout may have changed');
  return parsed
    .filter((p) => !p.period || p.period.end >= now - KEEP_RELEASE_DAYS * DAY)
    .slice(0, MAX_ITEMS)
    .map((p) => ({
      id: `${src.id}-${hash(`${slug(p.title)}|${p.period?.label || ''}`)}`,
      kind: p.period ? 'release' : 'planned',
      source: src.id, sourceName: src.name, product: src.product,
      area: src.id.startsWith('intune') && /device security|endpoint security/i.test(p.category || '') ? 'endpoint' : src.area,
      title: p.title, summary: p.summary,
      url: okUrl(p.url) ? p.url : src.url,
      more: okUrl(p.more) ? p.more : undefined,
      category: p.category ? short(p.category, 200) : p.category,
      platforms: p.platforms ? p.platforms.map((s) => short(s, 300)) : p.platforms,
      phase: p.phase,
      period: p.period ? short(p.period.label, 120) : undefined,
      periodStart: p.period ? new Date(p.period.start).toISOString() : undefined,
      exact: p.period?.exact || p.period?.week || undefined,
    }));
}

function blogItems(xml, srcId, now) {
  const src = BLOGS.find((s) => s.id === srcId);
  const posts = parseRss(xml);
  if (!posts.length) throw new Error('feed had no posts');
  const out = [];
  for (const p of posts) {
    const when = Date.parse(p.date);
    if (!p.title || !okUrl(p.link) || !Number.isFinite(when)) continue;
    if (when < now - KEEP_POST_DAYS * DAY) continue;
    const text = `${p.title} ${p.categories.join(' ')} ${p.description.slice(0, 600)}`;
    if (src.match && !src.match.test(text)) continue;
    out.push({
      id: `${src.id}-${hash(p.link)}`,
      kind: 'post',
      source: src.id, sourceName: src.name, product: src.product,
      area: src.sort ? areaFor(`${p.title} ${p.categories.join(' ')}`, src.area) : src.area,
      title: clip(p.title, 200), summary: clip(p.description, 600), url: p.link,
      author: p.author ? short(p.author, 120) : undefined,
      phase: phaseOf(p.title),
      date: new Date(when).toISOString(),
    });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

function roadmapItems(json, now) {
  let rows;
  try { rows = JSON.parse(json); } catch { throw new Error('roadmap did not come back as JSON'); }
  if (!Array.isArray(rows) || !rows.length) throw new Error('roadmap came back empty');
  const out = [];
  for (const r of rows) {
    const products = (r.tagsContainer?.products || []).map((t) => t.tagName);
    const ours = products.find((p) => ROADMAP.products.test(p));
    if (!ours || !/^\d{1,12}$/.test(String(r.id))) continue;
    const modified = Date.parse(`${r.modified}Z`), created = Date.parse(`${r.created}Z`);
    if (r.status === 'Launched' && modified < now - KEEP_LAUNCHED_DAYS * DAY) continue;
    const product = ours.replace(/^Microsoft (365 )?/, '').replace(/^Defender$/, 'Defender XDR');
    const fallback = /intune/i.test(ours) ? 'mgmt' : /entra|identity/i.test(ours) ? 'identity' : /endpoint/i.test(ours) ? 'endpoint' : 'xdr';
    const phases = (r.tagsContainer?.releasePhase || []).map((t) => t.tagName).join(' ');
    out.push({
      id: `rm-${r.id}`,
      kind: 'roadmap',
      source: ROADMAP.id, sourceName: ROADMAP.name, product: short(product, 80),
      area: /intune|entra/i.test(ours) ? fallback : areaFor(r.title, fallback),
      title: clip(String(r.title).replace(/^Microsoft (Intune|Entra[^:]*|Defender[^:]*):\s*/i, ''), 200),
      summary: clip(htmlToText(r.description || ''), 900),
      url: ROADMAP.link(r.id),
      more: okUrl(r.moreInfoLink) ? r.moreInfoLink : undefined,
      status: typeof r.status === 'string' ? short(r.status, 40) : r.status,
      phase: r.status === 'Cancelled' ? 'retire' : phaseOf(r.title, /preview/i.test(phases) && !/general/i.test(phases) ? 'preview' : ''),
      target: parseTarget(r.publicDisclosureAvailabilityDate) || undefined,
      previewTarget: parseTarget(r.publicPreviewDate) || undefined,
      platforms: (r.tagsContainer?.platforms || []).slice(0, 8).map((t) => (typeof t.tagName === 'string' ? short(t.tagName, 300) : t.tagName)),
      added: Math.abs(modified - created) < DAY || undefined,
      date: new Date(Number.isFinite(modified) ? modified : now).toISOString(),
    });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

export const JOBS = { doc: docItems, blog: blogItems, roadmap: roadmapItems };
