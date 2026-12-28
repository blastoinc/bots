import test from "node:test"
import assert from "node:assert/strict"
import { register, isBuiltin } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { MigrationEngine, migrations } = await import("../src/migrations.ts")
const { App } = await import("../src/app.ts")
const { html: render } = await import("./web/page.mjs")
const { DatabaseSync } = isBuiltin("node:sqlite") ? await import("node:sqlite") : {}
const sqlite = DatabaseSync ? test : (title, fn) => test(title, { skip: "Requires Node 22.13+ for node:sqlite" }, fn)

function fixture(t, steps = migrations) {
  const db = new DatabaseSync(":memory:")
  t.after(() => db.close())
  db.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT)")
  const kv = {
    get: key => JSON.parse(db.prepare("SELECT value FROM kv WHERE key=?").get(key)?.value ?? "null") ?? undefined,
    put: (key, value) => db.prepare("INSERT OR REPLACE INTO kv VALUES (?,?)").run(key, JSON.stringify(value)),
    delete: key => db.prepare("DELETE FROM kv WHERE key=?").run(key),
    list: ({ prefix = "" } = {}) => db.prepare("SELECT key, value FROM kv WHERE key LIKE ? ORDER BY key")
      .all(prefix + "%").map(row => [row.key, JSON.parse(row.value)]),
  }
  const storage = {
    kv,
    sql: {
      exec(query, ...args) {
        const rows = db.prepare(query).all(...args)
        return { toArray: () => rows, one: () => { assert.equal(rows.length, 1); return rows[0] } }
      },
    },
    transactionSync(fn) {
      db.exec("BEGIN")
      try {
        const result = fn()
        db.exec("COMMIT")
        return result
      } catch (e) {
        db.exec("ROLLBACK")
        throw e
      }
    },
    async sync() {},
  }
  let now = 1_000_000
  const reload = () => new MigrationEngine(storage, steps, () => now)
  const engine = reload()
  const app = new App(kv, {}, async () => {}, engine)
  async function api(path, data, status = 200) {
    const res = await app.fetch(new Request("https://local/api/" + path, data === undefined ? {} :
      { method: "POST", body: JSON.stringify(data) }))
    const result = await res.json()
    assert.equal(res.status, status, JSON.stringify(result))
    assert.equal(result.api_version, "2026-12-22")
    if (path === "health") {
      assert.equal(result.ok, true)
      assert.equal(result.service, "bots")
      for (const key of ["worker_telemetry", "versioned_migrations", "crash_recovery_rollback"])
        assert.equal(result.capabilities[key], true)
    } else assert.deepEqual(result.capabilities, ["versioned_migrations", "crash_recovery_rollback"])
    return result
  }
  return { db, storage, kv, engine, api, reload, advance(ms) { now += ms } }
}

const team = { bots: [], rooms: [], settings: { foreman_token: "private-token" } }
const run = "migrations/run"
const snapshots = "recovery/snapshots"
const rollback = "recovery/rollback"
const crash = "recovery/crash-report"

test("the chat page leaves recovery controls to the operator", () => {
  const html = render()
  new Function(html.split("<script>").at(-1).split("</script>")[0])
  assert.ok(html.includes("Blasto Bots"))
  for (const id of ["health", "createSnapshot", "runMigrations", "rollback"])
    assert.equal(html.includes('id="' + id + '"'), false, id)
  assert.doesNotMatch(html, /Agent Foreman|Foreman Team|blasto333/i)
})

sqlite("dry run rolls back real DDL, boot snapshots once and repeat runs are idempotent", async t => {
  const { db, api, engine, reload } = fixture(t)
  assert.deepEqual((await api(run, { dry_run: true })).versions, [1, 2, 3])
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='recovery_history'").get(), undefined)
  assert.equal((await api("health")).schema_version, 0)
  assert.deepEqual((await api(snapshots)).snapshots, [])
  await engine.boot()
  const health = await api("health")
  assert.equal(health.schema_version, 3)
  assert.equal(health.safe_mode, false)
  assert.equal(health.recovery_status, "healthy")
  for (const m of health.applied) assert.match(m.checksum, /^[a-f0-9]{64}$/)
  await reload().boot()
  assert.deepEqual((await api(run, {})).versions, [])
  const rows = (await api(snapshots)).snapshots
  assert.equal(rows.length, 1)
  assert.equal(rows[0].schema_version, 0)
  assert.equal(rows[0].id, health.last_known_good_snapshot)
  const status = await api("migrations/status")
  assert.deepEqual(health, { ...status, ok: true, service: "bots", capabilities: health.capabilities })
})

