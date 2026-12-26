import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');

function tokens(selector) {
  const start = css.indexOf(`\n${selector} {`);
  const block = css.slice(start, css.indexOf('\n}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
}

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

const PAIRS = [
  ...['ink', 'ink-secondary', 'ink-muted'].flatMap((ink) =>
    ['bg-canvas', 'bg-surface', 'bg-subtle', 'bg-rail', 'accent-soft'].map((bg) => [ink, bg])
  ),
  ...['accent', 'danger'].flatMap((ink) => ['bg-canvas', 'bg-surface', 'bg-rail'].map((bg) => [ink, bg])),
  ['ok', 'ok-soft'],
  ['warn', 'warn-soft'],
  ['danger', 'danger-soft'],
  ['accent', 'accent-soft'],
  ['ink-secondary', 'muted-soft'],
  ['accent-ink', 'accent'],
  ['accent-ink', 'accent-hover'],
  ['accent-ink', 'danger'],
  ['skip-ink', 'skip-bg'],
];

for (const [theme, selector] of [['light', ':root'], ['dark', '.dark']]) {
  test(`${theme} theme text meets WCAG AA (4.5:1)`, () => {
    const t = tokens(selector);
    const failing = PAIRS.map(([fg, bg]) => [fg, bg, contrast(t[fg], t[bg])])
      .filter(([, , ratio]) => !(ratio >= 4.5))
      .map(([fg, bg, ratio]) => `${fg} on ${bg} ${ratio.toFixed(2)}`);
    assert.deepEqual(failing, []);
  });
}

test('every border colour class used by the pages exists in the theme', () => {
  const dir = new URL('../src/', import.meta.url);
  const used = new Set();
  for (const file of fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.jsx'))) {
    const src = fs.readFileSync(new URL(String(file).replaceAll('\\', '/'), dir), 'utf8');
    for (const [, name] of src.matchAll(/\bborder-((?:line|edge|accent|danger|warn|ok)[a-z-]*)/g)) used.add(name);
  }
  assert.ok(used.size > 0);
  assert.deepEqual([...used].filter((name) => !css.includes(`--color-${name}:`)), []);
});
