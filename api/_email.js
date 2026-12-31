// PlugWork Citizens-style email template v2 — used for ALL PlugWork emails:
// welcome, support replies/escalations, password, alerts.
// New logo hosted on plugwork.ng/email-assets (deploy that folder with the site).
// No emoji. Table-based, inline CSS for Gmail/Outlook.

const SITE = "https://plugwork.ng";
const LOGO = `${SITE}/email-assets/plugwork-logo-on-white.png`;

export function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// paragraphs/bullets: arrays of plain-text strings; cta: {label, url}; note: safety box.
// Returns { html, text } (API preserved from v1).
export function renderEmail({ preheader = "", heading = "", paragraphs = [], bullets = [], cta = null, note = "", greeting = "", name = "" } = {}) {
  const hi = greeting || (name ? `Hi ${esc(name)},` : "");
  const paras = paragraphs.map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.7;color:#334155;">${esc(p)}</p>`).join("");
  const list = bullets.length ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 20px;">` + bullets.map((b) => `<tr><td style="padding:4px 10px 4px 0;vertical-align:top;color:#16a34a;font-weight:700;">&#10003;</td><td style="padding:4px 0;font-size:16px;line-height:1.6;color:#334155;">${esc(b)}</td></tr>`).join("") + `</table>` : "";
  const button = cta ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr><td style="border-radius:999px;background:#16a34a;"><a href="${esc(cta.url)}" style="display:inline-block;padding:14px 32px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">${esc(cta.label)}</a></td></tr></table>` : "";
  const noteHtml = note ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 4px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;"><tr><td style="padding:16px 18px;font-size:14px;line-height:1.6;color:#166534;"><strong>Stay safe:</strong> ${esc(note)}</td></tr></table>` : "";
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(heading || "PlugWork")}</title></head>
<body style="margin:0;padding:0;background:#eef1f4;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f4;padding:28px 12px;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border-radius:16px;overflow:hidden;">
<tr><td align="center" style="padding:34px 32px 8px;background:#ffffff;">
<a href="${SITE}"><img src="${LOGO}" width="280" alt="PlugWork" style="display:block;width:280px;max-width:85%;height:auto;border:0;"></a>
<div style="margin-top:14px;font-size:30px;font-weight:800;color:#0b2a4a;">Plug<span style="color:#16a34a;">Work</span></div>
<div style="margin-top:6px;font-size:12px;font-weight:700;letter-spacing:2px;color:#64748b;">WORK HOURLY &middot; GET PAID HOURLY</div>
</td></tr>
<tr><td style="background:#16a34a;padding:12px 32px;text-align:center;color:#ffffff;font-size:14px;font-weight:700;letter-spacing:1px;">Jobs &amp; verified workers across all 36 states + FCT</td></tr>
<tr><td style="padding:42px 44px 36px;">
${hi ? `<p style="margin:0 0 14px;font-size:16px;line-height:1.7;color:#334155;">${hi}</p>` : ""}
${heading ? `<h1 style="margin:0 0 18px;font-size:25px;line-height:1.3;color:#0b2a4a;">${esc(heading)}</h1>` : ""}
${paras}${list}${button}${noteHtml}
</td></tr>
<tr><td style="padding:26px 44px 34px;border-top:1px solid #e2e8f0;font-size:13px;line-height:1.7;color:#64748b;">
Need help? Visit <a href="${SITE}" style="color:#16a34a;">plugwork.ng</a> or email <a href="mailto:help@plugwork.ng" style="color:#16a34a;">help@plugwork.ng</a>.<br>
Follow us: <a href="https://instagram.com/plugworkhq" style="color:#16a34a;">Instagram @plugworkhq</a> &middot; <a href="https://www.tiktok.com/@plugwork.ng" style="color:#16a34a;">TikTok @plugwork.ng</a><br>
PlugWork will never ask for your password or ask you to pay to get a job. Report anything suspicious to help@plugwork.ng.<br>
<span style="color:#94a3b8;">You received this email because you have a PlugWork account or contacted PlugWork. To unsubscribe from non-essential emails, reply to this email or contact help@plugwork.ng.</span>
</td></tr>
</table></td></tr></table></body></html>`;
  const text = [heading, ...(hi ? [hi.replace(/<[^>]*>/g, "")] : []), ...paragraphs, ...bullets.map((b) => `- ${b}`), ...(cta ? [`${cta.label}: ${cta.url}`] : []), ...(note ? [`Stay safe: ${note}`] : []), "", "PlugWork — plugwork.ng — help@plugwork.ng"].filter(Boolean).join("\n\n");
  return { html, text };
}

// Best-effort sender (Resend). Never throws; returns true only if Resend accepted.
// content = renderEmail fields. API preserved from v1.
export async function sendPlugWorkEmail({ to, subject, replyTo, ...content } = {}) {
  const key = process.env.RESEND_API_KEY;
  if (!key || !to || !subject) return false;
  const from = process.env.SIGNUP_FROM_EMAIL || "PlugWork <onboarding@resend.dev>";
  const { html, text } = renderEmail(content);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    });
    return res.ok;
  } catch { return false; }
}
