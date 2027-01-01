'use strict';

const TYPES = [
  { id: 'single', label: 'One answer' },
  { id: 'multi', label: 'Two answers' },
  { id: 'truefalse', label: 'True / False' },
  { id: 'typed', label: 'Typed answer' },
];
const TABS = [
  { label: 'Add question', open: () => showAdd() },
  { label: 'Import PDF', open: () => showImport() },
  { label: 'Questions', open: () => showQuestions() },
  { label: 'Students', open: () => showStudents() },
  { label: 'Subjects', open: () => showSubjects() },
  { label: 'Batches', open: () => showBatches() },
  { label: 'Statistics', open: () => showStatistics() },
];
const LAST_SUBJECT = 'teacherSubject';
const LAST_CHAPTER = 'teacherChapter';
let unsaved = false; // imported questions waiting to be saved

window.addEventListener('beforeunload', (event) => { if (unsaved) event.preventDefault(); });

function frame(active, ...content) {
  unsaved = false;
  show(
    el('nav', { class: 'account' },
      el('span', { class: 'who' }, 'Teacher panel'),
      el('a', { class: 'link', href: './' }, 'Go to quiz')),
    el('div', { class: 'nav-tabs' }, ...TABS.map((tab, i) =>
      el('button', {
        type: 'button', 'aria-pressed': String(i === active),
        onclick: () => {
          if (!unsaved || confirm('Leave without saving the imported questions?')) tab.open();
        },
      }, tab.label))),
    ...content
  );
}

function subjectSelect(onchange) {
  const select = el('select', {}, ...backend.subjects.map(({ code, label, name }) => el('option', { value: code }, `${label} ${name}`)));
  select.value = localStorage.getItem(LAST_SUBJECT) ?? backend.subjects[0].code;
  if (!select.value) select.value = backend.subjects[0].code;
  select.addEventListener('change', () => {
    localStorage.setItem(LAST_SUBJECT, select.value);
    onchange?.();
  });
  return select;
}

function subjectOf(code) {
  return backend.subjects.find((subject) => subject.code === code);
}

function chaptersOf(code) {
  return subjectOf(code).chapters;
}

function chapterOptions(code) {
  return [el('option', { value: '' }, 'No chapter'), ...chaptersOf(code).map(({ id, name }) => el('option', { value: id }, name))];
}

/** Subject and chapter boxes that stay in step with each other. */
function placePicker(start = null) {
  const subject = subjectSelect(fill);
  const chapter = el('select', { onchange: () => localStorage.setItem(LAST_CHAPTER, chapter.value) });
  if (start) subject.value = start.subject;
  fill();
  chapter.value = start ? start.chapter ?? '' : localStorage.getItem(LAST_CHAPTER) ?? '';
  if (chapter.selectedIndex < 0) chapter.value = '';

  function fill() {
    chapter.replaceChildren(...chapterOptions(subject.value));
  }
  return {
    subject,
    nodes: [field('Subject', subject), field('Chapter', chapter, 'Add chapters in the Subjects tab.')],
    read: () => ({ subject: subject.value, chapter: chapter.value }),
  };
}

/** Say what stops a question from being saved, or return '' if it's ready. */
function questionProblem({ type, question, options, answers, explanation }) {
  if (!question) return 'Write the question.';
  if (question.length > 2000) return 'Shorten the question to 2,000 characters.';
  if (explanation.length > 3000) return 'Shorten the explanation to 3,000 characters.';
  if (type === 'typed') {
    if (!options[0]) return 'Write the correct answer.';
    if (options.some((option) => option.length > 100)) return 'Shorten the answers to 100 characters.';
  }
  if (options.some((option) => !option)) return 'Fill in or remove the empty options.';
  if (type !== 'typed' && options.length < (type === 'multi' ? 3 : 2)) return `Add at least ${type === 'multi' ? 'three' : 'two'} options.`;
  if (new Set(options.map((option) => option.toLowerCase())).size < options.length) return type === 'typed' ? 'Two of the answers are the same.' : 'Two options are the same.';
  if (type === 'multi' && answers.length !== 2) return 'Tick the two correct answers.';
  if (type !== 'multi' && answers.length !== 1) return 'Mark the correct answer.';
  return '';
}

const TRUE_FALSE = ['false', 'true'].join('\n');

/** Text without the differences that don't matter: capitals, spaces, quote styles and closing punctuation. */
function plain(text) {
  return text.normalize('NFC').toLowerCase()
    .replace(/[‘’′]/g, "'").replace(/[“”″]/g, '"').replace(/[‐‑‒–—−]/g, '-')
    .replace(/\s+/g, '')
    .replace(/[.:;?!…]+$/, '');
}

/** What makes a question the same as another: its wording, its picture, and its options in any order. */
function fingerprint({ question, options, picture = '' }) {
  const choices = options.map(plain).sort().join('\n');
  const wording = plain(question);
  return {
    wording,
    whole: `${choices === TRUE_FALSE ? plain(wording.replace(/^trueorfalse[:.?-]*|\(?trueorfalse[?.)]*$/g, '')) : wording}\n${choices}${picture && `\n${picture.split('-')[1]}`}`,
  };
}

/** Saved questions, ready to check others against. */
function repeatFinder(saved) {
  const wholes = new Map();
  const wordings = new Map();
  for (const item of saved) {
    const { whole, wording } = fingerprint(item);
    wholes.set(whole, [...(wholes.get(whole) ?? []), item]);
    wordings.set(wording, [...(wordings.get(wording) ?? []), item]);
  }
  const other = (items = [], id) => items.find((item) => item.id !== id);
  return {
    same: (values, id) => other(wholes.get(fingerprint(values).whole), id),
    similar: (values, id) => other(wordings.get(fingerprint(values).wording), id),
  };
}

function placeName({ subject, chapter }) {
  const name = chaptersOf(subject).find(({ id }) => id === chapter)?.name;
  return name ? `${subjectOf(subject).label}, ${name}` : subjectOf(subject).label;
}

