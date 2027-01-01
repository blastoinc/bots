import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { fileURLToPath } from "node:url"
import { options, backendAction, coreSecrets, databaseAnswer, databaseQuestion, databaseResource, deployedUrl, generateToken,
  hasBinding, plan, printable, setupCode, setupCodeNotice } from "../scripts/deploy-helpers.mjs"

test("bootstrap dry-run plans, flags and existing wiring", () => {
  const config = options(["--dry-run", "--foreman-path", "../agent"])
  assert.ok(config.dry)
  assert.equal(options(["--core-path", "../core"]).path, "../core")
  assert.match(plan(config).join(" "), /local Blasto Core/)
  assert.equal(backendAction(config, false), "deploy")
  assert.equal(backendAction(config, true), "preserve")
  assert.equal(backendAction({}, false), "ask")
  const supplied = options(["--overwrite"], { FOREMAN_URL: "https://example.org", FOREMAN_API_TOKEN: "private" })
  assert.equal(backendAction(supplied, true), "connect")
  assert.ok(!plan(supplied).join(" ").includes("private"))
  assert.throws(() => options(["--foreman-token", "alone"]))
})
test("bootstrap prefers Core flags and environment names and accepts older aliases", () => {
  const env = { CORE_URL: "https://new.test", CORE_API_TOKEN: "new", FOREMAN_URL: "https://old.test", FOREMAN_API_TOKEN: "old" }
  const legacy = ["--foreman-url", "https://legacy.test", "--foreman-token", "legacy", "--foreman-path", "../legacy"]
  const current = ["--core-url", "https://current.test", "--core-token", "current", "--core-path", "../core"]
  assert.deepEqual(options([...current, ...legacy], env), options(current))
  assert.deepEqual(options(legacy, env), options(legacy))
  assert.deepEqual(options([], env), options(["--core-url", env.CORE_URL, "--core-token", env.CORE_API_TOKEN]))
  assert.throws(() => options(["--core-url", "https://missing.test"]))
})
test("bootstrap counts URL and token secrets independently across aliases", () => {
  for (const url of ["CORE_URL", "FOREMAN_URL"])
    for (const token of ["CORE_API_TOKEN", "FOREMAN_API_TOKEN"])
      assert.deepEqual(coreSecrets([url, token]), { url: true, token: true })
  assert.deepEqual(coreSecrets(["CORE_URL", "FOREMAN_URL"]), { url: true, token: false })
  assert.deepEqual(coreSecrets(["CORE_API_TOKEN", "FOREMAN_API_TOKEN"]), { url: false, token: true })
})
test("bootstrap extracts workers.dev URLs and generates independent tokens", () => {
  const url = "https://bots.example.workers.dev"
  assert.equal(deployedUrl("Deployed triggers\n  " + url + "\nVersion ID: 123"), url)
  assert.throws(() => deployedUrl("https://developers.cloudflare.com"))
  assert.match(generateToken(), /^[a-f0-9]{64}$/)
  assert.notEqual(generateToken(), generateToken())
})
test("bootstrap adds a missing setup code and keeps an existing one", () => {
  for (const names of [[], ["CORE_URL", "CORE_API_TOKEN"]]) {
    assert.match(setupCode(names), /^[a-f0-9]{32}$/)
    assert.notEqual(setupCode(names), setupCode(names))
    assert.equal(setupCode(names, "chosen"), "chosen")
  }
  assert.equal(setupCode(["BLASTO_SETUP_CODE"]), "")
  assert.equal(setupCode(["BLASTO_SETUP_CODE"], "chosen"), "chosen")
  assert.match(setupCodeNotice("/private/code.json"), /^Setup code: saved in \/private\/code\.json .*no owner yet.*already have an owner/)
  assert.match(setupCodeNotice(), /^Setup code: the one in BLASTO_SETUP_CODE /)
  assert.match(plan(options([])).join(" "), /setup code/)
})
test("bootstrap offers Hyperdrive with MySQL first and keeps D1 and existing bindings", () => {
  assert.match(databaseQuestion, /1\. Hyperdrive with MySQL \(recommended[^]*2\. D1/)
  assert.deepEqual(["", "1", "2", "D1", "3"].map(databaseAnswer), ["hyperdrive", "hyperdrive", "d1", "d1", "durable_object"])
  for (const answer of ["0", "4", "postgres"]) assert.throws(() => databaseAnswer(answer))
  assert.equal(options(["--database", "d1"]).database, "d1")
  assert.equal(options([]).database, undefined)
  assert.throws(() => options(["--database", "postgres"]))
  assert.match(plan(options([])).join(" "), /MySQL is recommended/)
  assert.ok(hasBinding('{\n  "hyperdrive": [', "hyperdrive"))
  assert.ok(!hasBinding('{\n  // "hyperdrive": [', "hyperdrive"))
  assert.ok(!hasBinding('  "hyperdrive": [', "d1"))
  assert.ok(databaseResource("d1").includes("DB"))
  const args = databaseResource("hyperdrive", "mysql://bot:hidden-value@host/bots")
  assert.ok(args.includes("--caching-disabled"))
  assert.ok(!printable(args).includes("hidden-value"))
  assert.ok(!plan(options(["--database", "hyperdrive", "--mysql-url", "mysql://bot:hidden-value@host/bots"])).join(" ").includes("hidden-value"))
  for (const url of [undefined, "postgres://bot:hidden-value@host/bots"])
    assert.throws(() => databaseResource("hyperdrive", url), error => !error.message.includes("hidden-value"))
})

// Stands in for npx and keeps the secrets that a deployment would upload.
const npx = `#!/usr/bin/env node
const fs = require("node:fs"), args = process.argv.slice(3).join(" ")
if (args === "whoami") console.log("You are logged in")
else if (args.startsWith("secret list")) console.log(process.env.TEST_SECRETS)
else if (args.startsWith("deploy")) {
  const at = process.argv.indexOf("--secrets-file")
  if (at > 0) fs.copyFileSync(process.argv[at + 1], "uploaded.json")
  console.log("https://bots.example.workers.dev")
} else process.exit(1)
`
test("a later deployment adds a setup code only when the Worker has none", { skip: process.platform === "win32" }, () => {
  const script = fileURLToPath(new URL("../scripts/deploy-cloudflare.mjs", import.meta.url))
  const wired = ["CORE_URL", "CORE_API_TOKEN"], claimed = [...wired, "BLASTO_SETUP_CODE"]
  for (const [names, supplied, expected] of [[wired, "", /^[a-f0-9]{32}$/], [claimed, "", undefined], [claimed, "chosen", /^chosen$/]]) {
    const cwd = mkdtempSync(join(tmpdir(), "bots-deploy-test-"))
    try {
      mkdirSync(join(cwd, "node_modules/mysql2"), { recursive: true })
      writeFileSync(join(cwd, "wrangler.jsonc"), "{}")
      writeFileSync(join(cwd, "npx"), npx, { mode: 0o755 })
      const { status, stdout, stderr } = spawnSync(process.execPath, [script], { cwd, encoding: "utf8", input: "", env: {
        PATH: cwd + delimiter + process.env.PATH, BLASTO_SETUP_CODE: supplied, TEST_SECRETS: JSON.stringify(names.map(name => ({ name }))),
      } })
      assert.equal(status, 0, stderr)
      const file = join(cwd, "uploaded.json")
      if (!expected) {
        assert.ok(!existsSync(file))
        assert.doesNotMatch(stdout, /Setup code/)
        continue
      }
      const uploaded = JSON.parse(readFileSync(file, "utf8"))
      assert.deepEqual(Object.keys(uploaded), ["BLASTO_SETUP_CODE"], "The Core connection stays as it is")
      assert.match(uploaded.BLASTO_SETUP_CODE, expected)
      assert.ok(!(stdout + stderr).includes(uploaded.BLASTO_SETUP_CODE), "Logs never show the code")
      const saved = readdirSync(cwd).filter(name => name.startsWith(".blasto-bots-deploy-setup-"))
      assert.equal(saved.length, supplied ? 0 : 1)
      if (supplied) assert.ok(stdout.includes(setupCodeNotice()))
      else {
        const path = join(cwd, saved[0])
        assert.ok(stdout.includes(saved[0]))
        assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), uploaded)
        assert.equal(statSync(path).mode & 0o777, 0o600)
      }
    } finally { rmSync(cwd, { recursive: true, force: true }) }
  }
})
