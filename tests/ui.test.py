"""Bin Raider UI tests (0.6.1: compare mode, Discogs off by default; "clean shop" + Scan and check).
The main run uses the shipped defaults at 5 sizes. One extra run at 412 px sets window.BR_CONFIG = {priceMode: "usual",
discogsCatalogue: true} to keep the 0.6.0 paths (usual price, verdicts, Discogs catalogue) working behind their switches. Runs the app in Chromium at phone sizes.
Discogs / eBay / MusicBrainz / Cover Art Archive calls are stubbed with Playwright route() fixtures so results are deterministic:
- Discogs (catalogue only, through the listings server): captured Portishead search; no marketplace endpoint may ever be called
- eBay: recorded live answers for Portishead Dummy (keyword + GTIN) and Fleetwood Mac Rumours (worldwide); 500 for "Massive Attack"
- MusicBrainz: recorded live answers for barcodes 042282852212 / 075992731324, cat. no. K 56344 and the Rumours release group
- Camera: a fake getUserMedia stream + fake BarcodeDetector; one run with no BarcodeDetector decodes a drawn EAN-13 with the bundled ZXing
One final smoke check hits the real network (no stubs) unless --no-real.
Run from app/: serve www on :8765 (NO_PROXY=127.0.0.1 python3 -m http.server 8765 --directory www), then python3 tests/ui.test.py"""
import json, os, re, sys, urllib.parse
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8765/index.html"
FIX = os.path.join(os.path.dirname(__file__), "fixtures")
SHOTS = os.path.join(os.path.dirname(__file__), "screens")
os.makedirs(SHOTS, exist_ok=True)
SIZES = [("zoom200-206x457", 206, 457), ("small-320x640", 320, 640), ("galaxy-a-360x800", 360, 800), ("pixel-8-412x915", 412, 915), ("galaxy-s24-ultra-480x1040", 480, 1040)]
ONLY = [a for a in sys.argv[1:] if not a.startswith("--")]
if ONLY: SIZES = [s for s in SIZES if any(o in s[0] for o in ONLY)]
NO_REAL = "--no-real" in sys.argv
OUT = os.environ.get("UI_RESULTS", os.path.join(os.path.dirname(__file__), "ui-results.json"))
results = []
def check(name, cond, detail=""):
    results.append(("PASS" if cond else "FAIL", name, str(detail)[:300]))
    if os.environ.get("UI_PROGRESS"): print(results[-1][0], name, str(detail)[:200] if not cond else "", flush=True)

def fx(name): return open(os.path.join(FIX, name)).read()
J = {"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"}

def make_router(log):
    def handle(route):
        req = route.request; u = urllib.parse.urlparse(req.url); qs = urllib.parse.parse_qs(u.query)
        log.append({"url": req.url, "auth": req.headers.get("authorization")})
        path = u.path[len("/discogs"):] if u.path.startswith("/discogs/") else u.path
        if path == "/database/search" and qs.get("barcode") == ["5012345678900"]:
            return route.fulfill(status=200, headers=J, body=json.dumps({"results": [{"id": 99, "type": "release", "title": "Some Band - Some LP", "year": "1983", "country": "UK", "label": ["Rough Trade"], "catno": "ROUGH 61", "format": ["Vinyl", "LP", "Album"], "barcode": ["5 012345 678900"]}]}))
        if path == "/database/search" and (qs.get("barcode") or qs.get("catno")):
            return route.fulfill(status=200, headers=J, body=fx("search-empty.json"))
        if path == "/database/search":
            q = (qs.get("q") or [""])[0].lower()
            if "ratelimit" in q: return route.fulfill(status=429, headers=J, body='{"message": "You are making requests too quickly."}')
            if "zzqq" in q or "rumours" in q: return route.fulfill(status=200, headers=J, body=fx("search-empty.json"))
            return route.fulfill(status=200, headers=J, body=fx("search-portishead.json"))
        m = re.match(r"^/marketplace/stats/(\d+)$", path)
        if m:
            f = os.path.join(FIX, "stats-%s.json" % m.group(1))
            return route.fulfill(status=200, headers=J, body=open(f).read() if os.path.exists(f) else '{"num_for_sale":0,"lowest_price":null}')
        if path.startswith("/marketplace/price_suggestions/"):
            if not req.headers.get("authorization"): return route.fulfill(status=401, headers=J, body='{"message":"You must authenticate to access this resource."}')
            return route.fulfill(status=200, headers=J, body=fx("price-suggestions-sample.json"))
        return route.fulfill(status=404, headers=J, body="{}")
    return handle

def make_worker(dlog, elog):
    discogs = make_router(dlog)
    def worker(route):
        u = route.request.url; pu = urllib.parse.urlparse(u); qs = urllib.parse.parse_qs(pu.query)
        if pu.path.startswith("/discogs/"): return discogs(route)
        if pu.path.startswith("/mb/"): return route.fulfill(status=404, headers=J, body="not found")  # 0.6 route not deployed yet
        elog.append(u)
        if qs.get("gtin") == ["0042282852212"]: return route.fulfill(status=200, headers=J, body=fx("ebay-dummy-gtin-live.json"))
        if qs.get("gtin"): return route.fulfill(status=200, headers=J, body='{"total":0}')
        q = qs.get("q", [""])[0].lower()
        if "rumours" in q: return route.fulfill(status=200, headers=J, body=fx("ebay-rumours-worldwide-live.json"))
        if "portishead" in q: return route.fulfill(status=200, headers=J, body=fx("ebay-dummy-live.json"))
        if "zzqq" in q: return route.fulfill(status=200, headers=J, body='{"total":0}')
        if "ratelimit" in q: return route.fulfill(status=429, headers=dict(J, **{"Retry-After": "30"}), body='{"errors":[{"message":"Too many requests"}]}')
        return route.fulfill(status=500, headers=J, body="{}")  # eBay down for everything else (e.g. Massive Attack)
    return worker

def make_mb(mlog):
    def mb(route):
        u = urllib.parse.urlparse(route.request.url); q = urllib.parse.parse_qs(u.query).get("query", [""])[0]
        mlog.append({"url": route.request.url, "ua": route.request.headers.get("user-agent")})
        if u.path == "/ws/2/release-group": return route.fulfill(status=200, headers=J, body=fx("mb-rg-rumours.json") if "rumours" in q.lower() else '{"release-groups":[]}')
        for code, f in [("042282852212", "mb-barcode-042282852212.json"), ("075992731324", "mb-barcode-075992731324.json"), ("K 56344", "mb-catno-K56344.json")]:
            if code in q: return route.fulfill(status=200, headers=J, body=fx(f))
        return route.fulfill(status=200, headers=J, body='{"releases":[],"count":0}')
    return mb

COVER = open(os.path.join(FIX, "rumours-cover.jpg"), "rb").read()

# Fake camera: a canvas stream. FAKE_DETECTOR adds a BarcodeDetector that "sees" window.__code after two frames.
# EAN13_CANVAS draws a real EAN-13 on the canvas so the bundled ZXing reader can decode it (no BarcodeDetector).
CAMERA = """(() => {
  const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
  window.__drawCode = (code) => {
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, 640, 480);
    if (!code) return;
    const L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
    const Gc = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
    const R = L.map(p => p.split('').map(b => b === '0' ? '1' : '0').join(''));
    const P = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
    const d = code.split('').map(Number), par = P[d[0]];
    let bits = '101'; for (let i = 1; i <= 6; i++) bits += par[i - 1] === 'L' ? L[d[i]] : Gc[d[i]];
    bits += '01010'; for (let i = 7; i <= 12; i++) bits += R[d[i]]; bits += '101';
    const m = 4, x0 = (640 - bits.length * m) / 2; c.fillStyle = '#000';
    for (let i = 0; i < bits.length; i++) if (bits[i] === '1') c.fillRect(x0 + i * m, 140, m, 200);
  };
  window.__drawCode(window.__ean13 || '');
  const stream = cv.captureStream ? cv.captureStream(10) : null;
  setInterval(() => window.__drawCode(window.__ean13 || ''), 200);
  const md = navigator.mediaDevices || {}; if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: md });
  window.__gum = 0;
  md.getUserMedia = (c) => { window.__gum++; window.__gumArgs = c; if (window.__deny) { const e = new Error('denied'); e.name = 'NotAllowedError'; return Promise.reject(e); } return Promise.resolve(stream); };
})();"""
FAKE_DETECTOR = """window.__code = '042282852212'; window.__reads = 0;
window.BarcodeDetector = class { constructor(o) { window.__fmts = o && o.formats; } static getSupportedFormats() { return Promise.resolve(['ean_13','upc_a','ean_8','upc_e','qr_code']); }
  detect() { window.__reads++; return Promise.resolve(window.__reads > 2 && window.__code ? [{ rawValue: window.__code, format: 'upc_a' }] : []); } };"""
