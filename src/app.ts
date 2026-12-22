import { advance, initial, validUrl, view, type Setup } from "./onboarding.ts"
import { starters } from "./seed.ts"
import { type Bot, type Room, type Message, handoff, parseDirectives, payload, recipients } from "./team.ts"
import { defaults, type Settings, foreman, answer } from "./foreman.ts"
import { VibeBridgeClient } from "./vibe.ts"
import { defaultStorage, fields, validateStorage, type StorageConfig } from "./storage_config.ts"

export const API_VERSION = "2026-12-22"
const capabilities = {
  vibe_bridge: true,
  bidirectional_context_sync: true,
  chat_project_actions: true,
  storage_backends: {
    database: Object.keys(fields.database),
    object_storage: Object.keys(fields.object_storage),
  },
}
const metadata = { ok: true, api_version: API_VERSION, capabilities }

export interface Config {
  VIBE_URL?: string
  VIBE_API_TOKEN?: string
  [name: `VIBE_${string}_TOKEN`]: string | undefined
  AI?: Ai
  FOREMAN_URL?: string
  FOREMAN_API_TOKEN?: string
}
interface Team {
  bots: Bot[]
  rooms: Room[]
  settings: Settings
}
interface Turn {
  bot: string
  hop: number
  job?: string
  deadline?: number
}
interface Work {
  thread: string
  turns: Turn[]
  due: number
}

const json = Response.json.bind(Response)
const uuid = () => crypto.randomUUID()
function check(ok: unknown, message = "Invalid request"): asserts ok {
  if (!ok) throw Error(message)
}
function field(value: unknown, required = false) {
  check(typeof value === "string" && (!required || value.trim()), "Missing or invalid text")
  return required ? value.trim() : value
}
function tokenName(value?: string): value is `VIBE_${string}_TOKEN` {
  return !!value && /^VIBE_[A-Z0-9_]+_TOKEN$/.test(value)
}
function redact(text: string, token = "") {
  return token.length >= 8 ? text.replaceAll(token, "[redacted]") : text
}
function errorText(e: unknown, token = "") {
  return redact(e instanceof Error ? e.message : "Request failed", token)
}

export class App {
  private settingUp = false

  constructor(
    private db: SyncKvStorage,
    private env: Config,
    private schedule: (at: number) => Promise<void>,
  ) {}

  settings(saved: Settings) {
    const token = tokenName(saved.vibe_token) ? this.env[saved.vibe_token] : undefined
    return {
      ...saved,
      vibe_url: this.env.VIBE_URL || saved.vibe_url || "",
      vibe_token: this.env.VIBE_API_TOKEN || token || "",
      foreman_url: this.env.FOREMAN_URL || saved.foreman_url,
      foreman_token: this.env.FOREMAN_API_TOKEN || saved.foreman_token,
    }
  }

  messages(thread: string, limit?: number) {
    return Array.from(
      this.db.list<Message>({ prefix: "msg/" + thread + "/", reverse: true, limit }),
      (x) => x[1],
    ).reverse()
  }

  add(
    thread: string,
    text: string,
    sender_type: Message["sender_type"] = "system",
    sender = "System",
    hop = 0,
    to?: string,
  ) {
    const seq = (this.db.get<number>("seq") || 0) + 1
    const msg = { id: uuid(), thread, sender_type, sender, text, hop, to, created_at: new Date().toISOString() }
    this.db.put("seq", seq)
    this.db.put("msg/" + thread + "/" + String(seq).padStart(16, "0"), msg)
    return msg
  }

