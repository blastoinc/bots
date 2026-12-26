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
  return { api, db, app, alarm: () => app().alarm() }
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

const legacyEntry = { id: "legacy", content: "Use UTC", category: "convention", source_service: "bots", source_ref: "",
  confidence: 1, pinned: false, active: true, version: 1, updated_at: "2026-12-01T00:00:00Z" }
const legacyStore = { auto_learn: true, peers: { core_url: "", vibe_url: "", bots_url: "" },
  entries: [legacyEntry], revision: 1, changes: { "id/legacy": 1 } }
const companyKey = "org/default/system_context_global"

test("legacy context reads as personal without rewriting storage and advertises the additive contract", async () => {
  const { api, db } = setup()
  db.put("system_context", legacyStore)
  const result = await api()
  assert.equal(result.scope, "user")
  assert.equal(result.can_edit_global, true)
  assert.equal(result.global_auto_learn, false)
  assert.equal(result.clear_epoch, 0)
  assert.equal(result.global_clear_epoch, 0)
  assert.deepEqual(result.entries, [{ ...legacyEntry, scope: "user", required: false, status: "approved", clear_epoch: 0 }])
  assert.deepEqual(result.peers, { ...legacyStore.peers, pulse_url: "", command_center_url: "" })
  for (const capability of ["context_global", "memory_clear", "memory_export", "memory_import", "clear_epoch"])
    assert.ok(result.capabilities.includes(capability))
  assert.deepEqual(db.get("system_context"), legacyStore)
  assert.equal(db.get(companyKey), undefined)
})

test("entry sources and optional fields are validated before saving", async () => {
  const { api } = setup()
  const services = ["core", "vibe", "bots", "vibe-mobile", "bots-mobile", "vibe-app", "bots-app",
    "pulse", "command-center", "pulse-mobile", "pulse-app", "command-center-mobile", "command-center-app",
    "core-desktop", "vibe-desktop", "bots-desktop", "pulse-desktop", "command-center-desktop"]
  const entries = services.map(source_service => ({ source_service, content: source_service }))
  const saved = await api(path + "/learn", "POST", { entries })
  assert.deepEqual(saved.learned.map(e => e.source_service), services)
  for (const fields of [{ source_service: "unknown" }, { scope: "team" }, { status: "pending" }, { required: "true" },
    { clear_epoch: -1 }, { clear_epoch: 0.5 }])
    await api(path + "/learn", "POST", { entry: { content: "Invalid", ...fields } }, 400)
  await api(path + "?scope=team", "GET", undefined, 400)
  await api(path + "/learn", "POST", { scope: "all", entry: { content: "Invalid" } }, 400)
  assert.equal((await api()).revision, saved.revision)
})

test("reserved context routes never target entries with the same IDs", async () => {
  const { api, db } = setup()
  const ids = ["learn", "settings", "sync", "clear", "export", "import", "global"]
  db.put("system_context", { ...legacyStore, entries: ids.map(id => ({ ...legacyEntry, id, content: id })) })
  for (const id of ids) {
    await api(path + "/" + id, "DELETE", undefined, 404)
    await api(path + "/" + id + "/pin", "POST", {}, 404)
  }
  await api(path + "/%63lear", "PATCH", { content: "Changed" }, 404)
  await api(path + "/import/preview", "POST", {}, 400)
  await api(path + "/import/commit", "POST", {}, 404)
  assert.deepEqual((await api()).entries.map(e => e.id), ids)
})

test("identical IDs and content stay independent across scoped edits, pins and filters", async () => {
  const { api, db } = setup()
  const entry = { id: "shared", content: "Use UTC", category: "convention", source_service: "pulse" }
  const [personal] = (await api(path + "/learn", "POST", { entry })).learned
  await api(path + "/learn", "POST", { scope: "global", required: true, entry })
  const pin = path + "/shared/pin?scope=global"
  const { entry: pinned } = await api(pin, "POST")
  assert.equal(pinned.pinned, true)
  assert.equal(pinned.required, true)
  assert.equal(pinned.scope, "global")
  assert.deepEqual(db.get(companyKey).entries, [pinned])
  assert.deepEqual((await api()).entries, [personal])
  const filter = path + "?scope=all&source_service=pulse&category=convention&q=utc"
  assert.deepEqual((await api(filter + "&pinned=true")).entries, [pinned])
  assert.deepEqual((await api(filter + "&pinned=false")).entries, [personal])
  assert.deepEqual((await api(path + "?scope=all&source_service=core")).entries, [])
  assert.equal((await api(pin, "POST", { pinned: false })).entry.pinned, false)
  const route = path + "/shared?scope=global"
  const changed = await api(route, "PATCH", { content: "Use ISO dates", required: false })
  assert.equal(changed.entry.required, false)
  assert.equal(changed.entry.content, "Use ISO dates")
  const removed = await api(route, "DELETE")
  assert.deepEqual((await api(path + "?scope=global&include_inactive=true")).entries, [removed.entry])
  assert.deepEqual((await api(path + "?scope=all")).entries, [personal])
  assert.equal((await api(path + "/shared/pin", "POST", {})).entry.pinned, true)
})

