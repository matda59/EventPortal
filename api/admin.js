'use strict';

/**
 * Admin API — cookie-gated CRUD + media uploads into the Docker volumes.
 * Mounted at /api/admin. Public quiz routes stay read-only without a token.
 */

const path    = require('path');
const fs      = require('fs');
const fsp     = require('fs/promises');
const crypto  = require('crypto');
const express = require('express');
const QRCode    = require('qrcode');
const db        = require('./db');
const files     = require('./files');
const { safeEqual, safeColor, safePublicPath, clientAddress } = require('./safe');
const guestbook = require('./guestbook');
const gallery   = require('./gallery');
const rsvp      = require('./rsvp');
const requests  = require('./requests');

const COOKIE      = 'ep_admin';
const COOKIE_MAX  = 60 * 60 * 24 * 14;
const SLUG_RE     = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STATUSES    = new Set(['active', 'draft', 'ended']);
const MAX_UPLOAD  = 25 * 1024 * 1024;
const MAX_QUESTIONS = 80;

const router = express.Router();
router.use(express.json({ limit: '1mb' }));

function uid() { return crypto.randomBytes(10).toString('hex'); }

function parseJson(str, fallback) {
  if (!str) return fallback;
  try { return JSON.parse(str); } catch { return fallback; }
}

function adminToken() {
  const t = process.env.ADMIN_TOKEN;
  return (typeof t === 'string' && t.length >= 8) ? t : null;
}

