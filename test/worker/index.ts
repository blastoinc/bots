import { DurableObject } from "cloudflare:workers"
import { Database, standard, type DatabaseConfig, type Provider } from "../../src/database.ts"

interface Env extends DatabaseConfig { TEST: DurableObjectNamespace<TestDO> }

export class TestDO extends DurableObject<Env> {
  async fetch(request: Request) {
    const { provider, value, pinned } = await request.json<{ provider: Provider, value?: unknown, pinned?: boolean }>()
    const env = { ...this.env, ...(pinned && { DATABASE_PROVIDER: provider }) }
    const database = new Database(this.ctx.storage.kv, env, at => this.ctx.storage.setAlarm(at))
    const ready = await database.ready()
    if (value !== undefined) {
      database.kv.put("team", value)
      database.kv.put("chunk", new Uint8Array(100000).fill(200))
      await database.select(standard(provider))
    }
    await database.flush()
    const chunk = database.kv.get<Uint8Array>("chunk")
    return Response.json({
      ready, team: database.kv.get("team"), binary: chunk instanceof Uint8Array && chunk.length === 100000 && chunk[99999] === 200,
      ...database.status(),
    })
  }
  async alarm() {}
}

export default {
  fetch: (request, env) => env.TEST.getByName(new URL(request.url).pathname).fetch(request),
} satisfies ExportedHandler<Env>
