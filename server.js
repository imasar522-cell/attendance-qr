const express = require('express');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// --- Middleware ---
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- Data persistence ---
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const STUDENTS_FILE = path.join(DATA_DIR, 'students.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

function loadJSON(file, fallback = {}) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) { console.error(`Error loading ${file}:`, e.message); }
  return fallback;
}

function saveJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

// In-memory stores (loaded from disk on start)
let students = loadJSON(STUDENTS_FILE, {});   // { studentId: { name, studentId, lockedSessionId } }
let sessions = loadJSON(SESSIONS_FILE, {});   // { sessionId: { id, className, active, createdAt, attendance: [] } }

function persist() {
  saveJSON(STUDENTS_FILE, students);
  saveJSON(SESSIONS_FILE, sessions);
}

// --- Token generation (HMAC-based, rotates every 5 seconds) ---
const TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
const TOKEN_INTERVAL_MS = 5000;

function getTimeSlot(offsetSlots = 0) {
  return Math.floor(Date.now() / TOKEN_INTERVAL_MS) + offsetSlots;
}

function generateToken(sessionId, timeSlot) {
  return crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${sessionId}:${timeSlot}`)
    .digest('hex')
    .substring(0, 16);
}

function validateToken(sessionId, token) {
  // Accept current slot and previous slot (10s grace window)
  const current = generateToken(sessionId, getTimeSlot(0));
  const prev = generateToken(sessionId, getTimeSlot(-1));
  return token === current || token === prev;
}

// ============================================================
//  STUDENT ACCOUNT API
// ============================================================

// Register a new student
app.post('/api/student/register', (req, res) => {
  const { name, studentId } = req.body;
  if (!name || !studentId) {
    return res.status(400).json({ error: 'Name and Student ID are required' });
  }
  const id = studentId.trim().toUpperCase();
  if (students[id]) {
    return res.status(409).json({ error: 'This Student ID is already registered' });
  }
  students[id] = { name: name.trim(), studentId: id, lockedSessionId: null };
  persist();
  res.json({ success: true, message: 'Registration successful' });
});

// Login
app.post('/api/student/login', (req, res) => {
  const { studentId } = req.body;
  if (!studentId) return res.status(400).json({ error: 'Student ID is required' });
  const id = studentId.trim().toUpperCase();
  const student = students[id];
  if (!student) return res.status(404).json({ error: 'Student ID not found. Please register first.' });
  
  // Check if locked into an active session
  let lockedSession = null;
  if (student.lockedSessionId && sessions[student.lockedSessionId]?.active) {
    lockedSession = {
      sessionId: student.lockedSessionId,
      className: sessions[student.lockedSessionId].className
    };
  } else {
    // Clear stale lock
    student.lockedSessionId = null;
    persist();
  }

  res.json({
    success: true,
    student: { name: student.name, studentId: student.studentId },
    lockedSession
  });
});

// Logout — refused if locked into an active session
app.post('/api/student/logout', (req, res) => {
  const { studentId } = req.body;
  if (!studentId) return res.status(400).json({ error: 'Student ID is required' });
  const id = studentId.trim().toUpperCase();
  const student = students[id];
  if (!student) return res.status(404).json({ error: 'Student not found' });

  if (student.lockedSessionId && sessions[student.lockedSessionId]?.active) {
    return res.status(403).json({
      error: 'You cannot log out while a session is active',
      className: sessions[student.lockedSessionId].className
    });
  }

  student.lockedSessionId = null;
  persist();
  res.json({ success: true, message: 'Logged out successfully' });
});

// Check student status
app.get('/api/student/:id/status', (req, res) => {
  const id = req.params.id.trim().toUpperCase();
  const student = students[id];
  if (!student) return res.status(404).json({ error: 'Student not found' });

  let locked = false;
  let session = null;
  if (student.lockedSessionId && sessions[student.lockedSessionId]?.active) {
    locked = true;
    session = {
      sessionId: student.lockedSessionId,
      className: sessions[student.lockedSessionId].className
    };
  }
  res.json({ locked, session, student: { name: student.name, studentId: student.studentId } });
});

// ============================================================
//  SESSION API
// ============================================================

// Create a new session
app.post('/api/session', (req, res) => {
  const { className } = req.body;
  if (!className) return res.status(400).json({ error: 'Class name is required' });

  const id = uuidv4().substring(0, 8);
  sessions[id] = {
    id,
    className: className.trim(),
    active: true,
    createdAt: new Date().toISOString(),
    endedAt: null,
    attendance: []    // [{ studentId, name, checkedInAt }]
  };
  persist();
  res.json({ success: true, session: sessions[id] });
});

// Get current token for a session (teacher polls this)
app.get('/api/session/:id/token', (req, res) => {
  const session = sessions[req.params.id];
  if (!session) return res.status(404).json({ error: 'Session not found' });
  if (!session.active) return res.status(400).json({ error: 'Session has ended' });

  const timeSlot = getTimeSlot();
  const token = generateToken(session.id, timeSlot);
  // How many ms until next rotation
  const msUntilNext = TOKEN_INTERVAL_MS - (Date.now() % TOKEN_INTERVAL_MS);
  
  res.json({ token, sessionId: session.id, expiresInMs: msUntilNext });
});

// End a session
app.post('/api/session/:id/end', (req, res) => {
  const session = sessions[req.params.id];
  if (!session) return res.status(404).json({ error: 'Session not found' });
  
  session.active = false;
  session.endedAt = new Date().toISOString();

  // Unlock all students locked to this session
  for (const sid of Object.keys(students)) {
    if (students[sid].lockedSessionId === session.id) {
      students[sid].lockedSessionId = null;
    }
  }
  persist();
  res.json({ success: true, message: 'Session ended. All students unlocked.' });
});

// Get attendance for a session
app.get('/api/session/:id/attendance', (req, res) => {
  const session = sessions[req.params.id];
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json({
    session: { id: session.id, className: session.className, active: session.active, createdAt: session.createdAt },
    attendance: session.attendance,
    count: session.attendance.length
  });
});

// List all sessions
app.get('/api/sessions', (req, res) => {
  const list = Object.values(sessions).map(s => ({
    id: s.id,
    className: s.className,
    active: s.active,
    createdAt: s.createdAt,
    endedAt: s.endedAt,
    studentCount: s.attendance.length
  }));
  list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(list);
});

// Export attendance as CSV
app.get('/api/session/:id/export', (req, res) => {
  const session = sessions[req.params.id];
  if (!session) return res.status(404).json({ error: 'Session not found' });

  let csv = 'Student ID,Name,Checked In At\n';
  session.attendance.forEach(a => {
    csv += `${a.studentId},${a.name},${a.checkedInAt}\n`;
  });

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename=attendance_${session.className}_${session.id}.csv`);
  res.send(csv);
});

