import { recall } from "./blasto-runtime.ts"
import {
  type ActionResult,
  ApiError,
  type BrowserAction,
  type Controller,
  type Core,
  type NewSession,
  type Raw,
  type Session,
  type Stream,
  missingRoute,
  notFound,
} from "./core-client.ts"

interface Local {
  session: Session
  history: string[]
  index: number
  view_token: string
}

const invalid = (message: string) => new ApiError(400, "invalid_request", message)
function text(value: unknown, name: string) {
  if (typeof value !== "string" || !value) throw invalid("Missing or invalid " + name)
  return value
}
function number(value: unknown, name: string) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalid("Missing or invalid " + name)
  return value
}
function pageUrl(value: unknown) {
  const raw = text(value, "url").trim()
  if (raw === "about:blank") return raw
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : "https://" + raw)
    if (/^https?:$/.test(url.protocol)) return url.href
  } catch {}
  throw invalid("Enter an http or https URL")
}

export function parseController(value: unknown): Controller {
  if (value !== "human" && value !== "ai") throw invalid('Expected "human" or "ai"')
  return value
}
export function parseSession(d: Raw, bot_id: string | null): NewSession {
  const { width = 1280, height = 720 } = d.viewport ?? {}
  if (![width, height].every(Number.isFinite) || recall("viewport", [width, height]) !== "yes") throw invalid("Invalid viewport")
  return { bot_id, url: pageUrl(d.url ?? "about:blank"), viewport: { width, height } }
}
export function parseAction(d: Raw): BrowserAction {
  const { action } = d
  switch (action) {
    case "navigate":
      return { action, url: pageUrl(d.url) }
    case "click":
      return { action, x: number(d.x, "x"), y: number(d.y, "y") }
    case "type":
      return { action, text: text(d.text, "text") }
    case "key":
      return { action, key: text(d.key, "key") }
    case "scroll":
      return { action, dx: number(d.dx ?? 0, "dx"), dy: number(d.dy ?? 0, "dy") }
    case "screenshot":
    case "dom_snapshot":
    case "back":
    case "forward":
    case "reload":
      return { action }
  }
  throw invalid("Unknown browser action")
}

function describe(input: BrowserAction) {
  switch (input.action) {
    case "navigate":
      return input.url
    case "click":
      return input.x + ", " + input.y
    case "type":
      return input.text.length + " characters" // Typed text may be a password.
    case "key":
      return input.key
    case "scroll":
      return input.dx + ", " + input.dy
  }
  return ""
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
const title = (url: string) => (url === "about:blank" ? "New tab" : new URL(url).hostname)
function placeholder({ url, title, viewport: { width, height } }: Session) {
  const line = (y: number, size: number, value: string) =>
    `<text x="50%" y="${y}%" font-size="${size}" text-anchor="middle">${escape(value)}</text>`
  return "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="system-ui" fill="#302d29">` +
      '<rect width="100%" height="100%" fill="#f7f6f2"/>' + line(42, 36, title) + line(50, 20, url.slice(0, 90)) +
      line(60, 18, "Simulated session. Live pages need Blasto Core with a browser worker.") + "</svg>",
  )
}
const paused = () => new ApiError(409, "paused_for_human", "A human has control of this browser. AI actions are paused.")

// Proxies sessions to core. Local sessions simulate state in memory when core has no browser route.
export class Browsers {
  private local = new Map<string, Local>()

  private remote(core: Core, id: string) {
    if (!core || id.startsWith("local-")) throw notFound("Browser session")
    return core
  }

  async list(core: Core) {
    const remote = await core?.listSessions().catch((e) => {
      if (missingRoute(e)) return []
      throw e
    })
    return [...(remote ?? []), ...Array.from(this.local.values(), (x) => x.session)]
  }

  async create(core: Core, input: NewSession): Promise<Session> {
    try {
      if (core) return await core.createSession(input)
    } catch (e) {
      if (!missingRoute(e)) throw e
    }
    const session: Session = {
      ...input,
      id: "local-" + crypto.randomUUID(),
      backend: "local",
      status: "active",
      title: title(input.url),
      controller: "ai",
      actions: [],
      created_at: new Date().toISOString(),
    }
    this.local.set(session.id, { session, history: [input.url], index: 0, view_token: crypto.randomUUID() })
    return session
  }

  async get(core: Core, id: string) {
    return this.local.get(id)?.session ?? this.remote(core, id).getSession(id)
  }

  async remove(core: Core, id: string) {
    if (!this.local.delete(id)) await this.remote(core, id).deleteSession(id)
  }

  async control(core: Core, id: string, controller: Controller) {
    const own = this.local.get(id)
    if (!own) return this.remote(core, id).setController(id, controller)
    own.session.controller = controller
    return own.session
  }

  async act(core: Core, id: string, actor: Controller, input: BrowserAction, guard?: object): Promise<ActionResult> {
    const sessionInfo = actor === "ai" || guard ? await this.get(core, id) : undefined
    if (actor === "ai" && sessionInfo?.controller === "human") throw paused()
    const own = this.local.get(id)
    if (!own) return this.remote(core, id).act(id, actor, input, guard && { ...guard, bot_id: sessionInfo?.bot_id ?? undefined })
    const { session, history } = own
    if (input.action === "navigate") {
      history.splice(++own.index, Infinity, input.url)
    } else if (input.action === "back") own.index = Math.max(0, own.index - 1)
    else if (input.action === "forward") own.index = Math.min(history.length - 1, own.index + 1)
    session.url = history[own.index]
    session.title = title(session.url)
    session.actions = [
      ...session.actions.slice(-49),
      { id: crypto.randomUUID(), actor, action: input.action, detail: describe(input), created_at: new Date().toISOString() },
    ]
    const result =
      input.action === "screenshot"
        ? { frame: placeholder(session) }
        : input.action === "dom_snapshot"
          ? { dom: "<title>" + escape(session.title) + "</title>" }
          : null
    return { session, result }
  }

  async stream(core: Core, id: string): Promise<Stream> {
    const own = this.local.get(id)
    if (!own) return this.remote(core, id).stream(id)
    const { id: session_id, bot_id, created_at, ...rest } = own.session
    return { ...rest, session_id, frame: placeholder(own.session), view_token: own.view_token }
  }
}
