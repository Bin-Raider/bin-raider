// Real-network check (no stubs): barcode -> MusicBrainz (Discogs only if MB has nothing) -> live eBay UK via the listings server.
// Run: node tests/real-lookups.js > tests/real-lookups-output.json
const Data = require("../www/js/data.js"), Scan = require("../www/js/scan.js");
const UA = Data.config.userAgent, realFetch = global.fetch, seen = [];
// Node can set User-Agent (like the Android app does through CapacitorHttp); a browser can't, hence the Worker route.
global.fetch = (url, o) => { o = o || {}; const h = Object.assign({}, o.headers || {}); if (/musicbrainz\.org|discogs/.test(url)) h["User-Agent"] = UA; seen.push(url.replace(/\?.*/, "")); return realFetch(url, Object.assign({}, o, { headers: h })); };
const CODES = (process.argv.slice(2).length ? process.argv.slice(2) : ["042282852212", "077778622819", "075992731324", "K 56344"]);
(async () => {
  const out = [];
  for (const raw of CODES) {
    const code = Scan.parseCode(raw), row = { input: raw, parsed: code.kind, at: new Date().toISOString() };
    try {
      const r = await Data.lookupCode(code, {});
      row.source = r.source; row.matches = r.releases.length; row.vinyl = r.releases.filter(x => x.isVinyl).length;
      row.releases = r.releases.slice(0, 4).map(x => [x.album || x.title, x.artist, x.year, x.country, x.label, x.catno, x.format].join(" | "));
      let rel = r.releases.find(x => x.isVinyl);
      if (!rel && r.releases[0]) { rel = Object.assign({}, r.releases[0], { barcode: [], format: "" }); row.note = "barcode is not vinyl (" + r.releases[0].formats.join("/") + "); checked vinyl by artist + album"; }
      if (rel) {
        const c = await Data.checkRelease(rel, { uk: true });
        row.ebayQuery = c.query; row.gtinUsed = c.gtinUsed; row.ebayCopies = c.ebay ? c.ebay.length : null; row.exactPressing = c.exact;
        row.usual = c.market ? c.market.value : null; row.usualFrom = c.market ? c.market.count : 0; row.asks = c.asks;
        if (c.market) { const shop = Math.round(c.market.value * 0.6); const v = Scan.shopVerdict(shop, c.market.value); row.example = "£" + shop + " in a shop -> " + v.verdict.label + " (Steal at £" + v.stealBelow + " or less, Pass above £" + v.passAbove + ")"; }
        row.cheapest = c.ebay && c.ebay.filter(l => l.allIn)[0] ? (l => "£" + l.total + " delivered: " + l.title)(c.ebay.filter(l => l.allIn)[0]) : null;
      }
    } catch (e) { row.error = (e.kind || "") + " " + (e.message || e); }
    out.push(row); await new Promise(r => setTimeout(r, 1500));
  }
  out.push({ hostsCalled: [...new Set(seen.map(u => new URL(u).host + new URL(u).pathname.split("/").slice(0, 3).join("/")))] });
  console.log(JSON.stringify(out, null, 1));
})();
