import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SRC = new URL('../src/', import.meta.url);
const read = (path) => fs.readFileSync(new URL(path, SRC), 'utf8');
const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** In the order in which the app loads them. */
const SHEETS = [
  'base.css',
  'shell.css',
  'controls.css',
  'panel.css',
  'page.css',
  'people.css',
  'review.css',
  'search.css',
  'guide.css',
  'landing.css',
  'runs.css',
  'people-columns.css',
  'foot.css',
  'medium-screens.css',
  'small-screens.css',
  'laptop.css',
  'edge-cases.css',
];
const baseCss = withoutComments(read('styles/base.css'));
const css = SHEETS.map((file) => withoutComments(read(`styles/${file}`))).join('\n');

function tokens(selector) {
  const start = baseCss.indexOf(`${selector} {`);
  assert.ok(start >= 0, `base.css has no ${selector} block`);
  const block = baseCss.slice(start, baseCss.indexOf('}', start));
  const found = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const withoutVar = (value) => value.replace(/^var\(--([\w-]+)\)$/, (_, name) => found[name]);
  return Object.fromEntries(Object.entries(found).map(([name, value]) => [name, withoutVar(value)]));
}

const light = tokens(':root');
const darkOnly = tokens("[data-theme='dark']");
// As in the browser: a token that the dark block leaves out keeps its light value.
const THEMES = { light, dark: { ...light, ...darkOnly } };

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const PAPERS = ['sheet', 'desk', 'hover'];
const TEXT = [
  ...['ink', 'graphite', 'pen', 'red', 'tick'].flatMap((colour) => PAPERS.map((paper) => [colour, paper])),
  ['on-ink', 'ink'],
  ['on-mark', 'mark'],
  ['on-red', 'red'],
  ['red-on-ink', 'ink'],
];
const TEXT_ON_TINTS = [
  // Status chips, messages, a selected row and the bar above a group.
  ['mark-ink', 'mark-soft'],
  ['pen', 'pen-soft'],
  ['tick', 'tick-soft'],
  ['red', 'red-soft'],
  ['red', 'pen-soft'],
  ['graphite', 'pen-soft'],
  ['graphite', 'plain-soft'],
  ...['mark', 'pen', 'tick', 'red', 'plain'].map((colour) => ['ink', `${colour}-soft`]),
  // A pressed Later or Skip, and the coloured part of the landing page.
  ['on-ink', 'pen'],
  ['on-ink', 'graphite'],
  ['on-mark', 'field'],
];
// Outlines, marks and the focus ring that say something. `--rule` only separates, so it may be fainter.
const MEANINGFUL_LINES = ['ink', 'graphite', 'pen', 'red'].flatMap((colour) =>
  ['sheet', 'desk'].map((paper) => [colour, paper])
);
// On the yellow of the landing page the ring is as dark as the text there (tested below).
const FOCUS_RING_ON_TINTS = [...['plain-soft', 'pen-soft'].map((paper) => ['pen', paper]), ['on-mark', 'field']];
const CONTROL_BORDERS = ['sheet', 'hover'].map((paper) => ['edge', paper]);

for (const [theme, colours] of Object.entries(THEMES)) {
  const tooFaint = (pairs, minimum) =>
    pairs
      .map(([front, back]) => [front, back, contrast(colours[front] ?? '', colours[back] ?? '')])
      .filter(([, , ratio]) => !(ratio >= minimum))
      .map(([front, back, ratio]) => `${front} on ${back} ${ratio.toFixed(2)}`);

  test(`${theme} theme text meets WCAG AA (4.5:1)`, () => {
    assert.deepEqual(tooFaint(TEXT, 4.5), []);
  });

  test(`${theme} theme lines and marks that carry meaning reach 3:1`, () => {
    assert.deepEqual(tooFaint(MEANINGFUL_LINES, 3), []);
  });

  test(`${theme} theme text on chips, messages and coloured rows meets WCAG AA (4.5:1)`, () => {
    assert.deepEqual(tooFaint(TEXT_ON_TINTS, 4.5), []);
  });

  test(`${theme} theme focus ring reaches 3:1 on coloured parts, also on the landing page`, () => {
    assert.deepEqual(tooFaint(FOCUS_RING_ON_TINTS, 3), []);
  });

  test(`${theme} theme borders of buttons and fields reach 3:1`, () => {
    assert.deepEqual(tooFaint(CONTROL_BORDERS, 3), []);
  });
}

