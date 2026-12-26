import { BlastoRuntimeError, decide, recall, rule } from "./blasto-runtime.ts"
import { MEMORY_TOKENS, selectMemories } from "./context-budget.ts"
import { fetchWithBinding } from "./core-connection.ts"
import { scrubContext, scrubMemory, scrubPrivateKeyRows } from "./context-redaction.ts"
import { importPolicy, parseImport, type ImportItem } from "./memory-import.ts"
import { translator, type Key } from "./i18n/messages.ts"
import type { Language } from "./i18n/languages.ts"
import type { Config } from "./app.ts"

export const api_version = "2026-12-22"
export const capabilities = ["system_context", "worksheets", "structured_questions",
  "context_global", "memory_clear", "memory_export", "memory_import", "clear_epoch"]
export const categories = ["background", "interest", "preference", "convention", "project_learning", "goal"] as const
const org = "default"
const personalKey = "system_context"
const globalKey = "org/" + org + "/system_context_global"
const tokenKey = "org/" + org + "/system_context_peer_tokens"
const names = ["core", "vibe", "bots", "pulse", "command_center"] as const
type Peer = typeof names[number]
type Peers = Record<`${Peer}_url`, string>
type Tokens = Partial<Record<`${Peer}_token`, string>>
type Scope = "user" | "global"
type Body = Record<string, any>
export interface Entry {
  id: string
  category: typeof categories[number]
  content: string
  source_service: string
  source_ref: string
  confidence: number
  pinned: boolean
  active: boolean
  updated_at: string
  version: number
  scope?: Scope
  org_id?: string
  required?: boolean
  status?: "approved" | "suggested"
  clear_epoch?: number
  updated_by?: string
}
interface Context {
  scope: Scope
  auto_learn: boolean
  entries: Entry[]
  changes: Record<string, number>
  revision: number
  clear_epoch: number
  cleared_at: string | null
  peers?: Partial<Peers>
}
interface GlobalRecord extends Pick<Context, "entries" | "changes" | "revision" | "peers"> {
  global_auto_learn: boolean
  global_clear_epoch: number
  global_cleared_at: string | null
}
interface Actor { sub: string; admin: boolean; peer?: Peer }
// Only the gate records a verified Core identity or a peer, never an HTTP role header.
export const contextSessions = new WeakMap<Request, Actor>()
export const globalAdmin = (local_owner: boolean, core_role = "", admin = false) =>
  recall("memory-admin", { local_owner, core_role, admin }) === "yes"

export function peerIdentity(db: SyncKvStorage, bearer: string, equal: (a: string, b: string) => boolean) {
  const tokens = db.get<Tokens>(tokenKey)
  return names.find(name => {
    const token = tokens?.[`${name}_token`]
    return token && equal(bearer, token)
  })
}

function defaults(e: Entry, scope: Scope): Entry {
  return { ...e, scope, clear_epoch: e.clear_epoch ?? 0, status: e.status ?? "approved", required: e.required ?? false }
}

export function context(db: SyncKvStorage, scope: Scope = "user"): Context {
  if (scope === "global") {
    const s = db.get<GlobalRecord>(globalKey)
    return { scope, entries: s?.entries.map(e => defaults(e, scope)) ?? [], changes: s?.changes ?? {},
      revision: s?.revision ?? 0, auto_learn: s?.global_auto_learn ?? false, clear_epoch: s?.global_clear_epoch ?? 0,
      cleared_at: s?.global_cleared_at ?? null, peers: s?.peers }
  }
  const s = db.get<Context>(personalKey)
  return { changes: {}, revision: 0, auto_learn: true, clear_epoch: 0, cleared_at: null, ...s, scope,
    entries: s?.entries.map(e => defaults(e, scope)) ?? [] }
}

function save(db: SyncKvStorage, s: Context) {
  if (s.scope === "user") return db.put(personalKey, s)
  const { entries, revision, changes, peers, auto_learn, clear_epoch, cleared_at } = s
  db.put(globalKey, { entries, revision, changes, peers, global_auto_learn: auto_learn,
    global_clear_epoch: clear_epoch, global_cleared_at: cleared_at } satisfies GlobalRecord)
}

export class ContextError extends Error {
  constructor(readonly code: string) { super(code) }
}
const errorKeys: Record<string, Key> = {
  forbidden: "forbidden", confirmation_required: "contextConfirm", user_required: "contextUser",
  secret_detected: "contextSecret", invalid_request: "contextInvalid", not_found: "missing",
  invalid_import: "contextImportInvalid", import_too_large: "contextImportLarge",
}
export function contextError(code: string, lang: Language) {
  return Response.json({ ok: false, api_version, error: { code, message: translator(lang)(errorKeys[code]) } },
    { status: code === "forbidden" ? 403 : code === "not_found" ? 404 : code === "import_too_large" ? 413 : 400,
      headers: { "Cache-Control": "no-store" } })
}

