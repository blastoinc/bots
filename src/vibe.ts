import type { Settings } from "./core-connection.ts"
import type { Message } from "./team.ts"

interface ProjectInput {
  name: string
  description?: string
  parent_id?: string
  repo?: string
}
interface Project extends ProjectInput {
  id: string
}
interface Action {
  type: "create_subproject" | "create_task" | "create_artifact"
  title: string
  description?: string
  content?: string
}
interface Entry {
  id?: string
  event_id?: string
  type?: string
  text?: string
  [key: string]: unknown
}
export interface Context {
  project: Project
  subprojects: Project[]
  entries: Entry[]
}

function normalize(entry: Entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw Error("Invalid context entry")
  const key = entry.event_id ?? entry.id ?? crypto.randomUUID()
  if (typeof key !== "string" || !key.trim() || key.length > 256) throw Error("Invalid event ID")
  return { ...entry, event_id: key }
}

function unique(entries: Entry[]) {
  const events = new Map<string, Entry>()
  for (const entry of entries.map(normalize)) {
    if (!events.has(entry.event_id)) events.set(entry.event_id, entry)
  }
  return [...events.values()]
}

export class VibeBridgeClient {
  constructor(private db: SyncKvStorage, private settings: Pick<Settings, "vibe_url" | "vibe_token"> = {}) {}

  private async request<T>(path: string, body?: unknown, method = body ? "POST" : "GET") {
    const { vibe_url = "", vibe_token } = this.settings
    const res = await fetch(vibe_url.replace(/\/$/, "") + "/api/projects" + path, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json", ...(vibe_token ? { Authorization: "Bearer " + vibe_token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) throw Error("Vibe returned HTTP " + res.status)
    try {
      return await res.json<T>()
    } catch {
      throw Error("Invalid Vibe response")
    }
  }

  async listProjects(query = ""): Promise<Project[]> {
    if (this.settings.vibe_url)
      return (await this.request<{ projects: Project[] }>(query ? "?q=" + encodeURIComponent(query) : "")).projects
    return Array.from(this.db.list<Project>({ prefix: "vibe/project/" }), x => x[1])
      .filter(p => p.name.toLowerCase().includes(query.toLowerCase()))
  }

  private project(id: string) {
    const project = this.db.get<Project>("vibe/project/" + id)
    if (!project) throw Error("Unknown Vibe project")
    return project
  }

  async createProject(input: ProjectInput): Promise<Project> {
    if (this.settings.vibe_url) return (await this.request<{ project: Project }>("", input)).project
    if (input.parent_id) this.project(input.parent_id)
    const project = { ...input, id: crypto.randomUUID() }
    this.db.put("vibe/project/" + project.id, project)
    return project
  }

  async updateProject(id: string, patch: Partial<Pick<ProjectInput, "name" | "description">>): Promise<Project> {
    if (this.settings.vibe_url)
      return (await this.request<{ project: Project }>("/" + encodeURIComponent(id), patch, "PATCH")).project
    const project = { ...this.project(id), ...patch }
    this.db.put("vibe/project/" + id, project)
    return project
  }

  async listContext(projectId: string, limit?: number): Promise<Entry[]> {
    if (this.settings.vibe_url) {
      const data = await this.request<{ entries: Entry[] }>("/" + encodeURIComponent(projectId) + "/context")
      const entries = unique(data.entries)
      return limit ? entries.slice(-limit) : entries
    }
    this.project(projectId)
    const rows = this.db.list<Entry>({ prefix: "vibe/context/" + projectId + "/", reverse: true, limit })
    return Array.from(rows, row => row[1]).reverse()
  }

  private async postEntry(projectId: string, event: Entry) {
    return (await this.request<{ entry: Entry }>("/" + encodeURIComponent(projectId) + "/context", event)).entry
  }

  async appendContext(projectId: string, entry: Entry): Promise<Entry> {
    const event = normalize(entry)
    if (this.settings.vibe_url) {
      const existing = (await this.listContext(projectId)).find(e => e.event_id === event.event_id)
      return existing ?? this.postEntry(projectId, event)
    }
    this.project(projectId)
    const index = "vibe/event/" + projectId + "/" + event.event_id
    const existing = this.db.get<string>(index)
    if (existing) return this.db.get<Entry>(existing)!
    const seq = (this.db.get<number>("vibe/seq") ?? 0) + 1
    const key = "vibe/context/" + projectId + "/" + String(seq).padStart(16, "0")
    this.db.put("vibe/seq", seq)
    this.db.put(key, event)
    this.db.put(index, key)
    return event
  }

  async performAction(projectId: string, action: Action) {
    if (this.settings.vibe_url)
      return this.request<{ project?: Project; task?: Action; artifact?: Action }>("/" + encodeURIComponent(projectId) + "/actions", action)
    this.project(projectId)
    const item = { ...action, id: crypto.randomUUID(), project_id: projectId }
    const result = action.type === "create_subproject"
      ? { project: await this.createProject({ name: action.title, description: action.description, parent_id: projectId }) }
      : action.type === "create_task" ? { task: item } : { artifact: item }
    await this.appendContext(projectId, item)
    return result
  }

  linked(thread: string) {
    const link = this.db.get<Context & { source: string }>("vibe/link/" + thread)
    if (link && link.source === this.settings.vibe_url) {
      const { source, ...context } = link
      return context
    }
  }

  async syncContext(threadId: string, projectId: string, entries: Entry[] = [], recentOnly = false) {
    const projects = await this.listProjects()
    const project = projects.find(p => p.id === projectId)
    if (!project) throw Error("Unknown Vibe project")
    const batch = unique(entries)
    const known = this.settings.vibe_url && batch.length
      ? new Set((await this.listContext(projectId)).map(e => e.event_id))
      : undefined
    for (const entry of batch) {
      const event = { ...entry, thread_id: threadId }
      if (!known) await this.appendContext(projectId, event)
      else if (!known.has(event.event_id)) await this.postEntry(projectId, event)
    }
    const context: Context = {
      project,
      subprojects: projects.filter(p => p.parent_id === projectId),
      entries: await this.listContext(projectId, recentOnly ? 20 : undefined),
    }
    this.db.put("vibe/link/" + threadId, { ...context, entries: context.entries.slice(-20), source: this.settings.vibe_url })
    return context
  }

  async record(message: Message) {
    const link = this.linked(message.thread)
    if (!link) return
    try {
      await this.syncContext(message.thread, link.project.id, [{ ...message, type: "message" }], true)
    } catch {
      // Keep chat available with the last successful snapshot.
      return "Vibe sync failed. Retry with event ID " + message.id
    }
  }
}
