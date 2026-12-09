/* Bin Raider - deal maths. Pure functions, no DOM, so they can be unit tested in Node. */
(function (root) {
  // How a copy in each grade is typically priced against a VG+ copy of the same pressing.
  // Plain words first, the collector's grade second.
  var GRADES = [
    { id: "M", label: "Sealed, never played (M)", mult: 1.4 },
    { id: "NM", label: "Like new (NM)", mult: 1.25 },
    { id: "VG+", label: "Very good (VG+)", mult: 1.0 },
    { id: "VG", label: "Good, some wear (VG)", mult: 0.65 },
    { id: "G+", label: "Well worn (G+)", mult: 0.4 },
    { id: "G", label: "Badly worn (G or worse)", mult: 0.25 }
  ];

  function gradeMult(id) {
    for (var i = 0; i < GRADES.length; i++) if (GRADES[i].id === id) return GRADES[i].mult;
    return 1;
  }

  function num(v) {
    var n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/[£,\s]/g, ""));
    return isFinite(n) ? n : NaN;
  }

  function round2(n) { return Math.round(n * 100) / 100; }

  // Score 0-100. A copy at the reference price scores 50; 40% under scores 100; 40% over scores 0.
  function score(total, reference) {
    if (!(total > 0) || !(reference > 0)) return null;
    var r = total / reference;
    var s = Math.round(50 + (1 - r) * 125);
    return Math.max(0, Math.min(100, s));
  }

  // Three verdicts (0.5). With score = 50 + (1 - price/usual) * 125:
  //   Good deal   score >= 62  ->  price at least ~9.6% under the usual price
  //   Fair price  38..61       ->  within ~10% either side of the usual price
  //   Overpriced  score < 38   ->  more than ~9.6% over the usual price
  // A symmetric band round the usual price: "about 10% under is a good deal, about 10% over is too much".
  var GOOD_AT = 62, OVER_BELOW = 38;
  function verdict(s) {
    if (s == null) return { key: "none", label: "Not enough sales to judge" };
    if (s >= GOOD_AT) return { key: "good", label: "Good deal" };
    if (s >= OVER_BELOW) return { key: "fair", label: "Fair price" };
    return { key: "over", label: "Overpriced" };
  }

  // price + postage against a reference (VG+ unless refGrade says otherwise), adjusted to the copy's grade.
  function evaluate(o) {
    var price = num(o.price), post = num(o.postage);
    if (!isFinite(post) || post < 0) post = 0;
    var ref = num(o.reference);
    if (!isFinite(price) || price < 0) return { ok: false, error: "Enter the price." };
    var total = round2(price + post);
    var adjRef = isFinite(ref) && ref > 0 ? round2(ref * gradeMult(o.grade || "VG+") / gradeMult(o.refGrade || "VG+")) : null;
    var s = adjRef ? score(total, adjRef) : null;
    var v = verdict(s);
    var diff = adjRef ? round2(total - adjRef) : null;
    var pct = adjRef ? Math.round((total / adjRef - 1) * 100) : null;
    // the most you should pay, including postage, to still call it a good deal (score GOOD_AT)
    var walkAway = adjRef ? round2(adjRef * (1 - (GOOD_AT - 50) / 125)) : null;
    return { ok: true, total: total, postage: round2(post), adjustedReference: adjRef, score: s, verdict: v, diff: diff, pct: pct, goodDealBelow: walkAway };
  }

  function gbp(n) {
    if (n == null || !isFinite(n)) return "–";
    return "£" + n.toFixed(2);
  }

  // Price history for one wantlist item, kept on the phone. Points are { t: ms, v: £ delivered }.
  // A new reading within the same hour replaces the last one; the list keeps the newest 90.
  function addPoint(hist, t, v) {
    hist = (hist || []).slice();
    if (v == null || !isFinite(v)) return hist;
    var last = hist[hist.length - 1];
    if (last && t - last.t < 3600000) hist[hist.length - 1] = { t: t, v: round2(v) };
    else hist.push({ t: t, v: round2(v) });
    return hist.slice(-90);
  }
  function trend(hist) {
    if (!hist || !hist.length) return null;
    var vs = hist.map(function (p) { return p.v; });
    var first = vs[0], last = vs[vs.length - 1];
    return { low: Math.min.apply(null, vs), high: Math.max.apply(null, vs), first: first, last: last,
      change: round2(last - first), points: hist.length, since: hist[0].t };
  }
  // True only when this check crossed below target (it wasn't below last time), so we alert once.
  function crossedBelow(prevBest, best, target) {
    if (best == null || !(target > 0)) return false;
    return best <= target && !(prevBest != null && prevBest <= target);
  }

  var api = { GOOD_AT: GOOD_AT, OVER_BELOW: OVER_BELOW, addPoint: addPoint, trend: trend, crossedBelow: crossedBelow, GRADES: GRADES, gradeMult: gradeMult, score: score, verdict: verdict, evaluate: evaluate, gbp: gbp, num: num };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.BRDeal = api;
})(this);
