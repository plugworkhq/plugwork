// PlugWork NIN verification (Vercel serverless function).
//
// Workers upload a NIN slip/card photo + selfie ON THE WEBSITE ONLY.
// WhatsApp is support-only; documents are never collected there and
// never emailed. Images are stored as private BLOBs in Turso and are
// only readable by (a) nobody public — there is no public URL, and
// (b) an admin presenting ADMIN_REVIEW_TOKEN (header x-admin-token).
//
// GET  /api/verify                      -> signed-in worker's status
// POST /api/verify {mode:"submit", consent:true,
//                   nin:{mime,data}, selfie:{mime,data}}  (base64)
// GET  /api/verify?admin=list           -> admin: submissions metadata
// GET  /api/verify?admin=image&id=&kind=nin|selfie -> admin: image
// POST /api/verify {mode:"bank", bank_name, account_number,
//                   account_name}  (approved workers only; payout)
// POST /api/verify {mode:"review", id, status, note}     -> admin
// POST /api/verify {mode:"bank_review", id, status}      -> admin
//      status: approved | rejected | needs_resubmit | pending
//
// Required env: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN.
// Admin review needs ADMIN_REVIEW_TOKEN (long random secret, server
// only). Until it is set, admin endpoints return 503 — uploads still
// work and wait as "pending". Owner alert via Resend contains NO
// document images, only name/phone/status.

import { guard } from "./_security.js";
import { createHash, timingSafeEqual } from "node:crypto";

const MAX_BYTES = 2_500_000; // per image, after browser compression
const MIMES = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };

function arg(v) {
  if (v === null || v === undefined) return { type: "null" };
  if (Buffer.isBuffer(v)) return { type: "blob", base64: v.toString("base64") };
  if (typeof v === "number") return { type: "integer", value: String(Math.trunc(v)) };
  return { type: "text", value: String(v) };
}

async function turso(sql, args = []) {
  const base = process.env.TURSO_DATABASE_URL.replace(/^libsql:\/\//, "https://");
  const res = await fetch(`${base}/v2/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.TURSO_AUTH_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      requests: [
        { type: "execute", stmt: { sql, args: args.map(arg) } },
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
    Object.fromEntries(
      row.map((cell, i) => [
        cols[i],
        cell?.type === "blob" ? Buffer.from(cell.base64 || "", "base64") : cell?.value ?? null,
      ])
    )
  );
}

async function ensureTables() {
  await turso(
    `CREATE TABLE IF NOT EXISTS verifications (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       account_id INTEGER UNIQUE, name TEXT, phone TEXT,
       status TEXT DEFAULT 'pending',
       nin_mime TEXT, nin_blob BLOB, nin_sha256 TEXT,
       selfie_mime TEXT, selfie_blob BLOB, selfie_sha256 TEXT,
       submitted_at TEXT, reviewed_at TEXT, review_note TEXT)`,
    []
  );
  await turso(
    `CREATE TABLE IF NOT EXISTS bank_accounts (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       account_id INTEGER UNIQUE, bank_name TEXT, account_number TEXT,
       account_name TEXT, status TEXT DEFAULT 'pending_admin_check',
       submitted_at TEXT, reviewed_at TEXT)`,
    []
  );
}

function cookieToken(req) {
  const m = String(req.headers?.cookie || "").match(/(?:^|;\s*)pw_session=([^;]+)/);
  return m ? m[1] : null;
}

async function sessionAccount(req) {
  const token = cookieToken(req);
  if (!token) return null;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const rows = await turso(
    `SELECT a.id, a.account_type, a.name, a.phone, a.email
     FROM sessions s JOIN accounts a ON a.id = s.account_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
    [tokenHash, new Date().toISOString()]
  );
  return rows[0] || null;
}

function isAdmin(req) {
  const expected = process.env.ADMIN_REVIEW_TOKEN || "";
  const given = String(req.headers?.["x-admin-token"] || "");
  if (!expected || !given || expected.length !== given.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}

function decodeImage(input, label) {
  const mime = String(input?.mime || "").toLowerCase();
  if (!MIMES[mime]) throw new Error(`${label}: use a JPG, PNG or WebP photo`);
  const data = String(input?.data || "").replace(/^data:[^,]+,/, "");
  if (!data || data.length > MAX_BYTES * 1.4) throw new Error(`${label}: photo is too large`);
  const buf = Buffer.from(data, "base64");
  if (buf.length < 1024 || buf.length > MAX_BYTES) throw new Error(`${label}: photo is too large or empty`);
  // Magic bytes must match the claimed type — no disguised files.
  const ok =
    (mime === "image/jpeg" && buf[0] === 0xff && buf[1] === 0xd8) ||
    (mime === "image/png" && buf[0] === 0x89 && buf[1] === 0x50) ||
    (mime === "image/webp" && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP");
  if (!ok) throw new Error(`${label}: that file is not a valid photo`);
  return { mime, buf, sha256: createHash("sha256").update(buf).digest("hex") };
}

async function notifyOwner(account) {
  if (!process.env.RESEND_API_KEY || !process.env.SIGNUP_NOTIFY_EMAIL) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
      to: [process.env.SIGNUP_NOTIFY_EMAIL],
      subject: `NIN verification waiting for review: ${account.name}`,
      text:
        `A worker uploaded NIN verification on plugwork.ng (website only).\n\n` +
        `name: ${account.name}\nphone: ${account.phone}\nstatus: pending review\n\n` +
        `Documents are NOT attached and never go on WhatsApp/email. ` +
        `Review privately at https://plugwork.ng/admin.html`,
    }),
  });
}

