import { API_VERSION, type CoreCapabilities, type Raw } from "./core-client.ts"
import { coreRequest, callCore, coreRoute, CoreError, type Settings } from "./core-connection.ts"
import { catalogs, en, type Key } from "./i18n/messages.ts"
import type { Language } from "./i18n/languages.ts"
import { object } from "./system-context.ts"
import { BlastoRuntimeError, decide, invoke, recall, rule } from "./blasto-runtime.ts"

const base = "/api/trust"
type Flag = "risk_tiers" | "approvals" | "hard_caps" | "audit" | "undo" | "scoped_leases" |
  "secret_redaction" | "kill_switch" | "dry_run" | "circuit_breakers"
type Features = Partial<Record<Flag, boolean>> & { api_version: "v1", base: string }
type Risk = "read" | "write_reversible" | "high_risk"
export interface ActionContext { store_id?: string, org_id?: string, surface: string }
interface Task extends ActionContext { bot_id: string, task_id: string }

export function actionContext(req: Request, data: Raw, fallback = "web"): ActionContext {
  requireValid(data.dry_run === undefined || typeof data.dry_run === "boolean")
  const surface = decide("trust-surface", {
    header: req.headers.get("X-Blasto-Surface") ?? "", has_surface: data.surface != null, surface: typeof data.surface === "string" ? data.surface : "", fallback,
  })
  requireValid(surface)
  const context: ActionContext = { surface }
  for (const key of ["store_id", "org_id"] as const) {
    if (data[key] === undefined) continue
    requireValid(typeof data[key] === "string" && data[key].trim())
    context[key] = data[key]
  }
  return context
}

export function trustFeatures(remote?: CoreCapabilities | null): Features | undefined {
  const block = remote?.capabilities?.trust_guardrails
  if (!object(block)) return
  const { supported, flags } = rule<{ supported: boolean, flags: Flag[] }>("trust-features", {
    current: remote?.api_version === API_VERSION, api_version: String(block.api_version), base: String(block.base),
    enabled: Object.keys(block).filter(key => block[key] === true).slice(0, 1000),
  })
  if (!supported) return
  const features: Features = { api_version: "v1", base }
  for (const flag of flags) features[flag] = true
  return features
}

export async function discover(s: Settings) {
  if (!s.core_url) return
  try {
    const raw = await callCore<Raw>(s, "/api/capabilities", undefined, 5000)
    const remote = raw.data ?? raw
    const features = trustFeatures(remote)
    if (raw.ok === false || (remote.capabilities?.trust_guardrails && !features)) throw new TrustError(502, "unavailable")
    return features
  } catch (e) {
    if (e instanceof CoreError && !e.safetyCode && [404, 405, 501].includes(e.status)) return
    throw e instanceof CoreError ? e : new TrustError(502, "unavailable")
  }
}

export const riskTier = (action: string, requested?: Risk) => recall("trust-risk", [action, requested ?? ""]) as Risk

function trustMessage(code: string, details: Raw, lang: Language): string {
  if (code === "safety_blocked" && details.category === "S4" &&
      typeof details.safe_response === "string" && details.safe_response.trim())
    return details.safe_response
  const key = "trust_" + code
  return catalogs[lang][Object.hasOwn(en, key) ? key as Key : "trust_unavailable"]
}

class TrustError extends Error {
  constructor(readonly status: number, readonly code: string, readonly details: Raw = {}) {
    super(trustMessage(code, details, "en"))
  }
}

// Core Safety can respond before Core adds a version or evaluates a trust decision.
export function safetyFailure(e: unknown) {
  if (e instanceof TrustError && (e.code === "safety_blocked" || e.code === "safety_attestation_required")) return e
  if (!(e instanceof CoreError) || !e.safetyCode || !object(e.body)) return
  const { category, safe_response } = e.body
  return new TrustError(e.status, e.safetyCode, { category, safe_response })
}

export function trustFailure(e: unknown) {
  if (e instanceof TrustError) return e
  const safety = safetyFailure(e)
  if (safety) return safety
  if (e instanceof CoreError && object(e.body) && e.body.api_version === "v1" && typeof e.body.code === "string")
    return new TrustError(e.status, e.body.code, e.body)
}

