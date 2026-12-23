import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { storageConfig, ObjectStore } = await import("../src/storage.ts")
const { core, normalizeFleet } = await import("../src/health.ts")
const { defaults } = await import("../src/core-connection.ts")

function setup(env = {}) {
  const map = new Map()
  const db = {
    get: key => structuredClone(map.get(key)),
    put: (key, value) => map.set(key, structuredClone(value)),
    delete: key => map.delete(key),
    list: ({ prefix }) => structuredClone([...map].filter(([key]) => key.startsWith(prefix)).sort().reverse()),
  }
  const request = (path, method = "GET", body) => new App(db, env, async () => {}).fetch(
    new Request("https://local/api/" + path, { method, body: JSON.stringify(body) }))
  async function api(path, method, body, status = 200) {
    const response = await request(path, method, body)
    const result = await response.json()
    assert.equal(response.status, status, JSON.stringify(result))
    if (status >= 400) {
      assert.equal(result.ok, false)
      assert.equal(typeof result.error, "string")
    }
    return result
  }
  return { db, request, api }
}

const s3 = {
  S3_BUCKET: "files", S3_ENDPOINT: "https://s3.example.com", S3_PREFIX: "bots/", S3_REGION: "us-west-1",
  S3_ACCESS_KEY_ID: "access", S3_SECRET_ACCESS_KEY: "secret",
}
const azure = { AZURE_STORAGE_ACCOUNT: "example", AZURE_STORAGE_CONTAINER: "files", AZURE_STORAGE_PREFIX: "bots" }
const gcs = { GCS_BUCKET: "files", GCS_PREFIX: "bots", GCS_HMAC_ACCESS_KEY: "access", GCS_HMAC_SECRET: "secret" }

test("only provisioned backends can be selected", async () => {
  assert.deepEqual(storageConfig({}), { backend: "durable_object" })
  for (const backend of ["r2", "s3", "azure_blob", "gcs", "unknown"]) assert.throws(() => storageConfig({}, backend))
  for (const S3_ENDPOINT of ["http://bad", "https://user:pw@bad", "https://bad/?secret"])
    assert.throws(() => storageConfig({ ...s3, S3_ENDPOINT }, "s3"))
  assert.throws(() => storageConfig({ ...s3, S3_PREFIX: "../" }, "s3"))
  const { api } = setup(s3)
  await api("storage/config", "PUT", { backend: "s3", secret: "private" }, 400)
  await api("storage/config", "PUT", { backend: "gcs" }, 400)
  assert.equal((await api("storage/status")).storage_backend, "durable_object")
  await api("storage/config", "PUT", { backend: "s3" })
  // Capability names legitimately mention secrets.
  const { capabilities, ...status } = await api("storage/status")
  assert.doesNotMatch(JSON.stringify(status), /secret|access/)
})

