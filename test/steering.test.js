import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { en, catalogs } = await import("../src/i18n/messages.ts")

const env = { CORE_URL: "https://control.test", CORE_API_TOKEN: "test-core-token-7f42" }
const chief = "threads/chief/messages"
const at = n => new Date(Date.UTC(2026, 11, 25, 12, 0, n)).toISOString()
const say = (n, summary, type = "message") => ({ type, timestamp: at(n), summary })

/** A workspace with a fake Core. jobs holds what Core reports for each submitted job. */
function setup(t, { trust = false, bindings = {} } = {}) {
  let now = Date.UTC(2026, 11, 25)
  t.mock.method(Date, "now", () => now)
  const map = new Map(), jobs = new Map(), prompts = [], stops = [], hooks = {}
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
    const body = init.body && JSON.parse(init.body)
    if (pathname === "/api/capabilities") {
      await hooks.discovered?.()
      return Response.json(trust ? { api_version: "2026-12-22", capabilities: {
      trust_guardrails: { api_version: "v1", base: "/api/trust", secret_redaction: true },
    } } : { capabilities: {} })
    }
    if (pathname === "/api/trust/redact") {
      if (hooks.redactFails) return new Response(null, { status: 503 })
      return Response.json({ ok: true, api_version: "v1", value: JSON.parse(JSON.stringify(body.value).replaceAll("hunter2", "[redacted]")) })
    }
    if (pathname === "/api/tasks/submit") {
      const id = "job" + (prompts.length + 1)
      prompts.push(body.prompt)
      if (!jobs.has(id)) jobs.set(id, { status: "running" })
      await hooks.submitted?.()
      return Response.json({ task_ids: [id] })
    }
    const [, id, stop] = pathname.match(/^\/api\/jobs\/([\w-]+)(\/stop)?$/) ?? []
    if (stop) {
      stops.push(id)
      return hooks.stopFails ? new Response(null, { status: 404 }) : Response.json({ ok: true })
    }
    if (id) {
      const job = structuredClone(jobs.get(id))
      await hooks.polled?.()
      return Response.json(job)
    }
    return new Response(null, { status: 404 })
  })
  const app = new App(db, { ...env, ...bindings }, async () => {})
  const client = user => async (path, method = "GET", data, status = 200) => {
    const res = await app.fetch(new Request("https://local/api/" + path, {
      method, headers: { "Accept-Language": "en", ...(user && { "X-Blasto-User-Id": user, "X-Blasto-Workspace-Id": "team" }) },
      body: data === undefined ? undefined : JSON.stringify(data),
    }))
    const body = await res.json()
    assert.equal(res.status, status, path + " " + JSON.stringify(body))
    return body
  }
  const step = async (n = 1) => { for (let i = 0; i < n; i++) { now += 2500; await app.alarm() } }
  const api = client()
  const texts = async (path = chief) => (await api(path)).messages.map(m => m.text)
  return { api, client, db, map, jobs, prompts, stops, hooks, step, texts,
    finish: async (id, report) => { jobs.set(id, { status: "completed", report }); await step() } }
}

