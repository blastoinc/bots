import { decide } from "./blasto-runtime.ts"
import type { Key } from "./i18n/messages.ts"

export interface TurnstileConfig {
  TURNSTILE_SITE_KEY?: string
  TURNSTILE_SECRET_KEY?: string
  TURNSTILE_REQUIRED?: string
}

const siteverify = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
const clean = (value: unknown) => typeof value === "string" ? value.trim() : ""

export function turnstileSiteKey(env: TurnstileConfig) {
  return clean(env.TURNSTILE_SITE_KEY)
}

export function turnstileMode(env: TurnstileConfig): "off" | "on" | "closed" {
  return decide("turnstile-mode", {
    site: !!turnstileSiteKey(env), secret: !!clean(env.TURNSTILE_SECRET_KEY), required: env.TURNSTILE_REQUIRED === "true",
  }) as "off" | "on" | "closed"
}

export function clientIp(req: Request) {
  return clean(req.headers.get("CF-Connecting-IP"))
    || clean(req.headers.get("X-Forwarded-For")?.split(",")[0])
    || "local"
}

export async function verifyTurnstile(
  token: unknown, env: TurnstileConfig, ip: string, expectedAction: string, hostname: string, http: typeof fetch = fetch,
) {
  const secret = clean(env.TURNSTILE_SECRET_KEY)
  const response = clean(token)
  if (!secret || !response || response.length > 2048 || !hostname) return false
  try {
    const result = await http(siteverify, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ secret, response, remoteip: ip }),
    })
    if (!result.ok) return false
    const data = await result.json<{ success?: boolean, hostname?: string, action?: string }>()
    return decide("turnstile-result", {
      success: data.success === true, hostname: String(data.hostname), action: String(data.action),
      expected_hostname: hostname, expected_action: expectedAction,
    }) === "yes"
  } catch {
    return false
  }
}

export async function requireTurnstile(
  req: Request, env: TurnstileConfig, http: typeof fetch, expectedAction: string,
  t: (key: Key) => string, headers: Record<string, string> = {},
) {
  const mode = turnstileMode(env)
  if (mode === "off") return
  const fail = (error: string, status: number) =>
    Response.json({ error }, { status, headers: { "Cache-Control": "no-store", ...headers } })
  if (mode === "closed") return fail(t("turnstileFailed"), 403)
  const body = await req.clone().json<Record<string, unknown>>().catch(() => null)
  const token = body?.["cf-turnstile-response"]
  if (typeof token !== "string" || !token.trim()) return fail(t("turnstileRequired"), 400)
  if (!await verifyTurnstile(token, env, clientIp(req), expectedAction, new URL(req.url).hostname, http))
    return fail(t("turnstileFailed"), 403)
}
