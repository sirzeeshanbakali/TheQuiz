'use strict';

const QUESTIONS_PER_QUIZ = 10;
const SECONDS_PER_QUESTION = 60;
const LOW_TIME_SECONDS = 10;
const FULL_QUIZ = { title: 'Full quiz', chapters: null, count: QUESTIONS_PER_QUIZ };

const app = document.getElementById('app');
let samples = {}; // subject code → sample questions from questions.json
let quiz = null; // { subject, plan, questions, index, results: [{ question, choice, right }], seconds }
let timerId = null;

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function stopTimer() {
  clearInterval(timerId);
  timerId = null;
}

/** The first screen: sign-up for new visitors, subjects for everyone else. */
function showStart() {
  stopTimer();
  quiz = null;
  if (!backend.enabled) showHome();
  else if (!backend.user) showAuth(localStorage.getItem('hasAccount') ? 'login' : 'signup');
  else if (!backend.user.name) showNameForm();
  else if (backend.access === 'elsewhere') leaveDevice();
  else if (!backend.approved) showWaiting();
  else showHome();
}

function nameInput() {
  return el('input', { type: 'text', autocomplete: 'nickname', required: true, minlength: 2, maxlength: 40 });
}

/** Submit a form through an async action, showing any problem above the button. */
function authForm(fields, buttonLabel, busyLabel, action) {
  const problem = el('p', { class: 'bad', role: 'alert' });
  const submit = el('button', { class: 'primary wide', type: 'submit' }, buttonLabel);
  return el('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      problem.textContent = '';
      try {
        await busy(submit, busyLabel, action);
      } catch (error) {
        // The account can exist even if saving the name failed.
        if (backend.user && !backend.user.name) showNameForm();
        const target = document.querySelector('form [role="alert"]') ?? problem;
        target.textContent = error.friendly ?? errorMessage(error);
      }
    },
  }, ...fields, problem, submit);
}

function cleanName(input) {
  const name = input.value.trim().replace(/\s+/g, ' ');
  if (name.length < 2) throw Object.assign(new Error('Name too short'), { friendly: 'Enter a name with at least 2 characters.' });
  return name;
}

function enter() {
  localStorage.setItem('hasAccount', '1');
  showStart();
}

/** The account was used on another device since, so this one logs out. */
async function leaveDevice() {
  await backend.logOut();
  showAuth('login', 'You were logged out because your account was used on another device. Only one device can be used at a time.');
}

function showAuth(mode, notice = '') {
  const signup = mode === 'signup';
  const name = nameInput();
  const email = el('input', { type: 'email', autocomplete: 'email', required: true });
  const password = el('input', { type: 'password', autocomplete: signup ? 'new-password' : 'current-password', required: true, minlength: signup ? 6 : null });
  const note = el('p', { role: 'status' });

  const fields = [field('Email', email), field('Password', password, signup ? 'At least 6 characters.' : null)];
  if (signup) fields.unshift(field('Name', name, 'Other students see this on the leaderboard.'));

  const form = signup
    ? authForm(fields, 'Sign up', 'Signing up…', async () => {
      await backend.signUp(cleanName(name), email.value.trim(), password.value);
      enter();
    })
    : authForm(fields, 'Log in', 'Logging in…', async () => {
      await backend.logIn(email.value.trim(), password.value);
      enter();
    });

  const forgot = el('button', {
    class: 'link', type: 'button',
    onclick: async () => {
      if (!email.reportValidity()) return;
      try {
        await busy(forgot, 'Sending…', () => backend.resetPassword(email.value.trim()));
        note.textContent = 'If that email has an account, a reset link is on its way. Check your spam folder too.';
      } catch (error) {
        note.textContent = errorMessage(error);
      }
    },
  }, 'Forgot your password?');

  show(
    el('h1', { tabindex: '-1' }, signup ? 'Create your account' : 'Log in'),
    el('p', { class: 'intro' }, signup
      ? 'Sign up to take timed quizzes in FA1, MA1, FA2 and MA2 and join the leaderboard.'
      : notice || 'Welcome back.'),
    form,
    el('div', { class: 'below' },
      el('button', { class: 'link', type: 'button', onclick: () => showAuth(signup ? 'login' : 'signup') },
        signup ? 'I already have an account' : 'I’m new here'),
      ...(signup ? [] : [forgot])),
    note
  );
}

