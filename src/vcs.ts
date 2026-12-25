import { CoreError, coreRequest, type Settings } from "./core-connection.ts"
import { decide, rule } from "./blasto-runtime.ts"
import { actionContext, guardDownstream, type ActionContext, type Downstream } from "./trust.ts"
import { translator } from "./i18n/messages.ts"
import type { Language } from "./i18n/languages.ts"

export const providers = ["github", "bitbucket", "origin"] as const
export type Provider = typeof providers[number]
const products = ["core", "vibe", "bots", "blasto"]
export const metadata = { api_version: 1, capabilities: { vcs_providers: providers } }
export interface VcsConfig {
  GITHUB_TOKEN?: string
  BITBUCKET_TOKEN?: string
  ORIGIN_TOKEN?: string
  ORIGIN_API_URL?: string
  baseUrl?: string
}
type Repository = { provider: Provider; repo: string }
type Data = Record<string, any>
const text = (value: unknown) => typeof value === "string" ? value : value ? "invalid" : ""
const originApi = "https://api.cursor.com/v1/origin"

export function repository(value: string, provider?: string, baseUrl = originApi): Repository {
  if (typeof value !== "string") throw Error("Enter a repository")
  const { error, ...found } = rule<Repository & { error: string }>("vcs-repository", {
    value: value.trim(), provider: text(provider), origin_host: new URL(baseUrl).hostname,
  })
  if (error) throw Error(error)
  return found
}

export const detectProvider = (repo: string, provider?: string) => repository(repo, provider).provider

async function execute({ provider, repo }: Repository, env: VcsConfig, baseUrl: string,
                       method: string, path: string, data: Data, settings: Settings, context: ActionContext) {
  const bb = provider === "bitbucket", origin = provider === "origin"
  const token = bb ? env.BITBUCKET_TOKEN : origin ? env.ORIGIN_TOKEN : env.GITHUB_TOKEN
  const root = bb ? "https://api.bitbucket.org/2.0/repositories/" :
    (origin ? baseUrl : "https://api.github.com") + "/repos/"

  function required(key: string): string {
    if (typeof data[key] !== "string" || !data[key].trim()) throw Error("Enter " + key)
    return data[key]
  }
  async function call(route: string, body?: Data, verb = method): Promise<any> {
    if (!token) throw Error("Configure " + provider.toUpperCase() + "_TOKEN")
    if (!root.startsWith("https://")) throw Error("Use HTTPS for the Origin API")
    const action = decide("vcs-action", [verb, path]) as Downstream
    const preview = await guardDownstream(settings, action, { provider, repo, method: verb, route, body: body ?? {} },
      data, context)
    if (preview) return preview
    const response = await fetch(root + repo + "/" + route, {
      method: verb, redirect: "manual", signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Bearer " + token, Accept: "application/json",
        "Content-Type": "application/json", "User-Agent": "blastoinc-bots" },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw Error(provider + " returned HTTP " + response.status)
    const text = await response.text()
    return text ? JSON.parse(text) : { ok: true }
  }
  async function list(route: string, key: string) {
    const result = await call(route)
    const rows = Array.isArray(result) ? result : bb ? result.values : result[key] ?? (key === "workflow_runs" && result.workflowRuns)
    if (!Array.isArray(rows)) throw Error("Unexpected provider response")
    return rows
  }

  const pulls = bb ? "pullrequests" : "pulls"
  const { name, id } = rule<{ name: string; id: string }>("vcs-operation",
    [method, path.startsWith("actions/") ? decodeURIComponent(path) : path])
  const pr = pulls + "/" + id
  const comments = (bb || origin ? pr : "issues/" + id) + "/comments"
  switch (name) {
    case "list": return list(pulls, "pullRequests")
    case "create": {
      const title = required("title"), head = required("head"), base = required("base"), body = data.body ?? ""
      return call(pulls, bb ? { title, description: body, source: { branch: { name: head } },
        destination: { branch: { name: base } } } : { title, head, base, body })
    }
    case "show": return call(pr)
    case "reviews": return bb ? (await call(pr)).participants ?? [] : list(pr + "/reviews", "reviews")
    case "comments": return list(comments, "comments")
    case "merge-status": {
      const details = await call(pr + (bb ? "/mergeability/checks" : origin ? "/mergeability" : ""))
      const mergeable = rule("vcs-mergeable", {
        provider, mergeable: JSON.stringify(details.mergeable ?? null), more: !!details.next,
        blocking: (Array.isArray(details.values) ? details.values : []).map((c: Data) => typeof c.blocking === "boolean" ? String(c.blocking) : "unknown"),
        verdict: String(details.verdict ?? ""), draft: !!details.draft, merged: !!details.merged,
        state: String(details.state ?? ""), mergeable_state: String(details.mergeable_state ?? ""),
      })
      return { mergeable, details }
    }
    case "comment": {
      const body = required("body")
      return call(comments, bb ? { content: { raw: body } } : { body })
    }
    case "review": {
      const event = decide("vcs-review", [required("event")])
      if (!event) throw Error("Invalid review")
      const body = data.body ?? ""
      if (!bb) return call(pr + "/reviews", origin ? { verdict: event.toLowerCase(), body } : { event, body })
      if (event === "COMMENT") return call(comments, { content: { raw: required("body") } })
      if (body) throw Error("Send Bitbucket comments separately")
      return call(pr + (event === "APPROVE" ? "/approve" : "/request-changes"))
    }
    case "merge": {
      const hosted = origin && baseUrl === originApi
      const strategy = rule<{ error: string; name: string }>("vcs-strategy",
        [provider, hosted ? "hosted" : "", text(data.method ?? data.strategy)])
      if (strategy.error) throw Error(strategy.error)
      if (bb) return call(pr + "/merge", { merge_strategy: strategy.name })
      if (origin) return call(pr + "/merge", { mergeMethod: strategy.name, expectedHeadSha: data.sha })
      return call(pr + "/merge", { merge_method: strategy.name, sha: data.sha }, "PUT")
    }
  }
  if (origin && baseUrl === originApi && path.split("/")[0] === "actions")
    throw Error("Configure ORIGIN_API_URL with an Actions-compatible Origin gateway")
  const runs = bb ? "pipelines/" : "actions/runs"
  switch (name) {
    case "runs": return list(runs, "workflow_runs")
    case "trigger": {
      const ref = required("ref")
      if (bb) {
        const target: Data = { type: "pipeline_ref_target", ref_type: "branch", ref_name: ref }
        if (data.workflow) target.selector = { type: "custom", pattern: data.workflow }
        return call(runs, { target })
      }
      const workflow = required("workflow")
      if (decide("vcs-workflow", [workflow]) !== "yes") throw Error("Invalid workflow")
      return call("actions/workflows/" + workflow + "/dispatches", { ref, inputs: data.inputs })
    }
    case "cancel": return call(runs + (bb ? "" : "/") + encodeURIComponent(id) + (bb ? "/stopPipeline" : "/cancel"))
  }
  throw Error("Invalid VCS operation")
}

async function githubReposRequest(req: Request, settings: Settings, lang: Language) {
  const t = translator(lang)
  if (!settings.core_url || !settings.core_token) throw Error(t("githubDisconnected"))
  const method = decide("github-method", [req.method])
  if (!method) throw Error(t("invalid"))
  const url = new URL(req.url)
  try {
    if (method === "GET") {
      const query = new URLSearchParams()
      for (const key of ["project", "account_id"]) {
        const value = url.searchParams.get(key)
        if (value) query.set(key, value)
      }
      const res = await coreRequest(settings, "/api/github/repos", undefined, 15000, "GET", query)
      return new Response(await res.text(), { status: res.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } })
    }
    const body = await req.json<Data>()
    if (!body || typeof body !== "object" || Array.isArray(body)) throw Error(t("invalid"))
    const checked = rule<{
      error: string; name: string; org: string; description: string
      private: boolean; auto_init: boolean; project: string; account_id: string
    }>("github-create", {
      name: text(body.name), org: text(body.org), description: text(body.description),
      project: text(body.project), account_id: text(body.account_id),
      has_private: typeof body.private === "boolean", private: body.private === true,
      has_auto_init: typeof body.auto_init === "boolean", auto_init: body.auto_init === true,
    })
    if (checked.error) throw Error(t(checked.error as "enterRepoName" | "enterOrg"))
    const payload = {
      name: checked.name, private: checked.private, auto_init: checked.auto_init,
      ...(checked.org && { org: checked.org }),
      ...(checked.description && { description: checked.description }),
      ...(checked.project && { project: checked.project }),
      ...(checked.account_id && { account_id: checked.account_id }),
    }
    const query = new URLSearchParams()
    if (checked.project) query.set("project", checked.project)
    if (checked.account_id) query.set("account_id", checked.account_id)
    const res = await coreRequest(settings, "/api/github/repos", payload, 15000, "POST", query)
    return new Response(await res.text(), {
      status: res.status === 200 ? 201 : res.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    })
  } catch (error) {
    if (error instanceof CoreError) {
      const upstream = error.status === 401 || error.status === 403
      return Response.json({ error: upstream ? t("githubDisconnected") : error.message, code: "github_unavailable" },
        { status: upstream ? 502 : error.status >= 400 && error.status < 600 ? error.status : 502 })
    }
    throw error
  }
}

