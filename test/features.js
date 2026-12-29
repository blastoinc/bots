import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { autoIcon, bubbleColors, contrast, dominantColor, promptIcon, uploadIcon } = await import("../src/icons.ts")
const { describe, modelChoices, modelName, voiceCatalog } = await import("../src/models.ts")
const { payload } = await import("../src/team.ts")
const { starters } = await import("../src/seed.ts")
const { html: renderHtml } = await import("./web/page.mjs")
const html = renderHtml("en")

const env = { FOREMAN_URL: "https://control.test", FOREMAN_API_TOKEN: "secret" }
const png = "data:image/png;base64," + Buffer.from("\x89PNG\r\n\x1a\nimage", "latin1").toString("base64")
const svg = (body) => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg">' + body + "</svg>")
const source = (icon) => decodeURIComponent(icon.src.split(",")[1])

function setup(t, job = () => ({ status: "completed", report: "Done" }), bindings = env) {
  let now = 1000
  t.mock.method(Date, "now", () => now)
  const map = new Map()
  let writes = 0
  const db = {
    get: (key) => structuredClone(map.get(key)),
    put(key, value) { writes++; map.set(key, structuredClone(value)) },
    delete(key) { writes++; return map.delete(key) },
    list({ prefix, reverse, limit }) {
      const entries = [...map].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? entries.reverse() : entries).slice(0, limit))
    },
  }
  const tasks = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.pathname === "/api/setup/walkthrough/progress") return Response.json({ ok: true })
    if (init.method !== "POST") return Response.json(job())
    tasks.push(JSON.parse(init.body))
    return Response.json({ task_ids: ["job"] })
  })
  const app = new App(db, bindings, async () => {})
  async function request(path = "state", method = "GET", data) {
    const res = await app.fetch(new Request("https://local/api/" + path, { method, body: JSON.stringify(data) }))
    return { status: res.status, value: await res.json() }
  }
  async function api(...args) {
    const { status, value } = await request(...args)
    assert.equal(status, 200, JSON.stringify(value))
    return value
  }
  async function rejects(match, ...args) {
    const { status, value } = await request(...args)
    assert.equal(status, 400)
    assert.match(value.error, match)
  }
  async function finish() {
    for (let i = 0; i < 20 && db.list({ prefix: "work/" }).length; i++) {
      now += 2500
      await app.alarm()
    }
    assert.equal(db.list({ prefix: "work/" }).length, 0)
  }
  return { api, rejects, finish, tasks, db, writes: () => writes }
}

test("automatic icons are deterministic, reflect the bot and vary with the seed", () => {
  const [chief, engineer] = starters().bots
  assert.deepEqual(autoIcon(engineer), autoIcon(engineer))
  assert.match(autoIcon(engineer).src, /^data:image\/svg\+xml,/)
  assert.notEqual(autoIcon(chief).src, autoIcon(engineer).src)
  assert.notEqual(autoIcon(engineer).src, autoIcon({ ...engineer, name: "Scout", role: "Research" }).src)
  assert.notEqual(autoIcon(engineer).src, autoIcon(engineer, 1).src)
  const motif = (icon) => source(icon).match(/<path d="([^"]+)"/)[1]
  const instructed = { name: "Sam", role: "", system_instructions: "Write software" }
  assert.equal(motif(autoIcon(instructed)), motif(autoIcon(engineer)))
  const blue = promptIcon("a blue rocket")
  assert.equal(blue.color, "#2563eb")
  assert.equal(motif(blue), motif(promptIcon("green rocket")))
  assert.notEqual(blue.src, promptIcon("a blue rocket", 1).src)
  assert.ok(!source(promptIcon('"><script>alert(1)</script>')).includes("script"))
})

test("uploads accept safe images up to 256 KB", () => {
  assert.deepEqual(uploadIcon(png, "#AABBCC"), { src: png, color: "#aabbcc", source: "upload" })
  assert.equal(uploadIcon(png, "url(evil)").color, "#64748b")
  assert.equal(uploadIcon(svg('<rect fill="#f00"/>')).color, "#ff0000")
  const large = (size) => "data:image/png;base64," + Buffer.concat([Buffer.from("\x89PNG", "latin1"), Buffer.alloc(size - 4)]).toString("base64")
  assert.ok(uploadIcon(large(262144)))
  for (const bad of [
    undefined, "https://example.org/a.png", "data:text/html,<svg>", "data:image/png,plain", large(262145),
    "data:image/png;base64," + Buffer.from("not an image").toString("base64"),
    svg("<script>alert(1)</script>"), svg('<rect onload="x()"/>'), "data:image/svg+xml,hello",
  ])
    assert.throws(() => uploadIcon(bad), /Upload|SVG/)
})

