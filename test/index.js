import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { parseDirectives, recipients, payload } = await import("../src/team.ts")
const { starters } = await import("../src/seed.ts")
const { answer } = await import("../src/foreman.ts")

function setup(env = {}) {
  const map = new Map()
  let writes = 0
  const db = {
    get: (key) => structuredClone(map.get(key)),
    put(key, value) {
      writes++
      map.set(key, structuredClone(value))
    },
    delete(key) {
      writes++
      return map.delete(key)
    },
    list({ prefix, reverse, limit }) {
      const entries = [...map].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? entries.reverse() : entries).slice(0, limit))
    },
  }
  const app = new App(db, env, async () => {
    writes++
  })
  async function api(path = "state", method = "GET", data) {
    const res = await app.fetch(new Request("https://local/api/" + path, { method, body: JSON.stringify(data) }))
    const value = await res.json()
    assert.equal(res.status, 200, JSON.stringify(value))
    return value
  }
  return { api, writes: () => writes, step: () => app.alarm() }
}
const thread = "threads/general/messages"
const env = { FOREMAN_URL: "https://control.test", FOREMAN_API_TOKEN: "secret" }
test("GETs never persist, schedule or write, including auth failures", async (t) => {
  const { api, writes } = setup(env)
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url.pathname, "/api/state")
    return new Response(null, { status: 403 })
  })
  assert.deepEqual((await api()).bots.map((b) => b.name), ["Chief of Staff", "Engineer"]) // shown in memory, not written
  assert.match((await api("foreman/test")).status, /reachable but token invalid/)
  assert.equal(writes(), 0)
  await api("settings", "PUT", {})
  const count = writes()
  const state = await api()
  assert.equal(state.bots.length, 2)
  assert.equal(state.rooms[0].members.length, 2)
  assert.ok(!JSON.stringify(state).includes("secret"))
  assert.deepEqual(await api(thread), { messages: [], thinking: false })
  await api("foreman/test")
  assert.equal(writes(), count)
})
test("bot and file CRUD, room membership cleanup and no reseeding", async () => {
  const { api } = setup()
  const bot = await api("bots", "POST", { name: "Writer" })
  const path = "bots/" + bot.id
  assert.equal(bot.routing.difficulty, "auto")
  await api(path, "PUT", { role: "Editing" })
  const f = await api(path + "/files", "POST", { name: "notes", content: "hello" })
  await api(path + "/files/" + f.id, "PUT", { content: "new" })
  const edited = (await api()).bots.at(-1)
  assert.equal(edited.role, "Editing")
  assert.equal(edited.files[0].content, "new")
  await api(path + "/files/" + f.id, "DELETE")
  assert.deepEqual((await api()).bots.at(-1).files, [])
  const room = await api("rooms", "POST", { name: "Team", members: [bot.id] })
  await api("rooms/" + room.id, "PUT", { name: "Renamed" })
  for (const b of (await api()).bots) await api("bots/" + b.id, "DELETE")
  await api("settings", "PUT", {})
  assert.deepEqual((await api()).bots, [])
  assert.deepEqual((await api()).rooms.at(-1), { ...room, name: "Renamed", members: [] })
  await api("rooms/" + room.id, "DELETE")
})
test("parses both directive forms, keeps malformed blocks visible", () => {
  const bad = "```message_bot\ninvalid\n```"
  const result = parseDirectives(
    'Done\n```message_bot\n{"to":"Engineer","message":"test"}\n```\n@Chief of Staff: review: today',
  )
  assert.deepEqual(result, {
    visible: "Done",
    sends: [
      { to: "Engineer", message: "test" },
      { to: "Chief of Staff", message: "review: today" },
    ],
  })
  assert.equal(parseDirectives(bad).visible, bad)
})
test("mentions select room members once and support spaces", () => {
  const { bots, rooms } = starters()
  const route = (text) => recipients(bots, rooms[0], text)
  assert.deepEqual(route("hello"), bots)
  assert.deepEqual(route("@engineer, @Chief of Staff!"), bots)
  assert.deepEqual(route("hey @chief of staff: @Chief of Staff"), [bots[0]])
})
test("research payload includes identity, files, history, teammates and routing", () => {
  const { bots } = starters()
  const [bot, other] = bots
  bot.routing = { difficulty: "high", model: "M1", provider: "p" }
  bot.files.push({ name: "context.md", content: "detail" })
  const body = payload(bot, bots, [{ text: "hello" }])
  assert.equal(body.kind, "research")
  assert.equal(body.provider, "p")
  for (const part of [
    bot.name,
    bot.role,
    bot.system_instructions,
    other.name,
    other.role,
    "context.md",
    "detail",
    "high",
    "M1",
    "hello",
    "message_bot",
  ])
    assert.ok(body.prompt.includes(part), part)
})
test("offline chat shows setup instructions without a fabricated reply", async () => {
  const { api } = setup()
  await api(thread, "POST", { text: "Hi" })
  const { messages, thinking } = await api(thread)
  assert.equal(thinking, false)
  assert.deepEqual(
    messages.map((m) => m.sender_type),
    ["user", "system"],
  )
  assert.match(messages[1].text, /Settings/)
})
test("alarm polls real job shape, dispatches handoff, rejects self and unknown, stops cycle", async (t) => {
  let now = 1000
  t.mock.method(Date, "now", () => now)
  const { api, step } = setup(env)
  const prompts = []
  const jobs = [
    { status: "running" },
    { status: "review", report: "OK\n@Engineer: self\n@Missing: nope\n@Chief of Staff: plan" },
    { status: "completed", report: "@Engineer: repeat" },
  ]
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer secret")
    assert.equal(url.search, "?project=demo")
    if (init.method === "POST") {
      assert.equal(url.pathname, "/api/tasks/submit")
      prompts.push(JSON.parse(init.body).prompt)
      return Response.json({ task_ids: ["job"] })
    }
    assert.equal(url.pathname, "/api/jobs/job")
    return Response.json(jobs.shift())
  })
  await api("settings", "PUT", { max_hops: 1, foreman_project: "demo" })
  await api(thread, "POST", { text: "@Engineer: start" })
  assert.equal((await api(thread)).thinking, true)
  for (let i = 0; i < 5; i++) {
    now += 2500
    await step()
  }
  const { messages, thinking } = await api(thread)
  assert.equal(thinking, false)
  assert.equal(prompts.length, 2)
  assert.match(prompts[1], /You are Chief of Staff/)
  assert.match(prompts[1], /"text":"plan"/)
  assert.equal(messages[1].text, "OK")
  assert.match(messages[2].text, /yourself/)
  assert.match(messages[3].text, /Unknown bot/)
  assert.equal(messages[4].to, "Chief of Staff")
  assert.equal(messages[4].hop, 1)
  assert.match(messages[5].text, /hop limit/)
})
test("Foreman errors become system messages", async (t) => {
  const { api, step } = setup(env)
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }))
  const dm = "threads/chief/messages"
  await api(dm, "POST", { text: "Hi" })
  await step()
  const { messages, thinking } = await api(dm)
  assert.equal(thinking, false)
  assert.equal(messages[1].sender_type, "system")
  assert.match(messages[1].text, /503/)
  assert.throws(() => answer({ status: "needs_human", human_question: { question: "Clarify?" } }), /Clarify/)
  assert.throws(() => answer({ status: "completed", events: ["no report"] }), /no report/)
})
test("a poll deadline stops the turn and clears thinking", async (t) => {
  let now = 5000
  t.mock.method(Date, "now", () => now)
  t.mock.method(globalThis, "fetch", async () => Response.json({ task_ids: ["job"] }))
  const { api, step } = setup(env)
  await api("settings", "PUT", { poll_timeout_s: 1 })
  await api(thread, "POST", { text: "@Engineer hello" })
  await step()
  now += 1001
  await step()
  const result = await api(thread)
  assert.equal(result.thinking, false)
  assert.match(result.messages.at(-1).text, /timed out/)
})
