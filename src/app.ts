import { BlastoRuntimeError, blastoFailure, decide, invoke, recall, rule } from "./blasto-runtime.ts"
import { actionContext, discover, invokeConnector, previewJob, redactJob, submitJob, trustFailure, trustFeatures,
  trustResponse, trustRoute, type ActionContext, type PendingJob } from "./trust.ts"
import {
  chatSchedule, describeTrigger, destination, pollResults, scheduleError, scheduleProblem, scheduleRoute, schedules, type SchedulePoll,
} from "./schedules.ts"
import { help } from "./help.ts"
import { aiKeyRoute, aiKeys, canManageGlobalAiKeys } from "./ai-keys.ts"
import { profileTheme, themePath } from "./theme.ts"
import { apiInfo, type MigrationEngine } from "./migrations.ts"
import { normalizeLanguage, requestLanguage, type Language } from "./i18n/languages.ts"
import { en, localize, translator } from "./i18n/messages.ts"
import { setupCodeRequired, type SetupConfig } from "./auth.ts"
import { address, notices, notify, preferences, send, sender, type EmailConfig } from "./email.ts"
import { approveWaitlist, approveWaitlistBulk, listWaitlist } from "./waitlist.ts"
import { metadata as vcsMetadata, repository, vcsRequest, type VcsConfig } from "./vcs.ts"
import { advance, initial, resume, validUrl, view, type Setup } from "./onboarding.ts"
import { starters } from "./seed.ts"
import {
  type Bot, type Room, type Message, type TurnOptions,
  chatTurn, handoff, parseDirectives, pinnedFirst, recipients, visibleSoFar, withDefaults,
} from "./team.ts"
import { LiveReplies, type Followed, type Received } from "./live-replies.ts"
import { HISTORY_LIMIT, type ContextUsage } from "./context-budget.ts"
import {
  ATTACHMENT_POLICY, attachmentRecord, attachmentResponse, blank, conversationFiles, inspection, ownsAttachment,
  readUpload, resolveAttachments, saveAttachment, withImages,
} from "./attachments.ts"
import { defaults, type Settings, type Result, callCore, answer, acknowledgeWalkthrough } from "./core-connection.ts"
import { decision, parseAnswer, type HumanQuestion } from "./answers.ts"
import { cleanupRemoved, withoutRouting } from "./cleanup.ts"
import { collaborationCapabilities, collaborate, coreUser, identity, spaceAllows, syncParticipant, type Context } from "./sharing.ts"
import type { SsoConfig } from "./core-sso.ts"
import type { TurnstileConfig } from "./turnstile.ts"
import { ObjectStore, type Pointer, type StorageEnv } from "./storage.ts"
import { contract, core } from "./health.ts"
import { API_VERSION, ApiError, type Raw, type Schedule, capabilities as coreCapabilities, coreClient, notFound } from "./core-client.ts"
import { Browsers, parseAction, parseController, parseSession } from "./browser.ts"
import { fleet } from "./workers.ts"
import { autoIcon, bubbleColors, hash, type Icon, makeIcon } from "./icons.ts"
import {
  botModel, type CoreCatalog, coreCatalog, describe, LiveCatalog, migrateModel, modelAliases, modelChoices, modelName,
  providerName, savedSpeedMode, SPEED_MODES, speedMode, usable, voiceCatalog, voiceModelName,
} from "./models.ts"
import { deliver, httpsUrl, notification, type Registration, sameTarget, selector, subscription } from "./push.ts"
import { VibeBridgeClient } from "./vibe.ts"
import { labels, type Database } from "./database.ts"

export { API_VERSION }
const capabilities = {
  invite_only_signup: false, waitlist_enabled: false, invite_codes: false, waitlist: false,
  schedules: true, schedules_api_version: "v1",
  in_app_docs: true,
  help_assistant: true,
  attachments: true,
  context_budget: true,
  conversation_archive: true,
  chat_steer_queue: true,
  message_updates: true,
  ...contract.capabilities,
  ...Object.fromEntries(apiInfo.capabilities.map(key => [key, true])),
  ...collaborationCapabilities,
  ...coreCapabilities,
  ...vcsMetadata.capabilities,
  vcs_api_version: vcsMetadata.api_version,
  smart_routing: true,
  ai_models: true, ai_keys: true, speed_modes: true,
  vibe_bridge: true,
  chat_project_actions: true,
  storage_backends: {
    runtime: contract.capabilities.storage_backends,
    database: ["durable_object", "d1", "hyperdrive"],
    object_storage: ["r2", "s3", "azure_blob", "gcs", "local"],
  },
}
// Blasto is free. Older apps read this answer and must never see a plan that they treat as limited.
const licenseStatus = {
  ok: true, api_version: "1", mode: "free", valid: true, status: "active", plan: "community", is_comped: false, is_trial: false,
  trial_days_remaining: null, expires_at: null, entitlements: { products: ["*"] }, grace_until: null,
}
const discovery = (env: Config) => ({
  ...capabilities,
  setup_code_required: setupCodeRequired({ claimed: false, local: env.BLASTO_LOCAL_MODE === "true", managed: !!env.CORE_SSO_URL }),
})
const metadata = (env: Config) => ({ ok: true, api_version: API_VERSION, capabilities: discovery(env) })

export interface Config extends VcsConfig, StorageEnv, EmailConfig, SetupConfig, SsoConfig, TurnstileConfig {
  COMMAND_CENTER_PUBLIC_URL?: string
  COMMAND_CENTER_URL?: string
  CORE_PUBLIC_URL?: string
  VIBE_PUBLIC_URL?: string
  PULSE_PUBLIC_URL?: string
  PULSE_URL?: string
  BOTS_PUBLIC_URL?: string
  PUBLIC_URL?: string
  CORE_URL?: string
  CORE_API_TOKEN?: string
  VIBE_URL?: string
  VIBE_API_TOKEN?: string
  [name: `VIBE_${string}_TOKEN`]: string | undefined
  AI?: Ai
  FOREMAN_URL?: string
  FOREMAN_API_TOKEN?: string
  PUSH_WEBHOOK_URL?: string
  PUSH_WEBHOOK_TOKEN?: string
}
interface Team {
  bots: Bot[]
  rooms: Room[]
  settings: Settings
}
interface Turn extends Received {
  bot: string
  hop: number
  job?: string
  deadline?: number
  // The Core connection that accepted the job. No other one can report on it.
  core?: string
  // The next check, the failed checks in a row and the last status Core reported.
  due?: number
  failures?: number
  seen?: string
  // Set when the deadline passed and the chat said so. The job is still checked.
  late?: boolean
  // What the job asks for, and whether the chat already said that no connected worker offers it.
  provider?: string
  model?: string
  told?: boolean
  dispatching?: boolean
  pending?: PendingJob
}
const seenKey = (id: string) => "schedule-runs/" + id
const pollKey = (id: string) => "work/schedules/" + id

// A schedule asked for in a chat, in the language of the person who asked.
interface ScheduleRequest {
  prompt: string
  trigger: Raw
  language: Language
}

interface JobCheck {
  action: "read" | "wait" | "gone" | "fail" | "expire"
  late: boolean
  note: "" | "replyRunning" | "replyQueued" | "replySlow"
  line: boolean
  seen: string
  failures: number
  delay: number
}

/** The note for a job in line that no connected worker can take, or an empty text. */
function workerNote(live: CoreCatalog | undefined, turn: Turn) {
  const providers = live?.providers ?? []
  return decide("worker-note", {
    provider: turn.provider ?? "", model: turn.model ?? "",
    providers: providers.map(p => p.provider),
    states: providers.map(p => p.unreported ? "unknown" : p.status),
    offers: providers.map(p => p.models.find(m => m.model === turn.model)?.status ?? ""),
  }) as "" | "replyModelOffline" | "replyNoWorker"
}

interface Work extends TurnOptions {
  guard?: ActionContext
  context?: Context
  thread: string
  turns: Turn[]
  due: number
  // Changes when the user steers, so an alarm that is still waiting on Core cannot act for a stopped turn.
  revision?: string
  // Core jobs of stopped turns. The next alarm stops them.
  stop?: (string | { job: string, core?: string })[]
  // This turn creates a schedule instead of asking the bot.
  schedule?: ScheduleRequest
}

interface Outgoing extends TurnOptions {
  id: string
  created_at: string
  text: string
  targets: string[]
  guard: ActionContext
  attachments?: Message["attachments"]
  schedule?: ScheduleRequest
}

const json = Response.json.bind(Response)
const uuid = () => crypto.randomUUID()
const messagePrefix = (thread: string, parent?: string) =>
  parent ? "reply/" + thread + "/" + parent + "/" : "msg/" + thread + "/"
const messageKey = (prefix: string, seq: number) => prefix + String(seq).padStart(16, "0")
function messagePage(query: URLSearchParams) {
  const whole = (name: string) => {
    const value = Number(query.get(name))
    return Number.isSafeInteger(value) ? value : -1
  }
  return JSON.parse(recall("message-page", {
    sized: query.has("limit"), limit: whole("limit"), before: query.has("before"), after: query.has("after"),
    waits: query.has("wait"), wait: whole("wait"),
  })) as { read: "all" | "newest" | "older" | "changes" | "invalid", limit: number, most: number, wait: number }
}
const usageKey = (thread: string, parent?: string) => "usage/" + thread + (parent ? "/" + parent : "")
const workKey = (thread: string, parent?: string) => "work/" + thread + (parent ? "/" + parent : "")
// Zero-padded keys keep the list in the order the messages were queued.
const queuePrefix = (thread: string, parent?: string) => "queue/" + messagePrefix(thread, parent)
const sendModeText = (value: unknown) => value == null ? "" : typeof value === "string" ? value.slice(0, 16) : "invalid"
const connectionOf = (s: Settings) => s.core_url + "\n" + s.core_project
const liveKey = ({ context, turns }: Work) => (context?.prefix ?? "") + "\0" + turns?.[0]?.job
const ahead = ({ cursor: a }: Received, { cursor: b }: Received) =>
  !!a && (!b || a.at > b.at || (a.at === b.at && a.count > b.count))
const withBubble = (icon: Icon) => ({ ...icon, bubble: bubbleColors(icon.color) })
function check(ok: unknown, message = en.invalid): asserts ok {
  if (!ok) throw Error(message)
}
function field(value: unknown, required = false) {
  check(typeof value === "string" && (!required || value.trim()), en.invalidText)
  return required ? value.trim() : value
}
// Old records and clients use the same aliases. An explicit empty value clears a setting.
function normalizeSettings(fields: Record<string, unknown>) {
  for (const key of ["url", "token", "project", "submit_path"]) {
    const current = "core_" + key, legacy = "foreman_" + key
    if (!(current in fields) && legacy in fields) fields[current] = fields[legacy]
    delete fields[legacy]
  }
  for (const key of ["chat_model", "model"]) {
    if (!("default_model" in fields) && key in fields) fields.default_model = fields[key]
    delete fields[key]
  }
}

// Normalize only saved selections. Historical replies and pending approvals keep their original payloads.
function tokenName(value?: string): value is `VIBE_${string}_TOKEN` {
  return !!value && /^VIBE_[A-Z0-9_]+_TOKEN$/.test(value)
}
function redact(text: string, token = "") {
  return token.length >= 8 ? text.replaceAll(token, "[redacted]") : text
}
function errorText(e: unknown, token = "") {
  return redact(e instanceof Error ? e.message : en.failed, token)
}

