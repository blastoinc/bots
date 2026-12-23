import test from "node:test"
import assert from "node:assert/strict"
import { register, isBuiltin } from "node:module"
import { server, emptyDatabase } from "./support/mysql.mjs"
import { licenseEnv, approval } from "./support/license.mjs"
register("../scripts/loader.mjs", import.meta.url)
const { Database, decode, encode, standard } = await import("../src/database.ts")
const { d1, mysql, mysqlOptions } = await import("../src/drivers.ts")
const { storage } = await import("../src/adapters/storage.ts")
const { App } = await import("../src/app.ts")
const { runtime } = await import("../src/runtime.ts")
const { catalogs } = await import("../src/i18n/messages.ts")
const { DatabaseSync } = isBuiltin("node:sqlite") ? await import("node:sqlite") : {}
const { en, es } = catalogs
const sqlite = { skip: !DatabaseSync && "Requires node:sqlite" }

// The D1 batch API over SQLite, the engine D1 uses.
function fakeD1() {
  const db = new DatabaseSync(":memory:")
  return {
    prepare: sql => ({ bind: (...values) => ({ sql, values }) }),
    async batch(statements) {
      db.exec("BEGIN")
      try {
        const results = statements.map(({ sql, values }) => ({ results: db.prepare(sql).all(...values) }))
        db.exec("COMMIT")
        return results
      } catch (error) { db.exec("ROLLBACK"); throw error }
    },
  }
}
const offline = { prepare: () => ({ bind() {} }), async batch() { throw Error("offline") } }

async function instance(t, env = {}, data = {}) {
  const { kv: local, close } = await storage({ SQLITE_PATH: ":memory:" })
  for (const [key, value] of Object.entries(data)) local.put(key, value)
  const wakes = []
  const opened = []
  const open = () => {
    const database = new Database(local, env, async at => { wakes.push(at) })
    opened.push(database)
    return database
  }
  const database = open()
  t.after(async () => { await Promise.all(opened.map(x => x.flush())); close() })
  return { local, env, wakes, open, database }
}
const owned = { owner: { username: "owner" }, team: { bots: [], rooms: [], settings: {} } }

const targets = [{
  name: "D1", provider: "d1", binding: "DB", skip: sqlite.skip,
  async create() { const db = fakeD1(); return { binding: db, driver: d1(db) } },
  offline: () => offline,
}, {
  name: "Hyperdrive with MySQL", provider: "hyperdrive", binding: "HYPERDRIVE", skip: sqlite.skip || (!server && "Set MYSQL_TEST_URL"),
  async create() {
    const url = await emptyDatabase("bots_unit")
    const { host, port, user, password, database } = mysqlOptions(url)
    const driver = mysql(mysqlOptions(url))
    // Sign in once so MySQL caches the password, as it does behind Hyperdrive.
    await driver.batch([["SELECT 1"]])
    return { binding: { connectionString: url, host, port, user, password, database }, driver }
  },
  offline: binding => ({ ...binding, port: 1 }),
}]

