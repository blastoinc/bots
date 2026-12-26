import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App, API_VERSION } = await import("../src/app.ts")
const { parseDirectives, recipients, payload } = await import("../src/team.ts")
const { starters } = await import("../src/seed.ts")
const { answer } = await import("../src/core-connection.ts")
const { en } = await import("../src/i18n/messages.ts")

function setup(env = {}) {
  const map = new Map()
  let writes = 0
  const db = {
    get: (key) => structuredClone(map.get(key)),
    put(key, value) {
      writes++
      map.set(key, structuredClone(value))
    },
    delete(key) {
      writes++
      return map.delete(key)
    },
    list({ prefix, reverse, limit }) {
      const entries = [...map].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? entries.reverse() : entries).slice(0, limit))
    },
  }
  let app = new App(db, env, async () => {
    writes++
  })
  async function api(path = "state", method = "GET", data) {
    const res = await app.fetch(new Request("https://local/api/" + path, { method, body: JSON.stringify(data) }))
    const value = await res.json()
    assert.equal(res.status, 200, JSON.stringify(value))
    return value
  }
  function client(user, workspace = "default") {
    const headers = { "X-Blasto-User-Id": user, "X-Blasto-Workspace-Id": workspace }
    return async (path, method = "GET", data, status = 200) => {
      const res = await app.fetch(new Request("https://local/api/" + path, { method, headers, body: JSON.stringify(data) }))
      const body = await res.json()
      assert.equal(res.status, status, path + " " + JSON.stringify(body))
      return body
    }
  }
  return { api, client, db, reload: () => { app = new App(db, env, async () => {}) }, writes: () => writes, step: () => app.alarm() }
}
const thread = "threads/general/messages"
const env = { CORE_URL: "https://control.test", CORE_API_TOKEN: "test-core-token-7f42" }
test("GETs never persist, schedule or write, including auth failures", async (t) => {
  const { api, writes } = setup(env)
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url.pathname, "/api/state")
    return new Response(null, { status: 403 })
  })
  assert.deepEqual((await api()).bots.map((b) => b.name), ["Chief of Staff", "Engineer"]) // shown in memory, not written
  assert.match((await api("core/test")).status, /reachable but token invalid/)
  assert.equal(writes(), 0)
  await api("settings", "PUT", {})
  const count = writes()
  const state = await api()
  assert.equal(state.bots.length, 2)
  assert.equal(state.rooms[0].members.length, 2)
  assert.ok(!JSON.stringify(state).includes(env.CORE_API_TOKEN))
  assert.deepEqual(await api(thread), { messages: [], thinking: false })
  await api("foreman/test")
  assert.equal(writes(), count)
})
test("legacy Core settings stay readable and migrate only on a team write", async t => {
  const { api, db, writes, reload } = setup()
  const legacy = {
    foreman_url: "https://saved.test", foreman_token: "saved-token",
    foreman_project: "demo", foreman_submit_path: "/custom/submit",
  }
  db.put("team", { ...starters(), settings: legacy })
  const count = writes()
  const { settings } = await api()
  for (const key of ["url", "project", "submit_path"]) {
    assert.equal(settings["core_" + key], legacy["foreman_" + key])
    assert.equal(settings["foreman_" + key], settings["core_" + key])
  }
  assert.equal(settings.has_token, true)
  assert.doesNotMatch(JSON.stringify(settings), /saved-token|foreman_token|core_token/)
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://saved.test/api/state?project=demo")
    assert.equal(init.headers.Authorization, "Bearer " + legacy.foreman_token)
    return Response.json({})
  })
  const current = await api("core/test")
  assert.ok(current.ok)
  assert.deepEqual(await api("foreman/test"), current)
  assert.equal(writes(), count)
  await api("settings", "PUT", { max_hops: 3 })
  reload()
  const saved = db.get("team").settings
  for (const key of ["url", "token", "project", "submit_path"]) {
    assert.equal(saved["core_" + key], legacy["foreman_" + key])
    assert.ok(!("foreman_" + key in saved))
  }
  assert.ok((await api("core/test")).ok)
})

test("Core keys win over legacy request and storage fields, including empty tokens", async () => {
  const { api, db } = setup()
  const legacy = {
    foreman_url: "https://old.test", foreman_token: "old-token",
    foreman_project: "old", foreman_submit_path: "/old",
  }
  const current = { core_url: "https://new.test", core_token: "", core_project: "new", core_submit_path: "/new" }
  db.put("team", { ...starters(), settings: { ...current, ...legacy } })
  const { settings } = await api()
  assert.equal(settings.foreman_url, current.core_url)
  assert.equal(settings.has_token, false)
  assert.doesNotMatch(JSON.stringify(settings), /old-token|foreman_token|core_token/)
  await api("settings", "PUT", legacy)
  assert.equal(db.get("team").settings.core_token, legacy.foreman_token)
  assert.equal(db.get("team").settings.core_submit_path, legacy.foreman_submit_path)
  await api("settings", "PUT", { ...current, ...legacy })
  for (const [key, value] of Object.entries(current)) assert.equal(db.get("team").settings[key], value)
  await api("settings", "PUT", { core_token: "another-token" })
  await api("settings", "PUT", { foreman_url: "https://other.test" })
  assert.equal((await api()).settings.has_token, false)
})

test("Core environment overrides prefer current names and fall back per field", async t => {
  const old = { FOREMAN_URL: "https://legacy.test", FOREMAN_API_TOKEN: "legacy-token" }
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url.origin, init.headers.Authorization])
    return Response.json({})
  })
  for (const config of [old, { ...old, CORE_URL: env.CORE_URL }, { ...old, CORE_API_TOKEN: env.CORE_API_TOKEN }, { ...env, ...old }]) {
    const { api, db } = setup(config)
    const { settings } = await api()
    assert.ok(settings.url_locked && settings.token_locked)
    assert.ok((await api("core/test")).ok)
    assert.deepEqual(calls.at(-1), [config.CORE_URL || old.FOREMAN_URL, "Bearer " + (config.CORE_API_TOKEN || old.FOREMAN_API_TOKEN)])
    await api("settings", "PUT", { max_hops: 2 })
    assert.equal(db.get("team").settings.core_token, "")
  }
})

test("CORE serves owner and tenant requests with the workspace URL and credentials", async t => {
  const publicFetch = t.mock.method(globalThis, "fetch", async () => { throw Error("Unexpected public fetch") })
  const requests = []
  const CORE = {
    async fetch(request) {
      requests.push(request)
      if (new URL(request.url).pathname.endsWith("/api/capabilities"))
        return Response.json({ api_version: API_VERSION, capabilities: {
          trust_guardrails: { api_version: "v1", base: "/api/trust", approvals: true },
        } })
      return Response.json({ ok: true, api_version: "v1", approvals: [] })
    },
  }
  const { api, db, client } = setup({ ...env, CORE })
  assert.ok((await api("core/test")).ok)
  assert.equal(requests[0].url, env.CORE_URL + "/api/state")
  assert.equal(requests[0].headers.get("Authorization"), "Bearer " + env.CORE_API_TOKEN)
  assert.equal(requests[0].headers.has("X-Blasto-User-Id"), false)

  const tenant = client("ada")
  const settings = { core_url: "https://tenant.test/core/", core_token: "tenant-token", core_project: "work" }
  db.put("tenant/ada/default/team", { ...starters(), settings })
  await tenant("trust/approvals?status=pending")
  await tenant("trust/approvals/a/deny", "POST", { reason: "Duplicate" })
  assert.deepEqual(requests.slice(1).map(r => [r.method, r.url]), [
    ["GET", "https://tenant.test/core/api/capabilities?project=work"],
    ["GET", "https://tenant.test/core/api/trust/approvals?project=work&status=pending"],
    ["GET", "https://tenant.test/core/api/capabilities?project=work"],
    ["POST", "https://tenant.test/core/api/trust/approvals/a/deny?project=work"],
  ])
  for (const request of requests.slice(1)) {
    assert.equal(request.headers.get("Authorization"), "Bearer tenant-token")
    assert.equal(request.headers.get("X-Blasto-User-Id"), "ada")
    assert.equal(request.headers.get("Content-Type"), "application/json")
    assert.equal(request.redirect, "manual")
  }
  assert.equal(requests[1].headers.get("X-Blasto-Surface"), "bots")
  assert.equal(requests[4].headers.get("X-Blasto-Surface"), "web")
  assert.deepEqual(await requests[4].json(), { reason: "Duplicate", surface: "web" })
  assert.equal("core_binding" in (await tenant("state")).settings, false)
  await tenant("settings", "PUT", { max_hops: 2 })
  assert.equal("core_binding" in db.get("tenant/ada/default/team").settings, false)
  assert.equal(publicFetch.mock.callCount(), 0)
})