function showNameForm() {
  const name = nameInput();
  show(
    el('h1', { tabindex: '-1' }, 'One last step'),
    el('p', { class: 'intro' }, 'Your account is ready. Add your name to finish.'),
    authForm([field('Name', name, 'Other students see this on the leaderboard.')], 'Save name', 'Saving…', async () => {
      await backend.saveName(cleanName(name));
      enter();
    }));
}

const WAITING = {
  pending: {
    title: 'Waiting for approval',
    text: 'Your account is ready. Your teacher will approve it once your payment is confirmed.',
    still: 'Not approved yet. Check again later.',
  },
  blocked: {
    title: 'Your access is paused',
    text: 'Contact your teacher to get it back.',
    still: 'Your access is still paused.',
  },
  ended: {
    title: 'Your access has ended',
    text: 'To carry on, renew with your teacher.',
    still: 'Not renewed yet. Check again later.',
  },
};

/** Shown when an account can't take quizzes: not approved, blocked or past its end date. */
function showWaiting() {
  const { user, access } = backend;
  const { title, text, still } = WAITING[access];
  const note = el('p', { role: 'status' });
  const check = el('button', {
    class: 'primary wide', type: 'button',
    onclick: async () => {
      note.textContent = '';
      try {
        await busy(check, 'Checking…', () => backend.refreshUser());
      } catch (error) {
        note.textContent = errorMessage(error);
        return;
      }
      if (backend.access !== access) showStart();
      else note.textContent = still;
    },
  }, 'Check again');
  show(
    el('nav', { class: 'account' }, el('span', { class: 'who' }, user.name), logOutButton()),
    el('h1', { tabindex: '-1' }, title),
    el('p', { class: 'intro' }, text),
    el('p', {}, 'Tell your teacher you signed up with ', el('b', {}, user.email), '.'),
    el('div', { class: 'actions' }, check),
    note);
}

/** After a refusal, find out whether this account has lost access. */
async function lostAccess(error) {
  if (error.code !== 'permission-denied') return false;
  try {
    await backend.refreshUser();
  } catch {
    return false;
  }
  if (backend.approved) return false;
  showStart();
  return true;
}

function logOutButton() {
  return el('button', { class: 'link', type: 'button', onclick: async () => { await backend.logOut(); showStart(); } }, 'Log out');
}

function showHome(problem = '') {
  const { user } = backend;
  const nav = user ? [el('nav', { class: 'account' },
    el('span', { class: 'who' }, user.name),
    ...(user.teacher ? [el('a', { class: 'link', href: 'teacher.html' }, 'Teacher panel')] : []),
    logOutButton())] : [];
  show(
    ...nav,
    el('h1', { tabindex: '-1' }, 'Pick a subject'),
    el('p', { class: 'intro' },
      `${QUESTIONS_PER_QUIZ} questions, ${SECONDS_PER_QUESTION} seconds each. You’ll see an explanation after every answer.`),
    ...(user?.expiresAt && !user.teacher ? [el('p', { class: 'intro' }, `Your access lasts until ${formatDate(user.expiresAt)}.`)] : []),
    el('p', { class: 'bad', role: 'alert' }, problem),
    el('ul', { class: 'subjects' }, ...openSubjects().map((subject) =>
      el('li', {},
        el('button', { class: 'subject', type: 'button', onclick: () => showSubject(subject) },
          el('b', {}, subject.code),
          el('span', {}, subject.name),
          el('span', { 'aria-hidden': 'true' }, '→'))))),
    ...(user ? [el('button', { class: 'secondary wide', type: 'button', onclick: () => showLeaderboard(openSubjects()[0]) }, 'Leaderboard')] : [])
  );
}

