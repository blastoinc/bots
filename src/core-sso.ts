// Optional sign-in through Blasto Core. Active only when CORE_SSO_URL is set.
import { BlastoRuntimeError, decide, recall, rule } from "./blasto-runtime.ts"
import { cookie, digest, equal, noStore, random } from "./auth.ts"
import { requestLanguage } from "./i18n/languages.ts"
import { translator, type Key } from "./i18n/messages.ts"
import { decode, parse } from "./providers.ts"
import { configuredSwitcherUrls } from "./app-switcher.ts"
import { ssoPage } from "./ui.ts"

export interface SsoConfig {
  CORE_SSO_URL?: string
  CORE_SSO_CLIENT_ID?: string
  CORE_SSO_CLIENT_SECRET?: string
  CORE?: Fetcher
}
export interface CoreUser {
  sub: string
  username: string | null
  email: string | null
  core_role: string | null
  role: string | null
  product_scopes?: string[]
  permissions: string[]
}
interface Session extends CoreUser {
  core_sid: string
  until: number
  checked_at: number
  /** The last answer of Core could not be evaluated. */
  unsure?: true
}
type Data = Record<string, unknown>
type Jwk = JsonWebKey & { kid?: string }

/** Carries a catalog key, so the gate can localize it. */
export class SsoError extends Error {
  constructor(public key: Key, public status: number) { super(key) }
}

export const ssoPath = "/api/auth/sso/"
export const sessionPrefix = "sso_session:"
const revokedPrefix = "revoked_sid:"
const logoutEvent = "http://schemas.openid.net/event/backchannel-logout"
const lifetime = 30 * 86400

const text = (value: unknown) => typeof value === "string" && value && value.length <= 256 ? value : null
const clientId = (env: SsoConfig) => env.CORE_SSO_CLIENT_ID || "bots"
const secure = (origin: string) => origin.startsWith("https:")
export const sessionName = (origin: string) => secure(origin) ? "__Host-team" : "blasto_bots"
export const sessionCookie = (origin: string, token = "") =>
  cookie(sessionName(origin), token, token ? lifetime : 0, secure(origin))
const stateName = (origin: string) => secure(origin) ? "__Host-blasto-sso-state" : "blasto_sso_state"
const stateCookie = (origin: string, value = "") => cookie(stateName(origin), value, value ? 300 : 0, secure(origin))
export const autoName = (origin: string) => secure(origin) ? "__Host-blasto-sso-auto" : "blasto_sso_auto"
export const signedOutName = (origin: string) => secure(origin) ? "__Host-blasto-sso-out" : "blasto_sso_out"
/** Applies the Blasto rule for how long this browser waits before the next silent Core check. */
export function noteSilentCheck(origin: string, response: Response, outcome: "checked" | "signed_in" | "signed_out") {
  const wait = recall("sso-cooldown", [outcome])
  if (wait !== "keep")
    response.headers.append("Set-Cookie", cookie(autoName(origin), wait === "0" ? "" : "1", Number(wait), secure(origin)))
}
export const signedOutCookie = (origin: string, value = "") => cookie(signedOutName(origin), value, value ? lifetime : 0, secure(origin))
function coreUrl(env: SsoConfig) {
  try {
    const url = new URL(env.CORE_SSO_URL!.trim())
    if (url.protocol === "https:" || /^http:\/\/(?:127\.0\.0\.1|([a-z0-9-]+\.)*localhost)(?::|$)/.test(url.origin))
      return (url.origin + url.pathname).replace(/\/+$/, "")
  } catch { /* A bad setting must not fall back to local sign-in. */ }
  throw new SsoError("ssoUnavailable", 503)
}
const logoutUrl = (env: SsoConfig, origin: string) =>
  coreUrl(env) + "/logout?post_logout_redirect_uri=" + encodeURIComponent(origin + "/")

/** Passing fields makes an authenticated form POST. */
async function call(env: SsoConfig, http: typeof fetch, path: string, fields?: Record<string, string>) {
  const url = coreUrl(env) + path
  const init: RequestInit<RequestInitCfProperties> = { redirect: "manual", signal: AbortSignal.timeout(8000) }
  if (fields) {
    const body = new URLSearchParams({ client_id: clientId(env), ...fields })
    if (env.CORE_SSO_CLIENT_SECRET) body.set("client_secret", env.CORE_SSO_CLIENT_SECRET)
    init.method = "POST"
    init.body = body
  }
  try {
    const response = await (env.CORE ? env.CORE.fetch(new Request(url, init)) : http(url, init))
    const data: Data = await response.json<Data | null>().catch(() => null) ?? {}
    return { ok: response.ok, status: response.status, data }
  } catch {
    throw new SsoError("ssoUnavailable", 503)
  }
}

