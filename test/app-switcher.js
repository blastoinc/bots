import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
import { readFileSync } from "node:fs"
register("../scripts/loader.mjs", import.meta.url)
const { appSwitcher, configuredSwitcherUrls, switcherIcon, switcherMenu } = await import("../src/app-switcher.ts")

await import("../vendor/blasto-ui/blasto-ui.js")
const { BlastoUI } = globalThis

const ids = ["command-center", "core", "vibe", "pulse", "bots"]
const names = ["Command Center", "Blasto Core", "Blasto Vibe", "Blasto Pulse", "Blasto Bots"]
const urls = Object.fromEntries(ids.map(id => [id, "https://" + id + ".tenant.test/"]))
const env = { COMMAND_CENTER_PUBLIC_URL: urls["command-center"], CORE_SSO_URL: urls.core, VIBE_PUBLIC_URL: urls.vibe,
  PULSE_PUBLIC_URL: urls.pulse, BOTS_PUBLIC_URL: urls.bots, PUBLIC_URL: "https://other.test" }
const list = (config, session) => appSwitcher(config, session).switcher.entitled_apps.map(a => a.id)

test("closed switcher schema, canonical order, schemes and deterministic public revision", () => {
  const result = appSwitcher(env)
  const { revision } = result.switcher
  assert.ok(Number.isSafeInteger(revision) && revision >= 0)
  assert.deepEqual(result, { api_version: "1", switcher: { current_app: "bots", revision,
    entitled_apps: ids.map((id, i) => ({ id, name: names[i], icon_key: id, web_url: urls[id].slice(0, -1),
      uri_scheme: id === "core" ? null : "blasto-" + id + "://", sso_handoff: true })) } })
  assert.deepEqual(appSwitcher({ ...env, CORE_SSO_CLIENT_SECRET: "private" }, { permissions: ["admin:operate"] }), result)
  assert.notEqual(appSwitcher(env, { product_scopes: ["bots"] }).switcher.revision, revision)
  assert.notEqual(appSwitcher({ ...env, BOTS_PUBLIC_URL: undefined }).switcher.revision, revision)
})

test("every app with an address is available, Core scopes can narrow the list and Admin is gone", () => {
  assert.deepEqual(list(env), ids)
  assert.deepEqual(list(env, { product_scopes: ["*"] }), ids)
  assert.deepEqual(list(env, { product_scopes: ["core", "bots", "unknown"] }), ["core", "bots"])
  for (const product_scopes of [[], ["admin"]]) assert.deepEqual(list(env, { core_role: "owner", product_scopes }), [])
  assert.deepEqual(list({ PUBLIC_URL: urls.bots, ADMIN_PUBLIC_URL: "https://admin.tenant.test", BLASTO_ADMIN_URL: "https://admin.tenant.test" },
    { core_role: "owner", permissions: ["admin:admin"] }), ["bots"])
  assert.equal(switcherIcon("/repo-icons/admin.svg"), undefined)
})

test("reject missing, placeholder and non-origin URLs even in local mode", () => {
  for (const PUBLIC_URL of [undefined, "", "bad", "https://example.com", "https://your-host.test",
    "https://placeholder.test", "https://bot.invalid", "https://bots.test:70000", "https://a..b",
    "https://u:p@bots.test", "https://bots.test?", "https://bots.test/#", "https://bots.test/x/..",
    "https://bots.test\\evil", "javascript:alert(1)", "http://tenant.test", "http://localhost.test",
    "http://127.1", "http://[::1]", "https://*.tenant.test"])
    assert.deepEqual(list({ PUBLIC_URL, BLASTO_LOCAL_MODE: "true" }), [], PUBLIC_URL)
  for (const PUBLIC_URL of ["http://localhost:8080", "http://127.0.0.1/"]) {
    assert.deepEqual(list({ PUBLIC_URL }), [])
    assert.deepEqual(list({ PUBLIC_URL, BLASTO_LOCAL_MODE: "true" }), ["bots"])
  }
  assert.deepEqual(list({ COMMAND_CENTER_PUBLIC_URL: urls.core, CORE_URL: urls.core, VIBE_URL: urls.vibe,
    PULSE_PUBLIC_URL: urls.pulse, BOTS_PUBLIC_URL: "https://[::1]:8443" }), ids)
})

test("configured switcher URLs are origins without placeholders", () => {
  assert.deepEqual(configuredSwitcherUrls(env), Object.fromEntries(ids.map(id => [id, urls[id].slice(0, -1)])))
  assert.deepEqual(configuredSwitcherUrls({ PUBLIC_URL: "https://bots.test", CORE_SSO_URL: "https://core.test" }),
    { core: "https://core.test", bots: "https://bots.test" })
  assert.deepEqual(configuredSwitcherUrls({ PUBLIC_URL: "https://example.com" }), {})
  assert.deepEqual(configuredSwitcherUrls({}), {})
})

test("web menu resolves the apps from hostname, configured origins and payload", () => {
  assert.deepEqual(switcherMenu("bots.dev.blasto.dev").map(app => [app.id, app.web_url]), [
    ["command-center", "https://command.dev.blasto.dev"], ["core", "https://core.dev.blasto.dev"],
    ["vibe", "https://vibe.dev.blasto.dev"], ["pulse", "https://pulse.dev.blasto.dev"],
    ["bots", "https://bots.dev.blasto.dev"],
  ])
  // On Blasto's own hosts the Worker and the shared browser kit must agree on the list and on the addresses.
  for (const hostname of ["bots.blasto.dev", "bots.dev.blasto.dev"])
    assert.deepEqual(switcherMenu(hostname), BlastoUI.getDefaultApps({ hostname, includeAdmin: false })
      .map(({ id, name, icon_key, web_url }) => ({ id, name, icon_key, web_url })), hostname)
  assert.equal(switcherMenu("bots.blasto.dev").find(app => app.id === "vibe").web_url, "https://vibe.blasto.dev")
  // Every other installation links only to addresses that its operator configured.
  for (const hostname of ["localhost", "bots.tenant.test", "blasto.dev.tenant.test", "notblasto.dev", ""])
    assert.deepEqual(switcherMenu(hostname), [], hostname)
  assert.equal(switcherMenu("bots.test", { vibe: "https://vibe.tenant.test" }).find(app => app.id === "vibe").web_url,
    "https://vibe.tenant.test")
  assert.deepEqual(switcherMenu("bots.test", { core: "https://core.tenant.test" }).find(app => app.id === "core"),
    { id: "core", name: "Blasto Core", icon_key: "core", web_url: "https://core.tenant.test" })
  assert.equal(switcherMenu("localhost", {}, [{ id: "pulse", web_url: "https://pulse.tenant.test" }])
    .find(app => app.id === "pulse").web_url, "https://pulse.tenant.test")
  assert.deepEqual(switcherMenu("localhost", {}, [{ id: "admin", web_url: "https://admin.tenant.test" }]), [])
})

test("only canonical same-origin SVG assets are served byte for byte", async () => {
  for (const id of ids) {
    const path = "/repo-icons/" + id + ".svg"
    const response = switcherIcon(path)
    assert.equal(response.headers.get("Content-Type"), "image/svg+xml")
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync("src" + path))
  }
  assert.equal(switcherIcon("/repo-icons/other.svg"), undefined)
})
