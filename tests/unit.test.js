const assert = require("assert");
const Deal = require("../www/js/deal.js");
const Sites = require("../www/js/sites.js");
const Data = require("../www/js/data.js");
const Scan = require("../www/js/scan.js");
const SHIPPED = JSON.parse(JSON.stringify(Data.config));
// Discogs-only tests run without the listings server; MusicBrainz spacing off except in the throttle test.
Data.config.proxyBase = ""; Data.config.discogsViaProxy = false; Data.config.mbGapMs = 0;
// 0.6.1 ships priceMode "compare" with Discogs off. Most tests below cover the old paths kept behind those switches,
// so they run with Discogs on and the "usual" mode; the 0.6.1 section at the end runs the shipped defaults.
Data.config.discogsCatalogue = true; Data.config.priceMode = "usual";
let pass = 0, fail = 0; const out = [];
function t(name, fn) { try { fn(); pass++; out.push("PASS " + name); } catch (e) { fail++; out.push("FAIL " + name + " :: " + e.message); } }

// deal maths
t("score at reference = 50", () => assert.strictEqual(Deal.score(20, 20), 50));
t("score 40% under = 100", () => assert.strictEqual(Deal.score(12, 20), 100));
t("score 40% over = 0", () => assert.strictEqual(Deal.score(28, 20), 0));
t("score clamps", () => { assert.strictEqual(Deal.score(1, 20), 100); assert.strictEqual(Deal.score(100, 20), 0); });
t("no reference -> null score", () => assert.strictEqual(Deal.evaluate({ price: 10, postage: 3 }).score, null));
t("total = price + postage", () => assert.strictEqual(Deal.evaluate({ price: "12.50", postage: "3.49", reference: 20 }).total, 15.99));
t("£ and commas parsed", () => assert.strictEqual(Deal.evaluate({ price: "£1,012.00", postage: "", reference: 900 }).total, 1012));
t("negative postage treated as 0", () => assert.strictEqual(Deal.evaluate({ price: 10, postage: -5, reference: 20 }).total, 10));
t("grade adjusts reference (VG = 0.65x)", () => assert.strictEqual(Deal.evaluate({ price: 10, reference: 20, grade: "VG" }).adjustedReference, 13));
t("verdict: three levels, plain labels", () => { assert.deepStrictEqual([95, 62, 50, 38, 10].map(x => Deal.verdict(x).label), ["Good deal", "Good deal", "Fair price", "Fair price", "Overpriced"]); assert.deepStrictEqual([100, 0].map(x => Deal.verdict(x).key), ["good", "over"]); });
t("verdict cut-offs: 62 good / 61 fair / 38 fair / 37 overpriced", () => { assert.strictEqual(Deal.verdict(62).key, "good"); assert.strictEqual(Deal.verdict(61).key, "fair"); assert.strictEqual(Deal.verdict(38).key, "fair"); assert.strictEqual(Deal.verdict(37).key, "over"); assert.strictEqual(Deal.GOOD_AT, 62); assert.strictEqual(Deal.OVER_BELOW, 38); });
t("verdict in price terms: ~10% under = good, at usual = fair, ~10% over = overpriced", () => { assert.strictEqual(Deal.evaluate({ price: 18, reference: 20 }).verdict.key, "good"); assert.strictEqual(Deal.evaluate({ price: 20, reference: 20 }).verdict.key, "fair"); assert.strictEqual(Deal.evaluate({ price: 21.5, reference: 20 }).verdict.key, "fair"); assert.strictEqual(Deal.evaluate({ price: 22.5, reference: 20 }).verdict.key, "over"); });
t("no reference -> 'Not enough sales to judge'", () => { assert.strictEqual(Deal.verdict(null).key, "none"); assert.strictEqual(Deal.verdict(null).label, "Not enough sales to judge"); });
t("condition labels: plain words first, grade second", () => { assert.strictEqual(Deal.GRADES.find(g => g.id === "VG+").label, "Very good (VG+)"); Deal.GRADES.forEach(g => assert.ok(/^[A-Z][a-z].*\(.+\)$/.test(g.label), g.label)); });
t("good-deal-below price scores 62", () => { const r = Deal.evaluate({ price: 1, reference: 20 }); assert.strictEqual(Deal.score(r.goodDealBelow, 20) >= 62, true); });
t("empty price -> error", () => assert.strictEqual(Deal.evaluate({ price: "", reference: 20 }).ok, false));
t("gbp formatting", () => { assert.strictEqual(Deal.gbp(3.5), "£3.50"); assert.strictEqual(Deal.gbp(null), "–"); });

// links
const L = Sites.links({ q: "Portishead Dummy", uk: true, max: 30, cond: "used", bin: true, addVinyl: true });
const get = k => L.find(l => l.key === k).url;
t("18 links generated", () => assert.strictEqual(L.length, 18));
t("every link https and on its declared host", () => L.forEach(l => { const u = new URL(l.url); assert.strictEqual(u.protocol, "https:"); assert.strictEqual(u.hostname, l.host, l.key); }));
t("every link carries the query", () => L.forEach(l => assert.ok(decodeURIComponent(l.url).replace(/\+/g, " ").includes("Portishead Dummy"), l.key)));
t("eBay: records category, cheapest+postage, UK, BIN, used, max", () => { const u = new URL(get("ebay")); const p = u.searchParams; assert.strictEqual(p.get("_sacat"), "176985"); assert.strictEqual(p.get("_sop"), "15"); assert.strictEqual(p.get("LH_PrefLoc"), "1"); assert.strictEqual(p.get("LH_BIN"), "1"); assert.strictEqual(p.get("LH_ItemCondition"), "3000"); assert.strictEqual(p.get("_udhi"), "30"); });
t("eBay auctions: auction filter, no BIN", () => { const p = new URL(get("ebayEnd")).searchParams; assert.strictEqual(p.get("LH_Auction"), "1"); assert.strictEqual(p.get("LH_BIN"), null); assert.strictEqual(p.get("_sop"), "1"); });
t("eBay sold: sold+completed", () => { const p = new URL(get("ebaySold")).searchParams; assert.strictEqual(p.get("LH_Sold"), "1"); assert.strictEqual(p.get("LH_Complete"), "1"); });
t("Vinted: adds vinyl, max price", () => { const p = new URL(get("vinted")).searchParams; assert.strictEqual(p.get("search_text"), "Portishead Dummy vinyl"); assert.strictEqual(p.get("price_to"), "30"); });
t("Discogs: vinyl, price asc, ships from UK", () => { const p = new URL(get("discogs")).searchParams; assert.strictEqual(p.get("format"), "Vinyl"); assert.strictEqual(p.get("sort"), "price,asc"); assert.strictEqual(p.get("ships_from"), "United Kingdom"); });
t("special chars encoded (AC/DC & 'Back in Black')", () => { const x = Sites.links({ q: "AC/DC & 'Back in Black' #1" }); x.forEach(l => { const u = new URL(l.url); assert.ok(!u.hash, l.key + " has a stray #"); }); assert.strictEqual(new URL(x.find(l => l.key === "ebay").url).searchParams.get("_nkw"), "AC/DC & 'Back in Black' #1"); });
t("no filters -> no filter params", () => { const p = new URL(Sites.links({ q: "x" }).find(l => l.key === "ebay").url).searchParams; ["LH_PrefLoc", "LH_BIN", "_udhi", "LH_ItemCondition"].forEach(k => assert.strictEqual(p.get(k), null)); });
t("affiliate: eBay EPN params only when id set", () => { const a = Sites.links({ q: "x" }, { epnCampaign: "5338123456" }); const p = new URL(a.find(l => l.key === "ebay").url).searchParams; assert.strictEqual(p.get("campid"), "5338123456"); assert.strictEqual(p.get("mkrid"), "710-53481-19255-0"); assert.strictEqual(new URL(a.find(l => l.key === "vinted").url).searchParams.get("campid"), null); });
t("affiliate: Amazon tag", () => { const a = Sites.links({ q: "x" }, { amazonTag: "binraider-21" }); assert.strictEqual(new URL(a.find(l => l.key === "amazon").url).searchParams.get("tag"), "binraider-21"); });
t("affiliate blank leaves links unchanged", () => assert.deepStrictEqual(Sites.links({ q: "x" }, {}).map(l => l.url), Sites.links({ q: "x" }).map(l => l.url)));

