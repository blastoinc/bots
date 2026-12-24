import { ApiError, scheduleClient, type Raw, type Schedule, type ScheduledJob } from "./core-client.ts"
import { CoreError, type Settings } from "./core-connection.ts"
import { en, translator, type Key } from "./i18n/messages.ts"
import { formatTime } from "./i18n/datetime.ts"
import { localeFor } from "./i18n/locale-format.ts"
import type { Language } from "./i18n/languages.ts"
import type { Context } from "./sharing.ts"
import { actionContext, redactJob, safetyFailure, trustFeatures, trustResponse } from "./trust.ts"
import { object } from "./system-context.ts"
import { routeTurn, withDefaults, type Bot, type Room } from "./team.ts"
import { SPEED_MODES } from "./models.ts"

export const scheduleRoute = /^\/api\/(?:bots\/([\w-]+)\/)?schedules(?:\/([\w-]+)(?:\/(pause|resume|run|runs))?)?$/

export function describeTrigger(trigger: Raw, lang: Language) {
  const t = translator(lang)
  if (trigger.kind === "daily") return t("scheduleAt", { time: formatTime(trigger.time, lang), zone: trigger.timezone || "UTC" })
  if (trigger.kind === "event") return t("scheduleEvent") + " · " + trigger.event_type
  const seconds = trigger.every_seconds ?? trigger.every_minutes * 60
  const count = new Intl.NumberFormat(localeFor(lang)).format(seconds % 60 ? seconds : seconds / 60)
  return seconds === 60 ? t("scheduleMinute") : t(seconds % 60 ? "scheduleSeconds" : "scheduleEvery", { count })
}

function invalid(): never {
  throw new ApiError(400, "invalid_request", en.scheduleInvalid)
}
function missing(): never {
  throw new ApiError(404, "not_found", en.scheduleMissing)
}

export function scheduleError(e: unknown, lang: Language, token: string) {
  const safety = safetyFailure(e)
  if (safety) return trustResponse(safety, lang, token)
  const status = e instanceof ApiError ? e.status : e instanceof CoreError && [400, 403, 404, 409].includes(e.status)
    ? e.status : e instanceof SyntaxError ? 400 : 502
  const key: Key = status === 404 ? "scheduleMissing" : status === 403 ? "forbidden" :
    status === 400 ? "scheduleInvalid" : status === 503 ? "scheduleUnavailable" : "scheduleFailed"
  return Response.json({ ok: false, api_version: "v1", code: key, error: translator(lang)(key) },
    { status, headers: { "Cache-Control": "no-store" } })
}

function owned(schedule: Schedule, context: Context, botId: string) {
  return schedule?.owner_user_id === context.user && schedule.source?.kind === "bots" &&
    schedule.source.workspace_id === context.workspace && schedule.source.bot_id === botId
}

// Conversation IDs are existing private threads, optionally followed by a reply parent.
export function destination(id: string, bot: Bot, rooms: Room[]) {
  const [thread, parent, ...extra] = id.split("/")
  if (extra.length || parent === "" || (thread !== bot.id && !rooms.some(r => r.id === thread && r.members.includes(bot.id)))) return
  return { thread, parent }
}

function input(data: Raw, bot: Bot, context: Context, current?: Schedule) {
  const body: Raw = {}
  if ("name" in data) body.name = data.name
  if (!current || "trigger" in data) {
    if (!object(data.trigger) || !["interval", "daily", "event"].includes(data.trigger.kind)) invalid()
    body.trigger = data.trigger
  }
  if (!current || "task" in data || "prompt" in data) {
    const task = typeof data.task === "string" ? { prompt: data.task } : data.task ?? { prompt: data.prompt }
    if (!object(task)) invalid()
    const base: Raw = current?.task ?? { kind: "research" }
    const prompt = "prompt" in task ? task.prompt : base.prompt
    if (typeof prompt !== "string" || !prompt.trim()) invalid()
    if (task.speed_mode !== undefined && !SPEED_MODES.includes(task.speed_mode)) invalid()
    if (["provider", "model"].some(k => task[k] != null && typeof task[k] !== "string")) invalid()
    const routing = current ? { difficulty: bot.routing.difficulty, model: base.model, provider: base.provider,
      speed_mode: base.speed_mode } : bot.routing
    const { model, provider, speed_mode } = routeTurn(routing, {
      model: task.model, provider: task.provider, speed_mode: task.speed_mode,
    })
    const fields = ["prompt", "title", "kind", "repo", "labels"]
    body.task = Object.fromEntries(fields.filter(k => k in task || k in base).map(k => [k, k in task ? task[k] : base[k]]))
    Object.assign(body.task, { model, provider, speed_mode })
  }
  const conversation = "conversation_id" in data ? data.conversation_id : current?.source.conversation_id
  if (conversation != null && (typeof conversation !== "string" || !conversation)) invalid()
  body.source = { kind: "bots", bot_id: bot.id, workspace_id: context.workspace, conversation_id: conversation ?? undefined }
  return body
}

