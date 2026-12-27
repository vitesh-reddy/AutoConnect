import { normalizeLinkedInUrl } from '../../utils/normalizeUrl.js';
import { orElse } from './elements.js';

const personKey = (name) =>
  String(name || '')
    .normalize('NFKC')
    .toLowerCase()
    .split(/[(,|·•]/)[0]
    .replace(/\s+/g, ' ')
    .trim();

/** Compares names ignoring case, spacing and trailing pronouns or credentials. */
export function isSamePerson(a, b) {
  const key = personKey(a);
  return key !== '' && key === personKey(b);
}

/** Profile key an invite link points at: null when it names nobody, '' when it is unusable. */
function inviteLinkKey(href) {
  let url;
  try {
    url = new URL(href, 'https://www.linkedin.com');
  } catch {
    return '';
  }
  if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return '';
  const vanityName = url.searchParams.get('vanityName');
  if (vanityName === null) return null;
  if (/[/\\?#]/.test(vanityName)) return '';
  return normalizeLinkedInUrl(`/in/${vanityName}`) || '';
}

/**
 * Decides whose Connect control this is. Sending an invitation cannot be undone, so anything that is not shown to be
 * the target's is refused.
 * @param {{ text: string, label: string, href: string|null }} control
 * @param {{ keys: string[], names: string[] }} owner Normalised profile URLs and display names
 * @returns {'own'|'unlabelled'|'other'|'not_connect'}
 */
export function classifyConnectControl({ text = '', label = '', href = null }, owner) {
  if (/\b(remove|disconnect|withdraw)\b/i.test(`${text} ${label}`)) return 'not_connect';

  const isInviteLink = Boolean(href && /invite/i.test(href));
  if (isInviteLink) {
    const key = inviteLinkKey(href);
    if (key !== null) return owner.keys.includes(key) ? 'own' : 'other';
  }

  const invitee = label.trim().match(/^invite\s+(.+?)\s+to connect$/i)?.[1];
  if (invitee) return owner.names.some((name) => isSamePerson(name, invitee)) ? 'own' : 'other';

  if (!/^\s*connect\s*$/i.test(text.trim().split('\n')[0])) return 'not_connect';
  return isInviteLink ? 'other' : 'unlabelled';
}

/**
 * Finds the target's own Connect control among `handles`. A control that names nobody is only accepted when it is the
 * single candidate.
 */
export async function pickOwnConnect(handles, owner) {
  let unlabelled = [];
  let refused = false;
  for (const el of handles) {
    const control = await orElse(
      el.evaluate((node) => ({
        text: node.innerText || '',
        label: node.getAttribute('aria-label') || '',
        href: node.closest('a')?.getAttribute('href') || null,
      })),
      null
    );
    if (!control) continue;
    const verdict = classifyConnectControl(control, owner);
    if (verdict === 'own') return { el, href: control.href, refused: false };
    if (verdict === 'other') refused = true;
    if (verdict === 'unlabelled') {
      // A menu item and the button inside it are the same control: keep the inner one.
      const outer = [];
      for (const prev of unlabelled) {
        if (
          !(await orElse(
            prev.evaluate((node, inner) => node.contains(inner), el),
            false
          ))
        )
          outer.push(prev);
      }
      unlabelled = [...outer, el];
    }
  }
  if (unlabelled.length === 1 && !refused) return { el: unlabelled[0], href: null, refused: false };
  return { el: null, href: null, refused: refused || unlabelled.length > 1 };
}