function signCookie(token) {
  return crypto.createHmac('sha256', token).update('event-portal-admin-v1').digest('hex');
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx < 1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function cookieHeader(value, maxAge, req) {
  const secure = req && req.secure ? '; Secure' : '';
  return `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

const loginAttempts = new Map();
function limitLogin(req, res, next) {
  const ip = clientAddress(req);
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const times = (loginAttempts.get(ip) || []).filter((t) => t > now - windowMs);
  loginAttempts.set(ip, times);
  if (times.length >= 12) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Too many login attempts. Please wait a moment.' });
  }
  res.locals.noteLoginFailure = () => {
    times.push(Date.now());
    loginAttempts.set(ip, times);
  };
  next();
}

function requireSameSite(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const host = req.headers.host;
  const source = req.headers.origin || req.headers.referer || req.headers.referrer;
  if (!host) return res.status(403).json({ error: 'Cross-site request blocked.' });
  if (!source) return next();
  try {
    if (new URL(source).host === host) return next();
  } catch { /* fall through */ }
  return res.status(403).json({ error: 'Cross-site request blocked.' });
}

function isAuthed(req) {
  const token = adminToken();
  if (!token) return false;
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return safeEqual(auth.slice(7), token);
  const cookie = parseCookies(req)[COOKIE];
  return Boolean(cookie && safeEqual(cookie, signCookie(token)));
}

function requireAuth(req, res, next) {
  if (isAuthed(req)) return next();
  res.status(401).json({ error: 'Authentication required.' });
}

function touchEvent(eventId) {
  db.prepare("UPDATE events SET updated_at = datetime('now') WHERE id = ?").run(eventId);
}

function eventById(id) {
  return db.prepare('SELECT * FROM events WHERE id = ?').get(id);
}

function quizByEvent(eventId) {
  return db.prepare('SELECT * FROM quizzes WHERE event_id = ?').get(eventId);
}

function serializeEvent(row, extras = {}) {
  return {
    id:                row.id,
    slug:              row.slug,
    name:              row.name,
    description:       row.description || '',
    occasionType:      row.occasion_type,
    eventDate:         row.event_date,
    status:            row.status,
    themePreset:       row.theme_preset,
    theme:             readTheme(parseJson(row.theme_json, {})),
    headerEmoji:       row.header_emoji,
    enableQuiz:        !!row.enable_quiz,
    enableLeaderboard: !!row.enable_leaderboard,
    enableGallery:     row.enable_gallery == null ? true : !!row.enable_gallery,
    enableMusic:       row.enable_music == null ? true : !!row.enable_music,
    enableGuestbook:   !!row.enable_guestbook,
    enableRsvp:        row.enable_rsvp == null ? true : !!row.enable_rsvp,
    venue:             row.venue || '',
    startTime:         row.start_time || '',
    schedule:          parseJson(row.schedule_json, []),
    createdAt:         row.created_at,
    updatedAt:         row.updated_at,
    ...extras,
  };
}

function serializeQuiz(row) {
  if (!row) return null;
  return {
    id:              row.id,
    eventId:         row.event_id,
    title:           row.title,
    subtitle:        row.subtitle,
    honoree:         row.honoree,
    welcomeMessage:  row.welcome_message,
    heroImage:       row.hero_image,
    audio:           parseJson(row.audio_json, {}),
    scoreTiers:      parseJson(row.score_tiers_json, []),
    ecard:           parseJson(row.ecard_json, {}),
    theme:           parseJson(row.theme_json, {}),
  };
}

function serializeQuestion(row) {
  return {
    id:           row.id,
    quizId:       row.quiz_id,
    sortOrder:    row.sort_order,
    submittedBy:  row.submitted_by,
    type:         row.question_type,
    question:     row.question,
    image:        row.image_url,
    options:      parseJson(row.options_json, []),
    correctIndex: row.correct_index,
    funFact:      row.fun_fact,
    audioClip:    row.audio_clip,
  };
}

function readSlug(value) {
  const slug = String(value || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug) || slug.length < 2 || slug.length > 64) {
    return { error: 'Slug must be 2–64 characters of lowercase letters, numbers, and hyphens.' };
  }
  return { slug };
}

function readStatus(value, fallback) {
  const status = String(value || fallback || 'draft').trim();
  if (!STATUSES.has(status)) return { error: 'Status must be active, draft, or ended.' };
  return { status };
}

function readTheme(value) {
  if (value == null || value === '') return {};
  if (typeof value !== 'object' || Array.isArray(value)) return {};
  const aliases = {
    primaryRed: 'primaryRed',
    accentOrange: 'accentOrange',
    highlightPink: 'highlightPink',
    bgEarth: 'bgEarth',
    surfaceCard: 'surfaceCard',
    textDark: 'textDark',
    '--primary-red': 'primaryRed',
    '--accent-orange': 'accentOrange',
    '--highlight-pink': 'highlightPink',
    '--bg-earth': 'bgEarth',
    '--surface-card': 'surfaceCard',
    '--text-dark': 'textDark',
  };
  const out = {};
  for (const [key, raw] of Object.entries(value)) {
    const dest = aliases[key];
    const color = dest && typeof raw === 'string' ? safeColor(raw) : null;
    if (color) out[dest] = color;
  }
  return out;
}

function str(value, max, fallback = null) {
  if (value == null) return fallback;
  const s = String(value).trim();
  if (!s) return fallback;
  return s.slice(0, max);
}

function cleanSchedule(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const title = str(item && item.title, 80, '');
    if (!title) continue;
    const time = str(item && item.time, 8, '');
    out.push({
      time: /^\d{2}:\d{2}$/.test(time || '') ? time : '',
      title,
      note: str(item && item.note, 160, '') || '',
    });
    if (out.length >= 24) break;
  }
  return out;
}

function ensureQuiz(eventId, title) {
  const existing = quizByEvent(eventId);
  if (existing) return existing;
  const id = uid();
  db.prepare(`
    INSERT INTO quizzes
      (id, event_id, title, subtitle, honoree, welcome_message, hero_image,
       audio_json, score_tiers_json, ecard_json, theme_json)
    VALUES (?, ?, ?, NULL, NULL, NULL, NULL, '{}', '[]', '{}', '{}')
  `).run(id, eventId, title || 'Quiz');
  return quizByEvent(eventId);
}

function photoSize(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 100;
  return Math.min(200, Math.max(60, Math.round(n)));
}

function cleanPhoto(p) {
  return {
    src:     safePublicPath(str(p?.src, 240, '')) || '',
    caption: str(p?.caption, 80, ''),
    size:    photoSize(p?.size),
  };
}

function cleanPhotos(list) {
  if (!Array.isArray(list)) return null;
  return list.slice(0, 8).map(cleanPhoto).filter((p) => p.src || p.caption);
}

function cleanBackgrounds(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const src = safePublicPath(str(typeof item === 'string' ? item : (item && item.src), 240, ''));
    if (!src || src.startsWith('blob:') || seen.has(src)) continue;
    seen.add(src);
    out.push(src);
    if (out.length >= 8) break;
  }
  return out;
}

function applyQuizLook(eventId, body) {
  if (!body || (body.photos === undefined && body.bgImage === undefined && body.heroImage === undefined && body.bgImages === undefined)) {
    return quizByEvent(eventId);
  }
  const quiz = ensureQuiz(eventId);
  const ecard = parseJson(quiz.ecard_json, {});
  const photos = cleanPhotos(body.photos);
  if (photos) ecard.photos = photos;
  let backgrounds;
  if (Array.isArray(body.bgImages)) backgrounds = cleanBackgrounds(body.bgImages);
  else if (body.bgImage !== undefined || body.heroImage !== undefined) {
    const bg = body.bgImage !== undefined ? body.bgImage : body.heroImage;
    backgrounds = cleanBackgrounds(bg ? [bg] : []);
  }
  if (backgrounds) ecard.backgrounds = backgrounds;
  const hero = backgrounds ? (backgrounds[0] || null) : quiz.hero_image;
  db.prepare('UPDATE quizzes SET hero_image = ?, ecard_json = ? WHERE id = ?')
    .run(hero, JSON.stringify(ecard), quiz.id);
  return quizByEvent(eventId);
}

// ── Auth ─────────────────────────────────────────────────────────────────────

router.use(requireSameSite);

router.post('/login', limitLogin, (req, res) => {
  const token = adminToken();
  if (!token) {
    return res.status(503).json({ error: 'ADMIN_TOKEN is not set on the server (minimum 8 characters).' });
  }
  const given = typeof req.body?.token === 'string' ? req.body.token : '';
  if (!safeEqual(given, token)) {
    if (res.locals.noteLoginFailure) res.locals.noteLoginFailure();
    return res.status(401).json({ error: 'Invalid admin token.' });
  }
  res.setHeader('Set-Cookie', cookieHeader(signCookie(token), COOKIE_MAX, req));
  res.json({ ok: true });
});

router.post('/logout', (req, res) => {
  res.setHeader('Set-Cookie', cookieHeader('', 0, req));
  res.json({ ok: true });
});

router.get('/session', requireAuth, (_req, res) => {
  res.json({ ok: true });
});

router.use(requireAuth);

// ── Events ───────────────────────────────────────────────────────────────────

router.get('/events', (_req, res) => {
  const rows = db.prepare(`
    SELECT e.*,
      (SELECT COUNT(*) FROM quizzes q
         JOIN quiz_questions qq ON qq.quiz_id = q.id
        WHERE q.event_id = e.id) AS question_count,
      (SELECT COUNT(*) FROM score_submissions s WHERE s.event_id = e.id) AS score_count,
      (SELECT COUNT(*) FROM guestbook_entries g WHERE g.event_id = e.id) AS guestbook_count
    FROM events e
    ORDER BY e.updated_at DESC
  `).all();
  res.json(rows.map((row) => serializeEvent(row, {
    questionCount:   row.question_count,
    scoreCount:      row.score_count,
    guestbookCount:  row.guestbook_count,
  })));
});

router.post('/events', (req, res) => {
  const body = req.body || {};
  const name = str(body.name, 120);
  if (!name) return res.status(400).json({ error: 'Event name is required.' });

  const slugRes = readSlug(body.slug);
  if (slugRes.error) return res.status(400).json({ error: slugRes.error });
  if (db.prepare('SELECT id FROM events WHERE slug = ?').get(slugRes.slug)) {
    return res.status(409).json({ error: 'That slug is already in use.' });
  }

  const statusRes = readStatus(body.status, 'draft');
  if (statusRes.error) return res.status(400).json({ error: statusRes.error });

  const id     = uid();
  const theme  = readTheme(body.theme);
  const themeJ = JSON.stringify(theme);

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO events
        (id, slug, name, description, occasion_type, event_date, status, theme_preset, theme_json,
         header_emoji, enable_quiz, enable_leaderboard, enable_gallery, enable_music, enable_guestbook,
         enable_rsvp, venue, start_time, schedule_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      slugRes.slug,
      name,
      str(body.description, 800, ''),
      str(body.occasionType, 60, 'Birthday'),
      str(body.eventDate, 32, null),
      statusRes.status,
      str(body.themePreset, 40, 'custom'),
      themeJ,
      str(body.headerEmoji, 16, '🎉'),
      body.enableQuiz === false ? 0 : 1,
      body.enableLeaderboard === false ? 0 : 1,
      body.enableGallery === false ? 0 : 1,
      body.enableMusic === false ? 0 : 1,
      body.enableGuestbook === false ? 0 : 1,
      body.enableRsvp === false ? 0 : 1,
      str(body.venue, 120, ''),
      str(body.startTime, 8, null),
      JSON.stringify(cleanSchedule(body.schedule)),
    );
    ensureQuiz(id, name);
    applyQuizLook(id, body);
  });
  tx();

  const event = eventById(id);
  const quiz  = quizByEvent(id);
  res.status(201).json({ event: serializeEvent(event), quiz: serializeQuiz(quiz), questions: [] });
});

router.get('/events/:id', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const quiz = ensureQuiz(event.id, event.name);
  const questions = db.prepare(
    'SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order'
  ).all(quiz.id);
  const scoreCount = db.prepare(
    'SELECT COUNT(*) AS n FROM score_submissions WHERE event_id = ?'
  ).get(event.id).n;
  const guestbookCount = db.prepare(
    'SELECT COUNT(*) AS n FROM guestbook_entries WHERE event_id = ?'
  ).get(event.id).n;
  const requestCount = requests.count(event.id);
  const rsvpComing = rsvp.summary(rsvp.list(event.id)).coming;
  res.json({
    event:      serializeEvent(event, {
      scoreCount,
      questionCount: questions.length,
      guestbookCount,
      requestCount,
      rsvpComing,
    }),
    quiz:       serializeQuiz(quiz),
    questions:  questions.map(serializeQuestion),
  });
});

router.put('/events/:id', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });

  const body = req.body || {};
  const name = str(body.name, 120, event.name);
  if (!name) return res.status(400).json({ error: 'Event name is required.' });

  const slugRes = readSlug(body.slug ?? event.slug);
  if (slugRes.error) return res.status(400).json({ error: slugRes.error });
  const taken = db.prepare('SELECT id FROM events WHERE slug = ? AND id != ?').get(slugRes.slug, event.id);
  if (taken) return res.status(409).json({ error: 'That slug is already in use.' });

  const statusRes = readStatus(body.status, event.status);
  if (statusRes.error) return res.status(400).json({ error: statusRes.error });

  const theme  = body.theme !== undefined ? readTheme(body.theme) : parseJson(event.theme_json, {});
  const themeJ = JSON.stringify(theme);

  db.prepare(`
    UPDATE events SET
      slug = ?, name = ?, description = ?, occasion_type = ?, event_date = ?, status = ?,
      theme_preset = ?, theme_json = ?, header_emoji = ?,
      enable_quiz = ?, enable_leaderboard = ?, enable_gallery = ?, enable_music = ?, enable_guestbook = ?,
      enable_rsvp = ?, venue = ?, start_time = ?, schedule_json = ?,
      updated_at = datetime('now')
    WHERE id = ?
  `).run(
    slugRes.slug,
    name,
    body.description === undefined ? (event.description || '') : str(body.description, 800, ''),
    str(body.occasionType, 60, event.occasion_type),
    body.eventDate === undefined ? event.event_date : str(body.eventDate, 32, null),
    statusRes.status,
    str(body.themePreset, 40, event.theme_preset || 'custom'),
      themeJ,
      str(body.headerEmoji, 16, event.header_emoji || '🎉'),
      body.enableQuiz === undefined ? event.enable_quiz : (body.enableQuiz ? 1 : 0),
      body.enableLeaderboard === undefined ? event.enable_leaderboard : (body.enableLeaderboard ? 1 : 0),
      body.enableGallery === undefined ? (event.enable_gallery == null ? 1 : event.enable_gallery) : (body.enableGallery ? 1 : 0),
      body.enableMusic === undefined ? (event.enable_music == null ? 1 : event.enable_music) : (body.enableMusic ? 1 : 0),
      body.enableGuestbook === undefined ? (event.enable_guestbook ? 1 : 0) : (body.enableGuestbook ? 1 : 0),
      body.enableRsvp === undefined ? (event.enable_rsvp == null ? 1 : event.enable_rsvp) : (body.enableRsvp ? 1 : 0),
      body.venue === undefined ? (event.venue || '') : str(body.venue, 120, ''),
      body.startTime === undefined ? event.start_time : str(body.startTime, 8, null),
      body.schedule === undefined ? (event.schedule_json || '[]') : JSON.stringify(cleanSchedule(body.schedule)),
      event.id,
  );

  // Keep quiz.theme_json in sync so public-config stays consistent.
  db.prepare('UPDATE quizzes SET theme_json = ? WHERE event_id = ?').run(themeJ, event.id);
  const quiz = applyQuizLook(event.id, body);

  res.json({ event: serializeEvent(eventById(event.id)), quiz: serializeQuiz(quiz) });
});

router.delete('/events/:id', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  guestbook.removeForEvent(event.id);
  db.prepare('DELETE FROM events WHERE id = ?').run(event.id);
  files.removeEventMedia(event.id);
  res.json({ ok: true });
});

function uniqueCopySlug(base) {
  let slug = `${base}-copy`;
  let n = 2;
  while (db.prepare('SELECT id FROM events WHERE slug = ?').get(slug)) {
    slug = `${base}-copy-${n++}`;
  }
  return slug;
}

router.post('/events/:id/duplicate', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });

  const quiz = quizByEvent(event.id);
  const questions = quiz
    ? db.prepare('SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order').all(quiz.id)
    : [];

  const newId = uid();
  const slug  = uniqueCopySlug(event.slug);
  const name  = / \(copy(?: \d+)?\)$/.test(event.name) ? `${event.name.replace(/ \(copy(?: \d+)?\)$/, '')} (copy)` : `${event.name} (copy)`;

  files.copyEventMedia(event.id, newId);
  const audioForCopy = quiz ? parseJson(quiz.audio_json, {}) : {};
  [audioForCopy.backgroundMusic, audioForCopy.correctSound, audioForCopy.wrongSound]
    .concat(Array.isArray(audioForCopy.playlist) ? audioForCopy.playlist : [])
    .forEach((track) => files.copyLegacyMp3(track, newId));

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO events
        (id, slug, name, description, occasion_type, event_date, status, theme_preset, theme_json,
         header_emoji, enable_quiz, enable_leaderboard, enable_gallery, enable_music, enable_guestbook,
         enable_rsvp, venue, start_time, schedule_json)
      VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      newId, slug, name, event.description || '',
      event.occasion_type, event.event_date,
      event.theme_preset, event.theme_json, event.header_emoji,
      event.enable_quiz ? 1 : 0,
      event.enable_leaderboard ? 1 : 0,
      event.enable_gallery == null ? 1 : (event.enable_gallery ? 1 : 0),
      event.enable_music == null ? 1 : (event.enable_music ? 1 : 0),
      event.enable_guestbook ? 1 : 0,
      event.enable_rsvp == null ? 1 : (event.enable_rsvp ? 1 : 0),
      event.venue || '',
      event.start_time || null,
      event.schedule_json || '[]',
    );

    const qid = uid();
    if (quiz) {
      const ecardCopy = parseJson(quiz.ecard_json, {});
      if (Array.isArray(ecardCopy.photos)) {
        ecardCopy.photos = ecardCopy.photos.map((p) => ({
          ...p,
          src: files.retargetImageUrl(p && p.src, event.id, newId),
        }));
      }
      if (Array.isArray(ecardCopy.backgrounds)) {
        ecardCopy.backgrounds = ecardCopy.backgrounds
          .map((src) => files.retargetImageUrl(src, event.id, newId))
          .filter(Boolean);
      }
      db.prepare(`
        INSERT INTO quizzes
          (id, event_id, title, subtitle, honoree, welcome_message, hero_image,
           audio_json, score_tiers_json, ecard_json, theme_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        qid, newId, quiz.title, quiz.subtitle, quiz.honoree, quiz.welcome_message,
        files.retargetImageUrl(quiz.hero_image, event.id, newId),
        quiz.audio_json, quiz.score_tiers_json, JSON.stringify(ecardCopy), quiz.theme_json,
      );
      const ins = db.prepare(`
        INSERT INTO quiz_questions
          (id, quiz_id, sort_order, submitted_by, question_type, question, image_url,
           options_json, correct_index, fun_fact, audio_clip)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const q of questions) {
        ins.run(
          uid(), qid, q.sort_order, q.submitted_by, q.question_type, q.question,
          files.retargetImageUrl(q.image_url, event.id, newId),
          q.options_json, q.correct_index, q.fun_fact, q.audio_clip,
        );
      }
    } else {
      ensureQuiz(newId, name);
    }
    gallery.copy(event.id, newId);
  });
  tx();

  const created = eventById(newId);
  const createdQuiz = quizByEvent(newId);
  const createdQs = createdQuiz
    ? db.prepare('SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order').all(createdQuiz.id)
    : [];
  res.status(201).json({
    event: serializeEvent(created, { questionCount: createdQs.length, scoreCount: 0 }),
    quiz: serializeQuiz(createdQuiz),
    questions: createdQs.map(serializeQuestion),
  });
});

router.get('/events/:id/qr.png', async (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const host = req.get('host');
  if (!host) return res.status(400).json({ error: 'Host is required.' });
  const url = `${req.protocol}://${host}/e/${event.slug}`;
  try {
    const png = await QRCode.toBuffer(url, { type: 'png', width: 480, margin: 1, errorCorrectionLevel: 'M' });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(png);
  } catch (err) {
    console.error('GET qr:', err);
    res.status(500).json({ error: 'Unable to build QR code.' });
  }
});

router.get('/events/:id/scores', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const rows = db.prepare(`
    SELECT id, player_name, score, total_questions, created_at
    FROM score_submissions WHERE event_id = ?
    ORDER BY
      CASE WHEN total_questions > 0 THEN CAST(score AS REAL) / total_questions ELSE 0 END DESC,
      score DESC,
      created_at ASC
  `).all(event.id);
  res.json({
    count: rows.length,
    scores: rows.map((s) => ({
      id: s.id,
      name: s.player_name,
      score: s.score,
      totalQuestions: s.total_questions,
      percent: s.total_questions ? Math.round((s.score / s.total_questions) * 100) : 0,
      createdAt: s.created_at,
    })),
  });
});