test("icon API generates, regenerates and uploads without writing on reads", async (t) => {
  const { api, rejects, db, writes } = setup(t)
  const first = (await api()).bots[0]
  assert.equal(first.icon.source, "auto")
  assert.equal(writes(), 0)
  const preview = await api("icons/generate", "POST", { prompt: "blue rocket" })
  assert.equal(preview.color, "#2563eb")
  assert.equal(writes(), 0)

  const path = "bots/chief/icon"
  assert.notEqual((await api(path, "POST", {})).icon.src, first.icon.src)
  const made = await api(path, "POST", { prompt: "blue rocket" })
  assert.equal(made.icon.src, preview.src)
  assert.notEqual((await api(path, "POST", { prompt: "blue rocket" })).icon.src, made.icon.src)
  await api(path, "POST", { src: png, color: "#336699" })
  await api("bots/chief", "PUT", { role: "Lead" })
  const saved = (await api()).bots[0]
  assert.equal(saved.icon.src, png)
  assert.equal(saved.icon.color, "#336699")
  assert.deepEqual(saved.icon.bubble, bubbleColors("#336699"))
  assert.ok(!JSON.stringify(db.get("team")).includes("data:image"))
  await rejects(/Upload/, path, "POST", { src: "data:text/html,x" })
  await rejects(/Describe/, path, "POST", { prompt: " " })

  const bot = await api("bots", "POST", { name: "Artist", icon: { src: png, color: "#112233" } })
  assert.equal(bot.icon.color, "#112233")
  await api("bots/" + bot.id, "DELETE")
  assert.equal(db.get("icon/" + bot.id), undefined)
})