test("the send preference defaults to queue, persists per user and rejects unknown values", async t => {
  const { api, client, db, step } = setup(t)
  assert.equal((await api("state")).settings.chat_send_mode, "queue")
  assert.equal(db.get("chat_send_mode"), undefined, "Reading never writes")
  assert.deepEqual(await api("settings", "PUT", { chat_send_mode: "steer" }), { ok: true, chat_send_mode: "steer" })
  assert.equal((await api("state")).settings.chat_send_mode, "steer")
  for (const value of ["later", "STEER", 1, true, ["steer"]])
    assert.equal((await api("settings", "PUT", { chat_send_mode: value }, 400)).error, en.sendModeInvalid)
  assert.equal((await api("state")).settings.chat_send_mode, "steer")

  const ada = client("ada"), grace = client("grace")
  await ada("settings", "PUT", { chat_send_mode: "steer" })
  assert.equal((await ada("state")).settings.chat_send_mode, "steer")
  assert.equal((await grace("state")).settings.chat_send_mode, "queue")

  // It can change while a bot is replying, and alongside other settings when none is.
  await api(chief, "POST", { text: "Hi" })
  await step()
  await api("settings", "PUT", { chat_send_mode: "" })
  assert.equal((await api("state")).settings.chat_send_mode, "queue")
  await grace("settings", "PUT", { chat_send_mode: "steer", max_hops: 3 })
  const { settings } = await grace("state")
  assert.deepEqual([settings.chat_send_mode, settings.max_hops], ["steer", 3])
  await grace("settings", "PUT", { max_hops: 4 })
  assert.equal((await grace("state")).settings.chat_send_mode, "steer")
})

test("clients that send no mode keep the refusal, and unknown modes are refused", async t => {
  const { api, texts } = setup(t)
  await api(chief, "POST", { text: "one", send_mode: "steer" })
  assert.equal((await api(chief, "POST", { text: "two" }, 400)).error, en.threadBusy)
  assert.equal((await api(chief, "POST", { text: "two", send_mode: "later" }, 400)).error, en.sendModeInvalid)
  assert.deepEqual(await texts(), ["one"])
  assert.equal("queued" in await api(chief), false)
})

test("steering keeps the partial reply and all earlier history, then answers the new message", async t => {
  const { api, step, jobs, prompts, stops, finish, texts } = setup(t)
  await api(chief, "POST", { text: "first" })
  await step()
  await finish("job1", "First answer")
  const before = (await api(chief)).messages

  await api(chief, "POST", { text: "write a plan" })
  await step()
  jobs.set("job2", { status: "running", events: [say(1, "running", "status"), say(1, "Step one."), say(1, "secret thought", "thinking")] })
  await step()
  jobs.get("job2").events.push(say(1, "Step two."), say(2, "Ask @Engineer: later"))
  await step(2)

  const steered = await api(chief, "POST", { text: "shorter please", send_mode: "steer" })
  assert.equal(steered.steered, true)
  const { messages, thinking } = await api(chief)
  assert.equal(thinking, true)
  assert.deepEqual(messages.slice(0, 2), before, "Earlier messages are unchanged")
  assert.deepEqual(messages.slice(2).map(m => [m.sender_type, m.text, !!m.interrupted, !!m.steered]), [
    ["user", "write a plan", false, false],
    ["bot", "Step one.\n\nStep two.\n\nAsk @Engineer: later", true, false],
    ["user", "shorter please", false, true],
  ])
  assert.equal(messages[3].bot_id, "chief")

  await step()
  assert.deepEqual(stops, ["job2"], "Core stops the old job")
  assert.match(prompts[2], /Step two/)
  assert.match(prompts[2], /shorter please/)
  await finish("job3", "Short plan")
  assert.deepEqual((await texts()).slice(-2), ["shorter please", "Short plan"])
  assert.equal((await api(chief)).thinking, false)
  assert.deepEqual(stops, ["job2"])
})

test("steering before any text arrives leaves a short note, and an older Core without stop still works", async t => {
  const { api, step, hooks, finish, texts, stops } = setup(t)
  hooks.stopFails = true
  await api(chief, "POST", { text: "one" })
  await step()
  await api(chief, "POST", { text: "two", send_mode: "steer" })
  await step()
  await finish("job2", "Second")
  assert.deepEqual(await texts(), ["one", en.replyStopped, "two", "Second"])
  assert.deepEqual(stops, ["job1"])
})

