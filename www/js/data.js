/* Bin Raider - price data layer. Official APIs only, never scrapes.
   Discogs (default, no key needed): database search for vinyl releases, then marketplace stats
   (lowest listed price in GBP + number for sale) for the top few pressings.
   With an optional Discogs personal token: also the Discogs suggested VG+ price per release.
   eBay Browse API: only when an eBay token is set. Browsers block it (no CORS), so on the web it
   needs config.proxyBase; the Android app calls it natively through CapacitorHttp.
   Vinted and Facebook have no public API, so they stay as links. */
(function (root) {
  var Deal = root.BRDeal || (typeof require !== "undefined" ? require("./deal.js") : null);
  var Sites = root.BRSites || (typeof require !== "undefined" ? require("./sites.js") : null);

  var config = {
    version: "0.5.0",
    userAgent: "BinRaider/0.5 +https://bin-raider.github.io/bin-raider/",
    discogsBase: "https://api.discogs.com",
    ebayBase: "https://api.ebay.com",
    // Optional. eBay Browse does not allow browser CORS, so the PWA needs a small proxy that forwards
    // GET {proxyBase}/buy/browse/v1/... to https://api.ebay.com/buy/browse/v1/... with the same headers.
    // Leave blank: the Android app calls eBay directly, and the web app shows eBay as a link only.
    proxyBase: "https://bin-raider-listings.pennyfar.workers.dev",
    // Typical UK tracked postage for one LP from a Discogs seller. Discogs' API gives item price only,
    // so we add this estimate and label it "est." (assumption, check against real seller rates).
    discogsPostEst: 4.5,
    artBase: "https://itunes.apple.com/search",
    discogsViaProxy: true,
    statsPerSearch: 5,        // marketplace/stats calls per search (Discogs allows ~25/min without a token)
    cacheTtlMs: 60 * 60 * 1000,
    cacheMax: 300
  };

  // ---------- errors ----------
  function DataError(kind, message, extra) {
    var e = new Error(message); e.kind = kind; // kind: offline | rate | network | http | auth
    if (extra) for (var k in extra) e[k] = extra[k];
    return e;
  }
  function friendly(e) {
    if (!e) return "Something went wrong.";
    if (e.kind === "offline") return "You're offline. Prices need a connection; the shop links below will open when you're back online.";
    if (e.kind === "rate") return "Discogs is asking us to slow down. Try again in " + (e.retryAfter || 60) + " seconds.";
    if (e.kind === "auth") return "Discogs didn't accept your token. Check it in Settings, or clear it to search without one.";
    if (e.kind === "network") return "Couldn't reach Discogs just now. It may be busy; try again in a minute.";
    return "Discogs returned an error (" + (e.status || e.message) + "). Try again shortly.";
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
    if (status === 401 || status === 403) throw DataError("auth", "HTTP " + status, { status: status });
    if (status >= 400) throw DataError("http", "HTTP " + status, { status: status });
    return body();
  }

  // ---------- cache (memory + localStorage, 1h) ----------
  var CKEY = "binraider.cache.v2";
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
  function clearCache() { if (mem) Object.keys(mem).forEach(function (k) { delete mem[k]; }); var s = ls(); if (s) try { s.removeItem(CKEY); } catch (e) {} }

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
  function parseRelease(r) {
    var t = splitTitle(r.title);
    var img = r.thumb || r.cover_image || "";
    if (/spacer\.gif$/.test(img)) img = "";
    return {
      id: r.id, title: r.title, artist: t.artist, album: t.album,
      year: r.year || "", country: r.country || "", label: (r.label && r.label[0]) || "", catno: r.catno || "",
      format: formatText(r), thumb: img,
      have: r.community ? r.community.have : null, want: r.community ? r.community.want : null,
      url: "https://www.discogs.com/release/" + r.id,
      marketUrl: "https://www.discogs.com/sell/release/" + r.id + "?currency=GBP",
      lowest: null, currency: null, forSale: null, suggestedVgPlus: null
    };
  }
  function applyStats(p, stats) {
    if (!stats) return p;
    if (stats.lowest_price && stats.lowest_price.value != null) { p.lowest = Math.round(stats.lowest_price.value * 100) / 100; p.currency = stats.lowest_price.currency || "GBP"; }
    if (stats.num_for_sale != null) p.forSale = stats.num_for_sale;
    return p;
  }
  function applySuggestion(p, sug) {
    var v = sug && sug["Very Good Plus (VG+)"];
    if (v && v.value != null) p.suggestedVgPlus = { value: Math.round(v.value * 100) / 100, currency: v.currency || "GBP" };
    return p;
  }

  // Run promise-returning tasks with limited concurrency, keeping order.
  function pool(items, limit, fn) {
    var out = new Array(items.length), i = 0;
    function next() { if (i >= items.length) return Promise.resolve(); var k = i++; return fn(items[k], k).then(function (v) { out[k] = v; return next(); }); }
    var runners = []; for (var n = 0; n < Math.min(limit, items.length); n++) runners.push(next());
    return Promise.all(runners).then(function () { return out; });
  }

  // token: the user's own Discogs token or null (search + stats go direct, so each phone keeps its own rate limit).
  // sugToken: who asks for suggested prices: the user's token, or "proxy" (Bin Raider's server holds one).
  function discogsSearch(query, token, sugToken) {
    if (sugToken === undefined) sugToken = token;
    var path = "/database/search?type=release&format=Vinyl&per_page=10&q=" + encodeURIComponent(query);
    return discogsGet(path, token).then(function (d) {
      var all = ((d && d.results) || []).filter(function (r) { return r && r.id && r.type !== "master"; });
      var total = d && d.pagination ? d.pagination.items : all.length;
      var top = all.slice(0, config.statsPerSearch).map(parseRelease);
      return pool(top, 2, function (p) {
        var jobs = [discogsGet("/marketplace/stats/" + p.id + "?curr_abbr=GBP", token).then(function (s) { applyStats(p, s); }, function (e) { if (e.kind === "rate" || e.kind === "offline") throw e; p.statsError = true; })];
        if (sugToken) jobs.push(discogsGet("/marketplace/price_suggestions/" + p.id, sugToken).then(function (s) { applySuggestion(p, s); }, function (e) { if (e.kind === "rate" || e.kind === "offline") throw e; }));
        return Promise.all(jobs).then(function () { return p; });
      }).then(function (pressings) { return { pressings: pressings, totalPressings: total }; });
    });
  }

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
    var url = base + "/buy/browse/v1/item_summary/search?category_ids=176985&limit=50&sort=price&q=" +
      encodeURIComponent(query) + "&filter=" + encodeURIComponent(filters.join(","));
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

  // ---------- album artwork (Apple iTunes Search API: official, no key) ----------
  function albumArt(q) {
    if (!config.artBase) return Promise.resolve(null);
    var url = config.artBase + "?entity=album&country=GB&limit=1&term=" + encodeURIComponent(q);
    return getJSON(url, {}).then(function (d) {
      var r = d && d.results && d.results[0];
      if (!r) return null;
      // 300px is plenty for the thumbnail and keeps slow connections quick. The album name doubles as a spelling hint.
      // Only use the cover when Apple's artist is one you typed (it happily returns Adele "30" for "Elvis 30").
      var qw = words(q), artistOk = words(r.artistName).every(function (w) { return STOPWORDS[w] || qw.indexOf(w) >= 0; });
      // The album title is only used as a heading when you typed it too (typing "Oasis" shouldn't title the page after one album).
      var album = String(r.collectionName || "").replace(/\s*[([][^)\]]*[)\]]\s*$/g, "").replace(/\s*-\s*(single|ep)$/i, "").trim();
      var aw = words(album).filter(function (w) { return !STOPWORDS[w]; });
      var artW = words(r.artistName), rest = qw.filter(function (w) { return !STOPWORDS[w] && artW.indexOf(w) < 0; });
      var albumOk = artistOk && aw.length > 0 && aw.every(function (w) { return qw.indexOf(w) >= 0; }) && rest.every(function (w) { return aw.indexOf(w) >= 0; });
      var ym = String(r.releaseDate || "").match(/\b(19|20)\d\d\b/), year = ym ? ym[0] : "";
      return { art: artistOk && r.artworkUrl100 ? r.artworkUrl100.replace("100x100bb", "300x300bb") : null, name: [r.artistName, r.collectionName].filter(Boolean).join(" "),
        artist: artistOk ? r.artistName : null, album: albumOk ? album : null, year: albumOk && /^\d{4}$/.test(year) ? year : null };
    }).catch(function () { return null; });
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

  // Cheapest copy delivered across Discogs (price + postage estimate) and eBay UK (real postage).
  function bestDelivered(d, e) {
    var a = d && d.total != null ? { total: d.total, source: "Discogs", url: d.marketUrl, est: true } : null;
    var b = e && isFinite(e.total) && e.allIn !== false ? { total: e.total, source: "eBay UK", url: e.url, est: false } : null;
    if (a && b) return b.total <= a.total ? b : a;
    return a || b;
  }

  // ---------- search ----------
  // opts: { keys: {discogsToken, ebayToken}, aff, uk, max }
  function search(query, opts) {
    opts = opts || {};
    var q = String(query || "").trim();
    var keys = opts.keys || {};
    var notes = [];
    // Search and stats go straight to Discogs (no key). Suggested prices come from Bin Raider's server,
    // which holds a Discogs token; if it has none yet, that call fails quietly and scores fall back to the going rate.
    var dTok = keys.discogsToken || null;
    var sugTok = dTok || (config.proxyBase && config.discogsViaProxy ? "proxy" : null);
    var discogsError = null;
    var pDiscogs = discogsSearch(q, dTok, sugTok).catch(function (e) { discogsError = e; return { pressings: [], totalPressings: 0 }; });
    var pEbay = Promise.resolve(null);
    var ebayFailed = false;
    if (ebayAvailable(keys)) pEbay = ebayListings(q, keys.ebayToken, opts).catch(function (e) { ebayFailed = true; notes.push("eBay: " + (e.kind === "auth" ? "token expired or invalid; add a fresh one in Settings." : "couldn't load (" + (e.status || e.kind) + ").")); return []; });
    else if (keys.ebayToken) notes.push("eBay live prices work in the Android app. On the web, tap eBay below to search it now.");
    var pArt = albumArt(q);
    return Promise.all([pDiscogs, pEbay, pArt]).then(function (r) {
      var d = r[0], ebay = r[1], artInfo = r[2] || {}, art = artInfo.art || null;
      // Discogs down but eBay answered: show eBay (even an empty answer means "no matches", not an error).
      // Neither answered: raise Discogs' error.
      if (discogsError && (!ebay || ebayFailed)) throw discogsError;
      var ebayRaw = ebay ? ebay.length : 0;
      if (ebay) ebay = ebay.filter(function (l) { return relevant(l.title, q); });
      if (ebay && opts.cond === "new") ebay = ebay.filter(function (l) { return !/used|pre-owned/i.test(l.conditionText); });
      if (ebay && opts.cond === "used") ebay = ebay.filter(function (l) { return !/^new/i.test(l.conditionText); });
      var market = marketValue(ebay);
      if (ebay) ebay = ebay.filter(function (l) { return !NOT_LP.test(l.title); });
      var pressings = d.pressings.slice().sort(function (a, b) {
        var x = a.lowest == null ? Infinity : a.lowest, y = b.lowest == null ? Infinity : b.lowest;
        return x - y;
      });
      pressings.forEach(function (p) {
        if (!p.thumb && art) p.thumb = art;
        p.postEst = p.lowest != null ? config.discogsPostEst : null;
        p.total = p.lowest != null ? Math.round((p.lowest + config.discogsPostEst) * 100) / 100 : null;
        // Discogs' suggested price is for the record only, so add the same postage estimate to compare like with like.
        p.reference = p.suggestedVgPlus ? Math.round((p.suggestedVgPlus.value + config.discogsPostEst) * 100) / 100 : (market ? market.value : null);
        p.refSource = p.suggestedVgPlus ? "discogs" : (market ? "market" : null);
        if (p.lowest != null && p.reference) {
          var ev = Deal.evaluate({ price: p.lowest, postage: config.discogsPostEst, reference: p.reference, grade: "VG+" });
          p.score = ev.score; p.verdict = ev.verdict;
        } else { p.score = null; p.verdict = Deal.verdict(null); }
      });
      var priced = pressings.filter(function (p) { return p.lowest != null; });
      var forSale = pressings.reduce(function (s, p) { return s + (p.forSale || 0); }, 0);
      var refs = pressings.filter(function (p) { return p.reference; });
      if (ebay) ebay.forEach(function (l) {
        // total: the all-in price when allIn; otherwise only what's known so far (used for sorting and the max filter, never shown as a total)
        l.total = Math.round((l.price + (l.postage || 0)) * 100) / 100;
        var ref = market ? market.value : (refs.length ? refs[0].reference : null);
        if (!l.thumb && art) l.thumb = art;
        l.reference = ref;
        if (l.allIn) { var ev = Deal.evaluate({ price: l.price, postage: l.postage, reference: ref, grade: "VG+" }); l.score = ev.score; l.verdict = ev.verdict; }
        else { l.score = null; l.verdict = Deal.verdict(null); }
      });
      // all-in copies first (cheapest first), then the ones whose full price isn't known
      if (ebay) ebay.sort(function (a, b) { return (a.allIn === b.allIn ? 0 : a.allIn ? -1 : 1) || a.total - b.total; });
      // Max price is a delivered price for the live list (eBay's own filter only looks at the item price).
      var overMax = 0;
      var overMaxFrom = null;
      if (ebay && opts.max > 0) { var kept = ebay.filter(function (l) { return l.total <= opts.max; }); overMax = ebay.length - kept.length; if (overMax && !kept.length) { var fa = ebay.filter(function (l) { return l.allIn; })[0]; overMaxFrom = fa ? fa.total : null; } ebay = kept; }
      var firstAllIn = ebay ? ebay.filter(function (l) { return l.allIn; })[0] || null : null;
      pressings.forEach(function (p) { p.est = p.total != null; }); // Discogs totals use an estimated postage
      var best = bestDelivered(priced[0] || null, firstAllIn);
      return {
        source: "discogs", query: q, authed: !!dTok, best: best, discogsError: discogsError ? (discogsError.kind || "error") : null,
        pressings: pressings, totalPressings: d.totalPressings,
        cheapest: priced[0] || null, forSale: forSale, art: art, market: market, suggest: artInfo.name || null,
        artist: artInfo.artist || null, album: artInfo.album || null, year: artInfo.year || null,
        ebay: ebay, ebayStatus: ebayFailed ? "error" : ebay ? "live" : (keys.ebayToken ? "needs-app" : "soon"),
        ebayDropped: ebay ? ebayRaw - ebay.length - overMax : 0, overMax: overMax, overMaxFrom: overMaxFrom,
        notes: notes
      };
    });
  }

  var api = {
    config: config, albumArt: albumArt, search: search, getJSON: getJSON, friendly: friendly, clearCache: clearCache,
    parseRelease: parseRelease, applyStats: applyStats, applySuggestion: applySuggestion, parseEbay: parseEbay, buyerProtectionFee: buyerProtectionFee, ukPostage: ukPostage, marketValue: marketValue, bestDelivered: bestDelivered, formatText: formatText, relevant: relevant, words: words,
    _resetLimiter: function (nowFn) { stamps = []; if (nowFn) limiterNow = nowFn; }
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BRData = api;
})(typeof window !== "undefined" ? window : globalThis);
