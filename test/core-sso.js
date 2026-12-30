import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)

const { digest, gate } = await import("../src/auth.ts")
const { App } = await import("../src/app.ts")
const { loginPage, ssoPage } = await import("../src/ui.ts")
const { catalogs: { en, es } } = await import("../src/i18n/messages.ts")

const issuer = "https://core.test", origin = "https://bots.test"
const logoutEvent = "http://schemas.openid.net/event/backchannel-logout"
const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
const pair = () => crypto.subtle.generateKey(
  { ...rsa, modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1) }, true, ["sign", "verify"])
const keys = await pair(), otherKeys = await pair()
const jwk = { ...await crypto.subtle.exportKey("jwk", keys.publicKey), kid: "test" }
const base64 = data => Buffer.from(data).toString("base64url")
const seconds = () => Math.floor(Date.now() / 1000)
async function jwt(claims, { typ = "JWT", alg = "RS256", key = keys } = {}) {
  const body = [{ alg, kid: "test", typ }, { iss: issuer, aud: "bots", iat: seconds(), exp: seconds() + 300, ...claims }]
    .map(part => base64(JSON.stringify(part))).join(".")
  return body + "." + base64(await crypto.subtle.sign(rsa, key.privateKey, Buffer.from(body)))
}
const logoutToken = (claims, options) =>
  jwt({ sid: "core-sid", jti: "1", events: { [logoutEvent]: {} }, ...claims }, { typ: "logout+jwt", ...options })

const member = { active: true, sub: "u1", username: "ada", email: "ada@example.org", core_role: "member",
  app_role: "member", permissions: ["bots:read", "bots:chat", "bots:manage"] }
const viewer = { ...member, app_role: "viewer", permissions: ["bots:read"] }
const noAccess = { ...member, app_role: "none", permissions: [] }
const installer = { ...member, sub: "owner", username: "owner", core_role: "owner", app_role: "admin" }

function client(settings = {}, base = origin) {
  const map = new Map(), calls = [], jar = new Map(), tasks = []
  const db = {
    get: key => structuredClone(map.get(key)),
    put: (key, value) => { map.set(key, structuredClone(value)) },
    delete: key => map.delete(key),
    list({ prefix = "", reverse, limit } = {}) {
      const rows = [...map].filter(([key]) => key.startsWith(prefix)).sort()
      return structuredClone((reverse ? rows.reverse() : rows).slice(0, limit))
    },
  }
  let nonce
  const core = {
    calls, user: member, down: false, token: null, idToken: {},
    async fetch(request) {
      const { origin, pathname } = new URL(request.url)
      const form = new URLSearchParams(await request.text())
      assert.equal(origin, issuer)
      calls.push({ path: pathname, form })
      if (core.down) throw Error("offline")
      if (pathname === "/.well-known/jwks.json") return Response.json({ keys: [jwk] })
      assert.equal(request.method, "POST")
      assert.equal(form.get("client_id"), "bots")
      assert.equal(form.get("client_secret"), "test-only")
      if (pathname === "/token") return core.token ??
        Response.json({ id_token: await jwt({ sid: "core-sid", sub: core.user.sub, nonce, ...core.idToken }) })
      if (pathname === "/introspect") {
        assert.equal(form.get("app"), "bots")
        return Response.json(core.user.active ? { sid: "core-sid", exp: seconds() + 300, ...core.user } : { active: false })
      }
      assert.equal(pathname, "/revoke")
      return Response.json({ ok: true })
    },
  }
  const env = { CORE_SSO_URL: issuer + "/", CORE_SSO_CLIENT_SECRET: "test-only", CORE: core, ...settings }
  const http = async () => { throw Error("Unexpected fetch") }
  const app = new App(db, env, async () => {})
  async function send(path, { method = "GET", body, headers = {}, cookies = true, via = http } = {}) {
    const request = new Request(base + path, {
      method, body: body instanceof URLSearchParams ? body : JSON.stringify(body),
      headers: { ...(cookies && jar.size && { Cookie: [...jar].map(item => item.join("=")).join("; ") }), ...headers },
    })
    const admitted = await gate(request, db, via, env, task => tasks.push(task))
    const response = admitted instanceof Response ? admitted : await app.fetch(admitted ?? request)
    if (cookies) for (const header of response.headers.getSetCookie()) {
      const [, name, value] = header.match(/^([^=]+)=([^;]*)/)
      if (value) jar.set(name, value)
      else jar.delete(name)
    }
    return response
  }
  async function start() {
    const response = await send("/api/auth/sso/login")
    assert.equal(response.status, 302)
    const url = new URL(response.headers.get("location"))
    nonce = url.searchParams.get("nonce")
    return { response, url, query: url.searchParams }
  }
  const callback = query => send("/api/auth/sso/callback?" + new URLSearchParams(query))
  async function silent() {
    const response = await send("/")
    assert.equal(response.status, 302)
    const url = new URL(response.headers.get("location"))
    nonce = url.searchParams.get("nonce")
    return { response, url, query: url.searchParams }
  }
  return {
    core, map, db, jar, send, start, silent, callback,
    /** Waits for work that no request waited for. */
    settled: () => Promise.all(tasks.splice(0)),
    async login(user = member) {
      core.user = user
      jar.delete("__Host-team")
      jar.delete("blasto_bots")
      const { query } = await start()
      return callback({ code: "test-code", state: query.get("state") })
    },
    state: async headers => (await send("/api/state", { headers })).status,
    sessions: () => [...map.keys()].filter(key => key.startsWith("sso_session:")),
    count: path => calls.filter(call => call.path === path).length,
    backchannel: token => send("/api/auth/sso/backchannel-logout",
      { method: "POST", cookies: false, body: new URLSearchParams({ logout_token: token }) }),
  }
}
function clock(t) {
  const real = Date.now
  let offset = 0
  t.mock.method(Date, "now", () => real() + offset)
  return ms => { offset += ms }
}
const post = body => ({ method: "POST", body })

