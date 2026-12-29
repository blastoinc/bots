import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { en, es, catalogs } = await import("../src/i18n/messages.ts").then(m => ({ ...m, es: m.catalogs.es }))

const env = { CORE_URL: "https://control.test", CORE_API_TOKEN: "test-core-token-7f42" }
const chief = "threads/chief/messages", group = "threads/general/messages"
const notes = ["replyRunning", "replyModelOffline", "replyNoWorker", "replyQueued", "replySlow", "replyExpired", "jobGone"]
const timeout = () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError") }
const aborted = () => { throw new DOMException("This operation was aborted", "AbortError") }
const offline = () => { throw new TypeError("fetch failed") }
const http = (status, body = null) => () => Response.json(body, { status })
const job = (status, more) => () => Response.json({ status, ...more })

/** A workspace with a fake Core. core.job answers every status check until a test replaces it. */
function setup(t, { bindings = env, redact, models } = {}) {
  let now = Date.UTC(2026, 11, 25), alarm
  t.mock.method(Date, "now", () => now)
  const map = new Map(), core = { job: job("running") }, checks = [], stops = [], prompts = []
  const db = {
    get: key => structuredClone(map.get(key)),
    put(key, value) { map.set(key, structuredClone(value)) },
    delete: key => map.delete(key),
    list({ prefix, reverse, limit }) {
      const entries = [...map].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => a < b ? -1 : 1)
      return structuredClone((reverse ? entries.reverse() : entries).slice(0, limit))
    },
  }
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const { pathname } = new URL(input)
    if (pathname === "/api/capabilities") return Response.json(redact ? { api_version: "2026-12-22", capabilities: {
      trust_guardrails: { api_version: "v1", base: "/api/trust", secret_redaction: true } } } : { capabilities: {} })
    if (pathname === "/api/trust/redact") return redact(JSON.parse(init.body).value)
    if (models && pathname === "/api/ai/models") return Response.json(models())
    if (pathname === "/api/tasks/submit") {
      prompts.push(JSON.parse(init.body).prompt)
      return Response.json({ task_ids: ["job" + prompts.length] })
    }
    const [, id, stop] = pathname.match(/^\/api\/jobs\/([\w-]+)(\/stop)?$/) ?? []
    if (stop) {
      stops.push(id)
      return Response.json({ ok: true })
    }
    if (!id) return new Response(null, { status: 404 })
    checks.push({ id, at: now })
    return core.job(id)
  })
  const app = new App(db, bindings, async at => { alarm = at })
  const api = async (path, method = "GET", data, status = 200, lang = "en") => {
    const res = await app.fetch(new Request("https://local/api/" + path, {
      method, headers: { "Accept-Language": lang }, body: data === undefined ? undefined : JSON.stringify(data),
    }))
    const body = await res.json()
    assert.equal(res.status, status, path + " " + JSON.stringify(body))
    return body
  }
  // Runs alarms when they are due, until the given time has passed.
  const pass = async ms => {
    const end = now + ms
    while (alarm !== undefined && alarm <= end) {
      now = Math.max(now, alarm)
      alarm = undefined
      await app.alarm()
    }
    now = end
  }
  const texts = async (path = chief, lang) => (await api(path, "GET", undefined, 200, lang)).messages.map(m => m.text)
  const start = async (text = "Hi", path = chief) => {
    await api(path, "POST", { text })
    await pass(0)
  }
  return { api, core, checks, stops, prompts, map, pass, texts, start }
}

for (const [name, fail] of Object.entries({
  "a 15 second timeout": timeout, "an aborted request": aborted, "a network error": offline,
  "HTTP 500": http(500), "HTTP 502": http(502), "HTTP 503": http(503), "HTTP 429": http(429),
})) test(name + " during a status check is retried until the reply arrives", async t => {
  const { api, core, checks, prompts, pass, texts, start } = setup(t)
  await start()
  core.job = fail
  await pass(60_000)
  assert.deepEqual(await texts(), ["Hi"], "A failed check says nothing")
  assert.equal((await api(chief)).thinking, true)
  const times = checks.map(c => c.at), gaps = times.slice(1).map((at, i) => at - times[i])
  assert.deepEqual(gaps, [2000, 4000, 8000, 16000], "Checks back off")
  core.job = job("completed", { report: "Done" })
  await pass(30_000)
  assert.deepEqual(await texts(), ["Hi", "Done"])
  assert.equal((await api(chief)).thinking, false)
  assert.equal(prompts.length, 1, "The job is never sent again")
})

