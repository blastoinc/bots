import test from "node:test"
import assert from "node:assert/strict"
import { register, isBuiltin } from "node:module"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { createServer } from "node:net"
import { get, request as send } from "node:http"
import { buffer } from "node:stream/consumers"
import { brotliDecompressSync, gunzipSync } from "node:zlib"
import { once } from "node:events"
register("../scripts/loader.mjs", import.meta.url)
const { storage } = await import("../src/adapters/storage.ts")
const { objects } = await import("../src/adapters/object-storage.ts")
const { ObjectStore } = await import("../src/storage.ts")
const { email } = await import("../src/adapters/email.ts")
const { runtime } = await import("../src/runtime.ts")
const { start } = await import("../src/server.ts")

const sqlite = { skip: !isBuiltin("node:sqlite") }
test("SQLite preserves binary values, ranges and rollback", sqlite, async t => {
  const db = await storage({ SQLITE_PATH: ":memory:" })
  t.after(db.close)
  const bytes = Uint8Array.of(0, 255)
  db.kv.put("work/a", bytes)
  db.kv.put("work/b", 2)
  assert.deepEqual([...db.kv.list({ prefix: "work/", reverse: true, limit: 1 })], [["work/b", 2]])
  assert.throws(() => db.migrations.transactionSync(() => { db.kv.delete("work/a"); throw Error() }))
  assert.deepEqual(db.kv.get("work/a"), bytes)
})

