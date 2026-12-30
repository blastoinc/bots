import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { gate } = await import("../src/auth.ts")
const { chatSchedule } = await import("../src/schedules.ts")
const { scheduleClient } = await import("../src/core-client.ts")
const { defaults } = await import("../src/core-connection.ts")
const { en, catalogs } = await import("../src/i18n/messages.ts")

const env = { CORE_URL: "https://core.test", CORE_API_TOKEN: "core-secret-token" }
const base = "/api/v1/schedules"
const route = "bots/chief/schedules"
const chat = "threads/chief/messages"
const trigger = { kind: "interval", every_minutes: 5 }
const input = { name: "Inbox", task: { prompt: "Check email", labels: ["mail"] }, trigger, conversation_id: "chief" }
const source = { kind: "bots", workspace_id: "default", bot_id: "chief", conversation_id: "chief" }

function setup(t) {
  let now = 1000
  t.mock.method(Date, "now", () => now)
  const store = new Map([["owner", { username: "alice" }]])
  const db = {
    get: key => structuredClone(store.get(key)),
    put: (key, value) => store.set(key, structuredClone(value)),
    delete: key => store.delete(key),
    list({ prefix, reverse, limit }) {
      const all = [...store].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? all.reverse() : all).slice(0, limit))
    },
  }
  const calls = [], runs = [], jobs = new Map(), hooks = {}
  const capabilities = { schedules: true, schedules_api_version: "v1", flexible_schedules: true }
  const schedule = { id: "s1", project: "default", owner_user_id: "alice", status: "active", last_run: null }
  function fire(fields = {}) {
    const run_id = "r" + runs.length, job_id = "j" + runs.length
    const run = { schedule_id: schedule.id, run_id, job_id, status: "submitted", triggered_by: "schedule" }
    runs.unshift(run)
    schedule.last_run = run
    const job = { schedule_id: schedule.id, schedule_run_id: run_id, source_context: structuredClone(schedule.source),
      status: "completed", report: "Done " + job_id, model: "gpt-5", ...fields }
    jobs.set(job_id, job)
    return job
  }
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = url.pathname, method = init.method
    const body = init.body && JSON.parse(init.body)
    calls.push({ path, method, body, query: Object.fromEntries(url.searchParams), headers: init.headers, redirect: init.redirect })
    const reply = (result, status = 200) => Response.json({ ok: true, api_version: "v1", ...result }, { status })
    if (path === "/api/capabilities") {
      await hooks.discovered?.()
      return reply({ api_version: "2026-12-22", capabilities })
    }
    if (path === "/api/tasks/submit") return reply({ task_ids: ["chat"] })
    if (path === "/api/jobs/chat/stop") return reply({})
    if (path === "/api/trust/redact") return reply({ value: { ...body.value, report: "[redacted]" } })
    if (path.startsWith("/api/jobs/")) return reply(jobs.get(path.split("/").at(-1)))
    if (path === base && method === "GET") return reply({ schedules: [schedule] })
    if (path === base && method === "POST") {
      Object.assign(schedule, body, { name: body.name || body.task.prompt })
      await hooks.created?.()
      return reply({ schedule }, 201)
    }
    if (path === base + "/s1/runs") return reply({ runs })
    if (path === base + "/s1/run") {
      fire()
      return reply({ schedule, run: schedule.last_run })
    }
    if (path === base + "/s1/pause") schedule.status = "paused"
    if (path === base + "/s1/resume") schedule.status = "active"
    if (method === "PATCH") Object.assign(schedule, body)
    if (method === "DELETE") return reply({ deleted: true, id: schedule.id })
    return reply({ schedule })
  })
  const start = () => new App(db, env, async () => {})
  const app = start()
  async function api(path, method = "GET", data, status = 200, headers) {
    const res = await app.fetch(new Request("https://bots.test/api/" + path, { method, body: JSON.stringify(data), headers }))
    const value = await res.json()
    assert.equal(res.status, status, path + " " + JSON.stringify(value))
    return value
  }
  async function poll() {
    now += 65000
    await start().alarm() // Force a cold start between polls.
  }
  return { api, app, calls, schedule, fire, poll, capabilities, db, jobs, hooks }
}

