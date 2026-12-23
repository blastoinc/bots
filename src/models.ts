import { foreman, type Settings } from "./foreman.ts"
import { en } from "./i18n/messages.ts"
import type { Bot } from "./team.ts"

export interface ModelInfo {
  model: string
  family: string
  speed: "fast" | "standard" | "deep"
}
export interface ModelEntry extends ModelInfo {
  name: string
  provider: string | null
  tiers: string[]
  connected: boolean | null // null when Core has not reported it
  allowed: boolean
}
export interface CoreCatalog {
  providers: { provider: string; type: string; connected: boolean; default_model: string | null }[]
  models: ModelEntry[]
}

// Suggestions only. Any valid model name works, and configured models join the list.
const chatModels = [
  "claude-opus-5-6",
  "claude-sonnet-5-6",
  "claude-haiku-5-5",
  "gpt-5",
  "gpt-5-mini",
  "gpt-5-codex",
  "grok-4",
  "grok-code-fast-1",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
]
const voiceModels = ["gpt-4o-realtime-preview", "gpt-4o-mini-realtime-preview", "gemini-2.5-flash-live", "grok-voice"]

const families: [RegExp, string][] = [
  [/claude|anthropic|opus|sonnet|haiku|fable/i, "Claude"],
  [/gemini|google/i, "Gemini"],
  [/grok|xai/i, "Grok"],
  [/gpt|codex|openai|^o\d/i, "GPT"],
]
const fast = /(?:^|[^a-z])(?:fast|mini|nano|flash|haiku|lite|instant)(?![a-z])/i
const deep = /(?:^|[^a-z])(?:opus|fable|pro|codex|deep|reasoning|max|o\d)(?![a-z])/i
const valid = /^[\w@][\w@.:/-]{0,199}$/

const familyOf = (name: string) => families.find(([match]) => match.test(name))?.[1] ?? "Custom"

export function modelName(value: unknown) {
  if (value === undefined || value === "") return "auto"
  if (typeof value !== "string" || !valid.test(value)) throw Error("Invalid model name")
  return value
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

const entry = (model: string): ModelEntry => ({
  ...describe(model), name: model === "auto" ? "Auto" : model.split("/").at(-1)!,
  provider: null, tiers: [], connected: null, allowed: true,
})

// Core sends { providers: [...] }. A bare list of providers is also accepted.
export function coreCatalog(raw: any): CoreCatalog | undefined {
  const rows: any[] = Array.isArray(raw) ? raw : raw?.providers
  if (!Array.isArray(rows)) return
  const known = rows.filter((p) => typeof p?.provider === "string" && p.provider)
  return {
    providers: known.map((p) => ({
      provider: p.provider, type: typeof p.type === "string" ? p.type : p.provider, connected: p.connected === true,
      default_model: typeof p.default_model === "string" ? p.default_model : null,
    })),
    models: known.flatMap((p) => (Array.isArray(p.models) ? p.models : [])
      .filter((m: any) => typeof m?.model === "string" && valid.test(m.model))
      .map((m: any): ModelEntry => {
        const base = entry(m.model)
        return {
          ...base, provider: p.provider, connected: p.connected === true, allowed: m.allowed !== false,
          family: typeof m.family === "string" ? m.family : base.family,
          speed: ["fast", "standard", "deep"].includes(m.speed) ? m.speed : base.speed,
          tiers: Array.isArray(m.tiers) ? m.tiers.filter((x: unknown) => typeof x === "string") : [],
        }
      })),
  }
}

export const usable = (m: ModelEntry) => m.connected === true && m.allowed

// One entry per model name, auto first. Suggestions stand in when Core reports no catalog.
export function modelChoices(live?: CoreCatalog, extra: (string | undefined)[] = []) {
  const choices = new Map<string, ModelEntry>()
  for (const m of live?.models.filter(usable) ?? []) if (!choices.has(m.model)) choices.set(m.model, m)
  return list(live ? [...choices.keys()] : chatModels, extra).map(({ model }) =>
    choices.get(model) ?? live?.models.find((m) => m.model === model) ?? entry(model))
}

// Caches one workspace's Core catalog in memory, since reads never write to storage.
export class LiveCatalog {
  private key = ""
  private due = 0
  private pending?: Promise<CoreCatalog | undefined>
  private saved?: CoreCatalog

  private id = (s: Settings) => JSON.stringify([s.foreman_url, s.foreman_token, s.foreman_project, s.core_user_id])

  // The last result for these settings, without contacting Core.
  peek(s: Settings) {
    return this.key === this.id(s) ? this.saved : undefined
  }

  async read(s: Settings) {
    if (!s.foreman_url || !s.foreman_token) return
    const key = this.id(s)
    if (key !== this.key || Date.now() >= this.due) {
      if (key !== this.key) this.saved = undefined
      this.key = key
      this.due = Date.now() + 30_000
      this.pending = foreman<{ model_catalog?: unknown } | null>(s, "/api/config", undefined, 3000)
        .then((result) => coreCatalog(result?.model_catalog))
        .catch(() => undefined)
        .then((result) => {
          if (key === this.key) this.saved = result
          return result
        })
    }
    return this.pending
  }
}
