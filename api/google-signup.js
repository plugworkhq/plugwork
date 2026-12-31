// PlugWork "Sign up with Google" backend (Vercel serverless function).
//
// Flow (Google Identity Services, free — no client secret needed):
//   1. Browser loads https://accounts.google.com/gsi/client, shows the
//      Google button / One Tap prompt, gets an ID token (JWT credential).
//   2. Browser POSTs { mode:"verify", credential } here. We verify the
//      JWT signature against Google's JWKS and check aud/iss/exp/
//      email_verified. We return only name/email/picture for prefill.
//   3. Visitor completes their PlugWork profile (phone, state, city/area, job, NIN…).
//      Browser POSTs { mode:"complete", credential, account_type, profile }.
//      We re-verify the token, upsert into Turso `google_users`
//      (keyed by Google `sub`, so repeat signups update, never duplicate),
//      insert a normal `signups` row for the owner workflow, and email
//      the owner via Resend (best-effort).
//
// Required Vercel env vars (Production):
//   GOOGLE_CLIENT_ID     OAuth 2.0 Web client ID from Google Cloud Console
//                        (public identifier — GET below hands it to the
//                        browser; there is NO client secret in this flow)
//   TURSO_DATABASE_URL   e.g. libsql://plugwork-<org>.turso.io
//   TURSO_AUTH_TOKEN
// Optional:
//   RESEND_API_KEY + SIGNUP_NOTIFY_EMAIL (+ SIGNUP_FROM_EMAIL)
//
// Until GOOGLE_CLIENT_ID is set, GET returns { configured:false } and
// POST returns 503 — the site shows Google as "coming soon", never fake.

import { guard } from "./_security.js";
import { createPublicKey, verify as cryptoVerify, randomBytes, createHash } from "node:crypto";

const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

let certCache = { keys: null, expiresAt: 0 };

function clean(v, max = 300) {
  return String(v ?? "").trim().slice(0, max);
}

function b64urlToBuffer(s) {
  return Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

async function googleKeys() {
  if (certCache.keys && Date.now() < certCache.expiresAt) return certCache.keys;
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw new Error(`google certs ${res.status}`);
  const data = await res.json();
  const keys = new Map((data.keys || []).map((k) => [k.kid, k]));
  // Respect Google's cache lifetime, capped at 1 hour.
  const maxAge = Number((res.headers.get("cache-control") || "").match(/max-age=(\d+)/)?.[1] || 3600);
  certCache = { keys, expiresAt: Date.now() + Math.min(maxAge, 3600) * 1000 };
  return keys;
}

// Verify a Google ID token. Returns the payload or throws.
async function verifyIdToken(credential) {
  const parts = String(credential || "").split(".");
  if (parts.length !== 3 || credential.length > 8192) throw new Error("bad token");
  const header = JSON.parse(b64urlToBuffer(parts[0]).toString("utf8"));
  const payload = JSON.parse(b64urlToBuffer(parts[1]).toString("utf8"));
  if (header.alg !== "RS256" || !header.kid) throw new Error("bad token header");

  const keys = await googleKeys();
  const jwk = keys.get(header.kid);
  if (!jwk) throw new Error("unknown signing key");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  const ok = cryptoVerify(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`),
    key,
    b64urlToBuffer(parts[2])
  );
  if (!ok) throw new Error("bad signature");

  if (payload.aud !== process.env.GOOGLE_CLIENT_ID) throw new Error("wrong audience");
  if (!ISSUERS.has(payload.iss)) throw new Error("wrong issuer");
  if (!payload.exp || payload.exp * 1000 < Date.now()) throw new Error("token expired");
  if (!payload.sub) throw new Error("missing subject");
  if (payload.email_verified !== true && payload.email_verified !== "true") {
    throw new Error("email not verified");
  }
  return payload;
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
        {
          type: "execute",
          stmt: { sql, args: args.map((a) => ({ type: "text", value: String(a) })) },
        },
        { type: "close" },
      ],
    }),
  });
  if (!res.ok) throw new Error(`turso ${res.status}`);
  const data = await res.json();
  const first = data.results?.[0];
  if (first?.type === "error") throw new Error(first.error?.message || "turso error");
  return first?.response?.result?.rows || [];
}

async function welcomeEmail(type, data) {
  if (!process.env.RESEND_API_KEY || !data.email) return;
  const first = String(data.name || "").split(" ")[0] || "there";
  const next = type === "worker"
    ? "Next: upload your NIN slip/card + selfie privately in the Verify section at https://plugwork.ng (website only, never WhatsApp). Once verified, we will email you shift offers and updates."
    : "We will email you worker availability, booking confirmations and account alerts. Post a shift any time at https://plugwork.ng.";
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
      to: [data.email],
      reply_to: process.env.SIGNUP_NOTIFY_EMAIL || undefined,
      subject: "Welcome to PlugWork — you are in",
      text: `Hi ${first},\n\nWelcome to PlugWork. Your ${type} signup is saved.\n\n${next}\n\nNever pay anyone to join PlugWork, and never send NIN, ID, selfie or bank details on WhatsApp or by email — only on plugwork.ng. WhatsApp is for support only.\n\nYou agreed to receive PlugWork updates and notifications at this email. To stop marketing emails, reply to this email or contact plugworkhq.ng@gmail.com.\n\nPlugWork — Get plugged. Get paid. Same day.\nhttps://plugwork.ng`,
    }),
  });
}

