import { callCore, type Settings } from "./core-connection.ts"
import { en } from "./i18n/messages.ts"
import type { Bot } from "./team.ts"

// A requested execution mode is independent of the model's capability tier.
export const SPEED_MODES = ["standard", "fast", "speed"] as const
export type SpeedMode = typeof SPEED_MODES[number]
const isMode = (value: unknown): value is SpeedMode => SPEED_MODES.some(m => m === value)
export const savedSpeedMode = (value: unknown): SpeedMode => isMode(value) ? value : "standard"
export function speedMode(value: unknown): SpeedMode {
  if (value !== undefined && !isMode(value)) throw Error(en.invalidSpeedMode)
  return savedSpeedMode(value)
}

interface Modes {
  speed_mode: SpeedMode
  speed_modes: SpeedMode[]
}

export interface ModelInfo {
  model: string
  family: string
  speed: "fast" | "standard" | "deep"
}
export interface ModelEntry extends ModelInfo, Modes {
  name: string
  provider: string | null
  tiers: string[]
  connected: boolean | null // null when Core has not reported it
  online: boolean | null
  status: "online" | "offline" | null
  allowed: boolean
}
interface CatalogProvider extends Modes {
  provider: string
  type: string
  connected: boolean
  online: boolean
  status: "online" | "offline"
  default_model: string | null
  models: ModelEntry[]
}
export interface CoreCatalog {
  providers: CatalogProvider[]
  models: ModelEntry[]
  auto_model_selection: boolean
  model_aliases: Record<string, string>
  speed_modes: SpeedMode[]
}

// Setup, the picker and legacy selections share these canonical IDs.
const luna = "gpt-6-luna", sol = "gpt-6.2-sol", astra = "gpt-6.3-astra"
const haiku = "claude-haiku-5-5", sonnet = "claude-sonnet-5-6", opus55 = "claude-opus-5-5", opus = "claude-opus-5-6"
const quickGrok = "grok-4.20-0309-non-reasoning", reasoningGrok = "grok-4.20-0309-reasoning", grok43 = "grok-4.3", grok = "grok-4.7"
const lite = "gemini-3.5-flash-lite", neon = "gemini-4-neon", carbon = "gemini-4-carbon", fable = "gemini-4-fable"
export const CHAT_MODELS = {
  openai: [luna, sol, astra],
  anthropic: [haiku, sonnet, opus55, opus],
  xai: [quickGrok, reasoningGrok, grok43, grok],
  gemini: [lite, neon, carbon, fable],
}
const chatModels = Object.values(CHAT_MODELS).flat()
const names: Record<string, string> = {
  [luna]: "Luna", [sol]: "Sol", [astra]: "Astra",
  [haiku]: "Haiku 5.5", [sonnet]: "Sonnet 5.6", [opus55]: "Opus 5.5", [opus]: "Opus 5.6",
  [grok43]: "Grok 4.3", [grok]: "Grok 4.7",
  [lite]: "Flash Lite", [neon]: "Neon", [carbon]: "Carbon", [fable]: "Fable",
}
const voiceModels = ["gpt-4o-realtime-preview", "gpt-4o-mini-realtime-preview", "gemini-2.5-flash-live", "grok-voice"]

const families: [RegExp, string][] = [
  [/claude|anthropic|opus|sonnet|haiku/i, "Claude"],
  [/gemini|google|fable|carbon|neon/i, "Gemini"],
  [/grok|xai/i, "Grok"],
  [/gpt|codex|openai|^o\d|^luna$|^sol$|^astra$/i, "GPT"],
]
const fast = /(?:^|[^a-z])(?:fast|mini|nano|flash|haiku|lite|instant|luna|non-reasoning)(?![a-z])/i
const deep = /(?:^|[^a-z])(?:opus|fable|astra|carbon|grok-4\.7|pro|codex|deep|reasoning|max|o\d)(?![a-z])/i
const valid = /^[\w@][\w@.:/-]{0,199}$/

const familyOf = (name: string) => families.find(([match]) => match.test(name))?.[1] ?? "Custom"