test("CORE failures never retry on the public URL", async t => {
  const publicFetch = t.mock.method(globalThis, "fetch", async () => Response.json({}))
  let blocked = true
  const CORE = { async fetch() {
    if (blocked) return Response.json({ code: "safety_attestation_required" }, { status: 403 })
    throw Error("offline")
  } }
  const request = setup({ ...env, CORE }).client("default")
  for (const path of ["trust/approvals", "schedules", "remote-sessions"]) {
    const result = await request(path, "GET", undefined, 403)
    assert.equal(result.code, "safety_attestation_required")
  }
  blocked = false
  assert.equal((await request("trust/approvals", "GET", undefined, 502)).code, "unavailable")
  assert.equal(publicFetch.mock.callCount(), 0)
})

test("a URL override cannot redirect a saved token to a different Core", async () => {
  const { api, db } = setup({ CORE_URL: env.CORE_URL })
  db.put("team", { ...starters(), settings: { foreman_url: "https://old.test", foreman_token: "old-token" } })
  assert.equal((await api()).settings.has_token, false)
  await api("settings", "PUT", { foreman_token: "replacement" })
  assert.equal(db.get("team").settings.core_url, env.CORE_URL)
  assert.equal((await api()).settings.has_token, true)
})

test("bot and file CRUD, room membership cleanup and no reseeding", async () => {
  const { api } = setup()
  const bot = await api("bots", "POST", { name: "Writer" })
  const path = "bots/" + bot.id
  assert.equal(bot.routing.difficulty, "auto")
  await api(path, "PUT", { role: "Editing" })
  const f = await api(path + "/files", "POST", { name: "notes", content: "hello" })
  await api(path + "/files/" + f.id, "PUT", { content: "new" })
  const edited = (await api()).bots.at(-1)
  assert.equal(edited.role, "Editing")
  assert.equal(edited.files[0].content, "new")
  await api(path + "/files/" + f.id, "DELETE")
  assert.deepEqual((await api()).bots.at(-1).files, [])
  const room = await api("rooms", "POST", { name: "Team", members: [bot.id] })
  await api("rooms/" + room.id, "PUT", { name: "Renamed" })
  for (const b of (await api()).bots) await api("bots/" + b.id, "DELETE")
  await api("settings", "PUT", {})
  assert.deepEqual((await api()).bots, [])
  assert.deepEqual((await api()).rooms.at(-1), { ...room, name: "Renamed", members: [], archived: false, archived_at: null })
  await api("rooms/" + room.id, "DELETE")
})
test("parses both directive forms, keeps malformed blocks visible", () => {
  const bad = "```message_bot\ninvalid\n```"
  const result = parseDirectives(
    'Done\n```message_bot\n{"to":"Engineer","message":"test"}\n```\n@Chief of Staff: review: today',
  )
  assert.deepEqual(result, {
    visible: "Done",
    sends: [
      { to: "Engineer", message: "test" },
      { to: "Chief of Staff", message: "review: today" },
    ],
  })
  assert.equal(parseDirectives(bad).visible, bad)
})
test("mentions select room members once and support spaces", () => {
  const { bots, rooms } = starters()
  const route = (text) => recipients(bots, rooms[0], text)
  assert.deepEqual(route("hello"), bots)
  assert.deepEqual(route("@engineer, @Chief of Staff!"), bots)
  assert.deepEqual(route("hey @chief of staff: @Chief of Staff"), [bots[0]])
})
test("research payload includes identity, files, history, teammates and routing", () => {
  const { bots } = starters()
  const [bot, other] = bots
  bot.routing = { difficulty: "high", model: "M1", provider: "p" }
  bot.files.push({ name: "context.md", content: "detail" })
  const body = payload(bot, bots, [{ text: "hello" }])
  assert.equal(body.kind, "code")
  assert.equal(body.work_type, "chat")
  assert.equal(body.bot_id, bot.id)
  assert.deepEqual([body.difficulty, body.provider, body.model], ["high", "p", "M1"])
  for (const part of [
    bot.name,
    bot.role,
    bot.system_instructions,
    other.name,
    other.role,
    "context.md",
    "detail",
    "hello",
    "message_bot",
  ])
    assert.ok(body.prompt.includes(part), part)
})
test("offline chat shows setup instructions without a fabricated reply", async () => {
  const { api } = setup()
  await api(thread, "POST", { text: "Hi" })
  const { messages, thinking } = await api(thread)
  assert.equal(thinking, false)
  assert.deepEqual(
    messages.map((m) => m.sender_type),
    ["user", "system"],
  )
  assert.match(messages[1].text, /Settings/)
})
test("alarm polls real job shape, dispatches handoff, rejects self and unknown, stops cycle", async (t) => {
  let now = 1000
  t.mock.method(Date, "now", () => now)
  const { api, step } = setup(env)
  const prompts = []
  const jobs = [
    { status: "running" },
    { status: "review", report: "OK\n@Engineer: self\n@Missing: nope\n@Chief of Staff: plan" },
    { status: "completed", report: "@Engineer: repeat" },
  ]
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers.Authorization, "Bearer " + env.CORE_API_TOKEN)
    assert.equal(url.search, "?project=demo")
    if (url.pathname === "/api/capabilities") return Response.json({ capabilities: {} })
    if (init.method === "POST") {
      assert.equal(url.pathname, "/api/tasks/submit")
      prompts.push(JSON.parse(init.body).prompt)
      return Response.json({ task_ids: ["job"] })
    }
    assert.equal(url.pathname, "/api/jobs/job")
    return Response.json(jobs.shift())
  })
  await api("settings", "PUT", { max_hops: 1, foreman_project: "demo" })
  await api(thread, "POST", { text: "@Engineer: start" })
  assert.equal((await api(thread)).thinking, true)
  for (let i = 0; i < 5; i++) {
    now += 2500
    await step()
  }
  const { messages, thinking } = await api(thread)
  assert.equal(thinking, false)
  assert.equal(prompts.length, 2)
  assert.match(prompts[1], /You are Chief of Staff/)
  assert.match(prompts[1], /"text":"plan"/)
  assert.equal(messages[1].text, "OK")
  assert.match(messages[2].text, /yourself/)
  assert.match(messages[3].text, /Unknown bot/)
  assert.equal(messages[4].to, "Chief of Staff")
  assert.equal(messages[4].hop, 1)
  assert.match(messages[5].text, /hop limit/)
})
test("Blasto Core errors become system messages", async (t) => {
  const { api, step } = setup(env)
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }))
  const dm = "threads/chief/messages"
  await api(dm, "POST", { text: "Hi" })
  await step()
  const { messages, thinking } = await api(dm)
  assert.equal(thinking, false)
  assert.equal(messages[1].sender_type, "system")
  assert.match(messages[1].text, /503/)
  assert.throws(() => answer({ status: "needs_human", human_question: { question: "Clarify?" } }), /Clarify/)
  assert.throws(() => answer({ status: "completed", events: ["no report"] }), /no report/)
  assert.throws(() => answer({ status: "blocked", error: "Not logged in · OAuth token expired" }), new RegExp(en.noteAuth.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
  assert.throws(() => answer({ status: "blocked", error: "exit code 1: {\"error\":\"boom\"}" }), new RegExp(en.noteWorker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
})
test("a poll deadline keeps the job and says that it is still in line", async (t) => {
  let now = 5000, job = { status: "waiting" }
  t.mock.method(Date, "now", () => now)
  t.mock.method(globalThis, "fetch", async (url) => Response.json(url.pathname.includes("/jobs/") ? job : { task_ids: ["job"] }))
  const { api, step } = setup(env)
  await api("settings", "PUT", { poll_timeout_s: 1 })
  await api(thread, "POST", { text: "@Engineer hello" })
  await step()
  now += 1001
  await step()
  let result = await api(thread)
  assert.equal(result.thinking, true)
  assert.match(result.messages.at(-1).text, /still waiting in line/)
  job = { status: "completed", report: "Hello" }
  now += 5000
  await step()
  result = await api(thread)
  assert.equal(result.thinking, false)
  assert.equal(result.messages.at(-1).text, "Hello")
})

const { gate } = await import("../src/auth.ts")
const owner = { username: "owner", password: "test password" }
const invited = { ...owner, invite_code: "TEST" }
const cookie = response => response.headers.getSetCookie().at(-1).split(";")[0]

function auth(http = async () => { throw Error("Unexpected fetch") }, config = env) {
  const map = new Map()
  let writes = 0
  const db = {
    get: key => structuredClone(map.get(key)),
    put(key, value) { writes++; map.set(key, structuredClone(value)) },
    delete(key) { writes++; map.delete(key) },
    list({ prefix, reverse, limit }) {
      const entries = [...map].filter(([k]) => k.startsWith(prefix)).sort()
      return structuredClone((reverse ? entries.reverse() : entries).slice(0, limit))
    },
  }
  const app = new App(db, config, async () => { writes++ })
  async function request(path, method = "GET", data, headers = {}) {
    const before = writes
    const req = new Request("https://local" + path, { method, headers, body: JSON.stringify(data) })
    const res = await gate(req, db, http, { BLASTO_INVITE_CODES: "TEST", ...config }) ?? await app.fetch(req)
    if (method === "GET") assert.equal(writes, before, path)
    return res
  }
  const create = async () => ({ Cookie: cookie(await request("/api/setup", "POST", invited)) })
  return { request, create, db }
}

test("invited setup succeeds once, even for concurrent requests, and immediately signs in", async () => {
  const { request, db } = auth()
  assert.match(await (await request("/")).text(), /<h1>Create owner<\/h1>/)
  assert.equal((await request("/api/state")).status, 401)
  assert.equal((await request("/api/setup", "POST", invited, { Origin: "https://other" })).status, 403)
  assert.equal((await request("/api/setup", "POST", { ...invited, password: "short" })).status, 400)
  const results = await Promise.all([1, 2].map(() => request("/api/setup", "POST", invited)))
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  const created = results.find(r => r.ok)
  assert.match(created.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Lax; Path=\//)
  assert.equal((await request("/api/state", "GET", undefined, { Cookie: cookie(created) })).status, 200)
  assert.equal((await request("/api/setup", "POST", invited)).status, 409)
  assert.ok(db.get("owner").iterations >= 100000)
  assert.ok(!JSON.stringify(db.get("owner")).includes(owner.password))
  assert.match(await (await request("/")).text(), /Sign in/)
})

test("login, credential rotation and logout invalidate old cookies", async () => {
  const { request, create } = auth()
  const first = await create()
  const state = async headers => (await request("/api/state", "GET", undefined, headers)).status
  const login = data => request("/api/login", "POST", data)
  assert.equal((await login({ ...owner, password: "incorrect" })).status, 401)
  assert.equal((await login({ ...owner, username: "other" })).status, 401)
  const second = { Cookie: cookie(await login(owner)) }
  assert.equal(await state(second), 200)
  assert.equal(await state({ Cookie: second.Cookie + "x" }), 401)
  const updated = { username: "new", password: "new password" }
  const change = current => request("/api/security/owner", "PUT", { ...updated, current }, first)
  assert.equal((await change("wrong")).status, 403)
  const rotated = { Cookie: cookie(await change(owner.password)) }
  assert.equal((await (await request("/api/state", "GET", undefined, rotated)).json()).user_id, owner.username)
  assert.equal(await state(first), 401)
  assert.equal(await state(second), 401)
  assert.equal(await state(rotated), 200)
  assert.equal((await login(owner)).status, 401)
  const other = { Cookie: cookie(await login(updated)) }
  const logout = await request("/api/logout", "POST", {}, rotated)
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/)
  assert.equal(await state(rotated), 401)
  assert.equal(await state(other), 200)
})

test("API keys are hashed, rotatable, revocable and independent of Blasto Core", async () => {
  const { request, create, db } = auth()
  const headers = await create()
  const use = async key => (await request("/api/state", "GET", undefined, { Authorization: "Bearer " + key })).status
  const generate = async () => (await (await request("/api/security/apiKey", "POST", {}, headers)).json()).key
  assert.equal((await request("/api/security")).status, 401)
  const key = await generate()
  assert.notEqual(db.get("apiKey"), key)
  assert.equal(await use(env.CORE_API_TOKEN), 401)
  assert.equal(await use(key), 200)
  const next = await generate()
  assert.equal(await use(key), 401)
  assert.equal(await use(next), 200)
  await request("/api/security/apiKey", "DELETE", undefined, headers)
  assert.equal(await use(next), 401)
})

test("GitHub checks state before exchange, limits login and never exposes the saved secret", async () => {
  let login = "other", calls = 0
  const { request, create } = auth(async (url, init) => {
    calls++
    if (url === "https://github.com/login/oauth/access_token") {
      assert.equal(init.body.get("client_secret"), "private")
      assert.equal(init.body.get("redirect_uri"), "https://local/auth/github/callback")
      return Response.json({ access_token: "oauth" })
    }
    assert.equal(url, "https://api.github.com/user")
    assert.equal(init.headers.Authorization, "Bearer oauth")
    return Response.json({ login })
  })
  const headers = await create()
  const path = "/api/security/github"
  await request(path, "PUT", { clientId: "id", secret: "private", login: "Owner" }, headers)
  assert.ok(!(await (await request("/api/security", "GET", undefined, headers)).text()).includes("private"))
  assert.match(await (await request("/")).text(), /Sign in with GitHub/)
  const start = await request("/auth/github/login")
  const url = new URL(start.headers.get("location"))
  assert.equal(url.origin, "https://github.com")
  const state = url.searchParams.get("state")
  const callback = value => request("/auth/github/callback?code=x&state=" + value, "GET", undefined, { Cookie: cookie(start) })
  const rejected = await callback("wrong")
  assert.equal(rejected.status, 403)
  const rejectedHtml = await rejected.text()
  assert.match(rejectedHtml, /id="auth-error"[^>]*role="alert"[^>]*aria-live="assertive"/)
  assert.match(rejectedHtml, /GitHub sign-in denied/)
  assert.doesNotMatch(rejectedHtml, /id="auth-error"[^>]*\shidden/)
  assert.equal(calls, 0)
  assert.equal((await callback(state)).status, 403)
  login = "owner"
  const signed = await callback(state)
  assert.equal(signed.status, 302)
  assert.equal((await request("/api/state", "GET", undefined, { Cookie: cookie(signed) })).status, 200)
  await request(path, "DELETE", undefined, headers)
  assert.equal((await callback(state)).status, 401)
})

test("Access validates team domain, RS256, claims and email, caches keys and can be disabled", async () => {
  const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
  const pair = await crypto.subtle.generateKey({ ...alg, modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]) }, true, ["sign", "verify"])
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey)
  const config = { domain: "mine.cloudflareaccess.com", aud: "app", email: "Owner@example.org" }
  let calls = 0
  const { request, create } = auth(async url => {
    calls++
    assert.equal(url, "https://" + config.domain + "/cdn-cgi/access/certs")
    return Response.json({ keys: [{ ...jwk, kid: "one" }] })
  })
  const headers = await create()
  const path = "/api/security/access"
  assert.equal((await request(path, "PUT", { ...config, domain: "evil.test/#.cloudflareaccess.com" }, headers)).status, 400)
  assert.equal((await request(path, "PUT", config, headers)).status, 200)
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url")
  const now = Math.floor(Date.now() / 1000)
  async function jwt(overrides) {
    const payload = { iss: "https://" + config.domain, aud: ["app"], email: "owner@example.org", exp: now + 300, nbf: now - 10, ...overrides }
    const data = encode({ alg: "RS256", kid: "one" }) + "." + encode(payload)
    const sig = await crypto.subtle.sign(alg, pair.privateKey, Buffer.from(data))
    return data + "." + Buffer.from(sig).toString("base64url")
  }
  const state = async token => (await request("/api/state", "GET", undefined, { "Cf-Access-Jwt-Assertion": token })).status
  const good = await jwt()
  assert.equal(await state(good), 200)
  assert.equal((await request("/api/state", "GET", undefined, { Cookie: "CF_Authorization=" + good })).status, 200)
  assert.equal(await state(good.slice(0, -6) + "AAAAAA"), 401)
  for (const claim of [{ aud: ["other"] }, { iss: "wrong" }, { exp: now }, { nbf: now + 100 }, { email: "other" }])
    assert.equal(await state(await jwt(claim)), 401)
  assert.equal(calls, 1)
  await request(path, "DELETE", undefined, headers)
  assert.equal(await state(good), 401)
})

