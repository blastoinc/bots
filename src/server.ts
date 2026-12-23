import { App, type Config } from "./app.ts"
import { MigrationEngine } from "./migrations.ts"
import { runtime, cookieValues } from "./runtime.ts"
import { builtin, storage, type Settings } from "./adapters/storage.ts"
import { objects } from "./adapters/object-storage.ts"
import { email } from "./adapters/email.ts"
import type { LicenseConfig } from "./licensing.ts"

interface Incoming extends AsyncIterable<Uint8Array> {
  method: string
  url: string
  rawHeaders: string[]
  headers: { host?: string }
}
interface Outgoing {
  setHeader(name: string, value: string | string[]): void
  statusCode: number
  write(data: Uint8Array): boolean
  once(event: string, callback: () => void): void
  destroy(): void
  headersSent: boolean
  end(): void
}

export async function start(env: Settings) {
  const { createServer } = await builtin("http")
  const process = (await builtin("process")).default
  const config: Config & LicenseConfig = {
    ...env, ...await objects(env), EMAIL: email(env),
    FOREMAN_URL: env.CORE_URL || env.FOREMAN_URL,
    FOREMAN_API_TOKEN: env.CORE_API_TOKEN || env.FOREMAN_API_TOKEN,
  }
  const store = await storage(env)
  const db = store.kv
  const engine = store.migrations && new MigrationEngine(store.migrations)
  await engine?.boot()
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  let stopping = false
  async function schedule(at: number): Promise<void> {
    db.put("native/alarm", at)
    if (timer !== undefined) clearTimeout(timer)
    if (stopping || running) return
    timer = setTimeout(() => {
      db.delete("native/alarm")
      running = Promise.resolve().then(() => service.alarm()).catch(() => schedule(Date.now() + 60000)).finally(() => {
        running = undefined
        const next = db.get<number>("native/alarm")
        if (next !== undefined) void schedule(next)
      })
    }, Math.max(0, Math.min(2147483647, at - Date.now())))
  }
  const app = new App(db, config, schedule, engine)
  const service = runtime(app, db, config, schedule)
  await schedule(db.get<number>("native/alarm") ?? Date.now())
  const server = createServer(async (incoming: Incoming, outgoing: Outgoing) => {
    try {
      const host = incoming.headers.host
      if (!host || /[\\/@?#\s]/.test(host) || !incoming.url.startsWith("/")) throw Error()
      const base = env.PUBLIC_URL ? new URL(env.PUBLIC_URL) :
        new URL((env.BLASTO_LOCAL_MODE === "true" ? "http://" : "https://") + host)
      if (base.host !== host.toLowerCase() && env.PUBLIC_URL) throw Error()
      const headers = new Headers()
      for (let i = 0; i < incoming.rawHeaders.length; i += 2)
        headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1])
      const chunks: Uint8Array[] = []
      let length = 0
      for await (const chunk of incoming) {
        length += chunk.length
        if (length > 32 * 1024 * 1024) { outgoing.statusCode = 413; outgoing.end(); return }
        chunks.push(chunk)
      }
      const request = new Request(base.origin + incoming.url, {
        method: incoming.method, headers, body: length ? new Blob(chunks) : undefined,
      })
      const response = await service.fetch(request)
      outgoing.statusCode = response.status
      response.headers.forEach((value, key) => {
        if (key !== "set-cookie") outgoing.setHeader(key, value)
      })
      const cookies = cookieValues(response.headers)
      if (cookies.length) outgoing.setHeader("set-cookie", cookies)
      if (response.body) {
        const reader = response.body.getReader()
        let closed = false
        let resume: (() => void) | undefined
        outgoing.once("close", () => {
          closed = true
          resume?.()
          void reader.cancel().catch(() => {})
        })
        while (!closed) {
          const chunk = await reader.read()
          if (chunk.done || closed) break
          if (!outgoing.write(chunk.value)) await new Promise<void>(resolve => {
            resume = resolve
            outgoing.once("drain", resolve)
          })
        }
      }
      outgoing.end()
    } catch {
      if (outgoing.headersSent) return outgoing.destroy()
      outgoing.statusCode = 500
      outgoing.end()
    }
  })
  server.listen(Number(env.PORT || 8080), env.HOST || "127.0.0.1")
  const stop = () => {
    if (stopping) return
    stopping = true
    if (timer !== undefined) clearTimeout(timer)
    server.close(async () => { await running; store.close() })
  }
  process.once("SIGINT", stop)
  process.once("SIGTERM", stop)
  return { server, stop }
}

const process = (await builtin("process")).default
if ((import.meta as { url?: string }).url === (await builtin("url")).pathToFileURL(process.argv[1]).href)
  await start(process.env)
