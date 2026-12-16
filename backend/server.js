require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs').promises;
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 5398;

const {randomBytes, randomInt} = require('node:crypto');
const S = require('../schedule');
const W = require('./workspace');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const publicDir = path.resolve(__dirname, '..');
app.use(cors());
app.use(express.json({limit: '12mb'}));
app.get('/', (req, res) => res.redirect('/dashboard.html'));
app.get(/^\/(?:[a-z-]+\.html|style\.css|app\.js|schedule\.js|setup\.js|brand\.svg)$/, (req, res) => {
  res.sendFile(req.path.slice(1), {root: publicDir});
});

async function readJSON(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}
async function writeJSON(file, data) {
  const temp = file + '.' + uuidv4() + '.tmp';
  await fs.writeFile(temp, JSON.stringify(data, null, 2), {mode: 0o600});
  await fs.rename(temp, file);
}
async function init() {
  await fs.mkdir(DATA_DIR, {recursive: true});
  if (!await readJSON(USERS_FILE)) await writeJSON(USERS_FILE, []);
  if (!process.env.JWT_SECRET) {
    const file = path.join(DATA_DIR, '.jwt-secret');
    try { await fs.writeFile(file, randomBytes(48).toString('hex'), {flag: 'wx', mode: 0o600}); }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
    process.env.JWT_SECRET = await fs.readFile(file, 'utf8');
  }
}

// Serialize file mutations within this single-process server.
let pending = Promise.resolve();
function serialize(handler) {
  return (req, res, next) => {
    pending = pending.then(() => handler(req, res)).catch(next);
  };
}

// ---------- Email transporter ----------
const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: parseInt(process.env.EMAIL_PORT),
  secure: process.env.EMAIL_PORT === '465',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// ---------- Middleware: verify JWT ----------
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ error: 'No token provided' });
  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.userId = decoded.userId;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

// ---------- Routes ----------

// ---- Auth ----
function auth(route, handler) {
  app.post(route, serialize(handler));
}
auth('/api/auth/signup', async (req, res) => {
  const { username, email, password } = req.body;
  if (!username || !email || !password) return res.status(400).json({ error: 'Missing fields' });
  const users = await readJSON(USERS_FILE);
  if (users.find(u => u.email === email)) {
    return res.status(400).json({ error: 'Email already registered' });
  }
  const hashed = await bcrypt.hash(password, 10);
  const newUser = {
    id: uuidv4(),
    username,
    email,
    passwordHash: hashed,
    createdAt: new Date().toISOString(),
  };
  users.push(newUser);
  await writeJSON(USERS_FILE, users);
  res.status(201).json({ message: 'Account created.' });
});

auth('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  const users = await readJSON(USERS_FILE);
  const user = users.find(u => u.email === email);
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });
  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) return res.status(401).json({ error: 'Invalid credentials' });
  const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, user: { id: user.id, username: user.username, email: user.email } });
});

