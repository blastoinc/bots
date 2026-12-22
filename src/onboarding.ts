import { foreman, type Settings } from "./foreman.ts"

const llama = "@cf/meta/llama-3.1-8b-instruct"
// Blasto Core name, type, suggested model, credential variable and optional base URL.
const providers = {
  "Workers AI": ["workers_ai", "openai_compatible", llama, "CLOUDFLARE_API_TOKEN"],
  OpenAI: ["openai", "openai_compatible", "gpt-4o-mini", "OPENAI_API_KEY", "https://api.openai.com/v1"],
  Anthropic: ["claude", "claude", "sonnet", "ANTHROPIC_API_KEY"],
  Grok: ["grok", "grok", "grok-3", "XAI_API_KEY"],
  OpenRouter: ["openrouter", "openrouter", "openai/gpt-4o-mini", "OPENROUTER_API_KEY"],
  Ollama: ["ollama", "ollama", "llama3.2", "", "http://localhost:11434"],
  Custom: ["custom", "openai_compatible", "", "CUSTOM_API_KEY"],
}
type Choice = keyof typeof providers
type Provider = { type: string; model: string; options: { base_url?: string; api_key_env?: string } }
type Step = "url" | "token" | "verify" | "repo" | "routing" | "provider" | "endpoint" | "model" | "team" | "done"
export interface Setup {
  step: Step
  revision: number
  messages: { sender: string; text: string }[]
  repo?: string
  policy?: string
  choice?: Choice
  endpoint?: string
  providers: Record<string, Provider>
}

function prompt(x: Setup): [string, string[]] {
  const [, , model, key, base] = providers[x.choice ?? "Custom"]
  switch (x.step) {
    case "url": return ["Welcome! What’s your Blasto Core Control Plane URL?", []]
    case "token": return ["Enter the Blasto Core admin token. It stays out of chat history.", []]
    case "verify": return ["Let’s check your saved Blasto Core connection.", ["Verify"]]
    case "repo": return ["Connected. Which primary repository should this project use? Enter owner/repo or keep the current default.", ["Skip"]]
    case "routing": return ["How should Blasto Core route work across providers?", ["round_robin", "least_busy", "weighted", "Skip"]]
    case "provider": return ["Choose an AI provider. Select Grok for xAI or Custom for an OpenAI-compatible endpoint. Never paste provider keys here.", Object.keys(providers)]
    case "endpoint": return x.choice === "Workers AI"
      ? ["Enter your 32-character Cloudflare account ID. Keep your API token on Blasto Core.", []]
      : ["Enter the provider base URL as seen from Blasto Core, without credentials.", base ? [base] : []]
    case "model": return [(key ? "Set " + key + " on the Blasto Core machine before running tasks. Keep the key out of chat. " : "") +
      "Which model should I sync?", model ? [model] : []]
    case "team": return ["Provider synced. Keep your current team? New teams start with Chief of Staff, Engineer and #general. You can add bots in the sidebar.", ["Finish", "Add provider"]]
    case "done": return ["Setup complete. Open a bot or #general to start chatting.", []]
  }
}

export function initial(s: Settings, saved?: Setup): Setup {
  const x: Setup = {
    step: !s.foreman_url ? "url" : !s.foreman_token ? "token" : "verify",
    revision: saved ? saved.revision + 1 : 0,
    messages: [],
    providers: saved?.providers ?? {},
    repo: saved?.repo,
    policy: saved?.policy,
  }
  x.messages.push({ sender: "Setup", text: prompt(x)[0] })
  return x
}

export function view(x: Setup) {
  const [question, replies] = prompt(x)
  return { step: x.step, revision: x.revision, messages: x.messages, replies, complete: x.step === "done",
    question, input_type: replies.length ? "select" : "text", options: replies.map(value => ({ value, label: value })),
    allow_custom: ["repo", "endpoint", "model"].includes(x.step) }
}