function jobQuestion(result: Result, token: string): HumanQuestion | undefined {
  if (result.status !== "needs_human" || !result.human_question) return
  const raw = typeof result.human_question === "string" ? { question: result.human_question } : result.human_question
  return JSON.parse(JSON.stringify({ input_type: "text", ...raw }, (_, v) => typeof v === "string" ? redact(v, token) : v))
}

export class App {
  private active = 0
  private maintenance = false
  private browsers = new Map<string, Browsers>()
  private catalogs = new Map<string, LiveCatalog>()
  private setups = new Set<string>()
  private live = new LiveReplies()
  private walkthroughAcks = new Map<string, string>()
  private walkthroughPending = new Map<string, Promise<void>>()

  constructor(
    private db: SyncKvStorage,
    private env: Config,
    private schedule: (at: number) => Promise<void>,
    private engine?: MigrationEngine,
    private database?: Database,
  ) {}

  async fetch(req: Request, defer?: (task: Promise<unknown>) => void) {
    try {
      const context = identity(req, this.db)
      const path = new URL(req.url).pathname
      const read = req.method === "GET"
      const lang = requestLanguage(req, workspaceStorage(this.db, context.prefix))
      const t = translator(lang)
      const busy = () => json({ ...apiInfo, error: t("systemBusy") }, { status: 409 })
      if (this.engine && /^\/api\/(migrations|recovery)\//.test(path)) {
        if (context.prefix) return json({ error: t("forbidden") }, { status: 403 })
        if (read) return this.engine.fetch(req)
        if (this.active || this.maintenance) return busy()
        this.maintenance = true
        try {
          return await this.engine.fetch(req)
        } finally {
          this.maintenance = false
        }
      }
      if (read && path === "/api/health" && this.engine && !context.prefix)
        return json({ ...this.engine.status(), ...metadata(this.env), service: "bots" })
      if (!read && this.maintenance) return busy()
      if (!read && this.engine?.safeMode)
        return json({ ...apiInfo, error: t("safeModeError") }, { status: 503 })
      this.active++
      try {
        const workspace = this.workspace(context)
        const key = path.match(aiKeyRoute)
        if (key) return await aiKeys(req, workspace.connection(), lang, key, this.env)
        if (path === themePath) return await profileTheme(req, workspace.connection(), lang, this.env)
        const response = await workspace.fetch(req)
        if ((read && path === "/api/state") || (req.method === "PUT" && path === "/api/settings"))
          this.ackWalkthrough(workspace, context.prefix, defer)
        return response
      } finally {
        this.active--
        if (!read) this.live.wake(context.prefix)
      }
    } catch (e) {
      if (e instanceof BlastoRuntimeError) return blastoFailure(e.op)
      return json({ error: errorText(e) }, { status: 400 })
    }
  }

  /** Holds a read that asks to wait until its chat has news. True when it waited, so the caller checks access again. */
  async hold(req: Request) {
    const { pathname, searchParams } = new URL(req.url)
    const thread = pathname.match(/^\/api\/threads\/([\w-]+)\/messages$/)?.[1]
    if (req.method !== "GET" || !thread || this.maintenance || this.engine?.safeMode) return false
    let context
    try {
      context = identity(req, this.db)
    } catch (e) {
      // The answer says what is wrong with the request.
      if (e instanceof BlastoRuntimeError) throw e
      return false
    }
    return this.workspace(context).hold(thread, searchParams, requestLanguage(req, workspaceStorage(this.db, context.prefix)))
  }

  // One acknowledgment per Core connection. Do not persist: GET requests must stay read-only.
  private ackWalkthrough(workspace: Workspace, prefix: string, defer?: (task: Promise<unknown>) => void) {
    const settings = workspace.connection()
    if (!settings.core_url || !settings.core_token) return
    const key = settings.core_url + "\0" + settings.core_token
    if (this.walkthroughAcks.get(prefix) === key) return
    const pending = this.walkthroughPending.get(prefix)
    if (pending) {
      defer?.(pending)
      return
    }
    const task = acknowledgeWalkthrough(settings).then(ok => {
      if (ok) this.walkthroughAcks.set(prefix, key)
    }).finally(() => {
      if (this.walkthroughPending.get(prefix) === task) this.walkthroughPending.delete(prefix)
    })
    this.walkthroughPending.set(prefix, task)
    if (defer) defer(task)
    else void task
  }

  private workspace(context: Context) {
    const env = context.prefix ? {
      AI: this.env.AI, VIBE_URL: this.env.VIBE_URL, CORE: this.env.CORE,
      BLASTO_LOCAL_MODE: this.env.BLASTO_LOCAL_MODE, CORE_SSO_URL: this.env.CORE_SSO_URL,
    } : this.env
    const browsers = this.browsers.get(context.prefix) ?? new Browsers()
    this.browsers.set(context.prefix, browsers)
    const catalog = this.catalogs.get(context.prefix) ?? new LiveCatalog()
    this.catalogs.set(context.prefix, catalog)
    return new Workspace(this.db, env, this.schedule, context, this.setups, browsers, catalog, this.live, this.store, context.prefix ? undefined : this.database)
  }

  // Space participants read a file from its uploader's storage. Only the installation owner's
  // workspace uses the configured backend.
  private store = (prefix: string) => new ObjectStore(workspaceStorage(this.db, prefix), prefix ? {} : this.env)

  // Process one turn per alarm. Persist the job ID between polls and across evictions.
  async alarm() {
    if (this.maintenance || this.engine?.safeMode) return this.schedule(Date.now() + 60_000)
    this.active++
    try {
      return await this.processAlarm()
    } finally {
      this.active--
    }
  }

  private async processAlarm() {
    const followed = (work: Work | SchedulePoll) => "turns" in work ? this.live.get(liveKey(work)) : undefined
    // A reader saw this job end, so its result is read without waiting for the next check.
    const due = (work: Work | SchedulePoll) => followed(work)?.ended ? 0 : work.due
    const pending = () =>
      Array.from(this.db.list<Work | SchedulePoll>({ prefix: "work/" }), (x) => x[1]).sort((a, b) => due(a) - due(b))[0]
    const work = pending()
    if (!work) return
    if (due(work) > Date.now()) return this.schedule(due(work))
    const watched = followed(work)
    if (watched) watched.ended = false
    const context = work.context ?? { user: "default", workspace: "default", prefix: "" }
    const workspace = this.workspace(context)
    const notify = "scheduleId" in work ? await workspace.pollSchedule(work) : await workspace.run(work)
    this.live.wake(context.prefix)
    const next = pending()
    if (next) await this.schedule(due(next))
    // Schedule before waiting for a potentially slow webhook.
    await notify()
  }
}

// Scope all private storage, including bridge, object and snapshot keys.
// Keep queued turns under work/ so a single alarm can discover every workspace.
function workspaceStorage(db: SyncKvStorage, prefix: string): SyncKvStorage {
  if (!prefix) return db
  const key = (name: string) => name.startsWith("work/") ? "work/" + prefix + name.slice(5) : prefix + name
  return {
    get<T>(name: string) { return db.get<T>(key(name)) },
    put(name: string, value: unknown) { db.put(key(name), value) },
    delete(name: string) { return db.delete(key(name)) },
    *list<T>({ prefix = "", start, startAfter, end, ...options }: SyncKvListOptions = {}): Iterable<[string, T]> {
      const scoped = key(prefix)
      const rows = db.list<T>({
        ...options, prefix: scoped,
        ...(start !== undefined && { start: key(start) }),
        ...(startAfter !== undefined && { startAfter: key(startAfter) }),
        ...(end !== undefined && { end: key(end) }),
      })
      for (const [name, value] of rows) yield [prefix + name.slice(scoped.length), value]
    },
  }
}

class Workspace {
  private db: SyncKvStorage

  constructor(
    private shared: SyncKvStorage,
    private env: Config,
    private schedule: (at: number) => Promise<void>,
    private context: Context,
    private setups: Set<string>,
    private browsers: Browsers,
    private catalog: LiveCatalog,
    private live: LiveReplies,
    private store: (prefix: string) => ObjectStore,
    private database?: Database,
  ) {
    this.db = workspaceStorage(shared, context.prefix)
  }

  private works(prefix = "work/") {
    return Array.from(this.db.list<Work | SchedulePoll>({ prefix })).filter((row): row is [string, Work] =>
      !("scheduleId" in row[1]) && (row[1].context?.prefix ?? "") === this.context.prefix)
  }

  // A reply past its deadline does not hold up settings, edits or removals.
  private busy(works = this.works()) {
    return works.some(([, work]) => decide("work-busy", { late: !!work.turns[0]?.late }) === "yes")
  }

  private threadWorks(id: string) {
    const main = this.db.get<Work>(workKey(id))
    return [...(main ? [[workKey(id), main] as [string, Work]] : []), ...this.works(workKey(id) + "/")]
  }

  private get coreUrl() { return this.env.CORE_URL || this.env.FOREMAN_URL }
  private get coreToken() { return this.env.CORE_API_TOKEN || this.env.FOREMAN_API_TOKEN }

  private savedTeam(): Team | undefined {
    const team = this.db.get<Team>("team")
    if (!team) return
    const saved = { ...team.settings }
    normalizeSettings(saved)
    const settings = { ...defaults, ...saved }
    const aliases = this.catalog.peek(this.settings(settings))?.model_aliases
    settings.default_model = migrateModel(settings.default_model || "auto", aliases)
    if (settings.speed_mode != null) settings.speed_mode = savedSpeedMode(settings.speed_mode)
    return { ...team, settings }
  }

  connection() {
    return this.settings(this.savedTeam()?.settings)
  }

  settings(saved: Settings = defaults): typeof defaults & Settings {
    const token = tokenName(saved.vibe_token) ? this.env[saved.vibe_token] : undefined
    // A URL override alone must not redirect another server's saved credential.
    const changedUrl = this.coreUrl && saved.core_url && this.coreUrl !== saved.core_url
    return {
      ...saved,
      vibe_url: this.env.VIBE_URL || saved.vibe_url || "",
      vibe_token: this.env.VIBE_API_TOKEN || token || "",
      core_url: this.coreUrl || saved.core_url,
      core_token: this.coreToken || (changedUrl ? "" : saved.core_token),
      push_webhook_url: this.env.PUSH_WEBHOOK_URL || saved.push_webhook_url,
      core_user_id: coreUser(this.shared, this.context),
      core_binding: this.env.CORE,
    }
  }

  // Uploads are too large to share the team record. Automatic icons are derived, so reads never write.
  icon(bot: Bot): Icon {
    const saved = this.db.get<Icon>("icon/" + bot.id)
    return !saved || saved.source === "auto" ? autoIcon(bot, saved?.seed) : saved
  }

  show(bot: Bot, settings: Settings) {
    const active = withDefaults(bot, settings)
    const { provider, speed_mode } = active.routing ?? { difficulty: "auto" as const }
    const { routing: _, ...shown } = bot
    const active_model = { ...botModel(active), ...(provider && provider !== "auto" && { provider }), ...(speed_mode && { speed_mode }) }
    return { ...shown, icon: bot.icon ?? withBubble(this.icon(bot)), active_model, ...this.archiveFields(bot.id) }
  }