// data layer: Discogs fetch mocked with real captured fixtures (tests/fixtures)
const fs = require("fs"), path = require("path");
const FIX = n => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", n), "utf8"));
let calls = [], mode = "ok";
function res(status, body, headers) { return { ok: status < 400, status, headers: { get: k => (headers || {})[k.toLowerCase()] || null }, json: async () => body }; }
global.fetch = async (url, opts) => {
  calls.push({ url, headers: (opts && opts.headers) || {} });
  if (mode === "offline-net") throw new TypeError("Failed to fetch");
  const u = new URL(url);
  if (u.pathname === "/database/search") {
    if (mode === "429") return res(429, { message: "slow down" }, { "retry-after": "17" });
    if (mode === "500") return res(500, {});
    if (mode === "401") return res(401, {});
    return res(200, /zzqq/.test(u.searchParams.get("q")) ? FIX("search-empty.json") : FIX("search-portishead.json"));
  }
  // Discogs marketplace endpoints would answer with prices; 0.6 must never ask (Discogs API terms: Restricted Data).
  const m = u.pathname.match(/^\/marketplace\/stats\/(\d+)$/);
  if (m) { const f = path.join(__dirname, "fixtures", "stats-" + m[1] + ".json"); return res(200, fs.existsSync(f) ? FIX("stats-" + m[1] + ".json") : { num_for_sale: 0, lowest_price: null }); }
  if (u.pathname.startsWith("/marketplace/price_suggestions/")) return res(200, FIX("price-suggestions-sample.json"));
  if (u.hostname === "musicbrainz.org") {
    if (mode === "mb503") return res(503, { error: "busy" });
    const q = u.searchParams.get("query") || "";
    if (u.pathname === "/ws/2/release-group") return res(200, /rumours/.test(q) ? FIX("mb-rg-rumours.json") : { "release-groups": [] });
    if (/042282852212/.test(q)) return res(200, FIX("mb-barcode-042282852212.json"));
    if (/075992731324/.test(q)) return res(200, FIX("mb-barcode-075992731324.json"));
    if (/K 56344/.test(q)) return res(200, FIX("mb-catno-K56344.json"));
    return res(200, { releases: [], count: 0 });
  }
  return res(404, {});
};
const fresh = () => { Data.clearCache(); Data._resetLimiter(); calls = []; mode = "ok"; };

