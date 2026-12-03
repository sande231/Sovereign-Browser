// Phase 2.5d: searches the app receipts itself are not counted again as "unattributed".
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createReceiptedFetchTracker } = require('../src/privacy-attribution.js');

const tracker = createReceiptedFetchTracker({ ttlMs: 1000 });
const search = 'http://127.0.0.1:8080/search?q=why+is+the+sky+blue&format=json';
assert.equal(tracker.consume(search, 0), false, 'an unmarked request is not consumed (still counted)');
tracker.mark(search, 0);
assert.equal(tracker.consume(search, 10), true, 'the receipted search is recognised');
assert.equal(tracker.consume(search, 20), false, 'each mark is used once');
// Two identical searches: two marks, two consumes.
tracker.mark(search, 100); tracker.mark(search, 100);
assert.equal(tracker.size(), 2);
assert.equal(tracker.consume(search, 110), true);
assert.equal(tracker.consume(search, 120), true);
assert.equal(tracker.consume(search, 130), false);
// URLs are compared after normalisation; a different URL is not consumed.
tracker.mark('HTTP://127.0.0.1:8080/search?q=a', 200);
assert.equal(tracker.consume('http://127.0.0.1:8080/search?q=a', 210), true);
tracker.mark('http://127.0.0.1:8080/search?q=a', 300);
assert.equal(tracker.consume('http://127.0.0.1:8080/search?q=b', 310), false);
// Marks expire, so a late, unrelated request is still counted.
assert.equal(tracker.consume('http://127.0.0.1:8080/search?q=a', 300 + 1001), false, 'expired mark');
assert.equal(tracker.size(), 0);
tracker.mark('not a url', 0);
assert.equal(tracker.size(), 0, 'invalid URLs are ignored');

// Wiring: makeReceiptFetch marks before fetching; the observer consumes before counting a skip.
const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const makeReceiptFetch = main.slice(main.indexOf('function makeReceiptFetch('), main.indexOf('function receiptCategoryForTrustedRequest('));
assert.match(makeReceiptFetch, /networkMode\.assertOnline\(category\);\s*receiptedFetches\.mark\(url\);\s*return privacyReceipts\.fetchWithReceipt\(/);
const observer = main.slice(main.indexOf('function recordPrivacyWebRequest('), main.indexOf('function recordPrivacyRedirect('));
assert.match(observer, /if \(target\.action === 'debug-skip'\) \{[\s\S]*?if \(receiptedFetches\.consume\(details\.url\)\) return;\s*unattributedPrivacyRequestSkips \+= 1;/);

console.log('receipted-fetch-tracker tests passed');
