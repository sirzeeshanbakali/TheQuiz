'use strict';

/** Subjects to start with. Teachers can change or remove them, and add more. */
const BUILT_IN_SUBJECTS = [
  { code: 'FA1', name: 'Recording Financial Transactions' },
  { code: 'MA1', name: 'Management Information' },
  { code: 'FA2', name: 'Maintaining Financial Records' },
  { code: 'MA2', name: 'Managing Costs and Finance' },
].map((subject) => ({ ...subject, label: subject.code, chapters: [], hidden: false }));

/** Accounts, questions and leaderboards, stored in Firebase. */
const backend = {
  enabled: Boolean(window.FIREBASE_CONFIG),
  user: null, // { uid, name, email, teacher, status, expiresAt, batch, course, phone, country, elsewhere }; name is null until sign-up is finished
  subjects: BUILT_IN_SUBJECTS, // [{ code, label, name, chapters: [{ id, name }], hidden }]; code never changes, and label is what people see
  removed: [], // subjects a teacher has removed, which can be restored
  course: null, // { name, subjects: [code] } for a student in a course, or null to use every subject
  cache: new Map(), // subject code → questions, to save repeat downloads
  pictures: new Map(), // picture id → its image, or null if it's missing, as a promise
  newest: null, // when the newest change in the cache was made; for teachers
  bundled: null, // whether questions are in bundles, or null if that hasn't been checked; see useBundles

  async start() {
    if (!this.enabled) return;
    for (const part of ['app', 'auth', 'firestore']) await loadScript(`vendor/firebase-${part}-compat.js`);
    firebase.initializeApp(window.FIREBASE_CONFIG);
    this.auth = firebase.auth();
    this.db = firebase.firestore();
    const local = window.FIREBASE_EMULATORS; // for testing on your own computer
    if (local) {
      this.auth.useEmulator(local.auth);
      this.db.useEmulator(local.firestoreHost, local.firestorePort);
    }
    const account = await inTime(new Promise((resolve, reject) => {
      const stop = this.auth.onAuthStateChanged((user) => { stop(); resolve(user); }, reject);
    }));
    if (account) await this.loadUser(account);
  },

  async loadUser(account) {
    const [profile, teacher, token] = await inTime(Promise.all([
      // Always fresh, so a change made by a teacher shows up straight away.
      this.db.doc(`users/${account.uid}`).get({ source: 'server' }),
      this.db.doc(`teachers/${account.uid}`).get({ source: 'server' }),
      account.getIdTokenResult(),
    ]));
    const { name = null, email, status = 'pending', expiresAt = null, batch = '', course = '', phone = '', country = '', session = 0 } = profile.data() ?? {};
    const loggedInAt = Number(token.claims.auth_time);
    this.user = {
      uid: account.uid, name, email: account.email, teacher: teacher.exists, status,
      expiresAt: expiresAt?.toDate() ?? null,
      batch, // batch id, or '' for none
      course, // course id, or '' for every subject
      phone, // international, such as +923001234567
      country, // two letters, such as PK
      elsewhere: !teacher.exists && session > loggedInAt, // logged in on another device since
    };
    // Accounts made before approvals existed have no email for teachers to see.
    const changes = {
      ...(email ? {} : { email: account.email }),
      ...(loggedInAt > session ? { session: loggedInAt } : {}), // the newest log in wins
    };
    if (name && Object.keys(changes).length) await inTime(profile.ref.update(changes)).catch(console.warn);
    if (this.approved) await this.loadSubjects();
  },

  async loadSubjects() {
    const { teacher, course } = this.user;
    this.course = null;
    if (course && !teacher) {
      const found = await inTime(this.db.doc(`courses/${course}`).get({ source: 'server' }));
      this.course = { name: '', subjects: [], ...found.data() };
    }
    let docs = [];
    try {
      ({ docs } = await inTime(this.db.collection('subjects').get({ source: 'server' })));
    } catch (error) {
      // The published rules may be older than this page. The built-in subjects still work.
      if (error.code !== 'permission-denied') throw error;
      console.warn('Could not read subjects. Publish the latest firestore.rules.', error);
    }
    const saved = new Map(docs.map((doc) => [doc.id, { code: doc.id, label: doc.id, saved: true, ...doc.data() }]));
    const builtIn = BUILT_IN_SUBJECTS.map((subject) => saved.get(subject.code) ?? subject);
    const added = [...saved.values()].filter(({ code }) => !BUILT_IN_SUBJECTS.some((subject) => subject.code === code));
    // Subjects the teacher has arranged come first, in that order.
    const place = ({ order }) => order ?? Number.MAX_SAFE_INTEGER;
    const all = [...builtIn, ...added].sort((a, b) => place(a) - place(b));
    this.subjects = all.filter(({ removed }) => !removed);
    this.removed = all.filter(({ removed }) => removed);
  },

  async saveSubject({ code, label, name, chapters, hidden, order, removed = false }) {
    await inTime(this.db.doc(`subjects/${code}`).set({
      name, chapters, hidden,
      ...(order === undefined ? {} : { order }),
      ...(label === code ? {} : { label }),
      ...(removed ? { removed } : {}),
    }));
    await this.loadSubjects();
  },

  /** Save the order subjects are shown in, given every code. */
  async arrangeSubjects(codes) {
    const batch = this.db.batch();
    codes.forEach((code, order) => {
      const { name, chapters, hidden, saved } = this.subjects.find((subject) => subject.code === code);
      const ref = this.db.doc(`subjects/${code}`);
      if (saved) batch.update(ref, { order });
      else batch.set(ref, { name, chapters, hidden, order });
    });
    await inTime(batch.commit());
    await this.loadSubjects();
  },

  /** Teachers always have access. Students need a teacher's approval. */
  get approved() {
    return this.access === 'ok';
  },

  /** 'ok', or why not: 'pending', 'blocked', 'ended' or 'elsewhere'. */
  get access() {
    const { teacher, status, expiresAt, elsewhere } = this.user;
    if (teacher) return 'ok';
    if (elsewhere) return 'elsewhere';
    if (status !== 'approved') return status;
    return expiresAt && expiresAt <= new Date() ? 'ended' : 'ok';
  },

  /** Fetch the latest access details. */
  refreshUser() {
    return this.loadUser(this.auth.currentUser);
  },

  async signUp(details, email, password) {
    const { user } = await inTime(this.auth.createUserWithEmailAndPassword(email, password));
    this.user = { uid: user.uid, name: null, email: user.email, teacher: false, status: 'pending' };
    await this.saveDetails(details);
  },

  /** Create the profile, or change the phone number on an existing one. */
  async saveDetails({ name, phone, country }) {
    const ref = this.db.doc(`users/${this.user.uid}`);
    if (this.user.name) {
      await inTime(ref.update({ phone, country }));
      Object.assign(this.user, { phone, country });
      return;
    }
    await inTime(ref.set({
      name, phone, country, email: this.user.email, status: 'pending', createdAt: now(),
    }));
    Object.assign(this.user, { name, phone, country });
  },

  async logIn(email, password) {
    const { user } = await inTime(this.auth.signInWithEmailAndPassword(email, password));
    await this.loadUser(user);
  },

  resetPassword(email) {
    return inTime(this.auth.sendPasswordResetEmail(email));
  },

  async logOut() {
    await this.auth.signOut();
    this.user = null;
    this.subjects = BUILT_IN_SUBJECTS;
    this.removed = [];
    this.course = null;
    this.cache.clear();
    this.pictures.clear();
    this.bundled = null;
  },

  /** Questions added by teachers for one subject, newest first. */
  async questions(subject) {
    if (this.user.teacher) await this.syncQuestions();
    return this.loadQuestions(subject);
  },

  /** The same for many subjects, as a map from subject code to questions. For teachers. */
  async questionsIn(subjects) {
    await this.syncQuestions();
    return new Map(await Promise.all(subjects.map(async (subject) => [subject, await this.loadQuestions(subject)])));
  },

  /**
   * Bring downloaded questions up to date by fetching only what has changed since.
   * Questions deleted on another device stay until the page is reloaded.
   */
  async syncQuestions() {
    await this.useBundles();
    const all = this.db.collection('questions');
    if (!this.cache.size) {
      if (this.bundled) return; // useBundles has set newest
      const latest = await inTime(all.orderBy('updatedAt', 'desc').limit(1).get({ source: 'server' }));
      this.newest = latest.docs[0]?.data().updatedAt ?? null;
      return;
    }
    const found = await inTime((this.newest ? all.where('updatedAt', '>', this.newest) : all).get({ source: 'server' }));
    if (found.empty) return;
    const changed = found.docs.map(fromDoc).sort(newestFirst);
    const ids = new Set(changed.map(({ id }) => id));
    for (const [subject, questions] of this.cache) {
      this.cache.set(subject, [
        ...changed.filter((item) => item.subject === subject),
        ...questions.filter(({ id }) => !ids.has(id)),
      ]);
    }
    this.newest = latestTime(found.docs);
  },

  async loadQuestions(subject) {
    if (!this.cache.has(subject)) {
      await this.useBundles();
      // Asking the server directly means being offline is an error, not an empty list.
      const found = await inTime(this.db.collection(this.bundled ? 'bundles' : 'questions').where('subject', '==', subject).get({ source: 'server' }));
      const questions = this.bundled
        ? found.docs.flatMap((doc) => Object.entries(doc.data().questions).map(([id, text]) => ({ id, subject, ...JSON.parse(text) })))
        : found.docs.map(fromDoc);
      this.cache.set(subject, questions.sort(newestFirst));
    }
    return this.cache.get(subject);
  },

  /**
   * Firebase counts every document it sends, so each subject's questions are
   * also kept together in a few bundles. bundles/state exists once every
   * question is in them. Until then, and while the rules in Firebase don't
   * allow bundles, questions are downloaded one by one.
   */
  async useBundles() {
    if (this.bundled !== null) return;
    try {
      const state = await inTime(this.db.doc('bundles/state').get({ source: 'server' }));
      if (this.user.teacher) await this.fillBundles(state.data()?.updatedAt ?? null);
      this.bundled = this.user.teacher || state.exists;
    } catch (error) {
      if (error.code !== 'permission-denied') throw error;
      this.bundled = false;
    }
  },

  /** Add the questions saved since a time, or all of them, that aren't in the bundles yet. */
  async fillBundles(since) {
    const all = this.db.collection('questions');
    const found = await inTime((since ? all.where('updatedAt', '>', since) : all).get({ source: 'server' }));
    this.newest = latestTime(found.docs) ?? since ?? new firebase.firestore.Timestamp(0, 0);
    if (since && found.empty) return;
    for (const [id, bundle] of bundlesOf(found.docs.map(fromDoc))) {
      await inTime(this.db.doc(`bundles/${id}`).set(bundle, { merge: true }), 90);
    }
    await inTime(this.db.doc('bundles/state').set({ updatedAt: this.newest }));
  },

  /** Put the same changes in the bundles, as part of a batch. Removed questions come before added ones. */
  addToBundles(batch, questions, removed = []) {
    if (!this.bundled) return;
    const bundles = bundlesOf(questions, removed);
    for (const [id, bundle] of bundles) batch.set(this.db.doc(`bundles/${id}`), bundle, { merge: true });
    batch.set(this.db.doc('bundles/state'), { updatedAt: now() });
  },

  /** Everyone who has signed up except teachers, newest first. */
  async students() {
    const [people, teachers] = await inTime(Promise.all([
      this.db.collection('users').get({ source: 'server' }),
      this.db.collection('teachers').get({ source: 'server' }),
    ]));
    const staff = new Set(teachers.docs.map((doc) => doc.id));
    return people.docs
      .filter((doc) => !staff.has(doc.id))
      .map((doc) => ({ status: 'pending', email: '', batch: '', course: '', phone: '', country: '', ...doc.data(), expiresAt: doc.data().expiresAt?.toDate() ?? null, uid: doc.id }))
      .sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis());
  },

  /** Give access until a date, or with no end if it's null. */
  async approve(uid, expiresAt, batch, course) {
    await inTime(this.db.doc(`users/${uid}`).update({ status: 'approved', expiresAt, batch, course }));
  },

  async block(uid) {
    await inTime(this.db.doc(`users/${uid}`).update({ status: 'blocked' }));
  },

  /** Every course, by name. For teachers. */
  async courses() {
    const found = await inTime(this.db.collection('courses').get({ source: 'server' }));
    return found.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort((a, b) => a.name.localeCompare(b.name));
  },

  async saveCourse({ id, name, subjects }) {
    await inTime(this.db.doc(`courses/${id}`).set({ name, subjects }));
  },

  async deleteCourse(id) {
    await inTime(this.db.doc(`courses/${id}`).delete());
  },

  /** Put many students in one course. */
  async moveStudents(uids, course) {
    for (let i = 0; i < uids.length; i += 100) {
      const batch = this.db.batch();
      for (const uid of uids.slice(i, i + 100)) batch.update(this.db.doc(`users/${uid}`), { course });
      await inTime(batch.commit());
    }
  },

  /** Every batch, newest first. For teachers. */
  async batches() {
    const found = await inTime(this.db.collection('batches').get({ source: 'server' }));
    return found.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis());
  },

  async addBatch(id, name) {
    await inTime(this.db.doc(`batches/${id}`).set({ name, createdAt: now() }));
  },

  async renameBatch(id, name) {
    await inTime(this.db.doc(`batches/${id}`).update({ name }));
  },

  async deleteBatch(id) {
    await inTime(this.db.doc(`batches/${id}`).delete());
  },

  /** Each batch has its own leaderboard, and so do students without a batch. */
  entries(subject, batch) {
    return this.db.collection(batch ? `leaderboards/${subject}/batches/${batch}/entries` : `leaderboards/${subject}/entries`);
  },

  newQuestionId() {
    return this.db.collection('questions').doc().id;
  },

  /** A question's picture as a data address, or null if it's missing. Kept apart so opening a subject doesn't download them all. */
  picture(id) {
    if (!this.pictures.has(id)) {
      const found = inTime(this.db.doc(`pictures/${id}`).get({ source: 'server' })).then((doc) => doc.data()?.image ?? null);
      this.pictures.set(id, found);
      found.catch(() => this.pictures.delete(id)); // so it can be tried again
    }
    return this.pictures.get(id);
  },

  /**
   * Save questions by id, so retrying after a lost connection can't duplicate them.
   * image is only there for a new picture. before is the saved version of a question being changed.
   */
  async saveQuestions(questions) {
    await this.useBundles();
    const batch = this.db.batch();
    for (const { id, subject, chapter = '', type, question, options, answers, explanation, picture = '', image, before } of questions) {
      batch.set(this.db.doc(`questions/${id}`), {
        subject, chapter, type, question, options, answers, explanation, ...(picture ? { picture } : {}), updatedAt: now(),
      });
      if (image) batch.set(this.db.doc(`pictures/${picture}`), { subject, image });
      else if (picture && before.subject !== subject) batch.update(this.db.doc(`pictures/${picture}`), { subject });
      if (before?.picture && before.picture !== picture) batch.delete(this.db.doc(`pictures/${before.picture}`));
    }
    this.addToBundles(batch, questions, questions.flatMap(({ before, subject }) => (before && before.subject !== subject ? [before] : [])));
    await inTime(batch.commit(), 90); // pictures take a while on a slow connection
  },

  async moveQuestions(questions, chapter) {
    await this.useBundles();
    for (let i = 0; i < questions.length; i += 100) {
      const batch = this.db.batch();
      const part = questions.slice(i, i + 100);
      for (const { id } of part) batch.update(this.db.doc(`questions/${id}`), { chapter, updatedAt: now() });
      this.addToBundles(batch, part.map((question) => ({ ...question, chapter })));
      await inTime(batch.commit());
    }
  },

  /** Delete questions and their pictures, calling progress with how many are gone so far. */
  async deleteQuestions(questions, progress = () => {}) {
    await this.useBundles();
    for (let i = 0; i < questions.length; i += 100) {
      const part = questions.slice(i, i + 100);
      const batch = this.db.batch();
      for (const { id, picture } of part) {
        batch.delete(this.db.doc(`questions/${id}`));
        if (picture) batch.delete(this.db.doc(`pictures/${picture}`));
      }
      this.addToBundles(batch, [], part);
      try {
        await inTime(batch.commit(), 60);
      } catch (error) {
        this.cache.clear(); // they may still have been deleted
        throw error;
      }
      const ids = new Set(part.map(({ id }) => id));
      for (const [code, saved] of this.cache) this.cache.set(code, saved.filter(({ id }) => !ids.has(id)));
      progress(i + part.length);
    }
  },

  /** Save a result if it beats this person's best. Returns whether it did. */
  async saveScore(subject, score, seconds) {
    await this.refreshUser(); // a teacher may have changed the batch during the quiz
    const ref = this.entries(subject, this.user.batch).doc(this.user.uid);
    const rank = score * 1000 + 600 - seconds;
    const best = await inTime(ref.get({ source: 'server' }));
    if (best.exists && best.data().rank >= rank) return false;
    await inTime(ref.set({ name: this.user.name, score, seconds, rank, updatedAt: now() }));
    return true;
  },

  /** The top 20, plus this person's own entry (null if they have none). */
  async leaderboard(subject, batch = this.user.batch) {
    const entries = this.entries(subject, batch);
    const [top, mine, details] = await inTime(Promise.all([
      entries.orderBy('rank', 'desc').limit(20).get({ source: 'server' }),
      entries.doc(this.user.uid).get({ source: 'server' }),
      batch ? this.db.doc(`batches/${batch}`).get({ source: 'server' }) : null,
    ]));
    return { top: top.docs.map((doc) => ({ uid: doc.id, ...doc.data() })), mine: mine.data() ?? null, batchName: details?.data()?.name ?? '' };
  },
};

