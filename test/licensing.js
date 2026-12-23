import test from "node:test"
import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { Installation, Licensing, verifyOffline } = await import("../src/licensing.ts")
const { App } = await import("../src/app.ts")

const secret = "test secret"
const admin = { BLASTO_ADMIN_URL: "https://admin.example/" }
const trial = {
  plan: "trial", tenant_id: "t", license_id: "l",
  expires_at: new Date(Date.now() + 36 * 3600000).toISOString(),
  entitlements: { products: ["bots"], max_bots: 5 },
}
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  return "BLASTO-" + body + "." + createHmac("sha256", secret).update(body).digest("base64url")
}
function storage() {
  const map = new Map()
  return { get: key => structuredClone(map.get(key)), put: (k,v) => map.set(k,structuredClone(v)), delete: k => map.delete(k), map }
}
const key = sign(trial)
const verified = { ...trial, valid: true, ok: true, status: "active" }
const selfHosted = {
  ok: true, api_version: "1", mode: "self_hosted", valid: true, status: "active", plan: "self_hosted",
  is_comped: false, is_trial: false, trial_days_remaining: null, expires_at: null,
  entitlements: {
    products: ["core","vibe","bots","pulse"], max_users: 0, max_workers: 0, max_bots: 0,
    max_projects: 0, storage_gb: 0, shared_spaces: true, ai_features: true,
  }, grace_until: null,
}

test("self-hosted status needs no storage writes or Admin requests", async t => {
  const http = t.mock.method(globalThis, "fetch", () => { throw Error() })
  const db = storage()
  for (const env of [{}, admin]) assert.deepEqual(await new Licensing(db, env).status(), selfHosted)
  assert.equal(db.map.size, 0)
  assert.equal(http.mock.callCount(), 0)
})

test("offline HMAC authenticates the encoded body and checks trial expiration", async () => {
  const status = await verifyOffline(key, secret)
  assert.equal(status.valid, true)
  assert.equal(status.trial_days_remaining, 2)
  assert.equal(await verifyOffline(key, "wrong"), null)
  assert.equal(await verifyOffline(key.replace("BLASTO-", "BLASTO-X"), secret), null)
  assert.equal((await verifyOffline(sign({ ...trial, expires_at: "2000-01-01" }), secret)).status, "expired")
  const env = { BLASTO_LICENSE_SIGNING_SECRET: secret }
  const db = storage()
  const license = new Licensing(db, env)
  assert.deepEqual(await license.activate(key), status)
  await assert.rejects(license.activate("bad"))
  assert.deepEqual(await new Licensing(db, env).status(), status)
})

test("online verification caches only for the approved key and respects expiry and revocation", async t => {
  const db = storage()
  const env = { ...admin, BLASTO_LICENSE_KEY: key, BLASTO_LICENSE_SIGNING_SECRET: secret }
  let reply = verified
  const http = t.mock.method(globalThis, "fetch", async () => {
    if (!reply) throw Error("offline")
    return Response.json(reply)
  })
  const status = overrides => new Licensing(db, { ...env, ...overrides }).status()
  assert.equal((await status()).mode, "online")
  const [url, init] = http.mock.calls[0].arguments
  assert.equal(url, admin.BLASTO_ADMIN_URL + "api/licenses/verify")
  assert.equal(init.method, "POST")
  assert.deepEqual(JSON.parse(init.body), { license_key: key })
  reply = null
  const grace = await status()
  assert.equal(grace.mode, "grace")
  assert.equal(grace.grace_until, trial.expires_at)
  assert.equal((await status({ BLASTO_LICENSE_KEY: "another" })).valid, false)
  assert.equal((await status({ BLASTO_LICENSE_GRACE_HOURS: "0" })).valid, false)
  reply = { ...verified, status: "revoked", valid: false }
  assert.equal((await status()).status, "revoked")
  reply = null
  assert.equal((await status()).valid, false)
})

test("license requests use the ADMIN service binding when present", async t => {
  const http = t.mock.method(globalThis, "fetch", () => { throw Error() })
  const calls = []
  const ADMIN = { fetch: async (url, init) => { calls.push([url, init.method]); return Response.json(verified) } }
  const env = { ...admin, ADMIN, BLASTO_LICENSE_KEY: key, LICENSE_ED25519_PUBLIC_KEY: "test" }
  assert.equal((await new Licensing(storage(), env).status()).valid, true)
  // An unsigned reply is still denied through the binding.
  assert.equal(await new Installation(storage(), env).allowed(), false)
  assert.deepEqual(calls, [
    ["https://admin.example/api/licenses/verify", "POST"],
    ["https://admin.example/api/v1/licenses/checkin", "POST"],
  ])
  assert.equal(http.mock.callCount(), 0)
})

test("grace defaults to seven days from verification and cannot slide", async t => {
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const http = t.mock.method(globalThis, "fetch", async () => Response.json({ ...verified, plan: "pro", expires_at: null }))
  const license = new Licensing(storage(), admin)
  await license.activate(key)
  http.mock.mockImplementation(async () => new Response(null, { status: 503 }))
  now += 167 * 3600000
  assert.equal((await license.status()).valid, true)
  now += 3600000
  assert.equal((await license.status()).valid, false)
})

test("license API activates and redeems without disclosing keys or creating team state", async t => {
  const db = storage()
  const app = new App(db, admin, async () => {})
  const request = (path, data) => app.fetch(new Request("https://bots.example/api/license/" + path,
    data ? { method: "POST", body: JSON.stringify(data) } : {}))
  assert.deepEqual(await (await request("status")).json(), selfHosted)
  assert.equal((await request("activate", {})).status, 400)
  assert.equal((await request("redeem")).status, 404)
  const http = t.mock.method(globalThis, "fetch", async url => Response.json(url.endsWith("/redeem")
    ? { ok: true, license_key: "issued", license: { ...verified, license_key: "issued" } } : verified))
  assert.equal((await request("activate", { license_key: key })).status, 200)
  const data = { email: "owner@example.com", code: "CODE" }
  const result = await (await request("redeem", data)).json()
  assert.equal(result.is_trial, true)
  assert.equal(JSON.stringify(result).includes("issued"), false)
  const [url, init] = http.mock.calls[1].arguments
  assert.equal(url, admin.BLASTO_ADMIN_URL + "api/licenses/redeem")
  assert.equal(init.method, "POST")
  assert.deepEqual(JSON.parse(init.body), data)
  assert.equal((await (await request("status")).json()).valid, true)
  assert.deepEqual(JSON.parse(http.mock.calls[2].arguments[1].body), { license_key: "issued" })
  assert.equal(db.get("team"), undefined)
})

test("workspace activation stays separate from the installation key and other workspaces", async () => {
  const app = new App(storage(), { BLASTO_LICENSE_KEY: key, BLASTO_LICENSE_SIGNING_SECRET: secret }, async () => {})
  const request = async (workspace, license_key) => {
    const response = await app.fetch(new Request("https://bots.example/api/license/" + (license_key ? "activate" : "status"), {
      headers: { "X-Blasto-Workspace-Id": workspace },
      ...(license_key && { method: "POST", body: JSON.stringify({ license_key }) }),
    }))
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.deepEqual(await request("one"), selfHosted)
  await request("one", sign({ ...trial, plan: "free_comp" }))
  assert.equal((await request("one")).is_comped, true)
  assert.deepEqual(await request("two"), selfHosted)
  assert.equal((await request("default")).is_trial, true)
})
