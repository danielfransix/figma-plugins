import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"

const bash = process.env.BASH_BINARY ?? (process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "/bin/bash")
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
function fixture(run) {
  const dir = mkdtempSync(join(tmpdir(), "ProtoPie mac QA space ' "))
  try { return run(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}
function script(dir, name, source) {
  const file = join(dir, name)
  writeFileSync(file, source, { mode: 0o755 })
  return file
}
function launch(file, env = {}, args = []) {
  return spawnSync(bash, ["--noprofile", "--norc", file, ...args], {
    cwd: tmpdir(), encoding: "utf8", timeout: 10000,
    env: { ...process.env, ...env, MSYS_NO_PATHCONV: "1" },
  })
}
const start = readFileSync(join(root, "Start-Plugin.command"), "utf8")
const approve = readFileSync(join(root, "scripts/Start-ProtoPieAutoApprove.command"), "utf8")
for (const [name, source] of [["Start-Plugin.command", start], ["Start-ProtoPieAutoApprove.command", approve]]) {
  test(`${name} has Unix lines and valid Bash syntax`, () => {
    assert.ok(!source.includes("\r"), "macOS shebang scripts require LF")
    const result = spawnSync(bash, ["-n"], { input: source, encoding: "utf8" })
    assert.equal(result.status, 0, result.stderr)
  })
}
for (const exit of [0, 17]) test(`bundled runtime resolves launch directory and preserves exit ${exit}`, () => fixture(dir => {
  mkdirSync(join(dir, "runtime"))
  script(dir, "runtime/node", `#!/bin/bash\nif [[ "$1" == "-e" ]]; then exit 0; fi\nprintf '%s\\n' "$PWD" "$@"\nexit ${exit}\n`)
  const result = launch(script(dir, "Start-Plugin.command", start))
  assert.equal(result.status, exit, result.stderr)
  assert.match(result.stdout, /scripts\/local-ui\.mjs/)
  assert.ok(result.stdout.includes("ProtoPie mac QA space ' "))
}))
test("unsupported bundled runtime fails before starting the panel", () => fixture(dir => {
  mkdirSync(join(dir, "runtime"))
  script(dir, "runtime/node", '#!/bin/bash\nexit 1\n')
  const result = launch(script(dir, "Start-Plugin.command", start))
  assert.equal(result.status, 1)
  assert.match(result.stdout, /Node.js 20 or later/)
}))
test("Finder launch discovers nvm and validates its runtime", () => fixture(dir => {
  mkdirSync(join(dir, ".nvm"))
  script(dir, "node", '#!/bin/bash\nif [[ "$1" == "-e" ]]; then exit 0; fi\nprintf "nvm:%s\\n" "$*"\n')
  writeFileSync(join(dir, ".nvm/nvm.sh"), 'export PATH="$HOME:$PATH"\n')
  const result = launch(script(dir, "Start-Plugin.command", start), { HOME: dir })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /nvm:scripts\/local-ui\.mjs/)
}))
test("auto-approve refuses a running Studio", () => fixture(dir => {
  script(dir, "pgrep", '#!/bin/bash\nexit 0\n')
  const result = launch(script(dir, "approve.command", approve), { PATH: `${dir}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}` })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stdout, /Save your Pies/)
}))
test("auto-approve launches an exact app path with process-scoped permission", () => fixture(dir => {
  script(dir, "pgrep", '#!/bin/bash\nexit 1\n')
  mkdirSync(join(dir, "ProtoPie custom.app/Contents/MacOS"), { recursive: true })
  script(dir, "ProtoPie custom.app/Contents/MacOS/ProtoPie", '#!/bin/bash\nprintf "approve:%s\\n" "$PROTOPIE_MCP_AUTO_APPROVE"\nexit 19\n')
  const result = launch(script(dir, "approve.command", approve), { PATH: `${dir}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}` }, [join(dir, "ProtoPie custom.app")])
  assert.equal(result.status, 19, result.stderr)
  assert.match(result.stdout, /approve:1/)
}))
