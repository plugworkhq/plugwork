// PlugWork password accounts (Vercel serverless function).
//
// POST { mode:"register", account_type:"worker"|"business", name, city (state),
//        phone, email, password, email_updates_consent }  -> creates account, sets session cookie
// POST { mode:"login", identifier (phone or email), password }
// POST { mode:"logout" }            -> clears session
// POST { mode:"update_profile", name, city (state), email } (signed in)
// POST { mode:"request_reset", email } / { mode:"reset_password", token, password }
// GET                               -> { ok, user|null } from session cookie
//
// Security: passwords are NEVER stored or logged in plain text. They are
// hashed server-side with scrypt (random 16-byte salt per user, stored as
// "scrypt$N$r$p$salt$hash"). Session tokens are random 32 bytes; only
// their SHA-256 hash is stored in Turso, the raw token lives in an
// HttpOnly + Secure + SameSite=Lax cookie (30 days).
//
// Required env: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN.
// Optional: RESEND_API_KEY + SIGNUP_NOTIFY_EMAIL (owner alert on register).
// Google accounts live in api/google-signup.js (google_users table).

import { guard } from "./_security.js";
import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const SESSION_DAYS = 30;

function clean(v, max = 300) {
  return String(v ?? "").trim().slice(0, max);
}
function normPhone(v) {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("234") && d.length === 13) d = "0" + d.slice(3);
  return d;
}
function normEmail(v) {
  return clean(v, 200).toLowerCase();
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${key.toString("base64")}`;
}
async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, "base64");
  const key = await scryptAsync(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(N), r: Number(r), p: Number(p),
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

async function turso(sql, args) {
  const base = process.env.TURSO_DATABASE_URL.replace(/^libsql:\/\//, "https://");
  const res = await fetch(`${base}/v2/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.TURSO_AUTH_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      requests: [
        { type: "execute", stmt: { sql, args: args.map((a) => ({ type: "text", value: String(a) })) } },
        { type: "close" },
      ],
    }),
  });
  if (!res.ok) throw new Error(`turso ${res.status}`);
  const data = await res.json();
  const first = data.results?.[0];
  if (first?.type === "error") throw new Error(first.error?.message || "turso error");
  const result = first?.response?.result;
  const cols = (result?.cols || []).map((c) => c.name);
  return (result?.rows || []).map((row) =>
    Object.fromEntries(row.map((cell, i) => [cols[i], cell?.value ?? null]))
  );
}

async function ensureTables() {
  await turso(
    `CREATE TABLE IF NOT EXISTS accounts (
       id INTEGER PRIMARY KEY AUTOINCREMENT, account_type TEXT, name TEXT,
       city TEXT, phone TEXT UNIQUE, email TEXT, password_hash TEXT,
       created_at TEXT)`,
    []
  );
  await turso(
    `CREATE TABLE IF NOT EXISTS sessions (
       token_hash TEXT PRIMARY KEY, account_id INTEGER, expires_at TEXT)`,
    []
  );
  await turso(
    `CREATE TABLE IF NOT EXISTS password_resets (
       token_hash TEXT PRIMARY KEY, account_id INTEGER, expires_at TEXT)`,
    []
  );
}

function sessionCookie(token, maxAgeSeconds) {
  return `pw_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}
async function startSession(res, accountId) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await turso("INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)", [
    tokenHash, accountId, expires,
  ]);
  res.setHeader("Set-Cookie", sessionCookie(token, SESSION_DAYS * 86400));
}
function cookieToken(req) {
  const m = String(req.headers?.cookie || "").match(/(?:^|;\s*)pw_session=([^;]+)/);
  return m ? m[1] : null;
}
function publicUser(row) {
  return row
    ? { id: row.id, account_type: row.account_type, name: row.name, city: row.city, phone: row.phone, email: row.email || null }
    : null;
}

const NIGERIA_STATES = ["Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "FCT (Abuja)", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara"];

async function sessionAccount(req) {
  const token = cookieToken(req);
  if (!token) return null;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const rows = await turso(
    `SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
    [tokenHash, new Date().toISOString()]
  );
  return rows[0] || null;
}

async function sendResetEmail(email, token) {
  if (!process.env.RESEND_API_KEY) return false;
  const link = `https://plugwork.ng/?reset=${encodeURIComponent(token)}#account`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
      to: [email],
      subject: "Reset your PlugWork password",
      text: `Reset your PlugWork password (link expires in 1 hour):\n\n${link}\n\nIf you did not ask for this, ignore this email.`,
    }),
  });
  return res.ok;
}