export default async function handler(req, res) {
  const adminReq = !!(req.query?.admin) || ["review","bank_review"].includes(req.body?.mode);
  if ((req.method==="POST"||adminReq) && !guard(req,res,{key:adminReq?"admin":"verify",limit:adminReq?120:15,windowMs:adminReq?900e3:3600e3,maxBody:9000000})) return;
  res.setHeader("Cache-Control", "no-store");
  if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
    return res.status(503).json({ ok: false, error: "Verification is not connected yet. Please try again shortly." });
  }
  try {
    await ensureTables();
  } catch {
    return res.status(502).json({ ok: false, error: "Could not reach verification. Please try again." });
  }

  const adminMode = req.query?.admin;

  if (req.method === "GET" && adminMode) {
    if (!process.env.ADMIN_REVIEW_TOKEN) {
      return res.status(503).json({ ok: false, error: "Admin review is not set up yet (ADMIN_REVIEW_TOKEN missing)." });
    }
    if (!isAdmin(req)) return res.status(401).json({ ok: false, error: "Admin token required." });
    if (adminMode === "list") {
      const rows = await turso(
        `SELECT v.id, v.account_id, v.name, v.phone, v.status, v.submitted_at,
                v.reviewed_at, v.review_note,
                b.id AS bank_id, b.bank_name, b.account_number,
                b.account_name, b.status AS bank_status
         FROM verifications v
         LEFT JOIN bank_accounts b ON b.account_id = v.account_id
         ORDER BY (v.status='pending') DESC, v.submitted_at DESC LIMIT 200`,
        []
      );
      return res.status(200).json({ ok: true, submissions: rows });
    }
    if (adminMode === "image") {
      const kind = req.query?.kind === "selfie" ? "selfie" : "nin";
      const rows = await turso(
        `SELECT ${kind}_mime AS mime, ${kind}_blob AS blob FROM verifications WHERE id = ?`,
        [Number(req.query?.id || 0)]
      );
      if (!rows[0]?.blob) return res.status(404).json({ ok: false, error: "Not found" });
      res.setHeader("Content-Type", rows[0].mime || "image/jpeg");
      res.setHeader("Content-Disposition", "inline");
      return res.status(200).send(rows[0].blob);
    }
    return res.status(400).json({ ok: false, error: "Unknown admin mode" });
  }

  if (req.method === "GET") {
    const account = await sessionAccount(req).catch(() => null);
    if (!account) return res.status(200).json({ ok: true, signed_in: false, status: "not_signed_in" });
    const rows = await turso(
      "SELECT status, submitted_at, reviewed_at, review_note FROM verifications WHERE account_id = ?",
      [account.id]
    );
    const row = rows[0];
    const bankRows = await turso(
      "SELECT bank_name, account_number, account_name, status FROM bank_accounts WHERE account_id = ?",
      [account.id]
    );
    const bank = bankRows[0]
      ? {
          bank_name: bankRows[0].bank_name,
          account_name: bankRows[0].account_name,
          account_last4: String(bankRows[0].account_number || "").slice(-4),
          status: bankRows[0].status,
        }
      : null;
    return res.status(200).json({
      ok: true,
      signed_in: true,
      name: account.name,
      account_type: account.account_type,
      status: row?.status || "not_submitted",
      submitted_at: row?.submitted_at || null,
      reviewed_at: row?.reviewed_at || null,
      review_note: row?.review_note || null,
      bank,
    });
  }

  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "POST only" });

  if (req.body?.mode === "review") {
    if (!process.env.ADMIN_REVIEW_TOKEN) {
      return res.status(503).json({ ok: false, error: "Admin review is not set up yet (ADMIN_REVIEW_TOKEN missing)." });
    }
    if (!isAdmin(req)) return res.status(401).json({ ok: false, error: "Admin token required." });
    const status = String(req.body?.status || "");
    if (!["approved", "rejected", "needs_resubmit", "pending"].includes(status)) {
      return res.status(400).json({ ok: false, error: "Unknown status" });
    }
    const note = String(req.body?.note || "").trim().slice(0, 300);
    await turso(
      "UPDATE verifications SET status = ?, review_note = ?, reviewed_at = ? WHERE id = ?",
      [status, note, new Date().toISOString(), Number(req.body?.id || 0)]
    );
    return res.status(200).json({ ok: true, status });
  }

  if (req.body?.mode === "bank_review") {
    if (!process.env.ADMIN_REVIEW_TOKEN) {
      return res.status(503).json({ ok: false, error: "Admin review is not set up yet (ADMIN_REVIEW_TOKEN missing)." });
    }
    if (!isAdmin(req)) return res.status(401).json({ ok: false, error: "Admin token required." });
    const status = String(req.body?.status || "");
    if (!["approved", "rejected", "pending_admin_check"].includes(status)) {
      return res.status(400).json({ ok: false, error: "Unknown bank status" });
    }
    await turso(
      "UPDATE bank_accounts SET status = ?, reviewed_at = ? WHERE id = ?",
      [status, new Date().toISOString(), Number(req.body?.id || 0)]
    );
    return res.status(200).json({ ok: true, status });
  }

  if (req.body?.mode === "bank") {
    const account = await sessionAccount(req).catch(() => null);
    if (!account) return res.status(401).json({ ok: false, error: "Sign in first, then add bank details here on the website." });
    const vrows = await turso("SELECT status FROM verifications WHERE account_id = ?", [account.id]);
    if (vrows[0]?.status !== "approved") {
      return res.status(403).json({ ok: false, error: "Bank details unlock after your NIN verification is approved." });
    }
    const bankName = String(req.body?.bank_name || "").trim().slice(0, 80);
    const accountNumber = String(req.body?.account_number || "").replace(/\D/g, "");
    const accountName = String(req.body?.account_name || "").trim().replace(/\s+/g, " ").slice(0, 120);
    if (!bankName) return res.status(400).json({ ok: false, error: "Choose your bank" });
    if (!/^\d{10}$/.test(accountNumber)) {
      return res.status(400).json({ ok: false, error: "Enter your 10-digit bank account number" });
    }
    // Account name must match the NIN/profile name (admin also checks
    // it against the NIN document). Require strong token overlap.
    const tokens = (t) => new Set(String(t).toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter((w) => w.length > 1));
    const mine = tokens(account.name), theirs = tokens(accountName);
    const overlap = [...theirs].filter((w) => mine.has(w)).length;
    if (theirs.size < 2 || overlap < 2 || overlap < theirs.size - 1) {
      return res.status(400).json({
        ok: false,
        error: "Account name must match your NIN name exactly. Use your own bank account, not someone else's.",
      });
    }
    const now = new Date().toISOString();
    await turso(
      `INSERT INTO bank_accounts (account_id, bank_name, account_number, account_name, status, submitted_at, reviewed_at)
       VALUES (?, ?, ?, ?, 'pending_admin_check', ?, NULL)
       ON CONFLICT(account_id) DO UPDATE SET bank_name=excluded.bank_name,
         account_number=excluded.account_number, account_name=excluded.account_name,
         status='pending_admin_check', submitted_at=excluded.submitted_at, reviewed_at=NULL`,
      [account.id, bankName, accountNumber, accountName, now]
    );
    // Owner alert: masked only, never the full account number.
    try {
      if (process.env.RESEND_API_KEY && process.env.SIGNUP_NOTIFY_EMAIL) {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
            to: [process.env.SIGNUP_NOTIFY_EMAIL],
            subject: `Bank details waiting for check: ${account.name}`,
            text: `Verified worker added payout bank on plugwork.ng.\n\nname: ${account.name}\nbank: ${bankName}\naccount: ****${accountNumber.slice(-4)}\n\nFull details only in private admin: https://plugwork.ng/admin.html — never WhatsApp.`,
          }),
        });
      }
    } catch {}
    return res.status(200).json({
      ok: true,
      bank: { bank_name: bankName, account_name: accountName, account_last4: accountNumber.slice(-4), status: "pending_admin_check" },
    });
  }

  if (req.body?.mode === "submit") {
    const account = await sessionAccount(req).catch(() => null);
    if (!account) {
      return res.status(401).json({ ok: false, error: "Create your PlugWork account / sign in first, then upload here on the website." });
    }
    if (req.body?.consent !== true) {
      return res.status(400).json({ ok: false, error: "Tick the consent box so we can review your documents privately." });
    }
    let nin, selfie;
    try {
      nin = decodeImage(req.body?.nin, "NIN photo");
      selfie = decodeImage(req.body?.selfie, "Selfie");
    } catch (e) {
      return res.status(400).json({ ok: false, error: e.message });
    }
    if (nin.sha256 === selfie.sha256) {
      return res.status(400).json({ ok: false, error: "NIN photo and selfie must be two different photos." });
    }
    const now = new Date().toISOString();
    try {
      await turso(
        `INSERT INTO verifications
           (account_id, name, phone, status, nin_mime, nin_blob, nin_sha256,
            selfie_mime, selfie_blob, selfie_sha256, submitted_at, reviewed_at, review_note)
         VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
         ON CONFLICT(account_id) DO UPDATE SET
           name=excluded.name, phone=excluded.phone, status='pending',
           nin_mime=excluded.nin_mime, nin_blob=excluded.nin_blob, nin_sha256=excluded.nin_sha256,
           selfie_mime=excluded.selfie_mime, selfie_blob=excluded.selfie_blob,
           selfie_sha256=excluded.selfie_sha256, submitted_at=excluded.submitted_at,
           reviewed_at=NULL, review_note=NULL`,
        [account.id, account.name, account.phone, nin.mime, nin.buf, nin.sha256,
         selfie.mime, selfie.buf, selfie.sha256, now]
      );
    } catch {
      return res.status(502).json({ ok: false, error: "Upload could not be saved. Please try again." });
    }
    try { await notifyOwner(account); } catch {}
    return res.status(200).json({ ok: true, status: "pending", submitted_at: now });
  }

  return res.status(400).json({ ok: false, error: "Unknown mode" });
}