export function requireValid(value: unknown, message = "Invalid request"): asserts value {
  if (!value) throw Error(message)
}
export function object(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}
const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase()
const utc = (value: unknown): value is string => typeof value === "string" && /T.*(Z|\+00:00)$/.test(value) && Number.isFinite(Date.parse(value))
function validate(e: Entry) {
  requireValid(typeof e.id === "string" && e.id.trim() && typeof e.category === "string" &&
    typeof e.content === "string" && e.content.trim() && typeof e.source_service === "string" &&
    typeof e.source_ref === "string" && typeof e.active === "boolean" && typeof e.pinned === "boolean" &&
    typeof e.required === "boolean" && typeof e.status === "string" && Number.isSafeInteger(e.clear_epoch) &&
    Number.isFinite(e.confidence) && Number.isSafeInteger(e.version) &&
    decide("memory-entry", { category: e.category, source_service: e.source_service, confidence: e.confidence,
      version: e.version, utc_time: utc(e.updated_at), scope: e.scope, required: e.required,
      status: e.status, clear_epoch: e.clear_epoch }) === "yes")
  return e
}

function match(s: Context, e: Partial<Entry>) {
  return s.entries.find(x => x.id === e.id) ?? s.entries.find(x =>
    x.category === (e.category ?? "project_learning") && normalize(x.content) === normalize(e.content ?? ""))
}

function storeEntry(s: Context, entry: Entry, old?: Entry) {
  if (old) s.entries[s.entries.indexOf(old)] = entry
  else s.entries.push(entry)
  s.changes["id/" + entry.id] = ++s.revision
  return entry
}

const epochFacts = (s: Context, e: Entry) => ({ current: s.clear_epoch, clear_epoch: e.clear_epoch ?? 0,
  since_clear: s.cleared_at ? Date.parse(e.updated_at) - Date.parse(s.cleared_at) : 1 })

type Change = "sweep" | "learn" | "auto" | "chat" | "edit" | "pin" | "forget" | "clear" | "approve" | "merge"
function change(s: Context, action: Change, draft: Partial<Entry>, actor: string, old?: Entry) {
  requireValid(object(draft) && Object.values(draft).every(v => v !== null))
  const global = s.scope === "global", incoming = action === "merge"
  const content = draft.content ?? old?.content ?? ""
  requireValid(typeof content === "string" && (draft.scope === undefined || draft.scope === s.scope))
  const clearing = action === "clear" || action === "sweep"
  const when = incoming ? draft.updated_at! : clearing ? s.cleared_at!
    : new Date(Math.max(Date.now(), old ? Date.parse(old.updated_at) + 1 : 0)).toISOString()
  // Project onto the wire fields explicitly. Never persist identity overrides or arbitrary peer metadata.
  const e = validate({
    scope: s.scope, id: draft.id ?? old?.id ?? crypto.randomUUID(),
    category: draft.category ?? old?.category ?? "project_learning", content: incoming ? content : content.trim(),
    source_service: draft.source_service ?? old?.source_service ?? "bots", source_ref: draft.source_ref ?? old?.source_ref ?? "",
    confidence: draft.confidence ?? old?.confidence ?? 1, active: draft.active ?? old?.active ?? true,
    pinned: draft.pinned ?? old?.pinned ?? false, required: draft.required ?? old?.required ?? false,
    status: draft.status ?? old?.status ?? "approved", clear_epoch: draft.clear_epoch ?? 0,
    version: incoming ? draft.version! : old?.version ?? 1,
    updated_at: when,
  })
  const forgotten = old?.active === false || ((action === "chat" || action === "auto") && s.entries.some(x =>
    !x.active && x.category === e.category && normalize(x.content) === normalize(e.content)))
  const state = decide("memory-change", {
    action, global, enabled: s.auto_learn, exists: !!old, forgotten,
    secret: global && [e.id, e.content, e.source_ref].some(value => scrubContext(value, true) !== value),
    category: e.category, start: normalize(e.content.slice(0, 40)), active: e.active, pinned: e.pinned,
    suggested: e.status === "suggested", required: e.required, version: incoming ? e.version : old?.version ?? 0,
    ...epochFacts(s, action === "sweep" ? old! : e),
  })
  if (state === "skip") return
  if (state === "secret_detected" || state === "invalid_request") throw new ContextError(state)
  if (incoming && old && decide("memory-merge", { scope: s.scope, old_scope: old.scope,
    time: Date.parse(e.updated_at) - Date.parse(old.updated_at), versions: e.version - old.version,
    active: e.active, old_active: old.active, pinned: e.pinned, old_pinned: old.pinned, ...epochFacts(s, e),
  }) === "keep") return
  return storeEntry(s, { ...e, ...JSON.parse(state), id: old?.id ?? e.id,
    ...(global && { org_id: org, updated_by: actor }) }, old)
}

const contentKey = (category: string, content: string) => category + " " + normalize(content)
function contentIndex(s: Context) {
  const entries = new Map<string, Entry>()
  for (const entry of s.entries) {
    const key = contentKey(entry.category, entry.content)
    if (!entries.has(key)) entries.set(key, entry)
  }
  return entries
}

