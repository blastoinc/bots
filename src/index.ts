import type { SignupConfig } from "./signup.ts"
import { DurableObject } from "cloudflare:workers"
import { App, type Config } from "./app.ts"
import { Database, type DatabaseConfig } from "./database.ts"
import { MigrationEngine } from "./migrations.ts"
import { runtime } from "./runtime.ts"
import type { LicenseConfig } from "./licensing.ts"

interface Env extends Config, LicenseConfig, SignupConfig, DatabaseConfig {
  BOTS: DurableObjectNamespace<BotsDO>
}

export class BotsDO extends DurableObject<Env> {
  private schedule = (at: number) => this.ctx.storage.setAlarm(at)
  private database = new Database(this.ctx.storage.kv, this.env, async at => {
    const alarm = await this.ctx.storage.getAlarm()
    if (alarm === null || alarm > at) await this.schedule(at)
  })
  private engine = new MigrationEngine({
    sql: this.ctx.storage.sql, kv: this.database.kv,
    transactionSync: fn => this.ctx.storage.transactionSync(fn), sync: () => this.ctx.storage.sync(),
  })
  private app = new App(this.database.kv, this.env, this.schedule, this.engine, this.database)
  private service = runtime(this.app, this.database.kv, this.env, this.schedule, this.database)

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      await this.engine.boot()
      if (await ctx.storage.getAlarm() === null) await ctx.storage.setAlarm(Date.now() + 3600000)
    })
  }

  async fetch(request: Request) {
    return this.service.fetch(request, task => this.ctx.waitUntil(task))
  }
  alarm() {
    return this.service.alarm()
  }
}

export default {
  async fetch(request, env) {
    const started = performance.now()
    const answer = await env.BOTS.getByName("default").fetch(request)
    if (!answer.headers.has("Server-Timing")) return answer
    // The same time seen from the data center near the browser. The difference shows how far away the installation is.
    const timed = new Response(answer.body, answer)
    timed.headers.append("Server-Timing", "worker;dur=" + Math.round(performance.now() - started))
    return timed
  },
} satisfies ExportedHandler<Env>