export const MODEL_ALIASES: Record<string, string> = {
  "gpt-4o": sol, "gpt-4o-mini": luna, "gpt-4.1": sol, "gpt-4.1-mini": luna, "gpt-4.1-nano": luna,
  "gpt-5": sol, "gpt-5-mini": luna, "gpt-5-nano": luna, "gpt-5-pro": astra, "gpt-5-codex": astra,
  "gpt-5.1": sol, "gpt-5.2": sol, "gpt-5.3": sol, "gpt-5.4": sol, "gpt-5.5": sol,
  "gpt-5.1-codex": astra, "gpt-5.2-codex": astra, "gpt-5.3-codex": astra,
  codex: astra, "codex-1": astra, "codex-mini": luna, "codex-mini-latest": luna, "codex-latest": astra,
  haiku, sonnet, opus, "claude-3-5-haiku": haiku, "claude-3-5-sonnet": sonnet, "claude-3-7-sonnet": sonnet,
  "claude-3-5": sonnet, "claude-3-7": sonnet, "claude-opus-4.5": opus, "claude-opus-4.6": opus,
  "claude-sonnet-4": sonnet, "claude-opus-4": opus, "claude-opus-4-5": opus, "claude-opus-4-6": opus,
  "grok-2": grok, "grok-3": grok, "grok-4": grok, "grok-4.1": grok, "grok-code-fast-1": quickGrok,
  "gemini-1.5-pro": fable, "gemini-2.0-pro": fable, "gemini-2.5-pro": fable,
  "gemini-1.5-flash": neon, "gemini-2.0-flash": neon, "gemini-2.5-flash": neon,
  "gemini-2.0-flash-lite": lite, "gemini-2.5-flash-lite": lite,
}

// Match entire old chat IDs only. Live/voice models, deployment names and arbitrary namespaces stay intact.
export function migrateModel(value: string, aliases?: Record<string, string>): string {
  if (typeof value !== "string" || !value) return ""
  const id = value.trim().toLowerCase()
  if (id === "auto") return id
  if (aliases && Object.hasOwn(aliases, id)) return aliases[id]
  if (Object.hasOwn(MODEL_ALIASES, id)) return MODEL_ALIASES[id]
  const vendor = /^(openai|anthropic|google|x-ai)\/(.+)$/.exec(id)
  if (vendor) {
    const current = migrateModel(vendor[2], aliases)
    return current === vendor[2] ? value : vendor[1] + "/" + current
  }
  const base = id.replace(/-(?:latest|\d{8}|\d{4}-\d{2}-\d{2})$/, "")
  if (aliases && Object.hasOwn(aliases, base)) return aliases[base]
  if (Object.hasOwn(MODEL_ALIASES, base)) return MODEL_ALIASES[base]
  if (/^(?:gpt-(?:4o|4\.1|5(?:\.\d+)?)(?:-(?:mini|nano|pro|chat|codex|max|spark))*|codex-(?:5(?:\.\d+)?|mini|max|pro))$/.test(base))
    return /mini|nano|spark/.test(base) ? luna : /codex|pro|max/.test(base) ? astra : sol
  if (/^(?:claude-)?(?:3(?:[.-][57])?-)?(?:haiku|sonnet|opus)(?:-4(?:[.-]\d+)?)?$/.test(base))
    return base.includes("haiku") ? haiku : base.includes("sonnet") ? sonnet : opus
  if (/^grok-(?:[23]|4(?:\.1)?)(?:-mini|-fast|-reasoning|-non-reasoning|-\d{4})*$/.test(base)) {
    if (base.includes("reasoning") && !base.includes("non-reasoning")) return reasoningGrok
    return /mini|fast|non-reasoning/.test(base) ? quickGrok : grok
  }
  if (/^gemini-(?:1\.5|2\.[05])(?:-pro|-flash|-flash-lite)?(?:-\d{3}|-preview(?:-\d\d-\d\d)?)?$/.test(base))
    return base.includes("lite") ? lite : base.includes("flash") ? neon : fable
  return value
}

export function voiceModelName(value: unknown) {
  if (value === undefined || value === "") return "auto"
  if (typeof value !== "string" || !valid.test(value)) throw Error(en.invalidModel)
  return value
}

export function modelName(value: unknown, aliases?: Record<string, string>) {
  return migrateModel(voiceModelName(value), aliases)
}

export function providerName(value: unknown) {
  if (value === undefined || value === null || value === "" || value === "auto") return
  if (typeof value !== "string" || !/^[a-zA-Z0-9][\w.-]{0,199}$/.test(value)) throw Error(en.invalidProvider)
  return value
}

