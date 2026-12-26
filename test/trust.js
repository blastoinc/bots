import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

register("../scripts/loader.mjs", import.meta.url)
const { App, API_VERSION } = await import("../src/app.ts")
const { riskTier, trustFeatures } = await import("../src/trust.ts")
const { catalogs } = await import("../src/i18n/messages.ts")
const { gate } = await import("../src/auth.ts")

const thread = "threads/chief/messages"
const env = { CORE_URL: "https://core.test", CORE_API_TOKEN: "workspace-token", GITHUB_TOKEN: "provider-token" }
const ok = data => Response.json({ ok: true, api_version: "v1", ...data })
const error = (status, code, data = {}) => Response.json({
  ok: false, api_version: "v1", code, error: "private upstream detail", ...data,
}, { status })
const discovery = flags => ({ api_version: API_VERSION,
  capabilities: { trust_guardrails: { api_version: "v1", base: "/api/trust", ...flags } } })

function setup(t, flags, handler) {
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
  t.mock.method(globalThis, "fetch", async (target, init) => {
    const url = new URL(target)
    if (url.pathname === "/api/capabilities") return flags ? Response.json(discovery(flags)) : new Response(null, { status: 404 })
    // Turns read the model catalog first. This Core does not have one.
    if (["/api/ai/models", "/api/config"].includes(url.pathname)) return new Response(null, { status: 404 })
    const call = { url, path: url.pathname, method: init.method, headers: init.headers, body: init.body && JSON.parse(init.body) }
    calls.push(call)
    return handler(call)
  })
  function request(path, body, headers = {}, method = body ? "POST" : "GET") {
    return app.fetch(new Request("https://bots.test/api/" + path, {
      method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    }))
  }
  async function api(path, body, status = 200, headers, method) {
    const response = await request(path, body, headers, method)
    const result = await response.json()
    assert.equal(response.status, status, JSON.stringify(result))
    return result
  }
  async function tick() {
    const work = db.get("work/chief")
    db.put("work/chief", { ...work, due: 0 })
    await app.alarm()
  }
  return { data, db, calls, api, request, tick }
}

test("risk floors cannot be lowered and unknown actions default to high risk", () => {
  for (const action of ["contacts.read", "model.infer", "connector.read"]) assert.equal(riskTier(action), "read")
  assert.equal(riskTier("jobs.submit", "read"), "write_reversible")
  assert.equal(riskTier("jobs.pause", "high_risk"), "high_risk")
  for (const action of ["email.send", "browser.action", "payments.charge", "unregistered.read"])
    assert.equal(riskTier(action, "read"), "high_risk")
})

test("only discovered v1 flags are active and private workspace routes stay isolated", async t => {
  assert.equal(trustFeatures(discovery({ api_version: "v2" })), undefined)
  assert.equal(trustFeatures({ ...discovery({}), api_version: "older" }), undefined)
  const { api, calls, db } = setup(t, { approvals: true, unknown: true, audit: 1 }, () => ok({ approvals: [] }))
  assert.deepEqual((await api("capabilities")).capabilities.trust_guardrails, discovery({ approvals: true }).capabilities.trust_guardrails)
  await api("trust/audit", undefined, 404)
  await api("trust/approvals", undefined, 404, { "X-Blasto-User-Id": "other" })
  await api("trust/approvals/x/deny", { actor: "other" }, 400)
  await api("trust/actions/commit", {}, 404)
  await api("trust/leases", {}, 404)
  assert.equal(calls.length, 0)
  const req = new Request("https://bots.test/api/trust/approvals")
  assert.equal((await gate(req, db)).status, 401)
  await api("trust/approvals?status=pending")
  assert.equal(calls[0].headers.Authorization, "Bearer workspace-token")
  assert.equal(calls[0].headers["X-Blasto-User-Id"], undefined)
  assert.equal(calls[0].url.searchParams.get("status"), "pending")
})