/** A short code that is the same for the same text. */
function checksum(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Open a picture file, ready to save. */
async function readPicture(file) {
  const address = URL.createObjectURL(file);
  try {
    const photo = el('img', { src: address });
    await photo.decode();
    const canvas = el('canvas', { width: photo.naturalWidth || 1000, height: photo.naturalHeight || 1000 });
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff'; // behind see-through pictures
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(photo, 0, 0, canvas.width, canvas.height);
    return shrink(canvas);
  } finally {
    URL.revokeObjectURL(address);
  }
}

/** A picture as a data address small enough to save: sharp PNG for graphs, JPEG for photos. */
function shrink(canvas) {
  const LIMIT = 300000;
  for (let side = 1200; ; side *= 0.75) {
    const scale = Math.min(1, side / Math.max(canvas.width, canvas.height));
    const small = el('canvas', { width: Math.max(1, Math.round(canvas.width * scale)), height: Math.max(1, Math.round(canvas.height * scale)) });
    const context = small.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(canvas, 0, 0, small.width, small.height);
    for (const data of [small.toDataURL('image/png'), small.toDataURL('image/jpeg', 0.85)]) if (data.length <= LIMIT) return data;
  }
}

let editorCount = 0;

/** An editable question. read() returns its current values, tidied up. */
function questionEditor(start = {}, onchange = () => {}) {
  const group = `editor-${++editorCount}`;
  let type = start.type ?? 'single';
  let options = [...(start.options ?? ['', '', '', ''])];
  let answers = new Set(start.answers ?? []);
  // Kept so switching type and back loses nothing.
  let written = type === 'typed' ? ['', '', '', ''] : options;
  let accepted = type === 'typed' ? options : [''];
  // image is only set for a new picture. The last part of its id is the same for the same picture.
  let { picture = '', image } = start;

  const question = el('textarea', { rows: 3, oninput: onchange, onpaste: paste });
  question.value = start.question ?? '';
  const explanation = el('textarea', { rows: 3, oninput: onchange });
  explanation.value = start.explanation ?? '';

  const typeButtons = TYPES.map(({ id, label }) => el('button', { type: 'button', onclick: () => setType(id) }, label));
  const hint = el('p', { class: 'hint' });
  const rows = el('div');
  const legend = el('legend');

  const pictureBox = el('div');
  const pictureProblem = el('p', { class: 'bad', role: 'alert' });
  const file = el('input', { type: 'file', accept: 'image/*', onchange: () => usePicture(file.files[0]) });

  async function usePicture(chosen) {
    if (!chosen) return;
    pictureProblem.textContent = '';
    try {
      setPicture(await readPicture(chosen));
    } catch (error) {
      console.warn(error);
      pictureProblem.textContent = 'That picture couldn’t be read. Try a PNG or JPG.';
    }
    file.value = '';
  }

  function setPicture(data) {
    image = data;
    picture = data ? `${backend.newQuestionId()}-${checksum(data)}` : '';
    drawPicture();
    onchange();
  }

  function drawPicture() {
    pictureBox.replaceChildren(...(picture ? [
      ...pictureNodes({ picture, image }),
      el('button', { class: 'link danger', type: 'button', onclick: () => setPicture(undefined) }, 'Remove picture'),
    ] : []));
  }

  /** Pasted cells become a table, and a pasted screenshot becomes the picture. */
  function paste(event) {
    const text = event.clipboardData.getData('text/plain');
    const shot = [...event.clipboardData.files].find((item) => item.type.startsWith('image/'));
    if (/\t/.test(text)) {
      event.preventDefault();
      const rows = text.replace(/\r/g, '').trimEnd().split('\n').map((line) => line.split('\t').map((cell) => cell.trim().replace(/\|/g, '/')).join(' | '));
      const before = question.value.slice(0, question.selectionStart);
      const after = question.value.slice(question.selectionEnd);
      question.setRangeText(`${before && !before.endsWith('\n') ? '\n' : ''}${rows.join('\n')}${after.startsWith('\n') ? '' : '\n'}`, question.selectionStart, question.selectionEnd, 'end');
      onchange();
    } else if (shot && !text) {
      event.preventDefault();
      usePicture(shot);
    }
  }

  function setType(id) {
    if (id === type) return;
    if (type === 'typed') accepted = options;
    else if (type !== 'truefalse') written = options;
    if (id === 'truefalse') {
      options = ['True', 'False'];
      answers.clear();
    } else if (id === 'typed') {
      options = accepted;
      answers = new Set([0]);
    } else if (type === 'truefalse' || type === 'typed') {
      options = written.length > 2 ? written : ['', '', '', ''];
      answers.clear();
    } else if (id === 'single' && answers.size > 1) {
      answers.clear();
    }
    type = id;
    draw();
    onchange();
  }

  function drawAccepted() {
    legend.textContent = 'Correct answer';
    hint.textContent = 'Students type this. For numbers, $ signs, commas and units like “hours” don’t matter.';
    rows.replaceChildren(
      ...options.map((option, i) => {
        const text = el('input', {
          type: 'text', 'aria-label': i ? `Also accept ${i}` : 'Correct answer', placeholder: i ? 'Also accept' : 'Such as 1,250',
          oninput: () => { options[i] = text.value; onchange(); },
        });
        text.value = option;
        return el('div', { class: 'answer-row typed-row' }, text,
          i ? el('button', { class: 'icon', type: 'button', 'aria-label': `Remove answer ${i + 1}`, onclick: () => { options.splice(i, 1); draw(); onchange(); } }, '✕') : '');
      }),
      options.length < 6
        ? el('button', { class: 'link', type: 'button', onclick: () => { options.push(''); draw(); rows.querySelectorAll('input')[options.length - 1].focus(); onchange(); } }, 'Accept another answer')
        : '');
  }

  function draw() {
    const several = type === 'multi';
    const fixed = type === 'truefalse';
    typeButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(TYPES[i].id === type)));
    if (type === 'typed') {
      drawAccepted();
      return;
    }
    legend.textContent = 'Options';
    hint.textContent = several ? 'Tick the two correct answers. Students must find both.' : 'Mark the correct answer.';
    rows.replaceChildren(
      ...options.map((option, i) => {
        const letter = 'ABCDEF'[i];
        const text = fixed ? el('span', {}, option) : el('input', {
          type: 'text', 'aria-label': `Option ${letter}`, placeholder: `Option ${letter}`,
          oninput: () => { options[i] = text.value; onchange(); },
        });
        if (!fixed) text.value = option;
        const pick = el('input', {
          type: several ? 'checkbox' : 'radio', name: group, 'aria-label': `${fixed ? option : `Option ${letter}`} is correct`,
          onchange: () => {
            if (!several) answers = new Set([i]);
            else if (!pick.checked) answers.delete(i);
            else if (answers.size < 2) answers.add(i);
            else pick.checked = false;
            onchange();
          },
        });
        pick.checked = answers.has(i);
        return el('div', { class: 'answer-row' },
          el('label', { class: 'pick' }, pick), text,
          !fixed && options.length > 2
            ? el('button', { class: 'icon', type: 'button', 'aria-label': `Remove option ${letter}`, onclick: () => removeOption(i) }, '✕')
            : '');
      }),
      !fixed && options.length < 6
        ? el('button', { class: 'link', type: 'button', onclick: () => { options.push(''); draw(); rows.querySelectorAll('input[type="text"]')[options.length - 1].focus(); onchange(); } }, 'Add option')
        : '');
  }

  function removeOption(index) {
    options.splice(index, 1);
    answers = new Set([...answers].filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)));
    draw();
    onchange();
  }

  if (image && !picture) picture = `${backend.newQuestionId()}-${checksum(image)}`; // from a PDF
  draw();
  drawPicture();
  return {
    node: el('div', {},
      el('fieldset', {}, el('legend', {}, 'Question type'), el('div', { class: 'tabs types' }, ...typeButtons)),
      field('Question', question, 'To add a table, paste it from Excel or Word. Or type one row per line, with | between columns.'),
      field('Picture', file, 'Optional. Choose a graph or photo.'),
      pictureProblem,
      pictureBox,
      el('fieldset', {}, legend, hint, rows),
      field('Explanation', explanation, 'Optional. Students see it after they answer.')),
    read: () => ({
      type,
      question: question.value.trim(),
      options: options.map((option) => option.trim()),
      answers: [...answers].sort(),
      explanation: explanation.value.trim(),
      picture,
      image,
    }),
  };
}

/** A working copy of the student's question screen, kept up to date with update(). */
function studentPreview(label) {
  let values = null;
  let answered = false;
  let choice = null; // what was tapped, or null to show the correct answer
  const screen = el('div', { class: 'screen' });
  const views = ['Before answering', 'After answering'].map((name, i) =>
    el('button', { type: 'button', onclick: () => { answered = i === 1; choice = null; draw(); } }, name));

  function draw() {
    const { type, question, options, answers, explanation, picture, image } = values;
    const needed = type === 'multi' ? 2 : 1;
    const typed = type === 'typed';
    const ready = typed ? Boolean(options[0]) : answers.length === needed;
    const view = questionView({
      type,
      picture,
      image,
      question: question || 'Your question appears here',
      options: typed ? options.filter((option, i) => option || !i) : options.map((option, i) => option || `Option ${'ABCDEF'[i]}`),
      answers,
      explanation,
    }, (picked) => { answered = true; choice = picked; draw(); }, needed);
    views.forEach((button, i) => button.setAttribute('aria-pressed', String(answered === (i === 1))));
    screen.replaceChildren(
      el('div', { class: 'hero' },
        el('div', { class: 'bar' }, el('span', {}, el('b', {}, label), ' · Question 1 of 10')),
        el('div', { class: 'clock' }, el('div', { class: 'track' }, el('div', { class: 'fill' })), el('span', { class: 'seconds' }, '60s'))),
      el('div', { class: 'sheet' }, ...view.nodes));
    if (!answered) return;
    if (ready) {
      if (typed) {
        view.reveal(choice ?? options[0]);
        return;
      }
      const possible = choice?.length === needed && choice.every((i) => i < options.length);
      view.reveal(possible ? choice : answers);
    } else {
      screen.querySelector('.feedback').append(el('p', {}, typed ? 'Write the correct answer to see the result.' : needed > 1 ? 'Tick the two correct answers to see the result.' : 'Mark the correct answer to see the result.'));
    }
  }

  return {
    node: el('section', { class: 'preview', 'aria-label': 'Student preview' },
      el('h2', {}, 'Student preview'),
      el('p', { class: 'hint' }, 'This changes as you type. Tap an answer to try it. Nothing is saved or scored here.'),
      el('div', { class: 'tabs' }, ...views),
      screen),
    update(next, place = label) {
      label = place;
      if (values && next.type !== values.type) answered = false;
      // Students only see the explanation after they answer.
      else if (values && next.explanation !== values.explanation) answered = true;
      values = next;
      draw();
    },
  };
}

/** A Preview button, and the place where its preview opens. */
function previewToggle(read, label) {
  let preview = null;
  const holder = el('div', { hidden: true });
  const button = el('button', { class: 'link', type: 'button', 'aria-expanded': 'false', onclick: () => open(holder.hidden) }, 'Preview');
  function open(yes) {
    holder.hidden = !yes;
    button.textContent = yes ? 'Close preview' : 'Preview';
    button.setAttribute('aria-expanded', String(yes));
    if (yes) update();
  }
  function update() {
    if (holder.hidden) return;
    if (!preview) {
      preview = studentPreview(label);
      holder.append(preview.node);
    }
    preview.update(read());
  }
  return { button, holder, open, update };
}

/** Questions need a subject to go in. */
function needsSubject() {
  if (backend.subjects.length) return false;
  showSubjects('Add a subject first, then you can add questions to it.');
  return true;
}