export function describe(model: string, difficulty: Bot["routing"]["difficulty"] = "auto"): ModelInfo {
  if (model === "auto")
    return { model, family: "Auto", speed: difficulty === "low" ? "fast" : difficulty === "high" ? "deep" : "standard" }
  return { model, family: familyOf(model), speed: fast.test(model) ? "fast" : deep.test(model) ? "deep" : "standard" }
}

export function botModel(bot: Bot, override = "auto") {
  return describe(override === "auto" ? bot.routing.model || "auto" : override, bot.routing.difficulty)
}

// Keep a bot's provider unless it clearly belongs to another model family.
export function compatible(provider: string, model: string) {
  const a = familyOf(provider)
  const b = familyOf(model)
  return a === b || a === "Custom" || b === "Custom"
}

const list = (models: string[], extra: (string | undefined)[]) =>
  [...new Set(["auto", ...models, ...extra.filter((m): m is string => !!m && valid.test(m))])].map((m) => describe(m))
export const voiceCatalog = (configured?: string) => list(voiceModels, [configured])

const entry = (model: string, speed_modes: SpeedMode[] = [...SPEED_MODES]): ModelEntry => ({
  ...describe(model), name: model === "auto" ? "Auto" : Object.hasOwn(names, model) ? names[model] : model.split("/").at(-1)!,
  provider: null, tiers: [], connected: null, online: null, status: null, allowed: true,
  speed_mode: speed_modes.includes("standard") ? "standard" : speed_modes[0], speed_modes,
})

function modes(row: any, parent?: Modes): Modes {
  const supported = SPEED_MODES.filter(mode => Array.isArray(row?.speed_modes) && row.speed_modes.includes(mode))
  const speed_modes = supported.length ? supported : parent?.speed_modes ?? [...SPEED_MODES]
  const mode = isMode(row?.speed_mode) ? row.speed_mode : parent?.speed_mode ?? "standard"
  return { speed_modes, speed_mode: speed_modes.includes(mode) ? mode : speed_modes[0] }
}

const isModel = (value: unknown): value is string => typeof value === "string" && valid.test(value) && value !== "auto"
const online = (row: any, fallback: boolean): boolean =>
  typeof row.online === "boolean" ? row.online : row.status === "online" ? true : row.status === "offline" ? false : fallback

// Older installations may only have provider configuration. Never return options or other config fields.
function configuredProviders(config: any) {
  if (!config?.providers || typeof config.providers !== "object" || Array.isArray(config.providers)) return
  return Object.entries(config.providers).map(([provider, value]) => {
    const p = value as any
    const tiers = Object.entries(p?.options?.tier_models ?? {})
    return {
      provider, type: p?.type, default_model: p?.model ?? p?.default_model,
      speed_mode: p?.speed_mode ?? p?.options?.speed_mode, speed_modes: p?.speed_modes,
      models: [...(Array.isArray(p?.models) ? p.models : []), ...tiers.map(([tier, model]) => ({ model, tiers: [tier] }))],
    }
  })
}

function defaultModels(provider: string, type: string): string[] {
  const group = [provider, type].find(id => /^(openai|codex|anthropic|claude|xai|grok|gemini|gemini_cli|google)$/.test(id))
  if (!group) return []
  if (group === "codex" || group === "openai") return CHAT_MODELS.openai
  if (group === "claude" || group === "anthropic") return CHAT_MODELS.anthropic
  if (group === "grok" || group === "xai") return CHAT_MODELS.xai
  return CHAT_MODELS.gemini
}

