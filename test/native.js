import test from "node:test"
import assert from "node:assert/strict"
import { register, isBuiltin } from "node:module"
import { generateKeyPairSync, sign } from "node:crypto"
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
const { verifyManifest } = await import("../src/licensing.ts")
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

const { privateKey, publicKey } = generateKeyPairSync("ed25519")
const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64url")
const date = offset => new Date(Date.now() + offset).toISOString()
function manifest(fields = {}) {
  const claims = {
    issuedAt: date(-1000), nextCheckInAt: date(86400000), expires_at: date(7 * 86400000),
    license_id: "lic", tenant_id: "tenant", plan: "pro", entitlements: { products: ["bots"] },
    access: "active", state: "active", offlineGraceHours: 72, renewUrl: "https://admin.blasto.dev/renew",
    ...fields,
  }
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url")
  const signed = body + "." + sign(null, Buffer.from(body), privateKey).toString("base64url")
  return { ...claims, signed }
}
function checkin(state = "active") {
  const ok = state === "active"
  return Response.json({ ok, api_version: "1", ...(!ok && { code: "LICENSE_SUSPENDED" }),
    ...manifest({ state, access: ok ? "active" : "suspended_unpaid" }) }, { status: ok ? 200 : 402 })
}
const env = { BLASTO_LOCAL_MODE: "true", BLASTO_LICENSE_KEY: "key", LICENSE_ED25519_PUBLIC_KEY: pub }
function memory() {
  const db = new Map()
  db.put = db.set
  db.list = ({ prefix = "" } = {}) => [...db].filter(([key]) => key.startsWith(prefix))
  return db
}
test("Admin check-in verifies signed claims and tenant before granting access", async t => {
  let data = manifest()
  let request
  t.mock.method(globalThis, "fetch", async (url, init) => {
    request = [url, init.method, JSON.parse(init.body)]
    return Response.json({ ok: true, api_version: "1", ...data })
  })
  // Each signed response is evaluated with a cold cache.
  const page = () => runtime({}, memory(), { ...env, LICENSE_TENANT_ID: "tenant" }, async () => {}).fetch(new Request("http://localhost/"))
  assert.equal((await page()).status, 200)
  assert.deepEqual(request, ["https://admin.blasto.dev/api/v1/licenses/checkin", "POST",
    { license_key: "key", tenant_id: "tenant" }])
  data = manifest({ expires_at: null, entitlements: { products: ["*"] } })
  assert.equal((await page()).status, 200)
  data = manifest({ nextCheckInAt: date(-1000), state: "grace" })
  assert.equal((await page()).status, 200)
  for (const fields of [
    { expires_at: date(-1000) }, { issuedAt: date(301000) }, { state: "revoked" },
    { nextCheckInAt: date(-72 * 3600000) }, { tenant_id: "other" },
    { entitlements: { products: ["core"] } }, { access: "suspended_unpaid" },
  ]) {
    data = manifest(fields)
    assert.equal((await page()).status, 402)
  }
  data = manifest()
  data.signed = data.signed.replace(/\.(.)/, (_, c) => c === "A" ? ".B" : ".A")
  assert.equal((await page()).status, 503)
})

test("signed approval, bounded grace, denial, paused work and renewal", async t => {
  assert.equal(await verifyManifest("A" + manifest().signed, pub), null)
  let status = "active"
  t.mock.method(globalThis, "fetch", async () => {
    if (status === "offline") throw Error()
    return checkin(status)
  })
  const db = memory()
  db.put("team", "preserved")
  let runs = 0
  const service = runtime({ alarm() { runs++ } }, db, env, async () => {})
  const page = () => service.fetch(new Request("http://localhost/"))
  assert.equal((await page()).status, 200)
  status = "offline"
  db.get("license/installation").at -= 60000
  assert.equal((await page()).status, 200)
  db.get("license/installation").at -= 72 * 3600000
  assert.equal((await page()).status, 503)
  for (status of ["suspended_unpaid", "revoked", "expired"]) {
    await service.alarm()
    assert.equal(runs, 0)
    assert.equal((await page()).status, 402)
  }
  status = "active"
  await service.alarm()
  assert.equal(runs, 1)
  assert.equal(db.get("team"), "preserved")
})

test("local cookie exception requires both the flag and loopback", async t => {
  t.mock.method(globalThis, "fetch", async () => checkin())
  for (const host of ["localhost", "app.localhost", "127.0.0.1", "[::1]", "localhost.example"]) {
    for (const enabled of [true, false]) {
      const service = runtime({}, memory(), { ...env, BLASTO_LOCAL_MODE: String(enabled), BLASTO_INVITE_CODES: "TEST" }, async () => {})
      const res = await service.fetch(new Request("http://" + host + "/api/setup", {
        method: "POST", body: JSON.stringify({ username: "owner", password: "test password", invite_code: "TEST" }),
      }))
      assert.equal(res.status, 200)
      assert.equal(res.headers.get("set-cookie").includes("Secure"), !enabled || host === "localhost.example")
    }
  }
})

