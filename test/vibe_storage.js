import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App, API_VERSION } = await import("../src/app.ts")
const { VibeBridgeClient } = await import("../src/vibe.ts")

function setup(env = {}) {
  const map = new Map()
  const db = {
    get: key => structuredClone(map.get(key)),
    put: (key, value) => map.set(key, structuredClone(value)),
    delete: key => map.delete(key),
    list({ prefix, reverse, limit }) {
      const rows = [...map].filter(([key]) => key.startsWith(prefix)).sort()
      return structuredClone((reverse ? rows.reverse() : rows).slice(0, limit))
    },
  }
  const app = new App(db, env, async () => {})
  async function api(path, method = "GET", body, status = 200) {
    const res = await app.fetch(new Request("https://local/api/" + path, { method, body: JSON.stringify(body) }))
    const data = await res.json()
    assert.equal(res.status, status, JSON.stringify(data))
    return data
  }
  return { api, db, app }
}

test("version and capabilities are additive for legacy teams", async () => {
  const { api, db } = setup()
  await api("settings", "PUT", {})
  const team = db.get("team")
  delete team.settings.vibe_url
  delete team.settings.vibe_token
  db.put("team", team)
  const state = await api("state")
  assert.equal(API_VERSION, "2026-12-22")
  assert.deepEqual(await api("capabilities"), {
    ok: true, api_version: API_VERSION, service: "bots", core_connected: false, core: null,
    capabilities: {
      invite_only_signup: false, waitlist_enabled: false, invite_codes: false, waitlist: false, setup_code_required: true,
      schedules: true, schedules_api_version: "v1", flexible_schedules: true,
      in_app_docs: true, help_assistant: true, attachments: true, context_budget: true,
      conversation_archive: true, chat_steer_queue: true, message_updates: true,
      multi_tenant_workspaces: true, project_sharing: true, system_wide_bots: true,
      shared_spaces: true, vibe_bot_activity: true,
      browser_control: true, browser_stream: true, human_takeover: true,
      bot_browser_sessions: true, worker_telemetry: true,
      vcs_api_version: 1, vcs_providers: ["github", "bitbucket", "origin"],
      smart_routing: true, ai_models: true, ai_keys: true, speed_modes: true,
      vibe_bridge: true, chat_project_actions: true,
      storage: true, snapshots: true, fleet_health: true, worker_recovery: true,
      versioned_migrations: true, crash_recovery_rollback: true,
      storage_backends: {
        runtime: ["durable_object", "r2", "s3", "azure_blob", "gcs"],
        database: ["durable_object", "d1", "hyperdrive"],
        object_storage: ["r2", "s3", "azure_blob", "gcs", "local"],
      },
    },
  })
  assert.deepEqual(state.capabilities, (await api("capabilities")).capabilities)
  assert.equal(state.api_version, API_VERSION)
  assert.equal(state.settings.vibe_url, "")
  assert.deepEqual(state.rooms.map(({ archived, archived_at, ...room }) => room), team.rooms)
  assert.deepEqual(state.bots.map(({ icon, active_model, archived, archived_at, ...bot }) => bot), team.bots)
  assert.ok(state.onboarding)
})

