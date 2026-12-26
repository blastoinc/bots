import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)

const { App, API_VERSION } = await import("../src/app.ts")
const { gate } = await import("../src/auth.ts")
const { articles, retrieve } = await import("../src/help.ts")
const { catalogs } = await import("../src/i18n/messages.ts")

const env = { CORE_URL: "https://core.test", CORE_API_TOKEN: "test-help-token" }
const user = content => ({ role: "user", content })
const citation = ({ id, title, category }) => ({ id, title, category })

function setup(config = {}) {
  const db = new Map()
  db.put = db.set
  db.list = ({ prefix = "" } = {}) => [...db].filter(([key]) => key.startsWith(prefix))
  const app = new App(db, config, async () => {})
  async function api(path, body, headers = {}, status = 200) {
    const response = await app.fetch(new Request("https://local/api/" + path, {
      method: body === undefined ? "GET" : "POST", headers, body: JSON.stringify(body),
    }))
    assert.equal(response.status, status)
    return response.json()
  }
  return { db, api }
}

test("frozen Help has matching stable IDs and localized article fields", () => {
  const en = articles("en"), es = articles("es")
  assert.equal(new Set(en.map(a => a.id)).size, 7)
  assert.deepEqual(en.map(a => a.id), es.map(a => a.id))
  for (const [index, article] of en.entries()) {
    for (const key of ["title", "summary", "category", "body", "keywords"]) {
      assert.ok(article[key].length && es[index][key].length)
      assert.notDeepEqual(article[key], es[index][key])
    }
  }
})

test("BM25 folds accents, weights titles, filters common terms and bounds results", () => {
  const es = articles("es")
  assert.equal(retrieve(es, "¿Cómo puedo usar la sincronizacion?")[0].id, "shared-spaces")
  assert.equal(retrieve(articles("en"), "browser takeover")[0].id, "browser-control")
  assert.deepEqual(retrieve(es, "how do I como el y"), es.slice(0, 3))
  const docs = Array.from({ length: 10 }, (_, i) => ({
    id: String(i), title: i === 9 ? "query" : "title", summary: "", body: "query", keywords: [],
  }))
  assert.equal(retrieve(docs, "query")[0].id, "9")
  assert.equal(retrieve(docs, "query").length, 3)
  for (const doc of docs.slice(0, 7)) doc.body = "distinct"
  assert.equal(retrieve(docs, "distinct").length, 6)
})

test("Help requires authentication and advertises both capabilities", async () => {
  const { db, api } = setup()
  for (const [path, method] of [["docs", "GET"], ["ask", "POST"]]) {
    const response = await gate(new Request("https://local/api/help/" + path, { method }), db)
    assert.equal(response.status, 401)
  }
  for (const path of ["capabilities", "health"]) {
    const { capabilities } = await api(path)
    assert.equal(capabilities.in_app_docs, true)
    assert.equal(capabilities.help_assistant, true)
  }
})

test("docs negotiate explicit, saved, browser and default languages", async () => {
  const { db, api } = setup()
  const headers = { "Accept-Language": "fr, es-MX;q=0.8" }
  assert.equal((await api("help/docs")).language, "en")
  assert.equal((await api("help/docs", undefined, headers)).language, "es")
  db.set("preferred_language", "en")
  assert.equal((await api("help/docs", undefined, headers)).language, "en")
  const docs = await api("help/docs?lang=es")
  assert.deepEqual(docs, {
    ok: true, service: "bots", api_version: API_VERSION, language: "es", app_version: API_VERSION,
    categories: [...new Set(articles("es").map(a => a.category))], articles: articles("es"),
  })
})