test("without CORE, public fetch preserves unversioned safety errors in both languages", async t => {
  let response
  const { api, calls } = setup(t, { approvals: true }, () => response)
  for (const [code, status] of [["safety_blocked", 403], ["safety_attestation_required", 428]]) {
    for (const lang of ["en", "es"]) {
      response = Response.json({ code, reason: "private", approval: { id: "private" } }, { status })
      const result = await api("trust/approvals", undefined, status, { "Accept-Language": lang })
      assert.deepEqual(result, { ok: false, api_version: "v1", code, error: catalogs[lang]["trust_" + code] })
      assert.notEqual(result.error, catalogs[lang].trust_unavailable)
    }
  }
  assert.equal(calls.length, 4)
  assert.ok(calls.every(call => call.url.href === env.CORE_URL + "/api/trust/approvals"))
})

test("only v1 trust errors can supply decision details", async t => {
  let response = error(429, "cap_exceeded", { frozen: true })
  const { api } = setup(t, { hard_caps: true }, () => response)
  assert.deepEqual(await api("trust/usage", undefined, 429), {
    ok: false, api_version: "v1", code: "cap_exceeded", error: catalogs.en.trust_cap_exceeded, frozen: true,
  })
  response = Response.json({ code: "cap_exceeded", frozen: true }, { status: 429 })
  assert.deepEqual(await api("trust/usage", undefined, 502), {
    ok: false, api_version: "v1", code: "unavailable", error: catalogs.en.trust_unavailable,
  })
})

test("browser, remote control and chat surface Core Safety messages", async t => {
  const { api, tick } = setup(t, { approvals: true }, () => Response.json({ code: "safety_blocked" }, { status: 403 }))
  const headers = { "Accept-Language": "es" }
  assert.deepEqual(await api("core/test", undefined, 200, headers), { ok: false, status: catalogs.es.trust_safety_blocked })
  const browser = await api("browser/sessions", undefined, 403, headers)
  assert.equal(browser.api_version, API_VERSION)
  assert.deepEqual(browser.error, { code: "safety_blocked", message: catalogs.es.trust_safety_blocked })
  const remote = await api("remote-sessions", undefined, 403, headers)
  assert.equal(remote.code, "safety_blocked")
  assert.equal(remote.error, catalogs.es.trust_safety_blocked)
  await api(thread, { text: "Start" })
  await tick()
  assert.equal((await api(thread, undefined, 200, headers)).messages.at(-1).text, catalogs.es.trust_safety_blocked)
})

test("an S4 safety block shows the crisis response with credentials removed", async t => {
  const { api } = setup(t, { dry_run: true }, () => Response.json({
    code: "safety_blocked", category: "S4", safe_response: "Get support at https://support.test/workspace-token",
  }, { status: 403 }))
  const result = await api("trust/dry-run", { action: "jobs.submit" }, 403)
  assert.equal(result.code, "safety_blocked")
  assert.equal(result.error, "Get support at https://support.test/[redacted]")
})

test("missing discovery sends the plain task body and disables simulation", async t => {
  const { api, tick, calls } = setup(t, null, () => Response.json({ task_ids: ["job"] }))
  await api(thread, { text: "draft", dry_run: true }, 404)
  await api(thread, { text: "send" })
  await tick()
  assert.deepEqual(Object.keys(calls[0].body).sort(), ["auto_model_selection", "bot_id", "difficulty", "kind", "prompt", "title", "work_type"])
  assert.equal(calls[0].body.kind, "code")
  assert.equal(calls[0].body.work_type, "chat")
})

test("draft and remediation previews never queue, lease, dispatch or save", async t => {
  const { api, data, calls } = setup(t, { dry_run: true, scoped_leases: true }, () =>
    ok({ decision: "deny", code: "paused", preview: { password: "private" } }))
  const result = await api(thread, { dry_run: true, text: "I prefer tea.", speed_mode: "speed" })
  assert.equal(result.previews[0].decision, "deny")
  assert.doesNotMatch(JSON.stringify(result), /private/)
  await api("health/recover", { worker_id: "one", dry_run: true })
  await api("trust/dry-run", { action: "email.send", risk_tier: "read" })
  assert.equal(calls[0].body.payload.body.id, calls[0].body.task_id)
  assert.equal(calls[0].body.payload.body.speed_mode, "speed")
  assert.equal(calls[0].body.payload.body.auto_model_selection, true)
  assert.equal(calls[1].body.payload.path, "/api/workers/one/recover")
  assert.equal(calls[2].body.risk_tier, "high_risk")
  assert.ok(calls.every(c => c.path === "/api/trust/dry-run"))
  assert.equal(data.size, 0)
})