test("clear advances just one clock and versions active entries once, with explicit re-add and restore", async () => {
  const { api, db } = setup()
  await api(path + "/settings", "PUT", { global_auto_learn: true })
  const entry = { id: "shared", content: "Use UTC", category: "convention", pinned: true }
  await api(path + "/learn", "POST", { scope: "global", entry })
  await api(path + "/learn", "POST", { entries: [entry, { id: "other", content: "Pilot" }, { id: "old", content: "Old" }] })
  const { entry: old, revision } = await api(path + "/old", "DELETE")
  const globalBefore = db.get(companyKey)
  for (const body of [{}, { confirm: "clear" }]) {
    const failed = await api(path + "/clear", "POST", body, 400)
    assert.equal(failed.error.code, "confirmation_required")
  }
  const result = await api(path + "/clear", "POST", { confirm: "CLEAR" })
  assert.equal(result.cleared_count, 2)
  assert.equal(result.revision, revision + 2)
  assert.equal(result.clear_epoch, 1)
  assert.equal(result.global_clear_epoch, 0)
  assert.ok(Number.isFinite(Date.parse(result.cleared_at)))
  assert.deepEqual(db.get(companyKey), globalBefore)
  assert.deepEqual((await api()).entries, [])
  const all = (await api(path + "?include_inactive=true")).entries
  assert.deepEqual(all.find(e => e.id === "old"), old)
  for (const e of all.filter(e => e.id !== "old")) {
    assert.equal(e.updated_at, result.cleared_at)
    assert.equal(e.version, 2)
    assert.equal(e.clear_epoch, 1)
    assert.equal(e.active, false)
    assert.equal(e.pinned, false)
  }
  const copy = { ...entry, content: " use   UTC ", id: "different" }
  assert.deepEqual((await api(path + "/learn", "POST", { entry: copy })).learned, [])
  const [added] = (await api(path + "/learn", "POST", { entry: copy, explicit: true })).learned
  assert.equal(added.id, entry.id)
  assert.equal(added.version, 3)
  assert.equal(added.clear_epoch, 1)
  const restored = await api(path + "/other", "PATCH", { active: true })
  assert.equal(restored.entry.clear_epoch, 1)
  assert.equal(restored.entry.version, 3)

  const personalBefore = db.get("system_context")
  const global = await api(path + "/clear", "POST", { scope: "global", confirm: "CLEAR", disable_auto_learn: true })
  assert.equal(global.cleared_count, 1)
  assert.equal(global.global_clear_epoch, 1)
  assert.equal(global.global_auto_learn, false)
  assert.equal(global.cleared_at, result.cleared_at)
  assert.deepEqual(db.get("system_context"), personalBefore)
  const stored = db.get(companyKey)
  assert.equal(stored.revision, globalBefore.revision + 1)
  assert.equal(stored.entries[0].updated_at, global.global_cleared_at)
  assert.equal(stored.entries[0].active, false)
  assert.equal(stored.entries[0].pinned, false)
  const empty = await api(path + "/clear", "POST", { scope: "global", confirm: "CLEAR" })
  assert.equal(empty.global_clear_epoch, 2)
  assert.equal(empty.clear_epoch, 1)
  assert.equal(empty.cleared_count, 0)
  const [readded] = (await api(path + "/learn", "POST", { scope: "global", entry })).learned
  assert.equal(readded.version, 3)
  assert.equal(readded.clear_epoch, 2)
})

test("chat can suggest company conventions only after opt-in and approval controls member visibility", async () => {
  const { api, app } = setup()
  const suggestions = path + "?scope=global&include_suggested=true"
  await api(thread, "POST", { text: "We use meters." })
  assert.deepEqual((await api(suggestions)).entries, [])
  await api(path + "/settings", "PUT", { global_auto_learn: true })
  const headers = { "X-Blasto-User-Id": "another", "X-Blasto-Workspace-Id": "design" }
  const member = async (route, body) => {
    const response = await app().fetch(new Request("https://local/api/" + route, {
      headers, method: body ? "POST" : "GET", body: JSON.stringify(body),
    }))
    assert.equal(response.status, 200)
    return response.json()
  }
  await member(thread, { text: "I prefer tea. Always use UTC. We use Bearer example." })
  const pending = (await api(suggestions)).entries
  assert.deepEqual(pending.map(e => e.content), ["Always use UTC."])
  assert.equal(pending[0].status, "suggested")
  assert.equal(pending[0].required, false)
  assert.deepEqual((await api(path + "?scope=global")).entries, [])
  assert.deepEqual((await api(path + "/export?scope=global")).entries, [])
  assert.deepEqual((await member(suggestions)).entries, [])
  const approve = () => api(path + "/global/approve", "POST", { ids: [pending[0].id] })
  assert.equal((await approve()).approved_count, 1)
  assert.equal((await approve()).approved_count, 0)
  const { entries } = await member(path + "?scope=global")
  assert.equal(entries.length, 1)
  assert.equal(entries[0].id, pending[0].id)
  assert.equal(entries[0].status, "approved")
  assert.equal(entries[0].version, pending[0].version + 1)
  assert.equal("updated_by" in entries[0], false)
  assert.deepEqual((await api()).entries.map(e => e.content), ["We use meters."])
  const personal = (await member(path)).entries
  assert.ok(personal.some(e => e.content === "I prefer tea."))
  await api(path + "/clear", "POST", { scope: "global", confirm: "CLEAR" })
  assert.deepEqual((await member(path)).entries, personal)
  const automatic = await api(path + "/learn", "POST", { scope: "global", explicit: false,
    entry: { content: "Always use UTC.", category: "convention" } })
  assert.deepEqual(automatic.learned, [])
})

