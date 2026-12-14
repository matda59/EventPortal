'use strict';

const path    = require('path');
const fsp     = require('fs/promises');
const crypto  = require('crypto');
const express = require('express');
const db      = require('./db');
const { safeColor, safePublicPath, clientAddress } = require('./safe');

const admin = require('./admin');
const files = require('./files');
const guestbook = require('./guestbook');
const gallery = require('./gallery');
const rsvp = require('./rsvp');
const requests = require('./requests');

const app  = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');

const PUBLIC_DIR      = process.env.PORTAL_PUBLIC_DIR
  ? path.resolve(process.env.PORTAL_PUBLIC_DIR)
  : path.join(__dirname, '..', 'public');
const ADMIN_DIR       = path.join(__dirname, '..', 'admin');
const MUSIC_DIR       = path.join(PUBLIC_DIR, 'music');
const IMAGES_DIR      = path.join(PUBLIC_DIR, 'images');
const MAX_LEADERBOARD = 25;
const SESSION_TTL_MS  = 4 * 60 * 60 * 1000;
const NAME_MAX        = 30;

fsp.mkdir(IMAGES_DIR, { recursive: true }).catch(() => {});
fsp.mkdir(MUSIC_DIR,  { recursive: true }).catch(() => {});

// Keep trusting one proxy so req.secure still follows X-Forwarded-Proto.
// Rate limits use the socket address unless TRUST_PROXY=1, so a spoofed
// X-Forwarded-For header cannot skip them on a directly published port.
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "connect-src 'self'",
  ].join('; '));
  next();
});
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use('/api/admin', admin);
app.use(express.json({ limit: '16kb' }));

// ── Helpers ──────────────────────────────────────────────────────────────────

function uid(bytes = 10) { return crypto.randomBytes(bytes).toString('hex'); }

function parseJson(str, fallback) {
  if (!str) return fallback;
  try { return JSON.parse(str); } catch { return fallback; }
}

const THEME_PAIRS = [
  ['primaryRed', '--primary-red'],
  ['accentOrange', '--accent-orange'],
  ['highlightPink', '--highlight-pink'],
  ['bgEarth', '--bg-earth'],
  ['surfaceCard', '--surface-card'],
  ['textDark', '--text-dark'],
];

function normalizeTheme(raw) {
  const theme = (raw && typeof raw === 'object') ? raw : {};
  const out = {};
  for (const [camel, css] of THEME_PAIRS) {
    const val = safeColor(theme[camel] || theme[css]);
    if (val) {
      out[camel] = val;
      out[css] = val;
    }
  }
  return out;
}

function asText(value, max) {
  if (typeof value !== 'string') return '';
  return value.slice(0, max);
}

function presentEcard(raw) {
  const ecard = (raw && typeof raw === 'object') ? raw : {};
  const photos = Array.isArray(ecard.photos) ? ecard.photos : [];
  return {
    greeting: asText(ecard.greeting, 120),
    subGreeting: asText(ecard.subGreeting, 160),
    message: asText(ecard.message, 800),
    buttonText: asText(ecard.buttonText, 80),
    photos: photos.slice(0, 8).map((p) => ({
      src: safePublicPath(p && p.src) || '',
      caption: asText(p && p.caption, 80),
      size: Number.isFinite(Number(p && p.size)) ? Number(p.size) : 100,
    })).filter((p) => p.src),
    backgrounds: eventBackgrounds({ ecard_json: JSON.stringify({ backgrounds: ecard.backgrounds }) }),
  };
}

function eventBackgrounds(quiz) {
  const ecard = parseJson(quiz?.ecard_json, {});
  const list = [];
  const add = (value) => {
    const url = safePublicPath(value);
    if (url && !list.includes(url)) list.push(url);
  };
  if (Array.isArray(ecard.backgrounds)) ecard.backgrounds.forEach(add);
  add(quiz?.hero_image);
  return list;
}

function findEventBySlug(slug) {
  return db.prepare('SELECT * FROM events WHERE slug = ?').get(slug);
}

function findActiveEvent(slug) {
  return db.prepare("SELECT * FROM events WHERE slug = ? AND status = 'active'").get(slug);
}

function quizForEvent(eventId) {
  return db.prepare('SELECT * FROM quizzes WHERE event_id = ?').get(eventId);
}

function questionsForQuiz(quizId) {
  return db.prepare('SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order').all(quizId);
}

function presentQuestion(eventId, q) {
  return {
    id:          q.id,
    submittedBy: q.submitted_by,
    type:        q.question_type,
    question:    q.question,
    image:       safePublicPath(q.image_url),
    options:     parseJson(q.options_json, []),
    funFact:     q.fun_fact || null,
    audioClip:   files.presentClip(eventId, q.audio_clip || null),
  };
}

