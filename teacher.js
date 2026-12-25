'use strict';

const TYPES = [
  { id: 'single', label: 'One answer' },
  { id: 'multi', label: 'Two answers' },
  { id: 'truefalse', label: 'True / False' },
];
const TABS = [
  { label: 'Add question', open: () => showAdd() },
  { label: 'Import PDF', open: () => showImport() },
  { label: 'Questions', open: () => showQuestions() },
  { label: 'Students', open: () => showStudents() },
];
const LAST_SUBJECT = 'teacherSubject';
let unsaved = false; // imported questions waiting to be saved

window.addEventListener('beforeunload', (event) => { if (unsaved) event.preventDefault(); });

function frame(active, ...content) {
  unsaved = false;
  show(
    el('nav', { class: 'account' },
      el('span', { class: 'who' }, 'Teacher panel'),
      el('a', { class: 'link', href: './' }, 'Go to quiz')),
    el('div', { class: 'tabs main' }, ...TABS.map((tab, i) =>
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
  const select = el('select', {}, ...SUBJECTS.map(({ code, name }) => el('option', { value: code }, `${code} ${name}`)));
  select.value = localStorage.getItem(LAST_SUBJECT) ?? SUBJECTS[0].code;
  if (!select.value) select.value = SUBJECTS[0].code;
  select.addEventListener('change', () => {
    localStorage.setItem(LAST_SUBJECT, select.value);
    onchange?.();
  });
  return select;
}

/** Say what stops a question from being saved, or return '' if it's ready. */
function questionProblem({ type, question, options, answers, explanation }) {
  if (!question) return 'Write the question.';
  if (question.length > 2000) return 'Shorten the question to 2,000 characters.';
  if (explanation.length > 3000) return 'Shorten the explanation to 3,000 characters.';
  if (options.some((option) => !option)) return 'Fill in or remove the empty options.';
  if (options.length < (type === 'multi' ? 3 : 2)) return `Add at least ${type === 'multi' ? 'three' : 'two'} options.`;
  if (new Set(options.map((option) => option.toLowerCase())).size < options.length) return 'Two options are the same.';
  if (type === 'multi' && answers.length !== 2) return 'Tick the two correct answers.';
  if (type !== 'multi' && answers.length !== 1) return 'Mark the correct answer.';
  return '';
}

let editorCount = 0;

/** An editable question. read() returns its current values, tidied up. */
function questionEditor(start = {}, onchange = () => {}) {
  const group = `editor-${++editorCount}`;
  let type = start.type ?? 'single';
  let options = [...(start.options ?? ['', '', '', ''])];
  let answers = new Set(start.answers ?? []);
  let written = options; // kept so switching to True / False and back loses nothing

  const question = el('textarea', { rows: 3, oninput: onchange });
  question.value = start.question ?? '';
  const explanation = el('textarea', { rows: 3, oninput: onchange });
  explanation.value = start.explanation ?? '';

  const typeButtons = TYPES.map(({ id, label }) => el('button', { type: 'button', onclick: () => setType(id) }, label));
  const hint = el('p', { class: 'hint' });
  const rows = el('div');

  function setType(id) {
    if (id === type) return;
    if (type !== 'truefalse') written = options;
    if (id === 'truefalse') {
      options = ['True', 'False'];
      answers.clear();
    } else if (type === 'truefalse') {
      options = written.length > 2 ? written : ['', '', '', ''];
      answers.clear();
    } else if (id === 'single' && answers.size > 1) {
      answers.clear();
    }
    type = id;
    draw();
    onchange();
  }

  function draw() {
    const several = type === 'multi';
    const fixed = type === 'truefalse';
    typeButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(TYPES[i].id === type)));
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

  draw();
  return {
    node: el('div', {},
      el('fieldset', {}, el('legend', {}, 'Question type'), el('div', { class: 'tabs' }, ...typeButtons)),
      field('Question', question),
      el('fieldset', {}, el('legend', {}, 'Options'), hint, rows),
      field('Explanation', explanation, 'Optional. Students see it after they answer.')),
    read: () => ({
      type,
      question: question.value.trim(),
      options: options.map((option) => option.trim()),
      answers: [...answers].sort(),
      explanation: explanation.value.trim(),
    }),
  };
}

/** One question to add or change. */
function showAdd(existing = null, message = '') {
  const subject = subjectSelect();
  if (existing) subject.value = existing.subject;
  const editor = questionEditor(existing ?? {});
  const id = existing?.id ?? backend.newQuestionId();
  const problem = el('p', { class: 'bad problem', role: 'alert' });
  const save = el('button', {
    class: 'primary wide', type: 'button',
    onclick: async () => {
      const values = editor.read();
      problem.textContent = questionProblem(values);
      if (problem.textContent) return;
      try {
        await busy(save, 'Saving…', () => backend.saveQuestions([{ id, subject: subject.value, ...values }]));
      } catch (error) {
        problem.textContent = errorMessage(error);
        return;
      }
      if (!save.isConnected) return; // they moved to another tab meanwhile
      if (existing) {
        localStorage.setItem(LAST_SUBJECT, subject.value);
        showQuestions('Changes saved.');
      } else showAdd(null, `Question added to ${subject.value}.`);
    },
  }, existing ? 'Save changes' : 'Add question');

  frame(existing ? 2 : 0,
    el('h1', { tabindex: '-1' }, existing ? 'Edit question' : 'Add a question'),
    el('p', { class: 'good', role: 'status' }, message),
    el('div', { class: 'panel' },
      field('Subject', subject),
      editor.node,
      problem,
      save,
      ...(existing ? [el('button', { class: 'link', type: 'button', onclick: () => showQuestions() }, 'Cancel')] : [])));
}

function showImport(message = '') {
  const subject = subjectSelect();
  const file = el('input', { type: 'file', accept: 'application/pdf,.pdf' });
  const status = el('p', { role: 'status' });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    status.className = '';
    status.textContent = 'Reading the PDF…';
    file.disabled = true;
    try {
      const text = await readPdfText(file.files[0]);
      const drafts = parseQuestions(text);
      if (!file.isConnected) return; // they moved to another tab meanwhile
      if (drafts.length) {
        showDrafts(drafts, subject.value);
        return;
      }
      status.textContent = text.trim()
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
    field('Subject', subject),
    field('PDF file', file),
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
    ].join('\n')),
    el('p', { class: 'hint' }, 'An answer key at the end works too, such as “Answer key” followed by “1. B  2. A, C”.'));
}

