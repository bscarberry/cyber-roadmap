// Refresh public/feed.json for the hosted (Cloudflare Pages) copy of the site.
//
// Run by .github/workflows/collect.yml on a schedule. It reads the committed feed,
// collects from every source, and rewrites the file only when something in it
// changed or the last write is more than 12 hours old, so the repo is not
// committed to (and the site not rebuilt) every run for nothing. A run started by
// hand sets FEED_FORCE=1 and always writes, so the page shows the new check time.
import { readFile, writeFile } from 'node:fs/promises';
import { collect } from '../src/collect.mjs';
import { isolatedParse } from '../host/isolate.mjs';

const FILE = new URL('../public/feed.json', import.meta.url);
const HEARTBEAT_HOURS = 12;
const MAX_FEED_BYTES = 5e6;   // today's feed is under 0.5 MB

let prev = null;
try { prev = JSON.parse(await readFile(FILE, 'utf8')); } catch { /* first run */ }

const feed = await collect(prev, { parse: isolatedParse() });
const ok = feed.sources.filter((s) => s.ok).length;
console.log(`${feed.items.length} items, ${ok}/${feed.sources.length} sources answered`);
for (const s of feed.sources.filter((x) => !x.ok)) console.log(`  failed: ${s.name}: ${s.error}`);
if (!ok) { console.error('No source answered; leaving the feed as it was.'); process.exit(1); }

// What the reader would notice: the items, and which sources are failing.
const shape = (f) => JSON.stringify([f?.items, f?.sources?.map((s) => [s.id, s.ok, s.count])]);
const age = prev ? (Date.now() - Date.parse(prev.generatedAt)) / 36e5 : Infinity;
const forced = process.env.FEED_FORCE === '1';
if (!forced && shape(prev) === shape(feed) && age < HEARTBEAT_HOURS) { console.log('Nothing changed; feed left as it was.'); process.exit(0); }

const json = JSON.stringify(feed);
if (json.length > MAX_FEED_BYTES) { console.error(`The new feed is ${json.length} bytes, which cannot be right; leaving the feed as it was.`); process.exit(1); }
await writeFile(FILE, json);
console.log('Feed written.');