test("company writes reject secrets atomically and both export formats scrub personal data without changing it", async () => {
  const { api, app, db } = setup()
  const safe = { id: "standard", content: "Use UTC" }
  for (const fields of [{ content: "Bearer example" }, { content: "test@example.org" }, { content: "(202) 555-0100" },
    { source_ref: "ghp_example" }, { content: "4111 1111 1111 1111" }]) {
    const rejected = await api(path + "/learn", "POST", { scope: "global", entries: [safe, { ...safe, ...fields }] }, 400)
    assert.equal(rejected.error.code, "secret_detected")
    assert.ok(!JSON.stringify(rejected).includes(Object.values(fields)[0]))
  }
  assert.deepEqual((await api(path + "?scope=global")).entries, [])
  await api(path + "/learn", "POST", { scope: "global", entry: safe })
  const failed = await api(path + "/standard?scope=global", "PATCH", { content: "password=example" }, 400)
  assert.equal(failed.error.code, "secret_detected")
  const entry = { id: "private", content: "Keep this note, OTP: 123456 and 123-45-6789", source_ref: "sk-example123" }
  await api(path + "/learn", "POST", { entry })
  const before = db.get("system_context")
  const exported = await api(path + "/export")
  assert.equal(exported.entries.length, 1)
  assert.equal(exported.entries[0].source_ref, "[REDACTED]")
  const both = await api(path + "/export?scope=all&format=json")
  assert.deepEqual(both.entries.map(e => e.scope).sort(), ["global", "user"])
  const response = await app().fetch(new Request("https://local/api/" + path + "/export?scope=all&format=markdown"))
  assert.equal(response.status, 200)
  assert.match(response.headers.get("Content-Type"), /^text\/markdown/)
  for (const text of [JSON.stringify(both), await response.text()]) {
    assert.match(text, /Keep this note/)
    assert.match(text, /Use UTC/)
    assert.match(text, /\[REDACTED\]/)
    assert.doesNotMatch(text, /123456|123-45-6789|sk-example123|password=example/)
  }
  assert.deepEqual(db.get("system_context"), before)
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

test("sync compares versions before time and ties prefer forgotten, then pinned in both stores", async () => {
  const { api } = setup()
  const sync = data => api(path + "/sync", "POST", data)
  const live = { ...legacyEntry, version: 2 }
  const forgotten = { ...live, active: false, pinned: true }
  const later = { ...live, updated_at: "2026-12-02T00:00:00Z", pinned: true }
  const both = e => ({ entries: [e], global_entries: [{ ...e, scope: "global" }], org_id: "default" })
  assert.equal((await sync(both(later))).merged_count, 2)
  const deleted = await sync(both(forgotten))
  assert.equal(deleted.merged_count, 2)
  assert.ok([...deleted.entries, ...deleted.global_entries].every(e => !e.active && !e.pinned))
  assert.equal((await sync(both(later))).merged_count, 0)
  const restored = await sync(both({ ...live, version: 3 }))
  assert.equal(restored.merged_count, 2)
  assert.ok([...restored.entries, ...restored.global_entries].every(e => e.active && e.version === 3))
  assert.equal((await sync(both(later))).merged_count, 0)
  assert.equal((await sync(both({ ...live, version: 3, pinned: true }))).merged_count, 2)
  assert.equal((await sync(both({ ...live, version: 3 }))).merged_count, 0)
  assert.equal((await sync(both({ ...later, version: 3, pinned: false }))).merged_count, 2)
})

test("sync applies remote clear barriers to missing IDs and stale copies without affecting the other tier", async () => {
  const { api } = setup()
  const sync = data => api(path + "/sync", "POST", data)
  const cleared_at = "2026-12-10T00:00:00Z"
  await sync({ entries: [legacyEntry], global_entries: [legacyEntry] })
  const cleared = await sync({ clear_epoch: 1, cleared_at, entries: [] })
  assert.equal(cleared.clear_epoch, 1)
  assert.equal(cleared.entries[0].active, false)
  const unseen = { ...legacyEntry, id: "unseen", content: "Previously offline", pinned: true, updated_at: cleared_at }
  const stale = await sync({ entries: [unseen, { ...legacyEntry, version: 10 }] })
  assert.ok(stale.entries.every(e => !e.active && !e.pinned))
  assert.deepEqual((await api()).entries, [])
  assert.equal((await api(path + "?scope=global")).entries[0].active, true)
  const newer = { ...unseen, version: 2, updated_at: "2026-12-11T00:00:00Z" }
  assert.equal((await sync({ entries: [newer] })).entries.find(e => e.id === "unseen").active, true)
  await sync({ global_clear_epoch: 3, global_cleared_at: cleared_at })
  const result = await sync({ global_clear_epoch: 1, global_cleared_at: cleared_at, global_entries: [unseen] })
  assert.equal(result.global_clear_epoch, 3)
  assert.ok(result.global_entries.every(e => !e.active && !e.pinned))
  assert.deepEqual((await api(path + "?scope=all")).entries.map(e => e.id), ["unseen"])
})

test("invalid peer snapshots cannot partially change a store, advance a watermark or expose a secret", async () => {
  const { api, db } = setup()
  for (const invalid of [
    { entries: [{ ...legacyEntry, source_service: "not-a-peer" }] }, { source_service: "unknown" },
    { scope: "user", entries: [{ ...legacyEntry, scope: "global" }] }, { global_entries: [{ ...legacyEntry, scope: "user" }] },
    { clear_epoch: 1 }, { clear_epoch: -1 }, { global_clear_epoch: 1, global_cleared_at: "invalid" },
    { entries: [legacyEntry], global_entries: [{ ...legacyEntry, source_ref: "token: sample" }] },
  ]) {
    const failure = await api(path + "/sync", "POST", invalid, 400)
    if (invalid.global_entries?.[0].source_ref) assert.equal(failure.error.code, "secret_detected")
    assert.ok(!JSON.stringify(failure).includes("sample"))
  }
  assert.equal(db.get("system_context"), undefined)
  assert.equal(db.get(companyKey), undefined)
})

async function throughGate(instance, body, token, route = path + "/sync", headers = {}) {
  const req = new Request("https://bots.test/api/" + route, {
    method: "POST", body: JSON.stringify(body), headers: { Authorization: "Bearer " + token, ...headers },
  })
  const admitted = await gate(req, instance.db)
  return admitted instanceof Response ? admitted : instance.app().fetch(admitted ?? req)
}

test("peer credentials are opaque, removable, restricted to sync and scoped to one organization", async () => {
  const target = setup(), { api } = target
  const secret = "example-peer-credential"
  const saved = await api(path + "/settings", "PUT", {
    peers: { core_url: "https://core.test", pulse_url: "https://pulse.test/" }, peer_tokens: { core_token: secret },
  })
  const updated = await api(path + "/settings", "PUT", {
    peers: { command_center_url: "https://cc.test" }, peer_tokens: { command_center_token: "example-second" },
  })
  assert.deepEqual(updated.peer_auth, { core: true, vibe: false, bots: false, pulse: false, command_center: true })
  assert.equal(updated.peers.pulse_url, "https://pulse.test")
  assert.equal(updated.peers.core_url, "https://core.test")
  for (const response of [saved, updated, await api(), await api(path + "/export?scope=all")])
    assert.doesNotMatch(JSON.stringify(response), /example-peer-credential|example-second|peer_tokens/)
  const request = data => throughGate(target, data, secret)
  assert.equal((await throughGate(target, {}, "wrong")).status, 401)
  assert.equal((await throughGate(target, {}, secret, path + "/learn")).status, 401)
  const noUser = await request({ entries: [legacyEntry], owner: true })
  assert.equal(noUser.status, 400)
  assert.equal((await noUser.json()).error.code, "user_required")
  assert.equal((await request({ user_ref: "../owner", entries: [legacyEntry] })).status, 400)
  for (const org_id of [undefined, "unrelated"]) {
    const denied = await request({ org_id, global_entries: [legacyEntry] })
    assert.equal(denied.status, 403)
    assert.equal((await denied.json()).error.code, "forbidden")
  }
  const accepted = await request({ org_id: "default", global_entries: [
    { ...legacyEntry, scope: "global", updated_by: "forged", org_id: "forged" },
  ] })
  assert.equal(accepted.status, 200)
  const [entry] = (await api(path + "?scope=global")).entries
  assert.equal(entry.org_id, "default")
  assert.equal(entry.updated_by, "peer:core")
  assert.deepEqual((await api()).entries, [])
  const removed = await api(path + "/settings", "PUT", { peer_tokens: { core_token: "" } })
  assert.equal(removed.peer_auth.core, false)
  assert.equal(removed.peer_auth.command_center, true)
  assert.equal((await request({ user_ref: "jules" })).status, 401)
})

test("authenticated public sync keeps workspace users separate and pushes only the cleared tier", async t => {
  const first = setup(), second = setup()
  const token = "example-peer-pair"
  await first.api(path + "/settings", "PUT", { peers: { pulse_url: "https://pulse.test" }, peer_tokens: { pulse_token: token } })
  await second.api(path + "/settings", "PUT", { peer_tokens: { bots_token: token } })
  const snapshots = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://pulse.test/api/context/system/sync")
    assert.equal(init.redirect, "error")
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer " + token)
    const snapshot = JSON.parse(init.body)
    snapshots.push(snapshot)
    return throughGate(second, snapshot, token, path + "/sync", { "X-Blasto-User-Id": "spoof",
      "X-Blasto-Workspace-Id": new Headers(init.headers).get("X-Blasto-Workspace-Id") ?? "default" })
  })
  const asUser = async (instance, suffix, body) => {
    const res = await instance.app().fetch(new Request("https://local/api/" + path + suffix, {
      headers: { "X-Blasto-User-Id": "jules", "X-Blasto-Workspace-Id": "named" }, method: body ? "POST" : "GET", body: JSON.stringify(body),
    }))
    const data = await res.json()
    assert.equal(res.status, 200, JSON.stringify(data))
    return data
  }
  await first.api(path + "/learn", "POST", { scope: "global", entry: { content: "Shared note" } })
  await second.api(path + "/learn", "POST", { entry: { content: "Other owner's note" } })
  await asUser(first, "/learn", { entry: { content: "Only Jules" } })
  await asUser(second, "/learn", { entry: { content: "Remote Jules" } })
  const result = await asUser(first, "/sync", { user_ref: "spoof" })
  assert.deepEqual(result.peer_status, { pulse_url: "ok" })
  assert.equal(snapshots[0].user_ref, "jules")
  assert.equal(snapshots[0].global_entries, undefined)
  assert.equal("required" in snapshots[0].entries[0], false)
  assert.equal(second.db.get("tenant/jules/default/system_context"), undefined)
  assert.deepEqual(result.entries.map(e => e.content).sort(), ["Only Jules", "Remote Jules"])
  assert.deepEqual((await asUser(second, "", undefined)).entries.map(e => e.content).sort(), ["Only Jules", "Remote Jules"])
  assert.deepEqual((await second.api()).entries.map(e => e.content), ["Other owner's note"])
  const global = await first.api(path + "/sync", "POST", { scope: "global" })
  assert.deepEqual(global.failed_peers, [])
  assert.equal(snapshots[1].org_id, "default")
  assert.equal(snapshots[1].entries, undefined)
  assert.equal((await asUser(second, "?scope=global")).entries[0].content, "Shared note")
  const cleared = await asUser(first, "/clear", { confirm: "CLEAR" })
  assert.deepEqual(cleared.peer_status, { pulse_url: "ok" })
  assert.equal(snapshots[2].global_entries, undefined)
  assert.equal(snapshots[2].clear_epoch, 1)
  assert.deepEqual((await asUser(second, "")).entries, [])
  await asUser(first, "/sync", {})
  assert.deepEqual((await asUser(first, "")).entries, [])
  const restored = await asUser(first, "/learn", { entry: { content: "Only Jules" }, explicit: true })
  assert.equal(restored.learned[0].version, 3)
  await asUser(first, "/sync", {})
  assert.deepEqual((await asUser(second, "")).entries.map(e => e.content), ["Only Jules"])
  const sharedClear = await first.api(path + "/clear", "POST", { scope: "global", confirm: "CLEAR" })
  assert.deepEqual(sharedClear.peer_status, { pulse_url: "ok" })
  assert.equal(snapshots.at(-1).global_clear_epoch, 1)
  assert.equal(snapshots.at(-1).entries, undefined)
  assert.deepEqual((await second.api(path + "?scope=global")).entries, [])
  assert.deepEqual((await asUser(second, "")).entries.map(e => e.content), ["Only Jules"])
})