test("bubble colors follow the icon and stay legible in both themes", () => {
  const icon = autoIcon(starters().bots[1])
  assert.equal(dominantColor(source(icon)), icon.color)
  assert.equal(dominantColor('<path fill="#fff"/><path fill="#fff"/><path style="fill:#0A0"/>'), "#00aa00")
  assert.equal(dominantColor("<svg/>"), "#64748b")
  for (const color of [icon.color, "#ffffff", "#000000", "#ffff00", "#ff0000", "#0000ff", "#808080"]) {
    const { light, dark } = bubbleColors(color)
    for (const [theme, ink] of [[light, "#302d29"], [dark, "#eeeae3"]]) {
      for (const value of Object.values(theme)) assert.match(value, /^#[0-9a-f]{6}$/)
      assert.ok(contrast(theme.background, ink) >= 4.5, color)
      assert.ok(contrast(theme.background, theme.accent) >= 4.5, color)
    }
  }
})

test("model catalog always has family and speed, including configured models", async (t) => {
  assert.deepEqual(describe("auto"), { model: "auto", family: "Auto", speed: "standard" })
  assert.equal(describe("auto", "high").speed, "deep")
  assert.deepEqual(describe("claude-opus-5-6"), { model: "claude-opus-5-6", family: "Claude", speed: "deep" })
  assert.deepEqual(describe("gpt-5-mini"), { model: "gpt-5-mini", family: "GPT", speed: "fast" })
  assert.deepEqual(describe("gemini-2.5-pro"), { model: "gemini-2.5-pro", family: "Gemini", speed: "deep" })
  assert.deepEqual(describe("grok-4"), { model: "grok-4", family: "Grok", speed: "standard" })
  assert.equal(describe("house-model").family, "Custom")
  assert.deepEqual([...new Set(modelChoices().map((m) => m.family))].sort(), ["Auto", "Claude", "GPT", "Gemini", "Grok"].sort())
  for (const m of [...modelChoices(undefined, ["house-model"]), ...voiceCatalog("house-voice")]) assert.ok(m.model && m.family && m.speed)
  assert.equal(modelName(undefined), "auto")
  assert.throws(() => modelName("bad\nname"), /Invalid model/)

  const { api } = setup(t)
  await api("settings", "PUT", { default_model: "house-model" })
  const state = await api()
  assert.equal(state.models[0].model, "auto")
  assert.ok(state.models.some((m) => m.model === "house-model"))
  assert.equal(state.bots[0].active_model.model, "house-model")
})

test("chat model overrides reach Blasto Core while auto lets Core choose", async (t) => {
  let reported
  const { api, rejects, finish, tasks } = setup(t, () => ({ status: "completed", report: "Done", model: reported }))
  const path = "threads/engineer/messages"
  await api(path, "POST", { text: "Hi" })
  await finish()
  assert.deepEqual(Object.keys(tasks[0]).sort(), ["auto_model_selection", "bot_id", "difficulty", "kind", "prompt", "title", "work_type"])
  assert.equal(tasks[0].kind, "research")
  assert.equal(tasks[0].work_type, "chat")
  assert.equal(tasks[0].bot_id, "engineer")
  assert.deepEqual((await api(path)).messages.at(-1).meta, describe("auto"))

  const sent = await api(path, "POST", { text: "Hi", model: "claude-opus-5-6" })
  assert.deepEqual(sent.meta, describe("claude-opus-5-6"))
  await finish()
  assert.equal(tasks[1].model, "claude-opus-5-6")
  assert.deepEqual((await api(path)).messages.at(-1).meta, describe("claude-opus-5-6"))

  reported = "gpt-5-codex"
  await api(path, "POST", { text: "Hi", model: "auto" })
  await finish()
  assert.equal(tasks[2].model, undefined)
  assert.deepEqual((await api(path)).messages.at(-1).meta, describe("gpt-5-codex"))
  await rejects(/Invalid model/, path, "POST", { text: "Hi", model: "bad name" })

  const [bot] = starters().bots
  bot.routing = { difficulty: "auto", provider: "claude" }
  assert.equal(payload(bot, [bot], [], { model: "claude-opus-5-6" }).provider, "claude")
  assert.equal(payload(bot, [bot], [], { model: "gpt-5" }).provider, undefined)
})

test("message, bot and profile speed preferences keep automatic routing independent", async t => {
  const { api, finish, rejects, tasks, db } = setup(t)
  async function send(options = {}) {
    const message = await api("threads/chief/messages", "POST", { text: "Hi", ...options })
    await finish()
    const { title, prompt, kind, work_type, bot_id, ...routing } = tasks.at(-1)
    assert.equal(message.context_usage.model, routing.model ?? "auto")
    return routing
  }
  const auto = { difficulty: "auto", auto_model_selection: true }
  await api("settings", "PUT", { speed_mode: "fast" })
  assert.deepEqual(await send(), { ...auto, speed_mode: "fast" })
  await api("settings", "PUT", { speed_mode: "speed" })
  assert.deepEqual(await send({ model: "auto" }), { ...auto, speed_mode: "speed" })
  assert.deepEqual(await send({ speed_mode: "standard" }), { ...auto, speed_mode: "standard" })
  assert.deepEqual(await send({ smart_routing: false }), { ...auto, auto_model_selection: false, speed_mode: "speed" })
  await api("settings", "PUT", { default_model: "gpt-5-codex", default_provider: "codex" })
  assert.equal(db.get("team").settings.default_model, "gpt-6.3-astra")
  assert.deepEqual(await send(), { difficulty: "auto", provider: "codex", model: "gpt-6.3-astra", speed_mode: "speed" })
  await api("settings", "PUT", { default_model: "claude-3-5-sonnet", default_provider: "claude" })
  assert.equal((await api("state")).settings.default_model, "claude-sonnet-5-6")
  assert.deepEqual(await send(), { difficulty: "auto", provider: "claude", model: "claude-sonnet-5-6", speed_mode: "speed" })
  assert.deepEqual(await send({ model: "gpt-4o-mini", speed_mode: "fast", mode: "voice", voice_model: "gpt-4o-realtime-preview" }),
    { difficulty: "auto", model: "gpt-6-luna", speed_mode: "fast", mode: "voice", voice_model: "gpt-4o-realtime-preview" })
  await api("settings", "PUT", { default_model: "auto", default_provider: "", speed_mode: null })
  assert.deepEqual(await send(), auto)
  await api("settings", "PUT", { default_provider: "gemini" })
  assert.deepEqual(await send(), { difficulty: "auto", provider: "gemini" })
  assert.deepEqual(await send({ model: "gpt-4.1" }), { difficulty: "auto", model: "gpt-6.2-sol" })
  for (const value of ["deep", "turbo", true, 42]) {
    await rejects(/speed mode/, "settings", "PUT", { speed_mode: value })
    await rejects(/speed mode/, "threads/chief/messages", "POST", { text: "Hi", speed_mode: value })
  }
  assert.equal(db.get("work/chief"), undefined)
})

test("voice turns use the override, then the configured voice model, then auto", async (t) => {
  const { api, rejects, finish, tasks } = setup(t)
  const path = "threads/chief/voice"
  const send = async (data, route = path) => {
    const msg = await api(route, "POST", { text: "Hello", ...data })
    await finish()
    const reply = (await api("threads/chief/messages")).messages.at(-1)
    assert.deepEqual(reply.voice, msg.voice)
    assert.ok(reply.meta.model && reply.meta.family && reply.meta.speed)
    return msg.voice
  }
  assert.deepEqual(await send({}), describe("auto"))
  assert.equal(tasks[0].mode, "voice")
  assert.equal(tasks[0].work_type, "voice")
  assert.equal(tasks[0].voice_model, "auto")
  await api("settings", "PUT", { voice_model: "gemini-2.5-flash-live" })
  assert.equal((await api()).settings.voice_model, "gemini-2.5-flash-live")
  assert.deepEqual(await send({ voice_model: "auto" }), { model: "gemini-2.5-flash-live", family: "Gemini", speed: "fast" })
  assert.deepEqual(await send({ mode: "voice", voice_model: "grok-voice" }, "threads/chief/messages"), describe("grok-voice"))
  assert.equal(tasks[2].voice_model, "grok-voice")
  assert.match(tasks[2].prompt, /spoken/)
  assert.equal(await send({ voice_model: "grok-voice" }, "threads/chief/messages"), undefined)
  assert.equal(tasks[3].voice_model, undefined)
  await rejects(/Invalid mode/, "threads/chief/messages", "POST", { text: "Hi", mode: "video" })
  await rejects(/Invalid model/, "settings", "PUT", { voice_model: "bad name" })
})

test("reply threads stay scoped to their parent and report counts", async (t) => {
  const { api, rejects, finish, tasks, db } = setup(t)
  const path = "threads/engineer/messages"
  await api(path, "POST", { text: "unrelated topic" })
  await finish()
  await api(path, "POST", { text: "main question" })
  await finish()
  const main = (await api(path)).messages
  const parent = main[2]
  await api(path, "POST", { text: "follow-up", parent_id: parent.id })
  const url = path + "?parent_id=" + parent.id
  assert.equal((await api(url)).thinking, true)
  assert.equal((await api(path)).thinking, false)
  await rejects(/finish/, "bots/engineer", "DELETE")
  await finish()

  const prompt = tasks.at(-1).prompt
  assert.ok(prompt.indexOf("main question") < prompt.indexOf("follow-up"))
  assert.ok(prompt.includes("main question") && !prompt.includes("unrelated topic"))
  const replies = await api(url)
  assert.equal(replies.parent.id, parent.id)
  assert.deepEqual(replies.messages.map((m) => [m.sender_type, m.parent_id]), [["user", parent.id], ["bot", parent.id]])
  const after = (await api(path)).messages
  assert.deepEqual(after.map((m) => m.id), main.map((m) => m.id))
  assert.equal(after[2].reply_count, 2)
  assert.equal(after[0].reply_count, undefined)
  await api(path, "POST", { text: "back to main" })
  await finish()
  assert.ok(!tasks.at(-1).prompt.includes("follow-up"))

  await rejects(/not found/, path + "?parent_id=missing")
  await rejects(/not found/, path, "POST", { text: "Hi", parent_id: replies.messages[0].id })
  await api("bots/engineer", "DELETE")
  for (const prefix of ["msg/engineer/", "reply/engineer/", "replies/engineer"]) assert.equal(db.list({ prefix }).length, 0)
})

test("groups can be created, edited and answer with one or several bots", async (t) => {
  const { api, finish, tasks } = setup(t)
  const group = await api("rooms", "POST", { name: "Launch", description: "Ship it", members: ["chief"] })
  assert.equal(group.description, "Ship it")
  const edited = await api("rooms/" + group.id, "PUT", { members: ["chief", "engineer"] })
  assert.deepEqual(edited, { ...group, members: ["chief", "engineer"] })
  const path = "threads/" + group.id + "/messages"
  await api(path, "POST", { text: "Hello all", model: "gpt-5" })
  await finish()
  await api(path, "POST", { text: "@Engineer only you" })
  await finish()
  assert.deepEqual(tasks.map((x) => x.title), ["Chief of Staff · Chat", "Engineer · Chat", "Engineer · Chat"])
  assert.deepEqual(tasks.map((x) => x.model), ["gpt-6.2-sol", "gpt-6.2-sol", undefined])
  const parent = (await api(path)).messages.find((m) => m.sender_type === "bot")
  assert.equal(parent.bot_id, "chief")
  await api(path, "POST", { text: "@Engineer thoughts?", parent_id: parent.id })
  await finish()
  assert.equal((await api(path)).messages.find((m) => m.id === parent.id).reply_count, 2)
})

test("pins persist, sort first and survive other edits", async (t) => {
  const { api, rejects } = setup(t)
  const group = await api("rooms", "POST", { name: "Later", members: [] })
  await api("bots/engineer", "PUT", { pinned: true })
  await api("rooms/" + group.id, "PUT", { pinned: true })
  await api("bots/engineer", "PUT", { role: "Builder" })
  let state = await api()
  assert.deepEqual(state.bots.map((b) => [b.id, !!b.pinned]), [["engineer", true], ["chief", false]])
  assert.deepEqual(state.rooms.map((r) => r.id), [group.id, "general"])
  await api("bots/engineer", "PUT", { pinned: false })
  await api("rooms/" + group.id, "PUT", { pinned: false })
  state = await api()
  assert.deepEqual(state.bots.map((b) => b.id), ["chief", "engineer"])
  assert.deepEqual(state.rooms.map((r) => r.id), ["general", group.id])
  await rejects(/pinned/, "bots/chief", "PUT", { pinned: "yes" })
})

const web = { endpoint: "https://push.test/abc", keys: { p256dh: "public-key", auth: "auth-secret" } }

test("push registration validates, deduplicates and removes web, APNs and FCM targets", async (t) => {
  const { api, rejects, db } = setup(t)
  const path = "push/register"
  const saved = () => db.list({ prefix: "push/" }).map((x) => x[1])
  const first = await api(path, "POST", { ...web, expirationTime: null })
  assert.deepEqual(first, { ok: true, id: first.id, count: 1 })
  assert.deepEqual(saved(), [{ kind: "web", ...web, id: first.id }])
  const keys = { p256dh: "new-key", auth: "new-auth" }
  assert.deepEqual(await api(path, "POST", { kind: "web", ...web, keys }), first)
  assert.deepEqual(saved()[0].keys, keys)

  const apns = await api(path, "POST", { kind: "apns", token: "device", platform: "ios", device_id: "phone" })
  assert.equal(apns.count, 2)
  assert.deepEqual(await api(path, "POST", { kind: "apns", token: "device" }), apns)
  // The same token under another kind is a separate target.
  const fcm = await api(path, "POST", { kind: "fcm", token: "device", platform: "android" })
  assert.equal(fcm.count, 3)
  assert.notEqual(fcm.id, apns.id)
  assert.equal(db.get("team"), undefined)
  assert.ok(!JSON.stringify(await api()).includes("new-auth"))

  for (const [error, data] of [
    [/https/, { ...web, endpoint: "http://push.test/abc" }],
    [/https/, { ...web, endpoint: "not a url" }],
    [/auth/, { ...web, keys: { p256dh: "x", auth: " " } }],
    [/p256dh/, { kind: "web", endpoint: web.endpoint }],
    [/kind/, { endpoint: web.endpoint }],
    [/kind/, { kind: "sms", token: "x" }],
    [/token/, { kind: "apns", token: " " }],
    [/token/, { kind: "fcm" }],
    [/platform/, { kind: "fcm", token: "x", platform: "web" }],
    [/device_id/, { kind: "fcm", token: "x", device_id: 1 }],
  ])
    await rejects(error, path, "POST", data)
  await rejects(/id, endpoint or token/, path, "DELETE", {})
  await rejects(/kind/, path, "DELETE", { token: "device", kind: "web" })
  assert.equal(saved().length, 3)

  assert.deepEqual(await api(path, "DELETE", { token: "device", kind: "apns" }), { ok: true, removed: 1, count: 2 })
  assert.deepEqual(await api(path, "DELETE", { token: "device", kind: "apns" }), { ok: true, removed: 0, count: 2 })
  assert.deepEqual(await api(path, "DELETE", { endpoint: web.endpoint }), { ok: true, removed: 1, count: 1 })
  assert.deepEqual(await api(path, "DELETE", { id: fcm.id }), { ok: true, removed: 1, count: 0 })
  await api(path, "POST", { kind: "apns", token: "both" })
  await api(path, "POST", { kind: "fcm", token: "both" })
  assert.equal((await api(path, "DELETE", { token: "both" })).removed, 2)
})

test("bot messages reach the push webhook and survive its failures", async (t) => {
  const bindings = { ...env, PUSH_WEBHOOK_URL: "https://relay.test/send?key=hidden", PUSH_WEBHOOK_TOKEN: "relay-token" }
  const { api, rejects, finish } = setup(t, () => ({ status: "completed", report: "Long\n" + "x".repeat(300) }), bindings)
  const originalFetch = globalThis.fetch
  const sent = []
  let fail = false
  t.mock.method(console, "warn", () => {})
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) !== bindings.PUSH_WEBHOOK_URL) return originalFetch(url, init)
    sent.push({ auth: init.headers.Authorization, ...JSON.parse(init.body) })
    if (fail) throw Error("offline")
    return new Response(null, { status: 204 })
  })
  const path = "threads/general/messages"
  const ask = async (data) => {
    await api(path, "POST", { text: "@Engineer hi", ...data })
    await finish()
    return (await api(path)).messages.at(-1)
  }
  await ask()
  assert.equal(sent.length, 0)

  const { id } = await api("push/register", "POST", web)
  const msg = await ask()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].auth, "Bearer relay-token")
  assert.deepEqual(sent[0].registrations, [{ kind: "web", ...web, id }])
  const room = (await api()).rooms.find((r) => r.id === "general")
  const { body, ...rest } = sent[0].notification
  assert.deepEqual(rest, { title: "Engineer · " + room.name, thread: "general", message_id: msg.id, badge: 2 })
  assert.match(body, /^Long x+…$/)
  assert.equal(body.length, 160)

  fail = true
  await ask({ parent_id: msg.id })
  assert.equal(sent[1].notification.parent_id, msg.id)
  assert.equal(sent[1].notification.badge, 3)
  const replies = (await api(path + "?parent_id=" + msg.id)).messages
  assert.deepEqual(replies.map((m) => m.sender_type), ["user", "bot"])

  const state = await api()
  assert.equal(state.settings.has_push_webhook, true)
  assert.ok(!JSON.stringify(state).includes("relay.test"))
  await rejects(/https/, "settings", "PUT", { push_webhook_url: "http://relay.test" })
})