test("Core sign-in uses PKCE, state and nonce and starts a local session", async () => {
  const c = client()
  const status = await (await c.send("/api/auth/session")).json()
  assert.deepEqual(status, { authenticated: false, setup_required: false, setup_code_required: false, sso_enabled: true, sso_login_url: "/api/auth/sso/login" })
  const { response, url, query } = await c.start()
  assert.equal(url.origin + url.pathname, issuer + "/authorize")
  assert.match(response.headers.get("set-cookie"),
    /^__Host-blasto-sso-state=[^;]+; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=300$/)
  assert.deepEqual(["response_type", "client_id", "redirect_uri", "scope", "code_challenge_method"].map(key => query.get(key)),
    ["code", "bots", origin + "/api/auth/sso/callback", "openid profile email", "S256"])

  const done = await c.callback({ code: "test-code", state: query.get("state") })
  assert.equal(done.status, 302)
  assert.equal(done.headers.get("location"), "/")
  assert.deepEqual([...c.jar.keys()], ["__Host-team"])
  const { form } = c.core.calls.find(call => call.path === "/token")
  assert.equal(form.get("grant_type"), "authorization_code")
  assert.equal(form.get("redirect_uri"), origin + "/api/auth/sso/callback")
  const hash = await crypto.subtle.digest("SHA-256", Buffer.from(form.get("code_verifier")))
  assert.equal(base64(hash), query.get("code_challenge"))

  const { authenticated, user } = await (await c.send("/api/auth/session")).json()
  assert.equal(authenticated, true)
  assert.deepEqual(user, { sub: "u1", username: "ada", email: "ada@example.org", role: "member", permissions: member.permissions })
  assert.equal(await c.state(), 200)
  assert.ok(!JSON.stringify([...c.map]).includes(c.jar.get("__Host-team")), "Only the token hash is stored")
})

test("server calls fall back to fetch and local HTTP uses plain cookie names", async () => {
  const c = client({ CORE: undefined }, "http://localhost:8787")
  const { response, query } = await c.start()
  assert.match(response.headers.get("set-cookie"), /^blasto_sso_state=[^;]+; HttpOnly; SameSite=Lax/)
  const via = (url, init) => c.core.fetch(new Request(url, init))
  const done = await c.send("/api/auth/sso/callback?" + new URLSearchParams({ code: "x", state: query.get("state") }), { via })
  assert.equal(done.status, 302)
  assert.deepEqual([...c.jar.keys()], ["blasto_bots"])
})

