require("dotenv").config();
const path = require("path");
const express = require("express"), helmet = require("helmet"), cookieParser = require("cookie-parser");
const rateLimit = require("express-rate-limit"), bcrypt = require("bcryptjs"), jwt = require("jsonwebtoken"), { Pool } = require("pg");

const PROD = process.env.NODE_ENV === "production";
const SECRET = process.env.JWT_SECRET || (PROD ? null : "dev-secret-change-me");
if (!SECRET) { console.error("JWT_SECRET is required in production"); process.exit(1); }
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is required"); process.exit(1); }
const pool = new Pool({ max: process.env.VERCEL ? 1 : 10, connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : false });

// Order must match the mentor list (M) in public/app.js
const MENTORS = [
  ["aarav", ["Mon", "Wed", "Sat"], 2], ["priya", ["Tue", "Sat", "Sun"], 2], ["rohan", ["Thu", "Sat"], 2],
  ["sneha", ["Fri", "Sun"], 2], ["kabir", ["Mon", "Sun"], 2], ["meera", ["Tue", "Thu", "Sun"], 2], ["imran", ["Wed", "Sun"], 2]
].map(([cid, days, cap], id) => ({ id, cid, days, cap }));
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SKILLS = ["Python", "Java", "Web", "DSA", "ML", "Embedded", "VLSI", "Communication", "Research"];
const MAXG = 4;

const bad = (status, message) => Object.assign(new Error(message), { status });
const wrap = f => (req, res, next) => f(req, res).catch(next);
const app = express();
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
  fontSrc: ["https://fonts.gstatic.com"], imgSrc: ["'self'", "data:"], connectSrc: ["'self'"], frameAncestors: ["'none'"] } } }));
app.use(express.json({ limit: "20kb" }));
app.use(cookieParser());
const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: "Too many attempts. Try again later." } });

const setCookie = (res, t) => res.cookie("amc", jwt.sign(t, SECRET, { expiresIn: "7d" }), { httpOnly: true, sameSite: "lax", secure: PROD, maxAge: 7 * 864e5 });
const auth = role => (req, res, next) => {
  try { const t = jwt.verify(req.cookies.amc, SECRET); if (role && t.role !== role) return res.status(403).json({ error: "Not allowed" }); req.u = t; next(); }
  catch (e) { res.status(401).json({ error: "Please log in" }); }
};
async function tx(m, fn) {
  const c = await pool.connect();
  try { await c.query("BEGIN"); await c.query("SELECT pg_advisory_xact_lock($1)", [m]); const r = await fn(c); await c.query("COMMIT"); return r; }
  catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
}
const slotArgs = b => {
  const m = Number(b.m), d = b.d;
  if (!Number.isInteger(m) || !MENTORS[m] || !MENTORS[m].days.includes(d)) throw bad(400, "Invalid mentor or day");
  return [m, d];
};
const live = g => g && g.members.length > 0 && !g.done;

app.get("/health", (req, res) => res.json({ ok: true }));