function ensureQuiz(event) {
  const existing = quizForEvent(event.id);
  if (existing) return existing;
  const id = uid();
  db.prepare(`
    INSERT INTO quizzes
      (id, event_id, title, subtitle, honoree, welcome_message, hero_image,
       audio_json, score_tiers_json, ecard_json, theme_json)
    VALUES (?, ?, ?, NULL, NULL, NULL, NULL, '{}', '[]', '{}', '{}')
  `).run(id, event.id, event.name || 'Quiz');
  return quizForEvent(event.id);
}

function cleanGuestQuestion(body) {
  const name = readPlayerName(body?.name);
  if (!name) return { error: 'Please enter your name.' };

  const question = typeof body?.question === 'string' ? body.question.trim().slice(0, 400) : '';
  if (!question) return { error: 'Write a question.' };

  let rawOptions = body?.options;
  if (typeof rawOptions === 'string') {
    try { rawOptions = JSON.parse(rawOptions); } catch { rawOptions = []; }
  }
  const raw = Array.isArray(rawOptions) ? rawOptions : [];
  const options = raw
    .map((option) => String(option ?? '').trim().slice(0, 120))
    .filter(Boolean);
  if (options.length < 2) return { error: 'Add at least two answers.' };
  if (options.length > 6) return { error: 'Use six answers or fewer.' };

  const correctIndex = Number(body?.correctIndex);
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
    return { error: 'Mark which answer is correct.' };
  }

  const funFact = typeof body?.funFact === 'string' ? body.funFact.trim().slice(0, 400) : '';
  return { name, question, options, correctIndex, funFact: funFact || null };
}

function fetchScores(eventId) {
  return db.prepare(`
    SELECT player_name, score, total_questions, created_at
    FROM score_submissions
    WHERE event_id = ?
    ORDER BY
      CASE WHEN total_questions > 0 THEN CAST(score AS REAL) / total_questions ELSE 0 END DESC,
      score DESC,
      created_at ASC
    LIMIT ?
  `).all(eventId, MAX_LEADERBOARD);
}

function rankAndFormat(rows) {
  return [...rows]
    .sort((a, b) => {
      const pA = a.total_questions ? a.score / a.total_questions : 0;
      const pB = b.total_questions ? b.score / b.total_questions : 0;
      if (pB !== pA) return pB - pA;
      if (b.score !== a.score) return b.score - a.score;
      return new Date(a.created_at) - new Date(b.created_at);
    })
    .slice(0, MAX_LEADERBOARD)
    .map((s) => ({
      name:           s.player_name,
      score:          s.score,
      totalQuestions: s.total_questions,
      timestamp:      new Date(s.created_at).getTime(),
    }));
}

function clientIp(req) {
  return clientAddress(req);
}