test("downstream execution requires an allow commit bound to the approved operation", async t => {
  const approval = { id: "a/b", status: "pending", preview: "masked" }
  let allow = false
  const { api, calls } = setup(t, { approvals: true, dry_run: true }, ({ path }) => {
    if (path === "/api/trust/dry-run") return ok({ decision: "approval_required", preview: "masked" })
    if (path === "/api/trust/evaluate") return ok({ decision: "approval_required", approval })
    if (path === "/api/trust/actions/commit") return allow ? ok({ decision: "allow", audit_id: "entry" })
      : error(429, "cap_exceeded", { frozen: true })
    return Response.json({ merged: true })
  })
  const path = "vcs/prs/9/merge", body = { repo: "example/demo", method: "merge" }
  await api(path, { ...body, dry_run: true })
  assert.deepEqual((await api(path, body, 409)).approval, approval)
  const retry = { ...body, approval_id: approval.id }
  const denied = await api(path, retry, 429, { "Accept-Language": "es" })
  assert.equal(denied.error, catalogs.es.trust_cap_exceeded)
  assert.equal(denied.frozen, true)
  assert.ok(calls.every(c => c.url.host === "core.test"))
  allow = true
  assert.equal((await api(path, retry)).merged, true)
  assert.deepEqual(calls[0].body, calls[1].body)
  assert.deepEqual(calls[3].body, { ...calls[1].body, approval_id: approval.id })
  assert.equal(calls[3].body.risk_tier, "high_risk")
  assert.equal(calls[4].url.host, "api.github.com")
  assert.equal(calls[4].method, "PUT")
})

test("Core jobs wait for explicit approval, retry once and redact results before storage", async t => {
  let status = "pending"
  const { api, tick, data, calls } = setup(t, { approvals: true, secret_redaction: true, scoped_leases: true }, ({ path, body }) => {
    if (path === "/api/trust/leases") return ok({ lease: { id: "l" }, lease_token: "temporary-token" })
    if (path === "/api/trust/leases/verify") return ok({ valid: true, lease: { id: "l" } })
    if (path === "/api/trust/leases/l/revoke") return ok({})
    if (path === "/api/tasks/submit") return body.approval_id ? Response.json({ task_ids: ["id/1"] })
      : error(409, "approval_required", { approval: { id: "grant", status } })
    if (path === "/api/trust/approvals") return ok({ approvals: [{ id: "grant", status }] })
    if (path === "/api/jobs/id%2F1") return Response.json({ status: "completed", report: "private report" })
    if (path === "/api/trust/redact") return ok({ value: { status: "completed", report: "masked" } })
    return error(400, "invalid_request")
  })
  await api(thread, { text: "Start" })
  await tick()
  assert.deepEqual(calls[0].body.scopes, ["jobs:submit"])
  assert.doesNotMatch(JSON.stringify([...data]), /temporary-token/)
  await tick()
  assert.equal(calls.filter(c => c.path === "/api/tasks/submit").length, 1)
  status = "approved"
  await tick()
  const jobs = calls.filter(c => c.path === "/api/tasks/submit")
  assert.equal(jobs[0].body.id, jobs[0].body.task_id)
  assert.equal(jobs[0].body.lease_token, "temporary-token")
  assert.deepEqual(jobs[1].body, { ...jobs[0].body, approval_id: "grant" })
  await tick()
  assert.equal((await api(thread)).messages.at(-1).text, "masked")
  assert.doesNotMatch(JSON.stringify([...data]), /temporary-token|private report/)
  assert.ok(!calls.some(c => /commit|usage\/record/.test(c.path)))
})

