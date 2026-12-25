const AVATAR_TONES = [
  'bg-[#e6efe9] text-[#1d5440] dark:bg-[#1a2e26] dark:text-[#7ccaa8]',
  'bg-[#f1e8dc] text-[#6d4519] dark:bg-[#2d2317] dark:text-[#e1b178]',
  'bg-[#eae9f1] text-[#3e3a66] dark:bg-[#232234] dark:text-[#b2aee0]',
  'bg-[#f3e6e4] text-[#73352e] dark:bg-[#2e1e1c] dark:text-[#df9e96]',
  'bg-[#e7eef0] text-[#284f59] dark:bg-[#1b292e] dark:text-[#89bcc7]',
];

export function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function getAvatarTone(seed = '') {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export function normalizeUrlClient(rawUrl = '') {
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return '';
  try {
    const withHost = trimmed.startsWith('/') ? `https://www.linkedin.com${trimmed}` : trimmed;
    const parsed = new URL(withHost);
    if (!parsed.hostname.toLowerCase().endsWith('linkedin.com')) return '';
    const match = parsed.pathname.match(/^\/in\/([^/]+)/i);
    if (!match) return '';
    return `https://www.linkedin.com/in/${decodeURIComponent(match[1]).toLowerCase()}`;
  } catch {
    return '';
  }
}