function rateLimit({ windowMs, max }) {
  const buckets = new Map();
  setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [ip, times] of buckets) {
      const next = times.filter((t) => t > cutoff);
      if (next.length) buckets.set(ip, next);
      else buckets.delete(ip);
    }
  }, Math.min(windowMs, 60_000)).unref();

  return function limit(req, res, next) {
    const ip = clientIp(req);
    const now = Date.now();
    const cutoff = now - windowMs;
    const times = (buckets.get(ip) || []).filter((t) => t > cutoff);
    if (times.length >= max) {
      const retrySec = Math.max(1, Math.ceil((times[0] + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
    }
    times.push(now);
    buckets.set(ip, times);
    next();
  };
}

const limitSessions = rateLimit({ windowMs: 10 * 60 * 1000, max: 80 });
const limitAnswers  = rateLimit({ windowMs: 10 * 60 * 1000, max: 240 });
const limitScores   = rateLimit({ windowMs: 10 * 60 * 1000, max: 60 });
const limitGuestbook = rateLimit({ windowMs: 10 * 60 * 1000, max: 30 });
const limitGallery = rateLimit({ windowMs: 10 * 60 * 1000, max: 20 });
const limitQuestions = rateLimit({ windowMs: 10 * 60 * 1000, max: 20 });
const limitRsvp = rateLimit({ windowMs: 10 * 60 * 1000, max: 30 });
const limitRequests = rateLimit({ windowMs: 10 * 60 * 1000, max: 20 });
const MAX_QUESTIONS = 80;

function rsvpEnabled(event) {
  return event.enable_rsvp == null ? true : !!event.enable_rsvp;
}

function musicEnabled(event) {
  return event.enable_music == null ? true : !!event.enable_music;
}

function presentSchedule(raw) {
  const list = parseJson(raw, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item && typeof item.title === 'string' && item.title.trim())
    .slice(0, 24)
    .map((item) => ({
      time: typeof item.time === 'string' ? item.time : '',
      title: String(item.title).slice(0, 80),
      note: typeof item.note === 'string' ? item.note.slice(0, 160) : '',
    }));
}

function readPlayerName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().slice(0, NAME_MAX);
  return name || null;
}

function sessionAgeMs(row) {
  const created = Date.parse(String(row.created_at || '').replace(' ', 'T') + 'Z');
  return Number.isFinite(created) ? Date.now() - created : Number.POSITIVE_INFINITY;
}

function isSessionExpired(row) {
  return sessionAgeMs(row) > SESSION_TTL_MS;
}

function getOpenSession(sessionId, eventId) {
  const session = db.prepare(
    'SELECT * FROM quiz_sessions WHERE id = ? AND event_id = ?'
  ).get(sessionId, eventId);
  if (!session) return { error: 'Quiz session not found.', status: 404 };
  if (isSessionExpired(session)) return { error: 'Quiz session expired. Start again.', status: 410 };
  return { session };
}

function safeMp3Name(value) {
  const base = path.basename(String(value || '').replace(/\\/g, '/'));
  if (!base || base.includes('..') || !/\.mp3$/i.test(base)) return null;
  return base;
}

function curatedPlaylistNames(quiz) {
  const audio = parseJson(quiz?.audio_json, {});
  const names = [];
  const seen = new Set();
  const add = (value) => {
    const name = safeMp3Name(value);
    if (!name) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };
  if (Array.isArray(audio.playlist)) audio.playlist.forEach(add);
  if (!names.length) return [];
  add(audio.backgroundMusic);
  return names;
}

function soundEffectNames(quiz) {
  const audio = parseJson(quiz?.audio_json, {});
  return [audio.correctSound, audio.wrongSound].map(safeMp3Name).filter(Boolean);
}

function presentAudio(eventId, audio) {
  const src = (audio && typeof audio === 'object') ? audio : {};
  const playlist = Array.isArray(src.playlist) ? src.playlist : [];
  return {
    backgroundMusic: files.presentClip(eventId, src.backgroundMusic || ''),
    correctSound: files.presentClip(eventId, src.correctSound || ''),
    wrongSound: files.presentClip(eventId, src.wrongSound || ''),
    playlist: playlist.map((name) => files.presentClip(eventId, name)).filter(Boolean),
  };
}

function listExistingMp3s(eventId, names) {
  const out = [];
  const seen = new Set();
  for (const name of names) {
    const url = files.resolveMp3Url(eventId, name);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

const insertAnswer = db.prepare(`
  INSERT INTO quiz_answers (session_id, question_id, selected_index, is_correct)
  VALUES (?, ?, ?, ?)
`);
const bumpSessionScore = db.prepare(`
  UPDATE quiz_sessions SET score = score + 1 WHERE id = ?
`);
const gradeAnswerTx = db.transaction((sessionId, questionId, selectedIndex, isCorrect) => {
  insertAnswer.run(sessionId, questionId, selectedIndex, isCorrect ? 1 : 0);
  if (isCorrect) bumpSessionScore.run(sessionId);
  return db.prepare('SELECT score, total_questions FROM quiz_sessions WHERE id = ?').get(sessionId);
});

const insertScore = db.prepare(`
  INSERT INTO score_submissions (id, event_id, player_name, score, total_questions, session_id)
  VALUES (?, ?, ?, ?, ?, ?)
`);
const markSubmitted = db.prepare('UPDATE quiz_sessions SET submitted = 1 WHERE id = ?');
const submitScoreTx = db.transaction((session) => {
  insertScore.run(
    uid(), session.event_id, session.player_name,
    session.score, session.total_questions, session.id,
  );
  markSubmitted.run(session.id);
});

// ── Public event config ───────────────────────────────────────────────────────
//
// Returns everything the quiz SPA needs: theme, ecard, questions, score tiers.
// correctIndex is omitted — the browser grades via POST /sessions/:id/answers.

app.get('/api/events/:slug/public-config', (req, res) => {
  try {
    const event = findEventBySlug(req.params.slug);
    if (!event) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    if (event.status === 'draft') {
      return res.status(403).json({
        error: 'This event is not activated yet.',
        code: 'not_activated',
        eventName: event.name,
        headerEmoji: event.header_emoji || '',
        enableMusic: event.enable_music == null ? true : !!event.enable_music,
      });
    }

    const quiz = quizForEvent(event.id);

    if (event.status === 'ended') {
      return res.json({
        meta: {
          title:          quiz?.title          ?? event.name,
          subtitle:       quiz?.subtitle       ?? null,
          honoree:        quiz?.honoree        ?? null,
          eventName:      event.name,
          description:    event.description || null,
          welcomeMessage: 'This event has ended. Thanks for celebrating with us.',
          heroImage:      safePublicPath(quiz?.hero_image),
          bgImage:        safePublicPath(quiz?.hero_image),
          bgImages:       eventBackgrounds(quiz),
          occasionType:   event.occasion_type  || null,
          headerEmoji:    event.header_emoji   || null,
          venue:          event.venue || null,
          startTime:      event.start_time || null,
          schedule:       [],
          theme:          normalizeTheme(parseJson(event.theme_json || quiz?.theme_json, {})),
        },
        ecard:      {},
        audio:      {},
        scoreTiers: [],
        questions:  [],
        flags: {
          enableQuiz:        false,
          enableLeaderboard: false,
          enableGallery:     false,
          enableMusic:       false,
          enableGuestbook:   false,
          enableRsvp:        false,
          status:            'ended',
        },
      });
    }

    const questions = quiz ? questionsForQuiz(quiz.id) : [];

    res.json({
      meta: {
        title:          quiz?.title          ?? event.name,
        subtitle:       quiz?.subtitle       ?? null,
        honoree:        quiz?.honoree        ?? null,
        eventName:      event.name,
        description:    event.description || null,
        eventDate:      event.event_date  || null,
        welcomeMessage: quiz?.welcome_message ?? null,
        heroImage:      safePublicPath(quiz?.hero_image),
        bgImage:        safePublicPath(quiz?.hero_image),
        bgImages:       eventBackgrounds(quiz),
        occasionType:   event.occasion_type  || null,
        headerEmoji:    event.header_emoji   || null,
        venue:          event.venue || null,
        startTime:      event.start_time || null,
        schedule:       presentSchedule(event.schedule_json),
        theme:          normalizeTheme(parseJson(event.theme_json || quiz?.theme_json, {})),
      },
      ecard:      presentEcard(parseJson(quiz?.ecard_json, {})),
      audio:      presentAudio(event.id, parseJson(quiz?.audio_json, {})),
      scoreTiers: parseJson(quiz?.score_tiers_json, []),
      questions:  event.enable_quiz ? questions.map((q) => presentQuestion(event.id, q)) : [],
      flags: {
        enableQuiz:        !!event.enable_quiz,
        enableLeaderboard: !!event.enable_leaderboard,
        enableGallery:     event.enable_gallery == null ? true : !!event.enable_gallery,
        enableMusic:       event.enable_music == null ? true : !!event.enable_music,
        enableGuestbook:   !!event.enable_guestbook,
        enableRsvp:        rsvpEnabled(event),
        status:            'active',
      },
    });
  } catch (err) {
    console.error('GET public-config:', err);
    res.status(500).json({ error: 'Unable to load event config.' });
  }
});

// ── Guest questions ───────────────────────────────────────────────────────────

app.get('/api/events/:slug/questions', (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!event.enable_quiz) return res.status(403).json({ error: 'Quiz is not enabled for this event.' });
    const quiz = quizForEvent(event.id);
    const questions = quiz ? questionsForQuiz(quiz.id) : [];
    res.json({ questions: questions.map((q) => presentQuestion(event.id, q)) });
  } catch (err) {
    console.error('GET questions:', err);
    res.status(500).json({ error: 'Unable to read quiz questions.' });
  }
});

const QUESTION_PHOTO_MAX = 8 * 1024 * 1024;

app.post('/api/events/:slug/questions', limitQuestions, async (req, res) => {
  let written = null;
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!event.enable_quiz) return res.status(403).json({ error: 'Quiz is not enabled for this event.' });

    let body = req.body || {};
    let photo = null;
    const contentType = String(req.headers['content-type'] || '');
    if (/multipart\/form-data/i.test(contentType)) {
      const raw = await files.readLimited(req, QUESTION_PHOTO_MAX, 'Photo must be under 8 MB.');
      const uploaded = files.parseMultipartFile(raw, contentType, { allowMissing: true });
      body = uploaded.fields || {};
      if (uploaded.buffer && uploaded.buffer.length) photo = uploaded.buffer;
    }

    const parsed = cleanGuestQuestion(body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    let imageUrl = null;
    if (photo) {
      const ext = files.sniffImageExt(photo);
      if (!ext) return res.status(400).json({ error: 'Photo must be a jpg, png, gif, or webp.' });
      const dir = files.eventMediaDir('image', event.id);
      if (!dir) return res.status(400).json({ error: 'Invalid event.' });
      const photoDir = path.join(dir, 'questions');
      await fsp.mkdir(photoDir, { recursive: true });
      const filename = `question-${uid()}${ext}`;
      written = path.join(photoDir, filename);
      await fsp.writeFile(written, photo);
      imageUrl = `/images/${event.id}/questions/${filename}`;
    }

    const quiz = ensureQuiz(event);
    const id = uid();
    const insertQuestion = db.transaction(() => {
      const count = db.prepare(
        'SELECT COUNT(*) AS n FROM quiz_questions WHERE quiz_id = ?'
      ).get(quiz.id).n;
      if (count >= MAX_QUESTIONS) {
        const err = new Error('This quiz is full.');
        err.status = 400;
        throw err;
      }
      const max = db.prepare(
        'SELECT COALESCE(MAX(sort_order), -1) AS n FROM quiz_questions WHERE quiz_id = ?'
      ).get(quiz.id).n;
      db.prepare(`
        INSERT INTO quiz_questions
          (id, quiz_id, sort_order, submitted_by, question_type, question,
           image_url, options_json, correct_index, fun_fact, audio_clip)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      `).run(
        id, quiz.id, max + 1, parsed.name, imageUrl ? 'photo' : 'text', parsed.question,
        imageUrl, JSON.stringify(parsed.options), parsed.correctIndex, parsed.funFact,
      );
    });
    insertQuestion();
    written = null;
    db.prepare("UPDATE events SET updated_at = datetime('now') WHERE id = ?").run(event.id);

    const questions = questionsForQuiz(quiz.id);
    const added = questions.find((q) => q.id === id);
    res.status(201).json({
      question: presentQuestion(event.id, added),
      questions: questions.map((q) => presentQuestion(event.id, q)),
    });
  } catch (err) {
    if (written) await fsp.unlink(written).catch(() => {});
    const status = err.status || 500;
    if (status >= 500) console.error('POST questions:', err);
    const message = status >= 500 ? 'Unable to save question.' : (err.message || 'Unable to save question.');
    res.status(status).json({ error: message });
  }
});