test("Core schedule calls use scoped delegation, project and query parameters with manual redirects", async t => {
  const { calls } = setup(t)
  const s = { ...defaults, core_url: env.CORE_URL, core_token: env.CORE_API_TOKEN, core_project: "work" }
  await assert.rejects(scheduleClient(s, "invalid/user"))
  assert.equal(calls.length, 0)
  const client = await scheduleClient(s, "alice")
  await client.list(new URLSearchParams({ source_kind: "bots", status: "active" }))
  assert.deepEqual(calls.at(-1).query, { project: "work", source_kind: "bots", status: "active" })
  for (const call of calls) {
    assert.equal(call.headers.Authorization, "Bearer " + env.CORE_API_TOKEN)
    assert.equal(call.headers["X-Blasto-User-Id"], "alice")
    assert.equal(call.redirect, "manual")
  }
})

test("schedule management uses Core for every mutation and preserves routing and ownership", async t => {
  const { api, calls } = setup(t)
  const data = { ...input, source: { bot_id: "engineer" }, owner_user_id: "bob", project: "other" }
  await api(route, "POST", data, 201)
  assert.deepEqual(calls.at(-1).body, { name: input.name, task: { ...input.task, kind: "research" }, trigger, source })
  assert.equal((await api("schedules?bot_id=chief&status=active&conversation_id=chief")).schedules.length, 1)
  assert.deepEqual(calls.at(-1).query, { bot_id: "chief", status: "active", conversation_id: "chief", source_kind: "bots" })
  assert.equal((await api(route)).schedules[0].trigger_label, "Every 5 minutes")
  assert.deepEqual((await api("schedules?status=paused")).schedules, [])
  const id = route + "/s1"
  const patch = { name: "News", prompt: "Summarize mail", trigger: { kind: "daily", time: "10:30" }, conversation_id: "general" }
  const { schedule } = await api(id, "PATCH", patch)
  assert.equal(schedule.source.conversation_id, "general")
  assert.deepEqual(schedule.task, { ...input.task, kind: "research", prompt: patch.prompt })
  assert.deepEqual(schedule.trigger, patch.trigger)
  assert.equal((await api(id + "/pause", "POST")).schedule.status, "paused")
  assert.equal((await api("schedules/s1/resume", "POST")).schedule.status, "active")
  const { run } = await api(id + "/run", "POST")
  assert.deepEqual((await api(id + "/runs")).runs, [run])
  assert.equal((await api(id, "DELETE")).deleted, true)
  assert.deepEqual(calls.filter(c => c.method !== "GET").map(c => c.method + " " + c.path.slice(base.length)),
    ["POST ", "PATCH /s1", "POST /s1/pause", "POST /s1/resume", "POST /s1/run", "DELETE /s1"])
})

test("no authentication, unsupported Core, wrong bot, foreign grants and other workspaces fail closed", async t => {
  const { api, calls, schedule, capabilities, db } = setup(t)
  assert.equal((await gate(new Request("https://bots.test/api/schedules"), db)).status, 401)
  await api(route, "POST", { ...input, conversation_id: "engineer" }, 400)
  await api("bots/unknown/schedules", "POST", input, 404)
  await api(route + "/s1/run", "POST", { dry_run: true }, 400)
  assert.equal(calls.length, 0)
  capabilities.schedules_api_version = "v2"
  assert.equal((await api(route, "POST", input, 503)).error, en.scheduleUnavailable)
  capabilities.schedules_api_version = "v1"
  await api(route, "POST", input, 201)
  await api("bots/engineer/schedules/s1/run", "POST", undefined, 404)
  for (const [owner, context] of [["alice", { kind: "vibe" }], ["alice", { workspace_id: "elsewhere" }], ["bob", {}]]) {
    schedule.source = { ...source, ...context }
    schedule.owner_user_id = owner
    assert.deepEqual((await api("schedules")).schedules, [])
    await api("schedules/s1/runs", "GET", undefined, 404)
    await api(route + "/s1", "DELETE", undefined, 404)
  }
  assert.equal(calls.filter(c => c.method !== "GET").length, 1)
})

