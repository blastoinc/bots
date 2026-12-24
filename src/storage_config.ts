import { rule } from "./blasto-runtime.ts"
import { validUrl } from "./onboarding.ts"

export const fields = {
  database: {
    durable_object: [],
    d1: ["binding", "database_id"],
    hyperdrive: ["binding", "hyperdrive_id", "connection_env"],
  },
  object_storage: {
    r2: ["binding", "bucket", "endpoint", "prefix"],
    s3: ["bucket", "region", "endpoint", "prefix", "access_key_env", "secret_key_env"],
    azure_blob: ["account", "container", "endpoint", "prefix", "credential_env"],
    gcs: ["bucket", "project_id", "endpoint", "prefix", "credential_env"],
    local: [],
  },
} as const

type Section = keyof typeof fields
type Provider<T extends Record<string, readonly string[]>> = {
  [P in keyof T]: { provider: P } & Partial<Record<T[P][number], string>>
}[keyof T]
export type StorageConfig = { [K in Section]: Provider<typeof fields[K]> }

export const defaultStorage: StorageConfig = {
  database: { provider: "durable_object" },
  object_storage: { provider: "r2", binding: "BUCKET" },
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export function validateStorage(input: unknown, current = defaultStorage) {
  const checks: { field: string; ok: boolean; message: string }[] = []
  function check(field: string, ok: boolean, message: string) {
    checks.push({ field, ok, message: ok ? "Valid" : message })
  }
  const sections: Section[] = ["database", "object_storage"]
  if (!record(input) || !Object.keys(input).length || Object.keys(input).some(k => !sections.some(s => s === k))) {
    check("config", false, "Expected database or object_storage settings")
    return { checks }
  }
  const config = { ...current }
  for (const section of sections) {
    if (!(section in input)) continue
    const data = input[section]
    const schema: Record<string, readonly string[]> = fields[section]
    if (!record(data) || typeof data.provider !== "string" || !Object.hasOwn(schema, data.provider)) {
      check(section + ".provider", false, "Unknown provider")
      continue
    }
    const names = schema[data.provider]
    check(section, Object.keys(data).every(k => k === "provider" || names.includes(k)), "Unsupported fields. Use credential environment names only.")
    const clean: Record<string, string> = { provider: data.provider }
    const text = (name: string) => typeof data[name] === "string" ? data[name].trim() : ""
    const facts = names.map(name => ({ name, value: text(name), url: validUrl(text(name)),
      state: data[name] === undefined ? "missing" : data[name] === "" ? "empty" : text(name) ? "text" : "blank" }))
    // The first item names the provider.
    const results = rule<{ name: string; message: string; keep: boolean }[]>("storage-fields",
      [{ name: "provider", value: data.provider, url: false, state: "text" }, ...facts])
    for (const { name, message, keep } of results) {
      check(section + "." + name, !message, message)
      if (keep) clean[name] = text(name)
    }
    Object.assign(config, { [section]: clean })
  }
  return { checks, config: checks.every(c => c.ok) ? config : undefined }
}