test("legacy peers receive a personal entries array and report missing company support separately from failures", async t => {
  const { api } = setup()
  await api(path + "/settings", "PUT", { peers: { core_url: "https://legacy.test", command_center_url: "https://cc.test" },
    peer_tokens: { core_token: "legacy-test", command_center_token: "cc-test" } })
  await api(path + "/learn", "POST", { scope: "global", entry: { content: "Company" } })
  await api(path + "/learn", "POST", { entry: { content: "Personal" } })
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.startsWith("https://cc.test")) throw Error("unavailable")
    const data = JSON.parse(init.body)
    assert.equal(data.user_ref, "owner")
    assert.deepEqual(data.entries.map(e => e.content), ["Personal"])
    assert.deepEqual(data.global_entries.map(e => e.content), ["Company"])
    return Response.json({ ok: true, entries: [legacyEntry] })
  })
  const synced = await api(path + "/sync", "POST", { scope: "all" })
  assert.deepEqual(synced.failed_peers, ["command_center_url"])
  assert.deepEqual(synced.peer_status, { core_url: "unsupported", command_center_url: "failed" })
  assert.deepEqual(synced.unsupported_scopes, ["global"])
  assert.equal(synced.entries.length, 2)
})

test("a service snapshot uses normalized defaults, scoped entries and the installation owner reference", async () => {
  const target = setup()
  target.db.put("owner", { username: "installer" })
  await target.api(path + "/settings", "PUT", { peer_tokens: { core_token: "example-pair" } })
  await target.api(path + "/learn", "POST", { scope: "global", required: true, entry: legacyEntry })
  const response = await throughGate(target, { org_id: "default", user_ref: "owner", entries: [
    legacyEntry, { ...legacyEntry, version: 2, scope: "global" },
  ] }, "example-pair")
  assert.equal(response.status, 200)
  const sync = await response.json()
  assert.equal(sync.user_ref, "owner")
  assert.equal(sync.scope, "all")
  assert.equal(sync.entries[0].scope, "user")
  assert.equal("required" in sync.entries[0], false)
  assert.equal("updated_by" in sync.global_entries[0], false)
  assert.equal(sync.global_entries[0].required, false)
  assert.equal((await target.api()).entries[0].id, "legacy")
  const cleared_at = "2026-12-10T00:00:00Z"
  const barrier = await throughGate(target, { user_ref: "owner", entries: [
    { ...legacyEntry, active: false, version: 2, updated_at: cleared_at, clear_epoch: 1 },
  ], clear_epoch: 1, cleared_at }, "example-pair")
  const result = await barrier.json()
  assert.equal(result.merged_count, 1)
  assert.equal(result.entries[0].clear_epoch, 1)
  assert.equal(result.entries[0].version, 2)
  assert.equal(result.entries[0].active, false)
})

