const express    = require('express');
const Database   = require('better-sqlite3');
const session    = require('cookie-session');
const passport   = require('passport');
const { Strategy: GoogleStrategy } = require('passport-google-oauth20');
const path       = require('path');
const fs         = require('fs');

// ── Config ────────────────────────────────────────────────────────────────────
const PORT           = process.env.PORT            || 3000;
const DATA_DIR       = process.env.DATA_DIR        || path.join(__dirname, '..', 'data');
const SESSION_SECRET = process.env.SESSION_SECRET  || 'fallback-change-in-env';
const CLIENT_ID      = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET  = process.env.GOOGLE_CLIENT_SECRET;
const BASE_URL       = process.env.BASE_URL        || 'https://smith-home-server.tail764706.ts.net';
// Optional comma-separated email allowlist. If empty, anyone with Google can sign in.
const ALLOWED_EMAILS = process.env.ALLOWED_EMAILS
  ? new Set(process.env.ALLOWED_EMAILS.split(',').map(e => e.trim().toLowerCase()))
  : null;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.warn('⚠️  GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set — auth will fail');
}

// ── Database ──────────────────────────────────────────────────────────────────
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'boysday.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS activities (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    date         TEXT    NOT NULL,
    suggestion   TEXT    NOT NULL,
    voter_id     TEXT    NOT NULL,
    voter_name   TEXT    NOT NULL,
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS activity_votes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    activity_id  INTEGER NOT NULL,
    voter_id     TEXT    NOT NULL,
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(activity_id, voter_id)
  );

  CREATE TABLE IF NOT EXISTS votes (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    date         TEXT    NOT NULL,
    voter_id     TEXT    NOT NULL,
    voter_name   TEXT    NOT NULL DEFAULT 'Someone',
    voter_photo  TEXT,
    created_at   DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(date, voter_id)
  )