test("native HTTP locks writes even on local installs without credentials", sqlite, async t => {
  const root = await directory(t)
  const { server, stop } = await start({ PORT: "0", SQLITE_PATH: ":memory:", OBJECT_STORAGE_PATH: root, BLASTO_LOCAL_MODE: "true" })
  t.after(stop)
  if (!server.listening) await once(server, "listening")
  const url = "http://127.0.0.1:" + server.address().port
  assert.equal((await fetch(url + "/healthz")).status, 200)
  const res = await fetch(url + "/api/setup", { method: "POST" })
  assert.equal(res.status, 402)
  assert.equal((await res.json()).code, "LICENSE_SUSPENDED")
})

test("the Node server compresses public files and its own answers, never what another website asked for", sqlite, async t => {
  t.mock.method(globalThis, "fetch", async () => checkin())
  const { pageFiles } = await import("../src/ui.ts")
  const { server, stop } = await start({ ...env, PORT: "0", SQLITE_PATH: ":memory:", OBJECT_STORAGE_PATH: await directory(t), BLASTO_INVITE_CODES: "TEST" })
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

  const setup = await ask("/api/setup", {}, { username: "owner", password: "test password", invite_code: "TEST" })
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

test("loopback preflight, localized lock and denial invalidate cached approval", async t => {
  let status = "active"
  t.mock.method(globalThis, "fetch", async () => {
    if (status === "offline") throw Error()
    return checkin(status)
  })
  const db = memory()
  const service = runtime({}, db, env, async () => {})
  const request = (origin, method = "GET") => service.fetch(new Request("http://localhost/", {
    method, headers: { Origin: origin, "Accept-Language": "es" },
  }))
  const origin = "http://app.localhost:3000"
  assert.equal((await request(origin, "OPTIONS")).headers.get("Access-Control-Allow-Origin"), origin)
  assert.equal((await request("https://localhost.example", "OPTIONS")).status, 403)
  assert.equal((await request(origin)).status, 200)
  db.get("license/installation").at -= 60000
  status = "suspended_unpaid"
  const denial = await service.fetch(new Request("http://localhost/api/setup"))
  assert.equal(denial.status, 402)
  assert.equal((await denial.json()).renewUrl, "https://admin.blasto.dev/renew")
  const locked = await request(origin)
  assert.equal(locked.status, 402)
  assert.match(await locked.text(), /Renueve su licencia/)
  status = "offline"
  assert.equal((await request(origin)).status, 503)
})

test("signed-out health only says that the server runs", async () => {
  const { digest } = await import("../src/auth.ts")
  const db = memory()
  db.put("sso_session:" + await digest("session"), { sub: "alice", core_sid: "sid", until: Date.now() + 60000, checked_at: 0 })
  let status = "active", down = false
  const config = { ...env, CORE_SSO_URL: "https://core.test", ADMIN: { fetch: async () => checkin(status) },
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
  db.get("license/installation").at -= 60000
  status = "suspended_unpaid"
  assert.equal((await get()).status, 402)
})

test("switcher requires authentication, uses signed products and Core scopes, and preserves suspension", async () => {
  const { digest } = await import("../src/auth.ts")
  const db = memory()
  const key = "sso_session:" + await digest("session")
  db.put(key, { sub: "alice", core_sid: "sid", until: Date.now() + 60000, checked_at: 0 })
  db.put("apiKey", await digest("paired"))
  let suspended = false
  const config = { ...env, PUBLIC_URL: "https://bots.test", ADMIN_PUBLIC_URL: "https://admin.test",
    VIBE_URL: "https://vibe.test", CORE_SSO_URL: "https://core.test",
    CORE: { fetch: async () => Response.json({ active: true, sub: "alice", app_role: "reader",
      permissions: ["admin:read"], product_scopes: ["bots", "vibe"] }) },
    ADMIN: { fetch: async () => suspended ? checkin("suspended_unpaid") : Response.json({
      ok: true, ...manifest({ entitlements: { products: ["bots", "core"] } }), entitlements: { products: ["*"] },
    }) } }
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
  assert.deepEqual(switcher.entitled_apps.map(a => a.id), ["bots", "admin"])
  assert.equal((await get("session", "/api/state/unread")).headers.get("X-Blasto-Switcher-Revision"), String(switcher.revision))
  assert.match((await get("session", "/")).headers.get("Content-Security-Policy"), /img-src 'self'/)
  assert.deepEqual((await (await get("paired")).json()).switcher.entitled_apps.map(a => a.id), ["core", "bots"])
  db.get("license/installation").at -= 60000
  suspended = true
  const locked = await get("session")
  assert.equal(locked.status, 402)
  assert.equal((await locked.json()).code, "LICENSE_SUSPENDED")
})

test("only answers for signed-in people tell how long they took", async () => {
  const { digest } = await import("../src/auth.ts")
  const db = memory()
  db.put("sso_session:" + await digest("session"), { sub: "alice", core_sid: "sid", until: Date.now() + 60000, checked_at: Date.now(), permissions: [] })
  const app = { fetch: async () => { await new Promise(resolve => setTimeout(resolve, 30)); return Response.json({}) } }
  const service = runtime(app, db, { ...env, CORE_SSO_URL: "https://core.test", ADMIN: { fetch: async () => checkin() } }, async () => {})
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
  const settings = { ...env, CORE_SSO_URL: "https://core.test", ADMIN: { fetch: async () => checkin() },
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
