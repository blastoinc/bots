import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App, API_VERSION } = await import("../src/app.ts")
const { gate } = await import("../src/auth.ts")
const { repository, detectProvider } = await import("../src/vcs.ts")

const providers = ["github", "bitbucket", "origin"]
const env = { GITHUB_TOKEN: "gh-secret", BITBUCKET_TOKEN: "bb-secret", ORIGIN_TOKEN: "or-secret",
  ORIGIN_API_URL: "https://origin.example/v1/" }

function setup(t, config = env) {
  const db = new Map()
  db.put = db.set
  db.list = ({ prefix = "" } = {}) => [...db].filter(([key]) => key.startsWith(prefix))
  const app = new App(db, config, assert.fail)
  const calls = []
  let reply
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, method: init.method, token: init.headers.Authorization,
      body: init.body && JSON.parse(init.body), redirect: init.redirect })
    return reply instanceof Response ? reply : Response.json(reply ?? {})
  })
  async function api(path, data, result, status = 200) {
    reply = result
    const method = data === "DELETE" ? "DELETE" : data ? "POST" : "GET"
    const response = await app.fetch(new Request("https://local/api/" + path, {
      method, body: method === "POST" ? JSON.stringify(data) : undefined,
    }))
    const value = await response.json()
    assert.equal(response.status, status, JSON.stringify(value))
    return value
  }
  return { api, calls, db, app }
}

test("repository URL detection, explicit provider and unsafe input", () => {
  assert.equal(detectProvider("blastoinc/core"), "github")
  assert.equal(detectProvider("blastoinc/core", "bitbucket"), "bitbucket")
  assert.equal(detectProvider("git@github.com:blastoinc/bots.git"), "github")
  assert.equal(detectProvider("ssh://git@bitbucket.org/blastoinc/core.git"), "bitbucket")
  for (const prefix of ["origin://", "https://origin.cursor.com/git/", "https://cursor.com/codebase/", "https://origin.grok.com/"])
    assert.deepEqual(repository(prefix + "blastoinc/vibe.git"), { provider: "origin", repo: "blastoinc/vibe" })
  for (const repo of ["../bots", "x/.", "x/%2e", "https://github.com.evil/a/b", "a/b/c"])
    assert.throws(() => repository(repo))
  assert.throws(() => repository("https://github.com/a/b", "origin"))
  assert.throws(() => repository("a/b", "unknown"))
})

test("authenticated routes and additive state metadata preserve the starter team", async t => {
  const { api, db, calls } = setup(t)
  assert.equal((await gate(new Request("https://local/api/vcs/providers"), db)).status, 401)
  const state = await api("state")
  assert.deepEqual(state.bots.map(b => b.name), ["Chief of Staff", "Engineer"])
  assert.ok(state.rooms && state.settings && state.onboarding)
  const info = await api("vcs/providers")
  assert.equal(state.api_version, API_VERSION)
  assert.equal(info.api_version, 1)
  assert.equal(state.capabilities.vcs_api_version, info.api_version)
  for (const value of [state, info]) {
    assert.deepEqual(value.capabilities.vcs_providers, providers)
    assert.doesNotMatch(JSON.stringify(value), /-secret/)
  }
  assert.deepEqual(info.providers, providers)
  assert.deepEqual(info.products, ["core", "vibe", "bots", "blasto"])
  assert.equal(db.size, 0)
  assert.equal(calls.length, 0)
})

test("product bindings persist independently and resolve provider credentials", async t => {
  const { api, calls } = setup(t)
  for (const product of ["core", "vibe", "bots", "blasto"])
    await api("vcs/bindings", { product, repo: "https://bitbucket.org/blastoinc/" + product })
  const bindings = await api("vcs/bindings")
  assert.equal(Object.keys(bindings).length, 4)
  for (const [product, target] of Object.entries(bindings)) {
    assert.deepEqual(target, { provider: "bitbucket", repo: "blastoinc/" + product })
    await api("vcs/prs?product=" + product, undefined, { values: [] })
    assert.equal(calls.pop().url, "https://api.bitbucket.org/2.0/repositories/blastoinc/" + product + "/pullrequests")
  }
  await api("vcs/bindings?product=bots", "DELETE")
  await api("vcs/prs?product=bots", undefined, null, 400)
  await api("vcs/bindings", { product: "bad", repo: "a/b" }, null, 400)
  assert.equal(calls.length, 0)
})