let jwks: { url: string; keys: Jwk[]; at: number } | undefined
async function signingKey(env: SsoConfig, http: typeof fetch, kid: unknown) {
  const url = coreUrl(env)
  const find = () => jwks?.url === url ? jwks.keys.find(key => key.kid === kid && key.kty === "RSA") : undefined
  const age = jwks?.url === url ? Date.now() - jwks.at : Infinity
  // An unknown key may be new. The pause keeps forged tokens from flooding Core.
  if (age > 600000 || (!find() && age > 10000)) {
    const { ok, data } = await call(env, http, "/.well-known/jwks.json")
    if (!ok || !Array.isArray(data.keys)) throw new SsoError("ssoUnavailable", 503)
    jwks = { url, keys: data.keys, at: Date.now() }
  }
  return find()
}

async function verifyToken(env: SsoConfig, http: typeof fetch, value: unknown, typ: "JWT" | "logout+jwt"): Promise<Data> {
  const invalid = () => new SsoError("ssoFailed", 400)
  try {
    const parts = String(value).split(".")
    const header: Data = parse(parts[0]), claims: Data = parse(parts[1])
    const now = Date.now() / 1000
    const known = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n)
    if (decide("sso-claims", {
      parts: parts.length, algorithm: String(header.alg), type_ok: header.typ === typ, critical: "crit" in header,
      issuer_ok: claims.iss === coreUrl(env), audience_ok: [claims.aud].flat().includes(clientId(env)),
      has_expiry: known(claims.exp), expiry: known(claims.exp) ? claims.exp : 0,
      has_issued: known(claims.iat), issued: known(claims.iat) ? claims.iat : 0, now,
    }) !== "yes") throw invalid()
    const jwk = await signingKey(env, http, header.kid)
    if (!jwk) throw invalid()
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
    const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"])
    if (!await crypto.subtle.verify(algorithm, key, decode(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1])))
      throw invalid()
    return claims
  } catch (error) {
    throw error instanceof SsoError || error instanceof BlastoRuntimeError ? error : invalid()
  }
}

/** Who a Core session ID or access token belongs to, or nobody once it has ended. The answer counts from the question, however long Core takes. */
async function introspect(env: SsoConfig, http: typeof fetch, token: string) {
  const checked_at = Date.now()
  const { ok, data } = await call(env, http, "/introspect", { token, app: "bots" })
  if (!ok || typeof data.active !== "boolean") throw new SsoError("ssoUnavailable", 503)
  const sub = text(data.sub)
  // The subject becomes a tenant ID.
  if (!data.active || !sub || !/^[\w.@-]{1,120}$/.test(sub)) return { user: null, checked_at }
  const user: CoreUser = {
    sub, username: text(data.username), email: text(data.email),
    core_role: text(data.core_role), role: text(data.app_role),
    product_scopes: data.product_scopes == null ? undefined :
      Array.isArray(data.product_scopes) ? data.product_scopes.filter(p => typeof p === "string") : [],
    permissions: Array.isArray(data.permissions) ? data.permissions.filter(p => typeof p === "string") : [],
  }
  return { user, checked_at, sid: text(data.sid), exp: typeof data.exp === "number" ? data.exp * 1000 : 0 }
}
interface UserAccess { allowed: boolean, write: boolean, admin: boolean }
export const userAccess = ({ core_role, role, permissions }: CoreUser): UserAccess => rule("sso-access", {
  core_role: core_role ?? "", role: role ?? "", permissions: permissions.filter(p => p.startsWith("bots:")).slice(0, 1000),
})
const allowed = (user: CoreUser) => userAccess(user).allowed
export const publicUser = ({ sub, username, email, role, permissions }: CoreUser) =>
  ({ sub, username, email, role, permissions })

const revoked = (db: SyncKvStorage, sid: string) => db.get(revokedPrefix + sid) !== undefined

/** Saves a local session, unless Core ended its session while Bots was waiting. */
async function save(db: SyncKvStorage, token: string, core_sid: string, { user, checked_at }: { user: CoreUser, checked_at: number }, until: number) {
  const key = sessionPrefix + await digest(token)
  if (revoked(db, core_sid)) return null
  const now = Date.now()
  for (const prefix of [sessionPrefix, revokedPrefix])
    for (const [old, value] of Array.from(db.list<{ until: number }>({ prefix }))) if (value.until <= now) db.delete(old)
  const session: Session = { core_sid, ...user, until, checked_at }
  db.put(key, session)
  return session
}
function endSessions(db: SyncKvStorage, sid: string) {
  for (const [key, session] of Array.from(db.list<Session>({ prefix: sessionPrefix })))
    if (session.core_sid === sid) db.delete(key)
}

