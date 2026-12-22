import { address, notices, notify, preferences, send, sender, type EmailConfig } from "./email.ts"
import { advance, initial, validUrl, view, type Setup } from "./onboarding.ts"
import { starters } from "./seed.ts"
import { type Bot, type Room, type Message, handoff, parseDirectives, payload, recipients } from "./team.ts"
import { defaults, type Settings, foreman, answer } from "./foreman.ts"

export interface Config extends EmailConfig {
  CORE_URL?: string
  VIBE_URL?: string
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
      ...saved,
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

  private async setupAndEmail(req: Request, path: string) {
    const method = req.method
    const owner = this.db.get<{ email?: string; verified?: boolean }>("owner")
    const email = owner?.email
    const configured = !!this.env.EMAIL
    const identity = JSON.stringify([sender(this.env), email])
    const tested = configured && this.db.get("emailTest") === identity
    if (method === "GET" && path === "/api/email/status")
      return json({ configured, tested, ...sender(this.env), email, verified: !!owner?.verified })
    if (method === "POST" && path === "/api/email/test") {
      check(email, "Add an owner email in Security first")
      const delivery = await send(this.env, email, "notification", "Your Blasto Bots test email arrived.")
      if (delivery === "sent") this.db.put("emailTest", identity)
      else this.db.delete("emailTest")
      return json({ ok: delivery !== "failed", delivery })
    }
    if (method === "POST" && path === "/api/invites") {
      const to = address((await req.json<{ email?: string }>())?.email)
      check(to, "Invalid recipient")
      const delivery = await send(this.env, to, "invite",
        "You’re invited to visit " + new URL(req.url).origin + ". Contact the owner for access.")
      return json({ ok: delivery !== "failed", delivery })
    }
    if (path === "/api/notifications/email/preferences") {
      const prefs = preferences(this.db)
      if (method === "GET") return json(prefs)
      if (method === "PUT") {
        const updates = await req.json<Record<string, unknown>>()
        check(updates && typeof updates === "object" && !Array.isArray(updates))
        for (const key of Object.keys(notices) as (keyof typeof notices)[]) {
          const value = updates[key]
          if (value === undefined) continue
          check(typeof value === "boolean")
          prefs[key] = value
        }
        this.db.put("preferences", prefs)
        return json(prefs)
      }
    }
    if ((method === "GET" && path === "/api/setup/walkthrough") ||
        (method === "POST" && path === "/api/setup/walkthrough/progress")) {
      const update = method === "POST" ? await req.json<Record<string, unknown>>() : {}
      check(update && typeof update === "object" && !Array.isArray(update))
      const progress = this.db.get<{ dismissed: boolean; mobile: boolean }>("walkthrough") ??
        { dismissed: false, mobile: false }
      for (const key of ["dismissed", "mobile"] as const) {
        const value = update[key]
        if (value === undefined) continue
        check(typeof value === "boolean")
        progress[key] = value
      }
      if (method === "POST") this.db.put("walkthrough", progress)
      const settings = this.settings(this.db.get<Team>("team")?.settings ?? defaults)
      let connected = false
      if (settings.foreman_url && settings.foreman_token) {
        try {
          const result = await foreman<{ config?: { providers?: object } }>(settings, "/api/config", undefined, 5000)
          connected = !!Object.keys(result.config?.providers ?? {}).length
        } catch { /* Keep setup available while the backend is offline. */ }
      }
      const core = this.env.CORE_URL, vibe = this.env.VIBE_URL
      return json({
        api_version: "1", capabilities: ["setup_walkthrough", "email_preferences", "email_test", "email_verification", "password_reset", "invites"],
        ...progress, configured, tested,
        steps: [
          { id: "owner", label: "Owner account and authentication", status: owner ? "complete" : "pending" },
          { id: "storage", label: "Storage · Durable Object with SQLite", status: "complete" },
          { id: "email", label: "Cloudflare Email Sending · test acceptance", status: tested ? "complete" : configured ? "pending" : "optional" },
          { id: "worker", label: "Worker and provider · connect in #setup", status: connected ? "complete" : "pending" },
          { id: "services", label: "Blasto Core and Blasto Vibe URLs", status: core && vibe && validUrl(core) && validUrl(vibe) ? "complete" : core || vibe ? "pending" : "optional" },
          { id: "mobile", label: "Mobile pairing · owner confirmation", status: progress.mobile ? "complete" : "optional" },
        ],
      })
    }
    return json({ error: "Not found" }, { status: 404 })
  }