function learnItems(s: Context, items: Partial<Entry>[], action: "chat" | "auto" | "learn", actor: string) {
  const learned: Entry[] = []
  // Imports can have thousands of rows. Index anonymous batches once, while
  // keeping ID-first matching for callers that supply their own entry IDs.
  const index = items.length > 1 && items.every(item => item?.id === undefined) ? contentIndex(s) : undefined
  for (const item of items) {
    requireValid(object(item))
    const old = index ? index.get(contentKey(item.category ?? "project_learning", item.content ?? "")) : match(s, item)
    const entry = change(s, action, { active: true, ...item }, actor, old)
    if (!entry) continue
    index?.set(contentKey(entry.category, entry.content), entry)
    learned.push(entry)
  }
  return { learned, entries: s.entries, revision: s.revision, skipped: !learned.length && !!items.length }
}

export function learn(db: SyncKvStorage, items: Partial<Entry>[], explicit = false) {
  const s = context(db)
  const result = learnItems(s, items, explicit ? "learn" : "auto", "")
  if (result.learned.length) save(db, s)
  return result
}

export function suggestFromChat(shared: SyncKvStorage, items: Partial<Entry>[], actor: string) {
  const s = context(shared, "global")
  if (s.auto_learn && learnItems(s, items, "chat", actor).learned.length) save(shared, s)
}

/** Forgets what a refused message taught, so its text cannot reach a later prompt as a note. */
export function forgetRefused(db: SyncKvStorage, messageId: string, scope: Scope = "user") {
  const s = context(db, scope)
  const refused = s.entries.filter(e => recall("memory-refused", {
    same_source: e.source_service === "bots" && e.source_ref === messageId, active: e.active, version: e.version,
  }) === "yes")
  for (const entry of refused) change(s, "forget", {}, entry.updated_by ?? "", entry)
  if (refused.length) save(db, s)
}

/** Picks the notes that matter for a question within a token budget. selectMemories also reports the counts. */
export function formatSystemContextPrompt(entries: Entry[], query = "", maxTokens = MEMORY_TOKENS) {
  return selectMemories(entries, query, maxTokens).text
}

/** Lists each statement once, so a note that only this message taught stays at version 1 for forgetRefused. */
export function extractAutoLearnedEntries(userMessage: string, sourceRef: string): Partial<Entry>[] {
  const lines = userMessage.split(/\n+|(?<=[.!?])\s+/).map(line => {
    const raw = line.trim().replace(/^@[^:]+:\s*/, "")
    const content = raw.replace(/^remember (?:that )?/i, "").trim()
    return { content, asked: raw !== content }
  }).filter(line => line.content)
  const items = new Map<string, Partial<Entry>>()
  for (let i = 0; i < lines.length; i += 500) {
    const batch = lines.slice(i, i + 500)
    const found = rule<string[]>("memory-categories", batch.map(({ content }) => content.slice(0, 40).replace(/\s/g, " ").toLowerCase()))
    batch.forEach(({ content, asked }, n) => {
      if (!found[n] && !asked) return
      const category = (found[n] || "project_learning") as Entry["category"]
      const key = category + " " + normalize(content)
      if (!items.has(key)) items.set(key, { content, category, source_service: "bots", source_ref: sourceRef })
    })
  }
  return [...items.values()]
}

// Personal and company settings have different owners. Only the installation's original peer
// configuration can be inherited, never a tenant's old URLs.
function peerSettings(shared: SyncKvStorage, company: Context, env: Config) {
  const legacy = company.peers ? undefined : shared.get<Context>(personalKey)?.peers
  const peers: Peers = { core_url: "", vibe_url: "", bots_url: "", pulse_url: "", command_center_url: "",
    ...legacy, ...company.peers }
  const tokens = shared.get<Tokens>(tokenKey) ?? {}
  const issuer = env.CORE_SSO_URL?.replace(/\/+$/, "")
  const core = env.CORE_API_TOKEN || env.FOREMAN_API_TOKEN
  const token = (name: Peer) => name === "core" && issuer && issuer === peers.core_url && core
    ? core : tokens[`${name}_token`]
  const view = () => ({ peers, peer_auth: Object.fromEntries(names.map(name => [name, !!token(name)])) })
  return { peers, tokens, token, view }
}