test("chat creates a schedule and polls jobs without dispatching a second turn or duplicating delivery", async t => {
  const { api, calls, fire, poll } = setup(t)
  await api(chat, "POST", { text: "check email every 5 minutes" })
  assert.deepEqual(calls.at(-1).body, { task: { kind: "research", prompt: "check email" }, trigger, source })
  const { messages } = await api(chat)
  assert.equal(messages.length, 2)
  assert.match(messages[1].text, /Scheduled.*Every 5 minutes/)
  const first = fire({ status: "running" })
  await poll()
  assert.equal((await api(chat)).messages.length, 2)
  first.status = "completed"
  fire({ source_context: { ...source, bot_id: "engineer" } })
  fire({ source_context: { ...source, conversation_id: "general" } })
  fire({ owner_user_id: "bob" })
  fire({ source_context: { ...source, kind: "vibe" } })
  fire({ report: "Another " + env.CORE_API_TOKEN })
  await poll()
  await poll()
  await poll()
  const replies = (await api(chat)).messages.slice(2)
  assert.deepEqual(replies.map(m => [m.sender_type, m.bot_id, m.schedule_run_id, m.text]),
    [["bot", "chief", "r0", "Done j0"], ["bot", "chief", "r5", "Another [redacted]"]])
  assert.equal(replies[0].meta.model, "gpt-5")
  assert.equal((await api("state/unread")).threads.chief, 2)
  assert.deepEqual(calls.filter(c => c.method === "POST").map(c => c.path), [base])
})

test("schedule overrides respect model compatibility and inherit speed from the bot", async t => {
  const { api, calls } = setup(t)
  await api("settings", "PUT", { default_model: "claude-opus-4-6", default_provider: "claude", speed_mode: "fast" })
  await api(route, "POST", { trigger, task: { prompt: "Check mail", model: "gpt-5" } }, 201)
  assert.deepEqual(calls.at(-1).body.task, { prompt: "Check mail", kind: "research", model: "gpt-6.2-sol", speed_mode: "fast" })
  await api(route, "POST", { trigger, task: { prompt: "Check mail", provider: "codex", speed_mode: "speed" } }, 201)
  assert.deepEqual(calls.at(-1).body.task, { prompt: "Check mail", kind: "research", provider: "codex", speed_mode: "speed" })
  await api(route, "POST", { trigger, task: { prompt: "Check mail", speed_mode: "deep" } }, 400)
  await api(chat, "POST", { text: "check email every 5 minutes", model: "auto", provider: "gemini" })
  assert.deepEqual(calls.at(-1).body.task, { prompt: "check email", kind: "research", provider: "gemini", speed_mode: "fast" })
})

test("chat schedules keep the picked model's provider and leave messages with files as normal turns", async t => {
  const { api, app, calls, db } = setup(t)
  const text = "check email every 5 minutes"
  await api(chat, "POST", { text, model: "gpt-5", provider: "openai", smart_routing: false, speed_mode: "fast" })
  assert.deepEqual(calls.at(-1).body.task, { prompt: "check email", kind: "research", provider: "openai", model: "gpt-6.2-sol", speed_mode: "fast" })
  const body = new FormData()
  body.append("file", new File(["hello"], "notes.txt", { type: "text/plain" }))
  const res = await app.fetch(new Request("https://bots.test/api/attachments", { method: "POST", body }))
  const { attachment } = await res.json()
  assert.equal(res.status, 201)
  const message = await api(chat, "POST", { text, attachment_ids: [attachment.id] })
  assert.equal(message.attachments[0].id, attachment.id)
  assert.ok(db.get("work/chief"))
  assert.equal(calls.filter(c => c.path === base && c.method === "POST").length, 1)
})

