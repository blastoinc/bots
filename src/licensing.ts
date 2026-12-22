export interface LicenseConfig {
  LICENSE_ED25519_PUBLIC_KEY?: string
  LICENSE_MANIFEST?: string
  LICENSE_RENEW_URL?: string
  LICENSE_OFFLINE_GRACE_HOURS?: string
  ADMIN_PUBLIC_URL?: string
  BLASTO_LOCAL_MODE?: string
  BLASTO_ADMIN_URL?: string
  BLASTO_LICENSE_KEY?: string
  BLASTO_LICENSE_SIGNING_SECRET?: string
  BLASTO_LICENSE_GRACE_HOURS?: string | number
}

const unlimited = {
  products: ["core", "vibe", "bots", "pulse"],
  max_users: 0, max_workers: 0, max_bots: 0, max_projects: 0, storage_gb: 0,
  shared_spaces: true, ai_features: true,
}
interface Claims {
  plan: string | null
  expires_at: string | null
  entitlements: typeof unlimited | null
  tenant_id?: string
  license_id?: string
  grace_until?: string | null
  status?: string
  valid?: boolean
  ok?: boolean
}
const empty = { plan: null, expires_at: null, entitlements: null }

// Project only public status fields. Admin's redemption response also contains the key.
function describe(mode: string, claims: Claims, grace_until = claims.grace_until ?? null) {
  const { plan, expires_at = null, entitlements, tenant_id, license_id } = claims
  const remaining = expires_at === null ? Infinity : Date.parse(expires_at) - Date.now()
  let status = claims.status ?? "active"
  if (status === "active" && (claims.valid === false || !plan || !entitlements)) status = "invalid"
  if (status === "active" && !(remaining > 0)) status = "expired"
  return {
    ok: true, api_version: "1", mode, valid: status === "active", status, plan,
    is_comped: plan === "free_comp", is_trial: plan === "trial",
    trial_days_remaining: plan === "trial" && Number.isFinite(remaining)
      ? Math.max(0, Math.ceil(remaining / 86400000)) : null,
    expires_at, entitlements, grace_until,
    ...(tenant_id && { tenant_id }), ...(license_id && { license_id }),
  }
}

const decode = (s: string) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0))

export async function verifyOffline(value: string, secret: string) {
  try {
    const match = /^BLASTO-([\w-]+)\.([\w-]{43})$/.exec(value)
    if (!match || !secret) return null
    const [, body, sig] = match
    const signature = decode(sig)
    if (btoa(String.fromCharCode(...signature)).slice(0, -1).replaceAll("+", "-").replaceAll("/", "_") !== sig) return null
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"])
    if (!await crypto.subtle.verify("HMAC", key, signature, encoder.encode(body))) return null
    return describe("offline", JSON.parse(new TextDecoder().decode(decode(body))))
  } catch {
    return null
  }
}

interface Cache {
  key: string
  url: string
  verified: number
  result: ReturnType<typeof describe>
}

export class Licensing {
  constructor(private db: Pick<SyncKvStorage, "get" | "put" | "delete">, private env: LicenseConfig) {}

  private get url() {
    return this.env.BLASTO_ADMIN_URL?.trim().replace(/\/+$/, "") || ""
  }

  private get key() {
    return this.env.BLASTO_LICENSE_KEY?.trim() || this.db.get<string>("license/key")
  }

  private async post<T>(action: string, data: object): Promise<T | { ok: false } | null> {
    try {
      const response = await fetch(this.url + "/api/licenses/" + action, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data), redirect: "error", signal: AbortSignal.timeout(8000),
      })
      if (response.status >= 500) return null
      if (!response.ok) return { ok: false }
      return await response.json<T>()
    } catch {
      return null
    }
  }

  private remember(key: string, result: Cache["result"]) {
    if (result.valid) this.db.put("license/cache", { key, url: this.url, verified: Date.now(), result })
    else this.db.delete("license/cache")
  }

  private async verify(key: string, activating = false) {
    if (!this.url) {
      const secret = this.env.BLASTO_LICENSE_SIGNING_SECRET
      if (!secret) return describe("offline", { ...empty, status: "unconfigured" })
      return await verifyOffline(key, secret) ?? describe("offline", empty)
    }
    const response = await this.post<Claims>("verify", { license_key: key })
    if (response) {
      const result = describe("online", response.ok !== false && typeof response.valid === "boolean" ? response : empty)
      if (key === this.key && (!activating || !result.valid)) this.remember(key, result)
      return result
    }
    // Only a previous positive Admin decision can grant grace. Never extend it on reads.
    const cached = this.db.get<Cache>("license/cache")
    if (!activating && cached?.key === key && cached.url === this.url) {
      const hours = Number(this.env.BLASTO_LICENSE_GRACE_HOURS ?? 168)
      const until = Math.min(cached.verified + hours * 3600000,
        cached.result.expires_at ? Date.parse(cached.result.expires_at) : Infinity)
      if (Number.isFinite(until) && until <= 8.64e15 && until > Date.now())
        return describe("grace", cached.result, new Date(until).toISOString())
    }
    return describe("online", { ...empty, status: "unavailable" })
  }

  async status() {
    const key = this.key
    return key ? this.verify(key) : describe("self_hosted", { plan: "self_hosted", expires_at: null, entitlements: unlimited })
  }

  private checkUnlocked() {
    if (this.env.BLASTO_LICENSE_KEY?.trim()) throw Error("License managed by BLASTO_LICENSE_KEY")
  }

  private save(key: string, result: Cache["result"]) {
    if (!result.valid) throw Error("License activation failed (" + result.status + ")")
    this.db.put("license/key", key)
    if (this.url) this.remember(key, result)
    else this.db.delete("license/cache")
    return result
  }

  async activate(key: string) {
    this.checkUnlocked()
    return this.save(key, await this.verify(key, true))
  }

  async redeem(code: string, email: string) {
    this.checkUnlocked()
    if (!this.url) throw Error("Set BLASTO_ADMIN_URL to redeem a code")
    const response = await this.post<{ ok: boolean, license_key: string, license?: Claims }>("redeem", { code, email })
    if (!response) throw Error("Blasto Admin unavailable")
    if (!response.ok || typeof response.license_key !== "string" || !response.license_key.trim())
      throw Error("Could not redeem code. Check your email address and code.")
    const key = response.license_key.trim()
    if (response.license?.valid === true) return this.save(key, describe("online", response.license))
    return this.activate(key)
  }
}