  messages(thread: string, limit?: number, parent?: string) {
    return Array.from(
      this.db.list<Message>({ prefix: messagePrefix(thread, parent), reverse: true, limit }),
      (x) => x[1],
    ).reverse()
  }

  // Newest first and in parts, so finding a recent message does not load the whole conversation.
  private *newestFirst(thread: string, parent?: string, end?: string) {
    let rows: [string, Message][]
    do {
      rows = Array.from(this.db.list<Message>({ prefix: messagePrefix(thread, parent), reverse: true, limit: 200, ...(end && { end }) }))
      yield* rows
      end = rows.at(-1)?.[0]
    } while (rows.length === 200)
  }

  private find(thread: string, id: string, parent?: string) {
    for (const row of this.newestFirst(thread, parent)) if (row[1].id === id) return row
  }

  // Only adding, deleting a conversation and restoring a snapshot write messages. A reply also changes the count on its
  // parent, which changed/ remembers. The cursor names the newest write the reader has seen, the last message at that
  // point, the language of the notices and the number of restores, so an old or foreign cursor never fits by accident.
  readMessages(thread: string, query: URLSearchParams, lang: Language, parent?: string): { messages: Message[], cursor: string, has_more?: boolean, reset?: boolean } {
    const prefix = messagePrefix(thread, parent), before = query.get("before"), page = messagePage(query)
    // chat() adds a fifth part, which says nothing about the messages.
    const after = query.get("after")?.split(".").slice(0, 4).join(".")
    check(page.read !== "invalid")
    const seq = this.db.get<number>("seq") || 0, restores = this.db.get<number>("restores") ?? 0
    const counts = parent ? {} : this.replyCounts(thread)
    const mark = (at: number, last?: Message) => [at.toString(36), last?.id.slice(0, 8) ?? "", lang, restores].join(".")
    const view = (rows: Message[], at: number, last = rows.at(-1)) => ({
      messages: rows.map(m => ({
        ...m, ...(m.sender_type === "system" && { text: localize(m.text, lang) }), ...(counts[m.id] && { reply_count: counts[m.id] }),
      })),
      cursor: mark(at, last),
    })
    const newest = (end?: string) => {
      const rows = Array.from(this.db.list<Message>({ prefix, reverse: true, limit: page.limit + 1, ...(end && { end }) })).reverse()
      const has_more = rows.length > page.limit
      return { rows: has_more ? rows.slice(1) : rows, has_more }
    }
    if (page.read === "all") return view(this.messages(thread, undefined, parent), seq)
    if (page.read === "older") {
      const end = this.find(thread, before!, parent)?.[0]
      check(end, en.missing)
      const { rows, has_more } = newest(end)
      // This cursor marks the page itself. A reader keeps the one from its newest read.
      return { ...view(rows.map(x => x[1]), Number(rows.at(-1)?.[0].slice(prefix.length) ?? 0)), has_more }
    }
    if (page.read === "changes") {
      const at = parseInt(after!, 36)
      const inRange = at >= 0 && at <= seq
      const [last] = inRange ? this.db.list<Message>({ prefix, reverse: true, limit: 1, end: messageKey(prefix, at + 1) }) : []
      const added = inRange ? Array.from(this.db.list<Message>({ prefix, startAfter: messageKey(prefix, at), limit: page.most + 1 }), x => x[1]) : []
      if (decide("message-changes", { known: inRange && after === mark(at, last?.[1]), added: added.length }) === "changes") {
        const changed = parent ? {} : this.db.get<Record<string, number>>("changed/" + thread) ?? {}
        const ids = new Set(Object.keys(changed).filter(id => changed[id] > at))
        for (const m of added) ids.delete(m.id)
        const older: Message[] = []
        if (ids.size) for (const [, m] of this.newestFirst(thread, undefined, messageKey(prefix, at + 1))) {
          if (!ids.delete(m.id)) continue
          older.unshift(m)
          if (!ids.size) break
        }
        return view([...older, ...added], seq, added.at(-1) ?? last?.[1])
      }
    }
    const { rows, has_more } = newest()
    return { ...view(rows.map(x => x[1]), seq), has_more, ...(page.read === "changes" && { reset: true }) }
  }

  /** A chat as a reader sees it. The last part of the cursor stands for everything besides the messages. */
  private chat(thread: string, query: URLSearchParams, lang: Language, bots: Bot[], vibe: VibeBridgeClient, parent?: string) {
    const work = this.db.get<Work>(workKey(thread, parent))
    const { cursor, ...messages } = this.readMessages(thread, query, lang, parent)
    const rest = {
      thinking: !!work, vibe: vibe.linked(thread), queued: this.queueView(thread, parent), writing: work && this.writing(work, bots),
      context_usage: this.db.get<ContextUsage>(usageKey(thread, parent)),
    }
    return { ...messages, cursor: cursor + "." + hash(JSON.stringify(rest)).toString(36), ...rest }
  }

  // The bot's words so far. They become a message only when the reply ends.
  private writing(work: Work, bots: Bot[]) {
    const turn = work.turns?.[0], watched = this.live.get(liveKey(work))
    const bot = turn?.job && bots.find(b => b.id === turn.bot)
    if (!bot) return
    // The usual checks may have read further while nobody was watching.
    const text = visibleSoFar((watched && !ahead(turn, watched) ? watched.text : turn.received) ?? "")
    return text ? { bot_id: bot.id, sender: bot.name, text } : undefined
  }

  /** Waits while a bot replies and this reader has seen everything. It only reads. True when it waited. */
  async hold(thread: string, query: URLSearchParams, lang: Language) {
    const { wait } = messagePage(query), parent = query.get("parent_id") || undefined
    const until = Date.now() + wait * 1000, seen = query.get("after")?.split(".")[4]
    for (let held = false; ; held = true) {
      const team = this.savedTeam()
      if (!wait || !team) return held
      const s = this.settings(team.settings), work = this.db.get<Work>(workKey(thread, parent))
      const { messages, reset, cursor } = this.chat(thread, query, lang, team.bots, new VibeBridgeClient(this.db, s), parent)
      const left = until - Date.now()
      if (decide("message-hold", {
        thinking: !!work, changed: !!messages.length || !!reset || cursor.split(".")[4] !== seen, left, waiting: this.live.waiting,
      }) !== "hold") return held
      await this.live.sleep(this.context.prefix, left, work && this.follow(s, work))
    }
  }

  // The reads that wait for a job follow it. The alarm serves every workspace, so it never waits for one job.
  private follow(s: Settings, work: Work) {
    const [turn] = work.turns
    if (!turn?.job || !s.core_url || turn.core !== connectionOf(s)) return
    const path = "/api/jobs/" + encodeURIComponent(turn.job)
    return this.live.follow(liveKey(work), async (job, wait) => {
      if (ahead(turn, job)) Object.assign(job, { received: turn.received, cursor: turn.cursor, text: turn.received, partial: undefined })
      job.redact = turn.redact
      let result: Result = {}, failure: unknown
      try {
        const query = wait ? new URLSearchParams({ after: job.revision!, wait: String(wait) }) : undefined
        result = await callCore(s, path, undefined, 15000 + wait * 1000, "GET", query)
        // Text that could not be checked is not shown. The next read asks for it again.
        if (result.status === "running") check(await this.receive(s, job, result))
      } catch (e) {
        failure = e
      }
      const status = (failure as { status?: unknown } | undefined)?.status
      const revision = !failure && typeof result.revision === "string" ? result.revision : undefined
      const next = rule<{ follow: boolean, ended: boolean, pace: number }>("job-follow", {
        source: !failure ? "job" : typeof status === "number" ? "http" : "network", http: typeof status === "number" ? status : 0,
        status: typeof result.status === "string" ? result.status.slice(0, 64) : "",
        revision: !!revision, changed: !failure && (!revision || revision !== job.revision),
      })
      job.revision = revision ?? job.revision
      if (next.ended) {
        job.ended = true
        await this.schedule(Date.now())
      }
      return next
    })
  }

  replyCounts(thread: string) {
    return this.db.get<Record<string, number>>("replies/" + thread) ?? {}
  }

  // Keyed by thread, or thread/parent for replies.
  unreadCounts() {
    return this.db.get<Record<string, number>>("unread") ?? {}
  }

  archiveFields(id: string) {
    const saved = this.db.get<{ archived?: boolean, archived_at?: string, created_at?: string }>("archive/" + id)
    return saved?.archived
      ? { archived: true as const, archived_at: saved.archived_at ?? saved.created_at ?? null }
      : { archived: false as const, archived_at: null }
  }

  conversationKind(id: string, bots: Bot[], rooms: Room[]) {
    if (bots.some(b => b.id === id)) return "bot" as const
    if (rooms.some(r => r.id === id)) return "room" as const
  }

  conversationAccess(id: string, bots: Bot[], rooms: Room[], user: string) {
    const kind = this.conversationKind(id, bots, rooms)
    const bot = bots.find(b => b.id === id)
    return decide("conversation-access", {
      found: !!kind,
      kind: kind ?? "",
      owner_user_id: bot?.owner_user_id ?? "",
      user,
    })
  }

  conversationView(id: string, name: string, kind: "bot" | "room") {
    const { archived, archived_at } = this.archiveFields(id)
    return { id, name, kind, archived, archived_at }
  }

  listConversations(bots: Bot[], rooms: Room[], view: string) {
    const rows = [
      ...bots.map(b => this.conversationView(b.id, b.name, "bot")),
      ...rooms.map(r => this.conversationView(r.id, r.name, "room")),
    ]
    return rows.filter(row => decide("conversation-include", { archived: row.archived, view }) === "yes")
  }

  setArchived(id: string, archived: boolean) {
    const now = new Date().toISOString()
    const previous = this.db.get<{ created_at?: string }>("archive/" + id)
    if (archived) this.db.put("archive/" + id, { archived: true, archived_at: now, created_at: previous?.created_at ?? now })
    else this.db.delete("archive/" + id)
  }

  wipeConversation(id: string) {
    for (const [key] of this.threadWorks(id)) this.db.delete(key)
    this.db.delete("vibe/link/" + id)
    for (const prefix of ["msg/", "reply/", "queue/msg/", "queue/reply/"])
      for (const [key] of this.db.list({ prefix: prefix + id + "/" })) this.db.delete(key)
    this.db.delete("replies/" + id)
    this.db.delete("changed/" + id)
    this.db.delete(usageKey(id))
    for (const [key] of this.db.list({ prefix: usageKey(id) + "/" })) this.db.delete(key)
    this.db.delete("archive/" + id)
    this.clearUnread((k) => k === id || k.startsWith(id + "/"))
  }

  unread() {
    const threads: Record<string, number> = {}
    const replies: Record<string, number> = {}
    let total = 0
    for (const [key, count] of Object.entries(this.unreadCounts())) {
      const [thread, parent] = key.split("/")
      if (parent) replies[parent] = count
      else threads[thread] = count
      total += count
    }
    return { total, threads, replies, activity: this.activity() }
  }

