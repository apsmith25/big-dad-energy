/* Boys' Day — calendar voting app */

const LOCK_THRESHOLD = 4;
const BLOCKED_DAYS   = 14;
const MAX_FWD_MONTHS = 6;

// ── State ─────────────────────────────────────────────────────────────────────
let currentYear, currentMonth;
let calData = null;
let voterName = getCookie('voter_name') || '';

// ── Boot ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  const now = new Date();
  currentYear  = now.getFullYear();
  currentMonth = now.getMonth(); // 0-indexed

  // Wire controls
  document.getElementById('name-btn').addEventListener('click', submitName);
  document.getElementById('name-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') submitName();
  });
  document.getElementById('name-chip').addEventListener('click', showNameModal);
  document.getElementById('prev-btn').addEventListener('click', prevMonth);
  document.getElementById('next-btn').addEventListener('click', nextMonth);

  if (!voterName) {
    showNameModal();
  } else {
    startApp();
  }
});

function startApp() {
  document.getElementById('name-chip').textContent = `👋 ${voterName}`;
  loadCalendar();
}

// ── Name modal ────────────────────────────────────────────────────────────────
function showNameModal() {
  document.getElementById('name-overlay').classList.remove('hidden');
  setTimeout(() => document.getElementById('name-input').focus(), 80);
}

function hideNameModal() {
  document.getElementById('name-overlay').classList.add('hidden');
}

async function submitName() {
  const input = document.getElementById('name-input');
  const name  = input.value.trim();
  if (!name) { input.focus(); return; }

  await fetch('/api/name', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  }).catch(() => {});

  voterName = name;
  hideNameModal();
  startApp();
}

