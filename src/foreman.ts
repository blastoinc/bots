export const defaults = {
  foreman_url: "",
  foreman_token: "",
  foreman_project: "",
  foreman_submit_path: "/api/tasks/submit",
  max_hops: 5,
  poll_timeout_s: 180,
  voice_model: "auto",
  push_webhook_url: "",
}
export type Settings = typeof defaults

interface Result {
  model?: string
  task_ids?: string[]
  status?: string
  report?: string
  human_question?: { question: string }
  error?: string
}

export class ForemanError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message)
  }
}

export async function foreman<T = Result>(s: Settings, path: string, body?: unknown, timeout = 15000, method = body ? "POST" : "GET") {
  if (!s.foreman_url) throw Error("Connect Agent Foreman in Settings. Enter the Control Plane URL and token.")
  const url = new URL(s.foreman_url)
  url.pathname = url.pathname.replace(/\/$/, "") + path
  if (s.foreman_project) url.searchParams.set("project", s.foreman_project)
  const res = await fetch(url, {
    method,
    redirect: "manual",
    headers: { Authorization: "Bearer " + s.foreman_token, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  })
  if (!res.ok) {
    const message = [401, 403].includes(res.status)
      ? "Agent Foreman reachable but token invalid."
      : "Agent Foreman returned HTTP " + res.status
    throw new ForemanError(message, res.status, await res.json().catch(() => null))
  }
  if (res.status === 204) return {} as T
  return res.json<T>()
}

export function answer(job: Result) {
  if (job.status === "waiting" || job.status === "running") return null
  if (job.status === "completed" || job.status === "review") {
    if (job.report?.trim()) return job.report
    throw Error("Agent Foreman returned no report.")
  }
  throw Error(
    ["Agent Foreman", job.status || "invalid job", job.human_question?.question || job.error]
      .filter(Boolean)
      .join(" "),
  )
}
