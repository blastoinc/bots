import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"

register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { gate } = await import("../src/auth.ts")
const { outbox } = await import("../src/email.ts")
const { listWaitlist } = await import("../src/waitlist.ts")

function memory() {
  const map = new Map()
  return {
    map,
    get: key => structuredClone(map.get(key)),
    put(key, value) { map.set(key, structuredClone(value)) },
    delete(key) { return map.delete(key) },
    list({ prefix = "", reverse, limit } = {}) {
      const entries = [...map].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? entries.reverse() : entries).slice(0, limit))
    },
  }
}

// An entry as versions with a waitlist stored it.
let tick = 0
function store(db, { id, name, email, language = "en" }) {
  const at = new Date(Date.UTC(2026, 0, 1) + ++tick * 1000).toISOString()
  db.put("waitlist/" + id, { id, name, email, company: "", use_case: "", language, source: "bots", status: "pending", created_at: at, updated_at: at })
  db.put("waitlist-email/" + email, id)
}

function seed(db, count, status = "pending") {
  for (let i = 1; i <= count; i++) {
    const id = "req" + String(i).padStart(2, "0")
    store(db, { id, name: "Person " + i, email: "person" + i + "@example.com", language: i === 2 ? "es" : "en" })
    if (status !== "pending") {
      const row = db.get("waitlist/" + id)
      db.put("waitlist/" + id, { ...row, status })
    }
  }
}

function app(env = {}, db = memory()) {
  const workspace = new App(db, env, async () => {})
  async function api(path, method = "GET", data, headers = {}) {
    const res = await workspace.fetch(new Request("https://bots.example/api/" + path, {
      method, headers, body: data === undefined ? undefined : JSON.stringify(data),
    }))
    return { status: res.status, body: await res.json() }
  }
  return { api, db }
}

test("waitlist list paginates and stays compatible without page params", async () => {
  const db = memory()
  seed(db, 25)
  const { api } = app({}, db)
  const all = await api("waitlist")
  assert.equal(all.status, 200)
  assert.equal(all.body.requests.length, 25)
  assert.equal(all.body.total, 25)
  assert.equal(all.body.page, 1)
  assert.equal(all.body.has_next, false)
  assert.equal(all.body.has_prev, false)
  const first = await api("waitlist?page=1&limit=10")
  assert.equal(first.body.requests.length, 10)
  assert.equal(first.body.page_size, 10)
  assert.equal(first.body.total_pages, 3)
  assert.equal(first.body.has_next, true)
  assert.equal(first.body.has_prev, false)
  const last = await api("waitlist?page=3&limit=10")
  assert.equal(last.body.requests.length, 5)
  assert.equal(last.body.has_next, false)
  assert.equal(last.body.has_prev, true)
  const offset = listWaitlist(db, new URLSearchParams("offset=10&limit=10"))
  assert.equal(offset.requests.length, 10)
  assert.equal(offset.page, 2)
  const pending = await api("waitlist?status=pending&limit=5")
  assert.equal(pending.body.total, 25)
})

test("single approval emails the applicant and reports skipped or error delivery", async () => {
  const sent = []
  const db = memory()
  store(db, { id: "a1", name: "Ana", email: "ana@example.com", language: "en" })
  store(db, { id: "b2", name: "Beto", email: "beto@example.com", language: "es" })
  store(db, { id: "c3", name: "Cora", email: "cora@example.com" })
  const skipped = await app({}, db).api("waitlist/a1/approve", "POST", {})
  assert.equal(skipped.status, 200)
  assert.equal(skipped.body.request.status, "approved")
  assert.equal(skipped.body.email, "skipped")
  assert.equal(outbox.at(-1).to, "ana@example.com")
  assert.match(outbox.at(-1).text, /Sign in or get started at https:\/\/bots.example/)

  const mailed = app({ EMAIL: { async send(mail) { sent.push(mail) } } }, db)
  const delivered = await mailed.api("waitlist/b2/approve", "POST", {})
  assert.equal(delivered.body.email, "sent")
  assert.equal(sent[0].to, "beto@example.com")
  assert.match(sent[0].text, /Su solicitud de acceso a Blasto Bots fue aprobada/)
  assert.match(sent[0].text, /https:\/\/bots.example/)

  const failed = app({ EMAIL: { send() { throw Error("nope") } } }, db)
  const errored = await failed.api("waitlist/c3/approve", "POST", {})
  assert.equal(errored.status, 200)
  assert.equal(errored.body.request.status, "approved")
  assert.equal(errored.body.email, "error")

  const again = await mailed.api("waitlist/a1/approve", "POST", {})
  assert.equal(again.body.skipped, true)
  assert.equal((await mailed.api("waitlist/missing/approve", "POST", {})).status, 404)
})

