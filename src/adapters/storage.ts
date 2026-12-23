import { mysql, mysqlOptions, type Driver } from "../drivers.ts"

// Keep Node built-ins outside the Worker dependency graph and its ambient types.
export const builtin = (name: string) => import("node:" + name)
export type Settings = Record<string, string | undefined>
type Storage = Pick<DurableObjectStorage, "kv" | "sql" | "transactionSync" | "sync">
interface Store { kv: SyncKvStorage, migrations?: Storage, mysql?: Driver, close(): void }

export async function storage(env: Settings, durable?: DurableObjectStorage): Promise<Store> {
  const backend = env.STORAGE_BACKEND || "sqlite"
  if (backend === "cloudflare" && durable) return { kv: durable.kv, migrations: durable, close() {} }
  const { serialize, deserialize } = await builtin("v8")
  const { Buffer } = await builtin("buffer")
  const encode = (value: unknown): string => serialize(value).toString("hex")
  const decode = (value: string) => deserialize(Buffer.from(value, "hex"))
  type Row = { k: string, v: string }
  let query: (sql: string, ...args: string[]) => Row[]
  let migrations: Storage | undefined
  // MySQL is the database. SQLite holds the working copy that serves synchronous reads.
  const direct = backend === "mysql" ? mysql(mysqlOptions(env.DATABASE_URL)) : undefined
  let close = () => {}
  const kv: SyncKvStorage = {
    get<T>(key: string): T | undefined {
      const row = query("SELECT v FROM bots_kv WHERE k=?", key)[0]
      return row && decode(row.v)
    },
    put(key: string, value: unknown) {
      query("INSERT INTO bots_kv VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", key, encode(value))
    },
    delete(key: string) {
      return !!query("DELETE FROM bots_kv WHERE k=? RETURNING k", key).length
    },
    *list<T>({ prefix = "", start, startAfter, end, reverse, limit }: SyncKvListOptions = {}): Iterable<[string, T]> {
      const args = [prefix, prefix]
      let sql = "SELECT k,v FROM bots_kv WHERE substr(k,1,length(?))=?"
      for (const [op, value] of [[">=", start], [">", startAfter], ["<", end]] as const) {
        if (value !== undefined) { sql += " AND k" + op + "?"; args.push(value) }
      }
      sql += " ORDER BY k" + (reverse ? " DESC" : "")
      if (limit !== undefined && Number.isSafeInteger(limit)) sql += " LIMIT " + limit
      for (const { k, v } of query(sql, ...args)) yield [k, decode(v)]
    },
  }
  if (backend === "postgres") {
    if (!env.DATABASE_URL) throw Error("DATABASE_URL required")
    const url = new URL(env.DATABASE_URL)
    if (!["postgres:", "postgresql:"].includes(url.protocol)) throw Error("Invalid DATABASE_URL")
    const password = url.searchParams.get("password") ?? decodeURIComponent(url.password)
    url.password = ""
    url.searchParams.delete("password")
    const { execFileSync } = await builtin("child_process")
    const { env: system } = await builtin("process")
    // Only fixed SQL templates reach psql. Bind values through hex, never shell arguments.
    query = (sql, ...args) => {
      const statement = sql.replace(/\?/g, () =>
        "convert_from(decode('" + Buffer.from(args.shift()).toString("hex") + "','hex'),'UTF8')")
      const input = /^(SELECT|DELETE)/.test(sql)
        ? "WITH rows AS (" + statement + ") SELECT coalesce(json_agg(rows),'[]') FROM rows;"
        : statement + ";"
      const output = execFileSync("psql", ["-XqAtw", "-v", "ON_ERROR_STOP=1", "-d", url.href], {
        input, encoding: "utf8", timeout: 15000, maxBuffer: 67108864,
        stdio: ["pipe", "pipe", "ignore"],
        env: { PATH: system.PATH, HOME: system.HOME, PGPASSWORD: password, PGCLIENTENCODING: "UTF8" },
      })
      return JSON.parse(output.trim() || "[]")
    }
  } else if (backend === "sqlite" || direct) {
    const { isBuiltin } = await builtin("module")
    if (!isBuiltin("node:sqlite")) throw Error("Use Node 22.13+ or Node 24 for SQLite")
    const { DatabaseSync } = await builtin("sqlite")
    const db = new DatabaseSync(env.SQLITE_PATH || "bots.sqlite")
    close = () => db.close()
    query = (sql, ...args) => db.prepare(sql).all(...args)
    migrations = {
      kv, async sync() {},
      transactionSync<T>(fn: () => T) {
        db.exec("BEGIN IMMEDIATE")
        try {
          const result = fn()
          db.exec("COMMIT")
          return result
        } catch (error) { db.exec("ROLLBACK"); throw error }
      },
      sql: {
        exec(sql: string, ...args: unknown[]) {
          const rows = db.prepare(sql).all(...args)
          return { toArray: () => rows, one() {
            if (rows.length !== 1) throw Error("Expected one row")
            return rows[0]
          } }
        },
      } as unknown as SqlStorage,
    }
  } else throw Error("Unsupported STORAGE_BACKEND")
  query("CREATE TABLE IF NOT EXISTS bots_kv (k TEXT PRIMARY KEY,v TEXT NOT NULL)")
  // Writes made on SQLite alone are not tracked. Forget the link so returning to MySQL copies everything again.
  if (backend === "sqlite") kv.delete("database/state")
  return { kv, migrations, mysql: direct, close }
}
