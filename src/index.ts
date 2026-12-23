import type { SignupConfig } from "./signup.ts"
import { DurableObject } from "cloudflare:workers"
import { App, type Config } from "./app.ts"
import { MigrationEngine } from "./migrations.ts"
import { runtime } from "./runtime.ts"
import type { LicenseConfig } from "./licensing.ts"

interface Env extends Config, LicenseConfig, SignupConfig {
  BOTS: DurableObjectNamespace<BotsDO>
}

export class BotsDO extends DurableObject<Env> {
  private engine = new MigrationEngine(this.ctx.storage)
  private app = new App(this.ctx.storage.kv, this.env, at => this.ctx.storage.setAlarm(at), this.engine)
  private service = runtime(this.app, this.ctx.storage.kv, this.env, at => this.ctx.storage.setAlarm(at))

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
  fetch(request, env) {
    return env.BOTS.getByName("default").fetch(request)
  },
} satisfies ExportedHandler<Env>
