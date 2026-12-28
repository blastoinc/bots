import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
import { readFileSync } from "node:fs"
register("../scripts/loader.mjs", import.meta.url)
const { appSwitcher, configuredSwitcherUrls, switcherIcon, switcherMenu } = await import("../src/app-switcher.ts")

await import("../vendor/blasto-ui/blasto-ui.js")
const { BlastoUI } = globalThis

const ids = ["command-center", "core", "vibe", "pulse", "bots", "admin"]
const names = ["Command Center", "Blasto Core", "Blasto Vibe", "Blasto Pulse", "Blasto Bots", "Blasto Admin"]
const urls = Object.fromEntries(ids.map(id => [id, "https://" + id + ".tenant.test/"]))
const manifest = { state: "active", access: "active", entitlements: { products: [...ids].reverse().concat("core", "unknown") },
  tenant: { instance_urls: urls } }
const user = { permissions: ["admin:operate"] }
const env = { CORE_SSO_URL: urls.core, PUBLIC_URL: "https://other.test" }
const list = (m, config, session) => appSwitcher(m, config, session).switcher.entitled_apps.map(a => a.id)

test("closed switcher schema, canonical order, schemes and deterministic public revision", () => {
  const result = appSwitcher(manifest, env, user)
  const { revision } = result.switcher
  assert.ok(Number.isSafeInteger(revision) && revision >= 0)
  assert.deepEqual(result, { api_version: "1", switcher: { current_app: "bots", revision,
    entitled_apps: ids.map((id, i) => ({ id, name: names[i], icon_key: id, web_url: urls[id].slice(0, -1),
      uri_scheme: ["admin", "core"].includes(id) ? null : "blasto-" + id + "://", sso_handoff: true })) } })
  assert.deepEqual(appSwitcher({ ...manifest, entitlements: { products: ["*"] } },
    { ...env, CORE_SSO_CLIENT_SECRET: "private" }, user), result)
  assert.notEqual(appSwitcher(manifest, env).switcher.revision, revision)
  assert.notEqual(appSwitcher({ ...manifest, tenant: { instance_urls: { ...urls, bots: env.PUBLIC_URL } } }, env, user).switcher.revision, revision)
})

test("intersect scopes and license independently of operator access", () => {
  assert.deepEqual(list(manifest, env), ids.slice(0, -1))
  const limited = { ...manifest, entitlements: { products: ["bots", "vibe"] } }
  for (const product_scopes of [[], ["core"], ["admin"]])
    assert.deepEqual(list(limited, env, { ...user, product_scopes }), ["admin"])
  assert.deepEqual(list(limited, env, { permissions: ["bots:admin"], product_scopes: ["bots", "core"] }), ["bots"])
  for (const role of [{ role: "operator" }, { role: "admin" }, { core_role: "owner" },
    ...["admin:read", "admin:operate", "admin:admin"].map(p => ({ permissions: [p] }))])
    assert.deepEqual(list(limited, env, { permissions: [], product_scopes: ["*"], ...role }), ["vibe", "bots", "admin"])
  assert.deepEqual(list({ ...limited, tenant: undefined }, { BLASTO_ADMIN_URL: urls.admin }, user), [])
  assert.deepEqual(list({ ...limited, tenant: undefined }, { ADMIN_PUBLIC_URL: urls.admin }, user), ["admin"])
  for (const fields of [{ access: "suspended_unpaid" }, { state: "revoked" }, { state: "expired" }, { state: "suspended_unpaid" }])
    assert.deepEqual(list({ ...manifest, ...fields }, env, user), [])
})