// ============================================================
//  ATTENDANCE API
// ============================================================

app.post('/api/attend', (req, res) => {
  const { sessionId, token, studentId } = req.body;
  if (!sessionId || !token || !studentId) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const session = sessions[sessionId];
  if (!session) return res.status(404).json({ error: 'Session not found' });
  if (!session.active) return res.status(400).json({ error: 'This session has ended' });

  const id = studentId.trim().toUpperCase();
  const student = students[id];
  if (!student) return res.status(404).json({ error: 'Student not found. Please register first.' });

  // Validate the token
  if (!validateToken(sessionId, token)) {
    return res.status(401).json({ error: 'QR code has expired. Please scan the current code.' });
  }

  // Check for duplicate attendance
  if (session.attendance.some(a => a.studentId === id)) {
    return res.status(409).json({ error: 'You have already checked in to this session' });
  }

  // Record attendance
  session.attendance.push({
    studentId: id,
    name: student.name,
    checkedInAt: new Date().toISOString()
  });

  // Lock the student
  student.lockedSessionId = session.id;
  persist();

  res.json({
    success: true,
    message: 'Attendance recorded!',
    className: session.className
  });
});

// ============================================================
//  START SERVER
// ============================================================

app.listen(PORT, () => {
  console.log(`\n🎓 Attendance QR Server running at http://localhost:${PORT}\n`);
  console.log(`   Teacher dashboard: http://localhost:${PORT}/teacher.html`);
  console.log(`   Student app:       http://localhost:${PORT}/student.html\n`);
});
