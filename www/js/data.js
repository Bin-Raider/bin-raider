/* Bin Raider - data layer. Official APIs only, never scrapes. See docs/TERMS_CHECK.md.
   - eBay Browse API (through Bin Raider's listings server): the only source of prices. Keyword and GTIN search.
   - MusicBrainz (CC0 core data): release lookup by barcode or catalogue number, album name and year for searches.
     At most one call a second from each device, with a User-Agent that names the app and a contact.
   - Cover Art Archive: sleeve pictures for MusicBrainz releases, credited where shown.
   - Discogs API: OFF by default since 0.6.1 (config.discogsCatalogue). When switched on: CC0 catalogue data only (titles, barcodes, catalogue numbers, labels, years, formats).
     Discogs marketplace prices, price suggestions and sales stats are Restricted Data under the Discogs API terms
     and are never requested, stored or shown. Anything shown from Discogs carries "Data provided by Discogs" with a link.
   - Apple iTunes artwork is no longer used: Apple only allows it beside an Apple store badge, promoting Apple's store.
   Vinted, Facebook and the shops have no public API, so they stay as links.
   0.6.1 price modes (config.priceMode):
   - "compare" (default): facts about real listings only. The cheapest copy delivered, the delivered range of UK copies,
     and a shop price set against the cheapest copy. No median, no "usual price", no Good deal / Overpriced labels on
     eBay listings. eBay's API licence bars using eBay content "to suggest or model prices for items listed on eBay".
   - "usual": the 0.6.0 behaviour (median "usual price" + verdicts), kept behind the switch in case eBay says it's fine. */
