export const backends = ["durable_object", "r2", "s3", "azure_blob", "gcs"] as const
export type Backend = typeof backends[number]
export interface StorageConfig {
  backend: Backend
}
export interface StorageEnv {
  STORAGE_BACKEND?: string
  OBJECT_STORAGE_BACKEND?: string
  R2_BUCKET?: Pick<R2Bucket, "put" | "get">
  S3_ENDPOINT?: string
  S3_BUCKET?: string
  S3_REGION?: string
  S3_PREFIX?: string
  S3_ACCESS_KEY_ID?: string
  S3_SECRET_ACCESS_KEY?: string
  AZURE_STORAGE_ACCOUNT?: string
  AZURE_STORAGE_CONTAINER?: string
  AZURE_STORAGE_ENDPOINT?: string
  AZURE_STORAGE_PREFIX?: string
  AZURE_STORAGE_SAS_TOKEN?: string
  AZURE_STORAGE_KEY?: string
  GCS_BUCKET?: string
  GCS_PROJECT_ID?: string
  GCS_ENDPOINT?: string
  GCS_PREFIX?: string
  GCS_HMAC_ACCESS_KEY?: string
  GCS_HMAC_SECRET?: string
  GCS_SERVICE_ACCOUNT_JSON?: string
}
export interface Pointer {
  object_key: string
  r2_key: string
  storage_backend: Backend
  sha256: string
  size_bytes: number
  content_type: string
  created_at: string
}

export function storageConfig(env: StorageEnv, backend?: unknown): StorageConfig {
  const legacy = env.STORAGE_BACKEND === "cloudflare" ? undefined : env.STORAGE_BACKEND
  if (backend === undefined) backend = env.OBJECT_STORAGE_BACKEND || legacy || (env.R2_BUCKET ? "r2" : "durable_object")
  if (!backends.some(b => b === backend)) throw Error("Invalid storage backend")
  const config = { backend: backend as Backend }
  if (backend === "durable_object") return config
  if (backend === "r2") {
    if (!env.R2_BUCKET) throw Error("Missing R2_BUCKET")
    return config
  }
  const { endpoint, bucket, prefix } = destination(env, config.backend)
  if (!endpoint || !/^https:\/\/[\w.-]+(:\d+)?(\/[\w.-]+)*\/?$/.test(endpoint) ||
      !bucket || !/^[\w-][\w.-]*$/.test(bucket) || !/^[\w./-]*$/.test(prefix) ||
      (endpoint + "/" + prefix).split("/").some(p => p === "." || p === ".."))
    throw Error("Invalid storage endpoint, bucket, container or prefix")
  if (backend === "s3" && !(env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY))
    throw Error("Missing S3 credentials")
  if (backend === "azure_blob" && !(env.AZURE_STORAGE_ACCOUNT && (env.AZURE_STORAGE_SAS_TOKEN || env.AZURE_STORAGE_KEY)))
    throw Error("Missing Azure account or credentials")
  if (backend === "gcs" && !(env.GCS_HMAC_ACCESS_KEY && env.GCS_HMAC_SECRET)) account(env)
  return config
}

function destination(e: StorageEnv, b: Backend) {
  if (b === "gcs") return { endpoint: e.GCS_ENDPOINT || "https://storage.googleapis.com", bucket: e.GCS_BUCKET, prefix: e.GCS_PREFIX || "" }
  if (b === "azure_blob") return {
    endpoint: e.AZURE_STORAGE_ENDPOINT || "https://" + e.AZURE_STORAGE_ACCOUNT + ".blob.core.windows.net",
    bucket: e.AZURE_STORAGE_CONTAINER, prefix: e.AZURE_STORAGE_PREFIX || "",
  }
  return { endpoint: e.S3_ENDPOINT, bucket: e.S3_BUCKET, prefix: e.S3_PREFIX || "" }
}

const encode = (s: string) => new TextEncoder().encode(s)
const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data), n => n.toString(16).padStart(2, "0")).join("")
const hash = async (data: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", data))
const decode = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
const base64 = (data: ArrayBufferLike) => btoa(String.fromCharCode(...new Uint8Array(data)))

async function hmac(secret: Uint8Array, value: string) {
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return crypto.subtle.sign("HMAC", key, encode(value))
}

// The XML APIs share V4 canonicalization. Object paths contain only unreserved characters and slashes.
async function signV4(e: StorageEnv, google: boolean, url: URL, method: string, headers: Headers, digest: string) {
  const date = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "")
  const prefix = google ? "x-goog-" : "x-amz-"
  const algorithm = google ? "GOOG4-HMAC-SHA256" : "AWS4-HMAC-SHA256"
  const id = google ? e.GCS_HMAC_ACCESS_KEY : e.S3_ACCESS_KEY_ID
  const scope = [date.slice(0, 8), google ? "auto" : e.S3_REGION || "us-east-1",
    google ? "storage" : "s3", google ? "goog4_request" : "aws4_request"]
  headers.set(prefix + "date", date)
  headers.set(prefix + "content-sha256", digest)
  const names = ["host", prefix + "content-sha256", prefix + "date"]
  const signed = names.join(";")
  const canonical = names.map(n => n + ":" + (n === "host" ? url.host : headers.get(n)) + "\n").join("")
  const request = [method, url.pathname, "", canonical, signed, digest].join("\n")
  const message = [algorithm, date, scope.join("/"), await hash(encode(request))].join("\n")
  let key = encode(google ? "GOOG4" + e.GCS_HMAC_SECRET : "AWS4" + e.S3_SECRET_ACCESS_KEY)
  for (const part of scope) key = new Uint8Array(await hmac(key, part))
  headers.set("Authorization", algorithm + " Credential=" + id + "/" + scope.join("/") +
    ", SignedHeaders=" + signed + ", Signature=" + hex(await hmac(key, message)))
}

