import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)

const { gate } = await import("../src/auth.ts")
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
  const map = new Map(), calls = [], jar = new Map()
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
    const admitted = await gate(request, db, via, env)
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
  assert.deepEqual(status, { authenticated: false, setup_required: false, sso_enabled: true, sso_login_url: "/api/auth/sso/login" })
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

test("an outage refuses requests without signing anyone out", async t => {
  const c = client(), advance = clock(t)
  await c.login()
  advance(15001)
  c.core.down = true
  assert.equal(await c.state(), 503)
  const context = await memory(c, "/clear", post({ confirm: "CLEAR" }), 503)
  assert.deepEqual(context.error, { code: "unavailable", message: en.ssoUnavailable })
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

async function memory(c, suffix = "", options, status = 200) {
  const response = await c.send("/api/context/system" + suffix, options)
  const body = await response.json()
  assert.equal(response.status, status, suffix)
  assert.equal(body.api_version, "2026-12-22")
  assert.equal(body.ok, status === 200)
  if (status === 403) assert.equal(body.error.code, "forbidden")
  return body
}

test("Core owners, Core admins and Bots admins can edit company context under their own subject", async () => {
  const c = client()
  for (const user of [
    { ...viewer, sub: "core-owner", core_role: "owner" },
    { ...viewer, sub: "core-admin", core_role: "admin" },
    { ...viewer, sub: "app-admin", app_role: "admin" },
    { ...viewer, sub: "by-permission", permissions: ["bots:admin"] },
  ]) {
    await c.login(user)
    const entry = { content: "Standard for " + user.sub, org_id: "elsewhere", updated_by: "forged" }
    const saved = await memory(c, "/learn", post({ scope: "global", required: true, entry }))
    assert.equal(saved.can_edit_global, true)
    assert.equal(saved.learned[0].updated_by, user.sub)
    assert.equal(saved.learned[0].org_id, "default")
    assert.equal(saved.learned[0].required, true)
    assert.equal(saved.learned[0].status, "approved")
  }
  const { entries } = await memory(c, "?scope=global")
  assert.deepEqual(entries.map(e => e.updated_by).sort(), ["app-admin", "by-permission", "core-admin", "core-owner"])
})

test("chat access allows only approved company reads, even with caller-supplied identity and role headers", async () => {
  const c = client()
  await c.login(installer)
  await memory(c, "/settings", { method: "PUT", body: { global_auto_learn: true } })
  await memory(c, "/learn", post({ entry: { content: "Owner only" } }))
  const entry = { id: "standard", content: "Use UTC" }
  const { learned } = await memory(c, "/learn", post({ scope: "global", entry }))
  await memory(c, "/learn", post({ scope: "global", explicit: false, entry: { id: "draft", content: "Use meters" } }))

  await c.login({ ...member, permissions: ["bots:chat"] })
  const headers = { "X-Blasto-User-Id": "default", "X-Blasto-Admin": "true", "X-Blasto-Core-Role": "owner",
    "X-Blasto-Context-Admin": "true" }
  for (const suffix of ["?scope=all&include_suggested=true", "/export?scope=global&format=json"]) {
    const result = await memory(c, suffix, { headers })
    assert.equal(result.can_edit_global, false)
    assert.deepEqual(result.entries.map(e => e.content), ["Use UTC"])
    assert.equal("updated_by" in result.entries[0], false)
  }
  for (const [method, path, body] of [
    ["POST", "/learn", { scope: "global", entry, admin: true, core_role: "owner" }],
    ["PATCH", "/standard?scope=global", { content: "Replace" }],
    ["PATCH", "/standard?scope=global", { active: true }],
    ["DELETE", "/standard?scope=global"],
    ["POST", "/standard/pin?scope=global", {}],
    ["POST", "/clear", { scope: "global", confirm: "CLEAR" }],
    ["POST", "/global/approve", { ids: ["draft"] }],
    ["POST", "/import/commit", { scope: "global" }],
    ["PUT", "/settings", { global_auto_learn: false }],
    ["PUT", "/settings", { peers: { vibe_url: "https://vibe.test" } }],
    ["PUT", "/settings", { core_url: "https://core.test" }],
    ["PUT", "/settings", { pulse_url: "https://pulse.test" }],
    ["PUT", "/settings", { peer_tokens: { core_token: "test-only" } }],
    ["POST", "/sync", { org_id: "default", global_entries: learned }],
    ["POST", "/sync", { org_id: "default", global_clear_epoch: 1, global_cleared_at: new Date().toISOString() }],
  ]) await memory(c, path, { method, body, headers }, 403)
  await c.login(installer)
  const company = await memory(c, "?scope=global&include_suggested=true")
  assert.equal(company.global_auto_learn, true)
  assert.deepEqual(company.entries.map(e => e.status).sort(), ["approved", "suggested"])
})

test("browser context sync ignores user_ref and uses only the signed-in Core user's personal store", async () => {
  const c = client()
  await c.login(member)
  await memory(c, "/learn", post({ entry: { content: "Private note" } }))
  await c.login({ ...member, sub: "u2" })
  const incoming = { id: "remote", content: "Remote note", category: "goal", source_service: "core", source_ref: "",
    confidence: 1, pinned: false, active: true, version: 1, updated_at: new Date().toISOString() }
  const result = await memory(c, "/sync", { headers: { "X-Blasto-User-Id": member.sub },
    ...post({ source_service: "core", user_ref: member.sub, entries: [incoming] }) })
  assert.deepEqual(result.entries.map(e => e.content), ["Remote note"])
  assert.deepEqual((await memory(c)).entries.map(e => e.content), ["Remote note"])
  await c.login(member)
  assert.deepEqual((await memory(c)).entries.map(e => e.content), ["Private note"])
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
  assert.equal(await (await local.send("/")).text(), loginPage(true, false, "en"))
  assert.deepEqual(await (await local.send("/api/auth/session")).json(),
    { authenticated: false, setup_required: true, sso_enabled: false, sso_login_url: null })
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

test("peer sync resolves a Core owner and a member whose subject equals the local owner account", async () => {
  const c = client()
  c.db.put("owner", { username: member.sub })
  await c.login(installer)
  await memory(c, "/settings", { method: "PUT", body: { peer_tokens: { vibe_token: "sample-peer" } } })
  const send = user_ref => memory(c, "/sync", { ...post({ user_ref, entries: [
    { id: "one", content: user_ref, category: "goal", source_service: "vibe", source_ref: "",
      confidence: 1, active: true, pinned: false, updated_at: new Date().toISOString(), version: 1 },
  ] }), headers: { Authorization: "Bearer sample-peer" }, cookies: false })
  await send(installer.sub)
  await send(member.sub)
  assert.deepEqual((await memory(c)).entries.map(e => e.content), [installer.sub])
  await c.login(member)
  assert.deepEqual((await memory(c)).entries.map(e => e.content), [member.sub])
  assert.equal((await memory(c, "/sync", post({ revision: 0 }))).user_ref, member.sub)
})

test("imports check Core identity and admin role again on commit, even for owners using the same workspace", async () => {
  const c = client()
  await c.login(installer)
  const scope = "global"
  const preview = await memory(c, "/import/preview", post({ scope, text: "We use UTC" }))
  const commit = post({ scope, preview_id: preview.preview_id, items: [0] })
  await memory(c, "/import/commit", post({ ...commit.body, scope: "user" }), 404)
  await c.login({ ...installer, sub: "different-owner" })
  await memory(c, "/import/commit", commit, 404)
  await c.login(member)
  await memory(c, "/import/preview", post({ scope, text: "We use UTC" }), 403)
  await memory(c, "/import/commit", commit, 403)
  await c.login(installer)
  await memory(c, "/import/commit", commit)
  const { entries } = await memory(c, "?scope=global")
  assert.equal(entries.length, 1)
  assert.equal(entries[0].updated_by, installer.sub)
})

test("import push uses only the reviewed tier with the signed-in subject and never follows supplied settings", async t => {
  const c = client()
  const pushes = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const payload = JSON.parse(init.body)
    pushes.push({ url, headers: new Headers(init.headers), payload })
    return Response.json({ ok: true, user_ref: payload.user_ref, org_id: payload.org_id, global_entries: [] })
  })
  await c.login(installer)
  await memory(c, "/settings", { method: "PUT", body: { peers: { vibe_url: "https://vibe.test" }, peer_tokens: { vibe_token: "test-only" } } })
  for (const scope of ["global", "user"]) {
    if (scope === "user") await c.login(member)
    const preview = await memory(c, "/import/preview", post({ scope, text: "My goal is " + scope }))
    const committed = await memory(c, "/import/commit", post({ scope, preview_id: preview.preview_id, items: [0],
      user_ref: "wrong", peers: { vibe_url: "https://ignored.test" }, peer_tokens: { vibe_token: "ignored" } }))
    assert.deepEqual(committed.peer_status, { vibe_url: "ok" })
  }
  assert.equal(pushes.length, 2)
  for (const { url, headers } of pushes) {
    assert.equal(url, "https://vibe.test/api/context/system/sync")
    assert.equal(headers.get("Authorization"), "Bearer test-only")
  }
  const [company, personal] = pushes.map(call => call.payload)
  assert.equal(company.entries, undefined)
  assert.equal(company.user_ref, undefined)
  assert.equal(company.org_id, "default")
  assert.equal(company.global_entries[0].scope, "global")
  assert.equal(personal.global_entries, undefined)
  assert.equal(personal.user_ref, member.sub)
  assert.equal(personal.entries[0].scope, "user")
})
