import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

register("../scripts/loader.mjs", import.meta.url)
const { App, API_VERSION } = await import("../src/app.ts")
const { catalogs } = await import("../src/i18n/messages.ts")

const env = { CORE_URL: "https://core.test", CORE_API_TOKEN: "workspace-token" }
const chief = "threads/chief/messages"
const flags = { approvals: true, scoped_leases: true, secret_redaction: true, dry_run: true }
const refusal = (extra = {}) => Response.json({ code: "safety_blocked", category: "S7", ...extra }, { status: 403 })
const provider = (name, type = name, extra = {}) =>
  ({ provider: name, type, connected: true, default_model: null, models: [{ model: name + "-one", allowed: true }], ...extra })
const claude = provider("claude", "claude", { default_model: "claude-opus-5-6", models: [{ model: "claude-opus-5-6", tiers: ["high"] }] })

function setup(t, { providers = [], smart = true, trust, submit, job, redact } = {}) {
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
    const call = { path, method: init.method, body: init.body && JSON.parse(init.body),
      route: [init.headers["X-Blasto-Provider"], init.headers["X-Blasto-Model"]] }
    calls.push(call)
    if (path === "/api/trust/leases") return ok({ lease: { id: "l" }, lease_token: "temporary-token" })
    if (path === "/api/trust/leases/verify") return ok({ valid: true, lease: { id: "l" } })
    if (path === "/api/trust/redact") return redact?.(call.body.value) ?? ok({ value: call.body.value })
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
  return { api, calls, tasks, reads, tick, say, db, prompt: () => tasks().at(-1).body.prompt }
}
const agree = calls => {
  for (const { route, body } of calls) assert.deepEqual(route, [body.provider, body.model])
}

test("auto becomes connected Claude on every request of a turn, and reads add the model Core resolved", async t => {
  const { say, calls, tasks, reads } = setup(t, { providers: [provider("gemini"), claude], trust: flags, job: n => Response.json(n < 3
    ? { status: "running", resolved: { provider: "claude", model: "claude-opus-5-6" } }
    : { status: "completed", report: "Fine", resolved: { provider: "claude", model: "claude-opus-5-6" } }) })
  await say("Hello", chief, { model: "auto" })
  assert.equal(tasks()[0].body.provider, "claude")
  assert.equal("model" in tasks()[0].body, false)
  assert.equal(tasks()[0].body.auto_model_selection, true)
  agree(tasks())
  assert.deepEqual(reads().map(c => c.route), [["claude", undefined], ["claude", "claude-opus-5-6"], ["claude", "claude-opus-5-6"]])
  assert.deepEqual(calls.find(c => c.path === "/api/trust/redact").route, ["claude", "claude-opus-5-6"])
  assert.ok(calls.every(c => c.route[0] === "claude"), JSON.stringify(calls.map(c => [c.path, c.route])))
})

test("without smart routing auto also names the provider's configured model", async t => {
  const { say, tasks, reads } = setup(t, { providers: [claude], smart: false })
  await say("Hello", chief, { smart_routing: false })
  assert.deepEqual(tasks()[0].route, ["claude", "claude-opus-5-6"])
  agree(tasks())
  assert.deepEqual(reads()[0].route, ["claude", "claude-opus-5-6"])
})

test("follow-ups, handoffs, picked models, previews and approved retries keep header and body equal", async t => {
  const { api, say, tick, calls, tasks } = setup(t, {
    providers: [claude, provider("codex", "codex", { models: [{ model: "gpt-6-luna" }] })], trust: flags,
    submit: (_, n) => n === 4 ? Response.json({ ok: false, api_version: "v1", code: "approval_required",
      approval: { id: "grant", status: "pending" } }, { status: 409 }) : undefined,
    job: n => Response.json({ status: "completed", report: n === 1 ? "On it\n@Engineer: check this" : "Fine" }),
  })
  await say("First")
  await say("Follow up", chief, { model: "gpt-6-luna" })
  assert.deepEqual(tasks().map(c => c.route), [["claude", undefined], ["claude", undefined], ["codex", "gpt-6-luna"]])
  await api(chief, { text: "Needs approval" })
  await tick()
  await tick()
  const [asked, retried] = tasks().slice(3)
  assert.equal(retried.body.approval_id, "grant")
  assert.deepEqual(retried.route, asked.route)
  agree(tasks())
  while (tasks().length && calls.at(-1).path !== "/api/trust/redact") await tick()
  await api(chief, { text: "Preview", dry_run: true })
  const { route, body } = calls.at(-1)
  assert.deepEqual(route, ["claude", undefined])
  assert.equal(body.payload.body.provider, "claude")
})

test("an unknown choice names nothing, so Core Safety screens the job and its reads in full", async t => {
  const resolved = { provider: "claude", model: "claude-opus-5-6" }
  for (const providers of [undefined, [], [provider("gemini"), provider("ollama")]]) {
    const { say, calls, tasks } = setup(t, { providers: providers ?? null, trust: flags,
      job: n => Response.json({ status: n < 2 ? "running" : "completed", report: "Fine", resolved }) })
    await say("Hello")
    assert.equal("provider" in tasks()[0].body, false)
    assert.ok(calls.length && calls.every(c => !c.route[0] && !c.route[1]))
    t.mock.restoreAll()
  }
  const { say, tasks, reads } = setup(t, { providers: [provider("ollama")] })
  await say("Hello")
  assert.deepEqual([tasks()[0].route, reads()[0].route], [["ollama", undefined], ["ollama", undefined]])
  agree(tasks())
})

