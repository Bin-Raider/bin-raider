// Bin Raider listings server (Cloudflare Worker). Mints an eBay application token
// (client credentials) and forwards Browse item_summary/search only. No data stored.
// 0.6.0 (written, NOT deployed): Discogs route limited to catalogue endpoints (no marketplace prices, stats or
// price suggestions: Restricted Data under the Discogs API terms); new /mb/ route for MusicBrainz with the
// app's User-Agent, at most one call a second per Worker instance, and edge caching so repeat lookups don't reach MusicBrainz.
const UA = "BinRaider/0.6.0 ( mworth1988@gmail.com )";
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
// MusicBrainz allows one call a second: queue calls from this instance at least 1.1 s apart.
let mbNext = 0;
async function mbSlot() {
  const now = Date.now(), at = Math.max(now, mbNext); mbNext = at + 1100;
  if (at > now) await new Promise(r => setTimeout(r, at - now));
}
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "*" };
export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    const u = new URL(req.url);
    if (u.pathname === "/") return new Response("ok", { headers: CORS });
    // Discogs: catalogue data only (CC0). Marketplace endpoints are not forwarded.
    if (req.method === "GET" && /^\/discogs\/(database\/search|releases\/\d+)$/.test(u.pathname)) {
      if (!limit(req)) return new Response(JSON.stringify({ message: "slow down" }), { status: 429, headers: { ...CORS, "Content-Type": "application/json", "Retry-After": "60" } });
      const dh = { "User-Agent": UA };
      if (env.DISCOGS_TOKEN) dh["Authorization"] = "Discogs token=" + env.DISCOGS_TOKEN;
      const r = await fetch("https://api.discogs.com" + u.pathname.slice(8) + u.search, { headers: dh });
      // 1 hour: well inside Discogs' 6-hour limit on showing their data.
      const h = new Headers(CORS); h.set("Content-Type", "application/json"); h.set("Cache-Control", "public, max-age=3600");
      return new Response(r.body, { status: r.status, headers: h });
    }
    // MusicBrainz: release / release-group search and lookups, JSON only.
    if (req.method === "GET" && /^\/mb\/(release|release-group)(\/[0-9a-f-]{36})?$/.test(u.pathname)) {
      if (!limit(req)) return new Response(JSON.stringify({ error: "slow down" }), { status: 429, headers: { ...CORS, "Content-Type": "application/json", "Retry-After": "60" } });
      const target = "https://musicbrainz.org/ws/2" + u.pathname.slice(3) + u.search;
      const cache = caches.default, key = new Request(target);
      const hit = await cache.match(key);
      if (hit) { const h = new Headers(hit.headers); for (const k in CORS) h.set(k, CORS[k]); return new Response(hit.body, { status: hit.status, headers: h }); }
      await mbSlot();
      const r = await fetch(target, { headers: { "User-Agent": UA, "Accept": "application/json" } });
      const h = new Headers(CORS); h.set("Content-Type", "application/json");
      if (r.status !== 200) return new Response(r.body, { status: r.status, headers: h });
      h.set("Cache-Control", "public, max-age=86400");
      const res = new Response(r.body, { status: 200, headers: h });
      await cache.put(key, res.clone());
      return res;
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
