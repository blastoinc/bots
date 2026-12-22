import type { SignupConfig } from "./signup.ts"
import { DurableObject } from "cloudflare:workers"
import { App, type Config } from "./app.ts"
import { MigrationEngine } from "./migrations.ts"
import { gate } from "./auth.ts"
import type { LicenseConfig } from "./licensing.ts"

interface Env extends Config, LicenseConfig, SignupConfig {
  BOTS: DurableObjectNamespace<BotsDO>
}

export class BotsDO extends DurableObject<Env> {
  private engine = new MigrationEngine(this.ctx.storage)
  private app = new App(this.ctx.storage.kv, this.env, at => this.ctx.storage.setAlarm(at), this.engine)

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(() => this.engine.boot())
  }

  async fetch(request: Request) {
    return await gate(request, this.ctx.storage.kv, fetch, this.env, task => this.ctx.waitUntil(task)) ?? this.app.fetch(request)
  }
  alarm() {
    return this.app.alarm()
  }
}

export default {
  fetch(request, env) {
    return env.BOTS.getByName("default").fetch(request)
  },
} satisfies ExportedHandler<Env>