test("callback rejects wrong state, refusals, bad ID tokens and accounts without Bots access", async () => {
  const c = client()
  await c.start()
  assert.equal((await c.callback({ code: "x", state: "wrong" })).status, 400)
  assert.equal(c.count("/token"), 0)
  assert.ok(!c.jar.has("__Host-blasto-sso-state"))

  const { query } = await c.start()
  const refused = await c.callback({ error: "access_denied", state: query.get("state") })
  assert.equal(refused.status, 403)
  assert.match(refused.headers.get("content-type"), /text\/html/)
  const refusedHtml = await refused.text()
  assert.ok(refusedHtml.includes(en.ssoDenied))
  assert.match(refusedHtml, /id="auth-error"[^>]*role="alert"[^>]*aria-live="assertive"/)
  assert.doesNotMatch(refusedHtml, /id="auth-error"[^>]*\shidden/)

  for (const claims of [{ nonce: "other" }, { aud: "vibe" }, { iss: "https://other.test" }, { exp: seconds() - 60 }]) {
    c.core.idToken = claims
    assert.equal((await c.login()).status, 400, JSON.stringify(claims))
  }
  c.core.idToken = {}
  for (const user of [noAccess, { ...noAccess, app_role: undefined }, { active: false, sub: "u1" }]) {
    const denied = await c.login(user)
    assert.equal(denied.status, 403)
    assert.match(await denied.text(), /core\.test\/logout\?post_logout_redirect_uri=https%3A%2F%2Fbots\.test%2F/)
  }
  assert.equal(c.jar.has("__Host-team"), false)
  assert.deepEqual(c.sessions(), [])
})

test("Core is asked again after 15 seconds and a withdrawn permission ends the session", async t => {
  const c = client(), advance = clock(t)
  await c.login()
  assert.equal(await c.state(), 200)
  assert.equal(c.count("/introspect"), 1)
  advance(15001)
  assert.equal(await c.state(), 200)
  assert.equal(c.count("/introspect"), 2)
  c.core.user = noAccess
  assert.equal(await c.state(), 200)
  advance(15001)
  assert.equal(await c.state(), 401)
  assert.deepEqual(c.sessions(), [])
})

test("requests that arrive together share one Core check, and a refusal ends them all", async t => {
  const c = client(), advance = clock(t)
  await c.login()
  const start = c.count("/introspect"), answer = c.core.fetch
  c.core.fetch = async request => { await new Promise(resolve => setTimeout(resolve, 20)); return answer(request) }
  const together = () => Promise.all([c.state(), c.state(), c.state()])
  advance(15001)
  assert.deepEqual(await together(), [200, 200, 200])
  assert.equal(c.count("/introspect"), start + 1)
  // The answer is shared only while it is on the way.
  advance(15001)
  c.core.down = true
  assert.deepEqual(await together(), [503, 503, 503])
  c.core.down = false
  assert.equal(await c.state(), 200)
  assert.equal(c.count("/introspect"), start + 3)
  advance(15001)
  c.core.user = noAccess
  assert.deepEqual(await together(), [401, 401, 401])
  assert.deepEqual(c.sessions(), [])
})

test("an active session is confirmed from 10 seconds on without anyone waiting", async t => {
  const c = client(), advance = clock(t)
  await c.login()
  const start = c.count("/introspect"), answer = c.core.fetch
  let release
  const hold = () => {
    const held = new Promise(resolve => { release = resolve })
    c.core.fetch = async request => { await held; return answer(request) }
  }
  advance(9900)
  assert.equal(await c.state(), 200)
  await c.settled()
  assert.equal(c.count("/introspect"), start, "Nothing to ask before 10 seconds, and nobody asks without a request")
  hold()
  advance(200)
  assert.deepEqual(await Promise.all([c.state(), c.state()]), [200, 200])
  assert.equal(await c.state(), 200)
  release()
  await c.settled()
  assert.equal(c.count("/introspect"), start + 1, "One question at a time")
  // Active all the time, so no request ever waits for the held answers.
  for (let i = 0; i < 3; i++) {
    hold()
    advance(12000)
    assert.equal(await c.state(), 200)
    release()
    await c.settled()
  }
  assert.equal(c.count("/introspect"), start + 4)
  advance(60000)
  hold()
  let done = false
  const late = c.state().finally(() => { done = true })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(done, false, "After a pause the first request waits")
  release()
  assert.equal(await late, 200)
})

