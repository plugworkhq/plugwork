// PlugWork live-support escalation (Vercel serverless function).
// Instant FAQ answers happen in support-widget.js. This endpoint is only
// for "talk to a person": it stores the ticket in Turso (support_tickets)
// and emails the owner via Resend so a human can reply.
// No documents: text only, and long ID/account numbers are rejected.
//
// Env: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN (required to store)
//      RESEND_API_KEY + SIGNUP_NOTIFY_EMAIL (+ SIGNUP_FROM_EMAIL) to email owner
//      SUPPORT_WHATSAPP_NUMBER (optional, digits with country code, e.g.
//      2348012345678) — when set, the widget shows a WhatsApp support button.

function clean(v, max) {
  return String(v ?? "").trim().slice(0, max || 300);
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
  return data;
}

async function notifyOwner(ticket) {
  if (!process.env.RESEND_API_KEY || !process.env.SIGNUP_NOTIFY_EMAIL) return false;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
      to: [process.env.SIGNUP_NOTIFY_EMAIL],
      reply_to: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ticket.contact) ? ticket.contact : undefined,
      subject: `PlugWork support (${ticket.topic}): ${ticket.name}`,
      text: `New live-support escalation from plugwork.ng${ticket.page}\n\nName: ${ticket.name}\nReply to: ${ticket.contact}\nTopic: ${ticket.topic}\n\n${ticket.message}\n\nReminder: never ask for NIN, ID, selfie or bank details by email/WhatsApp — verification happens only on the website.`,
    }),
  });
  return res.ok;
}

import { guard } from "./_security.js";
export default async function handler(req, res) {
  if (req.method==="POST" && !guard(req,res,{key:"support",limit:30})) return;
  if (req.method === "GET") {
    const whatsapp = clean(process.env.SUPPORT_WHATSAPP_NUMBER, 20).replace(/\D/g, "");
    return res.status(200).json({ ok: true, whatsapp: whatsapp || null, email: "plugworkhq.ng@gmail.com" });
  }
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "POST only" });

  // Honeypot: real visitors never fill the hidden "website" field.
  if (clean(req.body?.website)) return res.status(200).json({ ok: true });

  const ticket = {
    name: clean(req.body?.name, 120),
    contact: clean(req.body?.contact, 160),
    topic: clean(req.body?.topic, 60) || "General question",
    message: clean(req.body?.message, 1500),
    page: clean(req.body?.page, 120) || "/",
  };
  if (!ticket.name || !ticket.contact || !ticket.message) {
    return res.status(400).json({ ok: false, error: "Add your name, email/phone and message." });
  }
  const isEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ticket.contact);
  const isPhone = /^[+0-9][0-9\s-]{6,19}$/.test(ticket.contact);
  if (!isEmail && !isPhone) {
    return res.status(400).json({ ok: false, error: "Add a valid email or phone so we can reply." });
  }
  // Never collect NIN / bank account / long ID numbers through support.
  if (/\d[\d\s-]{8,}\d/.test(ticket.message)) {
    return res.status(400).json({ ok: false, error: "Please remove any NIN, bank account or long ID number from your message. Verification and bank details go only in the Verify section on the website." });
  }

  let stored = false;
  if (process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN) {
    try {
      await turso(
        "CREATE TABLE IF NOT EXISTS support_tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT, name TEXT, contact TEXT, topic TEXT, message TEXT, page TEXT, status TEXT)",
        []
      );
      await turso(
        "INSERT INTO support_tickets (created_at, name, contact, topic, message, page, status) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [new Date().toISOString(), ticket.name, ticket.contact, ticket.topic, ticket.message, ticket.page, "open"]
      );
      stored = true;
    } catch (e) {
      stored = false;
    }
  }

  let emailed = false;
  try {
    emailed = await notifyOwner(ticket);
  } catch (e) {
    emailed = false;
  }

  if (!stored && !emailed) {
    // Never fake a send.
    return res.status(503).json({ ok: false, error: "Support is not connected yet. Please email plugworkhq.ng@gmail.com." });
  }
  return res.status(200).json({ ok: true, stored, emailed });
}
