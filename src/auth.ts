import { api_version } from "./system-context.ts"
import { html, loginPage } from "./ui.ts"
import { type Access, type Github, githubUser, teamDomain, verifyAccess } from "./providers.ts"

interface Owner {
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

async function saveOwner(db: SyncKvStorage, d: Record<string, unknown>, owner?: Owner) {
  if (owner && !await matches(owner, d.current)) return fail("Incorrect current password", 403)
  const username = text(d.username)
  const password = owner && (d.password === "" || d.password === undefined) ? d.current : d.password
  if (!username || typeof password !== "string" || password.length < 8)
    return fail("Enter a username and a password of at least 8 characters")
  const params = { salt: random(16), iterations: 100000 }
  const next = { ...params, username, signingKey: random(), hash: await derive(password, params) }
  // Another setup or rotation may have completed while deriving the password.
  if (db.get<Owner>("owner")?.signingKey !== owner?.signingKey) return fail("Owner changed", 409)
  db.put("owner", next)
  return ok({}, await session(next))
}

export async function gate(req: Request, db: SyncKvStorage, http = fetch): Promise<Response | undefined> {
  const { origin, pathname: path, searchParams } = new URL(req.url)
  const method = req.method
  const denied = (message: string, status: number) =>
    /^\/api\/(context\/system|worksheets)(\/|$)/.test(path)
      ? Response.json({ ok: false, api_version, error: { code: message.toLowerCase(), message } }, { status, headers: noStore })
      : fail(message, status)
  const get = method === "GET"
  const post = method === "POST"
  if (!get && req.headers.has("Origin") && req.headers.get("Origin") !== origin) return denied("Forbidden", 403)
  const read = (name: string) => req.headers.get("Cookie")?.split(/;\s*/).find(c => c.startsWith(name + "="))?.slice(name.length + 1) ?? ""
  const owner = db.get<Owner>("owner")
  const github = db.get<Github>("github")
  const access = db.get<Access>("access")
  const keyHash = db.get<string>("apiKey")
  const body = async () => (await req.json<Record<string, unknown>>().catch(() => null)) ?? {}
  if (post && path === "/api/setup") {
    if (owner) return fail("Setup already completed", 409)
    return saveOwner(db, await body())
  }
  if (post && path === "/api/login") {
    const d = await body()
    if (!owner || !await matches(owner, d.password) || text(d.username) !== owner.username)
      return fail("Incorrect credentials", 401)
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
        return new Response("GitHub sign-in denied", { status: 403, headers })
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
  if (get && path === "/") return new Response(authorized ? html : loginPage(!owner, !!github), {
    headers: { ...noStore, "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY" },
  })
  if (!authorized || !owner) return denied("Unauthorized", 401)
  if (method === "PUT" && path === "/api/security/owner")
    return saveOwner(db, await body(), owner)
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
    username: owner.username, github: github && { clientId: github.clientId, login: github.login }, access, apiKey: !!keyHash,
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
  if (method !== "PUT") return fail("Method not allowed", 405)
  const d = await body()
  if (provider === "github") {
    const clientId = text(d.clientId), login = text(d.login)
    const secret = text(d.secret) || (clientId === github?.clientId && github.secret)
    if (!clientId || !secret || !login) return fail("Enter GitHub client ID, secret and login")
    db.put(provider, { clientId, secret, login })
  } else if (provider === "access") {
    const domain = text(d.domain).toLowerCase(), aud = text(d.aud), email = text(d.email)
    if (!teamDomain.test(domain) || !aud || !email) return fail("Enter team.cloudflareaccess.com, AUD and email")
    db.put(provider, { domain, aud, email })
  } else return fail("Method not allowed", 405)
  return ok()
}
