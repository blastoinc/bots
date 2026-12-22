import test from "node:test"
import assert from "node:assert/strict"
import { register, isBuiltin } from "node:module"
import { generateKeyPairSync, sign, createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { createServer } from "node:net"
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
const pub = publicKey.export({ format: "jwk" }).x
function manifest(status = "active", nonce) {
  const body = Buffer.from(JSON.stringify({ product: "bots", status, nonce,
    license_sha256: createHash("sha256").update("key").digest("hex"),
    expires_at: new Date(Date.now() + 7 * 86400000).toISOString() })).toString("base64url")
  return body + "." + sign(null, Buffer.from(body), privateKey).toString("base64url")
}
const env = { BLASTO_LOCAL_MODE: "true", BLASTO_LICENSE_KEY: "key", LICENSE_ED25519_PUBLIC_KEY: pub,
  LICENSE_MANIFEST: manifest() }
function memory() {
  const db = new Map()
  db.put = db.set
  return db
}
test("signed approval, bounded grace, denial, paused work and renewal", async t => {
  assert.equal(await verifyManifest("A" + manifest(), pub), null)
  let status = "active"
  t.mock.method(globalThis, "fetch", async (_, init) => {
    if (status === "offline") throw Error()
    return Response.json({ manifest: manifest(status, JSON.parse(init.body).nonce) })
  })
  const db = memory()
  db.put("team", "preserved")
  let runs = 0
  const service = runtime({ alarm() { runs++ } }, db, env, async () => {})
  const page = () => service.fetch(new Request("http://localhost/"))
  assert.equal((await page()).status, 200)
  status = "offline"
  assert.equal((await page()).status, 200)
  db.get("license/installation").at -= 72 * 3600000
  assert.equal((await page()).status, 402)
  for (status of ["unpaid", "revoked", "expired"]) {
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
  t.mock.method(globalThis, "fetch", async () => Response.json({ valid: true, status: "active" }))
  for (const host of ["localhost", "app.localhost", "127.0.0.1", "[::1]", "localhost.example"]) {
    for (const enabled of [true, false]) {
      const service = runtime({}, memory(), { ...env, BLASTO_LOCAL_MODE: String(enabled) }, async () => {})
      const res = await service.fetch(new Request("http://" + host + "/api/setup", {
        method: "POST", body: JSON.stringify({ username: "owner", password: "test password" }),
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

test("loopback preflight, localized lock and denial invalidate cached approval", async t => {
  let status = "active"
  t.mock.method(globalThis, "fetch", async () => {
    if (status === "offline") throw Error()
    return Response.json({ valid: status === "active", status })
  })
  const service = runtime({}, memory(), env, async () => {})
  const request = (origin, method = "GET") => service.fetch(new Request("http://localhost/", {
    method, headers: { Origin: origin, "Accept-Language": "es" },
  }))
  const origin = "http://app.localhost:3000"
  assert.equal((await request(origin, "OPTIONS")).headers.get("Access-Control-Allow-Origin"), origin)
  assert.equal((await request("https://localhost.example", "OPTIONS")).status, 403)
  assert.equal((await request(origin)).status, 200)
  status = "unpaid"
  const locked = await request(origin)
  assert.equal(locked.status, 402)
  assert.match(await locked.text(), /Renueve su licencia/)
  status = "offline"
  assert.equal((await request(origin)).status, 402)
})