test("saved Core job dumps are rewritten when the thread is read", async t => {
  const { api, map } = setup(t)
  const dump = "Blasto Core blocked exit code 1: {\"stderr\":\"Not logged in\"}"
  map.set("msg/chief/0000000000000001", { id: "legacy", thread: "chief", sender: "System", sender_type: "system", text: dump, created_at: new Date().toISOString() })
  assert.equal((await api(chief)).messages.at(-1).text, en.noteAuth)
  assert.equal((await api(chief, "GET", undefined, 200, "es")).messages.at(-1).text, es.noteAuth)
  map.set("msg/chief/0000000000000001", { id: "legacy", thread: "chief", sender: "System", sender_type: "system",
    text: "Blasto Core blocked exit code 1: worker failed", created_at: new Date().toISOString() })
  assert.equal((await api(chief)).messages.at(-1).text, en.noteWorker)
})

test("a refusal and a failed job still end the turn at once", async t => {
  const { api, core, pass, texts, start } = setup(t)
  for (const [answer, text] of [[http(401), en.badToken], [http(403), en.badToken],
    [job("failed", { error: "crashed" }), en.noteWorker],
    [job("blocked", { error: "exit code 1: {\"stderr\":\"Not logged in\"}" }), en.noteAuth],
    [job("blocked", { error: "exit code 1: worker failed" }), en.noteWorker]]) {
    await start()
    core.job = answer
    await pass(2000)
    assert.equal((await texts()).at(-1), text)
    assert.equal((await api(chief)).thinking, false)
    core.job = job("running")
  }
})

test("steering stops the retries, and the stopped job never posts", async t => {
  const { api, core, checks, stops, pass, texts, start } = setup(t)
  await start("one")
  core.job = timeout
  await pass(10_000)
  // The user steers while a check is still waiting for its timeout.
  core.job = async () => {
    core.job = id => id === "job1" ? job("completed", { report: "Late" })() : job("completed", { report: "Second" })()
    await api(chief, "POST", { text: "two", send_mode: "steer" })
    timeout()
  }
  await pass(20_000)
  assert.deepEqual(await texts(), ["one", en.replyStopped, "two", "Second"])
  assert.deepEqual(stops, ["job1"])
  const last = checks.findLastIndex(c => c.id === "job1")
  assert.ok(checks.slice(last + 1).every(c => c.id === "job2"))
  assert.equal((await api(chief)).thinking, false)
})

for (const [status, note] of [["running", "replyRunning"], ["waiting", "replyQueued"], ["queued", "replyQueued"]])
  test("a job still " + status + " at the deadline keeps its ID, says so once and lands later", async t => {
    const { api, core, checks, prompts, map, pass, texts, start } = setup(t)
    core.job = job(status)
    await start()
    await pass(179_000)
    assert.deepEqual(await texts(), ["Hi"])
    await pass(3_600_000)
    assert.deepEqual(await texts(), ["Hi", en[note]], "One note, however long it takes")
    assert.deepEqual(await texts(chief, "es"), ["Hi", es[note]])
    assert.equal(map.get("work/chief").turns[0].job, "job1")
    assert.equal((await api(chief)).thinking, true, "Clients keep looking for the reply")
    const late = checks.map(c => c.at).filter(at => at > checks[0].at + 180_000), gaps = late.slice(1).map((at, i) => at - late[i])
    assert.ok(gaps[0] >= 5000 && gaps.at(-1) === 60_000 && gaps.every((gap, i) => !i || gap >= gaps[i - 1]), "Checks slow down")
    core.job = job("completed", { report: "Worth the wait" })
    await pass(60_000)
    assert.deepEqual(await texts(), ["Hi", en[note], "Worth the wait"])
    assert.equal((await api(chief)).thinking, false)
    assert.equal(prompts.length, 1)
  })

// Core's catalog with one model per provider. online names the providers a connected worker offers.
const fleet = (...online) => ({ auto_model_selection: true, providers: [["claude", "claude-opus-5-6"], ["codex", "gpt-6.3-astra"]].map(([provider, model]) => {
  const live = { connected: online.includes(provider), online: online.includes(provider), status: online.includes(provider) ? "online" : "offline" }
  return { provider, type: provider, default_model: model, ...live, models: [{ model, tiers: [], family: provider, allowed: true, ...live }] }
}) })

test("a chat says at once, and once, that no connected worker can use the chosen model", async t => {
  const { api, core, map, pass, texts } = setup(t, { models: () => fleet("claude") })
  core.job = job("waiting")
  await api(chief, "POST", { text: "Hi", model: "gpt-6.3-astra", provider: "codex" })
  await pass(5000)
  assert.deepEqual(await texts(), ["Hi", en.replyModelOffline])
  assert.deepEqual(await texts(chief, "es"), ["Hi", es.replyModelOffline])
  await pass(3_600_000)
  assert.deepEqual(await texts(), ["Hi", en.replyModelOffline], "The deadline does not repeat it")
  assert.equal(map.get("work/chief").turns[0].job, "job1", "The job keeps its place in line")
  core.job = job("completed", { report: "Worth the wait" })
  await pass(60_000)
  assert.deepEqual(await texts(), ["Hi", en.replyModelOffline, "Worth the wait"])
})