/** Imported questions to check. Nothing is stored until the teacher saves. */
function showDrafts(found, subject) {
  const problem = el('p', { class: 'bad problem', role: 'alert' });
  const heading = el('h1', { tabindex: '-1' });
  const list = el('ol', { class: 'items' });
  const save = el('button', { class: 'primary wide', type: 'button', onclick: saveAll });
  let drafts = found.map((draft) => {
    const item = { id: backend.newQuestionId() };
    const title = el('h3');
    const status = el('p', { class: 'status' });
    const editor = questionEditor(draft, update);
    const body = el('div', { hidden: true }, editor.node);
    const edit = el('button', { class: 'link', type: 'button', 'aria-expanded': 'false', onclick: () => open(body.hidden) }, 'Edit');
    const answer = el('p', { class: 'muted' });

    function open(yes) {
      body.hidden = !yes;
      edit.textContent = yes ? 'Close' : 'Edit';
      edit.setAttribute('aria-expanded', String(yes));
    }
    function update() {
      const values = editor.read();
      item.problem = questionProblem(values);
      title.textContent = values.question || 'Empty question';
      answer.textContent = values.answers.length ? `Answer: ${values.answers.map((i) => values.options[i]).join('; ')}` : '';
      status.textContent = item.problem || 'Ready';
      status.classList.toggle('bad', Boolean(item.problem));
      status.classList.toggle('good', !item.problem);
    }
    item.read = editor.read;
    item.open = open;
    item.node = el('li', {}, title, answer, status,
      el('div', { class: 'row' }, edit,
        el('button', {
          class: 'link danger', type: 'button',
          onclick: () => {
            drafts = drafts.filter((other) => other !== item);
            item.node.remove();
            count();
          },
        }, 'Remove')),
      body);
    update();
    return item;
  });

  function count() {
    heading.textContent = `Check ${drafts.length} ${drafts.length === 1 ? 'question' : 'questions'}`;
    save.textContent = `Save ${drafts.length} to ${subject}`;
    save.disabled = !drafts.length;
    unsaved = drafts.length > 0;
  }

  async function saveAll() {
    problem.textContent = '';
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
          const part = drafts.slice(0, 100);
          await backend.saveQuestions(part.map((item) => ({ id: item.id, subject, ...item.read() })));
          part.forEach((item) => item.node.remove());
          drafts = drafts.slice(100);
        }
      });
    } catch (error) {
      if (!save.isConnected) return;
      count();
      problem.textContent = errorMessage(error);
      return;
    }
    if (!save.isConnected) return;
    showImport(`${total} ${total === 1 ? 'question' : 'questions'} added to ${subject}.`);
  }

  list.append(...drafts.map((item) => item.node));
  const unfinished = drafts.filter((item) => item.problem).length;
  frame(1,
    heading,
    el('p', { class: 'intro' }, unfinished
      ? `${unfinished} ${unfinished === 1 ? 'needs' : 'need'} fixing, marked in red. Check the others against your PDF too.`
      : 'Check these against your PDF before you save.'),
    list,
    el('div', { class: 'sticky' }, problem, save));
  count();
}

