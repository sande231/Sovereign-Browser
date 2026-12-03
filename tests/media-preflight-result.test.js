// Phase 2.5d: an HTTP status from media preflight is returned as a result, not an IPC error.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MEDIA_HTTP_STATUS, mediaHttpStatusError, preflightFailureResult } = require('../src/media-preflight-result.js');

const forbidden = mediaHttpStatusError(403);
assert.equal(forbidden.code, MEDIA_HTTP_STATUS);
assert.equal(forbidden.status, 403);
assert.equal(forbidden.message, 'The server returned HTTP 403 before download.', 'same message the user saw before');
assert.deepEqual(preflightFailureResult(forbidden), { ok: false, downloadable: false, error: 'The server returned HTTP 403 before download.' });
// Other failures (blocked addresses, Offline, not an image) are still errors.
assert.equal(preflightFailureResult(new Error('Blocked a link to a local or private-network address.')), null);
assert.equal(preflightFailureResult(Object.assign(new Error('Offline'), { code: 'OFFLINE_MODE' })), null);
assert.equal(preflightFailureResult(null), null);

// Wiring: the preflight throws the coded error, the IPC handler converts only that, and the
// Ask page turns the result back into its existing error path at both call sites.
const main = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const ask = fs.readFileSync(path.join(__dirname, '../src/ask.js'), 'utf8');
const preflightBody = main.slice(main.indexOf('async function preflightMediaUrl('), main.indexOf('async function preflightMediaUrlForRequest('));
assert.match(preflightBody, /if \(!response\.ok\) throw mediaHttpStatusError\(response\.status\);/);
const handler = main.slice(main.indexOf("handleTrusted('media:preflight'"), main.indexOf("handleTrusted('media:download'"));
assert.match(handler, /const failure = preflightFailureResult\(error\);\s*if \(failure\) return failure;\s*throw error;/);
assert.equal((ask.match(/if \(preflight\?\.ok === false\) throw new Error\(preflight\.error/g) || []).length, 2);

console.log('media-preflight-result tests passed');