const headers = { "Cache-Control": "no-store" }
function clean(value: unknown, ...tokens: string[]) {
  return JSON.parse(JSON.stringify(value, (key, v) => {
    if (/^(lease_token|authorization|api_key|password|access_token|refresh_token|private_key|secret|token)$/i.test(key)) return "[redacted]"
    if (typeof v === "string") {
      for (const token of tokens) if (token && (token.length >= 8 || v === token)) v = v.replaceAll(token, "[redacted]")
    }
    return v
  }))
}

export function trustResponse(e: TrustError, lang: Language, token: string, browser = false) {
  const { approval, alerts, headroom, frozen, metric, mfa } = e.details
  const message = trustMessage(e.code, e.details, lang)
  return Response.json(clean({
    ok: false, api_version: browser ? API_VERSION : "v1", code: e.code,
    error: browser ? { code: e.code, message } : message, approval, alerts, headroom, frozen, metric, mfa,
  }, token), { status: e.status, headers })
}

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new TrustError(400, "invalid_request")
}

function segment(encoded: string) {
  const id = decodeURIComponent(encoded)
  requireValid(id && id !== "." && id !== "..")
  return encodeURIComponent(id)
}

async function request(s: Settings, path: string, body?: Raw, method = body ? "POST" : "GET",
                       query?: URLSearchParams, surface = "worker"): Promise<Raw> {
  try {
    if (!s.core_token) throw new TrustError(401, "unauthorized")
    const res = await coreRequest(s, base + path, body, 15000, method, query, surface)
    if (path === "/audit/export" && query?.get("format") === "csv") {
      if (res.status !== 200 || !res.headers.get("Content-Type")?.startsWith("text/csv")) throw new TrustError(502, "unavailable")
      return { csv: res.body }
    }
    const result = await res.json<Raw>()
    if (res.status !== 200 || result?.api_version !== "v1" || result.ok !== true) throw new TrustError(502, "unavailable")
    return result
  } catch (e) {
    throw trustFailure(e) ?? new TrustError(502, "unavailable")
  }
}

// Values stay here. Blasto only needs to know what kind of value each field holds.
const state = (value: unknown) => value === undefined ? "missing" : typeof value !== "string" ? "other" : value.trim() ? "text" : "blank"
const short = (value: unknown) => typeof value === "string" ? value.slice(0, 64) : ""
function checkBody(route: string, body: Raw | undefined, params: URLSearchParams) {
  const caps = [body?.daily, body?.monthly].filter(x => x !== undefined)
  const { valid, risk_tier } = rule<{ valid: boolean, risk_tier: Risk }>("trust-body", {
    route, has_body: !!body, query: [...params.keys()], keys: Object.keys(body ?? {}),
    spoken: body?.spoken_confirmation === undefined ? "missing" : String(body.spoken_confirmation === true),
    reason: state(body?.reason), reason_length: typeof body?.reason === "string" ? body.reason.length : 0,
    scope: short(body?.scope), scope_id: state(body?.scope_id), bot_id: state(body?.bot_id),
    limits_ok: caps.every(x => object(x) && Object.entries(x).every(([metric, n]) => {
      const number = typeof n === "number" && Number.isFinite(n)
      return decide("trust-limit", {
        metric, number, value: number ? n : 0, whole: Number.isSafeInteger(n), cents: number && Number(n.toFixed(6)) === n,
      }) === "yes"
    })),
    action_state: state(body?.action), action: short(body?.action), risk: short(body?.risk_tier), risk_state: state(body?.risk_tier),
  })
  requireValid(valid)
  return risk_tier
}

