/**
 * The words of a name, for comparing: lower case, without accents. Runs here and in the page, so it
 * can use nothing but its arguments.
 */
export function nameWords(text, nameless) {
  const plain = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return (plain.match(/\p{L}[\p{L}\p{M}\p{N}]*/gu) ?? []).filter((word) => !nameless.includes(word));
}

/**
 * Runs inside the page, so it can only use its arguments. Reads what is on screen without
 * changing anything, and returns it together with the elements needed for the next step.
 */
export function scanPage(normalize, nameWords, list, controls, phrases) {
  const MANY = Symbol('more than one person');
  const main = document.querySelector('main, [role="main"]');
  const { lang } = document.documentElement;
  const data = {
    path: location.pathname,
    english: !lang || phrases.english.test(lang),
    declaresLanguage: Boolean(lang),
    rows: [],
    mentions: [],
    strayEvidence: false,
    total: 0,
    empty: false,
    loading: false,
    atBottom: false,
    morePages: false,
  };
  if (!main) return { data, button: null, lastRow: null, scrollers: [] };

  const clean = (text) => (text || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    // `display: contents` has no box of its own, so its parent decides.
    let box = el;
    while (getComputedStyle(box).display === 'contents') box = box.parentElement;
    return box.checkVisibility({ visibilityProperty: true });
  };
  const labelsOf = (el) => [el.getAttribute('aria-label'), el.getAttribute('title')].map(clean).filter(Boolean);
  const shortText = (el) => (el.childElementCount <= 4 && el.textContent.length <= 200 ? clean(el.textContent) : '');

  // Side panels and menus are not the list.
  const elements = [];
  (function collect(parent) {
    for (const el of parent.children) {
      if (el.matches('aside, nav, footer, script, style, template')) continue;
      elements.push(el);
      collect(el);
    }
  })(main);

  /** The person a link leads to: a slug, '' when it cannot be read, or null when it is no profile link. */
  const personOf = (link) => {
    const url = normalize(link.href);
    if (url) return url.split('/in/')[1].normalize('NFC');
    try {
      const { hostname, pathname } = new URL(link.href);
      return /(^|\.)linkedin\.com$/i.test(hostname) && /^\/in(\/|$)/i.test(pathname) ? '' : null;
    } catch {
      return '';
    }
  };

  /** Whether a link only names somebody in a sentence about the person whose row this is. */
  const isMention = (link) => {
    const own = clean(link.textContent);
    let around = link.parentElement;
    while (around !== main && clean(around.textContent) === own) around = around.parentElement;
    if (!own) {
      // A picture says as much as the name beside it.
      const name = [...around.querySelectorAll('a')].find(
        (other) => clean(other.textContent) && personOf(other) === personOf(link)
      );
      if (name) return isMention(name);
    }
    const after = document.createRange();
    after.setStartAfter(link);
    after.setEnd(around, around.childNodes.length);
    return phrases.mention.test(clean(after.toString())) || phrases.mentionLink.test(own);
  };

  // For every element around a profile link: the one person it is about, or MANY.
  const profileLinks = new Set();
  const people = new Map();
  const owner = new Map();
  for (const el of elements) {
    if (!el.matches('a[href*="/in/" i]')) continue;
    const person = personOf(el);
    if (person === null) continue;
    profileLinks.add(el);
    if (isMention(el)) {
      data.mentions.push(person);
      continue;
    }
    people.set(el, person);
    for (let box = el; box !== main; box = box.parentElement) {
      owner.set(box, owner.has(box) && owner.get(box) !== person ? MANY : person);
    }
  }
  /** Nearest container that is about somebody, or null when it is about several people. */
  const personBox = (el) => {
    const item = 'li, [role="listitem"]';
    let box = el;
    while (box !== main && !owner.has(box)) {
      // A list item beside somebody's row is a row of its own, even when it links to nobody.
      if (box.matches(item) && owner.has(box.parentElement.closest('ul, ol, [role="list"]') ?? box.parentElement))
        return null;
      box = box.parentElement;
    }
    return box === main || owner.get(box) === MANY ? null : box;
  };
  const widest = (box) => {
    let wide = box;
    while (wide.parentElement !== main && owner.get(wide.parentElement) === owner.get(box)) wide = wide.parentElement;
    return wide;
  };

  const rows = new Map();
  for (const [link, person] of people) {
    if (!visible(link)) continue;
    const box = widest(link);
    if (!rows.has(box)) {
      rows.set(box, {
        person,
        box,
        core: null,
        link,
        name: '',
        evidence: false,
        otherName: false,
        offer: false,
        date: null,
      });
    }
    const pictures = [...link.querySelectorAll('img')].map((img) => img.alt);
    rows.get(box).name = clean([rows.get(box).name, link.textContent, ...pictures].join(' '));
  }
  const names = (text) => nameWords(text, phrases.nameless);
  /** Whether a button's label is about somebody else than the person whose row it is in. */
  const namesAnother = (labels, row) => {
    const own = names(row.name);
    const named = labels.map((label) => nameWords(label, [...phrases.nameless, ...phrases.labelWords]));
    return own.length > 0 && named.some((words) => words.length > 0 && !words.some((word) => own.includes(word)));
  };
  const rowOf = (el) => {
    const box = personBox(el);
    return box && rows.get(widest(box));
  };

  const shown = elements.filter(visible);
  const buttons = shown.filter((el) =>
    el.matches(
      'button, a, [role="button"], [role="link"], [role="menuitem"], input[type="button"], input[type="submit"]'
    )
  );
  const isButton = new Set(buttons);
  for (const el of shown) {
    if (profileLinks.has(el)) continue;
    const labels = labelsOf(el);
    const text = shortText(el);
    const words = isButton.has(el) ? [...labels, text, clean(el.value)] : labels;
    const date = list.evidenceDate && text.match(list.evidenceDate);
    const isControl = isButton.has(el) && words.some((word) => list.evidenceControl.test(word));
    const evidence = Boolean(date) || isControl;
    // Whatever it is made of, an element that says just "Connect" is taken for a button.
    const offer = [...words, /^\w+$/.test(text) ? text : ''].some((word) => list.offer.test(word));
    if (!evidence && !offer) continue;

    const row = rowOf(el);
    if (!row) {
      if (evidence) data.strayEvidence = true;
      continue;
    }
    // The part of the box that holds the person's link and everything that says what the row is.
    row.core ||= personBox(el);
    while (!row.core.contains(el)) row.core = row.core.parentElement;
    if (evidence) row.evidence = true;
    if (isControl && namesAnother(words, row)) row.otherName = true;
    if (offer) row.offer = true;
    // An element around the date can match too, with more text after it.
    if (date && (row.date === null || date[1].length < row.date.length)) row.date = date[1];
  }

  const allRows = [...rows.values()];
  for (const row of allRows) {
    row.core ||= row.box;
    row.reason = null;
    if (row.otherName) row.reason = 'otherName';
    else if (row.evidence && row.offer) row.reason = 'contradiction';
    else if (!row.evidence && !row.offer) row.reason = 'noEvidence';
    else if (row.evidence && !row.person) row.reason = 'badLink';
    row.kind = row.reason ? 'unclear' : row.offer ? 'suggestion' : 'listed';
  }
  const listed = allRows.filter(({ kind }) => kind === 'listed');
  const inRow = (el) => allRows.some((row) => row.core.contains(el));

  // The rows of the list itself stand side by side; a card elsewhere on the page does not.
  const groups = listed.map(({ box }) =>
    listed.filter((other) => other.box.parentElement === box.parentElement && other.box.tagName === box.tagName)
  );
  const largest = Math.max(2, ...groups.map((group) => group.length));
  const inList = listed.filter((row, i) => groups[i].length === largest);
  const oneList = inList.length === largest;
  data.rows = allRows.map((row) => ({
    slug: row.person,
    names: names(row.name),
    kind: row.kind,
    reason: row.reason,
    date: row.date,
    inList: oneList && inList.includes(row),
  }));

  /** Asked again right before the click, so this reads the page as it is at that moment. */
  const clickable = (el) => {
    if (!el.isConnected || !el.matches('button, [role="button"]') || !controls.pagination.test(clean(el.textContent)))
      return false;
    if (el.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]') || el.form || el.closest('a[href], form'))
      return false;
    const describedBy = ['aria-labelledby', 'aria-describedby']
      .flatMap((name) => (el.getAttribute(name) || '').split(/\s+/))
      .map((id) => id && document.getElementById(id)?.textContent);
    const inside = [...el.querySelectorAll('*')].flatMap((child) => [...labelsOf(child), child.getAttribute('alt')]);
    return ![el.textContent, ...labelsOf(el), ...describedBy, ...inside].some((word) =>
      controls.neverClick.test(word || '')
    );
  };

  let button = null;
  for (const el of buttons) {
    const text = clean(el.textContent);
    const isPagination = controls.pagination.test(text);
    // A person can be called "Next …".
    if (
      !isPagination &&
      (profileLinks.has(el) || ![text, ...labelsOf(el)].some((word) => controls.otherPagination.test(word)))
    )
      continue;

    const row = rowOf(el);
    const rowGoesOn =
      row &&
      (row.core.contains(el) ||
        listed.some(
          (other) => other !== row && el.compareDocumentPosition(other.core) & Node.DOCUMENT_POSITION_FOLLOWING
        ));
    // "Show more" is also how a row unfolds a long note.
    const isShowMore = !isPagination || /^show more$/i.test(text);
    if (rowGoesOn && isShowMore) continue;

    let around = el.parentElement;
    while (around !== main && !allRows.some(({ core }) => around.contains(core))) around = around.parentElement;
    const nearby = allRows.filter(({ core }) => around.contains(core));
    // This one brings more suggestions, not more of the list.
    if (nearby.length > 0 && nearby.every(({ kind }) => kind === 'suggestion')) continue;

    data.morePages = true;
    if (button || !isPagination || (row && (isShowMore || row.core.contains(el)))) continue;
    if (nearby.some(({ kind }) => kind === 'listed') && clickable(el)) button = el;
  }

  // Around the rows only an element's own words count, not those of the rows in it.
  const ownText = (el) =>
    clean(
      [...el.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.data)
        .join(' ')
    );
  const outsideRows = shown.filter((el) => !inRow(el));
  const texts = outsideRows
    .map((el) => (allRows.some(({ core }) => el.contains(core)) ? ownText(el) : shortText(el)))
    .filter(Boolean);
  for (const pattern of list.totals) {
    const totals = texts.map((text) => text.match(pattern)).filter(Boolean);
    if (totals.length > 0) {
      data.total = Math.max(...totals.map((match) => Number(match[1].replace(/\D/g, ''))));
      break;
    }
  }
  data.empty = texts.some((text) => list.empty.test(text));
  data.loading =
    shown.some((el) => el.matches('[aria-busy="true"], [role="progressbar"]')) ||
    [...texts, ...outsideRows.flatMap(labelsOf)].some((text) => phrases.unfinished.test(text));

  // The list may scroll inside a container of its own, the window, or both.
  const lastRow = (listed.at(-1) || allRows.at(-1))?.link || null;
  const scrollers = [];
  for (let el = lastRow || main; el && el !== document.documentElement; el = el.parentElement) {
    if (el === document.body && getComputedStyle(document.documentElement).overflowY === 'visible') continue;
    if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 2) scrollers.push(el);
  }
  scrollers.push(document.scrollingElement);
  data.atBottom = scrollers.every((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2);

  return { data, button, mayClick: () => clickable(button), lastRow, scrollers };
}

