import { en } from "./i18n/messages.ts"
import { CoreError, callCore, coreRequest, type Result, type Settings } from "./core-connection.ts"

// The contract shared by core, bots and vibe. Only add optional fields within a version.
export const API_VERSION = "2026-12-22"
export const capabilities = {
  browser_control: true,
  browser_stream: true,
  human_takeover: true,
  bot_browser_sessions: true,
  worker_telemetry: true,
}

export type Controller = "human" | "ai"
export interface Viewport {
  width: number
  height: number
}
export type BrowserAction =
  | { action: "navigate"; url: string }
  | { action: "click"; x: number; y: number }
  | { action: "type"; text: string }
  | { action: "key"; key: string }
  | { action: "scroll"; dx: number; dy: number }
  | { action: "screenshot" | "dom_snapshot" | "back" | "forward" | "reload" }
export interface ActionLog {
  id: string
  actor: Controller
  action: BrowserAction["action"]
  detail: string
  created_at: string
}
export interface Session {
  id: string
  bot_id: string | null
  backend: "core" | "local"
  status: string
  url: string
  title: string
  controller: Controller
  viewport: Viewport
  actions: ActionLog[]
  created_at: string | null
}
export interface Stream extends Omit<Session, "id" | "bot_id" | "created_at"> {
  session_id: string
  frame: string | null
  view_token: string | null
}
export interface ActionResult {
  session: Session
  result: { frame?: string | null; dom?: string } | null
}
export interface NewSession {
  bot_id: string | null
  url: string
  viewport: Viewport
}
export interface CoreCapabilities {
  api_version: string | null
  capabilities: Record<string, unknown>
}
export type Raw = Record<string, any>

export const AI_KEY_PROVIDERS = ["openai", "anthropic", "xai", "gemini", "openrouter", "azure_openai"] as const
type KeyProvider = typeof AI_KEY_PROVIDERS[number]
export interface KeyStatus {
  ok: true
  scope: "user" | "global"
  provider: KeyProvider
  configured: boolean
  source: "user" | "global" | "none"
  hint: string | null
  global_configured: boolean
  user_override: boolean
}
const keyAliases = new Map<string, KeyProvider>([
  ["codex", "openai"], ["claude", "anthropic"], ["grok", "xai"], ["google", "gemini"], ["azure-openai", "azure_openai"],
])
function keyProvider(value: unknown) {
  if (typeof value !== "string") return
  const name = value.toLowerCase()
  return keyAliases.get(name) ?? AI_KEY_PROVIDERS.find(provider => provider === name)
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}
export const notFound = (what = "Route") => new ApiError(404, "not_found", what + " not found")
// Older cores answer unknown collection routes with one of these.
export const missingRoute = (e: unknown) => e instanceof ApiError && [404, 405, 501].includes(e.status)

const codes: Record<number, string> = { 401: "core_unauthorized", 403: "core_unauthorized", 404: "not_found", 409: "conflict" }
function coreError(e: unknown) {
  if (!(e instanceof CoreError))
    return new ApiError(502, "core_unreachable", "Blasto Core is unreachable or returned an invalid response.")
  const error = (e.body as Raw | null)?.error
  // A core credential failure must not look like the visitor's own session expiring.
  const relay = e.status === 501 || (e.status >= 400 && e.status < 500 && ![401, 403].includes(e.status))
  return new ApiError(
    relay ? e.status : 502,
    error?.code ?? codes[e.status] ?? "core_error",
    error?.message ?? (typeof error === "string" ? error : e.message),
  )
}

const image = (frame: unknown, mime = "image/jpeg") =>
  typeof frame !== "string" || !frame ? null : frame.startsWith("data:image/") ? frame : "data:" + mime + ";base64," + frame