function concierge(t, bindings = {}) {
  const app = setup(bindings)
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ path: url.pathname, method: init.method, auth: init.headers.Authorization,
      body: init.body && JSON.parse(init.body) })
    if (url.pathname === "/api/config") return Response.json({
      config: { max_jobs: 7, providers: { codex: {}, claude: { options: { stream_json: true } } } },
      config_version: 12,
    })
    if (url.pathname === "/api/projects") return Response.json({
      active_project: "default", projects: [{ id: "default", repos: ["org/old"] }],
    })
    return Response.json({})
  })
  const read = async () => (await app.api()).onboarding
  async function reply(text) {
    const { revision, step } = await read()
    const result = await app.api("onboarding", "POST", { revision, [step === "token" ? "token" : "text"]: text })
    assert.deepEqual(result, { ok: true })
    return read()
  }
  return { ...app, calls, read, reply }
}

test("saved database setup resumes at the Core connection", async () => {
  const { api, db } = setup()
  db.put("onboarding", { step: "database", revision: 1, messages: [], providers: {} })
  assert.equal((await api()).onboarding.step, "url")
  db.put("onboarding", { step: "routing", revision: 2, messages: [], providers: {} })
  assert.equal((await api()).onboarding.step, "provider")
})

test("Setup resumes at the saved step and stores the token only in settings", async t => {
  const prompts = []
  const { reply, api, read, db, reload, calls, writes } = concierge(t, {
    AI: { async run(_, input) { prompts.push(input.prompt); throw Error("offline") } },
  })
  assert.equal((await read()).step, "url")
  assert.equal(writes(), 0)
  const token = "private-core-credential"
  const masked = await reply("https://control.test")
  assert.equal(masked.step, "token")
  reload()
  assert.deepEqual(await read(), masked)
  const connected = await reply(token)
  assert.equal(connected.step, "repo")
  assert.equal(calls[0].auth, "Bearer " + token)
  assert.equal(calls[0].path, "/api/state")
  assert.equal(calls[0].method, "GET")
  assert.equal(db.get("team").settings.core_token, token)
  assert.ok(prompts.length)
  assert.ok(!JSON.stringify([await api(), db.get("onboarding"), prompts]).includes(token))
  const before = writes()
  reload()
  assert.deepEqual(await read(), connected)
  assert.equal(writes(), before)
  assert.equal((await reply("org/new")).step, "provider")
  await reply("OpenAI")
  assert.equal((await reply("gpt-4o-mini")).step, "team")
  assert.deepEqual(calls.at(-1).body, { primary_repo: "org/new", repos: ["org/old", "org/new"] })
  assert.equal((await reply("Finish")).complete, true)
  reload()
  assert.equal((await read()).complete, true)
  await api("onboarding", "POST", { action: "sync" })
  const put = calls.filter(c => c.method === "PUT" && c.path === "/api/config")
  assert.equal(put.length, 2)
  assert.deepEqual(put[1].body, {
    max_jobs: 7,
    providers: { codex: {}, claude: { options: { stream_json: true } }, openai: {
      type: "openai_compatible", model: "gpt-6-luna",
      options: { base_url: "https://api.openai.com/v1", api_key_env: "OPENAI_API_KEY" },
    } },
  })
  await api("onboarding", "POST", { action: "restart" })
  assert.equal((await read()).step, "verify")
})

