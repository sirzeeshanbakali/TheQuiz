# TheQuiz

A mobile-friendly quiz for FA1, MA1, FA2 and MA2. It's plain HTML, CSS and JavaScript, with no build step.

Each quiz has 10 questions with 60 seconds per question, an explanation after each answer, and a final score with a review of wrong answers.

With a free Firebase project connected, it also has:

- a sign-up page for new people, and log in for everyone else
- student approval, so only people a teacher approves can take quizzes
- chapters to practise one at a time, and mocks that students build from the chapters they choose
- a leaderboard for each subject in each batch, showing each person's best full quiz
- a teacher panel (`teacher.html`) for adding one-answer, two-answer, true/false and typed-answer questions, with tables and pictures, by hand or from a PDF
- statistics showing how many questions of each type every subject and chapter has

If `FIREBASE_CONFIG` is set to `null` in `firebase-config.js`, the quiz works without accounts and those features stay hidden.

## Turn on accounts, the leaderboard and the teacher panel

1. Go to https://console.firebase.google.com and create a project. You don't need Google Analytics.
2. **Turn on sign-up.** Open **Authentication → Get started → Sign-in method**, choose **Email/Password**, enable it and save.
3. **Allow your site.** In **Authentication → Settings → Authorized domains**, add your GitHub Pages domain, for example `sirzeeshanbakali.github.io`.
4. **Create the database.** Open **Firestore Database → Create database**, pick a location near your students and start in **production mode**.
5. **Publish the rules.** In **Firestore Database → Rules**, replace everything with the contents of `firestore.rules`, then publish. Don't skip this: the rules are what stop students changing questions.
6. **Connect the site.** In **Project settings → General → Your apps**, add a web app (`</>`). Copy its `firebaseConfig` values into `firebase-config.js`, replacing the ones there. These values are meant to be public.
7. **Make yourself a teacher.** Sign up on your site, then open `teacher.html`. It shows your ID and the steps for adding it to a `teachers` collection in Firestore. Repeat for each teacher.

### Add subjects and chapters

In the teacher panel, open **Subjects** to add a subject or edit a subject's chapters. You can paste a whole chapter list, one per line. To sort questions you've already added, open **Questions**, tick them and move them to a chapter.

You can change a subject's short code at any time, and it keeps its questions, chapters and scores. Sample questions only appear in FA1, MA1, FA2 and MA2 while they have their original codes.

**Remove** takes a subject away from students, with its questions. You can restore it at the bottom of the page. This also works for the four subjects the app starts with.

To change the order, drag the ⠿ handle beside a subject or chapter, or tap it to move one place up. Students see the same order. A subject's order saves straight away, and a chapter's saves with **Save changes**.

Chapter quizzes and mocks use only your own questions and don't count for the leaderboard.

### Preview as a student

While you add or edit a question, **Student preview** shows it as students will see it and changes as you type. Tap an answer to try it. Imported and saved questions have a **Preview** button too. Previews don't save anything or count for the leaderboard.

### Typed answers, tables and pictures

- **Typed answer.** Choose this type for a question with no options. Students type a number or a word. `1250`, `1,250` and `$1,250.00` all count as the same number, and capitals don't matter. Use **Accept another answer** if more than one answer is right, for example after rounding.
- **Tables.** Copy the cells in Excel or Word and paste them into the question. You can also type one row per line with `|` between the columns. The first row is the heading.
- **Pictures.** Choose a graph or photo under **Picture**, or paste a screenshot into the question. It is made smaller to save data. Students can tap it to see it larger.

All three also work in **Import PDF**. A question with no options becomes a typed answer, with "or" between answers that are both right. Tables and pictures go between the question and its options. Graphs drawn as lines rather than saved as pictures can't be read, so add a screenshot of those with **Edit**. Always check the questions before you save.

### Count questions and avoid repeats

To clear out a subject, open **Questions**, choose the subject and tap **Delete all**. Choose a chapter first to delete only that chapter's questions. This can't be undone. Other subjects, chapter names, students and scores stay.

**Statistics** counts the one-answer, two-answer, true/false and typed-answer questions in each subject and chapter. It also lists any questions saved more than once.