test("a saved push webhook works without environment settings", async (t) => {
  const { api, finish, tasks } = setup(t)
  await api("settings", "PUT", { push_webhook_url: "https://saved.test/send" })
  await api("push/register", "POST", { kind: "apns", token: "device" })
  await api("threads/chief/messages", "POST", { text: "Hi" })
  await finish()
  // The mock records every POST, including the webhook call.
  const { notification, registrations } = tasks.at(-1)
  assert.equal(notification.title, "Chief of Staff")
  assert.equal(notification.badge, 1)
  assert.equal(registrations[0].token, "device")
})

test("unread counts follow bots, groups and reply threads until read", async (t) => {
  const { api, rejects, finish, db, writes } = setup(t)
  const say = async (thread, data) => {
    await api("threads/" + thread + "/messages", "POST", { text: "Hi", ...data })
    await finish()
  }
  const counts = ({ activity, ...rest }) => rest
  const unread = async () => counts((await api()).unread)
  const none = { total: 0, threads: {}, replies: {} }
  assert.deepEqual(await unread(), none)
  await say("engineer")
  await say("engineer")
  await say("general")
  const parent = (await api("threads/engineer/messages")).messages[0].id
  await say("engineer", { parent_id: parent })
  // Both members of #general answer.
  const all = { total: 5, threads: { engineer: 2, general: 2 }, replies: { [parent]: 1 } }
  assert.deepEqual(await unread(), all)
  const before = writes()
  assert.deepEqual(counts(await api("state/unread")), all)
  assert.equal(writes(), before)

  // An empty body marks only the main conversation.
  const read = await api("threads/engineer/read", "POST")
  assert.deepEqual({ ...read, unread: counts(read.unread) }, { ok: true, unread: { total: 3, threads: { general: 2 }, replies: { [parent]: 1 } } })
  assert.deepEqual(await unread(), counts(read.unread))
  await api("threads/engineer/read", "POST", { parent_id: parent })
  assert.deepEqual(await unread(), { total: 2, threads: { general: 2 }, replies: {} })
  await api("threads/general/read", "POST", {})
  assert.deepEqual(await unread(), none)
  await rejects(/not found/, "threads/engineer/read", "POST", { parent_id: "missing" })

  await say("engineer")
  await say("engineer", { parent_id: parent })
  assert.equal((await unread()).total, 2)
  await api("bots/engineer", "DELETE")
  assert.deepEqual(await unread(), none)
  assert.deepEqual(db.get("unread"), {})
})

