import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

register("../scripts/loader.mjs", import.meta.url)
const { App, API_VERSION } = await import("../src/app.ts")

const env = { CORE_URL: "https://core.test", CORE_API_TOKEN: "workspace-token" }
const chief = "threads/chief/messages"
const flags = { approvals: true, scoped_leases: true, secret_redaction: true, dry_run: true }
const provider = (name, type = name, extra = {}) =>
  ({ provider: name, type, connected: true, default_model: null, models: [{ model: name + "-one", allowed: true }], ...extra })
const claude = provider("claude", "claude", { default_model: "claude-opus-5-6", models: [{ model: "claude-opus-5-6", tiers: ["high"] }] })

function setup(t, { providers = [], smart = true, trust, submit, job } = {}) {
  const data = new Map()
  const db = {
    put: (k, v) => data.set(k, structuredClone(v)),
    get: k => structuredClone(data.get(k)),
    delete: k => data.delete(k),
    list({ prefix, reverse, limit }) {
      const rows = [...data].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? rows.reverse() : rows).slice(0, limit))
    },
  }
  const app = new App(db, env, async () => {})
  const calls = []
  const ok = value => Response.json({ ok: true, api_version: "v1", ...value })
  t.mock.method(globalThis, "fetch", async (target, init) => {
    const { pathname: path } = new URL(target)
    if (path === "/api/ai/models") return providers ? Response.json({ providers, auto_model_selection: smart }) : new Response(null, { status: 503 })
    if (path === "/api/config") return new Response(null, { status: 503 })
    if (path === "/api/capabilities") return trust
      ? Response.json({ api_version: API_VERSION, capabilities: { trust_guardrails: { api_version: "v1", base: "/api/trust", ...trust } } })
      : new Response(null, { status: 404 })
    const call = { path, method: init.method, body: init.body && JSON.parse(init.body) }
    calls.push(call)
    if (path === "/api/trust/leases") return ok({ lease: { id: "l" }, lease_token: "temporary-token" })
    if (path === "/api/trust/leases/verify") return ok({ valid: true, lease: { id: "l" } })
    if (path === "/api/trust/redact") return ok({ value: call.body.value })
    if (path.startsWith("/api/trust/")) return ok({ approvals: [{ id: "grant", status: "approved" }] })
    if (path === "/api/tasks/submit") return submit?.(call.body, tasks().length) ?? Response.json({ task_ids: ["job"] })
    return job?.(reads().length) ?? Response.json({ status: "completed", report: "Fine" })
  })
  const tasks = () => calls.filter(c => c.path === "/api/tasks/submit")
  const reads = () => calls.filter(c => c.path === "/api/jobs/job")
  async function api(path, body, method = body ? "POST" : "GET") {
    const response = await app.fetch(new Request("https://bots.test/api/" + path, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }))
    const result = await response.json()
    assert.equal(response.status, 200, JSON.stringify(result))
    return result
  }
  const pending = () => [...data.keys()].find(k => k.startsWith("work/"))
  async function tick() {
    const key = pending()
    db.put(key, { ...db.get(key), due: 0 })
    await app.alarm()
  }
  async function say(text, path = chief, extra = {}) {
    const message = await api(path, { text, ...extra })
    while (pending()) await tick()
    return message
  }
  return { api, calls, tasks, tick, say }
}
const names = call => [call.body.provider, call.body.model]

test("auto names the only provider that can run and smart routing picks the model", async t => {
  const { say, tasks } = setup(t, { providers: [provider("gemini", "gemini", { connected: false }), claude], trust: flags })
  await say("Hello", chief, { model: "auto" })
  assert.equal(tasks()[0].body.provider, "claude")
  assert.equal("model" in tasks()[0].body, false)
  assert.equal(tasks()[0].body.auto_model_selection, true)
})

test("auto names no provider when several can run, so Core can move on when one is not signed in", async t => {
  const codex = provider("codex", "codex", { models: [{ model: "gpt-6-luna" }] })
  for (const smart_routing of [undefined, false]) {
    const { say, tasks } = setup(t, { providers: [claude, codex], trust: flags })
    await say("Hello", chief, { model: "auto", smart_routing })
    assert.deepEqual(names(tasks()[0]), [undefined, undefined])
    assert.equal(tasks()[0].body.auto_model_selection, smart_routing ?? true)
    t.mock.restoreAll()
  }
})

test("without smart routing auto also names the provider's configured model", async t => {
  const { say, tasks } = setup(t, { providers: [claude], smart: false })
  await say("Hello", chief, { smart_routing: false })
  assert.deepEqual(names(tasks()[0]), ["claude", "claude-opus-5-6"])
})

test("follow-ups, handoffs, picked models, previews and approved retries keep their provider and model", async t => {
  const { api, say, tick, calls, tasks } = setup(t, {
    providers: [claude, provider("codex", "codex", { models: [{ model: "gpt-6-luna" }] })], trust: flags,
    submit: (_, n) => n === 4 ? Response.json({ ok: false, api_version: "v1", code: "approval_required",
      approval: { id: "grant", status: "pending" } }, { status: 409 }) : undefined,
    job: n => Response.json({ status: "completed", report: n === 1 ? "On it\n@Engineer: check this" : "Fine" }),
  })
  await say("First")
  await say("Follow up", chief, { model: "gpt-6-luna" })
  assert.deepEqual(tasks().map(names), [[undefined, undefined], [undefined, undefined], ["codex", "gpt-6-luna"]])
  await api(chief, { text: "Needs approval" })
  await tick()
  await tick()
  const [asked, retried] = tasks().slice(3)
  assert.equal(retried.body.approval_id, "grant")
  assert.deepEqual(names(retried), names(asked))
  while (tasks().length && calls.at(-1).path !== "/api/trust/redact") await tick()
  await api(chief, { text: "Preview", dry_run: true })
  assert.equal("provider" in calls.at(-1).body.payload.body, false)
})

test("an unknown choice names nothing, so Core chooses", async t => {
  for (const providers of [undefined, [], [provider("gemini"), provider("ollama")]]) {
    const { say, tasks } = setup(t, { providers: providers ?? null, trust: flags })
    await say("Hello")
    assert.equal("provider" in tasks()[0].body, false)
    t.mock.restoreAll()
  }
  const { say, tasks } = setup(t, { providers: [provider("ollama")] })
  await say("Hello")
  assert.deepEqual(names(tasks()[0]), ["ollama", undefined])
})