test("reject missing, placeholder and non-origin URLs even in local mode", () => {
  const m = { ...manifest, tenant: undefined }
  for (const PUBLIC_URL of [undefined, "", "bad", "https://example.com", "https://your-host.test",
    "https://placeholder.test", "https://bot.invalid", "https://bots.test:70000", "https://a..b",
    "https://u:p@bots.test", "https://bots.test?", "https://bots.test/#", "https://bots.test/x/..",
    "https://bots.test\\evil", "javascript:alert(1)", "http://tenant.test", "http://localhost.test",
    "http://127.1", "http://[::1]", "https://*.tenant.test"])
    assert.deepEqual(list(m, { PUBLIC_URL, BLASTO_LOCAL_MODE: "true" }), [], PUBLIC_URL)
  for (const PUBLIC_URL of ["http://localhost:8080", "http://127.0.0.1/"]) {
    assert.deepEqual(list(m, { PUBLIC_URL }), [])
    assert.deepEqual(list(m, { PUBLIC_URL, BLASTO_LOCAL_MODE: "true" }), ["bots"])
  }
  assert.deepEqual(list(m, { COMMAND_CENTER_PUBLIC_URL: urls.core, CORE_URL: urls.core, VIBE_URL: urls.vibe,
    PULSE_PUBLIC_URL: urls.pulse, BOTS_PUBLIC_URL: "https://[::1]:8443" }), ids.slice(0, -1))
})

test("configured switcher URLs keep tenant origins and drop placeholders", () => {
  assert.deepEqual(configuredSwitcherUrls(env, manifest), Object.fromEntries(ids.map(id => [id, urls[id].slice(0, -1)])))
  assert.deepEqual(configuredSwitcherUrls({ PUBLIC_URL: "https://bots.test", CORE_SSO_URL: "https://core.test" }),
    { core: "https://core.test", bots: "https://bots.test" })
  assert.deepEqual(configuredSwitcherUrls({ PUBLIC_URL: "https://example.com" }), {})
  assert.deepEqual(configuredSwitcherUrls({}, undefined, "localhost"), {})
})

test("web menu resolves all six apps from hostname, configured origins and payload", () => {
  assert.deepEqual(switcherMenu("bots.dev.blasto.dev").map(app => [app.id, app.web_url]), [
    ["command-center", "https://command.dev.blasto.dev"], ["core", "https://core.dev.blasto.dev"],
    ["vibe", "https://vibe.dev.blasto.dev"], ["pulse", "https://pulse.dev.blasto.dev"],
    ["bots", "https://bots.dev.blasto.dev"], ["admin", "https://admin.dev.blasto.dev"],
  ])
  // The Worker and the shared browser kit must agree on the list and on each environment's addresses.
  for (const hostname of ["bots.blasto.dev", "bots.dev.blasto.dev", "localhost", "bots.tenant.test"])
    assert.deepEqual(switcherMenu(hostname), BlastoUI.getDefaultApps({ hostname })
      .map(({ id, name, icon_key, web_url }) => ({ id, name, icon_key, web_url })), hostname)
  assert.equal(switcherMenu("bots.blasto.dev").find(app => app.id === "vibe").web_url, "https://vibe.blasto.dev")
  assert.equal(switcherMenu("localhost").find(app => app.id === "pulse").web_url, "https://pulse.blasto.dev")
  assert.equal(switcherMenu("bots.test", { vibe: "https://vibe.tenant.test" }).find(app => app.id === "vibe").web_url,
    "https://vibe.tenant.test")
  assert.deepEqual(switcherMenu("bots.test", { core: "https://core.tenant.test" }).find(app => app.id === "core"),
    { id: "core", name: "Blasto Core", icon_key: "core", web_url: "https://core.tenant.test" })
  assert.equal(switcherMenu("localhost", {}, [{ id: "admin", web_url: "https://admin.tenant.test" }])
    .find(app => app.id === "admin").web_url, "https://admin.tenant.test")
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

test("managed menus stay with this customer before and after sign-in", () => {
  const hostname = "alpha.bots.blasto.dev"
  const instance_urls = { core: "https://alpha.core.blasto.dev", bots: "https://" + hostname, vibe: "https://beta.vibe.blasto.dev",
    "command-center": "https://alpha.command.blasto.dev", admin: "https://admin.blasto.dev" }
  const visible = ["command-center", "core", "bots"]
  assert.deepEqual(switcherMenu(hostname).map(app => app.id), ["core", "bots"])
  assert.deepEqual(switcherMenu(hostname, instance_urls).map(app => app.id), visible)
  assert.deepEqual(list({ ...manifest, tenant: { instance_urls } }, env, user), visible)
  assert.deepEqual(BlastoUI.workspaceApps([], { hostname }).map(app => app.id), ["core", "bots"])
})
