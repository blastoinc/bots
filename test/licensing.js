import test from "node:test"
import assert from "node:assert/strict"
import { createHmac, generateKeyPairSync, sign as signManifest } from "node:crypto"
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
  is_comped: false, is_free: false, is_trial: false, bots_entitled: true, evaluation_available: false,
  trial_days_remaining: null, expires_at: null,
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

test("workspace status recognizes the permanent free plan and offers evaluation", async () => {
  const app = new App(storage(), { BLASTO_LICENSE_SIGNING_SECRET: secret }, async () => {})
  const request = async (license_key) => {
    const response = await app.fetch(new Request("https://bots.example/api/license/" + (license_key ? "activate" : "status"), {
      ...(license_key && { method: "POST", body: JSON.stringify({ license_key }) }),
    }))
    assert.equal(response.status, 200)
    return response.json()
  }
  const status = await request(sign({
    plan: "free", expires_at: null, entitlements: { products: ["core", "vibe"], max_bots: 0 },
  }))
  assert.equal(status.is_free, true)
  assert.equal(status.is_comped, false)
  assert.equal(status.is_trial, false)
  assert.equal(status.bots_entitled, false)
  assert.equal(status.evaluation_available, true)
  assert.equal(status.valid, true)
})

const { runtime } = await import("../src/runtime.ts")
const { privateKey, publicKey } = generateKeyPairSync("ed25519")
const installationCache = "license/installation"

function installation(t) {
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const db = storage()
  function reply(fields = {}, status = 200, ok = status === 200) {
    const body = Buffer.from(JSON.stringify({
      issuedAt: new Date(now), nextCheckInAt: new Date(now + 86400000), expires_at: null,
      access: "active", state: "active", offlineGraceHours: 72, entitlements: { products: ["bots"] },
      ...fields,
    })).toString("base64url")
    const signed = body + "." + signManifest(null, Buffer.from(body), privateKey).toString("base64url")
    return Response.json({ ok, signed }, { status })
  }
  const http = t.mock.fn(async () => reply())
  const env = { ...admin, ADMIN: { fetch: http }, BLASTO_LICENSE_KEY: key,
    LICENSE_ED25519_PUBLIC_KEY: publicKey.export({ format: "der", type: "spki" }).toString("base64url") }
  const service = runtime({}, db, env, async () => {})
  const request = (path = "/api/setup") => service.fetch(new Request("https://bots.example" + path))
  return { db, env, http, request, reply, advance: ms => { now += ms } }
}

test("installation tolerates five minutes of skew without extending signed deadlines", async t => {
  const { env, http, reply } = installation(t)
  for (const offset of [1, 60000, 300000, 300001]) {
    http.mock.mockImplementation(async () => reply({ issuedAt: new Date(Date.now() + offset) }))
    assert.equal(await new Installation(storage(), env).allowed(), offset <= 300000)
  }
  for (const fields of [{ expires_at: new Date(Date.now()) }, { nextCheckInAt: new Date(Date.now()), offlineGraceHours: 0 }]) {
    http.mock.mockImplementation(async () => reply(fields))
    assert.equal(await new Installation(storage(), env).allowed(), false)
  }
})

test("installation coalesces refreshes and reuses matching approval for less than a minute", async t => {
  const { db, env, http, advance } = installation(t)
  const license = new Installation(db, env)
  assert.deepEqual(await Promise.all([license.allowed(), license.allowed()]), [true, true])
  advance(59999)
  assert.equal(await new Installation(db, env).allowed(), true)
  assert.equal(http.mock.callCount(), 1)
  advance(1)
  assert.equal(await license.allowed(), true)
  assert.equal(http.mock.callCount(), 2)
  http.mock.mockImplementation(async () => new Response(null, { status: 503 }))
  for (const change of [{ BLASTO_LICENSE_KEY: "changed" }, { ADMIN_PUBLIC_URL: "https://other.example" }])
    assert.equal(await new Installation(db, { ...env, ...change }).allowed(), false)
})

test("transient check-ins preserve the original approval without sliding grace", async t => {
  const { db, env, http, advance } = installation(t)
  const license = new Installation(db, env)
  assert.equal(await license.allowed(), true)
  const saved = db.get(installationCache)
  advance(60000)
  for (const response of [302, 408, 429, 503, "transport", "malformed", "unsigned"]) {
    http.mock.mockImplementation(async () => {
      if (response === "transport") throw Error("offline")
      if (response === "malformed") return new Response("{")
      if (response === "unsigned") return Response.json({ ok: true, signed: "invalid" })
      return new Response(null, { status: response })
    })
    assert.equal(await license.allowed(), true)
    assert.deepEqual(db.get(installationCache), saved)
  }
  assert.equal(http.mock.callCount(), 8)
  assert.ok(http.mock.calls.every(call => call.arguments[1].redirect === "manual"))
  advance(72 * 3600000 - 60000)
  assert.equal(await license.allowed(), false)
})

test("authoritative denials clear approval and return the suspension contract", async t => {
  const { db, env, http, advance, reply, request } = installation(t)
  for (const denial of [
    () => reply({ state: "revoked" }, 402),
    () => new Response(null, { status: 403 }),
    () => reply({ state: "revoked" }),
    () => reply({ state: "revoked" }, 200, false),
    () => reply({ state: "suspended_unpaid" }, 200, false),
  ]) {
    http.mock.mockImplementation(async () => reply())
    assert.equal(await new Installation(db, env).allowed(), true)
    advance(60000)
    http.mock.mockImplementation(async () => denial())
    const res = await request()
    assert.equal(res.status, 402)
    assert.equal((await res.json()).code, "LICENSE_SUSPENDED")
    assert.equal(db.get(installationCache), undefined)
  }
})

test("cold outage returns retryable unavailability on API and home", async t => {
  const { http, request } = installation(t)
  http.mock.mockImplementation(async () => { throw Error("offline") })
  const res = await request()
  assert.equal(res.status, 503)
  assert.equal(res.headers.get("Retry-After"), "30")
  assert.equal((await res.json()).code, "LICENSE_UNAVAILABLE")
  const home = await request("/")
  assert.equal(home.status, 503)
  assert.doesNotMatch(await home.text(), /License suspended/i)
})

test("a current license without Bots shows the evaluation offer and keeps the switcher free of upsells", async t => {
  const { env, http, reply, request } = installation(t)
  const renewUrl = "https://admin.example/evaluate?workspace=free"
  http.mock.mockImplementation(async () => reply({
    plan: "free", entitlements: { products: ["core", "vibe"] }, renewUrl,
  }))
  const home = await request("/")
  assert.equal(home.status, 200)
  const page = await home.text()
  assert.match(page, /Start a 14-day free evaluation/)
  assert.match(page, /Free Vibe workspace stays free forever/)
  assert.match(page, /https:\/\/admin\.example\/evaluate\?workspace=free/)
  assert.doesNotMatch(page, /\$\d/)
  assert.doesNotMatch(page, /License suspended/i)
  const api = await request("/api/setup")
  assert.equal(api.status, 403)
  const body = await api.json()
  assert.equal(body.code, "BOTS_EVALUATION_REQUIRED")
  assert.equal(body.renewUrl, renewUrl)
  assert.equal(http.mock.callCount(), 1)
  const cached = await request("/api/setup")
  assert.equal(cached.status, 403)
  assert.equal((await cached.json()).renewUrl, renewUrl)
  assert.equal(http.mock.callCount(), 1)
  assert.equal(await new Installation(storage(), env).allowed(), false)
})
