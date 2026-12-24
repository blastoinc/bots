export interface LicenseConfig {
  // Optional Service Binding to Blasto Admin for Workers on the same Cloudflare account.
  ADMIN?: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> }
  LICENSE_ED25519_PUBLIC_KEY?: string
  LICENSE_TENANT_ID?: string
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
      const url = this.url + "/api/licenses/" + action
      const init: RequestInit = {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data), redirect: "error", signal: AbortSignal.timeout(8000),
      }
      const response = await (this.env.ADMIN ? this.env.ADMIN.fetch(url, init) : fetch(url, init))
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
export interface Manifest {
  instance_urls?: Record<string, string>
  tenant?: { instance_urls?: Record<string, string> }
  issuedAt: string
  nextCheckInAt: string
  expires_at: string | null
  access: "active" | "suspended_unpaid"
  state: "active" | "grace" | "suspended_unpaid" | "expired" | "revoked"
  license_id: string
  tenant_id: string
  plan: string
  entitlements: { products: string[] }
  offlineGraceHours: number
  renewUrl: string
}

function accessState(m: Manifest, now: number) {
  const due = Date.parse(m.nextCheckInAt)
  if (m.access !== "active" || (m.state !== "active" && m.state !== "grace") ||
      typeof m.issuedAt !== "string" || !(Date.parse(m.issuedAt) <= now) ||
      !(m.expires_at === null || (typeof m.expires_at === "string" && now < Date.parse(m.expires_at))) ||
      typeof m.nextCheckInAt !== "string" || !Number.isFinite(m.offlineGraceHours) ||
      m.offlineGraceHours < 0 || !(now < due + m.offlineGraceHours * 3600000)) return "suspended_unpaid"
  return now < due ? "active" : "grace"
}

export async function verifyManifest(token: string, publicKey: string): Promise<Manifest | null> {
  try {
    if (!/^[\w-]+\.[\w-]{86}$/.test(token)) return null
    const [body, sig] = token.split(".")
    if (!/[AQgw]$/.test(sig)) return null // Canonical padding bits for a 64-byte signature.
    const key = await crypto.subtle.importKey("spki", decode(publicKey), "Ed25519", false, ["verify"])
    if (!await crypto.subtle.verify("Ed25519", key, decode(sig), new TextEncoder().encode(body))) return null
    return JSON.parse(new TextDecoder().decode(decode(body)))
  } catch { return null }
}

export class Installation {
  renewUrl?: string
  private pending?: Promise<Manifest | false>
  constructor(private db: SyncKvStorage, private env: LicenseConfig) {}

  get admin() {
    const url = new URL(this.env.ADMIN_PUBLIC_URL || this.env.BLASTO_ADMIN_URL || "https://admin.blasto.dev")
    if (url.protocol !== "https:") throw Error("HTTPS required")
    return url.origin
  }

  async allowed() { return !!await this.authorize() }

  authorize() {
    return this.pending ??= this.check().catch(() => false as const).finally(() => { this.pending = undefined })
  }

  private async check(): Promise<Manifest | false> {
    this.renewUrl = undefined
    const key = this.env.BLASTO_LICENSE_KEY?.trim() || this.db.get<string>("license/key")
    const pub = this.env.LICENSE_ED25519_PUBLIC_KEY
    if (!key || !pub) return false
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")
    const cache = "license/installation"
    const tenant = this.env.LICENSE_TENANT_ID?.trim() || undefined
    const admin = this.admin
    let response: Response | undefined
    try {
      const url = admin + "/api/v1/licenses/checkin"
      const init: RequestInit = {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ license_key: key, tenant_id: tenant }),
      }
      response = await (this.env.ADMIN ? this.env.ADMIN.fetch(url, init) : fetch(url, init))
    } catch { /* only transport failures and 5xx qualify for grace */ }
    let token: string
    if (!response || response.status >= 500) {
      const saved = this.db.get<{ token: string, at: number, hash: string, admin: string }>(cache)
      const hours = Number(this.env.LICENSE_OFFLINE_GRACE_HOURS ?? 72)
      if (!saved || saved.admin !== admin || saved.hash !== hash || !Number.isFinite(hours) ||
          !(saved.at <= Date.now() && Date.now() < saved.at + hours * 3600000)) return false
      token = saved.token
    } else {
      // Even malformed denials invalidate prior approval.
      this.db.delete(cache)
      if (response.status !== 200 && response.status !== 402) return false
      const data = await response.json<{ signed?: string, ok?: boolean }>()
      if (typeof data.signed !== "string" || (response.status === 200 && data.ok !== true)) return false
      token = data.signed
    }
    const m = await verifyManifest(token, pub)
    if (!m || (tenant && m.tenant_id !== tenant)) return false
    const products = m.entitlements?.products
    if (!Array.isArray(products) || !(products.includes("bots") || products.includes("*"))) return false
    this.renewUrl = m.renewUrl
    const now = Date.now()
    if (response?.status === 402 || accessState(m, now) === "suspended_unpaid") return false
    if (response?.status === 200) this.db.put(cache, { token, at: now, hash, admin })
    return m
  }
}