function newestFirst(a, b) {
  return b.at - a.at;
}

/** A question from its own document. at is when it was last changed, in milliseconds. */
function fromDoc(doc) {
  const { updatedAt, ...question } = doc.data();
  return { id: doc.id, ...question, at: updatedAt.toMillis() };
}

/** When the newest of some documents was changed, or null if there are none. */
function latestTime(docs) {
  return docs.map((doc) => doc.data().updatedAt).reduce((a, b) => (a && a.valueOf() > b.valueOf() ? a : b), null);
}

/**
 * Changes to make to bundles, as a map from bundle id to its contents. Each
 * question is one piece of text in one of its subject's eight bundles, chosen
 * by its id, so a change only sends the questions that changed.
 */
function bundlesOf(questions, removed = []) {
  const bundles = new Map();
  const put = (subject, id, value) => {
    const bundle = `${subject}-${[...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 8}`;
    if (!bundles.has(bundle)) bundles.set(bundle, { subject, questions: {} });
    bundles.get(bundle).questions[id] = value;
  };
  for (const { id, subject } of removed) put(subject, id, firebase.firestore.FieldValue.delete());
  for (const { id, subject, chapter = '', type, question, options, answers, explanation, picture = '', at = Date.now() } of questions) {
    put(subject, id, JSON.stringify({ chapter, type, question, options, answers, explanation, ...(picture ? { picture } : {}), at }));
  }
  return bundles;
}

