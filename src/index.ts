import { DurableObject } from "cloudflare:workers"
import { App, type Config } from "./app.ts"
import { gate } from "./auth.ts"
import type { LicenseConfig } from "./licensing.ts"

interface Env extends Config, LicenseConfig {
  BOTS: DurableObjectNamespace<BotsDO>
}

export class BotsDO extends DurableObject<Env> {
  app = new App(this.ctx.storage.kv, this.env, (at) => this.ctx.storage.setAlarm(at))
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