export function schedules(settings: Settings, context: Context, bots: Bot[], valid: (id: string, bot: Bot) => boolean,
                          track: (schedule: Schedule, deleted?: boolean) => Promise<void>) {
  const mine = (id: string) => bots.find(b => b.id === id && b.owner_user_id === context.user)
  const matches = (s: Schedule, botId?: string) => !!mine(s.source?.bot_id) &&
    owned(s, context, botId ?? s.source.bot_id) && (!settings.core_project || s.project === settings.core_project)
  function body(data: Raw, bot: Bot, current?: Schedule) {
    const value = input(data, withDefaults(bot, settings), context, current)
    if (value.source.conversation_id && !valid(value.source.conversation_id, bot)) invalid()
    return value
  }
  async function create(botId: string, data: Raw, surface?: string) {
    const bot = mine(botId) ?? missing()
    const value = body(data, bot)
    const client = await scheduleClient(settings, context.user, surface)
    const { schedule } = await client.create(value)
    if (!matches(schedule, botId)) missing()
    await track(schedule)
    return schedule
  }
  async function route(req: Request, lang: Language, [, botId, id, action]: RegExpMatchArray) {
    const method = req.method
    const params = new URL(req.url).searchParams
    const filter = botId || params.get("bot_id") || undefined
    if (filter && !mine(filter)) missing()
    const data = req.body ? await req.json<Raw>() : {}
    if (!object(data) || data.dry_run) invalid()
    const { surface } = actionContext(req, data)
    if (!id && method === "POST" && botId) return { schedule: await create(botId, data, surface) }
    const client = await scheduleClient(settings, context.user, surface)
    if (!id && method === "GET") {
      const query = new URLSearchParams({ source_kind: "bots" })
      if (filter) query.set("bot_id", filter)
      const conversation = params.get("conversation_id"), status = params.get("status")
      if (conversation) query.set("conversation_id", conversation)
      if (status) query.set("status", status)
      const { schedules } = await client.list(query)
      const visible = schedules.filter(s => matches(s, filter) && (!status || s.status === status) &&
        (!conversation || s.source.conversation_id === conversation))
      return { schedules: visible.map(s => ({ ...s, trigger_label: describeTrigger(s.trigger, lang) })) }
    }
    if (!id) missing()
    // Core may also return records accessible via a project share. Only the owner can use Bots.
    const { schedule } = await client.get(id)
    if (!matches(schedule, botId) || schedule.id !== id) missing()
    if (method === "GET" && action === "runs") {
      const { runs } = await client.runs(id)
      return { runs: runs.filter(r => r.schedule_id === id) }
    }
    if (method === "DELETE" && !action) {
      const result = await client.remove(id)
      await track(schedule, true)
      return { deleted: result.deleted, id }
    }
    const result = method === "PATCH" && !action
      ? await client.patch(id, body(data, mine(schedule.source.bot_id)!, schedule))
      : method === "POST" && (action === "pause" || action === "resume" || action === "run")
        ? await client.action(id, action) : missing()
    if (!matches(result.schedule, schedule.source.bot_id) || result.schedule.id !== id) missing()
    await track(result.schedule)
    return { schedule: result.schedule, run: result.run }
  }
  return { create, route }
}