test("daily and explicit commands use the local zone and preserve reply threads", async t => {
  const { api, calls, fire, poll } = setup(t)
  assert.deepEqual(chatSchedule("every day at 9:00 AM check mail").trigger, { kind: "daily", time: "09:00", timezone: "UTC" })
  assert.equal(chatSchedule("How do I check mail every 5 minutes?"), undefined)
  assert.equal(chatSchedule("do not check mail every 5 minutes"), undefined)
  const parent = await api(chat, "POST", { text: "check mail every 5 minutes" })
  await api(chat, "POST", { text: "/schedule cada día a las 13:30 revisar correo", timezone: "America/Bogota", parent_id: parent.id },
    200, { "Accept-Language": "es" })
  assert.deepEqual(calls.at(-1).body.trigger, { kind: "daily", time: "13:30", timezone: "America/Bogota" })
  fire()
  await poll()
  const { messages } = await api(chat + "?parent_id=" + parent.id)
  assert.match(messages[1].text, /Se programó/)
  assert.equal(messages[2].text, "Done j0")
  assert.equal(messages[2].parent_id, parent.id)
  const error = await api(chat, "POST", { text: "/schedule" }, 400, { "Accept-Language": "es" })
  assert.equal(error.error, catalogs.es.scheduleInvalid)
})

test("overlapping polls and detaching then restoring a chat do not replay jobs", async t => {
  const { api, fire, poll } = setup(t)
  await api(route, "POST", input, 201)
  fire()
  await Promise.all([poll(), poll()])
  await api(route + "/s1", "PATCH", { conversation_id: null })
  await api(route + "/s1", "PATCH", { conversation_id: "chief" })
  await poll()
  assert.equal((await api(chat)).messages.length, 1)
})

test("older running jobs do not block newer manual results", async t => {
  const { api, fire, poll } = setup(t)
  await api(route, "POST", input, 201)
  for (let i = 0; i < 5; i++) fire({ status: "running" })
  await api(route + "/s1/run", "POST")
  await poll()
  await poll()
  const { messages } = await api(chat)
  assert.deepEqual(messages.map(m => m.text), ["Done j5"])
  await api(route + "/s1", "DELETE")
  fire()
  await poll()
  assert.equal((await api(chat)).messages.length, 1)
})

test("a forged user header cannot select a different owner's Core connection", async t => {
  const { api, calls, db } = setup(t)
  db.put("tenant/bob/default/team", { bots: [], rooms: [], settings: { core_url: env.CORE_URL, core_token: "different" } })
  const headers = { "X-Blasto-User-Id": "bob" }
  await api("schedules", "GET", undefined, 403, headers)
  assert.equal(calls.length, 0)
})

test("scheduled replies honor discovered Core redaction and preserve questions", async t => {
  const { api, fire, poll, capabilities, calls } = setup(t)
  capabilities.trust_guardrails = { api_version: "v1", base: "/api/trust", secret_redaction: true }
  await api(route, "POST", input, 201)
  fire({ report: "confidential" })
  fire({ status: "needs_human", human_question: { input_type: "select", question: "Choose", options: [{ value: "a" }] } })
  await poll()
  const { messages } = await api(chat)
  assert.equal(messages[0].text, "[redacted]")
  assert.equal(messages[1].human_question.input_type, "select")
  assert.equal(messages[1].text, "Choose")
  const reads = calls.filter(c => c.path.startsWith("/api/jobs/"))
  assert.equal(reads.length, 2)
  assert.ok(reads.every(c => c.headers["X-Blasto-User-Id"] === "alice"))
  assert.ok(calls.filter(c => c.path === "/api/trust/redact").every(c => !c.headers["X-Blasto-User-Id"]))
})

/** A chat where the bot is replying to "Hi". */
async function replying(t) {
  const context = setup(t), { api, calls, jobs, poll } = context
  jobs.set("chat", { status: "running" })
  await api(chat, "POST", { text: "Hi" })
  await poll()
  return { ...context,
    writes: () => calls.filter(c => c.path.startsWith(base) && c.method !== "GET").map(c => c.method),
    prompts: () => calls.filter(c => c.path === "/api/tasks/submit").length,
    texts: async () => (await api(chat)).messages.map(m => m.text) }
}
const command = "/schedule every 5 minutes check email"
const confirmed = /^Scheduled “check email”\. Every 5 minutes\./

