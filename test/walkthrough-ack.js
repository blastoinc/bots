import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { gate } = await import("../src/auth.ts")
const { acknowledgeWalkthrough } = await import("../src/core-connection.ts")

const env = { CORE_URL: "https://core.test", CORE_API_TOKEN: "workspace-token" }
const owner = { username: "owner", password: "password1" }
const invited = { ...owner, invite_code: "TEST" }

function setup(config = env) {
  const map = new Map()
  let writes = 0
  const db = {
    get: key => structuredClone(map.get(key)),
    put(key, value) { writes++; map.set(key, structuredClone(value)) },
    delete(key) { writes++; return map.delete(key) },
    list({ prefix, reverse, limit }) {
      const rows = [...map].filter(([key]) => key.startsWith(prefix)).sort()
      return structuredClone((reverse ? rows.reverse() : rows).slice(0, limit))
    },
  }
  const app = new App(db, config, async () => {})
  async function api(path = "state", method = "GET", data, status = 200) {
    const res = await app.fetch(new Request("https://bots.test/api/" + path, { method, body: JSON.stringify(data) }))
    const value = await res.json()
    assert.equal(res.status, status, JSON.stringify(value))
    return value
  }
  return { api, db, app, writes: () => writes }
}

function mockCore(t, handler) {
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const call = {
      path: url.pathname, method: init.method, search: url.search,
      auth: init.headers.Authorization, surface: init.headers["X-Blasto-Surface"],
      body: init.body && JSON.parse(init.body),
    }
    calls.push(call)
    return handler(call)
  })
  return calls
}

async function waitFor(check) {
  for (let i = 0; i < 40; i++) {
    if (check()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail("timed out waiting for Core walkthrough acknowledgment")
}

const progress = calls => calls.filter(call => call.path === "/api/setup/walkthrough/progress")

test("acknowledgeWalkthrough verifies Core and posts the bots client", async t => {
  const calls = mockCore(t, () => Response.json({ ok: true }))
  assert.equal(await acknowledgeWalkthrough({ core_url: env.CORE_URL, core_token: env.CORE_API_TOKEN, core_project: "demo" }), true)
  assert.deepEqual(calls.map(call => [call.method, call.path, call.search, call.body]), [
    ["GET", "/api/state", "?project=demo", undefined],
    ["POST", "/api/setup/walkthrough/progress", "?project=demo", { client: "bots" }],
  ])
  assert.equal(calls[1].auth, "Bearer " + env.CORE_API_TOKEN)
  assert.equal(calls[1].surface, "bots")
  assert.equal(await acknowledgeWalkthrough({ core_url: "", core_token: "" }), false)
})

test("state load acknowledges Core once per connection and stays read-only", async t => {
  const { api, writes } = setup()
  const calls = mockCore(t, ({ path }) => path === "/api/config" ? Response.json({}) : Response.json({ ok: true }))
  await api()
  await waitFor(() => progress(calls).length === 1)
  assert.deepEqual(progress(calls)[0].body, { client: "bots" })
  assert.equal(progress(calls)[0].auth, "Bearer " + env.CORE_API_TOKEN)
  const before = writes()
  await api()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(progress(calls).length, 1)
  assert.equal(writes(), before)
})

test("saving Core settings acknowledges the new connection", async t => {
  const { api } = setup({})
  const calls = mockCore(t, () => Response.json({ ok: true }))
  await api("settings", "PUT", { core_url: env.CORE_URL, core_token: env.CORE_API_TOKEN })
  await waitFor(() => progress(calls).length === 1)
  assert.deepEqual(progress(calls)[0].body, { client: "bots" })
  await api("settings", "PUT", { core_token: "rotated-token" })
  await waitFor(() => progress(calls).length === 2)
  assert.equal(progress(calls)[1].auth, "Bearer rotated-token")
})

test("a missing walkthrough route or network error never breaks state or login", async t => {
  const { api } = setup()
  mockCore(t, ({ path }) => {
    if (path === "/api/config") return Response.json({})
    if (path === "/api/setup/walkthrough/progress") return new Response(null, { status: 404 })
    return Response.json({})
  })
  const state = await api()
  assert.equal(state.workspace_id, "default")
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal((await api()).workspace_id, "default")

  t.mock.method(globalThis, "fetch", async () => { throw Error("offline") })
  assert.equal((await api()).workspace_id, "default")

  const map = new Map()
  const db = {
    get: key => structuredClone(map.get(key)),
    put: (key, value) => map.set(key, structuredClone(value)),
    delete: key => map.delete(key),
    list: () => [],
  }
  const app = new App(db, env, async () => {})
  async function request(path, method = "GET", data, headers = {}) {
    const req = new Request("https://bots.test" + path, { method, headers, body: JSON.stringify(data) })
    return await gate(req, db, async () => { throw Error("Unexpected fetch") }, { BLASTO_INVITE_CODES: "TEST", ...env })
      ?? await app.fetch(req)
  }
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.pathname === "/api/setup/walkthrough/progress") return new Response(null, { status: 404 })
    return Response.json({})
  })
  const created = await request("/api/setup", "POST", invited)
  assert.equal(created.status, 200)
  const cookie = created.headers.getSetCookie().at(-1).split(";")[0]
  assert.equal((await request("/api/state", "GET", undefined, { Cookie: cookie })).status, 200)
  assert.equal((await request("/api/login", "POST", owner)).status, 200)
})

test("workspaces without Core credentials do not post walkthrough progress", async t => {
  const { api } = setup({})
  const calls = mockCore(t, () => Response.json({}))
  await api()
  await api("settings", "PUT", { max_hops: 2 })
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(progress(calls).length, 0)
})
