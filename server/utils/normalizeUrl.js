/**
 * Turns every form of a LinkedIn profile link into `https://www.linkedin.com/in/<slug>`, or null when it is none. Also
 * runs inside the LinkedIn page during a sync, so it can only use its argument.
 */
export function normalizeLinkedInUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate = trimmed.startsWith('/') ? `https://www.linkedin.com${trimmed}` : trimmed;

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) {
    return null;
  }

  const match = parsed.pathname.match(/^\/in\/([^/]+)/i);
  if (!match) return null;

  let slug = match[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // Badly encoded: keep it as it is.
  }

  slug = slug.trim().replace(/\/+$/, '').toLowerCase();
  if (!slug) return null;

  // A decoded separator would make the URL point at someone else. Everything else stays decoded:
  // this URL is the unique key of rows already saved.
  slug = slug.replace(/[/\\?#]/g, (char) => encodeURIComponent(char).toLowerCase());

  return `https://www.linkedin.com/in/${slug}`;
}