  // The sidebar dot for each chat. blasto/conversations.blasto decides it.
  activity() {
    const { bots, rooms } = this.team()
    const working = new Set(this.works().map(([key]) => key.split("/")[1]))
    const activity: Record<string, string> = {}
    for (const { id } of [...bots, ...rooms]) {
      const last = this.messages(id, 1)[0]
      const status = recall("chat-status", { working: working.has(id), asking: !!last?.human_question, sender: last?.sender_type ?? "" })
      if (status) activity[id] = status
    }
    return activity
  }

  clearUnread(match: (key: string) => boolean) {
    const counts = this.unreadCounts()
    const kept = Object.entries(counts).filter(([key]) => !match(key))
    if (kept.length < Object.keys(counts).length) this.db.put("unread", Object.fromEntries(kept))
  }

  registrations() {
    return Array.from(this.db.list<Registration>({ prefix: "push/" }), (x) => x[1])
  }

  private async push(team: Team, messages: Message[]) {
    const url = this.settings(team.settings).push_webhook_url
    if (!url || !messages.length) return
    const registrations = this.registrations()
    if (!registrations.length) return
    // The environment token is only for the environment URL.
    const token = this.env.PUSH_WEBHOOK_URL ? this.env.PUSH_WEBHOOK_TOKEN : undefined
    const total = Object.values(this.unreadCounts()).reduce((sum, n) => sum + n, 0)
    await Promise.all(messages.map((m) => {
      const group = team.rooms.find((r) => r.id === m.thread)?.name
      return deliver(url, token, notification(m, group, total), registrations)
    }))
  }

  private nextSeq() {
    const seq = (this.db.get<number>("seq") || 0) + 1
    this.db.put("seq", seq)
    return seq
  }

  private queued(thread: string, parent?: string) {
    return Array.from(this.db.list<Outgoing>({ prefix: queuePrefix(thread, parent) }))
  }

  // Left out when empty, so older clients see the response they know.
  private queueView(thread: string, parent?: string) {
    const items = this.queued(thread, parent).map(([, { id, text, created_at, attachments }]) => ({ id, text, created_at, attachments }))
    return items.length ? items : undefined
  }

  // send, start and interrupt never wait, so a turn changes hands in one step. They only add to the history.
  private send(team: Team, thread: string, item: Outgoing, steered = false) {
    const { id, text, model, voice, parent, attachments, targets, schedule } = item
    const bot = targets.length === 1 ? team.bots.find(b => b.id === targets[0]) : undefined
    const msg = this.add(thread, text, "user", "You", 0, undefined, {
      id,
      parent_id: parent?.id,
      meta: bot ? botModel(withDefaults(bot, this.settings(team.settings)), model) : describe(model ?? "auto"),
      voice: voice ? describe(voice) : undefined,
      ...(attachments && { attachments }),
      ...(steered && { steered }),
    })
    return msg
  }

  private async record(vibe: VibeBridgeClient, messages: Message[]) {
    for (const message of messages) {
      const warning = await vibe.record(message)
      if (warning) this.add(message.thread, warning, "system", "System", 0, undefined, { parent_id: message.parent_id })
    }
  }

  private start(thread: string, item: Outgoing, stop: (string | { job: string, core?: string })[] = []) {
    const { id, created_at, text, targets, attachments, ...options } = item
    const work: Work = {
      context: this.context,
      thread,
      turns: targets.map(bot => ({ bot, hop: 0 })),
      due: Date.now(),
      ...options,
      revision: uuid(),
      ...(stop.length && { stop }),
    }
    this.db.put(workKey(thread, item.parent?.id), work)
    return work
  }

  // Keeps what each bot already wrote and hands their Core jobs over to be stopped.
  private interrupt(team: Team, thread: string, parent?: string) {
    const work = this.db.get<Work>(workKey(thread, parent))
    if (!work) return { partial: [], stop: [] }
    const partial = work.turns.flatMap(turn => {
      const bot = team.bots.find(b => b.id === turn.bot)
      const text = turn.received?.trim() ?? ""
      if (decide("stopped-reply", { received: !!text }) !== "partial") return []
      return [this.add(thread, text, "bot", bot?.name ?? turn.bot, turn.hop, undefined, {
        parent_id: parent, bot_id: turn.bot, interrupted: true,
        meta: bot && botModel(withDefaults(bot, this.settings(team.settings)), work.model),
        voice: work.voice ? describe(work.voice) : undefined,
      })]
    })
    if (!partial.length) this.add(thread, en.replyStopped, "system", "System", work.turns[0].hop, undefined, { parent_id: parent })
    const current = connectionOf(this.settings(team.settings))
    const stops = [
      ...(work.stop ?? []).map(entry => typeof entry === "string" ? { job: entry, core: current } : entry),
      ...work.turns.flatMap(turn => turn.job ? [{ job: turn.job, core: turn.core ?? current }] : []),
    ].filter(entry => entry.core === current)
    return { partial, stop: stops }
  }

  // A failed check is a value here, so the polling rule can tell a slow Core from a refusal.
  private async readJob(s: Settings, turn: Turn, job: string): Promise<{ result: Result, failure?: unknown, moved?: boolean }> {
    const current = connectionOf(s)
    if (turn.core === undefined) turn.core = current
    else if (turn.core !== current) return { result: {}, moved: true }
    check(s.core_url, en.offline)
    try {
      const raw = await callCore(s, "/api/jobs/" + encodeURIComponent(job))
      const result = turn.redact && (raw.report || raw.human_question || raw.error) ? await redactJob(s, raw) : raw
      if (result.status === "running") await this.receive(s, turn, raw)
      return { result }
    } catch (failure) {
      return { result: {}, failure }
    }
  }

  // Core streams reply text as message events and returns the most recent ones on every read. Someone who watches also
  // sees the message being written. False when the text could not be checked.
  private async receive(s: Settings, turn: Turn | Followed, { events, partial }: Result) {
    const watched = "text" in turn ? turn : undefined
    const cursor = turn.cursor ?? { at: "", count: 0 }
    const messages = (Array.isArray(events) ? events : []).flatMap(e =>
      e?.type === "message" && typeof e.timestamp === "string" && typeof e.summary === "string"
        ? [{ at: e.timestamp, text: e.summary, cut: e.truncated === true }] : [])
    const same = messages.filter(m => m.at === cursor.at)
    const fresh = [...same.slice(cursor.count), ...messages.filter(m => m.at > cursor.at)]
    const last = watched?.partial ?? "", writing = watched && typeof partial === "string" ? partial : ""
    if (!fresh.length && writing === last) return true
    // Core shortens long messages in its events, but whoever watched can have more of the words.
    let text = { done: fresh.map(m => m.cut && last.length > m.text.length && last.startsWith(m.text.slice(0, 200)) ? last : m.text).join("\n\n"), writing }
    if (turn.redact) {
      try {
        text = await redactJob(s, text)
      } catch {
        // Never keep text that could not be checked. The next read tries again.
        return false
      }
    }
    const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join("\n\n")
    if (fresh.length) {
      turn.received = join(turn.received, redact(text.done, s.core_token))
      const at = fresh[fresh.length - 1].at
      turn.cursor = { at, count: messages.filter(m => m.at === at).length }
    }
    if (watched) Object.assign(watched, { partial: writing, text: join(turn.received, redact(text.writing, s.core_token)) })
    return true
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
    const seq = this.nextSeq()
    const msg: Message = {
      id: uuid(), thread, sender_type, sender, text, hop, to, created_at: new Date().toISOString(), ...extra,
    }
    this.db.put(messageKey(messagePrefix(thread, msg.parent_id), seq), msg)
    if (msg.parent_id && sender_type !== "system") {
      const counts = this.replyCounts(thread)
      this.db.put("replies/" + thread, { ...counts, [msg.parent_id]: (counts[msg.parent_id] ?? 0) + 1 })
      this.db.put("changed/" + thread, { ...this.db.get<Record<string, number>>("changed/" + thread), [msg.parent_id]: seq })
    }
    if (sender_type === "bot") {
      const counts = this.unreadCounts()
      const key = thread + (msg.parent_id ? "/" + msg.parent_id : "")
      this.db.put("unread", { ...counts, [key]: (counts[key] ?? 0) + 1 })
    }
    return msg
  }

  private conversation(id: string, bot: Bot, rooms: Room[]) {
    const target = destination(id, bot, rooms)
    if (target?.parent && !this.messages(target.thread).some(m => m.id === target.parent && m.sender_type !== "system")) return
    return target
  }

  private schedules(team: Team) {
    // The current gate signs in one installation owner. A tenant header cannot impersonate another owner.
    const owner = this.shared.get<{ user_id?: string, username: string }>("owner")
    if (owner && (owner.user_id ?? owner.username) !== this.context.user)
      throw new ApiError(403, "forbidden", en.forbidden)
    return schedules(this.settings(team.settings), this.context, team.bots,
      (id, bot) => !!this.conversation(id, bot, team.rooms),
      async (schedule, deleted) => {
        const key = pollKey(schedule.id)
        if (deleted || !schedule.source.conversation_id) {
          this.db.delete(key)
          if (deleted) this.db.delete(seenKey(schedule.id))
          return
        }
        const poll: SchedulePoll = {
          context: this.context, scheduleId: schedule.id, bot: schedule.source.bot_id, project: schedule.project,
          due: Date.now(), revision: uuid(),
        }
        this.db.put(key, poll)
        await this.schedule(poll.due)
      })
  }

  private async createSchedule(team: Team, thread: string, bot: string, { prompt, trigger }: ScheduleRequest,
                               { parent, model, provider, speed_mode }: TurnOptions, surface?: string,
                               markDispatch?: () => void, active?: () => boolean) {
    return this.schedules(team).create(bot, {
      trigger, conversation_id: parent ? thread + "/" + parent.id : thread,
      task: { prompt, ...(model !== "auto" && { model }), ...(provider && { provider }), ...(speed_mode && { speed_mode }) },
    }, surface, markDispatch, active)
  }

  private confirmSchedule(thread: string, { id, name, trigger }: Schedule, language: Language, parent?: string) {
    const text = translator(language)("scheduleCreated", { name, when: describeTrigger(trigger, language) })
    this.add(thread, text, "system", "System", 0, undefined, { parent_id: parent, schedule_id: id })
  }