test("15 seconds stay the limit while Core is slow or away", async t => {
  const c = client(), advance = clock(t)
  await c.login()
  const answer = c.core.fetch
  let release
  const held = new Promise(resolve => { release = resolve })
  c.core.fetch = async request => { await held; return answer(request) }
  advance(10001)
  assert.equal(await c.state(), 200)
  advance(5000)
  let done = false
  const late = c.state().finally(() => { done = true })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(done, false)
  release()
  assert.equal(await late, 200)
  await c.settled()
  // The answer is as old as its question, which was asked 5 seconds ago.
  c.core.fetch = answer
  const asked = c.count("/introspect")
  c.core.down = true
  advance(5100)
  assert.equal(await c.state(), 200)
  await c.settled()
  assert.equal(c.count("/introspect"), asked + 1)
  advance(5000)
  assert.equal(await c.state(), 503)
  c.core.down = false
  assert.equal(await c.state(), 200)
})

test("a refusal in the background counts at once, and a sign-out stays signed out", async t => {
  const c = client(), advance = clock(t)
  for (const user of [noAccess, { active: false }, { ...member, sub: "someone-else" }]) {
    await c.login()
    c.core.user = user
    advance(10001)
    assert.equal(await c.state(), 200)
    await c.settled()
    assert.deepEqual(c.sessions(), [])
    assert.equal(await c.state(), 401)
  }
  await c.login()
  const answer = c.core.fetch
  let release
  const held = new Promise(resolve => { release = resolve })
  c.core.fetch = async request => {
    if (new URL(request.url).pathname === "/introspect") await held
    return answer(request)
  }
  advance(10001)
  const token = c.jar.get("__Host-team")
  assert.equal(await c.state(), 200)
  await c.send("/api/logout", post({}))
  release()
  await c.settled()
  assert.deepEqual(c.sessions(), [])
  assert.equal(await c.state({ Authorization: "Bearer " + token }), 401)
})

test("an answer ends every session of the Core session, and never replaces a later one", async t => {
  const c = client(), advance = clock(t)
  await c.login()
  const [key] = c.sessions(), other = "sso_session:" + await digest("other")
  const answer = c.core.fetch
  let release
  const held = new Promise(resolve => { release = resolve })
  c.core.fetch = async request => { const response = await answer(request); await held; return response }
  advance(10001)
  assert.equal(await c.state(), 200)
  // Saved while the older answer was on its way.
  const later = { ...c.map.get(key), role: "viewer", permissions: [], checked_at: Date.now() + 1 }
  c.map.set(key, later)
  release()
  await c.settled()
  assert.deepEqual(c.map.get(key), later)
  c.core.fetch = answer
  c.map.set(other, { ...later, checked_at: Date.now() })
  c.core.user = noAccess
  advance(10001)
  assert.equal(await c.state(), 200)
  await c.settled()
  assert.deepEqual(c.sessions(), [], "A paired app with the same Core session is refused too")
})

test("a late refusal ends only the sessions that no later question confirmed", async t => {
  const c = client(), advance = clock(t), answer = c.core.fetch
  await c.login()
  const [old] = c.sessions()
  let release
  const held = new Promise(resolve => { release = resolve })
  c.core.user = noAccess
  c.core.fetch = async request => { const response = await answer(request); await held; return response }
  advance(10001)
  assert.equal(await c.state(), 200)
  // Core gives the permission back and the person signs in again before the refusal arrives.
  c.core.fetch = answer
  advance(1)
  await c.login()
  const [now] = c.sessions().filter(key => key !== old)
  release()
  await c.settled()
  assert.deepEqual(c.sessions(), [now])
  assert.equal(await c.state(), 200)
})