/** One question to add or change. */
function showAdd(existing = null, message = '') {
  if (needsSubject()) return;
  const place = placePicker(existing);
  const { subject } = place;
  const editor = questionEditor(existing ?? {}, refresh);
  const preview = studentPreview();
  function refresh() {
    preview.update(editor.read(), subjectOf(subject.value).label);
  }
  subject.addEventListener('change', refresh);
  refresh();
  const id = existing?.id ?? backend.newQuestionId();
  const problem = el('p', { class: 'bad problem', role: 'alert' });
  const save = el('button', {
    class: 'primary wide', type: 'button',
    onclick: async () => {
      const values = editor.read();
      problem.textContent = questionProblem(values);
      if (problem.textContent) return;
      const target = place.read();
      // An older repeat can still have its answer or chapter corrected.
      const unchanged = existing?.subject === target.subject && fingerprint(existing).whole === fingerprint(values).whole;
      let similar;
      try {
        const repeat = await busy(save, 'Saving…', async () => {
          const finder = repeatFinder(await backend.questions(target.subject));
          const same = !unchanged && finder.same(values, id);
          if (same) return same;
          similar = finder.similar(values, id);
          await backend.saveQuestions([{ id, ...target, ...values, before: existing }]);
          return null;
        });
        if (repeat) {
          problem.textContent = `Not saved. This question is already in ${placeName(repeat)}.`;
          return;
        }
      } catch (error) {
        problem.textContent = errorMessage(error);
        return;
      }
      if (!save.isConnected) return; // they moved to another tab meanwhile
      if (existing) {
        localStorage.setItem(LAST_SUBJECT, subject.value);
        showQuestions('Changes saved.');
      } else {
        showAdd(null, `Question added to ${subjectOf(target.subject).label}.${similar ? ' Another question there has the same wording but different options or picture.' : ''}`);
      }
    },
  }, existing ? 'Save changes' : 'Add question');

  frame(existing ? 2 : 0,
    el('h1', { tabindex: '-1' }, existing ? 'Edit question' : 'Add a question'),
    el('p', { class: 'good', role: 'status' }, message),
    el('div', { class: 'split' },
      el('div', {}, ...place.nodes, editor.node),
      preview.node,
      el('div', {}, problem, save,
        ...(existing ? [el('button', { class: 'link', type: 'button', onclick: () => showQuestions() }, 'Cancel')] : []))));
}

function showImport(message = '') {
  if (needsSubject()) return;
  const place = placePicker();
  const file = el('input', { type: 'file', accept: 'application/pdf,.pdf' });
  const status = el('p', { role: 'status' });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    status.className = '';
    status.textContent = 'Reading the PDF…';
    file.disabled = true;
    try {
      const { drafts, text } = await readQuestions(file.files[0]);
      if (!file.isConnected) return; // they moved to another tab meanwhile
      if (drafts.length) {
        const target = place.read();
        status.textContent = 'Checking for repeated questions…';
        let saved;
        try {
          saved = await backend.questions(target.subject);
        } catch (error) {
          status.textContent = errorMessage(error);
          status.className = 'bad';
          file.disabled = false;
          file.value = '';
          return;
        }
        if (file.isConnected) showDrafts(drafts, target, saved);
        return;
      }
      status.textContent = text
        ? 'No questions found. Check that they are numbered and set out like the example below.'
        : 'This PDF has no readable text. It’s probably a scan or photo, so its questions need to be typed in.';
    } catch (error) {
      console.warn(error);
      status.textContent = error.name === 'PasswordException'
        ? 'This PDF is locked with a password. Remove the password, then try again.'
        : 'This file couldn’t be read. Check that it’s a PDF, then try again.';
    }
    status.className = 'bad';
    file.disabled = false;
    file.value = '';
  });

  frame(1,
    el('h1', { tabindex: '-1' }, 'Import from a PDF'),
    el('p', { class: 'intro' }, 'Choose a PDF of questions. You’ll check every question before anything is saved.'),
    el('p', { class: 'good', role: 'status' }, message),
    ...place.nodes,
    field('PDF file', file, 'Everything in the PDF goes into this chapter. You can move questions later.'),
    status,
    el('h2', {}, 'How to set out the PDF'),
    el('pre', { class: 'example' }, [
      '1. Which book records credit sales?',
      'A) Cash book',
      'B) Sales day book',
      'C) Journal',
      'Answer: B',
      'Explanation: It lists credit invoices.',
      '',
      '2. Which two are assets? (Choose two)',
      'A) Inventory',
      'B) Loan',
      'C) Cash',
      'Answer: A, C',
      '',
      '3. Drawings are an expense. True or false?',
      'Answer: False',
      '',
      '4. Use the table to find the total cost in dollars.',
      'Item      | $',
      'Materials | 700',
      'Labour    | 550',
      'Answer: 1,250',
    ].join('\n')),
    el('p', { class: 'hint' }, 'An answer key at the end works too, such as “Answer key” followed by “1. B  2. A, C”.'),
    el('p', { class: 'hint' }, 'A question with no options becomes a typed answer. Put “or” between answers that are both right, such as “Answer: 12.5 or 13”.'),
    el('p', { class: 'hint' }, 'Tables and pictures come in with their question. Put them under the question and above its options. Some graphs are drawn as lines, not saved as pictures, and can’t be read. For those, take a screenshot and add it with Edit.'));
}

/** Imported questions to check. Nothing is stored until the teacher saves. */
function showDrafts(found, { subject, chapter }, saved) {
  let finder = repeatFinder(saved);
  const chapterName = chaptersOf(subject).find(({ id }) => id === chapter)?.name;
  const problem = el('p', { class: 'bad problem', role: 'alert' });
  const heading = el('h1', { tabindex: '-1' });
  const list = el('ol', { class: 'items' });
  const save = el('button', { class: 'primary wide', type: 'button', onclick: saveAll });
  const removeRepeats = el('button', {
    class: 'secondary wide', type: 'button',
    onclick: () => {
      drafts.filter((item) => item.repeat).forEach((item) => item.node.remove());
      drafts = drafts.filter((item) => !item.repeat);
      problem.textContent = '';
      check();
      count();
    },
  });
  let drafts = found.map((draft) => {
    const item = { id: backend.newQuestionId() };
    const title = el('h3');
    const status = el('p', { class: 'status' });
    const editor = questionEditor(draft, () => { update(); check(); });
    const body = el('div', { hidden: true }, editor.node);
    const edit = el('button', { class: 'link', type: 'button', 'aria-expanded': 'false', onclick: () => open(body.hidden) }, 'Edit');
    const answer = el('p', { class: 'muted' });
    const preview = previewToggle(() => editor.read(), subjectOf(subject).label);

    function open(yes) {
      preview.open(yes);
      body.hidden = !yes;
      edit.textContent = yes ? 'Close' : 'Edit';
      edit.setAttribute('aria-expanded', String(yes));
    }
    function update() {
      const values = editor.read();
      item.values = values;
      title.textContent = briefText(values.question) || 'Empty question';
      answer.textContent = [values.answers.length ? `Answer: ${answerText(values, values.answers)}` : '', values.picture && 'Has a picture'].filter(Boolean).join(' · ');
      preview.update();
    }
    item.status = status;
    item.read = editor.read;
    item.open = open;
    item.node = el('li', {}, title, answer, status,
      el('div', { class: 'row' }, preview.button, edit,
        el('button', {
          class: 'link danger', type: 'button',
          onclick: () => {
            drafts = drafts.filter((other) => other !== item);
            item.node.remove();
            check();
            count();
          },
        }, 'Remove')),
      body, preview.holder);
    update();
    return item;
  });

  /** Mark each question as ready, unfinished or a repeat of a saved question or an earlier one here. */
  function check() {
    const seen = new Set();
    let repeats = 0;
    for (const item of drafts) {
      const { status, values } = item;
      const { whole } = fingerprint(values);
      const same = values.question && finder.same(values, item.id);
      const again = values.question && seen.has(whole);
      seen.add(whole);
      item.repeat = Boolean(same || again);
      if (item.repeat) repeats++;
      item.problem = same ? `Repeated: already in ${placeName(same)}.`
        : again ? 'Repeated: the same question is higher up this list.'
          : questionProblem(values);
      status.textContent = item.problem || (finder.similar(values, item.id)
        ? 'Ready. A saved question has the same wording but different options or picture.' : 'Ready');
      status.classList.toggle('bad', Boolean(item.problem));
      status.classList.toggle('good', !item.problem);
    }
    removeRepeats.hidden = !repeats;
    removeRepeats.textContent = `Remove ${repeats} repeated`;
  }

  function count() {
    heading.textContent = `Check ${drafts.length} ${drafts.length === 1 ? 'question' : 'questions'}`;
    save.textContent = `Save ${drafts.length} to ${subjectOf(subject).label}`;
    save.disabled = !drafts.length;
    unsaved = drafts.length > 0;
  }

  async function saveAll() {
    problem.textContent = '';
    try {
      // Someone may have added the same questions since the PDF was read.
      finder = repeatFinder(await busy(save, 'Checking…', () => backend.questions(subject)));
    } catch (error) {
      problem.textContent = errorMessage(error);
      return;
    }
    if (!save.isConnected) return;
    check();
    const broken = drafts.filter((item) => item.problem);
    if (broken.length) {
      problem.textContent = `Fix or remove ${broken.length === 1 ? 'the question' : `the ${broken.length} questions`} marked in red first.`;
      broken[0].open(true);
      broken[0].node.scrollIntoView({ block: 'start' });
      return;
    }
    const total = drafts.length;
    try {
      await busy(save, 'Saving…', async () => {
        while (drafts.length) {
          // Small parts, so a slow connection can finish each one in time.
          let size = 0;
          let length = 0;
          while (length < Math.min(drafts.length, 50) && (!length || size + (drafts[length].values.image?.length ?? 0) < 250000)) {
            size += drafts[length].values.image?.length ?? 0;
            length += 1;
          }
          const part = drafts.slice(0, length);
          await backend.saveQuestions(part.map((item) => ({ id: item.id, subject, chapter, ...item.read() })));
          part.forEach((item) => item.node.remove());
          drafts = drafts.slice(length);
          save.textContent = `Saving… ${total - drafts.length} of ${total}`;
        }
      });
    } catch (error) {
      if (!save.isConnected) return;
      count();
      problem.textContent = `${total > drafts.length ? `${total - drafts.length} saved, ${drafts.length} left. ` : ''}${errorMessage(error)}`;
      return;
    }
    if (!save.isConnected) return;
    showImport(`${total} ${total === 1 ? 'question' : 'questions'} added to ${subjectOf(subject).label}.`);
  }

  list.append(...drafts.map((item) => item.node));
  check();
  const repeated = drafts.filter((item) => item.repeat).length;
  const unfinished = drafts.filter((item) => item.problem).length - repeated;
  frame(1,
    heading,
    el('p', {}, chapterName ? `Going into ${subjectOf(subject).label}, ${chapterName}.` : `Going into ${subjectOf(subject).label}, with no chapter.`),
    el('p', {}, unfinished
      ? `${unfinished} ${unfinished === 1 ? 'needs' : 'need'} fixing, marked in red. Check the others against your PDF too.`
      : 'Check these against your PDF before you save.'),
    ...(repeated ? [el('p', { class: 'bad' }, `${repeated} ${repeated === 1 ? 'is' : 'are'} repeated and can’t be saved.`)] : []),
    removeRepeats,
    list,
    el('div', { class: 'sticky' }, problem, save));
  count();
}