// Limit implicit scheduling to a cadence at the beginning or end of a direct instruction.
export function chatSchedule(text: string, timezone = "UTC") {
  const explicit = /^\/schedule\b/i.test(text)
  const line = text.replace(/^\/schedule\b\s*/i, "")
  const discussion = /^(?:i|we|it|they|don't|don’t|do not|never|no|stop|cancel|why|how|what|explain|yo|cancelar|explica)\b/i
  if (!explicit && (/[?¿]/.test(line) || discussion.test(line))) return
  const interval = /\b(?:every|cada)\s+(\d+)\s*(min(?:ute|uto)?s?|hours?|horas?|h)\b/i.exec(line)
  const daily = /\b(?:every day at|daily at|cada d[ií]a a las|todos los d[ií]as a las)\s+(\d{1,2})(?::(\d\d))?(?:\s*([ap])\.?m\.?)?\b/i.exec(line)
  const match = interval ?? daily
  if (match) {
    const before = line.slice(0, match.index).trim()
    const after = line.slice(match.index + match[0].length).replace(/^[\s,.:!-]+/, "")
    const prompt = before || after
    if (prompt && !(before && after)) {
      if (interval && +interval[1] > 0) {
        const every_minutes = +interval[1] * (/^h/i.test(interval[2]) ? 60 : 1)
        return { prompt, trigger: { kind: "interval", every_minutes } }
      }
      if (daily) {
        let hour = +daily[1]
        const minute = daily[2] ?? "00", period = daily[3]?.toLowerCase()
        if (+minute < 60 && (period ? hour >= 1 && hour <= 12 : hour < 24)) {
          if (period) hour = hour % 12 + (period === "p" ? 12 : 0)
          return { prompt, trigger: { kind: "daily", time: String(hour).padStart(2, "0") + ":" + minute, timezone } }
        }
      }
    }
  }
  if (explicit) invalid()
}

export interface SchedulePoll {
  due: number
  revision: string
  context: Context
  scheduleId: string
  bot: string
  project: string
  cursor?: string
  synced?: string
}

export async function pollResults(settings: Settings, poll: SchedulePoll, seen: string[]) {
  const { context, bot, scheduleId, project } = poll
  const client = await scheduleClient({ ...settings, core_project: project }, context.user)
  const record = await client.get(scheduleId).catch(e => {
    if (e instanceof CoreError && e.status === 404) return
    throw e
  })
  if (!record) return
  const { schedule } = record
  const conversation = schedule.source?.conversation_id
  if (!conversation || !owned(schedule, context, bot) || schedule.id !== scheduleId || schedule.project !== project) return

  const results: ScheduledJob[] = []
  const latest = schedule.last_run?.run_id
  const batch = { conversation, name: schedule.name, model: schedule.task.model, results, seen, synced: latest,
    delay: schedule.status === "paused" ? 300000 : 30000, cursor: undefined as string | undefined }
  if (!latest || latest === poll.synced) return batch
  const { runs } = await client.runs(scheduleId)
  const history = runs.filter(r => r.schedule_id === scheduleId && r.status === "submitted" && r.job_id)
  const delivered = new Set(seen)
  const pending = history.filter(r => !delivered.has(r.run_id)).reverse()
  const start = Math.max(0, pending.findIndex(r => r.run_id === poll.cursor))
  // Rotate through bounded batches so slow or temporarily unavailable jobs cannot starve newer ones.
  const page = pending.slice(start, start + 5)
  batch.cursor = pending[start + page.length]?.run_id
  const guardrails = trustFeatures(client.remote)
  if (client.remote.capabilities.trust_guardrails && !guardrails) throw new Error(en.trust_unavailable)
  for (const run of page) {
    if (delivered.has(run.run_id)) continue
    try {
      const job = await client.job(run.job_id!)
      const source = job.source_context
      if (job.schedule_id === scheduleId && job.schedule_run_id === run.run_id &&
          (job.owner_user_id === undefined || job.owner_user_id === context.user) &&
          source?.kind === "bots" && source.bot_id === bot && source.workspace_id === context.workspace &&
          source.conversation_id === conversation) {
        if (["waiting", "running", "queued"].includes(job.status ?? "")) continue
        results.push(guardrails?.secret_redaction ? await redactJob(settings, job) : job)
      }
      delivered.add(run.run_id)
    } catch {
      // A failed read or redaction must not acknowledge this job.
    }
  }
  batch.seen = history.filter(r => delivered.has(r.run_id)).map(r => r.run_id)
  if (batch.seen.length < history.length || !runs.some(r => r.run_id === latest)) {
    batch.synced = undefined
    batch.delay = 4000
  }
  return batch
}