// ── Month navigation ──────────────────────────────────────────────────────────
function monthKey() {
  return `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
}

function prevMonth() {
  if (isCurrentMonth()) return;
  if (currentMonth === 0) { currentMonth = 11; currentYear--; }
  else currentMonth--;
  loadCalendar();
}

function nextMonth() {
  if (isMaxMonth()) return;
  if (currentMonth === 11) { currentMonth = 0; currentYear++; }
  else currentMonth++;
  loadCalendar();
}

function isCurrentMonth() {
  const now = new Date();
  return currentYear === now.getFullYear() && currentMonth === now.getMonth();
}

function isMaxMonth() {
  const now    = new Date();
  const maxDt  = new Date(now.getFullYear(), now.getMonth() + MAX_FWD_MONTHS, 1);
  const nextDt = new Date(currentYear, currentMonth + 1, 1);
  return nextDt > maxDt;
}

function updateNavButtons() {
  document.getElementById('prev-btn').disabled = isCurrentMonth();
  document.getElementById('next-btn').disabled = isMaxMonth();
}

// ── Calendar load & render ────────────────────────────────────────────────────
async function loadCalendar() {
  document.getElementById('month-label').textContent = formatMonthLabel(currentYear, currentMonth);
  updateNavButtons();

  try {
    const res = await fetch(`/api/calendar?month=${monthKey()}`);
    calData = await res.json();
  } catch {
    showToast('Could not load calendar');
    return;
  }
  renderCalendar();
}

function renderCalendar() {
  const grid   = document.getElementById('cal-grid');
  grid.innerHTML = '';

  const today        = todayStr();
  const firstWeekday = new Date(currentYear, currentMonth, 1).getDay(); // 0=Sun
  const daysInMonth  = new Date(currentYear, currentMonth + 1, 0).getDate();
  const lockedSet    = new Set(calData.lockedDates  || []);
  const blockedSet   = new Set(calData.blockedDates || []);

  // Leading empty cells
  for (let i = 0; i < firstWeekday; i++) {
    const el = document.createElement('div');
    el.className = 'cal-cell empty';
    grid.appendChild(el);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr  = `${monthKey()}-${String(d).padStart(2, '0')}`;
    const isPast   = dateStr < today;
    const isLocked = lockedSet.has(dateStr);
    // Only render blackout if not locked itself (locked dates stay green even if within 14d of another)
    const isBlocked = blockedSet.has(dateStr) && !isLocked;

    const info   = calData.dates[dateStr] || { voters: [], myVote: false };
    const myVote = info.myVote;
    const count  = info.voters.length;

    const cell = document.createElement('div');
    cell.className = 'cal-cell';
    cell.dataset.date = dateStr;

    if (isPast)       cell.classList.add('past');
    else if (isBlocked) cell.classList.add('blocked');
    else if (isLocked)  cell.classList.add('locked');
    else if (myVote)    cell.classList.add('voted');
    else if (count > 0) cell.classList.add('partial');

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

    // Voter names (first name only, max 3 shown)
    if (count > 0) {
      const namesEl = document.createElement('div');
      namesEl.className = 'cell-names';
      namesEl.textContent = info.voters
        .slice(0, 3)
        .map(n => n.split(' ')[0])
        .join('\n');
      cell.appendChild(namesEl);
    }

    // Vote count badge (not shown when locked — names do the job)
    if (count > 0 && !isLocked) {
      const countEl = document.createElement('div');
      countEl.className = 'cell-count';
      countEl.textContent = `${count}/${LOCK_THRESHOLD}`;
      cell.appendChild(countEl);
    }

    // Click handler — only on tappable dates
    if (!isPast && !isBlocked && !isLocked) {
      cell.addEventListener('click', () => handleVote(dateStr));
    }

    grid.appendChild(cell);
  }
}

// ── Vote ──────────────────────────────────────────────────────────────────────
async function handleVote(dateStr) {
  if (!voterName) { showNameModal(); return; }

  const cell = document.querySelector(`[data-date="${dateStr}"]`);
  cell.classList.remove('tap-flash');
  void cell.offsetWidth; // reflow to restart animation
  cell.classList.add('tap-flash');

  let res, data;
  try {
    res  = await fetch('/api/vote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: dateStr, name: voterName }),
    });
    data = await res.json();
  } catch {
    showToast('Network error — try again');
    return;
  }

  if (!res.ok) {
    showToast(data.error || 'Cannot vote here');
    return;
  }

  // Update local state
  if (!calData.dates) calData.dates = {};
  calData.dates[dateStr] = {
    voters: data.voters,
    myVote: data.action === 'added',
    locked: data.locked,
  };

  if (data.locked) {
    if (!calData.lockedDates.includes(dateStr)) {
      calData.lockedDates.push(dateStr);
    }
    calData.blockedDates = rebuildBlockedDates(calData.lockedDates);
    showToast(`🔒 ${formatDateFriendly(dateStr)} is LOCKED IN! Get ready boys`);
  } else {
    // May have become unlocked (someone un-voted past threshold)
    const idx = calData.lockedDates.indexOf(dateStr);
    if (idx > -1) {
      calData.lockedDates.splice(idx, 1);
      calData.blockedDates = rebuildBlockedDates(calData.lockedDates);
    }
    if (data.action === 'added') {
      const remaining = LOCK_THRESHOLD - data.voteCount;
      showToast(`✅ You're in for ${formatDateFriendly(dateStr)} — ${remaining} more needed!`);
    } else {
      showToast(`Removed your vote for ${formatDateFriendly(dateStr)}`);
    }
  }

  renderCalendar();
}

function rebuildBlockedDates(lockedDates) {
  const blocked = new Set();
  for (const ld of lockedDates) {
    const base = new Date(ld + 'T00:00:00');
    for (let i = 1; i <= BLOCKED_DAYS; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      blocked.add(d.toISOString().slice(0, 10));
    }
  }
  return [...blocked];
}

// ── Toast ─────────────────────────────────────────────────────────────────────
let toastTimer = null;

function showToast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 3000);
}

// ── Utilities ─────────────────────────────────────────────────────────────────
function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function formatMonthLabel(year, month) {
  return new Date(year, month, 1).toLocaleDateString('en-US', {
    month: 'long', year: 'numeric',
  });
}

function formatDateFriendly(dateStr) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric',
  });
}

function getCookie(name) {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : '';
}