// Accept /api/ai/models, /api/config and the original bare provider list.
export function coreCatalog(result: any, fallback?: CoreCatalog): CoreCatalog | undefined {
  result = result?.data ?? result
  const raw = result?.model_catalog ?? result
  let rows: any[] = Array.isArray(raw) ? raw : raw?.providers
  if (!Array.isArray(rows) || !rows.length) rows = configuredProviders(result?.config) ?? rows
  if (!Array.isArray(rows)) return
  const model_aliases = { ...(fallback?.model_aliases ?? MODEL_ALIASES) }
  const aliases = raw?.model_aliases
  for (const [key, model] of Object.entries(aliases && typeof aliases === "object" && !Array.isArray(aliases) ? aliases : {})) {
    if (isModel(key) && !(key in Object.prototype) && isModel(model)) model_aliases[key.toLowerCase()] = model
  }
  const catalogModes = modes(raw, fallback && modes(fallback))
  const providers: CatalogProvider[] = []
  for (const p of rows) {
    if (typeof p?.provider !== "string" || !p.provider) continue
    const provider = p.provider
    const type = typeof p.type === "string" ? p.type : provider
    const connected = p.connected === true
    const active = online(p, connected)
    const defaults = modes(p, catalogModes)
    const default_model = isModel(p.default_model) ? migrateModel(p.default_model, model_aliases) : null
    const byName = new Map<string, ModelEntry>()
    const items = Array.isArray(p.models) ? [...p.models] : []
    if (default_model) items.push({ model: default_model })
    if (!items.length && !active) items.push(...defaultModels(provider, type).map(model => ({ model })))
    for (const item of items) {
      const m = typeof item === "string" ? { model: item } : item
      if (!isModel(m?.model)) continue
      const model = migrateModel(m.model, model_aliases)
      const tiers: string[] = Array.isArray(m.tiers) ? m.tiers.filter((x: unknown) => typeof x === "string") : []
      const previous = byName.get(model)
      if (previous) {
        // Aliases can collapse several tiers into one entry. Keep any explicit restriction.
        if (m.allowed === false) previous.allowed = false
        previous.tiers = [...new Set([...previous.tiers, ...tiers])]
        continue
      }
      const base = entry(model)
      const available = active && online(m, true)
      byName.set(model, {
        ...base, ...modes(m, defaults), provider, connected, tiers, online: available, status: available ? "online" : "offline",
        allowed: m.allowed !== false, family: typeof m.family === "string" && m.family ? m.family : base.family,
        speed: ["fast", "standard", "deep"].includes(m.speed) ? m.speed : base.speed,
      })
    }
    providers.push({
      provider, type, connected, online: active, status: active ? "online" : "offline",
      default_model, ...defaults, models: [...byName.values()],
    })
  }
  return {
    providers, models: providers.flatMap(p => p.models), model_aliases, speed_modes: catalogModes.speed_modes,
    auto_model_selection: (raw?.auto_model_selection ?? result?.config?.router?.auto_model_selection ?? fallback?.auto_model_selection) !== false,
  }
}

export const usable = (m: ModelEntry) => m.online === true && m.allowed

// One entry per name, auto first. Prefer an online provider when several offer the same model.
export function modelChoices(live?: CoreCatalog, extra: (string | undefined)[] = []) {
  const choices = new Map<string, ModelEntry>()
  for (const m of live?.models ?? []) {
    const current = choices.get(m.model)
    if (m.allowed && (!current || (!current.online && m.online))) choices.set(m.model, m)
  }
  const saved = extra.filter(isModel).map(m => migrateModel(m, live?.model_aliases))
    .filter(model => choices.has(model) || !live?.models.some(m => m.model === model))
  return list(live?.models.length ? [...choices.keys()] : chatModels, saved).map(({ model }) =>
    choices.get(model) ?? entry(model, live?.speed_modes))
}

async function loadCatalog(s: Settings) {
  const read = (path: string, fallback?: CoreCatalog) => callCore<unknown>(s, path, undefined, 3000)
    .then(result => coreCatalog(result, fallback)).catch(() => undefined)
  const direct = await read("/api/ai/models")
  if (direct?.providers.length) return direct
  const legacy = await read("/api/config", direct)
  if (!direct || !legacy?.providers.length) return direct ?? legacy
  // A worker-only response may be empty even though Core still has configured providers.
  return { ...legacy, speed_modes: direct.speed_modes, auto_model_selection: direct.auto_model_selection }
}

// Caches one workspace's Core catalog in memory, since reads never write to storage.
export class LiveCatalog {
  private key = ""
  private due = 0
  private pending?: Promise<CoreCatalog | undefined>
  private saved?: CoreCatalog

  private id = (s: Settings) => JSON.stringify([s.core_url, s.core_token, s.core_project, s.core_user_id])

  // The last result for these settings, without contacting Core.
  peek(s: Settings) {
    return this.key === this.id(s) ? this.saved : undefined
  }

  async read(s: Settings) {
    if (!s.core_url || !s.core_token) return
    const key = this.id(s)
    if (key !== this.key || Date.now() >= this.due) {
      if (key !== this.key) this.saved = undefined
      this.key = key
      this.due = Date.now() + 30_000
      this.pending = loadCatalog(s).then((result) => {
        if (key === this.key) this.saved = result
        return result
      })
    }
    return this.pending
  }
}