for (const provider of providers) test(provider + " pull requests, reviews, runs and explicit merges", async t => {
  const { api, calls } = setup(t)
  const bb = provider === "bitbucket", origin = provider === "origin"
  const root = (bb ? "https://api.bitbucket.org/2.0/repositories/" :
    origin ? "https://origin.example/v1/repos/" : "https://api.github.com/repos/") + "blastoinc/bots/"
  const target = { provider, repo: "blastoinc/bots" }
  const get = (path, reply) => api("vcs/" + path + "?" + new URLSearchParams(target), undefined, reply)
  const post = (path, data, reply) => api("vcs/" + path, { ...target, ...data }, reply)
  function expect(path, method = "GET", body) {
    assert.deepEqual(calls.shift(), { url: root + path, method, body, redirect: "manual",
      token: "Bearer " + env[provider.toUpperCase() + "_TOKEN"] })
  }
  const pulls = bb ? "pullrequests" : "pulls", pr = pulls + "/3"
  const row = { title: "Change", state: "open" }
  assert.deepEqual(await get("prs", bb ? { values: [row] } : origin ? { pullRequests: [row] } : [row]), [row])
  expect(pulls)
  assert.deepEqual(await get("prs/3", row), row)
  expect(pr)
  const input = { title: "Change", head: "topic", base: "main", body: "Details" }
  await post("prs", input)
  expect(pulls, "POST", bb ? { title: "Change", description: "Details", source: { branch: { name: "topic" } },
    destination: { branch: { name: "main" } } } : input)
  await get("prs/3/reviews", bb ? { participants: [] } : [])
  expect(bb ? pr : pr + "/reviews")
  await post("prs/3/reviews", { event: "approve" })
  expect(pr + (bb ? "/approve" : "/reviews"), "POST", bb ? undefined :
    origin ? { verdict: "approve", body: "" } : { event: "APPROVE", body: "" })
  const comments = (bb || origin ? pr : "issues/3") + "/comments"
  await get("prs/3/comments", bb ? { values: [] } : [])
  expect(comments)
  await post("prs/3/comments", { body: "Hello" })
  expect(comments, "POST", bb ? { content: { raw: "Hello" } } : { body: "Hello" })
  const runs = bb ? "pipelines/" : "actions/runs"
  await get("actions", bb ? { values: [] } : { workflow_runs: [] })
  expect(runs)
  assert.deepEqual(await post("actions/trigger", { workflow: "ci.yml", ref: "main" },
    new Response(null, { status: 204 })), { ok: true })
  expect(bb ? runs : "actions/workflows/ci.yml/dispatches", "POST", bb ?
    { target: { type: "pipeline_ref_target", ref_type: "branch", ref_name: "main",
      selector: { type: "custom", pattern: "ci.yml" } } } : { ref: "main" })
  await post(bb ? "actions/%7Babc%7D/cancel" : "actions/12/cancel")
  expect(runs + (bb ? "%7Babc%7D/stopPipeline" : "/12/cancel"), "POST")
  for (const mergeable of [true, false, null]) {
    const details = bb ? { values: mergeable === null ? [] : [{ blocking: !mergeable }] } :
      origin ? { verdict: mergeable === null ? undefined : mergeable ? "mergeable" : "blocked" } : { ...row, mergeable }
    assert.equal((await get("prs/3/merge-status", details)).mergeable, mergeable)
    expect(pr + (bb ? "/mergeability/checks" : origin ? "/mergeability" : ""))
  }
  await api("vcs/prs/3/merge?repo=blastoinc/bots&provider=" + provider, undefined, null, 400)
  await api("vcs/prs/3/merge", { ...target, method: "auto" }, null, 400)
  assert.equal(calls.length, 0)
  for (const method of ["merge", "squash", "rebase"]) {
    await post("prs/3/merge", { method })
    expect(pr + "/merge", bb || origin ? "POST" : "PUT", bb ?
      { merge_strategy: { merge: "merge_commit", squash: "squash", rebase: "rebase_fast_forward" }[method] } :
      origin ? { mergeMethod: method } : { merge_method: method })
  }
  assert.equal(calls.length, 0)
})