for (const { name, provider, binding, skip, create, offline } of targets) {
  const choice = standard(provider)
  async function setup(t) {
    const target = await create()
    const start = (data, pinned = false) =>
      instance(t, { [binding]: target.binding, ...(pinned && { DATABASE_PROVIDER: provider }) }, data)
    return { ...target, start }
  }

  test(name + " copies current data and restores it to an empty installation", { skip }, async t => {
    const { start } = await setup(t)
    const data = {
      ...owned,
      "icon/1/0": Uint8Array.from({ length: 100000 }, (_, i) => i),
      "msg/general/1": { text: "¡Hola! 😀 'quoted' \"text\" \\ \0 \u2028", empty: null },
      long: "é".repeat(400000),
      ["key/" + "ñ".repeat(300)]: false,
    }
    const a = await start({ ...data, "native/alarm": 5, "license/installation": { token: "local" } })
    await a.database.select(choice)
    await a.database.flush()
    assert.deepEqual({ ...a.database.status(), available: undefined }, {
      active: provider, recommended: "hyperdrive", choices: ["hyperdrive", "d1"], pinned: false,
      available: undefined, pending_writes: 0, error: null,
    })

    const b = await start({}, true)
    assert.equal(await b.database.ready(), true)
    assert.deepEqual(Object.fromEntries([...b.local.list()].filter(([key]) => !key.startsWith("database/"))), data)
    assert.ok(b.wakes.length)

    // The restored installation owns the database now. The old one cannot overwrite it.
    a.database.kv.put("team", "stale")
    await a.database.flush()
    assert.equal(a.database.status().error, en.databaseInUse)
    const c = await start({}, true)
    await c.database.ready()
    assert.deepEqual(c.local.get("team"), owned.team)
  })

  test(name + " saves edits and deletions made while a write is in progress", { skip }, async t => {
    const { start } = await setup(t)
    const a = await start(owned)
    await a.database.select(choice)
    const { kv } = a.database
    for (let i = 0; i < 120; i++) kv.put("msg/" + i, i)
    const writing = a.database.flush()
    await new Promise(resolve => setImmediate(resolve))
    kv.put("msg/0", "edited")
    kv.delete("msg/1")
    await writing
    await a.database.flush()
    assert.equal(a.database.status().pending_writes, 0)
    const b = await start({}, true)
    await b.database.ready()
    assert.equal(b.local.get("msg/0"), "edited")
    assert.equal(b.local.get("msg/1"), undefined)
    assert.equal(b.local.get("msg/119"), 119)
  })

  test(name + " outages keep accepted writes and block only an empty installation", { skip }, async t => {
    // The refused connections below are deliberate. Keep them out of the CI log.
    t.mock.method(console, "warn", () => {})
    const target = await setup(t)
    const a = await target.start(owned)
    await a.database.select(choice)
    await a.database.flush()
    a.env[binding] = offline(target.binding)
    a.database.kv.put("msg/1", "kept")
    await a.database.flush()
    assert.equal(a.database.kv.get("msg/1"), "kept")
    assert.equal(a.database.status().error, en.databaseUnavailable)
    assert.equal(a.database.status().pending_writes, 1)
    assert.ok(a.wakes.at(-1) > Date.now())
    // The outbox survives a restart.
    a.env[binding] = target.binding
    const restarted = a.open()
    await restarted.flush()
    assert.deepEqual([restarted.status().pending_writes, restarted.status().error], [0, null])

    const b = await target.start({}, true)
    b.env[binding] = offline(target.binding)
    assert.equal(await b.database.ready(), false)
    b.env[binding] = target.binding
    assert.equal(await b.database.ready(), false, "waits before retrying")
    assert.equal(await b.open().ready(), true)
    assert.equal(b.local.get("msg/1"), "kept")
    const upgraded = await target.start(owned, true)
    upgraded.env[binding] = offline(target.binding)
    assert.equal(await upgraded.database.ready(), true)
    assert.equal(upgraded.database.status().error, en.databaseUnavailable)
  })

  test(name + " catches up after built-in storage and refuses another installation's data", { skip }, async t => {
    const { start } = await setup(t)
    const a = await start({ ...owned, removed: 1 })
    await a.database.select(choice)
    await a.database.flush()
    await a.database.select(standard("durable_object"))
    a.database.kv.delete("removed")
    a.database.kv.put("added", 1)
    assert.equal(a.database.status().pending_writes, 0)
    await a.database.select(choice)
    await a.database.flush()

    const other = await start({ ...owned, private: 1 })
    await assert.rejects(other.database.select(choice), { message: en.databaseInUse })
    assert.equal(other.database.status().active, "durable_object")
    const b = await start({}, true)
    await b.database.ready()
    assert.deepEqual([b.local.get("removed"), b.local.get("added"), b.local.get("private")], [undefined, 1, undefined])
  })

  test(name + " refills a database that was emptied", { skip }, async t => {
    const { start, driver } = await setup(t)
    const a = await start(owned)
    await a.database.select(choice)
    await a.database.flush()
    await driver.batch([["DELETE FROM bots_kv"], ["DELETE FROM bots_meta"]])
    const restarted = a.open()
    restarted.kv.put("msg/1", 1)
    await restarted.flush()
    assert.equal(restarted.status().pending_writes, 0)
    const b = await start({}, true)
    await b.database.ready()
    assert.deepEqual([b.local.get("team"), b.local.get("msg/1")], [owned.team, 1])
  })
}