BANNED = re.compile(r"usual price|good deal|overpriced|\bsteal\b|\bpass\b", re.I)
# visible text of a view, without eBay listing titles (a seller can write anything in a title)
VISIBLE = """(sel => { const root = document.querySelector(sel); const c = root.cloneNode(true); c.querySelectorAll('.copy-title, .listing, [hidden], script, style').forEach(n => n.remove());
  const walk = (src, dst) => { [...src.children].forEach((k, i) => { const d = dst.children[i]; if (!d) return; if (getComputedStyle(k).display === 'none') d.setAttribute('data-gone', '1'); else walk(k, d); }); }; walk(root, c);
  c.querySelectorAll('[data-gone]').forEach(n => n.remove()); return c.textContent; })"""
NO_DETECTOR = "try { delete window.BarcodeDetector; } catch (e) {} window.BarcodeDetector = undefined; window.__ean13 = '0042282852212';"

def proxy_from_env():
    p = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    if not p: return None
    u = urllib.parse.urlparse(p)
    out = {"server": "%s://%s:%s" % (u.scheme, u.hostname, u.port), "bypass": "127.0.0.1,localhost"}
    if u.username: out["username"] = urllib.parse.unquote(u.username); out["password"] = urllib.parse.unquote(u.password or "")
    return out

