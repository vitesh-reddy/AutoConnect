/**
 * Normalizes any LinkedIn profile URL (full, regional subdomain, relative /in/ path,
 * or overlay subpath) to canonical `https://www.linkedin.com/in/<slug>`.
 * Returns null for non-profile or malformed URLs.
 */
export function normalizeLinkedInUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate = trimmed.startsWith('/')
    ? `https://www.linkedin.com${trimmed}`
    : trimmed;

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
    // Keep original segment if malformed percent-encoding.
  }

  slug = slug.trim().replace(/\/+$/, '').toLowerCase();
  if (!slug) return null;

  // A decoded separator would make the URL point at someone else. Everything else stays decoded:
  // this URL is the unique key of rows already saved.
  slug = slug.replace(/[/\\?#]/g, (char) => encodeURIComponent(char).toLowerCase());

  return `https://www.linkedin.com/in/${slug}`;
}
