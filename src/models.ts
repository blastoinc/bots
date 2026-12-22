import type { Bot } from "./team.ts"

export interface ModelInfo {
  model: string
  family: string
  speed: "fast" | "standard" | "deep"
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
export const catalog = (extra: (string | undefined)[] = []) => list(chatModels, extra)
export const voiceCatalog = (configured?: string) => list(voiceModels, [configured])