The panel won't save a question that is already in the same subject, in any chapter. Two questions are the same if their wording, options and picture match, ignoring capitals, spaces, closing punctuation and the order of the options. The same wording with different options is allowed, because exams often reuse phrases such as "Which of these is correct?".

### Practise similar questions

On the results page, **More like this** under any question starts a practice quiz of 3, 5 or 10 similar questions from the same chapter, or as many as there are. Questions that weren't in the last quiz come first. It compares the words in the questions, options and explanations, so clear explanations and sorted chapters give better matches. If a question isn't in a chapter, it looks through the whole subject. These quizzes don't count for the leaderboard.

### Use courses

A course, such as ACCA, CA or CIMA, is a group of subjects. Open **Subjects**, then **Manage courses**, to add one and tick its subjects. Then choose a student's course when you approve them or change their access. They can only use the subjects in it, and the security rules enforce this.

Each student has one course, or **Every course**. Students approved before you added courses keep every subject until you move them, which you can do all at once from **Manage courses**. A new subject only reaches students in a course once you tick it there.

### Approve students

New students see a waiting page until a teacher approves them. In the teacher panel, open **Students**, find the person by name or email, tap **Approve** and choose how long their access lasts. It ends by itself after that day, and the student moves to **Ended**, where you can renew it. Renewing before the end date adds to the time left. **Block** takes access away at once, and you can undo it at any time. Sharing the link doesn't let anyone in without approval.

### Contact students

Students give a WhatsApp number and country when they sign up. In **Students**, tap the number to open a WhatsApp chat. Only the student and teachers can see it. Numbers aren't verified, so someone could enter a wrong one. The country chosen first is set by `HOME_COUNTRY` in `phone.js`.

### Use batches

Create batches in the **Batches** tab, then choose a student's batch when you approve them or change their access. Students see only their own batch's leaderboards. Moving a student to another batch gives them a fresh start there, and their old scores stay behind. Students without a batch share one leaderboard.

### One device per student

Each student can use one device at a time: logging in on a second one logs out the first. Teachers can use as many as they like.

If you change `firestore.rules`, publish the new version in Firebase **before** updating the site.

### Good to know

- **Scores are checked in the student's browser.** The rules block impossible scores and changes to other people's results, but a student with programming skills could still fake their own score or look up answers. Use the leaderboard for motivation, not for grades.
- **Approval has limits.** A student could still share their password and take turns with a friend, but each switch means logging in again. The samples in `questions.json` are a public file. Teacher questions are only sent to approved students.
- **Names are visible** to approved students in the same batch. Teachers also see emails. To remove a leaderboard entry, delete it in Firestore under `leaderboards → subject → batches → batch → entries`, or `leaderboards → subject → entries` for students without a batch.
- **Sample questions fill gaps.** Full quizzes in FA1, MA1, FA2 and MA2 use the samples in `questions.json` until the subject has 10 teacher questions.
- **Daily limit.** Firebase's free plan allows 50,000 downloaded documents a day. To stay well under it, the site also keeps each subject's questions together in eight `bundles`, so opening a subject counts about 12 downloads however many questions it has. The teacher panel fills them on its first visit and updates them with every change. Don't edit questions directly in Firebase, because the bundles won't match. If that happens, delete the whole `bundles` collection and open the teacher panel to fill it again.
- **PDFs need real text.** Scans and photos can't be read. The PDF is read in the teacher's browser and isn't uploaded.

## Publish on GitHub Pages

In the repository, go to **Settings → Pages**, choose **Deploy from a branch**, then select `main` and `/ (root)`.

Browsers keep files for about 10 minutes. When you change a `.js` file or `style.css`, raise the number in every `?v=21` in `index.html` and `teacher.html`, so an ordinary refresh loads the new version.

## Run it locally

Browsers won't load `questions.json` if you open `index.html` as a file, so start a small web server:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Edit the sample questions

The sample questions are in `questions.json`, grouped by subject:

```json
{
  "question": "Question text",
  "options": ["First", "Second", "Third", "Fourth"],
  "answer": 2,
  "explanation": "Why the answer is right."
}
```

`answer` is the position of the correct option, **counting from 0**, so `2` means "Third". For a question with two correct answers, use a list, such as `[0, 2]`.

Questions appear in random order. If a subject has more than 10, each quiz picks 10 at random.

The sample questions are for practice and aren't official exam questions.
