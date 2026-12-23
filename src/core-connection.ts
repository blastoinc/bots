import { en, translator } from "./i18n/messages.ts"

export const defaults = {
  vibe_url: "",
  vibe_token: "",
  core_url: "",
  core_token: "",
  core_project: "",
  core_submit_path: "/api/tasks/submit",
  max_hops: 5,
  poll_timeout_s: 180,
  voice_model: "auto",
  push_webhook_url: "",
}
type VibeSettings = "vibe_url" | "vibe_token"
export type Settings = Omit<typeof defaults, VibeSettings> & Partial<Pick<typeof defaults, VibeSettings>> & {
  // Core user for a tenant workspace. Derived per request, never saved.
  core_user_id?: string
}

export interface Result {
  model?: string
  task_ids?: string[]
  status?: string
  report?: string
  human_question?: string | import("./worksheets.ts").HumanQuestion
  error?: string
}

export class CoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message)
  }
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
  const res = await fetch(url, {
    method,
    redirect: "manual",
    headers: { Authorization: "Bearer " + s.core_token, "Content-Type": "application/json",
      "X-Blasto-Surface": surface, ...(user && { "X-Blasto-User-Id": user }) },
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

export function answer(job: Result) {
  if (job.status === "waiting" || job.status === "running") return null
  if (job.status === "completed" || job.status === "review") {
    if (job.report?.trim()) return job.report
    throw Error(en.noReport)
  }
  throw Error(
    ["Blasto Core", job.status || en.invalidJob, (typeof job.human_question === "string" ? job.human_question : job.human_question?.question) || job.error]
      .filter(Boolean)
      .join(" "),
  )
}