test("a refusal ends the other sessions even when the session that asked is gone", async t => {
  const c = client(), advance = clock(t), answer = c.core.fetch
  await c.login()
  await c.login()
  const [first, second] = c.sessions()
  let release
  const held = new Promise(resolve => { release = resolve })
  c.core.user = noAccess
  c.core.fetch = async request => { const response = await answer(request); await held; return response }
  advance(10001)
  assert.equal(await c.state(), 200)
  // The browser uses the second sign-in, so that is the session that asked.
  c.db.delete(second)
  release()
  await c.settled()
  assert.deepEqual([first, second].filter(key => c.map.has(key)), [])
})

test("a background answer that cannot be evaluated makes the next request wait for Core", async t => {
  const c = client(), advance = clock(t), answer = c.core.fetch, { Instance } = WebAssembly
  await c.login()
  let broken = false
  t.mock.method(WebAssembly, "Instance", function (...values) {
    if (broken) throw Error("broken")
    return new Instance(...values)
  })
  // The rules stop working once Core has answered.
  c.core.fetch = async request => { const response = await answer(request); broken = true; return response }
  advance(10001)
  assert.equal(await c.state(), 200)
  await c.settled()
  broken = false
  await assert.rejects(c.state(), { name: "BlastoRuntimeError" }, "Nobody gets in without a valid answer")
  broken = false
  c.core.fetch = answer
  assert.equal(await c.state(), 200)
})

test("a sign-in counts from the question to Core", async t => {
  const c = client(), advance = clock(t), answer = c.core.fetch
  c.core.fetch = async request => {
    const response = await answer(request)
    if (new URL(request.url).pathname === "/introspect") advance(7000)
    return response
  }
  await c.login()
  c.core.fetch = answer
  const asked = c.count("/introspect")
  c.core.down = true
  advance(8001)
  assert.equal(await c.state(), 503)
  assert.equal(c.count("/introspect"), asked + 1)
})

test("each Core session is checked on its own", async t => {
  const c = client(), advance = clock(t)
  await c.login()
  const [key] = c.sessions()
  c.map.set("sso_session:" + await digest("other"), { ...c.map.get(key), core_sid: "other-sid", sub: "u2" })
  advance(15001)
  // The fake Core answers with the first person for both, which must not admit the second.
  const other = c.send("/api/state", { cookies: false, headers: { Authorization: "Bearer other" } })
  assert.deepEqual([await c.state(), (await other).status], [200, 401])
  assert.deepEqual(c.core.calls.slice(-2).map(call => call.form.get("token")).sort(), ["core-sid", "other-sid"])
})

test("an outage refuses requests without signing anyone out", async t => {
  const c = client(), advance = clock(t)
  await c.login()
  advance(15001)
  c.core.down = true
  assert.equal(await c.state(), 503)
  const home = await c.send("/")
  assert.equal(home.status, 503)
  assert.ok((await home.text()).includes(en.ssoUnavailable))
  c.core.down = false
  assert.equal(await c.state(), 200)
  assert.equal((await client({ CORE_SSO_URL: "http://core.test" }).send("/api/auth/sso/login")).status, 503)
})

test("viewers can read and use Help but cannot change anything", async () => {
  const c = client()
  await c.login(viewer)
  assert.equal(await c.state(), 200)
  const refused = await c.send("/api/settings", { method: "PUT", body: {} })
  assert.equal(refused.status, 403)
  assert.equal((await refused.json()).error, en.ssoReadOnly)
  assert.equal((await c.send("/api/help/ask", post({ messages: [{ role: "user", content: "apps" }] }))).status, 200)
  await c.login(member)
  assert.equal((await c.send("/api/settings", { method: "PUT", body: {} })).status, 200)
})