// ── Quiz session: start ───────────────────────────────────────────────────────

app.post('/api/events/:slug/sessions', limitSessions, (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!event.enable_quiz) return res.status(403).json({ error: 'Quiz is not enabled for this event.' });

    const name = readPlayerName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'A valid name is required.' });

    const quiz = quizForEvent(event.id);
    const questions = quiz ? questionsForQuiz(quiz.id) : [];
    if (!questions.length) return res.status(400).json({ error: 'This quiz has no questions yet.' });

    const id = uid(18);
    db.prepare(`
      INSERT INTO quiz_sessions
        (id, event_id, player_name, question_ids_json, score, total_questions)
      VALUES (?, ?, ?, ?, 0, ?)
    `).run(id, event.id, name, JSON.stringify(questions.map((q) => q.id)), questions.length);

    res.status(201).json({
      sessionId: id,
      totalQuestions: questions.length,
      questions: questions.map((q) => presentQuestion(event.id, q)),
    });
  } catch (err) {
    console.error('POST sessions:', err);
    res.status(500).json({ error: 'Unable to start quiz.' });
  }
});

// ── Quiz session: grade one answer ────────────────────────────────────────────

app.post('/api/events/:slug/sessions/:id/answers', limitAnswers, (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });

    const opened = getOpenSession(req.params.id, event.id);
    if (opened.error) return res.status(opened.status).json({ error: opened.error });
    const session = opened.session;
    if (session.submitted) {
      return res.status(409).json({ error: 'This quiz has already been submitted.' });
    }

    const questionId = typeof req.body?.questionId === 'string' ? req.body.questionId : '';
    const selectedIndex = Number(req.body?.selectedIndex);
    if (!questionId) return res.status(400).json({ error: 'questionId is required.' });
    if (!Number.isInteger(selectedIndex) || selectedIndex < 0) {
      return res.status(400).json({ error: 'selectedIndex must be a non-negative integer.' });
    }

    const allowedIds = parseJson(session.question_ids_json, []);
    if (!allowedIds.includes(questionId)) {
      return res.status(400).json({ error: 'Question is not part of this quiz session.' });
    }

    const question = db.prepare(`
      SELECT qq.* FROM quiz_questions qq
      JOIN quizzes qz ON qz.id = qq.quiz_id
      WHERE qq.id = ? AND qz.event_id = ?
    `).get(questionId, event.id);
    if (!question) return res.status(400).json({ error: 'Question not found.' });

    const options = parseJson(question.options_json, []);
    if (selectedIndex >= options.length) {
      return res.status(400).json({ error: 'selectedIndex is out of range.' });
    }

    const existing = db.prepare(
      'SELECT selected_index, is_correct FROM quiz_answers WHERE session_id = ? AND question_id = ?'
    ).get(session.id, questionId);

    if (existing) {
      return res.json({
        correct:      !!existing.is_correct,
        correctIndex: question.correct_index,
        score:        session.score,
        totalQuestions: session.total_questions,
      });
    }

    const isCorrect = selectedIndex === question.correct_index;
    let updated;
    try {
      updated = gradeAnswerTx(session.id, questionId, selectedIndex, isCorrect);
    } catch (err) {
      if (!err || !String(err.code || '').startsWith('SQLITE_CONSTRAINT')) throw err;
      const again = db.prepare(
        'SELECT is_correct FROM quiz_answers WHERE session_id = ? AND question_id = ?'
      ).get(session.id, questionId);
      updated = db.prepare('SELECT score, total_questions FROM quiz_sessions WHERE id = ?').get(session.id);
      return res.json({
        correct:        !!(again && again.is_correct),
        correctIndex:   question.correct_index,
        score:          updated.score,
        totalQuestions: updated.total_questions,
      });
    }
    res.json({
      correct:        isCorrect,
      correctIndex:   question.correct_index,
      score:          updated.score,
      totalQuestions: updated.total_questions,
    });
  } catch (err) {
    console.error('POST answers:', err);
    res.status(500).json({ error: 'Unable to grade answer.' });
  }
});