test("peer replies without the correct user or organization never change local memory", async t => {
  const target = setup()
  await target.api(path + "/settings", "PUT", { peers: { core_url: "https://core.test" }, peer_tokens: { core_token: "example" } })
  let data = {}
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, entries: [legacyEntry], ...data }))
  for (const user_ref of [undefined, "another"]) {
    data = { user_ref }
    const response = await target.app().fetch(new Request("https://bots.test/api/" + path + "/sync", {
      headers: { "X-Blasto-User-Id": "member" }, method: "POST", body: "{}",
    }))
    const result = await response.json()
    assert.deepEqual(result.entries, [])
    assert.deepEqual(result.failed_peers, ["core_url"])
  }
  data = { org_id: "other", global_entries: [legacyEntry] }
  const result = await target.api(path + "/sync", "POST", { scope: "all" })
  assert.deepEqual(result.failed_peers, ["core_url"])
  assert.deepEqual((await target.api(path + "?scope=all")).entries, [])
})

test("old clients sync only personal memory and Core credentials stay bound to the configured issuer", async t => {
  const issuer = "https://core.test"
  const { api } = setup({ CORE_SSO_URL: issuer + "/", CORE_API_TOKEN: "issued-example" })
  await api(path + "/settings", "PUT", { peers: { core_url: issuer }, peer_tokens: { core_token: "manual-example" } })
  await api(path + "/learn", "POST", { scope: "global", entry: { content: "Company note" } })
  const calls = []
  t.mock.method(globalThis, "fetch", async (_, init) => {
    calls.push([new Headers(init.headers).get("Authorization"), JSON.parse(init.body)])
    return Response.json({ ok: true, entries: [] })
  })
  const sync = await api(path + "/sync", "POST", {})
  assert.equal(sync.scope, "user")
  assert.equal(sync.global_entries, undefined)
  assert.equal(calls[0][0], "Bearer issued-example")
  assert.equal(calls[0][1].global_entries, undefined)
  await api(path + "/settings", "PUT", { core_url: "https://another.test" })
  await api(path + "/sync", "POST", {})
  assert.equal(calls[1][0], "Bearer manual-example")
})