async function showQuestions(message = '') {
  if (needsSubject()) return;
  const subject = subjectSelect(() => showQuestions());
  const body = el('div', {}, el('p', { class: 'muted' }, 'Loading…'));
  frame(2,
    el('h1', { tabindex: '-1' }, 'Questions'),
    el('p', { class: 'good', role: 'status' }, message),
    field('Subject', subject),
    body);
  try {
    const questions = await backend.questions(subject.value);
    const samplesNote = questions.length < 10
      ? `Full quizzes need 10 questions.${BUILT_IN_SUBJECTS.some(({ code }) => code === subject.value && code === subjectOf(code).label) ? ' Samples fill the gap until then.' : ''}`
      : 'Quizzes in this subject use only your questions.';
    body.replaceChildren(
      el('h2', {}, `${questions.length} added to ${subjectOf(subject.value).label}`),
      el('p', { class: 'hint' }, samplesNote),
      ...(questions.length ? questionList(questions, subject.value) : []));
  } catch (error) {
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
  }
}

/** Questions with a chapter filter, and boxes to move several at once. */
function questionList(questions, subject) {
  const chapters = chaptersOf(subject);
  const names = new Map(chapters.map(({ id, name }) => [id, name]));
  const rows = questions.map(questionRow);
  const list = el('ul', { class: 'items' }, ...rows.map(({ node }) => node));
  if (!chapters.length) {
    return [el('p', { class: 'hint' }, 'To sort these into chapters, add chapters in the Subjects tab.'), list, ...deleteAll(() => questions, () => '')];
  }

  const count = (id) => questions.filter(({ chapter }) => (names.has(chapter) ? chapter : '') === id).length;
  const filter = el('select', { onchange: () => { rows.forEach(({ box }) => { box.checked = false; }); update(); } },
    el('option', { value: 'all' }, `All chapters (${questions.length})`),
    el('option', { value: '' }, `No chapter (${count('')})`),
    ...chapters.map(({ id, name }) => el('option', { value: id }, `${name} (${count(id)})`)));
  const target = el('select', { 'aria-label': 'Move to chapter' }, ...chapterOptions(subject));
  const problem = el('p', { class: 'bad problem', role: 'alert' });
  const all = el('button', {
    class: 'link', type: 'button',
    onclick: () => {
      const every = shown().every(({ box }) => box.checked);
      shown().forEach(({ box }) => { box.checked = !every; });
      update();
    },
  });
  const move = el('button', {
    class: 'primary', type: 'button',
    onclick: async () => {
      const chosen = rows.filter(({ box }) => box.checked).map(({ item }) => item);
      const place = target.selectedOptions[0].textContent;
      problem.textContent = '';
      try {
        await busy(move, 'Moving…', () => backend.moveQuestions(chosen, target.value));
      } catch (error) {
        problem.textContent = errorMessage(error);
        return;
      }
      if (move.isConnected) showQuestions(`${chosen.length} moved to ${place}.`);
    },
  });
  const bar = el('div', { class: 'sticky' }, problem, el('div', { class: 'move' }, target, move));

  function shown() {
    return rows.filter(({ node }) => !node.hidden);
  }
  function update() {
    rows.forEach(({ node, item }) => {
      node.hidden = filter.value !== 'all' && (names.has(item.chapter) ? item.chapter : '') !== filter.value;
    });
    const chosen = rows.filter(({ box }) => box.checked).length;
    all.hidden = !shown().length;
    all.textContent = shown().every(({ box }) => box.checked) ? 'Clear all' : 'Choose all';
    move.textContent = `Move ${chosen}`;
    bar.hidden = !chosen;
  }
  rows.forEach(({ box }) => box.addEventListener('change', update));
  update();
  const [removeAll, removeProblem] = deleteAll(() => shown().map(({ item }) => item), () => (filter.value === 'all' ? '' : filter.value ? names.get(filter.value) : 'No chapter'));
  filter.addEventListener('change', () => removeAll.refresh());
  return [field('Show', filter), removeAll, removeProblem, all, list, bar];

  function questionRow(item) {
    const box = el('input', { type: 'checkbox' });
    const problem = el('p', { class: 'bad', role: 'alert' });
    const remove = deleteButton(item, problem, () => showQuestions('Question deleted.'));
    const details = [TYPES.find(({ id }) => id === item.type).label, item.picture && 'Picture', names.get(item.chapter)].filter(Boolean).join(' · ');
    const heading = el('h3', {}, briefText(item.question));
    const preview = previewToggle(() => item, subjectOf(subject).label);
    const node = el('li', {},
      chapters.length ? el('label', { class: 'check top' }, box, heading) : heading,
      el('p', { class: 'muted' }, `${details} · Answer: ${answerText(item, item.answers)}`),
      el('div', { class: 'row' }, preview.button,
        el('button', { class: 'link', type: 'button', onclick: () => showAdd(item) }, 'Edit'), remove),
      problem, preview.holder);
    return { item, box, node };
  }
}

/**
 * A button that deletes every question being shown, and a place for its
 * errors. chapter gives the chapter being shown, or '' for the whole subject.
 */
function deleteAll(questions, chapter) {
  const subject = questions()[0].subject;
  const { label } = subjectOf(subject);
  const problem = el('p', { class: 'bad', role: 'alert' });
  const button = el('button', {
    class: 'link danger', type: 'button',
    onclick: async () => {
      const going = questions();
      const what = `${going.length} ${label} ${going.length === 1 ? 'question' : 'questions'}${chapter() ? ` in “${chapter()}”` : ''}`;
      const typed = prompt(`This deletes ${what} for good. You can’t undo it.\n\nTo delete, type ${label}`);
      if (typed === null) return;
      if (typed.trim().toLowerCase() !== label.toLowerCase()) {
        problem.textContent = `Nothing was deleted. To delete, type ${label} exactly.`;
        return;
      }
      problem.textContent = '';
      let gone = 0;
      try {
        await busy(button, `Deleting… 0 of ${going.length}`, () => backend.deleteQuestions(going, (done) => {
          gone = done;
          button.textContent = `Deleting… ${done} of ${going.length}`;
        }));
      } catch (error) {
        problem.textContent = `${gone} deleted, ${going.length - gone} left. ${errorMessage(error)} Open Questions again to continue.`;
        return;
      }
      if (button.isConnected) showQuestions(`${what} deleted.`);
    },
  });
  button.refresh = () => {
    const { length } = questions();
    button.hidden = !length;
    button.textContent = chapter() ? `Delete all ${length} in this list` : `Delete all ${length} ${label} questions`;
    problem.textContent = '';
  };
  button.refresh();
  return [button, problem];
}

function deleteButton(item, problem, done) {
  const button = el('button', {
    class: 'link danger', type: 'button',
    onclick: async () => {
      if (!confirm(`Delete this question?\n\n${briefText(item.question)}`)) return;
      try {
        await busy(button, 'Deleting…', () => backend.deleteQuestions([item]));
        if (button.isConnected) done();
      } catch (error) {
        problem.textContent = errorMessage(error);
      }
    },
  }, 'Delete');
  return button;
}