function now() {
  return firebase.firestore.FieldValue.serverTimestamp();
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = el('script', { src });
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.append(script);
  });
}

/** Firebase waits forever when offline, so give up in the end. */
function inTime(promise, seconds = 15) {
  let id;
  const limit = new Promise((_, reject) => {
    id = setTimeout(() => reject(Object.assign(new Error('Timed out'), { code: 'timeout' })), seconds * 1000);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(id));
}

function errorMessage(error) {
  console.warn(error);
  const messages = {
    'auth/email-already-in-use': 'That email already has an account. Log in instead.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/weak-password': 'Choose a longer password, with at least 6 characters.',
    'auth/password-does-not-meet-requirements': 'Choose a stronger password.',
    'auth/invalid-credential': 'That email and password don’t match an account.',
    'auth/invalid-login-credentials': 'That email and password don’t match an account.',
    'auth/user-not-found': 'That email and password don’t match an account.',
    'auth/wrong-password': 'That email and password don’t match an account.',
    'auth/user-disabled': 'This account has been turned off. Ask your teacher for help.',
    'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.',
    'auth/operation-not-allowed': 'Email sign-up isn’t turned on in Firebase yet. See the README.',
    timeout: 'That took too long. Your connection may be slow or off. Try again.',
    'resource-exhausted': 'Firebase’s free daily limit is used up. Try again tomorrow.',
    'permission-denied': 'Firebase refused this. Check that the rules in firestore.rules are published.',
  };
  if (error.code === 'permission-denied' && backend.user && !backend.user.teacher) {
    return 'Your account can’t do this right now. If it keeps happening, tell your teacher.';
  }
  return messages[error.code] ?? `That didn’t work. Check your connection, then try again.${error.code && error.code !== 'timeout' ? ` (${error.code})` : ''}`;
}