test("automatic repeats cannot save a cleared phrase under another existing ID", async () => {
  const { api } = setup()
  await api(path + "/learn", "POST", { entry: { id: "forgotten", content: "Old note" } })
  await api(path + "/clear", "POST", { confirm: "CLEAR" })
  await api(path + "/learn", "POST", { entry: { id: "second", content: "Keep this" } })
  await api(path + "/learn", "POST", { entry: { id: "second", content: " OLD  note " } })
  assert.deepEqual((await api()).entries.map(e => e.content), ["Keep this"])
})

const previewPath = path + "/import/preview"
const commitPath = path + "/import/commit"

test("import is an explicit review, keeps settings unchanged and consumes only valid previews once", async () => {
  const { api, db } = setup()
  const config = { auto_learn: false, peers: { vibe_url: "https://peer.test" }, peer_tokens: { vibe_token: "test-only" } }
  await api(path + "/settings", "PUT", config)
  const before = await api()
  const override = { peers: { vibe_url: "https://ignored.test" }, peer_tokens: { vibe_token: "ignored" }, auto_learn: true }
  const preview = await api(previewPath, "POST", { source: "chatgpt", ...override,
    text: "1. My name is Sam\n- I love tea\n• Always use UTC\nBrief answers\nMy goal is to publish\nOK" })
  assert.equal(preview.source, "chatgpt")
  assert.equal(preview.format_detected, "chatgpt_memory")
  assert.match(preview.preview_id, /^imp_/)
  assert.equal(preview.scope, "user")
  assert.equal(preview.counts.new, 5)
  assert.equal(preview.counts.skipped, 1)
  assert.deepEqual(preview.items.map(e => e.category), ["background", "interest", "convention", "preference", "goal"])
  assert.ok(preview.items.every((e, i) => e.index === i && e.selected && e.status === "new"))
  assert.ok(preview.items[3].confidence < preview.items[0].confidence)
  assert.deepEqual(await api(), before)
  const id = { preview_id: preview.preview_id }
  for (const items of [[{ index: 0 }, { index: 5 }], [{ candidate_id: "fake" }], [0, 0],
    [{ index: 1, candidate_id: "c1" }], [{ index: 0, category: "unsupported" }]]) {
    await api(commitPath, "POST", { ...id, items }, 400)
    assert.deepEqual(await api(), before)
  }
  const result = await api(commitPath, "POST", { ...id, sync: false, ...override, items: [
    { candidate_id: "c1", content: "Read more books", category: "goal", id: "forged", source_service: "core" },
    { index: 1, selected: false }, { index: 2, selected: true },
  ] })
  assert.equal(result.imported_count, 2)
  assert.equal(result.skipped_count, 1)
  assert.equal(result.merged_count, 0)
  assert.deepEqual(result.peers, {})
  const after = await api()
  assert.equal(after.revision, before.revision + 2)
  assert.equal(after.auto_learn, false)
  assert.deepEqual(after.peers, before.peers)
  assert.equal(db.get("org/default/system_context_peer_tokens").vibe_token, "test-only")
  assert.deepEqual(after.entries.map(e => [e.content, e.category]), [["Read more books", "goal"], ["Always use UTC", "convention"]])
  assert.ok(after.entries.every(e => e.source_service === "bots" && e.id !== "forged" &&
    e.source_ref === "import:chatgpt:" + id.preview_id && e.status === "approved"))
  await api(commitPath, "POST", { ...id, items: [1] }, 404)
  assert.deepEqual(db.list({ prefix: "memory_import_" }), [])
})

