import { ApiError, scheduleClient, type CoreCapabilities, type Raw, type Schedule, type ScheduledJob } from "./core-client.ts"
import { CoreError, type Settings } from "./core-connection.ts"
import { en, translator, type Key } from "./i18n/messages.ts"
import { formatDateTime, formatTime } from "./i18n/datetime.ts"
import { localeFor } from "./i18n/locale-format.ts"
import type { Language } from "./i18n/languages.ts"
import type { Context } from "./sharing.ts"
import { actionContext, redactJob, trustFeatures } from "./trust.ts"
import { object } from "./answers.ts"
import { routeTurn, withDefaults, type Bot, type Room } from "./team.ts"
import { SPEED_MODES } from "./models.ts"
import { decide, recall, rule } from "./blasto-runtime.ts"

export { chatSchedule } from "./schedule-chat.ts"

export const scheduleRoute = /^\/api\/(?:bots\/([\w-]+)\/)?schedules(?:\/([\w-]+)(?:\/(pause|resume|run|runs))?)?$/

export function describeTrigger(trigger: Raw, lang: Language) {
  const t = translator(lang)
  const at = { time: trigger.time && formatTime(trigger.time, lang), zone: trigger.timezone || "UTC" }
  if (trigger.kind === "daily") return t("scheduleAt", at)
  if (trigger.kind === "monthly") return t("scheduleMonthly", { ...at, day: trigger.day })
  if (trigger.kind === "weekly") {
    // January 2, 2000 was a Sunday.
    const name = new Intl.DateTimeFormat(localeFor(lang), { weekday: "long", timeZone: "UTC" })
    const days = [...(trigger.weekdays ?? [trigger.weekday])].map((day: number) => name.format(Date.UTC(2000, 0, 2 + day)))
    return t("scheduleWeekly", { ...at, days: new Intl.ListFormat(localeFor(lang)).format(days) })
  }
  if (trigger.kind === "event") return t("scheduleEvent") + " · " + trigger.event_type
  const seconds = trigger.every_seconds ?? trigger.every_minutes * 60
  const { key, count } = JSON.parse(recall("schedule-interval", [Number(seconds) || 0])) as { key: Key; count: number }
  return t(key, { count: new Intl.NumberFormat(localeFor(lang)).format(count) })
}

/** The timing and the end, for a chat message in the zone of the person who asked. */
export function describeSchedule({ trigger, ends_at, max_runs }: Schedule, lang: Language, timeZone = "UTC") {
  const t = translator(lang)
  return [describeTrigger(trigger, lang),
    ends_at && t("scheduleEnds", { time: formatDateTime(ends_at, lang, { dateStyle: "medium", timeStyle: "short", timeZone }) }),
    max_runs && t("scheduleRuns", { count: new Intl.NumberFormat(localeFor(lang)).format(max_runs) })].filter(Boolean).join(" · ")
}

function refuse(status: number, key: Key): never {
  throw new ApiError(status, key, en[key])
}
/** Applies a rule that answers with a refusal, or with nothing. */
function allow(op: string, facts: Raw) {
  const { status, key } = rule<{ status?: number; key?: Key }>(op, facts)
  if (status && key) refuse(status, key)
}
function invalid(): never {
  throw new ApiError(400, "invalid_request", en.scheduleInvalid)
}
function missing(): never {
  throw new ApiError(404, "not_found", en.scheduleMissing)
}

function failure(e: unknown) {
  const source = e instanceof ApiError ? "api" : e instanceof CoreError ? "core" : e instanceof SyntaxError ? "syntax" : ""
  return rule<{ status: number; key: Key }>("schedule-failure",
    { source, status: e instanceof ApiError || e instanceof CoreError ? e.status : 0, code: e instanceof ApiError ? e.code : "" })
}

// The same failure as a chat message, for a schedule that waited its turn.
export const scheduleProblem = (e: unknown) => new Error(en[failure(e).key])

