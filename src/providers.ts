import { decide } from "./blasto-runtime.ts"

export interface Github {
  clientId: string
  secret: string
  login: string
}
export interface Access {
  domain: string
  aud: string
  email: string
}

export async function githubUser(config: Github, code: string, callback: string, http: typeof fetch) {
  const response = await http("https://github.com/login/oauth/access_token", {
    method: "POST", redirect: "manual", headers: { Accept: "application/json" },
    body: new URLSearchParams({
      client_id: config.clientId, client_secret: config.secret, code, redirect_uri: callback,
    }),
  })
  if (!response.ok) return false
  const { access_token } = await response.json<{ access_token?: string }>()
  if (!access_token) return false
  const user = await http("https://api.github.com/user", {
    redirect: "manual", headers: { Authorization: "Bearer " + access_token, "User-Agent": "blasto-bots" },
  })
  return user.ok && (await user.json<{ login: string }>()).login.toLowerCase() === config.login.toLowerCase()
}

export const teamDomain = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/
type Key = JsonWebKey & { kid: string }
let cache: { issuer: string; until: number; keys: Key[] } | undefined

export function decode(part: string) {
  return Uint8Array.from(atob(part.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0))
}
export const parse = (part: string) => JSON.parse(new TextDecoder().decode(decode(part)))

export async function verifyAccess(config: Access, jwt: string, http: typeof fetch) {
  try {
    const [header, payload, signature, extra] = jwt.split(".")
    if (extra !== undefined || !signature || !teamDomain.test(config.domain)) return false
    const { alg, kid } = parse(header)
    const { iss, aud, exp, nbf, email } = parse(payload)
    const issuer = "https://" + config.domain
    const now = Date.now() / 1000
    const accepted = decide("access-claims", {
      algorithm: String(alg), has_key: !!kid, issuer_ok: iss === issuer,
      audience_ok: Array.isArray(aud) ? aud.includes(config.aud) : aud === config.aud,
      has_expiry: Number.isFinite(exp), expiry: Number.isFinite(exp) ? exp : 0,
      not_before: nbf === undefined ? "missing" : Number.isFinite(nbf) ? "time" : "invalid", starts: Number.isFinite(nbf) ? nbf : 0,
      email_ok: email.toLowerCase() === config.email.toLowerCase(), now,
    })
    if (accepted !== "yes") return false

    if (!cache || cache.issuer !== issuer || cache.until <= now) {
      const response = await http(issuer + "/cdn-cgi/access/certs", { redirect: "manual" })
      if (!response.ok) return false
      const { keys } = await response.json<{ keys: Key[] }>()
      cache = { issuer, keys, until: now + 300 }
    }
    const jwk = cache.keys.find(k => k.kid === kid && k.kty === "RSA")
    if (!jwk) return false
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
    const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"])
    return await crypto.subtle.verify(algorithm, key, decode(signature), new TextEncoder().encode(header + "." + payload))
  } catch {
    return false
  }
}
