import { advance, initial, validUrl, view, type Setup } from "./onboarding.ts"
import { starters } from "./seed.ts"
import { type Bot, type Room, type Message, handoff, parseDirectives, payload, recipients } from "./team.ts"
import { defaults, type Settings, foreman, answer } from "./foreman.ts"
import { ObjectStore, storageConfig, type Pointer, type StorageEnv } from "./storage.ts"
import { contract, core } from "./health.ts"

export interface Config extends StorageEnv {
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

  private objects = () => new ObjectStore(this.db, this.env)

  private async hydrate(bot: Bot) {
    const files = await Promise.all(bot.files.map(async f => f.object
      ? { ...f, content: new TextDecoder().decode(await this.objects().get(f.object)) }
      : f))
    return { ...bot, files }
  }

  private async storeFile(file: Bot["files"][number]) {
    const object = await this.objects().put("attachment", new TextEncoder().encode(file.content), "text/plain")
    return { ...file, content: "", object }
  }

  private async resilience(req: Request, path: string, team: Team) {
    const store = this.objects()
    const client = core(this.settings(team.settings))
    const ok = (data: object) => json({ ok: true, ...data })
    const fail = (error: string, status: number) => json({ ok: false, error }, { status })
    const route = req.method + " " + path
    type Snapshot = Pointer & { id: string }
    if (route === "GET /api/capabilities") return ok(contract)
    if (route === "GET /api/storage/status") return ok({
      ...contract, storage_backend: store.config().backend,
      rules: { metadata: "durable_object", fallback: "durable_object", credentials: "environment" },
    })
    if (route === "GET /api/health/status") {
      const fleet = await client.fleet()
      return ok({ ...contract, ...fleet, fleet, storage_backend: store.config().backend })
    }
    if (route === "GET /api/snapshots")
      return ok({ snapshots: Array.from(this.db.list<Snapshot>({ prefix: "snapshot/" }), entry => entry[1])
        .sort((a, b) => b.created_at.localeCompare(a.created_at)) })
    if (route === "POST /api/snapshots") {
      const messages = Array.from(this.db.list<Message>({ prefix: "msg/" }))
      const data = JSON.stringify({ version: 1, bots: team.bots, rooms: team.rooms, messages, seq: this.db.get<number>("seq") || 0 })
      const pointer = await store.put("snapshot", new TextEncoder().encode(data), "application/json")
      const snapshot = { id: uuid(), ...pointer }
      this.db.put("snapshot/" + snapshot.id, snapshot)
      return ok({ snapshot })
    }
    const restore = route.match(/^POST \/api\/snapshots\/([\w-]+)\/restore$/)
    if (restore) {
      const snapshot = this.db.get<Snapshot>("snapshot/" + restore[1])
      if (!snapshot) return fail("Snapshot not found", 404)
      const seq = this.db.get("seq")
      const data: Pick<Team, "bots" | "rooms"> & { version: number; messages: [string, Message][]; seq: number } =
        JSON.parse(new TextDecoder().decode(await store.get(snapshot)))
      check(data.version === 1, "Unsupported snapshot")
      check(!Array.from(this.db.list({ prefix: "work/", limit: 1 })).length, "Wait for active turns")
      check(seq === this.db.get("seq") && this.unchanged(team), "Workspace changed. Retry restore.")
      for (const [key] of this.db.list({ prefix: "msg/" })) this.db.delete(key)
      for (const [key, msg] of data.messages) this.db.put(key, msg)
      this.db.put("seq", data.seq)
      this.db.put("team", { bots: data.bots, rooms: data.rooms, settings: team.settings })
      return ok({ restored: snapshot.id })
    }
    const download = route.match(/^GET \/api\/storage\/objects\/([\w-]+)$/)
    if (download) {
      const object = this.db.get<Pointer>("object/" + download[1])
      if (!object) return fail("Object not found", 404)
      return new Response(await store.get(object), { headers: {
        "Content-Type": object.content_type, "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff",
      } })
    }
    if (req.method !== "PUT" && req.method !== "POST") return fail("Not found", 404)
    const d = await req.json<Record<string, unknown>>().catch(() => null)
    check(d && typeof d === "object" && !Array.isArray(d))
    if (route === "PUT /api/storage/config") {
      check(typeof d.backend === "string" && Object.keys(d).every(k => k === "backend" || k === "sync_core"), "Expected backend")
      const config = storageConfig(this.env, d.backend)
      this.db.put("storage", config)
      const synced = d.sync_core === true ? (await client.configureStorage(config)).ok : null
      return ok({ storage_backend: config.backend, core_synced: synced })
    }
    if (route === "POST /api/health/recover") {
      const result = await client.recover(field(d.worker_id, true))
      return result.ok ? json(result) : fail("Worker recovery unavailable", 503)
    }
    if (route === "POST /api/storage/objects") {
      const kind = d.kind ?? "attachment"
      check(kind === "icon" || kind === "attachment" || kind === "export", "Invalid object kind")
      const type = field(d.content_type ?? "application/octet-stream", true)
      check(/^[\w.+-]+\/[\w.+-]+$/.test(type), "Invalid content type")
      const body = d.content_base64 !== undefined ? Uint8Array.from(atob(field(d.content_base64)), c => c.charCodeAt(0))
        : new TextEncoder().encode(field(d.content))
      const bot = team.bots.find(b => b.id === d.bot_id)
      if (d.bot_id !== undefined) check(bot && kind === "icon", "Expected bot icon")
      const object = { id: uuid(), ...await store.put(kind, body, type) }
      if (bot) {
        check(this.unchanged(team), "Team changed. Retry upload.")
        bot.icon = object
        this.db.put("team", team)
      }
      this.db.put("object/" + object.id, object)
      return ok({ object })
    }
    return fail("Not found", 404)
  }