function session(raw: Raw): Session {
  if (typeof raw.id !== "string") throw new ApiError(502, "invalid_response", "Blasto Core returned no browser session")
  return {
    id: raw.id,
    bot_id: raw.bot_id ?? null,
    backend: "core",
    status: raw.status ?? "active",
    url: raw.url ?? "about:blank",
    title: raw.title ?? "",
    controller: raw.controller === "human" ? "human" : "ai",
    viewport: raw.viewport ?? { width: 1280, height: 720 },
    actions: Array.isArray(raw.actions) ? raw.actions : [],
    created_at: raw.created_at ?? null,
  }
}

export function coreClient(s: Settings) {
  if (!s.core_url) return null
  // Accepts enveloped { ok, api_version, data } and flat responses.
  async function call(path: string, body?: object, method?: string): Promise<Raw> {
    const raw = await callCore<Raw | null>(s, path, body, 15000, method).catch((e) => {
      if (e instanceof CoreError && (e.safetyCode || (e.body as Raw | null)?.api_version === "v1")) throw e
      throw coreError(e)
    })
    if (raw?.ok === false)
      throw new ApiError(502, raw.error?.code ?? "core_error", raw.error?.message ?? "Blasto Core request failed")
    return raw?.data ?? raw ?? {}
  }
  const root = "/api/browser/sessions"
  const one = (raw: Raw) => session(raw.session ?? raw)
  const getSession = async (id: string) => one(await call(root + "/" + id))
  return {
    async aiKey(scope: KeyStatus["scope"], name: string, method: "GET" | "PUT" | "DELETE", key?: unknown): Promise<KeyStatus> {
      const provider = keyProvider(name)
      if (!provider) throw new ApiError(400, "invalidProvider", en.invalidProvider)
      const api_key = typeof key === "string" ? key.trim() : ""
      if (method === "PUT" && (!api_key || api_key.length > 8192 || /[\s\x00-\x1f\x7f]/.test(api_key)))
        throw new ApiError(400, "aiKeyInvalid", en.aiKeyInvalid)
      const unavailable = (status = 502) => new ApiError(status, "aiKeysUnavailable", en.aiKeysUnavailable)
      if (!s.core_token) throw unavailable(503)
      // Core errors can echo submitted credentials. Discard all upstream messages and bodies.
      const path = "/api/ai/keys/" + scope + "/" + provider
      const raw = await callCore<Raw | null>(s, path, method === "PUT" ? { api_key } : undefined, 15000, method).catch(e => {
        const status = e instanceof CoreError ? e.status : 502
        if (status === 403) throw new ApiError(403, "aiKeyDenied", en.aiKeyDenied)
        if (status === 400 && method === "PUT") throw new ApiError(400, "aiKeyInvalid", en.aiKeyInvalid)
        throw unavailable([404, 405, 501, 503].includes(status) ? 503 : 502)
      })
      const data = raw?.data ?? raw
      if (raw?.ok !== true || data?.ok === false || data?.scope !== scope || keyProvider(data.provider) !== provider ||
          typeof data.configured !== "boolean" || typeof data.global_configured !== "boolean" ||
          typeof data.user_override !== "boolean" || !["user", "global", "none"].includes(data.source))
        throw unavailable()
      const hint = data.configured && typeof data.hint === "string" && /^\*{4}[\w.+/=-]{4}$/.test(data.hint) &&
        !(api_key && data.hint.includes(api_key)) ? data.hint : null
      return {
        ok: true, scope, provider, configured: data.configured, source: data.source, hint,
        global_configured: data.global_configured, user_override: data.user_override,
      }
    },
    askHelp: (input: object) => call("/api/help/ask", input),
    async capabilities(): Promise<CoreCapabilities> {
      const raw = await call("/api/capabilities")
      return { api_version: raw.api_version ?? null, capabilities: raw.capabilities ?? {} }
    },
    async workers(): Promise<Raw[]> {
      const raw = await call("/api/workers")
      const list = Array.isArray(raw) ? raw : raw.workers
      return Array.isArray(list) ? list : []
    },
    async listSessions(): Promise<Session[]> {
      const raw = await call(root)
      const list = Array.isArray(raw) ? raw : raw.sessions
      return Array.isArray(list) ? list.map(session) : []
    },
    createSession: async (input: NewSession) => one(await call(root, input)),
    getSession,
    async deleteSession(id: string) {
      await call(root + "/" + id, undefined, "DELETE")
    },
    setController: async (id: string, controller: Controller) =>
      one(await call(root + "/" + id + "/control", { controller })),
    async act(id: string, actor: Controller, input: BrowserAction, guard?: Raw): Promise<ActionResult> {
      const raw = await call(root + "/" + id + "/action", { actor, ...input, ...guard })
      const result = raw.result ?? null
      return {
        session: raw.session ? session(raw.session) : await getSession(id),
        result: result?.frame ? { ...result, frame: image(result.frame, result.mime) } : result,
      }
    },
    async stream(id: string): Promise<Stream> {
      const raw = await call(root + "/" + id + "/stream")
      const { id: session_id, bot_id, created_at, ...rest } = session({ ...raw, id })
      return { ...rest, session_id, frame: image(raw.frame, raw.mime), view_token: raw.view_token ?? null }
    },
  }
}
export type Core = ReturnType<typeof coreClient>

