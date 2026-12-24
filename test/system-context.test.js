import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { gate } = await import("../src/auth.ts")
const { html: renderHtml } = await import("../src/ui.ts")
const html = renderHtml("en")
const { formatSystemContextPrompt, extractAutoLearnedEntries } = await import("../src/system-context.ts")
const { parseAnswer, decision, exportWorksheetMarkdown } = await import("../src/worksheets.ts")
const path = "context/system"
const thread = "threads/chief/messages"
const version = "2026-12-22"

function setup(env = {}) {
  const data = new Map()
  const db = {
    get: k => structuredClone(data.get(k)),
    put: (k, v) => data.set(k, structuredClone(v)),
    delete: k => data.delete(k),
    list: ({ prefix, reverse, limit }) => {
      const rows = [...data].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? rows.reverse() : rows).slice(0, limit))
    },
  }
  const app = () => new App(db, env, async () => {})
  async function api(route = path, method = "GET", body, status = 200) {
    const res = await app().fetch(new Request("https://local/api/" + route, { method, body: JSON.stringify(body) }))
    const value = await res.json()
    assert.equal(res.status, status, JSON.stringify(value))
    if (route.startsWith(path) || route.startsWith("worksheets")) {
      assert.equal(value.api_version, version)
      assert.equal(value.ok, status === 200)
      if (!value.ok) {
        assert.match(value.error.code, /^[a-z_]+$/)
        assert.ok(value.error.message)
      }
    }
    return value
  }
  return { api, db, alarm: () => app().alarm() }
}

test("context defaults, normalized upsert, filters, edit, pin and forget persist across evictions", async () => {
  const { api, db } = setup()
  const start = await api()
  assert.equal(start.service, "bots")
  assert.ok(start.capabilities.includes("system_context"))
  assert.equal(start.revision, 0)
  assert.equal(db.get("system_context"), undefined)
  const entry = { id: "one", category: "preference", content: "Use   dark mode" }
  const first = await api(path + "/learn", "POST", { entry, entries: [{ ...entry, id: "another", content: " use DARK mode " }] })
  assert.equal(first.entries.length, 1)
  assert.equal(first.entries[0].id, "one")
  assert.equal(first.entries[0].version, 2)
  const edited = await api(path + "/one", "PATCH", { pinned: true, category: "goal", content: "Read more", confidence: 0.8 })
  assert.equal(edited.entry.version, 3)
  assert.ok(edited.entry.pinned)
  assert.deepEqual((await api(path + "?category=goal&q=READ")).entries, [edited.entry])
  assert.deepEqual((await api(path + "?category=interest")).entries, [])
  const removed = await api(path + "/one", "DELETE")
  assert.ok(removed.forgotten && !removed.entry.active && !removed.entry.pinned)
  assert.equal(removed.entry.version, 4)
  assert.equal(removed.revision, 4)
  assert.deepEqual((await api()).entries, [])
  assert.deepEqual((await api(path + "?include_forgotten=true")).entries, [removed.entry])
  await api(path + "/unknown", "DELETE", undefined, 404)
})

test("context preserves current and legacy mobile service IDs through sync", async () => {
  const ids = ["bots-mobile", "vibe-mobile", "bots-app", "vibe-app"]
  const { entries } = await setup().api(path + "/learn", "POST", {
    entries: ids.map(source_service => ({ source_service, content: source_service })),
  })
  const synced = await setup().api(path + "/sync", "POST", { entries })
  assert.deepEqual(synced.entries.map(entry => entry.source_service), ids)
})

test("validation is atomic and auth errors use the versioned envelope", async () => {
  const { api, db } = setup()
  await api(path + "/learn", "POST", { entries: [{ content: "OK" }, { content: "bad", confidence: 2 }] }, 400)
  await api(path + "/settings", "PUT", { core_url: "file:///tmp" }, 400)
  await api(path + "/sync", "POST", { entries: [{ content: "partial" }] }, 400)
  assert.equal((await api()).revision, 0)
  const denied = await gate(new Request("https://local/api/" + path), db)
  assert.equal(denied.status, 401)
  assert.deepEqual(await denied.json(), { ok: false, api_version: version, error: { code: "unauthorized", message: "Unauthorized" } })
})

test("settings stop automatic learning while explicit saves remain available", async () => {
  const { api } = setup()
  const settings = await api(path + "/settings", "PUT", { auto_learn: false, core_url: "https://core.test/", peers: { vibe_url: "https://vibe.test" } })
  assert.equal(settings.peers.core_url, "https://core.test")
  assert.equal(settings.peers.vibe_url, "https://vibe.test")
  const entry = { content: "Example" }
  const result = await api(path + "/learn", "POST", { entry })
  assert.ok(result.skipped)
  assert.equal(result.revision, settings.revision)
  await api(thread, "POST", { text: "I prefer tea." })
  assert.deepEqual((await api()).entries, [])
  assert.equal((await api(path + "/learn", "POST", { entry, explicit: true })).learned.length, 1)
})

