const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
// Resolve symlinks and Windows 8.3 names so path assertions match what the OS reports (/private/var, RUNNER~1).
const TMP = fs.realpathSync.native(os.tmpdir());
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../figlink-codebase');
const bash = process.env.FIGLINK_TEST_BASH || (process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash');
const shellPath = p => process.platform === 'win32' ? p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, drive) => '/' + drive.toLowerCase()) : p;
const scripts = ['Mac Start Figlink.command', '../figma-mcp/start-mcp.command'];

for (const relative of scripts) test(`${relative}: Bash syntax and LF encoding`, () => {
  const file = path.resolve(root, relative);
  assert.equal(fs.readFileSync(file).includes(13), false, 'macOS shell files must use LF');
  const result = spawnSync(bash, ['-n', shellPath(file)], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

function runLauncher(relative, overrides = {}) {
  const temp = fs.mkdtempSync(path.join(TMP, 'figlink-mac-'));
  const install = path.join(temp, `install space 'quote' \"double\" ü`);
  // Windows filenames cannot contain double quotes; apostrophes and Unicode still exercise quoting.
  const base = process.platform === 'win32' ? install.replaceAll('"', '') : install;
  const codebase = path.join(base, 'figlink-codebase');
  const mcp = path.join(base, 'figma-mcp');
  const bin = path.join(temp, 'bin');
  const home = path.join(temp, 'home');
  for (const p of [codebase, mcp, bin, home, path.join(codebase, 'link-server')]) fs.mkdirSync(p, { recursive: true });
  for (const file of scripts) fs.copyFileSync(path.resolve(root, file), path.resolve(codebase, file));
  const log = path.join(temp, 'commands.log');
  const apple = path.join(temp, 'applescript.txt');
  const mock = (name, body) => fs.writeFileSync(path.join(bin, name), '#!/bin/bash\n' + body, { mode: 0o755 });
  mock('node', `if [ "$1" = '-e' ]; then\n case "$2" in *randomBytes*) echo test-token; exit "\${TOKEN_EXIT:-0}";; *) exit "\${RUNTIME_EXIT:-0}";; esac\nfi\nprintf 'node|%s|%s\\n' "$PWD" "$1" >> "$QA_LOG"\nexit "\${NODE_EXIT:-0}"\n`);
  mock('npm', `printf 'npm|%s|%s\\n' "$PWD" "$1" >> "$QA_LOG"\nif [ "$1" = '--version' ]; then exit "\${NPM_VERSION_EXIT:-0}"; fi\nexit "\${NPM_INSTALL_EXIT:-0}"\n`);
  mock('osascript', `printf 'osascript|%s|%s\\n' "$2" "$3" >> "$QA_LOG"\ncat > "$QA_APPLE"\nexit "\${APPLE_EXIT:-0}"\n`);
  const bashEnv = path.join(temp, 'bash-env');
  fs.writeFileSync(bashEnv, 'node() { "$QA_BIN/node" "$@"; }\nnpm() { "$QA_BIN/npm" "$@"; }\nosascript() { "$QA_BIN/osascript" "$@"; }\n');
  const result = spawnSync(bash, [shellPath(path.resolve(codebase, relative))], {
    cwd: temp, input: '\n', encoding: 'utf8', timeout: 10000,
    env: { ...process.env, HOME: shellPath(home), BASH_ENV: shellPath(bashEnv), QA_BIN: shellPath(bin), PATH: shellPath(bin) + ':/usr/bin:/bin', QA_LOG: shellPath(log), QA_APPLE: shellPath(apple), ...overrides },
  });
  const output = { ...result, log: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', apple: fs.existsSync(apple) ? fs.readFileSync(apple, 'utf8') : '', codebase: shellPath(codebase), mcp: shellPath(mcp) };
  assert.equal(path.dirname(path.resolve(temp)), path.resolve(TMP));
  assert.ok(path.basename(temp).startsWith('figlink-mac-'));
  fs.rmSync(temp, { recursive: true, force: true });
  return output;
}

test('main launcher works outside install cwd and preserves server exit code', () => {
  const r = runLauncher(scripts[0], { NODE_EXIT: '7' });
  assert.equal(r.status, 7, r.stderr);
  assert.ok(r.log.includes(`node|${r.codebase}|start.js`), r.log);
});
for (const script of scripts) for (const failure of ['RUNTIME_EXIT', 'NPM_VERSION_EXIT']) test(`${script}: stops on ${failure}`, () => {
  const r = runLauncher(script, { [failure]: '1' });
  assert.equal(r.status, 1, r.stderr);
  assert.ok(!r.log.includes('start.js') && !r.log.includes('server.js') && !r.log.includes('osascript|'), r.log);
});
test('MCP uses absolute directories and passes Terminal paths as data', () => {
  const r = runLauncher(scripts[1]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.log.includes(`npm|${r.codebase}/link-server|install`), r.log);
  assert.ok(r.log.includes(`npm|${r.mcp}|install`), r.log);
  assert.ok(r.log.includes(`node|${r.mcp}|server.js`), r.log);
  assert.ok(r.log.includes(`osascript|${r.codebase}/Mac Start Figlink.command|`), r.log);
  assert.match(r.apple, /quoted form of \(item 1 of argv\)/);
  assert.ok(!r.apple.includes(r.codebase));
});
for (const failure of ['NPM_INSTALL_EXIT', 'APPLE_EXIT', 'TOKEN_EXIT']) test(`MCP stops on ${failure}`, () => {
  const r = runLauncher(scripts[1], { [failure]: '1' });
  assert.equal(r.status, 1, r.stderr);
  assert.ok(!r.log.includes('server.js'), r.log);
});


