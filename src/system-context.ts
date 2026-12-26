import { recall, rule } from "./blasto-runtime.ts"
import { MEMORY_TOKENS, selectMemories } from "./context-budget.ts"
import { fetchWithBinding } from "./core-connection.ts"

export const api_version = "2026-12-22"
export const capabilities = ["system_context", "worksheets", "structured_questions"]
export const categories = ["background", "interest", "preference", "convention", "project_learning", "goal"] as const
const services = ["core", "vibe", "bots", "vibe-mobile", "bots-mobile", "vibe-app", "bots-app"] as const
export interface Entry {
  id: string
  category: typeof categories[number]
  content: string
  source_service: typeof services[number]
  source_ref: string
  confidence: number
  pinned: boolean
  active: boolean
  updated_at: string
  version: number
}
interface Context {
  auto_learn: boolean
  peers: { core_url: string; vibe_url: string; bots_url: string }
  entries: Entry[]
  changes: Record<string, number>
  revision: number
}
export function context(db: SyncKvStorage): Context {
  return db.get<Context>("system_context") ?? {
    auto_learn: true, peers: { core_url: "", vibe_url: "", bots_url: "" }, entries: [], changes: {}, revision: 0,
  }
}

export function requireValid(value: unknown, message = "Invalid request"): asserts value {
  if (!value) throw Error(message)
}
export function object(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}
const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase()
function validate(e: Entry) {
  requireValid(typeof e.id === "string" && e.id.trim() && typeof e.category === "string" &&
    typeof e.content === "string" && e.content.trim() && typeof e.source_service === "string" &&
    typeof e.source_ref === "string" && typeof e.active === "boolean" && typeof e.pinned === "boolean" &&
    Number.isFinite(e.confidence) && Number.isSafeInteger(e.version) && typeof e.updated_at === "string" &&
    recall("memory-entry", { category: e.category, source_service: e.source_service, confidence: e.confidence, version: e.version,
      utc_time: /T.*(Z|\+00:00)$/.test(e.updated_at) && Number.isFinite(Date.parse(e.updated_at)) }) === "yes", "Invalid context entry")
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
function update(s: Context, d: Partial<Entry>, old?: Entry) {
  requireValid(object(d) && Object.values(d).every(v => v !== null), "Invalid context entry")
  const e = validate({
    id: old?.id ?? d.id ?? crypto.randomUUID(),
    category: d.category ?? old?.category ?? "project_learning",
    content: (d.content ?? old?.content ?? "").trim(),
    source_service: d.source_service ?? old?.source_service ?? "bots",
    source_ref: d.source_ref ?? old?.source_ref ?? "",
    confidence: d.confidence ?? old?.confidence ?? 1,
    active: d.active ?? true,
    pinned: d.pinned ?? old?.pinned ?? false,
    version: (old?.version ?? 0) + 1,
    updated_at: new Date(Math.max(Date.now(), old ? Date.parse(old.updated_at) + 1 : 0)).toISOString(),
  })
  return storeEntry(s, e, old)
}
export function learn(db: SyncKvStorage, items: Partial<Entry>[], explicit = false) {
  const s = context(db)
  if (!explicit && !s.auto_learn) return { skipped: true, learned: [], revision: s.revision }
  const learned: Entry[] = []
  for (const item of items) {
    requireValid(object(item))
    const old = match(s, item)
    if (!explicit && old && !old.active) continue
    learned.push(update(s, item, old))
  }
  if (learned.length) db.put("system_context", s)
  return { learned, entries: s.entries, revision: s.revision }
}

/** Forgets what a refused message taught, so its text cannot reach a later prompt as a note. */
export function forgetRefused(db: SyncKvStorage, messageId: string) {
  const s = context(db)
  const refused = s.entries.filter(e => recall("memory-refused", {
    same_source: e.source_service === "bots" && e.source_ref === messageId, active: e.active, version: e.version,
  }) === "yes")
  for (const entry of refused) update(s, { active: false, pinned: false }, entry)
  if (refused.length) db.put("system_context", s)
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

// A peer revision belongs to that peer. Exchange complete snapshots, including tombstones.
export async function syncWithPeers(s: Context, coreBinding?: Fetcher) {
  const entries: Entry[] = []
  const failed: string[] = []
  for (const key of ["core_url", "vibe_url"] as const) {
    const url = s.peers[key]
    if (!url) continue
    try {
      const response = await fetchWithBinding(key === "core_url" ? coreBinding : undefined, url + "/api/context/system/sync", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_service: "bots", revision: s.revision, entries: s.entries }),
      })
      requireValid(response.ok)
      const data = await response.json<{ ok: boolean; entries?: Entry[]; delta?: Entry[] }>()
      const incoming = data.entries ?? data.delta
      requireValid(data.ok && Array.isArray(incoming))
      entries.push(...incoming.map(validate))
    } catch {
      failed.push(key)
    }
  }
  return { entries, failed }
}
function merge(s: Context, incoming: Entry) {
  const e = validate(incoming)
  const old = match(s, e)
  if (old) {
    const winner = recall("memory-merge", { time: Date.parse(e.updated_at) - Date.parse(old.updated_at),
      versions: e.version - old.version, active: e.active, old_active: old.active, pinned: e.pinned, old_pinned: old.pinned })
    if (winner === "keep") return
  }
  const next = {
    id: old?.id ?? e.id, category: e.category, content: e.content, source_service: e.source_service,
    source_ref: e.source_ref, confidence: e.confidence, active: e.active, pinned: e.active && e.pinned,
    updated_at: e.updated_at, version: e.version,
  }
  storeEntry(s, next, old)
}