function account(e: StorageEnv) {
  try {
    const a = JSON.parse(e.GCS_SERVICE_ACCOUNT_JSON || "")
    if (typeof a.client_email === "string" && typeof a.private_key === "string" && a.private_key.includes("BEGIN PRIVATE KEY"))
      return { email: a.client_email as string, key: a.private_key as string }
  } catch {}
  throw Error("Missing or invalid GCS credentials")
}

async function googleToken(e: StorageEnv, http: typeof fetch) {
  const a = account(e)
  const now = Math.floor(Date.now() / 1000)
  const audience = "https://oauth2.googleapis.com/token"
  const jwt = (data: ArrayBufferLike) => base64(data).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_")
  const part = (value: unknown) => jwt(encode(JSON.stringify(value)).buffer)
  const message = part({ alg: "RS256", typ: "JWT" }) + "." + part({
    iss: a.email, scope: "https://www.googleapis.com/auth/devstorage.read_write", aud: audience, iat: now, exp: now + 3600,
  })
  const key = await crypto.subtle.importKey("pkcs8", decode(a.key.replace(/-----[^-]+-----|\s/g, "")),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"])
  const assertion = message + "." + jwt(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encode(message)))
  const res = await http(audience, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  })
  const token = res.ok && (await res.json<{ access_token?: string }>()).access_token
  if (!token) throw Error("GCS authentication failed")
  return token
}

async function remote(e: StorageEnv, p: Pointer, http: typeof fetch, body?: Uint8Array) {
  const b = p.storage_backend
  const { endpoint, bucket } = destination(e, b)
  const url = new URL(endpoint!.replace(/\/$/, "") + "/" + bucket + "/" + p.object_key)
  const method = body ? "PUT" : "GET"
  const headers = new Headers()
  if (body) headers.set("Content-Type", p.content_type)
  if (b === "azure_blob") {
    if (body) headers.set("x-ms-blob-type", "BlockBlob")
    headers.set("x-ms-version", "2023-11-03")
    if (e.AZURE_STORAGE_SAS_TOKEN) url.search = e.AZURE_STORAGE_SAS_TOKEN
    else {
      headers.set("x-ms-date", new Date().toUTCString())
      const canonical = Array.from(headers).filter(([k]) => k.startsWith("x-ms-")).sort().map(([k,v]) => k + ":" + v + "\n").join("")
      const fields = [method, "", "", body?.length || "", "", headers.get("Content-Type") || "", "", "", "", "", "", ""]
      const message = fields.join("\n") + "\n" + canonical + "/" + e.AZURE_STORAGE_ACCOUNT + url.pathname
      headers.set("Authorization", "SharedKey " + e.AZURE_STORAGE_ACCOUNT + ":" + base64(await hmac(decode(e.AZURE_STORAGE_KEY!), message)))
    }
  } else if (b === "gcs" && !(e.GCS_HMAC_ACCESS_KEY && e.GCS_HMAC_SECRET))
    headers.set("Authorization", "Bearer " + await googleToken(e, http))
  else await signV4(e, b === "gcs", url, method, headers, body ? p.sha256 : await hash(encode("")))
  const res = await http(url, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw Error("Storage request failed")
  return new Uint8Array(await res.arrayBuffer())
}

export class ObjectStore {
  constructor(private db: SyncKvStorage, private env: StorageEnv, private http = fetch) {}

  config() {
    return storageConfig(this.env, this.db.get<StorageConfig>("storage")?.backend)
  }

  async put(kind: "icon" | "attachment" | "export" | "snapshot", data: Uint8Array, content_type: string) {
    const { backend } = this.config()
    const prefix = backend === "r2" || backend === "durable_object" ? "" : destination(this.env, backend).prefix
    const key = [prefix, kind, crypto.randomUUID()].filter(Boolean).join("/").replace(/\/+/g, "/").replace(/^\//, "")
    const pointer: Pointer = {
      object_key: key, r2_key: key, storage_backend: backend, sha256: await hash(data),
      size_bytes: data.length, content_type, created_at: new Date().toISOString(),
    }
    try {
      if (backend === "durable_object") {
        for (let i = 0; i < data.length; i += 100000) this.db.put(key + "/" + i, data.slice(i, i + 100000))
      } else if (backend === "r2") {
        if (!await this.env.R2_BUCKET!.put(key, data, { httpMetadata: { contentType: content_type } })) throw Error()
      } else await remote(this.env, pointer, this.http, data)
    } catch {
      throw Error("Could not write to " + backend)
    }
    return pointer
  }

  async get(p: Pointer) {
    const { storage_backend: backend, object_key: key } = p
    storageConfig(this.env, backend)
    try {
      let data: Uint8Array
      if (backend === "durable_object") {
        // Objects are stored in chunks. A single value under the plain key is an older format.
        const whole = this.db.get<Uint8Array>(key)
        data = whole ? new Uint8Array(whole) : new Uint8Array(p.size_bytes)
        for (let i = 0; !whole && i < data.length; i += 100000) data.set(this.db.get<Uint8Array>(key + "/" + i)!, i)
      } else if (backend === "r2") data = new Uint8Array(await (await this.env.R2_BUCKET!.get(key))!.arrayBuffer())
      else data = await remote(this.env, p, this.http)
      if (data.length === p.size_bytes && await hash(data) === p.sha256) return data
    } catch {}
    throw Error("Could not read or verify object from " + backend)
  }
}
