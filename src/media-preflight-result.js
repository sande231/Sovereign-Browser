'use strict';

// Phase 2.5d: an HTTP status failure during media preflight (for example Wikimedia's 403) is an
// expected outcome, not an IPC error. Main returns it as a result; the Ask page treats it exactly
// like the caught error it handled before. No network behaviour changes.
const MEDIA_HTTP_STATUS = 'MEDIA_HTTP_STATUS';

function mediaHttpStatusError(status) {
  return Object.assign(new Error(`The server returned HTTP ${status} before download.`), { code: MEDIA_HTTP_STATUS, status });
}

function preflightFailureResult(error) {
  if (error?.code !== MEDIA_HTTP_STATUS) return null;
  return { ok: false, downloadable: false, error: String(error.message || 'The media file could not be checked.') };
}

module.exports = { MEDIA_HTTP_STATUS, mediaHttpStatusError, preflightFailureResult };
