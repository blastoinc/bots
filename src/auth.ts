import { decide, recall, rule } from "./blasto-runtime.ts"
import { waitlistClosed } from "./waitlist.ts"
import { requestLanguage, type Language } from "./i18n/languages.ts"
import { translator, type Key } from "./i18n/messages.ts"
import {
  autoName, clearSsoVisit, handleBackchannelLogout, handleCallback, noteSilentCheck, passwordLogin, publicUser, revokeAndLogout, sessionCookie,
  sessionName as coreSessionName, signedOutCookie, signedOutName, signInPage, SsoError, ssoPath, startLogin, userAccess, validateSession, type CoreUser, type SsoConfig,
} from "./core-sso.ts"
import { principal } from "./sharing.ts"
import { aiKeyRoute, aiKeySessions } from "./ai-keys.ts"
import { address, send, type EmailConfig } from "./email.ts"
import { configuredSwitcherUrls } from "./app-switcher.ts"
import { html, loginPage } from "./ui.ts"
import { type Access, type Github, githubUser, teamDomain, verifyAccess } from "./providers.ts"
import { clientIp, requireTurnstile, turnstileSiteKey, type TurnstileConfig } from "./turnstile.ts"

interface Owner {
  email?: string
  verified?: boolean
  user_id?: string
  username: string
  salt: string
  iterations: number
  hash: string
  signingKey: string
}
const encoder = new TextEncoder()
const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, "0")).join("")
export const random = (size = 32) => hex(crypto.getRandomValues(new Uint8Array(size)).buffer)
export const digest = async (value: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)))

export function equal(a: string, b: string) {
  let diff = a.length ^ b.length
  for (let i = 0; i < b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function derive(password: string, { salt, iterations }: Pick<Owner, "salt" | "iterations">) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"])
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(salt), iterations }, key, 256))
}

const sessionName = "__Host-team"
const stateName = "__Host-github"
const lifetime = 30 * 86400
export function cookie(name: string, value = "", age = 0, secure = true) {
  return name + "=" + value + "; HttpOnly;" + (secure ? " Secure;" : "") + " SameSite=Lax; Path=/; Max-Age=" + age
}
async function sign(owner: Owner, value: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(owner.signingKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)))
}
async function session(owner: Owner) {
  const value = random(16) + "." + (Date.now() + lifetime * 1000)
  return cookie(sessionName, value + "." + await sign(owner, value), lifetime)
}

type Revoked = Record<string, number>
async function validSession(db: SyncKvStorage, owner: Owner, token: string) {
  const [id, expires, signature, extra] = token.split(".")
  return !!signature && extra === undefined && Number(expires) > Date.now()
    && equal(signature, await sign(owner, id + "." + expires)) && !db.get<Revoked>("revoked")?.[id]
}

export const noStore = { "Cache-Control": "no-store" }
const fail = (error: string, status = 400) => Response.json({ error }, { status, headers: noStore })
const ok = (data: object = {}, setCookie?: string) => Response.json(data, {
  headers: setCookie ? { ...noStore, "Set-Cookie": setCookie } : noStore,
})
const text = (value: unknown) => typeof value === "string" ? value.trim() : ""

async function matches(owner: Owner, password: unknown) {
  return typeof password === "string" && equal(await derive(password, owner), owner.hash)
}

type Challenge = { hash: string; expires: number }
type Purpose = "password_reset" | "email_verification"

async function issue(db: SyncKvStorage, env: EmailConfig, owner: Owner, purpose: Purpose) {
  const token = random()
  const hash = await digest(token)
  if (!owner.email || db.get<Owner>("owner")?.signingKey !== owner.signingKey) return
  db.put(purpose, { hash, expires: Date.now() + 30 * 60_000 })
  const action = purpose === "password_reset" ? "Reset Password" : "Verify Email"
  return send(env, owner.email, purpose,
    "Select " + action + " in Blasto Bots and paste this single-use code within 30 minutes: " + token)
}

// Five attempts in 15 minutes.
const attempts = (db: SyncKvStorage, key: string) =>
  rule<{ blocked: boolean, recent: number[] }>("attempts", [Date.now(), ...(db.get<number[]>(key) ?? []).slice(-1000)])

function limited(db: SyncKvStorage, key: string) {
  const { blocked, recent } = attempts(db, key)
  if (!blocked) db.put(key, [...recent, Date.now()])
  return blocked
}

const loginKey = (req: Request) => "loginAttempts:" + clientIp(req)
const loginBlocked = (db: SyncKvStorage, req: Request) => attempts(db, loginKey(req)).blocked
function recordLoginFailure(db: SyncKvStorage, req: Request) {
  const key = loginKey(req)
  db.put(key, [...attempts(db, key).recent, Date.now()])
}

