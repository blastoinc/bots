import { advance, initial, validUrl, view, type Setup } from "./onboarding.ts"
import { starters } from "./seed.ts"
import {
  type Bot, type Room, type Message, type TurnOptions,
  handoff, parseDirectives, payload, pinnedFirst, recipients,
} from "./team.ts"
import { defaults, type Settings, foreman, answer } from "./foreman.ts"
import { autoIcon, bubbleColors, type Icon, makeIcon } from "./icons.ts"
import { botModel, catalog, describe, modelName, voiceCatalog } from "./models.ts"

export interface Config {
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
interface Work extends TurnOptions {
  thread: string
  turns: Turn[]
  due: number
}

const json = Response.json.bind(Response)
const uuid = () => crypto.randomUUID()
const messagePrefix = (thread: string, parent?: string) =>
  parent ? "reply/" + thread + "/" + parent + "/" : "msg/" + thread + "/"
const workKey = (thread: string, parent?: string) => "work/" + thread + (parent ? "/" + parent : "")
const withBubble = (icon: Icon) => ({ ...icon, bubble: bubbleColors(icon.color) })
function check(ok: unknown, message = "Invalid request"): asserts ok {
  if (!ok) throw Error(message)
}
function field(value: unknown, required = false) {
  check(typeof value === "string" && (!required || value.trim()), "Missing or invalid text")
  return required ? value.trim() : value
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
    return {
      ...defaults,
      ...saved,
      foreman_url: this.env.FOREMAN_URL || saved.foreman_url,
      foreman_token: this.env.FOREMAN_API_TOKEN || saved.foreman_token,
    }
  }

  // Uploads are too large to share the team record. Automatic icons are derived, so reads never write.
  icon(bot: Bot): Icon {
    const saved = this.db.get<Icon>("icon/" + bot.id)
    return !saved || saved.source === "auto" ? autoIcon(bot, saved?.seed) : saved
  }

  show(bot: Bot) {
    return { ...bot, icon: withBubble(this.icon(bot)), active_model: botModel(bot) }
  }

  messages(thread: string, limit?: number, parent?: string) {
    return Array.from(
      this.db.list<Message>({ prefix: messagePrefix(thread, parent), reverse: true, limit }),
      (x) => x[1],
    ).reverse()
  }

  replyCounts(thread: string) {
    return this.db.get<Record<string, number>>("replies/" + thread) ?? {}
  }

  add(
    thread: string,
    text: string,
    sender_type: Message["sender_type"] = "system",
    sender = "System",
    hop = 0,
    to?: string,
    extra: Partial<Message> = {},
  ) {
    const seq = (this.db.get<number>("seq") || 0) + 1
    const msg: Message = {
      id: uuid(), thread, sender_type, sender, text, hop, to, created_at: new Date().toISOString(), ...extra,
    }
    this.db.put("seq", seq)
    this.db.put(messagePrefix(thread, msg.parent_id) + String(seq).padStart(16, "0"), msg)
    if (msg.parent_id && sender_type !== "system") {
      const counts = this.replyCounts(thread)
      this.db.put("replies/" + thread, { ...counts, [msg.parent_id]: (counts[msg.parent_id] ?? 0) + 1 })
    }
    return msg
  }

