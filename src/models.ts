import { callCore, type Settings } from "./core-connection.ts"
import { en } from "./i18n/messages.ts"
import type { Bot } from "./team.ts"
import { recall } from "./blasto-runtime.ts"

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
  // Core did not say whether a worker offers this provider, as in the settings of an older Core.
  unreported?: boolean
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

type Vendor = "openai" | "anthropic" | "xai" | "gemini"
type Catalog = Record<Vendor, string[]> & { aliases: { key: string, model: string }[] }
// Model IDs, legacy aliases and their rules live in blasto/models.blasto.
const catalog = (): Catalog => JSON.parse(recall("model-catalog", []))
export const chatModels = (vendor: Vendor) => catalog()[vendor]
export const modelAliases = (): Record<string, string> =>
  Object.fromEntries(catalog().aliases.map(({ key, model }) => [key, model]))
const label = (model: string, difficulty: string): { family: string, speed: ModelInfo["speed"], name: string } =>
  JSON.parse(recall("model-label", [model, difficulty]))
const isName = (kind: "model" | "provider", value: string) => recall("model-name", [kind, value]) === "yes"
const vendors = ["openai", "anthropic", "xai", "gemini"] as const
const voiceModels = ["gpt-4o-realtime-preview", "gpt-4o-mini-realtime-preview", "gemini-2.5-flash-live", "grok-voice"]

// Match entire old chat IDs only. Live/voice models, deployment names and arbitrary namespaces stay intact.
export function migrateModel(value: string, aliases: Record<string, string> = {}): string {
  if (typeof value !== "string" || !value) return ""
  // Only an alias found in the value can match, so the rest stay on this side.
  const id = value.toLowerCase()
  const known = Object.entries(aliases).filter(([key]) => id.includes(key))
  return recall("model-migrate", {
    value, alias_keys: known.map(([key]) => key), alias_models: known.map(([, model]) => model),
  }) || value
}

export function voiceModelName(value: unknown) {
  if (value === undefined || value === "") return "auto"
  if (typeof value !== "string" || !isName("model", value)) throw Error(en.invalidModel)
  return value
}

export function modelName(value: unknown, aliases?: Record<string, string>) {
  return migrateModel(voiceModelName(value), aliases)
}

export function providerName(value: unknown) {
  if (value === undefined || value === null || value === "" || value === "auto") return
  if (typeof value !== "string" || !isName("provider", value)) throw Error(en.invalidProvider)
  return value
}

export function describe(model: string, difficulty: NonNullable<Bot["routing"]>["difficulty"] = "auto"): ModelInfo {
  const { family, speed } = label(model, difficulty)
  return { model, family, speed }
}

export function botModel(bot: Bot, override = "auto") {
  return describe(override === "auto" ? bot.routing?.model || "auto" : override, bot.routing?.difficulty ?? "auto")
}

const list = (models: string[], extra: (string | undefined)[]) =>
  [...new Set(["auto", ...models, ...extra.filter((m): m is string => !!m && isName("model", m))])].map((m) => describe(m))
export const voiceCatalog = (configured?: string) => list(voiceModels, [configured])

const entry = (model: string, speed_modes: SpeedMode[] = [...SPEED_MODES]): ModelEntry => ({
  ...describe(model), name: label(model, "auto").name,
  provider: null, tiers: [], connected: null, online: null, status: null, allowed: true,
  speed_mode: speed_modes.includes("standard") ? "standard" : speed_modes[0], speed_modes,
})

function modes(row: any, parent?: Modes): Modes {
  const supported = SPEED_MODES.filter(mode => Array.isArray(row?.speed_modes) && row.speed_modes.includes(mode))
  const speed_modes = supported.length ? supported : parent?.speed_modes ?? [...SPEED_MODES]
  const mode = isMode(row?.speed_mode) ? row.speed_mode : parent?.speed_mode ?? "standard"
  return { speed_modes, speed_mode: speed_modes.includes(mode) ? mode : speed_modes[0] }
}

const isModel = (value: unknown): value is string => typeof value === "string" && value !== "auto" && isName("model", value)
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
  const group = recall("model-group", [provider]) || recall("model-group", [type])
  return group ? chatModels(group as Vendor) : []
}

// Accept /api/ai/models, /api/config and the original bare provider list.
export function coreCatalog(result: any, fallback?: CoreCatalog): CoreCatalog | undefined {
  result = result?.data ?? result
  const raw = result?.model_catalog ?? result
  let rows: any[] = Array.isArray(raw) ? raw : raw?.providers
  if (!Array.isArray(rows) || !rows.length) rows = configuredProviders(result?.config) ?? rows
  if (!Array.isArray(rows)) return
  const model_aliases = { ...(fallback?.model_aliases ?? modelAliases()) }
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
      ...(![p.connected, p.online].some(value => typeof value === "boolean") && !["online", "offline"].includes(p.status) && { unreported: true }),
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
  return list(live?.models.length ? [...choices.keys()] : vendors.flatMap(chatModels), saved).map(({ model }) =>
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