sqlite("live leases exclude another runner, expired leases can be reclaimed", async t => {
  const { db, api, reload, advance } = fixture(t)
  db.exec("INSERT INTO migration_locks VALUES ('system','other',0,1000001)")
  await api(run, {}, 409)
  assert.equal(db.prepare("SELECT owner FROM migration_locks").get().owner, "other")
  advance(2)
  const runners = [reload(), reload()]
  const results = await Promise.all(runners.map(engine =>
    engine.fetch(new Request("https://local/api/" + run, { method: "POST" }))))
  assert.deepEqual(results.map(res => res.status).sort(), [200, 409])
  assert.equal(db.prepare("SELECT * FROM migration_locks").get(), undefined)
})

sqlite("failed step reverts the batch and restores state, safe mode persists until a successful retry", async t => {
  const steps = [...migrations, { version: 4, name: "broken", sql: "INSERT INTO missing VALUES (1)" }]
  const { api, engine, db, kv, reload } = fixture(t, steps)
  kv.put("team", team)
  await api(run, { dry_run: true }, 409)
  assert.equal(engine.safeMode, false)
  await engine.boot()
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='recovery_history'").get(), undefined)
  assert.equal(engine.status().schema_version, 0)
  assert.equal(reload().safeMode, true)
  assert.deepEqual(kv.get("team"), team)
  assert.ok(db.prepare("SELECT * FROM recovery_events WHERE kind='rollback'").get())
  await api("bots", { name: "blocked" }, 503)
  steps.pop()
  assert.equal((await api(run, {})).safe_mode, false)
})

sqlite("history mismatch is detected even with no pending steps", async t => {
  const { engine, db, api } = fixture(t)
  await engine.boot()
  db.exec("UPDATE schema_migrations SET checksum='changed' WHERE version=1")
  assert.match((await api(run, { dry_run: true }, 409)).error, /checksum/)
  assert.equal(engine.safeMode, false)
  await api(run, {}, 409)
  assert.equal(engine.safeMode, true)
})

sqlite("manual snapshots restore configuration without exposing secrets or resetting auth or messages", async t => {
  const { api, kv, engine, db } = fixture(t)
  await engine.boot()
  kv.put("team", team)
  const { snapshot_id } = await api(snapshots, { label: "Saved" })
  assert.ok(!JSON.stringify(await api(snapshots)).includes("private-token"))
  kv.delete("team")
  kv.put("owner", "new")
  kv.put("msg/a/1", "keep")
  await api(rollback, {})
  assert.deepEqual(kv.get("team"), team)
  assert.equal(kv.get("owner"), "new")
  assert.equal(kv.get("msg/a/1"), "keep")
  await api(rollback, { snapshot_id: "missing" }, 404)
  db.prepare("UPDATE system_snapshots SET state_json='{}' WHERE id=?").run(snapshot_id)
  kv.delete("team")
  assert.match((await api(rollback, { snapshot_id }, 409)).error, /checksum/)
  assert.equal(kv.get("team"), undefined)
})

sqlite("boot self-check restores validated configuration and pauses writes", async t => {
  const { kv, engine, api, reload } = fixture(t)
  await engine.boot()
  kv.put("team", team)
  await api(snapshots, {})
  kv.put("team", { broken: true })
  await reload().boot()
  assert.deepEqual(kv.get("team"), team)
  assert.equal(engine.safeMode, true)
  assert.equal((await api("health")).watchdog.crashes, 1)
})

