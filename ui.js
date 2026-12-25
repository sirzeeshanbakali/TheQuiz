'use strict';

/** Create an element. Text is always inserted as text, never parsed as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value === null || value === undefined) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children);
  return node;
}

const HERO_PARTS = '.account, .nav-tabs, .bar, .clock, .total, .intro, h1';

/**
 * Swap the screen, then move focus to its heading for screen-reader users.
 * The title and anything else in HERO_PARTS at the start go in the blue
 * area at the top. The rest goes on the white sheet below it.
 */
function show(...nodes) {
  const split = nodes.findIndex((node) => !node.matches(HERO_PARTS));
  const top = split < 0 ? nodes : nodes.slice(0, split);
  const rest = split < 0 ? [] : nodes.slice(split);
  document.getElementById('app').replaceChildren(
    el('header', { class: 'hero' }, ...top),
    ...(rest.length ? [el('div', { class: 'sheet' }, ...rest)] : []));
  window.scrollTo(0, 0);
  document.querySelector('#app [tabindex="-1"]')?.focus({ preventScroll: true });
}

let fieldCount = 0;

/** A label tied to its input, with an optional hint underneath. */
function field(label, input, hint) {
  input.id ||= `field-${++fieldCount}`;
  const node = el('div', { class: 'field' }, el('label', { for: input.id }, label), input);
  if (hint) {
    const hintNode = el('p', { class: 'hint', id: `${input.id}-hint` }, hint);
    input.setAttribute('aria-describedby', hintNode.id);
    node.append(hintNode);
  }
  return node;
}

function formatTime(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Leaderboard rows, with one person's own row marked. */
function leaderboardTable(entries, uid) {
  return el('table', { class: 'board' },
    el('thead', {}, el('tr', {}, ...['#', 'Name', 'Score', 'Time'].map((text) => el('th', { scope: 'col' }, text)))),
    el('tbody', {}, ...entries.map((entry, i) => {
      const me = entry.uid === uid;
      return el('tr', { class: me && 'me' },
        el('td', {}, String(i + 1)),
        el('td', {}, me ? `${entry.name} (you)` : entry.name),
        el('td', {}, `${entry.score}/10`),
        el('td', {}, formatTime(entry.seconds)));
    })));
}

function formatDate(date) {
  return date.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

/** Run an async action with its button disabled, so a double tap can't repeat it. */
async function busy(button, label, action) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await action();
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}
