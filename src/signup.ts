import { address } from "./email.ts"
import { normalizeLanguage, type Language } from "./i18n/languages.ts"
import { translator } from "./i18n/messages.ts"

const api_version = "1"

let warnedOffline = false

export interface SignupConfig {
  ADMIN_API_URL?: string
  BLASTO_ADMIN_URL?: string
  BLASTO_INVITE_SERVICE_SECRET?: string
  BLASTO_INVITE_CODES?: string
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
}
const clean = (value: unknown) => typeof value === "string" ? value.trim() : ""

export function signup(env: SignupConfig, http: typeof fetch, locale: Language) {
  if (env.BLASTO_INVITE_CODES !== undefined && !warnedOffline) {
    warnedOffline = true
    console.warn("BLASTO_INVITE_CODES offline/CI override is active. Signup bypasses Blasto Admin redemption.")
  }
  const t = translator(locale)
  const failure = (status: number, error: string, message: string, headers = {}) =>
    Response.json({ ok: false, api_version, error, message, locale },
      { status, headers: { "Cache-Control": "no-store", ...headers } })

  async function submit(path: "invites/redeem" | "waitlist", payload: object) {
    const headers = path === "waitlist" ? cors : {}
    const unavailable = () => failure(503, "INVITE_SERVICE_UNAVAILABLE", t("signupUnavailable"))
    const requestHeaders = new Headers({ "Content-Type": "application/json", "Accept-Language": locale })
    if (path === "invites/redeem") {
      const secret = clean(env.BLASTO_INVITE_SERVICE_SECRET)
      if (!secret) return unavailable()
      requestHeaders.set("X-Blasto-Service-Secret", secret)
    }
    const base = env.ADMIN_API_URL || env.BLASTO_ADMIN_URL || "https://admin.blasto.dev"
    try {
      const res = await http(base.replace(/\/+$/, "") + "/api/v1/" + path, {
        method: "POST", redirect: "manual", body: JSON.stringify(payload),
        headers: requestHeaders,
      })
      if (path === "invites/redeem" && (res.status === 401 || res.status === 503)) return unavailable()
      const result = await res.json<{
        ok: boolean, error?: string, message?: string,
        data?: { redeemed?: boolean, request?: { id: string, status: string } }
      }>()
      if (res.status >= 400 && result.ok === false && typeof result.error === "string") {
        const retry = res.status === 429 && res.headers.get("Retry-After")
        return failure(res.status, result.error, result.message || t("signupUnavailable"),
          retry ? { ...headers, "Retry-After": retry } : headers)
      }
      if (res.status === 200 && result.ok === true) {
        if (path === "invites/redeem" && result.data?.redeemed === true) return
        const entry = result.data?.request
        if (path === "waitlist" && entry?.id && entry.status === "pending")
          return Response.json({ ok: true, api_version, data: { request: { id: entry.id, status: entry.status } } }, { headers })
      }
    } catch {
      // Network failures and non-JSON responses cannot authorize setup.
    }
    return failure(502, "ADMIN_UNAVAILABLE", t("signupUnavailable"), headers)
  }

  return {
    async redeem(value: unknown, username: string, email?: string) {
      const code = clean(value).toUpperCase()
      if (!code) return failure(400, "INVITE_REQUIRED", t("inviteRequired"))
      if (env.BLASTO_INVITE_CODES !== undefined) {
        const codes = env.BLASTO_INVITE_CODES.toUpperCase().split(",").map(clean)
        return codes.includes(code) ? undefined : failure(404, "INVITE_INVALID", t("inviteInvalid"))
      }
      return submit("invites/redeem", { code, email, username, product: "bots" })
    },
    async waitlist(req: Request) {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors })
      const d = await req.json<Record<string, unknown>>().catch(() => null)
      const name = clean(d?.name), email = address(d?.email)
      if (!d || !name || !email) return failure(400, "Invalid input.", t("waitlistInvalid"), cors)
      return submit("waitlist", {
        name, email, company: clean(d.company) || undefined, use_case: clean(d.use_case) || undefined,
        language: normalizeLanguage(d.language) || locale, source: clean(d.source) || "bots",
      })
    },
  }
}
