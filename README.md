# Bin Raider (0.6.1)

UK second-hand vinyl deal finder. Plain HTML/CSS/JS in `www/` (no build step), wrapped for Android with Capacitor in `android/`.
Terms, licences and privacy: `../docs/TERMS_CHECK.md`, `../docs/LICENSES.md`, `../docs/PRIVACY_NOTES.md` (project docs).

- `www/js/deal.js` deal maths (total, grade-adjusted reference, 0-100 score, 3-level verdict)
- `www/js/scan.js` 0.6 scan helpers: barcode (EAN-13/UPC-A/EAN-8/UPC-E, check digit) and catalogue-number parsing,
  in-shop check (0.6.1 compare mode: shop price vs the cheapest UK copy delivered, keys below / level / above;
  usual mode: Steal / Fair / Pass), eBay asking-price range (usual mode only), on-device Scanned history (third-party data dropped after 6 h)
- `www/js/sites.js` deep links to 18 UK searches + affiliate tagging (EPN, Amazon)
- `www/js/data.js` data layer, official APIs only (never scrapes):
  - **eBay Browse** (`item_summary/search`, keyword and `gtin=`) through the listings server (`worker/worker.js`): the only source of prices.
  - **MusicBrainz** (CC0): barcode / catalogue-number lookup and album details; max 1 call/s per device,
    User-Agent `BinRaider/0.6.1 ( mworth1988@gmail.com )` (Android) or via the Worker's `/mb/` route (web, not deployed yet).
  - **Cover Art Archive**: sleeve thumbnails.
  - **Discogs**: OFF by default since 0.6.1 (`config.discogsCatalogue = false`, no written OK from Discogs yet). When switched on:
    CC0 catalogue data only, never prices: fallback lookup and "Versions on Discogs", with "Data provided by Discogs".
  - **`config.priceMode`**: `"compare"` (default, 0.6.1) shows only facts about real listings: cheapest delivered, the UK delivered
    range, and the shop price against the cheapest copy. `"usual"` brings back the 0.6.0 median "usual price" and Good deal /
    Overpriced / Steal / Pass labels, kept in case eBay confirms they're allowed. See `../docs/TERMS_CHECK.md`.
  - Apple iTunes is no longer used (artwork terms).
- `www/js/app.js` UI: Search (+ Scan and check), Saved, Price check, Settings
- `www/js/vendor/` ZXing for JS 0.21.3 (Apache 2.0), loaded only when the browser has no BarcodeDetector
- Fonts: the phone's own system font (Roboto on Android); no font files are bundled (0.5).

## Run
- Try in a browser: `npm run serve` then open http://localhost:8080
- Unit tests: `npm test` (Discogs fetch mocked with captured fixtures in `tests/fixtures/`)
- UI tests: `NO_PROXY=127.0.0.1 python3 -m http.server 8765 --directory www &` then `python3 tests/ui.test.py`
  (Playwright + Chromium; all services stubbed with route() fixtures and a fake camera, plus one real-network smoke check.
  Real lookups without stubs: `node tests/real-lookups.js [codes…]`.
  Options: a size name like `galaxy-a` to run one size, `--no-real` to skip the network check.)
- Android: `npm install && npx cap sync android && npx cap open android` (Android Studio), or push to GitHub and the workflow builds a debug APK.

## Before Play release
- eBay Browse API needs an OAuth application token minted server-side (client secret must not ship in the app). Plan: a tiny serverless function, which can double as the PWA's `proxyBase`.
- Premium billing via Google Play Billing (subscriptions), not built yet.
- Wantlist alerts need background checks + notifications (Premium), not built yet.
