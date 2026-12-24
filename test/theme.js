import test from "node:test"
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { digest, gate } = await import("../src/auth.ts")
const { sessionPrefix } = await import("../src/core-sso.ts")
const { runtime } = await import("../src/runtime.ts")
const { html, loginPage, ssoPage, billingLocked } = await import("../src/ui.ts")
const { render } = await import("../scripts/vendor-blasto-ui.mjs")

const path = "https://bots.test/api/profile/theme"
const request = (method = "GET", body, headers = {}) => new Request(path, { method, headers, body: body && JSON.stringify(body) })
function memory() {
  const data = new Map()
  return {
    get: key => structuredClone(data.get(key)),
    put: (key, value) => data.set(key, structuredClone(value)),
    delete: key => data.delete(key),
    list: ({ prefix = "" } = {}) => [...data].filter(([key]) => key.startsWith(prefix)),
  }
}
const connected = core => ({ CORE: { fetch: core }, CORE_URL: "https://core.test", CORE_API_TOKEN: "owner-token" })
const app = core => new App(memory(), core ? connected(core) : {}, async () => {})

test("the theme is saved in the caller's Core profile, whichever envelope Core returns", async () => {
  for (const wrap of [value => value, value => ({ data: value })]) {
    const calls = []
    const core = async req => {
      const body = req.method === "PUT" ? await req.json() : undefined
      calls.push([new URL(req.url).pathname, req.method, req.headers.get("X-Blasto-User-Id"), body])
      return Response.json(wrap({ theme_preference: body?.theme_preference ?? "dark" }))
    }
    // A read-only sign-in may still choose a look, but nothing else.
    const db = memory(), env = { ...connected(core), CORE_SSO_URL: "https://core.test" }
    db.put(sessionPrefix + await digest("viewer"), {
      sub: "ana", core_role: "member", role: "viewer", core_sid: "ana", checked_at: Date.now(), until: Date.now() + 60000,
      permissions: ["bots:read"],
    })
    const send = async (method, body, url = path) => {
      const req = new Request(url, { method, headers: { Authorization: "Bearer viewer" }, body: body && JSON.stringify(body) })
      const admitted = await gate(req, db, fetch, env)
      return admitted instanceof Response ? admitted : new App(db, env, async () => {}).fetch(admitted ?? req)
    }
    const read = await send("GET")
    assert.equal(read.headers.get("Cache-Control"), "private, no-store")
    assert.deepEqual(await read.json(), { theme_preference: "dark", synced: true })
    const saved = await send("PUT", { theme_preference: "light", user_id: "someone-else" })
    assert.deepEqual(await saved.json(), { theme_preference: "light", synced: true })
    assert.deepEqual(calls, [["/api/profile/theme", "GET", "ana", undefined], ["/api/profile/theme", "PUT", "ana", { theme_preference: "light" }]])
    assert.equal((await send("PUT", { max_hops: 1 }, "https://bots.test/api/settings")).status, 403)
  }
})

test("without a Core profile the device choice stands", async () => {
  const cookie = { Cookie: "a=1; blasto_theme_preference=dark" }
  const down = async () => Response.json({ error: "Not found" }, { status: 404 })
  for (const bots of [app(), app(down)]) {
    assert.deepEqual(await (await bots.fetch(request())).json(), { theme_preference: "system", synced: false })
    assert.deepEqual(await (await bots.fetch(request("GET", undefined, cookie))).json(), { theme_preference: "dark", synced: false })
    assert.deepEqual(await (await bots.fetch(request("PUT", { theme_preference: "light" }, cookie))).json(), { theme_preference: "light", synced: false })
    for (const body of [{}, { theme_preference: "sepia" }, []])
      assert.equal((await bots.fetch(request("PUT", body))).status, 400)
    assert.equal((await bots.fetch(request("DELETE"))).status, 405)
  }
})

test("every page sets the theme before any style loads", () => {
  const pages = [html("en"), html("es"), loginPage(true, false), loginPage(false, true, "es"), ssoPage("en"), billingLocked("es", "https://admin.test/renew")]
  for (const page of pages) {
    assert.match(page, /<head><script>\s*\(function \(\) \{\s*var p = "system"/)
    assert.ok(page.indexOf("data-theme") < page.search(/<style|<link/))
    assert.match(page, /<body data-module="bots" data-blasto-module="bots">/)
    assert.match(page, /viewport-fit=cover/)
  }
})

test("the vendored UI kit is current", async () => {
  assert.equal(await readFile(new URL("../src/blasto-ui.ts", import.meta.url), "utf8"), render(), "Run node scripts/vendor-blasto-ui.mjs")
})

test("the UI kit loads before sign-in and while a license is suspended", async () => {
  const service = runtime({}, memory(), { BLASTO_LICENSE_KEY: "" }, async () => {})
  assert.equal((await service.fetch(new Request("https://bots.test/"))).status, 402)
  for (const [name, type] of [["blasto-ui.css", "text/css"], ["blasto-ui.js", "text/javascript"]]) {
    const res = await service.fetch(new Request("https://bots.test/" + name + "?v=2.0.0"))
    assert.equal(res.status, 200)
    assert.equal(res.headers.get("Content-Type"), type + "; charset=utf-8")
    assert.match(res.headers.get("Cache-Control"), /immutable/)
    assert.equal(await res.text(), await readFile(new URL("../vendor/blasto-ui/" + name, import.meta.url), "utf8"))
  }
})