test("delegates only sanitized turns and local sources with the workspace token", async t => {
  const { api, db } = setup(env)
  db.set("tenant/ada/default/team", { settings: { foreman_url: "https://ada.test", foreman_token: "ada-test" } })
  let request
  const question = "navegador"
  const docs = retrieve(articles("es"), question)
  t.mock.method(globalThis, "fetch", async (url, init) => {
    request = { url: String(url), method: init.method, token: init.headers.Authorization, body: JSON.parse(init.body) }
    return Response.json({ ok: true, data: { answer: "Abra el navegador.", ai_configured: true,
      provider: "local", model: "example", citations: [{ id: docs[0].id, title: "foreign" }, { id: "other" }] } })
  })
  const options = { language: "es", platform: "desktop", page: "help/assistant" }
  const answer = await api("help/ask", {
    ...options, product: "other", docs: ["foreign"], messages: [{ ...user(" navegador "), extra: true }],
  }, { "X-Blasto-User-Id": "ada" })
  assert.deepEqual(request, {
    url: "https://ada.test/api/help/ask", method: "POST", token: "Bearer ada-test",
    body: { product: "bots", messages: [user(question)], docs, ...options },
  })
  assert.deepEqual(answer, {
    ok: true, api_version: API_VERSION, language: "es", service: "bots", product: "bots",
    answer: "Abra el navegador.", ai_configured: true, provider: "local", model: "example",
    citations: [citation(docs[0])],
  })
})

test("disconnected, unconfigured and unreachable Core return the same local excerpts", async t => {
  const { api } = setup(env)
  const body = { language: "es", messages: [user("telemetria")] }
  const offline = await setup().api("help/ask", body)
  const docs = retrieve(articles("es"), "telemetria")
  assert.equal(offline.ai_configured, false)
  assert.equal(offline.provider, null)
  assert.equal(offline.model, null)
  assert.ok(offline.answer.startsWith(catalogs.es.helpFallback))
  assert.ok(offline.answer.includes(docs[0].body.split("\n")[0]))
  assert.deepEqual(offline.citations, docs.map(citation))
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ ai_configured: false, answer: "other" }))
  assert.deepEqual(await api("help/ask", body, { "X-Blasto-User-Id": "other" }), offline)
  assert.equal(mock.mock.callCount(), 0)
  assert.deepEqual(await api("help/ask", body), offline)
  mock.mock.mockImplementation(async () => { throw Error("private") })
  assert.deepEqual(await api("help/ask", body), offline)
  assert.equal(mock.mock.callCount(), 2)
})

test("ask validates bounds, roles, options and final user turn", async () => {
  const { api } = setup()
  for (const messages of [null, [], [null], [user(1)], [user("  ")], [user("x".repeat(4001))],
    Array(25).fill(user("x")), [{ role: "system", content: "x" }, user("x")],
    [user("x"), { role: "assistant", content: "x" }]]) {
    const result = await api("help/ask", { messages, language: "es" }, {}, 400)
    assert.equal(result.error, catalogs.es.helpInvalid)
  }
  for (const option of [{ platform: "invalid" }, { page: 1 }, { language: "fr" }])
    await api("help/ask", { messages: [user("x")], ...option }, {}, 400)
  await api("help/ask", { messages: Array(24).fill(user(" " + "x".repeat(4000))) })
})

test("Help session storage clears foreign histories on sign-in and sign-out", async () => {
  const { helpScript } = await import("../src/help_ui.ts")
  const key = "blasto.bots.help.ada/default"
  const storage = {
    [key]: "[]", "blasto.bots.help.other/default": "[]", unrelated: "keep",
    getItem(name) { return this[name] },
    removeItem(name) { delete this[name] },
  }
  const panel = { close() {}, replaceChildren() {} }
  const listeners = {}
  const center = new Function("$", "window", "sessionStorage", helpScript + "\nreturn helpCenter")(
    () => panel, { addEventListener(name, listener) { listeners[name] = listener } }, storage,
  )
  assert.equal(typeof listeners.hashchange, "function")
  center.identify({ user_id: "ada", workspace_id: "default" })
  assert.equal(storage[key], "[]")
  assert.equal(storage["blasto.bots.help.other/default"], undefined)
  center.identify(null)
  assert.equal(storage[key], undefined)
  assert.equal(storage.unrelated, "keep")
})