export interface ScheduleRun {
  run_id: string
  schedule_id: string
  job_id: string | null
  status: "submitted" | "failed"
  started_at: string
  triggered_by: "schedule" | "manual"
  error?: string
}
export interface Schedule {
  id: string
  name: string
  project: string
  owner_user_id: string
  source: { kind: string, bot_id: string, workspace_id: string, conversation_id?: string }
  task: Raw
  trigger: Raw
  status: "active" | "paused"
  last_run: ScheduleRun | null
  next_run_at: string | null
}
export interface ScheduledJob extends Result {
  owner_user_id?: string
  schedule_id: string
  schedule_run_id: string
  source_context: Schedule["source"]
}

// Schedules and their jobs always name the user, even the installation owner. Never copy request headers.
export async function scheduleClient(s: Settings, user: string, surface?: string) {
  if (!s.core_url || !s.core_token || !/^[\w.@+-]{1,128}$/.test(user) || user.includes(".."))
    throw new ApiError(503, "scheduleUnavailable", en.scheduleUnavailable)
  async function request<T>(path: string, method = "GET", body?: object, query?: URLSearchParams): Promise<T> {
    const response = await coreRequest(s, path, body, 15000, method, query, surface, user)
    const raw = await response.json<Raw>()
    if (raw.ok === false) throw new CoreError(en.scheduleFailed, 502, null)
    return raw.data ?? raw
  }
  const remote = await request<CoreCapabilities>("/api/capabilities")
  if (remote.capabilities?.schedules !== true || remote.capabilities.schedules_api_version !== "v1")
    throw new ApiError(503, "scheduleUnavailable", en.scheduleUnavailable)
  const root = "/api/v1/schedules"
  const path = (id: string) => root + "/" + encodeURIComponent(id)
  type Single = { schedule: Schedule, run?: ScheduleRun }
  return {
    remote,
    list: (query: URLSearchParams) => request<{ schedules: Schedule[] }>(root, "GET", undefined, query),
    create: (body: object) => request<Single>(root, "POST", body),
    get: (id: string) => request<Single>(path(id)),
    patch: (id: string, body: object) => request<Single>(path(id), "PATCH", body),
    remove: (id: string) => request<{ deleted: boolean, id: string }>(path(id), "DELETE"),
    action: (id: string, action: "pause" | "resume" | "run") => request<Single>(path(id) + "/" + action, "POST", {}),
    runs: (id: string) => request<{ runs: ScheduleRun[] }>(path(id) + "/runs"),
    job: (id: string) => request<ScheduledJob>("/api/jobs/" + encodeURIComponent(id)),
  }
}