/**
 * A full quiz uses teacher questions first; samples only fill the gap up to ten.
 * Chapter quizzes and mocks take turns between the chapters, and never use samples.
 */
async function pickQuestions(code, plan) {
  if (plan.chapters) {
    const added = await backend.questions(code);
    const piles = shuffle(plan.chapters).map((id) => shuffle(added.filter(({ chapter }) => chapter === id)));
    const picked = [];
    while (picked.length < plan.count && piles.some((pile) => pile.length)) {
      for (const pile of piles) if (pile.length && picked.length < plan.count) picked.push(pile.pop());
    }
    return shuffle(picked);
  }
  const added = backend.enabled ? shuffle(await backend.questions(code)) : [];
  const picked = added.slice(0, QUESTIONS_PER_QUIZ);
  const gap = QUESTIONS_PER_QUIZ - picked.length;
  return shuffle([...picked, ...shuffle(samples[code] ?? []).slice(0, gap)]);
}

async function startQuiz(subject, plan) {
  const questions = await loadOrGoHome(() => pickQuestions(subject.code, plan));
  if (!questions) return;
  if (!questions.length) {
    showHome(`${subject.code} has no questions yet.`);
    return;
  }
  quiz = { subject, plan, questions, index: 0, results: [], seconds: 0 };
  showQuestion();
}

function openSubjects() {
  return backend.subjects.filter(({ hidden }) => !hidden);
}

/** Load a subject's questions, handling errors. Returns null if the screen has moved on. */
async function loadOrGoHome(load) {
  show(el('p', { tabindex: '-1' }, 'Loading questions…'));
  try {
    // Questions may already be downloaded, so check access each time.
    if (backend.enabled) await backend.refreshUser();
    if (backend.enabled && !backend.approved) {
      showStart();
      return null;
    }
    return await load();
  } catch (error) {
    if (!await lostAccess(error)) showHome(errorMessage(error));
    return null;
  }
}

/** Choose the full quiz, one chapter or a mock. Subjects without chapters go straight to the quiz. */
async function showSubject(subject) {
  if (!subject.chapters.length) {
    startQuiz(subject, FULL_QUIZ);
    return;
  }
  const added = await loadOrGoHome(() => backend.questions(subject.code));
  if (!added) return;
  const chapters = subject.chapters.map((chapter) => ({
    ...chapter, count: added.filter((question) => question.chapter === chapter.id).length,
  }));
  show(
    el('div', { class: 'bar' },
      el('h1', { tabindex: '-1' }, subject.code),
      el('button', { class: 'link', type: 'button', onclick: showStart }, 'Subjects')),
    el('p', { class: 'intro' }, subject.name),
    el('div', { class: 'stack' },
      el('button', { class: 'primary wide', type: 'button', onclick: () => startQuiz(subject, FULL_QUIZ) }, 'Full subject quiz'),
      el('p', { class: 'hint' }, `${QUESTIONS_PER_QUIZ} questions from the whole subject. This one counts for the leaderboard.`),
      el('button', {
        class: 'secondary wide', type: 'button', disabled: !chapters.some(({ count }) => count),
        onclick: () => showMock(subject, chapters),
      }, 'Make your own mock'),
      el('p', { class: 'hint' }, 'Mix the chapters you choose.')),
    el('h2', {}, 'Practise one chapter'),
    el('ul', { class: 'subjects chapters' }, ...chapters.map(({ id, name, count }) =>
      el('li', {},
        el('button', {
          class: 'subject', type: 'button', disabled: !count,
          onclick: () => startQuiz(subject, { title: name, chapters: [id], count: QUESTIONS_PER_QUIZ }),
        },
        el('span', {}, name),
        el('span', { class: 'muted' }, count ? questionCount(count) : 'No questions yet')))))
  );
}