  private unchanged(team: Team) {
    const current = this.db.get<Team>("team") ?? { ...starters(), settings: { ...defaults } }
    return JSON.stringify(team) === JSON.stringify(current)
  }

  async fetch(req: Request) {
    const path = new URL(req.url).pathname
    const resilience = /^\/api\/(capabilities|health|storage|snapshots)(\/|$)/.test(path)
    try {
      const method = req.method
      const match = path.match(
        /^\/api\/(state|settings|bots|rooms|threads|foreman|onboarding)(?:\/([\w-]+)(?:\/(files|messages)(?:\/([\w-]+))?)?)?$/,
      )
      const missing = () => json({ error: "Not found" }, { status: 404 })
      if (resilience) {
        const team = this.db.get<Team>("team") ?? { ...starters(), settings: { ...defaults } }
        return await this.resilience(req, path, team)
      }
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
            bots: await Promise.all(bots.map(b => this.hydrate(b))),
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
          content: field(d.content ?? (file?.object ? new TextDecoder().decode(await this.objects().get(file.object)) : file?.content) ?? ""),
        }
        const saved = await this.storeFile(next)
        check(this.unchanged(team), "Team changed. Retry upload.")
        if (file) Object.assign(file, saved)
        else bot.files.push(saved)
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
          const response = create ? next : await this.hydrate(next)
          if (create && next.files.length) {
            const files = await Promise.all(next.files.map(f => this.storeFile(f)))
            check(this.unchanged(team), "Team changed. Retry upload.")
            team.bots = [...bots, { ...next, files }]
            return save(response)
          }
          check(this.unchanged(team), "Team changed. Retry edit.")
          if (bot) Object.assign(bot, next)
          else if (!stored) team.bots = [...starters().bots, next]
          else bots.push(next)
          return save(response)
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
      return json({ ...(resilience ? { ok: false } : {}), error: errorText(e) }, { status: 400 })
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
        const body = payload(await this.hydrate(bot), team.bots, this.messages(thread, 80))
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
