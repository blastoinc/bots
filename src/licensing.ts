import { decide, rule } from "./blasto-runtime.ts"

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
  const remaining = expires_at === null ? 0 : Date.parse(expires_at) - Date.now()
  const products = Array.isArray(entitlements?.products) ? entitlements.products.filter(p => typeof p === "string") : []
  const { trial_days, status, valid, is_comped, is_free, is_trial, bots_entitled, evaluation_available } = rule<{
    status: string, valid: boolean, is_comped: boolean, is_free: boolean, is_trial: boolean,
    bots_entitled: boolean, evaluation_available: boolean, trial_days: number
  }>("license-status", {
    status: String(claims.status ?? "active"), refused: claims.valid === false, has_terms: !!plan && !!entitlements,
    plan: String(plan ?? ""), expiry: expires_at === null ? "none" : Number.isFinite(remaining) ? "time" : "invalid",
    remaining_ms: Number.isFinite(remaining) ? remaining : 0, products,
  })
  return {
    ok: true, api_version: "1", mode, valid, status, plan, is_comped, is_free, is_trial,
    bots_entitled, evaluation_available,
    trial_days_remaining: trial_days < 0 ? null : trial_days,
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
      const expiry = cached.result.expires_at ? Date.parse(cached.result.expires_at) : null
      const until = Number.isFinite(hours) && !Number.isNaN(expiry) ? Number(decide("license-grace", {
        verified: cached.verified, hours, has_expiry: expiry !== null, expiry: expiry ?? 0, now: Date.now(),
      })) : 0
      if (until)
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

type Access = "active" | "grace" | "evaluate" | "suspended_unpaid" | "other"
function accessState(m: Manifest, now: number, same_tenant: boolean, payment_required: boolean) {
  const time = (value: unknown) => typeof value === "string" ? Date.parse(value) : NaN
  const known = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n)
  const issued = time(m.issuedAt), expiry = time(m.expires_at), due = time(m.nextCheckInAt)
  const products: unknown = m.entitlements?.products
  return decide("license-access", {
    same_tenant, payment_required, access: String(m.access), state: String(m.state),
    products: Array.isArray(products) ? products.filter(p => typeof p === "string") : [],
    has_issued: known(issued), issued: issued || 0, unlimited: m.expires_at === null,
    has_expiry: known(expiry), expiry: expiry || 0, has_due: known(due), due: due || 0,
    has_grace: known(m.offlineGraceHours), grace_hours: known(m.offlineGraceHours) ? m.offlineGraceHours : 0, now,
  }) as Access
}

export type InstallationGate =
  | { kind: "allow" | "evaluate", manifest: Manifest }
  | { kind: "deny" | "unavailable" }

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
  private pending?: Promise<Manifest | false | null>
  constructor(private db: SyncKvStorage, private env: LicenseConfig) {}

  get admin() {
    const url = new URL(this.env.ADMIN_PUBLIC_URL || this.env.BLASTO_ADMIN_URL || "https://admin.blasto.dev")
    if (url.protocol !== "https:") throw Error("HTTPS required")
    return url.origin
  }

  async allowed() { return (await this.inspect()).kind === "allow" }

  inspect() {
    return this.pendingGate ??= this.check().catch(() => ({ kind: "unavailable" } as const)).finally(() => { this.pendingGate = undefined })
  }

  authorize() {
    return this.pending ??= this.inspect().then(gate =>
      gate.kind === "allow" ? gate.manifest : gate.kind === "unavailable" ? null : false,
    ).finally(() => { this.pending = undefined })
  }

  private pendingGate?: Promise<InstallationGate>

  private async check(): Promise<InstallationGate> {
    this.renewUrl = undefined
    const key = this.env.BLASTO_LICENSE_KEY?.trim() || this.db.get<string>("license/key")
    const pub = this.env.LICENSE_ED25519_PUBLIC_KEY
    if (!key || !pub) return { kind: "deny" }
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")
    const cache = "license/installation"
    const tenant = this.env.LICENSE_TENANT_ID?.trim() || undefined
    let admin: string
    try { admin = this.admin } catch { return { kind: "deny" } }
    const saved = this.db.get<{ token: string, at: number, hash: string, admin: string }>(cache)
    const prior = saved && await verifyManifest(saved.token, pub)
    const cached = (operation: "license-fresh" | "license-offline") => {
      if (!prior || !saved || !Number.isFinite(saved.at)) return null
      const now = Date.now()
      const access = accessState(prior, now, !tenant || prior.tenant_id === tenant, false)
      if (access === "other" || access === "suspended_unpaid") return null
      const hours = Number(this.env.LICENSE_OFFLINE_GRACE_HOURS ?? 72)
      return decide(operation, {
        same_key: saved.hash === hash, same_admin: saved.admin === admin, saved_at: saved.at,
        hours: Number.isFinite(hours) ? hours : 0, now, access,
      }) === "allow" ? { manifest: prior, access } : null
    }
    const granted = (manifest: Manifest, access: Access): InstallationGate => {
      this.renewUrl = manifest.renewUrl
      return access === "evaluate" ? { kind: "evaluate", manifest } : { kind: "allow", manifest }
    }
    const fresh = cached("license-fresh")
    if (fresh) return granted(fresh.manifest, fresh.access)

    let response: Response | undefined
    try {
      const url = admin + "/api/v1/licenses/checkin"
      const init: RequestInit = {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ license_key: key, tenant_id: tenant }),
      }
      response = await (this.env.ADMIN ? this.env.ADMIN.fetch(url, init) : fetch(url, init))
    } catch { /* transport failure */ }
    const data = await response?.json<{ signed?: string }>().catch(() => null)
    const token = data?.signed
    const m = typeof token === "string" ? await verifyManifest(token, pub) : null
    const action = decide("license-response", {
      status: response?.status ?? 0, verified: !!m,
    })
    if (action === "offline") {
      const offline = cached("license-offline")
      return offline ? granted(offline.manifest, offline.access) : { kind: "unavailable" }
    }

    const now = Date.now()
    const access = m && accessState(m, now, !tenant || m.tenant_id === tenant, action === "deny")
    if (m && access !== "other") this.renewUrl = m.renewUrl
    if (!m || !access || access === "other" || access === "suspended_unpaid") {
      this.db.delete(cache)
      return { kind: "deny" }
    }
    this.db.put(cache, { token, at: now, hash, admin })
    return granted(m, access)
  }
}