export async function trustRoute(req: Request, s: Settings, lang: Language) {
  try {
    const url = new URL(req.url), method = req.method
    const parts = url.pathname.slice(base.length).split("/")
    const pattern = [...parts]
    if (parts.length === 4) {
      parts[2] = segment(parts[2])
      pattern[2] = ":id"
    }
    const route = method + " " + pattern.join("/")
    const { flag, fields } = rule<{ flag: Flag | "", fields: string }>("trust-route", [route])
    if (!flag) throw new TrustError(404, "not_found")
    const body = method === "GET" ? undefined : await req.json<Raw>()
    requireValid(body === undefined || object(body))
    const params = url.searchParams
    const { surface } = actionContext(req, body ?? {})
    const risk_tier = checkBody(route, body, params)
    if (body && fields.split(" ").includes("surface")) body.surface = surface
    if (body && flag === "dry_run") body.risk_tier = risk_tier
    const features = await discover(s)
    if (!features?.[flag]) throw new TrustError(404, "unavailable")
    const result = await request(s, parts.join("/"), body, method, params, surface)
    if (params.get("format") === "csv") return new Response(result.csv, { headers: {
      ...headers, "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="audit.csv"',
    } })
    return Response.json(clean(result, s.core_token), { headers })
  } catch (e) {
    if (e instanceof BlastoRuntimeError) throw e
    const failure = e instanceof SyntaxError || e instanceof URIError ? new TrustError(400, "invalid_request")
      : trustFailure(e) ?? new TrustError(502, "unavailable")
    return trustResponse(failure, lang, s.core_token)
  }
}

export type Downstream = "github.merge" | "connector.read" | "connector.invoke" | "vcs.review" | "message.send"
async function withLease<T>(s: Settings, task: Task, scope: string,
                            execute: (token: string) => Promise<T>) {
  const input = { ...task, scopes: [scope] }
  const { lease, lease_token } = await request(s, "/leases", { ...input, ttl_seconds: 300 }, "POST", undefined, task.surface)
  if (typeof lease?.id !== "string" || !lease.id || lease.id === "." || lease.id === ".." ||
      typeof lease_token !== "string" || !lease_token) throw new TrustError(403, "invalid_lease")
  try {
    const check = await request(s, "/leases/verify", { ...input, lease_token }, "POST", undefined, task.surface)
    if (check.valid !== true || check.lease?.id !== lease.id) throw new TrustError(403, "invalid_lease")
    return await execute(lease_token)
  } catch (e) {
    const failure = trustFailure(e)
    if (failure) throw new TrustError(failure.status, failure.code, clean(failure.details, lease_token))
    throw new TrustError(502, "unavailable")
  } finally {
    // Revocation is best effort. A lost response must never trigger another dispatch.
    await request(s, "/leases/" + encodeURIComponent(lease.id) + "/revoke", { surface: task.surface },
      "POST", undefined, task.surface).catch(() => {})
  }
}

export async function invokeConnector(s: Settings, id: string, d: Raw, context: ActionContext) {
  requireValid(typeof d.task_id === "string" && d.task_id.trim() && typeof d.action === "string" && d.action.trim() &&
    (d.payload === undefined || object(d.payload)))
  const task = { ...context, bot_id: d.bot_id, task_id: d.task_id }
  const path = "/api/connectors/custom/" + segment(id) + "/invoke"
  const body = { action: d.action, payload: d.payload ?? {} }
  const guard = { ...task, risk_tier: riskTier("connector.invoke"), usage: { tool_calls: 1, outbound_actions: 1 } }
  const features = await discover(s)
  if (!features?.scoped_leases || !features.secret_redaction) throw new TrustError(404, "unavailable")
  if (d.dry_run === true) return previewRoute(s, "connector.invoke", path, body, guard, features)
  return withLease(s, task, "connector:invoke", async token => {
    const value = clean(await callCore({ ...s, core_token: token }, path, {
      ...body, ...guard, approval_id: d.approval_id,
    }), token, s.core_token)
    return clean((await request(s, "/redact", { value })).value, token, s.core_token)
  })
}

export async function previewRoute(s: Settings, action: string, path: string, body: Raw, context: Raw, features?: Features) {
  if (!(features ?? await discover(s))?.dry_run) throw new TrustError(404, "unavailable")
  const surface = context.surface ?? "web"
  return clean(await request(s, "/dry-run", { action, risk_tier: riskTier(action), surface, ...context,
    payload: { method: "POST", path, body: { ...body, ...(s.core_project && { project: s.core_project }) } } },
    "POST", undefined, surface), s.core_token)
}

export function previewJob(s: Settings, bot_id: string, input: Raw, context: ActionContext) {
  const task_id = crypto.randomUUID()
  return previewRoute({ ...s, core_route: coreRoute(input) }, "jobs.submit", s.core_submit_path, { ...input, id: task_id }, { ...context, bot_id, task_id })
}