for (const [backend, config, auth] of [
  ["s3", s3, /^AWS4-HMAC-SHA256 Credential=access\/\d+\/us-west-1\/s3\/aws4_request/],
  ["azure_blob", { ...azure, AZURE_STORAGE_SAS_TOKEN: "?sig=secret" }, null],
  ["azure_blob", { ...azure, AZURE_STORAGE_KEY: btoa("secret") }, /^SharedKey example:/],
  ["gcs", gcs, /^GOOG4-HMAC-SHA256 Credential=access\/\d+\/auto\/storage\/goog4_request/],
]) test(backend + " writes and verifies reads with " + (auth || "SAS"), async () => {
  const calls = []
  const store = new ObjectStore(setup().db, { ...config, STORAGE_BACKEND: backend }, async (url, init) => {
    calls.push({ url, ...init })
    return new Response(init.body ? null : "hello")
  })
  const pointer = await store.put("export", new TextEncoder().encode("hello"), "text/plain")
  assert.equal(pointer.storage_backend, backend)
  assert.equal(pointer.sha256, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824")
  assert.equal(new TextDecoder().decode(await store.get(pointer)), "hello")
  assert.deepEqual(calls.map(c => c.method), ["PUT", "GET"])
  for (const { url, headers, redirect } of calls) {
    assert.equal(redirect, "error")
    assert.match(url.pathname, /^\/files\/bots\/export\//)
    if (auth) assert.match(headers.get("authorization"), auth)
    else assert.equal(url.search, "?sig=secret")
  }
  if (backend === "azure_blob") assert.equal(calls[0].headers.get("x-ms-blob-type"), "BlockBlob")
  await assert.rejects(store.get({ ...pointer, sha256: "bad" }), /verify/)
})

test("R2 files retain legacy content after a backend switch and snapshots preserve history without settings", async () => {
  const objects = new Map()
  const { api, db } = setup({ R2_BUCKET: {
    put(key, data) { objects.set(key, data); return { key } },
    get(key) { return { arrayBuffer: () => objects.get(key).buffer } },
  } })
  const file = await api("bots/chief/files", "POST", { name: "notes", content: "first" })
  const stored = db.get("team").bots[0].files[0]
  assert.equal(stored.content, "")
  assert.equal(stored.object.r2_key, stored.object.object_key)
  assert.equal(stored.object.storage_backend, "r2")
  await api("settings", "PUT", { foreman_token: "private-token" })
  await api("threads/chief/messages", "POST", { text: "remember" })
  const { snapshot } = await api("snapshots", "POST")
  assert.doesNotMatch(new TextDecoder().decode(objects.get(snapshot.object_key)), /private-token/)
  assert.deepEqual((await api("snapshots")).snapshots, [snapshot])
  await api("storage/config", "PUT", { backend: "durable_object" })
  await api("bots/chief/files/" + file.id, "PUT", { content: "second" })
  await api("threads/chief/messages", "POST", { text: "forget" })
  const path = "snapshots/" + snapshot.id + "/restore"
  db.put("work/chief", {})
  await api(path, "POST", {}, 400)
  db.delete("work/chief")
  await api(path, "POST")
  assert.equal((await api("state")).bots[0].files[0].content, "first")
  const { messages } = await api("threads/chief/messages")
  assert.deepEqual(messages.filter(x => x.sender_type === "user").map(x => x.text), ["remember"])
  assert.equal((await api("state")).settings.has_token, true)
  objects.get(snapshot.object_key)[0]++
  await api(path, "POST", {}, 400)
})

test("fallback chunks binary data and associates icons with bots", async () => {
  const { api, request } = setup()
  const content = "a".repeat(200001)
  const { object } = await api("storage/objects", "POST", { kind: "export", content })
  assert.equal(object.size_bytes, content.length)
  assert.equal(await (await request("storage/objects/" + object.id)).text(), content)
  const icon = await api("storage/objects", "POST", {
    kind: "icon", bot_id: "chief", content_type: "image/png", content_base64: "/w==",
  })
  assert.deepEqual((await api("state")).bots[0].icon, icon.object)
  assert.deepEqual(new Uint8Array(await (await request("storage/objects/" + icon.object.id)).arrayBuffer()), Uint8Array.of(255))
})

test("fleet normalization, version discovery and core actions", async t => {
  const fleet = { status: "degraded", storage_backend: "hyperdrive", workers: [
    { worker_id: "w1", status: "recovering", last_context_sync_at: "2026-01-01T00:00:00Z", storage_backend: "d1" },
  ] }
  assert.equal(normalizeFleet(fleet).workers[0].id, "w1")
  assert.equal(normalizeFleet({ status: "unknown" }).status, "offline")
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url.pathname, init.method, init.body])
    if (url.pathname === "/api/capabilities") return Response.json({ api_version: "1", capabilities: { fleet_health: true } })
    if (url.pathname === "/api/health/fleet") return Response.json({ ok: true, data: fleet })
    return Response.json({ ok: true })
  })
  const client = core({ ...defaults, core_url: "https://core.test" })
  assert.equal((await client.capabilities()).capabilities.fleet_health, true)
  const { api } = setup({ FOREMAN_URL: "https://core.test" })
  const health = await api("health/status")
  assert.equal(health.fleet.storage_backend, "hyperdrive")
  assert.equal(health.workers[0].last_context_sync_at, fleet.workers[0].last_context_sync_at)
  assert.equal((await api("health/recover", "POST", { worker_id: "w1" })).status, "recovering")
  assert.deepEqual(calls.at(-1), ["/api/workers/w1/recover", "POST", "{}"])
  await api("storage/config", "PUT", { backend: "durable_object", sync_core: true })
  assert.deepEqual(calls.at(-1), ["/api/storage/config", "PUT", '{"backend":"durable_object"}'])
  await api("health/recover", "POST", { worker_id: "../bad" }, 400)
})

test("new envelopes agree and older core fails gracefully", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 404 }))
  const { api } = setup({ FOREMAN_URL: "https://core.test" })
  const discovery = await api("capabilities")
  for (const path of ["health/status", "storage/status"]) {
    const result = await api(path)
    assert.equal(result.ok, true)
    assert.equal(result.api_version, discovery.api_version)
    assert.deepEqual(result.capabilities, discovery.capabilities)
  }
  assert.equal((await api("health/status")).status, "offline")
  await api("health/recover", "POST", { worker_id: "w1" }, 503)
  assert.deepEqual(await core(defaults).capabilities(), { api_version: "0", capabilities: {} })
})
