// ============================================================
//  STUDENT APP — student.js
// ============================================================

const API = '';  // Same origin
let currentStudent = null;  // { name, studentId }
let html5QrScanner = null;
let sessionPollInterval = null;

// --- DOM refs ---
const alertArea = document.getElementById('alert-area');
const viewRegister = document.getElementById('view-register');
const viewLogin = document.getElementById('view-login');
const viewScanner = document.getElementById('view-scanner');
const viewCheckedIn = document.getElementById('view-checkedin');

// ============================================================
//  VIEW MANAGEMENT
// ============================================================
function showView(viewId) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById(viewId).classList.add('active');
  alertArea.innerHTML = '';
}

// ============================================================
//  ALERTS
// ============================================================
function showAlert(message, type = 'info') {
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  alertArea.innerHTML = `<div class="alert alert-${type}">${icons[type] || ''} ${message}</div>`;
  setTimeout(() => { alertArea.innerHTML = ''; }, 5000);
}

// ============================================================
//  LOCAL STORAGE HELPERS
// ============================================================
function saveStudent(student) {
  localStorage.setItem('qr_attendance_student', JSON.stringify(student));
}

function loadStudent() {
  try {
    return JSON.parse(localStorage.getItem('qr_attendance_student'));
  } catch { return null; }
}

function clearStudent() {
  localStorage.removeItem('qr_attendance_student');
}

// ============================================================
//  REGISTRATION
// ============================================================
document.getElementById('form-register').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('reg-name').value.trim();
  const studentId = document.getElementById('reg-id').value.trim();
  if (!name || !studentId) return;

  try {
    const res = await fetch(`${API}/api/student/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, studentId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    showAlert('Registration successful! Please log in.', 'success');
    document.getElementById('login-id').value = studentId.toUpperCase();
    showView('view-login');
  } catch (err) {
    showAlert(err.message, 'error');
  }
});

// ============================================================
//  LOGIN
// ============================================================
document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const studentId = document.getElementById('login-id').value.trim();
  if (!studentId) return;

  try {
    const res = await fetch(`${API}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    currentStudent = data.student;
    saveStudent(currentStudent);

    // If locked into an active session, go straight to checked-in view
    if (data.lockedSession) {
      showCheckedIn(data.lockedSession.className);
      return;
    }

    // Otherwise, go to scanner
    showScannerView();

    // Check if URL has QR params (scanned before login)
    handleUrlParams();
  } catch (err) {
    showAlert(err.message, 'error');
  }
});

// ============================================================
//  QR SCANNER
// ============================================================
function showScannerView() {
  showView('view-scanner');
  document.getElementById('logged-in-as').textContent = `Logged in as ${currentStudent.name}`;

  // Initialize scanner
  if (html5QrScanner) {
    try { html5QrScanner.clear(); } catch {}
  }

  html5QrScanner = new Html5QrcodeScanner("reader", {
    fps: 10,
    qrbox: { width: 250, height: 250 },
    rememberLastUsedCamera: true,
    aspectRatio: 1.0
  });

  html5QrScanner.render(onScanSuccess, onScanError);
}

function onScanSuccess(decodedText) {
  // Parse the URL from QR code
  try {
    const url = new URL(decodedText);
    const sid = url.searchParams.get('sid');
    const token = url.searchParams.get('token');

    if (sid && token) {
      // Stop the scanner
      if (html5QrScanner) {
        try { html5QrScanner.clear(); } catch {}
      }
      submitAttendance(sid, token);
    }
  } catch {
    // Not a valid URL, ignore
  }
}

function onScanError(errorMessage) {
  // Ignore scan errors (camera noise)
}