export async function vcsRequest(req: Request, env: VcsConfig, db: SyncKvStorage, settings: Settings, bots: { id: string }[], lang: Language = "en") {
  const url = new URL(req.url)
  if (url.pathname === "/api/github/repos" || url.pathname === "/api/vcs/github/repos")
    return githubReposRequest(req, settings, lang)
  const path = url.pathname.slice("/api/vcs/".length)
  const method = req.method
  if (path === "providers" && method === "GET") return Response.json({ ...metadata, providers, products })
  const data: Data = method === "POST" ? await req.json() : Object.fromEntries(url.searchParams)
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Invalid request")
  const baseUrl = (env.ORIGIN_API_URL || env.baseUrl || originApi).replace(/\/+$/, "")
  const bindings = db.get<Record<string, Repository>>("vcs/bindings") ?? {}
  const product = data.product
  if (product !== undefined && !products.includes(product)) throw Error("Unknown product")
  if (path === "bindings") {
    if (method === "GET") return Response.json(bindings)
    if (!product) throw Error("Choose a product")
    if (method === "DELETE") delete bindings[product]
    else if (method === "POST") bindings[product] = repository(data.repo, data.provider, baseUrl)
    else throw Error("Invalid binding operation")
    db.put("vcs/bindings", bindings)
    return Response.json(bindings)
  }
  const target = data.repo === undefined ? bindings[product] : repository(data.repo, data.provider, baseUrl)
  if (!target || (data.provider && data.provider !== target.provider)) throw Error("Choose a matching repository or binding")
  if (data.bot_id !== undefined && !bots.some(b => b.id === data.bot_id)) throw Error("Invalid request")
  return Response.json(await execute(target, env, baseUrl, method, path, data, settings, actionContext(req, data)))
}
