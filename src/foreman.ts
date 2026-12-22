export const defaults = {
  vibe_url: "",
  vibe_token: "",
  foreman_url: "",
  foreman_token: "",
  foreman_project: "",
  foreman_submit_path: "/api/tasks/submit",
  max_hops: 5,
  poll_timeout_s: 180,
}
type VibeSettings = "vibe_url" | "vibe_token"
export type Settings = Omit<typeof defaults, VibeSettings> & Partial<Pick<typeof defaults, VibeSettings>>

interface Result {
  task_ids?: string[]
  status?: string
  report?: string
  human_question?: { question: string }
  error?: string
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
  if ([401, 403].includes(res.status)) throw Error("Agent Foreman reachable but token invalid.")
  if (!res.ok) throw Error("Agent Foreman returned HTTP " + res.status)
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
