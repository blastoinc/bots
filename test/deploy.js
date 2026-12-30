import test from "node:test"
import assert from "node:assert/strict"
import { options, backendAction, coreSecrets, databaseAnswer, databaseQuestion, databaseResource, deployedUrl, generateToken,
  hasBinding, plan, printable, setupCode } from "../scripts/deploy-helpers.mjs"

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
test("bootstrap sets a setup code on the first deployment and keeps an existing one", () => {
  assert.match(setupCode([], true), /^[a-f0-9]{32}$/)
  assert.notEqual(setupCode([], true), setupCode([], true))
  assert.equal(setupCode(["BLASTO_SETUP_CODE"], true), "")
  assert.equal(setupCode([], false), "", "An installation that is already connected keeps its owner")
  for (const first of [true, false]) assert.equal(setupCode(["BLASTO_SETUP_CODE"], first, "chosen"), "chosen")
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