router.delete('/events/:id/scores', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const info = db.prepare('DELETE FROM score_submissions WHERE event_id = ?').run(event.id);
  res.json({ deleted: info.changes });
});

router.get('/events/:id/guestbook', (req, res) => {
  try {
    const event = eventById(req.params.id);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const entries = guestbook.serialize(guestbook.list(event.id), event.id);
    res.json({ count: entries.length, entries });
  } catch (err) {
    console.error('GET admin guestbook:', err);
    res.status(500).json({ error: 'Unable to read guest book.' });
  }
});

router.get('/events/:id/requests', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const rows = requests.list(event.id);
  res.json({ count: rows.length, requests: rows.map(requests.serialize) });
});

router.delete('/events/:id/requests/:requestId', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const info = requests.remove(req.params.requestId, event.id);
  if (!info.changes) return res.status(404).json({ error: 'Request not found.' });
  res.json({ ok: true });
});

router.get('/events/:id/rsvp', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const rows = rsvp.list(event.id);
  res.json({
    summary: rsvp.summary(rows),
    count: rows.length,
    entries: rows.map((row) => rsvp.serialize(row, { includeNote: true })),
  });
});

router.delete('/events/:id/rsvp/:entryId', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const info = rsvp.remove(req.params.entryId, event.id);
  if (!info.changes) return res.status(404).json({ error: 'RSVP not found.' });
  res.json({ ok: true });
});

