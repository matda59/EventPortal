'use strict';

const path     = require('path');
const fs       = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.PORTAL_DATA_DIR
  ? path.resolve(process.env.PORTAL_DATA_DIR)
  : path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'portal.db'));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS events (
    id            TEXT PRIMARY KEY,
    slug          TEXT UNIQUE NOT NULL,
    name          TEXT NOT NULL,
    description   TEXT,
    occasion_type TEXT NOT NULL DEFAULT 'Birthday',
    event_date    TEXT,
    status        TEXT NOT NULL DEFAULT 'active',
    theme_preset  TEXT,
    theme_json    TEXT,
    header_emoji  TEXT DEFAULT '🎉',
    enable_quiz        INTEGER NOT NULL DEFAULT 0,
    enable_leaderboard INTEGER NOT NULL DEFAULT 0,
    enable_gallery     INTEGER NOT NULL DEFAULT 1,
    enable_music       INTEGER NOT NULL DEFAULT 1,
    enable_guestbook   INTEGER NOT NULL DEFAULT 0,
    enable_rsvp        INTEGER NOT NULL DEFAULT 1,
    venue              TEXT,
    start_time         TEXT,
    schedule_json      TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS quizzes (
    id              TEXT PRIMARY KEY,
    event_id        TEXT UNIQUE NOT NULL,
    title           TEXT NOT NULL,
    subtitle        TEXT,
    honoree         TEXT,
    welcome_message TEXT,
    hero_image      TEXT,
    audio_json      TEXT,
    score_tiers_json TEXT NOT NULL DEFAULT '[]',
    ecard_json      TEXT,
    theme_json      TEXT,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS quiz_questions (
    id            TEXT PRIMARY KEY,
    quiz_id       TEXT NOT NULL,
    sort_order    INTEGER NOT NULL,
    submitted_by  TEXT,
    question_type TEXT NOT NULL DEFAULT 'text',
    question      TEXT NOT NULL,
    image_url     TEXT,
    options_json  TEXT NOT NULL DEFAULT '[]',
    correct_index INTEGER NOT NULL,
    fun_fact      TEXT,
    audio_clip    TEXT,
    FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_questions_quiz_order
    ON quiz_questions(quiz_id, sort_order);

  CREATE TABLE IF NOT EXISTS score_submissions (
    id              TEXT PRIMARY KEY,
    event_id        TEXT NOT NULL,
    player_name     TEXT NOT NULL,
    score           INTEGER NOT NULL,
    total_questions INTEGER NOT NULL,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_scores_event
    ON score_submissions(event_id, score);

  CREATE TABLE IF NOT EXISTS quiz_sessions (
    id                TEXT PRIMARY KEY,
    event_id          TEXT NOT NULL,
    player_name       TEXT NOT NULL,
    question_ids_json TEXT NOT NULL,
    score             INTEGER NOT NULL DEFAULT 0,
    total_questions   INTEGER NOT NULL,
    submitted         INTEGER NOT NULL DEFAULT 0,
    created_at        TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_event
    ON quiz_sessions(event_id, created_at);

  CREATE TABLE IF NOT EXISTS guestbook_entries (
    id         TEXT PRIMARY KEY,
    event_id   TEXT NOT NULL,
    guest_name TEXT NOT NULL,
    message    TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    avatar     TEXT,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS gallery_uploads (
    id         TEXT PRIMARY KEY,
    event_id   TEXT NOT NULL,
    guest_name TEXT NOT NULL,
    caption    TEXT,
    filename   TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_gallery_event
    ON gallery_uploads(event_id, created_at);

  CREATE TABLE IF NOT EXISTS rsvps (
    id         TEXT PRIMARY KEY,
    event_id   TEXT NOT NULL,
    guest_name TEXT NOT NULL,
    status     TEXT NOT NULL,
    party_size INTEGER NOT NULL DEFAULT 1,
    note       TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_rsvp_event
    ON rsvps(event_id, status);

  CREATE TABLE IF NOT EXISTS song_requests (
    id         TEXT PRIMARY KEY,
    event_id   TEXT NOT NULL,
    guest_name TEXT NOT NULL,
    title      TEXT NOT NULL,
    note       TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_requests_event
    ON song_requests(event_id, created_at);

  CREATE TABLE IF NOT EXISTS quiz_answers (
    session_id     TEXT NOT NULL,
    question_id    TEXT NOT NULL,
    selected_index INTEGER NOT NULL,
    is_correct     INTEGER NOT NULL,
    PRIMARY KEY (session_id, question_id),
    FOREIGN KEY (session_id) REFERENCES quiz_sessions(id) ON DELETE CASCADE
  );
`);

const scoreCols = db.prepare('PRAGMA table_info(score_submissions)').all();
if (!scoreCols.some((c) => c.name === 'session_id')) {
  db.exec('ALTER TABLE score_submissions ADD COLUMN session_id TEXT');
}
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_scores_session
    ON score_submissions(session_id) WHERE session_id IS NOT NULL
`);

function addColumnIfMissing(table, name, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}
addColumnIfMissing('events', 'enable_gallery', 'enable_gallery INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('events', 'enable_music', 'enable_music INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('events', 'enable_guestbook', 'enable_guestbook INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('events', 'description', 'description TEXT');
addColumnIfMissing('events', 'enable_rsvp', 'enable_rsvp INTEGER NOT NULL DEFAULT 1');
addColumnIfMissing('events', 'venue', 'venue TEXT');
addColumnIfMissing('events', 'start_time', 'start_time TEXT');
addColumnIfMissing('events', 'schedule_json', 'schedule_json TEXT');
addColumnIfMissing('quiz_questions', 'submitted_by', 'submitted_by TEXT');

// The guestbook index used to live in the schema script above. If an older
// table is missing created_at, that statement throws and the process never
// listens, so the repair in guestbook.js never gets a chance to run.
function repairGuestbookColumns() {
  const exists = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'guestbook_entries'"
  ).get();
  if (!exists) return;
  const names = new Set(
    db.prepare('PRAGMA table_info(guestbook_entries)').all().map((c) => String(c.name).toLowerCase())
  );
  const add = (name, ddl, fallbackDdl) => {
    if (names.has(name)) return;
    try {
      db.exec(`ALTER TABLE guestbook_entries ADD COLUMN ${ddl}`);
    } catch (err) {
      // SQLite rejects expression defaults when the table already has rows.
      if (!fallbackDdl || !/non-constant default/i.test(String(err && err.message))) throw err;
      db.exec(`ALTER TABLE guestbook_entries ADD COLUMN ${fallbackDdl}`);
    }
    names.add(name);
  };
  add('event_id', 'event_id TEXT');
  add('guest_name', 'guest_name TEXT');
  add('message', 'message TEXT');
  add('created_at', "created_at TEXT DEFAULT (datetime('now'))", 'created_at TEXT');
  add('avatar', 'avatar TEXT');
  if (names.has('event_id') && names.has('created_at')) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_guestbook_event
        ON guestbook_entries(event_id, created_at)
    `);
  }
}
try {
  repairGuestbookColumns();
} catch (err) {
  console.error('guestbook schema:', err.message);
}

module.exports = db;