function questionCount(count) {
  return `${count} ${count === 1 ? 'question' : 'questions'}`;
}

function showMock(subject, chapters) {
  const available = chapters.filter(({ count }) => count);
  const total = el('p', { class: 'muted', role: 'status' });
  const boxes = available.map(({ name, count }) => {
    const box = el('input', { type: 'checkbox', onchange: update });
    return { box, node: el('label', { class: 'check' }, box, el('span', {}, name), el('span', { class: 'muted' }, String(count))) };
  });
  const size = el('select', { onchange: update }, ...[10, 20, 30, 50].map((n) => el('option', { value: n }, `${n} questions`)));
  const all = el('button', {
    class: 'link', type: 'button',
    onclick: () => {
      const every = boxes.every(({ box }) => box.checked);
      boxes.forEach(({ box }) => { box.checked = !every; });
      update();
    },
  });
  const start = el('button', {
    class: 'primary wide', type: 'button',
    onclick: () => startQuiz(subject, { title: 'Your mock', chapters: chosen().map(({ id }) => id), count: Number(size.value) }),
  }, 'Start mock');

  function chosen() {
    return available.filter((_, i) => boxes[i].box.checked);
  }
  function update() {
    const found = chosen().reduce((sum, { count }) => sum + count, 0);
    const length = Math.min(found, Number(size.value));
    start.disabled = !found;
    all.textContent = boxes.every(({ box }) => box.checked) ? 'Clear all' : 'Choose all';
    total.textContent = found
      ? `${questionCount(length)}, up to ${length} ${length === 1 ? 'minute' : 'minutes'}.${found < Number(size.value) ? ' That’s all these chapters have.' : ''}`
      : 'Choose at least one chapter.';
  }

  update();
  show(
    el('div', { class: 'bar' },
      el('span', {}, el('b', {}, subject.code)),
      el('button', { class: 'link', type: 'button', onclick: () => showSubject(subject) }, 'Back')),
    el('h1', { tabindex: '-1' }, 'Make your own mock'),
    el('p', { class: 'intro' }, 'Questions are shared evenly between the chapters you choose.'),
    el('fieldset', {}, el('legend', {}, 'Chapters'), all, ...boxes.map(({ node }) => node)),
    field('Length', size),
    total,
    start);
}

function sameAnswers(a, b) {
  return a.length === b.length && a.every((value) => b.includes(value));
}

