import { API_VERSION, type CoreCapabilities, type Raw } from "./core-client.ts"
import { coreRequest, callCore, CoreError, type Settings } from "./core-connection.ts"
import { catalogs, en, type Key } from "./i18n/messages.ts"
import type { Language } from "./i18n/languages.ts"
import { object } from "./system-context.ts"

const base = "/api/trust"
const flags = ["risk_tiers", "approvals", "hard_caps", "audit", "undo", "scoped_leases",
  "secret_redaction", "kill_switch", "dry_run", "circuit_breakers"] as const
type Flag = typeof flags[number]
type Features = Partial<Record<Flag, boolean>> & { api_version: "v1", base: string }
type Risk = "read" | "write_reversible" | "high_risk"
export interface ActionContext { store_id?: string, org_id?: string, surface: string }
interface Task extends ActionContext { bot_id: string, task_id: string }
const surfaces = ["api", "web", "desktop", "mobile", "admin", "carplay", "worker", "pulse", "vibe"]

export function actionContext(req: Request, data: Raw, fallback = "web"): ActionContext {
  requireValid(data.dry_run === undefined || typeof data.dry_run === "boolean")
  const source = req.headers.get("X-Blasto-Surface")
  const surface = source === "carplay" ? source : data.surface ?? source ?? fallback
  requireValid(surfaces.includes(surface))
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
  if (remote?.api_version !== API_VERSION || !object(block) || block.api_version !== "v1" || block.base !== base) return
  const features: Features = { api_version: "v1", base }
  for (const flag of flags) if (block[flag] === true) features[flag] = true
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

const reads = new Set(["email.read", "calendar.read", "payments.read", "files.read", "contacts.read",
  "tasks.read", "jobs.read", "connector.read", "model.infer"])
const writes = new Set(["email.draft", "calendar.write", "tasks.write", "jobs.submit", "jobs.run",
  "jobs.append", "jobs.pause", "jobs.resume", "caps.update", "leases.issue", "connector.write"])
export function riskTier(action: string, requested?: Risk): Risk {
  if (requested === "high_risk") return requested
  if (reads.has(action)) return requested === "write_reversible" ? requested : "read"
  return writes.has(action) ? "write_reversible" : "high_risk"
}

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

const auditQuery = "actor bot tenant action risk_tier surface from to q limit"
const routes: Record<string, [Flag, string]> = {
  "GET /approvals": ["approvals", "status bot user risk_tier"],
  "POST /approvals/:id/approve": ["approvals", "reason surface spoken_confirmation"],
  "POST /approvals/:id/deny": ["approvals", "reason surface"],
  "GET /caps": ["hard_caps", ""],
  "PUT /caps": ["hard_caps", "scope bot_id daily monthly"],
  "GET /usage": ["hard_caps", "bot_id"],
  "GET /audit": ["audit", auditQuery],
  "GET /audit/export": ["audit", auditQuery + " format"],
  "POST /audit/:id/undo": ["undo", "reason surface"],
  "POST /redact": ["secret_redaction", "value"],
  "GET /kill-switch": ["kill_switch", ""],
  "POST /kill-switch/pause": ["kill_switch", "scope scope_id reason surface"],
  "POST /kill-switch/resume": ["kill_switch", "scope scope_id reason surface"],
  "GET /breakers": ["circuit_breakers", ""],
  "POST /breakers/:id/reset": ["circuit_breakers", "reason surface"],
  "POST /dry-run": ["dry_run", "action payload risk_tier bot_id task_id store_id org_id surface usage"],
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
    const route = routes[method + " " + pattern.join("/")]
    if (!route) throw new TrustError(404, "not_found")
    const [flag, keys] = route
    const body = method === "GET" ? undefined : await req.json<Raw>()
    requireValid(body === undefined || object(body))
    const params = url.searchParams
    const fields = keys.split(" ")
    requireValid([...params.keys()].every(k => !body && fields.includes(k)))
    const { surface } = actionContext(req, body ?? {})
    if (body) {
      requireValid(Object.keys(body).every(k => fields.includes(k)))
      if (fields.includes("surface")) body.surface = surface
      if (body.spoken_confirmation !== undefined) requireValid(body.spoken_confirmation === true)
      if (body.reason !== undefined) requireValid(typeof body.reason === "string" && body.reason.length <= 1000)
      if (parts[3] === "reset" || parts.join("/") === "/kill-switch/resume") requireValid(body.reason?.trim())
      if (flag === "kill_switch") {
        requireValid(["bot", "store", "org", "user", "tenant", "global"].includes(body.scope))
        requireValid(["bot", "store", "org"].includes(body.scope)
          ? typeof body.scope_id === "string" && body.scope_id.trim() : body.scope_id === undefined)
      }
      if (flag === "hard_caps") {
        requireValid(["bot", "user", "tenant"].includes(body.scope))
        requireValid(body.scope === "bot" ? typeof body.bot_id === "string" && body.bot_id.trim() : body.bot_id === undefined)
        for (const limits of [body.daily, body.monthly]) {
          if (limits === undefined) continue
          requireValid(object(limits))
          for (const [metric, n] of Object.entries(limits)) {
            requireValid(typeof n === "number" && n >= 0 && Number.isFinite(n) && (metric === "spend_usd"
              ? Number(n.toFixed(6)) === n : ["tool_calls", "tokens", "outbound_actions"].includes(metric) && Number.isSafeInteger(n)))
          }
        }
      }
      if (flag === "dry_run") {
        requireValid(typeof body.action === "string" && body.action.trim() &&
          (body.risk_tier === undefined || ["read", "write_reversible", "high_risk"].includes(body.risk_tier)))
        body.risk_tier = riskTier(body.action, body.risk_tier)
      }
    }
    const features = await discover(s)
    if (!features?.[flag]) throw new TrustError(404, "unavailable")
    const result = await request(s, parts.join("/"), body, method, params, surface)
    if (params.get("format") === "csv") return new Response(result.csv, { headers: {
      ...headers, "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="audit.csv"',
    } })
    return Response.json(clean(result, s.core_token), { headers })
  } catch (e) {
    const failure = e instanceof SyntaxError || e instanceof URIError ? new TrustError(400, "invalid_request")
      : trustFailure(e) ?? new TrustError(502, "unavailable")
    return trustResponse(failure, lang, s.core_token)
  }
}

