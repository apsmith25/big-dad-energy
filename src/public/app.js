/* Boys' Day — Google SSO edition */

const LOCK_THRESHOLD = 4;
const BLOCKED_DAYS   = 14;
const MAX_FWD_MONTHS = 6;

// ── State ─────────────────────────────────────────────────────────────────────
let currentYear, currentMonth;
let calData = null;
let me      = null;  // { id, name, photo, email } from /api/me

// ── Boot ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  // Load current user
  try {
    const r = await fetch('/api/me');
    if (!r.ok) { location.href = '/login'; return; }
    me = await r.json();
  } catch {
    location.href = '/login';
    return;
  }

  // Populate header
  const avatar = document.getElementById('user-avatar');
  avatar.src = me.photo || '';
  avatar.style.display = me.photo ? 'block' : 'none';
  document.getElementById('user-name').textContent = me.name.split(' ')[0];

  // Info strip toggle
  const toggle = document.getElementById('info-toggle');
  const body   = document.getElementById('info-body');
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', String(!open));
    body.hidden = open;
  });

  // Month nav
  const now    = new Date();
  currentYear  = now.getFullYear();
  currentMonth = now.getMonth();

  document.getElementById('prev-btn').addEventListener('click', prevMonth);
  document.getElementById('next-btn').addEventListener('click', nextMonth);

  loadCalendar();
});

// ── Month nav ─────────────────────────────────────────────────────────────────
function monthKey() {
  return `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
}

function isCurrentMonth() {
  const n = new Date();
  return currentYear === n.getFullYear() && currentMonth === n.getMonth();
}

function isMaxMonth() {
  const n   = new Date();
  const max = new Date(n.getFullYear(), n.getMonth() + MAX_FWD_MONTHS, 1);
  return new Date(currentYear, currentMonth + 1, 1) > max;
}

function prevMonth() {
  if (isCurrentMonth()) return;
  currentMonth === 0 ? (currentMonth = 11, currentYear--) : currentMonth--;
  loadCalendar();
}

function nextMonth() {
  if (isMaxMonth()) return;
  currentMonth === 11 ? (currentMonth = 0, currentYear++) : currentMonth++;
  loadCalendar();
}

function updateNavButtons() {
  document.getElementById('prev-btn').disabled = isCurrentMonth();
  document.getElementById('next-btn').disabled = isMaxMonth();
}

// ── Load & render ─────────────────────────────────────────────────────────────
async function loadCalendar() {
  document.getElementById('month-label').textContent = fmtMonth(currentYear, currentMonth);
  updateNavButtons();
  try {
    const r = await fetch(`/api/calendar?month=${monthKey()}`);
    calData  = await r.json();
  } catch {
    showToast('Could not load calendar');
    return;
  }
  renderCalendar();
}

function renderCalendar() {
  const grid       = document.getElementById('cal-grid');
  grid.innerHTML   = '';

  const today      = todayStr();
  const firstDay   = new Date(currentYear, currentMonth, 1).getDay();
  const daysInMonth= new Date(currentYear, currentMonth + 1, 0).getDate();
  const lockedSet  = new Set(calData.lockedDates  || []);
  const blockedSet = new Set(calData.blockedDates || []);

  // Leading empty cells
  for (let i = 0; i < firstDay; i++) {
    const el = document.createElement('div');
    el.className = 'cal-cell empty';
    grid.appendChild(el);
  }

  let hasAnyVotes = false;

  for (let d = 1; d <= daysInMonth; d++) {
    const ds       = `${monthKey()}-${String(d).padStart(2, '0')}`;
    const isPast   = ds < today;
    const isToday  = ds === today;
    const isLocked = lockedSet.has(ds);
    const isBlocked= blockedSet.has(ds) && !isLocked;
    const info     = calData.dates[ds] || { voters: [], myVote: false };
    const count    = info.voters.length;
    const myVote   = info.myVote;

    if (count > 0) hasAnyVotes = true;

    const cell = document.createElement('div');
    cell.className = 'cal-cell';
    cell.dataset.date = ds;

    if (isPast)        cell.classList.add('past');
    else if (isBlocked)cell.classList.add('blocked');
    else if (isLocked) cell.classList.add('locked');
    else if (myVote)   cell.classList.add('voted');
    else if (count > 0)cell.classList.add('partial');
    if (isToday)       cell.classList.add('today');

    // Date number
    const dateEl = document.createElement('div');
    dateEl.className = 'cell-date';
    dateEl.textContent = d;
    cell.appendChild(dateEl);

    // Lock icon
    if (isLocked) {
      const lockEl = document.createElement('div');
      lockEl.className = 'cell-lock';
      lockEl.textContent = '🔒';
      cell.appendChild(lockEl);
    }

    // Voter avatars (max 4)
    if (count > 0) {
      const avsEl = document.createElement('div');
      avsEl.className = 'cell-avatars';
      info.voters.slice(0, 4).forEach(v => {
        if (v.photo) {
          const img = document.createElement('img');
          img.className = 'cell-av';
          img.src = v.photo;
          img.alt = v.name;
          img.referrerPolicy = 'no-referrer';
          img.title = v.name.split(' ')[0];
          img.onerror = () => img.replaceWith(fallbackAv(v.name));
          avsEl.appendChild(img);
        } else {
          avsEl.appendChild(fallbackAv(v.name));
        }
      });
      cell.appendChild(avsEl);
    }

    // Vote count badge (only when not locked)
    if (count > 0 && !isLocked) {
      const countEl = document.createElement('div');
      countEl.className = 'cell-count';
      countEl.textContent = `${count}/${LOCK_THRESHOLD}`;
      cell.appendChild(countEl);
    }

    if (!isPast && !isBlocked && !isLocked) {
      cell.addEventListener('click', () => handleVote(ds));
    }

    grid.appendChild(cell);
  }

  // Empty state — show if no votes exist in the whole month
  if (!hasAnyVotes) {
    const es = document.createElement('div');
    es.className = 'cal-empty-state';
    es.innerHTML = `<strong>No votes yet this month</strong>Tap a date you're free — first vote in!`;
    grid.appendChild(es);
  }
}

