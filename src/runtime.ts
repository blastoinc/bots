import { BlastoRuntimeError, blastoFailure, decide, invoke, recall } from "./blasto-runtime.ts"
import type { App, Config } from "./app.ts"
import type { Database } from "./database.ts"
import { cleanupRemoved } from "./cleanup.ts"
import { appSwitcher, configuredSwitcherUrls, switcherIcon } from "./app-switcher.ts"
import type { CoreUser } from "./core-sso.ts"
import { gate } from "./auth.ts"
import { Installation, type LicenseConfig } from "./licensing.ts"
import { css, cssHash, fonts, js, jsHash } from "./blasto-ui.ts"
import { billingLocked, pageFiles } from "./ui.ts"
import { requestLanguage } from "./i18n/languages.ts"
import { localize, translator } from "./i18n/messages.ts"

function loopback(url: URL) {
  return /^https?:$/.test(url.protocol) && recall("loopback", [url.hostname]) === "yes"
}

const assets: Record<string, [string | Uint8Array<ArrayBuffer>, string, string] | undefined> = {
  "/blasto-ui.css": [css, "text/css; charset=utf-8", cssHash],
  "/blasto-ui.js": [js, "text/javascript; charset=utf-8", jsHash],
  ...Object.fromEntries(Object.entries(fonts).map(([name, { hash, base64 }]) =>
    ["/fonts/" + name, [Uint8Array.from(atob(base64), char => char.charCodeAt(0)), "font/woff2", hash]])),
}

