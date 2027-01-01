'use strict';

const PICTURE = /^\uE000(\d+)\uE001$/; // a line that stands for a picture in the PDF

/** Read the questions in a PDF, with their pictures. text is empty if the PDF has none. */
async function readQuestions(file) {
  const pdfjs = await import(new URL('vendor/pdf.min.mjs', document.baseURI));
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', document.baseURI).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  try {
    const pdf = await task.promise;
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      pages.push({ page, boxes: pictureBoxes(await page.getOperatorList(), page.view, pdfjs.OPS) });
    }
    const pictures = [];
    const lines = [];
    for (const { page, boxes } of pages) {
      // A picture in the top or bottom margin, at the same place on other pages, is a logo.
      const [, bottom, , top] = page.view;
      const margin = (top - bottom) * 0.12;
      const own = boxes.filter((box) => (box[1] < top - margin && box[3] > bottom + margin)
        || pages.filter((other) => other.boxes.some((same) => String(same) === String(box))).length === 1);
      const { items } = await page.getTextContent();
      const pageLines = pageText(items, own);
      // A number alone at the top or bottom of a page is the page number.
      while (/^\d{1,4}$/.test(pageLines[0]?.text ?? '')) pageLines.shift();
      while (/^\d{1,4}$/.test(pageLines.at(-1)?.text ?? '')) pageLines.pop();
      for (const box of own.sort((a, b) => b[3] - a[3])) {
        const below = pageLines.findIndex(({ y }) => y < (box[1] + box[3]) / 2);
        const mark = { y: box[3], text: `\uE000${pictures.length}\uE001` };
        pageLines.splice(below < 0 ? pageLines.length : below, 0, mark);
        pictures.push({ page, box });
      }
      lines.push(...pageLines.map(({ text }) => text));
    }
    const drafts = parseQuestions(lines.join('\n'));
    for (const draft of drafts) {
      if (draft.pictures.length) draft.image = await cutOut(draft.pictures.map((i) => pictures[i]));
    }
    return { drafts, text: lines.join('').replace(/\uE000\d+\uE001/g, '').trim() };
  } finally {
    await task.destroy();
  }
}

/** Where a page's pictures are, as [left, bottom, right, top]. Leaves out tiny ones and scans of the whole page. */
function pictureBoxes({ fnArray, argsArray }, [left, bottom, right, top], OPS) {
  const times = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
  const images = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject];
  const boxes = [];
  const saved = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  fnArray.forEach((fn, i) => {
    const args = argsArray[i];
    if (fn === OPS.save) saved.push(matrix);
    else if (fn === OPS.restore) matrix = saved.pop() ?? matrix;
    else if (fn === OPS.transform) matrix = times(matrix, args);
    else if (fn === OPS.paintFormXObjectBegin) {
      saved.push(matrix);
      if (args[0]) matrix = times(matrix, args[0]);
    } else if (fn === OPS.paintFormXObjectEnd) matrix = saved.pop() ?? matrix;
    else if (images.includes(fn)) {
      const [a, b, c, d, e, f] = matrix; // places a 1 by 1 square
      const xs = [e, e + a, e + c, e + a + c];
      const ys = [f, f + b, f + d, f + b + d];
      boxes.push([
        Math.max(left, Math.min(...xs)), Math.max(bottom, Math.min(...ys)),
        Math.min(right, Math.max(...xs)), Math.min(top, Math.max(...ys)),
      ].map(Math.round));
    }
  });
  const area = (right - left) * (top - bottom);
  return boxes.filter(([x0, y0, x1, y1]) => x1 - x0 >= 50 && y1 - y0 >= 30 && (x1 - x0) * (y1 - y0) < area * 0.8);
}

/** Draw the parts of the PDF holding a question's pictures as one picture, one page's part under another. */
async function cutOut(pictures) {
  const SCALE = 3;
  const parts = [];
  for (const page of new Set(pictures.map((picture) => picture.page))) {
    const boxes = pictures.filter((picture) => picture.page === page).map(({ box }) => box);
    const viewport = page.getViewport({ scale: SCALE });
    const canvas = el('canvas', { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    const [x0, y0] = viewport.convertToViewportPoint(Math.min(...boxes.map((box) => box[0])), Math.min(...boxes.map((box) => box[1])));
    const [x1, y1] = viewport.convertToViewportPoint(Math.max(...boxes.map((box) => box[2])), Math.max(...boxes.map((box) => box[3])));
    parts.push({ canvas, x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) });
  }
  const whole = el('canvas', {
    width: Math.round(Math.max(...parts.map(({ width }) => width))), height: Math.round(parts.reduce((sum, { height }) => sum + height, 0)),
  });
  const context = whole.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, whole.width, whole.height);
  let down = 0;
  for (const { canvas, x, y, width, height } of parts) {
    context.drawImage(canvas, x, y, width, height, 0, down, width, height);
    down += height;
  }
  return shrink(whole);
}

