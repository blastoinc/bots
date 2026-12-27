import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)

const { App } = await import("../src/app.ts")
const { digest, gate } = await import("../src/auth.ts")
const { sessionPrefix } = await import("../src/core-sso.ts")
const { catalogs: { en, es }, translator } = await import("../src/i18n/messages.ts")
const { aiKeysScript } = await import("../src/ai_keys_ui.ts")

async function setup() {
  const store = new Map([["apiKey", await digest("installation")]])
  const db = {
    get: key => structuredClone(store.get(key)),
    put: (key, value) => store.set(key, structuredClone(value)),
    delete: key => store.delete(key),
    list: ({ prefix = "" } = {}) => [...store].filter(([key]) => key.startsWith(prefix)),
  }
  for (const role of ["viewer", "member", "admin"]) {
    db.put(sessionPrefix + await digest(role), {
      sub: role, core_role: "member", role, core_sid: role, checked_at: Date.now(), until: Date.now() + 60000,
      permissions: [role === "viewer" ? "bots:read" : role === "admin" ? "bots:admin" : "bots:manage"],
    })
    db.put("tenant/" + role + "/default/team", { bots: [], rooms: [], settings: {
      core_url: "https://core.test", core_token: role + "-token", core_project: "work",
    } })
  }
  const keys = new Map(), calls = []
  const core = {
    async fetch(req) {
      const url = new URL(req.url)
      if (!url.pathname.startsWith("/api/ai/keys/")) return Response.json({ ok: true })
      const [scope, provider] = url.pathname.split("/").slice(-2)
      const user = req.headers.get("X-Blasto-User-Id")
      const body = req.body ? await req.json() : null
      calls.push({
        path: url.pathname + url.search, method: req.method, redirect: req.redirect, user,
        token: req.headers.get("Authorization"), surface: req.headers.get("X-Blasto-Surface"), body,
      })
      const global = "global/" + provider, personal = (user ?? "owner") + "/" + provider
      const target = scope === "global" ? global : personal
      if (req.method === "PUT") keys.set(target, body.api_key)
      if (req.method === "DELETE") keys.delete(target)
      const user_override = scope === "user" && keys.has(personal), global_configured = keys.has(global)
      const api_key = keys.get(user_override ? personal : global)
      // Extra fields deliberately simulate an unsafe upstream response.
      return Response.json({
        ok: true, scope, provider, configured: !!api_key, user_override, global_configured,
        source: user_override ? "user" : global_configured ? "global" : "none",
        hint: api_key ? "****" + api_key.slice(-4) : null, api_key, extra: { api_key },
      })
    },
  }
  const env = { CORE: core, CORE_SSO_URL: "https://core.test", CORE_URL: "https://core.test", CORE_API_TOKEN: "owner-token" }
  const app = new App(db, env, async () => {})
  async function api(actor, route, method = "GET", data, status = 200, headers = {}) {
    const path = route.startsWith("/") ? route : "/api/ai/keys/" + route
    const req = new Request("https://bots.test" + path, {
      method, headers: { ...(actor && { Authorization: "Bearer " + actor }), ...headers }, body: JSON.stringify(data),
    })
    const admitted = await gate(req, db, fetch, env)
    const res = admitted instanceof Response ? admitted : await app.fetch(admitted ?? req)
    assert.equal(res.status, status, actor + " " + method + " " + path)
    if (path.startsWith("/api/ai/keys/")) assert.equal(res.headers.get("Cache-Control"), "no-store")
    const value = await res.json()
    assert.doesNotMatch(JSON.stringify(value), /sample-secret|owner-token|viewer-token/)
    return value
  }
  return { api, core, calls, store, env }
}

test("personal API keys inherit the global default, override it privately and restore it on clear", async () => {
  const { api, calls, store } = await setup()
  const none = {
    ok: true, scope: "user", provider: "openai", configured: false, source: "none", hint: null,
    global_configured: false, user_override: false,
  }
  assert.deepEqual(await api("viewer", "user/openai"), none)
  const shared = { ...none, configured: true, global_configured: true, source: "global", hint: "****1234" }
  assert.deepEqual(await api("installation", "global/openai", "PUT", { api_key: "sample-secret-1234" }),
    { ...shared, scope: "global" })
  assert.equal(calls.at(-1).user, null)
  assert.equal(calls.at(-1).token, "Bearer owner-token")
  assert.deepEqual(await api("viewer", "user/codex"), shared)

  const personal = { ...shared, source: "user", user_override: true, hint: "****9a_B" }
  const input = { api_key: "  sample-secret-9a_B  ", scope: "global", user_id: "member", provider: "xai" }
  assert.deepEqual(await api("viewer", "user/codex?user_id=member", "PUT", input, 200,
    { "X-Blasto-User-Id": "member", "X-Blasto-Surface": "admin" }), personal)
  assert.deepEqual(calls.at(-1), {
    path: "/api/ai/keys/user/openai?project=work", method: "PUT", redirect: "manual", user: "viewer",
    token: "Bearer viewer-token", surface: "bots", body: { api_key: "sample-secret-9a_B" },
  })
  assert.deepEqual(await api("viewer", "user/openai"), personal)
  assert.deepEqual(await api("member", "user/openai"), shared)
  assert.deepEqual(await api("viewer", "user/openai", "DELETE"), shared)
  assert.equal(calls.at(-1).body, null)
  assert.deepEqual(await api("installation", "global/openai", "DELETE"), { ...none, scope: "global" })
  assert.deepEqual(await api("viewer", "user/openai"), none)
  assert.doesNotMatch(JSON.stringify([...store]), /sample-secret/)
})