test("Core users stay in their own tenant whatever user ID they send", async () => {
  const c = client()
  const who = async headers => (await (await c.send("/api/state", { headers })).json()).user_id
  await c.login(member)
  assert.equal(await who(), "u1")
  assert.equal(await who({ "X-Blasto-User-Id": "default" }), "u1")
  c.db.put("owner", { username: "u1" })
  assert.equal(await who(), "core+u1", "A matching ID must not open the installation workspace")
  assert.equal((await c.send("/api/security/apiKey", post({}))).status, 403)
  assert.equal((await (await c.send("/api/security")).json()).apiKey, undefined)
  await c.login(installer)
  assert.equal(await who(), "u1")
})

test("local credentials are off while Core manages accounts, and paired API keys keep working", async () => {
  const c = client()
  assert.equal((await c.send("/api/setup", post({ username: "x", password: "password" }))).status, 409)
  assert.equal((await c.send("/api/auth/forgot-password", post({}))).status, 409)
  await c.login(installer)
  assert.equal((await c.send("/api/security/owner", { method: "PUT", body: {} })).status, 409)
  const { key } = await (await c.send("/api/security/apiKey", post({}))).json()
  const use = async () => (await c.send("/api/state", { cookies: false, headers: { Authorization: "Bearer " + key } })).status
  assert.equal(await use(), 200)
  await c.send("/api/security/apiKey", { method: "DELETE" })
  assert.equal(await use(), 401)
})

test("back-channel logout verifies the token and ends matching sessions", async () => {
  const c = client()
  await c.login()
  const now = seconds()
  for (const token of [
    "x", await logoutToken({}, { typ: "JWT" }), await logoutToken({}, { key: otherKeys }), await logoutToken({}, { alg: "none" }),
    await logoutToken({ aud: "vibe" }), await logoutToken({ iss: "https://other.test" }), await logoutToken({ events: {} }),
    await logoutToken({ nonce: "x" }), await logoutToken({ sid: undefined }), await logoutToken({ exp: now - 60 }),
  ]) assert.equal((await c.backchannel(token)).status, 400)
  assert.equal(await c.state(), 200)

  await c.backchannel(await logoutToken({ sid: "other-sid" }))
  assert.equal(await c.state(), 200)
  const done = await c.backchannel(await logoutToken())
  assert.equal(done.status, 200)
  assert.deepEqual(await done.json(), { ok: true })
  assert.ok(c.map.has("revoked_sid:core-sid"))
  assert.equal(await c.state(), 401)
  assert.equal((await c.login()).status, 401, "A late callback cannot revive the session")
})

test("sign-out revokes the Core session and returns the global logout URL", async () => {
  const c = client()
  const signOut = () => c.send("/api/logout", post({}))
  const expected = { ok: true, logout_url: issuer + "/logout?post_logout_redirect_uri=" + encodeURIComponent(origin + "/") }
  await c.login()
  const response = await signOut()
  assert.match(response.headers.get("set-cookie"), /^__Host-team=;.*Max-Age=0/)
  assert.deepEqual(await response.json(), expected)
  assert.equal(c.core.calls.find(call => call.path === "/revoke").form.get("token"), "core-sid")
  assert.deepEqual(c.sessions(), [])
  assert.equal(await c.state(), 401)
  assert.deepEqual(await (await signOut()).json(), expected)
  await c.login()
  c.core.down = true
  assert.deepEqual(await (await signOut()).json(), expected)
  assert.deepEqual(c.sessions(), [])
})

test("POST /api/login still signs older apps in", async () => {
  const c = client()
  const login = (password = "test password") => c.send("/api/login", post({ username: "ada", password }))
  const response = await login()
  assert.equal(response.status, 200)
  assert.match(response.headers.get("set-cookie"), /^__Host-team=/)
  const { ok, token } = await response.json()
  assert.equal(ok, true)
  const { form } = c.core.calls.find(call => call.path === "/token")
  assert.deepEqual(["grant_type", "username", "password", "scope"].map(key => form.get(key)),
    ["password", "ada", "test password", "openid profile email"])
  assert.equal(await c.state(), 200)
  c.jar.clear()
  assert.equal(await c.state({ Authorization: "Bearer " + token }), 200)
  assert.ok(!JSON.stringify([...c.map]).includes("test password"))

  for (const [error, status, expected, message] of [
    ["invalid_grant", 400, 401, en.incorrect], ["access_denied", 403, 403, en.ssoDenied],
    ["mfa_required", 403, 403, en.ssoMfa], ["invalid_client", 401, 503, en.ssoUnavailable],
  ]) {
    c.core.token = Response.json({ error }, { status })
    const refused = await login()
    assert.equal(refused.status, expected, error)
    assert.equal((await refused.json()).error, message)
  }
  c.core.token = null
  c.core.user = noAccess
  assert.equal((await login()).status, 403)
  assert.equal((await login("")).status, 401)
})

