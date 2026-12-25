import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")

function setup() {
  const map = new Map()
  const db = {
    get: (key) => structuredClone(map.get(key)),
    put(key, value) { map.set(key, structuredClone(value)) },
    delete(key) { return map.delete(key) },
    list({ prefix, reverse, limit }) {
      const entries = [...map].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? entries.reverse() : entries).slice(0, limit))
    },
  }
  const app = new App(db, {}, async () => {})
  function client(user, workspace = "default") {
    const headers = user ? { "X-Blasto-User-Id": user, "X-Blasto-Workspace-Id": workspace } : {}
    return async (path, method = "GET", data, status = 200) => {
      const res = await app.fetch(new Request("https://local/api/" + path, {
        method, headers, body: data === undefined ? undefined : JSON.stringify(data),
      }))
      const body = await res.json()
      assert.equal(res.status, status, path + " " + JSON.stringify(body))
      return body
    }
  }
  return { api: client(), client, db }
}

test("lists, archives, unarchives and deletes a conversation", async () => {
  const { api } = setup()
  await api("threads/chief/messages", "POST", { text: "Keep me" })
  const listed = await api("conversations")
  assert.equal(listed.conversations.find(c => c.id === "chief").archived, false)
  assert.equal((await api("conversations/chief")).conversation.kind, "bot")

  const archived = await api("conversations/chief/archive", "POST", {})
  assert.equal(archived.conversation.archived, true)
  assert.ok(archived.conversation.archived_at)
  assert.equal((await api("conversations")).conversations.some(c => c.id === "chief"), false)
  assert.equal((await api("conversations?archived=true")).conversations.some(c => c.id === "chief"), true)
  assert.equal((await api("state")).bots.find(b => b.id === "chief").archived, true)
  assert.equal((await api("threads/chief/messages")).messages.some(m => m.text === "Keep me"), true)

  const again = await api("threads/chief/archive", "POST", {})
  assert.equal(again.conversation.archived, true)

  const restored = await api("conversations/chief/unarchive", "POST", {})
  assert.equal(restored.conversation.archived, false)
  assert.equal((await api("conversations")).conversations.some(c => c.id === "chief"), true)

  await api("conversations/chief/archive", "POST", {})
  await api("threads/chief/messages", "POST", { text: "Back" })
  assert.equal((await api("state")).bots.find(b => b.id === "chief").archived, false)

  const deleted = await api("conversations/chief", "DELETE")
  assert.deepEqual(deleted, { ok: true, deleted: true, id: "chief" })
  assert.deepEqual((await api("threads/chief/messages")).messages, [])
  assert.equal((await api("state")).bots.some(b => b.id === "chief"), true)
  assert.equal((await api("conversations/chief")).conversation.archived, false)
})

test("archives and deletes a room conversation without removing the room", async () => {
  const { api } = setup()
  await api("threads/general/messages", "POST", { text: "Hello group" })
  await api("threads/general/archive", "POST", {})
  assert.equal((await api("state")).rooms.find(r => r.id === "general").archived, true)
  await api("threads/general", "DELETE")
  assert.deepEqual((await api("threads/general/messages")).messages, [])
  assert.equal((await api("state")).rooms.some(r => r.id === "general"), true)
})

test("refuses unknown conversations and keeps tenants apart", async () => {
  const { client } = setup()
  const alice = client("alice", "team")
  const bob = client("bob", "team")
  await alice("threads/chief/messages", "POST", { text: "Alice only" })
  await alice("conversations/chief/archive", "POST", {})
  await alice("conversations/missing/archive", "POST", {}, 404)
  await alice("conversations/missing", "DELETE", undefined, 404)
  assert.equal((await bob("state")).bots.find(b => b.id === "chief").archived, false)
  assert.equal((await bob("threads/chief/messages")).messages.length, 0)
  await bob("conversations/chief/archive", "POST", {})
  assert.equal((await alice("state")).bots.find(b => b.id === "chief").archived, true)
  await alice("conversations?archived=nope", "GET", undefined, 400)
})

test("GET conversations stays read-only", async () => {
  const { api, db } = setup()
  await api("conversations")
  await api("conversations?archived=all")
  assert.equal(db.get("archive/chief"), undefined)
})

test("refuses archive and delete for a bot the caller does not own", async () => {
  const { api, db } = setup()
  await api("settings", "PUT", {})
  const team = db.get("team")
  team.bots.push({ ...team.bots[0], id: "foreign", name: "Foreign", owner_user_id: "other" })
  db.put("team", team)
  await api("conversations/foreign", "GET", undefined, 403)
  await api("conversations/foreign/archive", "POST", {}, 403)
  await api("conversations/foreign/unarchive", "POST", {}, 403)
  await api("conversations/foreign", "DELETE", undefined, 403)
  assert.equal(db.get("archive/foreign"), undefined)
})

test("refuses delete while the root conversation is busy even with a reply query", async () => {
  const { api, db } = setup()
  await api("threads/chief/messages", "POST", { text: "Keep me" })
  const parent = (await api("threads/chief/messages")).messages[0].id
  db.put("work/chief", { due: Date.now() + 60_000 })
  await api("threads/chief?parent_id=" + parent, "DELETE", undefined, 400)
  assert.equal((await api("threads/chief/messages")).messages.some(m => m.text === "Keep me"), true)
})