// ── Leaderboard: GET ──────────────────────────────────────────────────────────

app.get('/api/events/:slug/scores', (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event)                    return res.status(404).json({ error: 'Event not found.' });
    if (!event.enable_leaderboard) return res.status(403).json({ error: 'Leaderboard not enabled.' });
    res.json(rankAndFormat(fetchScores(event.id)));
  } catch (err) {
    console.error('GET scores:', err);
    res.status(500).json({ error: 'Unable to read scores.' });
  }
});

// ── Leaderboard: POST (session-bound, server-graded) ──────────────────────────

app.post('/api/events/:slug/scores', limitScores, (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event)                    return res.status(404).json({ error: 'Event not found.' });
    if (!event.enable_leaderboard) return res.status(403).json({ error: 'Leaderboard not enabled.' });

    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    if (!sessionId) return res.status(400).json({ error: 'sessionId is required.' });

    const opened = getOpenSession(sessionId, event.id);
    if (opened.error) return res.status(opened.status).json({ error: opened.error });
    const session = opened.session;

    if (session.submitted) {
      return res.json(rankAndFormat(fetchScores(event.id)));
    }

    const answered = db.prepare(
      'SELECT COUNT(*) AS n FROM quiz_answers WHERE session_id = ?'
    ).get(session.id).n;
    if (answered !== session.total_questions) {
      return res.status(400).json({ error: 'Finish every question before submitting a score.' });
    }

    try {
      submitScoreTx(session);
    } catch (err) {
      if (err && String(err.code || '').startsWith('SQLITE_CONSTRAINT')) {
        return res.json(rankAndFormat(fetchScores(event.id)));
      }
      throw err;
    }

    res.status(201).json(rankAndFormat(fetchScores(event.id)));
  } catch (err) {
    console.error('POST scores:', err);
    res.status(500).json({ error: 'Unable to save score.' });
  }
});