test("a stopped turn never posts, whether it was being submitted or read", async t => {
  const { api, step, hooks, jobs, stops, prompts, finish, texts } = setup(t)
  await api(chief, "POST", { text: "one" })
  hooks.submitted = async () => {
    hooks.submitted = undefined
    await api(chief, "POST", { text: "two", send_mode: "steer" })
  }
  await step()
  assert.deepEqual(stops, ["job1"], "A job accepted after steering is stopped")
  assert.equal((await api(chief)).thinking, true)
  await step()
  assert.equal(prompts.length, 2)

  jobs.set("job2", { status: "completed", report: "Late answer" })
  hooks.polled = async () => {
    hooks.polled = undefined
    await api(chief, "POST", { text: "three", send_mode: "steer" })
  }
  await step()
  assert.equal((await texts()).includes("Late answer"), false)
  await step()
  await finish("job3", "Third")
  assert.deepEqual(await texts(), ["one", en.replyStopped, "two", en.replyStopped, "three", "Third"])
  assert.equal((await api(chief)).thinking, false)
})

test("a turn stopped while Core is discovered or its files load is never sent to an older Core", async t => {
  const R2_BUCKET = { files: new Map(),
    async put(key, data) { this.files.set(key, data); return {} },
    async get(key) {
      await hooks.loaded?.()
      return new Response(this.files.get(key))
    } }
  const { api, step, hooks, prompts, stops, finish, texts, map } = setup(t, { bindings: { STORAGE_BACKEND: "r2", R2_BUCKET } })
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
  const { attachment } = await api("attachments", "POST", { name: "dot.png", content_type: "image/png", data_base64: png }, 201)
  for (const [hook, first, second] of [["discovered", "one", "two"], ["loaded", "three", "four"]]) {
    const sent = prompts.length
    await api(chief, "POST", { text: first, ...(hook === "loaded" && { attachment_ids: [attachment.id] }) })
    let ran = false
    hooks[hook] = async () => {
      hooks[hook] = undefined
      ran = true
      await api(chief, "POST", { text: second, send_mode: "steer" })
    }
    await step()
    assert.equal(ran, true, hook)
    assert.equal(prompts.length, sent, "The stopped turn never reaches Core: " + hook)
    assert.equal(map.get("work/chief").turns[0].dispatching, undefined)
    await step()
    assert.equal(prompts.length, sent + 1)
    await finish("job" + prompts.length, "Answer " + second)
  }
  assert.deepEqual(stops, [])
  assert.deepEqual(await texts(), ["one", en.replyStopped, "two", "Answer two", "three", en.replyStopped, "four", "Answer four"])
})

test("a failure in a stopped turn adds no error", async t => {
  const { api, step, hooks, texts } = setup(t)
  await api(chief, "POST", { text: "one" })
  await step()
  hooks.polled = async () => {
    hooks.polled = undefined
    await api(chief, "POST", { text: "two", send_mode: "steer" })
    throw Error("connection lost")
  }
  await step()
  assert.deepEqual(await texts(), ["one", en.replyStopped, "two"])
  assert.equal((await api(chief)).thinking, true)
})

test("streamed text is redacted before it is kept", async t => {
  const { api, step, jobs, hooks, texts, map } = setup(t, { trust: true })
  await api(chief, "POST", { text: "one" })
  await step()
  jobs.set("job1", { status: "running", events: [say(1, "The password is hunter2.")] })
  hooks.redactFails = true
  await step()
  assert.doesNotMatch(JSON.stringify([...map]), /hunter2/)
  hooks.redactFails = false
  await step()
  await api(chief, "POST", { text: "stop", send_mode: "steer" })
  assert.deepEqual(await texts(), ["one", "The password is [redacted].", "stop"])
  assert.doesNotMatch(JSON.stringify([...map]), /hunter2/)
})

