const express = require('express');
const Database = require('better-sqlite3');
const cookieParser = require('cookie-parser');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'boysday.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS votes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    date        TEXT    NOT NULL,
    voter_id    TEXT    NOT NULL,
    voter_name  TEXT    NOT NULL DEFAULT 'Someone',
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(date, voter_id)
  )
`);

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// Ensure voter_id cookie exists on every request
app.use((req, res, next) => {
  if (!req.cookies.voter_id) {
    const id = uuidv4();
    res.cookie('voter_id', id, {
      maxAge: 365 * 24 * 60 * 60 * 1000,
      httpOnly: true,
      sameSite: 'lax',
    });
    req.voterId = id;
  } else {
    req.voterId = req.cookies.voter_id;
  }
  next();
});

// ── Helpers ──────────────────────────────────────────────────────────────────

const LOCK_THRESHOLD = 4;
const BLOCKED_DAYS   = 14;

function getLockedDates() {
  return db
    .prepare(`SELECT date FROM votes GROUP BY date HAVING COUNT(*) >= ?`)
    .all(LOCK_THRESHOLD)
    .map(r => r.date);
}

function buildBlockedSet(lockedDates) {
  const blocked = new Set();
  for (const locked of lockedDates) {
    const base = new Date(locked + 'T00:00:00');
    for (let i = 1; i <= BLOCKED_DAYS; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      blocked.add(d.toISOString().slice(0, 10));
    }
  }
  return blocked;
}

// ── Routes ────────────────────────────────────────────────────────────────────

// GET /api/calendar?month=YYYY-MM
app.get('/api/calendar', (req, res) => {
  const { month } = req.query;
  if (!month || !/^\d{4}-\d{2}$/.test(month)) {
    return res.status(400).json({ error: 'Provide ?month=YYYY-MM' });
  }

  const voterId = req.voterId;

  // All votes for the requested month
  const monthRows = db
    .prepare(`SELECT date, voter_id, voter_name FROM votes WHERE date LIKE ?`)
    .all(`${month}%`);

  // Build per-date map: { [date]: { voters: string[], myVote: bool } }
  const dates = {};
  for (const row of monthRows) {
    if (!dates[row.date]) dates[row.date] = { voters: [], myVote: false };
    dates[row.date].voters.push(row.voter_name);
    if (row.voter_id === voterId) dates[row.date].myVote = true;
  }

  const lockedDates = getLockedDates();
  const lockedSet   = new Set(lockedDates);
  const blockedSet  = buildBlockedSet(lockedDates);

  // Annotate locked flag on dates map
  for (const d of Object.keys(dates)) {
    dates[d].locked = lockedSet.has(d);
  }

  res.json({
    month,
    dates,
    lockedDates,
    blockedDates: [...blockedSet],
  });
});

// POST /api/vote  body: { date, name }
app.post('/api/vote', (req, res) => {
  const { date, name } = req.body;
  const voterId = req.voterId;

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'Invalid date' });
  }

  const today = new Date().toISOString().slice(0, 10);
  if (date < today) {
    return res.status(400).json({ error: 'Cannot vote on past dates' });
  }

  const lockedDates = getLockedDates();
  const blockedSet  = buildBlockedSet(lockedDates);
  const lockedSet   = new Set(lockedDates);

  if (blockedSet.has(date) && !lockedSet.has(date)) {
    return res.status(400).json({ error: 'Date is blacked out (within 2 weeks of a locked date)' });
  }

  const voterName = ((name || '').trim() || 'Someone').slice(0, 30);

  // Toggle vote
  const existing = db
    .prepare(`SELECT id FROM votes WHERE date = ? AND voter_id = ?`)
    .get(date, voterId);

  if (existing) {
    db.prepare(`DELETE FROM votes WHERE date = ? AND voter_id = ?`).run(date, voterId);
  } else {
    db.prepare(
      `INSERT OR IGNORE INTO votes (date, voter_id, voter_name) VALUES (?, ?, ?)`
    ).run(date, voterId, voterName);
  }

  const voters = db
    .prepare(`SELECT voter_name FROM votes WHERE date = ?`)
    .all(date)
    .map(r => r.voter_name);

  res.json({
    action:     existing ? 'removed' : 'added',
    date,
    voters,
    voteCount:  voters.length,
    locked:     voters.length >= LOCK_THRESHOLD,
  });
});

// POST /api/name  body: { name }  — persist display name in a JS-readable cookie
app.post('/api/name', (req, res) => {
  const raw = (req.body.name || '').trim().slice(0, 30);
  if (!raw) return res.status(400).json({ error: 'Name required' });
  res.cookie('voter_name', raw, {
    maxAge: 365 * 24 * 60 * 60 * 1000,
    httpOnly: false,
    sameSite: 'lax',
  });
  res.json({ name: raw });
});

app.listen(PORT, () => console.log(`Boys' Day running on :${PORT}`));