export interface PendingJob { id: string, body: Raw, task_id: string }
export async function submitJob(s: Settings, bot_id: string, body: Raw, markDispatch: () => void,
                                pending?: PendingJob, context: ActionContext = { surface: "worker" }) {
  // Read the names from the job itself, so its headers and body always agree.
  s = { ...s, core_route: coreRoute(body) }
  const features = await discover(s)
  if (pending) {
    if (!features?.approvals) throw new TrustError(409, "approval_invalid")
    const { approvals } = await request(s, "/approvals", undefined, "GET", new URLSearchParams({ bot: bot_id }), context.surface)
    const status = approvals.find((a: Raw) => a.id === pending.id)?.status
    if (status === "pending") return { pending }
    if (status !== "approved") throw new TrustError(409, "approval_invalid")
  }
  if (!features) {
    markDispatch()
    return { result: await callCore(s, s.core_submit_path, body) }
  }
  const task = { ...context, bot_id, task_id: pending?.task_id ?? crypto.randomUUID() }
  const send = (lease_token?: string) => {
    markDispatch()
    return callCore(s, s.core_submit_path, {
      ...body, id: task.task_id, ...task, risk_tier: riskTier("jobs.submit"), lease_token, approval_id: pending?.id,
    })
  }
  try {
    return { result: features.scoped_leases ? await withLease(s, task, "jobs:submit", send) : await send(),
      redact: features.secret_redaction }
  } catch (e) {
    const failure = trustFailure(e)
    if (!pending && features.approvals && failure?.code === "approval_required" &&
        failure.details.approval?.status === "pending" && typeof failure.details.approval.id === "string")
      return { pending: { id: failure.details.approval.id, body, task_id: task.task_id } }
    throw failure ?? e
  }
}

export async function redactJob<T>(s: Settings, value: T): Promise<T> {
  const redacted = await request(s, "/redact", { value })
  if (!object(redacted.value)) throw new TrustError(502, "unavailable")
  return clean(redacted.value, s.core_token)
}

function requireAllow(result: Raw) {
  const { allow, status, code } = rule<{ allow: boolean, status: number, code: string }>("trust-decision",
    [String(result.decision), result.code == null ? "" : String(result.code)])
  if (!allow) throw new TrustError(status, code, result)
}

// Only downstream effects use commit. Core routes reserve their own usage.
export async function guardDownstream(s: Settings, action: Downstream, payload: Raw, data: Raw, context: ActionContext) {
  const { approval_id, bot_id, task_id } = data
  const dryRun = data.dry_run === true
  const features = await discover(s)
  if (!features) {
    if (dryRun) throw new TrustError(404, "unavailable")
    if (approval_id) throw new TrustError(409, "approval_invalid")
    return
  }
  requireValid(data.risk_tier === undefined || ["read", "write_reversible", "high_risk"].includes(data.risk_tier))
  const risk_tier = riskTier(action, data.risk_tier)
  const task = bot_id ? { ...context, bot_id, task_id } : undefined
  if (task) requireValid(typeof task_id === "string" && task_id.trim())
  const input = { action, payload, risk_tier, ...(task ?? context),
    usage: risk_tier === "read" ? { tool_calls: 1 } : { tool_calls: 1, outbound_actions: 1 } }
  if (dryRun) {
    if (!features.dry_run) throw new TrustError(404, "unavailable")
    return clean(await request(s, "/dry-run", input, "POST", undefined, context.surface), s.core_token)
  }
  if (!approval_id && features.approvals) {
    const decision = await request(s, "/evaluate", input, "POST", undefined, context.surface)
    requireAllow(decision)
  }
  async function commit(lease_token?: string) {
    const result = await request(s, "/actions/commit", { ...input, approval_id, lease_token }, "POST", undefined, context.surface)
    requireAllow(result)
    if (typeof result.audit_id !== "string" || !result.audit_id) throw new TrustError(502, "unavailable")
  }
  if (task && features.scoped_leases) await withLease(s, task, invoke("trust-scope", action), commit)
  else await commit()
}