test("Setup verifies pinned credentials and rejects premature completion and stale replies", async t => {
  const { reply, read, calls, api } = concierge(t, env)
  assert.equal((await read()).step, "verify")
  await reply("Verify")
  assert.equal(calls[0].auth, "Bearer " + env.CORE_API_TOKEN)
  const required = await reply("Skip")
  await assert.rejects(reply("Finish"), /suggested replies/)
  await assert.rejects(api("onboarding", "POST", { revision: 0, text: "Finish" }), /Reload/)
  await assert.rejects(api("onboarding", "POST", { action: "sync" }), /provider first/)
  assert.deepEqual(await read(), required)
  assert.equal(required.complete, false)
  assert.ok(calls.some(c => c.path === "/api/state"))
  assert.equal(calls.filter(c => !["/api/ai/models", "/api/config", "/api/state", "/api/setup/walkthrough/progress"].includes(c.path)).length, 0)
})

test("Setup maps multiple providers to Blasto Core options and keeps existing CLI settings", async t => {
  const { reply, calls, read } = concierge(t, env)
  for (const value of ["Verify", "Skip"]) await reply(value)
  for (const [choice, endpoint] of [
    ["Workers AI", "a".repeat(32)], ["Anthropic"], ["Grok"], ["Ollama", "http://local:11434"],
    ["OpenRouter"], ["Custom", "https://models.test/v1"],
  ]) {
    if ((await read()).step === "team") await reply("Add provider")
    await reply(choice)
    if (endpoint) await reply(endpoint)
    await reply("my-model")
  }
  const p = calls.at(-1).body.providers
  assert.equal(p.workers_ai.options.api_key_env, "CLOUDFLARE_API_TOKEN")
  assert.equal(p.claude.options.stream_json, true)
  assert.deepEqual(p.grok.options, {})
  assert.equal(p.ollama.type, "ollama")
  assert.equal(p.openrouter.type, "openrouter")
  assert.equal(p.custom.options.base_url, "https://models.test/v1")
})

test("setup offers all current families and syncs the chosen speed without changing the router", async t => {
  const { reply, api, calls, db } = concierge(t, env)
  for (const answer of ["Verify", "Skip"]) await reply(answer)
  for (const [choice, id, models] of [
    ["OpenAI", "openai", ["gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra"]],
    ["Codex", "codex", ["gpt-6-luna", "gpt-6.2-sol", "gpt-6.3-astra"]],
    ["Anthropic", "claude", ["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-5", "claude-opus-5-6"]],
    ["Grok", "grok", ["grok-4.20-0309-non-reasoning", "grok-4.20-0309-reasoning", "grok-4.3", "grok-4.7"]],
    ["Gemini", "gemini", ["gemini-3.5-flash-lite", "gemini-4-neon", "gemini-4-carbon", "gemini-4-fable"]],
  ]) {
    const step = await reply(choice)
    assert.deepEqual(step.replies, models)
    assert.deepEqual(step.speed_modes, ["standard", "fast", "speed"])
    await api("onboarding", "POST", { revision: step.revision, text: models.at(-1), speed_mode: "speed" })
    const provider = calls.at(-1).body.providers[id]
    assert.equal(provider.model, models.at(-1))
    assert.equal(provider.speed_mode, "speed")
    assert.equal(db.get("onboarding").providers[id].speed_mode, "speed")
    assert.equal("router" in calls.at(-1).body, false)
    await reply("Add provider")
  }
})

test("Setup stays at the masked token step on verification failure without echoing errors", async t => {
  const { api, db, writes } = setup({ CORE_URL: env.CORE_URL })
  const token = "bad-private-token"
  t.mock.method(globalThis, "fetch", async () => { throw Error(token) })
  const before = await api()
  assert.equal(before.onboarding.step, "token")
  await assert.rejects(api("onboarding", "POST", { revision: 0, token }), error => {
    assert.match(error.message, /Blasto Core request failed/)
    return !error.message.includes(token)
  })
  assert.deepEqual(await api(), before)
  assert.equal(writes(), 0)
  assert.equal(db.get("team"), undefined)
})

test("Setup requires a model and successful config sync before team confirmation", async t => {
  const { reply, read, db } = concierge(t, { ...env, AI: { run: async () => ({ response: "Happy to help!" }) } })
  for (const value of ["Verify", "Skip", "OpenAI"]) await reply(value)
  const model = await read()
  assert.match(model.messages.at(-1).text, /^Happy to help! .*OPENAI_API_KEY/)
  await assert.rejects(reply("Finish"), /model name/)
  await assert.rejects(reply("Skip"), /model name/)
  await assert.rejects(reply("sk-provided-by-mistake"), /model name/)
  t.mock.method(globalThis, "fetch", async (_, init) =>
    init.method === "PUT" ? new Response(null, { status: 403 }) : Response.json({ config: { providers: {} } }))
  await assert.rejects(reply("gpt-4o-mini"), /request failed/)
  assert.deepEqual(await read(), model)
  assert.deepEqual(db.get("onboarding").providers, {})
})

const { send, template, outbox, notify } = await import("../src/email.ts")
const email = "owner@example.com"
const code = mail => mail.text.match(/[a-f0-9]{64}/)[0]