async function notifyEmail(type, data) {
  if (!process.env.RESEND_API_KEY || !process.env.SIGNUP_NOTIFY_EMAIL) return;
  const lines = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join("\n");
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
      to: [process.env.SIGNUP_NOTIFY_EMAIL],
      subject: `New PlugWork ${type} signup (Google): ${data.name || data.business || ""}`,
      text: `New ${type} signup with Google on plugwork.ng\n\n${lines}`,
    }),
  });
}

// Give Google users the same session cookie as password accounts, so
// they can use signed-in website features (e.g. NIN verification upload
// at /api/verify). Links by Google-verified email only; never hijacks a
// password account that merely shares a phone number.
async function startGoogleSession(res, type, profile, googleUser, now) {
  await turso(
    `CREATE TABLE IF NOT EXISTS accounts (
       id INTEGER PRIMARY KEY AUTOINCREMENT, account_type TEXT, name TEXT,
       city TEXT, phone TEXT UNIQUE, email TEXT, password_hash TEXT,
       created_at TEXT)`,
    []
  );
  await turso(
    "CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, account_id INTEGER, expires_at TEXT)",
    []
  );
  let phone = String(profile.phone || "").replace(/\D/g, "");
  if (phone.startsWith("234") && phone.length === 13) phone = "0" + phone.slice(3);
  const email = googleUser.email.toLowerCase();
  const cell = (rows, i) => rows?.[0]?.[i]?.value ?? null;
  let accountId = cell(await turso("SELECT id FROM accounts WHERE email = ?", [email]), 0);
  if (!accountId) {
    const phoneOwner = cell(await turso("SELECT id FROM accounts WHERE phone = ?", [phone]), 0);
    if (phoneOwner) return; // phone belongs to another account; skip session
    await turso(
      "INSERT INTO accounts (account_type, name, city, phone, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [type, profile.name, profile.state || profile.area || "Nigeria", phone, email, "google", now]
    );
    accountId = cell(await turso("SELECT id FROM accounts WHERE email = ?", [email]), 0);
  }
  if (!accountId) return;
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expires = new Date(Date.now() + 30 * 864e5).toISOString();
  await turso("INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)", [
    tokenHash, String(accountId), expires,
  ]);
  res.setHeader(
    "Set-Cookie",
    `pw_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}`
  );
}

const NIGERIA_STATES = ["Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "FCT (Abuja)", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara"];
const PROFILE_FIELDS = {
  worker: ["name", "phone", "state", "area", "work", "nin"],
  business: ["business", "name", "phone", "state", "area", "need"],
};

