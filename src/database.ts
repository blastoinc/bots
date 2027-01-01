import { recall } from "./blasto-runtime.ts"
import { cleanupRemoved } from "./cleanup.ts"
import { d1, mysql, type Driver, type Statement } from "./drivers.ts"
import { en, type Key } from "./i18n/messages.ts"

export interface DatabaseConfig {
  DATABASE_PROVIDER?: string
  DB?: D1Database
  HYPERDRIVE?: Hyperdrive
}
// The standardized setup choices, recommended first. Built-in storage stays available for current installs.
export const choices = ["hyperdrive", "d1"] as const
export type Provider = typeof choices[number] | "durable_object" | "mysql"
export interface Choice {
  provider: Provider
  binding?: string
}
const bindings: Partial<Record<string, string>> = { hyperdrive: "HYPERDRIVE", d1: "DB" }
export const standard = (provider: Provider): Choice =>
  ({ provider, ...(bindings[provider] && { binding: bindings[provider] }) })

export const labels: Record<Provider, Key> = {
  hyperdrive: "databaseHyperdrive", d1: "databaseD1", durable_object: "databaseBuiltIn", mysql: "databaseDirect",
}

/** Carries a message from the catalog, so callers can show and localize it. */
export class DatabaseError extends Error {}

const stateKey = "database/state"
const installationKey = "database/installation"
const restoringKey = "database/restoring"
const outbox = "database/outbox/"
// Scheduler and boot records describe this instance and must not follow the data. The same goes for the
// license approval that older versions stored. Nothing reads it any more.
const instance = ["database/", "native/", "recovery/", "license/installation"]
const shared = (key: string) => !instance.some(prefix => key.startsWith(prefix))
export const same = (a: Choice | undefined, b: Choice) =>
  (a?.provider ?? "durable_object") === b.provider && a?.binding === b.binding

const partSize = 500_000
const batchSize = 4_000_000
const retryMs = 30_000