const scopes = {
  "github.merge": "github:merge", "connector.read": "connector:read", "connector.invoke": "connector:invoke",
  "vcs.review": "vcs:review", "message.send": "message:send",
} as const
async function withLease<T>(s: Settings, task: Task, scope: "jobs:submit" | typeof scopes[keyof typeof scopes],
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
  return previewRoute(s, "jobs.submit", s.core_submit_path, { ...input, id: task_id }, { ...context, bot_id, task_id })
}

export interface PendingJob { id: string, body: Raw, task_id: string }
export async function submitJob(s: Settings, bot_id: string, body: Raw, markDispatch: () => void,
                                pending?: PendingJob, context: ActionContext = { surface: "worker" }) {
  const features = await discover(s)
  if (pending) {
    if (!features?.approvals) throw new TrustError(409, "approval_invalid")
    const { approvals } = await request(s, "/approvals", undefined, "GET", new URLSearchParams({ bot: bot_id }), context.surface)
    const status = approvals.find((a: Raw) => a.id === pending.id)?.status
    if (status === "pending") return { pending }
    if (status !== "approved") throw new TrustError(409, "approval_invalid")
  }
  if (!features) return { result: await callCore(s, s.core_submit_path, body) }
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
  if (result.decision === "allow") return
  const code = result.code ?? (result.decision === "approval_required" ? "approval_required" : "unavailable")
  const status = code === "cap_exceeded" ? 429 : code === "carplay_forbidden" || code === "forbidden" ? 403 : 409
  throw new TrustError(status, code, result)
}

// Only downstream effects use commit. Core routes reserve their own usage.
export async function guardDownstream(s: Settings, action: keyof typeof scopes, payload: Raw, data: Raw, context: ActionContext) {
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
  if (task && features.scoped_leases) await withLease(s, task, scopes[action], commit)
  else await commit()
}
