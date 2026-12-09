"""Bin Raider UI tests (0.5, "clean shop"). Runs the app in Chromium at phone sizes.
Discogs/eBay/Apple calls are stubbed with Playwright route() fixtures so results are deterministic:
- Discogs: captured Portishead fixtures (tests/fixtures), eBay via the listings server returns 500 (Discogs-only path)
- "Fleetwood Mac Rumours": the recorded live eBay answer (worldwide, 09/12/2026) + Apple artwork (all-in price path)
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
        if u.path == "/database/search":
            q = (qs.get("q") or [""])[0].lower()
            if "ratelimit" in q: return route.fulfill(status=429, headers=J, body='{"message": "You are making requests too quickly."}')
            if "zzqq" in q or "rumours" in q: return route.fulfill(status=200, headers=J, body=fx("search-empty.json"))
            return route.fulfill(status=200, headers=J, body=fx("search-portishead.json"))
        m = re.match(r"^/marketplace/stats/(\d+)$", u.path)
        if m:
            f = os.path.join(FIX, "stats-%s.json" % m.group(1))
            return route.fulfill(status=200, headers=J, body=open(f).read() if os.path.exists(f) else '{"num_for_sale":0,"lowest_price":null}')
        if u.path.startswith("/marketplace/price_suggestions/"):
            if not req.headers.get("authorization"): return route.fulfill(status=401, headers=J, body='{"message":"You must authenticate to access this resource."}')
            return route.fulfill(status=200, headers=J, body=fx("price-suggestions-sample.json"))
        return route.fulfill(status=404, headers=J, body="{}")
    return handle

def worker(route):
    u = route.request.url
    if "/discogs/" in u: return route.fulfill(status=401, headers=J, body="{}")  # no Discogs token on the server yet
    q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query).get("q", [""])[0].lower()
    if "rumours" in q: return route.fulfill(status=200, headers=J, body=fx("ebay-rumours-worldwide-live.json"))
    return route.fulfill(status=500, headers=J, body="{}")  # eBay down for everything else

def itunes(route):
    t = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query).get("term", [""])[0].lower()
    return route.fulfill(status=200, headers=J, body=fx("itunes-rumours.json") if "rumours" in t else '{"results":[]}')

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
        log = []; ctx.route("https://api.discogs.com/**", make_router(log))
        ctx.route("https://api.ebay.com/**", lambda r: r.fulfill(status=500, body="{}"))
        ctx.route("https://bin-raider-listings.pennyfar.workers.dev/**", worker)
        ctx.route("https://itunes.apple.com/**", itunes)
        ctx.route("https://is1-ssl.mzstatic.com/**", lambda r: r.fulfill(status=200, headers={"Content-Type": "image/jpeg"}, body=open(os.path.join(FIX, "rumours-cover.jpg"), "rb").read()))
        ctx.route("https://i.discogs.com/**", lambda r: r.abort())
        ctx.route("https://i.ebayimg.com/**", lambda r: r.abort())
        pg = ctx.new_page(); errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
        pg.goto(BASE); pg.wait_for_timeout(400)
        def overflow(): return pg.evaluate(f"Math.max(document.documentElement.scrollWidth, window.innerWidth) - {w}")  # innerWidth grows past w if anything ever overflowed
        body = pg.inner_text("body")
        # ---- opening screen ----
        check(f"{label}: no LIVE badge / BIN A-Z / Dig wording; offline note hidden while online", not re.search(r"\bLIVE\b|BIN A|A–Z|\bDig\b", body) and pg.locator("#srcChip").is_hidden(), body[:120])
        check(f"{label}: no mock wording on home", "mock" not in body.lower())
        check(f"{label}: opening screen: value line, search box first, 7 popular searches, How it works", pg.inner_text("#valueLine").startswith("Find the cheapest vinyl in the UK, postage included") and pg.locator(".popular .chip").count() == 7 and pg.locator(".how li").count() == 3
              and pg.evaluate("document.getElementById('searchForm').getBoundingClientRect().top < document.querySelector('.popular').getBoundingClientRect().top"))
        check(f"{label}: header info button doesn't cover the logo", pg.evaluate("(() => { const c = document.getElementById('infoBtn').getBoundingClientRect(); const l = document.querySelector('.brand-btn').getBoundingClientRect(); return l.right <= c.left + 1; })()"))
        check(f"{label}: bottom tabs Search / Saved / Price check / Settings with icons", pg.eval_on_selector_all(".tabs button", "els => els.map(e => e.textContent.trim())") == ["Search", "Saved", "Price check", "Settings"] and pg.locator(".tabs button svg").count() == 4)
        check(f"{label}: home no horizontal overflow", overflow() <= 0, overflow())
        check(f"{label}: home: no word cut in half", not pg.evaluate(MIDWORD), pg.evaluate(MIDWORD))
        for v, old in [("saved", "want"), ("check", "calc"), ("settings", "set")]:
            pg2 = ctx.new_page(); pg2.goto(BASE + "?fresh=" + v + "#" + old); pg2.wait_for_timeout(300)
            ov = pg2.evaluate(f"Math.max(document.documentElement.scrollWidth, window.innerWidth) - {w}")
            check(f"{label}: {v} view (fresh load, old #{old} link) shows and has no horizontal overflow", ov <= 0 and pg2.locator(f"#view-{v}").is_visible(), ov); pg2.close()
        shot("1-open")
        # ---- Discogs path (eBay down): popular search ----
        n0 = len(log)
        pg.locator(".popular .chip", has_text="Dummy").click(); pg.wait_for_selector("#pressings .copy")
        check(f"{label}: popular search fills the search box", pg.input_value("#q") == "Portishead Dummy")
        n = pg.locator("#pressings .copy").count(); check(f"{label}: 5 Discogs versions shown", n == 5, n)
        calls = log[n0:]
        check(f"{label}: 1 search + 5 stats calls, GBP", len(calls) == 6 and sum("/marketplace/stats/" in c["url"] and "curr_abbr=GBP" in c["url"] for c in calls) == 5, [c["url"] for c in calls])
        check(f"{label}: no auth header without token", all(c["auth"] is None for c in calls))
        prices = pg.eval_on_selector_all("#pressings .copy-price b", "els => els.map(e => e.textContent)")
        check(f"{label}: versions sorted cheapest first, real fixture prices, marked est.", prices == ["£21.17 est.", "£23.25 est.", "£24.50 est.", "£29.50 est.", "£101.25 est."], prices)
        pk = pg.inner_text("#pick")
        check(f"{label}: cheapest copy card: Discogs total marked est., estimated postage spelled out", "£21.17 est." in pk and "£16.67 + about £4.50 postage (est.)" in pk and "41 for sale" in pk and "postage included" not in pk.lower(), pk[:200])
        check(f"{label}: honest count label per version", "166 for sale" in pg.inner_text("#pressings") and "(est.)" in pg.inner_text("#pressings"))
        hrefs = pg.eval_on_selector_all("#pressings a", "els => els.map(e => e.href)")
        check(f"{label}: links to release + GBP marketplace", "https://www.discogs.com/release/1526433" in hrefs and "https://www.discogs.com/sell/release/1526433?currency=GBP" in hrefs)
        check(f"{label}: no verdicts without a usual price", pg.locator("#pressings .pill").count() == 0 and pg.locator("#best .pill.none").count() == 1 and "Not enough sales to judge" in pg.inner_text("#usual"))
        check(f"{label}: eBay unavailable note keeps the link", "Tap eBay UK under Other shops" in pg.inner_text("#ebayNote"), pg.inner_text("#ebayNote"))
        check(f"{label}: footnote: Discogs estimate + VAT note, no blanket 'every price includes postage'", "(est.)" in pg.inner_text("#resultsFoot") and "VAT" in pg.inner_text("#resultsFoot") and "Every price includes postage" not in pg.inner_text("#resultsFoot"))
        check(f"{label}: no mock UI", pg.locator(".mock-banner").count() == 0 and "mock" not in pg.inner_text("body").lower())
        links = pg.locator("a.site-link").count(); check(f"{label}: 18 other-shop links", links == 18, links)
        lh = pg.eval_on_selector_all("a.site-link", "els => els.map(e => [e.dataset.site, e.href, e.target])")
        check(f"{label}: shop links open in new tab with query", all(t == "_blank" and "Portishead" in hr for _, hr, t in lh))
        check(f"{label}: musicMagpie note mentions all formats", "all formats" in pg.inner_text('a[data-site="magpie"]'))
        check(f"{label}: more-versions link", pg.locator("#allPressings").is_visible() and "versions" in pg.inner_text("#allPressings"))
        check(f"{label}: Check other shops jump link", pg.locator(".jump-link", has_text="Check other shops").count() == 1)
        check(f"{label}: results no horizontal overflow", overflow() <= 0, overflow())
        small = pg.evaluate(TAP); check(f"{label}: tap targets >= 44px", not small, small)
        clipped = pg.evaluate(CLIP); check(f"{label}: no clipped text in prices/labels/titles/buttons/tabs", not clipped, clipped)
        mw = pg.evaluate(MIDWORD); check(f"{label}: results: no word cut in half", not mw, mw)
        shot("2-discogs-results")
        n1 = len(log); pg.click("#digBtn"); pg.wait_for_selector("#pressings .copy"); pg.wait_for_timeout(200)
        check(f"{label}: repeat search served from cache", len(log) == n1, [c["url"] for c in log[n1:]])
        # ---- Price check ----
        pg.locator("#best .btn", has_text="Check this price").click(); pg.wait_for_timeout(200)
        check(f"{label}: Check this price opens Price check with the item price", pg.locator("#view-check").is_visible() and pg.input_value("#cPrice") == "16.67" and pg.input_value("#cPost") == "4.50")
        pg.fill("#cPrice", "12"); pg.fill("#cPost", "3.50"); pg.select_option("#cGrade", "VG+"); pg.fill("#cRef", "20")
        co = pg.inner_text("#calcOut")
        check(f"{label}: price check maths 12 + 3.50 vs 20 -> £15.50, Good deal", "£15.50" in co and pg.locator("#calcOut .pill.good").count() == 1 and "less than the usual price" in co, co[:160])
        pg.fill("#cPrice", "19"); co = pg.inner_text("#calcOut")
        check(f"{label}: price check 19 + 3.50 vs 20 -> Overpriced", pg.locator("#calcOut .pill.over").count() == 1, co[:120])
        pg.fill("#cPrice", "16"); check(f"{label}: price check 16 + 3.50 vs 20 -> Fair price", pg.locator("#calcOut .pill.fair").count() == 1)
        pg.fill("#cPrice", "12")
        check(f"{label}: condition picker uses plain words first", pg.eval_on_selector("#cGrade option[value='VG+']", "e => e.textContent") == "Very good (VG+)")
        check(f"{label}: price check no horizontal overflow", overflow() <= 0)
        pg.evaluate("window.scrollTo(0, document.body.scrollHeight)"); pg.wait_for_timeout(100); shot("4-pricecheck")
        # ---- Saved ----
        pg.click('.tabs button[data-tab="search"]'); pg.locator(".save-btn").click()
        pg.click('.tabs button[data-tab="saved"]'); pg.wait_for_timeout(100)
        check(f"{label}: Save adds the album to Saved", pg.locator(".want").count() == 1 and pg.inner_text("#savedTitle") == "Saved albums")
        pg.fill("#wQ", "Massive Attack Blue Lines"); pg.fill("#wT", "100"); pg.click("#wantForm button")
        pg.click("#checkAll"); pg.wait_for_function("document.getElementById('checkAll').textContent==='Check prices'", timeout=15000)
        check(f"{label}: Check prices flags an album under its £100 price", pg.locator(".want.hit").count() >= 1 and "Under your price" in pg.inner_text("#wantlist"))
        check(f"{label}: Saved says where the price is from (est. for Discogs)", "Cheapest £21.17 est. (estimated postage) on Discogs" in pg.inner_text("#wantlist"), pg.inner_text("#wantlist")[:200])
        check(f"{label}: price history line drawn after a check", pg.locator(".want .w-hist svg.spark").count() == 2)
        check(f"{label}: hit shows View on Discogs link", pg.locator(".want.hit a", has_text="View on Discogs").count() >= 1)
        check(f"{label}: alerts bar explains when checks run", "checked when you open Bin Raider" in pg.inner_text("#alertBar"))
        pg.click("#checkAll"); pg.wait_for_function("document.getElementById('checkAll').textContent==='Check prices'", timeout=15000)
        check(f"{label}: re-check within the hour keeps one reading", pg.evaluate("BinRaider.store().want.every(w => w.hist.length === 1)"))
        pg.evaluate("BinRaider.store().want.forEach(w => { w.hist = [{t: Date.now()-86400000*3, v: 30}].concat(w.hist); })"); pg.click('.tabs button[data-tab="search"]'); pg.click('.tabs button[data-tab="saved"]')
        pg.evaluate("document.getElementById('checkAll').click()"); pg.wait_for_function("document.getElementById('checkAll').textContent==='Check prices'", timeout=15000)
        check(f"{label}: history shows drop since first reading", "Down £8.83" in pg.inner_text("#wantlist"), pg.inner_text("#wantlist")[:300])
        pg.locator("#wantlist button", has_text="Change price").first.click(); pg.wait_for_timeout(100)
        check(f"{label}: Change price opens an inline £ field (no prompt box)", pg.locator(".target-edit input[inputmode=decimal]").count() == 1 and pg.locator(".target-edit label").count() == 1)
        pg.fill(".target-edit input", "22"); pg.click(".target-edit button[type=submit]"); pg.wait_for_timeout(100)
        check(f"{label}: new price saved", pg.evaluate("BinRaider.store().want.some(w => w.target === 22)"))
        pg.reload(); pg.wait_for_timeout(300); pg.click('.tabs button[data-tab="saved"]')
        check(f"{label}: saved albums survive reload (kept on the phone)", pg.locator(".want").count() == 2)
        check(f"{label}: Saved no horizontal overflow", overflow() <= 0)
        small = pg.evaluate(TAP); check(f"{label}: Saved tap targets >= 44px", not small, small)
        shot("3-saved")
        # ---- Discogs token: auth header + suggested price + verdicts ----
        pg.click('.tabs button[data-tab="settings"]'); pg.evaluate("document.querySelector('details.advanced').open=true"); pg.fill("#kDiscogs", "TESTTOKEN123"); pg.press("#kDiscogs", "Tab"); pg.wait_for_timeout(300)
        pg.evaluate("window.scrollTo(0,0)"); shot("5-settings")
        check(f"{label}: Settings explains what each price includes", all(t in pg.inner_text("#pricesPanel") for t in ["Buyer Protection fee", "import fees or VAT", "(est.)", "20% VAT", "Good deal", "Overpriced"]))
        check(f"{label}: Settings uses plain wording", "Clear saved albums and search history" in pg.inner_text("#wipe") and "Add Bin Raider to your home screen" in pg.inner_text("#installPanel"))
        n2 = len(log)
        pg.click('.tabs button[data-tab="search"]'); pg.fill("#q", "Portishead Dummy"); pg.click("#digBtn"); pg.wait_for_selector("#pressings .pill")
        calls = log[n2:]
        check(f"{label}: token sends Authorization: Discogs token=", calls and all(c["auth"] == "Discogs token=TESTTOKEN123" for c in calls), calls[:1])
        check(f"{label}: token adds 5 price_suggestions calls", sum("/price_suggestions/" in c["url"] for c in calls) == 5, len(calls))
        check(f"{label}: suggested price labelled", "Discogs suggested price £24.68" in pg.inner_text("#pressings"))
        st = pg.locator("#pressings .pill").count(); check(f"{label}: price labels on all 5 versions", st == 5, st)
        check(f"{label}: usual price = suggested + same postage estimate (£29.18 est.); £21.17 est. is a Good deal", "£29.18 est." in pg.inner_text("#usual") and pg.locator("#best .pill.good").count() == 1, pg.inner_text("#usual"))
        check(f"{label}: only three verdict labels used", set(pg.eval_on_selector_all(".view.active .pill", "els => els.map(e => e.textContent)")) <= {"Good deal", "Fair price", "Overpriced", "Not enough sales to judge"})
        check(f"{label}: results with labels no overflow", overflow() <= 0, overflow())
        clipped = pg.evaluate(CLIP); check(f"{label}: labels not clipped", not clipped, clipped)
        shot("2b-discogs-results-token")
        pg.click('.tabs button[data-tab="settings"]'); pg.evaluate("document.querySelector('details.advanced').open=true"); pg.uncheck("#premium"); pg.click('.tabs button[data-tab="search"]')
        locked = pg.locator("#pressings .pill.locked").count(); check(f"{label}: free tier locks labels except the cheapest", locked == 4, locked)
        pg.click('.tabs button[data-tab="settings"]'); pg.evaluate("document.querySelector('details.advanced').open=true"); pg.check("#premium"); pg.fill("#kDiscogs", ""); pg.press("#kDiscogs", "Tab")
        # ---- eBay all-in path: recorded live Rumours answer (worldwide, with overseas / calculated postage) ----
        pg.click('.tabs button[data-tab="search"]'); pg.locator("#filters summary").click(); pg.uncheck("#fUk")
        pg.fill("#q", "Fleetwood Mac Rumours"); pg.click("#digBtn"); pg.wait_for_selector("#best"); pg.wait_for_timeout(400)
        check(f"{label}: results header: real Apple artwork, title Rumours, artist, Save", pg.locator(".hero .art.big img").count() == 1 and pg.inner_text("#albumTitle") == "Rumours" and "Fleetwood Mac" in pg.inner_text(".hero") and pg.locator(".hero .save-btn").count() == 1)
        check(f"{label}: Usual price card on the all-in basis", "Usual price" in pg.inner_text("#usual") and "UK sellers, postage included" in pg.inner_text("#usual") and "Based on" in pg.inner_text("#usual"))
        bt = pg.inner_text("#best")
        check(f"{label}: Cheapest copy card: verdict, 'less than the usual price · postage included', View on eBay", "Cheapest copy" in bt and re.search(r"£\d+\.\d\d (less|more) than the usual price · postage\s+included|Same as the usual price · postage\s+included", bt) and pg.locator("#best a", has_text="View on eBay").count() == 1 and pg.locator("#best .pill").count() == 1, bt[:200])
        rows = pg.evaluate("""[...document.querySelectorAll('#copies .copy')].map(li=>({partial: li.classList.contains('partial'), pill: !!li.querySelector('.pill:not(.locked)'), price: li.querySelector('.copy-price b').textContent, sub: li.querySelector('.copy-sub').textContent}))""")
        check(f"{label}: All copies list shown, cheapest first", pg.locator("#ebayBox h2", has_text="All copies").count() == 1 and len(rows) >= 5)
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
        pg.click('.tabs button[data-tab="search"]'); pg.fill("#q", "Portishead Dummy"); pg.click("#digBtn"); pg.wait_for_selector("#ebayNote")
        check(f"{label}: eBay server down -> honest note, link still offered", "Tap eBay UK under Other shops" in pg.inner_text("#ebayNote"), pg.inner_text("#ebayNote"))
        pg.click('.tabs button[data-tab="settings"]'); pg.evaluate("document.querySelector('details.advanced').open=true"); pg.fill("#kEbay", ""); pg.press("#kEbay", "Tab")
        pg.click('.tabs button[data-tab="search"]'); pg.fill("#q", "ratelimit test"); pg.click("#digBtn"); pg.wait_for_selector(".status.error")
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
        try: pg.click('.tabs button[data-tab="settings"]', timeout=5000)
        except Exception as e:
            shot("debug-tabclick"); print("DEBUG", pg.evaluate("""(()=>{const t=document.querySelector('.tabs button[data-tab=settings]').getBoundingClientRect(); const e=document.elementFromPoint(t.left+t.width/2,t.top+t.height/2); return [t.top, innerHeight, visualViewport.scale, visualViewport.offsetTop, visualViewport.height, scrollY, e && (e.tagName+'.'+e.className), document.activeElement.id]})()"""), flush=True); raise
        pg.evaluate("document.querySelector('details.advanced').open=true"); pg.fill("#aEpn", "5338000000"); pg.press("#aEpn", "Tab")
        pg.click('.tabs button[data-tab="search"]'); pg.fill("#q", "Portishead Dummy"); pg.click("#digBtn"); pg.wait_for_selector("#pressings .copy")
        eb = pg.get_attribute('a[data-site="ebay"]', "href"); check(f"{label}: EPN id added to eBay links", "campid=5338000000" in eb)
        check(f"{label}: no JS errors", not errors, "; ".join(errors))
        ctx.close()
    # ---- PWA manifest, service worker, fonts, branding, motion ----
    ctx = b.new_context(); pg = ctx.new_page(); pg.goto(BASE)
    pg.wait_for_timeout(300); fr = pg.evaluate("performance.getEntriesByType('resource').filter(e => /\\.(ttf|woff2?)$/.test(e.name)).length"); check("no font files downloaded on first load", fr == 0, fr)
    man = pg.evaluate("fetch('manifest.webmanifest').then(r=>r.json())")
    check("manifest: name, standalone, 192+512 icons, maskable", man["name"] == "Bin Raider" and man["display"] == "standalone" and {"192x192", "512x512"} <= {i["sizes"] for i in man["icons"]} and any(i["purpose"] == "maskable" for i in man["icons"]))
    for path in ["icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/mark.svg", "sw.js", "css/app.css"]:
        st = pg.evaluate(f"fetch('{path}').then(r=>r.status)"); check(f"asset {path} served", st == 200, st)
    for path in ["fonts/ArchivoBlack-Regular.ttf", "fonts/IBMPlexMono-Bold.ttf"]:
        st = pg.evaluate(f"fetch('{path}').then(r=>r.status)"); check(f"old font {path} gone from the shell", st == 404, st)
    sw = pg.evaluate("fetch('sw.js').then(r=>r.text())"); check("sw cache name is 0.5.0 and caches no fonts", "binraider-0.5.0" in sw and "fonts/" not in sw)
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