async function welcomeEmail(type, name, email) {
  if (!process.env.RESEND_API_KEY || !email) return;
  const first = String(name || "").split(" ")[0] || "there";
  const next = type === "worker"
    ? "Next: upload your NIN slip/card + selfie privately in the Verify section at https://plugwork.ng (website only, never WhatsApp). Once verified, we will email you shift offers and updates."
    : "We will email you worker availability, booking confirmations and account alerts. Post a shift any time at https://plugwork.ng.";
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
      to: [email],
      reply_to: process.env.SIGNUP_NOTIFY_EMAIL || undefined,
      subject: "Welcome to PlugWork — your account is ready",
      text: `Hi ${first},\n\nWelcome to PlugWork. Your ${type} account is ready.\n\n${next}\n\nNever pay anyone to join PlugWork, and never send NIN, ID, selfie or bank details on WhatsApp or by email — only on plugwork.ng. WhatsApp is for support only.\n\nYou agreed to receive PlugWork updates and notifications at this email. To stop marketing emails, reply to this email or contact plugworkhq.ng@gmail.com.\n\nPlugWork — Get plugged. Get paid. Same day.\nhttps://plugwork.ng`,
    }),
  });
}

async function notifyOwner(type, data) {
  if (!process.env.RESEND_API_KEY || !process.env.SIGNUP_NOTIFY_EMAIL) return;
  const lines = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join("\n");
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
      to: [process.env.SIGNUP_NOTIFY_EMAIL],
      subject: `New PlugWork ${type} account: ${data.name}`,
      text: `New ${type} account created on plugwork.ng\n\n${lines}`,
    }),
  });
}

