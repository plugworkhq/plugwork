// PlugWork business trust + worker safety (Vercel serverless).
//
// Businesses/hosts/households verify ON THE WEBSITE ONLY before workers
// are dispatched: responsible-person government ID + selfie, CAC
// certificate + RC/BN number for registered businesses, exact workplace
// address + supervisor + hazards/PPE declaration. Documents are private
// BLOBs in Turso, admin-token only, never public, never WhatsApp/email.
// This is a manual document/consistency review, not a live CAC/NIN
// database lookup unless a licensed provider is added later.
//
// Workers can check in / report safety from the website. Location is
// only stored when the worker explicitly shares it in that submission.
//
// GET  /api/business-safety                 -> own business status + safety count
// POST {mode:"business_submit", ...}        -> business account only
// POST {mode:"safety_report", ...}          -> signed-in worker
// GET  ?admin=businesses                    -> admin list (no blobs)
// GET  ?admin=image&id=&kind=id|selfie|cac|address
// GET  ?admin=reports                       -> admin safety reports
// POST {mode:"business_review", id,status,note,risk_level,checks}
// POST {mode:"report_review", id,status,note}
// POST {mode:"live_start"|"live_update"|"live_stop", ...} -> opt-in live
//      location for an ACCEPTED shift only; worker can stop anytime,
//      auto-expires (max 12h), admin-only map, never public.
// GET  ?admin=live                         -> active live locations

import { guard } from "./_security.js";
import { createHash, timingSafeEqual } from "node:crypto";

const MAX_BYTES = 2_500_000;
const MIMES = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };
const STATES = ["Abia","Adamawa","Akwa Ibom","Anambra","Bauchi","Bayelsa","Benue","Borno","Cross River","Delta","Ebonyi","Edo","Ekiti","Enugu","FCT (Abuja)","Gombe","Imo","Jigawa","Kaduna","Kano","Katsina","Kebbi","Kogi","Kwara","Lagos","Nasarawa","Niger","Ogun","Ondo","Osun","Oyo","Plateau","Rivers","Sokoto","Taraba","Yobe","Zamfara"];
const REPORT_TYPES = ["arrived","safe","leaving","unsafe","harassment","injury","business_no_show","wrong_address","different_work","other"];
const URGENT = new Set(["unsafe","harassment","injury"]);

