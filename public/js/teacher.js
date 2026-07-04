// ============================================================
//  TEACHER DASHBOARD — teacher.js
// ============================================================

const API = '';  // Same origin
let activeSession = null;
let qrInstance = null;
let tokenPollInterval = null;
let attendancePollInterval = null;
let timerAnimFrame = null;
let tokenFetchedAt = 0;

// --- DOM refs ---
const alertArea = document.getElementById('alert-area');
const sectionCreate = document.getElementById('section-create');
const sectionActive = document.getElementById('section-active');
const formCreate = document.getElementById('form-create-session');
const classNameInput = document.getElementById('class-name');
const activeClassName = document.getElementById('active-class-name');
const qrDisplay = document.getElementById('qr-display');
const timerFill = document.getElementById('timer-fill');
const timerText = document.getElementById('timer-text');
const attendanceCount = document.getElementById('attendance-count');
const attendanceBody = document.getElementById('attendance-body');
const attendanceEmpty = document.getElementById('attendance-empty');
const btnEndSession = document.getElementById('btn-end-session');
const btnExport = document.getElementById('btn-export');
const sessionHistory = document.getElementById('session-history');

// ============================================================
//  ALERTS
// ============================================================
function showAlert(message, type = 'info') {
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  alertArea.innerHTML = `<div class="alert alert-${type}">${icons[type] || ''} ${message}</div>`;
  setTimeout(() => { alertArea.innerHTML = ''; }, 5000);
}

// ============================================================
//  CREATE SESSION
// ============================================================
formCreate.addEventListener('submit', async (e) => {
  e.preventDefault();
  const className = classNameInput.value.trim();
  if (!className) return;

  try {
    const res = await fetch(`${API}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ className })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    activeSession = data.session;
    activateSession();
    showAlert(`Session "${className}" is now live!`, 'success');
  } catch (err) {
    showAlert(err.message, 'error');
  }
});

// ============================================================
//  ACTIVATE SESSION (show QR, start polling)
// ============================================================
function activateSession() {
  sectionCreate.style.display = 'none';
  sectionActive.style.display = 'block';
  activeClassName.textContent = activeSession.className;

  // Init QR code
  qrDisplay.innerHTML = '';
  qrInstance = new QRCode(qrDisplay, {
    text: 'loading...',
    width: 280,
    height: 280,
    colorDark: '#000000',
    colorLight: '#ffffff',
    correctLevel: QRCode.CorrectLevel.M
  });

  // Start token polling
  fetchAndUpdateToken();
  tokenPollInterval = setInterval(fetchAndUpdateToken, 4500);

  // Start attendance polling
  fetchAttendance();
  attendancePollInterval = setInterval(fetchAttendance, 3000);

  // Start timer animation
  startTimerAnimation();
}

// ============================================================
//  TOKEN FETCHING & QR UPDATE
// ============================================================
async function fetchAndUpdateToken() {
  if (!activeSession) return;
  try {
    const res = await fetch(`${API}/api/session/${activeSession.id}/token`);
    const data = await res.json();
    if (!res.ok) {
      if (data.error === 'Session has ended') {
        deactivateSession();
      }
      return;
    }

    // Build the URL that the QR code encodes
    const origin = window.location.origin;
    const qrUrl = `${origin}/student.html?sid=${data.sessionId}&token=${data.token}`;
    
    qrInstance.makeCode(qrUrl);
    tokenFetchedAt = Date.now();
  } catch (err) {
    console.error('Token fetch error:', err);
  }
}

// ============================================================
//  TIMER BAR ANIMATION
// ============================================================
function startTimerAnimation() {
  function animate() {
    const elapsed = Date.now() - tokenFetchedAt;
    const pct = Math.min(100, (elapsed / 5000) * 100);
    timerFill.style.width = `${100 - pct}%`;
    const remaining = Math.max(0, Math.ceil((5000 - elapsed) / 1000));
    timerText.textContent = `${remaining}s`;
    timerAnimFrame = requestAnimationFrame(animate);
  }
  animate();
}

// ============================================================
//  ATTENDANCE POLLING
// ============================================================
async function fetchAttendance() {
  if (!activeSession) return;
  try {
    const res = await fetch(`${API}/api/session/${activeSession.id}/attendance`);
    const data = await res.json();
    if (!res.ok) return;

    attendanceCount.textContent = data.count;

    if (data.count === 0) {
      attendanceEmpty.style.display = 'block';
      document.getElementById('attendance-table').style.display = 'none';
    } else {
      attendanceEmpty.style.display = 'none';
      document.getElementById('attendance-table').style.display = 'table';
      attendanceBody.innerHTML = data.attendance.map((a, i) => `
        <tr>
          <td>${i + 1}</td>
          <td>${a.studentId}</td>
          <td>${a.name}</td>
          <td>${new Date(a.checkedInAt).toLocaleTimeString()}</td>
        </tr>
      `).join('');
    }

    // Check if session was ended externally
    if (!data.session.active) {
      deactivateSession();
    }
  } catch (err) {
    console.error('Attendance fetch error:', err);
  }
}

// ============================================================
//  END SESSION
// ============================================================
btnEndSession.addEventListener('click', async () => {
  if (!activeSession) return;
  if (!confirm('Are you sure you want to end this session? All students will be unlocked.')) return;

  try {
    const res = await fetch(`${API}/api/session/${activeSession.id}/end`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    deactivateSession();
    showAlert('Session ended successfully. All students unlocked.', 'success');
  } catch (err) {
    showAlert(err.message, 'error');
  }
});

function deactivateSession() {
  clearInterval(tokenPollInterval);
  clearInterval(attendancePollInterval);
  cancelAnimationFrame(timerAnimFrame);
  activeSession = null;
  sectionActive.style.display = 'none';
  sectionCreate.style.display = 'block';
  classNameInput.value = '';
  loadSessionHistory();
}

// ============================================================
//  EXPORT CSV
// ============================================================
btnExport.addEventListener('click', () => {
  if (!activeSession) return;
  window.open(`${API}/api/session/${activeSession.id}/export`, '_blank');
});

// ============================================================
//  SESSION HISTORY
// ============================================================
async function loadSessionHistory() {
  try {
    const res = await fetch(`${API}/api/sessions`);
    const list = await res.json();
    const past = list.filter(s => !s.active);

    if (past.length === 0) {
      sessionHistory.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📁</div>
          <p>No past sessions yet.</p>
        </div>`;
      return;
    }

    sessionHistory.innerHTML = past.map(s => `
      <div class="session-item" onclick="viewSessionAttendance('${s.id}')">
        <div class="session-info">
          <h3>${s.className}</h3>
          <p>${new Date(s.createdAt).toLocaleDateString()} · ${new Date(s.createdAt).toLocaleTimeString()}</p>
        </div>
        <div class="session-meta">
          <span class="badge badge-ended">Ended</span>
          <span class="text-sm text-muted">${s.studentCount} student${s.studentCount !== 1 ? 's' : ''}</span>
        </div>
      </div>
    `).join('');
  } catch (err) {
    console.error('History load error:', err);
  }
}

// View past session attendance (download CSV)
window.viewSessionAttendance = function(sessionId) {
  window.open(`${API}/api/session/${sessionId}/export`, '_blank');
};

// ============================================================
//  INIT
// ============================================================
loadSessionHistory();