  async fetch(req: Request) {
    try {
      const method = req.method
      const url = new URL(req.url)
      const match = url.pathname.match(
        /^\/api\/(capabilities|storage|vibe|state|settings|bots|rooms|threads|foreman|onboarding)(?:\/([\w-]+)(?:\/([\w-]+)(?:\/([\w-]+))?)?)?$/,
      )
      const missing = () => json({ ok: false, api_version: API_VERSION, error: "Not found" }, { status: 404 })
      if (!match) return missing()
      const [, route, id, sub, fileId] = match
      const write = method === "POST" || method === "PUT"
      const emptyTest = route === "storage" && id === "test" && method === "POST" && !req.body
      const d = write && !emptyTest ? await req.json<Record<string, any>>().catch(() => null) : {}
      check(d && typeof d === "object" && !Array.isArray(d))
      const stored = this.db.get<Team>("team")
      // Show the starter team in memory until the first mutation persists it; GETs never write.
      const team = stored ?? { ...starters(), settings: { ...defaults } }
      const { bots, rooms, settings } = team
      const s = this.settings(settings)
      const vibe = new VibeBridgeClient(this.db, s)
      const result = (data: object) => json({ ok: true, api_version: API_VERSION, ...data })
      if (route === "capabilities" && !id && method === "GET") return json({ ...metadata, service: "bots" })
      if (route === "storage" && !sub) {
        const current = this.db.get<StorageConfig>("storage/config") ?? defaultStorage
        if (id === "config" && method === "GET") return result({ config: current })
        const test = id === "test" && method === "POST"
        if (!test && !(id === "config" && (method === "PUT" || method === "POST"))) return missing()
        const { config, checks } = validateStorage(test && !Object.keys(d).length ? current : d, current)
        if (!config) return json({ ok: false, api_version: API_VERSION, error: "Invalid storage settings", checks }, { status: test ? 200 : 400 })
        if (!test) this.db.put("storage/config", config)
        return result({ config, checks })
      }
      if (route === "vibe" && id === "projects") {
        if (!sub && method === "GET")
          return result({ projects: await vibe.listProjects(url.searchParams.get("q") ?? url.searchParams.get("query") ?? "") })
        if (method !== "POST") return missing()
        if (!sub) {
          const project = await vibe.createProject({
            name: field(d.name, true),
            description: field(d.description ?? ""),
            parent_id: d.parent_id == null ? undefined : field(d.parent_id, true),
          })
          return result({ project })
        }
        if (fileId !== "actions") return missing()
        const type: unknown = d.type ?? d.action
        check(type === "create_subproject" || type === "create_task" || type === "create_artifact", "Invalid project action")
        const action = await vibe.performAction(sub, {
          type, title: field(d.title ?? d.name, true), description: field(d.description ?? ""), content: field(d.content ?? ""),
        })
        return result({ project: action.project, task: action.task, artifact: action.artifact })
      }
      const link = route === "threads" && sub === "link-vibe"
      if (method === "POST" && !fileId && (link || (route === "vibe" && id === "context" && sub === "sync"))) {
        const thread = link ? id : field(d.thread_id, true)
        check([...bots, ...rooms].some(x => x.id === thread), "Unknown thread")
        check(!this.db.get("work/" + thread), "Wait for the thread to finish")
        if (link && d.project_id === null) {
          this.db.delete("vibe/link/" + thread)
          return result({ thread_id: thread, project_id: null })
        }
        const projectId = field(d.project_id ?? (link ? undefined : vibe.linked(thread)?.project.id), true)
        check(d.entries === undefined || Array.isArray(d.entries), "Invalid entries")
        const context = await vibe.syncContext(thread, projectId, d.entries)
        return result({ thread_id: thread, project_id: projectId, ...context })
      }
      const setup = () => {
        const x = this.db.get<Setup>("onboarding")
        if (!x) return initial(s)
        // A redeploy can supply previously missing credentials.
        if ((x.step === "url" && s.foreman_url) || (x.step === "token" && s.foreman_token))
          return initial(s, x)
        return x
      }
      const bot = bots.find((b) => b.id === id)
      const room = rooms.find((r) => r.id === id)
      const busy = this.db.get<Work>("work/" + id)
      const save = (value: unknown) => {
        this.db.put("team", team)
        return json(value)
      }

      if (method === "GET") {
        if (route === "state" && !id) {
          const { foreman_token, vibe_token, ...summary } = s
          return json({
            ...metadata,
            onboarding: view(setup()),
            bots,
            rooms,
            settings: {
              ...summary,
              has_vibe_token: !!vibe_token,
              vibe_url_locked: !!this.env.VIBE_URL,
              vibe_token_locked: !!this.env.VIBE_API_TOKEN,
              has_token: !!foreman_token,
              url_locked: !!this.env.FOREMAN_URL,
              token_locked: !!this.env.FOREMAN_API_TOKEN,
            },
          })
        }
        if (route === "foreman" && id === "test" && !sub) {
          try {
            await foreman(s, "/api/state")
            return json({ ok: true, status: "Connected" })
          } catch (e) {
            return json({ ok: false, status: errorText(e, s.foreman_token) })
          }
        }
        if (route === "threads" && sub === "messages" && !fileId && (bot || room))
          return json({ messages: this.messages(id), thinking: !!busy, vibe: vibe.linked(id) })
        return missing()
      }

      if (route === "onboarding" && !id && method === "POST") {
        check(!this.settingUp, "Setup is busy. Please retry.")
        const x = setup()
        check(!d.action || d.action === "sync" || d.action === "restart")
        const step = x.step
        const connecting = !d.action && (step === "url" || step === "token")
        if (connecting) {
          check(!this.env.FOREMAN_API_TOKEN, "Set FOREMAN_URL alongside FOREMAN_API_TOKEN")
          check(!Array.from(this.db.list({ prefix: "work/", limit: 1 })).length, "Wait for active turns")
        }
        this.settingUp = true
        try {
          const next = await advance(x, s, d, this.env.AI)
          if (next) {
            // Other team edits may have landed during a network call.
            const latest = this.db.get<Team>("team")
            const target = (latest ?? team).settings
            if (connecting) {
              if (step === "url") {
                target.foreman_url = s.foreman_url
                target.foreman_token = ""
              } else target.foreman_token = s.foreman_token
            }
            if (connecting || !latest) this.db.put("team", latest ?? team)
            this.db.put("onboarding", next)
          }
          return json({ ok: true })
        } finally {
          this.settingUp = false
        }
      }

      if (route === "settings" && !id && method === "PUT") {
        check(!this.settingUp, "Setup is busy. Please retry.")
        for (const key of ["foreman_url", "foreman_token", "foreman_project", "foreman_submit_path"] as const)
          if (key in d) settings[key] = field(d[key]).trim()
        for (const key of ["max_hops", "poll_timeout_s"] as const) {
          if (key in d) settings[key] = d[key]
          check(
            Number.isSafeInteger(settings[key]) && settings[key] >= (key === "max_hops" ? 0 : 1),
            "Invalid limit",
          )
        }
        if ("vibe_url" in d) settings.vibe_url = field(d.vibe_url).trim()
        if ("vibe_token" in d) settings.vibe_token = field(d.vibe_token).trim()
        check(!settings.vibe_url || validUrl(settings.vibe_url), "Invalid Vibe URL")
        check(!settings.vibe_token || tokenName(settings.vibe_token), "Use a Vibe token environment variable name")
        if (!this.env.VIBE_URL && (settings.vibe_url || "") !== s.vibe_url) {
          check(!this.env.VIBE_API_TOKEN, "Set VIBE_URL alongside VIBE_API_TOKEN")
          if (!d.vibe_token) settings.vibe_token = ""
        }
        check(!settings.foreman_url || validUrl(settings.foreman_url), "Invalid Control Plane URL")
        check(/^\/[\w./-]+$/.test(settings.foreman_submit_path), "Invalid submit path")
        if (!this.env.FOREMAN_URL && settings.foreman_url !== s.foreman_url) {
          check(!this.env.FOREMAN_API_TOKEN, "Set FOREMAN_URL alongside FOREMAN_API_TOKEN")
          if (!d.foreman_token) settings.foreman_token = ""
        }
        check(
          !Array.from(this.db.list({ prefix: "work/", limit: 1 })).length,
          "Wait for active turns before changing settings",
        )
        const x = this.db.get<Setup>("onboarding")
        const updated = this.settings(settings)
        if (x && x.step !== "done" && (updated.foreman_url !== s.foreman_url || updated.foreman_token !== s.foreman_token))
          this.db.put("onboarding", initial(updated, x))
        return save({ ok: true })
      }

      if (route === "threads" && method === "POST" && sub === "messages" && !fileId && (room || bot)) {
        check(!busy, "This thread is still thinking")
        const text = field(d.text, true)
        const targets = bot ? [bot] : recipients(bots, room!, text)
        check(targets.length, "Add members to this room first")
        const msg = this.add(id, text, "user", "You")
        const work: Work = { thread: id, turns: targets.map((b) => ({ bot: b.id, hop: 0 })), due: Date.now() }
        if (!s.foreman_url)
          this.add(id, "Connect Agent Foreman in Settings. Enter the Control Plane URL and token.")
        else this.db.put("work/" + id, work)
        const response = save(msg)
        const warning = await vibe.record(msg)
        if (warning) this.add(id, warning)
        if (s.foreman_url) await this.schedule(work.due)
        return response
      }

      const create = method === "POST"
      const remove = method === "DELETE"
      if (!write && !remove) return missing()
      if (route === "bots" && bot && sub === "files") {
        const file = bot.files.find((f) => f.id === fileId)
        if (create ? fileId : !file) return missing()
        if (remove) {
          bot.files = bot.files.filter((f) => f !== file)
          return save({ ok: true })
        }
        const next = {
          id: fileId || uuid(),
          name: field(d.name ?? file?.name, true),
          content: field(d.content ?? file?.content ?? ""),
        }
        if (file) Object.assign(file, next)
        else bot.files.push(next)
        return save(next)
      }
      if (sub || (create ? !!id : !id)) return missing()
      if (route === "bots") {
        if (!create && !bot) return missing()
        if (remove) {
          team.bots = bots.filter((b) => b !== bot)
          for (const r of rooms) r.members = r.members.filter((m) => m !== id)
        } else {
          const name = field(d.name ?? bot?.name, true)
          check(
            !/[:@\r\n]/.test(name) && !bots.some((b) => b !== bot && b.name.toLowerCase() === name.toLowerCase()),
            "Invalid or duplicate bot name",
          )
          const r = { difficulty: "auto", ...bot?.routing, ...d.routing }
          check(["auto", "low", "medium", "high"].includes(r.difficulty), "Invalid difficulty")
          const next: Bot = {
            id: id || uuid(),
            name,
            role: field(d.role ?? bot?.role ?? ""),
            system_instructions: field(d.system_instructions ?? bot?.system_instructions ?? ""),
            files: bot?.files ?? [],
            routing: { difficulty: r.difficulty, provider: field(r.provider ?? ""), model: field(r.model ?? "") },
          }
          if (create && d.files !== undefined) {
            check(Array.isArray(d.files), "Invalid files")
            next.files = d.files.map((f: Bot["files"][number]) => ({
              id: uuid(),
              name: field(f.name, true),
              content: field(f.content ?? ""),
            }))
          }
          if (bot) Object.assign(bot, next)
          else if (!stored) team.bots = [...starters().bots, next]
          else bots.push(next)
          return save(next)
        }
      } else if (route === "rooms") {
        if (!create && !room) return missing()
        if (remove) team.rooms = rooms.filter((r) => r !== room)
        else {
          const members = d.members ?? room?.members ?? []
          check(
            Array.isArray(members) && members.every((m) => bots.some((b) => b.id === m)),
            "Invalid room members",
          )
          const next = { id: id || uuid(), name: field(d.name ?? room?.name, true), members }
          if (room) Object.assign(room, next)
          else rooms.push(next)
          return save(next)
        }
      } else return missing()
      check(!busy, "Wait for the thread to finish")
      this.db.delete("vibe/link/" + id)
      for (const [key] of this.db.list({ prefix: "msg/" + id + "/" })) this.db.delete(key)
      return save({ ok: true })
    } catch (e) {
      return json({ ok: false, api_version: API_VERSION, error: errorText(e) }, { status: 400 })
    }
  }