test("the gate requires authentication and keeps global management restricted to owners and admins", async () => {
  const { api, calls, core } = await setup()
  for (const method of ["GET", "PUT", "DELETE"]) {
    await api(null, "user/xai", method, undefined, 401)
    await api("member", "global/xai", method, undefined, 403, { "X-Blasto-Role": "admin", "X-Blasto-User-Id": "default" })
  }
  await api("installation", "user/openai", "GET", undefined, 403, { "X-Blasto-User-Id": "viewer" })
  await api("viewer", "user/xai", "DELETE", undefined, 403, { Origin: "https://other.test" })
  await api("viewer", "/api/settings", "PUT", {}, 403)
  for (const actor of ["viewer", "member", "admin", "installation"])
    assert.equal((await api(actor, "/api/state")).can_manage_global_ai_keys, ["admin", "installation"].includes(actor))
  assert.equal(calls.length, 0)
  assert.equal((await api("admin", "global/grok", "PUT", { api_key: "sample-secret-abcd" })).source, "global")
  assert.equal(calls.at(-1).user, "admin")
  assert.equal((await api("admin", "global/xai")).hint, "****abcd")
  assert.equal((await api("admin", "global/xai", "DELETE")).source, "none")
  core.fetch = async () => Response.json({ error: "sample-secret-abcd" }, { status: 403 })
  assert.equal((await api("admin", "global/xai", "GET", undefined, 403)).error, en.aiKeyDenied)
})

test("SSO personal keys can use a complete installation connection without mixing tenant settings", async () => {
  const { api, calls, store, env } = await setup()
  const settings = store.get("tenant/viewer/default/team").settings
  settings.core_url = ""
  settings.core_token = ""
  const status = await api("viewer", "user/google", "PUT", { api_key: "sample-secret-abcd" }, 200,
    { "X-Blasto-User-Id": "admin" })
  assert.equal(status.source, "user")
  assert.deepEqual(calls[0], {
    path: "/api/ai/keys/user/gemini", method: "PUT", redirect: "manual", user: "viewer",
    token: "Bearer owner-token", surface: "bots", body: { api_key: "sample-secret-abcd" },
  })
  assert.equal((await api("viewer", "user/google", "DELETE")).source, "none")
  assert.equal(settings.core_token, "")
  store.delete("tenant/admin/default/team")
  await api("admin", "global/google", "GET", undefined, 503)
  settings.core_url = "https://tenant.test"
  await api("viewer", "user/google", "GET", undefined, 503)
  settings.core_url = ""
  settings.core_token = "viewer-token"
  await api("viewer", "user/google", "GET", undefined, 503)
  store.delete("tenant/viewer/default/team")
  delete env.CORE_API_TOKEN
  assert.equal((await api("viewer", "user/google", "GET", undefined, 503,
    { "Accept-Language": "es-MX" })).error, es.aiKeysUnavailable)
  assert.equal(calls.length, 2)
})

test("provider aliases are normalized and invalid inputs never reach Core", async () => {
  const { api, calls } = await setup()
  const esHeaders = { "Accept-Language": "es-MX" }
  for (const api_key of [null, false, 42, {}, "", "   ", "bad\nvalue", "a".repeat(8193)])
    assert.equal((await api("member", "user/google", "PUT", { api_key }, 400, esHeaders)).error, es.aiKeyInvalid)
  await api("member", "user/__proto__", "GET", undefined, 400)
  await api("member", "user/google", "POST", {}, 405)
  assert.equal(calls.length, 0)
  for (const [alias, name] of Object.entries({
    codex: "openai", claude: "anthropic", grok: "xai", google: "gemini", openrouter: "openrouter", azure_openai: "azure_openai",
  })) assert.equal((await api("member", "user/" + alias)).provider, name)
})

