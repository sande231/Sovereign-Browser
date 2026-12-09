'use strict';
// Temporary test folders (tests/fixtures/temp-dirs.js): removed when the process ends, on every
// path, unless SOVEREIGN_KEEP_TEST_DIRS=1; no test makes one directly; only the helper reads the
// keep switch. Plain Node, no Electron, no network.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const HELPER = path.join(__dirname, 'fixtures', 'temp-dirs.js');
const KEEP = 'SOVEREIGN_KEEP_' + 'TEST_DIRS';

// 1. A child process makes two folders through the helper, then ends in the given way.
function runChild(ending, env = {}) {
  const script = `
    const { makeTempDir } = require(${JSON.stringify(HELPER)});
    const dirs = [makeTempDir('sovereign-temp-dirs-test-'), makeTempDir('sovereign-temp-dirs-test-')];
    process.stdout.write(JSON.stringify(dirs) + '\\n');
    ${ending}
  `;
  const childEnv = { ...process.env, ...env };
  if (!(KEEP in env)) delete childEnv[KEEP];
  const result = spawnSync(process.execPath, ['-e', script], { env: childEnv, encoding: 'utf8', timeout: 20000 });
  const dirs = JSON.parse(String(result.stdout || '').split('\n')[0] || '[]');
  assert.equal(dirs.length, 2, `child made its folders (${ending}): ${result.stderr}`);
  return { dirs, result };
}
const endings = {
  normal: '',
  'process.exit(1)': 'process.exit(1);',
  'thrown error': "throw new Error('test failure');",
  'rejected promise': "Promise.reject(new Error('test failure'));",
  'pending timer + SIGTERM': "setTimeout(() => {}, 60000); process.kill(process.pid, 'SIGTERM');",
  SIGINT: "setTimeout(() => {}, 60000); process.kill(process.pid, 'SIGINT');"
};
for (const [name, ending] of Object.entries(endings)) {
  const { dirs, result } = runChild(ending);
  for (const dir of dirs) assert.equal(fs.existsSync(dir), false, `${name}: ${dir} removed`);
  if (name.includes('SIG')) assert.ok(result.signal || result.status !== 0, `${name}: the signal still ends the process`);
}
// SIGKILL skips every handler: the detached reaper removes the folders after the process has gone
// (as it does for files Chromium's helpers write late, and for app.exit() before ready).
{
  const { dirs, result } = runChild("process.kill(process.pid, 'SIGKILL');");
  assert.equal(result.signal, 'SIGKILL');
  const deadline = Date.now() + 15000;
  while (dirs.some(dir => fs.existsSync(dir)) && Date.now() < deadline) spawnSync('sleep', ['0.25']);
  for (const dir of dirs) assert.equal(fs.existsSync(dir), false, `SIGKILL: ${dir} removed by the reaper`);
}
// With the keep switch, the folders stay (and are listed); then this test removes them.
{
  const { dirs, result } = runChild("throw new Error('test failure');", { [KEEP]: '1' });
  for (const dir of dirs) assert.equal(fs.existsSync(dir), true, `kept: ${dir}`);
  assert.match(result.stderr, /Kept test folders/);
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
}

// Every file under a folder, skipping node_modules and generated bundles.
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(c|m)?js$/.test(entry.name)) out.push(full);
  }
  return out;
}
const rel = file => path.relative(ROOT, file).split(path.sep).join('/');

// 2. No test file makes a temporary folder directly: all go through the helper.
const allowedMkdtemp = new Set(['tests/fixtures/temp-dirs.js', 'tests/temp-dirs.test.js']);
const directMkdtemp = walk(path.join(ROOT, 'tests'))
  .filter(file => !allowedMkdtemp.has(rel(file)) && /\bmkdtemp(Sync)?\s*\(/.test(fs.readFileSync(file, 'utf8')))
  .map(rel);
assert.deepEqual(directMkdtemp, [], 'use makeTempDir from tests/fixtures/temp-dirs.js instead of mkdtemp');

// 3. Only the helper reads the keep switch: nothing under src/, nothing else under tests/.
const allowedKeep = new Set(['tests/fixtures/temp-dirs.js', 'tests/temp-dirs.test.js']);
const keepReaders = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'tests'))]
  .filter(file => !allowedKeep.has(rel(file)) && fs.readFileSync(file, 'utf8').includes(KEEP))
  .map(rel);