async function showQuestions(message = '') {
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
      ? 'Quizzes use sample questions to fill the gap until this subject has 10 of yours.'
      : 'Quizzes in this subject use only your questions.';
    body.replaceChildren(
      el('h2', {}, `${questions.length} added to ${subject.value}`),
      el('p', { class: 'hint' }, samplesNote),
      el('ul', { class: 'items' }, ...questions.map((item) => {
        const problem = el('p', { class: 'bad', role: 'alert' });
        const remove = el('button', {
          class: 'link danger', type: 'button',
          onclick: async () => {
            if (!confirm(`Delete this question?\n\n${item.question}`)) return;
            try {
              await busy(remove, 'Deleting…', () => backend.deleteQuestion(item.id));
              if (remove.isConnected) showQuestions('Question deleted.');
            } catch (error) {
              problem.textContent = errorMessage(error);
            }
          },
        }, 'Delete');
        return el('li', {},
          el('h3', {}, item.question),
          el('p', { class: 'muted' }, `${TYPES.find(({ id }) => id === item.type).label} · Answer: ${item.answers.map((i) => item.options[i]).join('; ')}`),
          el('div', { class: 'row' },
            el('button', { class: 'link', type: 'button', onclick: () => showAdd(item) }, 'Edit'), remove),
          problem);
      })));
  } catch (error) {
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
  }
}

const STATUSES = [
  { id: 'pending', label: 'Waiting', empty: 'Nobody is waiting for approval.' },
  { id: 'approved', label: 'Approved', empty: 'No approved students yet.' },
  { id: 'blocked', label: 'Blocked', empty: 'No blocked students.' },
];

/** Approve students who have paid, and block those who haven't. */
async function showStudents() {
  const body = el('div', {}, el('p', { class: 'muted' }, 'Loading…'));
  frame(3,
    el('h1', { tabindex: '-1' }, 'Students'),
    el('p', { class: 'intro' }, 'Only approved students can take quizzes or see the leaderboard.'),
    body);

  let students;
  try {
    students = await backend.students();
  } catch (error) {
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
    return;
  }

  let status = 'pending';
  const search = el('input', { type: 'text', inputmode: 'search', autocomplete: 'off', oninput: () => draw() });
  const tabs = STATUSES.map(({ id }) => el('button', { type: 'button', onclick: () => { status = id; draw(); } }));
  const note = el('p', { role: 'status' });
  const list = el('ul', { class: 'items' });

  function draw() {
    tabs.forEach((tab, i) => {
      const { id, label } = STATUSES[i];
      tab.textContent = `${label} ${students.filter((student) => student.status === id).length}`;
      tab.setAttribute('aria-pressed', String(id === status));
    });
    const words = search.value.trim().toLowerCase();
    const shown = students.filter((student) => student.status === status
      && `${student.name} ${student.email}`.toLowerCase().includes(words));
    list.replaceChildren(...(shown.length ? shown.map(row)
      : [el('li', {}, words ? 'No matches in this list.' : STATUSES.find(({ id }) => id === status).empty)]));
  }

  function row(student) {
    const problem = el('p', { class: 'bad', role: 'alert' });
    const change = (to, label, done) => {
      const button = el('button', {
        class: to === 'blocked' ? 'link danger' : 'link', type: 'button', 'aria-label': `${label} ${student.name}`,
        onclick: async () => {
          problem.textContent = '';
          try {
            await busy(button, 'Saving…', () => backend.setStatus(student.uid, to));
          } catch (error) {
            problem.textContent = errorMessage(error);
            return;
          }
          student.status = to;
          note.textContent = `${student.name} ${done}.`;
          draw();
        },
      }, label);
      return button;
    };
    return el('li', {},
      el('h3', {}, student.name),
      el('p', { class: 'muted' }, student.email || 'Email appears after their next log in'),
      el('p', { class: 'muted' }, `Signed up ${student.createdAt.toDate().toLocaleDateString(undefined, { dateStyle: 'medium' })}`),
      el('div', { class: 'row' },
        ...(student.status !== 'approved' ? [change('approved', 'Approve', 'can now take quizzes')] : []),
        ...(student.status !== 'blocked' ? [change('blocked', 'Block', 'is blocked')] : [])),
      problem);
  }

  body.replaceChildren(el('div', { class: 'tabs' }, ...tabs), field('Find by name or email', search), note, list);
  draw();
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