function fallbackAv(name) {
  const el = document.createElement('div');
  el.className = 'cell-av-fallback';
  el.title = name.split(' ')[0];
  el.textContent = name.charAt(0).toUpperCase();
  return el;
}

// ── Vote ──────────────────────────────────────────────────────────────────────
async function handleVote(ds) {
  const cell = document.querySelector(`[data-date="${ds}"]`);
  cell.classList.remove('tap-flash');
  void cell.offsetWidth;
  cell.classList.add('tap-flash');

  let res, data;
  try {
    res  = await fetch('/api/vote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: ds }),
    });
    data = await res.json();
  } catch {
    showToast('Network error — try again');
    return;
  }

  if (!res.ok) { showToast(data.error || 'Cannot vote here'); return; }

  // Update local state
  if (!calData.dates) calData.dates = {};
  calData.dates[ds] = { voters: data.voters, myVote: data.action === 'added', locked: data.locked };

  if (data.locked) {
    if (!calData.lockedDates.includes(ds)) calData.lockedDates.push(ds);
    calData.blockedDates = rebuildBlocked(calData.lockedDates);
    showToast(`🔒 ${fmtDate(ds)} is LOCKED IN — start the group chat`);
  } else {
    const idx = calData.lockedDates.indexOf(ds);
    if (idx > -1) { calData.lockedDates.splice(idx, 1); calData.blockedDates = rebuildBlocked(calData.lockedDates); }
    if (data.action === 'added') {
      const need = LOCK_THRESHOLD - data.voteCount;
      showToast(`✅ You're in for ${fmtDate(ds)} — ${need} more vote${need !== 1 ? 's' : ''} needed`);
    } else {
      showToast(`Removed your vote for ${fmtDate(ds)}`);
    }
  }

  renderCalendar();
}

function rebuildBlocked(lockedDates) {
  const s = new Set();
  for (const ld of lockedDates) {
    const base = new Date(ld + 'T00:00:00');
    for (let i = 1; i <= BLOCKED_DAYS; i++) {
      const d = new Date(base); d.setDate(base.getDate() + i);
      s.add(d.toISOString().slice(0, 10));
    }
  }
  return [...s];
}

// ── Toast ─────────────────────────────────────────────────────────────────────
let toastTimer;
function showToast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 3200);
}

// ── Utilities ─────────────────────────────────────────────────────────────────
function todayStr() { return new Date().toISOString().slice(0, 10); }

function fmtMonth(y, m) {
  return new Date(y, m, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function fmtDate(ds) {
  return new Date(ds + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
