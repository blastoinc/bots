import type { Language } from "./i18n/languages.ts"
import { en, localize, translator } from "./i18n/messages.ts"
import { choices, standard, type Database, type Provider as DatabaseProvider } from "./database.ts"
import { callCore, type Settings } from "./core-connection.ts"
import { CHAT_MODELS, migrateModel, speedMode, SPEED_MODES, type SpeedMode } from "./models.ts"

const llama = "@cf/meta/llama-3.1-8b-instruct"
// Blasto Core name, type, suggested models, credential variable and optional base URL.
const providers = {
  "Workers AI": ["workers_ai", "openai_compatible", [llama], "CLOUDFLARE_API_TOKEN"],
  OpenAI: ["openai", "openai_compatible", CHAT_MODELS.openai, "OPENAI_API_KEY", "https://api.openai.com/v1"],
  Codex: ["codex", "codex", CHAT_MODELS.openai, ""],
  Anthropic: ["claude", "claude", CHAT_MODELS.anthropic, "ANTHROPIC_API_KEY"],
  Grok: ["grok", "grok", CHAT_MODELS.xai, "XAI_API_KEY"],
  Gemini: ["gemini", "openai_compatible", CHAT_MODELS.gemini, "GEMINI_API_KEY", "https://generativelanguage.googleapis.com/v1beta/openai"],
  OpenRouter: ["openrouter", "openrouter", CHAT_MODELS.openai.map(id => "openai/" + id), "OPENROUTER_API_KEY"],
  Ollama: ["ollama", "ollama", ["llama3.2"], "", "http://localhost:11434"],
  Custom: ["custom", "openai_compatible", [], "CUSTOM_API_KEY"],
} as const
type Choice = keyof typeof providers
type Provider = { type: string; model: string; speed_mode?: SpeedMode; options: { base_url?: string; api_key_env?: string } }
type Step = "database" | "url" | "token" | "verify" | "repo" | "routing" | "provider" | "endpoint" | "model" | "team" | "done"
export interface Setup {
  step: Step
  revision: number
  messages: { sender: string; text: string; instruction?: string }[]
  repo?: string
  policy?: string
  choice?: Choice
  endpoint?: string
  providers: Record<string, Provider>
}

function prompt(x: Setup): [string, string[]] {
  const [, , models, key, base] = providers[x.choice ?? "Custom"]
  switch (x.step) {
    case "database": return [en.askDatabase, [...choices, "durable_object"]]
    case "url": return [en.welcome, []]
    case "token": return [en.askToken, []]
    case "verify": return [en.verifyConnection, ["Verify"]]
    case "repo": return [en.askRepo, ["Skip"]]
    case "routing": return [en.askRouting, ["round_robin", "least_busy", "weighted", "Skip"]]
    case "provider": return [en.askProvider, Object.keys(providers)]
    case "endpoint": return x.choice === "Workers AI"
      ? [en.askAccount, []]
      : [en.askBase, base ? [base] : []]
    case "model": {
      const template = x.choice === "Workers AI" || x.choice === "Custom" ? "modelKey" : "modelKeyChoice"
      return [key ? translator("en")(template, { key }) : en.askModel, [...models]]
    }
    case "team": return [en.askTeam, ["Finish", "Add provider"]]
    case "done": return [en.done, []]
  }
}

const connect = (s: Settings): Step => !s.core_url ? "url" : !s.core_token ? "token" : "verify"

export function initial(s: Settings, saved?: Setup, askDatabase = false): Setup {
  const x: Setup = {
    step: askDatabase ? "database" : connect(s),
    revision: saved ? saved.revision + 1 : 0,
    messages: [],
    providers: saved?.providers ?? {},
    repo: saved?.repo,
    policy: saved?.policy,
  }
  x.messages.push({ sender: "Setup", text: prompt(x)[0] })
  return x
}

function replyLabel(value: string, lang: Language) {
  const t = translator(lang)
  switch (value) {
    case "hyperdrive": return t("databaseRecommended", { name: t("databaseHyperdrive") })
    case "d1": return t("databaseD1")
    case "durable_object": return t("databaseBuiltIn")
    case "round_robin": return t("roundRobin")
    case "least_busy": return t("leastBusy")
    case "weighted": return t("weighted")
    default: return localize(value, lang)
  }
}

export function view(x: Setup, lang: Language = "en") {
  const [question, replies] = prompt(x)
  const replyLabels = replies.map(r => replyLabel(r, lang))
  const messages = x.messages.map(({ sender, text, instruction }) => ({
    sender,
    text: sender === "You" ? replyLabel(text, lang) : localize(lang === "es" ? instruction ?? text : text, lang),
  }))
  return {
    step: x.step, revision: x.revision, messages, replies,
    ...(x.step === "model" && { speed_modes: SPEED_MODES }),
    question: localize(question, lang), input_type: replies.length ? "select" : "text",
    options: replies.map((value, i) => ({ value, label: replyLabels[i] })),
    allow_custom: ["repo", "endpoint", "model"].includes(x.step),
    replyLabels, complete: x.step === "done",
  }
}

function requireValue(ok: unknown, message = en.choose): asserts ok {
  if (!ok) throw Error(message)
}

async function remote<T>(s: Settings, path: string, body?: unknown) {
  try {
    return await callCore<T>(s, path, body, 15000, body ? "PUT" : "GET")
  } catch {
    throw Error(en.remote)
  }
}