/**
 * Runs inside the page. Waits until the page has drawn once, because only then does it learn that it
 * was scrolled. Returns false when it does not draw, for example while the display is asleep.
 */
export function drawOnce() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve(true));
    setTimeout(() => resolve(false), 1000);
  });
}

/**
 * Runs inside the page. Moves down without skipping rows, and returns whether anything moved. If
 * nothing did, the list's button is brought on screen.
 */
export function scrollOn({ button, lastRow, scrollers }) {
  const before = scrollers.map((el) => el.scrollTop);
  const moved = () => scrollers.some((el, i) => Math.abs(el.scrollTop - before[i]) > 1);

  // In a list that only keeps nearby rows, the last one is the only safe step size.
  if (lastRow) {
    const [nearest] = scrollers;
    const top = nearest === document.scrollingElement ? 0 : nearest.getBoundingClientRect().top;
    const distance = lastRow.getBoundingClientRect().top - top;
    if (distance > 2) nearest.scrollBy({ top: distance, behavior: 'instant' });
    if (moved()) return true;
  }
  for (const el of scrollers) el.scrollBy({ top: el.clientHeight * 0.9, behavior: 'instant' });
  if (moved()) return true;
  button?.scrollIntoView({ block: 'center', behavior: 'instant' });
  return false;
}

/**
 * Runs inside the page. Checks the list's button and clicks it in one step and without the mouse:
 * nothing can change in between, and nothing but the button can receive the click.
 */
export function clickButton({ button, mayClick }) {
  if (!button) return;
  const { left, top, width, height } = button.getBoundingClientRect();
  const onTop = document.elementFromPoint(left + width / 2, top + height / 2);
  if (button.contains(onTop) && mayClick()) button.click();
}
