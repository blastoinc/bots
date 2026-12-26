import { requestLanguage } from "./i18n/languages.ts"
import { en, localize } from "./i18n/messages.ts"
import { cleanupRemoved } from "./cleanup.ts"

export const apiInfo = {
  api_version: "2026-12-22",
  capabilities: ["versioned_migrations", "crash_recovery_rollback"],
}

const windowMs = 300_000
const threshold = 3
const leaseMs = 60_000
const configKeys = ["team", "onboarding"] as const
const snapshotColumns = "id,label,schema_version,checksum,created_at,is_last_known_good"

// Bootstrap must remain readable even when a later migration fails.
const bootstrap = [
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL,
    applied_at INTEGER NOT NULL, status TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS migration_locks (
    lock_key TEXT PRIMARY KEY, owner TEXT NOT NULL, acquired_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS system_snapshots (
    id TEXT PRIMARY KEY, label TEXT NOT NULL, schema_version INTEGER NOT NULL, state_json TEXT NOT NULL,
    checksum TEXT NOT NULL, created_at INTEGER NOT NULL, is_last_known_good INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS recovery_events (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, component TEXT NOT NULL, message TEXT NOT NULL,
    snapshot_id TEXT, details_json TEXT NOT NULL, created_at INTEGER NOT NULL)`,
]

// Append only. Logical rollback retains expanded schema, so steps must be replayable.
export const migrations = [
  { version: 1, name: "Recovery event history", sql:
    "CREATE INDEX IF NOT EXISTS recovery_history ON recovery_events(kind, created_at)" },
  { version: 2, name: "Snapshot history", sql:
    "CREATE INDEX IF NOT EXISTS snapshot_history ON system_snapshots(created_at)" },
  { version: 3, name: "Remove retired feature keys", sql:
    "CREATE TABLE IF NOT EXISTS retired_feature_cleanup (id INTEGER PRIMARY KEY)" },
]

async function digest(data: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("")
}

class RecoveryError extends Error {
  constructor(message: string, readonly status = 409) { super(message) }
}
const busy = () => new RecoveryError(en.recoveryLock)

type Storage = Pick<DurableObjectStorage, "sql" | "kv" | "transactionSync" | "sync">
type Applied = { version: number, name: string, checksum: string, applied_at: number, status: string }
type Snapshot = { id: string, schema_version: number, checksum: string, state_json: string }

export class MigrationEngine {
  private sql: SqlStorage
  private kv: SyncKvStorage
  private owner = ""

  constructor(private storage: Storage, private steps = migrations, private now = Date.now) {
    this.sql = storage.sql
    this.kv = storage.kv
    storage.transactionSync(() => {
      for (const query of bootstrap) this.sql.exec(query)
    })
  }

  get safeMode() { return !!this.kv.get("recovery/safe") }
  get running() { return !!this.owner }

  private async locked<T>(action: () => Promise<T>) {
    const owner = crypto.randomUUID()
    const now = this.now()
    if (this.running || !this.sql.exec(`INSERT INTO migration_locks VALUES ('system',?,?,?)
      ON CONFLICT(lock_key) DO UPDATE SET owner=excluded.owner, acquired_at=excluded.acquired_at,
      expires_at=excluded.expires_at WHERE expires_at<=? RETURNING owner`,
      owner, now, now + leaseMs, now).toArray().length) throw busy()
    this.owner = owner
    try {
      return await action()
    } finally {
      this.owner = ""
      this.sql.exec("DELETE FROM migration_locks WHERE lock_key='system' AND owner=?", owner)
    }
  }

  // Fence every commit after asynchronous hashing against an expired or replaced lease.
  private atomic<T>(fn: () => T) {
    return this.storage.transactionSync(() => {
      if (!this.sql.exec("SELECT 1 FROM migration_locks WHERE lock_key='system' AND owner=? AND expires_at>?",
        this.owner, this.now()).toArray().length) throw busy()
      return fn()
    })
  }

  private history() {
    return this.sql.exec<Applied>("SELECT * FROM schema_migrations ORDER BY version").toArray()
  }

  private event(kind: string, message: string, snapshot: string | null = null, details = {}) {
    this.sql.exec("INSERT INTO recovery_events VALUES (?,?,?,?,?,?,?)", crypto.randomUUID(),
      kind, "Blasto Bots", message, snapshot, JSON.stringify(details), this.now())
  }

  private good() {
    return this.sql.exec("SELECT id FROM system_snapshots WHERE is_last_known_good=1").toArray()[0]?.id as string | undefined
  }

  private crashes() {
    return this.sql.exec<{ n: number }>(`SELECT count(*) AS n FROM recovery_events
      WHERE kind='boot_crash' AND created_at>=? AND rowid>COALESCE(
        (SELECT max(rowid) FROM recovery_events WHERE kind='watchdog_rollback'),0)`,
      this.now() - windowMs).one().n
  }

  status() {
    const applied = this.history()
    const schema_version = applied.at(-1)?.version ?? 0
    const safe_mode = this.safeMode
    return {
      ...apiInfo, schema_version, safe_mode, last_known_good_snapshot: this.good() ?? null,
      recovery_status: safe_mode ? "safe_mode" : this.running ? "running" : "healthy",
      migration_status: safe_mode ? "blocked" : applied.length < this.steps.length ? "pending" : "current",
      watchdog: { crashes: this.crashes(), threshold, window_ms: windowMs },
      applied, pending: this.steps.slice(applied.length).map(({ version, name }) => ({ version, name })),
    }
  }

  snapshots() {
    return this.sql.exec(`SELECT ${snapshotColumns} FROM system_snapshots ORDER BY created_at DESC,rowid DESC`).toArray()
  }

  private check() {
    const team = this.kv.get<{ bots: unknown[], rooms: unknown[], settings: object }>("team")
    if (team !== undefined && (!Array.isArray(team?.bots) || !Array.isArray(team?.rooms)
      || !team.settings || typeof team.settings !== "object" || Array.isArray(team.settings)))
      throw new RecoveryError(en.teamCheck)
    const setup = this.kv.get<{ step: string, messages: unknown[] }>("onboarding")
    if (setup !== undefined && (typeof setup?.step !== "string" || !Array.isArray(setup.messages)))
      throw new RecoveryError(en.setupCheck)
    this.sql.exec("SELECT id FROM recovery_events LIMIT 1").toArray()
    this.sql.exec("SELECT id, state_json, checksum FROM system_snapshots LIMIT 0").toArray()
  }

  private promote(id: string) {
    this.sql.exec("UPDATE system_snapshots SET is_last_known_good=0 WHERE is_last_known_good=1")
    this.sql.exec("UPDATE system_snapshots SET is_last_known_good=1 WHERE id=?", id)
  }

  private async validate(history: Applied[]) {
    const plan = await Promise.all(this.steps.map(async ({ version, name, sql }) =>
      ({ version, name, sql, checksum: await digest(JSON.stringify([version, name, sql])) })))
    if (plan.some((m, i) => m.version !== i + 1)) throw new RecoveryError(en.migrationOrder)
    for (const [i, m] of history.entries()) {
      const step = plan[i]
      if (!step || m.version !== step.version || m.name !== step.name ||
        m.checksum !== step.checksum || m.status !== "applied")
        throw new RecoveryError(en.migrationMismatch)
    }
    return plan
  }

  private async capture(label: string, good: boolean) {
    this.check()
    const history = this.history()
    const version = history.at(-1)?.version ?? 0
    const config = Object.fromEntries(configKeys.map(key => [key, this.kv.get(key)]))
    const state = JSON.stringify({ history, config })
    const id = crypto.randomUUID()
    const checksum = await digest(state)
    this.atomic(() => {
      this.sql.exec("INSERT INTO system_snapshots VALUES (?,?,?,?,?,?,0)",
        id, label, version, state, checksum, this.now())
      if (good) this.promote(id)
      this.event("snapshot", label, id)
    })
    return id
  }

  private async restore(id = this.good(), kind = "rollback", safe = false) {
    if (!id) throw new RecoveryError(en.noGoodSnapshot, 404)
    const row = this.sql.exec<Snapshot>("SELECT * FROM system_snapshots WHERE id=?", id).toArray()[0]
    if (!row) throw new RecoveryError(en.snapshotMissing, 404)
    if (await digest(row.state_json) !== row.checksum) throw new RecoveryError(en.snapshotMismatch)
    const { history, config } = JSON.parse(row.state_json) as { history: Applied[], config: Record<string, unknown> }
    if ((history.at(-1)?.version ?? 0) !== row.schema_version) throw new RecoveryError(en.snapshotVersion)
    await this.validate(history)
    // A known-good snapshot can predate substantial edits, especially on first install.
    if (!safe || kind === "watchdog_rollback") {
      try {
        this.check()
        await this.validate(this.history())
        await this.capture(en.beforeRollback, false)
      } catch (error) {
        // Invalid live state must not prevent a verified restore.
        if (!(error instanceof RecoveryError)) throw error
      }
    }
    this.atomic(() => {
      for (const key of configKeys) {
        if (key in config) this.kv.put(key, config[key])
        else this.kv.delete(key)
      }
      this.sql.exec("DELETE FROM schema_migrations")
      for (const m of history) this.sql.exec("INSERT INTO schema_migrations VALUES (?,?,?,?,?)",
        m.version, m.name, m.checksum, m.applied_at, m.status)
      this.check()
      this.promote(id)
      this.kv.put("recovery/safe", safe || history.length !== this.steps.length)
      this.event(kind, "Restored snapshot", id)
    })
    return id
  }

  private async crash(message: string, restore = false, snapshot?: string) {
    this.atomic(() => this.event("boot_crash", message))
    const loop = this.crashes() >= threshold
    if (!loop && !restore) return
    this.atomic(() => this.kv.put("recovery/safe", true))
    try {
      return await this.restore(loop ? this.good() : snapshot, loop ? "watchdog_rollback" : "rollback", true)
    } catch {
      this.atomic(() => this.event("restore_failed", "No usable snapshot", snapshot ?? null))
    }
  }

  private async migrate(dry: boolean, boot = false) {
    let snapshot: string | undefined
    try {
      const history = this.history()
      const plan = await this.validate(history)
      this.check()
      const pending = plan.slice(history.length)
      if (pending.length && !dry) {
        snapshot = await this.capture(en.beforeMigration, true)
        await this.storage.sync()
      }
      const preview = new Error()
      try {
        this.atomic(() => {
          for (const m of pending) {
            this.sql.exec(m.sql)
            this.sql.exec("INSERT INTO schema_migrations VALUES (?,?,?,?,?)",
              m.version, m.name, m.checksum, this.now(), "applied")
          }
          this.check()
          if (dry) throw preview
          if (pending.length) this.event("migrated", "Applied migrations", snapshot, { count: pending.length })
          if (this.safeMode) this.kv.delete("recovery/safe")
          cleanupRemoved(this.kv, true)
        })
      } catch (e) {
        if (e !== preview) throw e
      }
      return { dry_run: dry, versions: pending.map(m => m.version), snapshot_id: snapshot }
    } catch (e) {
      const error = e instanceof RecoveryError ? e : new RecoveryError(en.migrationFailed)
      if (!dry) await this.crash(error.message, true, snapshot)
      if (!boot) throw error
    }
  }

  async boot() {
    try {
      await this.locked(async () => {
        if (this.kv.get("recovery/booting")) await this.crash("Interrupted boot")
        if (this.safeMode) {
          this.atomic(() => this.kv.delete("recovery/booting"))
          return
        }
        this.atomic(() => this.kv.put("recovery/booting", true))
        await this.storage.sync()
        await this.migrate(false, true)
        this.atomic(() => this.kv.delete("recovery/booting"))
      })
    } catch {
      this.kv.put("recovery/safe", true)
      if (this.kv.get("recovery/booting")) this.event("boot_crash", "Boot could not complete")
    }
  }

  async fetch(req: Request) {
    const path = new URL(req.url).pathname
    const fail = (error: string, status: number) => reply({ error: localize(error, requestLanguage(req, this.kv)) }, status)
    const reply = (data: object, status = 200) => Response.json({ ...apiInfo, ...data }, { status })
    try {
      if (req.method === "GET") {
        if (path === "/api/health" || path === "/api/migrations/status") return reply(this.status())
        if (path === "/api/recovery/snapshots") return reply({ snapshots: this.snapshots() })
      }
      if (req.method === "POST") {
        const raw = await req.text()
        const body = raw ? JSON.parse(raw) : {}
        if (!body || typeof body !== "object" || Array.isArray(body) ||
          ("dry_run" in body && typeof body.dry_run !== "boolean") ||
          ("snapshot_id" in body && (typeof body.snapshot_id !== "string" || !body.snapshot_id)) ||
          ("label" in body && (typeof body.label !== "string" || body.label.length > 128)))
          throw new RecoveryError(en.invalid, 400)
        const result = await this.locked(async () => {
          switch (path) {
            case "/api/migrations/run": return this.migrate(body.dry_run ?? false)
            case "/api/recovery/snapshots":
              await this.validate(this.history())
              return { snapshot_id: await this.capture(body.label || en.manualSnapshot, !this.safeMode) }
            case "/api/recovery/rollback": return { snapshot_id: await this.restore(body.snapshot_id) }
            case "/api/recovery/crash-report": return { snapshot_id: await this.crash("Reported boot crash") }
          }
        })
        if (result) return reply({ ...this.status(), ...result })
      }
      return fail(en.missing, 404)
    } catch (e) {
      if (e instanceof SyntaxError) return fail(en.recoveryJson, 400)
      if (e instanceof RecoveryError) return fail(e.message, e.status)
      return fail(en.recoveryFailed, 500)
    }
  }
}