/**
 * PDFs store text in loose pieces. Pieces at the same height form one line, and
 * wide gaps split it into cells. Text inside a picture is left out.
 */
function pageText(items, boxes) {
  const lines = [];
  let line = null;
  let last = null;
  for (const item of items) {
    if (!item.str) continue;
    const [, , , , x, y] = item.transform;
    if (boxes.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) continue;
    const height = item.height || last?.height || 10;
    const gap = last ? x - last.end : 0;
    if (!line || Math.abs(y - last.y) > height * 0.5) {
      line = { y, height, text: '', cells: [] };
      lines.push(line);
    } else if (gap > height * 0.15 && !line.text.endsWith(' ')) {
      line.text += ' ';
      if (line.cells.length) line.cells.at(-1).text += ' ';
    }
    line.text += item.str;
    if (item.str.trim()) {
      const cell = line.cells.at(-1);
      if (cell && x - cell.right < height * 1.2) {
        cell.text += item.str;
        cell.right = x + item.width;
      } else line.cells.push({ text: item.str, left: x, right: x + item.width });
    } else if (line.cells.length) line.cells.at(-1).text += ' ';
    last = { y, end: x + item.width, height };
  }
  const clean = (text) => text.replace(/\s+/g, ' ').trim();
  const kept = lines
    .map((item) => ({ ...item, text: clean(item.text), cells: item.cells.map((cell) => ({ ...cell, text: clean(cell.text) })) }))
    .filter(({ text }) => text);
  for (let start = 0; start < kept.length;) {
    let end = start;
    while (end < kept.length && isRow(kept[end]) && (end === start || Math.abs(kept[end - 1].y - kept[end].y) < kept[end].height * 4)) end++;
    if (end - start > 1) writeRows(kept.slice(start, end));
    start = Math.max(end, start + 1);
  }
  return kept;
}

/** Whether a line looks like a table row, not options or an answer set out in columns. */
function isRow({ cells }) {
  return cells.length > 1 && cells.every(({ text }) => text.length <= 60
    && !/^(?:[([]?[A-F]\s*[.)\]:]|q?\d{1,3}\s*[.)](?!\d)|answers?\b|explanation\b)/i.test(text));
}

/** Line up the cells of a table and write each row with | between its columns. */
function writeRows(rows) {
  const columns = [];
  for (const { left, right } of rows.flatMap(({ cells }) => cells).sort((a, b) => a.left - b.left)) {
    const column = columns.at(-1);
    if (column && left < column.right) column.right = Math.max(column.right, right);
    else columns.push({ left, right });
  }
  for (const row of rows) {
    row.text = columns.map(({ left, right }) => row.cells
      .filter((cell) => cell.left >= left && cell.left <= right)
      .map(({ text }) => text.replace(/\|/g, '/')).join(' ')).join(' | ').trim();
  }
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
 * A question with no options is answered by typing, and " or " in its answer
 * separates the answers it accepts. Lines with | between columns are tables.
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
  let waiting = []; // pictures after a finished question, which belong to the next one

  for (const line of lines) {
    const picture = line.match(PICTURE);
    if (picture) {
      if (!current) continue; // a logo or cover picture
      if (current.answer || current.options.length >= 2) waiting.push(Number(picture[1]));
      else current.pictures.push(Number(picture[1]));
      continue;
    }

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
        current = { number, question: '', options: [], answer: '', explanation: '', marked: [], pictures: waiting };
        waiting = [];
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
        current.options[current.options.length - 1] += ` ${line.replace(/\s*\|\s*/g, ' ')}`;
        return;
      }
    }
    append(part, line);
  }

  function append(name, value) {
    const before = current[name];
    const table = value.includes('|') || before.slice(before.lastIndexOf('\n') + 1).includes('|');
    current[name] = `${before}${table ? '\n' : ' '}${value}`.trim();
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
  // An answer that isn't a letter, for a question with nothing to choose from.
  const typed = answerText.replace(/_+/g, ' ').replace(/\.$/, '').trim();
  if (!trueFalse && !options.length && /[\p{L}\d]/u.test(typed) && !/^\(?[A-F]\)?(?:\s*(?:,|&|and)\s*\(?[A-F]\)?)*$/.test(typed)) {
    const accepted = [...new Set(typed.split(/\s+or\s+/i).map((text) => text.trim()).filter(Boolean))].slice(0, 6);
    return { type: 'typed', question, options: accepted, answers: [0], explanation: item.explanation, pictures: item.pictures };
  }
  return { type, question, options, answers, explanation: item.explanation, pictures: item.pictures };
}