/** How many questions of each type there are, and any that are repeated. */
async function showStatistics(message = '') {
  if (needsSubject()) return;
  const body = el('div', {}, el('p', { class: 'muted' }, 'Counting…'));
  frame(6,
    el('h1', { tabindex: '-1' }, 'Statistics'),
    el('p', { class: 'good', role: 'status' }, message),
    body);
  let bySubject;
  try {
    bySubject = await backend.questionsIn(backend.subjects.map(({ code }) => code));
  } catch (error) {
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
    return;
  }
  if (!body.isConnected) return;

  const chapters = el('div');
  const subject = subjectSelect(drawChapters);
  function drawChapters() {
    const questions = bySubject.get(subject.value);
    const known = new Set(chaptersOf(subject.value).map(({ id }) => id));
    const loose = questions.filter(({ chapter }) => !known.has(chapter));
    chapters.replaceChildren(countTable('Chapter', [
      ...chaptersOf(subject.value).map(({ id, name }) => [name, questions.filter(({ chapter }) => chapter === id)]),
      ...(loose.length || !known.size ? [['No chapter', loose]] : []),
    ]));
  }
  drawChapters();

  const groups = [...bySubject.values()].flatMap(repeatedGroups);
  body.replaceChildren(
    el('h2', {}, 'By subject'),
    countTable('Subject', backend.subjects.map(({ code, label }) => [label, bySubject.get(code)])),
    el('p', { class: 'hint' }, 'Sample questions and removed subjects aren’t counted.'),
    el('h2', { class: 'later' }, 'By chapter'),
    field('Subject', subject),
    chapters,
    el('h2', { class: 'later' }, 'Repeated questions'),
    ...(groups.length ? [
      el('p', {}, `${groups.length} ${groups.length === 1 ? 'question is' : 'questions are'} saved more than once. Keep one copy of each and delete the rest.`),
      el('ul', { class: 'items' }, ...groups.map(repeatedRow)),
    ] : [el('p', {}, 'None. Every question is saved only once in its subject.')]));

  function repeatedRow(copies) {
    const problem = el('p', { class: 'bad', role: 'alert' });
    return el('li', {},
      el('h3', {}, briefText(copies[0].question)),
      ...copies.map((item) => el('div', { class: 'copy' },
        el('p', { class: 'muted' }, `${placeName(item)} · Answer: ${answerText(item, item.answers)}`),
        el('div', { class: 'row' },
          el('button', { class: 'link', type: 'button', onclick: () => showAdd(item) }, 'Edit'),
          deleteButton(item, problem, () => showStatistics('Question deleted.'))))),
      problem);
  }
}

/** Groups of saved questions that are the same as each other. */
function repeatedGroups(questions) {
  const groups = new Map();
  for (const item of questions) {
    const { whole } = fingerprint(item);
    groups.set(whole, [...(groups.get(whole) ?? []), item]);
  }
  return [...groups.values()].filter((items) => items.length > 1);
}

/** A table counting each type of question. rows is [[name, questions]]. */
function countTable(heading, rows) {
  const line = (name, questions) => el('tr', {},
    el('th', { scope: 'row' }, name),
    ...TYPES.map(({ id }) => el('td', {}, String(questions.filter(({ type }) => type === id).length))),
    el('td', {}, String(questions.length)));
  const long = rows.some(([name]) => name.length > 8); // on a phone, long names go above their numbers
  return el('table', { class: long ? 'counts long' : 'counts' },
    el('thead', {}, el('tr', {}, ...[heading, ...TYPES.map(({ label }) => label), 'Total'].map((text) => el('th', { scope: 'col' }, text)))),
    el('tbody', {}, ...rows.map(([name, questions]) => line(name, questions))),
    el('tfoot', {}, line('Total', rows.flatMap(([, questions]) => questions))));
}

const DRAG_HINT = 'Drag ⠿ up or down to change the order, or tap it to move one place up.';

/**
 * A handle that moves an item within its list by dragging, tapping or arrow keys.
 * done runs after each move. The item itself never leaves the page during a drag,
 * because that would end the drag, so its neighbours move around it instead.
 */
function dragHandle(item, name, done) {
  let drag = null; // { pointer, y, grab, next, moved, frame }

  const up = () => item.previousElementSibling && item.after(item.previousElementSibling);
  const down = () => item.nextElementSibling && item.before(item.nextElementSibling);

  function place() {
    item.style.transform = '';
    const top = drag.y - drag.grab;
    const height = item.offsetHeight;
    const middle = (node) => node.getBoundingClientRect().top + node.offsetHeight / 2;
    while (item.previousElementSibling && top < middle(item.previousElementSibling)) up();
    while (item.nextElementSibling && top + height > middle(item.nextElementSibling)) down();
    item.style.transform = `translateY(${top - item.getBoundingClientRect().top}px)`;
  }

  // Scroll when the item is held near the top or bottom of the screen.
  function follow() {
    if (!item.isConnected) return;
    // The closer to the edge, the faster it goes. It only goes the way the item is being dragged.
    const past = drag.y < drag.start ? Math.min(0, drag.y - 60) : Math.max(0, drag.y - innerHeight + 60);
    const step = Math.round(past / 7);
    if (drag.moved) {
      if (step) scrollBy(0, step);
      place();
    }
    drag.frame = requestAnimationFrame(follow);
  }

  function finish(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    cancelAnimationFrame(drag.frame);
    item.style.transform = '';
    item.classList.remove('dragging');
    const { next, moved } = drag;
    drag = null;
    handle.dataset.dragged = moved ? 'yes' : '';
    if (moved && item.nextElementSibling !== next) done();
  }

  const handle = el('button', {
    class: 'icon handle', type: 'button', 'aria-label': `Move ${name} up`,
    onpointerdown: (event) => {
      if (drag || event.button) return;
      handle.setPointerCapture(event.pointerId);
      drag = {
        pointer: event.pointerId, y: event.clientY, start: event.clientY,
        grab: event.clientY - item.getBoundingClientRect().top, next: item.nextElementSibling, moved: false,
      };
      drag.frame = requestAnimationFrame(follow);
    },
    onpointermove: (event) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      drag.y = event.clientY;
      if (!drag.moved && Math.abs(drag.y - drag.start) > 5) {
        drag.moved = true;
        item.classList.add('dragging');
      }
    },
    onpointerup: finish,
    onpointercancel: finish,
    onclick: () => {
      const dragged = handle.dataset.dragged;
      handle.dataset.dragged = '';
      if (dragged || !item.previousElementSibling) return;
      up();
      done();
    },
    onkeydown: (event) => {
      const move = { ArrowUp: up, ArrowDown: down }[event.key];
      if (!move) return;
      event.preventDefault();
      const next = item.nextElementSibling;
      move();
      if (item.nextElementSibling !== next) done();
    },
  }, '⠿');
  return handle;
}

/** A one-line text box that grows, so a long name is always shown in full. */
function longInput(value, max, props = {}) {
  const box = el('textarea', { class: 'long', rows: 1, maxlength: max, autocomplete: 'off', ...props });
  const grow = () => {
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  };
  box.value = value;
  box.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
  box.addEventListener('input', grow);
  new ResizeObserver(grow).observe(box);
  return box;
}

const oneLine = (text) => text.trim().replace(/\s+/g, ' ');

function showSubjects(message = '') {
  const status = el('p', { class: 'good', role: 'status' }, message);
  const problem = el('p', { class: 'bad problem', role: 'alert' });
  let saving = Promise.resolve();
  const list = el('ul', { class: 'items' }, ...backend.subjects.map((subject) => {
    const item = el('li', { class: 'movable', 'data-code': subject.code });
    item.append(
      el('div', {},
        el('h3', {}, `${subject.label} ${subject.name}`),
        el('p', { class: 'muted' }, [
          `${subject.chapters.length} ${subject.chapters.length === 1 ? 'chapter' : 'chapters'}`,
          ...(subject.hidden ? ['Hidden from students'] : []),
        ].join(' · ')),
        el('div', { class: 'row' },
          el('button', {
            class: 'link', type: 'button', 'aria-label': `Edit ${subject.label}`,
            onclick: () => editSubject(subjectOf(subject.code)),
          }, 'Edit subject'),
          el('button', {
            class: 'link danger', type: 'button', 'aria-label': `Remove ${subject.label}`,
            onclick: (event) => {
              if (!confirm(`Remove ${subject.label} ${subject.name}? Students won’t see it or its questions. You can restore it later.`)) return;
              setRemoved(event.target, subject.code, true);
            },
          }, 'Remove'))),
      dragHandle(item, subject.label, saveOrder));
    return item;
  }));

  const removed = backend.removed.map((subject) => el('li', {},
    el('h3', {}, `${subject.label} ${subject.name}`),
    el('button', {
      class: 'link', type: 'button', 'aria-label': `Restore ${subject.label}`,
      onclick: (event) => {
        if (backend.subjects.some(({ label }) => label === subject.label)) {
          problem.textContent = `Another subject already uses ${subject.label}. Change its code first, then restore this one.`;
          problem.scrollIntoView({ block: 'center' });
        } else setRemoved(event.target, subject.code, false);
      },
    }, 'Restore')));

  async function setRemoved(button, code, gone) {
    problem.textContent = '';
    await saving; // the order may still be saving
    const subject = [...backend.subjects, ...backend.removed].find((other) => other.code === code);
    try {
      await busy(button, gone ? 'Removing…' : 'Restoring…', () => backend.saveSubject({ ...subject, removed: gone }));
    } catch (error) {
      problem.textContent = errorMessage(error);
      problem.scrollIntoView({ block: 'center' });
      return;
    }
    if (button.isConnected) showSubjects(`${subject.label} ${gone ? 'removed' : 'restored'}.`);
  }

  /** Save after each move, one at a time so the last move wins. */
  function saveOrder() {
    const codes = [...list.children].map((item) => item.dataset.code);
    status.textContent = 'Saving the order…';
    problem.textContent = '';
    saving = saving.then(async () => {
      try {
        await backend.arrangeSubjects(codes);
        status.textContent = 'Order saved.';
      } catch (error) {
        status.textContent = '';
        problem.textContent = `The new order wasn’t saved. ${errorMessage(error)}`;
      }
    });
  }

  frame(4,
    el('h1', { tabindex: '-1' }, 'Subjects'),
    status,
    el('button', { class: 'secondary wide', type: 'button', onclick: () => showCourses() }, 'Manage courses'),
    el('p', { class: 'hint' }, 'Group subjects into courses, such as ACCA or CIMA.'),
    ...(backend.subjects.length > 1 ? [el('p', { class: 'hint' }, `${DRAG_HINT} Students see subjects in this order.`)] : []),
    problem,
    list,
    el('button', { class: 'primary wide', type: 'button', onclick: () => editSubject() }, 'Add subject'),
    ...(removed.length ? [
      el('h2', { class: 'later' }, 'Removed subjects'),
      el('p', { class: 'hint' }, 'Restoring one brings back its chapters, questions and scores.'),
      el('ul', { class: 'items' }, ...removed),
    ] : []));
}

