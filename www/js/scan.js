/* Bin Raider 0.6 - scan helpers. Pure functions, no DOM and no network, so they can be unit tested in Node.
   Barcode and catalogue-number parsing, the in-shop check (0.6.1 compare mode: shop price vs the cheapest real UK copy;
   usual mode: Steal / Fair / Pass against the usual price), the eBay asking-price range,
   and the on-device "Scanned" history (with third-party data dropped after 6 hours, per the Discogs and eBay terms). */
(function (root) {
  var Deal = root.BRDeal || (typeof require !== "undefined" ? require("./deal.js") : null);

  // ---------- barcodes (GS1 check digit) ----------
  function digits(s) { return String(s == null ? "" : s).replace(/[\s\-.]/g, ""); }
  // GS1 mod-10: weights 3,1,3,1... from the right, excluding the check digit.
  function checkDigitOk(code) {
    if (!/^\d{8,14}$/.test(code)) return false;
    var sum = 0, n = code.length - 1;
    for (var i = 0; i < n; i++) { var d = +code.charAt(n - 1 - i); sum += i % 2 === 0 ? d * 3 : d; }
    return (10 - (sum % 10)) % 10 === +code.charAt(n);
  }
  // UPC-E (8 digits, number system 0 or 1) to UPC-A (12 digits).
  function upceToUpca(e) {
    if (!/^[01]\d{7}$/.test(e)) return null;
    var ns = e[0], m = e.slice(1, 7), c = e[7], x = m[5], body;
    if (x === "0" || x === "1" || x === "2") body = m.slice(0, 2) + x + "0000" + m.slice(2, 5);
    else if (x === "3") body = m.slice(0, 3) + "00000" + m.slice(3, 5);
    else if (x === "4") body = m.slice(0, 4) + "00000" + m[4];
    else body = m.slice(0, 5) + "0000" + x;
    var a = ns + body + c;
    return checkDigitOk(a) ? a : null;
  }

  // Catalogue numbers: "K 56344", "SHVL 804", "PCS 7027", "WBRLP 1", "7599-27313-1".
  var CAT_PREFIX = /^\s*(cat(alogue|alog)?\.?\s*(no\.?|number|#)?\s*:?\s*)/i;
  function normCatno(s) {
    return String(s == null ? "" : s).replace(CAT_PREFIX, "").replace(/[\u2010-\u2015]/g, "-").replace(/\s+/g, " ").trim().toUpperCase();
  }
  // Comparison key: letters and digits only, so "K-56344", "k 56344" and "K56344" match.
  function catKey(s) { return normCatno(s).replace(/[^A-Z0-9]/g, ""); }

  // What did the person scan or type?
  // { kind: "barcode", gtin13, upc (12 digits or null), display, searchCodes }
  // { kind: "catno", catno, key }
  // { kind: "invalid", reason, raw }  (a barcode-shaped number whose check digit is wrong, or nothing usable)
  function parseCode(input) {
    var raw = String(input == null ? "" : input).trim();
    if (!raw) return { kind: "invalid", reason: "empty", raw: raw };
    var d = digits(raw);
    if (/^\d+$/.test(d) && [8, 12, 13, 14].indexOf(d.length) >= 0) {
      var code = d;
      if (d.length === 14 && d[0] === "0") code = d.slice(1);
      if (code.length === 8 && !checkDigitOk(code)) { var a = upceToUpca(code); if (a) code = a; }
      if (checkDigitOk(code)) {
        var g13 = code.length === 12 ? "0" + code : code.length === 13 ? code : null;
        if (code.length === 8) return { kind: "barcode", gtin13: null, ean8: code, upc: null, display: code, searchCodes: [code] };
        if (!g13) return { kind: "invalid", reason: "checksum", raw: raw };
        var upc = g13[0] === "0" ? g13.slice(1) : null;
        return { kind: "barcode", gtin13: g13, upc: upc, display: upc || g13, searchCodes: upc ? [upc, g13] : [g13] };
      }
      if (d.length >= 12) return { kind: "invalid", reason: "checksum", raw: raw };
    }
    var cat = normCatno(raw);
    var key = catKey(cat);
    if (key.length >= 2 && key.length <= 25 && /\d/.test(key) && /^[A-Z0-9 .\/\-]+$/.test(cat)) return { kind: "catno", catno: cat, key: key };
    return { kind: "invalid", reason: /\d/.test(raw) ? "format" : "nodigits", raw: raw };
  }

  // The camera can misread one frame. Accept a code only when two reads in a row agree and the check digit is right.
  function confirmRead(prev, value) {
    var p = parseCode(value);
    if (p.kind !== "barcode") return { ok: false, last: null };
    if (prev && prev === p.display) return { ok: true, last: p.display, code: p };
    return { ok: false, last: p.display };
  }

  // Does an eBay listing title carry this catalogue number? (letters+digits, 4+ characters, so "1" never matches everything)
  function titleHasCatno(title, catno) {
    var k = catKey(catno); if (k.length < 4) return false;
    return String(title || "").toUpperCase().replace(/[^A-Z0-9]/g, "").indexOf(k) >= 0;
  }

  // ---------- "I'm holding this in a shop" ----------
  // The shop price has no postage. The usual price is what LP copies from UK sellers cost on eBay delivered,
  // so the comparison is: buy it here, or have one posted.
  var SHOP = { good: { key: "steal", label: "Steal" }, fair: { key: "fair", label: "Fair" }, over: { key: "pass", label: "Pass" } };
  function shopVerdict(price, usual, grade) {
    var r = Deal.evaluate({ price: price, postage: 0, reference: usual, grade: grade || "VG+" });
    if (!r.ok) return { ok: false, error: r.error };
    var v = r.score == null ? { key: "none", label: "Not enough copies to judge" } : SHOP[r.verdict.key];
    var steal = null, pass = null;
    if (r.adjustedReference) {
      // Scores are rounded, so find the exact penny edges of the bands rather than trusting a formula.
      var ref = r.adjustedReference, key = function (pence) { return Deal.verdict(Deal.score(pence / 100, ref)).key; };
      var p = Math.floor(ref * 100);
      while (p > 0 && key(p) !== "good") p--;
      while (key(p + 1) === "good") p++;
      steal = p / 100;
      var q = Math.floor(ref * 100);
      while (key(q + 1) !== "over") q++;
      pass = q / 100; // Pass above this
    }
    return { ok: true, total: r.total, usual: r.adjustedReference, score: r.score, verdict: v, diff: r.diff, pct: r.pct, stealBelow: steal, passAbove: pass };
  }

  // ---------- 0.6.1 compare mode: the shop price against the cheapest real UK copy ----------
  // No usual price, no model: one real listing (the cheapest all-in UK copy, postage included) and the shop price
  // (no postage in a shop). Within 10% over the cheapest counts as "about the same".
  var LEVEL_PCT = 10;
  function shopCompare(price, cheapest) {
    var p = Deal.num(price);
    if (!isFinite(p) || p < 0 || String(price == null ? "" : price).trim() === "") return { ok: false, error: "Enter the price." };
    var total = Math.round(p * 100) / 100;
    var c = cheapest && typeof cheapest === "object" ? cheapest.total : cheapest;
    if (!(c > 0)) return { ok: true, total: total, cheapest: null, verdict: { key: "none", label: "No UK copies online right now to compare with.", short: null } };
    var sp = Math.round(total * 100), cp = Math.round(c * 100), diff = Math.round(sp - cp) / 100;
    var v = sp <= cp ? { key: "below", label: "Cheaper than every UK eBay copy right now", short: "cheaper than online" }
      : sp * 100 <= cp * (100 + LEVEL_PCT) ? { key: "level", label: "About the same as the cheapest online", short: "about the same as online" }
      : { key: "above", label: "Cheaper online: from " + Deal.gbp(c) + " delivered", short: "cheaper online" };
    return { ok: true, total: total, cheapest: c, diff: diff, verdict: v };
  }

  // What similar copies are listed for on eBay UK right now (asking prices before postage, not sold prices).
  // Only UK all-in LP copies count, as for the usual price. Facts from the listings only: count, cheapest, dearest.
  function askRange(ebay) {
    var p = (ebay || []).filter(function (l) { return l.allIn; }).map(function (l) { return l.price; }).filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
    if (p.length < 3) return null;
    return { count: p.length, low: p[0], high: p[p.length - 1] };
  }

  // ---------- Scanned history (on this device only) ----------
  var SIX_HOURS = 6 * 3600000, KEEP = 30;
  // Discogs: "may not display ... Content more than six (6) hours older" and no caching beyond need.
  // eBay: listing data no more than 6 hours old. So after 6 hours an entry keeps only what the person typed
  // (the code and their shop price), plus MusicBrainz catalogue details (CC0). Prices and Discogs details go.
  function pruneScans(list, now) {
    now = now || Date.now();
    return (list || []).slice(0, KEEP).map(function (s) {
      if (!s || now - s.t <= SIX_HOURS || s.stale) return s;
      var o = { t: s.t, code: s.code, kind: s.kind, shopPrice: s.shopPrice, stale: true };
      if (s.src === "musicbrainz") { o.src = s.src; o.title = s.title; o.artist = s.artist; o.year = s.year; o.catno = s.catno; o.label = s.label; o.country = s.country; o.id = s.id; o.url = s.url; }
      return o;
    });
  }
  function addScan(list, entry, now) {
    now = now || Date.now();
    var e = {}; for (var k in entry) e[k] = entry[k]; e.t = now;
    var rest = (list || []).filter(function (s) { return !(s.code === e.code && (s.id || null) === (e.id || null)); });
    return pruneScans([e].concat(rest), now);
  }

  var api = { parseCode: parseCode, checkDigitOk: checkDigitOk, upceToUpca: upceToUpca, normCatno: normCatno, catKey: catKey, confirmRead: confirmRead,
    titleHasCatno: titleHasCatno, shopVerdict: shopVerdict, shopCompare: shopCompare, LEVEL_PCT: LEVEL_PCT, askRange: askRange, pruneScans: pruneScans, addScan: addScan, SIX_HOURS: SIX_HOURS, KEEP: KEEP };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BRScan = api;
})(typeof window !== "undefined" ? window : globalThis);