app.post("/api/register", loginLimit, wrap(async (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 60), email = String(req.body.email || "").trim().toLowerCase(), pw = String(req.body.password || "");
  if (!name) throw bad(400, "Enter your name to create an account");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad(400, "Enter a valid email");
  if (pw.length < 6) throw bad(400, "Password must be at least 6 characters");
  try {
    const r = await pool.query("INSERT INTO users(name,email,pass_hash) VALUES($1,$2,$3) RETURNING id", [name, email, await bcrypt.hash(pw, 10)]);
    setCookie(res, { role: "student", id: r.rows[0].id });
    res.json({ role: "student", id: r.rows[0].id, name, profile: null });
  } catch (e) { throw e.code === "23505" ? bad(409, "That email is already registered. Log in instead.") : e; }
}));
app.post("/api/login", loginLimit, wrap(async (req, res) => {
  const r = await pool.query("SELECT * FROM users WHERE email=$1", [String(req.body.email || "").trim().toLowerCase()]);
  const u = r.rows[0];
  if (!u || !(await bcrypt.compare(String(req.body.password || ""), u.pass_hash))) throw bad(401, "Wrong email or password");
  setCookie(res, { role: "student", id: u.id });
  res.json({ role: "student", id: u.id, name: u.name, profile: u.profile });
}));
app.post("/api/mentor/login", loginLimit, wrap(async (req, res) => {
  const r = await pool.query("SELECT * FROM mentors WHERE cid=$1", [String(req.body.id || "").trim().toLowerCase()]);
  const m = r.rows[0];
  if (!m || !(await bcrypt.compare(String(req.body.password || ""), m.pass_hash))) throw bad(401, "Wrong mentor ID or password");
  setCookie(res, { role: "mentor", mentor: m.id });
  res.json({ role: "mentor", id: null, mentor: m.id, name: m.cid });
}));
app.post("/api/logout", (req, res) => { res.clearCookie("amc"); res.json({ ok: true }); });
app.get("/api/me", auth(), wrap(async (req, res) => {
  if (req.u.role === "mentor") return res.json({ role: "mentor", id: null, mentor: req.u.mentor, name: MENTORS[req.u.mentor].cid });
  const r = await pool.query("SELECT id,name,profile FROM users WHERE id=$1", [req.u.id]);
  if (!r.rows[0]) return res.status(401).json({ error: "Please log in" });
  res.json({ role: "student", ...r.rows[0] });
}));

app.put("/api/profile", auth("student"), wrap(async (req, res) => {
  const b = req.body, name = String(b.name || "").trim().slice(0, 60), goal = Number(b.goal);
  const skills = (Array.isArray(b.skills) ? b.skills : []).filter(s => SKILLS.includes(s)), days = (Array.isArray(b.days) ? b.days : []).filter(d => DAYS.includes(d));
  if (!name || !skills.length || !days.length || !Number.isInteger(goal) || goal < 0 || goal > 4) throw bad(400, "Add your name, at least one skill and one free day.");
  const profile = { name, goal, skills, days };
  await pool.query("UPDATE users SET name=$1, profile=$2 WHERE id=$3", [name, profile, req.u.id]);
  res.json({ profile });
}));

app.get("/api/groups", auth(), wrap(async (req, res) => {
  const u = req.u, rows = (await pool.query("SELECT * FROM mentor_groups")).rows;
  res.json({ groups: rows.map(g => {
    const own = u.role === "mentor" && u.mentor === g.m, member = u.role === "student" && g.members.some(x => x.id === u.id);
    return {
      m: g.m, d: g.d, goal: g.goal, done: g.done, code: own || member ? g.code : undefined,
      members: g.members.map(x => own ? x : { id: x.id, name: x.name }),
      ratings: Object.fromEntries(Object.entries(g.ratings).map(([k, v]) => [k, own || (u.role === "student" && Number(k) === u.id) ? v : { s: v.s }]))
    };
  }) });
}));