test("a chat says nothing about workers when Core only sends its settings", async t => {
  const providers = { claude: { type: "claude", model: "claude-opus-5-6" } }
  const { core, pass, texts, start } = setup(t, { models: () => ({ config: { providers } }) })
  core.job = job("waiting")
  await start()
  await pass(60_000)
  assert.deepEqual(await texts(), ["Hi"], "A worker may only be busy")
})

test("a chat says when no worker is ready at all, and nothing while a worker is only busy", async t => {
  let online = ["claude"]
  const { core, pass, texts, start } = setup(t, { models: () => fleet(...online) })
  core.job = job("waiting")
  await start()
  await pass(60_000)
  assert.deepEqual(await texts(), ["Hi"], "A busy worker gets to it")
  online = []
  await pass(60_000)
  assert.deepEqual(await texts(), ["Hi", en.replyNoWorker])
})

test("an outage across the deadline is not reported as a broken connection", async t => {
  const { core, pass, texts, start } = setup(t)
  core.job = timeout
  await start()
  await pass(600_000)
  assert.deepEqual(await texts(), ["Hi", en.replySlow])
  core.job = job("completed", { report: "Back" })
  await pass(60_000)
  assert.deepEqual(await texts(), ["Hi", en.replySlow, "Back"])
})

test("a job that finished while alarms were delayed is read, not dropped", async t => {
  const { core, pass, texts, start } = setup(t)
  await start()
  core.job = job("completed", { report: "Done" })
  t.mock.method(Date, "now", () => Date.UTC(2026, 11, 25) + 900_000)
  await pass(2000)
  assert.deepEqual(await texts(), ["Hi", "Done"])
})

test("the saved poll timeout decides when the note appears", async t => {
  const { api, pass, texts, start } = setup(t)
  await api("settings", "PUT", { poll_timeout_s: 600 })
  await start()
  await pass(599_000)
  assert.deepEqual(await texts(), ["Hi"])
  await pass(5_000)
  assert.deepEqual(await texts(), ["Hi", en.replyRunning])
  assert.equal((await api("state")).settings.poll_timeout_s, 600)
})

test("waiting ends after a day with a plain note, and the queue moves on", async t => {
  const { api, map, pass, texts, start } = setup(t)
  await start()
  await api(chief, "POST", { text: "Next", send_mode: "queue" })
  await pass(86_300_000)
  assert.deepEqual(await texts(), ["Hi", en.replyRunning])
  await pass(400_000)
  const seen = await texts()
  assert.deepEqual(seen.slice(0, 4), ["Hi", en.replyRunning, en.replyExpired, "Next"])
  assert.equal(map.get("work/chief").turns[0].job, "job2")
})

for (const [name, answer] of Object.entries({
  "HTTP 404": http(404), "HTTP 410": http(410), "a versioned 404": http(404, { api_version: "v1", code: "not_found" }),
  "a deleted job": job("deleted"), "a cancelled job": job("cancelled"), "a canceled job": job("canceled"),
  "a stopped job": job("stopped", { error: "Traceback" }),
})) test(name + " gives a short plain message in both languages", async t => {
  const { api, core, pass, texts, start } = setup(t)
  await start()
  core.job = answer
  await pass(2000)
  assert.deepEqual(await texts(), ["Hi", en.jobGone])
  assert.deepEqual(await texts(chief, "es"), ["Hi", es.jobGone])
  assert.equal((await api(chief)).thinking, false)
})

test("a late reply does not block settings, older clients or removing the conversation", async t => {
  const { api, core, map, stops, pass, texts, start } = setup(t)
  await start("one")
  assert.equal((await api("settings", "PUT", { max_hops: 3 }, 400)).error, en.waitSettings)
  assert.equal((await api(chief, "POST", { text: "two" }, 400)).error, en.threadBusy)
  await api("conversations/chief", "DELETE", undefined, 400)
  await pass(200_000)
  await api("settings", "PUT", { max_hops: 3 })
  assert.equal((await api(chief, "POST", { text: "two" })).steered, true)
  assert.deepEqual(await texts(), ["one", en.replyRunning, en.replyStopped, "two"])
  await pass(2000)
  assert.deepEqual(stops, ["job1"])
  await api("conversations/chief", "DELETE", undefined, 400)
  await pass(200_000)
  await api("conversations/chief", "DELETE")
  core.job = job("completed", { report: "Late" })
  await pass(120_000)
  assert.deepEqual(await texts(), [])
  assert.deepEqual([...map.keys()].filter(key => key.startsWith("work/")), [])
})