export interface SetupConfig {
  BLASTO_LOCAL_MODE?: string
  BLASTO_SETUP_CODE?: string
}

export const loopback = (url: URL) => /^https?:$/.test(url.protocol) && recall("loopback", [url.hostname]) === "yes"
/** Local mode covers only requests to this computer. Any other host name is treated as public. */
export const localRequest = (env: SetupConfig, url: URL) => env.BLASTO_LOCAL_MODE === "true" && loopback(url)

/** Whether creating the first owner needs the operator's setup code. */
export const setupCodeRequired = (facts: { claimed: boolean, local: boolean, managed: boolean }) =>
  recall("setup-code-required", facts) === "yes"

/** Refuses whoever cannot prove that they operate this instance. Without it a stranger could claim a new one. */
async function setupRefused(req: Request, db: SyncKvStorage, env: SetupConfig, required: boolean, d: Record<string, unknown>, lang: Language) {
  const expected = text(env.BLASTO_SETUP_CODE), key = "setupAttempts:" + clientIp(req)
  const given = text(d.setup_code ?? d.invite_code ?? d.inviteCode)
  const matches = equal(await digest(given), await digest(expected))
  // Count and record without a pause between them, so that parallel guesses share the limit.
  const outcome = decide("setup-code", {
    required, configured: !!expected, blocked: attempts(db, key).blocked, matches,
  })
  if (outcome === "allow") return
  if (outcome === "invalid") limited(db, key)
  const { status, error, message } = rule<{ status: number, error: string, message: Key }>("setup-refusal", [outcome])
  return Response.json({ ok: false, api_version: "1", error, message: translator(lang)(message), locale: lang }, { status, headers: noStore })
}

// Path prefixes are enough to classify a request. Longer paths never match a full route.
const gatePath = (path: string) => decide("gate-path", [path.slice(0, 64)])

async function confirm(t: ReturnType<typeof translator>, db: SyncKvStorage, env: EmailConfig, purpose: Purpose, d: Record<string, unknown>) {
  const hash = await digest(text(d.token))
  const invalid = () => fail(t("invalidCode"))
  const valid = () => {
    const challenge = db.get<Challenge>(purpose)
    return challenge && challenge.expires > Date.now() && equal(challenge.hash, hash)
  }
  if (!valid()) return invalid()
  if (purpose === "email_verification") {
    const owner = db.get<Owner>("owner")!
    db.delete(purpose)
    db.put("owner", { ...owner, verified: true })
  } else {
    const password = d.password ?? d.new_password
    if (typeof password !== "string" || password.length < 8) return fail(t("shortPassword"))
    const params = { salt: random(16), iterations: 100000 }
    const next = await derive(password, params)
    // Recheck after the asynchronous derivation before consuming the code.
    if (!valid()) return invalid()
    const owner = db.get<Owner>("owner")!
    db.delete(purpose)
    db.put("owner", { ...owner, ...params, hash: next, signingKey: random() })
    await send(env, owner.email!, "security_alert", "Your password was reset. All local sessions were signed out.")
  }
  return ok({ ok: true })
}

async function saveOwner(t: ReturnType<typeof translator>, env: EmailConfig, db: SyncKvStorage, d: Record<string, unknown>, owner?: Owner) {
  if (owner && !await matches(owner, d.current)) return fail(t("wrongPassword"), 403)
  const username = text(d.username)
  const password = owner && (d.password === "" || d.password === undefined) ? d.current : d.password
  if (!username || typeof password !== "string" || password.length < 8)
    return fail(t("credentials"))
  const params = { salt: random(16), iterations: 100000 }
  const email = d.email === undefined ? owner?.email : address(d.email)
  if (d.email && !email) return fail(t("invalidEmail"))
  const verified = !!owner?.verified && email === owner.email
  const next = { email, verified, ...params, user_id: owner?.user_id ?? owner?.username ?? username, username, signingKey: random(), hash: await derive(password, params) }
  // Another setup or rotation may have completed while deriving the password.
  if (db.get<Owner>("owner")?.signingKey !== owner?.signingKey) return fail(t("ownerChanged"), 409)
  db.put("owner", next)
  db.delete("password_reset")
  if (email !== owner?.email) db.delete("email_verification")
  if (owner?.verified && owner.email)
    await send(env, owner.email, "security_alert", "Your Blasto Bots owner credentials were updated.")
  if (email && !owner) await send(env, email, "welcome_signup", "Open Setup Walkthrough to connect your first bot.")
  if (email && !verified) await issue(db, env, next, "email_verification")
  return ok({}, await session(next))
}