export default async function handler(req, res) {
  if (req.method==="POST") { const m=req.body?.mode; const lim=m==="login"?20:m==="request_reset"?5:15; const win=m==="login"||m==="request_reset"?900e3:3600e3; if(!guard(req,res,{key:"account-"+m,limit:lim,windowMs:win})) return; }
  if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
    return res.status(503).json({ ok: false, error: "Accounts are not connected yet. Please try again shortly." });
  }
  try {
    await ensureTables();
  } catch {
    return res.status(502).json({ ok: false, error: "Could not reach accounts. Please try again." });
  }

  if (req.method === "GET") {
    const token = cookieToken(req);
    if (!token) return res.status(200).json({ ok: true, user: null });
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const rows = await turso(
      `SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
      [tokenHash, new Date().toISOString()]
    );
    return res.status(200).json({ ok: true, user: publicUser(rows[0]) });
  }
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "POST only" });

  const mode = req.body?.mode;

  if (mode === "logout") {
    const token = cookieToken(req);
    if (token) {
      const tokenHash = createHash("sha256").update(token).digest("hex");
      try { await turso("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]); } catch {}
    }
    res.setHeader("Set-Cookie", sessionCookie("", 0));
    return res.status(200).json({ ok: true });
  }

  if (mode === "register") {
    const type = req.body?.account_type === "business" ? "business" : "worker";
    const name = clean(req.body?.name, 200);
    const city = clean(req.body?.city, 100) || "Nigeria";
    const phone = normPhone(req.body?.phone);
    const email = normEmail(req.body?.email);
    const password = String(req.body?.password || "");
    if (!name) return res.status(400).json({ ok: false, error: "Enter your name" });
    if (city !== "Nigeria" && !NIGERIA_STATES.includes(city)) return res.status(400).json({ ok: false, error: "Choose your state (all 36 states + FCT)" });
    if (phone.length < 10 || phone.length > 15) return res.status(400).json({ ok: false, error: "Enter a valid phone number" });
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ ok: false, error: "Enter a valid email address for updates and notifications" });
    if (req.body?.email_updates_consent !== true && req.body?.email_updates_consent !== "yes") return res.status(400).json({ ok: false, error: "Tick the email box so we can send you PlugWork updates and notifications" });
    if (password.length < 8) return res.status(400).json({ ok: false, error: "Password must be at least 8 characters" });
    if (req.body?.policies_accepted !== true) return res.status(400).json({ ok: false, error: "Tick the agreement box to accept PlugWork policies" });

    const existing = await turso(
      "SELECT id FROM accounts WHERE phone = ? OR (? != '' AND email = ?)",
      [phone, email, email]
    );
    if (existing.length) {
      return res.status(409).json({ ok: false, error: "Account already exists — sign in instead." });
    }
    const passwordHash = await hashPassword(password);
    const now = new Date().toISOString();
    await turso(
      "INSERT INTO accounts (account_type, name, city, phone, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [type, name, city, phone, email, passwordHash, now]
    );
    const rows = await turso("SELECT * FROM accounts WHERE phone = ?", [phone]);
    // Also land in the owner signups workflow.
    try {
      await turso(
        "CREATE TABLE IF NOT EXISTS signups (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, data TEXT, created_at TEXT)",
        []
      );
      await turso("INSERT INTO signups (type, data, created_at) VALUES (?, ?, ?)", [
        type,
        JSON.stringify({ name, city, phone, email, email_updates_consent: true, email_updates_consent_at: now, auth: "password", policy_version: "2026-12-31", policies_accepted_at: now }),
        now,
      ]);
    } catch {}
    try { await notifyOwner(type, { name, city, phone, email, email_updates_consent: "yes" }); } catch {}
    try { await welcomeEmail(type, name, email); } catch {}
    await startSession(res, rows[0].id);
    return res.status(200).json({ ok: true, user: publicUser(rows[0]) });
  }


  if (mode === "update_profile") {
    const account = await sessionAccount(req);
    if (!account) return res.status(401).json({ ok: false, error: "Sign in first." });
    const name = clean(req.body?.name, 200);
    const city = clean(req.body?.city, 100);
    const email = normEmail(req.body?.email);
    if (!name) return res.status(400).json({ ok: false, error: "Enter your name" });
    if (!NIGERIA_STATES.includes(city)) return res.status(400).json({ ok: false, error: "Choose your state (all 36 states + FCT)" });
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ ok: false, error: "Enter a valid email address for updates and notifications" });
    if (email) {
      const clash = await turso("SELECT id FROM accounts WHERE email = ? AND id != ?", [email, account.id]);
      if (clash.length) return res.status(409).json({ ok: false, error: "That email is used by another account." });
    }
    await turso("UPDATE accounts SET name = ?, city = ?, email = ? WHERE id = ?", [name, city, email, account.id]);
    const rows = await turso("SELECT * FROM accounts WHERE id = ?", [account.id]);
    return res.status(200).json({ ok: true, user: publicUser(rows[0]) });
  }

  if (mode === "request_reset") {
    const email = normEmail(req.body?.email);
    // Same response either way — never reveal whether an account exists.
    if (email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      const rows = await turso("SELECT * FROM accounts WHERE email = ?", [email]);
      const account = rows[0];
      if (account && account.password_hash !== "google") {
        const token = randomBytes(32).toString("base64url");
        const tokenHash = createHash("sha256").update(token).digest("hex");
        await turso("DELETE FROM password_resets WHERE account_id = ?", [account.id]);
        await turso("INSERT INTO password_resets (token_hash, account_id, expires_at) VALUES (?, ?, ?)", [
          tokenHash, account.id, new Date(Date.now() + 3600e3).toISOString(),
        ]);
        try { await sendResetEmail(email, token); } catch {}
      }
    }
    return res.status(200).json({ ok: true });
  }

  if (mode === "reset_password") {
    const token = clean(req.body?.token, 200);
    const password = String(req.body?.password || "");
    if (!token) return res.status(400).json({ ok: false, error: "Reset link is missing. Request a new one." });
    if (password.length < 8) return res.status(400).json({ ok: false, error: "Password must be at least 8 characters" });
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const rows = await turso(
      "SELECT account_id FROM password_resets WHERE token_hash = ? AND expires_at > ?",
      [tokenHash, new Date().toISOString()]
    );
    if (!rows[0]) return res.status(400).json({ ok: false, error: "Reset link expired or already used. Request a new one." });
    const passwordHash = await hashPassword(password);
    await turso("UPDATE accounts SET password_hash = ? WHERE id = ?", [passwordHash, rows[0].account_id]);
    await turso("DELETE FROM password_resets WHERE account_id = ?", [rows[0].account_id]);
    await turso("DELETE FROM sessions WHERE account_id = ?", [rows[0].account_id]);
    return res.status(200).json({ ok: true });
  }

  if (mode === "login") {
    const identifier = clean(req.body?.identifier, 200);
    const password = String(req.body?.password || "");
    if (!identifier || !password) return res.status(400).json({ ok: false, error: "Enter phone/email and password" });
    const rows = identifier.includes("@")
      ? await turso("SELECT * FROM accounts WHERE email = ?", [normEmail(identifier)])
      : await turso("SELECT * FROM accounts WHERE phone = ?", [normPhone(identifier)]);
    const user = rows[0];
    // Same message either way — do not reveal which part was wrong.
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return res.status(401).json({ ok: false, error: "Phone/email or password is incorrect." });
    }
    await startSession(res, user.id);
    return res.status(200).json({ ok: true, user: publicUser(user) });
  }

  return res.status(400).json({ ok: false, error: "Unknown mode" });
}