function settings({ db, shared, user, company }: Stores, d: Body, config: ReturnType<typeof peerSettings>, admin: boolean) {
  const write = decide("memory-settings", { admin, auto: "auto_learn" in d, global_auto: "global_auto_learn" in d,
    peers: "peers" in d, tokens: "peer_tokens" in d, legacy_urls: names.some(name => name + "_url" in d) })
  if (write === "forbidden") throw new ContextError(write)
  const { peers, tokens } = config
  requireValid(d.peers === undefined || object(d.peers))
  requireValid(d.peer_tokens === undefined || object(d.peer_tokens))
  if ("auto_learn" in d) {
    requireValid(typeof d.auto_learn === "boolean")
    user.auto_learn = d.auto_learn
  }
  if ("global_auto_learn" in d) {
    requireValid(typeof d.global_auto_learn === "boolean")
    company.auto_learn = d.global_auto_learn
  }
  for (const name of names) {
    const key = `${name}_url` as const, token = `${name}_token` as const
    const value = d.peers && key in d.peers ? d.peers[key] : d[key]
    if (value !== undefined) {
      requireValid(typeof value === "string")
      if (value) {
        const url = new URL(value)
        requireValid(["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash)
      }
      peers[key] = value.replace(/\/+$/, "")
    }
    const secret = d.peer_tokens?.[token]
    if (secret !== undefined) {
      requireValid(typeof secret === "string" && !/[^!-~]/.test(secret))
      if (secret) tokens[token] = secret
      else delete tokens[token]
    }
  }
  if (write !== "user") {
    company.peers = peers
    company.revision++
    save(shared, company)
    if (d.peer_tokens) shared.put(tokenKey, tokens)
  }
  if (write !== "global") {
    user.revision++
    save(db, user)
  }
}

function visible(s: Context, admin: boolean, params: URLSearchParams, exporting: boolean) {
  const category = params.get("category"), source = params.get("source_service"), pinned = params.get("pinned")
  const q = normalize(params.get("q") ?? "")
  const inactive = params.get("include_inactive") === "true" || params.get("include_forgotten") === "true"
  const suggestions = params.get("include_suggested") === "true"
  const entries: Entry[] = []
  for (const e of s.entries) {
    if ((category && category !== e.category) || (source && source !== e.source_service) || !normalize(e.content).includes(q)) continue
    const mode = recall("memory-visible", { active: e.active, suggested: e.status === "suggested",
      inactive, admin, suggestions, export: exporting, filter_pin: pinned ?? "", pinned: e.pinned })
    if (mode === "hide") continue
    const entry = { ...e }
    if (mode === "public") delete entry.updated_by
    if (exporting) {
      for (const key of ["id", "content", "source_ref", "updated_by"] as const) {
        const value = entry[key]
        if (value) entry[key] = scrubContext(value, s.scope === "global")
      }
    }
    entries.push(entry)
  }
  return entries
}

function markdown(entries: Entry[], lang: Language) {
  const t = translator(lang)
  const lines = ["# " + t("context")]
  for (const scope of ["global", "user"]) {
    const section = entries.filter(e => e.scope === scope)
    if (section.length) lines.push("", "## " + t(scope === "global" ? "contextCompany" : "contextPersonal"), "",
      ...section.map(e => `- [${e.category}${e.required ? ", " + t("contextRequired") : ""}] ${e.content}`))
  }
  return new Response(lines.join("\n") + "\n", { headers: { "Content-Type": "text/markdown; charset=utf-8",
    "Content-Disposition": 'attachment; filename="blasto-context.md"', "Cache-Control": "no-store" } })
}

function mergeTier(s: Context, entries: unknown, epoch: unknown, at: unknown, actor: string) {
  requireValid(Array.isArray(entries) && Number.isSafeInteger(epoch) && (at == null || utc(at)))
  const clock = decide("memory-clock", { current: s.clear_epoch, incoming: epoch as number,
    utc_time: utc(at), time: utc(at) ? Date.parse(at) - Date.parse(s.cleared_at ?? "1970-01-01T00:00:00Z") : 0 })
  if (clock === "invalid_request") throw new ContextError(clock)
  const start = s.revision
  if (clock === "advance") {
    s.clear_epoch = epoch as number
    s.cleared_at = at as string
    // Apply a peer's clear even to entries omitted from its snapshot.
    for (const e of s.entries) change(s, "sweep", {}, actor, e)
  }
  for (const raw of entries) {
    requireValid(object(raw) && (raw.scope === undefined || raw.scope === s.scope))
    const e = validate({ required: false, status: "approved", clear_epoch: 0, scope: s.scope, ...raw } as Entry)
    change(s, "merge", e, actor, match(s, e))
  }
  return clock === "advance" || s.revision !== start
}

interface Stores { db: SyncKvStorage; shared: SyncKvStorage; user: Context; company: Context }
function stores(db: SyncKvStorage, shared: SyncKvStorage): Stores {
  return { db, shared, user: context(db), company: context(shared, "global") }
}

// Validate both snapshots before writing either store.
function mergeSnapshot({ db, shared, user, company }: Stores, d: Body, scope: string, actor: string) {
  const before = user.revision + company.revision
  const personal = scope !== "global" && mergeTier(user, d.entries === undefined ? [] : d.entries,
    d.clear_epoch === undefined ? 0 : d.clear_epoch, d.cleared_at, actor)
  const global = scope !== "user" && mergeTier(company, d.global_entries === undefined ? [] : d.global_entries,
    d.global_clear_epoch === undefined ? 0 : d.global_clear_epoch, d.global_cleared_at, actor)
  if (personal) save(db, user)
  if (global) save(shared, company)
  return user.revision + company.revision - before
}

// Core reserves required for company entries. Audit actors stay local to this installation.
function snapshot({ user, company }: Stores, scope: string, sub: string, peer: boolean) {
  const personal = peer && scope !== "global" ? user.entries.map(({ required, ...e }) => e) : user.entries
  const global = peer && scope !== "user" ? company.entries.map(({ updated_by, ...e }) => e) : company.entries
  return { scope, revision: scope === "global" ? company.revision : user.revision,
    ...(scope !== "global" && { entries: personal, user_ref: sub, clear_epoch: user.clear_epoch, cleared_at: user.cleared_at }),
    ...(scope !== "user" && { global_entries: global, org_id: org,
      global_clear_epoch: company.clear_epoch, global_cleared_at: company.cleared_at }) }
}

const syncReport = () => ({ failed_peers: [] as string[], peer_status: {} as Record<string, string>,
  unsupported_scopes: [] as string[], merged_count: 0 })

// Re-read after every network wait. Neither a stale response nor a concurrent local edit
// should overwrite newer data. Clear only pushes the chosen tier, without pulling a reply.
async function syncWithPeers(state: Stores, scope: string, sub: string, owner: boolean, workspace: string, env: Config, push: boolean) {
  const report = syncReport()
  const { db, shared } = state
  let config = peerSettings(shared, state.company, env)
  for (const name of names) {
    const key = `${name}_url` as const
    const url = config.peers[key]
    if (!url) continue
    const token = config.token(name)
    const binding = name === "core" ? env.CORE : undefined
    const address = new URL(url)
    const secure = !!binding || address.protocol === "https:" || decide("loopback", [address.hostname]) === "yes"
    const send = decide("memory-peer", { name, owner, trusted: !!token || !!binding, scope, secure })
    if (send === "skip") continue
    if (send === "unsupported" || send === "failed") {
      report.peer_status[key] = send
      if (send === "failed") report.failed_peers.push(key)
      else report.unsupported_scopes.push(...(scope === "all" ? ["user", "global"] : [scope]))
      continue
    }
    try {
      const payload = { source_service: "bots", ...snapshot(state, send, sub, true) }
      const response = await fetchWithBinding(binding, url + "/api/context/system/sync", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json", "X-Blasto-Workspace-Id": workspace,
          ...(token && { Authorization: "Bearer " + token }) },
        body: JSON.stringify(payload),
      })
      requireValid(response.ok)
      const reply = await response.json<Body>()
      const data = reply.data ?? reply
      requireValid(reply.ok && object(data))
      const current = stores(db, shared)
      const fresh = peerSettings(shared, current.company, env)
      requireValid(fresh.peers[key] === url && fresh.token(name) === token)
      const receive = decide("memory-reply", { scope: send, owner, rows: push || Array.isArray(data.entries ?? data.delta),
        has_user: "user_ref" in data, same_user: data.user_ref === sub, same_org: data.org_id === org,
        supported: (Array.isArray(data.global_entries) || !!data.capabilities?.includes("context_global"))
          && !data.unsupported_scopes?.includes("global") })
      requireValid(receive !== "failed")
      const unsupported = scope !== "user" && (receive === "user" || receive === "unsupported")
      if (unsupported) report.unsupported_scopes.push("global")
      if (!push && receive !== "unsupported") report.merged_count += mergeSnapshot(current,
        { ...data, entries: data.entries ?? data.delta }, receive, "peer:" + name)
      report.peer_status[key] = unsupported ? "unsupported" : "ok"
    } catch (error) {
      if (error instanceof BlastoRuntimeError) throw error
      report.failed_peers.push(key)
      report.peer_status[key] = "failed"
    }
    state = stores(db, shared)
    config = peerSettings(shared, state.company, env)
  }
  report.unsupported_scopes = [...new Set(report.unsupported_scopes)]
  return report
}