router.delete('/events/:id/guestbook/:entryId', (req, res) => {
  try {
    const event = eventById(req.params.id);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const info = guestbook.remove(req.params.entryId, event.id);
    if (!info.changes) return res.status(404).json({ error: 'Entry not found.' });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE guestbook:', err);
    res.status(500).json({ error: 'Unable to delete guest book entry.' });
  }
});

// ── Quiz copy ────────────────────────────────────────────────────────────────

router.put('/events/:id/quiz', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const quiz = ensureQuiz(event.id, event.name);
  const body = req.body || {};

  const title = str(body.title, 160, quiz.title);
  if (!title) return res.status(400).json({ error: 'Quiz title is required.' });

  const audio      = (body.audio && typeof body.audio === 'object') ? body.audio : parseJson(quiz.audio_json, {});
  const playlist = Array.isArray(audio.playlist)
    ? audio.playlist
        .map((n) => str(path.basename(String(n || '')), 160, ''))
        .filter((n) => n && /\.mp3$/i.test(n))
        .slice(0, 80)
    : [];
  const scoreTiers = Array.isArray(body.scoreTiers) ? body.scoreTiers : parseJson(quiz.score_tiers_json, []);
  const ecard      = (body.ecard && typeof body.ecard === 'object') ? body.ecard : parseJson(quiz.ecard_json, {});

  const cleanTiers = scoreTiers.map((t) => ({
    minPercent: Number.isFinite(t.minPercent) ? t.minPercent : 0,
    maxPercent: Number.isFinite(t.maxPercent) ? t.maxPercent : 100,
    title:      str(t.title, 80, ''),
    message:    str(t.message, 400, ''),
  }));

  const photos = Array.isArray(ecard.photos) ? ecard.photos.slice(0, 8).map(cleanPhoto).filter((p) => p.src || p.caption) : [];
  const backgrounds = Array.isArray(ecard.backgrounds)
    ? cleanBackgrounds(ecard.backgrounds)
    : cleanBackgrounds(quiz.hero_image ? [quiz.hero_image] : []);

  const cleanEcard = {
    greeting:    str(ecard.greeting, 120, ''),
    subGreeting: str(ecard.subGreeting, 160, ''),
    message:     str(ecard.message, 800, ''),
    buttonText:  str(ecard.buttonText, 80, ''),
    photos,
    backgrounds,
  };

  const cleanAudio = {
    backgroundMusic: str(audio.backgroundMusic, 160, ''),
    correctSound:    str(audio.correctSound, 160, ''),
    wrongSound:      str(audio.wrongSound, 160, ''),
    playlist,
  };

  db.prepare(`
    UPDATE quizzes SET
      title = ?, subtitle = ?, honoree = ?, welcome_message = ?, hero_image = ?,
      audio_json = ?, score_tiers_json = ?, ecard_json = ?
    WHERE id = ?
  `).run(
    title,
    str(body.subtitle, 200, null),
    str(body.honoree, 80, null),
    str(body.welcomeMessage, 800, null),
    backgrounds[0] || null,
    JSON.stringify(cleanAudio),
    JSON.stringify(cleanTiers),
    JSON.stringify(cleanEcard),
    quiz.id,
  );
  touchEvent(event.id);
  res.json({ quiz: serializeQuiz(quizByEvent(event.id)) });
});