function showQuestion() {
  stopTimer();
  const { subject, questions, index } = quiz;
  const question = questions[index];

  const fill = el('div', { class: 'fill' });
  const seconds = el('span', { class: 'seconds', role: 'timer', 'aria-label': 'Time left' });
  const clock = el('div', { class: 'clock' }, el('div', { class: 'track', 'aria-hidden': 'true' }, fill), seconds);
  const feedback = el('div', { class: 'feedback', role: 'status' });
  const needed = question.answers.length;
  const several = needed > 1;
  const selected = new Set();
  const buttons = question.options.map((option, i) =>
    el('button', { class: 'option', type: 'button', 'aria-pressed': several && 'false', onclick: () => (several ? toggle(i) : answer([i])) },
      el('span', { class: 'letter' }, 'ABCDEF'[i]),
      el('span', {}, option)));
  const check = el('button', { class: 'primary wide', type: 'button', disabled: true, onclick: () => answer([...selected]) }, 'Check answer');

  show(
    el('div', { class: 'bar' },
      el('span', {}, el('b', {}, subject.code), ` · Question ${index + 1} of ${questions.length}`),
      el('button', { class: 'link', type: 'button', onclick: quit }, 'Quit')),
    clock,
    el('h2', { tabindex: '-1' }, question.question),
    ...(several ? [el('p', { class: 'choose' }, 'Choose two answers.')] : []),
    el('div', { class: 'options' }, ...buttons),
    ...(several ? [check] : []),
    feedback
  );

  // Measure against a deadline so a throttled background tab can't gain time.
  const deadline = Date.now() + SECONDS_PER_QUESTION * 1000;
  let answered = false;

  function tick() {
    const left = Math.max(0, deadline - Date.now()) / 1000;
    seconds.textContent = `${Math.ceil(left)}s`;
    fill.style.transform = `scaleX(${left / SECONDS_PER_QUESTION})`;
    clock.classList.toggle('low', left <= LOW_TIME_SECONDS);
    if (left === 0) answer(null);
  }

  function toggle(i) {
    if (selected.has(i)) selected.delete(i);
    else if (selected.size < needed) selected.add(i);
    buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(selected.has(j))));
    check.disabled = selected.size !== needed;
  }

  /** choice is a list of option positions, or null when time ran out. */
  function answer(choice) {
    if (answered) return;
    // A tap can arrive before the tick that would have ended the question.
    if (Date.now() >= deadline) choice = null;
    answered = true;
    stopTimer();
    check.remove();

    const right = choice !== null && sameAnswers(choice, question.answers);
    quiz.results.push({ question, choice, right });
    quiz.seconds += Math.min(SECONDS_PER_QUESTION, SECONDS_PER_QUESTION - (deadline - Date.now()) / 1000);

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

    const last = index + 1 === questions.length;
    const next = el('button', { class: 'primary next', type: 'button', onclick: advance },
      last ? 'See your score' : 'Next question');
    app.append(next);
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest' });
  }

  tick();
  timerId = setInterval(tick, 200);
}

function mark(button, className, label) {
  button.classList.add(className);
  button.append(el('span', { class: 'tag' }, label));
}

function advance() {
  quiz.index += 1;
  if (quiz.index < quiz.questions.length) showQuestion();
  else showResults();
}

function quit() {
  if (confirm('Quit this quiz? Your answers will be lost.')) showStart();
}

function optionList(question, choice) {
  return choice.map((i) => question.options[i]).join('; ');
}

function showResults() {
  stopTimer();
  const { subject, plan, questions, results } = quiz;
  const ranked = backend.enabled && !plan.chapters && questions.length === QUESTIONS_PER_QUIZ;
  const seconds = Math.min(600, Math.round(quiz.seconds));
  const missed = results.filter(({ right }) => !right);
  const score = results.length - missed.length;
  const saved = el('div', { role: 'status' });

  show(
    el('h1', { tabindex: '-1' }, `${subject.code} results`),
    ...(plan.chapters ? [el('p', { class: 'muted' }, plan.title)] : []),
    el('div', { class: 'total' },
      el('span', {}, 'Final score'),
      el('strong', {}, `${score} / ${questions.length}`)),
    el('p', { class: 'muted' }, missed.length
      ? `You got ${Math.round((score / questions.length) * 100)}%. Go over the ones you missed below.`
      : 'Full marks. There’s nothing to review.'),
    saved,
    el('div', { class: 'actions' },
      el('button', { class: 'primary', type: 'button', onclick: () => startQuiz(subject, plan) }, 'Try again'),
      ...(backend.enabled ? [el('button', { class: 'secondary', type: 'button', onclick: () => showLeaderboard(subject) }, 'Leaderboard')] : []),
      el('button', { class: 'secondary', type: 'button', onclick: showStart }, 'Choose a subject')),
    ...(missed.length ? [
      el('h2', {}, `Wrong answers (${missed.length})`),
      el('ol', { class: 'review' }, ...missed.map(({ question, choice }) =>
        el('li', {},
          el('h3', {}, question.question),
          el('dl', {},
            el('dt', {}, 'You'),
            el('dd', { class: 'bad' }, choice === null ? 'Ran out of time' : optionList(question, choice)),
            el('dt', {}, 'Correct'),
            el('dd', { class: 'good' }, optionList(question, question.answers))),
          el('p', {}, question.explanation)))),
    ] : [])
  );
  if (ranked) saveScore();
  else if (backend.enabled) {
    saved.append(el('p', { class: 'muted' }, plan.chapters
      ? 'This was practice, so it doesn’t go on the leaderboard.'
      : `The leaderboard opens when this subject has ${QUESTIONS_PER_QUIZ} questions.`));
  }

  async function saveScore() {
    saved.replaceChildren(el('p', { class: 'muted' }, 'Saving your score…'));
    try {
      const best = await backend.saveScore(subject.code, score, seconds);
      saved.replaceChildren(el('p', { class: 'muted' }, best
        ? 'Saved to the leaderboard as your best result.'
        : 'Your earlier best stays on the leaderboard.'));
    } catch (error) {
      saved.replaceChildren(
        el('p', { class: 'bad' }, `Your score wasn’t saved. ${errorMessage(error)}`),
        el('button', { class: 'link', type: 'button', onclick: saveScore }, 'Save score again'));
    }
  }
}

