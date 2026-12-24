import { CoreError, fetchWithBinding, type Settings } from "./core-connection.ts"

export const capabilities = {
  api_version: "2026-12-22",
  capabilities: [
    "remote_desktop_control",
    "onepassword_connector",
    "core_secrets_vault",
    "remote_credential_fill",
    "remote_webauthn_bridge",
  ],
}

type Data = Record<string, any>
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } })
const missing = () => reply({ error: "Not found" }, 404)
const uuid = () => crypto.randomUUID()
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Invalid request")
}
function str(x: unknown, fallback = "") {
  check(x == null || typeof x === "string")
  return x ?? fallback
}
function pick(data: Data, keys: string) {
  return Object.fromEntries(
    keys
      .split(" ")
      .filter((k) => ["string", "boolean", "number"].includes(typeof data[k]))
      .map((k) => [k, data[k]]),
  )
}
function site(value: string) {
  if (!value) return ""
  const u = new URL(value.includes("://") ? value : "https://" + value)
  check(["https:", "http:"].includes(u.protocol) && !u.username && !u.password)
  return u.origin
}
function metadata(d: Data) {
  const item = pick(d, "id name title label username app domain vault_id provider source")
  for (const key of ["has_totp", "has_password"]) if (typeof d[key] === "boolean") item[key] = d[key]
  if (d.url) item.url = site(str(d.url))
  if (item.domain) item.domain = new URL(site(str(item.domain))).hostname
  return item
}

// Only project public fields, including when Core returns a full connector record.
function publicResult(path: string, d: Data): Data {
  if (/^\/(secrets|connectors)\b|\/fill-credential$/.test(path)) {
    const out: Data = {}
    for (const k of ["ok", "configured", "connected", "enabled", "filled", "success"])
      if (typeof d[k] === "boolean") out[k] = d[k]
    if (["service_account", "connect"].includes(d.mode)) out.mode = d.mode
    if (["connected", "configured", "disconnected", "ok"].includes(d.status)) out.status = d.status
    if (!path.endsWith("fill-credential")) {
      Object.assign(out, metadata(d))
      for (const key of ["items", "secrets", "vaults", "matches"])
        if (Array.isArray(d[key])) out[key] = d[key].map(metadata)
      if (d.secret && typeof d.secret === "object") out.secret = metadata(d.secret)
    }
    if (Array.isArray(d.fields)) out.fields = d.fields.filter((v: string) => fields.includes(v))
    if (Array.isArray(d.filled)) out.filled = d.filled.filter((v: string) => fields.includes(v))
    return out
  }
  return JSON.parse(
    JSON.stringify(d, (key, value) =>
      /password|token|secret(?!_id)|totp|seed|^value$|authorization|private_key/i.test(key) ? undefined : value,
    ),
  )
}

async function proxy(req: Request, path: string, s: Settings, db: SyncKvStorage) {
  try {
    const target = new URL(s.core_url)
    target.pathname = target.pathname.replace(/\/$/, "") + "/api" + path
    for (const [k, v] of new URL(req.url).searchParams) if (k !== "project" && k !== "lease_token") target.searchParams.append(k, v)
    if (s.core_project) target.searchParams.set("project", s.core_project)
    const res = await fetchWithBinding(s.core_binding, target, {
      method: req.method,
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: { "X-Blasto-Surface": req.headers.get("X-Blasto-Surface") || "web", Authorization: "Bearer " + s.core_token, "Content-Type": "application/json",
        ...(s.core_user_id && { "X-Blasto-User-Id": s.core_user_id }) },
      body: req.body ? await req.arrayBuffer() : undefined,
    })
    if (!res.ok) {
      const failure = await res.json<Data>().catch(() => null)
      const error = new CoreError("", res.status, failure)
      if (error.safetyCode || (failure?.api_version === "v1" && failure.code)) throw error
      return reply({ error: "Core request failed" }, res.status >= 400 ? res.status : 502)
    }
    if (req.method === "DELETE" && path.startsWith("/remote-sessions/"))
      db.delete("remote-alias/" + path.split("/")[2])
    if (res.status === 204) return reply({ ok: true })
    if (path.endsWith("/frame") && /^image\/(png|jpeg|webp)$/.test(res.headers.get("content-type") || ""))
      return new Response(res.body, {
        headers: { "Content-Type": res.headers.get("content-type")!, "Cache-Control": "no-store" },
      })
    const result = publicResult(path, await res.json<Data>())
    if (req.method === "POST" && path === "/remote-sessions") {
      const id = result.session?.id ?? result.id
      if (typeof id === "string") db.put("remote-alias/" + id, true)
    }
    return reply(result, res.status)
  } catch (e) {
    if (e instanceof CoreError) throw e
    return reply({ error: "Core unavailable" }, 502)
  }
}