function editSubject(existing = null) {
  const label = el('input', { type: 'text', maxlength: 8, autocapitalize: 'characters', autocomplete: 'off' });
  label.value = existing?.label ?? '';
  const name = longInput(existing?.name ?? '', 80);
  const hidden = el('input', { type: 'checkbox' });
  hidden.checked = existing?.hidden ?? false;
  let chapters = (existing?.chapters ?? []).map((chapter) => ({ ...chapter }));
  const rows = el('div');
  const more = el('textarea', { rows: 4 });
  const problem = el('p', { class: 'bad problem', role: 'alert' });

  function draw() {
    const nodes = new Map(chapters.map((chapter) => {
      const input = longInput(chapter.name, 100, { oninput: () => { chapter.name = input.value; } });
      const row = el('div', { class: 'chapter-row movable' });
      row.append(
        dragHandle(row, chapter.name, () => {
          chapters = [...rows.children].map((node) => nodes.get(node));
          number();
        }),
        input,
        el('button', {
          class: 'icon', type: 'button', 'aria-label': `Remove ${chapter.name}`,
          onclick: () => {
            if (!confirm(`Remove “${chapter.name}”? Its questions stay in the subject, without a chapter.`)) return;
            chapters = chapters.filter((other) => other !== chapter);
            draw();
          },
        }, '✕'));
      return [row, chapter];
    }));
    rows.replaceChildren(...nodes.keys());
    number();
  }

  function number() {
    [...rows.children].forEach((row, i) => row.querySelector('textarea').setAttribute('aria-label', `Chapter ${i + 1}`));
  }

  const save = el('button', {
    class: 'primary wide', type: 'button',
    onclick: async () => {
      const subject = {
        code: existing?.code ?? freeCode(label.value.trim().toUpperCase()),
        label: label.value.trim().toUpperCase(),
        name: oneLine(name.value),
        order: existing?.order,
        chapters: [
          ...chapters.map(({ id, name: title }) => ({ id, name: oneLine(title) })),
          ...more.value.split('\n').map((line) => line.trim().slice(0, 100)).filter(Boolean)
            .map((title) => ({ id: backend.newQuestionId(), name: title })),
        ],
        hidden: hidden.checked,
      };
      problem.textContent = subjectProblem(subject);
      if (problem.textContent) return;
      try {
        await busy(save, 'Saving…', () => backend.saveSubject(subject));
      } catch (error) {
        problem.textContent = errorMessage(error);
        return;
      }
      if (save.isConnected) showSubjects(`${subject.label} saved.${existing ? '' : ' If you use courses, add it to one.'}`);
    },
  }, existing ? 'Save changes' : 'Add subject');

  draw();
  frame(4,
    el('h1', { tabindex: '-1' }, existing ? `Edit ${existing.label}` : 'Add a subject'),
    el('div', { class: 'panel' },
      field('Short code', label, `2 to 8 letters or numbers, such as F3.${existing ? ' Changing it keeps the questions, chapters and scores.' : ''}`),
      field('Name', name),
      ...(chapters.length ? [el('fieldset', {}, el('legend', {}, 'Chapters'), el('p', { class: 'hint' }, `${DRAG_HINT} Then save.`), rows)] : []),
      field(chapters.length ? 'Add more chapters' : 'Chapters', more, 'One chapter per line. You can paste a whole list.'),
      el('label', { class: 'check' }, hidden, el('span', {}, 'Hide this subject from students')),
      problem,
      save,
      el('button', { class: 'link', type: 'button', onclick: () => showSubjects() }, 'Cancel')));
}

/** A new subject is stored under its code, unless a removed subject or one with a changed code already is. */
function freeCode(label) {
  let code = label;
  const taken = [...backend.subjects, ...backend.removed].map((subject) => subject.code);
  for (let n = 1; taken.includes(code); n += 1) code = `X${n}`;
  return code;
}

function subjectProblem({ code, label, name, chapters }) {
  if (!/^[A-Z0-9]{2,8}$/.test(label)) return 'Use 2 to 8 letters or numbers for the code, with no spaces.';
  if (backend.subjects.some((subject) => subject.code !== code && subject.label === label)) return `Another subject already uses ${label}.`;
  if (!name) return 'Give the subject a name.';
  if (chapters.some((chapter) => !chapter.name)) return 'Fill in or remove the empty chapter.';
  if (new Set(chapters.map((chapter) => chapter.name.toLowerCase())).size < chapters.length) return 'Two chapters have the same name.';
  if (chapters.length > 100) return 'A subject can have up to 100 chapters.';
  return '';
}

/** Students in a course only see its subjects. */
async function showCourses(message = '') {
  const body = el('div', {}, el('p', { class: 'muted' }, 'Loading…'));
  frame(4,
    el('div', { class: 'bar' },
      el('h1', { tabindex: '-1' }, 'Courses'),
      el('button', { class: 'link', type: 'button', onclick: () => showSubjects() }, 'All subjects')),
    el('p', { class: 'intro' }, 'Students only see the subjects in their own course. Choose it when you approve them.'),
    el('p', { class: 'good', role: 'status' }, message),
    body);
  try {
    const [courses, students] = await Promise.all([backend.courses(), backend.students()]);
    const inside = (id) => students.filter(({ course, status }) => course === id && status !== 'pending');

    function row(course) {
      const alert = el('p', { class: 'bad', role: 'alert' });
      const count = inside(course.id).length;
      const remove = el('button', {
        class: 'link danger', type: 'button', 'aria-label': `Delete: ${course.name}`,
        onclick: async () => {
          if (count) {
            alert.textContent = `Move its ${count === 1 ? 'student' : `${count} students`} to another course first, including any who are blocked or whose access has ended.`;
            return;
          }
          if (!confirm(`Delete “${course.name}”? Its subjects and questions stay.`)) return;
          try {
            await busy(remove, 'Deleting…', () => backend.deleteCourse(course.id));
          } catch (error) {
            alert.textContent = errorMessage(error);
            return;
          }
          if (remove.isConnected) showCourses(`${course.name} deleted.`);
        },
      }, 'Delete');
      return el('li', {},
        el('h3', {}, course.name),
        el('p', {}, course.subjects.map((code) => subjectOf(code)?.label).filter(Boolean).join(', ') || 'No subjects'),
        el('p', { class: 'muted' }, `${count} ${count === 1 ? 'student' : 'students'}`),
        el('div', { class: 'row' },
          el('button', { class: 'link', type: 'button', 'aria-label': `Edit: ${course.name}`, onclick: () => editCourse(courses, course) }, 'Edit'),
          remove),
        alert);
    }

    /** Students approved before there were courses can use every subject until they're moved. */
    function withoutCourse() {
      const people = inside('');
      const who = people.length === 1 ? '1 student' : `${people.length} students`;
      const target = el('select', { 'aria-label': 'Course to move them to' }, ...courses.map(({ id, name }) => el('option', { value: id }, name)));
      const alert = el('p', { class: 'bad', role: 'alert' });
      const move = el('button', {
        class: 'primary', type: 'button',
        onclick: async () => {
          const { name } = courses.find(({ id }) => id === target.value);
          if (!confirm(`Move ${who} to ${name}? They’ll only see its subjects.`)) return;
          try {
            await busy(move, 'Moving…', () => backend.moveStudents(people.map(({ uid }) => uid), target.value));
          } catch (error) {
            alert.textContent = errorMessage(error);
            return;
          }
          if (move.isConnected) showCourses(`${who} moved to ${name}.`);
        },
      }, 'Move all');
      return el('li', {},
        el('h3', {}, 'Every course'),
        el('p', { class: 'muted' }, `${who} with every subject`),
        el('div', { class: 'move access' }, target, move),
        alert);
    }

    body.replaceChildren(
      el('button', { class: 'primary wide', type: 'button', onclick: () => editCourse(courses) }, 'Add course'),
      el('ul', { class: 'items' }, ...courses.map(row), ...(courses.length && inside('').length ? [withoutCourse()] : [])));
  } catch (error) {
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
  }
}