// ============================================================
//  SUBMIT ATTENDANCE
// ============================================================
async function submitAttendance(sessionId, token) {
  try {
    const res = await fetch(`${API}/api/attend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        token,
        studentId: currentStudent.studentId
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    showCheckedIn(data.className);
  } catch (err) {
    showAlert(err.message, 'error');
    // Re-show scanner after error
    setTimeout(() => showScannerView(), 2000);
  }
}

// ============================================================
//  CHECKED IN (LOCKED) SCREEN
// ============================================================
function showCheckedIn(className) {
  showView('view-checkedin');

  document.getElementById('checkin-icon').textContent = '✅';
  document.getElementById('checkin-title').textContent = "You're Checked In!";
  document.getElementById('checkin-class').textContent = className;
  document.getElementById('checkin-name').textContent = currentStudent.name;
  document.getElementById('checkin-student-id').textContent = currentStudent.studentId;
  document.getElementById('checkin-time').textContent = new Date().toLocaleTimeString();

  document.getElementById('lock-notice').style.display = 'flex';
  document.getElementById('unlock-notice').style.display = 'none';
  document.getElementById('btn-logout-checkedin').disabled = true;

  // Poll session status to detect when session ends
  startSessionPoll();
}

function startSessionPoll() {
  if (sessionPollInterval) clearInterval(sessionPollInterval);
  sessionPollInterval = setInterval(checkSessionStatus, 5000);
}

async function checkSessionStatus() {
  if (!currentStudent) return;
  try {
    const res = await fetch(`${API}/api/student/${currentStudent.studentId}/status`);
    const data = await res.json();
    if (!res.ok) return;

    if (!data.locked) {
      // Session ended — unlock the student
      clearInterval(sessionPollInterval);
      document.getElementById('checkin-icon').textContent = '🎉';
      document.getElementById('checkin-title').textContent = 'Session Complete!';
      document.getElementById('lock-notice').style.display = 'none';
      document.getElementById('unlock-notice').style.display = 'flex';
      document.getElementById('btn-logout-checkedin').disabled = false;
    }
  } catch (err) {
    console.error('Session poll error:', err);
  }
}

// ============================================================
//  LOGOUT
// ============================================================
async function attemptLogout() {
  if (!currentStudent) return;
  try {
    const res = await fetch(`${API}/api/student/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId: currentStudent.studentId })
    });
    const data = await res.json();
    if (!res.ok) {
      showAlert(data.error, 'error');
      return;
    }

    // Cleanup
    currentStudent = null;
    clearStudent();
    if (html5QrScanner) {
      try { html5QrScanner.clear(); } catch {}
    }
    if (sessionPollInterval) clearInterval(sessionPollInterval);

    showView('view-login');
    showAlert('Logged out successfully.', 'success');
  } catch (err) {
    showAlert(err.message, 'error');
  }
}

document.getElementById('btn-logout-scanner').addEventListener('click', attemptLogout);
document.getElementById('btn-logout-checkedin').addEventListener('click', attemptLogout);

// ============================================================
//  NAVIGATION LINKS
// ============================================================
document.getElementById('link-to-login').addEventListener('click', () => showView('view-login'));
document.getElementById('link-to-register').addEventListener('click', () => showView('view-register'));

// ============================================================
//  HANDLE URL PARAMS (from QR scan before login)
// ============================================================
function handleUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const sid = params.get('sid');
  const token = params.get('token');

  if (sid && token && currentStudent) {
    // Clean URL
    window.history.replaceState({}, '', window.location.pathname);
    submitAttendance(sid, token);
  }
}

// ============================================================
//  INIT — Check if already logged in
// ============================================================
async function init() {
  const saved = loadStudent();
  if (saved) {
    // Verify with server
    try {
      const res = await fetch(`${API}/api/student/${saved.studentId}/status`);
      const data = await res.json();

      if (res.ok) {
        currentStudent = data.student;
        saveStudent(currentStudent);

        if (data.locked && data.session) {
          // Still locked into an active session
          showCheckedIn(data.session.className);
          return;
        }

        // Logged in but not locked — show scanner
        showScannerView();
        handleUrlParams();
        return;
      }
    } catch {
      // Server error — show login
    }
    clearStudent();
  }

  // Check URL params — if scanned QR without being logged in
  const params = new URLSearchParams(window.location.search);
  if (params.get('sid')) {
    showView('view-login');
    showAlert('Please log in first, then your attendance will be recorded automatically.', 'info');
  } else {
    showView('view-login');
  }
}

init();