// ── Music listing (event-scoped) ──────────────────────────────────────────────

app.get('/api/events/:slug/music', async (req, res) => {
  try {
    const event = findEventBySlug(req.params.slug);
    if (!event || event.status === 'ended') return res.status(404).json({ error: 'Event not found.' });
    if (event.enable_music === 0) return res.json([]);
    const quiz = quizForEvent(event.id);
    const curated = listExistingMp3s(event.id, curatedPlaylistNames(quiz));
    if (curated.length) return res.json(curated.map((url) => safePublicPath(url)).filter(Boolean));

    const uploaded = await files.listMedia(
      files.eventMediaDir('music', event.id),
      `/music/${event.id}`,
      /\.mp3$/i,
    );
    const effects = new Set(soundEffectNames(quiz).map((name) => name.toLowerCase()));
    const songs = uploaded.filter((file) => !effects.has(file.name.toLowerCase()));
    const tracks = (songs.length ? songs : uploaded)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    res.json(tracks.map((file) => safePublicPath(file.url)).filter(Boolean));
  } catch (err) {
    console.error('GET music:', err);
    res.json([]);
  }
});

const GUESTBOOK_MSG_MAX = 280;

app.get('/api/events/:slug/guestbook', (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!event.enable_guestbook) return res.status(403).json({ error: 'Guest book is not enabled.' });
    res.json({ entries: guestbook.serialize(guestbook.list(event.id), event.id) });
  } catch (err) {
    console.error('GET guestbook:', err);
    res.status(500).json({ error: 'Unable to read guest book.' });
  }
});

function galleryEnabled(event) {
  return event.enable_gallery == null ? true : !!event.enable_gallery;
}

function hostGalleryItems(event) {
  const quiz = quizForEvent(event.id);
  const ecard = parseJson(quiz?.ecard_json, {});
  const photos = Array.isArray(ecard.photos) ? ecard.photos : [];
  return photos.filter((p) => p && p.src).map((p) => ({
    src: safePublicPath(p.src),
    caption: p.caption || '',
    name: '',
    guest: false,
  }));
}

async function galleryPayload(event) {
  const guests = [];
  const seen = new Set();
  const dir = files.eventMediaDir('image', event.id);
  let onDisk = new Set();
  if (dir) {
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      onDisk = new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
    } catch {
      onDisk = new Set();
    }
  }
  for (const row of gallery.list(event.id)) {
    const name = files.safeFileName(row.filename);
    if (!name || !files.IMAGE_RE.test(name) || !onDisk.has(name)) continue;
    const src = `/images/${event.id}/${encodeURIComponent(name)}`;
    seen.add(src);
    guests.push({
      src,
      caption: row.caption || '',
      name: row.guest_name || '',
      guest: true,
    });
  }
  const hosts = hostGalleryItems(event).filter((item) => item.src && !seen.has(item.src));
  return { items: guests.concat(hosts) };
}

