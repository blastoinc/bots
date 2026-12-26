import { en, translator } from "./i18n/messages.ts"
import type { SpeedMode } from "./models.ts"
import { decide, recall } from "./blasto-runtime.ts"

export const defaults = {
  vibe_url: "",
  vibe_token: "",
  core_url: "",
  core_token: "",
  core_project: "",
  core_submit_path: "/api/tasks/submit",
  max_hops: 5,
  poll_timeout_s: 180,
  default_model: "auto",
  default_provider: "",
  voice_model: "auto",
  push_webhook_url: "",
}
type VibeSettings = "vibe_url" | "vibe_token"
export type Settings = Omit<typeof defaults, VibeSettings> & Partial<Pick<typeof defaults, VibeSettings>> & {
  speed_mode?: SpeedMode
  // Resolved at runtime, never saved or returned to clients.
  core_user_id?: string
  core_binding?: Fetcher
  core_route?: CoreRoute
}

/** The provider and model named in the headers of a Core request. */
export interface CoreRoute {
  provider?: string
  model?: string
}

export interface Result {
  model?: string
  task_ids?: string[]
  status?: string
  report?: string
  human_question?: string | import("./worksheets.ts").HumanQuestion
  error?: string
  events?: { type?: unknown, timestamp?: unknown, summary?: unknown }[]
  resolved?: CoreRoute | null
  result_provider?: string | null
  result_model?: string | null
}

const text = (value: unknown) => typeof value === "string" ? value : ""
/** Names what a job asked for, or what Core reports that it runs. */
export function coreRoute(asked: CoreRoute = {}, job: Result = {}): CoreRoute {
  return JSON.parse(recall("core-route", {
    provider: text(asked.provider), model: text(asked.model),
    resolved_provider: text(job.resolved?.provider), resolved_model: text(job.resolved?.model),
    result_provider: text(job.result_provider), result_model: text(job.result_model),
  }))
}

export class CoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message)
  }

  get safetyCode() {
    const code = (this.body as { code?: unknown } | null)?.code
    if (code === "safety_blocked" || code === "safety_attestation_required") return code
  }
}

export function fetchWithBinding(binding: Fetcher | undefined, url: URL | string, init: RequestInit<RequestInitCfProperties>) {
  // A failed binding call may already have reached Core. Never replay it over the public URL.
  return binding ? binding.fetch(new Request(url.toString(), init)) : fetch(url, init)
}

export async function callCore<T = Result>(s: Settings, path: string, body?: unknown, timeout = 15000, method = body ? "POST" : "GET") {
  const res = await coreRequest(s, path, body, timeout, method)
  if (res.status === 204) return {} as T
  return res.json<T>()
}

export async function coreRequest(s: Settings, path: string, body: unknown, timeout: number, method: string,
                                  query?: URLSearchParams, surface = "bots", user = s.core_user_id) {
  if (!s.core_url) throw Error(en.offline)
  const url = new URL(s.core_url)
  url.pathname = url.pathname.replace(/\/$/, "") + path
  if (s.core_project) url.searchParams.set("project", s.core_project)
  if (query) for (const [key, value] of query) url.searchParams.set(key, value)
  const { provider, model } = s.core_route ?? {}
  const res = await fetchWithBinding(s.core_binding, url, {
    method,
    redirect: "manual",
    headers: { Authorization: "Bearer " + s.core_token, "Content-Type": "application/json",
      "X-Blasto-Surface": surface, ...(user && { "X-Blasto-User-Id": user }),
      ...(provider && { "X-Blasto-Provider": provider }), ...(model && { "X-Blasto-Model": model }) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  })
  if (!res.ok) {
    const message = [401, 403].includes(res.status)
      ? en.badToken
      : translator("en")("http", { status: res.status })
    throw new CoreError(message, res.status, await res.json().catch(() => null))
  }
  return res
}

const walkthroughState = "/api/state"
const walkthroughProgress = "/api/setup/walkthrough/progress"

/** Records this backend with Core setup. Failures stay silent so startup and login keep working. */
export async function acknowledgeWalkthrough(s: Settings) {
  if (!s.core_url || !s.core_token) return false
  try {
    await callCore(s, walkthroughState, undefined, 5000)
    await callCore(s, walkthroughProgress, { client: "bots" }, 5000)
    return true
  } catch {
    return false
  }
}

export function answer(job: Result) {
  const question = typeof job.human_question === "string" ? job.human_question : job.human_question?.question
  const detail = [question, job.error].filter(Boolean).join(" ")
  const next = decide("job-answer", {
    status: job.status ?? "",
    detail,
    has_report: !!job.report?.trim(),
    has_question: !!question,
  })
  if (next === "wait") return null
  if (next === "report") return job.report!
  if (next === "noreport") throw Error(en.noReport)
  if (next === "question") throw Error(question)
  throw Error(next === "auth" ? en.noteAuth : en.noteWorker)
}
