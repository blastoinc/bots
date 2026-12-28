import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { catalogs: { en, es } } = await import("../src/i18n/messages.ts")

const chief = "threads/chief/messages"
const numbers = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i))
const texts = answer => answer.messages.map(m => m.text)

/** A workspace without Core, so each message is followed by a system note. post adds single messages instead. */
function setup(t) {
  let now = Date.UTC(2026, 11, 25)
  t.mock.method(Date, "now", () => now)
  const map = new Map(), reads = []
  const db = {
    get: key => structuredClone(map.get(key)),
    put: (key, value) => { map.set(key, structuredClone(value)) },
    delete: key => map.delete(key),
    list({ prefix = "", startAfter = "", end, reverse, limit } = {}) {
      const rows = [...map].filter(([k]) => k.startsWith(prefix) && k > startAfter && (end === undefined || k < end)).sort(([a], [b]) => a < b ? -1 : 1)
      const found = (reverse ? rows.reverse() : rows).slice(0, limit)
      if (/^(msg|reply)\//.test(prefix)) reads.push(found.length)
      return structuredClone(found)
    },
  }
  const app = new App(db, {}, async () => {})
  const api = async (path, method = "GET", data, { status = 200, lang = "en", headers } = {}) => {
    const res = await app.fetch(new Request("https://local/api/" + path, {
      method, headers: { "Accept-Language": lang, ...headers }, body: data === undefined ? undefined : JSON.stringify(data),
    }))
    const body = await res.json()
    assert.equal(res.status, status, path + " " + JSON.stringify(body))
    return body
  }
  const post = (from, to = from, prefix = "msg/chief/", sender_type = "user") => numbers(from, to).map(text => {
    const seq = (map.get("seq") ?? 0) + 1
    map.set("seq", seq)
    const m = { id: crypto.randomUUID(), thread: "chief", sender: "You", sender_type, text, hop: 0, created_at: new Date(now + seq).toISOString() }
    map.set(prefix + String(seq).padStart(16, "0"), m)
    return m
  })
  const after = (cursor, options, path = chief) => api(path + (path.includes("?") ? "&" : "?") + "after=" + encodeURIComponent(cursor), "GET", undefined, options)
  return { api, map, post, after, reads }
}

test("without new parameters the answer is the whole conversation, plus a cursor", async t => {
  const { api, post } = setup(t)
  const all = post(1, 230)
  const { cursor, ...answer } = await api(chief)
  assert.equal(typeof cursor, "string")
  assert.deepEqual(answer, { messages: all, thinking: false })
  assert.equal((await api("state")).capabilities.message_updates, true)
})

test("a limit gives the newest messages, and before walks back to the first one", async t => {
  const { api, post } = setup(t)
  post(1, 120)
  let page = await api(chief + "?limit=50")
  assert.deepEqual(texts(page), numbers(71, 120))
  assert.equal(page.has_more, true)
  page = await api(chief + "?limit=50&before=" + page.messages[0].id)
  assert.deepEqual(texts(page), numbers(21, 70))
  assert.equal(page.has_more, true)
  // Without a limit a page has the usual size.
  page = await api(chief + "?before=" + page.messages[0].id)
  assert.deepEqual(texts(page), numbers(1, 20))
  assert.equal(page.has_more, false)
  page = await api(chief + "?before=" + page.messages[0].id)
  assert.deepEqual([texts(page), page.has_more], [[], false])
  assert.equal((await api(chief + "?limit=120")).has_more, false)
  assert.equal((await api(chief + "?limit=1")).messages.length, 1)
})

test("limits and places that make no sense are refused in both languages", async t => {
  const { api, post } = setup(t)
  const [first] = post(1, 3)
  for (const query of ["limit=0", "limit=201", "limit=-1", "limit=1.5", "limit=many", "limit=", "limit=5&after=x&before=" + first.id])
    for (const [lang, copy] of [["en", en], ["es", es]])
      assert.equal((await api(chief + "?" + query, "GET", undefined, { status: 400, lang })).error, copy.invalid, query)
  for (const [lang, copy] of [["en", en], ["es", es]])
    assert.equal((await api(chief + "?before=unknown", "GET", undefined, { status: 400, lang })).error, copy.missing)
})

test("a cursor gives only what is new, and reads almost nothing when nothing is", async t => {
  const { api, post, after, reads } = setup(t)
  post(1, 300)
  const { cursor } = await api(chief + "?limit=50")
  reads.length = 0
  const same = await after(cursor)
  assert.deepEqual(same, { messages: [], cursor, thinking: false })
  assert.ok(reads.reduce((a, b) => a + b) <= 1, "One stored message is enough to check the cursor")
  const added = post(301, 302)
  const next = await after(cursor)
  assert.deepEqual(next.messages, added)
  assert.equal("reset" in next || "has_more" in next, false)
  assert.deepEqual((await after(next.cursor)).messages, [])
  // The older cursor still works, so a lost answer costs nothing.
  assert.deepEqual((await after(cursor)).messages, added)
})

test("a reply brings its older parent back with the new count, once", async t => {
  const { api, post, after } = setup(t)
  const [, , parent] = post(1, 300)
  const { cursor } = await api(chief + "?limit=50")
  await api(chief, "POST", { text: "In the thread", parent_id: parent.id })
  const answer = await after(cursor)
  assert.deepEqual(answer.messages, [{ ...parent, reply_count: 1 }])
  assert.deepEqual((await after(answer.cursor)).messages, [])
  // A new message that already has a reply comes once, with its count.
  const [fresh] = post(301)
  await api(chief, "POST", { text: "Again", parent_id: fresh.id })
  await api(chief, "POST", { text: "Again", parent_id: parent.id })
  assert.deepEqual((await after(answer.cursor)).messages, [{ ...parent, reply_count: 2 }, { ...fresh, reply_count: 1 }])
})

test("replies have the same parameters and their own cursor", async t => {
  const { api, post, after, map } = setup(t)
  const [parent, other] = post(1, 2)
  post(1, 60, "reply/chief/" + parent.id + "/")
  post(61, 61, "reply/chief/" + other.id + "/")
  const path = chief + "?parent_id=" + parent.id
  const whole = await api(path)
  assert.deepEqual([whole.parent, texts(whole)], [parent, numbers(1, 60)])
  const page = await api(path + "&limit=10")
  assert.deepEqual([page.parent, texts(page), page.has_more], [parent, numbers(51, 60), true])
  assert.deepEqual(texts(await api(path + "&limit=10&before=" + page.messages[0].id)), numbers(41, 50))
  post(61, 61, "reply/chief/" + parent.id + "/")
  assert.deepEqual(texts(await after(page.cursor, {}, path)), ["61"])
  // A cursor from the main list or from another thread starts over.
  const main = await api(chief + "?limit=1")
  assert.equal((await after(main.cursor, {}, path)).reset, true)
  map.set("msg/chief/9", { id: "note", thread: "chief", sender_type: "system", text: "x" })
  await api(chief + "?parent_id=note&limit=5", "GET", undefined, { status: 400 })
})

test("a cursor that no longer fits gives the newest page to start over", async t => {
  const { api, post, after } = setup(t)
  post(1, 80)
  const { cursor } = await api(chief + "?limit=50")
  const fresh = async (value, options) => {
    const answer = await after(value, options)
    assert.equal(answer.reset, true, value)
    assert.deepEqual([answer.messages.length, answer.has_more], [50, true])
    return answer
  }
  for (const value of ["", "x", "zzzzzzzzzzzzzzzzzzzz", "-1..en.0", "0..en.0x", cursor.replace(/\.0\./, ".00."), cursor.replace(".", "..")]) await fresh(value)
  // The last part says nothing about messages. A reader from before it existed also gets only what changed.
  for (const value of [cursor + "0", cursor.split(".").slice(0, 4).join(".")]) assert.deepEqual(await after(value), { messages: [], cursor, thinking: false })
  assert.equal((await api(chief + "?limit=5&after=x")).messages.length, 5)
  // System notes are worded in the language of the request.
  await fresh(cursor, { lang: "es" })
  // After a long absence the newest page is smaller than everything missed.
  post(81, 280)
  assert.equal((await after(cursor)).messages.length, 200)
  post(281)
  assert.deepEqual(texts(await fresh(cursor)).slice(-1), ["281"])
})

test("deleting a conversation or restoring a snapshot starts every reader over", async t => {
  const { api, post, after } = setup(t)
  const [parent] = post(1, 5)
  const { snapshot } = await api("snapshots", "POST", {})
  await api(chief, "POST", { text: "Reply", parent_id: parent.id })
  const before = await api(chief)
  assert.equal(before.messages[0].reply_count, 1)
  // The last message is the same, but the count on the first one went back.
  await api("snapshots/" + snapshot.id + "/restore", "POST", {})
  const restored = await after(before.cursor)
  assert.deepEqual([restored.reset, restored.messages[0].reply_count], [true, undefined])
  await api("conversations/chief", "DELETE")
  assert.deepEqual([(await after(restored.cursor)).reset, (await after(restored.cursor)).messages], [true, []])
  const empty = await api(chief + "?limit=50")
  assert.deepEqual([empty.messages, empty.has_more], [[], false])
  post(6)
  assert.deepEqual(texts(await after(empty.cursor)), ["6"])
})

test("system notes keep their language, and every answer has the complete status", async t => {
  const { api, after } = setup(t)
  for (const [lang, copy] of [["en", en], ["es", es]]) {
    const { cursor } = await api(chief + "?limit=50", "GET", undefined, { lang })
    await api(chief, "POST", { text: "Hi" })
    const answer = await after(cursor, { lang })
    assert.deepEqual(texts(answer), ["Hi", copy.offline])
    assert.equal(answer.thinking, false)
  }
})

test("a cursor from one workspace shows nothing of it in another", async t => {
  const { api, post, after } = setup(t)
  post(1, 3)
  const { cursor } = await api(chief)
  const answer = await after(cursor, { headers: { "X-Blasto-User-Id": "ada" } })
  assert.deepEqual([answer.reset, answer.messages], [true, []])
})