test("branded multipart templates escape markup and support binding and outbox", async () => {
  for (const kind of ["welcome_signup","email_verification","password_reset","security_alert","invite","notification","waitlist_approved"]) {
    const mail = template(kind, "<b>&")
    assert.match(mail.text, /Blasto Bots.*\n\n<b>&/)
    assert.match(mail.html, /Blasto Bots.*&lt;b&gt;&amp;/)
  }
  assert.equal(await send({}, email, "notification", "hello"), "outbox")
  assert.equal(outbox.at(-1).to, email)
  assert.equal(await send({ EMAIL: { send() { throw Error() } } }, email, "notification", "hello"), "failed")
})

test("verification and recovery use expiring single-use codes, throttle and revoke sessions", async () => {
  const { request, db } = auth()
  const headers = { Cookie: cookie(await request("/api/setup", "POST", { ...invited, email })) }
  const post = (path, body, auth) => request("/api/auth/" + path, "POST", body, auth)
  const forgot = async value => {
    const res = await post("forgot-password", { email: value })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true })
  }
  assert.match(outbox.at(-2).subject, /Welcome/)
  const first = code(outbox.at(-1))
  await forgot(email)
  assert.equal(code(outbox.at(-1)), first)
  assert.equal((await post("verify-email/request", {})).status, 401)
  await post("verify-email/request", {}, headers)
  const verify = token => post("verify-email/confirm", { token })
  const token = code(outbox.at(-1))
  assert.equal((await verify(first)).status, 400)
  assert.equal((await verify(token)).status, 200)
  assert.equal((await verify(token)).status, 400)
  await forgot("unknown@example.com")
  assert.equal(code(outbox.at(-1)), token)
  await forgot(email)
  const expired = code(outbox.at(-1))
  const saved = db.get("password_reset")
  assert.equal(saved.hash.length, 64)
  assert.notEqual(saved.hash, expired)
  assert.ok(Math.abs(saved.expires - Date.now() - 1800000) < 2000)
  db.put("password_reset", { ...saved, expires: Date.now() })
  const password = "changed password"
  const reset = token => post("reset-password", { token, password })
  assert.equal((await reset(expired)).status, 400)
  await forgot(email)
  await forgot(email)
  const active = code(outbox.at(-1))
  await forgot(email)
  assert.equal(code(outbox.at(-1)), active)
  assert.deepEqual((await Promise.all([reset(active), reset(active)])).map(r => r.status).sort(), [200,400])
  assert.match(outbox.at(-1).subject, /Security alert/)
  assert.equal((await request("/api/state", "GET", undefined, headers)).status, 401)
  assert.equal((await request("/api/login", "POST", owner)).status, 401)
  assert.equal((await request("/api/login", "POST", { ...owner, password })).status, 200)
})

test("walkthrough detects provider, companion config and successful admin test, preferences control notifications", async t => {
  const sent = []
  const config = { ...env, EMAIL: { async send(mail) { sent.push(mail) } }, EMAIL_REPLY_TO: email,
    CORE_URL: "https://core.blasto.dev", VIBE_URL: "https://vibe.blasto.dev" }
  t.mock.method(globalThis, "fetch", async () => Response.json({config:{providers:{openai:{}}}}))
  const { request, db } = auth(undefined, config)
  const headers = { Cookie: cookie(await request("/api/setup", "POST", { ...invited, email })) }
  const api = async (path, method = "GET", body) => {
    const result = await request("/api/" + path, method, body, headers)
    assert.equal(result.status, 200)
    return result.json()
  }
  await api("auth/verify-email/confirm", "POST", { token: code(sent.at(-1)) })
  assert.equal((await request("/api/email/status")).status, 401)
  assert.equal((await request("/api/email/test","POST",{})).status, 401)
  const path = "setup/walkthrough"
  const w = await api(path)
  assert.ok(w.api_version && w.capabilities.includes("email_test"))
  assert.deepEqual(w.steps.map(x=>x.status), ["complete","complete","pending","complete","complete","optional"])
  assert.equal((await api("email/test","POST",{})).delivery, "sent")
  assert.equal((await api("email/status")).tested, true)
  assert.deepEqual(sent.at(-1).from, { email: "bots@blasto.dev", name: "Blasto Bots" })
  assert.equal(sent.at(-1).replyTo, email)
  assert.ok(sent.at(-1).html && sent.at(-1).text)
  const updated = await api(path+"/progress","POST",{dismissed:true,mobile:true})
  assert.ok(updated.steps.every(x=>x.status==="complete"))
  assert.equal((await api(path)).dismissed,true)
  const prefs = "notifications/email/preferences"
  await api(prefs,"PUT",{human_needed:false,bot_activity:true,security_alert:false,password_reset:false})
  assert.deepEqual(await api(prefs), { human_needed:false, bot_activity:true, worker_health:true, security_alert:true, password_reset:true })
  const before = sent.length
  await notify(db, config, "human_needed")
  assert.equal(sent.length, before)
  await notify(db, config, "bot_activity")
  assert.match(sent.at(-1).text,/milestone/)
  await api("invites","POST",{ email:"guest@example.com" })
  assert.equal(sent.at(-1).to,"guest@example.com")
  await api("security/owner","PUT",{ username:owner.username,current:owner.password,password:"new password" })
  assert.match(sent.at(-1).subject,/Security alert/)
})

test("generated login, signup and workspace scripts parse", async () => {
  const { html: renderHtml, loginPage } = await import("../src/ui.ts")
  const html = renderHtml("en")
  for (const page of [html, loginPage(true,false), loginPage(false,true)])
    new Function(page.split("<script>").at(-1).split("</script>")[0])
})

test("task alarms notify a verified owner without forwarding private job data", async t => {
  let now = 5000
  t.mock.method(Date, "now", () => now)
  const sent = []
  const { api, step, db } = setup({ ...env, EMAIL: { async send(mail) { sent.push(mail) } } })
  db.put("owner", { email, verified: true })
  let result
  t.mock.method(globalThis, "fetch", async url =>
    Response.json(url.pathname.includes("/jobs/") ? result : { task_ids: ["job"] }))
  async function task(job) {
    result = job
    await api("threads/chief/messages", "POST", { text: "private instructions" })
    await step()
    now += 2000
    await step()
  }
  await task({ status: "completed", report: "private result" })
  assert.equal(sent.length, 0)
  await api("notifications/email/preferences", "PUT", { bot_activity: true })
  await task({ status: "completed", report: "private result" })
  await task({ status: "needs_human", human_question: { question: "private question" } })
  await task({ status: "failed", error: "private error" })
  assert.equal(sent.length, 3)
  assert.match(sent[0].text, /milestone/)
  assert.match(sent[1].text, /Planning Worksheet/)
  assert.match(sent[2].text, /Worker health/)
  assert.ok(!JSON.stringify(sent).includes("private"))
})

test("adding email to a legacy owner keeps outbox checks distinct from a live binding", async () => {
  const { create, request } = auth(undefined, {})
  const session = await create()
  const result = await request("/api/security/owner", "PUT", { username: owner.username, current: owner.password, email }, session)
  const headers = { Cookie: cookie(result) }
  const res = await request("/api/email/test", "POST", {}, headers)
  assert.equal((await res.json()).delivery, "outbox")
  const w = await (await request("/api/setup/walkthrough", "GET", undefined, headers)).json()
  assert.equal(w.tested, false)
  assert.deepEqual(w.steps.map(x => x.status), ["complete", "complete", "optional", "pending", "optional", "optional"])
})

test("private workspace data survives reload and stays isolated even with identical starter IDs", async () => {
  const { api, client, reload } = setup()
  const a = client("alice", "team")
  const info = await api("capabilities")
  assert.equal(info.api_version, "2026-12-22")
  for (const key of ["multi_tenant_workspaces", "project_sharing", "system_wide_bots", "shared_spaces", "vibe_bot_activity"])
    assert.equal(info.capabilities[key], true)
  const bot = await a("bots", "POST", { name: "Private" })
  assert.equal(bot.workspace_id, "team")
  assert.equal(bot.visibility_scope, "workspace")
  await a("bots/chief/files", "POST", { name: "private", content: "secret" })
  await a("settings", "PUT", { max_hops: 7 })
  await a(thread, "POST", { text: "private chat" })
  reload()
  for (const other of [client("bob", "team"), client("alice"), client("bob")]) {
    const state = await other("state")
    assert.equal(state.bots.length, 2)
    assert.deepEqual(state.bots[0].files, [])
    assert.notEqual(state.settings.max_hops, 7)
    assert.deepEqual((await other(thread)).messages, [])
    await other("bots/" + bot.id + "/scope", "PATCH", { visibility_scope: "system_wide" }, 404)
  }
  assert.equal((await a("state")).bots[0].files[0].content, "secret")
  assert.equal((await a(thread)).messages[0].text, "private chat")
  assert.equal((await api()).workspace_id, "default")
})