async function directory(t) {
  const path = await mkdtemp(tmpdir() + "/bots-")
  t.after(() => rm(path, { recursive: true, force: true }))
  return path
}
test("disk and S3 round trip through ObjectStore", async t => {
  const root = await directory(t)
  const bytes = Uint8Array.of(1, 2, 3)
  for (const config of [{ OBJECT_STORAGE_PATH: root }, { OBJECT_STORAGE_BACKEND: "s3",
    S3_BUCKET: "bots", S3_ENDPOINT: "https://minio.example", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret" }]) {
    const env = await objects(config)
    const store = new ObjectStore(new Map(), env, async (_, init) => {
      assert.match(init.headers.get("authorization"), /^AWS4-HMAC-SHA256 /)
      if (init.method === "PUT") assert.deepEqual(init.body, bytes)
      return new Response(bytes)
    })
    assert.deepEqual(await store.get(await store.put("icon", bytes, "image/png")), bytes)
    if (env.R2_BUCKET) await assert.rejects(env.R2_BUCKET.get("../secret"))
  }
})

test("SMTP handles multiline greeting and DATA", async t => {
  let body = ""
  const server = createServer(socket => {
    socket.write("220 ready\r\n")
    socket.on("data", chunk => {
      const line = chunk.toString()
      if (line.startsWith("EHLO")) socket.write("250-test\r\n250 OK\r\n")
      else if (line.startsWith("DATA")) socket.write("354 send\r\n")
      else if (/^(MAIL|RCPT)/.test(line)) socket.write("250 OK\r\n")
      else if (!line.startsWith("QUIT")) {
        body += line
        if (body.endsWith("\r\n.\r\n")) socket.write("250 accepted\r\n")
      }
    })
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())
  await email({ SMTP_HOST: "127.0.0.1", SMTP_PORT: server.address().port }).send({
    from: { email: "bots@example.org" }, replyTo: "bots@example.org", to: "owner@example.org",
    subject: "Test", text: "hello",
  })
  assert.match(body, /aGVsbG8=/)
})

const env = { BLASTO_LOCAL_MODE: "true" }
function memory() {
  const db = new Map()
  db.put = db.set
  db.list = ({ prefix = "" } = {}) => [...db].filter(([key]) => key.startsWith(prefix))
  return db
}
const noNetwork = t => t.mock.method(globalThis, "fetch", async url => { throw Error("Unexpected request to " + url) })

test("old license and Admin settings are ignored and nothing calls out", async t => {
  const http = noNetwork(t)
  const db = memory()
  const stored = { at: 1, status: "suspended_unpaid" }
  db.put("license/installation", stored)
  let runs = 0
  const app = { alarm() { runs++ }, fetch: async () => Response.json({}) }
  for (const settings of [{}, {
    BLASTO_LICENSE_KEY: "old", LICENSE_ED25519_PUBLIC_KEY: "bad", LICENSE_TENANT_ID: "tenant", LICENSE_RENEW_URL: "bad",
    LICENSE_OFFLINE_GRACE_HOURS: "0", BLASTO_ADMIN_URL: "https://admin.example", ADMIN_API_URL: "bad", ADMIN_PUBLIC_URL: "bad",
    BLASTO_INVITE_SERVICE_SECRET: "old", ADMIN: { fetch() { throw Error("Admin was called") } },
  }]) {
    const service = runtime(app, db, { ...env, ...settings }, async () => {})
    const page = await service.fetch(new Request("http://localhost/"))
    assert.equal(page.status, 200)
    assert.doesNotMatch(await page.text(), /admin\.blasto|licen[sc]/i)
    await service.alarm()
  }
  assert.equal(runs, 2)
  assert.equal(http.mock.callCount(), 0)
  assert.equal(db.get("license/installation"), stored, "Old records are left alone")
})

test("local cookie and setup code exceptions require both the flag and loopback", async t => {
  noNetwork(t)
  for (const host of ["localhost", "app.localhost", "127.0.0.1", "[::1]", "localhost.example"]) {
    for (const enabled of [true, false]) {
      const service = runtime({}, memory(), { ...env, BLASTO_LOCAL_MODE: String(enabled), BLASTO_SETUP_CODE: "TEST" }, async () => {})
      const setup = data => service.fetch(new Request("http://" + host + "/api/setup", {
        method: "POST", body: JSON.stringify({ username: "owner", password: "test password", ...data }),
      }))
      const open = enabled && host !== "localhost.example"
      if (!open) assert.equal((await setup()).status, 403)
      const res = await setup(open ? {} : { setup_code: "TEST" })
      assert.equal(res.status, 200)
      assert.equal(res.headers.get("set-cookie").includes("Secure"), !open)
    }
  }
})

test("the Node server starts without a license and asks for the setup code unless it is local", sqlite, async t => {
  const owner = JSON.stringify({ username: "owner", password: "test password" })
  for (const [settings, status, error] of [
    [{ BLASTO_LOCAL_MODE: "true" }, 200], [{}, 503, "SETUP_CODE_NOT_CONFIGURED"], [{ BLASTO_SETUP_CODE: "TEST" }, 403, "SETUP_CODE_INVALID"],
  ]) {
    const { server, stop } = await start({ PORT: "0", SQLITE_PATH: ":memory:", OBJECT_STORAGE_PATH: await directory(t), ...settings })
    t.after(stop)
    if (!server.listening) await once(server, "listening")
    const url = "http://127.0.0.1:" + server.address().port
    assert.equal((await fetch(url + "/healthz")).status, 200)
    const res = await fetch(url + "/api/setup", { method: "POST", body: owner })
    assert.equal(res.status, status)
    assert.equal((await res.json()).error, error)
  }
})

test("the Node server compresses public files and its own answers, never what another website asked for", sqlite, async t => {
  noNetwork(t)
  const { pageFiles } = await import("../src/ui.ts")
  const { server, stop } = await start({ ...env, PORT: "0", SQLITE_PATH: ":memory:", OBJECT_STORAGE_PATH: await directory(t) })
  t.after(stop)
  if (!server.listening) await once(server, "listening")
  // Node's own client shows the answer as it was sent.
  const ask = async (path, headers = {}, body) => {
    const req = (body ? send : get)({ port: server.address().port, host: "127.0.0.1", path, agent: false,
      headers: { "Accept-Encoding": "gzip, deflate, br", ...headers }, ...(body && { method: "POST" }) })
    if (body) req.end(JSON.stringify(body))
    const [res] = await once(req, "response")
    return { status: res.statusCode, headers: res.headers, body: await buffer(res) }
  }
  const [script, , hash] = pageFiles()["/bots.js"], address = "/bots.js?v=" + hash
  const brotli = await ask(address), again = await ask(address, { "Sec-Fetch-Site": "cross-site" })
  assert.deepEqual([brotli.headers["content-encoding"], brotli.headers.vary, brotli.headers.etag], ["br", "Accept-Encoding", 'W/"' + hash + '"'])
  assert.match(brotli.headers["cache-control"], /immutable/)
  assert.equal(brotliDecompressSync(brotli.body).toString(), script)
  assert.ok(brotli.body.length < script.length / 3)
  assert.deepEqual(again.body, brotli.body)
  const zipped = await ask(address, { "Accept-Encoding": "gzip" })
  assert.equal(zipped.headers["content-encoding"], "gzip")
  assert.equal(gunzipSync(zipped.body).toString(), script)
  const plain = await ask(address, { "Accept-Encoding": "identity" })
  assert.deepEqual([plain.headers["content-encoding"], plain.headers.vary, plain.headers.etag], [undefined, "Accept-Encoding", '"' + hash + '"'])
  assert.equal(plain.body.toString(), script)
  for (const { headers: { etag } } of [brotli, plain]) {
    const seen = await ask(address, { "If-None-Match": etag })
    assert.deepEqual([seen.status, seen.body.length, seen.headers.vary, seen.headers["content-encoding"]], [304, 0, "Accept-Encoding", undefined])
  }
  const font = await ask("/fonts/geist.woff2")
  assert.deepEqual([font.status, font.headers["content-encoding"], font.headers.vary], [200, undefined, undefined])

  const setup = await ask("/api/setup", {}, { username: "owner", password: "test password" })
  assert.equal(setup.status, 200, String(setup.body))
  assert.equal(setup.headers["content-encoding"], undefined, "An answer with a session is not compressed")
  const cookie = setup.headers["set-cookie"].map(value => value.split(";")[0]).join("; ")
  const own = await ask("/api/state", { Cookie: cookie, "Sec-Fetch-Site": "same-origin" })
  assert.deepEqual([own.status, own.headers["content-encoding"], own.headers.vary], [200, "br", "Accept-Encoding"])
  const state = JSON.parse(brotliDecompressSync(own.body))
  assert.ok(state.bots.length)
  const foreign = await ask("/api/state", { Cookie: cookie, "Sec-Fetch-Site": "cross-site" })
  assert.deepEqual([foreign.status, foreign.headers["content-encoding"]], [200, undefined])
  assert.deepEqual(JSON.parse(foreign.body).bots, state.bots)
  // A live browser's token stands next to the address of its page.
  const page = { Cookie: cookie, "Sec-Fetch-Site": "same-origin" }
  const browser = await ask("/api/browser/sessions", page, { url: "https://one.test/" + "a".repeat(1000) })
  assert.equal(browser.status, 200, String(browser.body))
  const stream = await ask("/api/browser/sessions/" + JSON.parse(browser.body).session.id + "/stream", page)
  assert.ok(JSON.parse(stream.body).view_token && stream.body.length > 1024)
  assert.deepEqual([stream.headers["cache-control"], stream.headers["content-encoding"]], ["no-store, no-transform", undefined])
  const tiny = await ask("/api/health", { "Sec-Fetch-Site": "same-origin" })
  assert.deepEqual([tiny.headers["content-encoding"], JSON.parse(tiny.body)], [undefined, { ok: true }])
})

test("loopback preflight answers this computer only", async t => {
  noNetwork(t)
  const service = runtime({}, memory(), env, async () => {})
  const request = (origin, method = "GET") => service.fetch(new Request("http://localhost/", {
    method, headers: { Origin: origin, "Accept-Language": "es" },
  }))
  const origin = "http://app.localhost:3000"
  assert.equal((await request(origin, "OPTIONS")).headers.get("Access-Control-Allow-Origin"), origin)
  assert.equal((await request("https://localhost.example", "OPTIONS")).status, 403)
  const page = await request(origin)
  assert.equal(page.status, 200)
  assert.equal(page.headers.get("Content-Language"), "es")
})

test("signed-out health only says that the server runs", async () => {
  const { digest } = await import("../src/auth.ts")
  const db = memory()
  db.put("sso_session:" + await digest("session"), { sub: "alice", core_sid: "sid", until: Date.now() + 60000, checked_at: 0 })
  let down = false
  const config = { ...env, CORE_SSO_URL: "https://core.test",
    CORE: { fetch: async () => {
      if (down) throw Error("offline")
      return Response.json({ active: true, sub: "alice", app_role: "reader", permissions: ["bots:read"] })
    } } }
  const app = { fetch: async () => Response.json({ ok: true, service: "bots" }) }
  for (const settings of [config, { ...config, CORE_SSO_URL: undefined }]) {
    const service = runtime(app, db, settings, async () => {})
    const get = (path, headers = {}, method = "GET") => service.fetch(new Request("https://bots.test" + path, { method, headers }))
    for (const headers of [{}, { Cookie: "__Host-team=expired" }]) {
      const health = await get("/api/health", headers)
      assert.equal(health.status, 200)
      assert.equal(health.headers.get("cache-control"), "no-store")
      assert.deepEqual(await health.json(), { ok: true })
    }
    assert.equal((await get("/api/health", { Authorization: "Bearer wrong" })).status, 401)
    assert.equal((await get("/api/health", {}, "POST")).status, 401)
    for (const path of ["/api/health/", "/api/health/status", "/api/capabilities", "/api/state"])
      assert.equal((await get(path)).status, 401, path)
  }
  const service = runtime(app, db, config, async () => {})
  const get = headers => service.fetch(new Request("https://bots.test/api/health", { headers }))
  const signedIn = { Cookie: "__Host-team=session" }
  assert.deepEqual(await (await get(signedIn)).json(), { ok: true, service: "bots" })
  down = true
  for (const [key, value] of [...db.list({ prefix: "sso_session:" })]) db.put(key, { ...value, checked_at: 0 })
  assert.equal((await get(signedIn)).status, 503)
})

test("switcher requires authentication and shows the configured apps within the Core scopes", async () => {
  const { digest } = await import("../src/auth.ts")
  const db = memory()
  const key = "sso_session:" + await digest("session")
  db.put(key, { sub: "alice", core_sid: "sid", until: Date.now() + 60000, checked_at: 0 })
  db.put("apiKey", await digest("paired"))
  const config = { ...env, PUBLIC_URL: "https://bots.test", ADMIN_PUBLIC_URL: "https://admin.test", PULSE_URL: "https://pulse.test",
    VIBE_URL: "https://vibe.test", CORE_SSO_URL: "https://core.test",
    CORE: { fetch: async () => Response.json({ active: true, sub: "alice", app_role: "reader",
      permissions: ["admin:read"], product_scopes: ["bots", "vibe"] }) } }
  const service = runtime({ fetch: async () => Response.json({}) }, db, config, async () => {})
  const get = (token, path = "/api/app-switcher") => service.fetch(new Request("https://bots.test" + path,
    { headers: token ? { Authorization: "Bearer " + token } : {} }))
  assert.equal((await get()).status, 401)
  const icon = await get(null, "/repo-icons/bots.svg")
  assert.equal(icon.status, 200)
  assert.equal(icon.headers.get("Content-Type"), "image/svg+xml")
  const response = await get("session")
  assert.match(response.headers.get("cache-control"), /no-store/)
  const { switcher } = await response.json()
  assert.deepEqual(switcher.entitled_apps.map(a => a.id), ["vibe", "bots"])
  assert.equal((await get("session", "/api/state/unread")).headers.get("X-Blasto-Switcher-Revision"), String(switcher.revision))
  assert.match((await get("session", "/")).headers.get("Content-Security-Policy"), /img-src 'self'/)
  assert.deepEqual((await (await get("paired")).json()).switcher.entitled_apps.map(a => a.id), ["core", "vibe", "pulse", "bots"])
})

test("only answers for signed-in people tell how long they took", async () => {
  const { digest } = await import("../src/auth.ts")
  const db = memory()
  db.put("sso_session:" + await digest("session"), { sub: "alice", core_sid: "sid", until: Date.now() + 60000, checked_at: Date.now(), permissions: [] })
  const app = { fetch: async () => { await new Promise(resolve => setTimeout(resolve, 30)); return Response.json({}) } }
  const service = runtime(app, db, { ...env, CORE_SSO_URL: "https://core.test" }, async () => {})
  const timing = async (path, headers) => (await service.fetch(new Request("https://bots.test" + path, { headers }))).headers.get("Server-Timing")
  const [, took] = (await timing("/api/state", { Cookie: "__Host-team=session" })).match(/^bots;dur=(\d+)$/)
  assert.ok(took >= 25 && took < 5000, took)
  for (const path of ["/api/state", "/api/health", "/", "/bots.js"]) assert.equal(await timing(path, {}), null, path)
})

test("the Worker adds its own view of the time", async () => {
  register("data:text/javascript," + encodeURIComponent(`export const resolve = (name, context, next) => name === "cloudflare:workers"
    ? { url: "data:text/javascript,export class DurableObject {}", shortCircuit: true } : next(name, context)`))
  const { default: worker } = await import("../src/index.ts")
  const ask = headers => worker.fetch(new Request("https://bots.test/api/state"), { BOTS: { getByName: () => ({ fetch: async () => {
    await new Promise(resolve => setTimeout(resolve, 30))
    return new Response("{}", { status: 201, headers })
  } }) } })
  const timed = await ask([["Server-Timing", "bots;dur=4"], ["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"]])
  const [, took] = timed.headers.get("Server-Timing").match(/^bots;dur=4, worker;dur=(\d+)$/)
  assert.ok(took >= 25 && took < 5000, took)
  assert.deepEqual([timed.status, await timed.text(), timed.headers.getSetCookie()], [201, "{}", ["a=1", "b=2"]])
  assert.equal((await ask([])).headers.get("Server-Timing"), null)
})

test("after a wait the sign-in is checked again before the answer", async () => {
  const { digest } = await import("../src/auth.ts")
  const db = memory(), key = "sso_session:" + await digest("session")
  let active = true, during = () => {}, holds = 0, answers = 0
  const settings = { ...env, CORE_SSO_URL: "https://core.test",
    CORE: { fetch: async () => Response.json({ active, sub: "alice", app_role: "reader", permissions: ["bots:read"] }) } }
  const app = { hold: async () => { holds++; during(); return true }, fetch: async () => { answers++; return Response.json({}) } }
  const read = async (path = "?after=a&wait=5") => {
    db.put(key, { sub: "alice", core_sid: "sid", until: Date.now() + 60000, checked_at: 0 })
    const service = runtime(app, db, settings, async () => {})
    return (await service.fetch(new Request("https://bots.test/api/threads/chief/messages" + path, { headers: { Cookie: "__Host-team=session" } }))).status
  }
  assert.deepEqual([await read(), holds, answers], [200, 1, 1])
  assert.deepEqual([await read(""), holds, answers], [200, 1, 2])
  // The person signs out of Core while the read waits.
  during = () => { active = false; db.put(key, { ...db.get(key), checked_at: Date.now() - 16000 }) }
  assert.deepEqual([await read(), holds, answers], [401, 2, 2])
  assert.deepEqual([await read(), holds, answers], [401, 2, 2], "Nobody waits without a sign-in")
  active = true
  during = () => { db.delete(key) }
  assert.deepEqual([await read(), holds, answers], [401, 3, 2])
})
