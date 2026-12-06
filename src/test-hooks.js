'use strict';

// Test switches are honoured only when unpackaged AND Electron's app path (the
// folder Electron was started with) is tests/electron, or the entry is a suite
// in tests/electron/. Under npm start they are ignored and reported.
// SOVEREIGN_AUDIT_PROXY is honoured unpackaged and shown as a warning.
// No Electron imports, so this can be tested with plain Node.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TEST_SWITCHES = [
  'SOVEREIGN_TEST_DNS', 'SOVEREIGN_TEST_CA_FILE',
  'SOVEREIGN_TEST_NETWORK_MODE', 'SOVEREIGN_TEST_OFFLINE_LAYERS',
  'SOVEREIGN_CHAT_DELETE_TEST_ANSWER', 'SOVEREIGN_TEST_LEGACY_REMOVE',
  'SOVEREIGN_PERMISSION_TEST_ANSWER', 'SOVEREIGN_MEDIA_TEST_FIXTURES',
  'SOVEREIGN_TEST_DOWNLOAD_DIR', 'SOVEREIGN_TEST_SAVE_DIALOG_DIR',
  'SOVEREIGN_TEST_CONTEXT_MENU_ACTION',
  // Phase 3b: fixture image-model manifest and fake free disk space.
  'SOVEREIGN_TEST_IMAGE_MANIFEST', 'SOVEREIGN_TEST_FREE_BYTES',
  // Phase 3c: image generation (off unless a gated test run asks), a short idle-unload timer and a
  // fake amount of available memory for the pre-load check.
  'SOVEREIGN_TEST_IMAGE_GENERATION', 'SOVEREIGN_TEST_IMAGE_IDLE_MS', 'SOVEREIGN_TEST_AVAILABLE_MEMORY',
  // Phase 3c dev launcher (tests/electron/dev-image.js): local model files to clone in.
  'SOVEREIGN_DEV_IMAGE_MODEL_DIR',
  // Phase 3d: fixture safety-classifier manifest, and the dev launcher's local classifier files.
  'SOVEREIGN_TEST_SAFETY_MANIFEST', 'SOVEREIGN_DEV_SAFETY_MODEL_DIR'
];

function testHook(name, { isPackaged, entry, appPath, appRoot, env = process.env } = {}) {
  if (isPackaged !== false || typeof appRoot !== 'string' ||
      !((typeof appPath === 'string' && path.resolve(appPath) === path.join(path.resolve(appRoot), 'tests', 'electron')) ||
        (typeof entry === 'string' && path.resolve(entry).startsWith(path.join(path.resolve(appRoot), 'tests', 'electron') + path.sep)))) {
    return '';
  }
  return String(env[name] || '');
}

// Phase 3c (C1): image generation also needs a throwaway profile: an existing folder strictly inside
// the system temp folder (os.tmpdir() or /tmp, after resolving links), never a real profile.
function isThrowawayProfile(dir, { tmpRoots = [os.tmpdir(), '/tmp'] } = {}) {
  if (typeof dir !== 'string' || !dir) return false;
  let real;
  try { real = fs.realpathSync(dir); if (!fs.statSync(real).isDirectory()) return false; } catch { return false; }
  return tmpRoots.some(root => {
    let base;
    try { base = fs.realpathSync(root); } catch { return false; }
    return real.startsWith(base + path.sep);
  });
}

function auditHook(name, { isPackaged, env = process.env } = {}) {
  return isPackaged === false ? String(env[name] || '') : '';
}

function ignoredTestSwitches(env, gateOpen) {
  return gateOpen ? [] : TEST_SWITCHES.filter(name => Boolean(env[name]));
}

module.exports = { testHook, auditHook, TEST_SWITCHES, ignoredTestSwitches, isThrowawayProfile };