test("project roles govern grants, linked spaces and activity access including revocation", async () => {
  const { client } = setup()
  const a = client("alice"), b = client("bob")
  const path = "projects/demo/shares"
  const grant = role => a(path, "POST", { user_id: "bob", role })
  await a(path, "POST", { user_id: "bob", role: "invalid" }, 400)
  await grant("viewer")
  assert.equal((await b("projects/shared")).projects[0].role, "viewer")
  await b(path, "POST", { user_id: "eve" }, 403)
  const { space } = await a("spaces", "POST", { name: "Demo", scope: "shared", project_id: "demo" })
  const chat = "spaces/" + space.id + "/messages"
  await b(chat)
  assert.equal((await b("spaces")).spaces[0].can_post, false)
  await b(chat, "POST", { content: "no" }, 403)
  await b("vibe/projects/demo/activity", "POST", { message: "no" }, 403)
  for (const role of ["collaborator", "editor"]) {
    await grant(role)
    await b(chat, "POST", { content: role })
    await b(path + "/bob", "DELETE", undefined, 403)
  }
  await grant("admin")
  await b(path, "POST", { user_id: "eve", role: "viewer" })
  assert.equal((await a(path)).shares.length, 2)
  await a(path + "/bob", "DELETE")
  assert.deepEqual((await b("projects/shared")).projects, [])
  await b(chat, "GET", undefined, 403)
})

test("human and bot participants have verified authors and system-wide scope is checked on every read", async () => {
  const { client } = setup()
  const a = client("alice"), b = client("bob")
  const { space } = await a("spaces", "POST", { name: "Team", scope: "shared" })
  const path = "spaces/" + space.id
  assert.deepEqual((await b("spaces")).spaces, [])
  await a(path + "/participants", "POST", { kind: "human", id: "bob", display_name: "Bob" })
  const { message } = await b(path + "/messages", "POST", { content: "Hi", author: { id: "alice" } })
  assert.deepEqual(message.author, { id: "bob", kind: "human", display_name: "Bob" })
  await a(path + "/participants/bob", "DELETE")
  await b(path + "/messages", "GET", undefined, 403)
  const system = (await a("spaces", "POST", { name: "Public", scope: "system_wide" })).space
  const prefix = "spaces/" + system.id
  const join = status => a(prefix + "/participants", "POST", { kind: "bot", bot_id: "chief", visibility_scope: "system_wide" }, status)
  const read = prefix + "/messages?bot_id=chief"
  await join(403)
  await a(read, "GET", undefined, 403)
  await a("bots/chief/scope", "PATCH", { visibility_scope: "system_wide" })
  assert.equal((await a("spaces?bot_id=chief")).spaces[0].can_post, false)
  await a(read, "POST", { content: "not a member" }, 403)
  await join(200)
  assert.equal((await a("spaces?bot_id=chief")).spaces[0].can_post, true)
  await a(prefix + "/messages", "POST", { content: "Hello", bot_id: "chief" })
  assert.equal((await a(read)).messages[0].author.display_name, "Chief of Staff")
  await b(read, "GET", undefined, 403)
  await a("bots/chief/scope", "PATCH", { visibility_scope: "workspace" })
  await a(read, "GET", undefined, 403)
  assert.equal((await a("spaces?bot_id=chief")).spaces.length, 0)
  assert.equal((await b("spaces")).spaces[0].participants.length, 1)
})

test("Blasto Vibe attributes marks to local bots and keeps entries when forwarding fails", async t => {
  const { client } = setup({ VIBE_URL: "https://vibe.test" })
  const a = client("alice"), b = client("bob")
  const path = "vibe/projects/demo/activity"
  const sent = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push([url, JSON.parse(init.body)])
    return new Response(null, { status: sent.length === 1 ? 201 : 503 })
  })
  const data = { bot_id: "engineer", message: "Done", marked: true, mark_label: "Ready", target_ref: "task-1", tags: ["done"] }
  const { entry, forwarded } = await a(path, "POST", data)
  assert.equal(forwarded, true)
  assert.deepEqual(sent[0], ["https://vibe.test/api/projects/demo/activity", entry])
  assert.deepEqual(entry.author, { kind: "bot", id: "engineer", bot_id: "engineer", name: "Engineer" })
  assert.equal(entry.marked, true)
  assert.equal(entry.mark_label, "Ready")
  assert.equal((await a(path, "POST", { message: "Again", vibe_url: "https://other.test" })).forwarded, false)
  assert.equal(sent[1][0], "https://other.test/api/projects/demo/activity")
  assert.equal((await a(path)).entries.length, 2)
  assert.deepEqual((await b("vibe/activity")).entries, [])
  await a("projects/demo/shares", "POST", { user_id: "bob", role: "viewer" })
  assert.equal((await b("vibe/activity")).entries[1].id, entry.id)
})

test("queued turns keep private credentials and context across reloads", async t => {
  const { client, reload, step } = setup(env)
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.pathname === "/api/capabilities") return new Response(null, { status: 404 })
    calls.push([url.host, init.headers.Authorization, JSON.parse(init.body).prompt])
    return Response.json({ task_ids: ["job"] })
  })
  for (const name of ["alice", "bob"]) {
    const api = client(name)
    await api("settings", "PUT", { foreman_url: "https://" + name + ".test", foreman_token: name })
    await api("threads/chief/messages", "POST", { text: name + " only" })
  }
  reload()
  await step()
  await step()
  assert.equal(calls.length, 2)
  for (const [host, auth, prompt] of calls) {
    const name = host.split(".")[0]
    assert.equal(auth, "Bearer " + name)
    assert.ok(prompt.includes(name + " only"))
    assert.ok(!prompt.includes((name === "alice" ? "bob" : "alice") + " only"))
  }
})
import "./vibe_storage.js"

test("setup fails closed without an invite service secret", async () => {
  let calls = 0
  const { request, db } = auth(async () => { calls++ }, { BLASTO_INVITE_CODES: undefined })
  const res = await request("/api/setup", "POST", invited)
  assert.equal(res.status, 503)
  assert.equal((await res.json()).error, "INVITE_SERVICE_UNAVAILABLE")
  assert.equal(calls, 0)
  assert.equal(db.get("owner"), undefined)
})

test("setup masks Admin authentication failures and preserves rate limits", async () => {
  for (const status of [401, 503, 429]) {
    const error = status === 429 ? "RATE_LIMITED" : status === 401 ? "INVITE_SERVICE_UNAUTHORIZED" : "INVITE_SERVICE_UNAVAILABLE"
    const { request, db } = auth(async () => Response.json({ ok: false, error },
      { status, headers: { "Retry-After": "30" } }),
      { BLASTO_INVITE_CODES: undefined, BLASTO_INVITE_SERVICE_SECRET: "test-secret" })
    const res = await request("/api/setup", "POST", invited)
    assert.equal(res.status, status === 429 ? 429 : 503)
    assert.equal((await res.json()).error, status === 429 ? "RATE_LIMITED" : "INVITE_SERVICE_UNAVAILABLE")
    if (status === 429) assert.equal(res.headers.get("Retry-After"), "30")
    assert.equal(db.get("owner"), undefined)
  }
})

test("only a redeemed invite creates the owner, login needs no code", async () => {
  const local = auth()
  for (const [invite_code, status, error] of [[undefined, 400, "INVITE_REQUIRED"], ["bad", 404, "INVITE_INVALID"]]) {
    const response = await local.request("/api/setup", "POST", { ...owner, invite_code })
    assert.equal(response.status, status)
    assert.equal((await response.json()).error, error)
    assert.equal(local.db.get("owner"), undefined)
  }
  const calls = []
  const { request, db } = auth(async (url, init) => {
    calls.push([url, init.redirect, JSON.parse(init.body)])
    const headers = new Headers(init.headers)
    assert.equal(headers.get("X-Blasto-Service-Secret"), "test-secret")
    assert.equal(headers.has("Origin"), false)
    assert.equal(headers.has("Sec-Fetch-Mode"), false)
    if (calls.length === 1) return Response.json({ ok: false, error: "INVITE_EXPIRED", message: "Expired" }, { status: 410 })
    return Response.json({ ok: true, api_version: "1", data: { redeemed: calls.length === 3 } })
  }, { BLASTO_INVITE_CODES: undefined, BLASTO_INVITE_SERVICE_SECRET: "test-secret", ADMIN_API_URL: "https://admin.test/" })
  assert.match(await (await request("/")).text(), /name="invite_code" required/)
  const setup = () => request("/api/setup", "POST", { ...owner, inviteCode: " test " },
    { Origin: "https://local", "Sec-Fetch-Mode": "cors" })
  const expired = await setup()
  assert.equal(expired.status, 410)
  assert.equal((await expired.json()).error, "INVITE_EXPIRED")
  assert.equal((await setup()).status, 502)
  assert.equal(db.get("owner"), undefined)
  assert.equal((await setup()).status, 200)
  assert.deepEqual(calls[2], ["https://admin.test/api/v1/invites/redeem", "manual",
    { code: "TEST", username: "owner", product: "bots" }])
  assert.doesNotMatch(await (await request("/")).text(), /name="invite_code"/)
  assert.equal((await request("/api/login", "POST", owner)).status, 200)
  assert.equal(calls.length, 3)
})