// ── Questions ────────────────────────────────────────────────────────────────

function readQuestionBody(body, fallback = {}) {
  const question = str(body.question, 400, fallback.question);
  if (!question) return { error: 'Question text is required.' };

  let options = Array.isArray(body.options) ? body.options : parseJson(fallback.options_json, []);
  options = options.map((o) => String(o ?? '').trim()).filter(Boolean);
  if (options.length < 2) return { error: 'At least two answer options are required.' };
  if (options.length > 8) options = options.slice(0, 8);

  let correctIndex = Number(body.correctIndex ?? fallback.correct_index ?? 0);
  if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
    return { error: 'correctIndex must point at one of the options.' };
  }

  const type = str(body.type, 20, fallback.question_type || 'text') || 'text';
  let image = fallback.image_url || null;
  if (body.image !== undefined) {
    const raw = str(body.image, 240, '');
    if (!raw) image = null;
    else {
      image = safePublicPath(raw);
      if (!image) return { error: 'Image must be a file already in this portal (/images/…).' };
    }
  }
  return {
    submittedBy: str(body.submittedBy, 60, fallback.submitted_by || null),
    type:        type === 'photo' ? 'photo' : 'text',
    question,
    image,
    options,
    correctIndex,
    funFact:     str(body.funFact, 400, fallback.fun_fact || null),
    audioClip:   str(body.audioClip, 160, fallback.audio_clip || null),
  };
}