// Object chunks are the only binary values and are never nested. ASCII text can be split at any
// character and fits D1's 2 MB row limit.
export function encode(value: unknown) {
  if (value instanceof Uint8Array) {
    let binary = ""
    for (const byte of value) binary += String.fromCharCode(byte)
    return "b" + btoa(binary)
  }
  return "j" + JSON.stringify(value).replace(/[\u007f-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
}
export function decode(text: string): unknown {
  return text[0] === "b" ? Uint8Array.from(atob(text.slice(1)), c => c.charCodeAt(0)) : JSON.parse(text.slice(1))
}
async function digest(key: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("")
}

/**
 * Commits workspace data to D1 or MySQL.
 *
 * The app needs synchronous reads and atomic writes, so the local store keeps a working copy. Every
 * write also marks its key in a durable outbox, which drains into the database in transactions.
 * An empty installation restores from the database before it serves requests.
 */
export class Database {
  readonly kv: SyncKvStorage
  readonly pinned?: Choice
  private error: string | null = null
  private retryAt = 0
  private started = false
  private verified = false
  private timer?: ReturnType<typeof setTimeout>
  private flushing?: Promise<void>
  private starting?: Promise<void>

  constructor(
    private local: SyncKvStorage,
    private env: DatabaseConfig,
    private wake: (at: number) => Promise<void>,
    private direct?: Driver,
  ) {
    const provider = direct ? "mysql" : env.DATABASE_PROVIDER?.trim()
    if (provider) this.pinned = standard(provider as Provider)
    const track = (key: string) => {
      if (!this.active || !shared(key)) return
      local.put(outbox + key, crypto.randomUUID())
      this.kick()
    }
    this.kv = {
      get<T>(key: string) { return local.get<T>(key) },
      list<T>(options?: SyncKvListOptions) { return local.list<T>(options) },
      put<T>(key: string, value: T) { track(key); local.put(key, value) },
      delete(key: string) { track(key); return local.delete(key) },
    }
  }

  private get state() { return this.local.get<Choice>(stateKey) }
  private get active() {
    const state = this.state
    return state && state.provider !== "durable_object" ? state : undefined
  }
  private get fresh() {
    return !!this.local.get(restoringKey) ||
      (this.local.get("owner") === undefined && this.local.get("team") === undefined &&
        // With Blasto Core sign-in there may be no local owner.
        !Array.from(this.local.list({ prefix: "sso_session:", limit: 1 })).length)
  }

  get choice(): Choice { return this.state ?? standard("durable_object") }
  /** False until someone picks a database, including built-in storage. */
  get chosen() { return this.state !== undefined }
  get message() { return this.error ?? en.databaseUnavailable }

  status() {
    return {
      active: this.choice.provider, recommended: choices[0], choices, pinned: !!this.pinned,
      available: Object.fromEntries(choices.map(provider => [provider, this.bound(standard(provider))])),
      pending_writes: Array.from(this.local.list({ prefix: outbox, limit: 1000 })).length,
      error: this.error,
    }
  }

  private bound({ provider, binding }: Choice) {
    return provider === "durable_object" || (!!binding && Reflect.get(this.env, binding) !== undefined)
  }

  private driver({ provider, binding }: Choice): Driver {
    if (this.direct) return this.direct
    const target = binding ? Reflect.get(this.env, binding) : undefined
    if (provider === "d1") {
      if (typeof target?.batch !== "function") throw new DatabaseError(en.databaseD1Missing)
      return d1(target)
    }
    if (provider === "hyperdrive") {
      if (typeof target?.connectionString !== "string") throw new DatabaseError(en.databaseHyperdriveMissing)
      if (!target.connectionString.startsWith("mysql:")) throw new DatabaseError(en.databaseMysql)
      const { host, port, user, password, database } = target as Hyperdrive
      return mysql({ host, port: Number(port), user, password, database })
    }
    throw new DatabaseError(en.databaseUnknown)
  }

  /** Picks Hyperdrive when it is connected, otherwise D1, otherwise built-in storage. */
  async autoChoose() {
    const available = this.status().available
    const provider = recall("database-choice", {
      pinned: !!this.pinned, chosen: this.chosen, hyperdrive: !!available.hyperdrive, d1: !!available.d1,
    })
    if (provider) await this.select(standard(provider as Provider))
  }

  /** Applies a setup choice. Existing workspace data is copied in the background. */
  async select(choice: Choice) {
    if (this.pinned) throw new DatabaseError(en.databasePinned)
    try {
      await this.use(choice)
    } catch (error) {
      throw error instanceof DatabaseError ? error : new DatabaseError(en.databaseUnavailable)
    }
    this.error = null
  }

  /** Applies saved storage settings. A choice without its binding stays saved until it is deployed. */
  async configure({ provider, binding }: Choice) {
    const choice: Choice = { provider, ...(binding && { binding }) }
    if (this.pinned ? !same(this.pinned, choice) : this.bound(choice)) await this.select(choice)
  }

  /** Returns false while a new installation still waits for its database. */
  async ready() {
    if (!this.started) {
      this.started = true
      if (this.active) this.kick()
    }
    if (!this.pinned || same(this.state, this.pinned)) return true
    if (this.starting || Date.now() >= this.retryAt) await (this.starting ??= this.start(this.pinned))
    return same(this.state, this.pinned) || !this.fresh
  }

  private async start(choice: Choice) {
    try {
      await this.use(choice)
      this.error = null
    } catch (error) {
      await this.fail(error)
    } finally {
      this.starting = undefined
    }
  }

  private async fail(error: unknown) {
    this.verified = false
    this.error = error instanceof DatabaseError ? error.message : en.databaseUnavailable
    this.retryAt = Date.now() + retryMs
    // Driver messages can include hosts and user names.
    if (!(error instanceof DatabaseError)) console.warn("Database request failed", Reflect.get(Object(error), "code") ?? "")
    await this.wake(this.retryAt).catch(() => {})
  }

  private async use(choice: Choice) {
    if (same(this.state, choice) && this.chosen) return
    if (choice.provider === "durable_object") {
      for (const [key] of Array.from(this.local.list({ prefix: outbox }))) this.local.delete(key)
      this.local.put(stateKey, choice)
      return
    }
    const driver = this.driver(choice)
    const id = this.local.get<string>(installationKey) ?? crypto.randomUUID()
    const { previous, owner } = await this.claim(driver, id)
    if (owner !== id) {
      if (!this.fresh) throw new DatabaseError(en.databaseInUse)
      await this.restore(driver)
      const [, [row]] = await driver.batch([
        ["UPDATE bots_meta SET v=? WHERE k='installation' AND v=?", id, String(owner)],
        this.owner(driver),
      ])
      if (row?.v !== id) throw new DatabaseError(en.databaseInUse)
      this.local.put(installationKey, id)
      this.local.put(stateKey, choice)
      this.local.delete(restoringKey)
      // This installation owns the database now, so the tracked store also removes retired records there.
      cleanupRemoved(this.kv, true)
      // Resume restored work.
      await this.wake(Date.now() + 1000)
    } else {
      const stale = previous === undefined ? [] : await this.keys(driver)
      this.local.put(installationKey, id)
      this.local.put(stateKey, choice)
      this.enqueue(stale)
    }
    this.verified = true
  }

  private owner(driver: Driver): Statement {
    return [`SELECT v${driver.uncached} FROM bots_meta WHERE k='installation'`]
  }

  // One installation owns a database. Every later write checks this, so two deployments cannot mix data.
  private async claim(driver: Driver, id: string) {
    await driver.batch(driver.schema.map((sql): Statement => [sql]))
    const [[previous], , [current]] = await driver.batch([
      this.owner(driver),
      [driver.insertOnce + " INTO bots_meta (k,v) VALUES ('installation',?)", id],
      this.owner(driver),
    ])
    return { previous: previous?.v, owner: current?.v }
  }

  private async keys(driver: Driver) {
    const keys: string[] = []
    for (let id = ""; ;) {
      const [rows] = await driver.batch([
        [`SELECT id,k${driver.uncached} FROM bots_kv WHERE part=0 AND id>? ORDER BY id LIMIT 500`, id],
      ])
      for (const row of rows) {
        id = String(row.id)
        keys.push(String(row.k))
      }
      if (rows.length < 500) return keys
    }
  }

  private async restore(driver: Driver) {
    this.local.put(restoringKey, true)
    let id = "", part = -1, key = "", text = ""
    const save = () => { if (text && shared(key)) this.local.put(key, decode(text)) }
    for (;;) {
      const [rows] = await driver.batch([[
        `SELECT id,part,k,v${driver.uncached} FROM bots_kv WHERE id>? OR (id=? AND part>?) ORDER BY id,part LIMIT 20`,
        id, id, part,
      ]])
      for (const row of rows) {
        if (row.id !== id) {
          save()
          id = String(row.id)
          key = String(row.k)
          text = ""
        }
        part = Number(row.part)
        text += row.v
      }
      if (rows.length < 20) {
        save()
        return
      }
    }
  }

  // Queue every local key, plus keys that only the database still has so they get deleted.
  private enqueue(stale: string[] = []) {
    const keys = new Set([...stale, ...Array.from(this.local.list(), ([key]) => key)])
    for (const key of keys) if (shared(key)) this.local.put(outbox + key, crypto.randomUUID())
    this.kick()
  }

  // Writes made without an await in between share one timer turn and one transaction.
  private kick() {
    if (Date.now() < this.retryAt) return
    this.timer ??= setTimeout(() => {
      void this.flush()
    }, 0)
  }

  async flush() {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
    if (this.active) await (this.flushing ??= this.drain())
  }

  private async drain() {
    try {
      // Let flush() record this promise before an empty outbox clears it.
      await null
      for (let items = this.pending(); items.length; items = this.pending()) {
        const choice = this.active
        if (!choice) return
        await this.push(this.driver(choice), items)
        this.error = null
        this.retryAt = 0
      }
    } catch (error) {
      await this.fail(error)
    } finally {
      this.flushing = undefined
    }
  }

  private pending() {
    const items: { key: string, token: string, text?: string }[] = []
    let size = 0
    for (const [name, token] of Array.from(this.local.list<string>({ prefix: outbox, limit: 50 }))) {
      const key = name.slice(outbox.length)
      const value = this.local.get(key)
      const text = value === undefined ? undefined : encode(value)
      items.push({ key, token, text })
      size += text?.length ?? 0
      if (size > batchSize) break
    }
    return items
  }

  private async push(driver: Driver, items: ReturnType<Database["pending"]>) {
    const id = this.local.get<string>(installationKey)!
    if (!this.verified) {
      const { previous, owner } = await this.claim(driver, id)
      if (owner !== id) throw new DatabaseError(en.databaseInUse)
      // The binding now points to an empty database.
      if (previous === undefined) this.enqueue()
      this.verified = true
    }
    const statements: Statement[] = []
    for (const { key, text = "" } of items) {
      const hash = await digest(key)
      statements.push([
        "DELETE FROM bots_kv WHERE id=? AND EXISTS (SELECT 1 FROM bots_meta WHERE k='installation' AND v=?)", hash, id,
      ])
      for (let part = 0; part * partSize < text.length; part++) statements.push([
        "INSERT INTO bots_kv (id,part,k,v) SELECT ?,?,?,? FROM bots_meta WHERE k='installation' AND v=?",
        hash, part, key, text.slice(part * partSize, (part + 1) * partSize), id,
      ])
    }
    const [row] = (await driver.batch([...statements, this.owner(driver)])).at(-1) ?? []
    if (row?.v !== id) throw new DatabaseError(en.databaseInUse)
    // A newer write replaces the token and stays queued.
    for (const { key, token } of items)
      if (this.local.get(outbox + key) === token) this.local.delete(outbox + key)
  }
}