assert.deepEqual(keepReaders, [], `only tests/fixtures/temp-dirs.js may read ${KEEP}`);
assert.ok(fs.readFileSync(HELPER, 'utf8').includes(KEEP), 'the helper reads the keep switch');

// 4. Only safe folders are ever deleted: a real folder (not a link) directly inside the resolved
// temp folder, with a Sovereign test name. A path outside the temp folder, a link (even one with a
// Sovereign name, pointing outside), and another app's folder are refused by isSafeTempDir and by
// the reaper, which runs here on a list holding all of them.
{
  const os = require('node:os');
  const { isSafeTempDir, REAPER } = require(HELPER);
  const tmp = fs.realpathSync(os.tmpdir());
  const outside = path.join(ROOT, 'tests', `.temp-dirs-outside-${process.pid}`);
  const link = path.join(tmp, `sovereign-temp-dirs-test-link-${process.pid}-Ab12Cd`);
  const otherApp = fs.mkdtempSync(path.join(tmp, 'other-app-'));
  const ours = fs.mkdtempSync(path.join(tmp, 'sovereign-temp-dirs-test-'));
  const list = path.join(tmp, `sovereign-test-dirs-reaper-test-${process.pid}.list`);
  try {
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
    fs.symlinkSync(outside, link, 'dir');
    fs.writeFileSync(path.join(otherApp, 'keep.txt'), 'keep');

    assert.equal(isSafeTempDir(outside), false, 'a folder outside the temp folder is refused');
    assert.match(path.basename(link), /^sovereign-[a-z0-9-]+-[A-Za-z0-9]{6}$/, 'the link has a Sovereign test name');
    assert.equal(isSafeTempDir(link), false, 'a link is refused, even with a Sovereign name');
    assert.equal(isSafeTempDir(otherApp), false, "another app's folder is refused");
    assert.equal(isSafeTempDir(path.join(ours, '..', path.basename(otherApp))), false, 'an unresolved path is refused');
    assert.equal(isSafeTempDir(tmp), false, 'the temp folder itself is refused');
    assert.equal(isSafeTempDir(ours), true, 'a real Sovereign test folder in the temp folder is accepted');

    // The reaper: the owner process (a finished child) has gone, so it sweeps the list straight away.
    fs.writeFileSync(list, [outside, link, otherApp, path.join(ours, '..', path.basename(otherApp)), ours].join('\n') + '\n');
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    const reaper = spawnSync('/bin/sh', ['-c', REAPER, 'sovereign-test-reaper', String(gone), list, tmp], { encoding: 'utf8', timeout: 20000 });
    assert.equal(reaper.status, 0, `reaper ran: ${reaper.stderr}`);
    assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep', 'the reaper left the outside folder alone');
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true, 'the reaper left the link alone');
    assert.equal(fs.readFileSync(path.join(otherApp, 'keep.txt'), 'utf8'), 'keep', "the reaper left the other app's folder alone");
    assert.equal(fs.existsSync(ours), false, 'the reaper removed the real Sovereign test folder');
    assert.equal(fs.existsSync(list), false, 'the reaper removed its list');

    // makeTempDir refuses a prefix that is not a Sovereign test name.
    const { makeTempDir } = require(HELPER);
    assert.throws(() => makeTempDir('other-app-'), /prefix must look like sovereign-/);
    assert.throws(() => makeTempDir('sovereign-../x-'), /prefix must look like sovereign-/);
  } finally {
    fs.rmSync(link, { force: true });
    fs.rmSync(outside, { recursive: true, force: true });
    fs.rmSync(otherApp, { recursive: true, force: true });
    fs.rmSync(ours, { recursive: true, force: true });
    fs.rmSync(list, { force: true });
  }
}

console.log('temp-dirs tests passed');