test("public waitlist validates before proxying both CORS routes", async () => {
  const calls = []
  const result = { ok: true, api_version: "1", data: { request: { id: "1", status: "pending" } } }
  const { request } = auth(async (url, init) => {
    calls.push([url, init.redirect, JSON.parse(init.body)])
    return Response.json(result)
  })
  const headers = { Origin: "https://blasto.dev" }
  for (const path of ["/api/v1/waitlist", "/api/waitlist"]) {
    const preflight = await request(path, "OPTIONS", undefined, headers)
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "*")
    assert.equal((await request(path, "POST", { name: "Ana", email: "bad" }, headers)).status, 400)
    const res = await request(path, "POST", { name: " Ana ", email: "A@example.com", language: "es" }, headers)
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*")
    assert.deepEqual(await res.json(), result)
  }
  assert.deepEqual(calls, Array(2).fill(["https://admin.blasto.dev/api/v1/waitlist", "manual",
    { name: "Ana", email: "a@example.com", language: "es", source: "bots" }]))
})

const routed = (routing, options) => {
  const [bot] = starters().bots
  bot.routing = routing
  const { kind, title, prompt, work_type, bot_id, ...rest } = JSON.parse(JSON.stringify(payload(bot, [bot], [], options)))
  assert.doesNotMatch(prompt, /Routing hints/)
  return rest
}

test("Core receives top-level routing fields and chooses only when nothing is pinned", () => {
  const auto = { difficulty: "auto" }, high = { difficulty: "high" }
  for (const [routing, options, expected] of [
    [auto, undefined, { difficulty: "auto", auto_model_selection: true }],
    // Bots saved by older apps use empty strings, and older messages send model auto.
    [{ ...high, provider: "", model: "" }, { model: "auto" }, { ...high, auto_model_selection: true }],
    [{ ...high, provider: "auto", model: "auto" }, {}, { ...high, auto_model_selection: true }],
    [{ ...high, smart_routing: false }, {}, { ...high, auto_model_selection: false }],
    [{ ...high, smart_routing: false }, { smart_routing: true }, { ...high, auto_model_selection: true }],
    [auto, { smart_routing: false }, { ...auto, auto_model_selection: false }],
    [{ ...high, provider: "claude", model: "opus" }, {}, { ...high, provider: "claude", model: "claude-opus-5-6" }],
    [{ ...high, provider: "claude", model: "opus" }, { smart_routing: true }, { ...high, provider: "claude", model: "claude-opus-5-6" }],
    [{ ...high, provider: "claude" }, {}, { ...high, provider: "claude" }],
    [{ ...high, provider: "claude", smart_routing: true }, {}, { ...high, provider: "claude", auto_model_selection: true }],
    [{ ...high, provider: "claude" }, { model: "claude-opus-5-6" }, { ...high, provider: "claude", model: "claude-opus-5-6" }],
    [{ ...high, provider: "claude" }, { model: "gpt-5" }, { ...high, model: "gpt-6.2-sol" }],
    [{ ...high, provider: "claude", model: "opus" }, { provider: "codex" }, { ...high, provider: "codex" }],
    [auto, { model: "gpt-5", provider: "codex", smart_routing: false },
      { ...auto, provider: "codex", model: "gpt-6.2-sol", auto_model_selection: false }],
  ]) assert.deepEqual(routed(routing, options), expected, JSON.stringify([routing, options]))
})

const served = [
  { provider: "claude", type: "claude", connected: true, default_model: null, models: [
    { model: "haiku", tiers: ["low"], family: "Claude", speed: "fast", allowed: true },
    { model: "shared/opus", tiers: ["high"], family: "Claude", speed: "deep", allowed: true }] },
  { provider: "router", type: "openrouter", connected: true, default_model: "shared/opus", models: [
    { model: "shared/opus", tiers: [], family: "Claude", speed: "deep", allowed: true },
    { model: "billable", tiers: [], family: "Other", speed: "standard", allowed: false }] },
  { provider: "codex", type: "codex", connected: false, default_model: null, models: [
    { model: "gpt-6-luna", tiers: ["low"], family: "Codex / OpenAI", speed: "fast", allowed: true }] },
]
function routingCore(t, config, bindings = env) {
  let now = 1000
  t.mock.method(Date, "now", () => now)
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ path: url.pathname, headers: init.headers, body: init.body && JSON.parse(init.body) })
    if (url.pathname === "/api/config") return config()
    if (init.method === "POST") return Response.json({ task_ids: ["job"] })
    if (url.pathname === "/api/jobs/job") return Response.json({ status: "completed", report: "Done" })
    return new Response(null, { status: 404 })
  })
  return { ...setup(bindings), calls, wait: (ms) => { now += ms },
    tasks: () => calls.filter(c => c.path === "/api/tasks/submit") }
}

test("state exposes Core's live models and providers in both catalog shapes", async t => {
  let model_catalog = { auto_model_selection: false, providers: served }
  const { api, calls, writes, wait } = routingCore(t, () => Response.json({ config: { secret: "private-value" }, model_catalog }))
  const state = await api()
  assert.equal(state.capabilities.smart_routing, true)
  assert.deepEqual(state.providers.map(p => [p.provider, p.type, p.connected, p.default_model]),
    [["claude", "claude", true, null], ["router", "openrouter", true, "shared/opus"], ["codex", "codex", false, null]])
  assert.deepEqual(state.core_models[1], { model: "shared/opus", name: "opus", provider: "claude", family: "Claude",
    speed: "deep", tiers: ["high"], connected: true, online: true, status: "online", allowed: true,
    speed_mode: "standard", speed_modes: ["standard", "fast", "speed"] })
  assert.equal(state.core_models.length, 5)
  assert.equal(state.auto_model_selection, false)
  // Keep one entry per name, including offline models but excluding disallowed ones.
  assert.deepEqual(state.models.map(m => m.model), ["auto", "claude-haiku-5-5", "shared/opus", "gpt-6-luna"])
  assert.equal(state.models.at(-1).status, "offline")
  for (const m of state.models) assert.ok(m.name && m.family && m.speed && Array.isArray(m.tiers) && "provider" in m)
  assert.doesNotMatch(JSON.stringify(state), /private-value/)
  assert.equal("core_user_id" in state.settings, false)

  model_catalog = served
  await api()
  assert.equal(calls.filter(c => c.path === "/api/ai/models").length, 1)
  assert.equal(calls.filter(c => c.path === "/api/config").length, 1)
  wait(30000)
  assert.deepEqual(await api(), { ...state, auto_model_selection: true })
  assert.equal(calls.filter(c => c.path === "/api/ai/models").length, 2)
  assert.equal(calls.filter(c => c.path === "/api/config").length, 2)
  assert.equal(writes(), 0)
})

test("the scoped catalog keeps offline choices and applies Core aliases before the first profile read", async t => {
  const { api, db, writes } = setup(env)
  const team = starters()
  team.bots[0].routing = { difficulty: "auto", model: "gpt-5", provider: "codex" }
  db.put("team", { ...team, settings: { default_model: "custom-legacy" } })
  const before = writes()
  const calls = []
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(url.pathname)
    return Response.json({
      auto_model_selection: false, speed_modes: ["standard", "fast", "speed"],
      model_aliases: { "gpt-5": "gpt-6.3-astra", "custom-legacy": "my-current" },
      providers: [{ provider: "codex", connected: false, online: false, default_model: "gpt-5",
        models: [{ model: "gpt-5", speed_mode: "fast", speed_modes: ["standard", "fast"], allowed: true }] }],
    })
  })
  const state = await api()
  const catalog = await api("ai/models")
  assert.deepEqual(catalog.providers, state.providers)
  assert.deepEqual(catalog.models, state.models)
  assert.equal(catalog.auto_model_selection, false)
  assert.equal(catalog.providers[0].status, "offline")
  assert.equal(catalog.providers[0].models[0].online, false)
  assert.equal(catalog.models[1].status, "offline")
  assert.equal(catalog.models[1].speed_mode, "fast")
  assert.deepEqual(catalog.models[1].speed_modes, ["standard", "fast"])
  assert.equal(state.bots[0].routing.model, "gpt-6.3-astra")
  assert.equal(state.bots[1].active_model.model, "my-current")
  assert.equal(state.settings.default_model, "my-current")
  assert.equal(writes(), before)
  assert.equal(calls.filter(path => path === "/api/ai/models").length, 1)
  assert.ok(!calls.includes("/api/config"))
  await api("settings", "PUT", { max_hops: 4 })
  assert.equal(db.get("team").bots[0].routing.model, "gpt-6.3-astra")
  assert.equal(db.get("team").settings.default_model, "my-current")
})

