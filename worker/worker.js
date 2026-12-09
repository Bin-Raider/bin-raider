// Bin Raider listings server (Cloudflare Worker). Mints an eBay application token
// (client credentials) and forwards Browse item_summary/search only. No data stored.
let cached = { token: null, exp: 0 };
async function token(env) {
  if (cached.token && Date.now() < cached.exp - 60000) return cached.token;
  const r = await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded",
      "Authorization": "Basic " + btoa(env.EBAY_APP_ID + ":" + env.EBAY_CERT_ID) },
    body: "grant_type=client_credentials&scope=" + encodeURIComponent("https://api.ebay.com/oauth/api_scope")
  });
  if (!r.ok) throw new Error("token " + r.status);
  const d = await r.json();
  cached = { token: d.access_token, exp: Date.now() + d.expires_in * 1000 };
  return cached.token;
}
// Light abuse guard: at most 90 requests a minute per IP, per Worker instance (memory only, nothing stored).
const hits = new Map();
function limit(req) {
  const ip = req.headers.get("CF-Connecting-IP") || "?", now = Date.now();
  const a = (hits.get(ip) || []).filter(t => now - t < 60000);
  if (a.length >= 90) { hits.set(ip, a); return false; }
  a.push(now); hits.set(ip, a);
  if (hits.size > 5000) hits.clear();
  return true;
}
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "*" };
export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    const u = new URL(req.url);
    if (u.pathname === "/") return new Response("ok", { headers: CORS });
    if (req.method === "GET" && /^\/discogs\/(database\/search|marketplace\/stats\/\d+|marketplace\/price_suggestions\/\d+|releases\/\d+)$/.test(u.pathname)) {
      if (!limit(req)) return new Response(JSON.stringify({ message: "slow down" }), { status: 429, headers: { ...CORS, "Content-Type": "application/json", "Retry-After": "60" } });
      // Without a token Discogs refuses suggested prices; answer 401 here rather than spend a shared request.
      if (!env.DISCOGS_TOKEN && u.pathname.includes("/price_suggestions/"))
        return new Response(JSON.stringify({ message: "no token on server" }), { status: 401, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "public, max-age=600" } });
      const dh = { "User-Agent": "BinRaider/0.4 +https://bin-raider.github.io/bin-raider/" };
      if (env.DISCOGS_TOKEN) dh["Authorization"] = "Discogs token=" + env.DISCOGS_TOKEN;
      const r = await fetch("https://api.discogs.com" + u.pathname.slice(8) + u.search, { headers: dh });
      const h = new Headers(CORS); h.set("Content-Type", "application/json"); h.set("Cache-Control", "public, max-age=3600");
      return new Response(r.body, { status: r.status, headers: h });
    }
    if (req.method !== "GET" || u.pathname !== "/buy/browse/v1/item_summary/search")
      return new Response("not found", { status: 404, headers: CORS });
    if (!limit(req)) return new Response(JSON.stringify({ error: "slow down" }), { status: 429, headers: { ...CORS, "Content-Type": "application/json", "Retry-After": "60" } });
    try {
      const t = await token(env);
      const r = await fetch("https://api.ebay.com" + u.pathname + u.search, { headers: {
        "Authorization": "Bearer " + t, "X-EBAY-C-MARKETPLACE-ID": "EBAY_GB",
        "X-EBAY-C-ENDUSERCTX": "contextualLocation=country%3DGB" } });
      const h = new Headers(CORS); h.set("Content-Type", "application/json"); h.set("Cache-Control", "public, max-age=300");
      return new Response(r.body, { status: r.status, headers: h });
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 502, headers: { ...CORS, "Content-Type": "application/json" } });
    }
  }
};
