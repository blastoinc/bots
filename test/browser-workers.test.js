import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { normalizeWorker } = await import("../src/workers.ts")
const { html: renderHtml } = await import("../src/ui.ts")
const html = renderHtml("en")

const version = "2026-12-22"
const env = { FOREMAN_URL: "https://control.test", FOREMAN_API_TOKEN: "secret-token" }
function setup(env = {}) {
  const map = new Map()
  const db = {
    get: (key) => structuredClone(map.get(key)),
    put: (key, value) => map.set(key, structuredClone(value)),
    delete: (key) => map.delete(key),
    list: () => [],
  }
  const app = new App(db, env, async () => {})
  return async function api(path, method = "GET", data, status = 200) {
    const res = await app.fetch(new Request("https://local/api/" + path, { method, body: JSON.stringify(data) }))
    const value = await res.json()
    assert.equal(res.status, status, JSON.stringify(value))
    assert.equal(value.ok, status === 200)
    assert.equal(value.api_version, version)
    return value
  }
}
function core(t, handler) {
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer secret-token")
    const call = { route: init.method + " " + url.pathname, body: init.body && JSON.parse(init.body) }
    calls.push(call)
    return handler(call) ?? Response.json({ error: "Not found" }, { status: 404 })
  })
  return calls
}

test("capabilities and health expose the versioned contract", async (t) => {
  const local = await setup()("capabilities")
  assert.equal(local.service, "bots")
  assert.equal(local.core_connected, false)
  for (const key of ["browser_control", "human_takeover", "worker_telemetry"]) assert.equal(local.capabilities[key], true)
  assert.deepEqual((await setup()("health")).capabilities, local.capabilities)

  let discovery = { ok: true, api_version: version, capabilities: { browser_control: true } }
  core(t, ({ route }) => {
    if (route === "GET /api/capabilities" && discovery) return Response.json(discovery)
    if (route === "GET /api/state") return Response.json({})
  })
  const api = setup(env)
  const connected = await api("capabilities")
  assert.equal(connected.core_connected, true)
  assert.deepEqual(connected.core, { api_version: version, capabilities: { browser_control: true } })
  discovery = null
  const older = await api("capabilities")
  assert.equal(older.core_connected, true)
  assert.equal(older.core, null)
})

test("standalone browser sessions support global and bot-scoped lifecycles", async () => {
  const api = setup()
  assert.deepEqual((await api("browser/sessions")).sessions, [])
  const { session } = await api("browser/sessions", "POST", { url: "example.com" })
  assert.equal(session.url, "https://example.com/")
  assert.equal(session.backend, "local")
  assert.equal(session.controller, "ai")
  const scoped = (await api("bots/chief/browser/sessions", "POST")).session
  assert.equal(scoped.bot_id, "chief")
  assert.deepEqual((await api("bots/chief/browser/sessions")).sessions.map((s) => s.id), [scoped.id])
  assert.equal((await api("browser/sessions")).sessions.length, 2)
  assert.equal((await api("bots/chief/browser/sessions/" + scoped.id + "/stream")).session_id, scoped.id)
  assert.equal((await api("bots/engineer/browser/sessions/" + scoped.id + "/stream", "GET", undefined, 404)).error.code, "not_found")
  await api("bots/missing/browser/sessions", "POST", {}, 404)
  await api("browser/sessions/" + session.id, "DELETE")
  await api("browser/sessions/" + session.id, "GET", undefined, 404)
})

test("human takeover pauses AI actions until handback", async () => {
  const api = setup()
  const { session } = await api("bots/chief/browser/sessions", "POST")
  const path = "bots/chief/browser/sessions/" + session.id
  assert.equal((await api(path + "/control", "POST", { controller: "human" })).session.controller, "human")
  for (const body of [{ actor: "ai", action: "reload" }, { action: "reload" }])
    assert.equal((await api(path + "/action", "POST", body, 409)).error.code, "paused_for_human")
  await api(path + "/action", "POST", { actor: "human", action: "reload" })
  await api(path + "/control", "POST", { controller: "ai" })
  await api(path + "/action", "POST", { actor: "ai", action: "reload" })
  assert.deepEqual((await api(path + "/stream")).actions.map((a) => a.actor), ["human", "ai"])
  await api(path + "/control", "POST", { controller: "robot" }, 400)
})