  async fetch(req: Request) {
    try {
      const method = req.method
      const path = new URL(req.url).pathname
      if (/^\/api\/(setup\/walkthrough|email|notifications\/email|invites)(\/|$)/.test(path))
        return await this.setupAndEmail(req, path)
      const match = path.match(
        /^\/api\/(state|settings|bots|rooms|threads|foreman|onboarding)(?:\/([\w-]+)(?:\/(files|messages)(?:\/([\w-]+))?)?)?$/,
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
      const busy = this.db.get<Work>("work/" + id)
      const save = (value: unknown) => {
        this.db.put("team", team)
        return json(value)
      }

      if (method === "GET") {
        if (route === "state" && !id) {
          const { foreman_token, ...summary } = s
          return json({
            onboarding: view(setup()),
            walkthrough_dismissed: this.db.get<{ dismissed: boolean }>("walkthrough")?.dismissed ?? false,
            bots,
            rooms,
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
        if (route === "threads" && sub === "messages" && !fileId && (bot || room))
          return json({ messages: this.messages(id), thinking: !!busy })
        return missing()
      }

      if (route === "onboarding" && !id && method === "POST") {
        check(!this.settingUp, "Setup is busy. Please retry.")
        const x = setup()
        check(!d.action || d.action === "sync" || d.action === "restart")
        const step = x.step
        const connecting = !d.action && (step === "url" || step === "token")
        if (connecting) {
          check(!this.env.FOREMAN_API_TOKEN, "Pin the Blasto Core URL alongside the admin token")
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
        check(!settings.foreman_url || validUrl(settings.foreman_url), "Invalid Control Plane URL")
        check(/^\/[\w./-]+$/.test(settings.foreman_submit_path), "Invalid submit path")
        if (!this.env.FOREMAN_URL && settings.foreman_url !== s.foreman_url) {
          check(!this.env.FOREMAN_API_TOKEN, "Pin the Blasto Core URL alongside the admin token")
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
          this.add(id, "Connect Blasto Core in Settings. Enter the Control Plane URL and token.")
        else {
          this.db.put("work/" + id, work)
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
      for (const [key] of this.db.list({ prefix: "msg/" + id + "/" })) this.db.delete(key)
      return save({ ok: true })
    } catch (e) {
      return json({ error: errorText(e) }, { status: 400 })
    }
  }

  // Persist the job ID between polls and across evictions.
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
    const bot = team.bots.find((b) => b.id === turn.bot)
    let notice: keyof typeof notices | undefined
    try {
      check(bot, "Bot was removed.")
      if (!turn.job) {
        const body = payload(bot, team.bots, this.messages(thread, 80))
        const result = await foreman(s, s.foreman_submit_path, body)
        const job = result.task_ids?.[0]
        check(typeof job === "string" && /^[\w.-]+$/.test(job), "Blasto Core returned no task ID")
        turn.job = job
        turn.deadline = Date.now() + s.poll_timeout_s * 1000
      } else {
        const remaining = turn.deadline! - Date.now()
        check(remaining > 0, "Blasto Core timed out.")
        const job = await foreman(s, "/api/jobs/" + turn.job, undefined, Math.min(remaining, 15000))
        if (job.status === "needs_human" || job.human_question) notice = "human_needed"
        const report = answer(job)
        if (report !== null) {
          notice = job.status === "review" || /planning worksheet.*awaiting input/i.test(report) ? "human_needed" : "bot_activity"
          turns.shift()
          const { visible, sends } = parseDirectives(
            redact(report, s.foreman_token),
          )
          if (visible) this.add(thread, visible, "bot", bot.name, turn.hop)
          for (const send of sends) {
            const target = handoff(team.bots, bot, send.to, turn.hop, s.max_hops)
            if (typeof target === "string") this.add(thread, target, "system", "System", turn.hop)
            else {
              this.add(thread, send.message, "bot", bot.name, turn.hop + 1, target.name)
              turns.push({ bot: target.id, hop: turn.hop + 1 })
            }
          }
        }
      }
    } catch (e) {
      notice ??= "worker_health"
      turns.shift()
      this.add(thread, errorText(e, s.foreman_token), "system", "System", turn.hop)
    }
    if (turns.length) {
      work.due = turns[0] === turn ? Math.min(Date.now() + 2000, turn.deadline!) : Date.now()
      this.db.put("work/" + thread, work)
    } else this.db.delete("work/" + thread)
    const next = pending()
    if (next) await this.schedule(next.due)
    if (notice) await notify(this.db, this.env, notice)
  }
}