function requireValue(ok: unknown, message = "Choose one of the suggested replies."): asserts ok {
  if (!ok) throw Error(message)
}

async function remote<T>(s: Settings, path: string, body?: unknown) {
  try {
    return await foreman<T>(s, path, body, 15000, body ? "PUT" : "GET")
  } catch {
    throw Error("Blasto Core request failed. Check Settings, credentials and project, then retry.")
  }
}

async function sync(x: Setup, s: Settings) {
  requireValue(Object.keys(x.providers).length, "Configure a provider first.")
  const { config } = await remote<{ config: { providers: Record<string, Provider> } }>(s, "/api/config")
  requireValue(config?.providers, "Missing Blasto Core configuration.")
  for (const [name, p] of Object.entries(x.providers)) {
    const old = config.providers[name]
    config.providers[name] = { ...old, ...p, options: { ...(old && (old.type ?? name) === p.type ? old.options : {}), ...p.options } }
  }
  await remote(s, "/api/config", { ...config, ...(x.policy && { policy: x.policy }) })
  if (x.repo) {
    const data = await remote<{ active_project: string; projects: { id: string; repos: string[] }[] }>(s, "/api/projects")
    const project = data.projects.find(p => p.id === (s.foreman_project || data.active_project))
    requireValue(project, "Project not found.")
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

export async function advance(x: Setup, s: Settings, d: Record<string, unknown>, ai?: Ai) {
  if (d.action === "sync") return sync(x, s)
  if (d.action === "restart") return initial(s, x)
  requireValue(d.revision === x.revision, "Setup changed. Reload to resume.")
  const value = typeof d.text === "string" ? d.text.trim() : ""
  const reply = prompt(x)[1].find(r => r.toLowerCase() === value.toLowerCase())
  let label = reply
  switch (x.step) {
    case "url":
      requireValue(validUrl(value), "Enter a valid URL.")
      s.foreman_url = value
      x.step = "token"
      label = "URL saved"
      break
    case "token":
      requireValue(typeof d.token === "string" && d.token.trim(), "Enter a token.")
      s.foreman_token = d.token.trim()
      label = "Token supplied"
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
        requireValue(/^[\w.-]+\/[\w.-]+$/.test(value) && !value.includes("..") && !value.split("/").includes("."), "Enter owner/repo or Skip.")
        x.repo = value
        label = "Repository selected"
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
        requireValue(/^[a-f0-9]{32}$/i.test(value), "Enter a Cloudflare account ID.")
        x.endpoint = "https://api.cloudflare.com/client/v4/accounts/" + value + "/ai/v1"
      } else {
        requireValue(validUrl(value), "Enter an HTTP(S) base URL without credentials, query or fragment.")
        x.endpoint = value
      }
      label = "Endpoint selected"
      x.step = "model"
      break
    case "model": {
      requireValue(
        x.choice && !/^(skip$|finish$|sk-|xai-|ghp_)/i.test(value) && /^[\w@][\w@.:/-]{0,199}$/.test(value),
        "Enter a model name.",
      )
      const [name, type, , key] = providers[x.choice]
      const options: Provider["options"] = {}
      if (x.endpoint) options.base_url = x.endpoint
      if (key && x.endpoint) options.api_key_env = key
      x.providers[name] = { type, model: value, options }
      await sync(x, s)
      label = "Model selected"
      x.step = "team"
      break
    }
    case "team":
      requireValue(reply && Object.keys(x.providers).length)
      x.step = reply === "Finish" ? "done" : "provider"
      break
    case "done": throw Error("Setup already complete.")
  }
  requireValue(label)
  x.revision++
  x.messages.push({ sender: "You", text: label }, { sender: "Setup", text: await phrase(ai, prompt(x)[0]) })
  return x
}

export function validUrl(value: string) {
  let u: URL
  try { u = new URL(value) } catch { return false }
  return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password && !u.search && !u.hash
}