test("values survive ASCII encoding", () => {
  for (const value of [null, false, 0, "", "😀é\u007f", { a: [1] }, Uint8Array.of(0, 127, 255)]) {
    assert.match(encode(value), /^[\x00-\x7e]+$/)
    assert.deepEqual(decode(encode(value)), value)
  }
})

test("MySQL URLs verify TLS except on loopback or by explicit choice", () => {
  const remote = mysqlOptions("mysql://bot:p%40ss@db.example.com/bots")
  assert.deepEqual(remote, { host: "db.example.com", port: 3306, user: "bot", password: "p@ss", database: "bots",
    ssl: { rejectUnauthorized: true, verifyIdentity: true } })
  assert.equal(mysqlOptions("mysql://bot:pass@127.0.0.1:3307/bots").ssl, undefined)
  assert.equal(mysqlOptions("mysql://bot:pass@mysql/bots?ssl=false").ssl, undefined)
  assert.ok(mysqlOptions("mysql://bot:pass@localhost/bots?ssl=true").ssl)
  for (const url of [undefined, "secret", "postgres://bot:secret@host/bots", "mysql://bot:secret@host"])
    assert.throws(() => mysqlOptions(url), { message: "Invalid DATABASE_URL" })
})

test("missing, mismatched and pinned databases explain what to change", sqlite, async t => {
  const { database, env } = await instance(t, {}, owned)
  const rejects = (choice, message) => assert.rejects(database.select(choice), { message })
  await rejects(standard("d1"), en.databaseD1Missing)
  await rejects(standard("hyperdrive"), en.databaseHyperdriveMissing)
  env.HYPERDRIVE = { connectionString: "postgresql://host/db" }
  await rejects(standard("hyperdrive"), en.databaseMysql)
  assert.equal(database.chosen, false)
  const pinned = await instance(t, { DATABASE_PROVIDER: "d1", DB: fakeD1() }, owned)
  assert.equal(await pinned.database.ready(), true)
  assert.equal(pinned.database.status().active, "d1")
  await assert.rejects(pinned.database.select(standard("hyperdrive")), { message: en.databasePinned })
  const typo = await instance(t, { DATABASE_PROVIDER: "mysq" })
  assert.equal(await typo.database.ready(), false)
  assert.equal(typo.database.message, en.databaseUnknown)
})

test("SQLite alone forgets the MySQL link so the next switch copies everything", sqlite, async t => {
  const { mkdtemp, rm } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const root = await mkdtemp(tmpdir() + "/bots-")
  t.after(() => rm(root, { recursive: true, force: true }))
  const env = { SQLITE_PATH: root + "/bots.sqlite" }
  const first = await storage({ ...env, STORAGE_BACKEND: "mysql", DATABASE_URL: "mysql://bot:pass@localhost/bots" })
  assert.ok(first.mysql && first.migrations)
  first.kv.put("database/state", { provider: "mysql" })
  first.close()
  const second = await storage(env)
  assert.equal(second.kv.get("database/state"), undefined)
  second.close()
  await assert.rejects(storage({ ...env, STORAGE_BACKEND: "mysql" }), { message: "Invalid DATABASE_URL" })
})

async function application(t, env, data) {
  const context = await instance(t, env, data)
  const { database } = context
  const app = new App(database.kv, env, async () => {}, undefined, database)
  const api = async (path, method = "GET", body, status = 200, lang = "en") => {
    const res = await app.fetch(new Request("https://local/api/" + path, {
      method, body: JSON.stringify(body), headers: { "Accept-Language": lang },
    }))
    const result = await res.json()
    assert.equal(res.status, status, JSON.stringify(result))
    return result
  }
  return { ...context, app, api }
}