function editCourse(courses, existing = null) {
  const id = existing?.id ?? backend.newQuestionId();
  const name = el('input', { type: 'text', maxlength: 60, autocomplete: 'off' });
  name.value = existing?.name ?? '';
  const boxes = backend.subjects.map((subject) => {
    const box = el('input', { type: 'checkbox' });
    box.checked = existing?.subjects.includes(subject.code) ?? false;
    return { code: subject.code, box, node: el('label', { class: 'check' }, box, el('span', {}, `${subject.label} ${subject.name}`)) };
  });
  const problem = el('p', { class: 'bad problem', role: 'alert' });
  const save = el('button', {
    class: 'primary wide', type: 'button',
    onclick: async () => {
      const title = name.value.trim().replace(/\s+/g, ' ');
      const subjects = boxes.filter(({ box }) => box.checked).map(({ code }) => code);
      const taken = courses.some((course) => course.id !== id && course.name.toLowerCase() === title.toLowerCase());
      problem.textContent = !title ? 'Give the course a name.'
        : taken ? 'There’s already a course with that name.'
          : !subjects.length ? 'Choose at least one subject.' : '';
      if (problem.textContent) return;
      try {
        await busy(save, 'Saving…', () => backend.saveCourse({ id, name: title, subjects }));
      } catch (error) {
        problem.textContent = errorMessage(error);
        return;
      }
      if (save.isConnected) showCourses(`${title} saved.`);
    },
  }, existing ? 'Save changes' : 'Add course');

  frame(4,
    el('h1', { tabindex: '-1' }, existing ? `Edit ${existing.name}` : 'Add a course'),
    el('div', { class: 'panel' },
      field('Course name', name, 'For example, ACCA. Students see this name.'),
      el('fieldset', {}, el('legend', {}, 'Subjects'),
        el('p', { class: 'hint' }, 'A subject can be in more than one course.'), ...boxes.map(({ node }) => node)),
      problem,
      save,
      el('button', { class: 'link', type: 'button', onclick: () => showCourses() }, 'Cancel')));
}

const GROUPS = [
  { id: 'pending', label: 'Waiting', empty: 'Nobody is waiting for approval.' },
  { id: 'approved', label: 'Approved', empty: 'No approved students yet.' },
  { id: 'ended', label: 'Ended', empty: 'Nobody’s access has ended.' },
  { id: 'blocked', label: 'Blocked', empty: 'No blocked students.' },
];
const LENGTHS = [
  { value: '1', label: '1 month' },
  { value: '3', label: '3 months' },
  { value: '6', label: '6 months' },
  { value: '12', label: '1 year' },
  { value: 'date', label: 'Choose a date' },
  { value: 'none', label: 'No end date' },
];
const LAST_LENGTH = 'teacherLength';
const LAST_BATCH = 'teacherBatch';
const LAST_COURSE = 'teacherCourse';

function groupOf({ status, expiresAt }) {
  return status === 'approved' && expiresAt && expiresAt <= new Date() ? 'ended' : status;
}

/** The end of the day some months after a date. 31 January plus a month is the last day of February. */
function addMonths(date, months) {
  const end = new Date(date.getFullYear(), date.getMonth() + months, 1, 23, 59, 59);
  const lastDay = new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate();
  end.setDate(Math.min(date.getDate(), lastDay));
  return end;
}

/** Approve students who have paid, set when their access ends, and block those who haven't paid. */
async function showStudents() {
  const body = el('div', {}, el('p', { class: 'muted' }, 'Loading…'));
  frame(3,
    el('h1', { tabindex: '-1' }, 'Students'),
    el('p', { class: 'intro' }, 'Only approved students can take quizzes or see the leaderboard. Each can use one device at a time.'),
    body);

  let students;
  let batches;
  let courses;
  try {
    [students, batches, courses] = await Promise.all([backend.students(), backend.batches(), backend.courses()]);
  } catch (error) {
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
    return;
  }

  const batchNames = new Map([['', 'No batch'], ...batches.map(({ id, name }) => [id, name])]);
  const batchOptions = () => [...batchNames].map(([id, name]) => el('option', { value: id }, name));
  const batchFilter = el('select', { onchange: () => draw() }, el('option', { value: 'all' }, 'All batches'), ...batchOptions());

  const courseNames = new Map([...courses.map(({ id, name }) => [id, name]), ['', 'Every course']]);
  const courseOptions = () => [...courseNames].map(([id, name]) => el('option', { value: id }, name));
  const courseFilter = el('select', { onchange: () => draw() }, el('option', { value: 'all' }, 'All students'), ...courseOptions());

  let group = 'pending';
  const search = el('input', { type: 'text', inputmode: 'search', autocomplete: 'off', oninput: () => draw() });
  const tabs = GROUPS.map(({ id }) => el('button', { type: 'button', onclick: () => { group = id; draw(); } }));
  const note = el('p', { role: 'status' });
  const list = el('ul', { class: 'items' });

  function draw() {
    tabs.forEach((tab, i) => {
      const { id, label } = GROUPS[i];
      tab.textContent = `${label} ${students.filter((student) => groupOf(student) === id).length}`;
      tab.setAttribute('aria-pressed', String(id === group));
    });
    const inFilter = (student) => (batchFilter.value === 'all' || student.batch === batchFilter.value)
      && (courseFilter.value === 'all' || student.course === courseFilter.value);
    const words = search.value.trim().toLowerCase();
    const shown = students.filter((student) => groupOf(student) === group && inFilter(student)
      && `${student.name} ${student.email} ${student.phone} ${countryName(student.country)}`.toLowerCase().includes(words));
    // Whoever needs renewing first goes at the top.
    if (group === 'approved') shown.sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity));
    list.replaceChildren(...(shown.length ? shown.map(row)
      : [el('li', {}, words || batchFilter.value !== 'all' || courseFilter.value !== 'all' ? 'No matches in this list.' : GROUPS.find(({ id }) => id === group).empty)]));
  }

  function row(student) {
    const now = groupOf(student);
    const problem = el('p', { class: 'bad', role: 'alert' });
    const buttons = el('div', { class: 'row' });
    const form = el('div', { class: 'access', hidden: true });

    async function change(button, action, done) {
      problem.textContent = '';
      try {
        await busy(button, 'Saving…', action);
      } catch (error) {
        problem.textContent = errorMessage(error);
        return;
      }
      note.textContent = done();
      draw();
    }

    const approveLabel = { pending: 'Approve', approved: 'Change access', ended: 'Renew', blocked: 'Approve' }[now];
    buttons.append(el('button', {
      class: 'link', type: 'button', 'aria-label': `${approveLabel}: ${student.name}`,
      onclick: () => { form.hidden = false; buttons.hidden = true; form.querySelector('select').focus(); },
    }, approveLabel));
    if (now !== 'blocked') {
      const block = el('button', {
        class: 'link danger', type: 'button', 'aria-label': `Block: ${student.name}`,
        onclick: () => change(block, async () => {
          await backend.block(student.uid);
          student.status = 'blocked';
        }, () => `${student.name} is blocked.`),
      }, 'Block');
      buttons.append(block);
    }

    // Renewing early adds to the time left instead of losing it.
    const from = now === 'approved' && student.expiresAt ? student.expiresAt : new Date();
    const length = el('select', { onchange: preview },
      ...(now === 'approved' ? [el('option', { value: 'keep' }, 'Keep the current end date')] : []),
      ...LENGTHS.map(({ value, label }) =>
      el('option', { value }, now === 'approved' && student.expiresAt && Number(value) ? `Add ${label}` : label)));
    length.value = now === 'approved' ? 'keep' : localStorage.getItem(LAST_LENGTH) ?? '1';
    if (length.selectedIndex < 0) length.value = '1';
    const batch = el('select', {}, ...batchOptions());
    batch.value = now === 'pending' ? localStorage.getItem(LAST_BATCH) ?? '' : student.batch;
    if (batch.selectedIndex < 0) batch.value = '';
    // A new student's course has to be chosen, so nobody gets every subject by accident.
    const course = el('select', {}, ...(now === 'pending' ? [el('option', { value: 'choose' }, 'Choose a course')] : []), ...courseOptions());
    course.value = now === 'pending' ? localStorage.getItem(LAST_COURSE) ?? 'choose' : student.course;
    if (course.selectedIndex < 0) course.selectedIndex = 0;
    const day = el('input', { type: 'date', 'aria-label': 'Last day of access', oninput: preview });
    const result = el('p', { class: 'hint' });
    const save = el('button', {
      class: 'primary', type: 'button',
      onclick: () => {
        const end = endDate();
        if (end === undefined) {
          problem.textContent = 'Choose a date from today onwards.';
          return;
        }
        if (courses.length && course.value === 'choose') {
          problem.textContent = 'Choose the student’s course.';
          return;
        }
        const chosen = courses.length ? course.value : student.course;
        if (courses.length) localStorage.setItem(LAST_COURSE, chosen);
        if (now !== 'approved') localStorage.setItem(LAST_LENGTH, length.value === 'date' ? '1' : length.value);
        localStorage.setItem(LAST_BATCH, batch.value);
        change(save, async () => {
          await backend.approve(student.uid, end, batch.value, chosen);
          Object.assign(student, { status: 'approved', expiresAt: end, batch: batch.value, course: chosen });
        }, () => (end ? `${student.name} has access until ${formatDate(end)}.` : `${student.name} has access with no end date.`));
      },
    }, now === 'approved' ? 'Save' : approveLabel);

    /** A date, null for no end, or undefined if the chosen day isn't usable. */
    function endDate() {
      if (length.value === 'keep') return student.expiresAt;
      if (length.value === 'none') return null;
      if (length.value !== 'date') return addMonths(from, Number(length.value));
      const [year, month, date] = day.value.split('-').map(Number);
      const end = new Date(year, month - 1, date, 23, 59, 59);
      return end > new Date() ? end : undefined;
    }
    function preview() {
      day.hidden = length.value !== 'date';
      const end = endDate();
      result.textContent = end ? `Access until ${formatDate(end)}.` : end === null ? 'Access until you block them.' : 'Choose the last day of access.';
    }
    preview();
    form.append(
      ...(courses.length ? [field('Course', course)] : []),
      ...(batches.length ? [field('Batch', batch)] : []),
      field('Access for', length), day, result,
      el('div', { class: 'row' }, save,
        el('button', { class: 'link', type: 'button', onclick: () => { form.hidden = true; buttons.hidden = false; problem.textContent = ''; } }, 'Cancel')));

    const access = {
      approved: student.expiresAt ? `Access until ${formatDate(student.expiresAt)}` : 'No end date',
      ended: `Ended ${student.expiresAt && formatDate(student.expiresAt)}`,
    }[now];
    return el('li', {},
      el('h3', {}, student.name),
      el('p', { class: 'muted' }, student.email || 'Email appears after they next open the site'),
      student.phone
        ? el('p', {}, el('a', {
          class: 'link', href: `https://wa.me/${student.phone.slice(1)}`, target: '_blank', rel: 'noopener', 'aria-label': `WhatsApp ${student.name}`,
        }, `WhatsApp ${student.phone}`), ` ${countryName(student.country)}`)
        : el('p', { class: 'muted' }, 'WhatsApp number appears after they next open the site'),
      ...(courses.length && now !== 'pending' ? [el('p', { class: 'muted' }, courseNames.get(student.course) ?? 'Course deleted')] : []),
      ...(batches.length && now !== 'pending' ? [el('p', { class: 'muted' }, batchNames.get(student.batch) ?? 'No batch')] : []),
      el('p', { class: 'muted' }, access ?? `Signed up ${formatDate(student.createdAt.toDate())}`),
      buttons, form, problem);
  }

  body.replaceChildren(el('div', { class: 'tabs main' }, ...tabs), field('Find a student', search, 'By name, email, WhatsApp number or country.'),
    ...(courses.length ? [field('Course', courseFilter)] : []), ...(batches.length ? [field('Batch', batchFilter)] : []), note, list);
  draw();
}