sqlite("interrupted boots and crash reports share a persistent rolling watchdog", async t => {
  const { engine, api, kv, reload, advance } = fixture(t)
  await engine.boot()
  kv.put("team", team)
  const { snapshot_id } = await api(snapshots, {})
  kv.delete("team")
  await api(crash, {})
  advance(300001)
  kv.put("recovery/booting", true)
  await reload().boot()
  assert.equal((await api(crash, {})).watchdog.crashes, 2)
  assert.equal(kv.get("team"), undefined)
  const result = await api(crash, {})
  assert.equal(result.snapshot_id, snapshot_id)
  assert.equal(result.safe_mode, true)
  assert.deepEqual(kv.get("team"), team)
  assert.equal(result.watchdog.crashes, 0)
})

sqlite("invalid options never execute a migration or implicit rollback", async t => {
  const { api, engine } = fixture(t)
  await api(run, { dry_run: "false" }, 400)
  await api(rollback, { snapshot_id: null }, 400)
  await api(snapshots, [], 400)
  assert.equal(engine.status().schema_version, 0)
})

sqlite("an expired owner cannot commit or release its successor's lease", async t => {
  const { db, storage, reload, advance } = fixture(t)
  storage.sync = async () => {
    advance(60_001)
    db.exec("UPDATE migration_locks SET owner='successor',expires_at=2000000")
  }
  const first = reload().fetch(new Request("https://local/api/" + run, { method: "POST" }))
  assert.equal((await first).status, 409)
  assert.equal(db.prepare("SELECT owner FROM migration_locks").get().owner, "successor")
  assert.equal(db.prepare("SELECT count(*) n FROM schema_migrations").get().n, 0)
})

sqlite("a snapshot from incompatible migration code cannot be promoted", async t => {
  const steps = structuredClone(migrations)
  const { engine, api, kv } = fixture(t, steps)
  await engine.boot()
  const { snapshot_id } = await api(snapshots, {})
  kv.put("team", team)
  steps[0].sql += " "
  assert.match((await api(rollback, { snapshot_id }, 409)).error, /checksum/)
  assert.deepEqual(kv.get("team"), team)
})

sqlite("retired feature keys are removed once and stay gone", async t => {
  const { engine, kv, api } = fixture(t)
  kv.put("system_context", { entries: [{ id: "n1" }], peers: [] })
  kv.put("worksheet/a", { id: "a" })
  kv.put("storage/config", { database: { provider: "d1" } })
  kv.put("remote/s1", { id: "s1" })
  kv.put("remote-alias/s1", "s1")
  kv.put("chat_send_mode", "steer")
  kv.put("team", { bots: [{ id: "chief", routing: { model: "opus" } }], rooms: [], settings: {} })
  kv.put("tenant/ada/project/system_context", { entries: [] })
  kv.put("tenant/ada/project/team", { bots: [{ id: "chief", routing: { provider: "claude" } }], rooms: [], settings: {} })
  await engine.boot()
  for (const key of ["system_context", "worksheet/a", "storage/config", "remote/s1", "remote-alias/s1", "chat_send_mode", "tenant/ada/project/system_context"])
    assert.equal(kv.get(key), undefined, key)
  assert.equal("routing" in kv.get("team").bots[0], false)
  assert.equal("routing" in kv.get("tenant/ada/project/team").bots[0], false)
  kv.put("chat_send_mode", "queue")
  await api(run, {})
  assert.equal(kv.get("chat_send_mode"), undefined)
})

sqlite("explicit rollback keeps expanded schema and provides an undo snapshot", async t => {
  const { engine, api, kv, db } = fixture(t)
  await engine.boot()
  const original = engine.status().last_known_good_snapshot
  kv.put("team", team)
  const result = await api(rollback, { snapshot_id: original })
  assert.equal(result.schema_version, 0)
  assert.equal(result.safe_mode, true)
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='recovery_history'").get())
  const undo = engine.snapshots().find(s => s.label === "Before rollback")
  assert.equal((await api(rollback, { snapshot_id: undo.id })).safe_mode, false)
  assert.deepEqual(kv.get("team"), team)
})
