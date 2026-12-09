/* Bin Raider 0.5 - app shell ("clean shop"). Everything is stored on the device (localStorage). */
(function () {
  "use strict";
  var Deal = window.BRDeal, Sites = window.BRSites, Data = window.BRData;
  var $ = function (id) { return document.getElementById(id); };
  var KEY = "binraider.v1";
  var POST_EST = Data.config.discogsPostEst;

  // ---------- storage ----------
  var store = load();
  function load() {
    var d = { keys: {}, aff: {}, premium: true, recent: [], want: [], filters: { uk: true, bin: false, vinyl: true, max: "", cond: "any" } };
    try { var s = JSON.parse(localStorage.getItem(KEY) || "{}"); for (var k in s) d[k] = s[k]; } catch (e) {}
    delete d.mode; // 0.1 had a mock/live switch
    return d;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} }

  // ---------- helpers ----------
  var SVGNS = "http://www.w3.org/2000/svg";
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var a in attrs) {
      if (a === "text") n.textContent = attrs[a];
      else if (a.slice(0, 2) === "on") n.addEventListener(a.slice(2), attrs[a]);
      else if (attrs[a] !== null && attrs[a] !== undefined && attrs[a] !== false) n.setAttribute(a, attrs[a]);
    }
    (kids || []).forEach(function (k) { if (k != null) n.appendChild(typeof k === "string" ? document.createTextNode(k) : k); });
    return n;
  }
  function icon(name, cls) {
    var s = document.createElementNS(SVGNS, "svg"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "ic " + (cls || ""));
    var u = document.createElementNS(SVGNS, "use"); u.setAttribute("href", "#i-" + name); s.appendChild(u); return s;
  }
  var gbp = Deal.gbp;
  var toastT;
  function toast(msg) { var t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove("show"); }, 3200); }
  function native() { var C = window.Capacitor; return !!(C && C.isNativePlatform && C.isNativePlatform()); }
  function openExternal(url) {
    var C = window.Capacitor;
    if (native() && C.Plugins && C.Plugins.Browser) { C.Plugins.Browser.open({ url: url }); return; }
    window.open(url, "_blank", "noopener");
  }
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[data-ext]");
    if (a && native()) { e.preventDefault(); openExternal(a.href); }
  });
  function extLink(cls, href, text, extra) {
    var attrs = { "class": cls, href: href, target: "_blank", rel: "noopener", "data-ext": "1", text: text };
    if (extra) for (var k in extra) attrs[k] = extra[k];
    return el("a", attrs);
  }
  // Verdict label. Colour is never the only signal: the words are always there.
  function pill(v, locked) {
    if (locked) return el("span", { "class": "pill locked", text: "Premium" });
    if (!v || v.key === "none") return null;
    return el("span", { "class": "pill " + v.key, text: v.label });
  }
  // Album art where we have it (Apple / eBay photo), otherwise a plain placeholder with the name on it.
  function art(src, label, cls) {
    var ph = function () { return /\bsm\b/.test(cls || "") ? el("i", { "class": "disc" }) : el("span", { text: label || "Vinyl" }); };
    if (src) {
      var img = el("img", { src: src, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
      var box = el("span", { "class": "art " + (cls || ""), "aria-hidden": "true" }, [img]);
      img.addEventListener("error", function () { box.classList.add("ph"); box.innerHTML = ""; box.appendChild(ph()); });
      return box;
    }
    return el("span", { "class": "art ph " + (cls || ""), "aria-hidden": "true" }, [ph()]);
  }
  function estPrice(total, est) { return est ? [gbp(total), el("small", { "class": "est", text: " est." })] : [gbp(total)]; }
  function moneyDiff(total, ref) {
    if (!(ref > 0) || total == null) return null;
    var d = Math.round((ref - total) * 100) / 100;
    if (d > 0.004) return gbp(d) + " less than the usual price";
    if (d < -0.004) return gbp(-d) + " more than the usual price";
    return "Same as the usual price";
  }

  // ---------- tabs ----------
  var ALIAS = { dig: "search", want: "saved", calc: "check", set: "settings" };
  var TABS = ["search", "saved", "check", "settings"];
  function showTab(name) {
    name = ALIAS[name] || name;
    if (name === "check" && !$("cAlbum").value && store.recent.length) $("cAlbum").value = store.recent[0];
    if (name === "check" && !$("cRef").value && store.lastMarket) { if (!$("cAlbum").value) $("cAlbum").value = store.lastMarket.query; $("cRef").value = Number(store.lastMarket.value).toFixed(2); $("refHint").textContent = usualHint(store.lastMarket.query, store.lastMarket.count); calc(); }
    document.querySelectorAll(".view").forEach(function (v) { v.classList.toggle("active", v.id === "view-" + name); });
    document.querySelectorAll(".tabs button").forEach(function (b) {
      var on = b.getAttribute("data-tab") === name; b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    window.scrollTo(0, 0);
    if (location.hash !== "#" + name) history.replaceState(null, "", location.pathname + location.search + "#" + name);
  }
  document.querySelectorAll(".tabs button").forEach(function (b) { b.addEventListener("click", function () { showTab(b.getAttribute("data-tab")); }); });
  $("infoBtn").addEventListener("click", function () { showTab("settings"); var p = $("pricesPanel"); p.scrollIntoView({ block: "start" }); p.focus({ preventScroll: true }); });
  $("homeBtn").addEventListener("click", function () { showTab("search"); showHome(); });

  // ---------- offline note (no "live" badge: prices are always fetched fresh) ----------
  function renderChip() {
    var chip = $("srcChip"), off = navigator.onLine === false;
    chip.hidden = !off; chip.classList.toggle("off", off);
  }
  window.addEventListener("online", renderChip); window.addEventListener("offline", renderChip);

  // ---------- filters ----------
  function readFilters() {
    store.filters = { uk: $("fUk").checked, bin: $("fBin").checked, vinyl: $("fVinyl").checked, max: $("fMax").value, cond: $("fCond").value };
    save(); filterSummary();
    return store.filters;
  }
  function filterSummary() {
    var f = store.filters, on = [];
    if (f.uk) on.push("UK sellers"); else on.push("UK and overseas sellers");
    if (f.cond === "new") on.push("new only"); else if (f.cond === "used") on.push("used only");
    if (f.max) on.push("up to £" + f.max);
    if (f.bin) on.push("Buy It Now");
    $("filterOn").textContent = on.join(" · ");
  }
  function writeFilters() {
    var f = store.filters; $("fUk").checked = !!f.uk; $("fBin").checked = !!f.bin; $("fVinyl").checked = f.vinyl !== false; $("fMax").value = f.max || ""; $("fCond").value = f.cond || "any"; filterSummary();
  }

  // ---------- search ----------
  var last = null, digSeq = 0, retryTimer = null;
  function renderRecent() {
    var box = $("recent"); box.innerHTML = "";
    box.hidden = !store.recent.length;
    if (!store.recent.length) return;
    box.appendChild(el("h3", { "class": "lbl", id: "recentLbl", text: "Your recent searches" }));
    var ul = el("ul", { "class": "chips" });
    store.recent.forEach(function (t) { ul.appendChild(el("li", null, [el("button", { type: "button", "class": "chip", text: t, onclick: function () { $("q").value = t; dig(t); } })])); });
    box.appendChild(ul);
  }
  function showHome() {
    digSeq++; clearInterval(retryTimer);
    $("intro").hidden = false; $("empty").hidden = false; $("results").hidden = true;
    renderRecent();
  }
  function setStatus(kids, kind) {
    var s = $("status"); s.innerHTML = ""; s.className = "status" + (kind ? " " + kind : "");
    (kids || []).forEach(function (k) { if (k) s.appendChild(k); });
  }

  function dig(q) {
    q = String(q || "").trim();
    if (!q) return;
    var seq = ++digSeq; clearInterval(retryTimer);
    var f = readFilters();
    $("filters").open = false; // keep results on the first screen; the summary says what's on
    store.recent = [q].concat(store.recent.filter(function (t) { return t.toLowerCase() !== q.toLowerCase(); })).slice(0, 6);
    save();
    $("intro").hidden = true; $("empty").hidden = true; $("results").hidden = false;
    $("pick").innerHTML = ""; $("pressings").innerHTML = ""; $("crate").hidden = true; $("ebayBox").innerHTML = ""; $("resultsFoot").textContent = "";
    setStatus([el("span", { "class": "spin", "aria-hidden": "true" }), el("span", { text: "Searching eBay UK and Discogs for " + q + "…" })], "loading");
    renderLinks(q, f);
    announce("Searching for " + q);
    window.scrollTo(0, 0);
    Data.search(q, { keys: store.keys, aff: store.aff, uk: f.uk, max: f.max ? Number(f.max) : null, bin: f.bin, cond: f.cond }).then(function (res) {
      if (seq !== digSeq) return;
      last = res; setStatus([]);
      renderPick(res); renderPressings(res); renderEbay(res); renderFoot(res);
      // on short or zoomed screens, bring the first price up instead of leaving it under the search box
      var top = $("results").getBoundingClientRect().top;
      if (top > window.innerHeight * 0.35) window.scrollTo(0, window.scrollY + top - 8);
      var b = res.best, n = (res.ebay ? res.ebay.length : 0) + res.pressings.filter(function (p) { return p.lowest != null; }).length;
      announce(n ? n + " copies found for " + q + "." + (b ? " Cheapest " + (b.est ? "about " + gbp(b.total) + " with estimated postage" : gbp(b.total) + " with postage") + " on " + b.source + "." : "") : "No copies found for " + q + ".");
    }).catch(function (e) {
      if (seq !== digSeq) return;
      showError(e, q);
    });
  }

  function announce(t) { var a = $("srStatus"); if (a) { a.textContent = ""; setTimeout(function () { a.textContent = t; }, 60); } }
  function showError(e, q) {
    var msg = Data.friendly(e);
    announce(msg);
    var btn = el("button", { "class": "btn small", type: "button", text: "Try again", onclick: function () { dig(q); } });
    setStatus([el("b", { "class": "err-k", text: e.kind === "offline" ? "You're offline" : e.kind === "rate" ? "Too many searches" : "No prices right now" }), el("p", { text: msg + " The shop links below still work." }), btn], "error");
    if (e.kind === "rate") {
      var left = e.retryAfter || 60; btn.disabled = true; btn.textContent = "Try again in " + left + "s";
      retryTimer = setInterval(function () { left--; if (left <= 0) { clearInterval(retryTimer); btn.disabled = false; btn.textContent = "Try again"; } else btn.textContent = "Try again in " + left + "s"; }, 1000);
    }
  }

  function versionName(p) { return [p.year, p.country, p.label].filter(Boolean).join(" · ") || p.title; }
  function wantTarget(total) { return total != null ? Math.floor(total * 0.9) : 0; }
  function jumpLink() {
    return el("a", { "class": "jump-link", href: "#otherShops", text: "Check other shops ↓", onclick: function (e) { e.preventDefault(); var h = $("otherShops"); h.scrollIntoView({ block: "start" }); h.focus({ preventScroll: true }); } });
  }
  function saveBtn(res, target, ref, cls, label) {
    return el("button", { "class": "btn " + (cls || "small"), type: "button", "aria-label": label || ("Save " + res.query + " and watch for a price under " + gbp(target)), onclick: function () { addWant(res.query, target, ref); } }, [icon("heart"), el("span", { text: "Save" })]);
  }

  // Album header: artwork, title, artist, what's for sale, Save.
  function hero(res, target, ref) {
    var c = res.cheapest;
    var title = res.album || (c && c.album) || res.query;
    var artist = res.album ? res.artist : (c && c.artist) || (title === res.query ? null : res.artist);
    var year = res.year || ""; // album year from Apple only; a Discogs year is often a reissue
    var ebN = res.ebay ? res.ebay.length : 0;
    var counts = [];
    if (ebN) counts.push(ebN + (ebN === 1 ? " copy" : " copies") + " for sale on eBay UK");
    if (res.forSale) counts.push(res.forSale + (res.forSale === 1 ? " copy" : " copies") + " on Discogs");
    return el("div", { "class": "hero" }, [
      art(res.album ? res.art : null, title, "big"),
      el("div", { "class": "hero-body" }, [
        el("h2", { "class": "hero-title", id: "albumTitle", text: title }),
        artist ? el("p", { "class": "by", text: artist }) : null,
        el("p", { "class": "meta", text: ["Vinyl LP", year].filter(Boolean).join(" · ") }),
        counts.length ? el("p", { "class": "meta", text: counts.join(" · ") }) : null,
        saveBtn(res, target, ref, "small save-btn")
      ])
    ]);
  }
  function usualCard(res, item) {
    if (res.market) {
      store.lastMarket = { value: res.market.value, count: res.market.count, query: res.query }; save();
      return el("div", { "class": "card usual", id: "usual" }, [
        el("div", null, [el("span", { "class": "k", text: "Usual price" }), el("b", { text: gbp(res.market.value) })]),
        el("div", { "class": "r" }, [el("span", { text: "Based on " + res.market.count + " LP copies" }), el("span", { text: "Range " + gbp(res.market.low) + " – " + gbp(res.market.high) }), el("span", { text: "UK sellers, postage included" })])
      ]);
    }
    if (item && item.suggestedVgPlus && item.reference) {
      return el("div", { "class": "card usual", id: "usual" }, [
        el("div", null, [el("span", { "class": "k", text: "Usual price" }), el("b", null, estPrice(item.reference, true))]),
        el("div", { "class": "r" }, [el("span", { text: "Discogs suggested price for a very good copy (" + gbp(item.suggestedVgPlus.value) + ")" }), el("span", { text: "plus about " + gbp(POST_EST) + " postage (est.)" })])
      ]);
    }
    return el("div", { "class": "card usual none", id: "usual" }, [el("div", null, [el("span", { "class": "k", text: "Usual price" }), el("span", { "class": "na", text: "Not enough sales to judge" })])]);
  }

  function renderPick(res) {
    var box = $("pick"); box.innerHTML = "";
    var ebay = res.ebay || [];
    var firstAllIn = ebay.filter(function (l) { return l.allIn; })[0] || null;
    var b = res.best;
    var item = b ? (b.source === "eBay UK" ? firstAllIn : res.cheapest) : null;
    if (!item && res.overMaxFrom != null || (!item && !ebay.length && res.overMax > 0)) {
      var mx = store.filters.max;
      box.appendChild(el("div", { "class": "note-card" }, [
        el("b", { text: "Nothing under your £" + mx + " limit once postage is added." }),
        el("p", { text: res.overMaxFrom != null ? "The cheapest copy on eBay UK right now is " + gbp(res.overMaxFrom) + " with postage. Save it with a £" + mx + " price and we'll tell you when one drops under it, or remove the limit." : "Save it with a £" + mx + " price and check back, or remove the limit." }),
        el("div", { "class": "actions" }, [
          el("button", { "class": "btn small primary", type: "button", text: "Save at £" + mx, onclick: function () { addWant(res.query, Number(mx), res.market ? res.market.value : null); } }),
          el("button", { "class": "btn small", type: "button", text: "Remove limit", onclick: function () { $("fMax").value = ""; readFilters(); dig(res.query); } })
        ])
      ]));
      box.appendChild(jumpLink()); return;
    }
    if (!item && !ebay.length) {
      var anyPress = res.pressings.length > 0;
      if (anyPress) {
        box.appendChild(hero(res, 0, null));
        box.appendChild(el("div", { "class": "note-card" }, [el("b", { text: "No copies for sale on Discogs right now." }), el("p", { text: "Try the other shops below, or save it and we'll keep checking." })]));
        box.appendChild(jumpLink()); return;
      }
      var hid = res.ebayDropped > 0;
      var note = el("div", { "class": "note-card" }, [
        el("b", { text: "No vinyl found for “" + res.query + "”." }),
        el("p", { text: hid ? "eBay UK's cheapest matches were singles, CDs or other records (" + res.ebayDropped + " hidden). Try the album's full title, or tap eBay UK under Other shops to browse them." : "Check the spelling, or try just the artist and album title (for example: Fleetwood Mac Rumours). The other shops below search everywhere else." })
      ]);
      var sg = res.suggest;
      if (sg && Data.words(sg).join(" ") !== Data.words(res.query).join(" ")) note.appendChild(el("button", { "class": "btn small suggest", type: "button", text: "Try “" + sg + "”", onclick: function () { $("q").value = sg; dig(sg); } }));
      box.appendChild(note); box.appendChild(jumpLink()); return;
    }
    var ref = item ? item.reference : (res.market ? res.market.value : null);
    box.appendChild(hero(res, wantTarget(item ? item.total : null), ref));
    box.appendChild(usualCard(res, item && b.source === "Discogs" ? item : res.cheapest));
    if (!item) {
      box.appendChild(el("div", { "class": "note-card" }, [el("b", { text: "We couldn't work out a full price for these copies." }), el("p", { text: "The sellers below don't show UK postage, are overseas (import fees or VAT may be added), or are auctions. Open them on eBay to see the total." })]));
      box.appendChild(jumpLink()); return;
    }
    var isEbay = b.source === "eBay UK";
    var v = item.verdict || Deal.verdict(null);
    var diff = moneyDiff(item.total, item.reference);
    var basis = isEbay ? "postage\u00a0included" : "includes about " + gbp(POST_EST) + " postage\u00a0(est.)";
    var card = el("div", { "class": "card best v-" + v.key, id: "best" }, [
      el("div", { "class": "row" }, [el("h3", { "class": "k", text: "Cheapest copy" }), pill(v, false) || el("span", { "class": "pill none", text: "Not enough sales to judge" })]),
      el("p", { "class": "price", id: "bestPrice" }, estPrice(item.total, !isEbay)),
      el("p", { "class": "note" }, [diff ? diff + " · " + basis : basis.charAt(0).toUpperCase() + basis.slice(1)]),
      isEbay ? el("p", { "class": "listing", text: item.title }) : el("p", { "class": "listing", text: [versionName(item), item.format].filter(Boolean).join(" · ") }),
      el("p", { "class": "facts" }, isEbay
        ? [gbp(item.price) + " + " + gbp(item.postage) + " postage" + (item.conditionText ? " · " + item.conditionText : "")]
        : [gbp(item.lowest) + " + about " + gbp(item.postEst) + " postage (est.) · " + item.forSale + " for sale" + (item.suggestedVgPlus ? " · Discogs suggested price " + gbp(item.suggestedVgPlus.value) : "")]),
      isEbay ? extLink("btn primary wide", item.url, "View on eBay", { "aria-label": "View on eBay: " + item.title }) : extLink("btn primary wide", item.marketUrl, "View on Discogs", { "aria-label": "View on Discogs: " + versionName(item) }),
      el("button", { "class": "btn wide", type: "button", text: "Check this price", "aria-label": "Check this price: " + gbp(item.total) + " copy", onclick: function () { prefillCalc(item.price != null && isEbay ? item.price : item.lowest, isEbay ? item.postage : item.postEst, "VG+", item.reference); } })
    ]);
    box.appendChild(card);
    box.appendChild(jumpLink());
  }

  function copyFlags(l) {
    if (l.auction) return "Auction: this is the current bid, not the final price";
    if (l.abroad) return "Ships from " + l.country + ": import fees or VAT may be added at checkout" + (l.postageKnown ? "" : ", postage not shown");
    if (!l.postageKnown) return "Postage not shown: check it on eBay";
    return null;
  }
  function renderEbay(res) {
    var box = $("ebayBox"); box.innerHTML = "";
    if (res.ebay && res.ebay.length) {
      var ol = el("ol", { "class": "copies", id: "copies" });
      var SHOW = 10;
      res.ebay.forEach(function (l, i) {
        var short = l.title.length > 60 ? l.title.slice(0, 57) + "…" : l.title;
        var flag = copyFlags(l);
        var priceKids = l.allIn ? [gbp(l.total)] : [gbp(l.price), el("small", { "class": "est", text: l.postageKnown && !l.abroad ? " + " + gbp(l.postage) : " + postage" })];
        ol.appendChild(el("li", { "class": "copy" + (l.allIn ? "" : " partial"), hidden: i >= SHOW ? "" : null }, [
          art(l.thumb, res.album || res.query, "sm"),
          el("div", { "class": "copy-body" }, [
            el("p", { "class": "copy-title", text: l.title }),
            el("p", { "class": "copy-meta", text: [l.conditionText, "eBay UK", l.location].filter(Boolean).join(" · ") }),
            el("p", { "class": "copy-sub", text: l.allIn ? gbp(l.price) + " + " + gbp(l.postage) + " postage" : flag })
          ]),
          el("div", { "class": "copy-price" }, [el("b", null, priceKids), l.allIn ? pill(l.verdict, !store.premium && i > 0) : null]),
          el("div", { "class": "actions" }, [
            extLink("btn small primary", l.url, "View", { "aria-label": "View on eBay: " + short }),
            l.allIn ? el("button", { "class": "btn small ghost", type: "button", text: "Check price", "aria-label": "Check this price: " + short, onclick: function () { prefillCalc(l.price, l.postage, "VG+", l.reference); } }) : null,
            el("button", { "class": "btn small ghost", type: "button", "aria-label": "Save " + res.query + ", watch for under " + gbp(wantTarget(l.total)) + " (10% under this " + gbp(l.total) + " copy)", onclick: function () { addWant(res.query, wantTarget(l.total), l.reference); } }, [icon("heart"), el("span", { text: "Save" })])
          ])
        ]));
      });
      var cap = [];
      if (res.ebayDropped > 0) cap.push("Hiding " + res.ebayDropped + " eBay listing" + (res.ebayDropped > 1 ? "s" : "") + " that didn't look like this record (other artists, CDs, merch).");
      if (res.overMax > 0) cap.push(res.overMax + " more went over your £" + store.filters.max + " limit once postage was added.");
      var kids = [el("div", { "class": "list-head" }, [el("h2", { text: "All copies" }), el("span", { "class": "list-sub", text: "Cheapest first" })])];
      if (cap.length) kids.push(el("p", { "class": "list-cap", text: cap.join(" ") }));
      kids.push(ol);
      if (res.ebay.length > SHOW) kids.push(el("button", { "class": "btn wide more-btn", type: "button", text: "Show all " + res.ebay.length + " copies", onclick: function () { ol.querySelectorAll("li[hidden]").forEach(function (li) { li.hidden = false; }); this.remove(); } }));
      box.appendChild(el("div", { "class": "list-block" }, kids));
      return;
    }
    var msg = res.ebayStatus === "error" ? "Couldn't load eBay UK just now. Tap eBay UK under Other shops to search it yourself." :
      res.ebayStatus === "needs-app" ? "eBay prices work in the Android app. Tap eBay UK under Other shops to search it now." :
      res.ebayStatus === "live" ? "No eBay UK listings matched" + (res.ebayDropped > 0 ? " this record (" + res.ebayDropped + " other listings hidden)" : "") + ". Tap eBay UK under Other shops to search it yourself." :
      "eBay prices are coming soon. Tap eBay UK under Other shops to search it now.";
    box.appendChild(el("p", { "class": "ebay-note", id: "ebayNote", text: msg }));
  }

  function renderPressings(res) {
    var ol = $("pressings"); ol.innerHTML = "";
    if (!res.pressings.length) { $("crate").hidden = true; return; }
    $("crate").hidden = false;
    $("crateCount").textContent = res.forSale + (res.forSale === 1 ? " copy" : " copies") + " for sale";
    res.pressings.forEach(function (p, i) {
      var pname = versionName(p);
      var locked = !store.premium && i > 0 && p.score != null;
      ol.appendChild(el("li", { "class": "copy version" + (p.lowest == null ? " none" : "") }, [
        art(p.thumb, p.album || res.query, "sm"),
        el("div", { "class": "copy-body" }, [
          extLink("copy-title link", p.url, pname, { "aria-label": (p.title || "") + ", " + pname + ", on Discogs" }),
          el("p", { "class": "copy-meta", text: [p.format, p.lowest != null ? p.forSale + " for sale" : null].filter(Boolean).join(" · ") }),
          el("p", { "class": "copy-sub", text: p.lowest != null ? gbp(p.lowest) + " + about " + gbp(p.postEst) + " postage (est.)" : (p.statsError ? "Price unavailable just now" : "None for sale on Discogs now") }),
          p.suggestedVgPlus ? el("p", { "class": "copy-sub", text: "Discogs suggested price " + gbp(p.suggestedVgPlus.value) + " for a very good copy" }) : null
        ]),
        el("div", { "class": "copy-price" }, [p.lowest != null ? el("b", null, estPrice(p.total, true)) : el("b", { "class": "muted", text: "None" }), pill(p.verdict, locked)]),
        el("div", { "class": "actions" }, [
          p.lowest != null ? extLink("btn small primary", p.marketUrl, "View", { "aria-label": "View on Discogs: " + pname }) : extLink("btn small", p.url, "Release", { "aria-label": "Discogs release: " + pname }),
          p.lowest != null ? el("button", { "class": "btn small ghost", type: "button", text: "Check price", "aria-label": "Check this price: " + pname, onclick: function () { prefillCalc(p.lowest, p.postEst, "VG+", p.reference); } }) : null,
          el("button", { "class": "btn small ghost", type: "button", "aria-label": "Save " + res.query + ", watch for under " + gbp(wantTarget(p.total)) + " (" + pname + ")", onclick: function () { addWant(res.query, wantTarget(p.total), p.reference); } }, [icon("heart"), el("span", { text: "Save" })])
        ])
      ]));
    });
    var more = $("allPressings");
    if (res.totalPressings > res.pressings.length) {
      more.hidden = false; more.href = "https://www.discogs.com/search/?q=" + encodeURIComponent(res.query) + "&type=release&format_exact=Vinyl";
      more.textContent = "All " + res.totalPressings + " vinyl versions on Discogs →";
    } else more.hidden = true;
  }

  // "Postage included" only where it is true.
  function renderFoot(res) {
    var ebay = res.ebay || [], parts = [];
    var partial = ebay.filter(function (l) { return !l.allIn; }).length;
    var hasDiscogs = res.pressings.some(function (p) { return p.lowest != null; });
    if (ebay.length && !partial) parts.push("eBay prices include UK postage.");
    else if (ebay.length) parts.push("eBay prices include UK postage, except copies marked “postage not shown”, overseas sellers (import fees or VAT may be added) and auctions.");
    if (hasDiscogs) parts.push("Discogs prices are the lowest listed copy plus about " + gbp(POST_EST) + " postage (est.). Sellers outside the UK charge more postage, and Discogs adds 20% VAT at checkout on their orders.");
    if (res.discogsError && ebay.length) parts.push("Discogs isn't answering just now; tap Discogs under Other shops to check it.");
    $("resultsFoot").textContent = parts.join(" ");
  }

  function renderLinks(q, f) {
    var all = Sites.links({ q: q, uk: f.uk, max: f.max, cond: f.cond, bin: f.bin, addVinyl: f.vinyl }, store.aff);
    var box = $("linkGroups"); box.innerHTML = "";
    Sites.GROUPS.forEach(function (g) {
      var grid = el("div", { "class": "link-grid" });
      all.filter(function (l) { return l.group === g.id; }).forEach(function (l) {
        grid.appendChild(el("a", { "class": "site-link", href: l.url, target: "_blank", rel: "noopener", "data-ext": "1", "data-site": l.key }, [
          el("b", { text: l.name }), el("span", { "class": "note", text: l.note })
        ]));
      });
      box.appendChild(el("div", { "class": "group" }, [el("h3", { "class": "group-title", text: g.title }), grid]));
    });
  }

  $("searchForm").addEventListener("submit", function (e) { e.preventDefault(); $("q").blur(); dig($("q").value); });
  $("q").addEventListener("search", function () { if (!this.value.trim()) showHome(); });
  document.querySelectorAll("[data-dig]").forEach(function (b) { b.addEventListener("click", function () { var t = b.getAttribute("data-dig"); $("q").value = t; dig(t); }); });
  ["fUk", "fBin", "fVinyl", "fMax", "fCond"].forEach(function (id) { $(id).addEventListener("change", function () { readFilters(); if ($("q").value.trim() && !$("results").hidden) { if (id === "fVinyl") renderLinks($("q").value.trim(), store.filters); else dig($("q").value.trim()); } }); });

  // ---------- saved albums ----------
  function addWant(q, target, ref) {
    q = String(q || "").trim(); if (!q) return;
    var existing = store.want.filter(function (w) { return w.q.toLowerCase() === q.toLowerCase(); })[0];
    if (existing) { existing.target = Number(target) || existing.target; if (ref) existing.ref = ref; }
    else store.want.unshift({ id: Date.now().toString(36), q: q, target: Number(target) || 0, ref: ref || null, best: null, checked: null, hist: [] });
    save(); renderWant(); toast("Saved " + q + ". We'll tell you when it's under " + gbp(Number(target) || 0) + ". Change your price in Saved.");
  }
  function ago(t) { if (!t) return ""; var m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 2880 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago"; }
  // Small price-history line drawn from readings saved on this phone.
  function spark(hist, target) {
    var W = 120, H = 34, P = 3;
    var vs = hist.map(function (p) { return p.v; }).concat(target > 0 ? [target] : []);
    var lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs), span = hi - lo || 1;
    var x = function (i) { return hist.length < 2 ? W / 2 : P + i * (W - 2 * P) / (hist.length - 1); };
    var y = function (v) { return H - P - (v - lo) * (H - 2 * P) / span; };
    var svg = document.createElementNS(SVGNS, "svg"); svg.setAttribute("viewBox", "0 0 " + W + " " + H); svg.setAttribute("class", "spark"); svg.setAttribute("aria-hidden", "true");
    if (target > 0) { var tl = document.createElementNS(SVGNS, "line"); tl.setAttribute("x1", 0); tl.setAttribute("x2", W); tl.setAttribute("y1", y(target)); tl.setAttribute("y2", y(target)); tl.setAttribute("class", "spark-target"); svg.appendChild(tl); }
    var pl = document.createElementNS(SVGNS, "polyline"); pl.setAttribute("points", hist.map(function (p, i) { return x(i).toFixed(1) + "," + y(p.v).toFixed(1); }).join(" ")); pl.setAttribute("class", "spark-line"); svg.appendChild(pl);
    var lastP = hist[hist.length - 1], dot = document.createElementNS(SVGNS, "circle"); dot.setAttribute("cx", x(hist.length - 1)); dot.setAttribute("cy", y(lastP.v)); dot.setAttribute("r", 3); dot.setAttribute("class", "spark-dot"); svg.appendChild(dot);
    return svg;
  }
  function historyBlock(w) {
    var tr = Deal.trend(w.hist);
    if (!tr) return null;
    if (!store.premium) return el("div", { "class": "w-hist locked" }, [el("span", { "class": "pill locked", text: "Premium" }), el("span", { "class": "meta", text: "Price history: " + tr.points + " reading" + (tr.points > 1 ? "s" : "") + " saved" })]);
    var dir = tr.points < 2 ? "First reading" : tr.change < 0 ? "Down " + gbp(-tr.change) : tr.change > 0 ? "Up " + gbp(tr.change) : "No change";
    return el("div", { "class": "w-hist", role: "img", "aria-label": "Price history: low " + gbp(tr.low) + ", high " + gbp(tr.high) + ", " + dir.toLowerCase() + " since first check" }, [
      spark(w.hist, w.target),
      el("span", { "class": "meta", text: dir + (tr.points > 1 ? " since " + new Date(tr.since).toLocaleDateString("en-GB") : "") + " · low " + gbp(tr.low) + " · high " + gbp(tr.high) })
    ]);
  }
  function wantMeta(w) {
    if (!w.checked) return "Not checked yet";
    if (w.best == null) return "None for sale right now · " + ago(w.checked);
    if (!w.bestSrc) return "Lowest on Discogs " + gbp(w.best) + " + postage · " + ago(w.checked); // saved by 0.3
    return "Cheapest " + gbp(w.best) + (w.bestEst ? " est. (estimated postage)" : " with postage") + " on " + w.bestSrc + " · " + ago(w.checked);
  }
  function renderWant() {
    var ul = $("wantlist"); ul.innerHTML = "";
    $("wantEmpty").hidden = store.want.length > 0;
    $("checkAll").disabled = !store.want.length;
    renderAlertBar();
    store.want.forEach(function (w) {
      var hit = w.best != null && w.best <= w.target;
      ul.appendChild(el("li", { "class": "want card" + (hit ? " hit" : "") }, [
        el("div", { "class": "w-body" }, [
          el("h3", { "class": "q", text: w.q }),
          el("p", { "class": "meta", text: wantMeta(w) })
        ]),
        el("div", { "class": "w-target" }, [el("span", { "class": "k", text: "Your price" }), el("b", { text: gbp(w.target) })]),
        hit ? el("span", { "class": "pill good hit-pill", text: "Under your price" }) : null,
        historyBlock(w),
        el("div", { "class": "actions" }, [
          hit && w.bestUrl ? extLink("btn small primary", w.bestUrl, "View on " + (w.bestSrc === "eBay UK" ? "eBay" : w.bestSrc)) : null,
          el("button", { "class": "btn small" + (hit && w.bestUrl ? "" : " primary"), type: "button", text: "Search", "aria-label": "Search for " + w.q, onclick: function () { $("q").value = w.q; showTab("search"); dig(w.q); } }),
          el("button", { "class": "btn small", type: "button", text: "Change price", "aria-label": "Change your price for " + w.q, onclick: function () { editTarget(w, this.closest("li")); } }),
          el("button", { "class": "btn small", type: "button", "aria-label": "Remove " + w.q, text: "Remove", onclick: function () { store.want = store.want.filter(function (x) { return x.id !== w.id; }); save(); renderWant(); } })
        ])
      ]));
    });
  }
  // Inline price editor (a £ keypad field instead of the browser's prompt box).
  function editTarget(w, li) {
    var old = li.querySelector(".target-edit"); if (old) { old.querySelector("input").focus(); return; }
    var inp = el("input", { type: "number", inputmode: "decimal", min: "0", step: "0.01", value: w.target, id: "te-" + w.id });
    var form = el("form", { "class": "target-edit", onsubmit: function (e) { e.preventDefault(); var t = parseFloat(inp.value); if (isFinite(t) && t >= 0) { w.target = t; save(); renderWant(); toast("Your price for " + w.q + " is now " + gbp(t)); } else inp.focus(); } }, [
      el("label", { "for": "te-" + w.id, text: "Most you'd pay for " + w.q + ", £ with postage" }), inp,
      el("button", { "class": "btn small primary", type: "submit", text: "Save" }),
      el("button", { "class": "btn small", type: "button", text: "Cancel", onclick: function () { renderWant(); } })
    ]);
    li.appendChild(form); inp.focus(); inp.select();
  }
  $("wantForm").addEventListener("submit", function (e) { e.preventDefault(); addWant($("wQ").value, parseFloat($("wT").value), null); $("wQ").value = ""; $("wT").value = ""; });

  // ---------- alerts (Premium) ----------
  // Checks run when you open the app (at most every 6 hours) or tap Check prices. Real background
  // alerts with the app closed need the Android build's scheduler; that comes with Play Billing.
  var AUTO_MS = 6 * 3600000;
  function canNotify() { return !native() && "Notification" in window; }
  function renderAlertBar() {
    var bar = $("alertBar"); if (!bar) return; bar.innerHTML = "";
    if (!store.premium) { bar.appendChild(el("p", { "class": "hint", text: "Premium checks your saved albums each time you open Bin Raider and tells you when one drops under your price." })); return; }
    var on = canNotify() && Notification.permission === "granted";
    bar.appendChild(el("p", { "class": "hint", text: "Alerts on: checked when you open Bin Raider, at most every 6 hours" + (store.lastAutoCheck ? " (last " + ago(store.lastAutoCheck) + ")" : "") + "." }));
    if (canNotify() && !on && Notification.permission !== "denied") bar.appendChild(el("button", { "class": "btn small", type: "button", id: "notifyBtn", text: "Also notify me", onclick: function () { Notification.requestPermission().then(function () { renderAlertBar(); }); } }));
  }
  function alertHits(hits) {
    if (!hits.length) return;
    var msg = hits.length === 1 ? hits[0].q + " is " + gbp(hits[0].best) + (hits[0].bestEst ? " (est.)" : " with postage") + ", under your " + gbp(hits[0].target) + " price" : hits.length + " saved albums just dropped under your price";
    toast(msg);
    if (store.premium && canNotify() && Notification.permission === "granted") { try { new Notification("Bin Raider", { body: msg, icon: "icons/icon-192.png", tag: "binraider-want" }); } catch (e) {} }
  }
  var checking = false;
  function checkWant(quiet) {
    if (checking || !store.want.length) return Promise.resolve();
    checking = true;
    var btn = $("checkAll"); btn.disabled = true;
    var items = store.want.slice(), i = 0, stopped = null, hits = [];
    function step() {
      if (i >= items.length || stopped) return Promise.resolve();
      var w = items[i++]; btn.textContent = "Checking " + i + "/" + items.length + "…";
      return Data.search(w.q, { keys: store.keys, aff: store.aff, uk: store.filters.uk }).then(function (res) {
        var prev = w.best, b = res.best, now = Date.now();
        w.best = b ? b.total : null; w.bestSrc = b ? b.source : null; w.bestUrl = b ? b.url : null; w.bestEst = b ? !!b.est : false; w.checked = now;
        if (b) w.hist = Deal.addPoint(w.hist, now, b.total);
        if (res.cheapest && res.cheapest.reference) w.ref = res.cheapest.reference;
        if (Deal.crossedBelow(prev, w.best, w.target)) hits.push(w);
      }, function (e) { if (e.kind === "rate" || e.kind === "offline") stopped = e; }).then(step);
    }
    return step().then(function () {
      store.lastAutoCheck = Date.now(); checking = false;
      save(); renderWant(); btn.textContent = "Check prices"; btn.disabled = false;
      if (stopped) { if (!quiet) toast(Data.friendly(stopped)); return; }
      if (hits.length) alertHits(hits);
      else if (!quiet) { var n = store.want.filter(function (w) { return w.best != null && w.best <= w.target; }).length; toast(n ? n + " under your price" : "Nothing under your price yet"); }
    });
  }
  $("checkAll").addEventListener("click", function () { checkWant(false); });
  function autoCheck() {
    if (!store.premium || !store.want.length || navigator.onLine === false) return;
    if (store.lastAutoCheck && Date.now() - store.lastAutoCheck < AUTO_MS) return;
    checkWant(true);
  }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") autoCheck(); });

  // ---------- price check ----------
  Deal.GRADES.forEach(function (g) { $("cGrade").appendChild(el("option", { value: g.id, text: g.label })); });
  $("cGrade").value = "VG+";
  // meter segments follow the verdict cut-offs on the 0-100 score
  var SEG = [["over", Deal.OVER_BELOW], ["fair", Deal.GOOD_AT - Deal.OVER_BELOW], ["good", 100 - Deal.GOOD_AT]];
  function gradeLabel(id) { var g = Deal.GRADES.filter(function (x) { return x.id === id; })[0]; return g ? g.label.toLowerCase() : id; }
  function usualHint(q, count) { return "Usual price for " + q + ": the typical price of " + count + " LP copies from UK sellers on eBay, postage included. Change it if you like."; }
  function calc() {
    var r = Deal.evaluate({ price: $("cPrice").value, postage: $("cPost").value, reference: $("cRef").value, grade: $("cGrade").value });
    var out = $("calcOut"); out.innerHTML = "";
    if (!r.ok || $("cPrice").value === "") { out.appendChild(el("p", { "class": "line", text: "Put in the price to see the total and whether it's a good deal." })); return; }
    out.appendChild(el("div", { "class": "calc-total" }, [el("span", { "class": "k", text: "Price with postage" }), el("b", { "class": "price", text: gbp(r.total) }), el("span", { "class": "meta", text: "includes " + gbp(r.postage) + " postage" })]));
    out.appendChild(r.score != null ? pill(r.verdict, false) : el("span", { "class": "pill none", text: "Needs the usual price" }));
    if (r.adjustedReference) {
      var meter = el("div", { "class": "meter", "aria-hidden": "true" });
      SEG.forEach(function (s) { meter.appendChild(el("span", { "class": "seg-" + s[0], style: "flex:" + s[1] })); });
      meter.appendChild(el("i", { style: "left:" + r.score + "%" })); out.appendChild(meter);
      out.appendChild(el("div", { "class": "meter-k", "aria-hidden": "true" }, [el("span", { text: "Overpriced" }), el("span", { text: "Fair" }), el("span", { text: "Good deal" })]));
      out.appendChild(el("p", { "class": "line", text: (r.diff <= 0 ? gbp(-r.diff) + " (" + Math.abs(r.pct) + "%) less than" : gbp(r.diff) + " (" + r.pct + "%) more than") + " the usual price (" + gbp(r.adjustedReference) + " for a copy in " + gradeLabel($("cGrade").value) + " condition)." }));
      out.appendChild(el("p", { "class": "line", text: "A good deal is " + gbp(r.goodDealBelow) + " or less, postage included." }));
    } else out.appendChild(el("p", { "class": "line", text: "Add the usual price to get a verdict: type the album above and tap Find usual price." }));
  }
  function lookupUsual() {
    var q = $("cAlbum").value.trim(); if (!q) { $("cAlbum").focus(); return Promise.resolve(); }
    var btn = $("refBtn"); btn.disabled = true; btn.textContent = "Looking…"; $("refHint").textContent = "Checking eBay UK for " + q + "…";
    var f = store.filters;
    return Data.search(q, { keys: store.keys, aff: store.aff, uk: f.uk }).then(function (res) {
      var ref = res.market ? res.market.value : (res.cheapest && res.cheapest.reference) || null;
      if (ref) {
        $("cRef").value = Number(ref).toFixed(2);
        if (res.market) store.lastMarket = { value: res.market.value, count: res.market.count, query: res.query };
        save();
        $("refHint").textContent = res.market ? usualHint(q, res.market.count) : "Usual price for " + q + " from Discogs' suggested price, plus about " + gbp(POST_EST) + " postage (est.). Change it if you like.";
      } else $("refHint").textContent = "Not enough sales to work out a usual price for " + q + ". Type one in if you know it.";
      calc();
    }, function (err) { $("refHint").textContent = Data.friendly(err).replace(" the shop links below will open when you're back online", " type a usual price in if you know it"); })
      .then(function () { btn.disabled = false; btn.textContent = "Find usual price"; });
  }
  $("refForm").addEventListener("submit", function (e) { e.preventDefault(); lookupUsual(); });
  ["cPrice", "cPost", "cRef", "cGrade"].forEach(function (id) { $(id).addEventListener("input", calc); $(id).addEventListener("change", calc); });
  $("calcForm").addEventListener("submit", function (e) {
    e.preventDefault();
    if ($("cPrice").value === "") { $("cPrice").focus(); calc(); return; }
    var go = !$("cRef").value && $("cAlbum").value.trim() ? lookupUsual() : Promise.resolve();
    go.then(function () { calc(); var o = $("calcOut"); o.scrollIntoView({ block: "nearest" }); o.focus({ preventScroll: true }); });
  });
  function prefillCalc(price, post, grade, ref) {
    $("cPrice").value = price != null ? Number(price).toFixed(2) : ""; $("cPost").value = post != null ? Number(post).toFixed(2) : "";
    $("cGrade").value = grade || "VG+"; if (ref) $("cRef").value = Number(ref).toFixed(2);
    if (last && last.query) $("cAlbum").value = last.query;
    calc(); showTab("check");
    if (!ref && !$("cRef").value) setTimeout(function () { $("cRef").focus(); }, 50);
  }

  // ---------- settings ----------
  function writeSettings() {
    $("kDiscogs").value = store.keys.discogsToken || ""; $("kEbay").value = store.keys.ebayToken || "";
    $("aEpn").value = store.aff.epnCampaign || ""; $("aAmz").value = store.aff.amazonTag || ""; $("premium").checked = !!store.premium;
  }
  $("kDiscogs").addEventListener("change", function () { store.keys.discogsToken = this.value.trim(); save(); toast(store.keys.discogsToken ? "Discogs token saved" : "Discogs token removed"); });
  $("kEbay").addEventListener("change", function () { store.keys.ebayToken = this.value.trim(); save(); });
  $("aEpn").addEventListener("change", function () { store.aff.epnCampaign = this.value.trim(); save(); });
  $("aAmz").addEventListener("change", function () { store.aff.amazonTag = this.value.trim(); save(); });
  $("premium").addEventListener("change", function () { store.premium = this.checked; save(); renderWant(); if (last) { renderPick(last); renderPressings(last); renderEbay(last); } });
  $("wipe").addEventListener("click", function () {
    if (!confirm("Clear your saved albums, recent searches, saved prices and keys from this phone?")) return;
    localStorage.removeItem(KEY); Data.clearCache(); store = load(); writeSettings(); writeFilters(); renderRecent(); renderWant(); toast("Cleared");
  });

  // The full placeholder doesn't fit beside the button on narrow phones; the hidden label keeps the full wording.
  var measure = document.createElement("canvas").getContext("2d");
  function fitPlaceholder() {
    var q = $("q"), full = "Search an artist or album", cs = getComputedStyle(q);
    measure.font = cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
    var room = q.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 4;
    q.placeholder = room > 0 && measure.measureText(full).width <= room ? full : "Artist or album";
  }
  window.addEventListener("resize", fitPlaceholder);

  // ---------- boot ----------
  writeFilters(); writeSettings(); renderChip(); renderRecent(); renderWant(); calc(); fitPlaceholder();
  setTimeout(autoCheck, 1500);
  var start = (location.hash || "").slice(1);
  if (TABS.indexOf(ALIAS[start] || start) >= 0) showTab(start);
  var qp = new URLSearchParams(location.search).get("q");
  if (qp) { $("q").value = qp; dig(qp); }

  var installEvt = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); installEvt = e; var b = $("installBtn"); if (b) b.hidden = false; });
  $("installBtn").addEventListener("click", function () { if (!installEvt) return; installEvt.prompt(); installEvt.userChoice.then(function () { installEvt = null; $("installBtn").hidden = true; }); });
  if (native() || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)) $("installPanel").hidden = true;

  if ("serviceWorker" in navigator && location.protocol === "https:" && !native()) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
  window.BinRaider = { checkWant: checkWant, dig: dig, addWant: addWant, prefillCalc: prefillCalc, showTab: showTab, store: function () { return store; } };
})();