test("a late job is never looked up on another Core connection", async t => {
  const { api, checks, pass, texts, start } = setup(t, { bindings: {} })
  await api("settings", "PUT", { core_url: "https://one.test", core_token: "token-one-123" })
  await start()
  await pass(200_000)
  await api("settings", "PUT", { core_url: "https://two.test", core_token: "token-two-123" })
  const before = checks.length
  await pass(60_000)
  assert.equal(checks.length, before)
  assert.deepEqual(await texts(), ["Hi", en.replyRunning, en.replyExpired])
})

test("one late bot does not hold up the others in a group, and steering stops them all", async t => {
  const { api, core, stops, pass, texts, start } = setup(t)
  const events = [{ type: "message", timestamp: "2026-12-25T00:00:01Z", summary: "Partial" }]
  core.job = id => id === "job1" ? job("running", { events })() : job("completed", { report: "Second bot" })()
  await start("Everyone", group)
  await pass(200_000)
  assert.deepEqual(await texts(group), ["Everyone", en.replyRunning, "Second bot"])
  core.job = job("completed", { report: "First bot" })
  await pass(60_000)
  assert.deepEqual((await texts(group)).slice(2), ["Second bot", "First bot"])
  assert.equal((await api(group)).thinking, false)

  core.job = job("running", { events })
  await start("Again", group)
  await pass(400_000)
  await api(group, "POST", { text: "Stop", send_mode: "steer" })
  await pass(0)
  assert.deepEqual(stops.toSorted(), ["job3", "job4"])
  assert.deepEqual((await texts(group)).slice(-3), ["Partial", "Partial", "Stop"], "Text from both bots is kept")
})

test("a finished reply survives a failed redaction and is never shown unchecked", async t => {
  let ready = false
  const { map, core, pass, texts, start } = setup(t, { redact: value => ready
    ? Response.json({ ok: true, api_version: "v1", value: { ...value, report: "masked" } }) : new Response(null, { status: 503 }) })
  await start()
  core.job = job("completed", { report: "hunter2" })
  await pass(20_000)
  assert.deepEqual(await texts(), ["Hi"])
  assert.doesNotMatch(JSON.stringify([...map]), /hunter2/)
  ready = true
  await pass(30_000)
  assert.deepEqual(await texts(), ["Hi", "masked"])
})

test("status notes are short, plain, matched in both languages and free of em dashes", () => {
  assert.deepEqual(Object.keys(en).toSorted(), Object.keys(es).toSorted())
  for (const [lang, catalog] of Object.entries(catalogs)) for (const key of notes) {
    assert.ok(catalog[key].length <= 95, lang + " " + key + " " + catalog[key].length)
    assert.doesNotMatch(catalog[key], /\u2014|HTTP|token|JSON|poll|timed? ?out|error|\bjob\b|\bID\b/i, lang + " " + key)
    assert.doesNotMatch(catalog[key], /{{/, key)
  }
  for (const key of notes) assert.notEqual(en[key], es[key])
})

test("a legacy persisted job without turn.core backfills its connection before settings can change", async t => {
  const { api, core, map, pass, checks, texts, start } = setup(t, { bindings: {} })
  await api("settings", "PUT", { core_url: "https://one.test", core_token: "token-one-123" })
  await start("Legacy job")
  const work = map.get("work/chief")
  delete work.turns[0].core
  map.set("work/chief", work)
  await pass(2000)
  assert.equal(map.get("work/chief").turns[0].core, "https://one.test\n")
  await pass(200_000)
  await api("settings", "PUT", { core_url: "https://two.test", core_token: "token-two-123" })
  const before = checks.length
  core.job = job("completed", { report: "From wrong Core" })
  await pass(60_000)
  assert.equal(checks.length, before)
  assert.ok((await texts()).includes(en.replyExpired))
})

test("steering after changing Core connection never sends stop to the new Core", async t => {
  const { api, stops, pass, start } = setup(t, { bindings: {} })
  await api("settings", "PUT", { core_url: "https://one.test", core_token: "token-one-123" })
  await start("Old Core job")
  await pass(200_000)
  await api("settings", "PUT", { core_url: "https://two.test", core_token: "token-two-123" })
  await api(chief, "POST", { text: "New Core message", send_mode: "steer" })
  await pass(2000)
  assert.deepEqual(stops, [])
})
