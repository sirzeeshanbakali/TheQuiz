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

/** The number in an answer such as "$1,250.00", "(500)", "12.5%" or "40 hours", or null if it isn't one. */
function toNumber(text) {
  const match = text.trim().replace(/[−–]/g, '-').match(/^(\()?\s*(-)?\s*[$£€]?\s*(-)?\s*(\d[\d,]*(?:\.\d*)?|\.\d+)\s*(%|[a-z]+\.?)?\s*(\))?$/i);
  if (!match) return null;
  const [, open, minus, late, digits, unit = '', close] = match;
  if (Boolean(open) !== Boolean(close) || /^(?:k|m|mn|bn|thousand|million|billion)$/i.test(unit)) return null;
  const value = Number(digits.replace(/,/g, ''));
  return open || minus || late ? -value : value;
}

/** Whether a typed answer matches any accepted one. Commas, currency signs, units, capitals and spaces don't matter. */
function typedRight(text, accepted) {
  const simple = (value) => value.normalize('NFC').toLowerCase().replace(/[‘’]/g, "'").replace(/[.\s]+$/, '').replace(/\s+/g, ' ').trim();
  const number = toNumber(text);
  return accepted.some((answer) => {
    const wanted = toNumber(answer);
    return wanted !== null && number !== null ? Math.abs(wanted - number) < 1e-9 : simple(answer) === simple(text);
  });
}

/** What someone chose or typed, in words. */
function answerText({ options }, choice) {
  return typeof choice === 'string' ? choice : choice.map((i) => options[i]).join('; ');
}

/** Split text into paragraphs (strings) and tables (rows of cells). Two or more lines with | between columns make a table. */
function textBlocks(text) {
  const blocks = [];
  for (const line of text.split('\n')) {
    const row = line.includes('|') ? line.split('|').map((cell) => cell.trim()) : null;
    const last = blocks.at(-1);
    if (row && last?.rows) {
      last.rows.push(row);
      last.lines.push(line);
    } else if (row) blocks.push({ rows: [row], lines: [line] });
    else if (last?.lines && !last.rows) last.lines.push(line);
    else blocks.push({ lines: [line] });
  }
  return blocks
    .map(({ rows, lines }) => (rows?.length > 1 ? rows : lines.join('\n').trim()))
    .filter((block) => block.length);
}

function dataTable(rows) {
  const width = Math.max(...rows.map((row) => row.length));
  const cells = rows.map((row) => [...row, ...Array(width - row.length).fill('')]);
  const numeric = cells[0].map((_, i) => cells.slice(1).some((row) => /\d/.test(row[i]))
    && cells.slice(1).every((row) => /^[\s\d.,$£€%()–—-]*$/.test(row[i])));
  const draw = (tag, row) => el('tr', {}, ...row.map((cell, i) => el(tag, { class: numeric[i] && 'number' }, cell)));
  return el('div', { class: 'data', tabindex: '0', role: 'group', 'aria-label': 'Table' },
    el('table', {}, el('thead', {}, draw('th', cells[0])), el('tbody', {}, ...cells.slice(1).map((row) => draw('td', row)))));
}

/** Text with its tables drawn. The first paragraph can be a heading. */
function richText(text, tag = 'p', props = {}) {
  let first = true;
  return textBlocks(text).map((block) => {
    if (Array.isArray(block)) return dataTable(block);
    const node = el(first ? tag : 'p', first ? props : { class: 'stem' }, block);
    first = false;
    return node;
  });
}

/** One line of text for a list, with each table left out. */
function briefText(text) {
  return textBlocks(text).map((block) => (Array.isArray(block) ? '[table]' : block)).join(' ');
}

/** A question's picture, which opens larger when tapped, or nothing if it has none. */
function pictureNodes({ picture, image }) {
  if (!picture && !image) return [];
  const small = el('img', { alt: 'Picture for this question', src: image });
  const large = el('img', { alt: 'Picture for this question, larger', src: image });
  const zoom = el('dialog', { class: 'zoom', onclick: () => zoom.close() }, large, el('button', { class: 'primary', type: 'button' }, 'Close'));
  const button = el('button', { class: 'picture', type: 'button', onclick: () => zoom.showModal() }, small);
  if (!image) {
    backend.picture(picture).then((found) => {
      if (!found) throw new Error(`No picture ${picture}`);
      small.src = found;
      large.src = found;
    }).catch((error) => {
      console.warn(error);
      button.replaceWith(el('p', { class: 'bad' }, 'This question’s picture couldn’t be loaded.'));
    });
  }
  return [button, zoom];
}

function mark(button, className, label) {
  button.classList.add(className);
  button.append(el('span', { class: 'tag' }, label));
}

/**
 * A question as students see it, in the quiz and in the teacher's preview.
 * onanswer gets the chosen option positions, or the text of a typed answer.
 * reveal shows the result, where a choice of null means time ran out, and
 * returns whether it was right.
 */
function questionView(question, onanswer, needed = question.answers.length) {
  if (question.type === 'typed') return typedView(question, onanswer);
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
    feedback.append(...verdict(question, choice, right));
    return right;
  }

  return {
    nodes: [
      ...richText(question.question, 'h2', { tabindex: '-1' }),
      ...pictureNodes(question),
      ...(several ? [el('p', { class: 'choose' }, 'Choose two answers.')] : []),
      el('div', { class: 'options' }, ...buttons),
      ...(several ? [check] : []),
      feedback,
    ],
    reveal,
  };
}

function verdict(question, choice, right) {
  return [
    el('h3', { class: right ? 'good' : 'bad' }, right ? 'Correct' : choice === null ? 'Time’s up' : 'Not quite'),
    ...(question.type === 'typed' ? [el('p', {}, 'Correct answer: ', el('b', {}, question.options[0]))] : []),
    ...richText(question.explanation || 'There’s no explanation for this question yet.'),
  ];
}

/** A question answered by typing. Its options are the accepted answers, with the one to show first. */
function typedView(question, onanswer) {
  const wanted = toNumber(question.options[0]);
  const feedback = el('div', { class: 'feedback', role: 'status' });
  const input = el('input', {
    type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 100,
    inputmode: wanted !== null && wanted >= 0 ? 'decimal' : 'text', // phone number pads have no minus sign
    oninput: () => { check.disabled = !input.value.trim(); },
  });
  const check = el('button', { class: 'primary wide', type: 'submit', disabled: true }, 'Check answer');
  const form = el('form', {
    class: 'typed',
    onsubmit: (event) => {
      event.preventDefault();
      if (input.value.trim() && !input.disabled) onanswer(input.value.trim());
    },
  }, field('Your answer', input, wanted === null ? '' : 'Type a number. You can leave out $ signs and commas.'), check);

  function reveal(choice) {
    check.remove();
    const right = choice !== null && typedRight(choice, question.options);
    if (choice !== null) input.value = choice;
    input.disabled = true;
    input.classList.add(right ? 'correct' : 'wrong');
    feedback.append(...verdict(question, choice, right));
    return right;
  }

  return { nodes: [...richText(question.question, 'h2', { tabindex: '-1' }), ...pictureNodes(question), form, feedback], reveal };
}
