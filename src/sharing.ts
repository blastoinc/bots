import { decide, rule } from "./blasto-runtime.ts"
import { actionContext, guardDownstream } from "./trust.ts"
import type { Settings } from "./core-connection.ts"
import { API_VERSION as api_version } from "./core-client.ts"
import type { Bot } from "./team.ts"
import { validUrl } from "./onboarding.ts"
import { type AttachmentRef, blank, resolveAttachments, shareAttachments } from "./attachments.ts"

export interface Context {
  user: string
  workspace: string
  prefix: string
}

const identifier = (v: unknown): v is string => typeof v === "string" && decide("identifier", [v]) === "yes"
// The installation owner. Keep that account's original storage keys across username changes and upgrades.
function ownerAccount(db: SyncKvStorage) {
  const owner = db.get<{ user_id?: string; username: string }>("owner")
  return owner?.user_id ?? owner?.username
}
export function principal(db: SyncKvStorage) {
  const account = ownerAccount(db)
  return identifier(account) ? account : "default"
}

export function identity(req: Request, db: SyncKvStorage): Context {
  // The gate authenticates the installation owner, or sets the header for other Blasto Core users.
  return workspaceIdentity(db, req.headers.get("X-Blasto-User-Id"), req.headers.get("X-Blasto-Workspace-Id") ?? "default")
}

export function workspaceIdentity(db: SyncKvStorage, header: string | null, workspace: string): Context {
  const account = ownerAccount(db)
  const { valid, user, prefix } = rule<{ valid: boolean, user: string, prefix: string }>("identity", {
    account: typeof account === "string" ? account : "", has_user: header !== null, user: header ?? "", workspace,
  })
  if (!valid) throw Error("Invalid workspace or user")
  return { user, workspace, prefix }
}

// The installation owner stays Core's default account in every workspace.
export function coreUser(db: SyncKvStorage, { user, prefix }: Context) {
  return prefix && user !== principal(db) ? user : undefined
}

type Role = "viewer" | "collaborator" | "editor" | "admin"
interface Owned {
  owner_user_id: string
  workspace_id: string
}
interface Share {
  user_id: string
  role: Role
}
interface Project extends Owned {
  id: string
  shares: Share[]
}
interface Participant {
  id: string
  kind: "human" | "bot"
  role: Role
  display_name: string
  email?: string
  bot_id?: string
  visibility_scope?: Bot["visibility_scope"]
  joined_at: string
}
interface Space extends Owned {
  id: string
  kind: "shared_space"
  name: string
  description?: string
  scope: "workspace" | "shared" | "system_wide"
  project_id?: string
  participants: Participant[]
  created_at: string
  updated_at: string
}

export const collaborationCapabilities = {
  multi_tenant_workspaces: true, project_sharing: true, system_wide_bots: true,
  shared_spaces: true, vibe_bot_activity: true,
}

const json = Response.json.bind(Response)
const forbidden = () => json({ error: "Forbidden" }, { status: 403 })
const missing = () => json({ error: "Not found" }, { status: 404 })
function text(value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw Error("Expected nonempty text")
  return value.trim()
}
function strings(value: unknown) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw Error("Expected a list")
  return value.map(text)
}
function role(value: any): Role {
  if (typeof value !== "string" || decide("role", [value]) !== "yes") throw Error("Invalid role")
  return value as Role
}

function ownership(db: SyncKvStorage, { user, workspace }: Context) {
  const owns = (x: Owned) => x.owner_user_id === user && x.workspace_id === workspace
  const project = (key: string) => db.get<Project>("project/" + key)
  const access = (p?: Project) => p && (owns(p) ? "admin" : p.shares.find(s => s.user_id === user)?.role)
  return { owns, project, access }
}

// A bot ID limits the view to what that bot may see. Without one, the signed-in person is the reader.
const member = (s: Space, user: string) => s.participants.find(m => m.kind === "human" && m.id === user)
interface SpaceAccess { visible: boolean, can_post: boolean, can_manage: boolean }
function spaceAccess(db: SyncKvStorage, context: Context, botId?: string | null, actor?: Bot) {
  const { owns, project, access } = ownership(db, context)
  const facts = (s: Space) => {
    const human = member(s, context.user), bot = actor && s.participants.find(m => m.bot_id === actor.id)
    return {
      reader: actor ? "bot" : botId == null ? "person" : "unknown", owns: owns(s), scope: s.scope,
      same_workspace: s.workspace_id === context.workspace, member: !!human, human_role: human?.role ?? "",
      project_role: (s.project_id && access(project(s.project_id))) || "",
      bot_member: !!bot, bot_role: bot?.role ?? "", bot_scope: actor?.visibility_scope ?? "",
    }
  }
  return (spaces: Space[]) => {
    const results: SpaceAccess[] = []
    for (let i = 0; i < spaces.length; i += 500) results.push(...rule<SpaceAccess[]>("space-access", spaces.slice(i, i + 500).map(facts)))
    return results
  }
}