const secret = "REFUSED-TEXT"
const blockSecret = body => body.prompt.includes(secret) ? refusal() : undefined

test("a refused message stays in the chat but never reaches a later prompt", async t => {
  const { api, say, prompt, db } = setup(t, { providers: [provider("ollama")], submit: blockSecret })
  await say("Good morning")
  await say("I prefer " + secret + ". Always use tea.")
  let { messages } = await api(chief)
  assert.equal(messages.at(-1).text, catalogs.en.trust_safety_blocked)
  assert.equal(messages.at(-1).safety_blocked, true)
  // Notes learned from the message are forgotten with it.
  const notes = db.get("system_context").entries
  assert.equal(notes.length, 2)
  assert.ok(notes.every(e => !e.active))

  await say("What is the weather?")
  messages = (await api(chief)).messages
  assert.equal(messages.at(-1).text, "Fine")
  assert.equal(messages.filter(m => m.text.includes(secret)).length, 1)
  assert.doesNotMatch(prompt(), new RegExp(secret))
  assert.ok(!prompt().includes(catalogs.en.trust_safety_blocked))
  for (const kept of ["Good morning", "Fine", "What is the weather?"]) assert.ok(prompt().includes(kept), kept)
  await say("Thanks")
  assert.ok(prompt().includes("What is the weather?"))
})

test("a refused message that repeats itself leaves no note, and an earlier note survives a refused repeat", async t => {
  const { say, prompt, db } = setup(t, { providers: [provider("ollama")], submit: blockSecret })
  const notes = () => db.get("system_context").entries.map(e => [e.content, e.active])
  await say("I prefer tea. I prefer tea.\nRemember that i prefer  TEA. " + secret)
  assert.deepEqual(notes(), [["I prefer tea.", false]])
  await say("What is the weather?")
  assert.doesNotMatch(prompt(), /prefer tea/i)

  await say("I prefer coffee.")
  await say("I prefer coffee. I prefer coffee. " + secret)
  assert.deepEqual(notes(), [["I prefer tea.", false], ["I prefer coffee.", true]])
  await say("Anything else?")
  assert.ok(prompt().includes("I prefer coffee."))
})

test("a refused job read, a crisis reply and notices saved by older versions also leave history", async t => {
  let blocked = true
  const { api, say, prompt, db, tasks } = setup(t, { providers: [claude],
    job: () => blocked ? refusal({ category: "S4", safe_response: "Call the helpline" }) : undefined })
  await say(secret)
  const notice = (await api(chief)).messages.at(-1)
  assert.equal(notice.text, "Call the helpline")
  blocked = false
  await say("Next")
  assert.ok(!prompt().includes(secret) && !prompt().includes("helpline"))
  // Older versions saved only the text of the notice.
  for (const key of ["msg/chief/", "work/"]) for (const [k] of db.list({ prefix: key })) db.delete(k)
  const old = (seq, sender_type, text) => db.put("msg/chief/" + String(seq).padStart(16, "0"),
    { id: "old" + seq, thread: "chief", sender_type, sender: "x", hop: 0, text, created_at: "2026-12-01T00:00:00Z" })
  old(1, "user", "Kept question")
  old(2, "bot", "Kept answer")
  old(3, "user", secret)
  old(4, "system", catalogs.en.trust_safety_blocked)
  await say("Again")
  assert.ok(!prompt().includes(secret))
  assert.ok(prompt().includes("Kept question") && prompt().includes("Kept answer"))
})

test("other failures keep the message in history", async t => {
  const replies = [() => Response.json({ code: "safety_attestation_required" }, { status: 428 }),
    () => Response.json({ error: "no" }, { status: 403 }), () => new Response(null, { status: 503 })]
  const { api, say, prompt } = setup(t, { providers: [claude], submit: (_, n) => replies[n - 1]?.() })
  for (const text of ["One", "Two", "Three"]) await say(text)
  assert.ok((await api(chief)).messages.every(m => !m.safety_blocked))
  await say("Four")
  for (const text of ["One", "Two", "Three", "Four"]) assert.ok(prompt().includes('"text":"' + text + '"'), text)
})

test("the other bots in a group still answer the current message after one bot is refused", async t => {
  const { api, say, tasks, prompt } = setup(t, { providers: [claude], submit: (_, n) => n === 1 ? refusal() : undefined })
  const room = await api("rooms", { name: "Team", members: ["chief", "engineer"] })
  const path = "threads/" + room.id + "/messages"
  await say(secret, path)
  assert.equal(tasks().length, 2)
  assert.ok(prompt().includes(secret))
  assert.ok(!prompt().includes(catalogs.en.trust_safety_blocked))
  await say("Next", path)
  assert.ok(tasks().slice(2).every(c => !c.body.prompt.includes(secret) && c.body.prompt.includes("Next")))
})