test("a queued schedule waits its turn, then creates the schedule instead of asking the bot", async t => {
  const { api, calls, jobs, poll, writes, prompts, texts, db } = await replying(t)
  const queued = await api(chat, "POST", { text: command, send_mode: "queue", model: "gpt-5", provider: "openai" })
  assert.deepEqual([queued.queued, queued.text], [true, command])
  assert.deepEqual(Object.keys((await api(chat)).queued[0]).sort(), ["created_at", "id", "text"])
  await api(chat, "POST", { text: "/schedule cada día a las 13:30 revisar correo", timezone: "America/Bogota", send_mode: "queue" },
    200, { "Accept-Language": "es" })
  await poll()
  assert.deepEqual(writes(), [], "Nothing is created while the bot replies")
  assert.deepEqual(await texts(), ["Hi"])

  jobs.set("chat", { status: "completed", report: "Hello" })
  for (let i = 0; i < 6; i++) await poll()
  assert.deepEqual(writes(), ["POST", "POST"])
  const [first, second] = calls.filter(c => c.path === base && c.method === "POST")
  assert.deepEqual(first.body, { task: { prompt: "check email", kind: "research", provider: "openai", model: "gpt-6.2-sol" }, trigger, source })
  assert.deepEqual(second.body.trigger, { kind: "daily", time: "13:30", timezone: "America/Bogota" })
  assert.equal(prompts(), 1, "The bot is never asked")
  const { messages, thinking, queued: left } = await api(chat)
  assert.deepEqual(messages.slice(0, 3).map(m => m.text), ["Hi", "Hello", command])
  assert.equal(messages[2].id, queued.id)
  assert.match(messages[3].text, confirmed)
  assert.equal(messages[3].schedule_id, "s1")
  assert.match(messages[5].text, /^Se programó/)
  assert.deepEqual([messages.length, thinking, left, db.get("work/chief")], [6, false, undefined, undefined])
})

test("a schedule sent with steer stops the reply first, also from the queue", async t => {
  for (const fromQueue of [false, true]) await t.test(fromQueue ? "queued" : "direct", async t => {
    const { api, calls, poll, writes, prompts, texts } = await replying(t)
    let sent
    if (fromQueue) {
      const { id } = await api(chat, "POST", { text: command, send_mode: "queue" })
      sent = await api("threads/chief/queue/" + id, "POST", { send_mode: "steer" })
    } else sent = await api(chat, "POST", { text: command, send_mode: "steer" })
    assert.deepEqual([sent.text, sent.steered], [command, true])
    assert.deepEqual(await texts(), ["Hi", en.replyStopped, command])
    await poll()
    const order = calls.map(c => c.method + " " + c.path)
    assert.ok(order.indexOf("POST /api/jobs/chat/stop") > 0)
    assert.ok(order.indexOf("POST /api/jobs/chat/stop") < order.indexOf("POST " + base), "Core stops the reply first")
    assert.deepEqual(writes(), ["POST"])
    assert.equal(prompts(), 1)
    const { messages, thinking } = await api(chat)
    assert.match(messages[3].text, confirmed)
    assert.equal(thinking, false)
  })
})

test("a queued schedule that cannot be created says why and lets the queue go on", async t => {
  const { api, jobs, poll, capabilities, writes, prompts, texts } = await replying(t)
  capabilities.schedules = false
  await api(chat, "POST", { text: command, send_mode: "queue" })
  await api(chat, "POST", { text: "next", send_mode: "queue" })
  assert.equal((await api(chat, "POST", { text: "/schedule", send_mode: "queue" }, 400)).error, en.scheduleInvalid)
  assert.equal((await api(chat, "POST", { text: command }, 400)).error, en.threadBusy)
  jobs.set("chat", { status: "completed", report: "Hello" })
  for (let i = 0; i < 4; i++) await poll()
  assert.deepEqual(writes(), [])
  assert.deepEqual(await texts(), ["Hi", "Hello", command, en.scheduleUnavailable, "next", "Hello"])
  assert.equal(prompts(), 2)
})

