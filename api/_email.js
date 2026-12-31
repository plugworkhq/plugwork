// PlugWork professional email template — used for ALL PlugWork emails:
// welcome, support replies/escalations, password reset and owner alerts.
// Company pictures: logo + banner hosted on plugwork.ng/email-assets/
// (deploy that folder with the site so images load in inboxes).
// No emoji. Table-based, inline CSS for Gmail/Outlook/Apple Mail.

const SITE = "https://plugwork.ng";
const LOGO = `${SITE}/email-assets/plugwork-logo.jpg`;
const BANNER = `${SITE}/email-assets/plugwork-banner.jpg`;

export function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// paragraphs: array of plain-text strings (escaped, \n -> <br>)
// bullets: optional array of plain-text strings
// cta: {label, url} optional
export function renderEmail({ preheader = "", heading = "", paragraphs = [], bullets = [], cta = null, note = "" } = {}) {
  const paras = paragraphs.map((p) =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:1.65;color:#1c2b3a;">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const list = bullets.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px;">${bullets.map((b) =>
        `<tr><td style="padding:4px 10px 4px 0;vertical-align:top;color:#0a7d3b;font-weight:bold;">&#10003;</td><td style="padding:4px 0;font-size:15px;line-height:1.6;color:#1c2b3a;">${esc(b)}</td></tr>`).join("")}</table>`
    : "";
  const button = cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 20px;"><tr><td style="background:#0a7d3b;border-radius:10px;"><a href="${esc(cta.url)}" style="display:inline-block;padding:14px 28px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;">${esc(cta.label)}</a></td></tr></table>`
    : "";
  const noteHtml = note
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;"><tr><td style="background:#fff7e6;border:1px solid #f0d48a;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.6;color:#5c4a12;">${esc(note)}</td></tr></table>`
    : "";

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef3f1;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f1;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td style="background:#071d33;padding:22px 28px;">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:middle;"><img src="${LOGO}" width="64" height="64" alt="PlugWork" style="display:block;border-radius:14px;"></td>
<td style="vertical-align:middle;padding-left:16px;">
<div style="font-size:26px;font-weight:bold;color:#ffffff;">Plug<span style="color:#22c55e;">Work</span></div>
<div style="font-size:12px;letter-spacing:2px;color:#c9d6e3;">NIGERIA &middot; ALL 36 STATES + FCT</div>
</td></tr></table></td></tr>
<tr><td><img src="${BANNER}" width="600" alt="PlugWork workers on shift in Nigeria" style="display:block;width:100%;max-width:600px;height:auto;"></td></tr>
<tr><td style="padding:30px 28px 8px;">
${heading ? `<h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;color:#071d33;">${esc(heading)}</h1>` : ""}
${paras}${list}${button}${noteHtml}
</td></tr>
<tr><td style="padding:0 28px;"><hr style="border:none;border-top:1px solid #e2e8f0;margin:6px 0 18px;">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:top;"><img src="${LOGO}" width="48" height="48" alt="PlugWork" style="display:block;border-radius:10px;"></td>
<td style="vertical-align:top;padding-left:14px;font-size:14px;line-height:1.6;color:#1c2b3a;">
<strong>PlugWork Support</strong><br>
Work hourly. Get paid hourly.<br>
<a href="${SITE}" style="color:#0a7d3b;font-weight:bold;text-decoration:none;">plugwork.ng</a> &middot;
<a href="mailto:plugworkhq.ng@gmail.com" style="color:#0a7d3b;text-decoration:none;">plugworkhq.ng@gmail.com</a><br>
<span style="color:#5b6b7b;">Instagram @plugworkhq &middot; TikTok @plugwork.ng</span>
</td></tr></table></td></tr>
<tr><td style="padding:20px 28px 26px;font-size:12px;line-height:1.6;color:#7a8a99;">
Never pay anyone to join PlugWork. Never send NIN, ID, selfie or bank details by email or WhatsApp &mdash; verification happens only on <a href="${SITE}" style="color:#0a7d3b;">plugwork.ng</a>. WhatsApp is for support only.<br>
PlugWork &mdash; connecting verified workers with businesses across Nigeria.
</td></tr>
</table></td></tr></table></body></html>`;

  const text = [
    heading, "",
    ...paragraphs, "",
    ...bullets.map((b) => `- ${b}`),
    cta ? `\n${cta.label}: ${cta.url}` : "",
    note ? `\n${note}` : "",
    "",
    "PlugWork Support",
    "Work hourly. Get paid hourly.",
    "https://plugwork.ng | plugworkhq.ng@gmail.com",
    "Instagram @plugworkhq | TikTok @plugwork.ng",
    "",
    "Never pay anyone to join PlugWork. Never send NIN, ID, selfie or bank details by email or WhatsApp — verification happens only on plugwork.ng. WhatsApp is for support only.",
  ].filter((l) => l !== undefined).join("\n");

  return { html, text };
}

export async function sendPlugWorkEmail({ to, subject, replyTo, ...content }) {
  if (!process.env.RESEND_API_KEY || !to) return false;
  const { html, text } = renderEmail(content);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>",
      to: Array.isArray(to) ? to : [to],
      reply_to: replyTo || undefined,
      subject, html, text,
    }),
  });
  return res.ok;
}