app.get('/api/events/:slug/gallery', async (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!galleryEnabled(event)) return res.status(403).json({ error: 'Gallery is not enabled.' });
    res.json(await galleryPayload(event));
  } catch (err) {
    console.error('GET gallery:', err);
    res.status(500).json({ error: 'Unable to read gallery.' });
  }
});

app.post('/api/events/:slug/gallery', limitGallery, async (req, res) => {
  let written = null;
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!galleryEnabled(event)) return res.status(403).json({ error: 'Gallery is not enabled.' });
    if (gallery.count(event.id) >= gallery.MAX_ENTRIES) {
      return res.status(400).json({ error: 'This gallery is full.' });
    }

    const raw = await files.readLimited(req, 25 * 1024 * 1024);
    const parsed = files.parseMultipartFile(raw, req.headers['content-type']);
    const name = readPlayerName(parsed.fields && parsed.fields.name);
    if (!name) return res.status(400).json({ error: 'Please enter your name.' });
    const caption = typeof parsed.fields?.caption === 'string'
      ? parsed.fields.caption.trim().slice(0, 80)
      : '';
    const claimed = path.extname(parsed.filename).toLowerCase();
    const ext = files.acceptedUpload(parsed.buffer, 'media', claimed);
    if (!ext) {
      return res.status(400).json({ error: 'Photos and videos must be jpg, png, gif, webp, mp4, or webm.' });
    }
    parsed.filename = `${path.basename(parsed.filename, path.extname(parsed.filename))}${ext}`;

    const dir = files.eventMediaDir('image', event.id);
    if (!dir) return res.status(400).json({ error: 'Invalid event.' });
    await fsp.mkdir(dir, { recursive: true });
    const filename = files.uniqueFilename(dir, parsed.filename);
    written = path.join(dir, filename);
    await fsp.writeFile(written, parsed.buffer);
    gallery.add(uid(), event.id, name, caption, filename);
    written = null;
    res.status(201).json(await galleryPayload(event));
  } catch (err) {
    if (written) await fsp.unlink(written).catch(() => {});
    const status = err.status || 500;
    if (status >= 500) console.error('POST gallery:', err);
    const message = status >= 500 ? 'Unable to save gallery upload.' : (err.message || 'Upload failed.');
    res.status(status).json({ error: message });
  }
});

const AVATAR_MAX_BYTES = 400 * 1024;

async function storeAvatarUpload(eventId, buffer) {
  const ext = files.sniffImageExt(buffer);
  if (!ext) {
    const err = new Error('Emoticon must be a png, jpg, gif, or webp.');
    err.status = 400;
    throw err;
  }
  const dir = files.eventMediaDir('image', eventId);
  if (!dir) {
    const err = new Error('Invalid event.');
    err.status = 400;
    throw err;
  }
  const avatarDir = path.join(dir, 'avatars');
  await fsp.mkdir(avatarDir, { recursive: true });
  const filename = `avatar-${uid()}${ext}`;
  await fsp.writeFile(path.join(avatarDir, filename), buffer);
  return `/images/${eventId}/avatars/${filename}`;
}

app.post('/api/events/:slug/guestbook', limitGuestbook, async (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!event.enable_guestbook) return res.status(403).json({ error: 'Guest book is not enabled.' });

    let name;
    let message;
    let avatar = '';
    const type = String(req.headers['content-type'] || '');
    if (/multipart\/form-data/i.test(type)) {
      const raw = await files.readLimited(req, AVATAR_MAX_BYTES, 'Emoticon must be under 400 KB.');
      const parsed = files.parseMultipartFile(raw, type);
      name = readPlayerName(parsed.fields && parsed.fields.name);
      message = typeof parsed.fields?.message === 'string'
        ? parsed.fields.message.trim().slice(0, GUESTBOOK_MSG_MAX)
        : '';
      avatar = await storeAvatarUpload(event.id, parsed.buffer);
    } else {
      name = readPlayerName(req.body?.name);
      message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, GUESTBOOK_MSG_MAX) : '';
      avatar = guestbook.cleanAvatar(req.body?.avatar, event.id);
    }
    if (!name) return res.status(400).json({ error: 'Please enter your name.' });
    if (!message) return res.status(400).json({ error: 'Please write a short message.' });

    guestbook.add(uid(), event.id, name, message, avatar);
    res.status(201).json({ entries: guestbook.serialize(guestbook.list(event.id), event.id) });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('POST guestbook:', err);
    const message = status >= 500 ? 'Unable to save guest book entry.' : (err.message || 'Could not save your message.');
    res.status(status).json({ error: message });
  }
});

app.get('/api/events/:slug/rsvp', (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!rsvpEnabled(event)) return res.status(403).json({ error: 'RSVP is not enabled.' });
    res.json(rsvp.publicPayload(event.id));
  } catch (err) {
    console.error('GET rsvp:', err);
    res.status(500).json({ error: 'Unable to read RSVPs.' });
  }
});