// Installation authorization is independent of workspace v1 activation and status.
interface Manifest {
  product: string
  nonce?: string
  status: string
  expires_at: string
  license_sha256: string
}
export async function verifyManifest(token: string, publicKey: string): Promise<Manifest | null> {
  try {
    if (!/^[\w-]+\.[\w-]{86}$/.test(token)) return null
    const [body, sig] = token.split(".")
    const key = await crypto.subtle.importKey("raw", decode(publicKey), "Ed25519", false, ["verify"])
    if (!await crypto.subtle.verify("Ed25519", key, decode(sig), new TextEncoder().encode(body))) return null
    return JSON.parse(new TextDecoder().decode(decode(body)))
  } catch { return null }
}

export class Installation {
  private pending?: Promise<boolean>
  constructor(private db: SyncKvStorage, private env: LicenseConfig) {}

  get admin() {
    const url = new URL(this.env.ADMIN_PUBLIC_URL || this.env.BLASTO_ADMIN_URL || "https://admin.blasto.dev")
    if (url.protocol !== "https:") throw Error("HTTPS required")
    return url.origin
  }

  allowed() {
    return this.pending ??= this.check().catch(() => false).finally(() => { this.pending = undefined })
  }

  private async check() {
    const key = this.env.BLASTO_LICENSE_KEY?.trim() || this.db.get<string>("license/key")
    const pub = this.env.LICENSE_ED25519_PUBLIC_KEY
    if (!key || !pub) return false
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")
    const cache = "license/installation"
    const nonce = crypto.randomUUID()
    let response: Response | undefined
    try {
      response = await fetch(this.admin + "/api/licenses/verify", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ license_key: key, product: "bots", nonce }),
      })
    } catch { /* only transport failures and 5xx qualify for grace */ }
    const valid = (m: Manifest | null, challenge?: string) => m?.product === "bots" &&
      m.nonce === challenge && m.license_sha256 === hash && m.status === "active" &&
      typeof m.expires_at === "string" && Date.parse(m.expires_at) > Date.now()
    if (!response || response.status >= 500) {
      const saved = this.db.get<{ token: string, at: number, nonce?: string, admin: string, expires: number }>(cache)
      const hours = Number(this.env.LICENSE_OFFLINE_GRACE_HOURS ?? 72)
      return !!saved && saved.admin === this.admin && saved.expires > Date.now() &&
        (saved.nonce !== undefined || saved.token === this.env.LICENSE_MANIFEST) && Number.isFinite(hours) && saved.at <= Date.now() &&
        Date.now() - saved.at < hours * 3600000 && valid(await verifyManifest(saved.token, pub), saved.nonce)
    }
    this.db.delete(cache)
    if (!response.ok) return false
    const data = await response.json<Partial<Claims> & { manifest?: string }>()
    const token = data.manifest ?? this.env.LICENSE_MANIFEST
    const challenge = data.manifest !== undefined ? nonce : undefined
    if (!token || data.ok === false || data.valid === false || (data.status && data.status !== "active")) return false
    if (!challenge && (data.valid !== true || data.status !== "active")) return false
    if (data.entitlements && !data.entitlements.products?.includes("bots")) return false
    const expires = data.expires_at == null ? 8.64e15 : Date.parse(data.expires_at)
    if (!(expires > Date.now()) || !valid(await verifyManifest(token, pub), challenge)) return false
    this.db.put(cache, { token, at: Date.now(), nonce: challenge, expires, admin: this.admin })
    return true
  }
}