export async function contextRoute(db: SyncKvStorage, method: string, id: string, params: URLSearchParams,
                                   d: Record<string, any>, coreBinding?: Fetcher) {
  let s = context(db)
  if (!id && method === "GET") {
    const category = params.get("category"), q = normalize(params.get("q") || "")
    const entries = s.entries.filter(e => (e.active || params.get("include_forgotten") === "true") &&
      (!category || category === e.category) && normalize(e.content).includes(q))
    return { auto_learn: s.auto_learn, peers: s.peers, revision: s.revision, service: "bots", capabilities, entries }
  }
  if (id === "learn" && method === "POST") {
    requireValid(d.entries === undefined || Array.isArray(d.entries))
    requireValid(d.explicit === undefined || typeof d.explicit === "boolean")
    const items = [...(d.entry === undefined ? [] : [d.entry]), ...(d.entries ?? [])]
    return learn(db, items, d.explicit === true)
  }
  if (id === "settings" && method === "PUT") {
    if ("auto_learn" in d) {
      requireValid(typeof d.auto_learn === "boolean")
      s.auto_learn = d.auto_learn
    }
    requireValid(d.peers === undefined || object(d.peers))
    for (const key of ["core_url", "vibe_url", "bots_url"] as const) {
      const value = d.peers?.[key] ?? d[key]
      if (value === undefined) continue
      requireValid(typeof value === "string")
      if (value) {
        const url = new URL(value)
        requireValid(["https:", "http:"].includes(url.protocol) && !url.username && !url.password &&
          !url.search && !url.hash, "Invalid peer URL")
      }
      s.peers[key] = value.replace(/\/+$/, "")
    }
    s.revision++
    db.put("system_context", s)
    return { auto_learn: s.auto_learn, peers: s.peers, revision: s.revision }
  }
  if (id === "sync" && method === "POST") {
    requireValid(d.revision === undefined || (Number.isSafeInteger(d.revision) && d.revision >= 0), "Invalid revision")
    requireValid(d.entries === undefined || Array.isArray(d.entries), "Invalid entries")
    const outbound = !("entries" in d || "source_service" in d || "revision" in d)
    const peers = outbound ? await syncWithPeers(s, coreBinding) : { entries: d.entries ?? [], failed: [] }
    // Other requests may have completed during peer I/O.
    s = context(db)
    const start = s.revision
    for (const e of peers.entries) merge(s, e)
    if (s.revision !== start) db.put("system_context", s)
    const delta = s.entries.filter(e => s.changes["id/" + e.id] > (d.revision ?? 0))
    return { service: "bots", revision: s.revision, merged_count: s.revision - start,
      entries: s.entries, delta, failed_peers: peers.failed }
  }
  if (id && (method === "PATCH" || method === "DELETE")) {
    const old = s.entries.find(e => e.id === id)
    if (!old) return
    const forgotten = method === "DELETE"
    const { content, category, pinned, active = old.active, confidence } = d
    const entry = update(s, forgotten ? { active: false, pinned: false } : { content, category, pinned, active, confidence }, old)
    db.put("system_context", s)
    return { entry, revision: s.revision, ...(forgotten && { forgotten }) }
  }
}