const fields = ["username", "password", "totp"]
const actions = [
  "mouse_move",
  "mouse_down",
  "mouse_up",
  "click",
  "double_click",
  "right_click",
  "drag",
  "scroll",
  "key_down",
  "key_up",
  "type_text",
  "shortcut",
]
function normalize(d: Data, session: Data) {
  const type = d.type ?? d.action
  check(actions.includes(type))
  const event: Data = { type, ...pick(d, "button delta_x delta_y deltaX deltaY key code") }
  for (const axis of ["x", "y"]) {
    const size = axis === "x" ? session.width : session.height
    for (const suffix of ["", "2"]) {
      const k = axis + suffix
      const n = "n" + k
      if (d[n] == null && d[k] == null) continue
      check(Number.isFinite(d[n] ?? d[k]))
      event[n] = Math.max(0, Math.min(1, d[n] ?? d[k] / size))
      event[k] = Math.min(size - 1, Math.round(event[n] * size))
    }
  }
  if (type === "type_text") event.length = str(d.text).length
  if (type === "shortcut") event.keys = d.keys?.map((k: unknown) => str(k))
  return event
}
function update(s: Data, d: Data) {
  for (const k of ["width", "height"]) {
    const v = d[k] ?? d.viewport?.[k] ?? s[k]
    check(Number.isInteger(v) && v > 0 && v <= 32768)
    s[k] = v
  }
  s.viewport = { width: s.width, height: s.height }
  for (const k of ["title", "name", "url", "mode", "window_id", "app"]) if (d[k] != null) s[k] = str(d[k])
  check(["desktop", "browser", "app", "window"].includes(s.mode))
  if (s.url && s.url !== "about:blank") site(s.url)
}
function matches(item: Data, url: string, app: string) {
  if (url && url !== "about:blank") return site(item.url || item.domain || "") === site(url)
  return !!app && item.app === app
}
function login(d: Data, source: string) {
  const meta = metadata(d)
  return {
    ...meta,
    id: uuid(),
    source,
    name: str(d.name ?? d.title ?? d.label, "Login"),
    // Preview has no live input target. Keep field availability only.
    username: str(d.username),
    password: !!str(d.password ?? d.value),
    totp: !!str(d.totp_seed ?? d.totp_secret ?? d.totp),
  }
}
function summary(item: Data) {
  return { ...metadata(item), has_totp: !!item.totp, has_password: !!item.password }
}

