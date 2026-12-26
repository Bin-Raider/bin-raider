Test fixtures for Bin Raider.
- search-portishead.json: real response from GET https://api.discogs.com/database/search?q=portishead+dummy&type=release&format=vinyl&per_page=8 (no token), captured 9 Nov 2026. Note: without a token Discogs returns empty thumb/cover_image.
- stats-{id}.json: real responses from GET /marketplace/stats/{id}?curr_abbr=GBP (no token), captured 9 Nov 2026.
- price-suggestions-sample.json: doc-shaped sample (endpoint needs a token); values invented for tests.
- search-empty.json: a no-results response.
- mb-barcode-042282852212.json, mb-barcode-075992731324.json, mb-catno-K56344.json, mb-rg-rumours.json: real MusicBrainz answers (fmt=json, the app's own queries), captured 09/12/2026.
- ebay-dummy-live.json, ebay-dummy-gtin-live.json: real eBay Browse answers through the listings server for "Portishead Dummy" and gtin=0042282852212 (UK sellers), 09/12/2026.
- stats-*.json and price-suggestions-sample.json are kept only so tests can prove the app never asks for Discogs prices.
- itunes-rumours.json is no longer used (Apple artwork removed in 0.6).
