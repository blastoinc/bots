import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { autoIcon, bubbleColors, contrast, dominantColor, promptIcon, uploadIcon } = await import("../src/icons.ts")
const { catalog, describe, modelName, voiceCatalog } = await import("../src/models.ts")
const { payload } = await import("../src/team.ts")
const { starters } = await import("../src/seed.ts")
const { html } = await import("../src/ui.ts")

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
    if (init.method !== "POST") return Response.json(job())
    tasks.push(JSON.parse(init.body))
    return Response.json({ task_ids: ["job"] })
  })
  const app = new App(db, bindings, async () => {})
  async function request(path, method = "GET", data) {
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
  assert.deepEqual([...new Set(catalog().map((m) => m.family))].sort(), ["Auto", "Claude", "GPT", "Gemini", "Grok"].sort())
  for (const m of [...catalog(["house-model"]), ...voiceCatalog("house-voice")]) assert.ok(m.model && m.family && m.speed)
  assert.equal(modelName(undefined), "auto")
  assert.throws(() => modelName("bad\nname"), /Invalid model/)

  const { api } = setup(t)
  await api("bots/chief", "PUT", { routing: { model: "house-model" } })
  const state = await api()
  assert.equal(state.models[0].model, "auto")
  assert.ok(state.models.some((m) => m.model === "house-model"))
  assert.equal(state.bots[0].active_model.model, "house-model")
})

test("chat model overrides reach Foreman while auto keeps the existing payload", async (t) => {
  let reported
  const { api, rejects, finish, tasks } = setup(t, () => ({ status: "completed", report: "Done", model: reported }))
  const path = "threads/engineer/messages"
  await api(path, "POST", { text: "Hi" })
  await finish()
  assert.deepEqual(Object.keys(tasks[0]).sort(), ["kind", "prompt", "title"])
  assert.deepEqual((await api(path)).messages.at(-1).meta, describe("auto"))

  const sent = await api(path, "POST", { text: "Hi", model: "claude-opus-5-6" })
  assert.deepEqual(sent.meta, describe("claude-opus-5-6"))
  await finish()
  assert.equal(tasks[1].model_override, "claude-opus-5-6")
  assert.deepEqual(tasks[1].routing, { model: "claude-opus-5-6" })
  assert.deepEqual((await api(path)).messages.at(-1).meta, describe("claude-opus-5-6"))

  reported = "gpt-5-codex"
  await api(path, "POST", { text: "Hi", model: "auto" })
  await finish()
  assert.equal(tasks[2].model_override, undefined)
  assert.deepEqual((await api(path)).messages.at(-1).meta, describe("gpt-5-codex"))
  await rejects(/Invalid model/, path, "POST", { text: "Hi", model: "bad name" })

  const [bot] = starters().bots
  bot.routing.provider = "claude"
  assert.equal(payload(bot, [bot], [], { model: "claude-opus-5-6" }).provider, "claude")
  assert.equal(payload(bot, [bot], [], { model: "gpt-5" }).provider, undefined)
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
  assert.deepEqual(tasks.map((x) => x.model_override), ["gpt-5", "gpt-5", undefined])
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

test("browser script parses and only looks up elements that exist", () => {
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1]
  new Function(script)
  for (const id of ["model", "modelInfo", "voice", "voiceBar", "voiceModel", "voiceInfo", "mic", "aloud", "avatar"])
    assert.ok(html.includes('id="' + id + '"'), id)
})
