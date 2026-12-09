'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const launchers = [
  { file: '../figlink-codebase/Windows Start Figlink.bat', kind: 'windows' },
  { file: '../figma-mcp/start-mcp.bat', kind: 'windows' },
  { file: '../figlink-codebase/Mac Start Figlink.command', kind: 'mac' },
  { file: '../figma-mcp/start-mcp.command', kind: 'mac' },
];
function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'figlink-launcher-test-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('figlink-launcher-test-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return root;
}
function source(launcher) { return fs.readFileSync(path.join(__dirname, launcher.file), 'utf8'); }
function assertHelp(result, issue) {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, issue);
  assert.match(result.stdout, /supported Node\.js LTS release/);
  assert.match(result.stdout, /minimum 22\.13/);
  assert.match(result.stdout, /https:\/\/nodejs\.org\/en\/download/);
  assert.match(result.stdout, /Close and reopen/);
  assert.match(result.stdout, /rerun this file/);
  assert.doesNotMatch(result.stdout, /PREFLIGHT_PASSED/);
}

for (const launcher of launchers) {
  test(`${path.basename(launcher.file)} version boundary is 22.13, including newer majors`, () => {
    const text = source(launcher);
    const expression = text.match(/node -e "([^"]+)"/)[1];
    for (const [version, expected] of [['20.19.0', 1], ['22.12.9', 1], ['22.13.0', 0], ['22.99.0', 0], ['24.0.0', 0]]) {
      let status;
      vm.runInNewContext(expression, { process: { versions: { node: version }, exit(code) { status = code; } } });
      assert.equal(status, expected, version);
    }
  });
}

if (process.platform === 'win32') {
  for (const launcher of launchers.filter((item) => item.kind === 'windows')) {
    for (const scenario of ['missing-node', 'old-node', 'missing-npm']) {
      test(`${path.basename(launcher.file)} explains ${scenario} before any service can start`, (t) => {
        const root = temporary(t);
        const text = source(launcher);
        // Execute the actual preflight and failure labels only. No service/tunnel
        // commands are present in this fixture, even if a guard regresses.
        const boundary = text.indexOf(launcher.file.includes('start-mcp') ? ':: -- 1.' : ':: Run the launcher');
        assert.ok(boundary > 0);
        const fixture = text.slice(0, boundary) + '\r\necho PREFLIGHT_PASSED\r\nexit /b 0\r\n' + text.slice(text.indexOf(':missing_node\n') >= 0 ? text.indexOf(':missing_node\n') : text.indexOf(':missing_node\r\n'));
        const file = path.join(root, 'launcher.bat'); fs.writeFileSync(file, fixture);
        if (scenario !== 'missing-node') fs.writeFileSync(path.join(root, 'node.cmd'), '@echo off\r\nexit /b ' + (scenario === 'old-node' ? '1' : '0') + '\r\n');
        const env = { ...process.env, PATH: root + ';' + path.join(process.env.SystemRoot, 'System32') };
        const result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'launcher.bat'], { cwd: root, env, input: '\r\n', encoding: 'utf8', timeout: 10000, windowsHide: true });
        assert.ifError(result.error);
        assertHelp(result, scenario === 'missing-node' ? /Node\.js was not found/ : scenario === 'old-node' ? /older than 22\.13/ : /npm could not run/);
      });
    }
  }
}

const bash = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/bash';
for (const launcher of launchers.filter((item) => item.kind === 'mac')) {
  for (const scenario of ['missing-node', 'old-node', 'missing-npm']) {
    test(`${path.basename(launcher.file)} shell preflight explains ${scenario}`, { skip: !fs.existsSync(bash) }, (t) => {
      const root = temporary(t);
      const text = source(launcher);
      assert.match(text, /\$HOME\/\.nvm\/nvm\.sh/);
      const boundary = text.indexOf(launcher.file.includes('start-mcp') ? '# ── 1. Start Figlink' : '# Run the launcher');
      assert.ok(boundary > 0);
      // Exclude user shell initialisation from fixture execution. Preserve and
      // assert the launcher source discovery line above; never run a user's nvm.
      const preflight = text.slice(0, boundary).split('\n').filter((line) => !line.includes('$HOME/.nvm/')).join('\n');
      const stubs = `command() { if [[ "$*" == "-v node" ]]; then return ${scenario === 'missing-node' ? 1 : 0}; fi; builtin command "$@"; }\nnode() { return ${scenario === 'old-node' ? 1 : 0}; }\nnpm() { return 1; }\n`;
      const result = spawnSync(bash, ['--noprofile', '--norc', '-c', stubs + preflight + '\necho PREFLIGHT_PASSED\n'], { cwd: root, input: '\n', encoding: 'utf8', timeout: 10000, windowsHide: true });
      assert.ifError(result.error);
      assertHelp(result, scenario === 'missing-node' ? /Node\.js was not found/ : scenario === 'old-node' ? /older than 22\.13/ : /npm could not run/);
    });
  }
}