export async function remote(req: Request, db: SyncKvStorage, s: Settings) {
  const u = new URL(req.url)
  if (!u.pathname.startsWith("/api/") && !["/health", "/healthz", "/status"].includes(u.pathname)) return
  const path = u.pathname.replace(/^\/api\//, "/").replace(/^\/browser\/sessions(?=\/|$)/, "/remote-sessions")
  const method = req.method
  const get = method === "GET",
    post = method === "POST",
    del = method === "DELETE"
  if (get && ["/health", "/healthz", "/status", "/capabilities"].includes(path))
    return reply({ ok: true, status: "ok", ...capabilities })
  const allowed = [
    [/^\/remote-sessions$/, ["GET", "POST"]],
    [/^\/remote-sessions\/[\w-]+$/, ["GET", "PATCH", "DELETE"]],
    [/^\/remote-sessions\/[\w-]+\/(frame|windows|webauthn\/challenges)$/, ["GET", "POST"]],
    [
      /^\/remote-sessions\/[\w-]+\/(input|control|focus|fill-credential|webauthn\/challenges\/[\w-]+\/respond)$/,
      ["POST"],
    ],
    [/^\/secrets$/, ["GET", "POST"]],
    [/^\/secrets\/match$/, ["GET"]],
    [/^\/secrets\/[\w-]+$/, ["DELETE"]],
    [/^\/connectors\/1password$/, ["DELETE"]],
    [/^\/connectors\/1password\/(status|items|vaults)$/, ["GET"]],
    [/^\/connectors\/1password\/configure$/, ["POST"]],
  ] as const
  if (!allowed.some(([pattern, methods]) => pattern.test(path) && methods.some((v) => method === v)))
    return undefined
  if (s.core_url) return proxy(req, path, s, db)
  try {
    const d: Data = post || method === "PATCH" ? JSON.parse((await req.text()) || "{}") : {}
    check(d && typeof d === "object" && !Array.isArray(d))
    const list = (prefix: string) => Array.from(db.list<Data>({ prefix }), ([, v]) => v)
    const [, route, id, ...rest] = path.split("/")
    const op = rest.join("/")

    const filter = (v: Data) =>
      matches(v, u.searchParams.get("url") || u.searchParams.get("domain") || "", u.searchParams.get("app") || "")
    if (route === "secrets") {
      if (!op && get && (!id || id === "match")) {
        const secrets = list("login/")
          .filter((v) => !id || filter(v))
          .map(summary)
        return reply(id ? { matches: secrets, secrets } : { secrets })
      }
      if (!id && post) {
        const item = login(d, "core_secrets")
        check(item.username || item.password || item.totp)
        db.put("login/" + item.id, item)
        return reply({ secret: summary(item), ...summary(item) })
      }
      if (id && !op && del && db.delete("login/" + id)) return reply({ ok: true })
      return missing()
    }
    if (route === "connectors") {
      const connector = db.get<Data>("connector")
      const status = () =>
        reply({ configured: !!connector, connected: false, mode: connector?.mode, preview: true })
      if (get && op === "status") return status()
      if (post && op === "configure") {
        const url = str(d.connect_url ?? d.url)
        const token = str(d.service_account_token ?? d.connect_token ?? d.token)
        check(token.trim() && (!url || site(url).startsWith("https://")))
        const items = (d.items ?? []).map((v: Data) => login(v, "1password"))
        db.put("connector", { mode: url ? "connect" : "service_account", items })
        return reply({ ok: true, configured: true, preview: true })
      }
      if (get && op === "vaults") return reply({ vaults: connector ? [{ id: "preview", name: "Preview" }] : [] })
      if (get && op === "items")
        return reply({
          items: (connector?.items ?? [])
            .filter((v: Data) => !(u.searchParams.has("url") || u.searchParams.has("app")) || filter(v))
            .map(summary),
        })
      if (!op && del) {
        db.delete("connector")
        return reply({ ok: true })
      }
      return missing()
    }
    const key = "remote/" + id
    const show = (session: Data) => reply({ ...session, session })
    if (!id && get)
      return reply({
        sessions: list("remote/").map(({ challenges, audit, ...session }) => session),
        preview: true,
      })
    if (!id && post) {
      const session: Data = {
        id: uuid(),
        mode: "desktop",
        width: 1280,
        height: 720,
        controller: "ai",
        ai_paused: false,
        preview: true,
        audit: [],
        windows: [],
        challenges: [],
      }
      update(session, d)
      session.windows = [{ id: "browser", title: "Browser", mode: "browser", url: session.url || "about:blank" }]
      db.put("remote/" + session.id, session)
      return show(session)
    }
    const session = db.get<Data>(key)
    if (!session) return missing()
    const save = (action: string, extra: Data = {}) => {
      session.audit = [...session.audit.slice(-99), { action, at: new Date().toISOString(), ...extra }]
      db.put(key, session)
    }
    for (const c of session.challenges)
      if (c.status === "pending" && Date.parse(c.expires_at) <= Date.now()) c.status = "expired"
    if (!op) {
      if (del) {
        db.delete(key)
        db.delete("frame/" + id)
        return reply({ ok: true })
      }
      if (method === "PATCH") {
        update(session, d)
        save("update")
      } else if (!get) return missing()
      return show(session)
    }
    if (op === "frame" && (post || get)) {
      if (post) {
        update(session, pick(d, "width height"))
        const frame = pick(d, "image data_url data image_base64 mime_type")
        if (typeof d.frame === "string") frame.image = d.frame
        db.put("frame/" + id, frame)
        db.put(key, session)
      }
      const frame = { ...session.viewport, ...db.get<Data>("frame/" + id) }
      return reply({ width: session.width, height: session.height, frame })
    }
    if (op === "input" && post) {
      const event = normalize(d, session)
      session.last_input = event
      db.put(key, session)
      return reply({ ok: true, event, input: event })
    }
    if (op === "control" && post) {
      check(["takeover", "release_to_ai", "pause_ai", "resume_ai"].includes(d.action))
      session.controller = d.action === "takeover" ? "human" : d.action === "pause_ai" ? "paused" : "ai"
      session.ai_paused = session.controller !== "ai"
      save(d.action)
      return show(session)
    }
    if (op === "windows" && (get || post)) {
      if (post) {
        session.windows = (d.windows ?? [...session.windows, d.window ?? d]).map((w: Data) => ({
          ...pick(w, "title app mode url"),
          id: str(w.id ?? w.window_id, uuid()),
        }))
        save("windows")
      }
      return reply({ windows: session.windows })
    }
    if (op === "focus" && post) {
      const w = session.windows.find((v: Data) => v.id === d.window_id)
      if (d.window_id && !w) return missing()
      update(session, { window_id: "", app: "", url: "", mode: "app", ...w, ...d })
      save("focus")
      return show(session)
    }
    if (op === "fill-credential" && post) {
      const source = d.source ?? d.provider ?? "core_secrets"
      check(["core_secrets", "1password"].includes(source))
      const ref = str(d.secret_id ?? d.item_id ?? d.credential_id)
      const item =
        source === "core_secrets"
          ? db.get<Data>("login/" + ref)
          : db.get<Data>("connector")?.items.find((v: Data) => v.id === ref)
      if (!item) return missing()
      if ((item.url || item.domain || item.app) && !matches(item, session.url, session.app))
        return reply({ error: "Target mismatch" }, 409)
      const requested = d.fields ?? (d.field && d.field !== "both" ? [d.field] : ["username", "password"])
      check(Array.isArray(requested) && requested.length && requested.every((k) => fields.includes(k) && item[k]))
      save("fill-credential", { source, credential_id: ref, fields: requested })
      return reply({ ok: true, preview: true, filled: requested })
    }
    if (op === "webauthn/challenges") {
      if (get) return reply({ challenges: session.challenges })
      if (post) {
        const ttl = d.ttl_ms ?? (d.ttl_seconds ?? 120) * 1000
        const expires = new Date(d.expires_at ?? Date.now() + ttl)
        const origin = site(str(d.origin ?? session.url))
        const rp_id = str(d.rp_id ?? d.rpId, new URL(origin).hostname)
        check(origin && rp_id && ["get", "create", "register", "sign_in"].includes(d.type ?? "get"))
        const host = new URL(origin).hostname
        check(host === rp_id || host.endsWith("." + rp_id))
        const c = {
          id: uuid(),
          origin,
          rp_id,
          type: d.type ?? "get",
          status: expires.getTime() <= Date.now() ? "expired" : "pending",
          expires_at: expires.toISOString(),
          publicKey:
            d.publicKey ??
            d.public_key ??
            d.options?.publicKey ??
            d.options ??
            (typeof d.challenge === "string" ? { challenge: d.challenge } : undefined),
        }
        session.challenges = session.challenges
          .filter((v: Data) => v.status === "pending")
          .concat(session.challenges.filter((v: Data) => v.status !== "pending").slice(-30))
        check(session.challenges.length < 64)
        session.challenges.push(c)
        save("webauthn_request")
        return reply({ challenge: c, ...c })
      }
    }
    const cid = op.match(/^webauthn\/challenges\/([\w-]+)\/respond$/)?.[1]
    if (post && cid) {
      const c = session.challenges.find((v: Data) => v.id === cid)
      if (!c) return missing()
      if (c.status !== "pending") return reply({ error: c.status }, 409)
      const action = d.action ?? d.status
      check(["cancel", "cancelled", "approve", "approved"].includes(action))
      c.status = action.startsWith("cancel") ? "cancelled" : "approved"
      save("webauthn_" + c.status, { challenge_id: cid })
      return reply({ challenge: c, ...c, preview: true })
    }
    return missing()
  } catch {
    return reply({ error: "Invalid remote request" }, 400)
  }
}