/** Groups of students, each with its own leaderboards. */
async function showBatches(message = '') {
  const body = el('div', {}, el('p', { class: 'muted' }, 'Loading…'));
  frame(5,
    el('h1', { tabindex: '-1' }, 'Batches'),
    el('p', { class: 'intro' }, 'Each batch has its own leaderboards. Put students in a batch from the Students tab.'),
    el('p', { class: 'good', role: 'status' }, message),
    body);
  try {
    const [batches, students] = await Promise.all([backend.batches(), backend.students()]);
    const size = (id) => students.filter((student) => student.batch === id && groupOf(student) === 'approved').length;
    const everyone = (id) => students.filter((student) => student.batch === id).length;
    const name = el('input', { type: 'text', maxlength: 60, autocomplete: 'off' });
    const problem = el('p', { class: 'bad problem', role: 'alert' });
    const id = backend.newQuestionId();
    const add = el('button', {
      class: 'primary wide', type: 'button',
      onclick: () => save(add, problem, name.value, '', (title) => backend.addBatch(id, title), 'added'),
    }, 'Add batch');

    async function save(button, alert, value, current, action, done) {
      const title = value.trim().replace(/\s+/g, ' ');
      const taken = batches.some((batch) => batch.name.toLowerCase() === title.toLowerCase() && batch.name !== current);
      alert.textContent = !title ? 'Give the batch a name.' : taken ? 'There’s already a batch with that name.' : '';
      if (alert.textContent) return;
      try {
        await busy(button, 'Saving…', () => action(title));
      } catch (error) {
        alert.textContent = errorMessage(error);
        return;
      }
      if (button.isConnected) showBatches(`${title} ${done}.`);
    }

    function row(batch) {
      const alert = el('p', { class: 'bad', role: 'alert' });
      const board = el('button', {
        class: 'link', type: 'button', disabled: !backend.subjects.length, 'aria-label': `Leaderboard: ${batch.name}`, onclick: () => showBatchBoard(batch, backend.subjects[0]),
      }, 'Leaderboard');
      const count = size(batch.id);
      const actions = el('div', { class: 'row' }, board);
      const item = el('li', {},
        el('h3', {}, batch.name),
        el('p', { class: 'muted' }, `${count} ${count === 1 ? 'student' : 'students'} with access`),
        actions);
      if (!batch.id) return item;

      const input = el('input', { type: 'text', maxlength: 60, autocomplete: 'off' });
      input.value = batch.name;
      const confirmName = el('button', {
        class: 'primary', type: 'button',
        onclick: () => save(confirmName, alert, input.value, batch.name, (title) => backend.renameBatch(batch.id, title), 'saved'),
      }, 'Save name');
      const form = el('div', { class: 'access', hidden: true }, field('Batch name', input), confirmName);
      const remove = el('button', {
        class: 'link danger', type: 'button', 'aria-label': `Delete: ${batch.name}`,
        onclick: async () => {
          const inside = everyone(batch.id);
          if (inside) {
            alert.textContent = `Move its ${inside === 1 ? 'student' : `${inside} students`} to another batch first, including any who are blocked or whose access has ended.`;
            return;
          }
          if (!confirm(`Delete “${batch.name}” and lose its leaderboards?`)) return;
          try {
            await busy(remove, 'Deleting…', () => backend.deleteBatch(batch.id));
          } catch (error) {
            alert.textContent = errorMessage(error);
            return;
          }
          if (remove.isConnected) showBatches(`${batch.name} deleted.`);
        },
      }, 'Delete');
      actions.append(
        el('button', {
          class: 'link', type: 'button', 'aria-label': `Rename: ${batch.name}`,
          onclick: () => { form.hidden = !form.hidden; if (!form.hidden) input.focus(); },
        }, 'Rename'), remove);
      item.append(form, alert);
      return item;
    }

    body.replaceChildren(
      field('New batch', name, 'For example, January 2027 Morning. Students see this name.'), problem, add,
      el('ul', { class: 'items' }, ...batches.map(row), row({ id: '', name: 'No batch' })));
  } catch (error) {
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
  }
}

async function showBatchBoard(batch, subject) {
  const body = el('div', { role: 'status' }, el('p', { class: 'muted' }, 'Loading…'));
  frame(5,
    el('div', { class: 'bar' },
      el('h1', { tabindex: '-1' }, batch.name),
      el('button', { class: 'link', type: 'button', onclick: () => showBatches() }, 'All batches')),
    el('p', { class: 'intro' }, 'The top 20 by best full quiz. Ties go to the fastest time.'),
    el('div', { class: 'tabs wrap' }, ...backend.subjects.map((item) =>
      el('button', { type: 'button', 'aria-pressed': String(item === subject), onclick: () => showBatchBoard(batch, item) }, item.label))),
    body);
  try {
    const { top } = await backend.leaderboard(subject.code, batch.id);
    body.replaceChildren(top.length ? leaderboardTable(top, backend.user.uid) : el('p', {}, `No ${subject.label} results in this batch yet.`));
  } catch (error) {
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
  }
}

function showBlocked(title, ...content) {
  show(el('h1', { tabindex: '-1' }, title), ...content,
    el('p', {}, el('a', { class: 'link', href: './' }, 'Go to quiz')));
}

async function init() {
  if (!backend.enabled) {
    showBlocked('Teacher panel isn’t set up yet',
      el('p', { class: 'intro' }, 'Connect a Firebase project first. The steps are in the README.'));
    return;
  }
  try {
    await backend.start();
  } catch (error) {
    showBlocked('The teacher panel didn’t load', el('p', { class: 'intro' }, errorMessage(error)));
    return;
  }
  if (!backend.user) {
    showBlocked('Log in first', el('p', { class: 'intro' }, 'Log in on the quiz page, then come back to the teacher panel.'));
  } else if (!backend.user.teacher) {
    showBlocked('This account isn’t a teacher yet',
      el('p', { class: 'intro' }, 'The site’s owner can make it one in the Firebase console:'),
      el('ol', { class: 'steps' },
        el('li', {}, 'Open Firestore Database and start a collection called ', el('code', {}, 'teachers'), ' (or open it if it’s there).'),
        el('li', {}, 'Add a document with this ID: ', el('code', {}, backend.user.uid)),
        el('li', {}, 'Save it with no fields, then reload this page.')));
  } else showAdd();
}

init();
