'use strict';

const QUESTIONS_PER_QUIZ = 10;
const SECONDS_PER_QUESTION = 60;
const LOW_TIME_SECONDS = 10;

const app = document.getElementById('app');
let subjects = [];
let quiz = null; // { subject, questions, index, answers }
let timerId = null;

/** Create an element. Text is always inserted as text, never parsed as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

/** Swap the screen, then move focus to its heading for screen-reader users. */
function show(...nodes) {
  app.replaceChildren(...nodes);
  window.scrollTo(0, 0);
  app.querySelector('[tabindex="-1"]')?.focus({ preventScroll: true });
}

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

function showHome() {
  stopTimer();
  quiz = null;
  show(
    el('h1', { tabindex: '-1' }, 'Pick a subject'),
    el('p', { class: 'intro' },
      `${QUESTIONS_PER_QUIZ} questions, ${SECONDS_PER_QUESTION} seconds each. You’ll see an explanation after every answer.`),
    el('ul', { class: 'subjects' }, ...subjects.map((subject) =>
      el('li', {},
        el('button', { class: 'subject', type: 'button', onclick: () => startQuiz(subject) },
          el('b', {}, subject.code),
          el('span', {}, subject.name),
          el('span', { 'aria-hidden': 'true' }, '→')))))
  );
}

function startQuiz(subject) {
  quiz = {
    subject,
    questions: shuffle(subject.questions).slice(0, QUESTIONS_PER_QUIZ),
    index: 0,
    answers: [], // chosen option index, or null when time ran out
  };
  showQuestion();
}

function showQuestion() {
  stopTimer();
  const { subject, questions, index } = quiz;
  const question = questions[index];

  const fill = el('div', { class: 'fill' });
  const seconds = el('span', { class: 'seconds', role: 'timer', 'aria-label': 'Time left' });
  const clock = el('div', { class: 'clock' }, el('div', { class: 'track', 'aria-hidden': 'true' }, fill), seconds);
  const feedback = el('div', { class: 'feedback', role: 'status' });
  const buttons = question.options.map((option, i) =>
    el('button', { class: 'option', type: 'button', onclick: () => answer(i) },
      el('span', { class: 'letter' }, 'ABCDEF'[i]),
      el('span', {}, option)));
  const options = el('div', { class: 'options' }, ...buttons);

  show(
    el('div', { class: 'bar' },
      el('span', {}, el('b', {}, subject.code), ` · Question ${index + 1} of ${questions.length}`),
      el('button', { class: 'quit', type: 'button', onclick: quit }, 'Quit')),
    clock,
    el('h2', { tabindex: '-1' }, question.question),
    options,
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

  function answer(choice) {
    if (answered) return;
    // A tap can arrive before the tick that would have ended the question.
    if (Date.now() >= deadline) choice = null;
    answered = true;
    stopTimer();
    quiz.answers.push(choice);

    const right = choice === question.answer;
    buttons.forEach((button, i) => {
      button.disabled = true;
      if (i === question.answer) mark(button, 'correct', 'Correct');
      else if (i === choice) mark(button, 'wrong', 'Your answer');
    });

    const verdict = right ? 'Correct' : choice === null ? 'Time’s up' : 'Not quite';
    feedback.append(
      el('h3', { class: right ? 'good' : 'bad' }, verdict),
      el('p', {}, question.explanation));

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
  if (confirm('Quit this quiz? Your answers will be lost.')) showHome();
}

function showResults() {
  stopTimer();
  const { subject, questions, answers } = quiz;
  const missed = questions
    .map((question, i) => ({ question, choice: answers[i] }))
    .filter(({ question, choice }) => choice !== question.answer);
  const score = questions.length - missed.length;

  show(
    el('h1', { tabindex: '-1' }, `${subject.code} results`),
    el('div', { class: 'total' },
      el('span', {}, 'Final score'),
      el('strong', {}, `${score} / ${questions.length}`)),
    el('p', { class: 'muted' }, missed.length
      ? `You got ${Math.round((score / questions.length) * 100)}%. Go over the ones you missed below.`
      : 'Full marks. There’s nothing to review.'),
    el('div', { class: 'actions' },
      el('button', { class: 'primary', type: 'button', onclick: () => startQuiz(subject) }, 'Try again'),
      el('button', { class: 'secondary', type: 'button', onclick: showHome }, 'Choose a subject')),
    ...(missed.length ? [
      el('h2', {}, `Wrong answers (${missed.length})`),
      el('ol', { class: 'review' }, ...missed.map(({ question, choice }) =>
        el('li', {},
          el('h3', {}, question.question),
          el('dl', {},
            el('dt', {}, 'You'),
            el('dd', { class: 'bad' }, choice === null ? 'Ran out of time' : question.options[choice]),
            el('dt', {}, 'Correct'),
            el('dd', { class: 'good' }, question.options[question.answer])),
          el('p', {}, question.explanation)))),
    ] : [])
  );
}

async function init() {
  try {
    const response = await fetch('questions.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    subjects = (await response.json()).subjects;
    showHome();
  } catch (error) {
    console.error('Could not load questions.json:', error);
    show(
      el('h1', { tabindex: '-1' }, 'Questions didn’t load'),
      el('p', { class: 'intro' }, location.protocol === 'file:'
        ? 'Browsers block this page from reading questions.json when it’s opened as a file. Run it from a local web server instead (see the README).'
        : 'Check your connection, then try again.'),
      el('button', { class: 'primary', type: 'button', onclick: () => location.reload() }, 'Try again'));
  }
}

init();
