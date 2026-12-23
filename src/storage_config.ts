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
    for (const name of names) {
      const value = data[name]
      const optional = ["endpoint", "prefix", "connection_env", "database_id", "hyperdrive_id"].includes(name) || (data.provider === "r2" && name === "bucket")
      if (optional && (value === undefined || value === "")) continue
      const key = section + "." + name
      if (typeof value !== "string" || !value.trim()) {
        check(key, false, "Required text")
        continue
      }
      const text = value.trim()
      if (name === "binding" || name.endsWith("_env"))
        check(key, /^[A-Za-z_][A-Za-z0-9_]*$/.test(text), "Expected a binding or environment variable name")
      else if (name === "endpoint") check(key, validUrl(text), "Use an HTTP(S) URL without credentials, query or fragment")
      else check(key, (name === "prefix" ? /^[\w./-]+$/ : /^[\w.-]+$/).test(text), "Invalid storage identifier")
      clean[name] = text
    }
    Object.assign(config, { [section]: clean })
  }
  return { checks, config: checks.every(c => c.ok) ? config : undefined }
}