router.post('/events/:id/questions', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const quiz = ensureQuiz(event.id, event.name);
  const parsed = readQuestionBody(req.body || {});
  if (parsed.error) return res.status(400).json({ error: parsed.error });

  const id = uid();
  try {
    db.transaction(() => {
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
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, quiz.id, max + 1, parsed.submittedBy, parsed.type, parsed.question,
        parsed.image, JSON.stringify(parsed.options), parsed.correctIndex,
        parsed.funFact, parsed.audioClip,
      );
    })();
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    throw err;
  }
  touchEvent(event.id);
  const row = db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(id);
  res.status(201).json({ question: serializeQuestion(row) });
});

router.put('/events/:id/questions/reorder', (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const quiz = quizByEvent(event.id);
  if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });

  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
  const existing = db.prepare('SELECT id FROM quiz_questions WHERE quiz_id = ?').all(quiz.id).map((r) => r.id);
  if (ids.length !== existing.length || ids.some((id) => !existing.includes(id))) {
    return res.status(400).json({ error: 'Reorder list must include every question id exactly once.' });
  }

  const upd = db.prepare('UPDATE quiz_questions SET sort_order = ? WHERE id = ? AND quiz_id = ?');
  db.transaction((list) => list.forEach((id, i) => upd.run(i, id, quiz.id)))(ids);
  touchEvent(event.id);
  const questions = db.prepare(
    'SELECT * FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order'
  ).all(quiz.id);
  res.json({ questions: questions.map(serializeQuestion) });
});