test("a schedule stopped before or while Core creates it leaves nothing behind", async t => {
  for (const [hook, expected] of [["discovered", []], ["created", ["POST", "DELETE"]]]) await t.test(hook, async t => {
    const { api, hooks, poll, writes, texts, db } = await replying(t)
    await api(chat, "POST", { text: command, send_mode: "steer" })
    hooks[hook] = async () => {
      hooks[hook] = undefined
      await api(chat, "POST", { text: "Never mind", send_mode: "steer" })
    }
    await poll()
    assert.deepEqual(writes(), expected)
    assert.deepEqual(await texts(), ["Hi", en.replyStopped, command, en.replyStopped, "Never mind"])
    assert.equal(db.get("work/schedules/s1"), undefined)
    assert.equal(db.get("work/chief").schedule, undefined)
  })
})

test("a schedule with an unclear answer is not created again", async t => {
  const { api, poll, writes, texts, db } = await replying(t)
  await api(chat, "POST", { text: command, send_mode: "steer" })
  const work = db.get("work/chief")
  work.turns[0].dispatching = true
  db.put("work/chief", work)
  await poll()
  assert.deepEqual(writes(), [])
  assert.equal((await texts()).at(-1), en.scheduleFailed)
})

test("a dry run never creates or queues a schedule, busy or not", async t => {
  const { api, writes, db, jobs, poll } = await replying(t)
  for (const send_mode of ["queue", "steer"]) {
    const before = db.get("work/chief")
    await api(chat, "POST", { text: command, send_mode, dry_run: true }, 404)
    assert.deepEqual(db.get("work/chief"), before)
    assert.equal((await api(chat)).queued, undefined)
  }
  jobs.set("chat", { status: "completed", report: "Hello" })
  await poll()
  await api(chat, "POST", { text: command, dry_run: true }, 404)
  assert.deepEqual(writes(), [])
})

