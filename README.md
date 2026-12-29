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

`VOICES` in `src/sources.mjs` is the placeholder for individual product managers' posts; nothing reads it yet.

## Layout

- `src/` parsing and collection: plain JS with `fetch` only, no dependencies.
- `public/` the page (`index.html`, `app.css`, `app.js`): static, reads `/api/feed`.
- `server.mjs` Node host for Docker: static files, `/feed.json`, `POST /api/refresh`, `/healthz`.
- `scripts/collect.mjs` and `.github/workflows/collect.yml` keep `public/feed.json` fresh for the hosted copy.

## Deploy

```bash
bash scripts/deploy.sh
```

Copies the project to `~/ms_cyber_roadmaps` on dockerserv, runs `docker compose up -d --build`, and adds the
`roadmap` block to `~/edge/Caddyfile` if it is missing (validated before and after, with a dated backup).

Run locally: `node server.mjs`, then http://127.0.0.1:8080.

## Public copy on Cloudflare Pages

**https://roadmap.entrahm.com** is the same page served by Cloudflare Pages (project `cyber-roadmap`), built from
this repo's `main` branch with no build step and `public/` as the output directory. A push deploys it.

Pages has no server, so the feed there is a static file:

- `.github/workflows/collect.yml` runs every two hours, calls `scripts/collect.mjs`, and commits
  `public/feed.json` when an item or a source's state changed (or after 12 hours, as a heartbeat).
- The page reads `feed.json`. The Docker server answers the same path from memory, so one front end serves both.
- "Check sources now" is hidden on the hosted copy; run the workflow by hand from the Actions tab instead.
- `public/_headers` carries the same security headers the Node server sends.

A scheduled Worker was not used because the account is on the free Workers plan, and parsing the 3.5 MB roadmap
file does not fit its 10 ms CPU allowance. The site has no sign-in; everything on it is public Microsoft material,
and read and saved state never leaves the browser.
