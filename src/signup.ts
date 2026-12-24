import { address, send, type EmailConfig } from "./email.ts"
import { normalizeLanguage, type Language } from "./i18n/languages.ts"
import { translator } from "./i18n/messages.ts"

const api_version = "1"
const waitlistPrefix = "waitlist/"
const defaultPageSize = 20
const maxPageSize = 100
const maxBulk = 100

let warnedOffline = false

export interface SignupConfig {
  ADMIN_API_URL?: string
  BLASTO_ADMIN_URL?: string
  BLASTO_INVITE_SERVICE_SECRET?: string
  BLASTO_INVITE_CODES?: string
}

export type WaitlistStatus = "pending" | "approved"
export type EmailDelivery = "sent" | "skipped" | "error"

export interface WaitlistEntry {
  id: string
  name: string
  email: string
  company: string
  use_case: string
  language: Language
  source: string
  status: WaitlistStatus
  created_at: string
  updated_at: string
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
}
const clean = (value: unknown) => typeof value === "string" ? value.trim() : ""
const waitlistKey = (id: string) => waitlistPrefix + id
const emailKey = (email: string) => "waitlist-email/" + email

function pageNumber(value: string | null, fallback: number) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : fallback
}

export function rememberWaitlist(db: SyncKvStorage, input: {
  id: string, name: string, email: string, company?: string, use_case?: string, language?: unknown, source?: string
}) {
  const now = new Date().toISOString()
  const previousId = db.get<string>(emailKey(input.email))
  const previous = previousId ? db.get<WaitlistEntry>(waitlistKey(previousId)) : undefined
  const pending = previous?.status === "pending"
  if (pending && previous.id !== input.id) db.delete(waitlistKey(previous.id))
  const entry: WaitlistEntry = {
    id: input.id,
    name: input.name,
    email: input.email,
    company: input.company ?? previous?.company ?? "",
    use_case: input.use_case ?? previous?.use_case ?? "",
    language: normalizeLanguage(input.language) ?? previous?.language ?? "en",
    source: input.source ?? previous?.source ?? "bots",
    status: "pending",
    created_at: pending ? previous.created_at : now,
    updated_at: now,
  }
  db.put(waitlistKey(entry.id), entry)
  db.put(emailKey(entry.email), entry.id)
  return entry
}

export function listWaitlist(db: SyncKvStorage, params: URLSearchParams) {
  const status = params.get("status")
  const rows = Array.from(db.list<WaitlistEntry>({ prefix: waitlistPrefix }), ([, row]) => row)
    .filter(row => !status || row.status === status)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  const total = rows.length
  const paginate = params.has("page") || params.has("limit") || params.has("offset")
  const page_size = paginate ? Math.min(maxPageSize, pageNumber(params.get("limit"), defaultPageSize)) : Math.max(total, 1)
  const offset = params.has("offset")
    ? Math.max(0, Number.isInteger(Number(params.get("offset"))) ? Number(params.get("offset")) : 0)
    : (pageNumber(params.get("page"), 1) - 1) * page_size
  const page = Math.floor(offset / page_size) + 1
  const requests = paginate ? rows.slice(offset, offset + page_size) : rows
  const total_pages = Math.max(1, Math.ceil(total / page_size) || 1)
  return {
    requests, total, page, page_size, total_pages,
    has_next: paginate ? offset + page_size < total : false,
    has_prev: paginate ? offset > 0 && total > 0 : false,
  }
}

async function deliverApproval(env: EmailConfig, entry: WaitlistEntry, origin: string): Promise<EmailDelivery> {
  try {
    const t = translator(entry.language === "es" ? "es" : "en")
    const result = await send(env, entry.email, "waitlist_approved", t("waitlistApprovedEmail", { url: origin }))
    return result === "sent" ? "sent" : result === "failed" ? "error" : "skipped"
  } catch {
    return "error"
  }
}

export async function approveWaitlist(
  db: SyncKvStorage, env: EmailConfig, id: string, origin: string,
): Promise<{ request: WaitlistEntry, email: EmailDelivery } | { skipped: true, request?: WaitlistEntry } | undefined> {
  const request = db.get<WaitlistEntry>(waitlistKey(id))
  if (!request) return
  if (request.status !== "pending") return { skipped: true, request }
  request.status = "approved"
  request.updated_at = new Date().toISOString()
  db.put(waitlistKey(id), request)
  return { request, email: await deliverApproval(env, request, origin) }
}

export async function approveWaitlistBulk(
  db: SyncKvStorage, env: EmailConfig, ids: unknown, origin: string,
) {
  const approved: string[] = []
  const skipped: string[] = []
  const failed: string[] = []
  let emails_sent = 0
  let email_errors = 0
  if (!Array.isArray(ids) || !ids.length || ids.length > maxBulk) return
  const seen = new Set<string>()
  for (const value of ids) {
    const id = clean(value)
    if (!id || seen.has(id)) {
      if (id) skipped.push(id)
      else failed.push(String(value ?? ""))
      continue
    }
    seen.add(id)
    const result = await approveWaitlist(db, env, id, origin)
    if (!result) failed.push(id)
    else if ("skipped" in result) skipped.push(id)
    else {
      approved.push(id)
      if (result.email === "sent") emails_sent++
      if (result.email === "error") email_errors++
    }
  }
  return { approved, skipped, failed, emails_sent, email_errors }
}

export function signup(env: SignupConfig, http: typeof fetch, locale: Language, db?: SyncKvStorage) {
  if (env.BLASTO_INVITE_CODES !== undefined && !warnedOffline) {
    warnedOffline = true
    console.warn("BLASTO_INVITE_CODES offline/CI override is active. Signup bypasses Blasto Admin redemption.")
  }
  const t = translator(locale)
  const failure = (status: number, error: string, message: string, headers = {}) =>
    Response.json({ ok: false, api_version, error, message, locale },
      { status, headers: { "Cache-Control": "no-store", ...headers } })

  async function submit(path: "invites/redeem" | "waitlist", payload: {
    name?: string, email?: string, company?: string, use_case?: string, language?: Language, source?: string
    code?: string, username?: string, product?: string
  }) {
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
        if (path === "waitlist" && entry?.id && entry.status === "pending") {
          if (db && payload.name && payload.email)
            rememberWaitlist(db, {
              id: entry.id, name: payload.name, email: payload.email, company: payload.company,
              use_case: payload.use_case, language: payload.language, source: payload.source,
            })
          return Response.json({ ok: true, api_version, data: { request: { id: entry.id, status: entry.status } } }, { headers })
        }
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