// Forgot password – send code
auth('/api/auth/forgot-password', async (req, res) => {
  const { email } = req.body;
  const users = await readJSON(USERS_FILE);
  const user = users.find(u => u.email === email);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (!process.env.EMAIL_HOST) return res.status(503).json({error: 'Password reset requires SMTP settings.'});
  const code = randomInt(100000, 1000000).toString();
  // You should store code with expiry in a temporary store (e.g., Redis or a simple object)
  // For demo, we store in a global object (will be lost on server restart)
  if (!global.resetCodes) global.resetCodes = Object.create(null);
  global.resetCodes[email] = { code, expires: Date.now() + 10 * 60 * 1000 };
  // Send email
  await transporter.sendMail({
    from: `"Invigiflow" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: 'Password Reset Code',
    html: `<p>Your password reset code is: <strong>${code}</strong></p><p>It expires in 10 minutes.</p>`,
  });
  res.json({ message: 'Code sent to your email.' });
});

auth('/api/auth/reset-password', async (req, res) => {
  const { email, code, newPassword } = req.body;
  if (!global.resetCodes || !global.resetCodes[email]) {
    return res.status(400).json({ error: 'No reset request found' });
  }
  const stored = global.resetCodes[email];
  if (stored.code !== code || Date.now() > stored.expires) {
    return res.status(400).json({ error: 'Invalid or expired code' });
  }
  const users = await readJSON(USERS_FILE);
  const userIndex = users.findIndex(u => u.email === email);
  if (userIndex === -1) return res.status(404).json({ error: 'User not found' });
  users[userIndex].passwordHash = await bcrypt.hash(newPassword, 10);
  await writeJSON(USERS_FILE, users);
  delete global.resetCodes[email];
  res.json({ message: 'Password reset successfully.' });
});

// ---- Email sending ----
app.post('/api/send-email', authenticate, async (req, res) => {
  const { to, subject, html } = req.body;
  if (!to) return res.status(400).json({ error: 'Missing recipient' });
  try {
    await transporter.sendMail({
      from: `"Invigiflow" <${process.env.EMAIL_USER}>`,
      to,
      subject,
      html,
    });
    res.json({ message: 'Email sent' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to send email' });
  }
});

const workspaceFile = req => path.join(DATA_DIR, 'school-' + req.userId + '.json');
const load = req => readJSON(workspaceFile(req), W.emptyWorkspace());

app.use('/api', authenticate);
app.get('/api/workspace', async (req, res, next) => {
  try { res.json(await load(req)); } catch (err) { next(err); }
});

function change(method, route, apply) {
  app[method]('/api' + route, serialize(async (req, res) => {
    const state = await load(req);
    if (req.body.revision !== state.revision) {
      return res.status(409).json({error: 'Someone updated this workspace. Reload to get the latest changes.'});
    }
    let result;
    try {
      result = apply(state, req.body, req.params);
      const removed = W.reconcile(state);
      if (removed && req.body.acceptRemoval !== true) {
        return res.status(409).json({confirmRemoval: true,
          error: `This change would remove ${removed} scheduled teacher assignment(s) that no longer fit. Continue?`});
      }
    } catch (error) {
      return res.status(400).json({error: error.message});
    }
    state.revision++;
    await writeJSON(workspaceFile(req), state);
    res.json({state, result});
  }));
}

change('post', '/teachers', (state, body) => {
  for (const fields of body.teachers) W.saveTeacher(state, fields);
});
change('put', '/teachers', (state, body) => {
  const ids = new Set(state.teachers.map(t => t.id));
  S.check(ids.size === body.teachers.length, 'Missing teacher records.');
  state.teachers = [];
  for (const fields of body.teachers) {
    S.check(ids.delete(fields.id), 'Invalid teacher record.');
    W.saveTeacher(state, fields, fields.id);
  }
});
change('delete', '/teachers/:id', (state, body, {id}) => {
  state.teachers = state.teachers.filter(t => t.id !== id);
  for (const {rules} of state.weeks) {
    rules.forced = rules.forced.filter(t => t !== id);
    rules.slots = rules.slots.filter(s => s.teacherId !== id);
  }
});
change('post', '/exam-weeks', (state, body) => W.saveSettings(state, body).id);
change('put', '/exam-weeks/:id', (state, body, {id}) => W.saveSettings(state, body, id).id);
change('delete', '/exam-weeks/:id', (state, body, {id}) => {
  state.weeks = state.weeks.filter(w => w.id !== id);
});
change('put', '/timetable', (state, body) => {
  state.cycle = S.validateTimetable(body.cycle);
  for (const week of state.weeks) {
    if (week.cycleIndex >= state.cycle.length) week.cycleIndex = 0;
  }
  if (body.weekId) {
    const week = W.findWeek(state, body.weekId);
    S.check(Number.isInteger(body.cycleIndex) && state.cycle[body.cycleIndex], 'Invalid starting week.');
    week.cycleIndex = body.cycleIndex;
    week.align = body.align === true;
  }
});
change('put', '/classes', (state, body) => {
  state.classes = S.parseClasses(body.csv);
  for (const {rules} of state.weeks) rules.excluded = [];
});
change('put', '/exam-weeks/:id/availability', (state, body, {id}) => W.saveRules(state, W.findWeek(state, id), body.rules));
change('put', '/exam-weeks/:id/exams', (state, body, {id}) => W.saveExams(W.findWeek(state, id), body.exams));
change('post', '/allocations', (state, body) => W.saveAllocation(state, W.findWeek(state, body.examWeekId), body));

app.use((err, req, res, next) => {
  if (err.status === 413) return res.status(413).json({error: 'Upload is too large. Use a file under 12 MB.'});
  if (err.status === 400) return res.status(400).json({error: 'Invalid request.'});
  console.error(err.message);
  res.status(500).json({error: 'Could not complete this request. Please try again.'});
});

if (require.main === module) {
  init().then(() => app.listen(PORT, process.env.HOST || '127.0.0.1', () => {
    console.log(`Invigiflow running on http://127.0.0.1:${PORT}`);
  }));
}
module.exports = {app, init};
