/* Bin Raider - app shell. Everything is stored on the device (localStorage). */
(function () {
  "use strict";
  var Deal = window.BRDeal, Sites = window.BRSites, Data = window.BRData;
  var $ = function (id) { return document.getElementById(id); };
  var KEY = "binraider.v1";

  // ---------- storage ----------
  var store = load();
  function load() {
    var d = { keys: {}, aff: {}, premium: true, recent: [], want: [], filters: { uk: true, bin: false, vinyl: true, max: "", cond: "any" } };
    try { var s = JSON.parse(localStorage.getItem(KEY) || "{}"); for (var k in s) d[k] = s[k]; } catch (e) {}
    delete d.mode; // 0.1 had a mock/live switch; 0.2 is always live
    return d;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} }

  // ---------- helpers ----------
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
  var gbp = Deal.gbp;
  var toastT;
  function toast(msg) { var t = $("toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove("show"); }, 2600); }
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

  // price-gun sticker and rubber stamp
  function sticker(value, opts) {
    opts = opts || {};
    return el("span", { "class": "sticker" + (opts.big ? " big" : "") + (opts.muted ? " muted" : ""), role: opts.label ? "img" : null, "aria-label": opts.label || null }, [
      opts.top ? el("span", { "class": "st-top", text: opts.top }) : null,
      el("span", { "class": "st-val", text: value })
    ]);
  }
  function stamp(key, text, sub) {
    return el("span", { "class": "stamp " + key, role: "img", "aria-label": text + (sub ? ", score " + sub : "") }, [
      el("span", { "class": "sv", text: text }), sub != null ? el("span", { "class": "ss", text: sub }) : null
    ]);
  }
  function verdictStamp(score, v, locked) {
    if (locked) return stamp("locked", "Premium", null);
    if (score == null) return null;
    return stamp(v.key, v.label, String(score) + "/100");
  }

  // ---------- tabs ----------
  function showTab(name) {
    if (name === "calc" && !$("cAlbum").value && store.recent.length) $("cAlbum").value = store.recent[0];
    if (name === "calc" && !$("cRef").value && store.lastMarket) { if (!$("cAlbum").value) $("cAlbum").value = store.lastMarket.query; $("cRef").value = Number(store.lastMarket.value).toFixed(2); $("refHint").textContent = "Going rate for " + store.lastMarket.query + ": typical delivered price of " + store.lastMarket.count + " LP copies on eBay UK. Change it if you like."; calc(); }
    document.querySelectorAll(".view").forEach(function (v) { v.classList.toggle("active", v.id === "view-" + name); });
    document.querySelectorAll(".tabs button").forEach(function (b) {
      var on = b.getAttribute("data-tab") === name; b.classList.toggle("active", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    window.scrollTo(0, 0);
    if (location.hash !== "#" + name) history.replaceState(null, "", location.pathname + location.search + "#" + name);
  }
  document.querySelectorAll(".tabs button").forEach(function (b) { b.addEventListener("click", function () { showTab(b.getAttribute("data-tab")); }); });

  // ---------- source chip ----------
  function renderChip() {
    var chip = $("srcChip"), off = navigator.onLine === false;
    var narrow = window.matchMedia && window.matchMedia("(max-width: 429px)").matches;
    chip.lastChild.textContent = off ? "Offline" : narrow ? "Live" : "Live · Discogs + eBay";
    chip.title = off ? "Offline" : "Live prices from Discogs and eBay UK";
    chip.classList.toggle("off", off);
  }
  window.addEventListener("online", renderChip); window.addEventListener("offline", renderChip); window.addEventListener("resize", renderChip);

  // ---------- filters ----------
  function readFilters() {
    store.filters = { uk: $("fUk").checked, bin: $("fBin").checked, vinyl: $("fVinyl").checked, max: $("fMax").value, cond: $("fCond").value };
    save(); filterSummary();
    return store.filters;
  }
  function filterSummary() {
    var f = store.filters, on = [];
    if (f.cond === "new") on.push("new only"); else if (f.cond === "used") on.push("used only");
    if (f.max) on.push("max £" + f.max);
    if (f.bin) on.push("Buy It Now");
    if (!f.uk) on.push("worldwide");
    $("filterOn").textContent = on.length ? on.join(" · ") : "eBay results & shop links";
  }
  function writeFilters() {
    var f = store.filters; $("fUk").checked = !!f.uk; $("fBin").checked = !!f.bin; $("fVinyl").checked = f.vinyl !== false; $("fMax").value = f.max || ""; $("fCond").value = f.cond || "any"; filterSummary();
  }

  // ---------- search ----------
  var last = null, digSeq = 0, retryTimer = null;
  function renderRecent() {
    var box = $("recent"); box.innerHTML = "";
    if (store.recent.length) box.appendChild(el("span", { "class": "recent-lbl", text: "Recent" }));
    store.recent.forEach(function (t) { box.appendChild(el("button", { type: "button", text: t, onclick: function () { $("q").value = t; dig(t); } })); });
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
    $("filters").open = false; // keep the results on the first screen; the summary says what's on
    store.recent = [q].concat(store.recent.filter(function (t) { return t.toLowerCase() !== q.toLowerCase(); })).slice(0, 6);
    save(); renderRecent();
    $("empty").hidden = true; $("results").hidden = false;
    $("pick").innerHTML = ""; $("pressings").innerHTML = ""; $("crate").hidden = true; $("ebayBox").innerHTML = "";
    setStatus([el("span", { "class": "spin", "aria-hidden": "true" }), el("span", { text: "Digging through Discogs for " + q + "…" })], "loading");
    renderLinks(q, f);
    announce("Searching for " + q);
    Data.search(q, { keys: store.keys, aff: store.aff, uk: f.uk, max: f.max ? Number(f.max) : null, bin: f.bin, cond: f.cond }).then(function (res) {
      if (seq !== digSeq) return;
      last = res; setStatus([]);
      renderPick(res); renderPressings(res); renderEbay(res);
      var top = $("results").getBoundingClientRect().top, head = document.querySelector(".topbar").offsetHeight;
      if (top > window.innerHeight * 0.35) window.scrollTo(0, window.scrollY + top - head - 8);
      var b = res.best, n = (res.ebay ? res.ebay.length : 0) + res.pressings.filter(function (p) { return p.lowest != null; }).length;
      announce(n ? n + " copies found for " + q + ". Cheapest " + gbp(b.total) + " delivered on " + b.source + "." : "No copies found for " + q + ".");
    }).catch(function (e) {
      if (seq !== digSeq) return;
      showError(e, q);
    });
  }

  function announce(t) { var a = $("srStatus"); if (a) { a.textContent = ""; setTimeout(function () { a.textContent = t; }, 60); } }
  function showError(e, q) {
    announce(Data.friendly(e));
    var msg = Data.friendly(e);
    var btn = el("button", { "class": "btn small", type: "button", text: "Try again", onclick: function () { dig(q); } });
    setStatus([el("b", { "class": "err-k", text: e.kind === "offline" ? "Offline" : e.kind === "rate" ? "Slow down" : "No prices" }), el("p", { text: msg + " The shop links below still work." }), btn], "error");
    if (e.kind === "rate") {
      var left = e.retryAfter || 60; btn.disabled = true; btn.textContent = "Try again in " + left + "s";
      retryTimer = setInterval(function () { left--; if (left <= 0) { clearInterval(retryTimer); btn.disabled = false; btn.textContent = "Try again"; } else btn.textContent = "Try again in " + left + "s"; }, 1000);
    }
  }

  function sleeve(p) {
    var s = el("span", { "class": "sleeve" + (p.thumb ? " has-img" : ""), "aria-hidden": "true" });
    if (p.thumb) s.appendChild(el("img", { src: p.thumb, alt: "", loading: "lazy", referrerpolicy: "no-referrer", width: "60", height: "60" }));
    else s.appendChild(el("span", { "class": "disc" }));
    return s;
  }
  function metaLine(p) { return [p.year, p.country, p.label].filter(Boolean).join(" · "); }

  // Album art as a thumbnail next to the going rate, so the first price is on the first screen.
  function pickHead(res) {
    var kids = [];
    if (res.art) kids.push(el("img", { "class": "pick-art", src: res.art, alt: "", loading: "lazy", referrerpolicy: "no-referrer", width: "88", height: "88" }));
    if (res.market) {
      store.lastMarket = { value: res.market.value, count: res.market.count, query: res.query }; save();
      kids.push(el("div", { "class": "market" }, [
        el("span", { "class": "kicker", text: "Going rate" }),
        el("b", { text: gbp(res.market.value) }),
        el("span", { "class": "meta", text: "Typical delivered price · " + res.market.count + " LP copies on eBay UK now (" + gbp(res.market.low) + "–" + gbp(res.market.high) + ")" })
      ]));
    } else if (kids.length) kids.push(el("div", { "class": "market" }, [el("span", { "class": "kicker", text: "Going rate" }), el("span", { "class": "meta", text: "Not enough copies on eBay UK to work one out." })]));
    return kids.length ? el("div", { "class": "pick-head" + (res.art ? "" : " no-art") }, kids) : null;
  }
  function jumpLink() {
    return el("a", { "class": "jump-link", href: "#digEverywhere", text: "Search 18 more shops ↓", onclick: function (e) { e.preventDefault(); $("digEverywhere").scrollIntoView({ block: "start" }); var t = $("linkGroups"); var a = t.querySelector("a"); if (a) a.focus({ preventScroll: true }); } });
  }
  function wantTarget(total) { return total != null ? Math.floor(total * 0.9) : 0; }
  function renderPick(res) {
    var box = $("pick"); box.innerHTML = "";
    if (!res.pressings.length && res.discogsError) {
      var e0 = res.ebay && res.ebay[0];
      if (!e0 && res.overMaxFrom != null) {
        var mx = store.filters.max;
        box.appendChild(el("div", { "class": "note-card" }, [
          el("b", { text: "Nothing under your £" + mx + " max once postage is added." }),
          el("p", { text: "The cheapest LP copy on eBay UK right now is " + gbp(res.overMaxFrom) + " delivered. Save it to your wantlist with a £" + mx + " target and check back, or see everything." }),
          el("div", { "class": "actions" }, [
            el("button", { "class": "btn small primary", type: "button", text: "Want at £" + mx, onclick: function () { addWant(res.query, Number(mx), res.market ? res.market.value : null); } }),
            el("button", { "class": "btn small", type: "button", text: "Remove max price", onclick: function () { $("fMax").value = ""; readFilters(); dig(res.query); } })
          ])
        ]));
        box.appendChild(jumpLink()); return;
      }
      if (!e0) {
        var hid = res.ebayDropped > 0;
        var note = el("div", { "class": "note-card" }, [
          el("b", { text: "No LP copies found for “" + res.query + "”." }),
          el("p", { text: hid ? "eBay UK's cheapest matches were singles, CDs or other records (" + res.ebayDropped + " hidden). Try the album's full title, or tap eBay UK below to browse them." : "Check the spelling, or try just the artist and album title (for example: Fleetwood Mac Rumours). The shop links below search everywhere else." })
        ]);
        var sg = res.suggest;
        if (sg && Data.words(sg).join(" ") !== Data.words(res.query).join(" ")) note.appendChild(el("button", { "class": "btn small suggest", type: "button", text: "Try “" + sg + "”", onclick: function () { $("q").value = sg; dig(sg); } }));
        box.appendChild(note); box.appendChild(jumpLink()); return;
      }
      var card0 = el("div", { "class": "pick panel" });
      var h0 = pickHead(res); if (h0) card0.appendChild(h0);
      card0.appendChild(el("p", { "class": "kicker cheap-line", text: "Cheapest delivered now · eBay UK" }));
      card0.appendChild(el("div", { "class": "pick-row" }, [
        sticker(gbp(e0.total), { big: true, top: "Delivered", label: gbp(e0.total) + " delivered on eBay UK" }),
        el("div", { "class": "pick-body" }, [
          el("div", { "class": "pick-listing", text: e0.title }),
          el("div", { "class": "meta", text: [e0.conditionText, gbp(e0.price) + " + " + (e0.postageKnown ? gbp(e0.postage) + " postage" : "postage not shown")].filter(Boolean).join(" · ") })
        ])
      ]));
      if (e0.score != null) { var vs0 = verdictStamp(e0.score, e0.verdict, false); vs0.classList.add("inline"); card0.appendChild(vs0); }
      card0.appendChild(el("div", { "class": "actions" }, [
        extLink("btn primary", e0.url, "Open on eBay", { "aria-label": "Open on eBay: " + e0.title }),
        el("button", { "class": "btn", type: "button", text: "Check deal", "aria-label": "Check deal: " + gbp(e0.total) + " copy", onclick: function () { prefillCalc(e0.price, e0.postage, "VG+", res.market ? res.market.value : null); } }),
        el("button", { "class": "btn", type: "button", text: "Want", "aria-label": "Add " + res.query + " to wantlist", onclick: function () { addWant(res.query, wantTarget(e0.total), res.market ? res.market.value : null); } })
      ]));
      card0.appendChild(el("p", { "class": "sources", text: "Checked live: eBay UK. Discogs prices aren't available just now; tap Discogs below to check it yourself." }));
      box.appendChild(card0); box.appendChild(jumpLink()); return;
    }
    if (!res.pressings.length) {
      box.appendChild(el("div", { "class": "note-card" }, [el("b", { text: "No vinyl found on Discogs for “" + res.query + "”." }), el("p", { text: "Check the spelling, or try just the artist and album title. The shop links below search everywhere else." })]));
      return;
    }
    var c = res.cheapest;
    var card = el("div", { "class": "pick panel" });
    var h1 = pickHead(res); if (h1) card.appendChild(h1);
    var eb = res.ebay && res.ebay[0];
    if (eb && c && eb.total < c.total) card.appendChild(el("p", { "class": "hint tight cheap-line", text: "Cheaper on eBay UK right now: " + gbp(eb.total) + " delivered, shown below." }));
    card.appendChild(el("p", { "class": "kicker", text: "Cheapest on Discogs · delivered" }));
    if (!c) {
      card.appendChild(el("div", { "class": "pick-title", text: res.pressings[0].title }));
      card.appendChild(el("p", { "class": "meta", text: "No copies for sale on Discogs right now. Try the shop links below." }));
      box.appendChild(card); return;
    }
    var locked = false;
    var st = c.score != null ? verdictStamp(c.score, c.verdict, locked) : stamp("ink", "Lowest now", null);
    card.appendChild(el("div", { "class": "pick-row" }, [
      sticker(gbp(c.total), { big: true, top: "Delivered", label: "About " + gbp(c.total) + " delivered from Discogs" }),
      el("div", { "class": "pick-body" }, [
        el("div", { "class": "pick-title", text: c.album || c.title }),
        el("div", { "class": "pick-artist", text: c.artist }),
        el("div", { "class": "meta", text: [metaLine(c), c.format].filter(Boolean).join(" · ") })
      ])
    ]));
    st.classList.add("inline"); card.appendChild(st);
    card.appendChild(el("p", { "class": "facts" }, [
      el("span", { text: gbp(c.lowest) + " + about " + gbp(c.postEst) + " postage (estimate)" }),
      el("span", { text: c.forSale + " for sale" }),
      c.suggestedVgPlus ? el("span", { text: "Discogs suggested VG+ price " + gbp(c.suggestedVgPlus.value) }) : null
    ]));
    card.appendChild(el("div", { "class": "actions" }, [
      extLink("btn primary", c.marketUrl, "Buy on Discogs"),
      el("button", { "class": "btn", type: "button", text: "Check deal", onclick: function () { prefillCalc(c.lowest, c.postEst, "VG+", c.reference); } }),
      el("button", { "class": "btn", type: "button", text: "Want", "aria-label": "Add " + res.query + " to wantlist", onclick: function () { addWant(res.query, wantTarget(c.total), c.reference); } })
    ]));
    card.appendChild(el("p", { "class": "sources", text: "Checked live: Discogs" + (res.ebayStatus === "live" ? " + eBay UK" : "") + ". Other shops are one tap away below." }));
    box.appendChild(card); box.appendChild(jumpLink());
  }

  function renderPressings(res) {
    var ol = $("pressings"); ol.innerHTML = "";
    if (!res.pressings.length) { $("crate").hidden = true; return; }
    $("crate").hidden = false;
    $("crateTitle").textContent = "Pressings";
    $("crateCount").textContent = res.forSale + " for sale";
    res.pressings.forEach(function (p, i) {
      var pname = [p.year, p.country, p.label].filter(Boolean).join(" ") || p.title;
      var locked = !store.premium && i > 0 && p.score != null;
      ol.appendChild(el("li", { "class": "pressing" + (p.lowest == null ? " none" : "") }, [
        sleeve(p),
        el("div", { "class": "p-body" }, [
          extLink("p-title", p.url, p.album || p.title, { "aria-label": (p.title || "") + ", " + metaLine(p) + " on Discogs" }),
          el("div", { "class": "meta" }, [p.year ? el("b", { "class": "yr", text: p.year }) : null, [p.country, p.label].filter(Boolean).join(" · ")]),
        ]),
        p.lowest != null ? sticker(gbp(p.total), { top: "Delivered", label: "About " + gbp(p.total) + " delivered" }) : sticker("None", { muted: true, label: "None for sale" }),
        p.format ? el("div", { "class": "fmt", text: p.format }) : null,
        el("div", { "class": "p-facts" }, [
          el("span", { text: p.lowest != null ? gbp(p.lowest) + " + ~" + gbp(p.postEst) + " post · " + p.forSale + " for sale" : (p.statsError ? "Price unavailable just now" : "None for sale on Discogs now") }),
          p.suggestedVgPlus ? el("span", { text: "Discogs suggested VG+ price " + gbp(p.suggestedVgPlus.value) }) : null,
          verdictStamp(p.score, p.verdict, locked)
        ]),
        el("div", { "class": "actions" }, [
          p.lowest != null ? extLink("btn small primary", p.marketUrl, "Buy", { "aria-label": "Buy on Discogs: " + pname }) : extLink("btn small", p.url, "Release", { "aria-label": "Discogs release: " + pname }),
          p.lowest != null ? el("button", { "class": "btn small", type: "button", text: "Check deal", "aria-label": "Check deal: " + pname, onclick: function () { prefillCalc(p.lowest, p.postEst, "VG+", p.reference); } }) : null,
          el("button", { "class": "btn small", type: "button", text: "Want", "aria-label": "Want " + res.query + ", target " + gbp(wantTarget(p.total)) + " (" + pname + ")", onclick: function () { addWant(res.query, wantTarget(p.total), p.reference); } })
        ])
      ]));
    });
    var more = $("allPressings");
    if (res.totalPressings > res.pressings.length) {
      more.hidden = false; more.href = "https://www.discogs.com/search/?q=" + encodeURIComponent(res.query) + "&type=release&format_exact=Vinyl";
      more.textContent = "All " + res.totalPressings + " vinyl pressings on Discogs →";
    } else more.hidden = true;
  }

  function renderEbay(res) {
    var box = $("ebayBox"); box.innerHTML = "";
    if (res.ebay && res.ebay.length) {
      var ol = el("ol", { "class": "pressings ebay" });
      res.ebay.slice(0, 8).forEach(function (l, i) {
        var short = l.title.length > 60 ? l.title.slice(0, 57) + "…" : l.title;
        ol.appendChild(el("li", { "class": "pressing ebay-row" }, [
          sleeve(l),
          el("div", { "class": "p-body" }, [extLink("p-title plain", l.url, l.title), el("div", { "class": "meta", text: ["eBay UK", l.conditionText, l.location].filter(Boolean).join(" · ") })]),
          sticker(gbp(l.total), { label: gbp(l.total) + " delivered" }),
          el("div", { "class": "p-facts" }, [el("span", { text: gbp(l.price) + " + " + (l.postageKnown ? gbp(l.postage) + " postage" : "postage not shown") }), verdictStamp(l.score, l.verdict, !store.premium)]),
          el("div", { "class": "actions" }, [
            extLink("btn small primary", l.url, "Open", { "aria-label": "Open on eBay: " + short }),
            el("button", { "class": "btn small", type: "button", text: "Check deal", "aria-label": "Check deal: " + short, onclick: function () { prefillCalc(l.price, l.postage, "VG+", res.market ? res.market.value : null); } }),
            el("button", { "class": "btn small", type: "button", text: "Want", "aria-label": "Want " + res.query + ", target " + gbp(wantTarget(l.total)) + " (10% under this " + gbp(l.total) + " copy)", onclick: function () { addWant(res.query, wantTarget(l.total), res.market ? res.market.value : null); } })
          ])
        ]));
      });
      var cap = [];
      if (res.ebayDropped > 0) cap.push("Hiding " + res.ebayDropped + " eBay listing" + (res.ebayDropped > 1 ? "s" : "") + " that didn't look like this record (other artists, CDs, merch).");
      if (res.overMax > 0) cap.push(res.overMax + " more went over your max price once postage was added.");
      var kids = [el("div", { "class": "crate-head" }, [el("h2", { "class": "riso", text: "eBay UK" }), el("span", { "class": "mono-tag", text: "Live" })])];
      if (cap.length) kids.push(el("p", { "class": "crate-cap", text: cap.join(" ") }));
      kids.push(ol);
      box.appendChild(el("div", { "class": "crate" }, kids));
      return;
    }
    var msg = res.ebayStatus === "error" ? "Couldn't load eBay UK just now. Tap eBay UK below to search it yourself." :
      res.ebayStatus === "needs-app" ? "eBay live prices work in the Android app. Tap eBay UK below to search it now." :
      res.ebayStatus === "live" ? "No eBay UK listings matched" + (res.ebayDropped > 0 ? " this record (" + res.ebayDropped + " other listings hidden)" : "") + ". Tap eBay UK below to search it yourself." :
      "eBay live prices coming soon. Tap eBay UK below to search it now.";
    box.appendChild(el("p", { "class": "ebay-note", id: "ebayNote", text: msg }));
  }

  function renderLinks(q, f) {
    var all = Sites.links({ q: q, uk: f.uk, max: f.max, cond: f.cond, bin: f.bin, addVinyl: f.vinyl }, store.aff);
    var box = $("linkGroups"); box.innerHTML = "";
    Sites.GROUPS.forEach(function (g) {
      var grid = el("div", { "class": "link-grid" });
      all.filter(function (l) { return l.group === g.id; }).forEach(function (l, i) {
        grid.appendChild(el("a", { "class": "site-link ear-" + (i % 3), href: l.url, target: "_blank", rel: "noopener", "data-ext": "1", "data-site": l.key }, [
          el("span", { "class": "ear", "aria-hidden": "true", text: l.name.charAt(0) }),
          el("b", { text: l.name }), el("span", { "class": "note", text: l.note })
        ]));
      });
      box.appendChild(el("div", { "class": "group" }, [el("h3", { "class": "group-title", text: g.title }), grid]));
    });
  }

  $("searchForm").addEventListener("submit", function (e) { e.preventDefault(); $("q").blur(); dig($("q").value); });
  document.querySelectorAll("[data-dig]").forEach(function (b) { b.addEventListener("click", function () { var t = b.getAttribute("data-dig"); $("q").value = t; dig(t); }); });
  ["fUk", "fBin", "fVinyl", "fMax", "fCond"].forEach(function (id) { $(id).addEventListener("change", function () { readFilters(); if ($("q").value.trim() && !$("results").hidden) { if (id === "fVinyl") renderLinks($("q").value.trim(), store.filters); else dig($("q").value.trim()); } }); });

  // ---------- wantlist ----------
  function addWant(q, target, ref) {
    q = String(q || "").trim(); if (!q) return;
    var existing = store.want.filter(function (w) { return w.q.toLowerCase() === q.toLowerCase(); })[0];
    if (existing) { existing.target = Number(target) || existing.target; if (ref) existing.ref = ref; }
    else store.want.unshift({ id: Date.now().toString(36), q: q, target: Number(target) || 0, ref: ref || null, best: null, checked: null, hist: [] });
    save(); renderWant(); toast("Saved to Wantlist (tab B) with a " + gbp(Number(target) || 0) + " target. Change it there any time.");
  }
  function ago(t) { if (!t) return ""; var m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 2880 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago"; }
  // Small price-history line drawn from readings saved on this phone.
  function spark(hist, target) {
    var NS = "http://www.w3.org/2000/svg", W = 120, H = 34, P = 3;
    var vs = hist.map(function (p) { return p.v; }).concat(target > 0 ? [target] : []);
    var lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs), span = hi - lo || 1;
    var x = function (i) { return hist.length < 2 ? W / 2 : P + i * (W - 2 * P) / (hist.length - 1); };
    var y = function (v) { return H - P - (v - lo) * (H - 2 * P) / span; };
    var svg = document.createElementNS(NS, "svg"); svg.setAttribute("viewBox", "0 0 " + W + " " + H); svg.setAttribute("class", "spark"); svg.setAttribute("aria-hidden", "true");
    if (target > 0) { var tl = document.createElementNS(NS, "line"); tl.setAttribute("x1", 0); tl.setAttribute("x2", W); tl.setAttribute("y1", y(target)); tl.setAttribute("y2", y(target)); tl.setAttribute("class", "spark-target"); svg.appendChild(tl); }
    var pl = document.createElementNS(NS, "polyline"); pl.setAttribute("points", hist.map(function (p, i) { return x(i).toFixed(1) + "," + y(p.v).toFixed(1); }).join(" ")); pl.setAttribute("class", "spark-line"); svg.appendChild(pl);
    var last = hist[hist.length - 1], dot = document.createElementNS(NS, "circle"); dot.setAttribute("cx", x(hist.length - 1)); dot.setAttribute("cy", y(last.v)); dot.setAttribute("r", 3); dot.setAttribute("class", "spark-dot"); svg.appendChild(dot);
    return svg;
  }
  function historyBlock(w) {
    var tr = Deal.trend(w.hist);
    if (!tr) return null;
    if (!store.premium) return el("div", { "class": "w-hist locked" }, [stamp("locked", "Premium", null), el("span", { "class": "meta", text: "Price history: " + tr.points + " reading" + (tr.points > 1 ? "s" : "") + " saved" })]);
    var dir = tr.points < 2 ? "First reading" : tr.change < 0 ? "Down " + gbp(-tr.change) : tr.change > 0 ? "Up " + gbp(tr.change) : "No change";
    return el("div", { "class": "w-hist", role: "img", "aria-label": "Price history: low " + gbp(tr.low) + ", high " + gbp(tr.high) + ", " + dir.toLowerCase() + " since first check" }, [
      spark(w.hist, w.target),
      el("span", { "class": "meta", text: dir + (tr.points > 1 ? " since " + new Date(tr.since).toLocaleDateString("en-GB") : "") + " · low " + gbp(tr.low) + " · high " + gbp(tr.high) })
    ]);
  }
  function wantMeta(w) {
    if (!w.checked) return "Not checked yet" + (w.ref ? " · VG+ ref " + gbp(w.ref) : "");
    if (w.best == null) return "None for sale right now · " + ago(w.checked);
    if (!w.bestSrc) return "Lowest on Discogs " + gbp(w.best) + " + postage · " + ago(w.checked); // saved by 0.3
    return "Best delivered " + gbp(w.best) + (w.bestEst ? " (postage est.)" : "") + " on " + w.bestSrc + " · " + ago(w.checked);
  }
  function renderWant() {
    var ul = $("wantlist"); ul.innerHTML = "";
    $("wantEmpty").hidden = store.want.length > 0;
    $("checkAll").disabled = !store.want.length;
    renderAlertBar();
    store.want.forEach(function (w) {
      var hit = w.best != null && w.best <= w.target;
      ul.appendChild(el("li", { "class": "want" + (hit ? " hit" : "") }, [
        el("div", { "class": "w-body" }, [
          el("div", { "class": "q", text: w.q }),
          el("div", { "class": "meta", text: wantMeta(w) })
        ]),
        sticker(gbp(w.target), { top: "Target", label: "Target " + gbp(w.target) }),
        hit ? stamp("steal", "Below target", null) : null,
        historyBlock(w),
        el("div", { "class": "actions" }, [
          hit && w.bestUrl ? extLink("btn small primary", w.bestUrl, "Buy on " + w.bestSrc) : null,
          el("button", { "class": "btn small" + (hit && w.bestUrl ? "" : " primary"), type: "button", text: "Dig", onclick: function () { $("q").value = w.q; showTab("dig"); dig(w.q); } }),
          el("button", { "class": "btn small", type: "button", text: "Edit target", "aria-label": "Edit target for " + w.q, onclick: function () { editTarget(w, this.closest("li")); } }),
          el("button", { "class": "btn small", type: "button", "aria-label": "Remove " + w.q, text: "Remove", onclick: function () { store.want = store.want.filter(function (x) { return x.id !== w.id; }); save(); renderWant(); } })
        ])
      ]));
    });
  }
  // Inline target editor (a £ keypad field instead of the browser's prompt box).
  function editTarget(w, li) {
    var old = li.querySelector(".target-edit"); if (old) { old.querySelector("input").focus(); return; }
    var inp = el("input", { type: "number", inputmode: "decimal", min: "0", step: "0.01", value: w.target, "aria-label": "New target in pounds for " + w.q + ", postage included" });
    var form = el("form", { "class": "target-edit", onsubmit: function (e) { e.preventDefault(); var t = parseFloat(inp.value); if (isFinite(t) && t >= 0) { w.target = t; save(); renderWant(); toast("Target for " + w.q + " is now " + gbp(t)); } else inp.focus(); } }, [
      el("label", { text: "New target £ (with postage)" }), inp,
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
    if (!store.premium) { bar.appendChild(el("p", { "class": "hint", text: "Premium checks your wantlist each time you open Bin Raider and flags any copy that drops below your target." })); return; }
    var on = canNotify() && Notification.permission === "granted";
    bar.appendChild(el("p", { "class": "hint", text: "Alerts on: checked when you open Bin Raider, at most every 6 hours" + (store.lastAutoCheck ? " (last " + ago(store.lastAutoCheck) + ")" : "") + "." }));
    if (canNotify() && !on && Notification.permission !== "denied") bar.appendChild(el("button", { "class": "btn small", type: "button", id: "notifyBtn", text: "Also notify me", onclick: function () { Notification.requestPermission().then(function () { renderAlertBar(); }); } }));
  }
  function alertHits(hits) {
    if (!hits.length) return;
    var msg = hits.length === 1 ? hits[0].q + " is " + gbp(hits[0].best) + " delivered, under your " + gbp(hits[0].target) + " target" : hits.length + " records just dropped below your target";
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
      else if (!quiet) { var n = store.want.filter(function (w) { return w.best != null && w.best <= w.target; }).length; toast(n ? n + " below target" : "Nothing below target yet"); }
    });
  }
  $("checkAll").addEventListener("click", function () { checkWant(false); });
  function autoCheck() {
    if (!store.premium || !store.want.length || navigator.onLine === false) return;
    if (store.lastAutoCheck && Date.now() - store.lastAutoCheck < AUTO_MS) return;
    checkWant(true);
  }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") autoCheck(); });

  // ---------- calculator ----------
  Deal.GRADES.forEach(function (g) { $("cGrade").appendChild(el("option", { value: g.id, text: g.label })); });
  $("cGrade").value = "VG+";
  var SEG = [["pricey", 25], ["steep", 20], ["fair", 17], ["good", 18], ["steal", 20]];
  function calc() {
    var r = Deal.evaluate({ price: $("cPrice").value, postage: $("cPost").value, reference: $("cRef").value, grade: $("cGrade").value });
    var out = $("calcOut"); out.innerHTML = "";
    if (!r.ok || $("cPrice").value === "") { out.appendChild(el("div", { "class": "line", text: "Enter the asking price to see the total and score." })); return; }
    out.appendChild(el("div", { "class": "calc-total" }, [sticker(gbp(r.total), { big: true, top: "Total", label: "Total with postage " + gbp(r.total) }), el("span", { "class": "kicker", text: "incl. " + gbp(r.postage) + " postage" })]));
    out.appendChild(r.score != null ? verdictStamp(r.score, r.verdict, false) : stamp("ink", "Needs going rate", null));
    if (r.adjustedReference) {
      var meter = el("div", { "class": "meter", "aria-hidden": "true" });
      SEG.forEach(function (s) { meter.appendChild(el("span", { "class": "seg-" + s[0], style: "flex:" + s[1] })); });
      meter.appendChild(el("i", { style: "left:" + r.score + "%" })); out.appendChild(meter);
      out.appendChild(el("div", { "class": "line", text: (r.diff <= 0 ? gbp(-r.diff) + " (" + Math.abs(r.pct) + "%) under" : gbp(r.diff) + " (" + r.pct + "%) over") + " the going rate (" + gbp(r.adjustedReference) + " for a " + $("cGrade").value + " copy)." }));
      out.appendChild(el("div", { "class": "line", text: "Good deal at " + gbp(r.goodDealBelow) + " or less, postage included." }));
    } else out.appendChild(el("div", { "class": "line", text: "Add the going rate to get a verdict: type the album above and tap Get going rate." }));
  }
  $("refForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var q = $("cAlbum").value.trim(); if (!q) { $("cAlbum").focus(); return; }
    var btn = $("refBtn"); btn.disabled = true; btn.textContent = "Looking…"; $("refHint").textContent = "Checking eBay UK for " + q + "…";
    var f = store.filters;
    Data.search(q, { keys: store.keys, aff: store.aff, uk: f.uk }).then(function (res) {
      var ref = res.market ? res.market.value : (res.cheapest && res.cheapest.reference) || null;
      if (ref) {
        $("cRef").value = Number(ref).toFixed(2);
        if (res.market) store.lastMarket = { value: res.market.value, count: res.market.count, query: res.query };
        save();
        $("refHint").textContent = res.market ? "Going rate for " + q + ": typical delivered price of " + res.market.count + " LP copies on eBay UK. Change it if you like." : "Going rate for " + q + " from Discogs. Change it if you like.";
      } else $("refHint").textContent = "Couldn't work out a going rate for " + q + " (too few copies listed). Type one in if you know it.";
      calc();
    }, function (err) { $("refHint").textContent = Data.friendly(err).replace(" the shop links below will open when you're back online", " type a going rate in if you know it"); })
      .then(function () { btn.disabled = false; btn.textContent = "Get going rate"; });
  });
  ["cPrice", "cPost", "cRef", "cGrade"].forEach(function (id) { $(id).addEventListener("input", calc); $(id).addEventListener("change", calc); });
  $("calcForm").addEventListener("submit", function (e) { e.preventDefault(); });
  function prefillCalc(price, post, grade, ref) {
    $("cPrice").value = price != null ? Number(price).toFixed(2) : ""; $("cPost").value = post != null ? Number(post).toFixed(2) : "";
    $("cGrade").value = grade || "VG+"; if (ref) $("cRef").value = Number(ref).toFixed(2);
    calc(); showTab("calc");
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
  $("premium").addEventListener("change", function () { store.premium = this.checked; save(); if (last) { renderPick(last); renderPressings(last); renderEbay(last); } });
  $("wipe").addEventListener("click", function () {
    if (!confirm("Clear your wantlist, recent searches, saved prices and keys from this phone?")) return;
    localStorage.removeItem(KEY); Data.clearCache(); store = load(); writeSettings(); writeFilters(); renderRecent(); renderWant(); toast("Cleared");
  });

  // ---------- boot ----------
  writeFilters(); writeSettings(); renderChip(); renderRecent(); renderWant(); calc();
  setTimeout(autoCheck, 1500);
  var start = (location.hash || "").slice(1);
  if (["dig", "want", "calc", "set"].indexOf(start) >= 0) showTab(start);
  var qp = new URLSearchParams(location.search).get("q");
  if (qp) { $("q").value = qp; dig(qp); }

  var installEvt = null;
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); installEvt = e; var b = $("installBtn"); if (b) b.hidden = false; });
  $("installBtn").addEventListener("click", function () { if (!installEvt) return; installEvt.prompt(); installEvt.userChoice.then(function () { installEvt = null; $("installBtn").hidden = true; }); });
  if (native() || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches)) $("installPanel").hidden = true;

  if ("serviceWorker" in navigator && location.protocol === "https:" && !native()) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
  window.BinRaider = { checkWant: checkWant, dig: dig, addWant: addWant, prefillCalc: prefillCalc, store: function () { return store; } };
})();
