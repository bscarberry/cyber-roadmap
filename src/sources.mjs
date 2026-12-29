// What the site watches. Adding a source is one entry here; nothing else changes.
//
// Areas are the four things the site is organised around:
//   endpoint  Endpoint security      xdr   XDR
//   identity  Identity               mgmt  Endpoint management

export const AREAS = {
  endpoint: 'Endpoint security',
  xdr: 'XDR',
  identity: 'Identity',
  mgmt: 'Endpoint management',
};

const LEARN = 'https://learn.microsoft.com/en-us/';
const TC = 'https://techcommunity.microsoft.com/t5/s/gxcuf89792/rss/board?board.id=';

// Microsoft Learn release notes. Learn serves any page as Markdown when asked
// (Accept: text/markdown), which is far steadier to parse than its HTML.
//   shape 'dated'    h2 is a month or a week; the items sit under it
//   shape 'category' h2 is a topic; h3 items carry no date (Intune "in development")
//   shape 'items'    every h2 is an item with a "Date added:" line (Autopilot)
export const DOCS = [
  { id: 'intune-new', product: 'Intune', area: 'mgmt', shape: 'dated', name: "What's new in Intune",
    url: LEARN + 'intune/whats-new/' },
  { id: 'intune-dev', product: 'Intune', area: 'mgmt', shape: 'category', name: 'Intune in development',
    url: LEARN + 'intune/whats-new/in-development' },
  { id: 'autopilot-new', product: 'Autopilot', area: 'mgmt', shape: 'items', name: "What's new in Autopilot",
    url: LEARN + 'autopilot/whats-new' },
  { id: 'mde-new', product: 'Defender for Endpoint', area: 'endpoint', shape: 'dated', name: "What's new in Defender for Endpoint",
    url: LEARN + 'defender-endpoint/whats-new-in-microsoft-defender-endpoint' },
  { id: 'xdr-new', product: 'Defender XDR', area: 'xdr', shape: 'dated', name: "What's new in Defender XDR",
    url: LEARN + 'defender-xdr/whats-new' },
  { id: 'mdo-new', product: 'Defender for Office 365', area: 'xdr', shape: 'dated', name: "What's new in Defender for Office 365",
    url: LEARN + 'defender-office-365/defender-for-office-365-whats-new' },
  { id: 'mda-new', product: 'Defender for Cloud Apps', area: 'xdr', shape: 'dated', name: "What's new in Defender for Cloud Apps",
    url: LEARN + 'defender-cloud-apps/release-notes' },
  { id: 'mdi-new', product: 'Defender for Identity', area: 'identity', shape: 'dated', name: "What's new in Defender for Identity",
    url: LEARN + 'defender-for-identity/whats-new' },
  { id: 'entra-new', product: 'Entra', area: 'identity', shape: 'dated', name: 'Entra releases and announcements',
    url: LEARN + 'entra/fundamentals/whats-new' },
];

// Product blogs (RSS). `match` keeps only posts that mention our products, for
// blogs that cover more than we care about. `sort: true` lets a post move to a
// better-fitting area based on its wording.
const OURS = /\b(defender|entra|intune|xdr|sentinel|autopilot|autopatch|conditional access|passkeys?|identity|endpoint)\b/i;
export const BLOGS = [
  { id: 'blog-intune', name: 'Intune Blog', product: 'Intune', area: 'mgmt', url: TC + 'MicrosoftIntuneBlog' },
  { id: 'blog-intune-cs', name: 'Intune Customer Success', product: 'Intune', area: 'mgmt', url: TC + 'IntuneCustomerSuccess' },
  { id: 'blog-xdr', name: 'Defender XDR Blog', product: 'Defender XDR', area: 'xdr', sort: true, url: TC + 'MicrosoftThreatProtectionBlog' },
  { id: 'blog-entra', name: 'Entra Blog', product: 'Entra', area: 'identity', url: TC + 'microsoft-entra-blog' },
  { id: 'blog-sentinel', name: 'Sentinel Blog', product: 'Sentinel', area: 'xdr', url: TC + 'MicrosoftSentinelBlog' },
  { id: 'blog-exposure', name: 'Security Exposure Management Blog', product: 'Exposure Management', area: 'xdr', url: TC + 'SecurityExposureManagement' },
  { id: 'blog-seccommunity', name: 'Microsoft Security Community Blog', product: 'Microsoft Security', area: 'xdr', sort: true, match: OURS, url: TC + 'microsoft-security-blog' },
  { id: 'blog-security', name: 'Microsoft Security Blog', product: 'Microsoft Security', area: 'xdr', sort: true, match: OURS,
    url: 'https://www.microsoft.com/en-us/security/blog/feed/' },
  { id: 'blog-winitpro', name: 'Windows IT Pro Blog', product: 'Windows', area: 'mgmt', sort: true,
    match: /\b(intune|autopatch|autopilot|hotpatch|secure boot|windows update|defender|entra|management)\b/i, url: TC + 'Windows-ITPro-blog' },
];

// The public Microsoft 365 roadmap. One large JSON file for every product; we keep
// the rows tagged with ours.
export const ROADMAP = {
  id: 'm365-roadmap',
  name: 'Microsoft 365 roadmap',
  url: 'https://www.microsoft.com/releasecommunications/api/v1/m365',
  link: (id) => `https://www.microsoft.com/microsoft-365/roadmap?featureid=${id}`,
  products: /^(Microsoft Intune|Microsoft Entra|Microsoft Defender|Microsoft 365 Defender|Microsoft Sentinel)/i,
};

// People to follow (product managers and the like). Empty for now: when social
// posts are brought in, each entry becomes a source of kind 'post' with an author,
// and the Posts page already shows authors.
//   { name: 'Jane Doe', role: 'Intune PM', area: 'mgmt', feed: 'https://…/rss' }
export const VOICES = [];

// Sort a piece of text into an area by the product words it uses.
export function areaFor(text, fallback) {
  if (/\b(intune|autopilot|autopatch|endpoint management|company portal|windows update|hotpatch)\b/i.test(text)) return 'mgmt';
  if (/\b(entra|identity|identities|conditional access|passkeys?|authenticator|sign-in)\b/i.test(text)) return 'identity';
  if (/\b(defender for endpoint|endpoint security|antivirus|attack surface reduction|edr|vulnerability management)\b/i.test(text)) return 'endpoint';
  return fallback;
}
