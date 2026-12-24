import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)

const { gate } = await import("../src/auth.ts")
const { loginPage } = await import("../src/ui.ts")
const { turnstileMode, verifyTurnstile } = await import("../src/turnstile.ts")

const owner = { username: "owner", password: "owner password" }
const invited = { ...owner, invite_code: "TEST" }
const keys = { TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET_KEY: "secret-key" }

function memory() {
  const map = new Map()
  return {
    get: key => structuredClone(map.get(key)),
    put: (key, value) => map.set(key, structuredClone(value)),
    delete: key => map.delete(key),
  }
}

function siteverify(ok = true, extra = {}) {
  return async (url, init) => {
    assert.equal(String(url), "https://challenges.cloudflare.com/turnstile/v0/siteverify")
    const body = new URLSearchParams(init.body)
    assert.equal(body.get("secret"), keys.TURNSTILE_SECRET_KEY)
    return Response.json({
      success: ok && body.get("response") === "valid-token",
      hostname: extra.hostname ?? "local",
      action: extra.action ?? "login",
    })
  }
}

async function request(db, path, { method = "GET", data, headers = {}, env = {}, http } = {}) {
  const req = new Request("https://local" + path, {
    method, headers: { "CF-Connecting-IP": "203.0.113.9", ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  return gate(req, db, http ?? (async () => { throw Error("Unexpected fetch") }), { BLASTO_INVITE_CODES: "TEST", ...env })
}

test("Turnstile stays off without keys and forms work without a token", async () => {
  assert.equal(turnstileMode({}), "off")
  const db = memory()
  const page = await request(db, "/")
  const html = await page.text()
  assert.doesNotMatch(html, /class="cf-turnstile"|challenges\.cloudflare\.com/)
  assert.equal(page.headers.get("Content-Security-Policy"), null)
  assert.equal(html, loginPage(true, false, "en"))
  assert.equal((await request(db, "/api/setup", { method: "POST", data: invited })).status, 200)
  assert.equal((await request(db, "/api/login", { method: "POST", data: owner })).status, 200)
  assert.equal((await request(db, "/api/auth/forgot-password", { method: "POST", data: { email: "owner@example.com" } })).status, 200)
})

test("enabled Turnstile renders widgets, allows CSP and accepts a valid token", async () => {
  const db = memory()
  const http = siteverify(true, { action: "setup" })
  const page = await request(db, "/", { env: keys })
  const html = await page.text()
  assert.match(html, /class="cf-turnstile" data-sitekey="site-key" data-action="setup"/)
  assert.match(html, /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/)
  const csp = page.headers.get("Content-Security-Policy")
  assert.match(csp, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/)
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com/)
  assert.match(csp, /connect-src[^;]*https:\/\/challenges\.cloudflare\.com/)
  assert.equal((await request(db, "/api/setup", {
    method: "POST", data: { ...invited, "cf-turnstile-response": "valid-token" }, env: keys, http,
  })).status, 200)
  const loginPageHtml = await (await request(db, "/", { env: keys })).text()
  assert.match(loginPageHtml, /data-action="login"/)
  assert.match(loginPageHtml, /data-action="forgot-password"/)
  assert.match(loginPageHtml, /data-action="reset-password"/)
  assert.match(loginPageHtml, /data-action="verify-email"/)
})

test("enabled Turnstile rejects missing, invalid and mismatched tokens before auth", async () => {
  const db = memory()
  await request(db, "/api/setup", {
    method: "POST", data: { ...invited, "cf-turnstile-response": "valid-token" }, env: keys,
    http: siteverify(true, { action: "setup" }),
  })
  const missing = await request(db, "/api/login", { method: "POST", data: owner, env: keys, http: siteverify() })
  assert.equal(missing.status, 400)
  const invalid = await request(db, "/api/login", {
    method: "POST", data: { ...owner, "cf-turnstile-response": "bad-token" }, env: keys, http: siteverify(),
  })
  assert.equal(invalid.status, 403)
  const mismatch = await request(db, "/api/login", {
    method: "POST", data: { ...owner, "cf-turnstile-response": "valid-token" }, env: keys,
    http: siteverify(true, { hostname: "evil.example", action: "login" }),
  })
  assert.equal(mismatch.status, 403)
  const action = await request(db, "/api/login", {
    method: "POST", data: { ...owner, "cf-turnstile-response": "valid-token" }, env: keys,
    http: siteverify(true, { action: "setup" }),
  })
  assert.equal(action.status, 403)
  assert.equal((await request(db, "/api/login", {
    method: "POST", data: { ...owner, "cf-turnstile-response": "valid-token" }, env: keys, http: siteverify(),
  })).status, 200)
})

test("partial Turnstile configuration fails closed", async () => {
  const db = memory()
  for (const env of [
    { TURNSTILE_SITE_KEY: "site-key" },
    { TURNSTILE_SECRET_KEY: "secret-key" },
    { TURNSTILE_REQUIRED: "true" },
  ]) {
    assert.equal(turnstileMode(env), "closed")
    const res = await request(db, "/api/setup", { method: "POST", data: invited, env })
    assert.equal(res.status, 403)
  }
  assert.equal(db.get("owner"), undefined)
})

test("Turnstile covers waitlist and recovery and leaves bearer calls and Core callbacks alone", async () => {
  const db = memory()
  const setupHttp = siteverify(true, { action: "setup" })
  assert.equal((await request(db, "/api/setup", {
    method: "POST", data: { ...invited, "cf-turnstile-response": "valid-token" }, env: keys, http: setupHttp,
  })).status, 200)
  const waitlist = await request(db, "/api/v1/waitlist", {
    method: "POST", data: { name: "Ana", email: "ana@example.com" }, env: keys, headers: { Origin: "https://blasto.dev" },
  })
  assert.equal(waitlist.status, 400)
  assert.equal(waitlist.headers.get("Access-Control-Allow-Origin"), "*")
  assert.equal((await request(db, "/api/auth/forgot-password", {
    method: "POST", data: { email: "owner@example.com" }, env: keys,
  })).status, 400)
  assert.equal((await request(db, "/api/auth/reset-password", {
    method: "POST", data: { token: "x", password: "changed password" }, env: keys,
  })).status, 400)
  assert.equal((await request(db, "/api/auth/verify-email/confirm", {
    method: "POST", data: { token: "x" }, env: keys,
  })).status, 400)

  const cookie = (await request(db, "/api/login", {
    method: "POST", data: { ...owner, "cf-turnstile-response": "valid-token" }, env: keys, http: siteverify(),
  })).headers.get("set-cookie")
  const key = await (await request(db, "/api/security/apiKey", {
    method: "POST", data: {}, env: keys, headers: { Cookie: cookie.split(";")[0] },
  })).json()
  assert.equal((await request(db, "/api/auth/session", {
    env: keys, headers: { Authorization: "Bearer " + key.key },
  })).status, 200)

  const sso = await request(memory(), "/api/auth/sso/callback?state=missing", {
    env: { ...keys, CORE_SSO_URL: "https://core.test" },
  })
  assert.doesNotMatch(await sso.text(), /bot check|Turnstile|anti-bots/i)
})

test("login allows five failed attempts and then returns 429", async () => {
  const db = memory()
  await request(db, "/api/setup", { method: "POST", data: invited })
  for (let i = 0; i < 5; i++)
    assert.equal((await request(db, "/api/login", { method: "POST", data: { ...owner, password: "wrong-password" } })).status, 401)
  const blocked = await request(db, "/api/login", { method: "POST", data: owner })
  assert.equal(blocked.status, 429)
  assert.equal((await request(db, "/api/login", {
    method: "POST", data: { ...owner, password: "wrong-password" }, headers: { "CF-Connecting-IP": "203.0.113.10" },
  })).status, 401)
})

test("verifyTurnstile requires success, hostname and action", async () => {
  const env = keys
  const http = async (_url, init) => {
    const token = new URLSearchParams(init.body).get("response")
    return Response.json({ success: token === "ok", hostname: "bots.test", action: "login" })
  }
  assert.equal(await verifyTurnstile("ok", env, "203.0.113.9", "login", "bots.test", http), true)
  assert.equal(await verifyTurnstile("no", env, "203.0.113.9", "login", "bots.test", http), false)
  assert.equal(await verifyTurnstile("ok", env, "203.0.113.9", "setup", "bots.test", http), false)
  assert.equal(await verifyTurnstile("ok", env, "203.0.113.9", "login", "other.test", http), false)
})
