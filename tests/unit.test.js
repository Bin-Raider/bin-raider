const assert = require("assert");
const Deal = require("../www/js/deal.js");
const Sites = require("../www/js/sites.js");
const Data = require("../www/js/data.js");
const SHIPPED_PROXY = Data.config.proxyBase; Data.config.proxyBase = ""; Data.config.artBase = ""; Data.config.discogsViaProxy = false; Data.config.discogsPostEst = 0; // Discogs-only tests run without the listings server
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
  const m = u.pathname.match(/^\/marketplace\/stats\/(\d+)$/);
  if (m) { const f = path.join(__dirname, "fixtures", "stats-" + m[1] + ".json"); return res(200, fs.existsSync(f) ? FIX("stats-" + m[1] + ".json") : { num_for_sale: 0, lowest_price: null }); }
  if (u.pathname.startsWith("/marketplace/price_suggestions/")) return (opts.headers || {}).Authorization ? res(200, FIX("price-suggestions-sample.json")) : res(401, {});
  return res(404, {});
};
const fresh = () => { Data.clearCache(); Data._resetLimiter(); calls = []; mode = "ok"; };

(async () => {
  async function at(name, fn) { try { await fn(); pass++; out.push("PASS " + name); } catch (e) { fail++; out.push("FAIL " + name + " :: " + e.message); } }

  fresh();
  const r = await Data.search("Portishead Dummy", {});
  await at("live search: 1 search + 5 stats calls (rate-limit friendly)", () => { assert.strictEqual(calls.length, 6); assert.strictEqual(calls.filter(c => c.url.includes("/marketplace/stats/")).length, 5); });
  await at("search asks for vinyl releases", () => { const u = new URL(calls[0].url); assert.strictEqual(u.searchParams.get("type"), "release"); assert.strictEqual(u.searchParams.get("format"), "Vinyl"); assert.strictEqual(u.searchParams.get("q"), "Portishead Dummy"); });
  await at("stats requested in GBP", () => calls.filter(c => c.url.includes("/stats/")).forEach(c => assert.ok(c.url.endsWith("curr_abbr=GBP"))));
  await at("no auth header without token", () => calls.forEach(c => assert.ok(!c.headers.Authorization)));
  await at("pressings sorted by lowest listed price", () => assert.deepStrictEqual(r.pressings.map(p => p.lowest), [16.67, 18.75, 20, 25, 96.75]));
  await at("cheapest = lowest listed now, with count for sale", () => { assert.strictEqual(r.cheapest.id, 1526433); assert.strictEqual(r.cheapest.forSale, 41); assert.strictEqual(r.forSale, 41 + 166 + 22 + 27 + 26); });
  await at("release fields parsed (year, country, label, format text)", () => { const p = r.pressings.find(x => x.id === 10147986); assert.strictEqual(p.year, "2017"); assert.strictEqual(p.country, "Europe"); assert.strictEqual(p.label, "Go! Beat"); assert.strictEqual(p.album, "Dummy"); assert.strictEqual(p.artist, "Portishead"); assert.ok(p.format.includes("180 Gram, Pallas Pressing")); });
  await at("release + GBP marketplace links", () => { assert.strictEqual(r.cheapest.url, "https://www.discogs.com/release/1526433"); assert.strictEqual(r.cheapest.marketUrl, "https://www.discogs.com/sell/release/1526433?currency=GBP"); });
  await at("no reference without token -> no invented score", () => r.pressings.forEach(p => { assert.strictEqual(p.reference, null); assert.strictEqual(p.score, null); }));
  await at("no sold-price medians or history in results", () => { assert.ok(!("history" in r)); assert.ok(!JSON.stringify(r).toLowerCase().includes("median")); });
  await at("total pressings from pagination", () => assert.strictEqual(r.totalPressings, 30));
  await at("eBay: coming soon when no token", () => { assert.strictEqual(r.ebay, null); assert.strictEqual(r.ebayStatus, "soon"); });
  calls = []; await Data.search("Portishead Dummy", {});
  await at("repeat search is served from cache (0 calls)", () => assert.strictEqual(calls.length, 0));

  fresh();
  const t = await Data.search("Portishead Dummy", { keys: { discogsToken: "TKN" } });
  await at("token: Authorization: Discogs token=… on every call", () => calls.forEach(c => assert.strictEqual(c.headers.Authorization, "Discogs token=TKN")));
  await at("token: 5 price_suggestions calls", () => assert.strictEqual(calls.filter(c => c.url.includes("/price_suggestions/")).length, 5));
  await at("token: suggested VG+ used as reference and scored", () => { assert.strictEqual(t.cheapest.suggestedVgPlus.value, 24.68); assert.strictEqual(t.cheapest.reference, 24.68); assert.strictEqual(t.cheapest.score, Deal.score(16.67, 24.68)); assert.strictEqual(t.cheapest.verdict.key, "good"); });
  await at("token and no-token results cached separately", () => assert.ok(calls.length > 0));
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
  await at("no results -> empty pressings, cheapest null", async () => { const e = await Data.search("zzqq nothing", {}); assert.strictEqual(e.pressings.length, 0); assert.strictEqual(e.cheapest, null); assert.strictEqual(calls.length, 1); });
  fresh(); mode = "429";
  await at("errors are not cached", async () => { try { await Data.search("e f", {}); } catch (e) {} mode = "ok"; const x = await Data.search("e f", {}); assert.strictEqual(x.pressings.length, 5); });

  await at("limiter waits instead of exceeding 22 calls/min without a token", async () => {
    fresh(); let now = 1e9; Data._resetLimiter(() => now);
    // 4 searches = 24 calls; the 23rd must wait for the window
    let done = 0; const ps = ["q1 a", "q2 a", "q3 a", "q4 a"].map(q => Data.search(q, {}).then(() => done++));
    await new Promise(r => setTimeout(r, 50));
    assert.strictEqual(calls.length, 22); assert.ok(done < 4);
    Data._resetLimiter(); // release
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
  await at("config: proxyBase points at the listings server, UA set", () => { assert.strictEqual(SHIPPED_PROXY, "https://bin-raider-listings.pennyfar.workers.dev"); assert.ok(/^BinRaider\/0\.5 /.test(Data.config.userAgent)); });
  await at("no mock search exported", () => { assert.strictEqual(Data.mockSearch, undefined); });
  await at("capacitor config enables CapacitorHttp", () => assert.strictEqual(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "capacitor.config.json"))).plugins.CapacitorHttp.enabled, true));
  await at("version 0.5.0 everywhere", () => { assert.strictEqual(require("../package.json").version, "0.5.0"); assert.strictEqual(Data.config.version, "0.5.0"); assert.ok(fs.readFileSync(path.join(__dirname, "../www/sw.js"), "utf8").includes("binraider-0.5.0")); assert.ok(fs.readFileSync(path.join(__dirname, "../www/index.html"), "utf8").includes("Bin Raider 0.5.0")); const g = fs.readFileSync(path.join(__dirname, "../android/app/build.gradle"), "utf8"); assert.ok(/versionName "0\.5\.0"/.test(g)); assert.ok(/versionCode 6\b/.test(g)); });
  await at("no bundled fonts: shell and service worker use the system font", () => { assert.ok(!fs.existsSync(path.join(__dirname, "../www/fonts"))); const css = fs.readFileSync(path.join(__dirname, "../www/css/app.css"), "utf8"); assert.ok(!/@font-face|Archivo|Plex/.test(css)); assert.ok(/Roboto/.test(css)); assert.ok(!/fonts\//.test(fs.readFileSync(path.join(__dirname, "../www/sw.js"), "utf8"))); assert.ok(!/fonts\//.test(fs.readFileSync(path.join(__dirname, "../www/index.html"), "utf8"))); });
  await at("plain wording: no old jargon in the shell", () => { const h = fs.readFileSync(path.join(__dirname, "../www/index.html"), "utf8") + fs.readFileSync(path.join(__dirname, "../www/js/app.js"), "utf8"); ["Wantlist", "Going rate", "going rate", "BIN</span>", "Dig the bins", "Live · Discogs", "Steal", "Bit steep", "Below target", "Lowest now"].forEach(w => assert.ok(!h.includes(w), w)); assert.ok(!/>\s*Dig\s*</.test(h)); });
  // 0.4: price history + alerts
  await at("history: one point per hour, newest replaces", () => { let h = Deal.addPoint([], 0, 20); h = Deal.addPoint(h, 1800000, 19); assert.deepStrictEqual(h, [{ t: 1800000, v: 19 }]); h = Deal.addPoint(h, 9000000, 18.555); assert.strictEqual(h.length, 2); assert.strictEqual(h[1].v, 18.56); });
  await at("history: ignores missing prices, keeps newest 90", () => { assert.deepStrictEqual(Deal.addPoint([{ t: 0, v: 5 }], 1e9, null), [{ t: 0, v: 5 }]); let h = []; for (let i = 0; i < 100; i++) h = Deal.addPoint(h, i * 4e6, i); assert.strictEqual(h.length, 90); assert.strictEqual(h[0].v, 10); });
  await at("trend: low, high, change", () => { const tr = Deal.trend([{ t: 1, v: 25 }, { t: 2, v: 18 }, { t: 3, v: 21 }]); assert.strictEqual(tr.low, 18); assert.strictEqual(tr.high, 25); assert.strictEqual(tr.change, -4); assert.strictEqual(Deal.trend([]), null); });
  await at("alert fires once when crossing below target", () => { assert.strictEqual(Deal.crossedBelow(null, 15, 16), true); assert.strictEqual(Deal.crossedBelow(20, 15, 16), true); assert.strictEqual(Deal.crossedBelow(15.5, 15, 16), false); assert.strictEqual(Deal.crossedBelow(20, 17, 16), false); assert.strictEqual(Deal.crossedBelow(20, 15, 0), false); assert.strictEqual(Deal.crossedBelow(20, null, 16), false); });
  await at("best delivered picks cheaper of Discogs and eBay", () => { const d = { total: 21.17, marketUrl: "D" }, e = { total: 19.5, url: "E", postageKnown: true }; assert.strictEqual(Data.bestDelivered(d, e).source, "eBay UK"); assert.strictEqual(Data.bestDelivered(d, { total: 30, url: "E" }).source, "Discogs"); assert.strictEqual(Data.bestDelivered(d, null).est, true); assert.strictEqual(Data.bestDelivered(null, null), null); });
  await at("search result carries best delivered", () => assert.strictEqual(r.best.total, r.cheapest.total));
  await at("proxy mode: search+stats direct with no auth, suggestions via server", async () => {
    Data.clearCache(); Data._resetLimiter(); calls = []; Data.config.proxyBase = "https://proxy.test"; Data.config.discogsViaProxy = true;
    const x = await Data.search("Portishead Dummy", {});
    Data.config.proxyBase = ""; Data.config.discogsViaProxy = false;
    assert.strictEqual(calls.filter(c => c.url.startsWith("https://api.discogs.com")).length, 6);
    const sug = calls.filter(c => c.url.includes("/price_suggestions/")); assert.strictEqual(sug.length, 5); sug.forEach(c => { assert.ok(c.url.startsWith("https://proxy.test/discogs/")); assert.ok(!c.headers.Authorization); });
    assert.strictEqual(x.authed, false); assert.ok(x.cheapest);
  });
  await at("keyless 401 retries through the server", async () => {
    Data.clearCache(); Data._resetLimiter(); calls = []; mode = "401"; Data.config.proxyBase = "https://proxy.test"; Data.config.discogsViaProxy = true;
    const saved = global.fetch; global.fetch = async (url, opts) => { if (url.startsWith("https://proxy.test/discogs/")) { calls.push({ url, headers: {} }); return res(200, FIX("search-empty.json"), {}); } return saved(url, opts); };
    let x; try { x = await Data.search("zzqq proxy", {}); } finally { global.fetch = saved; Data.config.proxyBase = ""; Data.config.discogsViaProxy = false; mode = "ok"; }
    assert.ok(calls.some(c => c.url.startsWith("https://proxy.test/discogs/database/search")), JSON.stringify(calls.map(c => c.url)));
    assert.strictEqual(x.pressings.length, 0); assert.strictEqual(x.discogsError, null);
  });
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
  await at("Discogs totals are marked as estimates, and the suggested price gets the same postage estimate", async () => {
    Data.config.discogsPostEst = 4.5; Data.clearCache(); Data._resetLimiter(); calls = []; mode = "ok";
    let x; try { x = await Data.search("Portishead Dummy", { keys: { discogsToken: "TKN" } }); } finally { Data.config.discogsPostEst = 0; }
    assert.strictEqual(x.cheapest.total, 21.17); assert.strictEqual(x.cheapest.est, true); assert.strictEqual(x.best.est, true); assert.strictEqual(x.best.source, "Discogs");
    assert.strictEqual(x.cheapest.reference, 29.18); assert.strictEqual(x.cheapest.score, Deal.score(21.17, 29.18));
  });
  await at("'postage included' copy only where it is true", () => { const js = fs.readFileSync(path.join(__dirname, "../www/js/app.js"), "utf8"); const lines = js.split("\n").filter(l => /postage( |\\u00a0)included/i.test(l) && !/^\s*\/\//.test(l)); assert.ok(lines.length >= 4, "found " + lines.length); lines.forEach(l => assert.ok(/isEbay|allIn|partial|res\.market|UK sellers|usual price|good deal is|A good deal/i.test(l), l.trim().slice(0, 120))); });
  await at("no Hark branding in www", () => { const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(f => f.isDirectory() ? walk(path.join(d, f.name)) : [path.join(d, f.name)]); walk(path.join(__dirname, "../www")).filter(f => !/\.(png|ttf|woff2?)$/.test(f)).forEach(f => assert.ok(!/hark/i.test(fs.readFileSync(f, "utf8")), f)); });

  console.log(out.join("\n")); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