test("queued messages are visible, then go out in order after each reply with history intact", async t => {
  const { api, step, finish, prompts, texts, map } = setup(t)
  await api(chief, "POST", { text: "one" })
  await step()
  const queued = await api(chief, "POST", { text: "two", send_mode: "queue" })
  assert.equal(queued.queued, true)
  await api(chief, "POST", { text: "three", send_mode: "queue" })
  let view = await api(chief)
  assert.deepEqual(view.messages.map(m => m.text), ["one"], "Queued messages are not in the history yet")
  assert.deepEqual(view.queued.map(m => m.text), ["two", "three"])
  assert.ok(view.queued.every(m => m.id && m.created_at))
  assert.deepEqual(Object.keys(view.queued[0]).sort(), ["created_at", "id", "text"])

  await finish("job1", "First")
  view = await api(chief)
  assert.equal(view.thinking, true)
  assert.deepEqual(view.messages.map(m => m.text), ["one", "First", "two"])
  assert.equal(view.messages[2].id, queued.id, "The message keeps its ID")
  assert.deepEqual(view.queued.map(m => m.text), ["three"])
  await step()
  await finish("job2", "Second")
  await step()
  await finish("job3", "Third")
  assert.deepEqual(await texts(), ["one", "First", "two", "Second", "three", "Third"])
  view = await api(chief)
  assert.deepEqual([view.thinking, view.queued], [false, undefined])
  assert.equal(prompts.length, 3)
  assert.match(prompts[2], /First[\s\S]*Second[\s\S]*three/)
  assert.deepEqual([...map.keys()].filter(key => /^(queue|work)\//.test(key)), [])
})

test("a failed reply does not hold back the queue", async t => {
  const { api, step, jobs, texts } = setup(t)
  await api(chief, "POST", { text: "one" })
  await step()
  await api(chief, "POST", { text: "two", send_mode: "queue" })
  jobs.set("job1", { status: "failed", error: "crashed" })
  await step()
  const [first, error, next] = await texts()
  assert.deepEqual([first, next], ["one", "two"])
  assert.equal(error, en.noteWorker)
  assert.equal((await api(chief)).thinking, true)
})

test("a queued message can be removed, or steer at once while the rest keep their place", async t => {
  const { api, step, jobs, finish, texts } = setup(t)
  await api(chief, "POST", { text: "one" })
  await step()
  jobs.set("job1", { status: "running", events: [say(1, "Partial")] })
  await step()
  const ids = {}
  for (const text of ["two", "three", "four"]) ids[text] = (await api(chief, "POST", { text, send_mode: "queue" })).id
  const removed = await api("threads/chief/queue/" + ids.two, "DELETE")
  assert.deepEqual(removed.queued.map(m => m.text), ["three", "four"])
  assert.equal((await api("threads/chief/queue/" + ids.two, "DELETE", undefined, 404)).error, en.queuedGone)
  assert.equal((await api("threads/chief/queue/" + ids.four, "POST", { send_mode: "queue" }, 400)).error, en.sendModeInvalid)
  assert.deepEqual(await texts(), ["one"])

  const steered = await api("threads/chief/queue/" + ids.four, "POST", { send_mode: "steer" })
  assert.deepEqual([steered.id, steered.steered], [ids.four, true])
  assert.deepEqual(await texts(), ["one", "Partial", "four"])
  assert.deepEqual((await api(chief)).queued.map(m => m.text), ["three"])
  await step()
  await finish("job2", "Fourth")
  assert.deepEqual(await texts(), ["one", "Partial", "four", "Fourth", "three"])
})

test("the queue has a limit, stays with its user and blocks deleting the conversation", async t => {
  const { client, step } = setup(t)
  const ada = client("ada"), grace = client("grace")
  await ada("settings", "PUT", { core_url: "https://control.test", core_token: "ada-token-123" })
  await ada(chief, "POST", { text: "one" })
  let last
  for (let i = 0; i < 20; i++) last = await ada(chief, "POST", { text: "wait " + i, send_mode: "queue" })
  assert.equal((await ada(chief, "POST", { text: "too many", send_mode: "queue" }, 400)).error, en.queueFull)
  assert.equal((await ada(chief)).queued.length, 20)
  assert.equal((await grace(chief)).queued, undefined)
  await grace("threads/chief/queue/" + last.id, "DELETE", undefined, 404)
  await grace("threads/chief/queue/" + last.id, "POST", { send_mode: "steer" }, 404)
  await ada("conversations/chief", "DELETE", undefined, 400)
  assert.equal((await ada(chief)).queued.length, 20)
  await step()
  assert.equal((await ada(chief)).queued.length, 20)
})

test("reply threads and groups have their own queue", async t => {
  const { api, step, finish, jobs } = setup(t)
  await api(chief, "POST", { text: "topic" })
  await step()
  await finish("job1", "Answer")
  const parent_id = (await api(chief)).messages[1].id, url = chief + "?parent_id=" + parent_id
  await api(chief, "POST", { text: "reply one", parent_id })
  await step()
  const waiting = await api(chief, "POST", { text: "reply two", parent_id, send_mode: "queue" })
  await api(chief, "POST", { text: "reply three", parent_id, send_mode: "queue" })
  assert.deepEqual((await api(url)).queued.map(m => m.text), ["reply two", "reply three"])
  assert.equal((await api(chief)).queued, undefined)
  await api("threads/chief/queue/" + waiting.id, "DELETE", undefined, 404)
  await api("threads/chief/queue/" + waiting.id + "?parent_id=" + parent_id, "DELETE")
  await finish("job2", "Reply")
  assert.deepEqual((await api(url)).messages.map(m => m.text), ["reply one", "Reply", "reply three"])

  // Steering a group stops the bot that is replying and those still waiting for their turn.
  const group = "threads/general/messages"
  await api(group, "POST", { text: "everyone" })
  await step(3)
  const running = [...jobs.keys()].at(-1)
  jobs.set(running, { status: "running", events: [say(1, "Group partial")] })
  await step(3)
  await api(group, "POST", { text: "@Engineer only you", send_mode: "steer" })
  const { messages } = await api(group)
  assert.deepEqual(messages.map(m => m.text), ["everyone", "Group partial", "@Engineer only you"])
  assert.equal(messages[1].interrupted, true)
})

test("a queued message keeps its model, files and voice choices", async t => {
  const { api, step, finish, map } = setup(t)
  await api(chief, "POST", { text: "one" })
  await step()
  const { attachment } = await api("attachments", "POST", { name: "notes.txt", content_type: "text/plain", data_base64: btoa("hello") }, 201)
  await api(chief, "POST", { text: "", attachment_ids: [attachment.id], model: "gpt-6-luna", mode: "voice", voice_model: "grok-voice", send_mode: "queue" })
  assert.equal((await api(chief)).queued[0].attachments[0].name, "notes.txt")
  await finish("job1", "First")
  const sent = (await api(chief)).messages.at(-1)
  assert.deepEqual([sent.meta.model, sent.voice.model, sent.attachments[0].id], ["gpt-6-luna", "grok-voice", attachment.id])
  const work = map.get("work/chief")
  assert.deepEqual([work.model, work.voice], ["gpt-6-luna", "grok-voice"])
})

test("a preview while a bot is replying changes nothing", async t => {
  const { api, step, map } = setup(t)
  await api(chief, "POST", { text: "one" })
  await step()
  const before = JSON.stringify([...map])
  const res = await api(chief, "POST", { text: "two", send_mode: "steer", dry_run: true }, 404)
  assert.equal(res.ok, false)
  assert.equal(JSON.stringify([...map]), before)
})

test("steer and queue copy is short and plain in both languages", () => {
  for (const catalog of Object.values(catalogs)) {
    for (const key of ["steer", "steering", "queue", "queued", "nextUp", "stopped", "replyStopped"]) {
      assert.ok(catalog[key].length <= 20, key)
      assert.doesNotMatch(catalog[key], /token|HTTP|JSON|\bID\b/i, key)
    }
  }
})
