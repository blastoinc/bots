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