function clean(v, n = 300) { return String(v ?? "").trim().replace(/\s+/g, " ").slice(0, n); }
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
    headers: { Authorization: `Bearer ${process.env.TURSO_AUTH_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql, args: args.map(arg) } }, { type: "close" }] }),
  });
  if (!res.ok) throw new Error(`turso ${res.status}`);
  const data = await res.json();
  const first = data.results?.[0];
  if (first?.type === "error") throw new Error(first.error?.message || "turso error");
  const result = first?.response?.result;
  const cols = (result?.cols || []).map((c) => c.name);
  return (result?.rows || []).map((row) => Object.fromEntries(row.map((cell, i) => [
    cols[i], cell?.type === "blob" ? Buffer.from(cell.base64 || "", "base64") : cell?.value ?? null,
  ])));
}
async function ensureTables() {
  await turso(`CREATE TABLE IF NOT EXISTS business_verifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER UNIQUE,
    business_type TEXT, legal_name TEXT, trading_name TEXT, cac_number TEXT,
    contact_name TEXT, contact_role TEXT, id_type TEXT,
    workplace_address TEXT, state TEXT, city TEXT,
    supervisor_name TEXT, supervisor_phone TEXT, emergency_name TEXT, emergency_phone TEXT,
    website TEXT, hazards TEXT, ppe TEXT, safety_confirmed INTEGER DEFAULT 0,
    status TEXT DEFAULT 'pending', risk_level TEXT DEFAULT 'unassessed',
    checks TEXT, review_note TEXT, submitted_at TEXT, reviewed_at TEXT,
    id_mime TEXT, id_blob BLOB, id_sha256 TEXT,
    selfie_mime TEXT, selfie_blob BLOB, selfie_sha256 TEXT,
    cac_mime TEXT, cac_blob BLOB, cac_sha256 TEXT,
    address_mime TEXT, address_blob BLOB, address_sha256 TEXT)`, []);
  await turso(`CREATE TABLE IF NOT EXISTS safety_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER,
    worker_name TEXT, worker_phone TEXT, report_type TEXT, urgent INTEGER DEFAULT 0,
    business_name TEXT, shift_location TEXT, details TEXT,
    latitude TEXT, longitude TEXT, status TEXT DEFAULT 'open',
    review_note TEXT, created_at TEXT, reviewed_at TEXT)`, []);
  await turso(`CREATE TABLE IF NOT EXISTS live_locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER UNIQUE,
    worker_name TEXT, worker_phone TEXT, business_name TEXT, shift_location TEXT,
    latitude TEXT, longitude TEXT, accuracy_m TEXT,
    status TEXT DEFAULT 'active', started_at TEXT, updated_at TEXT, expires_at TEXT)`, []);
}
function cookieToken(req) {
  const m = String(req.headers?.cookie || "").match(/(?:^|;\s*)pw_session=([^;]+)/);
  return m ? m[1] : null;
}
async function sessionAccount(req) {
  const token = cookieToken(req);
  if (!token) return null;
  const rows = await turso(
    `SELECT a.id,a.account_type,a.name,a.phone,a.email FROM sessions s
     JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>?`,
    [createHash("sha256").update(token).digest("hex"), new Date().toISOString()]);
  return rows[0] || null;
}
function isAdmin(req) {
  const expected = process.env.ADMIN_REVIEW_TOKEN || "";
  const given = String(req.headers?.["x-admin-token"] || "");
  return !!expected && expected.length === given.length &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}
function decodeImage(input, label, required = true) {
  if (!input?.data) {
    if (required) throw new Error(`${label}: photo required`);
    return null;
  }
  const mime = String(input.mime || "").toLowerCase();
  if (!MIMES[mime]) throw new Error(`${label}: use a JPG, PNG or WebP photo`);
  const data = String(input.data).replace(/^data:[^,]+,/, "");
  if (data.length > MAX_BYTES * 1.4) throw new Error(`${label}: photo is too large`);
  const buf = Buffer.from(data, "base64");
  if (buf.length < 1024 || buf.length > MAX_BYTES) throw new Error(`${label}: photo is too large or empty`);
  const ok = (mime === "image/jpeg" && buf[0] === 0xff && buf[1] === 0xd8) ||
    (mime === "image/png" && buf[0] === 0x89 && buf[1] === 0x50) ||
    (mime === "image/webp" && buf.toString("ascii",0,4) === "RIFF" && buf.toString("ascii",8,12) === "WEBP");
  if (!ok) throw new Error(`${label}: that file is not a valid photo`);
  return { mime, buf, sha256: createHash("sha256").update(buf).digest("hex") };
}
async function notify(subject, text) {
  if (!process.env.RESEND_API_KEY || !process.env.SIGNUP_NOTIFY_EMAIL) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
      to: [process.env.SIGNUP_NOTIFY_EMAIL], subject, text,
    }),
  });
}
const PUBLIC_BIZ = `id,business_type,legal_name,trading_name,cac_number,contact_name,contact_role,id_type,
  workplace_address,state,city,supervisor_name,supervisor_phone,status,risk_level,checks,
  review_note,submitted_at,reviewed_at,
  (cac_blob IS NOT NULL) AS has_cac,(address_blob IS NOT NULL) AS has_address_proof`;

export default async function handler(req, res) {
  const adminReq = !!(req.query?.admin) || ["business_review","report_review"].includes(req.body?.mode);
  const live = req.body?.mode==="live_update";
  if ((req.method==="POST"||adminReq) && !guard(req,res,{key:adminReq?"admin":live?"live":"bizsafety",limit:adminReq?120:live?240:30,windowMs:adminReq?900e3:3600e3,maxBody:16000000})) return;
  res.setHeader("Cache-Control", "no-store");
  if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
    return res.status(503).json({ ok:false, error:"Business verification is not connected yet. Please try again shortly." });
  }
  try { await ensureTables(); } catch {
    return res.status(502).json({ ok:false, error:"Could not reach verification. Please try again." });
  }
  const adminMode = req.query?.admin;
  if (req.method === "GET" && adminMode) {
    if (!process.env.ADMIN_REVIEW_TOKEN) return res.status(503).json({ ok:false, error:"Admin review is not set up yet (ADMIN_REVIEW_TOKEN missing)." });
    if (!isAdmin(req)) return res.status(401).json({ ok:false, error:"Admin token required." });
    if (adminMode === "businesses") {
      const rows = await turso(`SELECT ${PUBLIC_BIZ},emergency_name,emergency_phone,website,hazards,ppe,safety_confirmed
        FROM business_verifications ORDER BY (status='pending') DESC,submitted_at DESC LIMIT 200`);
      return res.status(200).json({ ok:true, businesses:rows });
    }
    if (adminMode === "live") {
      const nowIso = new Date().toISOString();
      await turso("UPDATE live_locations SET status='expired' WHERE status='active' AND expires_at<?", [nowIso]);
      const rows = await turso(`SELECT * FROM live_locations WHERE status='active'
        ORDER BY updated_at DESC LIMIT 200`);
      return res.status(200).json({ ok:true, live:rows });
    }
    if (adminMode === "reports") {
      const rows = await turso(`SELECT * FROM safety_reports
        ORDER BY urgent DESC,(status='open') DESC,created_at DESC LIMIT 200`);
      return res.status(200).json({ ok:true, reports:rows });
    }
    if (adminMode === "image") {
      const kind = ["id","selfie","cac","address"].includes(req.query?.kind) ? req.query.kind : "id";
      const rows = await turso(`SELECT ${kind}_mime AS mime,${kind}_blob AS blob FROM business_verifications WHERE id=?`,
        [Number(req.query?.id || 0)]);
      if (!rows[0]?.blob) return res.status(404).json({ ok:false, error:"Not found" });
      res.setHeader("Content-Type", rows[0].mime || "image/jpeg");
      res.setHeader("Content-Disposition", "inline");
      return res.status(200).send(rows[0].blob);
    }
    return res.status(400).json({ ok:false, error:"Unknown admin mode" });
  }
  if (req.method === "GET") {
    const account = await sessionAccount(req).catch(() => null);
    if (!account) return res.status(200).json({ ok:true, signed_in:false, status:"not_signed_in" });
    const rows = await turso(`SELECT ${PUBLIC_BIZ} FROM business_verifications WHERE account_id=?`, [account.id]);
    const reports = await turso("SELECT COUNT(*) AS n FROM safety_reports WHERE account_id=?", [account.id]);
    await turso("UPDATE live_locations SET status='expired' WHERE account_id=? AND status='active' AND expires_at<?",
      [account.id, new Date().toISOString()]);
    const live = await turso("SELECT business_name,shift_location,latitude,longitude,accuracy_m,status,started_at,updated_at,expires_at FROM live_locations WHERE account_id=?", [account.id]);
    return res.status(200).json({
      ok:true, signed_in:true, account_type:account.account_type,
      status:rows[0]?.status || "not_submitted", business:rows[0] || null,
      safety_reports:Number(reports[0]?.n || 0),
      live_location: live[0]?.status === "active" ? live[0] : null,
    });
  }
  if (req.method !== "POST") return res.status(405).json({ ok:false, error:"POST only" });

  if (req.body?.mode === "business_review" || req.body?.mode === "report_review") {
    if (!process.env.ADMIN_REVIEW_TOKEN) return res.status(503).json({ ok:false, error:"Admin review is not set up yet (ADMIN_REVIEW_TOKEN missing)." });
    if (!isAdmin(req)) return res.status(401).json({ ok:false, error:"Admin token required." });
    const now = new Date().toISOString(), note = clean(req.body?.note, 500);
    if (req.body.mode === "business_review") {
      const status = clean(req.body?.status, 30);
      if (!["approved","rejected","needs_resubmit","pending","suspended"].includes(status)) {
        return res.status(400).json({ ok:false, error:"Unknown business status" });
      }
      const risk = ["low","medium","high","unassessed"].includes(req.body?.risk_level) ? req.body.risk_level : "unassessed";
      const checks = clean(req.body?.checks, 500);
      await turso("UPDATE business_verifications SET status=?,risk_level=?,checks=?,review_note=?,reviewed_at=? WHERE id=?",
        [status, risk, checks, note, now, Number(req.body?.id || 0)]);
      return res.status(200).json({ ok:true, status, risk_level:risk });
    }
    const status = clean(req.body?.status, 30);
    if (!["open","in_review","resolved","escalated"].includes(status)) {
      return res.status(400).json({ ok:false, error:"Unknown report status" });
    }
    await turso("UPDATE safety_reports SET status=?,review_note=?,reviewed_at=? WHERE id=?",
      [status, note, now, Number(req.body?.id || 0)]);
    return res.status(200).json({ ok:true, status });
  }


  if (["live_start","live_update","live_stop"].includes(req.body?.mode)) {
    const account = await sessionAccount(req).catch(() => null);
    if (!account) return res.status(401).json({ ok:false, error:"Sign in first, then start live location for your accepted shift." });
    if (account.account_type === "business") return res.status(403).json({ ok:false, error:"Live location is shared by worker accounts only." });
    const now = new Date(), nowIso = now.toISOString();
    if (req.body.mode === "live_stop") {
      await turso("UPDATE live_locations SET status='stopped',updated_at=? WHERE account_id=? AND status='active'",
        [nowIso, account.id]);
      return res.status(200).json({ ok:true, status:"stopped" });
    }
    const lat = Number(req.body?.latitude), lng = Number(req.body?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return res.status(400).json({ ok:false, error:"Location could not be read. Allow location permission, then try again." });
    }
    const acc = Number(req.body?.accuracy_m);
    const accuracy = Number.isFinite(acc) && acc >= 0 ? String(Math.round(acc)) : null;
    if (req.body.mode === "live_update") {
      const rows = await turso("SELECT status,expires_at,updated_at FROM live_locations WHERE account_id=?", [account.id]);
      if (!rows[0] || rows[0].status !== "active" || rows[0].expires_at < nowIso) {
        return res.status(409).json({ ok:false, error:"Live sharing has ended. Start it again for your accepted shift if you still want to share." });
      }
      if (now - new Date(rows[0].updated_at) < 10000) {
        return res.status(200).json({ ok:true, status:"active", throttled:true, updated_at:rows[0].updated_at, expires_at:rows[0].expires_at });
      }
      await turso("UPDATE live_locations SET latitude=?,longitude=?,accuracy_m=?,updated_at=? WHERE account_id=? AND status='active'",
        [lat.toFixed(6), lng.toFixed(6), accuracy, nowIso, account.id]);
      return res.status(200).json({ ok:true, status:"active", updated_at:nowIso, expires_at:rows[0].expires_at });
    }
    // live_start: explicit opt-in for an accepted shift only.
    if (req.body?.consent !== true || req.body?.shift_accepted !== true) {
      return res.status(400).json({ ok:false, error:"Tick both boxes: you accepted this shift, and you agree to share live location with PlugWork admin until you stop it or it expires." });
    }
    const business = clean(req.body?.business_name, 160);
    const location = clean(req.body?.shift_location, 300);
    if (!business || !location) return res.status(400).json({ ok:false, error:"Add the business/host and shift location for this accepted shift." });
    const hours = Math.min(12, Math.max(1, Number(req.body?.duration_hours) || 4));
    const expires = new Date(now.getTime() + hours * 3600 * 1000).toISOString();
    await turso(`INSERT INTO live_locations
      (account_id,worker_name,worker_phone,business_name,shift_location,latitude,longitude,accuracy_m,status,started_at,updated_at,expires_at)
      VALUES (?,?,?,?,?,?,?,?, 'active',?,?,?)
      ON CONFLICT(account_id) DO UPDATE SET
       worker_name=excluded.worker_name,worker_phone=excluded.worker_phone,
       business_name=excluded.business_name,shift_location=excluded.shift_location,
       latitude=excluded.latitude,longitude=excluded.longitude,accuracy_m=excluded.accuracy_m,
       status='active',started_at=excluded.started_at,updated_at=excluded.updated_at,expires_at=excluded.expires_at`,
      [account.id, account.name, account.phone, business, location,
       lat.toFixed(6), lng.toFixed(6), accuracy, nowIso, nowIso, expires]);
    try {
      await notify(`Live location started: ${account.name}`,
        `A worker started opt-in live location for an accepted shift on plugwork.ng.\n\nworker: ${account.name}\nphone: ${account.phone}\nbusiness/host: ${business}\nshift location: ${location}\nexpires: ${expires}\n\nView privately in admin (map link there): https://plugwork.ng/admin.html`);
    } catch {}
    return res.status(200).json({ ok:true, status:"active", started_at:nowIso, updated_at:nowIso, expires_at:expires });
  }

  if (req.body?.mode === "safety_report") {
    const account = await sessionAccount(req).catch(() => null);
    if (!account) return res.status(401).json({ ok:false, error:"Sign in first, then check in or report here." });
    if (account.account_type === "business") return res.status(403).json({ ok:false, error:"Safety check-in is for worker accounts." });
    const type = clean(req.body?.report_type, 40);
    if (!REPORT_TYPES.includes(type)) return res.status(400).json({ ok:false, error:"Choose a check-in/report type" });
    const business = clean(req.body?.business_name, 160);
    const location = clean(req.body?.shift_location, 300);
    const details = clean(req.body?.details, 1000);
    if (!business || !location) return res.status(400).json({ ok:false, error:"Add the business/host and shift location" });
    if (URGENT.has(type) && details.length < 10) {
      return res.status(400).json({ ok:false, error:"Tell us briefly what happened so we can help" });
    }
    let lat = null, lng = null;
    if (req.body?.share_location === true) {
      lat = Number(req.body?.latitude); lng = Number(req.body?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        return res.status(400).json({ ok:false, error:"Location could not be read. You can submit without it." });
      }
      lat = lat.toFixed(6); lng = lng.toFixed(6);
    }
    const now = new Date().toISOString(), urgent = URGENT.has(type) ? 1 : 0;
    await turso(`INSERT INTO safety_reports
      (account_id,worker_name,worker_phone,report_type,urgent,business_name,shift_location,details,latitude,longitude,status,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,'open',?)`,
      [account.id, account.name, account.phone, type, urgent, business, location, details, lat, lng, now]);
    try {
      await notify(`${urgent ? "URGENT " : ""}PlugWork safety ${type}: ${account.name}`,
        `Worker safety check-in/report on plugwork.ng.\n\nworker: ${account.name}\nphone: ${account.phone}\ntype: ${type}\nbusiness/host: ${business}\nlocation: ${location}\ndetails: ${details || "-"}\nlocation shared: ${lat ? `${lat},${lng}` : "no"}\n\nReview in private admin: https://plugwork.ng/admin.html`);
    } catch {}
    return res.status(200).json({ ok:true, status:"open", urgent:!!urgent, created_at:now });
  }

  if (req.body?.mode !== "business_submit") return res.status(400).json({ ok:false, error:"Unknown mode" });
  const account = await sessionAccount(req).catch(() => null);
  if (!account) return res.status(401).json({ ok:false, error:"Create a business account / sign in first, then verify here on the website." });
  if (account.account_type !== "business") {
    return res.status(403).json({ ok:false, error:"Business verification needs a business account. Workers use NIN verification above." });
  }
  if (req.body?.consent !== true || req.body?.safety_confirmed !== true) {
    return res.status(400).json({ ok:false, error:"Tick both boxes: private document review and safe-workplace duties." });
  }
  const f = {
    business_type: clean(req.body?.business_type, 30),
    legal_name: clean(req.body?.legal_name, 160),
    trading_name: clean(req.body?.trading_name, 160),
    cac_number: clean(req.body?.cac_number, 40).toUpperCase(),
    contact_name: clean(req.body?.contact_name, 120),
    contact_role: clean(req.body?.contact_role, 80),
    id_type: clean(req.body?.id_type, 40),
    workplace_address: clean(req.body?.workplace_address, 400),
    state: clean(req.body?.state, 40), city: clean(req.body?.city, 120),
    supervisor_name: clean(req.body?.supervisor_name, 120),
    supervisor_phone: clean(req.body?.supervisor_phone, 30),
    emergency_name: clean(req.body?.emergency_name, 120),
    emergency_phone: clean(req.body?.emergency_phone, 30),
    website: clean(req.body?.website, 200),
    hazards: clean(req.body?.hazards, 800), ppe: clean(req.body?.ppe, 500),
  };
  if (!["registered","host","household"].includes(f.business_type)) {
    return res.status(400).json({ ok:false, error:"Choose registered business, event host, or household" });
  }
  for (const k of ["legal_name","contact_name","contact_role","id_type","workplace_address","city","supervisor_name","supervisor_phone","hazards","ppe"]) {
    if (!f[k]) return res.status(400).json({ ok:false, error:`Missing ${k.replaceAll("_"," ")}` });
  }
  if (!STATES.includes(f.state)) return res.status(400).json({ ok:false, error:"Choose the workplace state (all 36 states + FCT)" });
  if (!["nin","drivers_licence","voters_card","passport"].includes(f.id_type)) {
    return res.status(400).json({ ok:false, error:"Choose the responsible person's ID type" });
  }
  if (f.supervisor_phone.replace(/\D/g,"").length < 7) {
    return res.status(400).json({ ok:false, error:"Enter a valid supervisor phone number" });
  }
  if (f.business_type === "registered" && !/^(RC|BN)?\s?\d{5,10}$/.test(f.cac_number)) {
    return res.status(400).json({ ok:false, error:"Enter the CAC RC/BN number for a registered business" });
  }
  let id, selfie, cac, address;
  try {
    id = decodeImage(req.body?.id_photo, "Responsible-person ID");
    selfie = decodeImage(req.body?.selfie, "Responsible-person selfie");
    cac = decodeImage(req.body?.cac_photo, "CAC certificate", f.business_type === "registered");
    address = decodeImage(req.body?.address_photo, "Address proof", f.business_type !== "registered");
  } catch (e) { return res.status(400).json({ ok:false, error:e.message }); }
  const hashes = [id.sha256, selfie.sha256, cac?.sha256, address?.sha256].filter(Boolean);
  if (new Set(hashes).size !== hashes.length) {
    return res.status(400).json({ ok:false, error:"Each document must be a different photo." });
  }
  const now = new Date().toISOString();
  try {
    await turso(`INSERT INTO business_verifications
      (account_id,business_type,legal_name,trading_name,cac_number,contact_name,contact_role,id_type,
       workplace_address,state,city,supervisor_name,supervisor_phone,emergency_name,emergency_phone,
       website,hazards,ppe,safety_confirmed,status,risk_level,checks,review_note,submitted_at,reviewed_at,
       id_mime,id_blob,id_sha256,selfie_mime,selfie_blob,selfie_sha256,
       cac_mime,cac_blob,cac_sha256,address_mime,address_blob,address_sha256)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'pending','unassessed',NULL,NULL,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(account_id) DO UPDATE SET
       business_type=excluded.business_type,legal_name=excluded.legal_name,trading_name=excluded.trading_name,
       cac_number=excluded.cac_number,contact_name=excluded.contact_name,contact_role=excluded.contact_role,
       id_type=excluded.id_type,workplace_address=excluded.workplace_address,state=excluded.state,city=excluded.city,
       supervisor_name=excluded.supervisor_name,supervisor_phone=excluded.supervisor_phone,
       emergency_name=excluded.emergency_name,emergency_phone=excluded.emergency_phone,website=excluded.website,
       hazards=excluded.hazards,ppe=excluded.ppe,safety_confirmed=1,status='pending',risk_level='unassessed',
       checks=NULL,review_note=NULL,submitted_at=excluded.submitted_at,reviewed_at=NULL,
       id_mime=excluded.id_mime,id_blob=excluded.id_blob,id_sha256=excluded.id_sha256,
       selfie_mime=excluded.selfie_mime,selfie_blob=excluded.selfie_blob,selfie_sha256=excluded.selfie_sha256,
       cac_mime=excluded.cac_mime,cac_blob=excluded.cac_blob,cac_sha256=excluded.cac_sha256,
       address_mime=excluded.address_mime,address_blob=excluded.address_blob,address_sha256=excluded.address_sha256`,
      [account.id,f.business_type,f.legal_name,f.trading_name,f.cac_number,f.contact_name,f.contact_role,f.id_type,
       f.workplace_address,f.state,f.city,f.supervisor_name,f.supervisor_phone,f.emergency_name,f.emergency_phone,
       f.website,f.hazards,f.ppe,now,
       id.mime,id.buf,id.sha256,selfie.mime,selfie.buf,selfie.sha256,
       cac?.mime || null,cac?.buf || null,cac?.sha256 || null,
       address?.mime || null,address?.buf || null,address?.sha256 || null]);
  } catch {
    return res.status(502).json({ ok:false, error:"Business verification could not be saved. Please try again." });
  }
  try {
    await notify(`Business verification waiting: ${f.legal_name}`,
      `A business/host submitted verification on plugwork.ng (website only).\n\nbusiness: ${f.legal_name}\ntype: ${f.business_type}\ncontact: ${f.contact_name} (${f.contact_role})\nworkplace: ${f.city}, ${f.state}\nstatus: pending — do not dispatch workers until approved.\n\nDocuments are NOT attached. Review privately: https://plugwork.ng/admin.html`);
  } catch {}
  return res.status(200).json({ ok:true, status:"pending", submitted_at:now });
}