test("imports compare normalized content only within the target tier and revive cleared entries by explicit choice", async () => {
  const { api } = setup()
  const draft = { explicit: true, entry: { category: "convention", content: "We use UTC" } }
  const [original] = (await api(path + "/learn", "POST", draft)).learned
  const same = { text: "we use   utc" }
  assert.equal((await api(previewPath, "POST", { ...same, scope: "global" })).items[0].status, "new")
  const duplicate = await api(previewPath, "POST", same)
  assert.equal(duplicate.counts.duplicate, 1)
  assert.equal(duplicate.items[0].selected, false)
  assert.equal(duplicate.items[0].duplicate_of, original.id)
  const merged = await api(commitPath, "POST", { preview_id: duplicate.preview_id, items: [0] })
  assert.equal(merged.merged_count, 1)
  assert.equal((await api()).entries.length, 1)
  await api(path + "/clear", "POST", { confirm: "CLEAR" })
  const tombstone = (await api(path + "?include_forgotten=true")).entries[0]
  const forgotten = await api(previewPath, "POST", same)
  assert.equal(forgotten.items[0].status, "forgotten_before")
  assert.equal(forgotten.candidates[0].status, "previously_forgotten")
  assert.equal(forgotten.items[0].selected, false)
  assert.equal(forgotten.counts.forgotten_before, 1)
  await api(commitPath, "POST", { preview_id: forgotten.preview_id, items: [{ candidate_id: "c1" }] })
  const [saved] = (await api()).entries
  assert.equal(saved.version, tombstone.version + 1)
  assert.equal(saved.clear_epoch, tombstone.clear_epoch)
  assert.equal(saved.id, original.id)
  assert.equal(saved.active, true)
})

test("previews, storage and committed edits never retain credentials or Company contact details", async () => {
  const { api, db } = setup()
  const scope = "global"
  const text = ["A shared rule password=synthetic", "-----BEGIN PRIVATE KEY-----\nkey material\n-----END PRIVATE KEY-----",
    "123-45-6789", "4111 1111 1111 1111", "Email sam@example.test", "+1 (202) 555-0137", "Keep meetings short"].join("\n")
  const { preview_id, items, counts } = await api(previewPath, "POST", { text, scope })
  assert.equal(counts.dropped_secret, 3)
  assert.equal(counts.secret_removed, 3)
  assert.ok(items.slice(1, 4).every(e => e.status === "dropped_secret" && !e.selected))
  assert.ok(items.slice(4, 6).every(e => e.status === "secret_removed" && !e.selected))
  assert.equal(items[6].selected, true)
  assert.equal(db.get(companyKey), undefined)
  const sensitive = /synthetic|key material|123-45|4111|example\.test|555-0137|editedsecret|123456789/
  assert.doesNotMatch(JSON.stringify([items, db.list({ prefix: "" })]), sensitive)
  const result = await api(commitPath, "POST", { scope, preview_id, items: [
    { index: 0 }, { index: 1, selected: true, content: "Attempted override" },
    { index: 4, content: "Use the directory sam@example.test" }, { index: 5, content: "routing: 123456789" },
    { index: 6, content: "Meet weekly with Bearer editedsecret", required: true, updated_by: "fake" },
  ] })
  assert.equal(result.imported_count, 3)
  assert.equal(result.skipped_count, 2)
  const saved = (await api(path + "?scope=global")).entries
  assert.deepEqual(saved.map(e => e.content), ["A shared rule [REDACTED]", "Use the directory [REDACTED]", "Meet weekly with [REDACTED]"])
  assert.ok(saved.every(e => e.status === "approved" && e.updated_by !== "fake" && !e.required))
  assert.doesNotMatch(JSON.stringify(db.list({ prefix: "" })), sensitive)
  assert.deepEqual((await api()).entries, [])
  const personal = await api(previewPath, "POST", { text: "sam@example.test" })
  assert.equal(personal.items[0].status, "new")
})

test("previews are isolated by workspace and expire at exactly 30 minutes, including abandoned imports", async t => {
  const { app, db, alarm } = setup()
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const send = async (route, body, user = "sam", workspace = "design", status = 200) => {
    const res = await app().fetch(new Request("https://local/api/" + route, { method: "POST", body: JSON.stringify(body),
      headers: { "X-Blasto-User-Id": user, "X-Blasto-Workspace-Id": workspace } }))
    assert.equal(res.status, status)
    const json = await res.json()
    if (status === 404) assert.equal(json.error.code, "not_found")
    return json
  }
  const { preview_id, expires_at } = await send(previewPath, { text: "Keep this private" })
  assert.equal(Date.parse(expires_at), now + 1800000)
  const body = { preview_id, items: [0] }
  await send(commitPath, body, "sam", "other", 404)
  await send(commitPath, body, "another", "design", 404)
  await send(previewPath, { text: "Abandoned" }, "another")
  await send(previewPath, { text: "Company", scope: "global" }, "sam", "design", 403)
  await send(commitPath, { ...body, scope: "global" }, "sam", "design", 403)
  now += 1799999
  await alarm()
  assert.equal(db.list({ prefix: "memory_import_expiry/" }).length, 2)
  now++
  await send(commitPath, body, "sam", "design", 404)
  await alarm()
  assert.deepEqual(db.list({ prefix: "tenant/" }), [])
  assert.deepEqual(db.list({ prefix: "memory_import_expiry/" }), [])
})