async function exchange(env: SsoConfig, http: typeof fetch, fields: Record<string, string>, refused: Key) {
  const { ok, status, data } = await call(env, http, "/token", fields)
  if (ok) return data
  const refusal = rule<{ key: Key, status: number }>("sso-refusal", { status, error: String(data.error ?? ""), refused })
  throw new SsoError(refusal.key, refusal.status)
}
/** Starts a local session tied to the Core session behind these tokens. */
async function signIn(tokens: Data, db: SyncKvStorage, env: SsoConfig, http: typeof fetch, nonce?: string) {
  const claims = await verifyToken(env, http, tokens.id_token, "JWT")
  const sid = text(claims.sid)
  if (!sid || (nonce !== undefined && claims.nonce !== nonce)) throw new SsoError("ssoFailed", 400)
  const found = await introspect(env, http, sid)
  if (!found.user || !allowed(found.user)) throw new SsoError("ssoDenied", 403)
  if (found.user.sub !== claims.sub) throw new SsoError("ssoFailed", 400)
  const token = random()
  if (!await save(db, token, sid, found, Date.now() + lifetime * 1000)) throw new SsoError("ssoFailed", 401)
  return token
}

export async function startLogin(request: Request, env: SsoConfig, silent = false) {
  const { origin } = new URL(request.url)
  const state = random(), nonce = random(), verifier = random()
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))
  const params = new URLSearchParams({
    response_type: "code", client_id: clientId(env), redirect_uri: origin + ssoPath + "callback",
    scope: "openid profile email", state, nonce, code_challenge_method: "S256",
    code_challenge: btoa(String.fromCharCode(...new Uint8Array(hash)))
      .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""),
  })
  if (silent) params.set("prompt", "none")
  return new Response(null, { status: 302, headers: {
    ...noStore, Location: coreUrl(env) + "/authorize?" + params,
    "Set-Cookie": stateCookie(origin, [state, nonce, verifier, silent ? "none" : ""].join(".")),
  } })
}

export function clearSsoVisit(origin: string, response: Response) {
  noteSilentCheck(origin, response, "signed_in")
  response.headers.append("Set-Cookie", signedOutCookie(origin))
  return response
}

export async function handleCallback(request: Request, db: SyncKvStorage, env: SsoConfig, http = fetch) {
  const { origin, searchParams } = new URL(request.url)
  let silent = false
  let response!: Response
  try {
    const saved = request.headers.get("Cookie")?.split(/;\s*/).find(c => c.startsWith(stateName(origin) + "="))
    const [state, nonce, verifier, mode] = saved?.slice(stateName(origin).length + 1).split(".") ?? []
    silent = mode === "none"
    if (!state || !nonce || !verifier || !equal(searchParams.get("state") ?? "", state)) throw new SsoError("ssoExpired", 400)
    const error = searchParams.get("error"), code = searchParams.get("code")
    const next = decide("sso-callback", { silent, error: error ?? "", has_code: !!code })
    if (next === "checked") {
      response = new Response(null, { status: 302, headers: { ...noStore, Location: "/?sso=checked" } })
      noteSilentCheck(origin, response, next)
    } else {
      if (next === "denied") throw new SsoError("ssoDenied", 403)
      if (next === "failed") throw new SsoError("ssoFailed", 403)
      if (next !== "continue" || !code) throw new SsoError("ssoFailed", 400)
      const tokens = await exchange(env, http, {
        grant_type: "authorization_code", code, redirect_uri: origin + ssoPath + "callback", code_verifier: verifier,
      }, "ssoFailed")
      const token = await signIn(tokens, db, env, http, nonce)
      response = new Response(null, { status: 302, headers: { ...noStore, Location: "/" } })
      response.headers.append("Set-Cookie", sessionCookie(origin, token))
      clearSsoVisit(origin, response)
    }
  } catch (error) {
    if (!(error instanceof SsoError)) throw error
    response = signInPage(request, db, env, error)
  }
  response.headers.append("Set-Cookie", stateCookie(origin))
  return response
}

/** The sign-in page, with the reason when Core refused. */
export function signInPage(request: Request, db: SyncKvStorage, env: SsoConfig, error?: SsoError) {
  const language = requestLanguage(request, db, true)
  // Core would sign the same account in again, so offer to leave it.
  const leave = error?.key === "ssoDenied" ? logoutUrl(env, new URL(request.url).origin) : undefined
  return new Response(ssoPage(language, error && translator(language)(error.key), leave, configuredSwitcherUrls(env, undefined, new URL(request.url).hostname), new URL(request.url).hostname), {
    status: error?.status ?? 200,
    headers: { ...noStore, "Content-Language": language, "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" },
  })
}

/** Keeps username and password sign-in working for older apps. */
export async function passwordLogin(username: unknown, password: unknown, db: SyncKvStorage, env: SsoConfig, http = fetch) {
  if (!text(username) || typeof password !== "string" || !password || password.length > 1024)
    throw new SsoError("incorrect", 401)
  const tokens = await exchange(env, http, {
    grant_type: "password", username: String(username).trim(), password, scope: "openid profile email",
  }, "incorrect")
  return signIn(tokens, db, env, http)
}