  // Only look for results of jobs already submitted by Core. Never compute a trigger or dispatch here.
  async pollSchedule(poll: SchedulePoll) {
    const key = pollKey(poll.scheduleId)
    const current = () => this.db.get<SchedulePoll>(key)?.revision === poll.revision
    const team = this.team()
    const settings = this.settings(team.settings)
    const bot = team.bots.find(b => b.id === poll.bot && b.owner_user_id === this.context.user)
    const posted: Message[] = []
    const done = async () => {}
    if (!bot || (settings.core_project && settings.core_project !== poll.project)) {
      this.db.delete(key)
      return done
    }
    const seen = seenKey(poll.scheduleId)
    try {
      const batch = await pollResults(settings, poll, this.db.get<string[]>(seen) ?? [])
      if (!current() || !this.unchanged(team)) return done
      const target = batch && this.conversation(batch.conversation, bot, team.rooms)
      if (!batch || !target) {
        this.db.delete(key)
        return done
      }
      // No awaits between checking the revision, posting and advancing the delivery cursor.
      for (const job of batch.results) {
        const question = jobQuestion(job, settings.core_token)
        const text = question?.question ?? (["completed", "review"].includes(job.status ?? "") ? job.report : undefined)
        const extra = { parent_id: target.parent, schedule_id: poll.scheduleId, schedule_run_id: job.schedule_run_id,
          schedule_name: batch.name }
        if (text?.trim()) {
          posted.push(this.add(target.thread, redact(text, settings.core_token), "bot", bot.name, 0, undefined, {
            ...extra, bot_id: bot.id, meta: botModel(bot, job.model || batch.model), human_question: question,
          }))
        } else this.add(target.thread, en.scheduleRunFailed, "system", "System", 0, undefined, extra)
      }
      this.db.put(seen, batch.seen)
      this.db.put(key, { ...poll, revision: uuid(), due: Date.now() + batch.delay, cursor: batch.cursor, synced: batch.synced })
    } catch {
      // Leave unconfirmed jobs eligible for the next read. Never retry a submission.
      if (current()) this.db.put(key, { ...poll, due: Date.now() + 60000 })
    }
    return async () => {
      if (!posted.length) return
      const vibe = new VibeBridgeClient(this.db, settings)
      for (const message of posted) await vibe.record(message)
      const notice = posted.some(m => m.human_question) ? "human_needed" : "bot_activity"
      await Promise.all([this.push(team, posted), notify(this.db, this.env, notice)])
    }
  }