async function newKey(db: SyncKvStorage) {
  const key = random()
  db.put("apiKey", await digest(key))
  return ok({ key })
}

type Denied = (code: "forbidden" | "unauthorized", status: number, message?: Key) => Response

function targetsAnotherAccount(req: Request, path: string, db: SyncKvStorage) {
  const user = req.headers.get("X-Blasto-User-Id")
  return aiKeyRoute.test(path) && user !== null && user !== principal(db)
}

/** Replaces the local owner account while CORE_SSO_URL is set. Returns the request to serve for other Core users. */
async function coreGate(req: Request, db: SyncKvStorage, http: typeof fetch, env: SsoConfig, lang: Language,
  read: (name: string) => string, denied: Denied, defer?: (task: Promise<unknown>) => void, identity?: { user?: CoreUser }): Promise<Response | Request | undefined> {
  const { origin, pathname: path, searchParams } = new URL(req.url)
  const t = translator(lang)
  const { method } = req
  const get = method === "GET", post = method === "POST"
  if (get && path === ssoPath + "callback") return handleCallback(req, db, env, http)
  if (post && path === ssoPath + "backchannel-logout") return handleBackchannelLogout(req, db, env, http)
  if (post && path === "/api/login") {
    if (loginBlocked(db, req)) return fail(t("retryLater"), 429)
    const d = await req.json<Record<string, unknown> | null>().catch(() => null)
    try {
      const token = await passwordLogin(d?.username, d?.password, db, env, http)
      return clearSsoVisit(origin, ok({ ok: true, token }, sessionCookie(origin, token)))
    } catch (error) {
      if (error instanceof SsoError && (error.status === 401 || error.status === 403)) recordLoginFailure(db, req)
      throw error
    }
  }
  if (post && gatePath(path) === "managed")
    return fail(t("ssoManaged"), 409)

  const bearer = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1]
  const token = bearer ?? read(coreSessionName(origin))
  if (post && path === "/api/logout") {
    const response = ok(await revokeAndLogout(db, token, env, origin, http), sessionCookie(origin))
    response.headers.append("Set-Cookie", signedOutCookie(origin, "1"))
    noteSilentCheck(origin, response, "signed_out")
    return response
  }
  // Paired apps keep the installation API key.
  const keyHash = db.get<string>("apiKey")
  const apiKey = !!keyHash && !!bearer && equal(await digest(bearer), keyHash)
  const session = apiKey || !token ? null : await validateSession(db, token, env, http, defer)
  const user = session && publicUser(session)
  if (get && path === ssoPath + "login") {
    if (apiKey || session) return new Response(null, { status: 302, headers: { ...noStore, Location: origin + "/" } })
    return startLogin(req, env)
  }
  if (get && path === "/api/auth/session") return ok({
    authenticated: apiKey || !!user, setup_required: false, setup_code_required: false, sso_enabled: true, sso_login_url: ssoPath + "login",
    ...(user && { user }),
  })
  if (get && path === "/") {
    const next = decide("sso-home", {
      signed_in: !!(apiKey || session), signed_out: !!read(signedOutName(origin)),
      auto_attempted: !!read(autoName(origin)), checked: searchParams.get("sso") === "checked",
    })
    if (next === "app") return page(html(lang, configuredSwitcherUrls(env), new URL(req.url).hostname), lang, appCsp)
    if (next === "auto") return startLogin(req, env, true)
    return signInPage(req, db, env)
  }
  if (!apiKey && !session) return denied("unauthorized", 401)

  if (identity && session) identity.user = session
  const installation_owner = apiKey || session?.core_role === "owner"
  if (get && path === "/api/security")
    return ok({ sso_enabled: true, installation_owner, ...user, ...(installation_owner && { apiKey: !!keyHash }) })
  if (path.startsWith("/api/security/")) {
    if (!installation_owner) return denied("forbidden", 403)
    if (path !== "/api/security/apiKey") return fail(t("ssoManaged"), 409)
    if (post) return newKey(db)
    if (method !== "DELETE") return fail(t("method"), 405)
    db.delete("apiKey")
    return ok()
  }
  if (installation_owner || !session)
    return targetsAnotherAccount(req, path, db) ? denied("forbidden", 403) : undefined
  const { write, admin } = userAccess(session)
  if (decide("sso-permit", { method, path: path.slice(0, 64), personal_key: path.match(aiKeyRoute)?.[1] === "user", write }) !== "yes")
    return denied("forbidden", 403, "ssoReadOnly")
  // Everyone else works in their own tenant, whatever user ID the client sent. Core IDs never contain a plus sign.
  const headers = new Headers(req.headers)
  headers.set("X-Blasto-User-Id", (session.sub === principal(db) ? "core+" : "") + session.sub)
  const admitted = new Request(req, { headers })
  aiKeySessions.set(admitted, admin ? "admin" : "user")
  return admitted
}