test("chat understands how often a task runs and when it ends, in English and Spanish", t => {
  t.mock.method(Date, "now", () => Date.parse("2027-01-15T15:00:30Z")) // Friday, 10:00 in New York
  const read = text => {
    const request = chatSchedule(text, "America/New_York")
    if (!request) return
    const { trigger: { timezone, ...rest }, ...others } = request
    assert.equal(timezone, rest.kind === "interval" ? undefined : "America/New_York", text)
    return { ...others, trigger: rest }
  }
  const mail = { prompt: "check my email", trigger: { kind: "interval", every_minutes: 5 } }
  const days = (weekdays, time = "09:00") => ({ kind: "weekly", time, weekdays })
  for (const [text, expected] of [
    ["check my email every 5 minutes", mail],
    ["Can you check my email every five minutes?", mail],
    ["I want you to check my email every 5 min", mail],
    ["create a schedule to check my email every 5 minutes", mail],
    ["every 5 minutes check my email for a month", { ...mail, ends_at: "2027-02-15T15:00:30.000Z" }],
    ["check my email every 5 minutes and end after 2 weeks", { ...mail, ends_at: "2027-01-29T15:00:30.000Z" }],
    ["for the next 3 hours, check my email every 5 minutes", { ...mail, ends_at: "2027-01-15T18:00:30.000Z" }],
    // The whole last day counts, also across the change to summer time.
    ["check my email every 5 minutes until March 31", { ...mail, ends_at: "2027-04-01T03:59:59.000Z" }],
    ["check my email every 5 minutes until 2027-01-31", { ...mail, ends_at: "2027-02-01T04:59:59.000Z" }],
    ["check my email every 5 minutes until Monday", { ...mail, ends_at: "2027-01-19T04:59:59.000Z" }],
    ["check my email every 5 minutes until Friday", { ...mail, ends_at: "2027-01-16T04:59:59.000Z" }],
    ["check my email every 5 minutes until next Friday", { ...mail, ends_at: "2027-01-23T04:59:59.000Z" }],
    ["check my email every 5 minutes hasta el próximo viernes", { ...mail, ends_at: "2027-01-23T04:59:59.000Z" }],
    ["check my email every 5 minutes for 10 times", { ...mail, max_runs: 10 }],
    ["every weekday at 9am send the report", { prompt: "send the report", trigger: days([1, 2, 3, 4, 5]) }],
    ["send the report at 5:30 pm every Monday, Wednesday and Friday", { prompt: "send the report", trigger: days([1, 3, 5], "17:30") }],
    ["every month on the 1st at noon send the report", { prompt: "send the report", trigger: { kind: "monthly", time: "12:00", day: 1 } }],
    ["every evening at 8 send the report", { prompt: "send the report", trigger: { kind: "daily", time: "20:00" } }],
    ["every day at 9 send the forecast for the next 3 days", { prompt: "send the forecast for the next 3 days", trigger: { kind: "daily", time: "09:00" } }],
    ["every weekday at 9 check my email until Friday", { prompt: "check my email", trigger: days([1, 2, 3, 4, 5]), ends_at: "2027-01-16T04:59:59.000Z" }],
    // Here "until" belongs to the task.
    ...["tell me how many days until Christmas", "tell me how many days until December 25", "summarize everything until now", "dígame cuántos días faltan hasta Navidad"]
      .flatMap(prompt => ["every day at 9 " + prompt, prompt + " every day at 9"].map(text => [text, { prompt, trigger: { kind: "daily", time: "09:00" } }])),
    ["cada 5 minutos revise mi correo durante un mes", { ...mail, prompt: "revise mi correo", ends_at: "2027-02-15T15:00:30.000Z" }],
    ["quiero que revise mi correo cada media hora hasta el 31 de marzo",
      { prompt: "revise mi correo", trigger: { kind: "interval", every_minutes: 30 }, ends_at: "2027-04-01T03:59:59.000Z" }],
    ["todos los lunes y jueves a las 9 envíe el informe", { prompt: "envíe el informe", trigger: days([1, 4]) }],
    ["el último día de cada mes a las 18:00 envíe el informe", { prompt: "envíe el informe", trigger: { kind: "monthly", time: "18:00", day: 31 } }],
    ["todos los días a las 9 de la noche envíe el informe", { prompt: "envíe el informe", trigger: { kind: "daily", time: "21:00" } }],
    // These are not schedule requests.
    ...["How do I check mail every 5 minutes?", "Can you tell me how to check mail every 5 minutes?", "¿Cómo reviso el correo cada 5 minutos?",
      "on Monday at 9 send the report", "Every Monday we have a standup, draft an agenda", "write down every minute detail",
      "every 2 days at 9 send the report", "we meet every day at 9"].map(text => [text, undefined]),
  ]) assert.deepEqual(read(text), expected, text)
  for (const [text, code] of [["check CI every 5 minutes until the build passes", "scheduleEndUnclear"], ["/schedule check mail", "scheduleInvalid"],
    // An end that cannot be read never makes an endless schedule, wherever it stands.
    ["every weekday at 9 check mail until tomorrow", "scheduleEndUnclear"], ["check mail until tomorrow every weekday at 9", "scheduleEndUnclear"],
    ["todos los días a las 9 revise mi correo hasta mañana", "scheduleEndUnclear"], ["every 5 minutes check mail until tomorrow please", "scheduleEndUnclear"],
    ["check mail every day at 9 until 2020-01-01", "scheduleEndPast"], ["check mail every day at 9 until February 30", "scheduleEndUnclear"]])
    assert.throws(() => read(text), { code }, text)
  // Long or absurd messages are answered, never crash the rules.
  const long = " ".repeat(20000)
  for (const text of ["can you " + long + "x", "check" + long + "every 5 minutes" + long + "x", "every monday" + " and monday".repeat(2000) + " at 9 check mail",
    "check mail every " + "9".repeat(30) + " hours", "check mail every 5 minutes for " + "9".repeat(18) + " years", "check mail every day at 9 for " + "9".repeat(20) + " times"])
    try { read(text) } catch (error) { assert.match(error.code, /^schedule/, text.trim().slice(0, 60)) }
})

