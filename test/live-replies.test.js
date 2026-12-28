import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { visibleSoFar } = await import("../src/team.ts")

let cores = 0
const chief = "threads/chief/messages"
const at = n => new Date(Date.UTC(2026, 11, 25, 12, 0, n)).toISOString()
const say = (n, summary, more) => ({ type: "message", timestamp: at(n), summary, ...more })
const soon = async check => {
  for (let i = 0; i < 300; i++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail("Nothing happened: " + check)
}

/** A workspace with a fake Core. held says how many seconds it holds a read. With revisions off it is an older Core. */
function setup(t, { revisions = true, trust = false } = {}) {
  // A read that an earlier test left behind must not reach this Core.
  const core = "https://core" + ++cores + ".test", env = { CORE_URL: core, CORE_API_TOKEN: "test-core-token-7f42" }
  const map = new Map(), jobs = new Map(), reads = [], hooks = {}, waiting = new Set()
  let writes = 0, alarm = Infinity
  const db = {
    get: key => structuredClone(map.get(key)),
    put(key, value) { writes++; map.set(key, structuredClone(value)) },
    delete(key) { writes++; map.delete(key) },
    list({ prefix = "", startAfter = "", end, reverse, limit } = {}) {
      const rows = [...map].filter(([k]) => k.startsWith(prefix) && k > startAfter && (end === undefined || k < end)).sort(([a], [b]) => a < b ? -1 : 1)
      return structuredClone((reverse ? rows.reverse() : rows).slice(0, limit))
    },
  }
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const { origin, pathname, searchParams } = new URL(input)
    if (origin !== core) return new Response(null, { status: 404 })
    const body = init.body && JSON.parse(init.body)
    if (pathname === "/api/capabilities") return Response.json(trust ? { api_version: "2026-12-22", capabilities: {
      trust_guardrails: { api_version: "v1", base: "/api/trust", secret_redaction: true },
    } } : { capabilities: {} })
    if (pathname === "/api/trust/redact") {
      if (hooks.redactFails) return new Response(null, { status: 503 })
      return Response.json({ ok: true, api_version: "v1", value: JSON.parse(JSON.stringify(body.value).replaceAll("hunter2", "[redacted]")) })
    }
    if (pathname === "/api/tasks/submit") {
      const id = "job" + (jobs.size + 1)
      jobs.set(id, { status: "running", revision: "1" })
      return Response.json({ task_ids: [id] })
    }
    const id = pathname.match(/^\/api\/jobs\/([\w-]+)$/)?.[1]
    if (!id) return new Response(null, { status: 404 })
    const wait = Number(searchParams.get("wait"))
    reads.push({ id, wait, after: searchParams.get("after"), at: Date.now() })
    if (hooks.jobFails) return new Response(null, { status: hooks.jobFails })
    const seen = searchParams.get("after")
    if (wait && !hooks.full && seen === jobs.get(id).revision && jobs.get(id).status === "running") {
      waiting.add(id)
      await soon(() => jobs.get(id).revision !== seen)
      waiting.delete(id)
    }
    const { revision, ...job } = jobs.get(id)
    return Response.json(revisions ? { ...job, revision } : job)
  })
  const app = new App(db, env, async due => { alarm = due })
  const api = async (path, method = "GET", data, { user } = {}) => {
    const req = new Request("https://local/api/" + path, {
      method, headers: { "Accept-Language": "en", ...(user && { "X-Blasto-User-Id": user, "X-Blasto-Workspace-Id": "team" }) },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
    const held = await app.hold(req)
    const res = await app.fetch(req)
    const answer = await res.json()
    assert.equal(res.status, 200, path + " " + JSON.stringify(answer))
    return { ...answer, held }
  }
  const change = (id, fields) => jobs.set(id, { ...jobs.get(id), ...fields, revision: String(Number(jobs.get(id).revision) + 1) })
  const next = (cursor, wait = 5, path = chief, options) =>
    api(path + (path.includes("?") ? "&" : "?") + "wait=" + wait + "&after=" + encodeURIComponent(cursor), "GET", undefined, options)
  return { core, api, app, map, jobs, reads, hooks, waiting, change, next, alarm: () => alarm, writes: () => writes,
    /** Sends a message and lets the alarm submit the job. */
    async start(text = "Hello", path = chief, more, options) {
      await api(path.split("?")[0], "POST", { text, ...more }, options)
      await app.alarm()
      return api(path, "GET", undefined, options)
    } }
}

test("a read that waits answers as soon as words arrive, and the text is never saved", async t => {
  const { start, next, change, reads, waiting, map, writes, api } = setup(t)
  let chat = await start()
  assert.deepEqual([chat.thinking, chat.writing, chat.held], [true, undefined, false])
  const saved = writes(), before = JSON.stringify([...map])
  let answer = next(chat.cursor)
  await soon(() => waiting.size)
  change("job1", { partial: "Good" })
  chat = await answer
  assert.deepEqual([chat.held, chat.messages, chat.writing], [true, [], { bot_id: "chief", sender: "Chief of Staff", text: "Good" }])
  answer = next(chat.cursor)
  await soon(() => waiting.size)
  change("job1", { partial: undefined, events: [say(1, "Good morning.")] })
  assert.equal((await answer).writing.text, "Good morning.")
  answer = next((await answer).cursor)
  await soon(() => waiting.size)
  change("job1", { partial: "How are" })
  assert.equal((await answer).writing.text, "Good morning.\n\nHow are")
  assert.equal((await api(chief)).writing.text, "Good morning.\n\nHow are", "Also without waiting")
  assert.deepEqual([writes(), JSON.stringify([...map])], [saved, before])
  assert.deepEqual(reads.slice(0, 2).map(r => [r.after, r.wait]), [[null, 0], ["1", 10]])
})

test("the finished reply arrives without the usual pause and takes the place of the words", async t => {
  const { app, start, next, change, waiting, alarm } = setup(t)
  const chat = await start()
  const answer = next(chat.cursor)
  await soon(() => waiting.size)
  assert.ok(alarm() > Date.now(), "The usual check comes later")
  change("job1", { status: "completed", report: "Good morning." })
  await soon(() => alarm() <= Date.now())
  await app.alarm()
  const { messages, thinking, writing } = await answer
  assert.deepEqual([messages.map(m => m.text), thinking, writing], [["Good morning."], false, undefined])
})

test("a read waits only for a reader who knows everything, and only while a bot replies", async t => {
  const { api, start, next } = setup(t)
  const idle = await api(chief)
  const answers = async cursor => { const { held } = await next(cursor, 25); return held }
  assert.equal(await answers(idle.cursor), false, "Nobody replies")
  const { cursor } = await start()
  assert.equal(await answers(idle.cursor), false, "New messages")
  assert.equal(await answers("x"), false, "A cursor that does not fit")
  assert.equal(await answers(cursor.split(".").slice(0, 4).join(".")), false, "A cursor from before writing")
  assert.equal((await api(chief + "?wait=5")).held, false, "No cursor")
  const started = Date.now(), last = await next(cursor, 1)
  assert.deepEqual([last.held, last.cursor, last.messages, last.thinking], [true, cursor, [], true])
  assert.ok(Date.now() - started >= 950)
})

test("a wait outside 1 to 25 seconds is refused", async t => {
  const { app, start } = setup(t)
  const { cursor } = await start()
  for (const wait of ["0", "26", "-1", "1.5", "x", ""]) {
    const req = new Request("https://local/api/" + chief + "?after=" + cursor + "&wait=" + wait)
    assert.equal(await app.hold(req), false, wait)
    assert.equal((await app.fetch(req)).status, 400, wait)
  }
})

test("a message sent from another tab ends the wait", async t => {
  const { api, start, next, waiting } = setup(t)
  const { cursor } = await start()
  const answer = next(cursor, 25)
  await soon(() => waiting.size)
  await api(chief, "POST", { text: "And this", send_mode: "queue" })
  const { held, queued } = await answer
  assert.deepEqual([held, queued.map(q => q.text)], [true, ["And this"]])
})

test("everyone who watches a chat shares one read of Core, and other chats keep going", async t => {
  const { app, start, next, waiting, reads, change } = setup(t)
  const { cursor } = await start()
  const answers = [next(cursor), next(cursor), next(cursor)]
  await soon(() => waiting.size)
  assert.equal(reads.length, 2)
  // The alarm is free while the reads wait.
  const other = await start("Hi", "threads/engineer/messages")
  assert.equal(other.thinking, true)
  change("job1", { partial: "Good" })
  assert.deepEqual((await Promise.all(answers)).map(a => a.writing.text), ["Good", "Good", "Good"])
  assert.equal((await app.fetch(new Request("https://local/api/threads/engineer/messages"))).status, 200)
})

test("Core holds at most three reads at once, and a full Core is asked at the usual pace", async t => {
  const { api, start, next, reads, hooks, waiting } = setup(t)
  const chats = []
  for (let i = 0; i < 4; i++) {
    const { id } = await api("bots", "POST", { name: "Bot " + i, role: "Helper", system_instructions: "Help" })
    const path = "threads/" + id + "/messages"
    chats.push([path, (await start("Hello", path)).cursor])
  }
  const answers = chats.map(([path, cursor]) => next(cursor, 4, path))
  await soon(() => waiting.size === 3)
  await soon(() => reads.filter(r => r.id === "job4").length > 1)
  assert.deepEqual(reads.filter(r => r.id === "job4").map(r => r.wait), [0, 0])
  hooks.full = true
  await Promise.all(answers)
  const times = reads.filter(r => r.id === "job4").map(r => r.at)
  assert.ok(times.every((at, i) => !i || at - times[i - 1] >= 280), "No busy loop: " + times)
  assert.ok(times.length <= 4, String(times.length))
})

test("an older Core without revisions gets no more reads than before", async t => {
  const { app, map, start, next, reads, change } = setup(t, { revisions: false })
  const { cursor } = await start()
  change("job1", { events: [say(1, "Step one.")] })
  const answer = next(cursor)
  assert.equal((await answer).writing.text, "Step one.")
  const following = next((await answer).cursor, 3)
  await new Promise(resolve => setTimeout(resolve, 500))
  assert.equal(reads.length, 1)
  change("job1", { events: [say(1, "Step one."), say(2, "Step two.")] })
  for (const [key, work] of map) if (key.startsWith("work/")) map.set(key, { ...work, due: 0 })
  await app.alarm()
  assert.equal((await following).writing.text, "Step one.\n\nStep two.")
  assert.equal(reads.length, 2)
})

test("secrets are removed first, and text that cannot be checked is not shown", async t => {
  const { start, next, change, hooks, waiting, map } = setup(t, { trust: true })
  const chat = await start()
  let answer = next(chat.cursor)
  await soon(() => waiting.size)
  change("job1", { partial: "The password is hunter2 and test-core-token-7f42" })
  const { writing, cursor } = await answer
  assert.match(writing.text, /^The password is \[redacted\] and /)
  assert.doesNotMatch(writing.text, /test-core-token/)
  hooks.redactFails = true
  answer = next(cursor, 2)
  await soon(() => waiting.size)
  change("job1", { partial: "The password is hunter2 and more" })
  const unchecked = await answer
  assert.deepEqual([unchecked.writing, unchecked.cursor], [writing, cursor])
  hooks.redactFails = false
  assert.equal((await next(cursor)).writing.text, "The password is [redacted] and more")
  assert.doesNotMatch(JSON.stringify([...map]), /hunter2|and more/)
})

test("a handoff does not show while it is written", () => {
  const block = "```message_bot\n{\"to\":\"Engineer\",\"message\":\"Build it\"}\n```"
  for (const [text, shown] of [
    ["Hello", "Hello"], ["Hello\n@Eng", "Hello"], ["Hello\n@Engineer:", "Hello"], ["Hello\n@Engineer: Build", "Hello"],
    ["Hello\n@Engineer: Build it\nDone", "Hello\n\nDone"], ["@Engineer", ""], ["Hello\n`", "Hello"], ["Hello\n```", "Hello"],
    ["Hello\n```mess", "Hello"], ["Hello\n" + block.slice(0, 40), "Hello"], ["Hello\n" + block, "Hello"],
    ["Mail ada@example.org", "Mail ada@example.org"], ["Code\n```js\nlet a", "Code\n```js\nlet a"],
  ]) assert.equal(visibleSoFar(text), shown, JSON.stringify(text))
})

test("a long message keeps all its words when Core shortens the finished event", async t => {
  const { start, next, change, waiting } = setup(t)
  const chat = await start(), long = "word ".repeat(1000).trim()
  let answer = next(chat.cursor)
  await soon(() => waiting.size)
  change("job1", { partial: long })
  const { cursor } = await answer
  answer = next(cursor)
  await soon(() => waiting.size)
  change("job1", { partial: "Next", events: [say(1, long.slice(0, 2000), { truncated: true })] })
  assert.equal((await answer).writing.text, long + "\n\nNext")
})

test("a shortened event still shows more than the few words that arrived before it", async t => {
  const { start, next, change, waiting } = setup(t)
  const chat = await start(), long = "word ".repeat(1000).trim(), first = long.slice(0, 299), cut = long.slice(0, 1999)
  let answer = next(chat.cursor)
  await soon(() => waiting.size)
  change("job1", { partial: first })
  const { cursor } = await answer
  answer = next(cursor)
  await soon(() => waiting.size)
  change("job1", { partial: undefined, events: [say(1, cut, { truncated: true })] })
  assert.equal((await answer).writing.text, cut)
})

test("replies and other workspaces have their own text", async t => {
  const { core, api, start, next, change, waiting } = setup(t)
  await start()
  const [parent] = (await api(chief)).messages
  const path = chief + "?parent_id=" + parent.id
  const reply = await start("In the thread", path, { parent_id: parent.id })
  const answer = next(reply.cursor, 5, path)
  await soon(() => waiting.has("job2"))
  change("job2", { partial: "Sure" })
  assert.equal((await answer).writing.text, "Sure")
  assert.equal((await api(chief)).writing, undefined)
  const ada = { user: "ada" }
  await api("settings", "PUT", { core_url: core, core_token: "ada-token-123" }, ada)
  const hers = await start("Hello", chief, undefined, ada)
  assert.equal(hers.writing, undefined)
  const waited = next(hers.cursor, 5, chief, ada)
  await soon(() => waiting.has("job3"))
  change("job3", { partial: "For Ada" })
  assert.equal((await waited).writing.text, "For Ada")
  assert.equal((await api(chief)).writing, undefined)
})

test("when Core refuses or cannot be reached, the reader gets the usual answer", async t => {
  const { start, next, hooks, reads } = setup(t)
  const { cursor } = await start()
  hooks.jobFails = 401
  const answer = await next(cursor, 1)
  assert.deepEqual([answer.thinking, answer.writing, answer.cursor], [true, undefined, cursor])
  assert.equal(reads.length, 1, "The usual check deals with a refusal")
})