app.post('/api/events/:slug/rsvp', limitRsvp, (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!rsvpEnabled(event)) return res.status(403).json({ error: 'RSVP is not enabled.' });

    const name = readPlayerName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Please enter your name.' });
    const status = String(req.body?.status || '').trim();
    if (!rsvp.STATUSES.has(status)) {
      return res.status(400).json({ error: 'Choose whether you can come.' });
    }
    let partySize = Number(req.body?.partySize);
    if (status === 'no') partySize = 0;
    else if (!Number.isInteger(partySize) || partySize < 1 || partySize > 10) {
      return res.status(400).json({ error: 'Say how many people are coming, from 1 to 10.' });
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '';
    const saved = rsvp.save(uid(), event.id, name, status, partySize, note);
    const payload = rsvp.publicPayload(event.id);
    payload.updated = saved.updated;
    res.status(saved.updated ? 200 : 201).json(payload);
  } catch (err) {
    console.error('POST rsvp:', err);
    res.status(500).json({ error: 'Unable to save RSVP.' });
  }
});

app.get('/api/events/:slug/requests', (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!musicEnabled(event)) return res.status(403).json({ error: 'Music is not enabled.' });
    res.json({ requests: requests.list(event.id).map(requests.serialize) });
  } catch (err) {
    console.error('GET requests:', err);
    res.status(500).json({ error: 'Unable to read song requests.' });
  }
});

app.post('/api/events/:slug/requests', limitRequests, (req, res) => {
  try {
    const event = findActiveEvent(req.params.slug);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (!musicEnabled(event)) return res.status(403).json({ error: 'Music is not enabled.' });
    const name = readPlayerName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Please enter your name.' });
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
    if (!title) return res.status(400).json({ error: 'Name the song you want to hear.' });
    if (requests.count(event.id) >= requests.MAX_REQUESTS) {
      return res.status(400).json({ error: 'This event already has plenty of requests.' });
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 160) : '';
    requests.add(uid(), event.id, name, title, note);
    res.status(201).json({ requests: requests.list(event.id).map(requests.serialize) });
  } catch (err) {
    console.error('POST requests:', err);
    res.status(500).json({ error: 'Unable to save that request.' });
  }
});

app.get('/api/music', (_req, res) => {
  res.status(404).json({ error: 'Use /api/events/:slug/music' });
});

const GIT_SHA = process.env.GIT_SHA || 'dev';
const ASSET_V = GIT_SHA.slice(0, 7);

app.get('/api/version', (_req, res) => {
  res.json({ name: 'event-portal', sha: GIT_SHA });
});

async function sendHtml(file, req, res) {
  try {
    let html = await fsp.readFile(file, 'utf8');
    html = html.replace(/(href|src)="([^"]+\.(?:css|js))"/g, `$1="$2?v=${ASSET_V}"`);
    res.type('html').send(html);
  } catch (err) {
    console.error('sendHtml:', err);
    res.status(500).type('text').send('Unable to load page.');
  }
}

function noCacheAssets(_req, res, next) {
  res.setHeader('Cache-Control', 'no-cache');
  next();
}

// ── Static files ──────────────────────────────────────────────────────────────
// index:false so public/index.html is not served at /. The quiz SPA is /e/:slug only.

app.use(express.static(PUBLIC_DIR, {
  index: false,
  setHeaders(res, filePath) {
    if (/\.(js|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  },
}));

app.get('/e/:slug', (req, res) => sendHtml(path.join(PUBLIC_DIR, 'index.html'), req, res));

app.use('/admin', noCacheAssets, express.static(ADMIN_DIR, {
  index: false,
  setHeaders(res, filePath) {
    if (/\.(js|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.get(/^\/admin(\/.*)?$/, (req, res) => sendHtml(path.join(ADMIN_DIR, 'index.html'), req, res));

app.get('/', (_req, res) => res.redirect(302, '/admin'));

// Catch-all API 404
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err.status || err.statusCode) || 500;
  if (status >= 500) console.error(err);
  if (err.type === 'entity.too.large' || status === 413) {
    return res.status(413).json({ error: 'Request is too large.' });
  }
  if (status === 400) return res.status(400).json({ error: 'Request could not be read.' });
  return res.status(500).json({ error: 'Something went wrong.' });
});

module.exports = app;

// ── Boot ──────────────────────────────────────────────────────────────────────

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Event portal running → http://localhost:${PORT}`);
    console.log(`  Admin dashboard    → http://localhost:${PORT}/admin`);
    console.log(`  Public quiz        → http://localhost:${PORT}/e/<slug>`);
    console.log(`  Build              → ${GIT_SHA}`);
    if (!process.env.ADMIN_TOKEN || process.env.ADMIN_TOKEN.length < 8) {
      console.warn('  ADMIN_TOKEN is not set — /admin login will be unavailable.');
    }
  });
}