test("server configuration controls credentials and Origin destination", async t => {
  const { api, calls } = setup(t, { ORIGIN_TOKEN: "or-secret", baseUrl: "https://gateway.example" })
  await api("vcs/prs?repo=a/b", undefined, null, 400)
  const error = await api("vcs/prs", { repo: "https://gateway.example/a/b", baseUrl: "https://other.example",
    head: "a", base: "b", title: "test" }, new Response("or-secret", { status: 403 }), 400)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, "https://gateway.example/repos/a/b/pulls")
  assert.doesNotMatch(error.error, /secret/)
})

test("GitHub repository list and create proxy Core", async t => {
  const { api, calls, db, app } = setup(t, { CORE_URL: "https://core.test", CORE_API_TOKEN: "core-secret" })
  const listed = [{ full_name: "blastoinc/bots", private: true, html_url: "https://github.com/blastoinc/bots" }]
  assert.deepEqual(await api("vcs/github/repos", undefined, listed), listed)
  assert.match(String(calls.at(-1).url), /^https:\/\/core\.test\/api\/github\/repos/)
  assert.equal(calls.at(-1).method, "GET")
  assert.equal(calls.at(-1).token, "Bearer core-secret")
  assert.deepEqual(await api("github/repos?account_id=acct", undefined, listed), listed)
  assert.match(String(calls.at(-1).url), /account_id=acct/)
  const created = {
    repo: { full_name: "blastoinc/new", name: "new", owner: "blastoinc", private: true,
      html_url: "https://github.com/blastoinc/new", default_branch: "main" },
    full_name: "blastoinc/new", private: true, html_url: "https://github.com/blastoinc/new",
  }
  let reply = created
  const original = globalThis.fetch
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, method: init.method, token: init.headers.Authorization,
      body: init.body && JSON.parse(init.body), redirect: init.redirect })
    return Response.json(reply, { status: 201 })
  })
  const response = await app.fetch(new Request("https://local/api/vcs/github/repos", {
    method: "POST", body: JSON.stringify({ name: "new", org: "blastoinc" }),
  }))
  const value = await response.json()
  assert.equal(response.status, 201, JSON.stringify(value))
  assert.deepEqual(value, created)
  assert.equal(calls.at(-1).method, "POST")
  assert.deepEqual(calls.at(-1).body, { name: "new", private: true, auto_init: true, org: "blastoinc" })
  await api("github/repos", { name: "bad name" }, null, 400)
  await api("github/repos", { name: "app..v2" }, null, 400)
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "no" }, { status: 401 }))
  const denied = await app.fetch(new Request("https://local/api/vcs/github/repos"))
  const deniedBody = await denied.json()
  assert.equal(denied.status, 502)
  assert.equal(deniedBody.code, "github_unavailable")
  assert.equal(deniedBody.error, "Connect Blasto Core and GitHub to list repositories.")
  assert.equal((await gate(new Request("https://local/api/github/repos"), db)).status, 401)
})

test("hosted Origin never substitutes another merge method or dispatches unsupported workflows", async t => {
  const { api, calls } = setup(t, { ORIGIN_TOKEN: "or-secret" })
  const repo = "origin://blastoinc/bots"
  await api("vcs/prs/1/merge", { repo, method: "rebase" }, null, 400)
  await api("vcs/actions/trigger", { repo, ref: "main", workflow: "test" }, null, 400)
  await api("vcs/prs/1/merge", { repo, method: "squash" })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, "https://api.cursor.com/v1/origin/repos/blastoinc/bots/pulls/1/merge")
  assert.deepEqual(calls[0].body, { mergeMethod: "squash" })
})
