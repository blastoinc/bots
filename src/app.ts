import { advance, initial, validUrl, view, type Setup } from "./onboarding.ts"
import { starters } from "./seed.ts"
import { type Bot, type Room, type Message, handoff, parseDirectives, payload, recipients } from "./team.ts"
import { defaults, type Settings, foreman, answer } from "./foreman.ts"
import { API_VERSION, ApiError, type Raw, capabilities, coreClient, notFound } from "./core-client.ts"
import { Browsers, parseAction, parseController, parseSession } from "./browser.ts"
import { fleet } from "./workers.ts"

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
  private browsers = new Browsers()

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

  // Responses are { ok, api_version, ...fields } or { ok, api_version, error: { code, message } }.
  private async versioned(req: Request, [, resource, botId, id, sub]: RegExpMatchArray) {
    const team = this.db.get<Team>("team")
    const s = this.settings(team?.settings ?? defaults)
    const reply = (value: object) => json({ ok: true, api_version: API_VERSION, ...value })
    try {
      const core = coreClient(s)
      const { browsers } = this
      const route = req.method + " " + (resource ?? sub ?? (id ? "session" : "sessions"))
      if (route === "GET health") return reply({ service: "bots", capabilities })
      if (route === "GET workers") return reply({ capabilities, ...(await fleet(core)) })
      if (route === "GET capabilities") {
        const remote = await core?.capabilities().catch(() => null)
        // Cores without discovery still count as connected when their state route answers.
        const connected = !!remote || (!!core && (await foreman(s, "/api/state").then(() => true, () => false)))
        return reply({ service: "bots", capabilities, core_connected: connected, core: remote ?? null })
      }

      const bots = team?.bots ?? starters().bots
      if (botId && !bots.some((b) => b.id === botId)) throw notFound("Bot")
      if (botId && id && (await browsers.get(core, id)).bot_id !== botId) throw notFound("Browser session")
      const body = req.method === "POST" ? await req.text() : ""
      const d: Raw = body ? JSON.parse(body) : {}
      check(d && typeof d === "object" && !Array.isArray(d))
      switch (route) {
        case "GET sessions": {
          const sessions = await browsers.list(core)
          return reply({ sessions: botId ? sessions.filter((x) => x.bot_id === botId) : sessions })
        }
        case "POST sessions": {
          const owner = botId ?? d.bot_id ?? null
          if (owner !== null && !bots.some((b) => b.id === owner)) throw notFound("Bot")
          return reply({ session: await browsers.create(core, parseSession(d, owner)) })
        }
        case "GET session":
          return reply({ session: await browsers.get(core, id) })
        case "DELETE session":
          await browsers.remove(core, id)
          return reply({})
        case "POST control":
          return reply({ session: await browsers.control(core, id, parseController(d.controller)) })
        case "POST action":
          return reply(await browsers.act(core, id, parseController(d.actor ?? "ai"), parseAction(d)))
        case "GET stream":
          return reply(await browsers.stream(core, id))
      }
      throw notFound()
    } catch (e) {
      const { status, code } = e instanceof ApiError ? e : { status: 400, code: "invalid_request" }
      const error = { code, message: errorText(e, s.foreman_token) }
      return json({ ok: false, api_version: API_VERSION, error }, { status })
    }
  }

  async fetch(req: Request) {
    const versioned = new URL(req.url).pathname.match(
      /^\/api\/(?:(capabilities|health|workers)|(?:bots\/([\w-]+)\/)?browser\/sessions(?:\/([\w-]+)(?:\/(control|action|stream))?)?)$/,
    )
    if (versioned) return this.versioned(req, versioned)
    try {
      const method = req.method
      const match = new URL(req.url).pathname.match(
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

  // One HTTP request per alarm. Persist the job ID between polls and across evictions.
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
    try {
      check(bot, "Bot was removed.")
      if (!turn.job) {
        const body = payload(bot, team.bots, this.messages(thread, 80))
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