type ImportStatus = "new" | "duplicate" | "forgotten_before" | "secret_removed" | "dropped_secret"
interface Classification {
  category: Entry["category"]
  confidence: number
  note: string
  status: ImportStatus
}
interface Candidate extends Classification {
  index: number
  candidate_id: string
  selected: boolean
  content: string
  pinned?: boolean
  redactions: string[]
  duplicate_of: string | null
}
interface Preview {
  actor: string
  scope: Scope
  source: string
  expires_at: string
  items: Candidate[]
}

const previewKey = (scope: Scope, id: string) => "memory_import_preview:" + scope + ":" + id
const expiryPrefix = "memory_import_expiry/"
const expiryKey = (expires: string, id: string) => expiryPrefix + expires + "/" + id

// Only the index is shared. A chronological scan lets the existing authorized
// alarm discard abandoned previews even if the workspace is never opened again.
export function expirePreviews(shared: SyncKvStorage) {
  for (const [key, locator] of shared.list<{ due: number; key: string }>({ prefix: expiryPrefix })) {
    if (locator.due > Date.now()) return locator.due
    shared.delete(locator.key)
    shared.delete(key)
  }
  return Infinity
}

function multiUser(shared: SyncKvStorage, user: string, owner: boolean) {
  // Looking at both ends is sufficient because each tenant has a single prefix.
  const otherTenant = owner && [false, true].some(reverse =>
    Array.from(shared.list({ prefix: "tenant/", reverse, limit: 1 })).some(([key]) => !key.startsWith("tenant/" + user + "/")))
  const otherMember = () => {
    for (const [, session] of shared.list<{ core_role: string; until: number }>({ prefix: "sso_session:" }))
      if (session.until > Date.now() && session.core_role !== "owner") return true
    for (const [, space] of shared.list<{ participants: { kind: string; id: string }[] }>({ prefix: "space/" }))
      if (space.participants.some(p => p.kind === "human" && p.id !== user)) return true
    for (const [, project] of shared.list<{ shares: { user_id: string }[] }>({ prefix: "project/" }))
      if (project.shares.some(share => share.user_id !== user)) return true
    return false
  }
  return recall("memory-team", { owner, other_tenant: otherTenant, other_member: owner && !otherTenant && otherMember() }) === "yes"
}

