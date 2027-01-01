import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { gate } = await import("../src/auth.ts")

function memory() {
  const map = new Map()
  return { map, get: key => structuredClone(map.get(key)), put: (key, value) => map.set(key, structuredClone(value)), delete: key => map.delete(key),
    list: ({ prefix = "" } = {}) => [...map].filter(([key]) => key.startsWith(prefix)) }
}
const never = async url => { throw Error("Unexpected request to " + url) }

const active = {
  ok: true, api_version: "1", mode: "free", valid: true, status: "active", plan: "community", is_comped: false, is_trial: false,
  trial_days_remaining: null, expires_at: null, entitlements: { products: ["*"] }, grace_until: null,
}

test("license routes answer the same constant and never read a submitted key", async t => {
  const http = t.mock.method(globalThis, "fetch", never)
  const db = memory()
  db.put("license", { key: "old", status: "expired" })
  const before = structuredClone([...db.map])
  const app = new App(db, { BLASTO_LICENSE_KEY: "old", BLASTO_ADMIN_URL: "https://admin.example" }, async () => {})
  for (const [method, path, body] of [["GET", "status"], ["POST", "activate", '{"license_key":"private"}'], ["POST", "redeem", "not json"]]) {
    const req = new Request("https://bots.test/api/license/" + path, { method, body })
    const res = await app.fetch(req)
    assert.equal(res.status, 200, path)
    assert.equal(res.headers.get("cache-control"), "no-store")
    assert.equal(await res.text(), JSON.stringify(active))
    assert.equal(req.bodyUsed, false)
  }
  assert.equal((await app.fetch(new Request("https://bots.test/api/license/other"))).status, 404)
  assert.deepEqual([...db.map], before)
  assert.equal(http.mock.callCount(), 0)
})

test("capabilities say that access is open and whether a new instance needs its setup code", async () => {
  for (const [env, setup_code_required] of [[{}, true], [{ BLASTO_INVITE_CODES: "A" }, true], [{ BLASTO_LOCAL_MODE: "true" }, false], [{ CORE_SSO_URL: "https://core.test" }, false]])
    for (const headers of [{}, { "X-Blasto-User-Id": "other" }]) {
      const app = new App(memory(), env, async () => {})
      const { capabilities } = await (await app.fetch(new Request("https://bots.test/api/health", { headers }))).json()
      const { invite_only_signup, waitlist, waitlist_enabled, invite_codes } = capabilities
      assert.deepEqual({ invite_only_signup, waitlist, waitlist_enabled, invite_codes, setup_code_required: capabilities.setup_code_required },
        { invite_only_signup: false, waitlist: false, waitlist_enabled: false, invite_codes: false, setup_code_required })
    }
})

function instance(env = {}, host = "https://bots.test") {
  const db = memory()
  const send = (path, body, headers = {}) => gate(new Request(host + path, {
    headers: { "Accept-Language": "en", ...headers }, ...(body && { method: "POST", body: JSON.stringify(body) }),
  }), db, never, env)
  const owner = { username: "owner", password: "correct horse" }
  return { db, send, claim: (data, headers) => send("/api/setup", { ...owner, ...data }, headers) }
}

test("a public instance without a setup code cannot be claimed and explains how to set one", async () => {
  for (const env of [{}, { BLASTO_SETUP_CODE: "  " }, { BLASTO_INVITE_CODES: "OLD" }]) {
    const { db, send, claim } = instance(env)
    for (const data of [{}, { setup_code: "" }, { setup_code: "OLD" }, { invite_code: "OLD" }]) {
      const res = await claim(data)
      assert.equal(res.status, 503)
      const body = await res.json()
      assert.equal(body.error, "SETUP_CODE_NOT_CONFIGURED")
      assert.match(body.message, /BLASTO_SETUP_CODE/)
    }
    assert.equal(db.get("owner"), undefined)
    assert.match(await (await send("/")).text(), /This installation has no setup code yet/)
  }
})

test("only the setup code claims a public instance", async () => {
  const env = { BLASTO_SETUP_CODE: "correct-Code" }
  for (const field of ["setup_code", "invite_code", "inviteCode"]) {
    const { db, send, claim } = instance(env)
    for (const data of [{}, { [field]: "" }, { [field]: "correct-code" }, { [field]: "correct-Code-and-more" }, { [field]: 1 }]) {
      const res = await claim(data, { "Accept-Language": "es", "CF-Connecting-IP": "192.0.2." + Math.random() })
      assert.equal(res.status, 403)
      const body = await res.json()
      assert.deepEqual([body.error, body.locale], ["SETUP_CODE_INVALID", "es"])
      assert.match(body.message, /código de configuración/)
    }
    assert.equal(db.get("owner"), undefined)
    const session = async () => (await send("/api/auth/session")).json()
    assert.deepEqual([(await session()).setup_required, (await session()).setup_code_required], [true, true])
    const page = await (await send("/")).text()
    assert.match(page, /name="setup_code"/)
    assert.doesNotMatch(page, /correct-Code|This installation has no setup code yet|waitlist/)
    assert.equal((await claim({ [field]: " correct-Code " })).status, 200)
    assert.equal(db.get("owner").username, "owner")
    assert.doesNotMatch(JSON.stringify([...db.map]), /correct-Code/)
    assert.deepEqual([(await session()).setup_required, (await session()).setup_code_required], [false, false])
    // The code opens an instance once. It is not a way into a claimed one.
    assert.equal((await claim({ [field]: "correct-Code" })).status, 409)
  }
})

test("guesses are limited for each client, also when they arrive together", async () => {
  const { db, claim } = instance({ BLASTO_SETUP_CODE: "right" })
  const from = ip => ({ "CF-Connecting-IP": ip })
  const guesses = await Promise.all(Array.from({ length: 12 }, () => claim({ setup_code: "wrong" }, from("192.0.2.1"))))
  assert.deepEqual(guesses.map(res => res.status).sort(), [...Array(5).fill(403), ...Array(7).fill(429)])
  const blocked = await claim({ setup_code: "right" }, from("192.0.2.1"))
  assert.equal(blocked.status, 429)
  assert.equal((await blocked.json()).error, "RATE_LIMITED")
  assert.equal(db.get("owner"), undefined)
  assert.equal((await claim({ setup_code: "right" }, from("192.0.2.2"))).status, 200)
})

test("local mode needs no code on this computer only", async () => {
  const env = { BLASTO_LOCAL_MODE: "true" }
  for (const host of ["http://localhost:8080", "http://127.0.0.1:8080"]) {
    const { send, claim } = instance(env, host)
    assert.equal((await (await send("/api/auth/session")).json()).setup_code_required, false)
    assert.doesNotMatch(await (await send("/")).text(), /name="setup_code"/)
    assert.equal((await claim()).status, 200)
  }
  assert.equal((await instance(env, "https://bots.test").claim()).status, 503)
  assert.equal((await instance({}, "http://localhost:8080").claim()).status, 503)
})
