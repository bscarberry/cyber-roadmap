# Cyber Roadmap

What Microsoft has shipped, is shipping and has announced for Intune, Defender and Entra, in one place, so it
can be read in a few minutes instead of followed on social media.

Public: **https://roadmap.entrahm.com** (Cloudflare Pages). Homelab: **https://roadmap.lan.mmind.network**
(dockerserv, compose project `roadmap`, behind `edge`).

## How it works for the reader

One list with a reading pane beside it, like a mail client. Selecting a row marks it read; read and saved state
is per item and lives in the browser (`localStorage`, keys `cr2.*`), per device.

- **Inbox**: everything unread (the last 30 days on a first visit), sorted by the attention it needs: plan for it
  (retirements, plan-for-change), shipped, in preview, roadmap moves, posts.
- **Saved**: rows kept with S. They stay after they age out of the feed.
- **Roadmap**: features not yet shipped, by target month, with past-due ones first and a square-per-feature chart.
  The collector records each change of target date or status, so a row can say "slipped to April".
- **Releases**: Microsoft's release notes for the last six months, by month.
- **Posts**: the product team blogs, last ten weeks.

Keys: J/K move, O open source, S save, U unread, X tick a row, E email, / search, 1 to 5 switch lists,
Shift+A mark all read.

**Emailing rows.** Tick rows (or use "Select all" on a group, or "Email all saved") and choose Email. A dialog
shows the plain-text list, editable, with an optional To address remembered in the browser. "Open in mail app"
hands it to the default mail app through a `mailto:` link, so nothing is sent by the server and no mail
credentials exist. Mail apps reject long links (the cut-off used is 1,900 characters, roughly three items with
summaries), so a longer list is copied to the clipboard and pasted into the message instead.

The look is a modern developer-tool one: graphite neutrals, hairline borders, Geist with Geist Mono for dates and
metadata, one violet accent, and a coloured dot per area. The reasoning is in the comment at the top of `public/app.css`.
The four areas are Endpoint security, XDR, Identity and Endpoint management.

## Where the data comes from

All public, no credentials. The list is `src/sources.mjs`; adding a source is one entry there.

| Kind | Source | How |
|---|---|---|
| Roadmap | Microsoft 365 roadmap | JSON API, filtered to Intune / Entra / Defender / Sentinel |
| Release notes | Learn "what's new" pages for Intune, Autopilot, Defender for Endpoint, XDR, Office 365, Cloud Apps, Identity, Entra | Learn returns Markdown for `Accept: text/markdown` |
| In development | Intune "in development" page | same |
| Blogs | Tech Community boards and the Microsoft Security Blog | RSS |

The Microsoft 365 roadmap carries little for Defender (it is mostly Intune, Entra and Defender for Office 365),
so Defender's forward view comes mainly from preview entries in its release notes.

`src/collect.mjs` fetches everything and merges it with the previous feed. An item not seen before is dated when
it was first seen, which is what makes it show as new. A source that fails keeps the items it had. The server
checks every 60 minutes (`REFRESH_MINUTES`) and saves the feed to the `roadmap-data` volume.

What Microsoft sends is treated as untrusted. A response over its size limit (16 MB for the roadmap, 4 MB for a
page or blog) is refused. Turning the text into items (`src/items.mjs`) runs in a separate, short-lived Node process
per source (`host/isolate.mjs`) with a 15-second limit and a 160 MB heap; a source that overruns either is reported
as failed and keeps the items it had, and the process serving the site is never the one doing the parsing.

`VOICES` in `src/sources.mjs` is the placeholder for individual product managers' posts; nothing reads it yet.

## Layout

- `src/` parsing and collection: plain JS with `fetch` only, no dependencies.
- `host/` runs the parsers in child processes with time and memory limits (Node only).
- `public/` the page (`index.html`, `app.css`, `app.js`): static, reads `feed.json`.
- `server.mjs` Node host for Docker: static files, `/feed.json`, `POST /api/refresh`, `/healthz`.
- `scripts/collect.mjs` and `.github/workflows/collect.yml` keep `public/feed.json` fresh for the hosted copy.

## Deploy

```bash
bash scripts/deploy.sh
```

Copies the project to `~/ms_cyber_roadmaps` on dockerserv, runs `docker compose build --pull` and `up -d`, and adds
the `roadmap` block to `~/edge/Caddyfile` if it is missing (validated before and after, with a dated backup). The
image is `node:24-bookworm-slim`, pulled fresh on every deploy so it carries the current Node 24 security release;
redeploy now and then to pick those up. The container runs read-only as a non-root user with no capabilities, a
768 MB memory limit and no host port.

Run locally: `node server.mjs`, then http://127.0.0.1:8080.

## Public copy on Cloudflare Pages

**https://roadmap.entrahm.com** is the same page served by Cloudflare Pages (project `cyber-roadmap`), built from
this repo's `main` branch with no build step and `public/` as the output directory. A push deploys it.

Pages has no server, so the feed there is a static file:

- `.github/workflows/collect.yml` runs every two hours, calls `scripts/collect.mjs`, and commits
  `public/feed.json` when an item or a source's state changed (or after 12 hours, as a heartbeat).
- The page reads `feed.json`. The Docker server answers the same path from memory, so one front end serves both.
- "Check sources now" is hidden on the hosted copy; run the workflow by hand from the Actions tab instead. A run
  started by hand always writes the feed, so the page shows the new check time.
- `public/_headers` carries the same security headers the Node server sends, plus HSTS.

A scheduled Worker was not used because the account is on the free Workers plan, and parsing the 3.5 MB roadmap
file does not fit its 10 ms CPU allowance. The site has no sign-in; everything on it is public Microsoft material,
and read and saved state never leaves the browser.

### Keeping the public copy safe

Whoever can push to `main` decides what the site serves, so the things to protect are the GitHub account, the
workflow and the Cloudflare account.

- The workflow's actions are pinned to commit hashes, and the repo refuses unpinned actions and actions not
  published by GitHub. To update one, change the hash and the version comment in `collect.yml` together.
- The page escapes everything it takes from the feed and only links to `https://` addresses; the content security
  policy in `_headers` blocks inline script as a second line of defence.
- If the Pages project is ever deleted, delete the `roadmap` DNS record in the same sitting. A record left pointing
  at a `pages.dev` name nobody owns can be claimed by someone else.
- If a sign-in is ever put in front of `roadmap.entrahm.com`, protect `cyber-roadmap-020.pages.dev` too: it serves
  the same files.