test("bulk approval summarizes approved, skipped, failed and email results", async () => {
  const sent = []
  const db = memory()
  store(db, { id: "p1", name: "Pat", email: "pat@example.com" })
  store(db, { id: "p2", name: "Quin", email: "quin@example.com" })
  store(db, { id: "p3", name: "Rio", email: "rio@example.com" })
  const ready = app({ EMAIL: { async send(mail) { sent.push(mail) } } }, db)
  await ready.api("waitlist/p3/approve", "POST", {})
  sent.length = 0
  const bulk = await ready.api("waitlist/approve", "POST", { ids: ["p1", "p2", "p3", "missing", "p1"] })
  assert.equal(bulk.status, 200)
  assert.deepEqual(bulk.body.approved, ["p1", "p2"])
  assert.deepEqual(bulk.body.skipped, ["p3", "p1"])
  assert.deepEqual(bulk.body.failed, ["missing"])
  assert.equal(bulk.body.emails_sent, 2)
  assert.equal(bulk.body.email_errors, 0)
  assert.equal(sent.length, 2)
  assert.equal((await ready.api("waitlist/approve", "POST", { ids: [] })).status, 400)

  const quiet = memory()
  store(quiet, { id: "z1", name: "Zed", email: "zed@example.com" })
  const skipped = await app({}, quiet).api("waitlist/approve", "POST", { ids: ["z1"] })
  assert.deepEqual(skipped.body.approved, ["z1"])
  assert.equal(skipped.body.emails_sent, 0)
  assert.equal(skipped.body.email_errors, 0)

  const broken = memory()
  store(broken, { id: "e1", name: "Eli", email: "eli@example.com" })
  const errors = await app({ EMAIL: { send() { throw Error("fail") } } }, broken)
    .api("waitlist/approve", "POST", { ids: ["e1"] })
  assert.deepEqual(errors.body.approved, ["e1"])
  assert.equal(errors.body.email_errors, 1)
})

test("stored entries stay with the owner and the public waitlist is closed", async () => {
  const db = memory()
  store(db, { id: "t1", name: "Tenant", email: "tenant@example.com" })
  const tenant = await app({}, db).api("waitlist", "GET", undefined, {
    "X-Blasto-User-Id": "other", "X-Blasto-Workspace-Id": "default",
  })
  assert.equal(tenant.status, 403)

  const before = structuredClone([...db.map])
  const env = { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret", ADMIN_API_URL: "https://admin.example" }
  const send = (path, init) => gate(new Request("https://local" + path, init), db, async url => { throw Error("Unexpected request to " + url) }, env)
  assert.equal((await send("/api/waitlist")).status, 401)
  for (const path of ["/api/waitlist", "/api/v1/waitlist"]) for (const [language, text] of [["en", /Blasto is free/], ["es", /Blasto es gratis/]]) {
    const req = { method: "POST", headers: { "Accept-Language": language, Origin: "https://blasto.dev" },
      body: JSON.stringify({ name: "Ana", email: "ana@example.com" }) }
    const closed = await send(path, req)
    assert.equal(closed.status, 410)
    assert.equal(closed.headers.get("access-control-allow-origin"), "*")
    const { message, ...body } = await closed.json()
    assert.deepEqual(body, { ok: false, api_version: "1", error: "WAITLIST_CLOSED", locale: language })
    assert.match(message, text)
  }
  const unread = new Request("https://local/api/waitlist", { method: "POST", body: "private" })
  assert.equal((await gate(unread, db, fetch, env)).status, 410)
  assert.equal(unread.bodyUsed, false)
  const preflight = await send("/api/v1/waitlist", { method: "OPTIONS" })
  assert.deepEqual([preflight.status, preflight.headers.get("access-control-allow-headers")], [204, "Content-Type"])
  assert.deepEqual([...db.map], before)
})