app.post("/api/join", auth("student"), wrap(async (req, res) => {
  const [m, d] = slotArgs(req.body);
  const msg = await tx(m, async c => {
    const p = (await c.query("SELECT name,profile FROM users WHERE id=$1", [req.u.id])).rows[0];
    if (!p || !p.profile) throw bad(400, "Complete your profile first");
    const me = { id: req.u.id, name: p.profile.name, skills: p.profile.skills, days: p.profile.days };
    const g = (await c.query("SELECT * FROM mentor_groups WHERE m=$1 AND d=$2", [m, d])).rows[0];
    if (live(g)) {
      if (g.goal !== p.profile.goal) throw bad(409, "That group is for a different topic.");
      if (g.members.some(x => x.id === me.id)) throw bad(409, "You're already in this group.");
      if (g.members.length >= MAXG) throw bad(409, "That group just filled up.");
      await c.query("UPDATE mentor_groups SET members=$1 WHERE m=$2 AND d=$3", [JSON.stringify([...g.members, me]), m, d]);
      return "You joined the group.";
    }
    const n = Number((await c.query("SELECT count(*) FROM mentor_groups WHERE m=$1 AND NOT done AND jsonb_array_length(members)>0", [m])).rows[0].count);
    if (n >= MENTORS[m].cap) throw bad(409, "That mentor has reached their group limit.");
    const code = Math.random().toString(36).slice(2, 8);
    await c.query(`INSERT INTO mentor_groups(m,d,goal,code,members,done,ratings) VALUES($1,$2,$3,$4,$5,false,'{}')
      ON CONFLICT (m,d) DO UPDATE SET goal=$3, code=$4, members=$5, done=false, ratings='{}'`, [m, d, p.profile.goal, code, JSON.stringify([me])]);
    return "You started a new group. Others with your goal can now join.";
  });
  res.json({ message: msg });
}));
app.post("/api/leave", auth("student"), wrap(async (req, res) => {
  const [m, d] = slotArgs(req.body);
  await tx(m, async c => {
    const g = (await c.query("SELECT * FROM mentor_groups WHERE m=$1 AND d=$2", [m, d])).rows[0];
    if (!g || g.done || !g.members.some(x => x.id === req.u.id)) throw bad(400, "You are not in this group.");
    await c.query("UPDATE mentor_groups SET members=$1 WHERE m=$2 AND d=$3", [JSON.stringify(g.members.filter(x => x.id !== req.u.id)), m, d]);
  });
  res.json({ message: "You left the group." });
}));
app.post("/api/done", auth("mentor"), wrap(async (req, res) => {
  const [m, d] = slotArgs(req.body);
  if (m !== req.u.mentor) throw bad(403, "You can only manage your own groups.");
  await tx(m, async c => {
    const g = (await c.query("SELECT * FROM mentor_groups WHERE m=$1 AND d=$2", [m, d])).rows[0];
    if (!live(g)) throw bad(400, "No active group on that day.");
    await c.query("UPDATE mentor_groups SET done=true WHERE m=$1 AND d=$2", [m, d]);
  });
  res.json({ message: "Marked completed. Students can now leave feedback." });
}));
app.post("/api/rate", auth("student"), wrap(async (req, res) => {
  const [m, d] = slotArgs(req.body), s = Number(req.body.s);
  if (!Number.isInteger(s) || s < 1 || s > 5) throw bad(400, "Rating must be 1 to 5");
  await tx(m, async c => {
    const g = (await c.query("SELECT * FROM mentor_groups WHERE m=$1 AND d=$2", [m, d])).rows[0];
    if (!g || !g.done || !g.members.some(x => x.id === req.u.id)) throw bad(400, "You can rate only completed sessions you attended.");
    if (g.ratings[req.u.id]) throw bad(409, "You already sent feedback.");
    g.ratings[req.u.id] = { s, n: String(req.body.n || "").slice(0, 300) };
    await c.query("UPDATE mentor_groups SET ratings=$1 WHERE m=$2 AND d=$3", [JSON.stringify(g.ratings), m, d]);
  });
  res.json({ message: "Feedback sent." });
}));

app.use(express.static(path.join(__dirname, "public")));
app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));
app.use((e, req, res, next) => {
  if (!e.status) console.error(e);
  res.status(e.status || 500).json({ error: e.status ? e.message : "Server error. Please try again." });
});

async function init() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL, profile JSONB, created_at TIMESTAMPTZ DEFAULT now());
    CREATE TABLE IF NOT EXISTS mentors(id INT PRIMARY KEY, cid TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS mentor_groups(m INT NOT NULL, d TEXT NOT NULL, goal INT NOT NULL, code TEXT NOT NULL, members JSONB NOT NULL DEFAULT '[]', done BOOLEAN NOT NULL DEFAULT false, ratings JSONB NOT NULL DEFAULT '{}', PRIMARY KEY(m,d));`);
  const suffix = process.env.SEED_MENTOR_PASSWORD_SUFFIX || "@123";
  const have = new Set((await pool.query("SELECT id FROM mentors")).rows.map(r => r.id));
  for (const m of MENTORS.filter(m => !have.has(m.id)))
    await pool.query("INSERT INTO mentors(id,cid,pass_hash) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [m.id, m.cid, await bcrypt.hash(m.cid + suffix, 10)]);
}
const ready = init();
ready.catch(e => console.error("Startup failed:", e.message));
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  ready.then(() => app.listen(PORT, () => console.log("Running on port " + PORT))).catch(() => process.exit(1));
}
// Used by Vercel (api/index.js): wait for database setup, then handle the request
module.exports = async (req, res) => { await ready; return app(req, res); };
