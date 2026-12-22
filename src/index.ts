import { DurableObject } from "cloudflare:workers"
import { App, type Config } from "./app.ts"
import { html } from "./ui.ts"

interface Env extends Config {
  BOTS: DurableObjectNamespace<BotsDO>
}

export class BotsDO extends DurableObject<Env> {
  app = new App(this.ctx.storage.kv, this.env, (at) => this.ctx.storage.setAlarm(at))
  fetch(request: Request) {
    return this.app.fetch(request)
  }
  alarm() {
    return this.app.alarm()
  }
}

export default {
  fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === "/" && request.method === "GET")
      return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } })
    if (request.method !== "GET" && request.headers.has("Origin") && request.headers.get("Origin") !== url.origin)
      return new Response(null, { status: 403 })
    return env.BOTS.getByName("default").fetch(request)
  },
} satisfies ExportedHandler<Env>