// Scrub the entire item before shortening it, including edits made during review.
function importText(value: string, global: boolean, limit: number) {
  const clean = scrubMemory(value.trim(), global)
  if (clean.content.length <= limit) return clean
  const marker = "[REDACTED]"
  const at = clean.content.lastIndexOf(marker, limit - 1)
  const cut = at >= 0 && at + marker.length > limit
  const prefix = clean.content.slice(0, cut ? limit - marker.length - 1 : limit).replace(/[\ud800-\udbff]$/, "").trim()
  const content = cut ? prefix + " " + marker : prefix
  return { ...clean, content }
}

function previewItems(s: Context, input: ImportItem[], skipped: number) {
  const global = s.scope === "global"
  const { length } = importPolicy()
  const counts = { new: 0, duplicate: 0, forgotten_before: 0, secret_removed: 0, dropped_secret: 0, skipped }
  const items: Candidate[] = []
  const saved = contentIndex(s)
  const seen = new Map<string, string>()
  for (let offset = 0; offset < input.length; offset += 200) {
    const batch = input.slice(offset, offset + 200)
    const clean = batch.map(row => importText(row.content, global, length))
    const decisions = rule<Classification[]>("memory-candidates", clean.map((item, i) => ({
      start: normalize(item.content.slice(0, 40)), category: batch[i].category ?? "", global,
      company_source: batch[i].scope === "global", contact: item.contact, empty: item.empty, redacted: !!item.redactions.length,
    })))
    decisions.forEach(({ category, confidence, status, note }, i) => {
      const { content, redactions, contact } = clean[i]
      const key = contentKey(category, content)
      const old = saved.get(key)
      const duplicate_of = old ? scrubContext(old.id, global) : seen.get(key) ?? null
      const state: Pick<Candidate, "status" | "selected"> = JSON.parse(recall("memory-status",
        { status, contact, matched: duplicate_of !== null, active: old?.active ?? true }))
      const index = items.length
      const candidate_id = "c" + (index + 1)
      items.push({ index, candidate_id, content, category, confidence, note, pinned: batch[i].pinned,
        redactions, duplicate_of, ...state })
      if (!duplicate_of) seen.set(key, candidate_id)
      counts[state.status]++
    })
  }
  return { items, counts: { ...counts, previously_forgotten: counts.forgotten_before, redacted: counts.secret_removed } }
}

function reviewedItems(preview: Preview, id: string, submitted: unknown[]) {
  const byId = new Map(preview.items.map(item => [item.candidate_id, item]))
  const { minimum, length } = importPolicy()
  const seen = new Set<number>()
  const items: Partial<Entry>[] = []
  const global = preview.scope === "global"
  const scrubRow = scrubPrivateKeyRows()
  for (const value of submitted) {
    const row = typeof value === "number" ? { index: value } : value
    requireValid(object(row) && (row.selected === undefined || typeof row.selected === "boolean"))
    const candidate = Number.isSafeInteger(row.index) ? preview.items[row.index] : byId.get(row.candidate_id)
    const known = !!candidate && (row.index === undefined || row.index === candidate.index) &&
      (row.candidate_id === undefined || row.candidate_id === candidate.candidate_id)
    const content = row.content === undefined ? candidate?.content ?? "" : row.content
    const category = row.category === undefined ? candidate?.category ?? "" : row.category
    requireValid(typeof content === "string" && typeof category === "string")
    const clean = importText(scrubRow(content), global, length)
    const action = decide("memory-commit", {
      known, repeated: !!candidate && seen.has(candidate.index), selected: row.selected ?? true,
      status: candidate?.status ?? "", category, empty: clean.empty, minimum, length: clean.content.length,
      unsafe: scrubContext(clean.content, global) !== clean.content,
    })
    if (!candidate || action === "invalid_request") throw new ContextError("invalid_request")
    seen.add(candidate.index)
    if (action === "skip") continue
    items.push({ content: clean.content, category: category as Entry["category"], pinned: candidate.pinned, confidence: candidate.confidence,
      source_service: "bots", source_ref: "import:" + preview.source + ":" + id })
  }
  return items
}

interface RequestContext {
  db: SyncKvStorage
  shared: SyncKvStorage
  env: Config
  user: string
  workspace: string
  prefix: string
  schedule: (at: number) => Promise<void>
  owner: boolean
  lang: Language
  forUser: (sub: string) => SyncKvStorage
}

