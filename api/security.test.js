'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'event-portal-'));
process.env.PORTAL_DATA_DIR = path.join(tmp, 'data');
process.env.PORTAL_PUBLIC_DIR = path.join(tmp, 'public');
process.env.ADMIN_TOKEN = 'test-token-value';
process.env.GIT_SHA = 'test';
delete process.env.TRUST_PROXY;

const { safePublicPath, safeColor, clientAddress } = require('./safe');
const app = require('./server');
const db = require('./db');

const TOKEN = process.env.ADMIN_TOKEN;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function multipart(fields, file) {
  const boundary = '----eventportaltest';
  const chunks = [];
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
    ));
  }
  if (file) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
    ));
    chunks.push(file.buffer);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(chunks),
    type: `multipart/form-data; boundary=${boundary}`,
  };
}

function request(base, method, urlPath, { body, token, headers, raw } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, base);
    const data = raw || (body == null ? null : Buffer.from(JSON.stringify(body)));
    const h = Object.assign({}, headers || {});
    if (token) h.authorization = `Bearer ${token}`;
    if (body != null && !raw && !h['content-type'] && !h['Content-Type']) {
      h['content-type'] = 'application/json';
    }
    if (data) h['content-length'] = String(data.length);
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: `${u.pathname}${u.search}`,
      method,
      headers: h,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const text = buf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, json, text, buf });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('tenant isolation, uploads, and public output', async () => {
  assert.equal(safePublicPath('javascript:alert(1)'), null);
  assert.equal(safePublicPath('https://evil.example/a.jpg'), null);
  assert.equal(safePublicPath('/images/../secret.jpg'), null);
  assert.equal(safePublicPath('/images/abc/photo.jpg'), '/images/abc/photo.jpg');
  assert.equal(safeColor('#abc'), '#abc');
  assert.equal(safeColor('red;background:url(https://evil)'), null);
  assert.equal(clientAddress({
    ip: '1.2.3.4',
    socket: { remoteAddress: '9.9.9.9' },
    headers: { 'x-forwarded-for': '1.2.3.4' },
  }), '9.9.9.9');

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, urlPath, opts) => request(base, method, urlPath, opts);

  try {
    const version = await call('GET', '/api/version');
    assert.equal(version.headers['x-content-type-options'], 'nosniff');
    assert.equal(version.headers['x-powered-by'], undefined);
    assert.match(version.headers['content-security-policy'], /script-src 'self'/);
    assert.equal(version.json.sha, 'test');

    const blocked = await call('POST', '/api/admin/events', {
      token: TOKEN,
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: { name: 'Nope', slug: 'nope-event' },
    });
    assert.equal(blocked.status, 403);

    const badLogin = await call('POST', '/api/admin/login', { body: { token: 'not-the-token' } });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.json.error, 'Invalid admin token.');

    async function createEvent(slug, extra = {}) {
      const res = await call('POST', '/api/admin/events', {
        token: TOKEN,
        body: Object.assign({
          name: slug,
          slug,
          status: 'active',
          enableQuiz: true,
          enableGuestbook: true,
          enableGallery: true,
          enableLeaderboard: true,
          enableMusic: true,
        }, extra),
      });
      assert.equal(res.status, 201, res.text);
      return res.json;
    }

    const eventA = await createEvent('event-a');
    const eventB = await createEvent('event-b');
    const draft = await createEvent('secret-draft', { status: 'draft' });

    const badTheme = await call('PUT', `/api/admin/events/${eventA.event.id}`, {
      token: TOKEN,
      body: {
        theme: {
          primaryRed: 'red;background:url(https://evil.example/x)',
          accentOrange: '#112233',
        },
      },
    });
    assert.equal(badTheme.status, 200, badTheme.text);
    assert.equal(badTheme.json.event.theme.accentOrange, '#112233');
    assert.equal(badTheme.json.event.theme.primaryRed, undefined);

    const badImage = await call('POST', `/api/admin/events/${eventA.event.id}/questions`, {
      token: TOKEN,
      body: {
        question: 'Where was it?',
        options: ['Here', 'There'],
        correctIndex: 0,
        image: 'javascript:alert(1)',
      },
    });
    assert.equal(badImage.status, 400);

    const question = await call('POST', `/api/admin/events/${eventA.event.id}/questions`, {
      token: TOKEN,
      body: {
        question: 'Which pet came first?',
        options: ['Mango', 'Biscuit'],
        correctIndex: 1,
        image: '/images/not-a-real-file.jpg',
      },
    });
    assert.equal(question.status, 201, question.text);

    db.prepare('UPDATE quizzes SET hero_image = ? WHERE event_id = ?')
      .run('javascript:alert(1)', eventA.event.id);
    db.prepare(`
      UPDATE quizzes SET ecard_json = ?
      WHERE event_id = ?
    `).run(JSON.stringify({
      message: 'Welcome',
      photos: [{ src: 'https://evil.example/tracker.jpg', caption: 'nope' }],
    }), eventA.event.id);

    const pubA = await call('GET', '/api/events/event-a/public-config');
    assert.equal(pubA.status, 200);
    assert.equal(pubA.json.meta.heroImage, null);
    assert.equal(pubA.json.meta.theme.primaryRed, undefined);
    assert.equal(pubA.json.meta.theme.accentOrange, '#112233');
    assert.deepEqual(pubA.json.ecard.photos, []);
    assert.equal(pubA.json.questions[0].question, 'Which pet came first?');
    assert.equal(pubA.json.questions[0].correctIndex, undefined);
    assert.equal(pubA.json.questions[0].image, '/images/not-a-real-file.jpg');

    const hidden = await call('POST', `/api/admin/events/${draft.event.id}/questions`, {
      token: TOKEN,
      body: { question: 'Hidden secret question', options: ['A', 'B'], correctIndex: 0 },
    });
    assert.equal(hidden.status, 201, hidden.text);
    const draftPub = await call('GET', '/api/events/secret-draft/public-config');
    assert.equal(draftPub.status, 403);
    assert.equal(draftPub.text.includes('Hidden secret question'), false);

    const guestA = await call('POST', '/api/events/event-a/guestbook', {
      body: { name: 'Ada', message: 'Hello from A', avatar: '😊' },
    });
    assert.equal(guestA.status, 201, guestA.text);
    assert.equal(guestA.json.entries[0].avatar, '😊');

    const stolen = await call('POST', '/api/events/event-b/guestbook', {
      body: {
        name: 'Eve',
        message: 'Trying another tenant avatar',
        avatar: `/images/${eventA.event.id}/avatars/secret.png`,
      },
    });
    assert.equal(stolen.status, 201, stolen.text);
    assert.equal(stolen.json.entries[0].avatar, '');

    const bookB = await call('GET', '/api/events/event-b/guestbook');
    assert.equal(bookB.json.entries.length, 1);
    assert.equal(bookB.json.entries.some((entry) => entry.message === 'Hello from A'), false);
    const bookA = await call('GET', '/api/events/event-a/guestbook');
    assert.equal(bookA.json.entries.length, 1);
    assert.equal(bookA.json.entries[0].message, 'Hello from A');

    const started = await call('POST', '/api/events/event-a/sessions', { body: { name: 'Sam' } });
    assert.equal(started.status, 201, started.text);
    const sessionId = started.json.sessionId;
    const questionId = started.json.questions[0].id;
    const first = await call('POST', `/api/events/event-a/sessions/${sessionId}/answers`, {
      body: { questionId, selectedIndex: 1 },
    });
    const second = await call('POST', `/api/events/event-a/sessions/${sessionId}/answers`, {
      body: { questionId, selectedIndex: 0 },
    });
    assert.equal(first.status, 200, first.text);
    assert.equal(second.status, 200, second.text);
    assert.equal(second.json.score, first.json.score);
    assert.equal(second.json.correct, true);

    const cross = await call('POST', `/api/events/event-b/sessions/${sessionId}/answers`, {
      body: { questionId, selectedIndex: 1 },
    });
    assert.equal(cross.status, 404);

    db.prepare(`
      INSERT INTO score_submissions (id, event_id, player_name, score, total_questions, session_id)
      VALUES ('score-a', ?, 'Sam', 1, 1, NULL)
    `).run(eventA.event.id);
    const scoresB = await call('GET', '/api/events/event-b/scores');
    assert.deepEqual(scoresB.json, []);
    const scoresA = await call('GET', '/api/events/event-a/scores');
    assert.equal(scoresA.json.length, 1);
    assert.equal(scoresA.json[0].name, 'Sam');

    const htmlUpload = multipart(
      { name: 'Eve', caption: 'nope' },
      { name: 'photo.jpg', buffer: Buffer.from('<html><script>alert(1)</script></html>') },
    );
    const rejected = await call('POST', '/api/events/event-a/gallery', {
      raw: htmlUpload.body,
      headers: { 'content-type': htmlUpload.type },
    });
    assert.equal(rejected.status, 400);

    const pngUpload = multipart(
      { name: 'Ada', caption: 'hello' },
      { name: 'photo.png', buffer: PNG },
    );
    const accepted = await call('POST', '/api/events/event-a/gallery', {
      raw: pngUpload.body,
      headers: { 'content-type': pngUpload.type },
    });
    assert.equal(accepted.status, 201, accepted.text);
    assert.equal(accepted.json.items.some((item) => item.caption === 'hello' && item.src.startsWith(`/images/${eventA.event.id}/`)), true);
    const galleryB = await call('GET', '/api/events/event-b/gallery');
    assert.equal(galleryB.json.items.some((item) => item.caption === 'hello'), false);

    const mp3 = multipart({}, { name: 'song.mp3', buffer: Buffer.concat([Buffer.from('ID3'), Buffer.alloc(16)]) });
    const music = await call('POST', `/api/admin/events/${eventA.event.id}/media?kind=music`, {
      token: TOKEN,
      raw: mp3.body,
      headers: { 'content-type': mp3.type },
    });
    assert.equal(music.status, 201, music.text);
    const musicB = await call('GET', '/api/events/event-b/music');
    assert.equal(musicB.json.includes(music.json.url), false);

    const nestedDir = path.join(process.env.PORTAL_PUBLIC_DIR, 'images', eventA.event.id, 'questions');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(path.join(nestedDir, 'nested.png'), PNG);
    const copy = await call('POST', `/api/admin/events/${eventA.event.id}/duplicate`, { token: TOKEN });
    assert.equal(copy.status, 201, copy.text);
    const copied = path.join(process.env.PORTAL_PUBLIC_DIR, 'images', copy.json.event.id, 'questions', 'nested.png');
    assert.equal(fs.existsSync(copied), true);
    assert.equal(copy.json.event.status, 'draft');

    const qr = await call('GET', `/api/admin/events/${eventA.event.id}/qr.png`, { token: TOKEN });
    assert.equal(qr.status, 200);
    assert.match(String(qr.headers['content-type']), /^image\/png/);
    assert.equal(qr.buf[0], 0x89);
    assert.equal(qr.text.includes('api.qrserver.com'), false);
    const qrLocked = await call('GET', `/api/admin/events/${eventA.event.id}/qr.png`);
    assert.equal(qrLocked.status, 401);

    const garbage = await call('POST', '/api/events/event-a/guestbook', {
      raw: Buffer.from('{'),
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(garbage.status, 400);
    assert.equal(garbage.json.error, 'Request could not be read.');
    assert.equal(garbage.text.includes('SyntaxError'), false);
    const bookAfter = await call('GET', '/api/events/event-a/guestbook');
    assert.equal(bookAfter.json.entries.length, 1);
    assert.equal(bookAfter.json.entries[0].message, 'Hello from A');

    const blockedPut = await call('PUT', `/api/admin/events/${eventA.event.id}`, {
      token: TOKEN,
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: { name: 'Hijacked' },
    });
    assert.equal(blockedPut.status, 403);

    db.prepare(`
      INSERT INTO score_submissions (id, event_id, player_name, score, total_questions, session_id)
      VALUES ('pct-low', ?, 'RawHigh', 9, 10, NULL)
    `).run(eventB.event.id);
    db.prepare(`
      INSERT INTO score_submissions (id, event_id, player_name, score, total_questions, session_id)
      VALUES ('pct-high', ?, 'PctHigh', 2, 2, NULL)
    `).run(eventB.event.id);
    const ordered = await call('GET', `/api/admin/events/${eventB.event.id}/scores`, { token: TOKEN });
    assert.equal(ordered.status, 200, ordered.text);
    assert.equal(ordered.json.scores[0].name, 'PctHigh');
    assert.equal(ordered.json.scores[1].name, 'RawHigh');
    const publicOrder = await call('GET', '/api/events/event-b/scores');
    assert.equal(publicOrder.json[0].name, 'PctHigh');
    assert.equal(publicOrder.json[1].name, 'RawHigh');

    const quizB = db.prepare('SELECT id FROM quizzes WHERE event_id = ?').get(eventB.event.id);
    const insQ = db.prepare(`
      INSERT INTO quiz_questions
        (id, quiz_id, sort_order, submitted_by, question_type, question, image_url, options_json, correct_index, fun_fact, audio_clip)
      VALUES (?, ?, ?, NULL, 'text', ?, NULL, ?, 0, NULL, NULL)
    `);
    for (let i = 0; i < 80; i += 1) {
      insQ.run(`qb-${i}`, quizB.id, i, `Question ${i}`, JSON.stringify(['A', 'B']));
    }
    const overflow = await call('POST', `/api/admin/events/${eventB.event.id}/questions`, {
      token: TOKEN,
      body: { question: 'One more', options: ['A', 'B'], correctIndex: 0 },
    });
    assert.equal(overflow.status, 400);
    assert.equal(overflow.json.error, 'This quiz is full.');

    const yesRsvp = await call('POST', '/api/events/event-a/rsvp', {
      body: { name: 'Ada', status: 'yes', partySize: 2 },
    });
    assert.equal(yesRsvp.status, 201, yesRsvp.text);
    const noRsvp = await call('POST', '/api/events/event-a/rsvp', {
      body: { name: 'Bea', status: 'no', partySize: 1, note: 'private note' },
    });
    assert.equal(noRsvp.status, 201, noRsvp.text);
    const rsvpList = await call('GET', '/api/events/event-a/rsvp');
    assert.equal(rsvpList.json.summary.coming, 2);
    assert.equal(rsvpList.json.summary.no, 1);
    assert.equal(rsvpList.json.entries.some((entry) => entry.name === 'Ada'), true);
    assert.equal(rsvpList.json.entries.some((entry) => entry.name === 'Bea'), false);
    assert.equal(rsvpList.text.includes('private note'), false);

    const detail = await call('GET', `/api/admin/events/${eventA.event.id}`, { token: TOKEN });
    assert.equal(detail.status, 200, detail.text);
    assert.equal(typeof detail.json.event.requestCount, 'number');
    assert.equal(detail.json.event.rsvpComing, 2);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});