(function (root) {
  var Deal = root.BRDeal || (typeof require !== "undefined" ? require("./deal.js") : null);
  var Sites = root.BRSites || (typeof require !== "undefined" ? require("./sites.js") : null);

  var config = {
    version: "0.6.1",
    // "compare" (default): only factual comparisons with real listings. "usual": 0.6.0 median + verdicts. See the top of this file.
    priceMode: "compare",
    // MusicBrainz asks for "Application name/<version> ( contact )"; Discogs asks for a unique User-Agent too.
    // Browsers don't let a web page set User-Agent, so the web app goes through the listings server (mbViaProxy),
    // which sets it; the Android app sets it on every call through CapacitorHttp.
    userAgent: "BinRaider/0.6.1 ( mworth1988@gmail.com )",
    discogsBase: "https://api.discogs.com",
    ebayBase: "https://api.ebay.com",
    // Optional. eBay Browse does not allow browser CORS, so the PWA needs a small proxy that forwards
    // GET {proxyBase}/buy/browse/v1/... to https://api.ebay.com/buy/browse/v1/... with the same headers.
    // Leave blank: the Android app calls eBay directly, and the web app shows eBay as a link only.
    proxyBase: "https://bin-raider-listings.pennyfar.workers.dev",
    discogsViaProxy: true,
    // Discogs catalogue lookups (CC0 data only). false (default since 0.6.1) switches every Discogs API call off in one place:
    // Discogs hasn't given written OK for use in an app that sends buyers to eBay. MusicBrainz + eBay cover everything.
    discogsCatalogue: false,
    mbBase: "https://musicbrainz.org/ws/2",
    mbViaProxy: true,          // try {proxyBase}/mb/... first; falls back to musicbrainz.org if the route isn't there yet
    mbGapMs: 1100,             // MusicBrainz: never more than one call a second from this device
    caaBase: "https://coverartarchive.org",
    // Cache limit 1 hour. Discogs: no display of data more than 6 hours old. eBay: listings no more than 6 hours old.
    cacheTtlMs: 60 * 60 * 1000,
    cacheMax: 300
  };
  // Test hook only: a page script may set window.BR_CONFIG before data.js loads (the UI tests use it to check the "usual" path).
  if (root.BR_CONFIG && typeof root.BR_CONFIG === "object") ["priceMode", "discogsCatalogue"].forEach(function (k) { if (k in root.BR_CONFIG) config[k] = root.BR_CONFIG[k]; });
  function usualMode() { return config.priceMode === "usual"; }

  // ---------- errors ----------
  function DataError(kind, message, extra) {
    var e = new Error(message); e.kind = kind; // kind: offline | rate | network | http | auth
    if (extra) for (var k in extra) e[k] = extra[k];
    return e;
  }
  function friendly(e) {
    if (!e) return "Something went wrong.";
    if (e.kind === "offline") return "You're offline. Prices need a connection; the shop links below will open when you're back online.";
    var who = e.source || "Discogs";
    if (e.kind === "rate") return who + " is asking us to slow down. Try again in " + (e.retryAfter || 60) + " seconds.";
    if (e.kind === "busy") return who + " is busy just now. Try again in a minute.";
    if (e.kind === "auth" && who !== "Discogs") return who + " turned the request down just now. Try again in a minute.";
    if (e.kind === "auth") return "Discogs didn't accept your token. Check it in Settings, or clear it to search without one.";
    if (e.kind === "network") return "Couldn't reach " + who + " just now. It may be busy; try again in a minute.";
    return who + " returned an error (" + (e.status || e.message) + "). Try again shortly.";
  }

  // ---------- transport ----------
  function cap() { return root.Capacitor; }
  function isNative() { var C = cap(); return !!(C && C.isNativePlatform && C.isNativePlatform()); }
  function nativeHttp() { var C = cap(); return isNative() && C.Plugins && C.Plugins.CapacitorHttp; }
  function online() { return !(root.navigator && root.navigator.onLine === false); }
  function fetchFn() { return root.fetch || (typeof globalThis !== "undefined" && globalThis.fetch); }

  function retryAfterOf(v) { var n = parseInt(v, 10); return isFinite(n) && n > 0 ? Math.min(n, 300) : 60; }

  // Returns parsed JSON. Native: CapacitorHttp (no CORS, real User-Agent). Web: fetch.
  function getJSON(url, headers) {
    headers = headers || {};
    if (!online()) return Promise.reject(DataError("offline", "offline"));
    var http = nativeHttp();
    if (http) {
      var h = {}; for (var k in headers) h[k] = headers[k];
      h["User-Agent"] = config.userAgent;
      return http.get({ url: url, headers: h }).then(function (res) {
        return handle(res.status, function (name) { var hs = res.headers || {}; for (var k in hs) if (k.toLowerCase() === name) return hs[k]; return null; },
          function () { return typeof res.data === "string" ? JSON.parse(res.data) : res.data; });
      }, function (err) { throw online() ? DataError("network", String(err && err.message || err)) : DataError("offline", "offline"); });
    }
    var f = fetchFn();
    return f(url, { headers: headers }).then(function (res) {
      return handle(res.status, function (name) { return res.headers && res.headers.get ? res.headers.get(name) : null; }, function () { return res.json(); });
    }, function (err) {
      // A failed fetch (TypeError) is either no connection or a blocked/busy response without CORS headers.
      throw online() ? DataError("network", String(err && err.message || err)) : DataError("offline", "offline");
    });
  }
  function handle(status, header, body) {
    if (status === 429) throw DataError("rate", "HTTP 429", { status: 429, retryAfter: retryAfterOf(header("retry-after")) });
    if (status === 503) throw DataError("busy", "HTTP 503", { status: 503 });
    if (status === 401 || status === 403) throw DataError("auth", "HTTP " + status, { status: status });
    if (status >= 400) throw DataError("http", "HTTP " + status, { status: status });
    return body();
  }

  // ---------- cache (memory + localStorage, 1h; never longer than 6h, see config.cacheTtlMs) ----------
  var CKEY = "binraider.cache.v3"; // v2 held Discogs marketplace prices; a new key leaves them behind (wiped at boot)
  var mem = null;
  function ls() { try { return root.localStorage || null; } catch (e) { return null; } }
  function cacheLoad() {
    if (mem) return mem;
    mem = {};
    var s = ls(); if (!s) return mem;
    try { mem = JSON.parse(s.getItem(CKEY) || "{}") || {}; } catch (e) { mem = {}; }
    return mem;
  }
  function cacheSave() {
    var s = ls(); if (!s) return;
    var now = Date.now(), keys = Object.keys(mem).filter(function (k) { return now - mem[k].t < config.cacheTtlMs; });
    keys.sort(function (a, b) { return mem[b].t - mem[a].t; });
    var keep = {}; keys.slice(0, config.cacheMax).forEach(function (k) { keep[k] = 1; });
    Object.keys(mem).forEach(function (k) { if (!keep[k]) delete mem[k]; }); // prune in place: callers hold this object
    try { s.setItem(CKEY, JSON.stringify(mem)); } catch (e) { /* quota: memory cache still works */ }
  }
  function cached(key, fn) {
    var c = cacheLoad(), hit = c[key];
    if (hit && Date.now() - hit.t < config.cacheTtlMs) return Promise.resolve(hit.v);
    return fn().then(function (v) { c[key] = { t: Date.now(), v: v }; cacheSave(); return v; });
  }
  function clearCache() { if (mem) Object.keys(mem).forEach(function (k) { delete mem[k]; }); var s = ls(); if (s) try { s.removeItem(CKEY); s.removeItem("binraider.cache.v2"); } catch (e) {} }
  // 0.5 kept Discogs marketplace prices in the v2 cache: remove them on first run of 0.6.
  (function dropOldCache() { var s = ls(); if (s) try { s.removeItem("binraider.cache.v2"); } catch (e) {} })();

  // ---------- Discogs rate limiter: rolling 60s window, waits rather than hitting 429 ----------
  var stamps = [];
  var limiterNow = function () { return Date.now(); };
  function throttle(authed) {
    var cap = authed ? 55 : 22, now = limiterNow();
    stamps = stamps.filter(function (t) { return now - t < 60000; });
    if (stamps.length < cap) { stamps.push(now); return Promise.resolve(0); }
    var wait = 60000 - (now - stamps[0]) + 50;
    return new Promise(function (res) { setTimeout(function () { res(throttle(authed)); }, wait); });
  }

  function discogsHeaders(token) {
    var h = {};
    if (token && token !== "proxy") h["Authorization"] = "Discogs token=" + token;
    return h;
  }
  // Discogs now asks for authentication on search and stats. When a keyless call is refused,
  // retry it through Bin Raider's server, which signs it with the server's Discogs token.
  function discogsGet(path, token) {
    if (!config.discogsCatalogue) return Promise.reject(DataError("http", "Discogs off")); // belt and braces: never call Discogs when off
    // Without the person's own token, go straight to the server: Discogs refuses keyless search, and the server sends the proper User-Agent.
    if (!token && config.proxyBase && config.discogsViaProxy) return discogsGet1(path, "proxy");
    return discogsGet1(path, token).catch(function (e) {
      if (e && e.kind === "auth" && !token && config.proxyBase && config.discogsViaProxy) return discogsGet1(path, "proxy");
      throw e;
    });
  }
  function discogsGet1(path, token) {
    var url = (token === "proxy" ? config.proxyBase + "/discogs" : config.discogsBase) + path;
    return cached((token ? "a:" : "p:") + url, function () {
      // Calls to Bin Raider's server don't count against this phone's Discogs allowance (the server caches and limits itself).
      var wait = token === "proxy" ? Promise.resolve(0) : throttle(!!token);
      return wait.then(function () { return getJSON(url, discogsHeaders(token)); });
    });
  }

  // ---------- Discogs parsing ----------
  function splitTitle(t) {
    var i = String(t || "").indexOf(" - ");
    return i > 0 ? { artist: t.slice(0, i), album: t.slice(i + 3) } : { artist: "", album: String(t || "") };
  }
  function formatText(r) {
    var f = (r.formats && r.formats[0]) || null;
    var bits = [];
    if (f) {
      if (f.qty && Number(f.qty) > 1) bits.push(f.qty + "×" + (f.name || "Vinyl"));
      (f.descriptions || []).forEach(function (d) { if (bits.indexOf(d) < 0) bits.push(d); });
      if (f.text) bits.push(f.text);
    } else (r.format || []).forEach(function (d) { if (d !== "Vinyl") bits.push(d); });
    return bits.join(", ");
  }
  // Catalogue fields only (CC0). No marketplace fields exist on the object, so no Discogs price can reach the deal maths.
  function parseRelease(r) {
    var t = splitTitle(r.title);
    var fmts = r.format || ((r.formats || []).map(function (f) { return f.name; }));
    return {
      src: "discogs", id: r.id, title: r.title, artist: t.artist, album: t.album,
      year: r.year ? String(r.year) : "", country: r.country || "", label: (r.label && r.label[0]) || "", catno: r.catno && r.catno !== "none" ? r.catno : "",
      format: formatText(r), formats: fmts, isVinyl: fmts.indexOf("Vinyl") >= 0,
      barcode: (r.barcode || []).filter(function (b) { return /\d{8,}/.test(String(b).replace(/\D/g, "")); }).slice(0, 3),
      url: "https://www.discogs.com/release/" + r.id
    };
  }

  // Versions of an album on Discogs, catalogue details only.
  function discogsSearch(query, token) {
    if (!config.discogsCatalogue) return Promise.resolve({ pressings: [], totalPressings: 0 });
    var path = "/database/search?type=release&format=Vinyl&per_page=10&q=" + encodeURIComponent(query);
    return discogsGet(path, token).then(function (d) {
      var all = ((d && d.results) || []).filter(function (r) { return r && r.id && r.type !== "master"; });
      var total = d && d.pagination ? d.pagination.items : all.length;
      return { pressings: all.slice(0, 5).map(parseRelease), totalPressings: total };
    });
  }

  // ---------- MusicBrainz (CC0 core data) ----------
  // One call at a time, at least mbGapMs apart, from this device.
  var mbQueue = Promise.resolve(), mbLast = 0;
  var mbNow = function () { return Date.now(); };
  function mbSlot() {
    var p = mbQueue.then(function () {
      var wait = Math.max(0, mbLast + config.mbGapMs - mbNow());
      return new Promise(function (res) { setTimeout(function () { mbLast = mbNow(); res(); }, wait); });
    });
    mbQueue = p.catch(function () {});
    return p;
  }
  function mbGet(path) {
    var direct = config.mbBase + path, viaProxy = !!(config.proxyBase && config.mbViaProxy && !isNative());
    var url = viaProxy ? config.proxyBase.replace(/\/$/, "") + "/mb" + path : direct;
    return cached("mb:" + direct, function () {
      function once(u) { return mbSlot().then(function () { return getJSON(u, { "Accept": "application/json" }); }); }
      function tag(e) { if (e && !e.source) e.source = "MusicBrainz"; throw e; }
      var first = viaProxy
        ? once(url).catch(function (e) { if (e && (e.kind === "http" || e.kind === "network")) return once(direct); throw e; }) // route not deployed yet
        : once(url);
      // MusicBrainz answers 503 when it is busy or we are too quick: wait, then one retry only.
      return first.catch(function (e) {
        if (e && e.kind === "busy") return new Promise(function (r) { setTimeout(r, 2000); }).then(function () { return once(direct); });
        throw e;
      }).catch(tag);
    });
  }
  function mbArtist(ac) { return (ac || []).map(function (a) { return (a.name || (a.artist && a.artist.name) || "") + (a.joinphrase || ""); }).join("").trim(); }
  function parseMbRelease(r) {
    var media = (r.media || []).map(function (m) { return m.format || ""; }).filter(Boolean);
    var li = (r["label-info"] || []).filter(function (l) { return l && (l["catalog-number"] || l.label); });
    var cat = li.map(function (l) { return l["catalog-number"]; }).filter(function (c) { return c && c !== "[none]" && c.replace(/\D/g, "") !== String(r.barcode || ""); })[0] || "";
    var lab = li.map(function (l) { return l.label && l.label.name; }).filter(Boolean)[0] || "";
    var counts = {}; media.forEach(function (m) { counts[m] = (counts[m] || 0) + 1; });
    var fmt = Object.keys(counts).map(function (m) { return (counts[m] > 1 ? counts[m] + "×" : "") + m; }).join(" + ");
    var rg = r["release-group"] || {};
    return {
      src: "musicbrainz", id: r.id, title: r.title || "", artist: mbArtist(r["artist-credit"]), album: r.title || "",
      year: (String(r.date || "").match(/^\d{4}/) || [""])[0], country: r.country || "", label: lab, catno: cat,
      format: fmt, formats: media, isVinyl: media.some(function (m) { return /vinyl/i.test(m); }) || (!media.length && false),
      barcode: r.barcode ? [r.barcode] : [], status: r.status || "", groupId: rg.id || null, type: rg["primary-type"] || "",
      url: "https://musicbrainz.org/release/" + r.id,
      art: config.caaBase + "/release/" + r.id + "/front-250", artGroup: rg.id ? config.caaBase + "/release-group/" + rg.id + "/front-250" : null
    };
  }
  function luceneQuote(s) { return '"' + String(s).replace(/["\\]/g, " ") + '"'; }
  function mbReleases(query) {
    return mbGet("/release?fmt=json&limit=25&query=" + encodeURIComponent(query)).then(function (d) { return ((d && d.releases) || []).map(parseMbRelease); });
  }

  // Album name, artist, year and a sleeve picture for a free-text search (MusicBrainz release group + Cover Art Archive).
  // Every word typed must be in the artist or the album title; then we take the group whose artist and title split
  // the words exactly ("Fleetwood Mac" + "Rumours"), so tributes and box sets don't win.
  function mbGroupQuery(q) {
    var w = words(q).filter(function (x, i, all) { return !STOPWORDS[x] && all.indexOf(x) === i; }).slice(0, 8);
    if (!w.length) return null;
    return w.map(function (x) { return "(artist:" + x + " OR releasegroup:" + x + ")"; }).join(" AND ") + " AND primarytype:album";
  }
  function pickGroup(groups, q) {
    var qw = words(q).filter(function (w) { return !STOPWORDS[w]; });
    var best = null, rank = 0;
    (groups || []).forEach(function (g) {
      var artist = mbArtist(g["artist-credit"]), artW = words(artist).filter(function (w) { return !STOPWORDS[w]; });
      if (!artW.length || !artW.every(function (w) { return qw.indexOf(w) >= 0; })) return; // the artist must be one you typed
      var aw = words(g.title).filter(function (w) { return !STOPWORDS[w]; });
      var rest = qw.filter(function (w) { return artW.indexOf(w) < 0; });
      var ok = rest.length > 0 && aw.length > 0 && aw.every(function (w) { return qw.indexOf(w) >= 0; }) && rest.every(function (w) { return aw.indexOf(w) >= 0; });
      var exact = ok && aw.every(function (w) { return rest.indexOf(w) >= 0; });
      var r = exact ? 3 : ok ? 2 : 1;
      if (r > rank) { rank = r; best = { g: g, artist: artist, albumOk: ok }; }
    });
    return best;
  }
  function albumArt(q) {
    var query = config.mbBase && mbGroupQuery(q);
    if (!query) return Promise.resolve(null);
    return mbGet("/release-group?fmt=json&limit=10&query=" + encodeURIComponent(query)).then(function (d) {
      var groups = (d && d["release-groups"]) || [];
      var p = pickGroup(groups, q);
      if (!p) return groups[0] ? { art: null, name: [mbArtist(groups[0]["artist-credit"]), groups[0].title].filter(Boolean).join(" "), artist: null, album: null, year: null } : null;
      var r = p.g, album = String(r.title || "").trim();
      var ym = String(r["first-release-date"] || "").match(/^(19|20)\d\d/);
      return { art: p.albumOk ? config.caaBase + "/release-group/" + r.id + "/front-250" : null,
        mbUrl: p.albumOk ? "https://musicbrainz.org/release-group/" + r.id : null,
        name: [p.artist, album].filter(Boolean).join(" "), artist: p.artist, album: p.albumOk ? album : null, year: p.albumOk && ym ? ym[0] : null };
    }).catch(function () { return null; });
  }

  // ---------- scan: barcode or catalogue number -> releases ----------
  // MusicBrainz first. Discogs (CC0 catalogue data, through the listings server) only when MusicBrainz has nothing.
  function sortReleases(list) {
    return list.sort(function (a, b) { return (b.isVinyl - a.isVinyl) || ((a.year || "9999") < (b.year || "9999") ? -1 : (a.year || "9999") > (b.year || "9999") ? 1 : 0); });
  }
  function discogsLookup(code, token) {
    if (!config.discogsCatalogue) return Promise.resolve([]);
    var path = code.kind === "barcode" ? "/database/search?type=release&per_page=25&barcode=" + encodeURIComponent(code.display)
      : "/database/search?type=release&format=Vinyl&per_page=25&catno=" + encodeURIComponent(code.catno);
    return discogsGet(path, token || null).then(function (d) { return ((d && d.results) || []).filter(function (r) { return r && r.id && r.type !== "master"; }).map(parseRelease); });
  }
  function lookupCode(code, opts) {
    opts = opts || {};
    if (!code || (code.kind !== "barcode" && code.kind !== "catno")) return Promise.reject(DataError("http", "bad code"));
    var q = code.kind === "barcode" ? code.searchCodes.map(function (c) { return "barcode:" + c; }).join(" OR ")
      : "catno:" + luceneQuote(code.catno) + (code.key !== code.catno ? " OR catno:" + luceneQuote(code.key) : "");
    var mbError = null;
    return mbReleases(q).catch(function (e) { mbError = e; return []; }).then(function (mb) {
      if (code.kind === "catno") mb = mb.filter(function (r) { return Scan().catKey(r.catno) === code.key || r.isVinyl; });
      if (mb.length) return { code: code, source: "musicbrainz", releases: sortReleases(mb) };
      return discogsLookup(code, opts.discogsToken).then(function (dg) {
        if (!dg.length && mbError) throw mbError; // "not found" would be wrong when MusicBrainz didn't answer
        return { code: code, source: dg.length ? "discogs" : null, releases: sortReleases(dg) };
      }, function (e) { if (mbError) throw mbError; e.source = "Discogs"; throw e; });
    });
  }
  function Scan() { return root.BRScan || (typeof require !== "undefined" ? require("./scan.js") : null); }

  // ---------- eBay Browse ----------
  // With proxyBase set, the Bin Raider listings server mints eBay tokens itself, so no user token is needed.
  function ebayAvailable(keys) { return !!config.proxyBase || (!!(keys && keys.ebayToken) && isNative()); }
  function ebayListings(query, token, opts) {
    var filters = ["deliveryCountry:GB", "priceCurrency:GBP"];
    if (opts && opts.uk) filters.push("itemLocationCountry:GB");
    if (opts && opts.max) filters.push("price:[.." + Math.floor(opts.max) + "]");
    if (opts && opts.bin) filters.push("buyingOptions:{FIXED_PRICE}");
    if (opts && opts.cond === "new") filters.push("conditions:{NEW}");
    else if (opts && opts.cond === "used") filters.push("conditions:{USED}");
    var viaProxy = !!config.proxyBase && !(token && isNative());
    var base = viaProxy ? config.proxyBase.replace(/\/$/, "") : config.ebayBase;
    // GTIN search finds listings eBay has matched to that exact barcode (Browse item_summary/search ?gtin=).
    var url = base + "/buy/browse/v1/item_summary/search?category_ids=176985&limit=50&sort=price&" +
      (opts && opts.gtin ? "gtin=" + encodeURIComponent(opts.gtin) : "q=" + encodeURIComponent(query)) + "&filter=" + encodeURIComponent(filters.join(","));
    var h = viaProxy ? {} : { "Authorization": "Bearer " + token, "X-EBAY-C-MARKETPLACE-ID": "EBAY_GB", "X-EBAY-C-ENDUSERCTX": "contextualLocation=country%3DGB" };
    return getJSON(url, h).then(function (d) { return parseEbay(d, opts && opts.aff); });
  }
  // What a UK buyer pays (checked against live eBay UK pages, 09/12/2026):
  // - price: the Browse API price already includes eBay's Buyer Protection fee for private (INDIVIDUAL) sellers
  //   (e.g. £20 listing -> API £21.50 = £20 + £0.10 + 7%), so nothing is added here. Business sellers pay no such fee.
  // - postage: only a FIXED shippingCost is a known UK delivery price. CALCULATED (depends on postcode) or missing postage
  //   is "postage not shown": the copy stays in the list but gets no all-in total, no verdict, and never counts as cheapest
  //   or towards the usual price. Collection-only listings don't appear at all (deliveryCountry:GB).
  // - sellers outside the UK: eBay may add import fees / VAT at checkout and the search API doesn't return them,
  //   so these are flagged and kept out of totals, verdicts, cheapest and usual price too.
  // - auctions without Buy It Now: the price is only the current bid, so the same rule applies.
  function ukPostage(opts) {
    var best = null, type = null;
    (opts || []).forEach(function (o) {
      if (!type && o && o.shippingCostType) type = o.shippingCostType;
      if (!o || o.shippingCostType !== "FIXED" || !o.shippingCost || o.shippingCost.value == null) return;
      var v = parseFloat(o.shippingCost.value);
      if (isFinite(v) && (best == null || v < best)) { best = v; type = "FIXED"; }
    });
    return { cost: best, type: type };
  }
  function parseEbay(d, aff) {
    var items = (d && d.itemSummaries) || [];
    return items.map(function (it) {
      var buying = it.buyingOptions || [];
      var auction = buying.indexOf("AUCTION") >= 0 && buying.indexOf("FIXED_PRICE") < 0;
      var pv = auction && it.currentBidPrice ? it.currentBidPrice : it.price;
      var price = pv ? parseFloat(pv.value) : NaN;
      var post = ukPostage(it.shippingOptions);
      var country = it.itemLocation && it.itemLocation.country ? String(it.itemLocation.country).toUpperCase() : "";
      var abroad = !!country && country !== "GB";
      var known = post.cost != null;
      return {
        id: it.itemId, source: "eBay UK", title: it.title, conditionText: it.condition || "",
        price: price, postage: post.cost, postageKnown: known, postageType: post.type,
        country: country, abroad: abroad, auction: auction,
        converted: !!(pv && pv.convertedFromCurrency), sellerType: it.seller && it.seller.sellerAccountType || null,
        allIn: known && !abroad && !auction, // true only when price + postage is everything a UK buyer pays
        thumb: it.image && it.image.imageUrl,
        location: it.itemLocation ? (it.itemLocation.city || it.itemLocation.country || "") : "",
        url: Sites.affiliate(it.itemAffiliateWebUrl || it.itemWebUrl, aff)
      };
    }).filter(function (x) { return isFinite(x.price); });
  }
  // eBay UK Buyer Protection fee on private-seller items (pages.ebay.co.uk/buyerprotection): £0.10 + 7% of the first £20,
  // 4% of £20-£300, 2% of £300-£4,000. Not added to prices (the API price already carries it); kept to document and test that.
  function buyerProtectionFee(p) {
    if (!(p > 0)) return 0;
    var f = 0.10 + 0.07 * Math.min(p, 20) + 0.04 * Math.max(0, Math.min(p, 300) - 20) + 0.02 * Math.max(0, Math.min(p, 4000) - 300);
    return Math.round(f * 100) / 100;
  }

  // ---------- relevance ----------
  // eBay's keyword search returns loose matches (another artist's LP, fridge magnets, press cuttings).
  // Keep a listing only when its title carries at least three quarters of the words you searched for and it isn't merch.
  var STOPWORDS = { the: 1, and: 1, of: 1, a: 1, an: 1, "in": 1, on: 1, at: 1, to: 1, lp: 1, vinyl: 1, record: 1, album: 1, by: 1 };
  var NOT_RECORD = /\b(fridge magnet|magnet|t-?shirt|hoodie|sweatshirt|badge|mug|keyring|key ring|slipmat|canvas|framed|clipping|ephemera|tour programme|songbook|sheet music|tote bag|clocks?|upcycled|coasters?|bowl|wall holder|display frame|display stand)\b/i;
  function words(s) {
    return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['\u2019]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  }
  function relevant(title, query) {
    if (NOT_RECORD.test(title || "")) return false;
    var want = words(query).filter(function (w, i, all) { return !STOPWORDS[w] && w.length > 1 && all.indexOf(w) === i; });
    if (!want.length) return true;
    var have = {}; words(title).forEach(function (w) { have[w] = 1; if (w.length > 3 && w.slice(-1) === "s") have[w.slice(0, -1)] = 1; });
    var hits = want.filter(function (w) { return have[w] || (w.length > 3 && w.slice(-1) === "s" && have[w.slice(0, -1)]); }).length;
    return hits >= Math.max(1, Math.ceil(want.length * 0.75));
  }

  // ---------- market value ----------
  var NOT_LP = /(\b7 ?["\u201d\u2033]|\b7 ?(inch|in)\b|\bsingle\b|\b45\b|\b45 ?rpm\b|\bcd\b|cassette|\btape\b)/i;
  // Median total (price + postage) of LP copies on eBay UK right now. Skips singles, CDs, cassettes.
  // Only all-in copies count (known UK postage, UK seller, not a live auction bid), so the usual price is on the same basis as the totals.
  function marketValue(ebay) {
    if (!ebay || ebay.length < 3) return null;
    var t = ebay.filter(function (l) { return !NOT_LP.test(l.title) && l.allIn !== false; })
      .map(function (l) { return l.price + (l.postage || 0); }).sort(function (a, b) { return a - b; });
    if (t.length < 3) return null;
    var m = t.length % 2 ? t[(t.length - 1) / 2] : (t[t.length / 2 - 1] + t[t.length / 2]) / 2;
    return { value: Math.round(m * 100) / 100, count: t.length, low: t[0], high: t[t.length - 1] };
  }

  // Compare mode: the delivered prices of real UK all-in LP copies, low to high. Facts only, no average.
  function deliveredRange(ebay) {
    var t = (ebay || []).filter(function (l) { return l.allIn && !NOT_LP.test(l.title || ""); })
      .map(function (l) { return Math.round((l.price + (l.postage || 0)) * 100) / 100; }).sort(function (a, b) { return a - b; });
    if (!t.length) return null;
    return { count: t.length, low: t[0], high: t[t.length - 1] };
  }

  // Cheapest copy delivered: eBay UK all-in copies only (Discogs prices are not used, see the top of this file).
  function bestDelivered(e) {
    return e && isFinite(e.total) && e.allIn !== false ? { total: e.total, source: "eBay UK", url: e.url, est: false } : null;
  }

  // eBay rows: all-in totals, and (usual mode only) verdicts against the usual price (same rules as 0.5).
  // Compare mode gives no listing a score, verdict or reference.
  function scoreEbay(ebay, market) {
    ebay.forEach(function (l) {
      // total: the all-in price when allIn; otherwise only what's known so far (used for sorting and the max filter, never shown as a total)
      l.total = Math.round((l.price + (l.postage || 0)) * 100) / 100;
      l.reference = market ? market.value : null;
      if (!usualMode()) { l.score = null; l.verdict = Deal.verdict(null); }
      else if (l.allIn) { var ev = Deal.evaluate({ price: l.price, postage: l.postage, reference: l.reference, grade: "VG+" }); l.score = ev.score; l.verdict = ev.verdict; }
      else { l.score = null; l.verdict = Deal.verdict(null); }
    });
    // all-in copies first (cheapest first), then the ones whose full price isn't known
    ebay.sort(function (a, b) { return (a.allIn === b.allIn ? 0 : a.allIn ? -1 : 1) || a.total - b.total; });
    return ebay;
  }

  // ---------- search ----------
  // opts: { keys: {discogsToken, ebayToken}, aff, uk, max }
  function search(query, opts) {
    opts = opts || {};
    var q = String(query || "").trim();
    var keys = opts.keys || {};
    var notes = [];
    var dTok = keys.discogsToken || null;
    var discogsError = null;
    var pDiscogs = discogsSearch(q, dTok).catch(function (e) { discogsError = e; return { pressings: [], totalPressings: 0 }; });
    var pEbay = Promise.resolve(null);
    var ebayFailed = false, ebayErr = null;
    if (ebayAvailable(keys)) pEbay = ebayListings(q, keys.ebayToken, opts).catch(function (e) { ebayFailed = true; ebayErr = e; notes.push("eBay: " + (e.kind === "auth" ? "token expired or invalid; add a fresh one in Settings." : "couldn't load (" + (e.status || e.kind) + ").")); return []; });
    else if (keys.ebayToken) notes.push("eBay live prices work in the Android app. On the web, tap eBay below to search it now.");
    var pArt = albumArt(q);
    return Promise.all([pDiscogs, pEbay, pArt]).then(function (r) {
      var d = r[0], ebay = r[1], artInfo = r[2] || {}, art = artInfo.art || null;
      // Prices come from eBay only. When eBay can't answer and Discogs can't either, report the error.
      if (discogsError && (!ebay || ebayFailed)) throw discogsError;
      // Discogs off (0.6.1 default): eBay is the only source, so being offline or told to slow down is shown as an error state.
      if (!config.discogsCatalogue && ebayFailed && ebayErr && (ebayErr.kind === "offline" || ebayErr.kind === "rate")) { if (!ebayErr.source) ebayErr.source = "eBay UK"; throw ebayErr; }
      var ebayRaw = ebay ? ebay.length : 0;
      if (ebay) ebay = ebay.filter(function (l) { return relevant(l.title, q); });
      if (ebay && opts.cond === "new") ebay = ebay.filter(function (l) { return !/used|pre-owned/i.test(l.conditionText); });
      if (ebay && opts.cond === "used") ebay = ebay.filter(function (l) { return !/^new/i.test(l.conditionText); });
      var market = usualMode() ? marketValue(ebay) : null;
      if (ebay) ebay = scoreEbay(ebay.filter(function (l) { return !NOT_LP.test(l.title); }), market);
      // Max price is a delivered price for the live list (eBay's own filter only looks at the item price).
      var overMax = 0, overMaxFrom = null;
      if (ebay && opts.max > 0) { var kept = ebay.filter(function (l) { return l.total <= opts.max; }); overMax = ebay.length - kept.length; if (overMax && !kept.length) { var fa = ebay.filter(function (l) { return l.allIn; })[0]; overMaxFrom = fa ? fa.total : null; } ebay = kept; }
      var firstAllIn = ebay ? ebay.filter(function (l) { return l.allIn; })[0] || null : null;
      if (firstAllIn) firstAllIn.cheapest = true;
      return {
        source: "ebay", query: q, priceMode: config.priceMode, range: ebay ? deliveredRange(ebay) : null, authed: !!dTok, best: bestDelivered(firstAllIn), discogsError: discogsError ? (discogsError.kind || "error") : null,
        pressings: d.pressings, totalPressings: d.totalPressings,
        art: art, artUrl: artInfo.mbUrl || null, market: market, suggest: artInfo.name || null,
        artist: artInfo.artist || null, album: artInfo.album || null, year: artInfo.year || null,
        ebay: ebay, ebayStatus: ebayFailed ? "error" : ebay ? "live" : (keys.ebayToken ? "needs-app" : "soon"), ebayError: ebayErr ? ebayErr.kind : null,
        ebayDropped: ebay ? ebayRaw - ebay.length - overMax : 0, overMax: overMax, overMaxFrom: overMaxFrom,
        notes: notes
      };
    });
  }

  // ---------- scan: live eBay UK prices for one release ----------
  // Two Browse calls at most: GTIN (when there's a barcode) and artist + album keywords. Same all-in rules as search.
  function checkRelease(rel, opts) {
    opts = opts || {};
    var keys = opts.keys || {};
    var Sc = Scan();
    var album = String(rel.album || rel.title || "").replace(/\s*[([][^)\]]*[)\]]\s*$/, "").trim();
    var q = [rel.artist, album].filter(Boolean).join(" ").trim();
    if (!ebayAvailable(keys)) return Promise.resolve({ query: q, ebay: null, ebayStatus: keys.ebayToken ? "needs-app" : "soon", market: null, asks: null, range: null, cheapest: null, priceMode: config.priceMode });
    var gtin = rel.gtin || (rel.barcode && rel.barcode[0] ? String(rel.barcode[0]).replace(/\D/g, "") : null);
    var eo = { aff: opts.aff, uk: opts.uk };
    var lp = !/7"|7 inch|\bsingle\b/i.test(rel.format || "");
    var failed = 0, err = null;
    function grab(p) { return p.catch(function (e) { failed++; err = e; return []; }); }
    var jobs = [q ? grab(ebayListings(q, keys.ebayToken, eo)) : Promise.resolve([]),
      gtin && /^\d{12,13}$/.test(gtin) ? grab(ebayListings("", keys.ebayToken, Object.assign({ gtin: gtin.length === 12 ? "0" + gtin : gtin }, eo))) : Promise.resolve(null)];
    return Promise.all(jobs).then(function (r) {
      var kw = r[0] || [], byGtin = r[1];
      if (failed && failed === (byGtin ? 2 : 1)) throw err;
      var seen = {}, out = [], raw = kw.length + (byGtin ? byGtin.length : 0);
      (byGtin || []).forEach(function (l) { if (!NOT_RECORD.test(l.title) && !seen[l.id]) { seen[l.id] = 1; l.gtinMatch = true; out.push(l); } });
      kw.forEach(function (l) { if (!seen[l.id] && relevant(l.title, q)) { seen[l.id] = 1; out.push(l); } });
      if (lp) out = out.filter(function (l) { return !NOT_LP.test(l.title); });
      out.forEach(function (l) { l.catnoMatch = !!(rel.catno && Sc.titleHasCatno(l.title, rel.catno)); });
      var market = usualMode() ? marketValue(out) : null;
      scoreEbay(out, market);
      var cheap = out.filter(function (l) { return l.allIn; })[0] || null;
      if (cheap) cheap.cheapest = true;
      return { query: q, ebay: out, ebayStatus: "live", priceMode: config.priceMode, market: market,
        // the "Thinking of selling one?" asking range is a usual-mode extra only (it reads as a selling-price hint)
        asks: usualMode() ? Sc.askRange(out) : null,
        range: deliveredRange(out), cheapest: cheap ? { total: cheap.total, url: cheap.url, title: cheap.title, price: cheap.price, postage: cheap.postage } : null, dropped: raw - out.length, gtinUsed: !!byGtin,
        exact: out.filter(function (l) { return l.gtinMatch || l.catnoMatch; }).length };
    });
  }

  var api = {
    config: config, albumArt: albumArt, search: search, getJSON: getJSON, friendly: friendly, clearCache: clearCache,
    lookupCode: lookupCode, checkRelease: checkRelease, parseMbRelease: parseMbRelease, mbGet: mbGet, mbGroupQuery: mbGroupQuery, pickGroup: pickGroup,
    parseRelease: parseRelease, parseEbay: parseEbay, buyerProtectionFee: buyerProtectionFee, ukPostage: ukPostage, marketValue: marketValue, deliveredRange: deliveredRange, bestDelivered: bestDelivered, formatText: formatText, relevant: relevant, words: words,
    _resetLimiter: function (nowFn) { stamps = []; if (nowFn) limiterNow = nowFn; mbLast = 0; mbQueue = Promise.resolve(); }
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BRData = api;
})(typeof window !== "undefined" ? window : globalThis);
