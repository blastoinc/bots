import { signup, type SignupConfig } from "./signup.ts"
import { requestLanguage } from "./i18n/languages.ts"
import { translator } from "./i18n/messages.ts"
import { api_version } from "./system-context.ts"
import { address, send, type EmailConfig } from "./email.ts"
import { html, loginPage } from "./ui.ts"
import { type Access, type Github, githubUser, teamDomain, verifyAccess } from "./providers.ts"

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
const random = (size = 32) => hex(crypto.getRandomValues(new Uint8Array(size)).buffer)
const digest = async (value: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)))

function equal(a: string, b: string) {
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
function cookie(name: string, value = "", age = 0) {
  return name + "=" + value + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + age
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

const noStore = { "Cache-Control": "no-store" }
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

function limited(db: SyncKvStorage, key: string) {
  const now = Date.now()
  const recent = (db.get<number[]>(key) ?? []).filter(time => time > now - 15 * 60_000)
  if (recent.length >= 5) return true
  db.put(key, [...recent, now])
  return false
}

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

async function saveOwner(admin: ReturnType<typeof signup>, t: ReturnType<typeof translator>, env: EmailConfig, db: SyncKvStorage, d: Record<string, unknown>, owner?: Owner) {
  if (owner && !await matches(owner, d.current)) return fail(t("wrongPassword"), 403)
  const username = text(d.username)
  const password = owner && (d.password === "" || d.password === undefined) ? d.current : d.password
  if (!username || typeof password !== "string" || password.length < 8)
    return fail(t("credentials"))
  const params = { salt: random(16), iterations: 100000 }
  const email = d.email === undefined ? owner?.email : address(d.email)
  if (d.email && !email) return fail(t("invalidEmail"))
  if (!owner) {
    const rejection = await admin.redeem(d.invite_code ?? d.inviteCode, username, email)
    if (rejection) return rejection
  }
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

export async function gate(req: Request, db: SyncKvStorage, http = fetch, env: EmailConfig & SignupConfig = {}, defer?: (task: Promise<unknown>) => void): Promise<Response | undefined> {
  const { origin, pathname: path, searchParams } = new URL(req.url)
  const lang = requestLanguage(req, db, path === "/api/login" || path === "/api/setup")
  const t = translator(lang)
  const method = req.method
  const denied = (code: "forbidden" | "unauthorized", status: number) =>
    /^\/api\/(context\/system|worksheets)(\/|$)/.test(path)
      ? Response.json({ ok: false, api_version, error: { code, message: t(code) } }, { status, headers: noStore })
      : fail(t(code), status)
  const get = method === "GET"
  const post = method === "POST"
  const admin = signup(env, http, lang)
  if ((post || method === "OPTIONS") && (path === "/api/v1/waitlist" || path === "/api/waitlist"))
    return admin.waitlist(req)
  if (!get && req.headers.has("Origin") && req.headers.get("Origin") !== origin) return denied("forbidden", 403)
  const read = (name: string) => req.headers.get("Cookie")?.split(/;\s*/).find(c => c.startsWith(name + "="))?.slice(name.length + 1) ?? ""
  const owner = db.get<Owner>("owner")
  const github = db.get<Github>("github")
  const access = db.get<Access>("access")
  const keyHash = db.get<string>("apiKey")
  const body = async () => (await req.json<Record<string, unknown>>().catch(() => null)) ?? {}
  if (post && path === "/api/auth/forgot-password") {
    const email = address((await body()).email)
    const requestReset = async () => {
      if (!limited(db, "resetRequests") && email && owner?.verified && email === owner.email)
        await issue(db, env, owner, "password_reset")
    }
    if (defer) defer(requestReset())
    else await requestReset()
    return ok({ ok: true })
  }
  if (post && path === "/api/auth/reset-password")
    return confirm(t, db, env, "password_reset", await body())
  if (post && path === "/api/auth/verify-email/confirm")
    return confirm(t, db, env, "email_verification", await body())
  if (post && path === "/api/setup") {
    if (owner) return fail(t("configured"), 409)
    return saveOwner(admin, t, env, db, await body())
  }
  if (post && path === "/api/login") {
    const d = await body()
    if (!owner || !await matches(owner, d.password) || text(d.username) !== owner.username)
      return fail(t("incorrect"), 401)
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
          !await githubUser(github, code, callback, http).catch(() => false))
        return new Response(t("denied"), { status: 403, headers })
      headers.append("Set-Cookie", await session(owner))
      headers.set("Location", "/")
      return new Response(null, { status: 302, headers })
    }
  }

  const token = read(sessionName)
  const bearer = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1]
  const jwt = req.headers.get("Cf-Access-Jwt-Assertion") || read("CF_Authorization")
  const signedIn = owner && await validSession(db, owner, token)
  const authorized = owner && (signedIn || (keyHash && bearer && equal(await digest(bearer), keyHash))
    || (access && jwt && await verifyAccess(access, jwt, http)))
  if (get && path === "/") {
    const language = authorized ? lang : requestLanguage(req, db, true)
    return new Response(authorized ? html(language) : loginPage(!owner, !!github, language), {
      headers: { ...noStore, "Content-Language": language, "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" },
    })
  }
  if (!authorized || !owner) return denied("unauthorized", 401)
  if (post && path === "/api/auth/verify-email/request") {
    if (!owner.email) return fail(t("saveEmail"))
    if (owner.verified) return ok({ ok: true })
    if (limited(db, "verifyRequests")) return fail(t("retryLater"), 429)
    const delivery = await issue(db, env, owner, "email_verification")
    return delivery === "failed" ? fail(t("deliveryFailed"), 502) : ok({ ok: true, delivery })
  }
  if (method === "PUT" && path === "/api/security/owner")
    return saveOwner(admin, t, env, db, await body(), owner)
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
  if (post && provider === "apiKey") {
    const key = random()
    db.put(provider, await digest(key))
    return ok({ key })
  }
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