test("a refused turn stays out of later prompts after its notice leaves the latest 200 messages", async t => {
  const answer = "OTHER-BOT-ANSWER"
  const { api, say, prompt, db, tasks } = setup(t, { providers: [claude],
    submit: (_, n) => n === 1 ? refusal() : undefined,
    job: n => Response.json({ status: "completed", report: n === 1 ? answer : "Fine" }) })
  const room = await api("rooms", { name: "Team", members: ["chief", "engineer"] })
  const path = "threads/" + room.id + "/messages"
  await say(secret, path)
  const before = (await api(path)).messages
  const notice = before.findIndex(m => m.safety_blocked)
  assert.ok(notice > 0 && before.slice(notice + 1).some(m => m.text === answer))
  // Fill the chat so the refusal notice falls outside the latest 200 messages while the other bot's answer stays inside.
  let seq = db.get("seq")
  for (let i = 0; i < 199; i++) {
    seq += 1
    db.put("msg/" + room.id + "/" + String(seq).padStart(16, "0"),
      { id: "filler" + i, thread: room.id, sender_type: "bot", sender: "Chief", hop: 0, text: "Filler " + i, created_at: "2026-12-01T00:00:00Z" })
  }
  db.put("seq", seq)
  const all = (await api(path)).messages
  assert.ok(!all.slice(-200).some(m => m.safety_blocked))
  assert.ok(all.slice(-200).some(m => m.text === answer))
  const start = tasks().length
  await say("Next", path)
  // The other bot's answer and the later messages of the same refused turn stay hidden.
  assert.equal(tasks().length > start, true)
  for (const c of tasks().slice(start)) assert.ok(!c.body.prompt.includes(answer) && !c.body.prompt.includes("Filler"))
})

test("a conversation with more than 1,024 messages still answers and keeps refused turns out", async t => {
  const { api, say, prompt, db } = setup(t, { providers: [claude], submit: blockSecret })
  await say(secret)
  let seq = db.get("seq")
  for (let i = 0; i < 1100; i++) {
    seq += 1
    db.put("msg/chief/" + String(seq).padStart(16, "0"),
      { id: "filler" + i, thread: "chief", sender_type: "bot", sender: "Chief", hop: 0, text: "Filler " + i, created_at: "2026-12-01T00:00:00Z" })
  }
  db.put("seq", seq)
  await say("Next")
  assert.equal((await api(chief)).messages.at(-1).text, "Fine")
  assert.ok(!prompt().includes(secret) && !prompt().includes("Filler"))
  assert.equal((await api("threads/chief/context")).context_usage.recent_messages > 0, true)
})

test("a streamed reply that redaction refuses marks the turn and keeps it out of later prompts", async t => {
  let refuse = true
  const resolved = { provider: "claude", model: "claude-opus-5-6" }
  const { api, tick, db, prompt, calls } = setup(t, { providers: [claude], trust: flags,
    job: n => n === 1 ? Response.json({ status: "running", resolved, events: [{ type: "message", timestamp: "2026-12-25T00:00:01Z", summary: "Partial " + secret }] })
      : Response.json({ status: "completed", report: "Fine", resolved }),
    redact: value => refuse && JSON.stringify(value).includes(secret) ? refusal() : Response.json({ ok: true, api_version: "v1", value }) })
  const busy = () => [...db.list({ prefix: "work/" })].length > 0
  await api(chief, { text: "Tell me " + secret })
  for (let i = 0; i < 4 && busy(); i++) await tick()
  refuse = false
  while (busy()) await tick()
  const { messages } = await api(chief)
  assert.equal(messages.some(m => m.sender_type === "system" && m.safety_blocked), true)
  // Streamed text is redacted with the provider and model Core resolved for the job.
  const streamed = calls.filter(c => c.path === "/api/trust/redact")
  assert.ok(streamed.length > 0)
  for (const c of streamed) assert.deepEqual(c.route, ["claude", "claude-opus-5-6"])
  await api(chief, { text: "Next" })
  while (busy()) await tick()
  assert.ok(!prompt().includes(secret))
})

test("reply threads and linked Vibe entries leave refused messages out", async t => {
  const { api, say, prompt } = setup(t, { providers: [provider("ollama")], submit: blockSecret })
  const { project } = await api("vibe/projects", { name: "Launch" })
  await api("threads/chief/link-vibe", { project_id: project.id })
  const parent = await say(secret)
  await say("Unrelated")
  assert.ok(prompt().includes("Launch"))
  assert.ok(!prompt().includes(secret))
  const reply = await say("Something harmless", chief, { parent_id: parent.id })
  assert.equal(reply.parent_id, parent.id)
  assert.ok(prompt().includes("Something harmless") && !prompt().includes(secret))
  const { messages } = await api(chief + "?parent_id=" + parent.id)
  assert.equal(messages.at(-1).text, "Fine")
  const { context_usage } = await api("threads/chief/context")
  assert.equal(context_usage.recent_messages, 2)
})
