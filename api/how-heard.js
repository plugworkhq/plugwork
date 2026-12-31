const OPTIONS = ["Google Search", "Instagram", "TikTok", "Facebook", "X (Twitter)", "WhatsApp", "Friend / Word of mouth", "Job board / Website", "Other"];
async function turso(sql, args = []) {
  const base = process.env.TURSO_DATABASE_URL.replace("libsql://", "https://");
  const r = await fetch(`${base}/v2/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.TURSO_AUTH_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql, args: args.map((a) => a === null ? { type: "null" } : { type: "text", value: String(a) }) } }, { type: "close" }] })
  });
  const data = await r.json();
  const first = data.results && data.results[0];
  if (!r.ok || !first || first.type === "error") throw new Error("db error");
  return first.response.result;
}
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const howHeard = String(body.how_heard || "").trim();
    if (!OPTIONS.includes(howHeard)) return res.status(400).json({ error: "Please tell us how you heard about PlugWork." });
    await turso("CREATE TABLE IF NOT EXISTS how_heard (id INTEGER PRIMARY KEY AUTOINCREMENT, how_heard TEXT NOT NULL, name TEXT, phone TEXT, email TEXT, role TEXT, source TEXT, created_at TEXT NOT NULL)");
    await turso("INSERT INTO how_heard (how_heard, name, phone, email, role, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", [howHeard, String(body.name || "").slice(0, 200), String(body.phone || "").slice(0, 50), String(body.email || "").slice(0, 200), String(body.role || "").slice(0, 50), String(body.source || "").slice(0, 200), new Date().toISOString()]);
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: "Could not save. Please try again." });
  }
}
