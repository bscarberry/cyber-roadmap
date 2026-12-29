// The Docker host for the site: serves public/, keeps the feed fresh, remembers it
// across restarts. The public copy on Cloudflare Pages has no server: there a GitHub
// Action runs scripts/collect.mjs and commits public/feed.json (see README).
//
// This process never parses what Microsoft sends. That happens in short-lived child
// processes with a time and memory limit (host/isolate.mjs), so a bad page cannot
// stall or sink the site.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { collect } from './src/collect.mjs';
import { isolatedParse } from './host/isolate.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const FEED_FILE = path.join(DATA_DIR, 'feed.json');
const PORT = +(process.env.PORT || 8080);
const REFRESH_MIN = Math.max(10, +(process.env.REFRESH_MINUTES || 60));
const MANUAL_GAP_MS = 2 * 60 * 1000;
const MAX_FEED_BYTES = 5e6;   // today's feed is under 0.5 MB
const parse = isolatedParse();

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

let feed = null, feedGz = null, running = null, lastRun = 0, nextRun = 0;

function setFeed(f) {
  feed = f;
  feedGz = zlib.gzipSync(JSON.stringify({ ...f, nextCheck: new Date(nextRun).toISOString() }));
}

async function refresh() {
  if (running) return running;
  running = (async () => {
    lastRun = Date.now();
    nextRun = lastRun + REFRESH_MIN * 60000;
    try {
      const next = await collect(feed, { parse });
      const json = JSON.stringify(next);
      if (json.length > MAX_FEED_BYTES) throw new Error(`new feed is ${json.length} bytes; keeping the last one`);
      setFeed(next);
      await fs.mkdir(DATA_DIR, { recursive: true });
      const tmp = `${FEED_FILE}.tmp`;
      await fs.writeFile(tmp, json);
      await fs.rename(tmp, FEED_FILE);
      const bad = next.sources.filter((s) => !s.ok).map((s) => s.id);
      console.log(`${next.generatedAt} refreshed: ${next.items.length} items${bad.length ? `, failed: ${bad.join(', ')}` : ''}`);
    } catch (e) {
      console.error(`${new Date().toISOString()} refresh failed: ${e?.stack || e}`);
    } finally { running = null; }
  })();
  return running;
}

function send(res, status, headers, body) {
  res.writeHead(status, { ...SECURITY, ...headers });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return send(res, feed ? 200 : 503, { 'Content-Type': 'text/plain' }, feed ? 'ok' : 'starting');

    if (url.pathname === '/feed.json' || url.pathname === '/api/feed') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { Allow: 'GET' }, '');
      if (!feedGz) return send(res, 503, { 'Content-Type': 'application/json', 'Retry-After': '5' }, '{"starting":true}');
      return send(res, 200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-cache' }, feedGz);
    }

    if (url.pathname === '/api/refresh') {
      if (req.method !== 'POST') return send(res, 405, { Allow: 'POST' }, '');
      const wait = lastRun + MANUAL_GAP_MS - Date.now();
      if (!running && wait > 0) return send(res, 429, { 'Content-Type': 'application/json', 'Retry-After': String(Math.ceil(wait / 1000)) }, JSON.stringify({ waitSeconds: Math.ceil(wait / 1000) }));
      await refresh();
      return send(res, 200, { 'Content-Type': 'application/json' }, JSON.stringify({ generatedAt: feed?.generatedAt || null }));
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { Allow: 'GET' }, '');
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.join(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, {}, 'Not found');
    const body = await fs.readFile(file).catch(() => null);
    if (!body) return send(res, 404, { 'Content-Type': 'text/plain' }, 'Not found');
    return send(res, 200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }, req.method === 'HEAD' ? '' : body);
  } catch (e) {
    console.error(e);
    send(res, 500, { 'Content-Type': 'text/plain' }, 'Server error');
  }
});

try { setFeed(JSON.parse(await fs.readFile(FEED_FILE, 'utf8'))); console.log(`loaded saved feed from ${feed.generatedAt}`); }
catch { console.log('no saved feed; first fetch starting'); }

server.listen(PORT, () => console.log(`listening on :${PORT}, checking sources every ${REFRESH_MIN} min`));
refresh();
setInterval(refresh, REFRESH_MIN * 60000).unref?.();
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