/** Whether the signed-in person may read a space, or post in it. */
export function spaceAllows(db: SyncKvStorage, context: Context, id: string, action: "read" | "post") {
  const space = db.get<Space>("space/" + id)
  if (!space) return false
  const { visible, can_post } = spaceAccess(db, context)([space])[0]
  return visible && (action === "read" || can_post)
}

export async function collaborate(db: SyncKvStorage, context: Context, bots: Bot[], vibeUrl: string | undefined,
  req: Request, [, route, id, sub, target]: RegExpMatchArray, d: Record<string, any>, settings: Settings) {
  const get = req.method === "GET", post = req.method === "POST", remove = req.method === "DELETE"
  const { user, workspace } = context
  const owner = { owner_user_id: user, workspace_id: workspace }
  const { owns, project, access } = ownership(db, context)
  const now = new Date().toISOString()
  const list = <T>(prefix: string, limit?: number) => Array.from(db.list<T>({ prefix, reverse: true, limit }), ([, value]) => value)

  function guardMessage(bot_id: string, payload: object) {
    return guardDownstream(settings, "message.send", { workspace_id: workspace, ...payload },
      { ...d, bot_id, task_id: d.task_id ?? crypto.randomUUID() }, actionContext(req, d))
  }

  if (route === "projects") {
    if (get && id === "shared" && !sub) {
      const projects = list<Project>("project/").flatMap(({ shares, ...p }) => {
        const share = shares.find(s => s.user_id === user)
        return share ? [{ ...p, project_id: p.id, role: share.role }] : []
      })
      return json({ projects })
    }
    if (!id || sub !== "shares") return missing()
    const p = project(id) ?? { ...owner, id, shares: [] }
    if (access(p) !== "admin") return forbidden()
    if (get && !target) return json({ shares: p.shares })
    if (post && !target) {
      if (!identifier(d.user_id) || d.user_id === p.owner_user_id) throw Error("Invalid recipient")
      const share = { user_id: d.user_id, role: role(d.role ?? "viewer") }
      p.shares = [...p.shares.filter(s => s.user_id !== share.user_id), share]
      db.put("project/" + id, p)
      return json({ share })
    }
    if (remove && target) {
      if (!p.shares.some(s => s.user_id === target)) return missing()
      p.shares = p.shares.filter(s => s.user_id !== target)
      db.put("project/" + id, p)
      return json({ ok: true })
    }
  }

  if (route === "vibe") {
    const scoped = id === "projects" && sub && /^[\w-]+$/.test(sub) && target === "activity"
    if (!scoped && !(id === "activity" && !sub && get)) return missing()
    const p = scoped ? project(sub) : undefined
    if (p && !access(p)) return forbidden()
    if (get) {
      const entries = []
      const allowed = new Map<string, boolean>()
      for (const [, entry] of db.list<{ project_id: string }>({ prefix: "activity/", reverse: true })) {
        const key = entry.project_id
        if (scoped && key !== sub) continue
        if (!allowed.has(key)) allowed.set(key, !!access(project(key)))
        if (allowed.get(key)) entries.push(entry)
        if (entries.length === 100) break
      }
      return json({ api_version, entries })
    }
    if (!post) return missing()
    if (access(p) === "viewer") return forbidden()
    const bot = d.bot_id === undefined ? bots[0] : bots.find(b => b.id === d.bot_id)
    if (!bot) return missing()
    const base = textIfSet(d.vibe_url) ?? vibeUrl
    if (base && !validUrl(base)) throw Error("Invalid Blasto Vibe URL")
    const activity = {
      project_id: sub, workspace_id: workspace,
      author: { kind: "bot", id: bot.id, name: bot.name, bot_id: bot.id },
      kind: text(d.kind ?? "activity"), message: text(d.message), tags: strings(d.tags),
      marked: d.marked === true, mark_label: textIfSet(d.mark_label), target_ref: textIfSet(d.target_ref),
    }
    const preview = await guardMessage(bot.id, { ...activity, destination: base })
    if (preview) return json(preview)
    if (JSON.stringify(project(sub)) !== JSON.stringify(p)) return forbidden()
    const entry = { ...activity, id: crypto.randomUUID(), created_at: now }
    if (!p) db.put("project/" + sub, { ...owner, id: sub, shares: [] })
    append(db, "activity/", entry)
    let forwarded = false
    if (base) {
      const endpoint = base.replace(/\/$/, "") + "/api/projects/" + sub + "/activity"
      forwarded = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(entry),
        redirect: "manual", signal: AbortSignal.timeout(10000),
      }).then(r => r.ok, () => false)
    }
    return json({ api_version, entry, forwarded })
  }

  if (route !== "spaces") return missing()
  const botId = new URL(req.url).searchParams.get("bot_id") ?? req.headers.get("X-Blasto-Bot-Id")
    ?? (sub === "messages" ? d.bot_id ?? d.author?.bot_id : undefined)
  const actor = bots.find(b => b.id === botId)
  const access_to = spaceAccess(db, context, botId, actor)
  if (get && !id) {
    const spaces = list<Space>("space/"), allowed = access_to(spaces)
    return json({ spaces: spaces.map((s, i) => ({ ...s, can_post: allowed[i].can_post })).filter((_, i) => allowed[i].visible) })
  }
  if (post && !id) {
    if (botId != null) return forbidden()
    const scope = d.scope ?? "workspace"
    if (!["workspace", "shared", "system_wide"].includes(scope)) throw Error("Invalid scope")
    const project_id = textIfSet(d.project_id)
    if (project_id && !/^[\w-]+$/.test(project_id)) throw Error("Invalid project ID")
    const linked = project_id && project(project_id)
    if (linked && access(linked) !== "admin") return forbidden()
    const space: Space = {
      ...owner, id: crypto.randomUUID(), kind: "shared_space", scope, project_id,
      name: text(d.name), description: textIfSet(d.description), created_at: now, updated_at: now,
      participants: [{ id: user, kind: "human", display_name: user, role: "admin", joined_at: now }],
    }
    if (project_id && !linked) db.put("project/" + project_id, { ...owner, id: project_id, shares: [] })
    db.put("space/" + space.id, space)
    return json({ space })
  }
  const s = db.get<Space>("space/" + id)
  if (!s) return missing()
  const save = () => db.put("space/" + id, { ...s, updated_at: now })
  const { visible, can_post, can_manage } = access_to([s])[0]
  if (sub === "participants") {
    if (!can_manage) return forbidden()
    if (remove && target) {
      if (target === s.owner_user_id) return forbidden()
      s.participants = s.participants.filter(m => m.id !== target)
      save()
      return json({ ok: true })
    }
    if (!post || target) return missing()
    const kind = d.kind ?? (d.bot_id ? "bot" : "human")
    const memberId = kind === "bot" ? d.bot_id ?? d.id : d.user_id ?? d.id
    if (!identifier(memberId) || !["bot", "human"].includes(kind)) throw Error("Invalid participant")
    if (s.participants.some(m => m.id === memberId)) throw Error("Already a participant")
    const participant: Participant = {
      kind, id: memberId, role: role(d.role ?? "collaborator"), joined_at: now,
      display_name: text(d.display_name ?? memberId),
    }
    if (kind === "bot") {
      if (!owns(s)) return forbidden()
      const bot = bots.find(b => b.id === memberId)
      if (!bot) return missing()
      if (s.scope === "system_wide" && bot.visibility_scope !== "system_wide") return forbidden()
      Object.assign(participant, { bot_id: bot.id, display_name: bot.name, visibility_scope: bot.visibility_scope })
    } else {
      participant.email = textIfSet(d.email)
    }
    s.participants.push(participant)
    save()
    return json({ participant })
  }
  if (!visible) return forbidden()
  if (sub !== "messages" || target) return missing()
  const prefix = "chat/" + id + "/"
  if (get) return json({ messages: list(prefix, 100).reverse() })
  if (!post) return missing()
  if (!can_post) return forbidden()
  const author = actor
    ? { id: actor.id, kind: "bot", bot_id: actor.id, display_name: actor.name }
    : { id: user, kind: "human", display_name: member(s, user)?.display_name ?? user }
  const attachments: AttachmentRef[] = resolveAttachments(db, context, d.attachment_ids)
  const content = attachments.length && blank(d.content) ? "" : text(d.content)
  const postBody = { space_id: id, author, content, mentions: strings(d.mentions), ...(attachments.length > 0 && { attachments }) }
  if (actor) {
    const preview = await guardMessage(actor.id, postBody)
    if (preview) return json(preview)
    // Membership may have changed while Core evaluated the message.
    if (JSON.stringify(db.get("space/" + id)) !== JSON.stringify(s)) return forbidden()
  } else if (d.dry_run) return missing()
  const message = { ...postBody, id: crypto.randomUUID(), created_at: now }
  append(db, prefix, message)
  shareAttachments(db, attachments, id)
  save()
  return json({ message })
}

function textIfSet(value: unknown) {
  return value == null || value === "" ? undefined : text(value)
}

function append(db: SyncKvStorage, prefix: string, value: unknown) {
  const seq = (db.get<number>("sharedSeq") ?? 0) + 1
  db.put("sharedSeq", seq)
  db.put(prefix + String(seq).padStart(16, "0"), value)
}

// Starter IDs repeat across workspaces. Only update spaces belonging to this team.
export function syncParticipant(db: SyncKvStorage, context: Context, bot: Bot, removed = false) {
  for (const [key, space] of db.list<Space>({ prefix: "space/" })) {
    if (space.workspace_id !== context.workspace || space.owner_user_id !== context.user) continue
    const member = space.participants.find(p => p.bot_id === bot.id)
    if (!member) continue
    if (removed || (space.scope === "system_wide" && bot.visibility_scope !== "system_wide"))
      space.participants = space.participants.filter(p => p !== member)
    else {
      member.visibility_scope = bot.visibility_scope
      member.display_name = bot.name
    }
    db.put(key, { ...space, updated_at: new Date().toISOString() })
  }
}
