'use strict';
// Phase 3c (C7): one-time tokens for the read-only sovereign://image-model/ route.
// Electron passes no Origin or referrer to custom protocol handlers, so a token ties a request
// to the image page. Worker HTTP(S) and WebSocket requests pass the request filter (W1). Each token is:
//   - random: 128 bits from the OS CSPRNG;
//   - single-use: redeemed (deleted) on the first request that presents it, even if that request
//     is refused, so a token can never be replayed or used to probe paths;
//   - bound to one file: it opens only the path it was issued for;
//   - short-lived: it expires TTL_MS after it was issued;
//   - revoked when the next generation is prepared, or when the image tab goes away.
// Tokens are only handed out by image-engine:prepare (an IPC only the image tab may call) and
// travel from that page to its own worker; no other page is ever given one. Pure (no Electron).
const crypto = require('node:crypto');

const TOKEN_BYTES = 16;
const TOKEN_PATTERN = /^[0-9a-f]{32}$/;
const TTL_MS = 60 * 1000;
// The files the image engine reads (src/image/pipeline.mjs MODEL_FILES); nothing else gets a token.
const ENGINE_FILES = Object.freeze([
  'tokenizer/vocab.json',
  'tokenizer/merges.txt',
  'text_encoder/model.onnx',
  'unet/model.onnx',
  'vae_decoder/model.onnx',
  // Phase 3d: the safety classifier (served from its own pinned folder; see main.js).
  'safety/model.onnx'
]);

function createImageModelTokens({ now = Date.now, randomBytes = crypto.randomBytes, ttlMs = TTL_MS } = {}) {
  let live = new Map(); // token -> { path, expires }

  // Revokes every earlier token, then issues one fresh token per path. Returns { path: token }.
  function issue(paths = ENGINE_FILES) {
    live = new Map();
    const expires = now() + ttlMs;
    const tokens = {};
    for (const filePath of new Set(paths)) {
      let token;
      do { token = Buffer.from(randomBytes(TOKEN_BYTES)).toString('hex'); } while (live.has(token) || !TOKEN_PATTERN.test(token));
      live.set(token, { path: filePath, expires });
      tokens[filePath] = token;
    }
    return tokens;
  }

  // True only for a live, unexpired token presented for its own path. Always consumes the token.
  function redeem(token, filePath) {
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return false;
    const entry = live.get(token);
    if (!entry) return false;
    live.delete(token);
    return entry.expires > now() && typeof filePath === 'string' && entry.path === filePath;
  }

  function revokeAll() {
    live = new Map();
  }

  function liveCount() {
    const time = now();
    for (const [token, entry] of live) if (entry.expires <= time) live.delete(token);
    return live.size;
  }

  return { issue, redeem, revokeAll, liveCount };
}

module.exports = { createImageModelTokens, ENGINE_FILES, TOKEN_PATTERN, TTL_MS };