// Only a token that claims this Core as its issuer is worth asking Core about.
function fromCore(token: string, env: SsoConfig) {
  try {
    return token.split(".").length === 3 && parse(token.split(".")[1]).iss === coreUrl(env)
  } catch (error) {
    if (error instanceof SsoError) throw error
    return false
  }
}

// Requests that arrive together share one question to Core. Each one still checks the answer against its own session.
const asking = new WeakMap<SyncKvStorage, Map<string, ReturnType<typeof introspect>>>()
function confirmSession(db: SyncKvStorage, env: SsoConfig, http: typeof fetch, sid: string) {
  const running = asking.get(db) ?? new Map<string, ReturnType<typeof introspect>>()
  asking.set(db, running)
  let answer = running.get(sid)
  if (!answer) {
    answer = introspect(env, http, sid).finally(() => running.delete(sid))
    running.set(sid, answer)
  }
  return answer
}

/** Accepts a local session token or a Core access token. Confirms it with Core at most every 15 seconds, for active sessions in the background before that. */
export async function validateSession(db: SyncKvStorage, token: string, env: SsoConfig, http = fetch, defer?: (task: Promise<unknown>) => void): Promise<Session | null> {
  const key = sessionPrefix + await digest(token)
  const session = db.get<Session>(key)
  if (!session) {
    if (!fromCore(token, env)) return null
    const found = await introspect(env, http, token)
    if (!found.user || !found.sid || found.exp <= Date.now() || !allowed(found.user)) return null
    return save(db, token, found.sid, found, found.exp)
  }
  const end = () => { db.delete(key); return null }
  const state = decide("sso-session", {
    until: session.until, checked_at: session.checked_at, revoked: revoked(db, session.core_sid), unsure: !!session.unsure, now: Date.now(),
  })
  if (state === "end") return end()
  if (state === "fresh") return session
  // An outage throws and keeps the session, so nobody gets in and nobody is signed out.
  const confirm = async () => {
    const { user, checked_at: asked_at } = await confirmSession(db, env, http, session.core_sid)
    const access = !!user && allowed(user)
    const outcome = ({ core_sid, sub, checked_at }: Session) => decide("sso-confirm", {
      revoked: revoked(db, core_sid), allowed: access, same_person: user?.sub === sub, asked_at, checked_at,
    })
    // Another request may have signed out or saved a later answer in the meantime. A refusal still counts for the other sessions.
    const current = db.get<Session>(key), result = outcome(current ?? session)
    if (result === "refuse")
      for (const [other, value] of Array.from(db.list<Session>({ prefix: sessionPrefix })))
        if (value.core_sid === session.core_sid && outcome(value) === "refuse") db.delete(other)
    if (!current) return null
    if (result === "keep") return current
    if (result !== "save") return end()
    const next: Session = { ...current, ...user, checked_at: asked_at, unsure: undefined }
    db.put(key, next)
    return next
  }
  if (state !== "early") return confirm()
  const early = confirm().catch(error => {
    // While Core is away the last confirmation stays as old as it is, so later requests wait for Core.
    if (error instanceof SsoError) return
    // After any other failure nobody knows what the answer means.
    const current = db.get<Session>(key)
    if (current) db.put(key, { ...current, unsure: true })
  })
  defer?.(early)
  return session
}

export async function handleBackchannelLogout(request: Request, db: SyncKvStorage, env: SsoConfig, http = fetch) {
  const raw = await request.text()
  let token: unknown
  if (raw.length <= 65536) try {
    token = request.headers.get("Content-Type")?.startsWith("application/json")
      ? JSON.parse(raw)?.logout_token : new URLSearchParams(raw).get("logout_token")
  } catch { /* Rejected below. */ }
  const { sid: value, events, nonce } = await verifyToken(env, http, token, "logout+jwt")
  const sid = text(value)
  if (!sid || nonce !== undefined || !events || typeof events !== "object" || !(logoutEvent in events))
    throw new SsoError("ssoFailed", 400)
  // Every local session of this Core session has expired by then.
  db.put(revokedPrefix + sid, { until: Date.now() + lifetime * 1000 })
  endSessions(db, sid)
  return Response.json({ ok: true }, { headers: noStore })
}

export async function revokeAndLogout(db: SyncKvStorage, token: string, env: SsoConfig, origin: string, http = fetch) {
  const session = token ? db.get<Session>(sessionPrefix + await digest(token)) : undefined
  if (session) {
    endSessions(db, session.core_sid)
    // Best effort. The browser also ends the Core session at logout_url.
    await call(env, http, "/revoke", { token: session.core_sid }).catch(() => {})
  }
  return { ok: true, logout_url: logoutUrl(env, origin) }
}