`);

// Migration: add voter_photo if the table predates it
const existingCols = db.prepare('PRAGMA table_info(votes)').all().map(c => c.name);
if (!existingCols.includes('voter_photo')) {
  db.exec('ALTER TABLE votes ADD COLUMN voter_photo TEXT');
}

// ── Passport ──────────────────────────────────────────────────────────────────
passport.serializeUser((user, done) => {
  done(null, {
    id:    user.id,
    name:  user.displayName,
    photo: user.photos?.[0]?.value?.replace(/=s\d+-c$/, '=s64-c') || null,
    email: user.emails?.[0]?.value || null,
  });
});
passport.deserializeUser((obj, done) => done(null, obj));

passport.use(new GoogleStrategy(
  {
    clientID:     CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    callbackURL:  `${BASE_URL}/auth/google/callback`,
  },
  (accessToken, refreshToken, profile, done) => {
    const email = profile.emails?.[0]?.value?.toLowerCase();
    if (ALLOWED_EMAILS && !ALLOWED_EMAILS.has(email)) {
      return done(null, false, { message: 'not allowed' });
    }
    done(null, profile);
  }
));

// ── App ───────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());

app.use(session({
  name:   'boysday',
  secret: SESSION_SECRET,
  maxAge: 30 * 24 * 60 * 60 * 1000,
  sameSite: 'lax',
}));

// Passport 0.6+ needs regenerate/save shims when using cookie-session
app.use((req, _res, next) => {
  if (req.session && !req.session.regenerate) req.session.regenerate = cb => cb();
  if (req.session && !req.session.save)       req.session.save       = cb => cb();
  next();
});

app.use(passport.initialize());
app.use(passport.session());

// ── Auth routes (no auth required) ───────────────────────────────────────────
app.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/auth/google',
  passport.authenticate('google', { scope: ['profile', 'email'] })
);

app.get('/auth/google/callback',
  passport.authenticate('google', { failureRedirect: '/login?error=1' }),
  (_req, res) => res.redirect('/')
);

app.get('/auth/logout', (req, res) => {
  req.session = null;
  res.redirect('/login');
});

// ── Auth gate for everything else ─────────────────────────────────────────────
app.use((req, res, next) => {
  if (/\.(css|js|png|ico|svg|woff2?)$/.test(req.path)) return next();
  if (req.user) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Not authenticated' });
  res.redirect('/login');
});

app.use(express.static(path.join(__dirname, 'public')));

// ── Helpers ───────────────────────────────────────────────────────────────────
const LOCK_THRESHOLD = 4;
const BLOCKED_DAYS   = 14;

function getLockedDates() {
  return db
    .prepare('SELECT date FROM votes GROUP BY date HAVING COUNT(*) >= ?')
    .all(LOCK_THRESHOLD)
    .map(r => r.date);
}

function buildBlockedSet(lockedDates) {
  const blocked = new Set();
  for (const ld of lockedDates) {
    const base = new Date(ld + 'T00:00:00');
    for (let i = 1; i <= BLOCKED_DAYS; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      blocked.add(d.toISOString().slice(0, 10));
    }
  }
  return blocked;
}

// ── API ───────────────────────────────────────────────────────────────────────
app.get('/api/me', (req, res) => res.json(req.user));

// GET /api/calendar?month=YYYY-MM
app.get('/api/calendar', (req, res) => {
  const { month } = req.query;
  if (!month || !/^\d{4}-\d{2}$/.test(month)) {
    return res.status(400).json({ error: 'Provide ?month=YYYY-MM' });
  }

  const voterId  = req.user.id;
  const rows     = db
    .prepare('SELECT date, voter_id, voter_name, voter_photo FROM votes WHERE date LIKE ?')
    .all(`${month}%`);

  const dates = {};
  for (const row of rows) {
    if (!dates[row.date]) dates[row.date] = { voters: [], myVote: false };
    dates[row.date].voters.push({ name: row.voter_name, photo: row.voter_photo });
    if (row.voter_id === voterId) dates[row.date].myVote = true;
  }

  const lockedDates = getLockedDates();
  const lockedSet   = new Set(lockedDates);
  const blockedSet  = buildBlockedSet(lockedDates);

  for (const d of Object.keys(dates)) dates[d].locked = lockedSet.has(d);

  res.json({ month, dates, lockedDates, blockedDates: [...blockedSet] });
});

// POST /api/vote  body: { date }
app.post('/api/vote', (req, res) => {
  const { date } = req.body;
  const { id: voterId, name: voterName, photo: voterPhoto } = req.user;

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'Invalid date' });
  }
  if (date < new Date().toISOString().slice(0, 10)) {
    return res.status(400).json({ error: 'Cannot vote on past dates' });
  }

  const lockedDates = getLockedDates();
  const blockedSet  = buildBlockedSet(lockedDates);
  const lockedSet   = new Set(lockedDates);

  if (blockedSet.has(date) && !lockedSet.has(date)) {
    return res.status(400).json({ error: 'That date is locked out by a nearby Boys\' Day' });
  }

  const existing = db
    .prepare('SELECT id FROM votes WHERE date = ? AND voter_id = ?')
    .get(date, voterId);

  if (existing) {
    db.prepare('DELETE FROM votes WHERE date = ? AND voter_id = ?').run(date, voterId);
  } else {
    db.prepare(
      'INSERT OR IGNORE INTO votes (date, voter_id, voter_name, voter_photo) VALUES (?, ?, ?, ?)'
    ).run(date, voterId, voterName, voterPhoto);
  }

  const rows   = db.prepare('SELECT voter_name, voter_photo FROM votes WHERE date = ?').all(date);
  const voters = rows.map(r => ({ name: r.voter_name, photo: r.voter_photo }));

  res.json({
    action:    existing ? 'removed' : 'added',
    date,
    voters,
    voteCount: voters.length,
    locked:    voters.length >= LOCK_THRESHOLD,
  });
});

// GET /api/activities — all suggestions with vote counts, grouped by date
app.get('/api/activities', (req, res) => {
  const voterId = req.user.id;
  const rows = db.prepare(`
    SELECT a.id, a.date, a.suggestion, a.voter_id, a.voter_name,
           COUNT(av.id)                                          AS vote_count,
           MAX(CASE WHEN av.voter_id = ? THEN 1 ELSE 0 END)     AS my_vote
    FROM activities a
    LEFT JOIN activity_votes av ON av.activity_id = a.id
    GROUP BY a.id
    ORDER BY a.date, vote_count DESC, a.created_at
  `).all(voterId);

  const grouped = {};
  for (const r of rows) {
    if (!grouped[r.date]) grouped[r.date] = [];
    grouped[r.date].push({
      id:        r.id,
      suggestion:r.suggestion,
      name:      r.voter_name,
      mine:      r.voter_id === voterId,
      voteCount: r.vote_count,
      myVote:    r.my_vote === 1,
    });
  }
  res.json(grouped);
});

// POST /api/activities/:id/vote — toggle upvote on a suggestion
app.post('/api/activities/:id/vote', (req, res) => {
  const voterId    = req.user.id;
  const activityId = parseInt(req.params.id, 10);

  if (!db.prepare('SELECT id FROM activities WHERE id = ?').get(activityId)) {
    return res.status(404).json({ error: 'Not found' });
  }

  const existing = db
    .prepare('SELECT id FROM activity_votes WHERE activity_id = ? AND voter_id = ?')
    .get(activityId, voterId);

  if (existing) {
    db.prepare('DELETE FROM activity_votes WHERE activity_id = ? AND voter_id = ?').run(activityId, voterId);
  } else {
    db.prepare('INSERT OR IGNORE INTO activity_votes (activity_id, voter_id) VALUES (?, ?)').run(activityId, voterId);
  }

  const { count } = db
    .prepare('SELECT COUNT(*) AS count FROM activity_votes WHERE activity_id = ?')
    .get(activityId);

  res.json({ id: activityId, voteCount: count, myVote: !existing });
});

// POST /api/activities  body: { date, suggestion }
app.post('/api/activities', (req, res) => {
  const { date, suggestion } = req.body;
  const { id: voterId, name: voterName } = req.user;

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'Invalid date' });
  }
  const text = (suggestion || '').trim().slice(0, 120);
  if (!text) return res.status(400).json({ error: 'Suggestion cannot be empty' });

  const { lastInsertRowid } = db
    .prepare('INSERT INTO activities (date, suggestion, voter_id, voter_name) VALUES (?, ?, ?, ?)')
    .run(date, text, voterId, voterName);

  res.json({ id: lastInsertRowid, date, suggestion: text, name: voterName, mine: true });
});

// DELETE /api/activities/:id — only own suggestions
app.delete('/api/activities/:id', (req, res) => {
  const { id: voterId } = req.user;
  const { id } = req.params;
  const row = db.prepare('SELECT voter_id FROM activities WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  if (row.voter_id !== voterId) return res.status(403).json({ error: 'Not yours' });
  db.prepare('DELETE FROM activities WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`Boys' Day on :${PORT} — ${BASE_URL}`));
