import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
import { runInNewContext } from "node:vm"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { html: renderHtml, loginPage } = await import("../src/ui.ts")
const html = renderHtml("en")
const privateData = { password: "raw-password", totp_seed: "raw-seed", value: "raw-value", token: "raw-token" }
function setup(env = {}) {
  const map = new Map()
  const db = {
    get: (k) => structuredClone(map.get(k)),
    put: (k, v) => map.set(k, structuredClone(v)),
    delete: (k) => map.delete(k),
    list: ({ prefix }) => structuredClone([...map].filter(([k]) => k.startsWith(prefix))),
  }
  const app = new App(db, env, async () => {})
  return async (path, method = "GET", body, status = 200) => {
    const res = await app.fetch(new Request("https://local/api/" + path, { method, body: JSON.stringify(body) }))
    const text = await res.text()
    assert.doesNotMatch(text, /raw-(password|seed|value|token)/)
    assert.equal(res.status, status, text)
    return JSON.parse(text)
  }
}
test("discovery and browser aliases, frames, CRUD and control audit", async () => {
  const api = setup()
  for (const path of ["status", "health", "capabilities"]) {
    const data = await api(path)
    assert.equal(data.api_version, "2026-12-22")
    const flags = [
      "remote_desktop_control",
      "onepassword_connector",
      "core_secrets_vault",
      "remote_credential_fill",
      "remote_webauthn_bridge",
    ]
    if (path === "status") assert.deepEqual(data.capabilities, flags)
    else for (const flag of flags) assert.equal(data.capabilities[flag], true)
  }
  const { id } = await api("browser/sessions", "POST", { mode: "browser" })
  const path = "remote-sessions/" + id
  assert.equal((await api("browser/sessions/" + id)).session.id, id)
  assert.equal((await api("remote-sessions")).sessions[0].id, id)
  assert.equal((await api(path, "PATCH", { name: "test" })).session.name, "test")
  await api(path + "/frame", "POST", { data_url: "image", width: 800, height: 600 })
  assert.equal((await api("browser/sessions/" + id + "/frame")).frame.data_url, "image")
  for (const [action, controller] of Object.entries({
    takeover: "human",
    release_to_ai: "ai",
    pause_ai: "paused",
    resume_ai: "ai",
  })) {
    const s = await api(path + "/control", "POST", { action })
    assert.equal(s.controller, controller)
    assert.equal(s.ai_paused, controller !== "ai")
    assert.equal(s.audit.at(-1).action, action)
  }
  await api(path + "/windows", "POST", { windows: [{ id: "win", app: "Mail", title: "Inbox" }] })
  assert.equal((await api(path + "/windows")).windows[0].id, "win")
  const focused = await api(path + "/focus", "POST", { window_id: "win" })
  assert.equal(focused.app, "Mail")
  assert.equal(focused.mode, "app")
  await api(path + "/focus", "POST", { window_id: "bad" }, 404)
  await api(path, "DELETE")
  await api(path, "GET", undefined, 404)
  assert.deepEqual((await api("remote-sessions")).sessions, [])
})
test("normalized and pixel input, clipping, typed data privacy", async () => {
  const api = setup()
  const { id } = await api("remote-sessions", "POST", { viewport: { width: 800, height: 400 } })
  const path = "remote-sessions/" + id + "/input"
  for (const type of [
    "mouse_move",
    "mouse_down",
    "mouse_up",
    "click",
    "double_click",
    "right_click",
    "drag",
    "scroll",
    "key_down",
    "key_up",
    "type_text",
    "shortcut",
  ]) {
    const { event } = await api(path, "POST", {
      type,
      nx: 0.25,
      y: 200,
      text: privateData.password,
      keys: ["Alt", "Tab"],
      key: "Tab",
    })
    assert.equal(event.x, 200)
    assert.equal(event.ny, 0.5)
    assert.equal(event.type, type)
  }
  const { event } = await api(path, "POST", { type: "drag", nx: -1, ny: 2, x2: 400, y2: 100 })
  assert.deepEqual([event.x, event.y, event.nx2, event.ny2], [0, 399, 0.5, 0.25])
  await api(path, "POST", { type: "invalid" }, 400)
  await api(path, "POST", { type: "click", x: "bad" }, 400)
})
test("vault matching, connector preview and audited server-side fill keep private data out of responses", async () => {
  const api = setup()
  const url = "https://example.org/login"
  const data = { ...privateData, name: "Login", username: "person", url }
  const { secret } = await api("secrets", "POST", data)
  assert.equal(secret.has_totp, true)
  assert.equal((await api("secrets")).secrets.length, 1)
  assert.equal((await api("secrets/match?url=" + url)).matches[0].id, secret.id)
  assert.equal((await api("secrets/match?url=https://example.org.evil")).matches.length, 0)
  const c = "connectors/1password"
  await api(c + "/configure", "POST", { service_account_token: privateData.token })
  assert.equal((await api(c + "/status")).mode, "service_account")
  await api(c + "/configure", "POST", {
    connect_url: "https://connect.test",
    token: privateData.token,
    items: [data],
  })
  assert.equal((await api(c + "/vaults")).vaults.length, 1)
  const { items } = await api(c + "/items?url=" + url)
  const { id } = await api("remote-sessions", "POST", { url })
  const path = "remote-sessions/" + id
  for (const d of [
    { source: "core_secrets", secret_id: secret.id },
    { source: "1password", item_id: items[0].id },
  ]) {
    const fields = ["username", "password", "totp"]
    const filled = await api(path + "/fill-credential", "POST", { ...d, fields })
    assert.deepEqual(filled.filled, fields)
    const audit = (await api(path)).audit.at(-1)
    assert.equal(audit.action, "fill-credential")
    assert.equal(audit.source, d.source)
  }
  await api(path + "/focus", "POST", { mode: "browser", url: "https://evil.test" })
  await api(path + "/fill-credential", "POST", { secret_id: secret.id }, 409)
  await api(c, "DELETE")
  assert.equal((await api(c + "/status")).configured, false)
  await api("secrets/" + secret.id, "DELETE")
  assert.deepEqual((await api("secrets")).secrets, [])
})
test("passkey requests support approval, cancellation, expiry and reject replay", async (t) => {
  const api = setup()
  const { id } = await api("remote-sessions", "POST", {})
  const path = "remote-sessions/" + id + "/webauthn/challenges"
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  for (const [action, status] of [
    ["approve", "approved"],
    ["cancel", "cancelled"],
    ["expire", "expired"],
  ]) {
    const c = await api(path, "POST", {
      origin: "https://example.org",
      rp_id: "example.org",
      type: action === "cancel" ? "create" : "get",
      ttl_ms: 500,
    })
    assert.equal(c.status, "pending")
    const respond = path + "/" + c.id + "/respond"
    if (action === "expire") now += 501
    else await api(respond, "POST", { action, credential: { id: "assertion" } })
    assert.equal((await api(path)).challenges.find((v) => v.id === c.id).status, status)
    await api(respond, "POST", { action: "approve" }, 409)
  }
})
test("Core proxy preserves routing and credentials, suppresses private fields and upstream errors", async (t) => {
  const api = setup({ CORE_URL: "https://core.test/v1", CORE_API_TOKEN: "raw-token" })
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init })
    if (url.pathname.endsWith("/status")) return Response.json(privateData, { status: 503 })
    return Response.json({
      ...privateData,
      ok: true,
      filled: ["password", "raw-password"],
      items: [{ ...privateData, name: "login" }],
    })
  })
  const data = await api("connectors/1password/items?vault_id=abc")
  assert.deepEqual(data.items, [{ name: "login" }])
  assert.equal(calls[0].url.href, "https://core.test/v1/api/connectors/1password/items?vault_id=abc")
  assert.equal(calls[0].init.headers.Authorization, "Bearer raw-token")
  await api("connectors/1password/status", "GET", undefined, 503)
  const body = { secret_id: "123", fields: ["password"] }
  const result = await api("browser/sessions/xyz/fill-credential", "POST", body)
  assert.deepEqual(result, { ok: true, filled: ["password"] })
  assert.equal(calls.at(-1).url.pathname, "/v1/api/remote-sessions/xyz/fill-credential")
  assert.deepEqual(JSON.parse(new TextDecoder().decode(calls.at(-1).init.body)), body)
  await api("secrets/123", "GET", undefined, 404)
  assert.equal(calls.length, 3)
})
test("rendered control UI, settings and branding", async () => {
  const { remoteDialogs, remoteScript } = await import("../src/remote_ui.ts")
  for (const label of [
    "Full Desktop",
    "Window Picker",
    "Take Over",
    "Hand Back to AI",
    "Pause AI",
    "Trackpad Mouse Mode",
    "1Password Connector",
  ])
    assert.equal(html.includes(label), false, label)
  for (const label of ["Full Desktop", "Trackpad Mouse Mode", "1Password Connector"])
    assert.ok(remoteDialogs.includes(label), label)
  for (const label of ["navigator.credentials", "onpointermove", "ctrlKey", "metaKey"])
    assert.ok(remoteScript.includes(label), label)
  assert.ok(remoteDialogs.includes("touch-action:none"))
  assert.doesNotMatch(html + loginPage(false, false), /foreman|blasto333/i)
  new Function(html.split("<script>").at(-1).split("</script>")[0])
})
test("zoom anchors the cursor and client coordinates follow the transformed viewport", async () => {
  const { remoteScript } = await import("../src/remote_ui.ts")
  const script =
    remoteScript.slice(remoteScript.indexOf("function zoom("), remoteScript.indexOf("new ResizeObserver")) +
    remoteScript.slice(remoteScript.indexOf("function point("), remoteScript.indexOf("const clamp="))
  const context = {
    stage: { getBoundingClientRect: () => ({ width: 400, height: 200, left: 10, top: 10 }) },
    renderSurface() {},
    width: 800,
    height: 400,
    scale: 0.5,
    tx: 0,
    ty: 0,
  }
  runInNewContext(script, context)
  context.zoom(1, 110, 60)
  assert.deepEqual([context.tx, context.ty], [100, 50])
  context.surface = { getBoundingClientRect: () => ({ width: 800, height: 400, left: -90, top: -40 }) }
  assert.deepEqual({ ...context.point(110, 60) }, { nx: 0.25, ny: 0.25 })
})