test("setup recommends Hyperdrive with MySQL first and accepts D1", sqlite, async t => {
  const { api, database } = await application(t, { DB: fakeD1() })
  const { onboarding } = await api("state")
  assert.equal(onboarding.step, "database")
  assert.match(onboarding.question, /Hyperdrive with MySQL is recommended because it is more reliable than D1/)
  assert.deepEqual(onboarding.options, [
    { value: "hyperdrive", label: "Hyperdrive with MySQL (recommended)" },
    { value: "d1", label: "D1" },
    { value: "durable_object", label: "Built-in storage" },
  ])
  const spanish = (await api("state", "GET", undefined, 200, "es")).onboarding
  assert.equal(spanish.question, es.askDatabase)
  assert.equal(spanish.options[0].label, "Hyperdrive con MySQL (recomendado)")
  const reply = (text, status, lang) => api("onboarding", "POST", { revision: 0, text }, status, lang)
  assert.equal((await reply("hyperdrive", 400, "es")).error, es.databaseHyperdriveMissing)
  assert.equal((await api("state")).onboarding.step, "database")
  await reply("d1")
  assert.equal((await api("state")).onboarding.step, "url")
  const { config, database_status } = await api("storage/config")
  assert.deepEqual(config.database, { provider: "d1", binding: "DB" })
  assert.deepEqual([database_status.active, database_status.recommended], ["d1", "hyperdrive"])
  assert.match((await api("setup/walkthrough")).steps[1].label, /D1/)
  await api("onboarding", "POST", { action: "restart" })
  assert.equal((await api("state")).onboarding.step, "database")
  await database.flush()
  assert.equal(database.status().pending_writes, 0)
})

test("a pinned database skips the setup question and stays editable elsewhere", sqlite, async t => {
  const { api, database } = await application(t, { DATABASE_PROVIDER: "d1", DB: fakeD1() })
  await database.ready()
  assert.equal((await api("state")).onboarding.step, "url")
  const { config } = await api("storage/config")
  assert.equal(config.database.provider, "d1")
  await api("storage/config", "PUT", { ...config, object_storage: { provider: "local" } })
  const failure = await api("storage/config", "PUT", { database: { provider: "durable_object" } }, 400)
  assert.equal(failure.error, en.databasePinned)
})

test("saved provider metadata never activates a database on upgrade", sqlite, async t => {
  const saved = { database: { provider: "d1", binding: "DB", database_id: "id" }, object_storage: { provider: "local" } }
  const { api, database, env } = await application(t, {}, { ...owned, "storage/config": saved })
  assert.equal(await database.ready(), true)
  assert.equal(database.status().active, "durable_object")
  // Without the binding, saving still records the settings.
  const pending = await api("storage/config", "PUT", { database: saved.database })
  assert.deepEqual([pending.config, pending.database_status.active], [saved, "durable_object"])
  env.DB = fakeD1()
  assert.equal(database.status().active, "durable_object")
  const active = await api("storage/config", "PUT", { database: saved.database })
  assert.equal(active.database_status.active, "d1")
})

test("requests wait for a new installation's database and alarms save pending writes", sqlite, async t => {
  t.mock.method(globalThis, "fetch", async () => approval())
  const { database, env } = await instance(t, { DATABASE_PROVIDER: "d1", DB: offline })
  const scheduled = []
  let runs = 0
  const app = { fetch: async () => Response.json({ ok: true }), async alarm() { runs++; database.kv.put("msg/1", 1) } }
  const service = runtime(app, database.kv, { ...licenseEnv }, async at => { scheduled.push(at) }, database)
  const res = await service.fetch(new Request("https://local/", { headers: { "Accept-Language": "es" } }))
  assert.equal(res.status, 503)
  assert.deepEqual(await res.json(), { ok: false, code: "DATABASE_UNAVAILABLE", error: es.databaseUnavailable })
  assert.equal((await service.fetch(new Request("https://local/healthz"))).status, 200)
  await service.alarm()
  assert.equal(runs, 0)
  env.DB = fakeD1()
  const now = Date.now()
  t.mock.method(Date, "now", () => now + 31000)
  await service.alarm()
  assert.equal(runs, 1)
  assert.deepEqual([database.status().active, database.status().pending_writes], ["d1", 0])
})