test("project actions and updates reach linked prompts and messages sync both ways", async t => {
  let now = 1000
  t.mock.method(Date, "now", () => now)
  const { api, db, app } = setup({ FOREMAN_URL: "https://control.test" })
  const { project } = await api("vibe/projects", "POST", { name: "Launch", repo: "blastoinc/bots" })
  assert.equal(project.repo, "blastoinc/bots")
  const project_id = project.id
  const actions = "vibe/projects/" + project_id + "/actions"
  const child = await api(actions, "POST", { action: "create_subproject", name: "Marketing" })
  assert.equal(child.project.parent_id, project_id)
  await api("vibe/projects", "POST", { parent_id: project_id, name: "Shipping" })
  assert.deepEqual((await api("vibe/projects?q=MARK")).projects, [child.project])
  assert.equal((await api(actions, "POST", { type: "create_task", title: "Review" })).task.title, "Review")
  assert.equal((await api(actions, "POST", { type: "create_artifact", title: "Spec", content: "Draft" })).artifact.content, "Draft")
  await api(actions, "POST", { action: "unsupported" }, 400)
  const link = "threads/chief/link-vibe"
  await api(link, "POST", { project_id })
  const client = new VibeBridgeClient(db, { vibe_url: "", vibe_token: "" })
  await client.updateProject(project_id, { description: "New launch plan" })
  await client.appendContext(project_id, { id: "update", text: "Release Friday" })
  const sync = entries => api("vibe/context/sync", "POST", { thread_id: "chief", project_id, entries })
  await sync([{ event_id: "summary", text: "Ready" }])
  const { entries } = await sync([{ id: "summary", text: "Duplicate" }, { event_id: "update" }])
  assert.equal(entries.length, 5)
  assert.equal(entries.at(-1).text, "Ready")
  const thread = "threads/chief/messages"
  assert.deepEqual((await api(thread)).vibe.entries, entries)
  let prompt
  t.mock.method(globalThis, "fetch", async (_, options) => {
    if (options.body) {
      prompt = JSON.parse(options.body).prompt
      return Response.json({ task_ids: ["job"] })
    }
    return Response.json({ status: "completed", report: "Approved" })
  })
  await api(thread, "POST", { text: "Check schedule" })
  await app.alarm()
  for (const value of ["Launch", "New launch plan", "Marketing", "Shipping", "Release Friday", "Ready", "Draft"])
    assert.ok(prompt.includes(value), value)
  now += 2000
  await app.alarm()
  assert.deepEqual((await client.listContext(project_id)).slice(-2).map(e => e.text), ["Check schedule", "Approved"])
  await api(link, "POST", { project_id: null })
  assert.equal((await api(thread)).vibe, undefined)
})

test("remote Vibe uses the pinned bearer secret without persisting it", async t => {
  const token = "secret-value"
  const { api, db } = setup({ VIBE_URL: "https://vibe.test", VIBE_API_TOKEN: token })
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(String(url), "https://vibe.test/api/projects?q=demo")
    assert.equal(options.headers.Authorization, "Bearer " + token)
    return Response.json({ projects: [{ id: "1", name: "Demo" }] })
  })
  await api("settings", "PUT", { vibe_token: token }, 400)
  await api("settings", "PUT", {})
  assert.equal((await api("vibe/projects?q=demo")).projects[0].name, "Demo")
  assert.ok(!JSON.stringify([db.get("team"), await api("state")]).includes(token))
})

test("storage status reports the active backend", async () => {
  const { api } = setup()
  const status = await api("storage/status")
  assert.equal(status.storage_backend, "durable_object")
  await api("storage/config", "GET", undefined, 404)
  await api("storage/test", "POST", {}, 404)
})

test("a remote outage preserves the last linked context and chat history", async t => {
  const { api } = setup({ VIBE_URL: "https://vibe.test" })
  let offline = false
  const entries = [{ id: "first", text: "Cached update" }]
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (offline) return new Response(null, { status: 503 })
    if (String(url).endsWith("/projects")) return Response.json({ projects: [{ id: "demo", name: "Demo" }] })
    if (options.method === "POST") {
      const entry = JSON.parse(options.body)
      entries.push(entry)
      return Response.json({ entry })
    }
    return Response.json({ entries })
  })
  await api("threads/chief/link-vibe", "POST", { project_id: "demo" })
  const thread = "threads/chief/messages"
  await api(thread, "POST", { text: "Shared message" })
  assert.equal(entries[1].text, "Shared message")
  offline = true
  await api(thread, "POST", { text: "Offline message" })
  const { messages, vibe } = await api(thread)
  assert.equal(vibe.entries[0].text, "Cached update")
  assert.ok(messages.some(m => m.text === "Offline message"))
  assert.match(messages.at(-1).text, /Vibe sync failed/)
})
