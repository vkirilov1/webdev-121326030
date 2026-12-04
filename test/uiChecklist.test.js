'use strict';

// docs/UI.md items that the code can prove: design tokens, a visible focus ring, 44 px touch
// targets, text contrast of at least 4.5:1, nothing jumping while lists load, title and lang.
// Reads the files the browser gets; no server or database needed.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');
const css = fs.readFileSync(path.join(PUBLIC, 'css', 'styles.css'), 'utf8');
const pages = ['login.html', 'register.html', 'labs.html', 'bookings.html', 'admin.html'];
const html = Object.fromEntries(pages.map((p) => [p, fs.readFileSync(path.join(PUBLIC, p), 'utf8')]));

// The light tokens are the first :root block; the dark set overrides some of them inside
// @media (prefers-color-scheme: dark). Read separately, so neither hides the other.
const readTokens = (text) => Object.fromEntries([...text.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const tokens = readTokens(css.slice(0, darkStart));
const darkTokens = { ...tokens, ...readTokens(css.slice(darkStart, css.indexOf('\n}\n', darkStart))) };
const themes = { light: tokens, dark: darkTokens };

// WCAG 2 contrast ratio of two #rrggbb colours.
function contrast(a, b) {
  const luminance = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('one spacing scale and one type scale: sizes in the rules come from tokens', () => {
  for (const name of ['space-1', 'space-2', 'space-3', 'space-4', 'space-5', 'space-6', 'text-sm', 'text-md', 'text-lg', 'text-xl']) {
    assert.ok(tokens[name], `--${name} is defined`);
  }
  const rules = css.slice(css.indexOf('* { box-sizing'));
  const typed = rules.match(/(margin|padding|gap|font-size)[^;]*\b\d*\.?\d+rem/g) || [];
  assert.deepEqual(typed, [], 'no rem value typed into a margin, padding, gap or font size outside the tokens');
});

test('the focused element is visible: a :focus-visible outline, and nothing switches outlines off', () => {
  assert.match(css, /:focus-visible\s*\{\s*outline:\s*3px solid var\(--focus\)/);
  assert.doesNotMatch(css, /outline:\s*(none|0)\b/);
  // outline-offset puts the ring 2 px outside the element, on the card or page behind it: those
  // are the colours it must stand out against (3:1 for a focus indicator), not the button's own.
  assert.match(css, /outline-offset: 2px/);
  for (const [theme, t] of Object.entries(themes)) {
    assert.ok(contrast(t.focus, t.surface) >= 3, `${theme}: the ring against the cards`);
    assert.ok(contrast(t.focus, t.page) >= 3, `${theme}: the ring against the page`);
  }
});

test('touch targets are at least 44 px: buttons, button links, inputs and nav links', () => {
  assert.equal(tokens.tap, '2.75rem'); // 44 px at the default 16 px
  for (const selector of ['button,\n.button-link {', 'input,\ntextarea {', '.nav a {']) {
    const start = css.indexOf(selector);
    assert.ok(start >= 0, selector);
    assert.match(css.slice(start, css.indexOf('}', start)), /min-height: var\(--tap\)/, selector);
  }
});

test('text contrast is at least 4.5:1 for every text and background pair the pages use', () => {
  const pairs = [
    ['ink', 'surface'], ['ink', 'page'], ['ink-muted', 'surface'], ['ink-muted', 'inactive'],
    ['surface', 'accent'], ['accent', 'surface'], ['accent', 'accent-soft'], ['danger', 'surface'],
    ['disabled-ink', 'disabled'], ['success-ink', 'success-soft'], ['error-ink', 'danger-soft'],
  ];
  for (const [theme, t] of Object.entries(themes)) {
    for (const [text, background] of pairs) {
      const ratio = contrast(t[text], t[background]);
      assert.ok(ratio >= 4.5, `${theme}: --${text} on --${background}: ${ratio.toFixed(2)}:1`);
    }
    // A field's outline is how you find it: 3:1 against what it sits on (WCAG 1.4.11).
    for (const background of ['surface', 'page']) {
      const ratio = contrast(t.border, t[background]);
      assert.ok(ratio >= 3, `${theme}: --border on --${background}: ${ratio.toFixed(2)}:1`);
    }
  }
  assert.doesNotMatch(css, /opacity:\s*0?\.\d/, 'no text is faded with opacity');
});

test('nothing jumps while a list loads: cards have one minimum height and the lists start with placeholders of that size', () => {
  assert.match(css, /\.lab \{[^}]*min-height: var\(--card-min\)/);
  for (const page of ['labs.html', 'bookings.html', 'admin.html']) {
    const placeholders = html[page].match(/<li class="lab skeleton" aria-hidden="true"><\/li>/g) || [];
    assert.equal(placeholders.length, 3, page);
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.lab\.skeleton \{ animation: none; \}/);
});

test('dark mode: the system setting switches every colour token, and the pages say they support both', () => {
  assert.ok(darkStart > 0, 'a prefers-color-scheme: dark block exists');
  for (const name of ['ink', 'ink-muted', 'surface', 'page', 'border', 'accent', 'focus', 'disabled', 'inactive']) {
    assert.notEqual(darkTokens[name], tokens[name], `--${name} has a dark value`);
  }
  const rules = css.slice(css.indexOf('* { box-sizing'));
  assert.doesNotMatch(rules, /#[0-9a-fA-F]{3,6}\b/, 'no colour is typed into a rule, so the dark set reaches everything');
});

test('every page has lang, a real title, a viewport and declares light and dark colour schemes', () => {
  for (const page of pages) {
    assert.match(html[page], /<html lang="en">/, page);
    assert.match(html[page], /<title>[^<]{6,} - Lab booking<\/title>/, page);
    assert.match(html[page], /<meta name="viewport" content="width=device-width, initial-scale=1">/, page);
    assert.match(html[page], /<meta name="color-scheme" content="light dark">/, page);
    assert.doesNotMatch(html[page], /style="/, `${page} has no inline styles`);
  }
});

test('every input and textarea has a label a screen reader reads', () => {
  for (const page of pages) {
    for (const [, id] of html[page].matchAll(/<(?:input|textarea)[^>]*\bid="([^"]+)"/g)) {
      assert.match(html[page], new RegExp(`<label for="${id}">`), `${page}: #${id}`);
    }
  }
});