export default async function handler(req, res) {
  if (req.method==="POST" && !guard(req,res,{key:"google",limit:30,maxBody:131072})) return;
  // The browser asks here for the (public) client ID. No ID configured
  // yet -> configured:false and the button stays "coming soon".
  if (req.method === "GET") {
    return res.status(200).json({
      ok: true,
      configured: Boolean(process.env.GOOGLE_CLIENT_ID),
      client_id: process.env.GOOGLE_CLIENT_ID || null,
    });
  }
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "POST only" });
  if (!process.env.GOOGLE_CLIENT_ID) {
    return res.status(503).json({ ok: false, error: "Google signup is not connected yet. Please use the form below." });
  }

  let payload;
  try {
    payload = await verifyIdToken(req.body?.credential);
  } catch {
    return res.status(401).json({ ok: false, error: "Google sign-in could not be verified. Please try again." });
  }

  const googleUser = {
    sub: clean(payload.sub, 128),
    email: clean(payload.email, 200),
    name: clean(payload.name, 200),
    picture: clean(payload.picture, 500),
  };

  if (req.body?.mode === "verify") {
    return res.status(200).json({ ok: true, user: { name: googleUser.name, email: googleUser.email, picture: googleUser.picture } });
  }

  // mode:"complete" — save the finished profile.
  const type = req.body?.account_type === "business" ? "business" : "worker";
  const profile = {};
  for (const f of PROFILE_FIELDS[type]) {
    profile[f] = clean(req.body?.profile?.[f]);
    if (!profile[f]) return res.status(400).json({ ok: false, error: `Missing ${f}` });
  }
  const referredBy = clean(req.body?.profile?.referred_by, 80);
  if (type === "worker" && referredBy) profile.referred_by = referredBy;
  if (!NIGERIA_STATES.includes(profile.state)) {
    return res.status(400).json({ ok: false, error: "Choose your state (all 36 states + FCT)" });
  }
  if (req.body?.policies_accepted !== true) {
    return res.status(400).json({ ok: false, error: "Tick the agreement box to accept PlugWork policies" });
  }
  if (req.body?.email_updates_consent !== true && req.body?.email_updates_consent !== "yes") {
    return res.status(400).json({ ok: false, error: "Tick the email box so we can send you PlugWork updates and notifications" });
  }
  profile.email_updates_consent = true;
  profile.email_updates_consent_at = new Date().toISOString();
  profile.policy_version = "2026-12-31";
  profile.policies_accepted_at = new Date().toISOString();
  if (profile.phone.replace(/\D/g, "").length < 7) {
    return res.status(400).json({ ok: false, error: "Enter a valid phone number" });
  }
  if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
    return res.status(503).json({ ok: false, error: "Signups are not connected yet. Please try again shortly." });
  }

  const data = { ...profile, email: googleUser.email, auth: "google", google_sub: googleUser.sub };
  const now = new Date().toISOString();
  let isNew = true;
  try {
    await turso(
      "CREATE TABLE IF NOT EXISTS google_users (google_sub TEXT PRIMARY KEY, email TEXT, name TEXT, picture TEXT, account_type TEXT, profile TEXT, created_at TEXT, updated_at TEXT)",
      []
    );
    const existing = await turso("SELECT google_sub FROM google_users WHERE google_sub = ?", [googleUser.sub]);
    isNew = existing.length === 0;
    await turso(
      `INSERT INTO google_users (google_sub, email, name, picture, account_type, profile, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email, name=excluded.name,
         picture=excluded.picture, account_type=excluded.account_type,
         profile=excluded.profile, updated_at=excluded.updated_at`,
      [googleUser.sub, googleUser.email, profile.name, googleUser.picture, type, JSON.stringify(profile), now, now]
    );
    if (isNew) {
      await turso(
        "CREATE TABLE IF NOT EXISTS signups (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, data TEXT, created_at TEXT)",
        []
      );
      await turso("INSERT INTO signups (type, data, created_at) VALUES (?, ?, ?)", [
        type,
        JSON.stringify(data),
        now,
      ]);
    }
  } catch {
    return res.status(502).json({ ok: false, error: "Could not save your signup. Please try again." });
  }

  try { await startGoogleSession(res, type, profile, googleUser, now); } catch {}
  if (isNew) {
    try { await notifyEmail(type, data); } catch {}
    try { await welcomeEmail(type, data); } catch {}
  }
  return res.status(200).json({ ok: true, returning: !isNew });
}