test("chat activity is working, then needs input, then done", async (t) => {
  let result = { status: "completed", report: "Done" }
  const { api, finish } = setup(t, () => result)
  const activity = async () => (await api("state/unread")).activity
  assert.deepEqual(await activity(), {})
  await api("threads/engineer/messages", "POST", { text: "Hi" })
  assert.deepEqual(await activity(), { engineer: "working" })
  result = { status: "needs_human", human_question: { question: "Which repo?" } }
  await finish()
  assert.deepEqual(await activity(), { engineer: "needs_input" })
  assert.deepEqual((await api()).unread.activity, { engineer: "needs_input" })
  result = { status: "completed", report: "Done" }
  await api("threads/engineer/messages", "POST", { text: "This one" })
  assert.deepEqual(await activity(), { engineer: "working" })
  await finish()
  assert.deepEqual(await activity(), { engineer: "done" })
})

test("errors and user messages are not unread", async (t) => {
  const { api, finish } = setup(t, () => ({ status: "failed", error: "Broken" }))
  await api("threads/chief/messages", "POST", { text: "Hi" })
  await finish()
  assert.equal((await api("threads/chief/messages")).messages.at(-1).sender_type, "system")
  assert.equal((await api()).unread.total, 0)
})

test("browser script parses and only looks up elements that exist", () => {
  const script = html.split("<script>").at(-1).split("</script>")[0]
  new Function(script)
  for (const id of ["aiKeysDialog", "language", "helpOpen", "settings", "live", "title"])
    assert.ok(html.includes('id="' + id + '"'), id)
})

test("web chat picks model and speed, defaulting to automatic", () => {
  assert.match(html, /id="pickOpen"[^>]*aria-haspopup="dialog"/)
  assert.match(html, /<dialog id="pickDialog"/)
  assert.match(html, /id="modelList" role="radiogroup"/)
  assert.match(html, /id="speedList" role="radiogroup"/)
  const script = html.split("<script>").at(-1).split("</script>")[0]
  const start = script.indexOf("const pickKey=")
  const code = script.slice(start, script.indexOf("function renderPicker"))
  const run = saved => new Function("deviceZone", "state", "localStorage", code + "\nreturn turn()")(
    () => "UTC", { user_id: "u", workspace_id: "w" }, { getItem: () => saved })
  assert.deepEqual(run(null), { timezone: "UTC" })
  assert.deepEqual(run('{"model":"auto","speed":""}'), { timezone: "UTC" })
  assert.deepEqual(run('{"model":"claude-haiku-5-5","speed":"fast"}'),
    { timezone: "UTC", model: "claude-haiku-5-5", speed_mode: "fast" })
})
