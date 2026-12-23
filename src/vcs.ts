import type { Settings } from "./core-connection.ts"
import { actionContext, guardDownstream, type ActionContext } from "./trust.ts"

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
const originApi = "https://api.cursor.com/v1/origin"

export function repository(value: string, provider?: string, baseUrl = originApi): Repository {
  if (typeof value !== "string") throw Error("Enter a repository")
  let repo = value.trim().replace(/\/+$/, "").replace(/\.git$/, "")
  let detected: Provider | undefined
  const remote = repo.match(/^(?:(?:https?|ssh):\/\/(?:git@)?|git@)([\w.-]+)[:/](.+)$/i)
  if (repo.startsWith("origin://")) {
    detected = "origin"
    repo = repo.slice(9)
  } else if (remote) {
    const host = remote[1].toLowerCase()
    repo = remote[2]
    if (host === "github.com") detected = "github"
    else if (host === "bitbucket.org") detected = "bitbucket"
    else if (["origin.cursor.com", "origin.grok.com", "cursor.com", "grok.com", new URL(baseUrl).hostname].includes(host)) {
      detected = "origin"
      if (repo.split("/").length === 3) repo = repo.replace(/^(git|codebase)\//, "")
    } else throw Error("Unknown repository host")
  }
  const selected = provider || detected || "github"
  if (!providers.includes(selected as Provider) || (detected && selected !== detected))
    throw Error("Invalid or conflicting provider")
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.includes("..") || repo.split("/").includes("."))
    throw Error("Enter owner/repo or a repository URL")
  return { provider: selected as Provider, repo }
}

export const detectProvider = (repo: string, provider?: string) => repository(repo, provider).provider

const strategies = new Map([["merge", "merge_commit"], ["squash", "squash"], ["rebase", "rebase_fast_forward"]])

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
    const action = verb === "GET" ? "connector.read" : path.endsWith("/merge") ? "github.merge"
      : path.endsWith("/reviews") ? "vcs.review" : "connector.invoke"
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
  const get = method === "GET", post = method === "POST"
  if (path === "prs") {
    if (get) return list(pulls, "pullRequests")
    if (post) {
      const title = required("title"), head = required("head"), base = required("base"), body = data.body ?? ""
      return call(pulls, bb ? { title, description: body, source: { branch: { name: head } },
        destination: { branch: { name: base } } } : { title, head, base, body })
    }
  }
  const match = path.match(/^prs\/([1-9]\d*)(?:\/(reviews|comments|merge-status|merge))?$/)
  if (match) {
    const [, number, action] = match, pr = pulls + "/" + number
    const comments = (bb || origin ? pr : "issues/" + number) + "/comments"
    if (get) {
      if (!action) return call(pr)
      if (action === "reviews") return bb ? (await call(pr)).participants ?? [] : list(pr + "/reviews", "reviews")
      if (action === "comments") return list(comments, "comments")
      if (action === "merge-status") {
        if (bb) {
          const details = await call(pr + "/mergeability/checks")
          const flags = (details.values ?? []).map((c: Data) => c.blocking)
          const complete = flags.length && !details.next && flags.every((flag: unknown) => flag === false)
          return { mergeable: flags.includes(true) ? false : complete ? true : null, details }
        }
        if (origin) {
          const details = await call(pr + "/mergeability")
          const mergeable = details.verdict === "mergeable" ? true :
            details.verdict === "blocked" ? false : details.mergeable ?? null
          return { mergeable, details }
        }
        const details = await call(pr)
        const blocked = details.draft || details.merged || details.state?.toLowerCase() !== "open" ||
          ["blocked", "dirty"].includes(details.mergeable_state)
        return { mergeable: blocked ? false : details.mergeable ?? null, details }
      }
    }
    if (post) {
      if (action === "comments") {
        const body = required("body")
        return call(comments, bb ? { content: { raw: body } } : { body })
      }
      if (action === "reviews") {
        const event = required("event").toUpperCase()
        if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(event)) throw Error("Invalid review")
        const body = data.body ?? ""
        if (!bb) return call(pr + "/reviews", origin ? { verdict: event.toLowerCase(), body } : { event, body })
        if (event === "COMMENT") return call(comments, { content: { raw: required("body") } })
        if (body) throw Error("Send Bitbucket comments separately")
        return call(pr + (event === "APPROVE" ? "/approve" : "/request-changes"))
      }
      if (action === "merge") {
        const strategy = data.method ?? data.strategy
        const mapped = strategies.get(strategy)
        if (!mapped) throw Error("Choose merge, squash or rebase")
        if (bb) return call(pr + "/merge", { merge_strategy: mapped })
        if (origin && baseUrl === originApi && strategy === "rebase")
          throw Error("Hosted Origin supports merge and squash only")
        if (origin) return call(pr + "/merge", { mergeMethod: strategy, expectedHeadSha: data.sha })
        return call(pr + "/merge", { merge_method: strategy, sha: data.sha }, "PUT")
      }
    }
  }
  if (origin && baseUrl === originApi && path.split("/")[0] === "actions")
    throw Error("Configure ORIGIN_API_URL with an Actions-compatible Origin gateway")
  const runs = bb ? "pipelines/" : "actions/runs"
  if (get && path === "actions") return list(runs, "workflow_runs")
  if (post && path === "actions/trigger") {
    const ref = required("ref")
    if (bb) {
      const target: Data = { type: "pipeline_ref_target", ref_type: "branch", ref_name: ref }
      if (data.workflow) target.selector = { type: "custom", pattern: data.workflow }
      return call(runs, { target })
    }
    const workflow = required("workflow")
    if (!/^[\w.-]+$/.test(workflow) || /^\.+$/.test(workflow)) throw Error("Invalid workflow")
    return call("actions/workflows/" + workflow + "/dispatches", { ref, inputs: data.inputs })
  }
  const run = decodeURIComponent(path).match(/^actions\/([\w{}-]+)\/cancel$/)
  if (post && run) return call(runs + (bb ? "" : "/") + encodeURIComponent(run[1]) + (bb ? "/stopPipeline" : "/cancel"))
  throw Error("Invalid VCS operation")
}

export async function vcsRequest(req: Request, env: VcsConfig, db: SyncKvStorage, settings: Settings, bots: { id: string }[]) {
  const url = new URL(req.url), path = url.pathname.slice("/api/vcs/".length)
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