test("legacy bot and profile selections migrate on read and persist on the next scoped write", async () => {
  const { api, db, client, writes, reload } = setup()
  const team = starters()
  team.bots[0].routing = { difficulty: "high", model: "claude-opus-4.6", smart_routing: false }
  const settings = { chat_model: "gemini-2.5-flash", voice_model: "gemini-2.5-flash-live", speed_mode: "fast" }
  const key = "tenant/ada/project/team"
  db.put(key, { ...team, settings })
  db.put("tenant/ada/project/onboarding", { step: "team", revision: 2, messages: [], providers: {
    openai: { model: "gpt-4o-mini", type: "openai_compatible", options: {} },
  } })
  const ada = client("ada", "project")
  const before = writes()
  const state = await ada("state")
  assert.deepEqual(state.bots[0].routing, { difficulty: "high", model: "claude-opus-5-6", smart_routing: false })
  assert.equal(state.bots[1].routing.model, undefined)
  assert.equal(state.bots[1].active_model.model, "gemini-4-neon")
  assert.equal(state.settings.default_model, "gemini-4-neon")
  assert.equal(state.settings.voice_model, settings.voice_model)
  assert.equal(state.providers[0].default_model, "gpt-6-luna")
  assert.equal(state.providers[0].status, "offline")
  assert.equal((await api()).settings.default_model, "auto")
  assert.equal(db.get(key).settings.chat_model, "gemini-2.5-flash")
  assert.equal(writes(), before)
  await ada("onboarding", "POST", { revision: 2, text: "Finish" })
  assert.equal(db.get("tenant/ada/project/onboarding").providers.openai.model, "gpt-6-luna")
  await ada("bots/chief", "PUT", { pinned: true })
  assert.equal(db.get(key).bots[0].routing.model, "claude-opus-5-6")
  assert.equal(db.get(key).settings.default_model, "gemini-4-neon")
  reload()
  assert.equal((await ada("state")).settings.default_model, "gemini-4-neon")
  assert.equal((await ada("threads/engineer/context")).context_usage.model, "gemini-4-neon")
  assert.equal((await ada("bots", "POST", { name: "Reviewer", routing: { model: "grok-3" } })).routing.model, "grok-4.7")
  await ada("settings", "PUT", { model: "claude-3-5-haiku" })
  assert.equal(db.get(key).settings.default_model, "claude-haiku-5-5")
  assert.equal((await client("ada")("state")).settings.default_model, "auto")
})

test("state keeps its suggestions when Core is offline, older or malformed", async t => {
  const replies = [
    () => { throw Error("offline") }, () => new Response(null, { status: 503 }), () => new Response("<html>"),
    () => Response.json(null), () => Response.json({ config: { providers: {} } }),
    () => Response.json({ model_catalog: { providers: "x" } }),
  ]
  const { api, wait } = routingCore(t, () => replies.shift()())
  while (replies.length) {
    const state = await api()
    assert.deepEqual([state.providers, state.core_models], [[], []])
    assert.equal(state.models[0].model, "auto")
    assert.ok(state.models.some(m => m.model === "claude-opus-5-6" && m.connected === null))
    wait(30000)
  }
  const partial = { provider: "x", models: [null, { model: "bad\nname" }, { model: "ok", speed: "warp" }] }
  replies.push(() => Response.json({ model_catalog: [null, {}, partial, { provider: "y", connected: true }] }))
  const state = await api()
  assert.deepEqual(state.core_models.map(m => [m.model, m.speed, m.connected]), [["ok", "standard", false]])
  assert.equal(state.providers.length, 2)
})

test("messages and bots accept provider and smart_routing while older requests still work", async t => {
  const { api, step, tasks, client, calls, wait } = routingCore(t, () => Response.json({ model_catalog: { providers: served } }))
  const path = "threads/chief/messages"
  const send = async data => {
    await api(path, "POST", { text: "Hi", ...data })
    await step()
    wait(2500)
    await step()
    const { kind, title, prompt, work_type, bot_id, ...rest } = tasks().at(-1).body
    return rest
  }
  const auto = { difficulty: "auto" }
  // Automatic turns name the connected Claude provider, and Core still picks its model.
  assert.deepEqual(await send({}), { ...auto, provider: "claude", auto_model_selection: true })
  assert.equal(tasks()[0].headers["X-Blasto-Surface"], "bots")
  assert.deepEqual(await send({ model_override: "gpt-5" }), { ...auto, model: "gpt-6.2-sol" })
  assert.deepEqual(await send({ smart_routing: false }), { ...auto, provider: "claude", auto_model_selection: false })
  assert.deepEqual(await send({ provider: "router", model: "shared/opus" }), { ...auto, provider: "router", model: "shared/opus" })

  // Once the catalog is known, a bare model gets a provider that serves it, preferring the bot's own.
  await api()
  assert.deepEqual(await send({ model: "shared/opus" }), { ...auto, provider: "claude", model: "shared/opus" })
  assert.deepEqual(await send({ model: "gpt-6-luna" }), { ...auto, model: "gpt-6-luna" })
  const legacy = await api("bots/chief", "PUT", { routing: { difficulty: "low", provider: "router", model: "" } })
  assert.deepEqual(legacy.routing, { difficulty: "low", provider: "router", model: "" })
  assert.deepEqual(await send({ model: "shared/opus" }), { difficulty: "low", provider: "router", model: "shared/opus" })

  const saved = await api("bots/chief", "PUT", { routing: { provider: "", smart_routing: false } })
  assert.equal(saved.routing.smart_routing, false)
  assert.equal((await api("bots/chief", "PUT", { routing: { difficulty: "high" } })).routing.smart_routing, false)
  assert.equal("smart_routing" in (await api("bots/chief", "PUT", { routing: { smart_routing: null } })).routing, false)

  const owner = client("default")
  for (const bad of [{ provider: "a b" }, { provider: 1 }, { smart_routing: "yes" }])
    await owner(path, "POST", { text: "Hi", ...bad }, 400)
  await owner("bots/chief", "PUT", { routing: { smart_routing: "yes" } }, 400)
  assert.ok(calls.every(c => !("X-Blasto-User-Id" in c.headers)))
})

test("tenant workspaces select their own Core user while the owner sends none", async t => {
  const { api, client, db, calls, step, wait } = routingCore(t, () => Response.json({ model_catalog: { providers: served } }))
  db.put("owner", { username: "chris" })
  const path = "threads/chief/messages"
  const turn = async (request) => {
    calls.length = 0
    await request("settings", "PUT", { foreman_url: "https://core.test", foreman_token: "service-token" })
    await request("state")
    await request(path, "POST", { text: "Hi" })
    // The alarm has no request, so the user comes from the saved work.
    await step()
    wait(2500)
    await step()
    assert.deepEqual([...new Set(calls.map(c => c.path))].filter(path =>
      path !== "/api/state" && path !== "/api/setup/walkthrough/progress").sort(),
      ["/api/ai/models", "/api/capabilities", "/api/config", "/api/jobs/job", "/api/tasks/submit"])
    return [...new Set(calls.map(c => c.headers["X-Blasto-User-Id"]))]
  }
  assert.deepEqual(await turn(client("ada")), ["ada"])
  assert.deepEqual(await turn(client("ada", "team")), ["ada"])
  assert.deepEqual(await turn(client("chris", "team")), [undefined])
  calls.length = 0
  await api()
  assert.ok(calls.length)
  assert.ok(calls.every(c => c.headers["X-Blasto-User-Id"] === undefined))
  assert.equal("core_user_id" in db.get("tenant/ada/default/team").settings, false)
})