test("a chat schedule carries its end to Core and says when it stops", async t => {
  const { api, calls } = setup(t)
  await api(chat, "POST", { text: "check mail every 5 minutes for a month", timezone: "America/New_York" })
  assert.deepEqual(calls.at(-1).body.trigger, trigger)
  assert.equal(calls.at(-1).body.ends_at, "1970-02-01T00:00:01.000Z")
  const said = (await api(chat)).messages.at(-1).text.replace(/\s/g, " ")
  assert.match(said, /Every 5 minutes · Ends Jan 31, 1970, 7:00 PM\. Results/)
  await api(chat, "POST", { text: "revise el correo cada lunes y jueves a las 9 por 3 veces" }, 200, { "Accept-Language": "es" })
  assert.equal(calls.at(-1).body.max_runs, 3)
  assert.match((await api(chat)).messages.at(-1).text, /Cada lunes y jueves a las .* · Se detiene tras 3 ejecuciones/)
  const often = await api(chat, "POST", { text: "check mail every 2 minutes" }, 400)
  assert.equal(often.error, en.scheduleTooOften)
})

test("bot schedules take several days, months and an end, and older apps still work", async t => {
  const { api, calls, schedule, capabilities } = setup(t)
  const create = (fields, status = 201) => api(route, "POST", { ...input, ...fields }, status)
  const at = { time: "09:00", timezone: "UTC" }, label = async () => (await api(route)).schedules[0].trigger_label.replace(/\s/g, " ")
  await create({ trigger: { kind: "weekly", ...at, weekdays: [4, 1] }, ends_at: "2030-01-01T00:00:00Z", max_runs: 8 })
  assert.deepEqual([schedule.trigger.weekdays, schedule.ends_at, schedule.max_runs], [[1, 4], "2030-01-01T00:00:00Z", 8])
  assert.equal(await label(), "Every Monday and Thursday at 9:00 AM (UTC)")
  await create({ trigger: { kind: "monthly", ...at, day: 15 } })
  assert.equal(await label(), "Monthly on day 15 at 9:00 AM (UTC)")
  await create({ trigger: { kind: "interval", every_minutes: 120 } })
  assert.equal(await label(), "Every 2 hours")
  for (const [fields, key] of [[{ trigger: { kind: "interval", every_minutes: 1 } }, "scheduleTooOften"], [{ ends_at: "1969-01-01T00:00:00Z" }, "scheduleEndPast"],
    [{ ends_at: 5 }, "scheduleEndUnclear"], [{ max_runs: 0 }, "scheduleInvalid"], [{ trigger: { kind: "event", event_type: "x" } }, "scheduleInvalid"]])
    assert.equal((await create(fields, 400)).code, key)

  const id = route + "/s1"
  schedule.ended_at = "1970-01-01T00:00:00Z"
  schedule.status = "paused"
  assert.equal((await api(id + "/resume", "POST", undefined, 409)).error, en.scheduleEnded)
  await api(id, "PATCH", { ends_at: null, max_runs: 20 })
  assert.deepEqual(calls.at(-1).body, { ends_at: null, max_runs: 20, source })

  // An older Core would drop the end and never stop.
  delete capabilities.flexible_schedules
  const sent = calls.filter(c => c.method !== "GET").length
  for (const fields of [{}, { trigger: { kind: "daily", ...at }, max_runs: 2 }, { trigger: { kind: "weekly", ...at, weekdays: [1, 2] } }])
    assert.equal((await create(fields, 409)).error, en.scheduleUpdateCore)
  await api(id, "PATCH", { max_runs: 2 }, 409)
  assert.equal(calls.filter(c => c.method !== "GET").length, sent)
  // Older apps send one weekday, with Sunday as 7.
  await create({ trigger: { kind: "weekly", ...at, weekday: 7 } })
  assert.deepEqual(schedule.trigger, { kind: "weekly", ...at, weekday: 0 })
})
