import test from "node:test"
import assert from "node:assert/strict"
import { options, backendAction, deployedUrl, generateToken, plan } from "../scripts/deploy-helpers.mjs"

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
test("bootstrap extracts workers.dev URLs and generates independent tokens", () => {
  const url = "https://foreman-team.my-account.workers.dev"
  assert.equal(deployedUrl("Deployed triggers\n  " + url + "\nVersion ID: 123"), url)
  assert.throws(() => deployedUrl("https://developers.cloudflare.com"))
  assert.match(generateToken(), /^[a-f0-9]{64}$/)
  assert.notEqual(generateToken(), generateToken())
})
