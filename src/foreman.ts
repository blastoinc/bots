export const defaults = {
  foreman_url: "",
  foreman_token: "",
  foreman_project: "",
  foreman_submit_path: "/api/tasks/submit",
  max_hops: 5,
  poll_timeout_s: 180,
}
export type Settings = typeof defaults

interface Result {
  task_ids?: string[]
  status?: string
  report?: string
  human_question?: string | import("./worksheets.ts").HumanQuestion
  error?: string
}

export async function foreman<T = Result>(s: Settings, path: string, body?: unknown, timeout = 15000, method = body ? "POST" : "GET") {
  if (!s.foreman_url) throw Error("Connect Blasto Core in Settings. Enter the Control Plane URL and token.")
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
  if ([401, 403].includes(res.status)) throw Error("Blasto Core reachable but token invalid.")
  if (!res.ok) throw Error("Blasto Core returned HTTP " + res.status)
  return res.json<T>()
}

export function answer(job: Result) {
  if (job.status === "waiting" || job.status === "running") return null
  if (job.status === "completed" || job.status === "review") {
    if (job.report?.trim()) return job.report
    throw Error("Blasto Core returned no report.")
  }
  throw Error(
    ["Blasto Core", job.status || "invalid job", (typeof job.human_question === "string" ? job.human_question : job.human_question?.question) || job.error]
      .filter(Boolean)
      .join(" "),
  )
}