test('the focus ring on the yellow of the landing page is dark, and the usual one in the example on it', () => {
  assert.match(
    css,
    /\.hero > :not\(\.pitch\) :focus-visible,\s*\.pitch > div :focus-visible \{\s*outline-color: var\(--on-mark\);/
  );
});

test('both themes define the same tokens', () => {
  // The font and the widths have no theme, and text on yellow is dark in both.
  const sameInBoth = ['ui', 'side', 'page', 'on-mark'];
  const expected = Object.keys(light).filter((name) => !sameInBoth.includes(name));
  assert.deepEqual(
    Object.keys(darkOnly)
      .filter((name) => !sameInBoth.includes(name))
      .sort(),
    expected.sort()
  );
});

/** What follows `className=` or `look=` (the kind of a chip): a quoted string, or everything up to the closing brace. */
function classValues(source) {
  return [...source.matchAll(/\b(?:className|look)=(["{])/g)].map((match) => {
    const start = match.index + match[0].length;
    if (match[1] === '"') return { text: source.slice(start, source.indexOf('"', start)) };
    let end = start;
    for (let depth = 1; depth > 0 && end < source.length; end++) {
      if (source[end] === '{') depth++;
      if (source[end] === '}') depth--;
    }
    return { code: source.slice(start, end - 1) };
  });
}

/** Class names written out in the JSX. One that arrives in a variable, like the status of a chip, is not seen here. */
function classNames(source) {
  return classValues(source)
    .flatMap(({ text, code }) => {
      if (text !== undefined) return text.split(/\s+/);
      const withoutComparisons = code.replace(/[!=]==\s*'[^']*'/g, '');
      const quoted = [...withoutComparisons.matchAll(/'([^']*)'/g)].map((m) => m[1]);
      const template = withoutComparisons.match(/^\s*`([\s\S]*)`\s*$/)?.[1].replace(/\$\{[^}]*\}/g, ' ') ?? '';
      return [...quoted, template].join(' ').split(/\s+/);
    })
    .filter(Boolean);
}

test('class names are found in plain, computed and template values', () => {
  const source = `
    <a className="one two" /><b className={isOn ? 'three' : ''} />
    <Meaning look="four" /><i className={\`five \${kind === 'not-a-class' ? 'six' : 'seven'} \${mark}\`} />`;
  assert.deepEqual(classNames(source).sort(), ['five', 'four', 'one', 'seven', 'six', 'three', 'two']);
});

const sources = fs
  .readdirSync(SRC, { recursive: true })
  .map((file) => String(file).replaceAll('\\', '/'))
  .filter((file) => /\.jsx?$/.test(file))
  .map((file) => ({ file, source: read(file) }));

const classesIn = (sheet) =>
  new Set([...sheet.replace(/\{[^{}]*\}/g, ' ').matchAll(/\.([a-z][\w-]*)/gi)].map((m) => m[1]));

/** Classes that no `className` has. One that arrives in a variable is a quoted word of its own somewhere in the code. */
function unusedClasses(sheet, code) {
  const quotedWords = [...code.matchAll(/'([\w-]+)'|"([\w-]+)"/g)].map((m) => m[1] ?? m[2]);
  const used = new Set([...classNames(code), ...quotedWords]);
  return [...classesIn(sheet)].filter((name) => !used.has(name));
}

test('the app loads the two style sheets that are checked here, and no other', () => {
  const loaded = [...read('main.jsx').matchAll(/import '\.\/styles\/([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(loaded, SHEETS);
  assert.deepEqual(fs.readdirSync(new URL('styles/', SRC)).sort(), SHEETS.toSorted());
});

test('every class name written in the JSX exists in the style sheets', () => {
  const defined = classesIn(css);
  assert.ok(sources.length > 10);
  const unknown = sources.flatMap(({ file, source }) =>
    [...new Set(classNames(source))].filter((name) => !defined.has(name)).map((name) => `${file}: ${name}`)
  );
  assert.deepEqual(unknown, []);
});

test('a class that nothing uses is found, and one that arrives in a variable is not reported', () => {
  const sheet = '.one .two:hover { color: red } @media (x) { .left-over { margin: 0.5em } } .sent.three { }';
  const code =
    "const LOOK = { a: 'sent' }; <a className=\"one two\" /> <b className={`three ${LOOK.a}`} /> left-over 'a left-over'";
  assert.deepEqual(unusedClasses(sheet, code), ['left-over']);
});

test('every class in the style sheets is used by the app', () => {
  assert.deepEqual(unusedClasses(css, sources.map(({ source }) => source).join('\n')), []);
});

// These two were found with a double press in a real browser, which jsdom cannot lay out. The rules that prevent them are kept here.
test('on a small screen, pressing the same spot twice in History changes nothing', () => {
  // Under a checkbox at the left, the bar that it opens has no button that sends or saves.
  assert.match(css, /\.desk \.foot \.main-send \{[^}]*margin-left: auto;/);
  assert.match(css, /\.desk \.foot \.b\.main-send \{\s*flex: 0 1 60%;/);
  assert.match(css, /\.desk \.foot \.b\.keep-right \{[^}]*margin-left: auto;/);
  // Cancel is as wide as the Remove button that it replaces: one of four, three or two in the row.
  assert.match(css, /\.desk \.asking \.b:last-child \{\s*flex: none;\s*width: var\(--cancel/);
  for (const [gaps, buttons] of [
    [12, 4],
    [8, 3],
    [4, 2],
  ])
    assert.ok(css.includes(`--cancel: calc((100% - ${gaps}px) / ${buttons});`));
});