export async function contextRoute(req: Request, parts: string[], params: URLSearchParams, d: Body,
                                   { db, shared, env, user, owner, workspace, prefix, schedule, lang, forUser }: RequestContext) {
  const action = decide("memory-route", [req.method, ...parts])
  if (!action) return
  const multipart = d instanceof FormData
  if (multipart) d = Object.fromEntries(d as FormData)
  const session = contextSessions.get(req)
  const actor = session ?? { sub: user, admin: globalAdmin(owner) }
  const peer = !!actor.peer
  const admin = actor.admin
  const items = action === "learn" ? [...(d.entry === undefined ? [] : [d.entry]),
    ...(Array.isArray(d.entries) ? d.entries : [])] : []
  if (action === "learn" && !items.length && "content" in d) items.push(d)
  let scope = params.get("scope") ?? d.scope
  if (action === "approve") scope = "global"
  if (scope === undefined && action === "learn") scope = items[0]?.scope
  requireValid(scope === undefined || typeof scope === "string")
  let outbound = false
  // A full response also has the other tier’s metadata. Its declared scope limits which
  // watermark to apply when a client echoes that response back.
  const globalFields = "global_entries" in d || (scope !== "user" && ("global_clear_epoch" in d || "global_cleared_at" in d))
  const mixed = action === "sync" && Array.isArray(d.entries) && d.entries.some((e: Entry) => e?.scope === "global")
  if (action === "sync") {
    requireValid(scope !== "")
    const plan = rule<{ scope: string; outbound: boolean }>("memory-sync", {
      scope: scope ?? "", peer, snapshot: ["source_service", "revision", "entries", "clear_epoch", "cleared_at"].some(k => k in d),
      global_fields: globalFields || mixed,
      personal_fields: (Array.isArray(d.entries) && d.entries.some((e: Entry) => e?.scope !== "global")) ||
        (scope !== "global" && ("clear_epoch" in d || "cleared_at" in d)),
    })
    scope = plan.scope
    outbound = plan.outbound
  }
  scope ??= "user"
  const importing = action === "preview" || action === "commit"
  const globalWrite = items.some(e => e?.scope === "global") || (action === "sync" && (globalFields || mixed))
    || (importing && d.scope === "global")
  const service = req.method === "GET" ? params.get("source_service") ?? undefined : d.source_service
  requireValid(service === undefined || typeof service === "string")
  const access = decide("memory-access", {
    action, scope, peer, admin, global_write: globalWrite, personal: scope !== "global",
    scope_mismatch: d.scope !== undefined && d.scope !== scope,
    user_ref: typeof d.user_ref === "string" ? d.user_ref : "", org: typeof d.org_id === "string" ? d.org_id : "",
    confirm: typeof d.confirm === "string" ? d.confirm : "", service: service ?? "",
    filter_pin: params.get("pinned") ?? "", format: params.get("format") ?? "json",
  })
  if (access !== "allow") throw new ContextError(access)
  requireValid(!multipart || action === "preview")
  // Await file parsing before reading the stores, so concurrent writes are included in duplicate checks.
  const parsed = action === "preview" ? await parseImport({ format: d.format ?? d.source ?? "auto", file: d.file, text: d.text }) : null
  if (peer && scope !== "global") db = forUser(d.user_ref)
  const ref = () => peer ? d.user_ref : decide("memory-user", { outbound: true, sub: actor.sub, local_owner: !session && owner })
  const state = stores(db, shared)
  const { user: personal, company } = state
  const s = scope === "global" ? company : personal
  const target = scope === "global" ? shared : db
  const metadata = (current = state) => ({
    service: "bots", scope, capabilities, can_edit_global: admin,
    revision: scope === "global" ? current.company.revision : current.user.revision,
    global_revision: current.company.revision, global_auto_learn: current.company.auto_learn,
    clear_epoch: peer && scope === "global" ? 0 : current.user.clear_epoch,
    cleared_at: peer && scope === "global" ? null : current.user.cleared_at,
    global_clear_epoch: current.company.clear_epoch, global_cleared_at: current.company.cleared_at,
  })
  if (action === "list" || action === "export") {
    const exp = action === "export"
    const entries = [...(scope === "global" ? [] : visible(personal, admin, params, exp)),
      ...(scope === "user" ? [] : visible(company, admin, params, exp))]
    if (exp) {
      const format = params.get("format") ?? "json"
      if (format === "markdown") return markdown(entries, lang)
      return { ...metadata(), entries }
    }
    return { ...metadata(), multi_user: multiUser(shared, user, owner), auto_learn: personal.auto_learn,
      ...peerSettings(shared, company, env).view(), entries }
  }
  if (parsed) {
    const { items, counts } = previewItems(s, parsed.items, parsed.skipped)
    const preview_id = "imp_" + crypto.randomUUID()
    const due = Date.now() + importPolicy().ttl
    const expires_at = new Date(due).toISOString()
    const key = previewKey(s.scope, preview_id)
    db.put(key, { actor: actor.sub, scope: s.scope, source: parsed.source, expires_at, items } satisfies Preview)
    shared.put(expiryKey(expires_at, preview_id), { due, key: prefix + key })
    // Wake the alarm to choose the earliest expiry or queued job across all workspaces.
    await schedule(Date.now())
    const candidates = items.map(item => item.status === "forgotten_before" ? { ...item, status: "previously_forgotten" } : item)
    return { ...metadata(), preview_id, expires_at, format_detected: parsed.format_detected, source: parsed.source,
      items, candidates, counts }
  }
  if (action === "commit") {
    const id = d.preview_id
    const key = previewKey(s.scope, typeof id === "string" ? id : "")
    const preview = db.get<Preview>(key)
    const remaining = preview ? Date.parse(preview.expires_at) - Date.now() : 0
    const allowed = decide("memory-preview", { same_actor: preview?.actor === actor.sub,
      same_scope: preview?.scope === s.scope, remaining })
    if (!preview || allowed !== "allow") {
      if (preview && remaining <= 0) expirePreviews(shared)
      throw new ContextError("not_found")
    }
    const submitted = d.items ?? d.selected_indices
    requireValid(Array.isArray(submitted) && (d.sync === undefined || typeof d.sync === "boolean"))
    const reviewed = reviewedItems(preview, id, submitted)
    const before = s.entries.length
    const { learned } = learnItems(s, reviewed, "learn", actor.sub)
    if (learned.length) save(target, s)
    // Consume before the first network await. A second commit cannot replay the writes.
    db.delete(key)
    shared.delete(expiryKey(preview.expires_at, id))
    const report = learned.length && d.sync !== false
      ? await syncWithPeers(state, scope, ref(), owner, workspace, env, true) : syncReport()
    return { ...metadata(), ...report, peers: report.peer_status, imported_count: learned.length,
      merged_count: learned.length - (s.entries.length - before), skipped_count: submitted.length - learned.length }
  }
  if (action === "settings") {
    const config = peerSettings(shared, company, env)
    settings(state, d, config, admin)
    return { ...metadata(), auto_learn: personal.auto_learn, ...config.view() }
  }
  if (action === "learn") {
    requireValid(d.entries === undefined || Array.isArray(d.entries))
    requireValid(d.explicit === undefined || typeof d.explicit === "boolean")
    requireValid(d.required === undefined || typeof d.required === "boolean")
    requireValid(items.every(object))
    const mode = decide("memory-learn", { explicit: d.explicit, global: scope === "global",
      suggested: items.some(e => e.status === "suggested") })
    const result = learnItems(s, items.map(e => ({ required: d.required, ...e })), mode as "learn" | "auto", actor.sub)
    if (result.learned.length) save(target, s)
    return { ...metadata(), ...result }
  }
  if (action === "approve") {
    requireValid(Array.isArray(d.ids) && d.ids.every((id: unknown) => typeof id === "string"))
    const ids = new Set(d.ids)
    const approved: Entry[] = []
    for (const old of s.entries) if (ids.has(old.id)) {
      const entry = change(s, "approve", {}, actor.sub, old)
      if (entry) approved.push(entry)
    }
    if (approved.length) save(target, s)
    return { ...metadata(), approved, approved_count: approved.length }
  }
  if (action === "clear") {
    requireValid(d.disable_auto_learn === undefined || typeof d.disable_auto_learn === "boolean")
    const start = s.revision
    const next = decide("memory-clear", { current: s.clear_epoch, enabled: s.auto_learn, disable: d.disable_auto_learn ?? false })
    if (next === "invalid_request") throw new ContextError(next)
    Object.assign(s, JSON.parse(next))
    s.cleared_at = new Date().toISOString()
    for (const old of s.entries) change(s, "clear", {}, actor.sub, old)
    save(target, s)
    const report = await syncWithPeers(state, scope, ref(), owner, workspace, env, true)
    return { ...metadata(), ...report, cleared_count: s.revision - start, auto_learn: personal.auto_learn }
  }
  if (action === "sync") {
    requireValid(d.revision === undefined || (Number.isSafeInteger(d.revision) && d.revision >= 0))
    requireValid(d.global_revision === undefined || (Number.isSafeInteger(d.global_revision) && d.global_revision >= 0))
    requireValid(d.source_service === undefined || (typeof d.source_service === "string" && d.source_service))
    requireValid(d.entries === undefined || Array.isArray(d.entries))
    requireValid(d.global_entries === undefined || Array.isArray(d.global_entries))
    if (mixed) d = { ...d, entries: d.entries.filter((e: Entry) => e?.scope !== "global"),
      global_entries: [...(d.global_entries ?? []), ...d.entries.filter((e: Entry) => e?.scope === "global")] }
    const report = outbound ? await syncWithPeers(state, scope, ref(), owner, workspace, env, false) : syncReport()
    if (!outbound) report.merged_count = mergeSnapshot(state, d, scope, actor.sub)
    const current = outbound ? stores(db, shared) : state
    const result = snapshot(current, scope, ref(), peer)
    const entries = result.entries ?? []
    const delta = entries.filter(e => current.user.changes["id/" + e.id] > (d.revision ?? 0))
    return { ...metadata(current), ...result, ...report, entries, delta }
  }
  const old = s.entries.find(e => e.id === parts[0])
  if (!old) return
  const { content, category, pinned, active, confidence, required } = d
  const patch = action === "pin" ? { pinned: pinned === undefined ? true : pinned }
    : action === "edit" ? { content, category, pinned, active, confidence, required } : {}
  const entry = change(s, action as Change, patch, actor.sub, old)
  save(target, s)
  return { ...metadata(), entry, ...(action === "forget" && { forgotten: true }) }
}
