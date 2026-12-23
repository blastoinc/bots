import type { ConnectionOptions } from "./mysql-driver.js"

export type Row = Record<string, unknown>
export type Statement = [sql: string, ...values: (string | number)[]]
export interface Driver {
  schema: string[]
  /** INSERT variant that keeps an existing row. */
  insertOnce: string
  /** Extra column that keeps Hyperdrive from serving a cached read. */
  uncached: string
  /** Runs every statement in one transaction and returns the rows of each. */
  batch(statements: Statement[]): Promise<Row[][]>
}

export function d1(db: D1Database): Driver {
  return {
    schema: [
      `CREATE TABLE IF NOT EXISTS bots_kv (
        id TEXT NOT NULL, part INTEGER NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (id, part))`,
      "CREATE TABLE IF NOT EXISTS bots_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
    ],
    insertOnce: "INSERT OR IGNORE",
    uncached: "",
    async batch(statements) {
      const results = await db.batch<Row>(statements.map(([sql, ...values]) => db.prepare(sql).bind(...values)))
      return results.map(result => result.results ?? [])
    },
  }
}

export function mysql(options: ConnectionOptions): Driver {
  return {
    schema: [
      `CREATE TABLE IF NOT EXISTS bots_kv (
        id CHAR(64) CHARACTER SET ascii NOT NULL, part INT NOT NULL,
        k TEXT CHARACTER SET utf8mb4 NOT NULL, v LONGTEXT CHARACTER SET ascii NOT NULL,
        PRIMARY KEY (id, part)) ENGINE=InnoDB`,
      `CREATE TABLE IF NOT EXISTS bots_meta (
        k VARCHAR(64) CHARACTER SET ascii PRIMARY KEY, v VARCHAR(64) CHARACTER SET ascii NOT NULL) ENGINE=InnoDB`,
    ],
    insertOnce: "INSERT IGNORE",
    uncached: ", NOW() AS read_at",
    async batch(statements) {
      const { createConnection } = await import("./mysql-driver.js")
      // Workers block eval. Hyperdrive pools the underlying connections, so open one per batch.
      const connection = await createConnection({ ...options, connectTimeout: 10_000, disableEval: true })
      // A dropped socket also rejects the pending query. Without a listener it would crash Node.
      connection.on("error", () => {})
      try {
        await connection.beginTransaction()
        const rows: Row[][] = []
        for (const [sql, ...values] of statements) {
          const [result] = await connection.query({ sql, values, timeout: 15_000 })
          rows.push(Array.isArray(result) ? result : [])
        }
        await connection.commit()
        await connection.end()
        return rows
      } catch (error) {
        // Closing an open transaction rolls it back.
        connection.destroy()
        throw error
      }
    },
  }
}

export function mysqlOptions(value = ""): ConnectionOptions {
  let url: URL
  try { url = new URL(value) } catch { throw Error("Invalid DATABASE_URL") }
  const host = decodeURIComponent(url.hostname).replace(/^\[|\]$/g, "")
  const database = decodeURIComponent(url.pathname.slice(1))
  if (url.protocol !== "mysql:" || !host || !database) throw Error("Invalid DATABASE_URL")
  const ssl = url.searchParams.get("ssl")
  const plaintext = ssl === "false" || (ssl === null && /^(localhost|127\.0\.0\.1|::1)$/.test(host))
  return {
    host, database, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    // MySQL 8 accounts cannot sign in without TLS unless the client may request the server key.
    ...(plaintext ? { allowPublicKeyRetrieval: true } : { ssl: { rejectUnauthorized: true, verifyIdentity: true } }),
  }
}