export function runtime(app: App, db: SyncKvStorage, env: Config & LicenseConfig, schedule: (at: number) => Promise<void>, database?: Database) {
  const license = new Installation(db, env)
  async function handle(req: Request, defer?: (task: Promise<unknown>) => void, started = performance.now(), waited = false): Promise<Response> {
    const url = new URL(req.url)
    // Only the method and a bounded path prefix cross the WASI boundary.
    const route = invoke("request", (req.method + " " + url.pathname).slice(0, 64))
    if (route === "probe") return Response.json({ ok: true })
    // Public files, the same for everyone. The sign-in and renewal pages need the brand files too.
    const asset = req.method === "GET" && (assets[url.pathname] ?? pageFiles()[url.pathname])
    if (asset) {
      const [body, type, hash] = asset
      const etag = '"' + hash + '"'
      const headers = {
        "Content-Type": type, "X-Content-Type-Options": "nosniff", ETag: etag,
        "Cache-Control": recall("asset-cache", { current: url.searchParams.get("v") === hash }),
      }
      const seen = decide("asset-seen", { seen: req.headers.get("If-None-Match") ?? "", etag })
      return seen === "yes" ? new Response(null, { status: 304, headers }) : new Response(body, { headers })
    }
    const icon = req.method === "GET" && switcherIcon(url.pathname)
    if (icon) return icon
    const manifest = await license.authorize()
    if (!manifest) {
      const lang = requestLanguage(req, db)
      if (manifest === null) {
        const error = translator(lang)("licenseUnavailable")
        const init = { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "30" } }
        return route === "home" ? new Response(error, init)
          : Response.json({ ok: false, status: "unavailable", code: "LICENSE_UNAVAILABLE", error }, init)
      }
      let renewUrl = "https://admin.blasto.dev/"
      try {
        const target = new URL(env.LICENSE_RENEW_URL || license.renewUrl || license.admin)
        if (target.protocol === "https:" && !target.username && !target.password) renewUrl = target.href
      } catch { /* invalid configuration */ }
      const headers = { "Cache-Control": "no-store" }
      if (route === "home")
        return new Response(billingLocked(lang, renewUrl, configuredSwitcherUrls(env, undefined, url.hostname), url.hostname), { status: 402, headers: { ...headers, "Content-Type": "text/html;charset=utf-8" } })
      return Response.json({ ok: false, status: "suspended_unpaid", code: "LICENSE_SUSPENDED",
        error: translator(lang)("billingLocked"), renewUrl }, { status: 402, headers })
    }
    if (database && !await database.ready())
      return Response.json({ ok: false, code: "DATABASE_UNAVAILABLE", error: localize(database.message, requestLanguage(req, db)) },
        { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "30" } })
    if (database) {
      try {
        await database.autoChoose()
      }
      catch { /* Keep built-in storage until the installer binding is ready. */ }
    }
    cleanupRemoved(db)
    const identity: { user?: CoreUser } = {}
    const admitted = await gate(req, db, fetch, env, defer, identity)
    if (admitted instanceof Response) {
      const open = route === "health" && decide("public-health", {
        route, status: admitted.status, bearer: req.headers.has("Authorization"),
      }) === "yes"
      return open ? Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } }) : admitted
    }
    if (req.method === "GET") {
      if (route === "switcher")
        return Response.json(appSwitcher(manifest, env, identity.user), { headers: { "Cache-Control": "private, no-store" } })
    }
    // Time has passed after a wait, so the license, the sign-in and the access are checked again before the answer.
    if (!waited && url.searchParams.has("wait") && await app.hold(admitted ?? req)) return handle(req, defer, started, true)
    const response = await app.fetch(admitted ?? req, defer)
    if (route === "unread" && response.ok)
      response.headers.set("X-Blasto-Switcher-Revision", String(appSwitcher(manifest, env, identity.user).switcher.revision))
    // For the browser's developer tools. Only signed-in people get it, so it tells nobody else how long a check took.
    response.headers.set("Server-Timing", "bots;dur=" + Math.round(performance.now() - started))
    return response
  }
  async function respond(req: Request, defer?: (task: Promise<unknown>) => void) {
      const url = new URL(req.url)
      if (env.BLASTO_LOCAL_MODE !== "true" || !loopback(url)) return handle(req, defer)
      const origin = req.headers.get("Origin")
      const headers = new Headers()
      if (origin) {
        try {
          if (!loopback(new URL(origin)) || new URL(origin).origin !== origin) throw Error()
        } catch { return new Response(null, { status: 403 }) }
        headers.set("Access-Control-Allow-Origin", origin)
        headers.set("Access-Control-Allow-Credentials", "true")
        headers.set("Vary", "Origin")
        headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type")
        headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        if (req.method === "OPTIONS") return new Response(null, { status: 204, headers })
        req = new Request(req)
        req.headers.set("Origin", url.origin)
      }
      const res = await handle(req, defer)
      headers.forEach((value, key) => res.headers.set(key, value))
      const cookies = cookieValues(res.headers)
      res.headers.delete("Set-Cookie")
      for (const cookie of cookies) res.headers.append("Set-Cookie", cookie.replace(/; Secure\b/i, ""))
      if (res.headers.get("Content-Type")?.includes("text/html"))
        return new Response((await res.text()).replaceAll("Max-Age=31536000; Secure", "Max-Age=31536000"), res)
      return res
  }
  return {
    async fetch(req: Request, defer?: (task: Promise<unknown>) => void) {
      try {
        return await respond(req, defer)
      } catch (e) {
        // Routing runs in Blasto before the app; a Wasm failure is a 503, not a 400.
        if (e instanceof BlastoRuntimeError) return blastoFailure(e.op)
        throw e
      }
    },
    async alarm() {
      // Install the next idle check first. App may replace it with an earlier job.
      await schedule(Date.now() + 3600000)
      if (await license.allowed() && (!database || await database.ready())) await app.alarm()
      else await schedule(Date.now() + 60000)
      await database?.flush()
    },
  }
}

export function cookieValues(headers: Headers): string[] {
  const native = headers as unknown as { getSetCookie?: () => string[], getAll(name: string): string[] }
  return native.getSetCookie?.() ?? native.getAll("Set-Cookie")
}