  private async manageWaitlist(req: Request, url: URL) {
    const t = translator(requestLanguage(req, this.db))
    const deny = (status: number, error: string) => json({ error }, { status })
    if (this.context.prefix) return deny(403, t("forbidden"))
    const method = req.method
    const origin = url.origin
    if (method === "GET" && url.pathname === "/api/waitlist")
      return json(listWaitlist(this.db, url.searchParams), { headers: { "Cache-Control": "no-store" } })
    if (method === "POST" && url.pathname === "/api/waitlist/approve") {
      const body = await req.json<{ ids?: unknown }>().catch(() => null)
      const summary = await approveWaitlistBulk(this.db, this.env, body?.ids, origin)
      if (!summary) return deny(400, t("waitlistBulkInvalid"))
      return json(summary)
    }
    const match = url.pathname.match(/^\/api\/waitlist\/([\w-]+)\/approve$/)
    if (method === "POST" && match) {
      const result = await approveWaitlist(this.db, this.env, match[1], origin)
      if (!result) return deny(404, t("missing"))
      if ("skipped" in result) return json({ request: result.request, skipped: true, email: "skipped" })
      return json(result)
    }
    return deny(404, t("missing"))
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
      const settings = this.settings(this.savedTeam()?.settings)
      let connected = false
      if (settings.core_url && settings.core_token) {
        try {
          const result = await callCore<{ config?: { providers?: object } }>(settings, "/api/config", undefined, 5000)
          connected = !!Object.keys(result.config?.providers ?? {}).length
        } catch { /* Keep setup available while the backend is offline. */ }
      }
      const core = this.coreUrl, vibe = this.env.VIBE_URL
      return json({
        api_version: "1", capabilities: ["setup_walkthrough", "email_preferences", "email_test", "email_verification", "password_reset", "invites"],
        ...progress, configured, tested,
        steps: [
          { id: "owner", label: "Owner account and authentication", status: owner || this.env.CORE_SSO_URL ? "complete" : "pending" },
          this.storageStep(requestLanguage(req, this.db)),
          { id: "email", label: "Cloudflare Email Sending · test acceptance", status: tested ? "complete" : configured ? "pending" : "optional" },
          { id: "worker", label: "Worker and provider · connect in #setup", status: connected ? "complete" : "pending" },
          { id: "services", label: "Blasto Core and Blasto Vibe URLs", status: core && vibe && validUrl(core) && validUrl(vibe) ? "complete" : core || vibe ? "pending" : "optional" },
          { id: "mobile", label: "Mobile pairing · owner confirmation", status: progress.mobile ? "complete" : "optional" },
        ],
      })
    }
    return json({ error: translator(requestLanguage(req, this.db))("missing") }, { status: 404 })
  }

  private storageStep(lang: Language) {
    const status = this.database?.status()
    if (!status || status.active === "durable_object")
      return { id: "storage", label: "Storage · Durable Object with SQLite", status: "complete" }
    const t = translator(lang)
    return { id: "storage", label: t("databaseStep", { name: t(labels[status.active]) }), status: status.error ? "pending" : "complete" }
  }

  private objects = () => this.store(this.context.prefix)

  private async hydrate(bot: Bot) {
    const files = await Promise.all(bot.files.map(async f => f.object
      ? { ...f, content: new TextDecoder().decode(await this.objects().get(f.object)) }
      : f))
    return { ...bot, files }
  }

  // Every chat path builds its job here, so prompts, previews and reported usage always agree.
  private async turn(bot: Bot, bots: Bot[], thread: string, history: Message[], options: TurnOptions) {
    const { parent } = options
    const settings = this.connection()
    const vibe = new VibeBridgeClient(this.db, settings)
    return chatTurn(withDefaults(await this.hydrate(bot), settings), bots, history, options, vibe.linked(thread), {
      workspace_id: this.context.workspace,
      catalog: this.catalog.peek(settings),
      attachments: conversationFiles(this.shared, parent ? [parent, ...history] : history),
    })
  }

  // A group reports the bot with the least room left.
  private async usage(targets: Bot[], ...args: [bots: Bot[], thread: string, history: Message[], options: TurnOptions]) {
    const all: ContextUsage[] = []
    for (const bot of targets) all.push((await this.turn(bot, ...args)).context_usage)
    return all.reduce((a, b) => b.utilization_pct > a.utilization_pct ? b : a)
  }

  private async attachments(req: Request, url: URL) {
    const [, id, inspect] = url.pathname.match(/^\/api\/attachments(?:\/([\w-]+)(\/inspect)?)?$/) ?? []
    if (req.method === "GET" && id === "policy" && !inspect) return json(ATTACHMENT_POLICY)
    if (req.method === "GET" && id) {
      const record = attachmentRecord(this.shared, id)
      // Unknown and private files look the same from outside.
      if (!record || !(ownsAttachment(record, this.context) ||
          record.shared_spaces.some(space => spaceAllows(this.shared, this.context, space, "read")))) return
      const store = this.store(record.prefix)
      if (inspect) return json(await inspection(this.shared, record, store), { headers: { "Cache-Control": "no-store" } })
      return attachmentResponse(record, await store.get(record.object), url.searchParams.get("inline") === "1")
    }
    if (req.method !== "POST" || url.pathname !== "/api/attachments") return
    const upload = await readUpload(req)
    const { space_id, thread_id } = upload
    check((space_id === undefined || typeof space_id === "string") && (thread_id === undefined || typeof thread_id === "string"),
      en.attachmentInvalid)
    if (space_id && !spaceAllows(this.shared, this.context, space_id, "post"))
      return json({ ok: false, api_version: API_VERSION, error: translator(requestLanguage(req, this.db))("forbidden") }, { status: 403 })
    const { bots, rooms } = this.team()
    check(!thread_id || [...bots, ...rooms].some(x => x.id === thread_id), "Unknown thread")
    const attachment = await saveAttachment(this.shared, this.objects(), this.context, upload, { space_id, thread_id })
    return json({ attachment }, { status: 201 })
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
    type Workspace = Pick<Team, "bots" | "rooms"> & {
      version: 1
      messages: [string, Message][]
      seq: number
      icons?: [string, Icon][]
      unread?: Record<string, number>
      replies?: [string, Record<string, number>][]
    }
    if (route === "GET /api/storage/status") {
      const status = this.database?.status()
      return ok({
        ...metadata(this.env), storage_backend: store.config().backend,
        rules: { metadata: "durable_object", fallback: "durable_object", credentials: "environment" },
        ...(status && { database_status: { ...status, error: status.error && localize(status.error, requestLanguage(req, this.db)) } }),
      })
    }
    if (route === "GET /api/health/status") {
      const fleet = await client.fleet()
      return ok({ ...metadata(this.env), ...fleet, fleet, storage_backend: store.config().backend })
    }
    if (route === "GET /api/snapshots")
      return ok({ snapshots: Array.from(this.db.list<Snapshot>({ prefix: "snapshot/" }), entry => entry[1])
        .sort((a, b) => b.created_at.localeCompare(a.created_at)) })
    if (route === "POST /api/snapshots") {
      const workspace: Workspace = {
        version: 1, bots: team.bots, rooms: team.rooms, seq: this.db.get<number>("seq") || 0,
        messages: ["msg/", "reply/"].flatMap(prefix => Array.from(this.db.list<Message>({ prefix }))),
        icons: Array.from(this.db.list<Icon>({ prefix: "icon/" })),
        unread: this.unreadCounts(),
        replies: Array.from(this.db.list<Record<string, number>>({ prefix: "replies/" })),
      }
      const data = JSON.stringify(workspace)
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
      const data: Workspace = JSON.parse(new TextDecoder().decode(await store.get(snapshot)))
      check(data.version === 1, "Unsupported snapshot")
      const restored = withoutRouting("team", { bots: data.bots, rooms: data.rooms, settings: team.settings })
      check(!this.busy(), en.wait)
      check(seq === this.db.get("seq") && this.unchanged(team), "Workspace changed. Retry restore.")
      for (const [key] of this.works()) this.db.delete(key)
      for (const prefix of ["msg/", "reply/", "replies/", "changed/", "icon/", "usage/", "queue/msg/", "queue/reply/"])
        for (const [key] of this.db.list({ prefix })) this.db.delete(key)
      for (const [key, msg] of data.messages) this.db.put(key, msg)
      for (const [key, icon] of data.icons ?? []) this.db.put(key, icon)
      for (const [key, counts] of data.replies ?? []) this.db.put(key, counts)
      this.db.put("unread", data.unread ?? {})
      this.db.put("seq", data.seq)
      this.db.put("restores", (this.db.get<number>("restores") ?? 0) + 1)
      this.db.put("team", restored)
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
    if (route === "POST /api/health/recover") {
      const result = await client.recover(field(d.worker_id, true), actionContext(req, d), d.dry_run === true,
        d.approval_id === undefined ? undefined : field(d.approval_id, true))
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

  private team(): Team {
    // Normalize starter and legacy bots in memory. GETs never write.
    const team = this.savedTeam() ?? { ...starters(), settings: { ...defaults } }
    for (const bot of team.bots) {
      bot.visibility_scope ??= "workspace"
      bot.workspace_id = this.context.workspace
      bot.owner_user_id ??= this.context.user
    }
    return team
  }

  private unchanged(team: Team) {
    const current = this.team()
    return JSON.stringify(team) === JSON.stringify(current)
  }

  // Responses are { ok, api_version, ...fields } or { ok, api_version, error: { code, message } }.
  private async versioned(req: Request, resource?: string, botId?: string, id = "", sub?: string) {
    const team = this.savedTeam()
    const s = this.settings(team?.settings)
    const reply = (value: object, headers?: HeadersInit) => json({ ok: true, api_version: API_VERSION, ...value }, { headers })
    try {
      const core = coreClient(s)
      const { browsers } = this
      const route = req.method + " " + (resource ?? sub ?? (id ? "session" : "sessions"))
      if (route === "GET health") return reply({ service: "bots", capabilities: discovery(this.env) })
      if (route === "GET workers") return reply({ capabilities: discovery(this.env), ...(await fleet(core)) })
      if (route === "GET capabilities") {
        const remote = await core?.capabilities().catch(() => null)
        // Cores without discovery still count as connected when their state route answers.
        const connected = !!remote || (!!core && (await callCore(s, "/api/state").then(() => true, () => false)))
        const trust_guardrails = trustFeatures(remote)
        return reply({ service: "bots", capabilities: { ...discovery(this.env), trust_guardrails }, core_connected: connected, core: remote ?? null })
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
          return reply(await browsers.act(core, id, parseController(d.actor ?? "ai"), parseAction(d),
            core && !id.startsWith("local-") && await discover(s)
              ? { ...actionContext(req, d), risk_tier: "high_risk", approval_id: d.approval_id } : undefined))
        case "GET stream":
          // Holds a token next to the page's own address, so it must not be compressed on the way.
          return reply(await browsers.stream(core, id), { "Cache-Control": "no-store, no-transform" })
      }
      throw notFound()
    } catch (e) {
      const failure = trustFailure(e)
      if (failure) return trustResponse(failure, requestLanguage(req, this.db), s.core_token, true)
      if (e instanceof BlastoRuntimeError) return blastoFailure(e.op)
      const { status, code } = e instanceof ApiError ? e : { status: 400, code: "invalid_request" }
      const error = { code, message: errorText(e, s.core_token) }
      return json({ ok: false, api_version: API_VERSION, error }, { status })
    }
  }

  async fetch(req: Request) {
    if (this.database) {
      try {
        await this.database.autoChoose()
      }
      catch { /* Keep built-in storage until the installer binding is ready. */ }
    }
    cleanupRemoved(this.db)
    const lang = requestLanguage(req, this.db)
    const t = translator(lang)
    const url = new URL(req.url)
    // All classified roots fit in 64 characters. Keep IDs in the original URL.
    const family = invoke("workspace", url.pathname.slice(0, 64))
    const { pathname, searchParams } = url
    const schedule = pathname.match(scheduleRoute)
    if (schedule) {
      try {
        const result = await this.schedules(this.team()).route(req, lang, schedule)
        return json({ ok: true, api_version: "v1", ...result }, {
          status: req.method === "POST" && !schedule[2] ? 201 : 200, headers: { "Cache-Control": "no-store" },
        })
      } catch (e) {
        return scheduleError(e, lang)
      }
    }
    if (family === "discovery") return this.versioned(req, pathname.slice("/api/".length))
    const versioned = pathname.match(
      /^\/api\/(?:bots\/([\w-]+)\/)?browser\/sessions(?:\/([\w-]+)(?:\/(control|action|stream))?)?$/,
    )
    if (versioned) {
      const [, botId, id, sub] = versioned
      return this.versioned(req, undefined, botId, id, sub)
    }
    try {
      const method = req.method
      if (family === "setup")
        return await this.setupAndEmail(req, pathname)
      if (family === "waitlist" || /^\/api\/waitlist\/[\w-]+\/approve$/.test(pathname))
        return await this.manageWaitlist(req, url)
      if (family === "resilience") {
        const team = this.team()
        return await this.resilience(req, pathname, team)
      }
      const connector = pathname.match(/^\/api\/connectors\/custom\/([^/]+)\/invoke$/)
      if (family === "trust" || family === "vcs" || connector) {
        const team = this.savedTeam()
        const settings = this.settings(team?.settings)
        if (connector && method === "POST") {
          const d = await req.json<Raw>()
          check((team?.bots ?? starters().bots).some(b => b.id === d?.bot_id), en.invalid)
          return json(await invokeConnector(settings, connector[1], d, actionContext(req, d)), { headers: { "Cache-Control": "no-store" } })
        }
        if (family === "vcs") return await vcsRequest(req, this.env, this.db, settings, team?.bots ?? starters().bots, lang)
        return await trustRoute(req, settings, lang)
      }
      const match = pathname.match(
        /^\/api\/(ai|storage|vibe|state|settings|bots|rooms|threads|conversations|core|foreman|onboarding|projects|spaces|icons|push)(?:\/([\w-]+)(?:\/([\w.@+-]+)(?:\/([\w.@+-]+))?)?)?$/,
      )
      // Apps that are not updated still ask. The request body, which may hold an old key, is never read.
      if (/^(GET \/api\/license\/status|POST \/api\/license\/(activate|redeem))$/.test(method + " " + pathname))
        return json(licenseStatus, { headers: { "Cache-Control": "no-store" } })
      const missing = () => json({ ok: false, api_version: API_VERSION, error: t("missing") }, { status: 404 })
      if (family === "attachments") return await this.attachments(req, url) ?? missing()
      if (!match) {
        const s = this.settings(this.savedTeam()?.settings)
        if ((method === "GET" && pathname === "/api/help/docs") || (method === "POST" && pathname === "/api/help/ask"))
          return await help(req, s, lang)
        return missing()
      }
      const [, route, id, sub, fileId] = match
      const write = method === "POST" || method === "PUT" || method === "PATCH"
      const readBody = async () => {
        const raw = await req.text()
        if (!raw && (sub === "read" || sub === "archive" || sub === "unarchive")) return {}
        return JSON.parse(raw)
      }
      const d: Record<string, any> | null =
        write || (route === "push" && method === "DELETE") ? await readBody().catch(() => null) : {}
      check(d && typeof d === "object" && !Array.isArray(d))
      const catalogRequest = method === "GET" && (pathname === "/api/state" || pathname === "/api/ai/models")
      // Resolve Core aliases before reading the profile and bots, including on a cold start.
      if (catalogRequest) await this.catalog.read(this.connection())
      const team = this.team()
      const { bots, rooms, settings } = team
      const { user, workspace } = this.context
      const s = this.settings(settings)
      const live = this.catalog.peek(s)
      const aliases = live?.model_aliases
      if (route === "projects" || route === "spaces" ||
          (route === "vibe" && (id === "activity" || (id === "projects" && fileId === "activity"))))
        return await collaborate(this.shared, this.context, bots, this.env.VIBE_URL, req, match, d, s)
      const vibe = new VibeBridgeClient(this.db, s)
      const result = (data: object) => json({ ok: true, api_version: API_VERSION, ...data })
      if (route === "vibe" && id === "projects") {
        if (!sub && method === "GET")
          return result({ projects: await vibe.listProjects(searchParams.get("q") ?? searchParams.get("query") ?? "") })
        if (method !== "POST") return missing()
        if (!sub) {
          const project = await vibe.createProject({
            name: field(d.name, true),
            description: field(d.description ?? ""),
            parent_id: d.parent_id == null ? undefined : field(d.parent_id, true),
            ...(d.repo == null || d.repo === "" ? {} : { repo: repository(field(d.repo, true)).repo }),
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
        check(
          !this.db.get(workKey(thread)) && !Array.from(this.db.list({ prefix: workKey(thread) + "/", limit: 1 })).length,
          en.waitThread,
        )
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
        for (const p of Object.values(x.providers)) p.model = migrateModel(p.model, aliases)
        // A redeploy can supply previously missing credentials.
        if ((x.step === "url" && s.core_url) || (x.step === "token" && s.core_token))
          return initial(s, x)
        return resume(x, s)
      }
      const bot = bots.find((b) => b.id === id)
      const room = rooms.find((r) => r.id === id)
      const parentId: unknown = route === "threads" ? searchParams.get("parent_id") || d.parent_id || undefined : undefined
      check(parentId === undefined || typeof parentId === "string")
      const found = parentId ? this.find(id, parentId)?.[1] : undefined
      const parent = found?.sender_type === "system" ? undefined : found
      const busy = this.db.get<Work>(workKey(id, parentId))
      const save = (value: unknown) => {
        this.db.put("team", team)
        return json(value)
      }

      if (method === "GET") {
        if (catalogRequest) {
          const { core_token, vibe_token, push_webhook_url, core_user_id, core_binding, ...summary } = s
          const onboarding = setup()
          const configured = coreCatalog({ config: { providers: onboarding.providers } }, live)
          const local = configured?.providers.filter(p => !live?.providers.some(x => x.provider === p.provider)) ?? []
          const providers = [...(live?.providers ?? []), ...local]
          const core_models = [...(live?.models ?? []), ...local.flatMap(p => p.models)]
          const catalog = {
            providers, core_models,
            speed_modes: live?.speed_modes ?? SPEED_MODES,
            model_aliases: aliases ?? modelAliases(),
            auto_model_selection: live?.auto_model_selection ?? true,
            models: modelChoices(live ? { ...live, models: core_models } : configured,
              [s.default_model, ...Object.values(onboarding.providers).map(p => p.model)]),
          }
          if (route === "ai") return result(catalog)
          return json({
            workspace_id: workspace, user_id: user,
            can_manage_global_ai_keys: canManageGlobalAiKeys(req, s),
            ...metadata(this.env),
            onboarding: view(onboarding, lang),
            walkthrough_dismissed: this.db.get<{ dismissed: boolean }>("walkthrough")?.dismissed ?? false,
            bots: await Promise.all(pinnedFirst(bots).map(async (b) => this.show(await this.hydrate(b), s))),
            rooms: pinnedFirst(rooms).map((r) => ({ ...r, ...this.archiveFields(r.id) })),
            ...catalog,
            voice_models: voiceCatalog(s.voice_model),
            unread: this.unread(),
            settings: {
              ...summary,
              preferred_language: this.db.get("preferred_language") ?? null,
              locale: lang,
              foreman_url: s.core_url,
              foreman_project: s.core_project,
              foreman_submit_path: s.core_submit_path,
              has_vibe_token: !!vibe_token,
              vibe_url_locked: !!this.env.VIBE_URL,
              vibe_token_locked: !!this.env.VIBE_API_TOKEN,
              has_token: !!core_token,
              has_push_webhook: !!push_webhook_url,
              url_locked: !!this.coreUrl,
              token_locked: !!this.coreToken,
            },
          })
        }
        // A light poll for badges, since the full state carries every icon.
        if (route === "state" && id === "unread" && !sub) return json(this.unread())
        if (route === "conversations" && !sub) {
          const view = decide("conversation-view", [searchParams.get("archived") ?? ""])
          check(view, "Invalid archived filter")
          if (!id) return json({ conversations: this.listConversations(bots, rooms, view) })
          const access = this.conversationAccess(id, bots, rooms, user)
          if (access === "missing") return missing()
          if (access !== "allow") return json({ ok: false, api_version: API_VERSION, error: t("forbidden") }, { status: 403 })
          const kind = this.conversationKind(id, bots, rooms)!
          const name = (kind === "bot" ? bot : room)!.name
          return json({ conversation: this.conversationView(id, name, kind) })
        }
        if ((route === "core" || route === "foreman") && id === "test" && !sub) {
          try {
            await callCore(s, "/api/state")
            return json({ ok: true, status: t("connected") })
          } catch (e) {
            return json({ ok: false, status: localize(errorText(e, s.core_token), lang) })
          }
        }
        if (route === "threads" && sub === "messages" && !fileId && (bot || room)) {
          check(!parentId || parent, "Message not found")
          return json({ parent, ...this.chat(id, searchParams, lang, bots, vibe, parent?.id) })
        }
        if (route === "threads" && sub === "context" && !fileId && (bot || room)) {
          check(!parentId || parent, "Message not found")
          const targets = bot ? [bot] : bots.filter(b => room!.members.includes(b.id))
          check(targets.length, en.addMembers)
          const model = modelName(searchParams.get("model") ?? undefined, aliases)
          const history = this.messages(id, HISTORY_LIMIT, parent?.id)
          return result({ context_usage: await this.usage(targets, bots, id, history, { model, parent }) })
        }
        // Workers open a bot file here when the prompt holds only part of it.
        if (route === "bots" && bot && sub === "files" && fileId) {
          const file = (await this.hydrate(bot)).files.find(f => (f.id ?? f.name) === fileId)
          if (!file) return missing()
          return new Response(file.content, { headers: {
            "Content-Type": "text/plain;charset=utf-8", "Content-Disposition": "attachment",
            "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
          } })
        }
        return missing()
      }

      if (route === "onboarding" && !id && method === "POST") {
        check(!this.setups.has(this.context.prefix), en.busy)
        const x = setup()
        check(!d.action || d.action === "sync" || d.action === "restart")
        const step = x.step
        const connecting = !d.action && (step === "url" || step === "token")
        if (connecting) {
          check(!this.coreToken, en.env)
          check(!this.busy(), en.wait)
        }
        this.setups.add(this.context.prefix)
        try {
          if (d.answer !== undefined) {
            const value = decision(parseAnswer(d.answer))
            if (step === "token") d.token = value
            else d.text = value
          }
          const next = await advance(x, s, d, this.env.AI, lang, aliases)
          if (next) {
            // Other team edits may have landed during a network call.
            const latest = this.savedTeam()
            const target = (latest ?? team).settings
            if (connecting) {
              target.core_url = s.core_url
              target.core_token = step === "url" ? "" : s.core_token
            }
            if (connecting || !latest) this.db.put("team", latest ?? team)
            this.db.put("onboarding", next)
          }
          return json({ ok: true })
        } finally {
          this.setups.delete(this.context.prefix)
        }
      }

      if (route === "settings" && !id && method === "PUT") {
        const language = normalizeLanguage(d.preferred_language ?? d.locale)
        if ("preferred_language" in d || "locale" in d) {
          check(language, en.invalidLanguage)
          // Language changes are independent of jobs and setup in progress.
          if (Object.keys(d).every(key => key === "preferred_language" || key === "locale")) {
            this.db.put("preferred_language", language)
            return json({ ok: true })
          }
        }
        check(!this.setups.has(this.context.prefix), en.busy)
        normalizeSettings(d)
        for (const key of ["core_url", "core_token", "core_project", "core_submit_path", "push_webhook_url"] as const)
          if (key in d) settings[key] = field(d[key]).trim()
        for (const key of ["max_hops", "poll_timeout_s"] as const) {
          if (key in d) settings[key] = d[key]
          check(
            Number.isSafeInteger(settings[key]) && settings[key] >= (key === "max_hops" ? 0 : 1),
            en.limit,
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
        if ("voice_model" in d) settings.voice_model = voiceModelName(d.voice_model)
        if ("default_model" in d) {
          settings.default_model = modelName(d.default_model, aliases)
          if (!("default_provider" in d)) settings.default_provider = ""
        }
        if ("default_provider" in d) settings.default_provider = providerName(d.default_provider) ?? ""
        if ("speed_mode" in d) {
          if (d.speed_mode == null || d.speed_mode === "") delete settings.speed_mode
          else settings.speed_mode = speedMode(d.speed_mode)
        }
        check(!settings.core_url || validUrl(settings.core_url), en.invalidUrl)
        check(/^\/[\w./-]+$/.test(settings.core_submit_path), en.invalidPath)
        check(!settings.push_webhook_url || httpsUrl(settings.push_webhook_url), "Push webhook URL must use https")
        if (this.coreUrl && !this.coreToken && d.core_token) settings.core_url = this.coreUrl
        if (!this.coreUrl && settings.core_url !== s.core_url) {
          check(!this.coreToken, en.env)
          if (!d.core_token) settings.core_token = ""
        }
        check(
          !this.busy(),
          en.waitSettings,
        )
        const x = this.db.get<Setup>("onboarding")
        const updated = this.settings(settings)
        if (x && x.step !== "done" && (updated.core_url !== s.core_url || updated.core_token !== s.core_token))
          this.db.put("onboarding", initial(updated, setup()))
        if (language) this.db.put("preferred_language", language)
        return save({ ok: true })
      }

      if (route === "push" && id === "register" && !sub) {
        const saved = this.registrations()
        if (method === "POST") {
          const next = subscription(d)
          const existing = saved.find((r) => sameTarget(r, next))
          const registration: Registration = { ...next, id: existing?.id ?? uuid() }
          this.db.put("push/" + registration.id, registration)
          return json({ ok: true, id: registration.id, count: saved.length + (existing ? 0 : 1) })
        }
        if (method === "DELETE") {
          const removed = saved.filter(selector(d))
          for (const r of removed) this.db.delete("push/" + r.id)
          return json({ ok: true, removed: removed.length, count: saved.length - removed.length })
        }
        return missing()
      }

      if (route === "threads" && sub === "read" && !fileId && method === "POST" && (bot || room)) {
        check(!parentId || parent, "Message not found")
        const key = id + (parent ? "/" + parent.id : "")
        this.clearUnread((k) => k === key)
        return json({ ok: true, unread: this.unread() })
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
        const action = decide("send-action", {
          busy: !!busy, late: !!busy?.turns[0]?.late, mode: sendModeText(d.send_mode), queued: this.queued(id, parent?.id).length,
        })
        check(action !== "invalid", en.sendModeInvalid)
        check(action !== "busy", en.threadBusy)
        check(action !== "full" || d.dry_run === true, en.queueFull)
        check(d.mode === undefined || d.mode === "chat" || d.mode === "voice", "Invalid mode")
        const reply = d.answer === undefined ? d.text : d.answer
        const attachments = resolveAttachments(this.shared, this.context, d.attachment_ids)
        const text = attachments.length && blank(reply) ? ""
          : field(typeof reply === "string" ? reply : decision(parseAnswer(reply)), true)
        const files = attachments.length ? { attachments } : {}
        const targets = bot ? [bot] : recipients(bots, room!, text)
        check(targets.length, en.addMembers)
        const model = modelName(d.model ?? d.model_override, aliases)
        const speed_mode = d.speed_mode == null ? undefined : speedMode(d.speed_mode)
        // Older apps send only a model, so name its provider when Core has reported one.
        const serving = live?.models.filter((m) => m.model === model && usable(m)).map((m) => m.provider!) ?? []
        const provider = providerName(d.provider) ??
          (serving.includes(s.default_provider ?? "") ? undefined : serving[0])
        const smart_routing = d.smart_routing ?? undefined
        check(smart_routing === undefined || typeof smart_routing === "boolean")
        const requested = voiceModelName(d.voice_model)
        const voice = speaking ? (requested === "auto" ? s.voice_model : requested) : undefined
        const options = { model, provider, smart_routing, speed_mode, voice, parent }
        const guard = actionContext(req, d, "worker")
        if (d.dry_run === true) {
          await this.catalog.read(s)
          const history = this.messages(id, HISTORY_LIMIT - 1, parent?.id)
          history.push({ id: uuid(), thread: id, sender_type: "user", sender: "You", text, hop: 0, created_at: new Date().toISOString(), ...files })
          const previews = await Promise.all(targets.map(async target => {
            const { body, context_usage } = await this.turn(target, bots, id, history, options)
            return { ...await previewJob(s, target.id, body, guard), bot_id: target.id, context_usage }
          }))
          return result({ previews })
        }
        // A schedule cannot carry files, so a message with attachments stays a normal turn.
        let schedule: ScheduleRequest | undefined
        if (d.answer === undefined && targets.length === 1 && !attachments.length) {
          try {
            const request = chatSchedule(text, d.timezone)
            schedule = request && { ...request, language: lang }
            if (schedule && decide("schedule-send", { action }) === "create") {
              const created = await this.createSchedule(team, id, targets[0].id, schedule, options, guard.surface)
              const msg = this.add(id, text, "user", "You", 0, undefined, { parent_id: parent?.id })
              this.confirmSchedule(id, created!, lang, parent?.id)
              if (this.archiveFields(id).archived) this.setArchived(id, false)
              return json(msg)
            }
          } catch (e) {
            return scheduleError(e, lang)
          }
        }
        const item: Outgoing = {
          id: uuid(), created_at: new Date().toISOString(), text, targets: targets.map(b => b.id), guard, ...files, ...options,
          ...(schedule && { schedule }),
        }
        if (this.archiveFields(id).archived) this.setArchived(id, false)
        if (action === "queue") {
          this.db.put(queuePrefix(id, parent?.id) + String(this.nextSeq()).padStart(16, "0"), item)
          return json({
            id: item.id, thread: id, parent_id: parent?.id, sender_type: "user", sender: "You", text, hop: 0,
            created_at: item.created_at, ...files, queued: true,
          })
        }
        const { partial, stop } = action === "steer" ? this.interrupt(team, id, parent?.id) : { partial: [], stop: [] }
        const msg = this.send(team, id, item, action === "steer")
        const history = this.messages(id, HISTORY_LIMIT, parent?.id)
        if (!s.core_url)
          this.add(
            id, en.offline,
            "system", "System", 0, undefined, { parent_id: parent?.id },
          )
        else this.start(id, item, stop)
        this.db.put("team", team)
        await this.record(vibe, [...partial, msg])
        if (s.core_url) await this.schedule(Date.now())
        if (schedule) return json(msg)
        try {
          const context_usage = await this.usage(targets, bots, id, history, options)
          this.db.put(usageKey(id, parent?.id), context_usage)
          return json({ ...msg, context_usage })
        } catch {
          // The turn is already queued, so a usage report must never turn it into an error.
          return json(msg)
        }
      }

      if (route === "threads" && sub === "queue" && fileId && (bot || room)) {
        check(!parentId || parent, "Message not found")
        const [key, item] = this.queued(id, parent?.id).find(([, x]) => x.id === fileId) ?? []
        const action = decide("queue-action", { method, mode: sendModeText(d.send_mode), found: !!item })
        if (action === "missing") return missing()
        check(action !== "invalid", en.sendModeInvalid)
        if (!key || !item || action === "gone")
          return json({ ok: false, api_version: API_VERSION, error: t("queuedGone") }, { status: 404 })
        this.db.delete(key)
        if (action === "remove") return result({ queued: this.queueView(id, parent?.id) ?? [] })
        const { partial, stop } = this.interrupt(team, id, parent?.id)
        const msg = this.send(team, id, item, true)
        this.start(id, item, stop)
        await this.record(vibe, [...partial, msg])
        await this.schedule(Date.now())
        return json(msg)
      }

      const conversationAction = decide("conversation-route", [method, route, id ?? "", sub ?? ""])
      if (conversationAction === "archive" || conversationAction === "unarchive" || conversationAction === "delete") {
        if (fileId) return missing()
        const access = this.conversationAccess(id, bots, rooms, user)
        if (access === "missing") return missing()
        if (access !== "allow") return json({ ok: false, api_version: API_VERSION, error: t("forbidden") }, { status: 403 })
        const kind = this.conversationKind(id, bots, rooms)!
        const name = (kind === "bot" ? bot : room)!.name
        if (conversationAction === "delete") {
          check(!this.busy(this.threadWorks(id)), en.waitThread)
          this.wipeConversation(id)
          return json({ ok: true, deleted: true, id })
        }
        this.setArchived(id, conversationAction === "archive")
        return json({ ok: true, conversation: this.conversationView(id, name, kind) })
      }

      if (method === "PATCH") {
        if (route !== "bots" || !bot || sub !== "scope" || fileId) return missing()
        if (bot.owner_user_id !== user) return json({ error: "Forbidden" }, { status: 403 })
        check(["workspace", "system_wide"].includes(d.visibility_scope), "Invalid visibility scope")
        bot.visibility_scope = d.visibility_scope
        syncParticipant(this.shared, this.context, bot)
        return save(bot)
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
      if (route === "bots" && bot && sub === "icon" && !fileId && create) {
        this.db.put("icon/" + id, makeIcon(d, bot, this.icon(bot)))
        delete bot.icon
        return save(this.show(bot, s))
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
            en.duplicate,
          )
          const next: Bot = {
            ...(bot?.icon && { icon: bot.icon }),
            id: id || uuid(),
            owner_user_id: user, workspace_id: workspace,
            visibility_scope: bot?.visibility_scope ?? "workspace",
            name,
            role: field(d.role ?? bot?.role ?? ""),
            system_instructions: field(d.system_instructions ?? bot?.system_instructions ?? ""),
            files: bot?.files ?? [],
            pinned: d.pinned ?? bot?.pinned ?? false,
          }
          if (create && d.files !== undefined) {
            check(Array.isArray(d.files), en.invalidFiles)
            next.files = d.files.map((f: Bot["files"][number]) => ({
              id: uuid(),
              name: field(f.name, true),
              content: field(f.content ?? ""),
            }))
          }
          const response = create ? { ...next } : await this.hydrate(next)
          if (create && next.files.length) {
            next.files = await Promise.all(next.files.map(f => this.storeFile(f)))
          }
          check(this.unchanged(team), "Team changed. Retry edit.")
          if (create && d.icon !== undefined) {
            check(d.icon && typeof d.icon === "object", "Invalid icon")
            this.db.put("icon/" + next.id, makeIcon(d.icon, next))
          }
          if (bot && bot.name !== name) syncParticipant(this.shared, this.context, next)
          if (bot) Object.assign(bot, next)
          else bots.push(next)
          return save(this.show(response, s))
        }
      } else if (route === "rooms") {
        if (!create && !room) return missing()
        if (remove) team.rooms = rooms.filter((r) => r !== room)
        else {
          const members = d.members ?? room?.members ?? []
          check(
            Array.isArray(members) && members.every((m) => bots.some((b) => b.id === m)),
            en.invalidMembers,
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
      check(!this.busy(this.threadWorks(id)), en.waitThread)
      if (bot) syncParticipant(this.shared, this.context, bot, true)
      this.wipeConversation(id)
      this.db.delete("icon/" + id)
      return save({ ok: true })
    } catch (e) {
      const failure = trustFailure(e)
      if (failure) return trustResponse(failure, lang, this.settings(this.savedTeam()?.settings).core_token)
      if (e instanceof BlastoRuntimeError) return blastoFailure(e.op)
      return json({ ok: false, api_version: API_VERSION, error: localize(errorText(e), lang) }, { status: 400 })
    }
  }

  async run(work: Work) {
    const { thread, turns, parent } = work
    const key = workKey(thread, parent?.id)
    const scope = { parent_id: parent?.id }
    const turn = turns[0]
    const team = this.savedTeam()
    if (!team) {
      // A rollback may predate setup. Defer this turn without starving other workspaces.
      work.due = Date.now() + 60_000
      this.db.put(key, work)
      return async () => {}
    }
    const s = this.settings(team.settings)
    const vibe = new VibeBridgeClient(this.db, s)
    const bot = team.bots.find((b) => b.id === turn.bot)
    let notice: keyof typeof notices | undefined
    const posted: Message[] = []
    let wait = 2000
    // Steering can replace this turn during any wait below. Then nothing here may post or save.
    const active = () => {
      const saved = this.db.get<Work>(key)
      return !!saved && saved.revision === work.revision
    }
    const steered = async () => {}
    // Best effort. An older or unreachable Core finishes the job, and its result is ignored.
    const stop = (job: string) => callCore(s, "/api/jobs/" + encodeURIComponent(job) + "/stop", {}, 5000).catch(() => {})
    if (work.stop) {
      const current = connectionOf(s)
      const jobs = work.stop
        .map(entry => typeof entry === "string" ? { job: entry, core: undefined } : entry)
        .filter(entry => entry.core === undefined || entry.core === current)
        .map(entry => entry.job)
      await Promise.all(jobs.map(stop))
      delete work.stop
      if (!active()) return steered
    }
    try {
      check(bot, en.removed)
      const markDispatch = () => {
        check(active(), en.replyStopped)
        turn.dispatching = true
        this.db.put(key, work)
      }
      if (work.schedule) {
        // Creating it again after an unclear answer could leave two schedules.
        check(!turn.dispatching, en.scheduleFailed)
        const schedule = await this.createSchedule(team, thread, bot.id, work.schedule, work, work.guard?.surface, markDispatch, active)
          .catch(e => { throw scheduleProblem(e) })
        if (!schedule || !active()) return steered
        turns.shift()
        this.confirmSchedule(thread, schedule, work.schedule.language, parent?.id)
      } else if (!turn.job) {
        let body = turn.pending?.body
        if (!body) {
          // An alarm can wake an evicted worker, so load the catalog before "auto" is resolved.
          await this.catalog.read(s)
          const built = await this.turn(bot, team.bots, thread, this.messages(thread, HISTORY_LIMIT, parent?.id), work)
          if (!active()) return steered
          this.db.put(usageKey(thread, parent?.id), built.context_usage)
          body = built.body
        }
        // An alarm can be redelivered after Core accepted the job but before we saved its ID.
        check(!turn.dispatching, en.trust_uncertain)
        const submission = await submitJob(s, bot.id, await withImages(body, this.shared, this.store), markDispatch, turn.pending, work.guard)
        if (!active()) {
          const job = submission.result?.task_ids?.[0]
          if (typeof job === "string" && job) await stop(job)
          return steered
        }
        delete turn.dispatching
        if (submission.pending) {
          if (!turn.pending) {
            notice = "human_needed"
            this.add(thread, en.trust_approval_required, "system", "System", turn.hop, undefined, scope)
          }
          // Image data is added again for the approved retry.
          turn.pending = { ...submission.pending, body }
          wait = 10000
        } else {
          const job = submission.result.task_ids?.[0]
          check(typeof job === "string" && job && job !== "." && job !== "..", en.noTask)
          delete turn.pending
          turn.redact = submission.redact
          turn.job = job
          turn.core = connectionOf(s)
          turn.provider = body.provider
          turn.model = body.model
          turn.deadline = Date.now() + s.poll_timeout_s * 1000
          wait = Math.min(wait, s.poll_timeout_s * 1000)
        }
      } else {
        const { result, failure, moved } = await this.readJob(s, turn, turn.job)
        if (!active()) return steered
        const status = (failure as { status?: unknown } | undefined)?.status
        const next = rule<JobCheck>("job-check", {
          source: moved ? "moved" : !failure ? "job" : typeof status === "number" ? "http" : "network",
          http: typeof status === "number" ? status : 0,
          status: typeof result.status === "string" ? result.status.slice(0, 64) : "", seen: turn.seen ?? "",
          failures: turn.failures ?? 0, remaining: turn.deadline! - Date.now(), late: !!turn.late, told: !!turn.told,
        })
        if (next.action === "fail") throw failure
        if (result.status === "needs_human" || result.human_question) notice = "human_needed"
        if (next.action === "wait") {
          const offline = next.line && workerNote(await this.catalog.read(s), turn)
          if (!active()) return steered
          const note = offline || next.note
          if (note) this.add(thread, en[note], "system", "System", turn.hop, undefined, scope)
          Object.assign(turn, { seen: next.seen, failures: next.failures, late: next.late, told: !!turn.told || !!offline })
          wait = next.delay
        } else if (next.action !== "read") {
          if (next.action === "expire") notice = "worker_health"
          turns.shift()
          this.add(thread, next.action === "gone" ? en.jobGone : en.replyExpired, "system", "System", turn.hop, undefined, scope)
        } else {
          const question = jobQuestion(result, s.core_token)
          const report = question ? null : answer(result)
          if (question || report !== null) {
            notice = question || result.status === "review" ? "human_needed" : "bot_activity"
            turns.shift()
            const { visible, sends } = parseDirectives(
              redact(report ?? "", s.core_token),
            )
            // Prefer the model Blasto Core reports over the requested one.
            const used = typeof result.model === "string" && result.model ? result.model : work.model
            const extra: Partial<Message> = {
              ...scope,
              bot_id: bot.id,
              meta: botModel(withDefaults(bot, s), used),
              voice: work.voice ? describe(work.voice) : undefined,
            }
            const reply = (text: string, hop: number, to?: string) =>
              posted.push(this.add(thread, text, "bot", bot.name, hop, to, extra))
            if (question) {
              extra.human_question = question
              reply(question.question, turn.hop)
            }
            if (visible) reply(visible, turn.hop)
            for (const send of sends) {
              const target = handoff(team.bots, bot, send.to, turn.hop, s.max_hops)
              if (typeof target === "string") this.add(thread, target, "system", "System", turn.hop, undefined, scope)
              else {
                reply(send.message, turn.hop + 1, target.name)
                turns.push({ bot: target.id, hop: turn.hop + 1 })
              }
            }
          }
        }
      }
    } catch (e) {
      if (!active()) return steered
      notice ??= "worker_health"
      turns.shift()
      const failure = trustFailure(e)
      this.add(thread, errorText(failure ?? e, s.core_token), "system", "System", turn.hop, undefined, scope)
    }
    const sent: Message[] = []
    const [next] = this.queued(thread, parent?.id)
    const step = decide("next-step", { turns: turns.length, queued: next ? 1 : 0 })
    if (step === "turn") {
      work.due = Date.now()
      if (turns[0] === turn) {
        turn.due = work.due + wait
        // The other bots in a group do not wait for a late one.
        if (decide("turn-rotate", { late: !!turn.late }) === "rotate") turns.push(turns.shift()!)
      }
      work.due = Math.max(work.due, turns[0].due ?? 0)
      this.db.put(key, work)
    } else if (step === "queued") {
      this.db.delete(next[0])
      sent.push(this.send(team, thread, next[1]))
      this.start(thread, next[1])
    } else this.db.delete(key)
    // The history and the next turn are saved before this waits on Blasto Vibe.
    this.live.wake(this.context.prefix)
    await this.record(vibe, [...posted, ...sent])
    return async () => {
      await Promise.all([this.push(team, posted), notice && notify(this.db, this.env, notice)])
    }
  }
}