const appCsp = "img-src 'self' data: blob: https:"
const turnstileCsp = "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://challenges.cloudflare.com"
const page = (body: string, language: Language, csp?: string) => new Response(body, {
  headers: {
    ...noStore, "Content-Language": language, "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY",
    ...(csp && { "Content-Security-Policy": csp }),
  },
})

export async function gate(req: Request, db: SyncKvStorage, http = fetch, env: EmailConfig & SetupConfig & SsoConfig & TurnstileConfig = {}, defer?: (task: Promise<unknown>) => void, identity?: { user?: CoreUser }): Promise<Response | Request | undefined> {
  const { origin, pathname: path, searchParams } = new URL(req.url)
  const lang = requestLanguage(req, db, path === "/api/login" || path === "/api/setup")
  const t = translator(lang)
  const method = req.method
  const denied: Denied = (code, status, message = code) => fail(t(message), status)
  const get = method === "GET"
  const post = method === "POST"
  const bearer = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1]
  const challenge = async (action: string) => bearer ? undefined : requireTurnstile(req, env, http, action, t)
  // Reads are the most frequent requests and no public answer applies to them.
  const closed = get ? undefined : waitlistClosed(method, path, lang)
  if (closed) return closed
  if (!get && req.headers.has("Origin") && req.headers.get("Origin") !== origin) return denied("forbidden", 403)
  const read = (name: string) => req.headers.get("Cookie")?.split(/;\s*/).find(c => c.startsWith(name + "="))?.slice(name.length + 1) ?? ""
  if (post && path === "/api/login") {
    const blocked = await challenge("login")
    if (blocked) return blocked
  }
  if (env.CORE_SSO_URL) {
    try {
      return await coreGate(req, db, http, env, lang, read, denied, defer, identity)
    } catch (error) {
      if (!(error instanceof SsoError)) throw error
      if (get && (path === "/" || path === ssoPath + "login")) return signInPage(req, db, env, error)
      return fail(t(error.key), error.status)
    }
  }
  const owner = db.get<Owner>("owner")
  const setupCode = setupCodeRequired({ claimed: !!owner, local: localRequest(env, new URL(req.url)), managed: false })
  const github = db.get<Github>("github")
  const access = db.get<Access>("access")
  const keyHash = db.get<string>("apiKey")
  const body = async () => (await req.json<Record<string, unknown>>().catch(() => null)) ?? {}
  if (post && path === "/api/auth/forgot-password") {
    const blocked = await challenge("forgot-password")
    if (blocked) return blocked
    const email = address((await body()).email)
    const requestReset = async () => {
      if (!limited(db, "resetRequests") && email && owner?.verified && email === owner.email)
        await issue(db, env, owner, "password_reset")
    }
    if (defer) defer(requestReset())
    else await requestReset()
    return ok({ ok: true })
  }
  if (post && path === "/api/auth/reset-password") {
    const blocked = await challenge("reset-password")
    if (blocked) return blocked
    return confirm(t, db, env, "password_reset", await body())
  }
  if (post && path === "/api/auth/verify-email/confirm") {
    if (!(owner && await validSession(db, owner, read(sessionName)))) {
      const blocked = await challenge("verify-email")
      if (blocked) return blocked
    }
    return confirm(t, db, env, "email_verification", await body())
  }
  if (post && path === "/api/setup") {
    const blocked = await challenge("setup")
    if (blocked) return blocked
    if (owner) return fail(t("configured"), 409)
    const d = await body()
    return await setupRefused(req, db, env, setupCode, d, lang) ?? saveOwner(t, env, db, d)
  }
  if (post && path === "/api/login") {
    if (loginBlocked(db, req)) return fail(t("retryLater"), 429)
    const d = await body()
    if (!owner || !await matches(owner, d.password) || text(d.username) !== owner.username) {
      recordLoginFailure(db, req)
      return fail(t("incorrect"), 401)
    }
    return ok({}, await session(owner))
  }

  if (get && github && owner && path.startsWith("/auth/github/")) {
    const callback = origin + "/auth/github/callback"
    if (path === "/auth/github/login") {
      const state = random()
      const params = new URLSearchParams({ client_id: github.clientId, redirect_uri: callback, state })
      return new Response(null, { status: 302, headers: {
        ...noStore, Location: "https://github.com/login/oauth/authorize?" + params,
        "Set-Cookie": cookie(stateName, state, 600),
      } })
    }
    if (path === "/auth/github/callback") {
      const headers = new Headers(noStore)
      headers.append("Set-Cookie", cookie(stateName))
      const code = searchParams.get("code")
      const state = read(stateName)
      if (!state || state !== searchParams.get("state") || !code ||
          !await githubUser(github, code, callback, http).catch(() => false)) {
        const language = requestLanguage(req, db, true)
        const siteKey = turnstileSiteKey(env)
        headers.set("Content-Language", language)
        headers.set("Content-Type", "text/html; charset=utf-8")
        headers.set("X-Frame-Options", "DENY")
        if (siteKey) headers.set("Content-Security-Policy", turnstileCsp)
        return new Response(loginPage(false, true, language, siteKey, translator(language)("denied"), configuredSwitcherUrls(env), new URL(req.url).hostname), { status: 403, headers })
      }
      headers.append("Set-Cookie", await session(owner))
      headers.set("Location", "/")
      return new Response(null, { status: 302, headers })
    }
  }

  const token = read(sessionName)
  const jwt = req.headers.get("Cf-Access-Jwt-Assertion") || read("CF_Authorization")
  const signedIn = owner && await validSession(db, owner, token)
  const authorized = owner && (signedIn || (keyHash && bearer && equal(await digest(bearer), keyHash))
    || (access && jwt && await verifyAccess(access, jwt, http)))
  if (get && path === "/") {
    const language = authorized ? lang : requestLanguage(req, db, true)
    const siteKey = turnstileSiteKey(env)
    return page(authorized ? html(language, configuredSwitcherUrls(env), new URL(req.url).hostname) : loginPage(!owner, !!github, language, siteKey,
      setupCode && !text(env.BLASTO_SETUP_CODE) ? translator(language)("setupCodeMissing") : "", configuredSwitcherUrls(env), new URL(req.url).hostname, setupCode), language, siteKey ? turnstileCsp : authorized ? appCsp : undefined)
  }
  if (get && path === "/api/auth/session")
    return ok({ authenticated: !!authorized, setup_required: !owner, setup_code_required: setupCode, sso_enabled: false, sso_login_url: null })
  if (!authorized || !owner) return denied("unauthorized", 401)
  if (targetsAnotherAccount(req, path, db)) return denied("forbidden", 403)
  if (post && path === "/api/auth/verify-email/request") {
    if (!owner.email) return fail(t("saveEmail"))
    if (owner.verified) return ok({ ok: true })
    if (limited(db, "verifyRequests")) return fail(t("retryLater"), 429)
    const delivery = await issue(db, env, owner, "email_verification")
    return delivery === "failed" ? fail(t("deliveryFailed"), 502) : ok({ ok: true, delivery })
  }
  if (method === "PUT" && path === "/api/security/owner")
    return saveOwner(t, env, db, await body(), owner)
  if (post && path === "/api/logout") {
    if (signedIn) {
      const [id, expires] = token.split(".")
      const revoked = db.get<Revoked>("revoked") ?? {}
      for (const key in revoked) if (revoked[key] <= Date.now()) delete revoked[key]
      revoked[id] = Number(expires)
      db.put("revoked", revoked)
    }
    return ok({}, cookie(sessionName))
  }
  if (get && path === "/api/security") return ok({
    email: owner.email, verified: owner.verified, username: owner.username, github: github && { clientId: github.clientId, login: github.login }, access, apiKey: !!keyHash,
  })
  const provider = path.match(/^\/api\/security\/(github|access|apiKey)$/)?.[1]
  if (!provider) return
  if (method === "DELETE") {
    db.delete(provider)
    return ok()
  }
  if (post && provider === "apiKey") return newKey(db)
  if (method !== "PUT") return fail(t("method"), 405)
  const d = await body()
  if (provider === "github") {
    const clientId = text(d.clientId), login = text(d.login)
    const secret = text(d.secret) || (clientId === github?.clientId && github.secret)
    if (!clientId || !secret || !login) return fail(t("githubFields"))
    db.put(provider, { clientId, secret, login })
  } else if (provider === "access") {
    const domain = text(d.domain).toLowerCase(), aud = text(d.aud), email = text(d.email)
    if (!teamDomain.test(domain) || !aud || !email) return fail(t("accessFields"))
    db.put(provider, { domain, aud, email })
  } else return fail(t("method"), 405)
  return ok()
}