test("sync both directions, reject stale resurrection and accept newer normalized tombstones", async () => {
  const a = setup().api, b = setup().api
  const { entries } = await a(path + "/learn", "POST", { entry: { content: "Use UTC", pinned: true } })
  await b(path + "/learn", "POST", { entry: { content: "Pilot" } })
  const result = await b(path + "/sync", "POST", { entries, source_service: "core" })
  assert.equal(result.merged_count, 1)
  assert.equal(result.delta.length, 2)
  assert.ok(result.entries[1].pinned)
  assert.equal((await a(path + "/sync", "POST", result)).merged_count, 1)
  const tombstone = (await a(path + "/" + entries[0].id, "DELETE")).entry
  const merged = await b(path + "/sync", "POST", { entries: [{ ...tombstone, id: "remote", content: "use utc" }] })
  assert.equal(merged.merged_count, 1)
  assert.equal((await b(path + "/sync", "POST", { entries })).merged_count, 0)
  assert.equal((await b()).entries.length, 1)
  assert.equal((await b(path + "?include_forgotten=true")).entries.length, 2)
})

test("manual sync contacts only configured peers and preserves concurrent edits", async t => {
  const { api } = setup()
  const remote = (await setup().api(path + "/learn", "POST", { entry: { content: "remote" } })).entries
  await api(path + "/settings", "PUT", { core_url: "https://core.test", vibe_url: "https://vibe.test", bots_url: "https://bots.test" })
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(url)
    assert.equal(JSON.parse(init.body).source_service, "bots")
    assert.equal(init.method, "POST")
    await api(path + "/learn", "POST", { entry: { content: "during sync" } })
    return Response.json({ ok: true, entries: remote })
  })
  const result = await api(path + "/sync", "POST", {})
  assert.deepEqual(result.failed_peers, [])
  assert.deepEqual(calls, ["https://core.test/api/context/system/sync", "https://vibe.test/api/context/system/sync"])
  assert.equal(result.entries.length, 2)
})

test("context sync uses the CORE binding only for the Core peer", async t => {
  const reply = () => Response.json({ ok: true, entries: [] })
  const publicFetch = t.mock.method(globalThis, "fetch", reply)
  const CORE = { fetch: t.mock.fn(reply) }
  const { api } = setup({ CORE })
  await api(path + "/settings", "PUT", { core_url: "https://core.test", vibe_url: "https://vibe.test" })
  assert.deepEqual((await api(path + "/sync", "POST", {})).failed_peers, [])
  assert.deepEqual(CORE.fetch.mock.calls.map(c => c.arguments[0].url), ["https://core.test/api/context/system/sync"])
  assert.deepEqual(publicFetch.mock.calls.map(c => c.arguments[0]), ["https://vibe.test/api/context/system/sync"])
})

test("prompt prioritizes pins, excludes archives, and extraction recognizes explicit statements", () => {
  const items = extractAutoLearnedEntries("I prefer tea. Always use UTC. My background is design. My goal is shipping. Remember that we ship Friday.", "msg")
  assert.deepEqual(items.map(x => x.category), ["preference", "convention", "background", "goal", "project_learning"])
  assert.ok(items.every(x => x.source_ref === "msg"))
  assert.deepEqual(extractAutoLearnedEntries("What do I prefer?", "msg"), [])
  const prompt = formatSystemContextPrompt([{ active: true, content: "tea" }, { active: true, pinned: true, content: "UTC" },
    { active: false, pinned: true, content: "archive" }], "tea")
  assert.ok(prompt.indexOf("UTC") < prompt.indexOf("tea"))
  assert.doesNotMatch(prompt, /archive/)
})

test("alarm injects context and presents structured or plain human questions", async t => {
  const { api, alarm, db } = setup({ FOREMAN_URL: "https://core.test" })
  const question = { question: "Which?", input_type: "multiselect", options: [{ value: "a", label: "Alpha" }], default_value: ["a"], allow_custom: true }
  let current = question, prompt
  t.mock.method(globalThis, "fetch", async (_, init) => {
    if (!init.body) return Response.json({ status: "needs_human", human_question: current })
    prompt = JSON.parse(init.body).prompt
    return Response.json({ task_ids: ["job"] })
  })
  await api(path + "/learn", "POST", { entry: { content: "Saved rule" } })
  await api(thread, "POST", { text: "I prefer tea." })
  assert.equal((await api()).entries[1].category, "preference")
  for (const q of [question, "Anything else?"]) {
    current = q
    await alarm()
    assert.match(prompt, /System Context.*Saved rule/s)
    const work = db.get("work/chief")
    db.put("work/chief", { ...work, due: 0 })
    await alarm()
    const msg = (await api(thread)).messages.at(-1)
    assert.deepEqual(msg.human_question, q === question ? q : { question: q, input_type: "text" })
    const reply = await api(thread, "POST", { answer: { selected: ["a"], custom: "b", note: "today" } })
    assert.equal(reply.text, "a, b, today")
  }
  assert.equal(decision(parseAnswer(["a", "b"])), "a, b")
  assert.equal(decision(parseAnswer("plain")), "plain")
})

