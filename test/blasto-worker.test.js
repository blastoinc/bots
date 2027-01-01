import assert from "node:assert/strict"
import { register } from "node:module"
import test from "node:test"

register("../scripts/loader.mjs", import.meta.url)
const { invoke } = await import("../src/blasto-runtime.ts")
const { runtime } = await import("../src/runtime.ts")
const { App } = await import("../src/app.ts")
const { normalizeFleet } = await import("../src/health.ts")
const { contextLimits } = await import("../src/context-budget.ts")

test("the shared Worker runtime and workspace dispatch instantiate isolated WASI commands", async t => {
  const memories = new Set()
  const original = WebAssembly.Instance
  t.after(() => { WebAssembly.Instance = original })
  WebAssembly.Instance = new Proxy(original, {
    construct(target, args) {
      const instance = new target(...args)
      if (args[1]?.wasi_snapshot_preview1) memories.add(instance.exports.memory)
      return instance
    },
  })
  const db = { get() {}, list: () => [] }
  const schedule = async () => {}
  const app = new App(db, {}, schedule)
  const service = runtime(app, db, {}, schedule)
  const request = path => new Request("https://bots.test" + path)
  const probe = await service.fetch(request("/healthz?query=ignored"))
  assert.deepEqual(await probe.json(), { ok: true })
  assert.equal(memories.size, 1)
  for (const path of ["/api/health", "/api/capabilities", "/api/attachments/policy"]) {
    const before = memories.size
    const response = await app.fetch(request(path))
    assert.equal(response.status, 200, path)
    assert.ok(memories.size > before, path)
    if (path !== "/api/attachments/policy") assert.equal((await response.json()).service, "bots")
  }
  assert.equal((await app.fetch(request("/api/healthier"))).status, 404)
})

test("release module respects exact route boundaries and isolates failed commands", () => {
  assert.equal(invoke("request", "POST /healthz"), "app")
  assert.equal(invoke("workspace", "/api/email/á"), "setup")
  assert.equal(invoke("workspace", "/api/email%2Ftest"), "other")
  assert.throws(() => invoke("workspace", "/api/email\0extra"), /Invalid WASI argument/)
  assert.throws(() => invoke("unknown"))
  assert.equal(invoke("workspace", "/api/storage/objects/a"), "resilience")
})

test("fleet fallback preserves priority and accepts more than 1024 workers", () => {
  const workers = Array.from({ length: 1100 }, (_, i) => ({ id: String(i), status: "offline" }))
  workers.push({ id: "last", status: "degraded" })
  assert.equal(normalizeFleet({ workers }).status, "degraded")
  assert.equal(normalizeFleet({ status: "healthy", workers }).status, "healthy")
  assert.equal(normalizeFleet({ workers: [] }).status, "offline")
})

test("release budget arithmetic matches small, typical and large catalog windows", () => {
  for (const [context_window, reply_budget] of [[1, 0], [8191, 4095], [8192, 4096], [32001, 6400],
    [81920, 16384], [Number.MAX_SAFE_INTEGER, 16384]]) {
    assert.deepEqual(contextLimits({ model: "custom", context_window }), {
      context_window, reply_budget, input_budget: context_window - reply_budget,
    })
  }
})

test("Wasm runtime failures return 503 instead of 400", async t => {
  const { BlastoRuntimeError } = await import("../src/blasto-runtime.ts")
  const db = { get() {}, list: () => [] }
  const schedule = async () => {}
  const app = new App(db, {}, schedule)
  const service = runtime(app, db, {}, schedule)
  const request = path => new Request("https://bots.test" + path)
  assert.equal((await app.fetch(request("/api/healthier"))).status, 404)
  const original = WebAssembly.Instance
  const errors = []
  t.mock.method(console, "error", message => { errors.push(String(message)) })
  t.after(() => { WebAssembly.Instance = original })
  WebAssembly.Instance = new Proxy(original, {
    construct() { throw new WebAssembly.RuntimeError("simulated trap") },
  })
  assert.throws(() => invoke("workspace", "/api/health"), error => error instanceof BlastoRuntimeError && error.op === "workspace")
  // App.fetch route classification (invoke "workspace") sits outside its inner handlers.
  const workspace = await app.fetch(request("/api/health"))
  assert.equal(workspace.status, 503)
  assert.deepEqual(await workspace.json(), { ok: false, error: "blasto_unavailable" })
  assert.equal(workspace.headers.get("cache-control"), "no-store")
  // The shared runtime classifies the request (invoke "request") before the app.
  const shared = await service.fetch(request("/api/health"))
  assert.equal(shared.status, 503)
  assert.equal((await service.fetch(request("/healthz"))).status, 503)
  assert.equal((await app.fetch(request("/api/license/status"))).status, 503)
  assert.equal((await service.fetch(new Request("https://bots.test/api/v1/waitlist", { method: "POST" }))).status, 503)
  assert.ok(errors.length >= 3 && errors.every(message => message.includes("blasto_runtime_failure")))
  assert.ok(errors.every(message => !message.includes("/api/health")))
  WebAssembly.Instance = original
  // A failing command does not poison later calls, and client errors stay 400.
  assert.equal((await service.fetch(request("/healthz"))).status, 200)
  assert.equal((await app.fetch(new Request("https://bots.test/api/settings", { method: "PUT", body: "{" }))).status, 400)
})
