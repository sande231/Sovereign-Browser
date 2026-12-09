'use strict';
// Temporary folders for tests (profiles, downloads, screenshots). Every folder made here is removed
// when the process ends, on every path: a normal end, app.quit(), app.exit() (also before the app
// is ready), process.exit(), an uncaught error, a signal, even SIGKILL. Two steps:
//  1. At the process 'exit' event, the folders are removed straight away.
//  2. A small detached /bin/sh "reaper" waits until this process has gone, then removes them again
//     (twice, a few seconds apart). Chromium's helper processes (the network service) can still
//     write a cache index into a profile after the main process's 'exit' event, and Electron skips
//     'exit' when app.exit() is called before the app is ready. The reaper is local only: it runs
//     kill -0, sleep, cd, pwd and rm.
// Both steps delete a folder only if it is safe (isSafeTempDir): a real folder, not a link, sitting
// directly in the temp folder once every link in the path is resolved, with a Sovereign test name
// (sovereign-<lowercase words>-XXXXXX). Anything else is left alone.
// A child process removes only the folders it made itself; folders a parent passes in are the
// parent's. SOVEREIGN_KEEP_TEST_DIRS=1 keeps them for debugging (their paths are printed).
// Test-only: nothing under src/ reads this switch (checked by tests/temp-dirs.test.js).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const keep = process.env.SOVEREIGN_KEEP_TEST_DIRS === '1';
const PREFIX = /^sovereign-[a-z0-9]+(-[a-z0-9]+)*-$/;
const NAME = /^sovereign-[a-z0-9]+(-[a-z0-9]+)*-[A-Za-z0-9]{6}$/;
const dirs = new Set();
let installed = false;
let listFile = '';

// The temp folder with every link resolved (on macOS /var/folders/... is really /private/var/...).
const realTmp = () => fs.realpathSync(os.tmpdir());

// True only for a real folder (not a link) directly inside the resolved temp folder, whose own
// resolved path is itself, with a Sovereign test name.
function isSafeTempDir(dir) {
  try {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) return false;
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
    if (fs.realpathSync(dir) !== dir) return false;
    if (path.dirname(dir) !== realTmp()) return false;
    return NAME.test(path.basename(dir));
  } catch { return false; }
}

// The same rules in sh, for the reaper: the path must resolve to itself (cd -P / pwd -P follow every
// link), be a folder and not a link, sit directly in the temp folder, and have a Sovereign test name.
const REAPER = [
  'pid="$1"; list="$2"; tmp="$3"',
  'while kill -0 "$pid" 2>/dev/null; do sleep 0.5; done',
  'safe() {',
  '  [ -d "$1" ] && [ ! -L "$1" ] || return 1',
  '  real=$(cd -P -- "$1" 2>/dev/null && pwd -P) || return 1',
  '  [ "$real" = "$1" ] || return 1',
  '  case "$1" in "$tmp"/*/*) return 1 ;; "$tmp"/sovereign-?*-??????) return 0 ;; esac',
  '  return 1',
  '}',
  'sweep() { while IFS= read -r dir; do if safe "$dir"; then rm -rf -- "$dir"; fi; done < "$list"; }',
  'sleep 1; sweep; sleep 3; sweep; rm -f -- "$list"'
].join('\n');

function startReaper() {
  if (process.platform === 'win32') return;
  const tmp = realTmp();
  listFile = path.join(tmp, `sovereign-test-dirs-${process.pid}-${Date.now()}.list`);
  try {
    fs.writeFileSync(listFile, '');
    const child = spawn('/bin/sh', ['-c', REAPER, 'sovereign-test-reaper', String(process.pid), listFile, tmp], { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch { listFile = ''; /* step 1 still runs */ }
}

function removeTempDirs() {
  if (keep) {
    if (dirs.size) console.error(`Kept test folders (SOVEREIGN_KEEP_TEST_DIRS=1): ${[...dirs].join(', ')}`);
  } else {
    for (const dir of dirs) {
      if (!isSafeTempDir(dir)) continue;
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); } catch { /* the reaper tries again */ }
    }
  }
  dirs.clear();
}

function onSignal(signal) {
  removeTempDirs();
  // If nothing else handles this signal, end the process the way the signal would have.
  if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
}

function install() {
  if (installed) return;
  installed = true;
  if (!keep) startReaper();
  process.on('exit', removeTempDirs);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, onSignal);
}

// Same as fs.mkdtempSync(path.join(os.tmpdir(), prefix)), and removed when the process ends. The
// prefix must be a Sovereign test name: sovereign-<lowercase words>-. The folder is recorded for
// removal by its resolved path, which isSafeTempDir checks again before anything is deleted.
function makeTempDir(prefix) {
  if (!PREFIX.test(prefix)) throw new Error(`makeTempDir: prefix must look like sovereign-<words>-, got ${prefix}`);
  install();
  const made = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const real = fs.realpathSync(made);
  dirs.add(real);
  if (listFile) fs.appendFileSync(listFile, `${real}\n`);
  return made;
}

module.exports = { makeTempDir, removeTempDirs, isSafeTempDir, REAPER };
