export interface ConnectionOptions {
  host: string
  port: number
  user: string
  password: string
  database: string
  ssl?: { rejectUnauthorized: boolean, verifyIdentity: boolean }
  allowPublicKeyRetrieval?: boolean
  connectTimeout?: number
  disableEval?: boolean
}
export interface Connection {
  on(event: "error", listener: () => void): unknown
  beginTransaction(): Promise<void>
  query(options: { sql: string, values: unknown[], timeout: number }): Promise<[unknown, unknown]>
  commit(): Promise<void>
  end(): Promise<void>
  destroy(): void
}
export function createConnection(options: ConnectionOptions): Promise<Connection>
