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

function sameAnswers(a, b) {
  return a.length === b.length && a.every((value) => b.includes(value));
}

function mark(button, className, label) {
  button.classList.add(className);
  button.append(el('span', { class: 'tag' }, label));
}

/**
 * A question as students see it, in the quiz and in the teacher's preview.
 * onanswer gets the chosen option positions. reveal shows the result, where a
 * choice of null means time ran out, and returns whether it was right.
 */
function questionView(question, onanswer, needed = question.answers.length) {
  const several = needed > 1;
  const selected = new Set();
  const feedback = el('div', { class: 'feedback', role: 'status' });
  const buttons = question.options.map((option, i) =>
    el('button', { class: 'option', type: 'button', 'aria-pressed': several && 'false', onclick: () => (several ? toggle(i) : onanswer([i])) },
      el('span', { class: 'letter' }, 'ABCDEF'[i]),
      el('span', {}, option)));
  const check = el('button', { class: 'primary wide', type: 'button', disabled: true, onclick: () => onanswer([...selected]) }, 'Check answer');

  function toggle(i) {
    if (selected.has(i)) selected.delete(i);
    else if (selected.size < needed) selected.add(i);
    buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(selected.has(j))));
    check.disabled = selected.size !== needed;
  }

  function reveal(choice) {
    check.remove();
    const right = choice !== null && sameAnswers(choice, question.answers);
    buttons.forEach((button, i) => {
      button.disabled = true;
      button.removeAttribute('aria-pressed');
      const chosen = choice?.includes(i);
      if (question.answers.includes(i)) mark(button, 'correct', several && chosen ? 'Correct, yours' : 'Correct');
      else if (chosen) mark(button, 'wrong', 'Your answer');
    });
    const verdict = right ? 'Correct' : choice === null ? 'Time’s up' : 'Not quite';
    feedback.append(
      el('h3', { class: right ? 'good' : 'bad' }, verdict),
      el('p', {}, question.explanation || 'There’s no explanation for this question yet.'));
    return right;
  }

  return {
    nodes: [
      el('h2', { tabindex: '-1' }, question.question),
      ...(several ? [el('p', { class: 'choose' }, 'Choose two answers.')] : []),
      el('div', { class: 'options' }, ...buttons),
      ...(several ? [check] : []),
      feedback,
    ],
    reveal,
  };
}