test("worksheet defaults, draft, submit, markdown and durable decisions", async () => {
  const { api } = setup()
  const { worksheet: w } = await api("worksheets", "POST", { goal: "Ship" })
  assert.equal(w.kind, "worksheet")
  assert.equal(w.status, "draft")
  assert.deepEqual(w.answers.checks.value, ["test"])
  assert.equal(w.answers.release.value, "pilot")
  assert.deepEqual((await api("worksheets")).worksheets, [w])
  const url = "worksheets/" + w.id
  assert.deepEqual((await api(url)).worksheet, w)
  const draft = await api(url, "PATCH", { answers: { checks: { selected: ["demo"], note: "Friday" }, goal: "Launch" } })
  assert.equal(draft.worksheet.status, "in_progress")
  assert.equal((await api()).entries.length, 0)
  const { worksheet } = await api(url + "/submit", "POST", { answers: { release: { value: "full" } } })
  assert.equal(worksheet.status, "submitted")
  const { markdown } = await api(url + "?format=markdown")
  assert.equal(markdown, exportWorksheetMarkdown(worksheet))
  assert.match(markdown, /## Scope.*Launch.*Full release.*## Review.*User demo.*Friday/s)
  assert.equal((await api()).entries.length, 3)
  await api(url, "PATCH", { status: "submitted", answers: { release: "pilot" } })
  assert.equal((await api()).entries.length, 3)
  await api(url, "PATCH", { answers: { invalid: "x" } }, 400)
  await api("worksheets/missing", "GET", undefined, 404)
})

test("custom worksheet and disabled learning", async () => {
  const { api } = setup()
  await api(path + "/settings", "PUT", { auto_learn: false })
  const { worksheet } = await api("worksheets", "POST", { title: "Custom", sections: [
    { id: "s", title: "Design", questions: [{ id: "color", input_type: "text", prompt: "Color?" }] },
  ] })
  await api("worksheets/" + worksheet.id + "/submit", "POST", { answers: { color: "red" } })
  assert.deepEqual((await api()).entries, [])
})

test("browser script parses and exposes planning and context controls", () => {
  new Function(html.split("<script>").at(-1).split("</script>")[0])
  for (const label of ["System Context", "Planning Worksheets", "Export Markdown", "Submit &amp; Apply Decisions"])
    assert.ok(html.includes(label))
})

test("revision cursor returns changed entries including tombstones", async () => {
  const { api } = setup()
  const { revision } = await api(path + "/learn", "POST", {
    entries: [{ id: "a", content: "First" }, { id: "b", content: "Second" }],
  })
  const { entry } = await api(path + "/b", "DELETE")
  const result = await api(path + "/sync", "POST", { revision })
  assert.deepEqual(result.delta, [entry])
  assert.equal(result.entries.length, 2)
  assert.deepEqual((await api(path + "/sync", "POST", { revision: result.revision })).delta, [])
})

test("invalid worksheet selections leave defaults unchanged", async () => {
  const { api } = setup()
  const { worksheet } = await api("worksheets", "POST", { sections: [
    { id: "s", title: "Scope", questions: [{ id: "size", input_type: "select", prompt: "Size?",
      options: [{ value: "small", label: "Small", recommended: true }] }] },
  ] })
  const url = "worksheets/" + worksheet.id
  await api(url + "/submit", "POST", { answers: { size: "unknown" } }, 400)
  assert.deepEqual((await api(url)).worksheet, worksheet)
})

test("room turns retain each bot's question and original text", async t => {
  const { api, alarm, db } = setup({ FOREMAN_URL: "https://core.test" })
  let count = 0
  t.mock.method(globalThis, "fetch", async (url, init) => url.pathname === "/api/capabilities" ? Response.json({ capabilities: {} }) : init.body
    ? Response.json({ task_ids: ["job"] })
    : Response.json({ status: "needs_human", human_question: { question: "Question " + ++count, input_type: "select",
      options: [{ value: "yes", label: "Yes" }] } }))
  const room = "threads/general/messages"
  await api(room, "POST", { text: "Plan a launch" })
  for (let i = 0; i < 2; i++) {
    await alarm()
    db.put("work/general", { ...db.get("work/general"), due: 0 })
    await alarm()
  }
  const { messages } = await api(room)
  assert.deepEqual(messages.slice(1).map(m => m.human_question.question), ["Question 1", "Question 2"])
  assert.ok(messages.slice(1).every(m => m.text === m.human_question.question))
})
