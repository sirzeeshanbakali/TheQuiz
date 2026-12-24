'use strict';

/** Read the text of a PDF as lines, in the order they appear. */
async function readPdfText(file) {
  const pdfjs = await import(new URL('vendor/pdf.min.mjs', document.baseURI));
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', document.baseURI).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  try {
    const pdf = await task.promise;
    const lines = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      const pageLines = joinItems(items);
      // A number alone at the top or bottom of a page is the page number.
      while (/^\d{1,4}$/.test(pageLines[0] ?? '')) pageLines.shift();
      while (/^\d{1,4}$/.test(pageLines.at(-1) ?? '')) pageLines.pop();
      lines.push(...pageLines);
    }
    return lines.join('\n');
  } finally {
    await task.destroy();
  }
}

/** PDFs store text in loose pieces. Pieces at the same height form one line. */
function joinItems(items) {
  const lines = [];
  let line = '';
  let last = null;
  for (const item of items) {
    if (!item.str) continue;
    const [, , , , x, y] = item.transform;
    const height = item.height || last?.height || 10;
    if (last && Math.abs(y - last.y) > height * 0.5) {
      lines.push(line);
      line = '';
    } else if (last && x - last.end > height * 0.15 && !line.endsWith(' ')) {
      line += ' ';
    }
    line += item.str;
    last = { y, end: x + item.width, height };
  }
  lines.push(line);
  return lines.map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const LETTERS = 'ABCDEF';
const ANSWER_LIST = '[A-F](?:\\s*(?:,|&|\\/|\\band\\b|\\s)\\s*[A-F])*';

/** Turn "B", "A and C", "(a), (c)" or "AC" into positions, or null if it isn't a list of letters. */
function parseLetters(text) {
  const clean = text.replace(/[()[\]]/g, ' ').trim();
  const match = clean.match(new RegExp(`^(?:options?\\s+)?(${ANSWER_LIST}|[A-F]{2})(?=$|\\s*[.:;\\-–—]|\\s)`, 'i'));
  if (!match) return null;
  const letters = match[1].toUpperCase().replace(/AND/g, '').replace(/[^A-F]/g, '');
  return [...new Set([...letters].map((letter) => LETTERS.indexOf(letter)))].sort();
}

/**
 * Find questions in plain text. Expects numbered questions, lettered options
 * and either an "Answer:" line per question or an answer key at the end.
 * Anything missing is left blank for the teacher to fill in.
 */
function parseQuestions(text) {
  const lines = text
    .replace(/\s+((?:correct\s+)?(?:answers?|ans)\s*[:=])/gi, '\n$1')
    .replace(/\s+(?=(?:explanation|rationale)\s*:)/gi, '\n')
    .split('\n').map((line) => line.trim()).filter(Boolean);

  const found = [];
  const key = new Map(); // question number → answer text, from an answer key
  let current = null;
  let part = 'question'; // where a wrapped line belongs
  let inKey = false;

  for (const line of lines) {
    if (/^page\s*\d+(\s*(of|\/)\s*\d+)?$/i.test(line)) continue;

    if (/^(?:answer\s*(?:key|sheet)s?|(?:correct\s+)?answers|solutions)\s*:?$/i.test(line)) {
      inKey = true;
      continue;
    }
    if (inKey) {
      const entries = line.matchAll(new RegExp(`(?:^|\\s)Q?(\\d{1,3})\\s*[.):\\-–]?\\s*\\(?(true|false|${ANSWER_LIST}|[A-F]{2})(?=$|[\\s).,;:])`, 'gi'));
      for (const [, number, answer] of entries) if (!key.has(Number(number))) key.set(Number(number), answer);
      continue;
    }

    const start = line.match(/^(?:q(?:uestion)?\.?\s*(\d{1,3})\s*[.):\-–]?|(\d{1,3})\s*[.):])(?:\s+(.*))?$/i);
    if (start) {
      const number = Number(start[1] ?? start[2]);
      // Stops a wrapped line such as "12. What…" from splitting a question.
      const expected = !current || start[1] || number === current.number + 1 || current.options.length >= 2 || current.answer;
      if (expected) {
        current = { number, question: '', options: [], answer: '', explanation: '', marked: [] };
        found.push(current);
        part = 'question';
        if (start[3]) addText(start[3]);
        continue;
      }
    }
    if (!current) continue;

    const answer = line.match(/^(?:(?:correct\s+)?(?:answers?|ans)|correct\s+options?)(?:\s*[:=\-–]|\.\s|\s+(?:is|are)\b\s*:?)\s*(.*)$/i);
    if (answer) {
      current.answer = answer[1];
      part = 'answer';
      continue;
    }
    const explanation = line.match(/^(?:explanation|reason|rationale|solution|working)\s*[:\-–.]\s*(.*)$/i);
    if (explanation) {
      current.explanation = explanation[1];
      part = 'explanation';
      continue;
    }
    addText(line);
  }

  /** Add a line to the current question, splitting off any lettered options in it. */
  function addText(line) {
    if (part === 'question' || part === 'option') {
      const marker = (index, atStart) => new RegExp(`${atStart ? '^' : '(?:^|\\s)'}[(\\[]?${LETTERS[index]}\\s*[.)\\]:]\\s*(?=\\S)`, 'i');
      let next = current.options.length;
      let rest = line;
      let hit = next < 6 && rest.match(marker(next, true));
      // "What is X? A) one B) two" keeps its options on the question's line.
      if (!hit && next === 0) {
        const inline = rest.match(marker(0, false));
        if (inline && marker(1, false).test(rest.slice(inline.index + inline[0].length))) {
          append('question', rest.slice(0, inline.index));
          rest = rest.slice(inline.index);
          hit = rest.match(marker(0, false));
        }
      }
      if (hit) {
        while (hit) {
          rest = rest.slice(hit.index + hit[0].length);
          next += 1;
          hit = next < 6 ? rest.match(marker(next, false)) : null;
          current.options.push((hit ? rest.slice(0, hit.index) : rest).trim());
        }
        part = 'option';
        return;
      }
      if (part === 'question' && /^(?:true|false|true\s*(?:\/|or)\s*false)\s*\??$/i.test(line)) return;
      if (part === 'option') {
        current.options[current.options.length - 1] += ` ${line}`;
        return;
      }
    }
    append(part, line);
  }

  function append(name, value) {
    current[name] = `${current[name]} ${value}`.trim();
  }

  return found.filter((item) => item.question).map((item) => finish(item, key));
}