function formatTime(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

async function showLeaderboard(subject) {
  const body = el('div', { role: 'status' }, el('p', { class: 'muted' }, 'Loading…'));
  show(
    el('div', { class: 'bar' },
      el('h1', { tabindex: '-1' }, 'Leaderboard'),
      el('button', { class: 'link', type: 'button', onclick: showStart }, 'Subjects')),
    el('p', { class: 'intro' }, 'Everyone’s best full quiz. Ties go to the fastest time.'),
    el('div', { class: 'tabs wrap' }, ...openSubjects().map((item) =>
      el('button', { type: 'button', 'aria-pressed': String(item === subject), onclick: () => showLeaderboard(item) }, item.code))),
    body
  );
  try {
    const { top, mine } = await backend.leaderboard(subject.code);
    if (!top.length) {
      body.replaceChildren(el('p', {}, `No ${subject.code} results yet. Take the quiz to be first.`));
      return;
    }
    const listed = top.some((entry) => entry.uid === backend.user.uid);
    body.replaceChildren(
      el('table', { class: 'board' },
        el('thead', {}, el('tr', {}, ...['#', 'Name', 'Score', 'Time'].map((text) => el('th', { scope: 'col' }, text)))),
        el('tbody', {}, ...top.map((entry, i) => {
          const me = entry.uid === backend.user.uid;
          return el('tr', { class: me && 'me' },
            el('td', {}, String(i + 1)),
            el('td', {}, me ? `${entry.name} (you)` : entry.name),
            el('td', {}, `${entry.score}/10`),
            el('td', {}, formatTime(entry.seconds)));
        }))),
      ...(mine && !listed ? [el('p', { class: 'muted' }, `Your best is ${mine.score}/10 in ${formatTime(mine.seconds)}. The top 20 are shown.`)] : []));
  } catch (error) {
    if (await lostAccess(error)) return;
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
  }
}

async function init() {
  try {
    const response = await fetch('questions.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    for (const { code, questions } of (await response.json()).subjects) {
      samples[code] = questions.map((question) => ({ ...question, answers: [question.answer].flat() }));
    }
    await backend.start();
    showStart();
  } catch (error) {
    console.error('Could not start:', error);
    show(
      el('h1', { tabindex: '-1' }, 'TheQuiz didn’t load'),
      el('p', { class: 'intro' }, location.protocol === 'file:'
        ? 'Browsers block this page from reading questions.json when it’s opened as a file. Run it from a local web server instead (see the README).'
        : error.code === 'permission-denied' ? errorMessage(error) : 'Check your connection, then try again.'),
      el('button', { class: 'primary', type: 'button', onclick: () => location.reload() }, 'Try again'));
  }
}

init();