test("browser actions update history, the log and the stream", async () => {
  const api = setup()
  const { session } = await api("browser/sessions", "POST", {})
  const path = "browser/sessions/" + session.id
  const act = (action, data = {}) => api(path + "/action", "POST", { action, ...data })
  await act("navigate", { url: "https://one.test/" })
  await act("navigate", { url: "https://two.test/?a=1&b=2" })
  assert.equal((await act("back")).session.url, "https://one.test/")
  assert.equal((await act("forward")).session.title, "two.test")
  await act("click", { x: 10, y: 20 })
  await act("type", { text: "my password" })
  await act("key", { key: "Enter" })
  await act("scroll", { dy: 300 })
  await act("reload")
  assert.match((await act("screenshot")).result.frame, /^data:image\//)
  assert.match((await act("dom_snapshot")).result.dom, /two\.test/)
  const stream = await api(path + "/stream")
  assert.equal(stream.url, "https://two.test/?a=1&b=2")
  assert.equal(stream.title, "two.test")
  assert.equal(stream.controller, "ai")
  assert.deepEqual(stream.viewport, { width: 1280, height: 720 })
  assert.match(stream.frame, /^data:image\//)
  assert.ok(stream.view_token)
  assert.equal(stream.actions.length, 11)
  assert.ok(!JSON.stringify(stream.actions).includes("my password"))
  for (const body of [{ action: "navigate", url: "javascript:alert(1)" }, { action: "navigate", url: "file:///etc/passwd" },
    { action: "click", x: 1 }, { action: "explode" }])
    assert.equal((await api(path + "/action", "POST", body, 400)).error.code, "invalid_request")
})

test("browser sessions proxy to core and keep its errors in the envelope", async (t) => {
  const session = { id: "s1", bot_id: "chief", url: "https://core.test/", title: "Core", controller: "ai" }
  let failure
  const calls = core(t, ({ route, body }) => {
    if (route === "GET /api/capabilities") return Response.json({ capabilities: {} })
    if (failure) return failure()
    if (route === "GET /api/browser/sessions") return Response.json({ ok: true, data: { sessions: [session] } })
    if (route === "POST /api/browser/sessions" || route === "GET /api/browser/sessions/s1") return Response.json({ session })
    if (route === "DELETE /api/browser/sessions/s1") return new Response(null, { status: 204 })
    if (route.endsWith("/control")) return Response.json({ session: Object.assign(session, body) })
    if (route.endsWith("/action")) return Response.json({ session, result: null })
    if (route.endsWith("/stream")) return Response.json({ ...session, frame: "abc", view_token: "view" })
  })
  const api = setup(env)
  assert.equal((await api("bots/chief/browser/sessions", "POST", {})).session.backend, "core")
  assert.equal(calls[0].body.bot_id, "chief")
  assert.equal((await api("browser/sessions")).sessions[0].id, "s1")
  assert.equal((await api("browser/sessions/s1/stream")).frame, "data:image/jpeg;base64,abc")
  await api("browser/sessions/s1/action", "POST", { actor: "ai", action: "back" })
  assert.deepEqual(calls.at(-1).body, { actor: "ai", action: "back" })
  await api("browser/sessions/s1/control", "POST", { controller: "human" })
  const actions = () => calls.filter((c) => c.route.endsWith("/action")).length
  const before = actions()
  await api("browser/sessions/s1/action", "POST", { actor: "ai", action: "back" }, 409)
  assert.equal(actions(), before)
  await api("browser/sessions/s1", "DELETE")

  failure = () => Response.json({ error: { code: "paused_for_human", message: "Paused secret-token" } }, { status: 409 })
  const { error } = await api("browser/sessions/s1/action", "POST", { actor: "human", action: "back" }, 409)
  assert.deepEqual(error, { code: "paused_for_human", message: "Paused [redacted]" })
  failure = () => new Response(null, { status: 401 })
  assert.equal((await api("browser/sessions", "GET", undefined, 502)).error.code, "core_unauthorized")
  failure = () => { throw Error("offline") }
  assert.equal((await api("browser/sessions", "POST", {}, 502)).error.code, "core_unreachable")
})

test("a core without browser or worker routes falls back cleanly", async (t) => {
  core(t, () => undefined)
  const api = setup(env)
  const { session } = await api("browser/sessions", "POST", {})
  assert.equal(session.backend, "local")
  assert.deepEqual((await api("browser/sessions")).sessions.map((s) => s.id), [session.id])
  await api("browser/sessions/" + session.id + "/action", "POST", { action: "reload" })
  const { workers, message } = await api("workers")
  assert.deepEqual(workers, [])
  assert.match(message, /does not report workers/)
})

test("workers are empty standalone and normalized with a fleet summary from core", async (t) => {
  const empty = await setup()("workers")
  assert.deepEqual(empty.workers, [])
  assert.deepEqual(empty.summary, { total_workers: 0, online: 0, browser_capable: 0, low_disk_warnings: 0 })
  assert.match(empty.message, /Connect Blasto Core/)

  const GB = 1024 ** 3
  core(t, ({ route }) => {
    if (route === "GET /api/workers") return Response.json({ workers: [
      { id: "a", name: "Alpha", status: "online", token: "private", disk_free_gb: 200.04, disk_total_gb: 400, ram_free_gb: 8,
        ram_total_gb: 16, cpu_count: 8, load_avg: [0.5, 0.4, 0.3], uptime_s: 3600, os: "linux", arch: "x64",
        toolchains: { node: "22.1.0", rust: true, docker: false }, capabilities: ["browser", "docker"],
        active_workspaces: ["one", "two"], active_browser_sessions: 1 },
      { id: "b", status: "busy", telemetry: { disk_free_bytes: 50 * GB, disk_total_bytes: 500 * GB }, capabilities: { gpu: true, browser: false } },
      { id: "c", status: "offline" },
    ] })
  })
  const { workers, summary, capabilities } = await setup(env)("workers")
  assert.equal(capabilities.worker_telemetry, true)
  assert.deepEqual(summary, { total_workers: 3, online: 2, browser_capable: 1, low_disk_warnings: 1 })
  assert.deepEqual(workers[0], {
    id: "a", name: "Alpha", status: "online", disk_free_gb: 200, disk_total_gb: 400, disk_free_pct: 50, low_disk: false,
    ram_free_gb: 8, ram_total_gb: 16, cpu_count: 8, load_avg: [0.5, 0.4, 0.3], uptime_s: 3600, os: "linux", arch: "x64",
    toolchains: ["node 22.1.0", "rust"], capabilities: ["browser", "docker"], active_workspaces: 2, active_browser_sessions: 1,
  })
  assert.equal(workers[1].disk_free_pct, 10)
  assert.equal(workers[1].low_disk, true)
  assert.deepEqual(workers[1].capabilities, ["gpu"])
  assert.equal(workers[2].disk_free_gb, null)
  assert.equal(workers[2].low_disk, false)
})

test("low-disk warnings use strict 15 percent and 10 GB limits", () => {
  const low = (disk_free_gb, disk_total_gb) => normalizeWorker({ id: "x", disk_free_gb, disk_total_gb }).low_disk
  assert.equal(low(15, 100), false)
  assert.equal(low(14.9, 100), true)
  assert.equal(low(10, 20), false)
  assert.equal(low(9.9, 20), true)
})

test("UI includes Live Browser and Workers hooks with a valid script", () => {
  for (const id of ["liveBrowser", "browser", "frame", "address", "control", "controlStatus", "quickAction", "actions", "workers"])
    assert.ok(html.includes('id="' + id + '"'), id)
  for (const text of ["Take control", "Hand back to AI", "AI controlling", "You have control - AI paused", "Low disk"])
    assert.ok(html.includes(text), text)
  new Function(html.split("<script>").at(-1).split("</script>")[0])
})