test("remote UI dispatches trackpad input and serializes WebAuthn get/create for Core", async () => {
  const { remoteScript } = await import("../src/remote_ui.ts")
  const nodes = new Map()
  const node = () => ({ style: {}, setAttribute() {}, append() {}, closest() {}, setPointerCapture() {} })
  function $(id) {
    if (!nodes.has(id)) nodes.set(id, node())
    return nodes.get(id)
  }
  $("connect").elements = { mode: {} }
  const calls = []
  const credentials = {}
  const parsers = {}
  for (const op of ["get", "create"]) {
    credentials[op] = async ({ publicKey }) => ({ toJSON: () => ({ op, publicKey }) })
    parsers[op === "get" ? "parseRequestOptionsFromJSON" : "parseCreationOptionsFromJSON"] = (data) => data
  }
  const ctx = {
    $,
    window: { PublicKeyCredential: parsers },
    PublicKeyCredential: parsers,
    URL,
    structuredClone,
    navigator: { platform: "Linux", credentials },
    document: { createElement: node },
    ResizeObserver: class {
      observe() {}
    },
    api: async (...args) => {
      calls.push(args)
    },
    track: form => form,
    onSubmit() {},
    onAction: (button, verb, task) => (button.onclick = task),
  }
  runInNewContext(remoteScript + "\nbase='remote-sessions/s';", ctx)
  $("trackpad").onclick()
  const e = { pointerId: 1, clientX: 40, clientY: 50, target: $("stage"), type: "pointerup" }
  $("stage").onpointerdown(e)
  $("stage").onpointerup(e)
  assert.equal(calls[0][2].type, "click")
  assert.equal(calls[0][2].nx, 0.5)
  for (const type of ["get", "create"]) {
    ctx.prompt = {
      id: "c",
      type,
      origin: "https://app.example.org",
      rp_id: "example.org",
      publicKey: { challenge: "abc" },
    }
    runInNewContext("challenge=prompt", ctx)
    await $("useKey").onclick()
    const [path, method, body] = calls.at(-1)
    assert.equal(path, "remote-sessions/s/webauthn/challenges/c/respond")
    assert.equal(method, "POST")
    assert.equal(body.credential.op, type)
    const key = body.credential.publicKey
    assert.equal(key.rpId || key.rp.id, "example.org")
  }
})
