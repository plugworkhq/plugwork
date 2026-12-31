// Shared API hardening: security headers, same-site (CSRF) origin
// check, body-size cap, and per-IP rate limiting.
// Note: in-memory limits are per serverless instance — they blunt
// brute-force/spam bursts; Vercel Firewall/WAF is the durable layer.
const buckets = new Map();
const ALLOWED_HOSTS = new Set([
  "plugwork.ng", "www.plugwork.ng", "plugwork.com.ng",
  "www.plugwork.com.ng", "plugwork.vercel.app", "localhost", "127.0.0.1",
]);
export function clientIp(req) {
  const fwd = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  return fwd || String(req.headers?.["x-real-ip"] || req.socket?.remoteAddress || "unknown");
}
export function secureHeaders(res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
}
// Returns true if request may proceed; otherwise response already sent.
export function guard(req, res, { limit = 30, windowMs = 3600e3, maxBody = 65536, key = "api" } = {}) {
  secureHeaders(res);
  if (req.method === "POST") {
    const origin = req.headers?.origin;
    if (origin) {
      let host = "";
      try { host = new URL(origin).hostname; } catch {}
      const selfHost = String(req.headers?.host || "").split(":")[0];
      if (!ALLOWED_HOSTS.has(host) && host !== selfHost) {
        res.status(403).json({ ok: false, error: "Cross-site request blocked." });
        return false;
      }
    }
    const len = Number(req.headers?.["content-length"] || 0);
    if (len > maxBody) {
      res.status(413).json({ ok: false, error: "Request too large." });
      return false;
    }
  }
  const now = Date.now();
  const id = key + ":" + clientIp(req);
  let b = buckets.get(id);
  if (!b || now - b.start > windowMs) { b = { start: now, count: 0 }; buckets.set(id, b); }
  b.count++;
  if (buckets.size > 10000) { // bound memory
    for (const [k, v] of buckets) if (now - v.start > windowMs) buckets.delete(k);
  }
  if (b.count > limit) {
    res.setHeader("Retry-After", String(Math.ceil((b.start + windowMs - now) / 1000)));
    res.status(429).json({ ok: false, error: "Too many attempts. Please wait and try again." });
    return false;
  }
  return true;
}