function finish(item, key) {
  let question = item.question;
  let options = item.options.map((option, i) => {
    const clean = option.replace(/\s*(?:\*+|✓|✔|\(correct(?: answer)?\))\s*$/i, '');
    if (clean !== option) item.marked.push(i);
    return clean.trim();
  });
  const answerText = (item.answer || key.get(item.number) || '').trim();
  const isTrue = answerText.match(/^\(?(true|false)\b/i);
  const optionWords = options.map((option) => option.toLowerCase().replace(/\.$/, ''));

  const trueFalse = (options.length === 0 && (isTrue || /\btrue\s*(?:\/|or)\s*false\b/i.test(question)))
    || (options.length === 2 && optionWords.includes('true') && optionWords.includes('false'));

  let answers;
  if (trueFalse) {
    const letter = parseLetters(answerText)?.[0] ?? item.marked[0];
    const word = isTrue ? isTrue[1].toLowerCase() : optionWords[letter];
    answers = word ? [word === 'true' ? 0 : 1] : [];
    options = ['True', 'False'];
    question = question.replace(/^\(?true\s*(?:\/|or)\s*false\)?\s*[:.?\-–]?\s*/i, '')
      .replace(/\s*[([]?true\s*(?:\/|or)\s*false[)\]]?\s*\??$/i, '') || question;
  } else {
    // The answer may be written out in full instead of as a letter.
    const same = optionWords.indexOf(answerText.toLowerCase().replace(/\.$/, ''));
    answers = same >= 0 ? [same] : parseLetters(answerText) ?? item.marked;
    answers = answers.filter((i) => i < options.length);
  }

  const wantsTwo = /\b(?:choose|select|pick|which|any)\s+(?:any\s+)?two\b|\btwo\s+(?:correct|answers|options)\b/i.test(question);
  const type = trueFalse ? 'truefalse' : answers.length > 1 || (wantsTwo && answers.length === 0) ? 'multi' : 'single';
  return { type, question, options, answers, explanation: item.explanation };
}