async function sync(x: Setup, s: Settings) {
  requireValue(Object.keys(x.providers).length, en.configure)
  const { config } = await remote<{ config: { providers: Record<string, Provider> } }>(s, "/api/config")
  requireValue(config?.providers, en.missingConfig)
  for (const [name, p] of Object.entries(x.providers)) {
    const old = config.providers[name]
    config.providers[name] = { ...old, ...p, options: { ...(old && (old.type ?? name) === p.type ? old.options : {}), ...p.options } }
  }
  await remote(s, "/api/config", { ...config, ...(x.policy && { policy: x.policy }) })
  if (x.repo) {
    const data = await remote<{ active_project: string; projects: { id: string; repos: string[] }[] }>(s, "/api/projects")
    const project = data.projects.find(p => p.id === (s.core_project || data.active_project))
    requireValue(project, en.noProject)
    await remote(s, "/api/projects/" + encodeURIComponent(project.id), {
      primary_repo: x.repo, repos: [...new Set([...project.repos, x.repo])],
    })
  }
}

// Only fixed prompts go to Workers AI. Keep the actual instructions and buttons deterministic.
async function phrase(ai: Ai | undefined, instruction: string) {
  if (ai) {
    try {
      const result = await ai.run(llama, {
        prompt: "Write only one friendly introductory sentence before this setup instruction. No questions or technical details: " + instruction,
        max_tokens: 30,
      })
      if ("response" in result && typeof result.response === "string" && /^[\w ,’'-]{3,90}[.!]$/.test(result.response.trim()))
        return result.response.trim() + " " + instruction
    } catch { /* Built-in prompts work offline. */ }
  }
  return instruction
}

export async function advance(x: Setup, s: Settings, d: Record<string, unknown>, ai?: Ai, lang: Language = "en",
                              database?: Database, aliases?: Record<string, string>) {
  if (d.action === "sync") return sync(x, s)
  if (d.action === "restart") return initial(s, x, !!database && !database.pinned)
  requireValue(d.revision === x.revision, en.changed)
  const value = typeof d.text === "string" ? d.text.trim() : ""
  const reply = prompt(x)[1].find(r =>
    r.toLowerCase() === value.toLowerCase() || replyLabel(r, lang).toLowerCase() === value.toLowerCase(),
  )
  let label = reply
  switch (x.step) {
    case "database":
      requireValue(reply && database)
      await database.select(standard(reply as DatabaseProvider))
      x.step = connect(s)
      break
    case "url":
      requireValue(validUrl(value), en.enterUrl)
      s.core_url = value
      x.step = "token"
      label = en.urlSaved
      break
    case "token":
      requireValue(typeof d.token === "string" && d.token.trim(), en.enterToken)
      s.core_token = d.token.trim()
      label = en.supplied
      await remote(s, "/api/state")
      x.step = "repo"
      break
    case "verify":
      requireValue(reply)
      await remote(s, "/api/state")
      x.step = "repo"
      break
    case "repo":
      if (!reply) {
        requireValue(/^[\w.-]+\/[\w.-]+$/.test(value) && !value.includes("..") && !value.split("/").includes("."), en.enterRepo)
        x.repo = value
        label = en.selectedRepo
      }
      x.step = "routing"
      break
    case "routing":
      requireValue(reply)
      if (reply !== "Skip") x.policy = reply
      x.step = "provider"
      break
    case "provider":
      requireValue(reply)
      x.choice = reply as Choice
      x.endpoint = providers[x.choice][4]
      x.step = ["Workers AI", "Ollama", "Custom"].includes(reply) ? "endpoint" : "model"
      break
    case "endpoint":
      if (x.choice === "Workers AI") {
        requireValue(/^[a-f0-9]{32}$/i.test(value), en.enterAccount)
        x.endpoint = "https://api.cloudflare.com/client/v4/accounts/" + value + "/ai/v1"
      } else {
        requireValue(validUrl(value), en.enterBase)
        x.endpoint = value
      }
      label = en.selectedEndpoint
      x.step = "model"
      break
    case "model": {
      requireValue(
        x.choice && !/^(skip$|finish$|sk-|xai-|ghp_)/i.test(value) && /^[\w@][\w@.:/-]{0,199}$/.test(value),
        en.enterModel,
      )
      const [name, type, , key] = providers[x.choice]
      const options: Provider["options"] = {}
      if (x.endpoint) options.base_url = x.endpoint
      if (key && x.endpoint) options.api_key_env = key
      const mode = d.speed_mode == null ? undefined : speedMode(d.speed_mode)
      x.providers[name] = { type, model: migrateModel(value, aliases), options, ...(mode && { speed_mode: mode }) }
      await sync(x, s)
      label = en.selectedModel
      x.step = "team"
      break
    }
    case "team":
      requireValue(reply && Object.keys(x.providers).length)
      x.step = reply === "Finish" ? "done" : "provider"
      break
    case "done": throw Error(en.already)
  }
  requireValue(label)
  x.revision++
  const instruction = prompt(x)[0]
  const text = await phrase(ai, instruction)
  // Keep the deterministic instruction for translation when AI adds an English greeting.
  x.messages.push({ sender: "You", text: label }, { sender: "Setup", text, ...(text !== instruction && { instruction }) })
  return x
}

export function validUrl(value: string) {
  let u: URL
  try { u = new URL(value) } catch { return false }
  return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password && !u.search && !u.hash
}
