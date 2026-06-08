/* Big Dad Energy — meetup voting app */

const LOCK_THRESHOLD = 4;
const BLOCKED_DAYS   = 14;
const MAX_FWD_MONTHS = 6;

// ── State ─────────────────────────────────────────────────────────────────────
let currentYear, currentMonth;
let calData    = null;
let activities = {};   // { [date]: [{ id, suggestion, name, mine }] }
let me         = null;

// Track which date the activity modal is open for
let actModalDate = null;

// ── Boot ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  try {
    const r = await fetch('/api/me');
    if (!r.ok) { location.href = '/login'; return; }
    me = await r.json();
  } catch {
    location.href = '/login';
    return;
  }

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

  // Activity modal wiring
  document.getElementById('act-modal-close').addEventListener('click', closeActModal);
  document.getElementById('act-overlay').addEventListener('click', e => {
    if (e.target === document.getElementById('act-overlay')) closeActModal();
  });
  document.getElementById('act-submit').addEventListener('click', submitActivity);
  document.getElementById('act-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') submitActivity();
  });

  // Month nav
  const now    = new Date();
  currentYear  = now.getFullYear();
  currentMonth = now.getMonth();

  document.getElementById('prev-btn').addEventListener('click', prevMonth);
  document.getElementById('next-btn').addEventListener('click', nextMonth);

  await loadCalendar();   // calData must exist before renderActivities
  await loadActivities();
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

// ── Calendar ──────────────────────────────────────────────────────────────────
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

    if (count > 0) hasAnyVotes = true;

    const cell = document.createElement('div');
    cell.className = 'cal-cell';
    cell.dataset.date = ds;

    if (isPast)         cell.classList.add('past');
    else if (isBlocked) cell.classList.add('blocked');
    else if (isLocked)  cell.classList.add('locked');
    else if (info.myVote) cell.classList.add('voted');
    else if (count > 0)   cell.classList.add('partial');
    if (isToday)          cell.classList.add('today');

    const dateEl = document.createElement('div');
    dateEl.className = 'cell-date';
    dateEl.textContent = d;
    cell.appendChild(dateEl);

    if (isLocked) {
      const lockEl = document.createElement('div');
      lockEl.className = 'cell-lock';
      lockEl.textContent = '🔒';
      cell.appendChild(lockEl);
      const hintEl = document.createElement('div');
      hintEl.className = 'cell-locked-hint';
      hintEl.textContent = '💡 ideas';
      cell.appendChild(hintEl);
    }

    if (count > 0) {
      const avsEl = document.createElement('div');
      avsEl.className = 'cell-avatars';
      info.voters.slice(0, 4).forEach(v => avsEl.appendChild(makeAvatar(v)));
      cell.appendChild(avsEl);
    }

    if (count > 0 && !isLocked) {
      const countEl = document.createElement('div');
      countEl.className = 'cell-count';
      countEl.textContent = `${count}/${LOCK_THRESHOLD}`;
      cell.appendChild(countEl);
    }

    if (isLocked) {
      cell.addEventListener('click', () => openActModal(ds));
    } else if (!isPast && !isBlocked) {
      cell.addEventListener('click', () => handleVote(ds));
    }

    grid.appendChild(cell);
  }

  if (!hasAnyVotes) {
    const es = document.createElement('div');
    es.className = 'cal-empty-state';
    es.innerHTML = `<strong>No votes yet this month</strong>Tap a date you're free — first vote in!`;
    grid.appendChild(es);
  }
}

function makeAvatar(v) {
  if (v.photo) {
    const img = document.createElement('img');
    img.className = 'cell-av';
    img.src = v.photo;
    img.alt = v.name;
    img.title = v.name.split(' ')[0];
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.replaceWith(makeFallbackAv(v.name));
    return img;
  }
  return makeFallbackAv(v.name);
}

