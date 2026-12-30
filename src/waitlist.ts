import { rule } from "./blasto-runtime.ts"
import { send, type EmailConfig } from "./email.ts"
import type { Language } from "./i18n/languages.ts"
import { translator, type Key } from "./i18n/messages.ts"

const waitlistPrefix = "waitlist/"
const maxBulk = 100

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

function whole(value: string | null) {
  const n = Number(value)
  return Number.isInteger(n) ? Math.min(Math.max(n, 0), 1e12) : 0
}

export function listWaitlist(db: SyncKvStorage, params: URLSearchParams) {
  const status = params.get("status")
  const rows = Array.from(db.list<WaitlistEntry>({ prefix: waitlistPrefix }), ([, row]) => row)
    .filter(row => !status || row.status === status)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  const total = rows.length
  const paginate = params.has("page") || params.has("limit") || params.has("offset")
  const { offset, ...page } = rule<{ offset: number, page: number, page_size: number, total_pages: number, has_next: boolean, has_prev: boolean }>(
    "waitlist-page", { total, paginate, has_offset: params.has("offset"),
      page: whole(params.get("page")), limit: whole(params.get("limit")), offset: whole(params.get("offset")) })
  return { requests: paginate ? rows.slice(offset, offset + page.page_size) : rows, total, ...page }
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

/** Answers the public waitlist routes, and nothing else. Blasto needs no request for access, so the body is never read or stored. */
export function waitlistClosed(method: string, path: string, locale: Language) {
  const answer = rule<{ status: number, error?: string, message?: Key } | null>("waitlist-answer", [method, path.slice(0, 64)])
  if (!answer) return
  const { status, error, message } = answer
  if (!message) return new Response(null, { status, headers: cors })
  return Response.json({ ok: false, api_version: "1", error, message: translator(locale)(message), locale },
    { status, headers: { "Cache-Control": "no-store", ...cors } })
}