router.put('/questions/:qid', (req, res) => {
  const row = db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(req.params.qid);
  if (!row) return res.status(404).json({ error: 'Question not found.' });
  const parsed = readQuestionBody(req.body || {}, row);
  if (parsed.error) return res.status(400).json({ error: parsed.error });

  db.prepare(`
    UPDATE quiz_questions SET
      submitted_by = ?, question_type = ?, question = ?, image_url = ?,
      options_json = ?, correct_index = ?, fun_fact = ?, audio_clip = ?
    WHERE id = ?
  `).run(
    parsed.submittedBy, parsed.type, parsed.question, parsed.image,
    JSON.stringify(parsed.options), parsed.correctIndex, parsed.funFact,
    parsed.audioClip, row.id,
  );
  const quiz = db.prepare('SELECT event_id FROM quizzes WHERE id = ?').get(row.quiz_id);
  if (quiz) touchEvent(quiz.event_id);
  res.json({ question: serializeQuestion(db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(row.id)) });
});

router.delete('/questions/:qid', (req, res) => {
  const row = db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(req.params.qid);
  if (!row) return res.status(404).json({ error: 'Question not found.' });
  db.prepare('DELETE FROM quiz_questions WHERE id = ?').run(row.id);
  const remaining = db.prepare(
    'SELECT id FROM quiz_questions WHERE quiz_id = ? ORDER BY sort_order'
  ).all(row.quiz_id);
  const upd = db.prepare('UPDATE quiz_questions SET sort_order = ? WHERE id = ?');
  remaining.forEach((q, i) => upd.run(i, q.id));
  const quiz = db.prepare('SELECT event_id FROM quizzes WHERE id = ?').get(row.quiz_id);
  if (quiz) touchEvent(quiz.event_id);
  res.json({ ok: true });
});

// ── Per-event media ──────────────────────────────────────────────────────────

