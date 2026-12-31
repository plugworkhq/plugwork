import { sendPlugWorkEmail } from "./_email.js";
// PlugWork signup backend (Vercel serverless function).
// Stores every worker/business signup in Turso so Muse can check and
// notify the owner, and optionally emails each signup via Resend.
//
// Required Vercel env vars:
//   TURSO_DATABASE_URL   e.g. libsql://plugwork-<org>.turso.io
//   TURSO_AUTH_TOKEN
// Optional:
//   RESEND_API_KEY + SIGNUP_NOTIFY_EMAIL (+ SIGNUP_FROM_EMAIL)

const NIGERIA_STATES = ["Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "FCT (Abuja)", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba", "Yobe", "Zamfara"];
const FIELDS = {
  worker: ["name, "phone", "email", "state", "area", "work", "nin","how_heard"],
  business: ["business", "name", "phone", "email", "state", "area", "need", "workplace_address", "supervisor_phone","how_heard"],
};
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Optional fields: stored/emailed when provided, never required.
const OPTIONAL_FIELDS = {
  worker: ["referred_by", "availability"],
  business: ["shift_date", "headcount", "budget", "hazards"],
};

function clean(v) {
  return String(v ?? "").trim().slice(0, 300);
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
          stmt: {
            sql,
            args: args.map((a) => ({ type: "text", value: String(a) })),
          },
        },
        { type: "close" },
      ],
    }),
  });
  if (!res.ok) throw new Error(`turso ${res.status}`);
  const data = await res.json();
  const first = data.results?.[0];
  if (first?.type === "error") throw new Error(first.error?.message || "turso error");
  return data;
}

async function welcomeEmail(type, data) {
  const first = String(data.name || "").split(" ")[0] || "there";
  const worker = type === "worker";
  await sendPlugWorkEmail({
    to: data.email, replyTo: process.env.SIGNUP_NOTIFY_EMAIL || undefined,
    subject: "Welcome to PlugWork — you are in",
    preheader: "Work hourly. Get paid hourly. Across all 36 states + FCT.",
    heading: `Welcome to PlugWork, ${first}`,
    paragraphs: [
      `Your ${type} signup is saved. PlugWork connects verified workers with businesses across all 36 states + FCT (Abuja) — work hourly, get paid hourly, with the rate and hours shown before you accept.`,
      worker ? "Your next steps:" : "Your next steps:",
    ],
    bullets: worker
      ? ["Create your account on plugwork.ng", "Upload your NIN slip/card + selfie privately in the Verify section (website only, never WhatsApp)", "Add your payout bank account — the name must match your NIN", "We will email you shift offers and updates once verified"]
      : ["Create a business account on plugwork.ng", "Complete Business Verification: responsible-person ID + selfie, CAC certificate/RC-BN for registered businesses or address proof for hosts/households", "Confirm exact workplace, supervisor and safe-workplace duties", "Workers are dispatched only after approval — we will email booking and account alerts"],
    cta: { label: worker ? "Verify and find shifts" : "Complete business verification", url: "https://plugwork.ng" },
    note: "You agreed to receive PlugWork updates and notifications at this email. To stop marketing emails, reply to this email or contact plugworkhq.ng@gmail.com.",
  });
}

async function notifyEmail(type, data) {
  if (!process.env.SIGNUP_NOTIFY_EMAIL) return;
  const lines = Object.entries(data).map(([k, v]) => `${k}: ${v}`);
  await sendPlugWorkEmail({ to: process.env.SIGNUP_NOTIFY_EMAIL,
    subject: `New PlugWork ${type} signup: ${data.name || data.business || ""}`,
    heading: `New ${type} signup`, paragraphs: lines,
    cta: { label: "Open PlugWork admin", url: "https://plugwork.ng/admin.html" } });
}

import { guard } from "./_security.js";
export default async function handler(req, res) {
  if (!guard(req,res,{key:"signup",limit:30})) return;
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "POST only" });
  if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
    // Never fake a save: tell the visitor honestly until the backend is connected.
    return res.status(503).json({ ok: false, error: "Signups are not connected yet. Please try again shortly." });
  }

  const type = req.body?.type;
  if (!FIELDS[type]) return res.status(400).json({ ok: false, error: "Unknown signup type" });
  // Honeypot: real visitors never fill the hidden "website" field.
  if (clean(req.body?.website)) return res.status(200).json({ ok: true });

  const data = {};
  for (const f of FIELDS[type]) {
    data[f] = clean(req.body?.[f]);
    if (!data[f]) return res.status(400).json({ ok: false, error: `Missing ${f}` });
  }
  for (const f of OPTIONAL_FIELDS[type] || []) {
    const v = clean(req.body?.[f]).slice(0, 80);
    if (v) data[f] = v;
  }
  if (!NIGERIA_STATES.includes(data.state)) {
    return res.status(400).json({ ok: false, error: "Choose your state (all 36 states + FCT)" });
  }
  data.email = data.email.toLowerCase();
  if (!EMAIL_RE.test(data.email)) {
    return res.status(400).json({ ok: false, error: "Enter a valid email address for updates and notifications" });
  }
  if (req.body?.email_updates_consent !== "yes" && req.body?.email_updates_consent !== true) {
    return res.status(400).json({ ok: false, error: "Tick the email box so we can send you PlugWork updates and notifications" });
  }
  data.email_updates_consent = true;
  data.email_updates_consent_at = new Date().toISOString();
  if (req.body?.policies_accepted !== "yes" && req.body?.policies_accepted !== true) {
    return res.status(400).json({ ok: false, error: "Tick the agreement box to accept PlugWork policies" });
  }
  data.policy_version = "2026-12-31";
  data.policies_accepted_at = new Date().toISOString();
  if (type === "business") {
    if (req.body?.safety_confirmed !== "yes" && req.body?.safety_confirmed !== true) {
      return res.status(400).json({ ok: false, error: "Confirm the safe-workplace duties before booking" });
    }
    data.safety_confirmed = true;
    data.business_verification_status = "not_submitted";
    if (data.supervisor_phone.replace(/\D/g, "").length < 7) {
      return res.status(400).json({ ok: false, error: "Enter a valid supervisor phone number" });
    }
  }
  if (data.phone.replace(/\D/g, "").length < 7) {
    return res.status(400).json({ ok: false, error: "Enter a valid phone number" });
  }

  try {
    await turso(
      "CREATE TABLE IF NOT EXISTS signups (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, data TEXT, created_at TEXT)",
      []
    );
    await turso("INSERT INTO signups (type, data, created_at) VALUES (?, ?, ?)", [
      type,
      JSON.stringify(data),
      new Date().toISOString(),
    ]);
  } catch (e) {
    return res.status(502).json({ ok: false, error: "Could not save your signup. Please try again." });
  }

  // Email is best-effort; the stored row is the record Muse checks.
  try { await notifyEmail(type, data); } catch {}
  try { await welcomeEmail(type, data); } catch {}

  return res.status(200).json({ ok: true });
}