function makeFallbackAv(name) {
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

  if (!calData.dates) calData.dates = {};
  calData.dates[ds] = { voters: data.voters, myVote: data.action === 'added', locked: data.locked };

  if (data.locked) {
    if (!calData.lockedDates.includes(ds)) calData.lockedDates.push(ds);
    calData.blockedDates = rebuildBlocked(calData.lockedDates);
    showToast(`🔒 ${fmtDate(ds)} is locked in — Big Dad Energy confirmed`);
    renderActivities();
  } else {
    const idx = calData.lockedDates.indexOf(ds);
    if (idx > -1) {
      calData.lockedDates.splice(idx, 1);
      calData.blockedDates = rebuildBlocked(calData.lockedDates);
      renderActivities();
    }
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

// ── Activities ────────────────────────────────────────────────────────────────
async function loadActivities() {
  try {
    const r  = await fetch('/api/activities');
    activities = await r.json();
  } catch {
    activities = {};
  }
  renderActivities();
}

function renderActivities() {
  const section = document.getElementById('activities-section');
  const table   = document.getElementById('activities-table');

  // Collect all locked dates across all months (not just current)
  const allLocked = calData?.lockedDates || [];

  // Also include dates that have activities but might not be locked yet
  const allDatesWithActivity = Object.keys(activities);
  const allDates = [...new Set([...allLocked, ...allDatesWithActivity])]
    .filter(d => d >= todayStr())
    .sort();

  if (allDates.length === 0) {
    section.hidden = true;
    return;
  }

  section.hidden = false;
  table.innerHTML = '';

  for (const date of allDates) {
    const suggestions = activities[date] || [];
    const isLocked    = allLocked.includes(date);

    const row = document.createElement('div');
    row.className = 'act-row';

    // Date cell
    const dateCell = document.createElement('div');
    dateCell.className = 'act-date-cell';
    const d = new Date(date + 'T00:00:00');
    dateCell.innerHTML = `
      <div class="act-date-day">${d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' })}</div>
      <div class="act-date-month">${d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}${isLocked ? ' 🔒' : ''}</div>
    `;

    // Suggestions cell
    const sugsCell = document.createElement('div');
    sugsCell.className = 'act-suggestions';

    if (suggestions.length === 0) {
      const none = document.createElement('div');
      none.className = 'act-none';
      none.textContent = 'No ideas yet';
      sugsCell.appendChild(none);
    } else {
      for (const s of suggestions) {
        sugsCell.appendChild(makeSuggestionRow(s, date));
      }
    }

    const addBtn = document.createElement('button');
    addBtn.className = 'act-add-btn';
    addBtn.textContent = '+ Suggest something';
    addBtn.addEventListener('click', () => openActModal(date));
    sugsCell.appendChild(addBtn);

    row.appendChild(dateCell);
    row.appendChild(sugsCell);
    table.appendChild(row);
  }
}

// ── Activity modal ────────────────────────────────────────────────────────────
function openActModal(date) {
  actModalDate = date;
  const d = new Date(date + 'T00:00:00');
  document.getElementById('act-modal-date').textContent =
    d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

  // Populate existing suggestions
  const existing = document.getElementById('act-existing');
  existing.innerHTML = '';
  const sugs = activities[date] || [];
  if (sugs.length === 0) {
    existing.innerHTML = `<div class="act-existing-empty">No suggestions yet — be first!</div>`;
  } else {
    for (const s of sugs) {
      existing.appendChild(makeSuggestionRow(s, date, true));
    }
  }

  document.getElementById('act-input').value = '';
  document.getElementById('act-overlay').classList.remove('hidden');
  setTimeout(() => document.getElementById('act-input').focus(), 80);
}

function closeActModal() {
  document.getElementById('act-overlay').classList.add('hidden');
  actModalDate = null;
}

async function submitActivity() {
  const input = document.getElementById('act-input');
  const text  = input.value.trim();
  if (!text || !actModalDate) return;

  let res, data;
  try {
    res  = await fetch('/api/activities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: actModalDate, suggestion: text }),
    });
    data = await res.json();
  } catch {
    showToast('Could not save — try again');
    return;
  }

  if (!res.ok) { showToast(data.error || 'Error'); return; }

  if (!activities[actModalDate]) activities[actModalDate] = [];
  activities[actModalDate].push({ ...data, mine: true });

  closeActModal();
  renderActivities();
  showToast('💡 Idea added!');
}

// Build a single suggestion row used in both the table and the modal
// inModal=true uses the .act-existing-item style; false uses .act-item
function makeSuggestionRow(s, date, inModal = false) {
  const el = document.createElement('div');
  el.className = inModal ? 'act-existing-item' : 'act-item';
  el.dataset.activityId = s.id;

  const text = document.createElement('span');
  text.className = inModal ? 'act-existing-text' : 'act-item-text';
  text.textContent = `💡 ${s.suggestion}`;

  const by = document.createElement('span');
  by.className = inModal ? 'act-existing-by' : 'act-item-by';
  by.textContent = s.name.split(' ')[0];

  const voteBtn = document.createElement('button');
  voteBtn.className = `act-vote-btn${s.myVote ? ' voted' : ''}`;
  voteBtn.title = s.myVote ? 'Remove vote' : 'Vote for this';
  voteBtn.innerHTML = `👍 <span class="act-vote-count">${s.voteCount}</span>`;
  voteBtn.addEventListener('click', e => {
    e.stopPropagation();
    voteActivity(s.id, date);
  });

  el.appendChild(text);
  el.appendChild(by);

  if (s.mine) {
    const del = document.createElement('button');
    del.className = 'act-delete';
    del.title = 'Remove my suggestion';
    del.textContent = '✕';
    del.addEventListener('click', e => { e.stopPropagation(); deleteActivity(s.id, date); });
    el.appendChild(del);
  }

  el.appendChild(voteBtn);
  return el;
}

async function voteActivity(id, date) {
  let res, data;
  try {
    res  = await fetch(`/api/activities/${id}/vote`, { method: 'POST' });
    data = await res.json();
  } catch {
    showToast('Could not vote — try again');
    return;
  }
  if (!res.ok) { showToast(data.error || 'Error'); return; }

  // Update local state
  for (const arr of Object.values(activities)) {
    const s = arr.find(a => a.id === id);
    if (s) { s.voteCount = data.voteCount; s.myVote = data.myVote; break; }
  }

  renderActivities();
  // If the modal is open for this date, refresh it too
  if (actModalDate === date) openActModal(date);
}

async function deleteActivity(id, date) {
  try {
    await fetch(`/api/activities/${id}`, { method: 'DELETE' });
  } catch {
    showToast('Could not remove — try again');
    return;
  }
  activities[date] = (activities[date] || []).filter(s => s.id !== id);
  renderActivities();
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
function escHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