test("a Core access token works as a bearer until Core ends it", async t => {
  const c = client(), advance = clock(t)
  const token = await jwt({ sid: "core-sid", sub: "u1" })
  const use = value => c.state({ Authorization: "Bearer " + value })
  assert.equal(await use(token), 200)
  assert.equal(await use(token), 200)
  assert.equal(c.count("/introspect"), 1)
  assert.equal(await use(await jwt({ iss: "https://other.test" })), 401)
  assert.equal(await use("core-sid"), 401)
  assert.equal(c.count("/introspect"), 1, "Foreign tokens never reach Core")
  c.core.user = { active: false }
  advance(15001)
  assert.equal(await use(token), 401)
})

test("the sign-in page is localized and standalone installations are unchanged", async () => {
  const c = client()
  const { query } = await c.silent()
  assert.equal(query.get("prompt"), "none")
  const missed = await c.callback({ error: "login_required", state: query.get("state") })
  assert.equal(missed.status, 302)
  assert.equal(missed.headers.get("location"), "/?sso=checked")
  const page = await (await c.send("/?sso=checked", { headers: { "Accept-Language": "es" } })).text()
  assert.ok(page.includes(es.ssoSignIn) && page.includes('href="/api/auth/sso/login"'))
  assert.match(page, /id="auth-error"[^>]*role="alert"[^>]*aria-live="assertive"/)
  assert.doesNotMatch(page, /type="password"/)
  for (const lang of ["en", "es"]) new Function(ssoPage(lang).split("<script>").at(-1).split("</script>")[0])

  const local = client({ CORE_SSO_URL: "" })
  assert.equal(await (await local.send("/")).text(), loginPage(true, false, "en", "", en.setupCodeMissing, {}, "", true))
  assert.deepEqual(await (await local.send("/api/auth/session")).json(),
    { authenticated: false, setup_required: true, setup_code_required: true, sso_enabled: false, sso_login_url: null })
  assert.equal((await local.send("/api/auth/sso/login")).status, 401)
  assert.equal(local.core.calls.length, 0)
})

test("a valid session loads the app and never shows the Core sign-in card", async () => {
  const c = client()
  await c.login()
  const home = await c.send("/")
  assert.equal(home.status, 200)
  const html = await home.text()
  assert.doesNotMatch(html, /id="signIn"/)
  assert.match(html, /id="logout"/)
  const login = await c.send("/api/auth/sso/login")
  assert.equal(login.status, 302)
  assert.equal(login.headers.get("location"), origin + "/")
})

test("Core can finish sign-in silently when Bots has no local session", async () => {
  const c = client()
  const { response, query } = await c.silent()
  assert.equal(query.get("prompt"), "none")
  assert.doesNotMatch(response.headers.getSetCookie().join("\n"), /sso-auto/, "A started check leaves no marker")
  const done = await c.callback({ code: "test-code", state: query.get("state") })
  assert.equal(done.status, 302)
  assert.equal(done.headers.get("location"), "/")
  const home = await c.send("/")
  assert.equal(home.status, 200)
  assert.doesNotMatch(await home.text(), /id="signIn"/)
  assert.equal((await (await c.send("/api/auth/session")).json()).authenticated, true)
})