test("private key material split across JSON rows and later edits never becomes a memory", async () => {
  const { api, db } = setup()
  const block = ["-----BEGIN PRIVATE KEY-----", "SyntheticKeyMaterial", "-----END PRIVATE KEY-----"]
  const text = JSON.stringify([...block, "I prefer tea", "I love cats", "I work as a teacher", "Always use UTC"])
  const preview = await api(previewPath, "POST", { text })
  assert.doesNotMatch(JSON.stringify([preview, db.list({ prefix: "" })]), /SyntheticKeyMaterial/)
  const selected = preview.items.filter(e => e.selected)
  assert.equal(selected.length, 4)
  const items = selected.map(({ index }, i) => ({ index, content: block[i] }))
  const result = await api(commitPath, "POST", { preview_id: preview.preview_id, items })
  assert.equal(result.imported_count, 1)
  assert.deepEqual((await api()).entries.map(e => e.content), ["Always use UTC"])
})

test("member imports of a Blasto export preserve pins and categories without copying identity, settings or company scope", async () => {
  const { api, app } = setup()
  assert.equal((await api()).multi_user, false)
  await api(path + "/learn", "POST", { scope: "global", entry: { content: "Publish promptly", pinned: true, category: "goal" } })
  const source = await api(path + "/export?scope=global")
  const call = async (suffix, body) => (await app().fetch(new Request("https://local/api/" + path + suffix, {
    headers: { "X-Blasto-User-Id": "member" }, method: body ? "POST" : "GET", body: JSON.stringify(body) }))).json()
  const preview = await call("/import/preview", { text: JSON.stringify(source) })
  assert.equal(preview.format_detected, "blasto")
  assert.equal(preview.items[0].note, "company_to_personal")
  assert.equal(preview.items[0].selected, true)
  await call("/import/commit", { preview_id: preview.preview_id, items: [0] })
  const personal = await call("")
  assert.equal(personal.multi_user, true)
  assert.equal(personal.entries[0].scope, "user")
  assert.equal(personal.entries[0].category, "goal")
  assert.equal(personal.entries[0].pinned, true)
  assert.notEqual(personal.entries[0].id, source.entries[0].id)
  assert.equal((await api()).multi_user, true)
  assert.deepEqual((await api()).entries, [])
  assert.deepEqual((await api(path + "?scope=global")).entries, source.entries)
})

test("multipart preview accepts ZIP conversations and filters by speaker and phrase, with localized upload errors", async () => {
  const { zip } = await import("./support/zip.mjs")
  const { app, db } = setup()
  const upload = async (name, bytes, status = 200) => {
    const body = new FormData()
    body.set("file", new File([bytes], name))
    body.set("scope", "user")
    const result = await app().fetch(new Request("https://local/api/" + previewPath, {
      method: "POST", headers: { "Accept-Language": "es" }, body }))
    assert.equal(result.status, status)
    return result.json()
  }
  const part = (role, text) => ({ message: { author: { role }, content: { parts: [text] } } })
  const data = JSON.stringify([{ mapping: { a: part("assistant", "I prefer noise."),
    b: part("user", "Hello. I work as a teacher. Remember that I prefer silence.") } }])
  const preview = await upload("backup.zip", zip([{ name: "conversations.json", data }, { name: "ignored.txt", data }]))
  assert.equal(preview.format_detected, "chatgpt_export")
  assert.deepEqual(preview.items.map(e => e.content), ["I work as a teacher.", "I prefer silence."])
  assert.deepEqual(preview.items.map(e => e.category), ["background", "preference"])
  assert.doesNotMatch(JSON.stringify(db.list({ prefix: "" })), /noise|Hello|ignored/)
  await upload("bad.zip", zip([{ name: "../conversations.json", data }]), 400)
  const large = await upload("bad.zip", zip([{ name: "conversations.json", data, size: 52428801 }]), 413)
  assert.equal(large.error.code, "import_too_large")
  assert.match(large.error.message, /archivo/i)
})

test("multiple workspaces and bots alone keep the panel solo until another person participates", async () => {
  const { api, db } = setup()
  db.put("tenant/default/design/team", {})
  const people = [{ kind: "human", id: "default" }, { kind: "bot", id: "chief" }]
  db.put("space/planning", { participants: people })
  assert.equal((await api()).multi_user, false)
  db.put("space/planning", { participants: [...people, { kind: "human", id: "ana" }] })
  assert.equal((await api()).multi_user, true)
  db.delete("space/planning")
  db.put("project/launch", { shares: [{ user_id: "ana" }] })
  assert.equal((await api()).multi_user, true)
})

test("company import classifies team guidelines and shared goals and shortens only after scrubbing", async () => {
  const { api } = setup()
  const scope = "global"
  const text = ["Our team signs off each release", "Shared goal for next quarter", "x".repeat(494) + " sk-syntheticvalue",
    "a".repeat(600)].join("\n")
  const preview = await api(previewPath, "POST", { scope, format: "text", text })
  assert.deepEqual(preview.items.map(e => e.category), ["convention", "goal", "preference", "preference"])
  assert.equal(preview.items[2].status, "secret_removed")
  assert.ok(preview.items[2].content.endsWith("[REDACTED]"))
  assert.doesNotMatch(preview.items[2].content, /sk-/)
  assert.equal(preview.items[3].content.length, 500)
  const result = await api(commitPath, "POST", { scope, preview_id: preview.preview_id, selected_indices: [1, 3] })
  assert.equal(result.imported_count, 2)
  assert.deepEqual((await api(path + "?scope=global")).entries.map(e => e.category), ["goal", "preference"])
})
