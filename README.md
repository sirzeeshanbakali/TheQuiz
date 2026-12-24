# TheQuiz

A mobile-friendly quiz for FA1, MA1, FA2 and MA2. It's plain HTML, CSS and JavaScript, with no build step and no login.

Each quiz has 10 multiple-choice questions with 60 seconds per question, an explanation after each answer, and a final score with a review of wrong answers.

## Publish on GitHub Pages

In the repository, go to **Settings → Pages**, choose **Deploy from a branch**, then select `main` and `/ (root)`.

## Run it locally

Browsers won't load `questions.json` if you open `index.html` as a file, so start a small web server:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Edit the questions

All questions are in `questions.json`, grouped by subject:

```json
{
  "question": "Question text",
  "options": ["First", "Second", "Third", "Fourth"],
  "answer": 2,
  "explanation": "Why the answer is right."
}
```

`answer` is the position of the correct option, **counting from 0**, so `2` means "Third".

Questions appear in random order. If a subject has more than 10, each quiz picks 10 at random. To add a subject, add another entry to `subjects` with a `code`, `name` and `questions`.

The sample questions are for practice and aren't official exam questions.