  async fetch(req: Request) {
    try {
      const method = req.method
      const { pathname, searchParams } = new URL(req.url)
      const match = pathname.match(
        /^\/api\/(state|settings|bots|rooms|threads|foreman|onboarding|icons)(?:\/([\w-]+)(?:\/(files|messages|voice|icon)(?:\/([\w-]+))?)?)?$/,
      )
      const missing = () => json({ error: "Not found" }, { status: 404 })
      if (!match) return missing()
      const [, route, id, sub, fileId] = match
      const write = method === "POST" || method === "PUT"
      const d = write ? await req.json<Record<string, any>>().catch(() => null) : {}
      check(d && typeof d === "object" && !Array.isArray(d))
      const stored = this.db.get<Team>("team")
      // Show the starter team in memory until the first mutation persists it; GETs never write.
      const team = stored ?? { ...starters(), settings: { ...defaults } }
      const { bots, rooms, settings } = team
      const s = this.settings(settings)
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
      const parentId: unknown = route === "threads" ? searchParams.get("parent_id") || d.parent_id || undefined : undefined
      check(parentId === undefined || typeof parentId === "string")
      const parent = parentId
        ? this.messages(id).find((m) => m.id === parentId && m.sender_type !== "system")
        : undefined
      const busy = this.db.get<Work>(workKey(id, parentId))
      const save = (value: unknown) => {
        this.db.put("team", team)
        return json(value)
      }

      if (method === "GET") {
        if (route === "state" && !id) {
          const { foreman_token, ...summary } = s
          return json({
            onboarding: view(setup()),
            bots: pinnedFirst(bots).map((b) => this.show(b)),
            rooms: pinnedFirst(rooms),
            models: catalog([
              ...Object.values(setup().providers).map((p) => p.model),
              ...bots.map((b) => b.routing.model),
            ]),
            voice_models: voiceCatalog(s.voice_model),
            settings: {
              ...summary,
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
        if (route === "threads" && sub === "messages" && !fileId && (bot || room)) {
          if (parentId) {
            check(parent, "Message not found")
            return json({ parent, messages: this.messages(id, undefined, parentId), thinking: !!busy })
          }
          const counts = this.replyCounts(id)
          const messages = this.messages(id).map((m) => (counts[m.id] ? { ...m, reply_count: counts[m.id] } : m))
          return json({ messages, thinking: !!busy })
        }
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
        if ("voice_model" in d) settings.voice_model = modelName(d.voice_model)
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

      // Preview an icon before its bot exists.
      if (route === "icons" && id === "generate" && !sub && method === "POST") {
        const subject = {
          name: field(d.name ?? ""),
          role: field(d.role ?? ""),
          system_instructions: field(d.system_instructions ?? ""),
        }
        return json(withBubble(makeIcon(d, subject)))
      }

      const speaking = sub === "voice" || d.mode === "voice"
      if (route === "threads" && method === "POST" && (sub === "messages" || sub === "voice") && !fileId && (room || bot)) {
        check(!parentId || parent, "Message not found")
        check(!busy, "This thread is still thinking")
        check(d.mode === undefined || d.mode === "chat" || d.mode === "voice", "Invalid mode")
        const text = field(d.text, true)
        const targets = bot ? [bot] : recipients(bots, room!, text)
        check(targets.length, "Add members to this room first")
        const model = modelName(d.model ?? d.model_override)
        const requested = modelName(d.voice_model)
        const voice = speaking ? (requested === "auto" ? s.voice_model : requested) : undefined
        const msg = this.add(id, text, "user", "You", 0, undefined, {
          parent_id: parent?.id,
          meta: targets.length === 1 ? botModel(targets[0], model) : describe(model),
          voice: voice ? describe(voice) : undefined,
        })
        const work: Work = {
          thread: id,
          turns: targets.map((b) => ({ bot: b.id, hop: 0 })),
          due: Date.now(),
          model,
          voice,
          parent,
        }
        if (!s.foreman_url)
          this.add(
            id, "Connect Agent Foreman in Settings. Enter the Control Plane URL and token.",
            "system", "System", 0, undefined, { parent_id: parent?.id },
          )
        else {
          this.db.put(workKey(id, parent?.id), work)
          const response = save(msg)
          await this.schedule(work.due)
          return response
        }
        return save(msg)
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
      if (route === "bots" && bot && sub === "icon" && !fileId && create) {
        this.db.put("icon/" + id, makeIcon(d, bot, this.icon(bot)))
        return save(this.show(bot))
      }
      if (sub || (create ? !!id : !id)) return missing()
      check(d.pinned === undefined || typeof d.pinned === "boolean", "Invalid pinned value")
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
            pinned: d.pinned ?? bot?.pinned ?? false,
          }
          if (create && d.files !== undefined) {
            check(Array.isArray(d.files), "Invalid files")
            next.files = d.files.map((f: Bot["files"][number]) => ({
              id: uuid(),
              name: field(f.name, true),
              content: field(f.content ?? ""),
            }))
          }
          if (create && d.icon !== undefined) {
            check(d.icon && typeof d.icon === "object", "Invalid icon")
            this.db.put("icon/" + next.id, makeIcon(d.icon, next))
          }
          if (bot) Object.assign(bot, next)
          else if (!stored) team.bots = [...starters().bots, next]
          else bots.push(next)
          return save(this.show(next))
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
          const next: Room = {
            id: id || uuid(),
            name: field(d.name ?? room?.name, true),
            members,
            description: field(d.description ?? room?.description ?? ""),
            pinned: d.pinned ?? room?.pinned ?? false,
          }
          if (room) Object.assign(room, next)
          else rooms.push(next)
          return save(next)
        }
      } else return missing()
      check(
        !busy && !Array.from(this.db.list({ prefix: "work/" + id + "/", limit: 1 })).length,
        "Wait for the thread to finish",
      )
      for (const prefix of ["msg/", "reply/"])
        for (const [key] of this.db.list({ prefix: prefix + id + "/" })) this.db.delete(key)
      this.db.delete("replies/" + id)
      this.db.delete("icon/" + id)
      return save({ ok: true })
    } catch (e) {
      return json({ error: errorText(e) }, { status: 400 })
    }
  }

  // One HTTP request per alarm. Persist the job ID between polls and across evictions.
  async alarm() {
    const pending = () =>
      Array.from(this.db.list<Work>({ prefix: "work/" }), (x) => x[1]).sort((a, b) => a.due - b.due)[0]
    const work = pending()
    if (!work) return
    if (work.due > Date.now()) return this.schedule(work.due)
    const { thread, turns, parent } = work
    const key = workKey(thread, parent?.id)
    const scope = { parent_id: parent?.id }
    const turn = turns[0]
    const team = this.db.get<Team>("team")!
    const s = this.settings(team.settings)
    const bot = team.bots.find((b) => b.id === turn.bot)
    try {
      check(bot, "Bot was removed.")
      if (!turn.job) {
        const body = payload(bot, team.bots, this.messages(thread, parent ? 79 : 80, parent?.id), work)
        const result = await foreman(s, s.foreman_submit_path, body)
        const job = result.task_ids?.[0]
        check(typeof job === "string" && /^[\w.-]+$/.test(job), "Agent Foreman returned no task ID")
        turn.job = job
        turn.deadline = Date.now() + s.poll_timeout_s * 1000
      } else {
        const remaining = turn.deadline! - Date.now()
        check(remaining > 0, "Agent Foreman timed out.")
        const result = await foreman(s, "/api/jobs/" + turn.job, undefined, Math.min(remaining, 15000))
        const report = answer(result)
        if (report !== null) {
          turns.shift()
          const { visible, sends } = parseDirectives(
            redact(report, s.foreman_token),
          )
          // Prefer the model Foreman reports over the requested one.
          const used = typeof result.model === "string" && result.model ? result.model : work.model
          const extra: Partial<Message> = {
            ...scope,
            bot_id: bot.id,
            meta: botModel(bot, used),
            voice: work.voice ? describe(work.voice) : undefined,
          }
          if (visible) this.add(thread, visible, "bot", bot.name, turn.hop, undefined, extra)
          for (const send of sends) {
            const target = handoff(team.bots, bot, send.to, turn.hop, s.max_hops)
            if (typeof target === "string") this.add(thread, target, "system", "System", turn.hop, undefined, scope)
            else {
              this.add(thread, send.message, "bot", bot.name, turn.hop + 1, target.name, extra)
              turns.push({ bot: target.id, hop: turn.hop + 1 })
            }
          }
        }
      }
    } catch (e) {
      turns.shift()
      this.add(thread, errorText(e, s.foreman_token), "system", "System", turn.hop, undefined, scope)
    }
    if (turns.length) {
      work.due = turns[0] === turn ? Math.min(Date.now() + 2000, turn.deadline!) : Date.now()
      this.db.put(key, work)
    } else this.db.delete(key)
    const next = pending()
    if (next) await this.schedule(next.due)
  }
}