test("connector invocation uses a verified single-scope bearer and always revokes", async t => {
  let valid = false
  const { calls, api } = setup(t, { scoped_leases: true, secret_redaction: true }, ({ path, body }) => {
    if (path.endsWith("/leases")) return ok({ lease: { id: "lease/1" }, lease_token: "short-lived" })
    if (path.endsWith("/verify")) return ok({ valid, lease: { id: "lease/1" } })
    if (path.endsWith("/invoke")) return Response.json({ result: "short-lived" })
    if (path.endsWith("/redact")) return ok({ value: body.value })
    return ok({})
  })
  const path = "connectors/custom/c%2F1/invoke", body = { bot_id: "chief", task_id: "t", action: "list" }
  await api(path, body, 403)
  assert.deepEqual(calls[0].body.scopes, ["connector:invoke"])
  assert.equal(calls[2].path, "/api/trust/leases/lease%2F1/revoke")
  valid = true
  const result = await api(path, body)
  assert.equal(calls[5].headers.Authorization, "Bearer short-lived")
  assert.equal(calls[5].path, "/api/connectors/custom/c%2F1/invoke")
  assert.doesNotMatch(JSON.stringify(result), /short-lived|workspace-token/)
  assert.ok(calls.every(c => !c.url.href.includes("short-lived")))
})

test("caps, scoped stops, decisions, undo, resets and exports keep v1 shapes", async t => {
  const { api, request, calls } = setup(t, { hard_caps: true, approvals: true, audit: true, undo: true,
    kill_switch: true, circuit_breakers: true }, ({ url, body }) => url.searchParams.get("format") === "csv"
    ? new Response("id,action", { headers: { "Content-Type": "text/csv" } }) : ok({ policy: body, entries: [] }))
  const cap = { scope: "bot", bot_id: "chief", daily: { spend_usd: 1.000001, tokens: 0 },
    monthly: { tool_calls: 15, outbound_actions: 8 } }
  assert.deepEqual((await api("trust/caps", cap, 200, {}, "PUT")).policy, cap)
  await api("trust/caps", { ...cap, daily: { tokens: 0.5 } }, 400, {}, "PUT")
  await api("trust/kill-switch/pause", { scope: "store" }, 400)
  await api("trust/kill-switch/pause", { scope: "org", scope_id: "team" })
  await api("trust/kill-switch/resume", { scope: "user", reason: " " }, 400)
  await api("trust/breakers/r%2F1/reset", { reason: "Resolved" })
  await api("trust/approvals/a%2Fb/deny", {})
  await api("trust/audit/x%2Fy/undo", {})
  assert.equal(calls.at(-1).path, "/api/trust/audit/x%2Fy/undo")
  const query = "q=run+job&from=2026-12-22T00%3A00%3A00Z&bot=chief&limit=9"
  for (const format of ["json", "csv"]) {
    const response = await request("trust/audit/export?" + query + "&format=" + format)
    assert.equal(calls.at(-1).url.searchParams.get("q"), "run job")
    assert.equal(calls.at(-1).url.searchParams.get("format"), format)
    assert.equal(response.headers.get("Cache-Control"), "no-store")
    if (format === "csv") assert.equal(await response.text(), "id,action")
    else assert.deepEqual((await response.json()).entries, [])
  }
})

test("a paused bot cannot save or forward shared posts", async t => {
  const { api, calls } = setup(t, { kill_switch: true }, () => error(409, "paused"))
  const { space } = await api("spaces", { name: "Team" })
  const path = "spaces/" + space.id
  await api(path + "/participants", { kind: "bot", bot_id: "chief" })
  await api(path + "/messages?bot_id=chief", { content: "Hold", store_id: "shop" }, 409)
  assert.equal(calls[0].body.action, "message.send")
  assert.equal(calls[0].body.bot_id, "chief")
  assert.equal(calls[0].body.store_id, "shop")
  assert.deepEqual((await api(path + "/messages")).messages, [])
  await api("vibe/projects/demo/activity", { bot_id: "chief", message: "Hold", vibe_url: "https://vibe.test" }, 409)
  assert.deepEqual((await api("vibe/activity")).entries, [])
  assert.ok(calls.every(c => c.path === "/api/trust/actions/commit"))
})

test("an uncertain alarm delivery is not submitted again", async t => {
  const { api, db, tick, calls } = setup(t, { approvals: true }, () => ok({}))
  await api(thread, { text: "Start" })
  const work = db.get("work/chief")
  work.turns[0].dispatching = true
  db.put("work/chief", work)
  await tick()
  assert.equal(calls.length, 0)
  assert.equal((await api(thread)).messages.at(-1).text, catalogs.en.trust_uncertain)
})