function eventMediaRefs(eventId) {
  const images = new Set();
  const music = new Set();
  const quiz = quizByEvent(eventId);
  const addImage = (url) => {
    const name = files.legacyImageName(url);
    if (name) images.add(name);
  };
  const addMusic = (value) => {
    const name = files.safeMp3Name(value);
    if (name) music.add(name);
  };
  if (!quiz) return { images, music };
  addImage(quiz.hero_image);
  const ecard = parseJson(quiz.ecard_json, {});
  if (Array.isArray(ecard.photos)) ecard.photos.forEach((p) => addImage(p && p.src));
  const audio = parseJson(quiz.audio_json, {});
  addMusic(audio.backgroundMusic);
  addMusic(audio.correctSound);
  addMusic(audio.wrongSound);
  if (Array.isArray(audio.playlist)) audio.playlist.forEach(addMusic);
  const questions = db.prepare(
    'SELECT image_url, audio_clip FROM quiz_questions WHERE quiz_id = ?'
  ).all(quiz.id);
  questions.forEach((q) => {
    addImage(q.image_url);
    addMusic(q.audio_clip);
  });
  return { images, music };
}

async function eventMediaList(event) {
  const id = event.id;
  const refs = eventMediaRefs(id);
  const [images, music, legacyImages, legacyMusic] = await Promise.all([
    files.listMedia(files.eventMediaDir('image', id), `/images/${id}`, files.IMAGE_RE),
    files.listMedia(files.eventMediaDir('music', id), `/music/${id}`, /\.mp3$/i),
    files.listMedia(files.IMAGES_DIR, '/images', files.IMAGE_RE),
    files.listMedia(files.MUSIC_DIR, '/music', /\.mp3$/i),
  ]);
  const imageNames = new Set(images.map((f) => f.name));
  const musicNames = new Set(music.map((f) => f.name));
  const guestNames = gallery.namesFor(id);
  for (const file of images) {
    if (!guestNames.has(file.name)) continue;
    file.guest = true;
    file.guestName = guestNames.get(file.name) || '';
  }
  for (const file of legacyImages) {
    if (imageNames.has(file.name) || !refs.images.has(file.name)) continue;
    images.push({ ...file, legacy: true });
  }
  for (const file of legacyMusic) {
    if (musicNames.has(file.name) || !refs.music.has(file.name)) continue;
    music.push({ ...file, legacy: true });
  }
  return { images, music };
}

router.get('/events/:id/media', async (req, res) => {
  try {
    const event = eventById(req.params.id);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    res.json(await eventMediaList(event));
  } catch (err) {
    console.error('GET event media:', err);
    res.status(500).json({ error: 'Unable to list media.' });
  }
});

router.post('/events/:id/media', async (req, res) => {
  try {
    const event = eventById(req.params.id);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const raw = await files.readLimited(req, MAX_UPLOAD);
    const parsed = files.parseMultipartFile(raw, req.headers['content-type']);
    const kind = req.query.kind === 'music' ? 'music' : 'image';
    const claimed = path.extname(parsed.filename).toLowerCase();
    const ext = files.acceptedUpload(parsed.buffer, kind === 'music' ? 'music' : 'media', claimed);
    if (!ext) {
      return res.status(400).json({
        error: kind === 'music'
          ? 'Only .mp3 files can be uploaded for this event.'
          : 'Files must be jpg, png, gif, webp, mp4, or webm.',
      });
    }
    parsed.filename = `${path.basename(parsed.filename, path.extname(parsed.filename))}${ext}`;
    const dir = files.eventMediaDir(kind, event.id);
    if (!dir) return res.status(400).json({ error: 'Invalid event.' });
    fs.mkdirSync(dir, { recursive: true });
    const name = files.uniqueFilename(dir, parsed.filename);
    await fsp.writeFile(path.join(dir, name), parsed.buffer);
    const url = kind === 'music'
      ? `/music/${event.id}/${encodeURIComponent(name)}`
      : `/images/${event.id}/${encodeURIComponent(name)}`;
    res.status(201).json({ kind, name, url, size: parsed.buffer.length });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('POST event media:', err);
    const message = status >= 500 ? 'Upload failed.' : (err.message || 'Upload failed.');
    res.status(status).json({ error: message });
  }
});

router.delete('/events/:id/media/:kind/:filename', async (req, res) => {
  const event = eventById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const kind = req.params.kind === 'music' ? 'music' : (req.params.kind === 'image' ? 'image' : null);
  if (!kind) return res.status(400).json({ error: 'Kind must be image or music.' });
  const name = files.safeFileName(req.params.filename);
  const dir = files.eventMediaDir(kind, event.id);
  if (!name || !dir) return res.status(400).json({ error: 'Invalid filename.' });
  if (kind === 'music' && !/\.mp3$/i.test(name)) {
    return res.status(400).json({ error: 'Invalid filename.' });
  }
  if (kind === 'image' && !files.IMAGE_RE.test(name)) {
    return res.status(400).json({ error: 'Invalid filename.' });
  }
  try {
    await fsp.unlink(path.join(dir, name));
    if (kind === 'image') gallery.removeByFilename(event.id, name);
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ error: 'File not found.' });
    console.error('DELETE event media:', err);
    res.status(500).json({ error: 'Unable to delete file.' });
  }
});

router.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

module.exports = router;
