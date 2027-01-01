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
  else if (backend.access === 'elsewhere') leaveDevice();
  else if (!backend.user.name || (!backend.user.phone && !backend.user.teacher)) showDetailsForm();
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
        if (backend.user && !backend.user.name && !document.querySelector('.details')) showDetailsForm();
        const target = document.querySelector('form [role="alert"]') ?? problem;
        target.textContent = error.friendly ?? errorMessage(error);
      }
    },
  }, ...fields, problem, submit);
}

function readPhone(phone) {
  const details = phone.read();
  if (!details) throw Object.assign(new Error('Bad phone number'), { friendly: 'Check your WhatsApp number and country. They don’t match.' });
  return details;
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
  const phone = phoneFields();
  if (signup) {
    fields.unshift(field('Name', name, 'Other students see this on the leaderboard.'));
    fields.splice(2, 0, ...phone.nodes);
  }

  const form = signup
    ? authForm(fields, 'Sign up', 'Signing up…', async () => {
      await backend.signUp({ name: cleanName(name), ...readPhone(phone) }, email.value.trim(), password.value);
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
    el('p', { class: 'account' }, el('b', {}, 'TheQuiz')),
    el('h1', { tabindex: '-1' }, signup ? 'Create your account' : 'Log in'),
    el('p', { class: 'intro' }, signup
      ? 'Sign up to take timed quizzes and join the leaderboard.'
      : notice || 'Welcome back.'),
    form,
    el('div', { class: 'below' },
      el('button', { class: 'link', type: 'button', onclick: () => showAuth(signup ? 'login' : 'signup') },
        signup ? 'I already have an account' : 'I’m new here'),
      ...(signup ? [] : [forgot])),
    note
  );
}

/** Ask for whatever the account is still missing, or change the number. */
function showDetailsForm(changing = false) {
  const { user } = backend;
  const name = nameInput();
  const phone = phoneFields(user);
  const title = changing ? 'Change WhatsApp number' : user.name ? 'Add your WhatsApp number' : 'One last step';
  const form = authForm([
    ...(user.name ? [] : [field('Name', name, 'Other students see this on the leaderboard.')]),
    ...phone.nodes,
  ], 'Save', 'Saving…', async () => {
    await backend.saveDetails({ name: user.name ?? cleanName(name), ...readPhone(phone) });
    enter();
  });
  form.classList.add('details');
  show(
    el('h1', { tabindex: '-1' }, title),
    el('p', { class: 'intro' }, user.name
      ? 'Your teacher uses it to contact you about your access.'
      : 'Your account is ready. Add your details to finish.'),
    form,
    ...(changing ? [el('button', { class: 'link', type: 'button', onclick: showStart }, 'Cancel')] : []));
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
    note,
    changeNumberButton());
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

function changeNumberButton() {
  return el('button', { class: 'link', type: 'button', onclick: () => showDetailsForm(true) }, 'Change WhatsApp number');
}

function logOutButton() {
  return el('button', { class: 'link', type: 'button', onclick: async () => { await backend.logOut(); showStart(); } }, 'Log out');
}

function showHome(problem = '') {
  const { user, course } = backend;
  const subjects = openSubjects();
  const nav = user ? [el('nav', { class: 'account' },
    el('span', { class: 'who' }, user.name),
    ...(user.teacher ? [el('a', { class: 'link', href: 'teacher.html' }, 'Teacher panel')] : []),
    logOutButton())] : [];
  show(
    ...nav,
    el('h1', { tabindex: '-1' }, 'Pick a subject'),
    el('p', { class: 'intro' },
      `${QUESTIONS_PER_QUIZ} questions, ${SECONDS_PER_QUESTION} seconds each. You’ll see an explanation after every answer.`),
    ...(course?.name ? [el('p', { class: 'intro' }, `Your course: ${course.name}.`)] : []),
    ...(user?.expiresAt && !user.teacher ? [el('p', { class: 'intro' }, `Your access lasts until ${formatDate(user.expiresAt)}.`)] : []),
    el('p', { class: 'bad', role: 'alert' }, problem),
    ...(subjects.length ? [] : [el('p', {}, course ? 'Your course has no subjects yet. Ask your teacher.' : 'There are no subjects yet.')]),
    el('ul', { class: 'subjects' }, ...subjects.map((subject) =>
      el('li', {},
        el('button', { class: 'subject', type: 'button', onclick: () => showSubject(subject) },
          el('b', {}, subject.label),
          el('span', {}, subject.name),
          el('span', { 'aria-hidden': 'true' }, '→'))))),
    ...(user && subjects.length ? [el('button', { class: 'secondary wide', type: 'button', onclick: () => showLeaderboard(subjects[0]) }, 'Leaderboard')] : []),
    ...(user && !user.teacher ? [changeNumberButton()] : [])
  );
}

/**
 * A full quiz uses teacher questions first; samples only fill the gap up to ten.
 * A subject with a changed code is no longer the one the samples were written for.
 * Chapter quizzes and mocks take turns between the chapters, and never use samples.
 */
async function pickQuestions(subject, plan) {
  const { code, label } = subject;
  if (plan.like) return (await similarQuestions(subject, plan)).slice(0, plan.count);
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
  return shuffle([...picked, ...shuffle(label === code ? samples[code] ?? [] : []).slice(0, gap)]);
}

/** The chapter a question is in, or undefined if it isn't in one. */
function chapterOf({ code }, { chapter }) {
  return backend.subjects.find((subject) => subject.code === code)?.chapters.find(({ id }) => id === chapter);
}

/**
 * Other questions from the same chapter, closest first. Ones from the quiz just
 * taken go last. A question with no chapter is compared with its whole subject.
 */
async function similarQuestions(subject, { like, seen }) {
  const { code, label } = subject;
  const added = backend.enabled ? await backend.questions(code) : [];
  const chapter = chapterOf(subject, like);
  const pool = chapter
    ? added.filter((question) => question.chapter === chapter.id)
    : [...added, ...(label === code ? samples[code] ?? [] : [])];
  const sorted = bySimilarity(like, pool.filter(({ question }) => question !== like.question));
  const before = ({ question }) => seen.includes(question);
  return [...sorted.filter((item) => !before(item)), ...sorted.filter(before)];
}

async function startQuiz(subject, plan) {
  const questions = await loadOrGoHome(subject, async () => {
    const picked = await pickQuestions(subject, plan);
    // Ready before the timer starts. One that fails is tried again when its question is shown.
    await Promise.all(picked.map(({ picture }) => picture && backend.picture(picture).catch(() => null)));
    return picked;
  });
  if (!questions) return;
  if (!questions.length) {
    showHome(`${subject.label} has no questions yet.`);
    return;
  }
  quiz = { subject, plan, questions, index: 0, results: [], seconds: 0 };
  showQuestion();
}

function openSubjects() {
  const { course } = backend;
  return backend.subjects.filter(({ code, hidden }) => !hidden && (!course || course.subjects.includes(code)));
}

/** Whether this person can still use a subject. If not, go to the home page and say why. */
function stillOpen({ code, label }) {
  if (openSubjects().some((subject) => subject.code === code)) return true;
  showHome(`You don’t have ${label} any more. Ask your teacher if that’s wrong.`);
  return false;
}

/** Load a subject's questions, handling errors. Returns null if the screen has moved on. */
async function loadOrGoHome(subject, load) {
  show(el('p', { class: 'intro', tabindex: '-1' }, 'Loading questions…'));
  try {
    // Questions may already be downloaded, so check access each time.
    if (backend.enabled) await backend.refreshUser();
    if (backend.enabled && !backend.approved) {
      showStart();
      return null;
    }
    if (!stillOpen(subject)) return null;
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
  const added = await loadOrGoHome(subject, () => backend.questions(subject.code));
  if (!added) return;
  // Loading also fetched the newest chapter names and order.
  subject = backend.subjects.find(({ code }) => code === subject.code);
  const chapters = subject.chapters.map((chapter) => ({
    ...chapter, count: added.filter((question) => question.chapter === chapter.id).length,
  }));
  show(
    el('div', { class: 'bar' },
      el('h1', { tabindex: '-1' }, subject.label),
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
      el('span', {}, el('b', {}, subject.label)),
      el('button', { class: 'link', type: 'button', onclick: () => showSubject(subject) }, 'Back')),
    el('h1', { tabindex: '-1' }, 'Make your own mock'),
    el('p', { class: 'intro' }, 'Questions are shared evenly between the chapters you choose.'),
    el('fieldset', {}, el('legend', {}, 'Chapters'), all, ...boxes.map(({ node }) => node)),
    field('Length', size),
    total,
    start);
}

function showQuestion() {
  stopTimer();
  const { subject, questions, index } = quiz;
  const question = questions[index];

  const fill = el('div', { class: 'fill' });
  const seconds = el('span', { class: 'seconds', role: 'timer', 'aria-label': 'Time left' });
  const clock = el('div', { class: 'clock' }, el('div', { class: 'track', 'aria-hidden': 'true' }, fill), seconds);
  const view = questionView(question, answer);

  show(
    el('div', { class: 'bar' },
      el('span', {}, el('b', {}, subject.label), ` · Question ${index + 1} of ${questions.length}`),
      el('button', { class: 'link', type: 'button', onclick: quit }, 'Quit')),
    clock,
    ...view.nodes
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

  /** choice is a list of option positions or typed text, or null when time ran out. */
  function answer(choice) {
    if (answered) return;
    // A tap can arrive before the tick that would have ended the question.
    if (Date.now() >= deadline) choice = null;
    answered = true;
    stopTimer();

    const right = view.reveal(choice);
    quiz.results.push({ question, choice, right });
    quiz.seconds += Math.min(SECONDS_PER_QUESTION, SECONDS_PER_QUESTION - (deadline - Date.now()) / 1000);

    const last = index + 1 === questions.length;
    const next = el('button', { class: 'primary next', type: 'button', onclick: advance },
      last ? 'See your score' : 'Next question');
    app.querySelector('.sheet').append(next);
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest' });
  }

  tick();
  timerId = setInterval(tick, 200);
}

function advance() {
  quiz.index += 1;
  if (quiz.index < quiz.questions.length) showQuestion();
  else showResults();
}

function quit() {
  if (confirm('Quit this quiz? Your answers will be lost.')) showStart();
}

/** An icon button that offers up to ten questions like this one. */
function moreLikeThis(subject, question, seen) {
  const choices = el('div', { class: 'more', role: 'status', hidden: true });
  const button = el('button', {
    class: 'link', type: 'button', 'aria-expanded': 'false',
    onclick: async () => {
      choices.hidden = !choices.hidden;
      button.setAttribute('aria-expanded', String(!choices.hidden));
      if (choices.hidden) return;
      let found;
      try {
        found = (await similarQuestions(subject, { like: question, seen })).length;
      } catch (error) {
        choices.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
        return;
      }
      const place = chapterOf(subject, question)?.name ?? subject.label;
      // [] marks it as practice even when the question has no chapter.
      const plan = { title: `More like this: ${place}`, chapters: [], like: question, seen };
      const sizes = [...new Set([3, 5, QUESTIONS_PER_QUIZ].map((size) => Math.min(size, found)))];
      choices.replaceChildren(...(found ? [
        el('p', { class: 'muted' }, `How many from ${place}?`),
        el('div', { class: 'tabs' }, ...sizes.map((count) =>
          el('button', { type: 'button', 'aria-label': `Practise ${questionCount(count)}`, onclick: () => startQuiz(subject, { ...plan, count }) }, String(count)))),
      ] : [el('p', { class: 'muted' }, `${place} has no other questions yet.`)]));
    },
  }, el('span', { class: 'again', 'aria-hidden': 'true' }), 'More like this');
  return [button, choices];
}

function showResults() {
  stopTimer();
  const { subject, plan, questions, results } = quiz;
  const ranked = backend.enabled && !plan.chapters && questions.length === QUESTIONS_PER_QUIZ;
  const seconds = Math.min(600, Math.round(quiz.seconds));
  const missed = results.filter(({ right }) => !right);
  const score = results.length - missed.length;
  const correct = results.filter(({ right }) => right);
  const seen = questions.map(({ question }) => question);
  const saved = el('div', { role: 'status' });

  show(
    el('h1', { tabindex: '-1' }, `${subject.label} results`),
    ...(plan.chapters ? [el('p', { class: 'intro' }, plan.title)] : []),
    el('div', { class: 'total', style: `--share: ${(score / questions.length) * 100}%` },
      el('strong', {}, `${score} / ${questions.length}`),
      el('span', {}, 'Final score')),
    el('p', { class: 'muted' }, missed.length
      ? `You got ${Math.round((score / questions.length) * 100)}%. Go over the ones you missed below.`
      : 'Full marks. Well done!'),
    saved,
    el('div', { class: 'actions' },
      el('button', { class: 'primary', type: 'button', onclick: () => startQuiz(subject, plan) }, 'Try again'),
      ...(backend.enabled ? [el('button', { class: 'secondary', type: 'button', onclick: () => showLeaderboard(subject) }, 'Leaderboard')] : []),
      el('button', { class: 'secondary', type: 'button', onclick: showStart }, 'Choose a subject')),
    ...(missed.length ? [
      el('h2', {}, `Wrong answers (${missed.length})`),
      el('ol', { class: 'review' }, ...missed.map(({ question, choice }) =>
        el('li', {},
          ...richText(question.question, 'h3'),
          ...pictureNodes(question),
          el('dl', {},
            el('dt', {}, 'You'),
            el('dd', { class: 'bad' }, choice === null ? 'Ran out of time' : answerText(question, choice)),
            el('dt', {}, 'Correct'),
            el('dd', { class: 'good' }, answerText(question, question.answers))),
          ...richText(question.explanation),
          ...moreLikeThis(subject, question, seen)))),
    ] : []),
    ...(correct.length ? [
      el('details', { class: 'right', open: !missed.length },
        el('summary', {}, `Right answers (${correct.length})`),
        el('ol', { class: 'review' }, ...correct.map(({ question }) =>
          el('li', {},
            ...richText(question.question, 'h3'),
            ...pictureNodes(question),
            el('p', { class: 'good' }, answerText(question, question.answers)),
            ...moreLikeThis(subject, question, seen))))),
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

async function showLeaderboard(subject) {
  const body = el('div', { role: 'status' }, el('p', { class: 'muted' }, 'Loading…'));
  const intro = el('p', { class: 'intro' }, 'Everyone’s best full quiz. Ties go to the fastest time.');
  show(
    el('div', { class: 'bar' },
      el('h1', { tabindex: '-1' }, 'Leaderboard'),
      el('button', { class: 'link', type: 'button', onclick: showStart }, 'Subjects')),
    intro,
    el('div', { class: 'tabs wrap' }, ...openSubjects().map((item) =>
      el('button', { type: 'button', 'aria-pressed': String(item === subject), onclick: () => showLeaderboard(item) }, item.label))),
    body
  );
  try {
    await backend.refreshUser(); // the batch or course may have changed
    if (!backend.approved) {
      showStart();
      return;
    }
    if (!stillOpen(subject)) return;
    const { top, mine, batchName } = await backend.leaderboard(subject.code);
    if (batchName) intro.textContent = `Best full quizzes in your batch, ${batchName}. Ties go to the fastest time.`;
    if (!top.length) {
      body.replaceChildren(el('p', {}, `No ${subject.label} results yet. Take the quiz to be first.`));
      return;
    }
    const listed = top.some((entry) => entry.uid === backend.user.uid);
    body.replaceChildren(
      leaderboardTable(top, backend.user.uid),
      ...(mine && !listed ? [el('p', { class: 'muted' }, `Your best is ${mine.score}/10 in ${formatTime(mine.seconds)}. The top 20 are shown.`)] : []));
  } catch (error) {
    if (await lostAccess(error)) return;
    body.replaceChildren(el('p', { class: 'bad' }, errorMessage(error)));
  }
}

async function init() {
  try {
    const response = await fetch('questions.json', { cache: 'no-cache' });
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