export function scheduleError(e: unknown, lang: Language) {
  const { status, key } = failure(e)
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
  let flexible = false
  if ("name" in data) body.name = data.name
  if (!current || "trigger" in data) {
    if (!object(data.trigger)) invalid()
    const { error, trigger, flexible: extra } = rule<{ error?: Key, trigger: Raw, flexible: boolean }>("schedule-trigger", timing(data.trigger))
    if (error) refuse(400, error)
    body.trigger = trigger
    flexible = extra
  }
  const ends = ["ends_at", "max_runs"].filter(k => k in data)
  if (ends.length) {
    const { ends_at, max_runs } = data
    const error = decide("schedule-end", { given: ends.filter(k => data[k] !== null), now: Date.now(),
      ...(typeof ends_at === "string" && Date.parse(ends_at) && { ends: Date.parse(ends_at) }),
      ...(typeof max_runs === "number" && { max_runs }) }) as Key | ""
    if (error) refuse(400, error)
    for (const k of ends) body[k] = data[k]
    flexible ||= ends.some(k => data[k] !== null)
  }
  if (!current || "task" in data || "prompt" in data) {
    const task = typeof data.task === "string" ? { prompt: data.task } : data.task ?? { prompt: data.prompt }
    if (!object(task)) invalid()
    const base: Raw = current?.task ?? { kind: "research" }
    const prompt = "prompt" in task ? task.prompt : base.prompt
    if (typeof prompt !== "string" || !prompt.trim()) invalid()
    if (task.speed_mode !== undefined && !SPEED_MODES.includes(task.speed_mode)) invalid()
    if (["provider", "model"].some(k => task[k] != null && typeof task[k] !== "string")) invalid()
    const routing = current ? { difficulty: bot.routing?.difficulty ?? "auto", model: base.model, provider: base.provider,
      speed_mode: base.speed_mode } : bot.routing ?? { difficulty: "auto" }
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
  return { body, flexible }
}

// The rules get each value under its own type. "given" shows them a value of the wrong type.
function timing(trigger: Raw) {
  const { weekdays, ...rest } = trigger
  const plain = Object.entries(rest).filter(([, value]) => ["string", "number"].includes(typeof value))
  return { ...Object.fromEntries(plain), given: Object.keys(trigger).filter(k => trigger[k] != null),
    weekdays: Array.isArray(weekdays) ? weekdays.map(String) : [] }
}

export function schedules(settings: Settings, context: Context, bots: Bot[], valid: (id: string, bot: Bot) => boolean,
                          track: (schedule: Schedule, deleted?: boolean) => Promise<void>) {
  const mine = (id: string) => bots.find(b => b.id === id && b.owner_user_id === context.user)
  const matches = (s: Schedule, botId?: string) => !!mine(s.source?.bot_id) &&
    owned(s, context, botId ?? s.source.bot_id) && (!settings.core_project || s.project === settings.core_project)
  function body(data: Raw, bot: Bot, current?: Schedule) {
    const value = input(data, withDefaults(bot, settings), context, current)
    if (value.body.source.conversation_id && !valid(value.body.source.conversation_id, bot)) invalid()
    return value
  }
  const supported = (client: { remote: CoreCapabilities }, flexible: boolean) =>
    allow("schedule-support", { flexible, supported: client.remote.capabilities.flexible_schedules === true })
  // markDispatch runs right before Core gets the request. Returns nothing when the turn was stopped before Core answered.
  async function create(botId: string, data: Raw, surface?: string, markDispatch?: () => void, active = () => true) {
    const bot = mine(botId) ?? missing()
    const { body: value, flexible } = body(data, bot)
    const client = await scheduleClient(settings, context.user, surface)
    supported(client, flexible)
    markDispatch?.()
    const { schedule } = await client.create(value)
    if (!matches(schedule, botId)) missing()
    await track(schedule)
    if (active()) return schedule
    await client.remove(schedule.id)
    await track(schedule, true)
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
    if (method === "POST") allow("schedule-action", { ended: !!schedule.ended_at, action: action ?? "" })
    const changes = method === "PATCH" && !action ? body(data, mine(schedule.source.bot_id)!, schedule) : undefined
    if (changes) supported(client, changes.flexible)
    const result = changes
      ? await client.patch(id, changes.body)
      : method === "POST" && (action === "pause" || action === "resume" || action === "run")
        ? await client.action(id, action) : missing()
    if (!matches(result.schedule, schedule.source.bot_id) || result.schedule.id !== id) missing()
    await track(result.schedule)
    return { schedule: result.schedule, run: result.run }
  }
  return { create, route }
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
    delay: Number(recall("schedule-delay", { complete: true, paused: schedule.status === "paused" })), cursor: undefined as string | undefined }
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
      const delivery = decide("schedule-job", {
        same_schedule: job.schedule_id === scheduleId, same_run: job.schedule_run_id === run.run_id,
        same_owner: job.owner_user_id === undefined || job.owner_user_id === context.user,
        same_bot: source?.bot_id === bot, same_workspace: source?.workspace_id === context.workspace,
        same_conversation: source?.conversation_id === conversation,
        kind: String(source?.kind ?? ""), status: String(job.status ?? ""),
      })
      if (delivery === "wait") continue
      if (delivery === "deliver") results.push(guardrails?.secret_redaction ? await redactJob(settings, job) : job)
      delivered.add(run.run_id)
    } catch {
      // A failed read or redaction must not acknowledge this job.
    }
  }
  batch.seen = history.filter(r => delivered.has(r.run_id)).map(r => r.run_id)
  if (batch.seen.length < history.length || !runs.some(r => r.run_id === latest)) {
    batch.synced = undefined
    batch.delay = Number(recall("schedule-delay", { complete: false }))
  }
  return batch
}