test("raw hints, malformed responses and Core errors cannot reveal secrets or cause a replay", async () => {
  const { api, core } = await setup()
  const api_key = "sample-secret-9999"
  const data = { scope: "user", provider: "gemini", source: "user", user_override: true,
    global_configured: false, configured: true, hint: api_key }
  core.fetch = async () => Response.json({ ok: true, data })
  assert.equal((await api("viewer", "user/google")).hint, null)
  for (const malformed of [{ scope: "global" }, { provider: "grok" }, { source: api_key }, { configured: 1 }]) {
    core.fetch = async () => Response.json({ ok: true, ...data, ...malformed })
    await api("viewer", "user/google", "GET", undefined, 502)
  }
  for (const [status, expected] of [[401, 502], [404, 503], [500, 502], [307, 502], [0, 502]]) {
    let attempts = 0
    core.fetch = async () => {
      attempts++
      if (!status) throw Error(api_key)
      return Response.json({ api_version: "v1", code: api_key, error: api_key }, { status })
    }
    const result = await api("admin", "global/google", "PUT", { api_key }, expected)
    assert.equal(result.error, en.aiKeysUnavailable)
    assert.equal(attempts, 1)
  }
})

test("AI key labels show the effective source and only a masked hint in both languages", () => {
  for (const [lang, copy] of Object.entries({ en, es })) {
    const label = new Function("t", aiKeysScript + "\nreturn aiKeyStatus")(translator(lang))
    assert.equal(label({ source: "none", configured: false, hint: "****1234" }), copy.aiNotConfigured)
    assert.equal(label({ source: "global", configured: true, hint: "****1234" }), copy.aiGlobalDefault + " · ****1234")
    assert.equal(label({ source: "user", configured: true, hint: "sample-secret" }), copy.aiPersonalOverride)
    assert.equal(label({ source: "user", configured: true, hint: "****sample-secret" }), copy.aiPersonalOverride)
  }
})

test("the key dialog uses password inputs, clears submitted values and limits controls by scope", async () => {
  const { api, calls } = await setup()
  for (const actor of ["admin", "viewer"]) {
    const state = await api(actor, "/api/state")
    const forms = [], pending = [], prompts = []
    let agree = true
    const ask = async message => { prompts.push(message); return agree }
    const nodes = {
      aiKeysDialog: { showModal() {}, close() { this.onclose() }, replaceChildren() { forms.length = 0 } },
      closeAiKeys: {}, keyHelp: {}, keyScope: state.can_manage_global_ai_keys ? {} : null,
      keyList: { append(form) { forms.push(form) }, replaceChildren() { forms.length = 0 } },
    }
    const document = {
      createElement() {
        const input = { parentElement: {}, value: "" }, clear = {}, badge = {}, note = {}
        const parts = { input, "button[type=button]": clear, ".badge": badge, small: note }
        return { input, clear, badge, note, querySelector: selector => parts[selector] }
      },
    }
    function request(path, method, body) {
      const response = api(actor, "/api/" + path, method, body)
      pending.push(response)
      return response
    }
    const open = new Function("state", "t", "$", "document", "api", "BlastoUI", "askDelete", "run", aiKeysScript + "\nreturn openAiKeys")(
      state, translator("en"), id => nodes[id], document, request, { confirmDialog: ask }, ask,
      (button, verb, task) => task(),
    )
    open()
    assert.equal(nodes.aiKeysDialog.innerHTML.includes('id="keyScope"'), actor === "admin")
    await Promise.all(pending.splice(0))
    if (actor === "admin") {
      nodes.keyScope.onchange({ target: { value: "global" } })
      await Promise.all(pending.splice(0))
    }
    assert.equal(forms.length, 6)
    const form = forms[0]
    assert.match(form.innerHTML, /type="password" autocomplete="new-password"/)
    assert.equal(form.clear.hidden, true)
    const fallback = actor === "admin" ? en.aiNotConfigured : en.aiGlobalDefault + " · ****1234"
    assert.equal(form.badge.textContent, fallback)
    form.input.value = actor === "admin" ? "sample-secret-1234" : "sample-secret-5678"
    if (actor === "admin") {
      // Declining sends nothing and keeps what the person typed.
      const sent = calls.length
      agree = false
      await form.onsubmit({ preventDefault() {} })
      assert.deepEqual([calls.length, form.input.value], [sent, "sample-secret-1234"])
      agree = true
    }
    await form.onsubmit({ preventDefault() {} })
    assert.equal(form.input.value, "")
    await Promise.all(pending.splice(0))
    assert.equal(calls.at(-1).method, "PUT")
    assert.equal(form.clear.hidden, false)
    assert.equal(form.note.textContent, en.aiKeySaved)
    assert.equal(prompts.length, actor === "admin" ? 2 : 0)
    if (actor === "viewer") {
      assert.equal(form.badge.textContent, en.aiPersonalOverride + " · ****5678")
      await form.clear.onclick()
      assert.equal(calls.at(-1).method, "DELETE")
      assert.equal(form.note.textContent, en.aiKeyCleared)
      assert.equal(form.badge.textContent, fallback)
      assert.equal(form.clear.hidden, true)
    }
    nodes.closeAiKeys.onclick()
    assert.equal(forms.length, 0)
  }
})