TAP = """[...document.querySelectorAll('.tabs button, .view.active .btn, .view.active a.site-link, .view.active .chip, .view.active .filters summary, .view.active .more-link, .view.active .jump-link, .icon-btn, .brand-btn, .view.active a.copy-title')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.height<44||r.width<44)}).map(e=>e.className+':'+e.textContent.slice(0,20)+':'+Math.round(e.getBoundingClientRect().width)+'x'+Math.round(e.getBoundingClientRect().height))"""
CLIP = """[...document.querySelectorAll('.view.active .copy-price b, .view.active .pill, .view.active .hero-title, .view.active .btn, .tabs .lbl, .view.active .site-link b, #best .price, .view.active h2, .view.active h3')].filter(e=>e.getBoundingClientRect().width>0 && e.scrollWidth > e.clientWidth + 1).map(e=>e.className+':'+e.textContent.slice(0,24))"""
# words cut in half: an element whose text wraps inside a word (narrow boxes); checks single-word lines don't break mid-word
MIDWORD = """[...document.querySelectorAll('.view.active .btn, .view.active .pill, .tabs .lbl, .view.active h2, .view.active .copy-price b, #best .price')].filter(e=>{if(!e.getBoundingClientRect().width) return false; const w=e.textContent.trim().split(/\\s+/); const r=document.createRange(); r.selectNodeContents(e); const rects=[...r.getClientRects()]; if(rects.length<2) return false; return w.length < rects.filter((x,i,a)=>i===0||Math.abs(x.top-a[i-1].top)>2).length;}).map(e=>e.textContent.trim().slice(0,24))"""

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/chromium'), args=["--no-sandbox"])
    for label, w, h in SIZES:
        shot = lambda name, full=False: pg.screenshot(path=os.path.join(SHOTS, f"{label}-{name}.png"), full_page=full)
        ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="en-GB")
        log = []; elog = []; mlog = []; reqs = []
        ctx.add_init_script(CAMERA); ctx.add_init_script(FAKE_DETECTOR)
        ctx.route("https://api.discogs.com/**", make_router(log))
        ctx.route("https://api.ebay.com/**", lambda r: r.fulfill(status=500, body="{}"))
        ctx.route("https://bin-raider-listings.pennyfar.workers.dev/**", make_worker(log, elog))
        ctx.route("https://musicbrainz.org/**", make_mb(mlog))
        ctx.route("https://coverartarchive.org/**", lambda r: r.fulfill(status=200, headers={"Content-Type": "image/jpeg"}, body=COVER) if "416bb5e5" in r.request.url else r.fulfill(status=404, body=""))
        ctx.route("https://itunes.apple.com/**", lambda r: (reqs.append("ITUNES " + r.request.url), r.abort()))
        ctx.route("https://i.discogs.com/**", lambda r: r.abort())
        ctx.route("https://i.ebayimg.com/**", lambda r: r.abort())
        pg = ctx.new_page(); errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
        pg.on("request", lambda r: reqs.append(r.method + " " + r.url))
        pg.goto(BASE); pg.wait_for_timeout(400)
        def overflow(): return pg.evaluate(f"Math.max(document.documentElement.scrollWidth, window.innerWidth) - {w}")  # innerWidth grows past w if anything ever overflowed
        body = pg.inner_text("body")
        # ---- opening screen ----
        check(f"{label}: no LIVE badge / BIN A-Z / Dig wording; offline note hidden while online", not re.search(r"\bLIVE\b|BIN A|A–Z|\bDig\b", body) and pg.locator("#srcChip").is_hidden(), body[:120])
        check(f"{label}: no mock wording on home", "mock" not in body.lower())
        check(f"{label}: opening screen: value line, search box first, 7 popular searches, How it works", pg.inner_text("#valueLine").startswith("Find the cheapest vinyl in the UK, postage included") and pg.locator(".popular .chip").count() == 7 and pg.locator(".how li").count() == 3
              and pg.evaluate("document.getElementById('searchForm').getBoundingClientRect().top < document.querySelector('.popular').getBoundingClientRect().top"))
        check(f"{label}: Scan button on the Search tab, with a camera icon, above the fold", pg.locator("#scanBtn").is_visible() and pg.locator("#scanBtn use[href='#i-camera']").count() == 1 and "Scan" in pg.inner_text("#scanBtn") and (w < 320 or pg.evaluate("document.getElementById('scanBtn').getBoundingClientRect().bottom") <= h))
        check(f"{label}: opening line no longer promises Discogs prices", "eBay and Discogs" not in body)
        check(f"{label}: header info button doesn't cover the logo", pg.evaluate("(() => { const c = document.getElementById('infoBtn').getBoundingClientRect(); const l = document.querySelector('.brand-btn').getBoundingClientRect(); return l.right <= c.left + 1; })()"))
        check(f"{label}: bottom tabs Search / Saved / Price check / Settings with icons", pg.eval_on_selector_all(".tabs button", "els => els.map(e => e.textContent.trim())") == ["Search", "Saved", "Price check", "Settings"] and pg.locator(".tabs button svg").count() == 4)
        check(f"{label}: home no horizontal overflow", overflow() <= 0, overflow())
        check(f"{label}: home: no word cut in half", not pg.evaluate(MIDWORD), pg.evaluate(MIDWORD))
        small = pg.evaluate(TAP); check(f"{label}: home tap targets >= 44px", not small, small)
        for v, old in [("saved", "want"), ("check", "calc"), ("settings", "set")]:
            pg2 = ctx.new_page(); pg2.goto(BASE + "?fresh=" + v + "#" + old); pg2.wait_for_timeout(300)
            ov = pg2.evaluate(f"Math.max(document.documentElement.scrollWidth, window.innerWidth) - {w}")
            check(f"{label}: {v} view (fresh load, old #{old} link) shows and has no horizontal overflow", ov <= 0 and pg2.locator(f"#view-{v}").is_visible(), ov); pg2.close()
        shot("1-open")
        # ---- search: eBay facts only (compare mode), Discogs off ----
        n0 = len(log)
        pg.locator(".popular .chip", has_text="Dummy").click(); pg.wait_for_selector("#best")
        check(f"{label}: popular search fills the search box", pg.input_value("#q") == "Portishead Dummy")
        check(f"{label}: DISCOGS OFF: no Discogs request at all, no versions list", len(log) == 0 and not any("discogs" in r for r in reqs) and pg.locator("#crate").is_hidden(), [c["url"] for c in log][:3])
        bt = pg.inner_text("#best")
        check(f"{label}: COMPARE: 'Cheapest delivered' eBay UK all-in copy, postage included, no deal label", "Cheapest delivered" in bt and "postage" in bt and "est." not in bt and pg.locator("#best .pill").count() == 0 and pg.locator("#best a", has_text="View on eBay").count() == 1, bt[:160])
        rg = pg.inner_text("#range")
        check(f"{label}: COMPARE: 'UK copies right now: £low to £high delivered (N copies)'", "UK copies right now" in rg and re.search(r"£\d+\.\d\d to £\d+\.\d\d", rg) and re.search(r"Delivered \(\d+ copies\)", rg), rg)
        check(f"{label}: COMPARE: one 'Cheapest delivered' tag in the list, no other labels, no Check price buttons", pg.locator("#copies .pill").count() == 1 and pg.locator("#copies .pill.cheap").count() == 1 and pg.locator("#view-search button", has_text="Check").count() == 0)
        vt = pg.evaluate(VISIBLE + "('#view-search')")
        check(f"{label}: COMPARE: no usual price / Good deal / Overpriced / Steal / Pass wording on the results", not BANNED.search(vt), BANNED.findall(vt)[:3])
        check(f"{label}: eBay block marked as eBay and kept apart", pg.locator("#best.ebay-src").count() == 1)
        ft = pg.inner_text("#resultsFoot")
        check(f"{label}: footnote: no Discogs estimate or VAT note any more", "(est.)" not in ft and "Discogs" not in ft, ft)
        check(f"{label}: no mock UI", pg.locator(".mock-banner").count() == 0 and "mock" not in pg.inner_text("body").lower())
        links = pg.locator("a.site-link").count(); check(f"{label}: 18 other-shop links", links == 18, links)
        lh = pg.eval_on_selector_all("a.site-link", "els => els.map(e => [e.dataset.site, e.href, e.target])")
        check(f"{label}: shop links open in new tab with query", all(t == "_blank" and "Portishead" in hr for _, hr, t in lh))
        check(f"{label}: musicMagpie note mentions all formats", "all formats" in pg.inner_text('a[data-site="magpie"]'))
        check(f"{label}: DISCOGS OFF: no versions list or 'versions on Discogs' link", pg.locator("#allPressings").is_hidden() and pg.locator("#crate").is_hidden())
        check(f"{label}: Check other shops jump link", pg.locator(".jump-link", has_text="Check other shops").count() == 1)
        check(f"{label}: results no horizontal overflow", overflow() <= 0, overflow())
        small = pg.evaluate(TAP); check(f"{label}: tap targets >= 44px", not small, small)
        clipped = pg.evaluate(CLIP); check(f"{label}: no clipped text in prices/labels/titles/buttons/tabs", not clipped, clipped)
        mw = pg.evaluate(MIDWORD); check(f"{label}: results: no word cut in half", not mw, mw)
        shot("2-results-dummy")
        n1 = len(log) + len(mlog); pg.click("#digBtn"); pg.wait_for_selector("#best"); pg.wait_for_timeout(200)
        check(f"{label}: repeat search: MusicBrainz served from cache (eBay prices always fresh)", len(log) + len(mlog) == n1)
        # ---- Price check (compare mode: only a price the person types is a reference) ----
        pg.click('.tabs button[data-tab="check"]'); pg.wait_for_timeout(100)
        check(f"{label}: Price check: no usual price filled in from eBay, condition picker hidden, 'Find cheapest online'", pg.input_value("#cRef") == "" and pg.locator("#cGrade").is_hidden() and pg.inner_text("#refBtn") == "Find cheapest online" and "Your price" in pg.inner_text("#view-check"))
        pg.fill("#cAlbum", "Portishead Dummy"); pg.fill("#cPrice", "12"); pg.fill("#cPost", "3.50"); pg.fill("#cRef", "20")
        co = pg.inner_text("#calcOut")
        check(f"{label}: price check maths 12 + 3.50 vs your 20 -> £15.50, 'Well under your price'", "£15.50" in co and pg.locator("#calcOut .pill.good", has_text="Well under your price").count() == 1 and "less than your price of £20.00" in co, co[:160])
        pg.fill("#cPrice", "19"); co = pg.inner_text("#calcOut")
        check(f"{label}: price check 19 + 3.50 vs your 20 -> 'Over your price'", pg.locator("#calcOut .pill.over", has_text="Over your price").count() == 1, co[:120])
        pg.fill("#cPrice", "16"); check(f"{label}: price check 16 + 3.50 vs your 20 -> 'Close to your price'", pg.locator("#calcOut .pill.fair", has_text="Close to your price").count() == 1)
        pg.fill("#cPrice", "12"); pg.click("#refBtn"); pg.wait_for_function("document.getElementById('refBtn').textContent === 'Find cheapest online' && !document.getElementById('refBtn').disabled", timeout=10000)
        rh = pg.inner_text("#refHint")
        check(f"{label}: Find cheapest online fills an info line with a real listing, never the reference", re.search(r"Cheapest UK copy of Portishead Dummy on eBay right now: £\d+\.\d\d delivered", rh) and pg.locator("#refHint a", has_text="View it").count() == 1 and pg.input_value("#cRef") == "20" and "Cheapest UK copy on eBay right now" in pg.inner_text("#calcOut"), [rh, pg.input_value("#cRef")])
        pg.fill("#cRef", ""); pg.click("#refBtn"); pg.wait_for_function("!document.getElementById('refBtn').disabled", timeout=10000); pg.wait_for_timeout(100)
        check(f"{label}: with no price of your own: total only, no label, reference stays empty", pg.input_value("#cRef") == "" and pg.locator("#calcOut .pill").count() == 0 and "Type your own price" in pg.inner_text("#calcOut"))
        vt = pg.evaluate(VISIBLE + "('#view-check')")
        check(f"{label}: COMPARE: Price check has no usual price / Good deal / Overpriced wording", not BANNED.search(vt), BANNED.findall(vt)[:3])
        pg.fill("#cRef", "20")
        check(f"{label}: condition picker uses plain words first", pg.eval_on_selector("#cGrade option[value='VG+']", "e => e.textContent") == "Very good (VG+)")
        check(f"{label}: price check no horizontal overflow", overflow() <= 0)
        mw = pg.evaluate(MIDWORD); check(f"{label}: price check: no word cut in half", not mw, mw)
        pg.evaluate("window.scrollTo(0, document.body.scrollHeight)"); pg.wait_for_timeout(100); shot("4-pricecheck")
        # ---- Saved ----
        pg.click('.tabs button[data-tab="search"]'); pg.locator(".save-btn").click()
        pg.click('.tabs button[data-tab="saved"]'); pg.wait_for_timeout(100)
        check(f"{label}: Save adds the album to Saved", pg.locator(".want").count() == 1 and pg.inner_text("#savedTitle") == "Saved albums")
        pg.fill("#wQ", "Fleetwood Mac Rumours"); pg.fill("#wT", "100"); pg.click("#wantForm button")
        pg.click("#checkAll"); pg.wait_for_function("document.getElementById('checkAll').textContent==='Check prices'", timeout=15000)
        check(f"{label}: Check prices flags an album under its £100 price", pg.locator(".want.hit").count() >= 1 and "Under your price" in pg.inner_text("#wantlist"))
        wl = pg.inner_text("#wantlist")
        check(f"{label}: Saved says where the price is from (eBay UK, with postage), never Discogs", re.search(r"Cheapest £\d+\.\d\d with postage on eBay UK", wl) and "Discogs" not in wl and "est." not in wl, wl[:200])
        check(f"{label}: price history line drawn after a check", pg.locator(".want .w-hist svg.spark").count() == 2)
        check(f"{label}: hit shows View on eBay link", pg.locator(".want.hit a", has_text="View on eBay").count() >= 1)
        check(f"{label}: alerts bar explains when checks run", "checked when you open Bin Raider" in pg.inner_text("#alertBar"))
        pg.click("#checkAll"); pg.wait_for_function("document.getElementById('checkAll').textContent==='Check prices'", timeout=15000)
        check(f"{label}: re-check within the hour keeps one reading", pg.evaluate("BinRaider.store().want.every(w => w.hist.length === 1)"))
        pg.evaluate("BinRaider.store().want.forEach(w => { if (w.hist.length) w.hist = [{t: Date.now()-86400000*3, v: 60}].concat(w.hist); })"); pg.click('.tabs button[data-tab="search"]'); pg.click('.tabs button[data-tab="saved"]')
        pg.evaluate("document.getElementById('checkAll').click()"); pg.wait_for_function("document.getElementById('checkAll').textContent==='Check prices'", timeout=15000)
        check(f"{label}: history shows drop since first reading", re.search(r"Down £\d+\.\d\d", pg.inner_text("#wantlist")), pg.inner_text("#wantlist")[:300])
        pg.locator("#wantlist button", has_text="Change price").first.click(); pg.wait_for_timeout(100)
        check(f"{label}: Change price opens an inline £ field (no prompt box)", pg.locator(".target-edit input[inputmode=decimal]").count() == 1 and pg.locator(".target-edit label").count() == 1)
        pg.fill(".target-edit input", "22"); pg.click(".target-edit button[type=submit]"); pg.wait_for_timeout(100)
        check(f"{label}: new price saved", pg.evaluate("BinRaider.store().want.some(w => w.target === 22)"))
        pg.reload(); pg.wait_for_timeout(300); pg.click('.tabs button[data-tab="saved"]')
        check(f"{label}: saved albums survive reload (kept on the phone)", pg.locator(".want").count() == 2)
        check(f"{label}: Saved no horizontal overflow", overflow() <= 0)
        small = pg.evaluate(TAP); check(f"{label}: Saved tap targets >= 44px", not small, small)
        shot("3-saved")
        # ---- 0.5 data on the phone: Discogs prices are dropped on first run of 0.6 ----
        pg.evaluate("""localStorage.setItem('binraider.v1', JSON.stringify({ want: [{ id: 'old', q: 'Old Discogs Save', target: 30, ref: 29.18, best: 21.17, bestSrc: 'Discogs', bestEst: true, bestUrl: 'https://www.discogs.com/sell/release/1', checked: Date.now(), hist: [{t: Date.now(), v: 21.17}] }] })); localStorage.setItem('binraider.cache.v2', '{"x":{"t":1,"v":{"lowest_price":5}}}');""")
        pg.reload(); pg.wait_for_timeout(300)
        old = pg.evaluate("(() => { const w = BinRaider.store().want[0]; return [w.best, w.bestSrc, w.ref, w.hist.length, localStorage.getItem('binraider.cache.v2')]; })()")
        check(f"{label}: 0.5 Discogs prices saved on the phone are removed (Saved + old cache)", old == [None, None, None, 0, None], old)
        pg.evaluate("localStorage.removeItem('binraider.v1')"); pg.reload(); pg.wait_for_timeout(300)
        # ---- Settings (compare mode, Discogs off) ----
        pg.click('.tabs button[data-tab="settings"]'); pg.evaluate("document.querySelector('details.advanced').open=true"); pg.wait_for_timeout(200)
        pg.evaluate("window.scrollTo(0,0)"); shot("5-settings")
        pp = pg.inner_text("#pricesPanel")
        check(f"{label}: Settings explains what each price includes ('Cheapest delivered'), no deal bands, no Discogs", all(t in pp for t in ["Buyer Protection fee", "import fees or VAT", "Cheapest delivered", "not what copies sold for", "cheaper online"]) and not BANNED.search(pp) and "Discogs" not in pp and "(est.)" not in pp, pp[:300])
        ab = pg.inner_text("#about")
        check(f"{label}: about line: 0.6.1, MusicBrainz, Cover Art Archive, ZXing; no Discogs (switched off), no Apple", all(t in ab for t in ["Bin Raider 0.6.1", "MusicBrainz", "Cover Art Archive", "ZXing"]) and "Discogs" not in ab and "Apple" not in ab, ab)
        check(f"{label}: DISCOGS OFF: no Discogs token field in Settings", pg.locator("#kDiscogs").is_hidden() and "Discogs" not in pg.evaluate(VISIBLE + "('#view-settings')"))
        vt = pg.evaluate(VISIBLE + "('#view-settings')")
        check(f"{label}: COMPARE: Settings has no usual price / Good deal / Overpriced / Steal / Pass wording", not BANNED.search(vt), BANNED.findall(vt)[:3])
        check(f"{label}: Settings: camera privacy line + privacy page link", "never uploaded" in pg.inner_text("#view-settings") and pg.locator("#view-settings a[href='privacy.html']").count() == 1)
        check(f"{label}: Settings uses plain wording", "Clear saved albums and search history" in pg.inner_text("#wipe") and "Add Bin Raider to your home screen" in pg.inner_text("#installPanel"))
        pg.click('.tabs button[data-tab="search"]'); pg.fill("#q", "Portishead Dummy"); pg.click("#digBtn"); pg.wait_for_selector("#best"); pg.wait_for_timeout(200)
        pg.click('.tabs button[data-tab="settings"]'); pg.evaluate("document.querySelector('details.advanced').open=true"); pg.uncheck("#premium"); pg.click('.tabs button[data-tab="search"]')
        lk = pg.evaluate("[document.querySelectorAll('#copies .pill.locked').length, document.querySelectorAll('#copies .pill.cheap').length]")
        check(f"{label}: free tier: nothing to lock in compare mode, cheapest tag still shown", lk == [0, 1], lk)
        pg.click('.tabs button[data-tab="settings"]'); pg.evaluate("document.querySelector('details.advanced').open=true"); pg.check("#premium")
        # ---- eBay all-in path: recorded live Rumours answer (worldwide, with overseas / calculated postage) ----
        pg.click('.tabs button[data-tab="search"]'); pg.locator("#filters summary").click(); pg.uncheck("#fUk")
        pg.fill("#q", "Fleetwood Mac Rumours"); pg.click("#digBtn"); pg.wait_for_selector("#best"); pg.wait_for_timeout(400)
        check(f"{label}: results header: Cover Art Archive sleeve, title Rumours, artist, Save, MusicBrainz credit", pg.locator(".hero .art.big img[src^='https://coverartarchive.org/']").count() == 1 and pg.inner_text("#albumTitle") == "Rumours" and "Fleetwood Mac" in pg.inner_text(".hero") and pg.locator(".hero .save-btn").count() == 1 and "Cover Art Archive" in pg.inner_text(".hero") and pg.locator(".hero a.credit-link", has_text="MusicBrainz").count() == 1)
        check(f"{label}: no Apple / iTunes requests at all", not any("itunes" in r or "mzstatic" in r for r in reqs), [r for r in reqs if "itunes" in r][:2])
        rg = pg.inner_text("#range")
        check(f"{label}: UK range card on the all-in basis (no usual price)", "UK copies right now" in rg and "UK sellers only, postage included" in rg and "Usual" not in rg and re.search(r"Delivered \(\d+ copies\)", rg), rg)
        bt = pg.inner_text("#best")
        allin_n = pg.evaluate("[...document.querySelectorAll('#copies .copy')].filter(li => !li.classList.contains('partial')).length")
        check(f"{label}: range counts only the all-in copies", ("Delivered (%d copies)" % allin_n) in rg, [rg, allin_n])
        check(f"{label}: Cheapest delivered card: 'UK seller, postage included', View on eBay, no deal label", "Cheapest delivered" in bt and re.search(r"UK seller, postage\s+included", bt) and pg.locator("#best a", has_text="View on eBay").count() == 1 and pg.locator("#best .pill").count() == 0, bt[:200])
        rows = pg.evaluate("""[...document.querySelectorAll('#copies .copy')].map(li=>({partial: li.classList.contains('partial'), pill: !!li.querySelector('.pill:not(.locked)'), price: li.querySelector('.copy-price b').textContent, sub: li.querySelector('.copy-sub').textContent}))""")
        check(f"{label}: All copies list shown, cheapest first", pg.locator("#ebayBox h2", has_text="All copies").count() == 1 and len(rows) >= 5)
        check(f"{label}: 'Cheapest delivered' tag sits on the first all-in copy, and matches the card", [i for i, r in enumerate(rows) if r["pill"]] == [0] and not rows[0]["partial"] and rows[0]["price"] == pg.inner_text("#bestPrice"), [(r["price"], r["pill"]) for r in rows[:3]])
        part = [r for r in rows if r["partial"]]
        check(f"{label}: copies without a full UK price get no verdict and say why", all(not r["pill"] and re.search(r"Postage not shown|import fees or VAT|current bid", r["sub"]) and "+" in r["price"] for r in part), part[:3])
        pg.evaluate("document.querySelector('#ebayBox .more-btn') && document.querySelector('#ebayBox .more-btn').click()"); pg.wait_for_timeout(100)
        allrows = pg.evaluate("""[...document.querySelectorAll('#copies .copy')].map(li=>({partial: li.classList.contains('partial'), sub: li.querySelector('.copy-sub').textContent}))""")
        check(f"{label}: recorded live answer has overseas copies, all flagged", any("import fees or VAT" in r["sub"] for r in allrows) and all(r["partial"] for r in allrows if "Ships from" in r["sub"]), len(allrows))
        check(f"{label}: Show all copies reveals the rest", pg.locator("#copies .copy[hidden]").count() == 0 and pg.locator("#ebayBox .more-btn").count() == 0)
        ft = pg.inner_text("#resultsFoot")
        check(f"{label}: footnote doesn't claim every price includes postage when some don't", "Every price includes postage" not in ft and "except" in ft, ft)
        check(f"{label}: eBay results no overflow", overflow() <= 0, overflow())
        small = pg.evaluate(TAP); check(f"{label}: eBay results tap targets >= 44px", not small, small)
        clipped = pg.evaluate(CLIP); check(f"{label}: eBay results nothing clipped", not clipped, clipped)
        mw = pg.evaluate(MIDWORD); check(f"{label}: eBay results no word cut in half", not mw, mw)
        pg.evaluate("window.scrollTo(0,0)"); shot("2-results-rumours")
        pg.evaluate("document.getElementById('ebayBox').scrollIntoView()"); shot("2c-results-rumours-list")
        pg.locator("#filters summary").click(); pg.check("#fUk"); pg.locator("#filters summary").click() if pg.locator("#filters[open]").count() else None
        # ---- eBay down note, errors, no results, offline ----
        pg.click('.tabs button[data-tab="search"]'); pg.fill("#q", "Massive Attack Blue Lines"); pg.click("#digBtn"); pg.wait_for_selector("#ebayNote")
        check(f"{label}: eBay server down -> honest note, link still offered", "Tap eBay UK under Other shops" in pg.inner_text("#ebayNote"), pg.inner_text("#ebayNote"))
        pg.fill("#q", "ratelimit test"); pg.click("#digBtn"); pg.wait_for_selector(".status.error")
        t = pg.inner_text("#status"); check(f"{label}: 429 shows friendly slow-down + countdown", "slow down" in t.lower() and "Try again in" in t, t)
        check(f"{label}: links still shown on error", pg.locator("a.site-link").count() == 18)
        check(f"{label}: error state no overflow", overflow() <= 0)
        shot("6-error-429")
        pg.fill("#q", "zzqq nothing"); pg.click("#digBtn"); pg.wait_for_selector("#pick .note-card")
        check(f"{label}: no results message", "No vinyl found" in pg.inner_text("#pick"))
        ctx.set_offline(True); pg.evaluate("window.dispatchEvent(new Event('offline'))"); pg.wait_for_timeout(100)
        pg.fill("#q", "Some Offline Album"); pg.click("#digBtn"); pg.wait_for_selector(".status.error")
        check(f"{label}: offline message + offline note in header", "offline" in pg.inner_text("#status").lower() and pg.locator("#srcChip").is_visible())
        check(f"{label}: offline state no horizontal overflow", pg.evaluate("document.documentElement.scrollWidth") <= w and pg.evaluate("innerWidth") == w, [pg.evaluate("document.documentElement.scrollWidth"), pg.evaluate("innerWidth")])
        ctx.set_offline(False); pg.evaluate("window.dispatchEvent(new Event('online'))")
        # ---- back to the opening screen ----
        pg.click("#homeBtn"); pg.wait_for_timeout(100)
        check(f"{label}: logo returns to the opening screen with recent searches", pg.locator("#valueLine").is_visible() and pg.locator("#recent .chip").count() >= 1)
        check(f"{label}: opening screen with long recent searches: no horizontal overflow", pg.evaluate("document.documentElement.scrollWidth") <= w and pg.evaluate("innerWidth") == w, [pg.evaluate("document.documentElement.scrollWidth"), pg.evaluate("innerWidth")])
        # ---- affiliate tagging ----
        pg.click('.tabs button[data-tab="settings"]', timeout=5000)
        pg.evaluate("document.querySelector('details.advanced').open=true"); pg.fill("#aEpn", "5338000000"); pg.press("#aEpn", "Tab")
        pg.click('.tabs button[data-tab="search"]'); pg.fill("#q", "Portishead Dummy"); pg.click("#digBtn"); pg.wait_for_selector("#best")
        eb = pg.get_attribute('a[data-site="ebay"]', "href"); check(f"{label}: EPN id added to eBay links", "campid=5338000000" in eb)
        pg.click('.tabs button[data-tab="settings"]'); pg.evaluate("document.querySelector('details.advanced').open=true"); pg.fill("#aEpn", ""); pg.press("#aEpn", "Tab")
        # ================= 0.6 SCAN AND CHECK =================
        pg.click('.tabs button[data-tab="search"]'); pg.click("#homeBtn"); pg.wait_for_timeout(100)
        reqs.clear(); m0 = len(mlog); e0 = len(elog)
        pg.click("#scanBtn"); pg.wait_for_selector("#pickList .pick", timeout=10000)
        check(f"{label}: Scan opens the scan screen on the Search tab and starts the back camera", pg.locator("#scanPane").is_visible() and pg.locator("#view-search").is_visible() and pg.locator("#searchForm").is_hidden() and pg.evaluate("window.__gum") >= 1 and pg.evaluate("JSON.stringify(window.__gumArgs)").find("environment") >= 0)
        check(f"{label}: native BarcodeDetector asked for EAN/UPC formats only", pg.evaluate("window.__fmts") == ["ean_13", "upc_a", "ean_8", "upc_e"], pg.evaluate("window.__fmts"))
        check(f"{label}: camera stops once the barcode is read (two matching reads)", pg.locator("#camBox").is_hidden() and pg.evaluate("window.__reads") >= 4 and pg.input_value("#codeIn") == "042282852212")
        mq = [m for m in mlog[m0:]]
        check(f"{label}: barcode looked up on MusicBrainz (both code forms), browser UA on the web", len(mq) == 1 and "barcode%3A042282852212+OR+barcode%3A0042282852212" in mq[0]["url"].replace("%20", "+"), [m["url"] for m in mq])
        picks = pg.eval_on_selector_all("#pickList .pick", "els => els.map(e => e.textContent)")
        check(f"{label}: 3 pressings to pick from, with year, country, label, cat no. and format", len(picks) == 3 and "1994" in picks[0] and "GB" in picks[0] and "Go! Beat" in picks[0] and "828 522-1" in picks[0] and '12" Vinyl' in picks[0], picks)
        check(f"{label}: picker credits MusicBrainz", pg.locator(".pick-card a.credit-link", has_text="MusicBrainz").count() == 1)
        check(f"{label}: scan screen: privacy line says the picture stays on the phone", "never uploaded" in pg.inner_text("#scanPane"))
        check(f"{label}: picker no horizontal overflow", overflow() <= 0, overflow())
        small = pg.evaluate(TAP.replace(".view.active .btn,", ".view.active .btn, .view.active .pick, .view.active .hist-item,")); check(f"{label}: picker tap targets >= 44px", not small, small)
        mw = pg.evaluate(MIDWORD); check(f"{label}: picker: no word cut in half", not mw, mw)
        shot("7-scan-pick")
        pg.locator("#pickList .pick").first.click(); pg.wait_for_selector("#scanRange", timeout=10000)
        rc = pg.inner_text("#relCard")
        check(f"{label}: result: Dummy · Portishead · 1994 · GB · Go! Beat · 828 522-1, credited to MusicBrainz + Cover Art Archive", "Dummy" in rc and "Portishead" in rc and "1994 · GB · Go! Beat · 828 522-1" in rc and "MusicBrainz" in rc and "Cover Art Archive" in rc, rc[:200])
        eq = elog[e0:]
        check(f"{label}: live eBay UK prices by GTIN and by artist + album", any("gtin=0042282852212" in u for u in eq) and any("q=Portishead" in u for u in eq), eq)
        eb = pg.inner_text("#scanEbay")
        check(f"{label}: eBay box: 'UK copies right now: £low to £high delivered (N copies)', postage included, no usual price", "UK copies right now" in eb and re.search(r"£\d+\.\d\d to £\d+\.\d\d", pg.inner_text("#scanRange")) and re.search(r"Delivered \(\d+ cop", eb) and "postage included" in eb and not BANNED.search(eb), eb[:300])
        check(f"{label}: no 'could sell for' price suggestion and no selling-price range (eBay licence)", "could sell for" not in eb.lower() and "Thinking of selling" not in eb and pg.locator("#scanSell").count() == 0)
        check(f"{label}: COMPARE: no condition picker (no condition-adjusted prices)", pg.locator("#shopGrade").count() == 0)
        check(f"{label}: exact-pressing matches counted", re.search(r"\d+ listings? match(es)? this exact pressing", eb), eb[:300])
        check(f"{label}: eBay box kept apart from the record details", pg.locator("#scanEbay.ebay-src").count() == 1 and pg.locator("#relCard .ebay-src").count() == 0)
        cheap = pg.evaluate("BinRaider.scan.state().check.cheapest.total")
        check(f"{label}: COMPARE: scan check has no usual price (market null)", pg.evaluate("BinRaider.scan.state().check.market") is None)
        pg.fill("#shopPrice", "%.2f" % (cheap * 0.5)); pg.wait_for_timeout(100)
        so = pg.inner_text("#shopOut")
        check(f"{label}: half the cheapest in a shop -> 'Cheaper than every UK eBay copy right now' (below)", pg.locator("#shopVerdict .pill.below", has_text="Cheaper than every UK eBay copy right now").count() == 1 and "less than the cheapest UK copy on eBay" in so and not BANNED.search(so), so)
        cl = pg.locator("#cheapLink")
        check(f"{label}: the cheapest listing is a tappable link to eBay", cl.count() == 1 and cl.get_attribute("href").startswith("https://www.ebay.co.uk/") and ("£%.2f" % cheap) in cl.inner_text() and cl.get_attribute("target") == "_blank")
        pg.fill("#shopPrice", "%.2f" % cheap); pg.wait_for_timeout(50)
        check(f"{label}: same as the cheapest -> below", pg.locator("#shopVerdict .pill.below").count() == 1)
        pg.fill("#shopPrice", "%.2f" % (cheap * 1.05)); pg.wait_for_timeout(50)
        check(f"{label}: 5% over the cheapest -> 'About the same as the cheapest online' (level)", pg.locator("#shopVerdict .pill.level", has_text="About the same as the cheapest online").count() == 1)
        pg.fill("#shopPrice", "%.2f" % (cheap * 1.3)); pg.click("#shopForm button[type=submit]"); pg.wait_for_timeout(100)
        check(f"{label}: 30% over -> 'Cheaper online: from £X delivered' (above), announced and focused", pg.locator("#shopVerdict .pill.above", has_text="Cheaper online: from £%.2f delivered" % cheap).count() == 1 and pg.evaluate("document.activeElement.id") == "shopOut")
        so = pg.inner_text("#shopOut"); check(f"{label}: COMPARE: no Steal at / Pass above thresholds", "Steal at" not in so and "Pass above" not in so and not BANNED.search(so), so)
        pg.fill("#shopPrice", "%.2f" % (cheap * 0.5)); pg.wait_for_timeout(100)
        vt = pg.evaluate(VISIBLE + "('#scanPane')")
        check(f"{label}: COMPARE: scan screen has no usual price / Good deal / Overpriced / Steal / Pass wording", not BANNED.search(vt), BANNED.findall(vt)[:3])
        check(f"{label}: result no horizontal overflow", overflow() <= 0, overflow())
        small = pg.evaluate(TAP); check(f"{label}: result tap targets >= 44px", not small, small)
        clipped = pg.evaluate(CLIP); check(f"{label}: result nothing clipped", not clipped, clipped)
        mw = pg.evaluate(MIDWORD); check(f"{label}: result: no word cut in half", not mw, mw)
        pg.evaluate("window.scrollTo(0,0)"); shot("8-scan-result")
        pg.evaluate("document.getElementById('shopForm').scrollIntoView({block: 'start'})"); shot("8b-scan-verdict")
        pg.evaluate("document.getElementById('scanEbay').scrollIntoView({block: 'start'})"); shot("8c-scan-ebay")
        hist = pg.eval_on_selector_all("#scanHist .hist-item", "els => els.map(e => e.textContent)")
        check(f"{label}: Scanned history keeps it on the phone with the shop price and the comparison", len(hist) == 1 and "Dummy" in hist[0] and "Shop £" in hist[0] and "cheaper than online" in hist[0] and "cheapest online £" in hist[0], hist)
        check(f"{label}: PRIVACY: no request carries a picture; only GETs to the lookup services while scanning", all(r.split(" ")[0] == "GET" for r in reqs) and not any("blob:" in r or "data:image" in r for r in reqs) and all(re.match(r"GET (https://(musicbrainz\.org|coverartarchive\.org|bin-raider-listings\.pennyfar\.workers\.dev|i\.ebayimg\.com|api\.discogs\.com)/|http://127\.0\.0\.1:8765/)", r) for r in reqs), [r for r in reqs if not r.startswith("GET https://musicbrainz") and not r.startswith("GET https://bin-raider")][:5])
        # manual entry: a CD barcode, a bad barcode, a catalogue number, a Discogs-only barcode
        pg.fill("#codeIn", "075992731324"); pg.click("#codeBtn"); pg.wait_for_selector("#scanOut .note-card")
        so = pg.inner_text("#scanOut")
        check(f"{label}: manual barcode of a CD (Rumours 075992731324) -> 'a CD, not a record' + Check vinyl prices", "is a CD, not a record" in so and "Rumours by Fleetwood Mac" in so and pg.locator("#scanOut button", has_text="Check vinyl prices").count() == 1, so[:200])
        pg.locator("#scanOut button", has_text="Check vinyl prices").click(); pg.wait_for_selector("#scanRange", timeout=10000)
        check(f"{label}: Check vinyl prices -> eBay keyword search for the album (no CD barcode used)", "Rumours" in pg.inner_text("#relCard") and not any("gtin=0075992731324" in u for u in elog), elog[-2:])
        pg.fill("#codeIn", "075992731325"); pg.click("#codeBtn"); pg.wait_for_selector("#scanOut .status.error")
        check(f"{label}: barcode with a wrong check digit -> plain error, nothing looked up", "doesn't add up" in pg.inner_text("#scanOut"))
        pg.fill("#codeIn", "k 56344"); pg.press("#codeIn", "Enter"); pg.wait_for_selector("#pickList .pick")
        picks = pg.eval_on_selector_all("#pickList .pick", "els => els.map(e => e.textContent)")
        check(f"{label}: catalogue number (pre-barcode record) K 56344 -> Rumours 1977 UK pressings", len(picks) >= 2 and "Rumours" in picks[0] and "1977" in picks[0] and "K 56344" in picks[0], picks)
        pg.fill("#codeIn", "5012345678900"); pg.click("#codeBtn"); pg.wait_for_selector("#scanOut .note-card")
        check(f"{label}: DISCOGS OFF: a barcode MusicBrainz doesn't know -> plain 'couldn't find', no Discogs call", "We couldn't find barcode 5012345678900" in pg.inner_text("#scanOut") and not log and not any("discogs" in r for r in reqs), [c["url"] for c in log][:2])
        nh = pg.locator("#scanHist .hist-item").count()
        check(f"{label}: Scanned history grows (newest first)", nh >= 2 and "Rumours" in pg.inner_text("#scanHist .hist-item >> nth=0"), nh)
        # history older than 6 hours: Discogs details and prices gone after reload
        pg.evaluate("(() => { const s = BinRaider.store(); s.scans.forEach(x => x.t -= 7 * 3600000); localStorage.setItem('binraider.v1', JSON.stringify(s)); })()")
        pg.reload(); pg.wait_for_timeout(400)
        check(f"{label}: reload on #scan reopens the scan screen", pg.locator("#scanPane").is_visible())
        h0 = pg.inner_text("#scanHist .hist-item >> nth=0")
        st = pg.evaluate("BinRaider.store().scans.map(s => [s.src || null, s.title || null, s.usual === undefined && s.cheapest === undefined ? 'gone' : 'kept'])")
        check(f"{label}: after 6 hours eBay prices are gone from every entry; MusicBrainz details stay", "cheapest online" not in h0 and "usual" not in h0 and all(x[2] == "gone" for x in st) and all(x[0] == "musicbrainz" and x[1] for x in st), [h0, st])
        pg.click("#scanClose"); pg.wait_for_timeout(100)
        check(f"{label}: Back to search leaves the scan screen and stops the camera", pg.locator("#scanPane").is_hidden() and pg.locator("#valueLine").is_visible() and pg.locator("#searchForm").is_visible() and pg.evaluate("document.getElementById('camVideo').srcObject") is None)
        check(f"{label}: no JS errors", not errors, "; ".join(errors))
        ctx.close()
        # ---- camera permission denied: graceful, manual entry still works ----
        ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="en-GB")
        mlog2 = []; ctx.add_init_script(CAMERA); ctx.add_init_script("window.__deny = true;" + FAKE_DETECTOR)
        ctx.route("https://musicbrainz.org/**", make_mb(mlog2)); ctx.route("https://bin-raider-listings.pennyfar.workers.dev/**", make_worker([], [])); ctx.route("https://coverartarchive.org/**", lambda r: r.abort()); ctx.route("https://i.ebayimg.com/**", lambda r: r.abort())
        pg = ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(BASE); pg.wait_for_timeout(300); pg.click("#scanBtn"); pg.wait_for_selector("#camMsg.warn")
        check(f"{label}: camera denied -> plain message, manual entry focused, no error", "Camera access is off" in pg.inner_text("#camMsg") and pg.evaluate("document.activeElement.id") == "codeIn" and pg.locator("#camBox").is_hidden() and not errors, [pg.inner_text("#camMsg"), errors])
        pg.fill("#codeIn", "042282852212"); pg.press("#codeIn", "Enter"); pg.wait_for_selector("#pickList .pick")
        check(f"{label}: camera denied -> typed barcode still works", pg.locator("#pickList .pick").count() == 3)
        check(f"{label}: camera denied: no horizontal overflow", overflow() <= 0, overflow())
        shot("9-scan-denied")
        ctx.close()
        # ---- #scan link opens the scan screen with the typing box ready ----
        ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="en-GB"); pg = ctx.new_page()
        pg.goto(BASE + "#scan"); pg.wait_for_timeout(400)
        check(f"{label}: #scan opens Scan and check with manual entry focused, camera not started", pg.locator("#scanPane").is_visible() and pg.evaluate("document.activeElement.id") == "codeIn" and pg.locator("#camBox").is_hidden())
        check(f"{label}: scan example barcode is a vinyl one (Portishead Dummy)", pg.get_attribute("#codeIn", "placeholder") == "e.g. 042282852212")
        check(f"{label}: scan screen (fresh) no horizontal overflow", overflow() <= 0, overflow())
        small = pg.evaluate(TAP); check(f"{label}: scan screen tap targets >= 44px", not small, small)
        mw = pg.evaluate(MIDWORD); check(f"{label}: scan screen no word cut in half", not mw, mw)
        shot("7a-scan-screen")
        ctx.close()
    # ---- the 0.6.0 paths behind the switches: priceMode "usual" + Discogs catalogue on (412 px only) ----
    if not ONLY or any("412" in o for o in ONLY):
        L = "usual-412"
        ctx = b.new_context(viewport={"width": 412, "height": 915}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="en-GB")
        log = []; elog = []; mlog = []
        ctx.add_init_script("window.BR_CONFIG = { priceMode: 'usual', discogsCatalogue: true };"); ctx.add_init_script(CAMERA); ctx.add_init_script(FAKE_DETECTOR)
        ctx.route("https://api.discogs.com/**", make_router(log)); ctx.route("https://bin-raider-listings.pennyfar.workers.dev/**", make_worker(log, elog)); ctx.route("https://musicbrainz.org/**", make_mb(mlog))
        ctx.route("https://coverartarchive.org/**", lambda r: r.fulfill(status=404, body="")); ctx.route("https://i.ebayimg.com/**", lambda r: r.abort())
        pg = ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(BASE); pg.wait_for_timeout(300)
        pg.locator(".popular .chip", has_text="Dummy").click(); pg.wait_for_selector("#pressings .copy"); pg.wait_for_selector("#best")
        n = pg.locator("#pressings .copy").count(); check(f"{L}: Discogs on: 5 Discogs versions shown", n == 5, n)
        check(f"{L}: one Discogs catalogue call through the server, no marketplace calls", len(log) == 1 and "/discogs/database/search" in log[0]["url"] and not any("/marketplace/" in c["url"] for c in log), [c["url"] for c in log])
        pt = pg.inner_text("#pressings")
        check(f"{L}: NO DISCOGS PRICE: versions show no £, no count for sale, no verdict", "£" not in pt and "for sale" not in pt and pg.locator("#pressings .pill").count() == 0, pt[:200])
        cr = pg.locator("#crate a.credit-link", has_text="Data provided by Discogs")
        check(f"{L}: 'Data provided by Discogs' next to the versions, no nofollow", cr.count() == 1 and cr.get_attribute("href").startswith("https://www.discogs.com/search/") and "nofollow" not in (cr.get_attribute("rel") or ""))
        check(f"{L}: usual mode: Usual price card + verdict on the cheapest copy", "Usual price" in pg.inner_text("#usual") and "Cheapest copy on eBay UK" in pg.inner_text("#best") and pg.locator("#best .pill").count() == 1)
        pg.locator("#best .btn", has_text="Check this price").click(); pg.wait_for_timeout(200)
        pg.fill("#cPrice", "12"); pg.fill("#cPost", "3.50"); pg.select_option("#cGrade", "VG+"); pg.fill("#cRef", "20")
        co = pg.inner_text("#calcOut")
        check(f"{L}: price check 12 + 3.50 vs usual 20 -> Good deal", "£15.50" in co and pg.locator("#calcOut .pill.good", has_text="Good deal").count() == 1 and "less than the usual price" in co, co[:160])
        pg.fill("#cPrice", "19"); check(f"{L}: 19 + 3.50 -> Overpriced", pg.locator("#calcOut .pill.over", has_text="Overpriced").count() == 1)
        check(f"{L}: usual-mode labels back (Find usual price, condition picker)", pg.inner_text("#refBtn") == "Find usual price" and pg.locator("#cGrade").is_visible())
        pg.click('.tabs button[data-tab="settings"]'); pg.evaluate("document.querySelector('details.advanced').open=true")
        ab = pg.inner_text("#about"); pp = pg.inner_text("#pricesPanel")
        check(f"{L}: Discogs notice and 'We don't use Discogs prices' shown when Discogs is on", "not affiliated with, sponsored or endorsed by Discogs" in ab and "Zink Media, LLC" in ab and "We don't use Discogs prices" in pp and "Good deal" in pp and pg.locator("#kDiscogs").is_visible(), ab)
        pg.fill("#kDiscogs", "TESTTOKEN123"); pg.press("#kDiscogs", "Tab"); n2 = len(log)
        pg.click('.tabs button[data-tab="search"]'); pg.fill("#q", "Portishead Dummy"); pg.click("#digBtn"); pg.wait_for_selector("#pressings .copy"); pg.wait_for_timeout(200)
        calls = log[n2:]
        check(f"{L}: token sends Authorization: Discogs token= straight to Discogs, still no marketplace calls", calls and all(c["auth"] == "Discogs token=TESTTOKEN123" and c["url"].startswith("https://api.discogs.com/") for c in calls) and not any("/marketplace/" in c["url"] for c in log), calls[:1])
        pg.click("#homeBtn"); pg.click("#scanBtn"); pg.wait_for_selector("#pickList .pick", timeout=10000); pg.locator("#pickList .pick").first.click(); pg.wait_for_selector("#scanUsual", timeout=10000)
        usual = pg.evaluate("BinRaider.scan.state().check.market.value")
        pg.fill("#shopPrice", "%.2f" % (usual * 0.5)); pg.wait_for_timeout(100)
        check(f"{L}: usual mode scan: half the usual price -> Steal, with Steal at / Pass above", pg.locator("#shopVerdict .pill.steal", has_text="Steal").count() == 1 and "Steal at £" in pg.inner_text("#shopOut"), pg.inner_text("#shopOut"))
        pg.fill("#shopPrice", "%.2f" % (usual * 1.3)); pg.wait_for_timeout(50); check(f"{L}: 30% over -> Pass", pg.locator("#shopVerdict .pill.pass", has_text="Pass").count() == 1)
        pg.fill("#codeIn", "5012345678900"); pg.click("#codeBtn"); pg.wait_for_selector("#relCard")
        dc = pg.locator("#relCard a.credit-link", has_text="Data provided by Discogs")
        check(f"{L}: Discogs on: MusicBrainz doesn't know it -> Discogs catalogue data, credited and linked", dc.count() == 1 and dc.get_attribute("href") == "https://www.discogs.com/release/99" and "ROUGH 61" in pg.inner_text("#relCard"))
        check(f"{L}: no JS errors", not errors, "; ".join(errors))
        ctx.close()
    # ---- no BarcodeDetector: the bundled ZXing reads a real EAN-13 drawn on the fake camera ----
    ctx = b.new_context(viewport={"width": 412, "height": 915}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="en-GB")
    zl = []; ctx.add_init_script(NO_DETECTOR); ctx.add_init_script(CAMERA)
    ctx.route("https://musicbrainz.org/**", make_mb([])); ctx.route("https://bin-raider-listings.pennyfar.workers.dev/**", make_worker([], [])); ctx.route("https://coverartarchive.org/**", lambda r: r.fulfill(status=200, headers={"Content-Type": "image/jpeg"}, body=COVER)); ctx.route("https://i.ebayimg.com/**", lambda r: r.abort())
    pg = ctx.new_page(); errors = []; pg.on("pageerror", lambda e: errors.append(str(e))); pg.on("request", lambda r: zl.append(r.url))
    pg.goto(BASE); pg.wait_for_timeout(300)
    check("ZXing: not loaded until the camera needs it", not any("zxing" in u for u in zl))
    pg.click("#scanBtn")
    try: pg.wait_for_selector("#pickList .pick", timeout=20000); ok = True
    except Exception: ok = False
    check("ZXing fallback (no BarcodeDetector): decodes a real EAN-13 from the camera and looks it up", ok and pg.input_value("#codeIn") == "042282852212" and pg.locator("#pickList .pick").count() == 3, [pg.inner_text("#camMsg"), pg.input_value("#codeIn"), errors])
    check("ZXing loaded from the app itself (js/vendor), not a CDN", any(u.startswith("http://127.0.0.1:8765/js/vendor/zxing-library-0.21.3.min.js") for u in zl) and not any(re.search(r"unpkg|jsdelivr|cdnjs", u) for u in zl))
    ctx.close()
    # ---- PWA manifest, service worker, fonts, branding, motion ----
    ctx = b.new_context(); pg = ctx.new_page(); pg.goto(BASE)
    pg.wait_for_timeout(300); fr = pg.evaluate("performance.getEntriesByType('resource').filter(e => /\\.(ttf|woff2?)$/.test(e.name)).length"); check("no font files downloaded on first load", fr == 0, fr)
    man = pg.evaluate("fetch('manifest.webmanifest').then(r=>r.json())")
    check("manifest: name, standalone, 192+512 icons, maskable", man["name"] == "Bin Raider" and man["display"] == "standalone" and {"192x192", "512x512"} <= {i["sizes"] for i in man["icons"]} and any(i["purpose"] == "maskable" for i in man["icons"]))
    for path in ["icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/mark.svg", "sw.js", "css/app.css", "js/scan.js", "js/vendor/zxing-library-0.21.3.min.js", "js/vendor/ZXING-LICENSE.txt", "privacy.html"]:
        st = pg.evaluate(f"fetch('{path}').then(r=>r.status)"); check(f"asset {path} served", st == 200, st)
    for path in ["fonts/ArchivoBlack-Regular.ttf", "fonts/IBMPlexMono-Bold.ttf"]:
        st = pg.evaluate(f"fetch('{path}').then(r=>r.status)"); check(f"old font {path} gone from the shell", st == 404, st)
    sw = pg.evaluate("fetch('sw.js').then(r=>r.text())"); check("sw cache name is 0.6.1, caches scan.js + privacy page, no fonts", "binraider-0.6.1" in sw and "js/scan.js" in sw and "privacy.html" in sw and "fonts/" not in sw)
    st = pg.evaluate("fetch('privacy.html').then(r=>r.text())"); check("privacy page served and says the camera picture is never uploaded", "never" in st and "uploaded" in st and "MusicBrainz" in st)
    ff = pg.evaluate("getComputedStyle(document.body).fontFamily"); check("system font stack (Roboto on Android)", "Roboto" in ff and "Archivo" not in ff and "Plex" not in ff, ff)
    check("primary button: near-black text on orange", pg.evaluate("(() => { const s = getComputedStyle(document.getElementById('digBtn')); return s.backgroundColor === 'rgb(255, 91, 20)' && s.color === 'rgb(26, 26, 26)'; })()"))
    html = pg.content().lower(); check("no Hark branding in app", "hark" not in html)
    check("one h1 on the page", pg.locator("h1").count() == 1)
    ctx.close()
    ctx = b.new_context(reduced_motion="reduce", viewport={"width": 412, "height": 915}); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(200)
    td = pg.evaluate("[getComputedStyle(document.querySelector('.toast')).transitionDuration, getComputedStyle(document.querySelector('.tabs button')).transitionDuration]")
    check("reduced motion: no transitions", all(x == "0s" for x in td), td)
    ctx.close()
    # ---- real-network smoke check: no stubs ----
    if not NO_REAL:
        prox = proxy_from_env()
        b2 = p.chromium.launch(executable_path=os.environ.get('CHROME', '/usr/bin/chromium'), args=["--no-sandbox"], proxy=prox) if prox else b
        ctx = b2.new_context(viewport={"width": 360, "height": 800}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="en-GB"); pg = ctx.new_page()
        pg.goto(BASE + "?q=Fleetwood%20Mac%20Rumours")
        try:
            pg.wait_for_selector("#best, #pressings .copy", timeout=45000)
            pr = pg.eval_on_selector_all(".copy-price b, #bestPrice", "els => els.map(e => e.textContent)")
            check("REAL NETWORK: search renders copies with £ prices", any(x.startswith("£") for x in pr), pr[:6])
            pg.screenshot(path=os.path.join(SHOTS, "real-network-360x800.png"), full_page=True)
        except Exception as e:
            check("REAL NETWORK: search renders copies with £ prices", False, (pg.inner_text("#results")[:200] if pg.locator("#results").count() else "") + " " + str(e)[:100])
        ctx.close()
        if b2 is not b: b2.close()
    b.close()
fails = [r for r in results if r[0] == "FAIL"]
for r in results: print(" | ".join(r))
print(f"\n{len(results)-len(fails)} passed, {len(fails)} failed")
json.dump(results, open(OUT, "w"), indent=1)
sys.exit(1 if fails else 0)