(async () => {
  async function at(name, fn) { try { await fn(); pass++; out.push("PASS " + name); } catch (e) { fail++; out.push("FAIL " + name + " :: " + e.message); } }

  fresh();
  const r = await Data.search("Portishead Dummy", {});
  const marketCalls = () => calls.filter(c => /\/marketplace\//.test(c.url));
  await at("search: 1 Discogs catalogue call + 1 MusicBrainz call, no Discogs marketplace calls", () => { assert.strictEqual(calls.filter(c => c.url.includes("api.discogs.com")).length, 1); assert.strictEqual(calls.filter(c => c.url.includes("musicbrainz.org")).length, 1); assert.strictEqual(marketCalls().length, 0); });
  await at("search asks Discogs for vinyl releases", () => { const u = new URL(calls.find(c => c.url.includes("discogs")).url); assert.strictEqual(u.searchParams.get("type"), "release"); assert.strictEqual(u.searchParams.get("format"), "Vinyl"); assert.strictEqual(u.searchParams.get("q"), "Portishead Dummy"); });
  await at("no auth header without token", () => calls.forEach(c => assert.ok(!c.headers.Authorization)));
  await at("Discogs versions: catalogue fields only (year, country, label, cat no., format)", () => { const p = r.pressings.find(x => x.id === 10147986); assert.strictEqual(p.year, "2017"); assert.strictEqual(p.country, "Europe"); assert.strictEqual(p.label, "Go! Beat"); assert.strictEqual(p.album, "Dummy"); assert.strictEqual(p.artist, "Portishead"); assert.ok(p.format.includes("180 Gram, Pallas Pressing")); assert.strictEqual(p.url, "https://www.discogs.com/release/10147986"); assert.strictEqual(p.src, "discogs"); });
  await at("NO DISCOGS PRICE: versions carry no price, count, suggestion, score or verdict", () => r.pressings.forEach(p => ["lowest", "total", "forSale", "suggestedVgPlus", "reference", "score", "verdict", "marketUrl", "have", "want"].forEach(k => assert.ok(!(k in p), k))));
  await at("NO DISCOGS PRICE: a Discogs answer carrying price fields still gives none", () => { const p = Data.parseRelease({ id: 1, title: "A - B", year: 1990, lowest_price: 9.99, price: "£5", community: { have: 3, want: 9 }, num_for_sale: 4, format: ["Vinyl", "LP"] }); assert.deepStrictEqual(Object.keys(p).filter(k => /price|lowest|sale|suggest|have|want|community/i.test(k)), []); });
  await at("NO DISCOGS PRICE: no 'best', 'usual' or 'cheapest' from Discogs (eBay off -> nothing to judge)", () => { assert.strictEqual(r.best, null); assert.strictEqual(r.market, null); assert.ok(!("cheapest" in r)); assert.ok(!/lowest|suggestedVg|forSale|price_sugg/.test(JSON.stringify(r))); });
  await at("NO DISCOGS PRICE: no marketplace endpoint anywhere in the app or Worker code", () => { ["../www/js/data.js", "../www/js/app.js", "../www/js/scan.js", "../worker/worker.js"].forEach(f => { const code = fs.readFileSync(path.join(__dirname, f), "utf8").split("\n").filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n"); assert.ok(!/marketplace\/stats|price_suggestions|curr_abbr/.test(code), f); }); });
  await at("total pressings from pagination", () => assert.strictEqual(r.totalPressings, 30));
  await at("eBay: coming soon when no listings server", () => { assert.strictEqual(r.ebay, null); assert.strictEqual(r.ebayStatus, "soon"); });
  calls = []; await Data.search("Portishead Dummy", {});
  await at("repeat search is served from cache (0 calls)", () => assert.strictEqual(calls.length, 0));

  fresh();
  const t = await Data.search("Portishead Dummy", { keys: { discogsToken: "TKN" } });
  await at("token: Authorization: Discogs token=… on Discogs calls, still no marketplace calls", () => { const dc = calls.filter(c => c.url.includes("discogs")); assert.ok(dc.length >= 1); dc.forEach(c => assert.strictEqual(c.headers.Authorization, "Discogs token=TKN")); assert.strictEqual(marketCalls().length, 0); assert.ok(t.pressings.every(p => !("suggestedVgPlus" in p))); });
  await at("eBay token in Node/web without proxy -> needs-app note, no eBay call", async () => { fresh(); const e = await Data.search("x y", { keys: { ebayToken: "E" } }); assert.strictEqual(e.ebayStatus, "needs-app"); assert.ok(!calls.some(c => c.url.includes("ebay"))); });

  fresh(); mode = "429";
  await at("429 -> rate error with retry-after", async () => { try { await Data.search("a b", {}); assert.fail("no throw"); } catch (e) { assert.strictEqual(e.kind, "rate"); assert.strictEqual(e.retryAfter, 17); assert.ok(/slow down/i.test(Data.friendly(e))); } });
  fresh(); mode = "401";
  await at("401 -> auth error message", async () => { try { await Data.search("a b", { keys: { discogsToken: "bad" } }); assert.fail("no throw"); } catch (e) { assert.strictEqual(e.kind, "auth"); assert.ok(/token/.test(Data.friendly(e))); } });
  fresh(); mode = "offline-net";
  await at("network failure while online -> network error", async () => { try { await Data.search("c d", {}); assert.fail("no throw"); } catch (e) { assert.strictEqual(e.kind, "network"); } });
  fresh(); const navDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator"); Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true, writable: true });
  await at("offline -> offline error, no request made", async () => { try { await Data.search("c d", {}); assert.fail("no throw"); } catch (e) { assert.strictEqual(e.kind, "offline"); assert.strictEqual(calls.length, 0); assert.ok(/offline/i.test(Data.friendly(e))); } });
  if (navDesc) Object.defineProperty(globalThis, "navigator", navDesc); else delete globalThis.navigator;
  fresh();
  await at("no results -> empty pressings", async () => { const e = await Data.search("zzqq nothing", {}); assert.strictEqual(e.pressings.length, 0); assert.strictEqual(calls.filter(c => c.url.includes("discogs")).length, 1); });
  fresh(); mode = "429";
  await at("errors are not cached", async () => { try { await Data.search("e f", {}); } catch (e) {} mode = "ok"; const x = await Data.search("e f", {}); assert.strictEqual(x.pressings.length, 5); });

  await at("limiter waits instead of exceeding 22 Discogs calls/min without a token", async () => {
    fresh(); let now = 1e9; Data._resetLimiter(() => now);
    let done = 0; const qs = []; for (let i = 0; i < 24; i++) qs.push("lim" + i + " a");
    qs.forEach(q => Data.search(q, {}).then(() => done++));
    await new Promise(r => setTimeout(r, 50));
    assert.strictEqual(calls.filter(c => c.url.includes("discogs")).length, 22); assert.ok(done < 24);
    Data._resetLimiter();
  });

  // ---- 0.6: MusicBrainz, scan lookups, cache rules ----
  await at("MusicBrainz User-Agent is 'BinRaider/0.6.1 ( mworth1988@gmail.com )'", () => assert.strictEqual(SHIPPED.userAgent, "BinRaider/0.6.1 ( mworth1988@gmail.com )"));
  await at("cache never keeps data longer than 6 hours (Discogs + eBay terms)", () => { assert.ok(SHIPPED.cacheTtlMs <= 6 * 3600000); assert.strictEqual(SHIPPED.cacheTtlMs, 3600000); });
  await at("MusicBrainz: one call a second from a device (spacing >= 1 s)", async () => {
    fresh(); Data.config.mbGapMs = 1000; const ts = []; const saved = global.fetch;
    const tsOwn = []; global.fetch = async (url, o) => { if (url.includes("musicbrainz")) { ts.push(Date.now()); if (/catno%3A%22(ONE|TWO|THREE)1/.test(url)) tsOwn.push(Date.now()); } return saved(url, o); };
    try { await Promise.all(["mbt one", "mbt two", "mbt three"].map(q => Data.lookupCode(Scan.parseCode(q.replace("mbt ", "CAT") + "1"), {}).catch(() => {}))); } finally { global.fetch = saved; Data.config.mbGapMs = 0; }
    // count this test's own lookups only (searches from earlier tests can still be in the queue)
    ts.length = 0; ts.push(...tsOwn);
    assert.strictEqual(ts.length, 3); for (let i = 1; i < ts.length; i++) assert.ok(ts[i] - ts[i - 1] >= 990, "gap " + (ts[i] - ts[i - 1]));
    assert.strictEqual(SHIPPED.mbGapMs >= 1000, true);
  });
  await at("MusicBrainz native calls send the app User-Agent (CapacitorHttp)", async () => {
    fresh(); let seen = null; globalThis.Capacitor = { isNativePlatform: () => true, Plugins: { CapacitorHttp: { get: async ({ url, headers }) => { seen = { url, headers }; return { status: 200, headers: {}, data: FIX("mb-barcode-042282852212.json") }; } } } };
    try { await Data.lookupCode(Scan.parseCode("042282852212"), {}); } finally { delete globalThis.Capacitor; }
    assert.ok(seen.url.startsWith("https://musicbrainz.org/ws/2/release?")); assert.strictEqual(seen.headers["User-Agent"], "BinRaider/0.6.1 ( mworth1988@gmail.com )");
  });
  fresh();
  const dummy = await Data.lookupCode(Scan.parseCode("042282852212"), {});
  await at("barcode lookup (Portishead Dummy, real MB answer): 3 vinyl pressings from MusicBrainz, both code forms asked", () => {
    const u = new URL(calls.find(c => c.url.includes("musicbrainz")).url); assert.strictEqual(u.searchParams.get("query"), "barcode:042282852212 OR barcode:0042282852212"); assert.strictEqual(u.searchParams.get("fmt"), "json");
    assert.strictEqual(dummy.source, "musicbrainz"); assert.strictEqual(dummy.releases.length, 3); assert.ok(dummy.releases.every(r => r.isVinyl));
    assert.deepStrictEqual(dummy.releases.map(r => r.year), ["1994", "2008", "2017"]);
    const a = dummy.releases[0]; assert.strictEqual(a.album, "Dummy"); assert.strictEqual(a.artist, "Portishead"); assert.strictEqual(a.label, "Go! Beat"); assert.strictEqual(a.catno, "828 522-1"); assert.strictEqual(a.country, "GB"); assert.ok(a.url.startsWith("https://musicbrainz.org/release/")); assert.ok(a.art.startsWith("https://coverartarchive.org/release/"));
    assert.strictEqual(calls.filter(c => c.url.includes("discogs")).length, 0, "Discogs not asked when MusicBrainz knows it");
  });
  fresh();
  const rum = await Data.lookupCode(Scan.parseCode("075992731324"), {});
  await at("barcode lookup (Rumours 075992731324, real MB answer): it's a CD, so no vinyl pressings", () => { assert.ok(rum.releases.length >= 5); assert.strictEqual(rum.releases.filter(r => r.isVinyl).length, 0); assert.ok(rum.releases.every(r => r.formats.indexOf("CD") >= 0)); assert.strictEqual(rum.releases[0].album, "Rumours"); });
  fresh();
  const k = await Data.lookupCode(Scan.parseCode("k 56344"), {});
  await at("catalogue number lookup (K 56344): Rumours 1977 UK vinyl", () => { const u = new URL(calls.find(c => c.url.includes("musicbrainz")).url); assert.strictEqual(u.searchParams.get("query"), 'catno:"K 56344" OR catno:"K56344"'); assert.ok(k.releases.length >= 2); assert.strictEqual(k.releases[0].year, "1977"); assert.strictEqual(k.releases[0].album, "Rumours"); assert.ok(k.releases.every(r => r.isVinyl)); });
  await at("MusicBrainz has nothing -> Discogs catalogue search through the server (barcode=), CC0 fields only", async () => {
    fresh(); Data.config.proxyBase = "https://proxy.test"; Data.config.discogsViaProxy = true; Data.config.mbViaProxy = false; const saved = global.fetch; const dg = [];
    global.fetch = async (url, o) => { if (url.startsWith("https://proxy.test/discogs/")) { dg.push(url); return res(200, { results: [{ id: 99, type: "release", title: "Some Band - Some LP", year: "1983", country: "UK", label: ["Rough Trade"], catno: "ROUGH 61", format: ["Vinyl", "LP", "Album"], barcode: ["5 012345 678900"], lowest_price: 12.5, community: { have: 1, want: 2 } }] }); } return saved(url, o); };
    let x; try { x = await Data.lookupCode(Scan.parseCode("5012345678900"), {}); } finally { global.fetch = saved; Data.config.proxyBase = ""; Data.config.discogsViaProxy = false; Data.config.mbViaProxy = true; }
    assert.strictEqual(dg.length, 1); assert.ok(/\/discogs\/database\/search\?type=release&per_page=25&barcode=5012345678900$/.test(dg[0]), dg[0]);
    assert.strictEqual(x.source, "discogs"); assert.strictEqual(x.releases[0].catno, "ROUGH 61"); assert.strictEqual(x.releases[0].isVinyl, true); assert.ok(!("lowest" in x.releases[0]));
  });
  await at("Discogs switch off: no Discogs call at all", async () => { fresh(); Data.config.discogsCatalogue = false; let x; try { x = await Data.lookupCode(Scan.parseCode("5012345678900"), {}); await Data.search("Portishead Dummy", {}); } finally { Data.config.discogsCatalogue = true; } assert.strictEqual(x.releases.length, 0); assert.ok(!calls.some(c => c.url.includes("discogs"))); });
  await at("MusicBrainz 503 (busy): one retry after a pause, then a friendly error", async () => {
    fresh(); mode = "mb503"; Data.config.discogsCatalogue = false; let err = null; const t0 = Date.now();
    try { await Data.lookupCode(Scan.parseCode("042282852212"), {}); } catch (e) { err = e; } finally { mode = "ok"; Data.config.discogsCatalogue = true; }
    assert.strictEqual(calls.filter(c => c.url.includes("musicbrainz") && c.url.includes("042282852212")).length, 2); assert.ok(Date.now() - t0 >= 1900);
    assert.ok(err && err.kind === "busy"); assert.ok(/MusicBrainz is busy/.test(Data.friendly(err)), Data.friendly(err));
  });
  await at("web: MusicBrainz through the listings server when it has the route, straight to musicbrainz.org when it doesn't", async () => {
    fresh(); Data.config.proxyBase = "https://proxy.test"; const saved = global.fetch; const seen = [];
    global.fetch = async (url, o) => { seen.push(url); if (url.startsWith("https://proxy.test/mb/")) return res(404, {}); return saved(url, o); };
    let x; try { x = await Data.lookupCode(Scan.parseCode("042282852212"), {}); } finally { global.fetch = saved; Data.config.proxyBase = ""; }
    assert.ok(seen[0].startsWith("https://proxy.test/mb/release?"), seen[0]); assert.ok(seen[1].startsWith("https://musicbrainz.org/ws/2/release?")); assert.strictEqual(x.releases.length, 3);
  });
  await at("album header from MusicBrainz + Cover Art Archive (no Apple artwork)", async () => {
    fresh(); const a = await Data.albumArt("Fleetwood Mac Rumours");
    assert.strictEqual(a.album, "Rumours"); assert.strictEqual(a.artist, "Fleetwood Mac"); assert.strictEqual(a.year, "1977"); assert.ok(a.art.startsWith("https://coverartarchive.org/release-group/")); assert.ok(a.mbUrl.startsWith("https://musicbrainz.org/release-group/"));
    assert.strictEqual(Data.mbGroupQuery("The Beatles Abbey Road"), "(artist:beatles OR releasegroup:beatles) AND (artist:abbey OR releasegroup:abbey) AND (artist:road OR releasegroup:road) AND primarytype:album");
    assert.ok(!fs.readFileSync(path.join(__dirname, "../www/js/data.js"), "utf8").includes("itunes.apple.com"));
  });
  await at("album header: tributes and box sets lose to the exact artist + title", () => {
    const g = (title, artist) => ({ id: title, title, "artist-credit": [{ name: artist }] });
    const p = Data.pickGroup([g("Fleetwood Mac / Rumours", "Fleetwood Mac"), g("Plays Fleetwood Mac’s Rumours", "Royal Philharmonic Orchestra"), g("Rumours", "Fleetwood Mac")], "Fleetwood Mac Rumours");
    assert.strictEqual(p.g.title, "Rumours");
    assert.strictEqual(Data.pickGroup([g("Enjoy The Beatles!", "Abbey Road"), g("Abbey Road", "The Beatles")], "The Beatles Abbey Road").g.title, "Abbey Road");
    assert.strictEqual(Data.pickGroup([g("Oasis", "Oasis")], "Oasis").albumOk, false);
  });
  await at("checkRelease: GTIN search + keyword search, merged; same-pressing flags; CDs and 7\"s dropped", async () => {
    fresh(); Data.config.proxyBase = "https://proxy.test"; const saved = global.fetch; const eb = [];
    const it = (id, t, p, s) => ({ itemId: id, title: t, price: { value: String(p) }, buyingOptions: ["FIXED_PRICE"], itemLocation: { country: "GB" }, shippingOptions: [{ shippingCostType: "FIXED", shippingCost: { value: String(s) } }], itemWebUrl: "https://www.ebay.co.uk/itm/" + id });
    global.fetch = async (url, o) => { if (url.startsWith("https://proxy.test/buy/")) { eb.push(url); const u = new URL(url); if (u.searchParams.get("gtin")) return res(200, { itemSummaries: [it("g1", "Dummy LP vinyl Go! Beat 828 522-1", 20, 3)] }); return res(200, { itemSummaries: [it("g1", "Dummy LP vinyl Go! Beat 828 522-1", 20, 3), it("k1", "Portishead Dummy LP 1994", 25, 4), it("k2", "Portishead Dummy CD", 3, 1), it("k3", "Portishead Sour Times 7\" single", 5, 2), it("k4", "Portishead Dummy vinyl reissue", 22, 3), it("k5", "Massive Attack Blue Lines LP", 15, 3)] }); } return saved(url, o); };
    let x; try { x = await Data.checkRelease(dummy.releases[0], { uk: true }); } finally { global.fetch = saved; Data.config.proxyBase = ""; }
    assert.strictEqual(eb.length, 2); const gu = new URL(eb.find(u => u.includes("gtin="))); assert.strictEqual(gu.searchParams.get("gtin"), "0042282852212"); assert.strictEqual(gu.searchParams.get("category_ids"), "176985"); assert.ok(gu.searchParams.get("filter").includes("deliveryCountry:GB"));
    const ku = new URL(eb.find(u => u.includes("q="))); assert.strictEqual(ku.searchParams.get("q"), "Portishead Dummy");
    assert.deepStrictEqual(x.ebay.map(l => l.id), ["g1", "k4", "k1"]); assert.strictEqual(x.ebay[0].gtinMatch, true); assert.strictEqual(x.ebay[0].catnoMatch, true); assert.strictEqual(x.exact, 1);
    assert.strictEqual(x.market.value, 25); assert.deepStrictEqual(x.asks, { count: 3, low: 20, high: 25 });
  });
  await at("checkRelease without the listings server: no eBay call, status says so", async () => { fresh(); const x = await Data.checkRelease(dummy.releases[0], {}); assert.strictEqual(x.ebayStatus, "soon"); assert.strictEqual(x.ebay, null); });

  // ---- 0.6: barcode / catalogue-number parsing ----
  await at("barcode: UPC-A with a good check digit (Rumours CD 075992731324)", () => { const c = Scan.parseCode("075992731324"); assert.strictEqual(c.kind, "barcode"); assert.strictEqual(c.upc, "075992731324"); assert.strictEqual(c.gtin13, "0075992731324"); assert.deepStrictEqual(c.searchCodes, ["075992731324", "0075992731324"]); });
  await at("barcode: EAN-13, spaces and dashes as printed", () => { assert.strictEqual(Scan.parseCode("0 75992 73132 4").display, "075992731324"); assert.strictEqual(Scan.parseCode("0075992731324").display, "075992731324"); const e = Scan.parseCode("5099969944512"); assert.strictEqual(Scan.checkDigitOk("5099969944512"), e.kind === "barcode"); const b = Scan.parseCode("5 012345 678900"); assert.strictEqual(b.kind, "barcode"); assert.strictEqual(b.display, "5012345678900"); assert.strictEqual(b.upc, null); });
  await at("barcode: 14-digit GTIN with leading 0 reads as EAN-13", () => assert.strictEqual(Scan.parseCode("00075992731324").display, "075992731324"));
  await at("barcode: wrong check digit is refused, never looked up", () => { assert.strictEqual(Scan.parseCode("075992731325").kind, "invalid"); assert.strictEqual(Scan.parseCode("075992731325").reason, "checksum"); assert.strictEqual(Scan.parseCode("5012345678901").reason, "checksum"); });
  await at("barcode: EAN-8 and UPC-E", () => { assert.strictEqual(Scan.parseCode("96385074").kind, "barcode"); assert.strictEqual(Scan.upceToUpca("04252614"), "042100005264"); assert.strictEqual(Scan.parseCode("04252614").display, "042100005264"); });
  await at("catalogue numbers: normalised for lookup, compared on letters and digits", () => { assert.deepStrictEqual(Scan.parseCode("k 56344"), { kind: "catno", catno: "K 56344", key: "K56344" }); assert.strictEqual(Scan.parseCode("Cat. No.: shvl  804").catno, "SHVL 804"); assert.strictEqual(Scan.parseCode("7599-27313-1").kind, "catno"); assert.strictEqual(Scan.catKey("K-56 344"), "K56344"); assert.strictEqual(Scan.parseCode("WBRLP 1").key, "WBRLP1"); assert.strictEqual(Scan.parseCode("828 522-1").kind, "catno"); });
  await at("not a code: empty, words only, odd characters", () => { assert.strictEqual(Scan.parseCode("").reason, "empty"); assert.strictEqual(Scan.parseCode("rumours").kind, "invalid"); assert.strictEqual(Scan.parseCode("K 56344 <script>").kind, "invalid"); });
  await at("camera reads: two matching reads with a valid check digit before we accept", () => { let c = Scan.confirmRead(null, "075992731324"); assert.strictEqual(c.ok, false); c = Scan.confirmRead(c.last, "075992731324"); assert.strictEqual(c.ok, true); assert.strictEqual(c.code.display, "075992731324"); assert.strictEqual(Scan.confirmRead("075992731324", "0075992731324").ok, true); assert.strictEqual(Scan.confirmRead("075992731325", "075992731325").ok, false); assert.strictEqual(Scan.confirmRead("075992731324", "042282852212").ok, false); });
  await at("listing title carries the catalogue number (4+ characters only)", () => { assert.strictEqual(Scan.titleHasCatno("FLEETWOOD MAC RUMOURS LP K56344 1977", "K 56344"), true); assert.strictEqual(Scan.titleHasCatno("Rumours LP", "K 56344"), false); assert.strictEqual(Scan.titleHasCatno("anything 1", "1"), false); });
  // ---- 0.6: in-shop verdict ----
  await at("shop verdict: Steal / Fair / Pass against the eBay usual price (no postage on a shop price)", () => { assert.strictEqual(Scan.shopVerdict(10, 20).verdict.label, "Steal"); assert.strictEqual(Scan.shopVerdict(18, 20).verdict.label, "Steal"); assert.strictEqual(Scan.shopVerdict(20, 20).verdict.label, "Fair"); assert.strictEqual(Scan.shopVerdict(21.9, 20).verdict.label, "Fair"); assert.strictEqual(Scan.shopVerdict(22.5, 20).verdict.label, "Pass"); assert.strictEqual(Scan.shopVerdict(10, 20).total, 10); });
  await at("shop verdict: Steal-at and Pass-above prices match the bands", () => { const r = Scan.shopVerdict(15, 20); assert.strictEqual(r.stealBelow, 18.16); assert.strictEqual(r.passAbove, 21.99); assert.strictEqual(Scan.shopVerdict(18.17, 20).verdict.key, "fair"); assert.strictEqual(Scan.shopVerdict(r.stealBelow, 20).verdict.key, "steal"); assert.strictEqual(Scan.shopVerdict(r.passAbove, 20).verdict.key, "fair"); assert.strictEqual(Scan.shopVerdict(r.passAbove + 0.01, 20).verdict.key, "pass"); });
  await at("shop verdict: condition adjusts the usual price; no usual price -> no verdict; bad price -> error", () => { assert.strictEqual(Scan.shopVerdict(10, 20, "VG").usual, 13); assert.strictEqual(Scan.shopVerdict(12, 20, "VG").verdict.key, "fair"); assert.strictEqual(Scan.shopVerdict(10, null).verdict.key, "none"); assert.strictEqual(Scan.shopVerdict("", 20).ok, false); assert.strictEqual(Scan.shopVerdict("£8.50", 20).total, 8.5); });
  await at("asking-price range: UK all-in copies only, needs 3, before postage", () => { const L = (p, a) => ({ price: p, postage: 3, allIn: a }); assert.deepStrictEqual(Scan.askRange([L(12, true), L(30, true), L(18, true), L(2, false)]), { count: 3, low: 12, high: 30 }); assert.strictEqual(Scan.askRange([L(12, true), L(1, false)]), null); });
  // ---- 0.6: Scanned history ----
  await at("history: newest first, same record replaces, kept to 30", () => { let h = []; for (let i = 0; i < 35; i++) h = Scan.addScan(h, { code: "c" + i, id: "r" + i, src: "musicbrainz" }, 1e12 + i); assert.strictEqual(h.length, 30); assert.strictEqual(h[0].code, "c34"); h = Scan.addScan(h, { code: "c30", id: "r30", src: "musicbrainz", shopPrice: 5 }, 1e12 + 99); assert.strictEqual(h.length, 30); assert.strictEqual(h[0].shopPrice, 5); assert.strictEqual(h.filter(x => x.code === "c30").length, 1); });
  await at("history after 6 hours: prices and Discogs details gone; the code, your price and MusicBrainz details stay", () => {
    const t0 = 1e12, later = t0 + 6 * 3600000 + 1;
    const h = Scan.pruneScans([{ t: t0, code: "5012345678900", kind: "barcode", src: "discogs", id: 99, title: "Some LP", artist: "Some Band", catno: "ROUGH 61", usual: 20, verdict: "Steal", shopPrice: 8 }, { t: t0, code: "042282852212", kind: "barcode", src: "musicbrainz", id: "x", title: "Dummy", artist: "Portishead", year: "1994", usual: 25, verdict: "Fair", shopPrice: 24 }, { t: later - 1000, code: "fresh", src: "discogs", title: "Keep for now", usual: 10 }], later);
    assert.deepStrictEqual(h[0], { t: t0, code: "5012345678900", kind: "barcode", shopPrice: 8, stale: true });
    assert.strictEqual(h[1].title, "Dummy"); assert.strictEqual(h[1].usual, undefined); assert.strictEqual(h[1].verdict, undefined); assert.strictEqual(h[1].shopPrice, 24);
    assert.strictEqual(h[2].title, "Keep for now"); assert.strictEqual(h[2].usual, 10);
  });

  await at("eBay Browse parser (doc-shaped sample)", () => {
    const e = Data.parseEbay({ itemSummaries: [{ itemId: "v1|1|0", title: "Portishead Dummy LP", price: { value: "18.99", currency: "GBP" }, shippingOptions: [{ shippingCostType: "FIXED", shippingCost: { value: "3.20", currency: "GBP" } }], condition: "Used", itemWebUrl: "https://www.ebay.co.uk/itm/1", itemLocation: { country: "GB" } }, { itemId: "v1|2|0", title: "no ship", price: { value: "9.00" }, itemWebUrl: "https://www.ebay.co.uk/itm/2" }] }, { epnCampaign: "123" });
    assert.strictEqual(e.length, 2); assert.strictEqual(e[0].price, 18.99); assert.strictEqual(e[0].postage, 3.2); assert.strictEqual(e[1].postageKnown, false); assert.ok(e[0].url.includes("campid=123"));
  });
  await at("market value: median LP total, skips singles/CDs", () => {
    const L = (t, p, s) => ({ title: t, price: p, postage: s });
    const m = Data.marketValue([L("Rumours LP", 10, 3), L("Rumours 7\" single", 2, 1), L("Rumours vinyl", 20, 4), L("Rumours CD", 3, 1), L("Rumours 12\" LP", 15, 3)]);
    assert.strictEqual(m.value, 18); assert.strictEqual(m.count, 3);
    assert.strictEqual(Data.marketValue([L("a LP", 1, 1)]), null);
  });
  await at("config: proxyBase points at the listings server, MusicBrainz via the server on the web, Discogs catalogue OFF, priceMode compare", () => { assert.strictEqual(SHIPPED.proxyBase, "https://bin-raider-listings.pennyfar.workers.dev"); assert.strictEqual(SHIPPED.mbViaProxy, true); assert.strictEqual(SHIPPED.discogsCatalogue, false); assert.strictEqual(SHIPPED.priceMode, "compare"); assert.strictEqual(SHIPPED.mbBase, "https://musicbrainz.org/ws/2"); });
  await at("best delivered is eBay all-in only", () => { assert.strictEqual(Data.bestDelivered({ total: 19.5, url: "E", allIn: true }).source, "eBay UK"); assert.strictEqual(Data.bestDelivered({ total: 9, url: "E", allIn: false }), null); assert.strictEqual(Data.bestDelivered(null), null); });
  await at("no mock search exported", () => { assert.strictEqual(Data.mockSearch, undefined); });
  await at("capacitor config enables CapacitorHttp", () => assert.strictEqual(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "capacitor.config.json"))).plugins.CapacitorHttp.enabled, true));
  await at("version 0.6.1 everywhere", () => { assert.strictEqual(require("../package.json").version, "0.6.1"); assert.strictEqual(Data.config.version, "0.6.1"); assert.ok(fs.readFileSync(path.join(__dirname, "../www/sw.js"), "utf8").includes("binraider-0.6.1")); assert.ok(fs.readFileSync(path.join(__dirname, "../www/index.html"), "utf8").includes("Bin Raider 0.6.1")); const g = fs.readFileSync(path.join(__dirname, "../android/app/build.gradle"), "utf8"); assert.ok(/versionName "0\.6\.1"/.test(g)); assert.ok(/versionCode 8\b/.test(g)); });
  await at("Android: CAMERA permission declared (WebView camera), camera hardware optional", () => { const m = fs.readFileSync(path.join(__dirname, "../android/app/src/main/AndroidManifest.xml"), "utf8"); assert.ok(m.includes('android.permission.CAMERA')); assert.ok(/android.hardware.camera" android:required="false"/.test(m)); });
  await at("barcode reader bundled locally (no CDN), with its Apache 2.0 licence", () => { const v = path.join(__dirname, "../www/js/vendor"); assert.ok(fs.existsSync(path.join(v, "zxing-library-0.21.3.min.js"))); assert.ok(/Apache License\s+Version 2\.0/.test(fs.readFileSync(path.join(v, "ZXING-LICENSE.txt"), "utf8"))); const all = ["index.html", "js/app.js", "sw.js"].map(f => fs.readFileSync(path.join(__dirname, "../www", f), "utf8")).join("\n"); assert.ok(!/unpkg|jsdelivr|cdnjs|googleapis\.com\/ajax/.test(all)); assert.ok(all.includes("js/vendor/zxing-library-0.21.3.min.js")); });
  await at("credits: Discogs notice, 'Data provided by Discogs', MusicBrainz, Cover Art Archive; privacy line about the camera", () => { const h = fs.readFileSync(path.join(__dirname, "../www/index.html"), "utf8"), a = fs.readFileSync(path.join(__dirname, "../www/js/app.js"), "utf8"); assert.ok(h.includes("This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.")); assert.ok(a.includes('"Data provided by Discogs"')); assert.ok(!/rel: "[^"]*nofollow/.test(a)); assert.ok(h.includes("MusicBrainz") && h.includes("Cover Art Archive")); assert.ok(/camera picture stays on your phone and is never uploaded/.test(h)); assert.ok(fs.existsSync(path.join(__dirname, "../www/privacy.html"))); });
  await at("no bundled fonts: shell and service worker use the system font", () => { assert.ok(!fs.existsSync(path.join(__dirname, "../www/fonts"))); const css = fs.readFileSync(path.join(__dirname, "../www/css/app.css"), "utf8"); assert.ok(!/@font-face|Archivo|Plex/.test(css)); assert.ok(/Roboto/.test(css)); assert.ok(!/fonts\//.test(fs.readFileSync(path.join(__dirname, "../www/sw.js"), "utf8"))); assert.ok(!/fonts\//.test(fs.readFileSync(path.join(__dirname, "../www/index.html"), "utf8"))); });
  await at("plain wording: no old jargon in the shell", () => { const h = fs.readFileSync(path.join(__dirname, "../www/index.html"), "utf8") + fs.readFileSync(path.join(__dirname, "../www/js/app.js"), "utf8"); ["Wantlist", "Going rate", "going rate", "BIN</span>", "Dig the bins", "Live · Discogs", "Bit steep", "Below target", "Lowest now"].forEach(w => assert.ok(!h.includes(w), w)); assert.ok(!/>\s*Dig\s*</.test(h)); });
  // 0.4: price history + alerts
  await at("history: one point per hour, newest replaces", () => { let h = Deal.addPoint([], 0, 20); h = Deal.addPoint(h, 1800000, 19); assert.deepStrictEqual(h, [{ t: 1800000, v: 19 }]); h = Deal.addPoint(h, 9000000, 18.555); assert.strictEqual(h.length, 2); assert.strictEqual(h[1].v, 18.56); });
  await at("history: ignores missing prices, keeps newest 90", () => { assert.deepStrictEqual(Deal.addPoint([{ t: 0, v: 5 }], 1e9, null), [{ t: 0, v: 5 }]); let h = []; for (let i = 0; i < 100; i++) h = Deal.addPoint(h, i * 4e6, i); assert.strictEqual(h.length, 90); assert.strictEqual(h[0].v, 10); });
  await at("trend: low, high, change", () => { const tr = Deal.trend([{ t: 1, v: 25 }, { t: 2, v: 18 }, { t: 3, v: 21 }]); assert.strictEqual(tr.low, 18); assert.strictEqual(tr.high, 25); assert.strictEqual(tr.change, -4); assert.strictEqual(Deal.trend([]), null); });
  await at("alert fires once when crossing below target", () => { assert.strictEqual(Deal.crossedBelow(null, 15, 16), true); assert.strictEqual(Deal.crossedBelow(20, 15, 16), true); assert.strictEqual(Deal.crossedBelow(15.5, 15, 16), false); assert.strictEqual(Deal.crossedBelow(20, 17, 16), false); assert.strictEqual(Deal.crossedBelow(20, 15, 0), false); assert.strictEqual(Deal.crossedBelow(20, null, 16), false); });
  await at("relevance: drops other records and merch, keeps the album", () => {
    assert.strictEqual(Data.relevant("BOD DYLAN - REAL LIVE (2021 VINYL ALBUM WITH FREE MAGAZINE)", "Fleetwood Mac Rumours"), false);
    assert.strictEqual(Data.relevant("Radiohead Fridge Magnet | Band Merch", "Radiohead OK Computer"), false);
    assert.strictEqual(Data.relevant("FLEETWOOD MAC – RUMOURS - EUROPEAN VINYL LP", "Fleetwood Mac Rumours"), true);
    assert.strictEqual(Data.relevant("Björk – Debut LP 1993", "Bjork Debut"), true);
    assert.strictEqual(Data.relevant("Simon & Garfunkel – Bridge Over Troubled Water LP with poster", "Simon and Garfunkel Bridge Over Troubled Water"), true);
  });
  await at("eBay live list: filters sent, unrelated + over-max rows dropped, empty eBay answer is not an error", async () => {
    Data.clearCache(); Data._resetLimiter(); calls = []; mode = "401"; Data.config.proxyBase = "https://proxy.test"; Data.config.discogsViaProxy = false;
    const saved = global.fetch; let ebayUrl = null;
    const item = (t, p, s, c) => ({ itemId: t, title: t, price: { value: String(p) }, shippingOptions: [{ shippingCostType: "FIXED", shippingCost: { value: String(s) } }], condition: c, itemWebUrl: "https://www.ebay.co.uk/itm/" + p });
    global.fetch = async (url, opts) => {
      if (url.startsWith("https://proxy.test/buy/")) { ebayUrl = url; return res(200, /zzqq/.test(url) ? { itemSummaries: [] } : { itemSummaries: [item("Bob Dylan Real Live LP", 9, 3, "New"), item("Fleetwood Mac Rumours LP", 15, 3, "New"), item("Fleetwood Mac Rumours 1977 LP", 18, 4, "New"), item("Fleetwood Mac - Rumours vinyl", 19, 4, "New")] }); }
      if (url.includes("itunes")) return res(200, { results: [] });
      return saved(url, opts);
    };
    let x, y;
    try { x = await Data.search("Fleetwood Mac Rumours", { bin: true, cond: "new", max: 20 }); y = await Data.search("zzqq nothing", {}); } finally { global.fetch = saved; Data.config.proxyBase = ""; mode = "ok"; }
    const f = decodeURIComponent(new URL(ebayUrl.replace("zzqq", "x")).searchParams.get("filter") || "");
    assert.ok(/limit=50/.test(ebayUrl));
    assert.deepStrictEqual(x.ebay.map(l => l.total), [18]);
    assert.strictEqual(x.overMax, 2); assert.strictEqual(x.ebayDropped, 1);
    assert.strictEqual(y.ebay.length, 0); assert.strictEqual(y.ebayStatus, "live");
  });
  await at("eBay filter params: Buy It Now + condition", async () => {
    Data.clearCache(); Data._resetLimiter(); Data.config.proxyBase = "https://proxy.test"; const saved = global.fetch; let u = null;
    global.fetch = async (url, opts) => { if (url.startsWith("https://proxy.test/buy/")) { u = url; return res(200, { itemSummaries: [] }); } return saved(url, opts); };
    try { await Data.search("Portishead Dummy", { bin: true, cond: "used", uk: true }); } finally { global.fetch = saved; Data.config.proxyBase = ""; }
    const f = new URL(u).searchParams.get("filter");
    assert.ok(f.includes("buyingOptions:{FIXED_PRICE}"), f); assert.ok(f.includes("conditions:{USED}"), f); assert.ok(f.includes("itemLocationCountry:GB"), f);
  });
  // ---- 0.5: every price is what a UK buyer pays ----
  const ITEM = (o) => Object.assign({ itemId: "i" + Math.random(), title: "Fleetwood Mac Rumours LP", price: { value: "15.00", currency: "GBP" }, buyingOptions: ["FIXED_PRICE"], itemWebUrl: "https://www.ebay.co.uk/itm/1", itemLocation: { country: "GB" }, shippingOptions: [{ shippingCostType: "FIXED", shippingCost: { value: "3.00", currency: "GBP" } }] }, o);
  await at("eBay postage: FIXED UK shippingCost is used (cheapest FIXED option)", () => { const p = Data.ukPostage([{ shippingCostType: "FIXED", shippingCost: { value: "3.44" } }, { shippingCostType: "FIXED", shippingCost: { value: "2.94" } }]); assert.strictEqual(p.cost, 2.94); assert.strictEqual(p.type, "FIXED"); });
  await at("eBay postage: CALCULATED or missing postage is unknown, never 0", () => { const e = Data.parseEbay({ itemSummaries: [ITEM({ shippingOptions: [{ shippingCostType: "CALCULATED", shippingCost: { value: "14.37" } }] }), ITEM({ shippingOptions: undefined })] }); e.forEach(x => { assert.strictEqual(x.postageKnown, false); assert.strictEqual(x.postage, null); assert.strictEqual(x.allIn, false); }); assert.strictEqual(e[0].postageType, "CALCULATED"); });
  await at("Buyer Protection fee: table matches live API prices for private sellers (£20 -> £21.50, £18 -> £19.36)", () => { assert.strictEqual(Data.buyerProtectionFee(20), 1.5); assert.strictEqual(Data.buyerProtectionFee(18), 1.36); assert.strictEqual(Data.buyerProtectionFee(100), 4.7); assert.strictEqual(Data.buyerProtectionFee(0), 0); });
  await at("Buyer Protection fee is not added again (API price already includes it)", () => { const e = Data.parseEbay({ itemSummaries: [ITEM({ price: { value: "21.50", currency: "GBP" }, seller: { sellerAccountType: "INDIVIDUAL" } }), ITEM({ price: { value: "21.99", currency: "GBP" }, seller: { sellerAccountType: "BUSINESS" } })] }); assert.strictEqual(e[0].price, 21.5); assert.strictEqual(e[0].sellerType, "INDIVIDUAL"); assert.strictEqual(e[1].price, 21.99); });
  await at("recorded live eBay answer: private-seller prices carry the fee (price = round seller price + fee)", () => { const d = FIX("ebay-rumours-live.json"); const ind = d.itemSummaries.filter(i => i.seller && i.seller.sellerAccountType === "INDIVIDUAL"); assert.ok(ind.length > 5); const withFee = ind.filter(i => { const v = parseFloat(i.price.value); for (let p = 0.5; p < v; p += 0.5) if (Math.abs(p + Data.buyerProtectionFee(p) - v) <= 0.011) return true; return false; }); assert.ok(withFee.length / ind.length >= 0.7, withFee.length + "/" + ind.length); });
  await at("non-UK sellers: flagged, not all-in (import fees / VAT unknown)", () => { const e = Data.parseEbay({ itemSummaries: [ITEM({ itemLocation: { country: "US" }, price: { value: "5.53", currency: "GBP", convertedFromValue: "7.20", convertedFromCurrency: "USD" } })] }); assert.strictEqual(e[0].abroad, true); assert.strictEqual(e[0].country, "US"); assert.strictEqual(e[0].converted, true); assert.strictEqual(e[0].allIn, false); });
  await at("auction without Buy It Now: current bid is not an all-in price", () => { const e = Data.parseEbay({ itemSummaries: [ITEM({ buyingOptions: ["AUCTION"], currentBidPrice: { value: "4.84" }, price: { value: "4.84" } }), ITEM({ buyingOptions: ["FIXED_PRICE", "AUCTION"], currentBidPrice: { value: "4.84" }, price: { value: "16.08" } })] }); assert.strictEqual(e[0].auction, true); assert.strictEqual(e[0].allIn, false); assert.strictEqual(e[1].auction, false); assert.strictEqual(e[1].price, 16.08); assert.strictEqual(e[1].allIn, true); });
  await at("usual price only counts all-in copies", () => { const L = (p, s, allIn) => ({ title: "Rumours LP", price: p, postage: s, allIn }); const m = Data.marketValue([L(10, 3, true), L(15, 3, true), L(20, 4, true), L(1, null, false), L(2, 9, false)]); assert.strictEqual(m.value, 18); assert.strictEqual(m.count, 3); assert.strictEqual(m.low, 13); });
  await at("search: unknown-postage, overseas and auction copies get no verdict and are never the cheapest", async () => {
    Data.clearCache(); Data._resetLimiter(); mode = "401"; Data.config.proxyBase = "https://proxy.test"; const saved = global.fetch;
    global.fetch = async (url, opts) => { if (url.startsWith("https://proxy.test/buy/")) return res(200, { itemSummaries: [ITEM({ title: "Fleetwood Mac Rumours LP calc", price: { value: "8.00" }, shippingOptions: [{ shippingCostType: "CALCULATED", shippingCost: { value: "1.00" } }] }), ITEM({ title: "Fleetwood Mac Rumours LP abroad", price: { value: "9.00" }, itemLocation: { country: "PL" }, shippingOptions: [{ shippingCostType: "FIXED", shippingCost: { value: "1.00" } }] }), ITEM({ title: "Fleetwood Mac Rumours LP auction", buyingOptions: ["AUCTION"], price: { value: "1.00" } }), ITEM({ title: "Fleetwood Mac Rumours LP a", price: { value: "15.00" } }), ITEM({ title: "Fleetwood Mac Rumours LP b", price: { value: "17.00" } }), ITEM({ title: "Fleetwood Mac Rumours LP c", price: { value: "19.00" } })] }); if (url.includes("itunes")) return res(200, { results: [] }); return saved(url, opts); };
    let x; try { x = await Data.search("Fleetwood Mac Rumours", {}); } finally { global.fetch = saved; Data.config.proxyBase = ""; mode = "ok"; }
    assert.strictEqual(x.best.total, 18); assert.strictEqual(x.best.est, false);
    assert.strictEqual(x.market.value, 20); assert.strictEqual(x.market.count, 3);
    const bad = x.ebay.filter(l => !l.allIn); assert.strictEqual(bad.length, 3); bad.forEach(l => { assert.strictEqual(l.score, null); assert.strictEqual(l.verdict.key, "none"); });
    assert.deepStrictEqual(x.ebay.slice(0, 3).map(l => l.allIn), [true, true, true]);
  });
  await at("recorded live worldwide answer: verdicts only on UK all-in copies; usual price on the same basis", async () => {
    Data.clearCache(); Data._resetLimiter(); mode = "401"; Data.config.proxyBase = "https://proxy.test"; const saved = global.fetch;
    global.fetch = async (url, opts) => { if (url.startsWith("https://proxy.test/buy/")) return res(200, FIX("ebay-rumours-worldwide-live.json")); if (url.includes("itunes")) return res(200, { results: [] }); return saved(url, opts); };
    let x; try { x = await Data.search("Fleetwood Mac Rumours", {}); } finally { global.fetch = saved; Data.config.proxyBase = ""; mode = "ok"; }
    assert.ok(x.ebay.some(l => l.abroad), "fixture has overseas copies");
    x.ebay.forEach(l => { if (l.score != null) assert.ok(l.allIn && !l.abroad && l.postageType === "FIXED", l.title); });
    const allIn = x.ebay.filter(l => l.allIn); assert.strictEqual(x.best.total, allIn[0].total);
    assert.strictEqual(x.market.count, allIn.length); assert.strictEqual(x.market.low, allIn[0].total);
  });
  await at("'postage included' copy only where it is true", () => { const js = fs.readFileSync(path.join(__dirname, "../www/js/app.js"), "utf8"); const lines = js.split("\n").filter(l => /postage( |\\u00a0)included/i.test(l) && !/^\s*\/\//.test(l)); assert.ok(lines.length >= 4, "found " + lines.length); lines.forEach(l => assert.ok(/isEbay|allIn|partial|res\.market|UK sellers|usual price|good deal is|A good deal|var basis/i.test(l), l.trim().slice(0, 120))); });
  await at("no Hark branding in www", () => { const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(f => f.isDirectory() ? walk(path.join(d, f.name)) : [path.join(d, f.name)]); walk(path.join(__dirname, "../www")).filter(f => !/\.(png|ttf|woff2?)$/.test(f)).forEach(f => assert.ok(!/hark/i.test(fs.readFileSync(f, "utf8")), f)); });

  // ---- 0.6.1: compare mode (no modelled prices), Discogs off by default ----
  const LIST = () => ({ itemSummaries: [
    ITEM({ title: "Fleetwood Mac Rumours LP calc", price: { value: "8.00" }, shippingOptions: [{ shippingCostType: "CALCULATED", shippingCost: { value: "1.00" } }] }),
    ITEM({ title: "Fleetwood Mac Rumours LP abroad", price: { value: "9.00" }, itemLocation: { country: "PL" } }),
    ITEM({ title: "Fleetwood Mac Rumours LP auction", buyingOptions: ["AUCTION"], price: { value: "1.00" } }),
    ITEM({ title: "Fleetwood Mac Rumours LP a", price: { value: "15.00" } }), ITEM({ title: "Fleetwood Mac Rumours LP b", price: { value: "17.00" } }),
    ITEM({ title: "Fleetwood Mac Rumours LP c", price: { value: "19.00" } }), ITEM({ title: "Fleetwood Mac Rumours CD", price: { value: "2.00" } })] });
  async function shipped(fn) {
    // run with the config 0.6.1 ships (compare mode, Discogs off), through a stub listings server
    const keep = JSON.parse(JSON.stringify(Data.config)); Object.assign(Data.config, SHIPPED, { proxyBase: "https://proxy.test", mbGapMs: 0, mbViaProxy: false });
    Data.clearCache(); Data._resetLimiter(); calls = []; mode = "ok"; const saved = global.fetch; const seen = [];
    global.fetch = async (url, o) => { seen.push(url); if (url.startsWith("https://proxy.test/discogs/")) return res(200, FIX("search-portishead.json")); if (url.startsWith("https://proxy.test/buy/")) return res(200, LIST()); return saved(url, o); };
    try { return await fn(seen); } finally { global.fetch = saved; Object.keys(keep).forEach(k => Data.config[k] = keep[k]); }
  }
  await at("COMPARE: search computes no median / usual price and gives no listing a score, verdict or reference", () => shipped(async () => {
    const x = await Data.search("Fleetwood Mac Rumours", {});
    assert.strictEqual(x.priceMode, "compare"); assert.strictEqual(x.market, null);
    x.ebay.forEach(l => { assert.strictEqual(l.score, null, l.title); assert.strictEqual(l.reference, null); assert.strictEqual(l.verdict.key, "none"); });
    assert.ok(!/"value":|median|usual/i.test(JSON.stringify(x)), "no market value anywhere in the result");
  }));
  await at("COMPARE: cheapest delivered + UK range use the all-in rules (postage in, unknown postage / overseas / auctions / CDs out)", () => shipped(async () => {
    const x = await Data.search("Fleetwood Mac Rumours", {});
    assert.strictEqual(x.best.total, 18); assert.strictEqual(x.best.source, "eBay UK");
    assert.deepStrictEqual(x.range, { count: 3, low: 18, high: 22 });
    assert.deepStrictEqual(x.ebay.filter(l => l.cheapest).map(l => l.total), [18]);
    const calc = x.ebay.find(l => /calc/.test(l.title)); assert.strictEqual(calc.allIn, false); assert.strictEqual(calc.postage, null, "unknown postage is never £0"); assert.ok(!calc.cheapest); assert.ok(x.range.low > 9, "calculated-postage copy kept out of the range");
    assert.deepStrictEqual(Data.deliveredRange([{ title: "x LP", price: 5, postage: null, allIn: false }]), null);
    assert.deepStrictEqual(Data.deliveredRange([{ title: "x LP", price: 5, postage: 2.5, allIn: true }]), { count: 1, low: 7.5, high: 7.5 });
  }));
  await at("COMPARE: scan check returns the cheapest real listing and the range, no usual price, no selling-price range", () => shipped(async () => {
    const x = await Data.checkRelease({ artist: "Fleetwood Mac", album: "Rumours", barcode: [], format: "" }, { uk: true });
    assert.strictEqual(x.market, null); assert.strictEqual(x.asks, null);
    assert.strictEqual(x.cheapest.total, 18); assert.ok(x.cheapest.url.startsWith("https://www.ebay.co.uk/itm/")); assert.deepStrictEqual(x.range, { count: 3, low: 18, high: 22 });
    x.ebay.forEach(l => assert.strictEqual(l.score, null));
  }));
  await at("COMPARE: Saved checks still track the cheapest delivered price (a real listing)", () => shipped(async () => { const x = await Data.search("Fleetwood Mac Rumours", { uk: true }); assert.strictEqual(x.best.total, 18); assert.strictEqual(x.best.url, x.ebay.find(l => l.cheapest).url); }));
  await at("COMPARE: every median call in data.js sits behind the usual-mode switch", () => { const code = fs.readFileSync(path.join(__dirname, "../www/js/data.js"), "utf8").split("\n").filter(l => /marketValue\(/.test(l) && !/function marketValue|^\s*\/\//.test(l)); assert.ok(code.length >= 2); code.forEach(l => assert.ok(/usualMode\(\) \? marketValue\(/.test(l), l.trim())); });
  await at("DISCOGS OFF (shipped default): search, barcode and catalogue-number lookups make zero Discogs requests", () => shipped(async (seen) => {
    await Data.search("Portishead Dummy", {}); await Data.search("Portishead Dummy", { keys: { discogsToken: "TKN" } });
    const a = await Data.lookupCode(Scan.parseCode("5012345678900"), {}); const b = await Data.lookupCode(Scan.parseCode("ROUGH 61"), {}); const c = await Data.lookupCode(Scan.parseCode("042282852212"), {});
    assert.strictEqual(seen.filter(u => /discogs/i.test(u)).length, 0, seen.filter(u => /discogs/i.test(u)).join(", "));
    assert.strictEqual(a.releases.length, 0); assert.strictEqual(a.source, null); assert.strictEqual(b.releases.length, 0); assert.strictEqual(c.source, "musicbrainz"); assert.strictEqual(c.releases.length, 3);
    assert.ok(seen.some(u => u.includes("musicbrainz")), "MusicBrainz still used");
  }));
  await at("DISCOGS OFF: search still works on MusicBrainz + eBay with no versions list", () => shipped(async () => { const x = await Data.search("Fleetwood Mac Rumours", {}); assert.strictEqual(x.pressings.length, 0); assert.strictEqual(x.discogsError, null); assert.strictEqual(x.album, "Rumours"); assert.ok(x.ebay.length > 0); }));
  await at("DISCOGS OFF: eBay offline / rate limit is shown as an error state (eBay is the only source); eBay 500 stays a note", () => shipped(async () => {
    const saved = global.fetch; let st = 429;
    global.fetch = async (url, o) => url.startsWith("https://proxy.test/buy/") ? res(st, {}, { "retry-after": "12" }) : saved(url, o);
    try {
      let err = null; try { await Data.search("Fleetwood Mac Rumours", {}); } catch (e) { err = e; }
      assert.ok(err && err.kind === "rate" && err.retryAfter === 12 && /eBay UK is asking us to slow down/.test(Data.friendly(err)), err && Data.friendly(err));
      st = 500; Data.clearCache(); const x = await Data.search("Fleetwood Mac Rumours", {}); assert.strictEqual(x.ebayStatus, "error");
    } finally { global.fetch = saved; }
  }));
  await at("friendly errors: a MusicBrainz or eBay 401/403 doesn't blame a Discogs token", () => { assert.ok(/^MusicBrainz turned the request down/.test(Data.friendly({ kind: "auth", source: "MusicBrainz" }))); assert.ok(/^eBay UK turned/.test(Data.friendly({ kind: "auth", source: "eBay UK" }))); assert.ok(/Discogs didn't accept your token/.test(Data.friendly({ kind: "auth" }))); });
  await at("shop compare keys: below / level / above against the cheapest delivered copy (10% band)", () => {
    const k = p => Scan.shopCompare(p, 20).verdict.key;
    assert.deepStrictEqual([10, 19.99, 20, 20.01, 21.5, 22, 22.01, 30].map(k), ["below", "below", "below", "level", "level", "level", "above", "above"]);
    assert.strictEqual(Scan.shopCompare(8, 20).verdict.label, "Cheaper than every UK eBay copy right now");
    assert.strictEqual(Scan.shopCompare(21, 20).verdict.label, "About the same as the cheapest online");
    assert.strictEqual(Scan.shopCompare(25, 20).verdict.label, "Cheaper online: from £20.00 delivered");
    assert.strictEqual(Scan.shopCompare(25, { total: 18.4 }).diff, 6.6); assert.strictEqual(Scan.shopCompare("£8.50", 20).total, 8.5);
  });
  await at("shop compare: no all-in copy -> 'No UK copies online right now to compare with.'; bad price -> error", () => { const r = Scan.shopCompare(8, null); assert.strictEqual(r.verdict.key, "none"); assert.strictEqual(r.verdict.label, "No UK copies online right now to compare with."); assert.strictEqual(Scan.shopCompare("", 20).ok, false); assert.strictEqual(Scan.shopCompare("abc", 20).ok, false); });
  await at("shop compare: no Steal / Pass thresholds and no condition-adjusted price", () => { const r = Scan.shopCompare(15, 20); ["stealBelow", "passAbove", "usual", "score", "adjustedReference"].forEach(f => assert.ok(!(f in r), f)); assert.ok(!/steal|pass|fair/i.test(JSON.stringify(r))); });
  await at("compare-mode wording: no usual price / Good deal / Overpriced / Steal / Pass in the compare-mode strings", () => {
    const a = fs.readFileSync(path.join(__dirname, "../www/js/app.js"), "utf8");
    const body = (name) => { const i = a.indexOf("function " + name + "("); assert.ok(i > 0, name); let d = 0, j = a.indexOf("{", i); for (let k = j; k < a.length; k++) { if (a[k] === "{") d++; else if (a[k] === "}" && --d === 0) return a.slice(i, k); } };
    ["rangeCard", "calcCompare", "lookupCheapest", "shopCompareOut", "cheapestLine"].forEach(n => assert.ok(!/usual price|good deal|overpriced|\bsteal\b|\bpass\b/i.test(body(n)), n));
    assert.ok(!/usual price|good deal|overpriced|\bsteal\b|\bpass\b/i.test(fs.readFileSync(path.join(__dirname, "../www/js/scan.js"), "utf8").split("function shopCompare")[1].split("function askRange")[0].split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n")));
  });
  await at("scan example barcode is a vinyl one (Portishead Dummy 042282852212), not the Rumours CD", () => { const h = fs.readFileSync(path.join(__dirname, "../www/index.html"), "utf8"); assert.ok(h.includes('placeholder="e.g. 042282852212"')); assert.ok(!h.includes("075992731324")); });

  console.log(out.join("\n")); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