  // One Foreman request per alarm. Persist the job ID between polls and across evictions.
  async alarm() {
    const pending = () =>
      Array.from(this.db.list<Work>({ prefix: "work/" }), (x) => x[1]).sort((a, b) => a.due - b.due)[0]
    const work = pending()
    if (!work) return
    if (work.due > Date.now()) return this.schedule(work.due)
    const { thread, turns } = work
    const turn = turns[0]
    const team = this.db.get<Team>("team")!
    const s = this.settings(team.settings)
    const vibe = new VibeBridgeClient(this.db, s)
    const bot = team.bots.find((b) => b.id === turn.bot)
    try {
      check(bot, "Bot was removed.")
      if (!turn.job) {
        const body = payload(bot, team.bots, this.messages(thread, 80), vibe.linked(thread))
        const result = await foreman(s, s.foreman_submit_path, body)
        const job = result.task_ids?.[0]
        check(typeof job === "string" && /^[\w.-]+$/.test(job), "Agent Foreman returned no task ID")
        turn.job = job
        turn.deadline = Date.now() + s.poll_timeout_s * 1000
      } else {
        const remaining = turn.deadline! - Date.now()
        check(remaining > 0, "Agent Foreman timed out.")
        const report = answer(await foreman(s, "/api/jobs/" + turn.job, undefined, Math.min(remaining, 15000)))
        if (report !== null) {
          turns.shift()
          const { visible, sends } = parseDirectives(
            redact(report, s.foreman_token),
          )
          const reply = async (text: string, hop: number, to?: string) => {
            const warning = await vibe.record(this.add(thread, text, "bot", bot.name, hop, to))
            if (warning) this.add(thread, warning)
          }
          if (visible) await reply(visible, turn.hop)
          for (const send of sends) {
            const target = handoff(team.bots, bot, send.to, turn.hop, s.max_hops)
            if (typeof target === "string") this.add(thread, target, "system", "System", turn.hop)
            else {
              await reply(send.message, turn.hop + 1, target.name)
              turns.push({ bot: target.id, hop: turn.hop + 1 })
            }
          }
        }
      }
    } catch (e) {
      turns.shift()
      this.add(thread, errorText(e, s.foreman_token), "system", "System", turn.hop)
    }
    if (turns.length) {
      work.due = turns[0] === turn ? Math.min(Date.now() + 2000, turn.deadline!) : Date.now()
      this.db.put("work/" + thread, work)
    } else this.db.delete("work/" + thread)
    const next = pending()
    if (next) await this.schedule(next.due)
  }
}