test("silent Core sign-in falls back to the card after logout, refusal or a missed check", async () => {
  const c = client()
  const first = await c.silent()
  const missed = await c.callback({ error: "login_required", state: first.query.get("state") })
  assert.equal(missed.headers.get("location"), "/?sso=checked")
  const card = await c.send("/")
  assert.equal(card.status, 200)
  assert.match(await card.text(), /id="signIn"/)
  const again = await c.send("/?sso=checked")
  assert.equal(again.status, 200)
  assert.match(await again.text(), /id="signIn"/)

  const interactive = await c.start()
  assert.equal(interactive.query.get("prompt"), null)
  const denied = await c.callback({ error: "access_denied", state: interactive.query.get("state") })
  assert.equal(denied.status, 403)
  assert.match(await denied.text(), new RegExp(en.ssoDenied))
  const afterError = await c.send("/")
  assert.equal(afterError.status, 200)
  assert.match(await afterError.text(), /id="signIn"/)

  c.jar.clear()
  await c.login()
  const signedOut = await c.send("/api/logout", post({}))
  assert.match(signedOut.headers.getSetCookie().join("\n"), /(?:__Host-blasto-sso-out|blasto_sso_out)=1/)
  const afterLogout = await c.send("/")
  assert.equal(afterLogout.status, 200)
  assert.match(await afterLogout.text(), /id="signIn"/)
  const retry = await c.send("/")
  assert.equal(retry.status, 200)
  const resume = await c.login()
  assert.equal(resume.status, 302)
  const loaded = await c.send("/")
  assert.equal(loaded.status, 200)
  assert.doesNotMatch(await loaded.text(), /id="signIn"/)
})

const marker = "__Host-blasto-sso-auto"
const markers = response => response.headers.getSetCookie().filter(value => value.startsWith(marker + "="))

test("only a silent check that finds no Core session starts the short wait", async () => {
  for (const error of ["login_required", "interaction_required", "consent_required"]) {
    const c = client()
    // Leaving during the check, or opening two tabs, must not block the next one.
    for (let i = 0; i < 2; i++) assert.deepEqual(markers((await c.silent()).response), [])
    const { query } = await c.silent()
    const missed = await c.callback({ error, state: query.get("state") })
    assert.equal(missed.headers.get("location"), "/?sso=checked")
    assert.deepEqual(markers(missed), [marker + "=1; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=90"])
    assert.equal((await c.send("/")).status, 200, "The sign-in card, without another redirect")
    c.jar.delete(marker)
    assert.equal((await c.silent()).query.get("prompt"), "none", "Core is asked again after the wait")
  }
})

test("outages, refusals and expired attempts do not start the wait", async t => {
  const c = client()
  for (const error of ["access_denied", "server_error"]) {
    const { query } = await c.silent()
    const refused = await c.callback({ error, state: query.get("state") })
    assert.equal(refused.status, 403)
    assert.deepEqual(markers(refused), [])
  }
  await c.silent()
  assert.deepEqual(markers(await c.callback({ error: "login_required", state: "wrong" })), [])
  const { query } = await c.silent()
  c.core.down = true
  const outage = await c.callback({ code: "test-code", state: query.get("state") })
  assert.equal(outage.status, 503)
  assert.deepEqual(markers(outage), [])
  c.core.down = false

  const advance = clock(t)
  await c.login()
  advance(15001)
  c.core.down = true
  const home = await c.send("/")
  assert.equal(home.status, 503)
  assert.deepEqual(markers(home), [])
})

test("every successful sign-in ends the wait", async () => {
  const cleared = [marker + "=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0"]
  const c = client()
  const miss = async () => {
    c.jar.clear()
    const { query } = await c.silent()
    await c.callback({ error: "login_required", state: query.get("state") })
    assert.equal(c.jar.get(marker), "1")
  }
  await miss()
  assert.deepEqual(markers(await c.login()), cleared)
  assert.ok(!c.jar.has(marker))
  await miss()
  assert.deepEqual(markers(await c.send("/api/login", post({ username: "ada", password: "test password" }))), cleared)
  assert.ok(!c.jar.has(marker))
  c.jar.clear()
  const { query } = await c.silent()
  assert.deepEqual(markers(await c.callback({ code: "test-code", state: query.get("state") })), cleared)
})
