import { rule } from "./blasto-runtime.ts"
import { type Core, type Raw, missingRoute } from "./core-client.ts"

export interface Worker {
  id: string
  name: string
  status: "online" | "busy" | "offline"
  disk_free_gb: number | null
  disk_total_gb: number | null
  disk_free_pct: number | null
  low_disk: boolean
  ram_free_gb: number | null
  ram_total_gb: number | null
  cpu_count: number | null
  load_avg: number[]
  uptime_s: number | null
  os: string
  arch: string
  toolchains: string[]
  capabilities: string[]
  active_workspaces: number
  active_browser_sessions: number
}

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)
const count = (value: unknown) => (Array.isArray(value) ? value.length : (num(value) ?? 0))

function gigabytes(t: Raw, key: string) {
  const mb = num(t[key + "_mb"])
  const bytes = num(t[key + "_bytes"])
  return num(t[key + "_gb"]) ?? (mb !== null ? mb / 1024 : bytes !== null ? bytes / 1024 ** 3 : null)
}
// Accepts ["node"], { node: true } and { node: "22.1.0" }.
function names(value: unknown, versions = false) {
  if (Array.isArray(value)) return value.map(String)
  return Object.entries(value && typeof value === "object" ? value : {})
    .filter(([, v]) => v)
    .map(([k, v]) => (versions && typeof v === "string" ? k + " " + v : k))
}

export function normalizeWorker(raw: Raw): Worker {
  const t: Raw = { ...raw.telemetry, ...raw.system, ...raw }
  const { status, low_disk, disk_free, disk_total, disk_pct, ram_free, ram_total } = rule<
    Record<"disk_free" | "disk_total" | "disk_pct" | "ram_free" | "ram_total", number | null> & Pick<Worker, "status" | "low_disk">
  >("worker", {
    status: String(t.status ?? ""), disk_free: gigabytes(t, "disk_free"), disk_total: gigabytes(t, "disk_total"),
    disk_pct: num(t.disk_free_pct), ram_free: gigabytes(t, "ram_free"), ram_total: gigabytes(t, "ram_total"),
  })
  const load = Array.isArray(t.load_avg) ? t.load_avg : [t.load_avg]
  return {
    id: String(t.id ?? t.name ?? "unknown"),
    name: String(t.name ?? t.id ?? "Unknown worker"),
    status,
    disk_free_gb: disk_free,
    disk_total_gb: disk_total,
    disk_free_pct: disk_pct,
    low_disk,
    ram_free_gb: ram_free,
    ram_total_gb: ram_total,
    cpu_count: num(t.cpu_count),
    load_avg: load.filter((n) => num(n) !== null),
    uptime_s: num(t.uptime_s),
    os: String(t.os ?? ""),
    arch: String(t.arch ?? ""),
    toolchains: names(t.toolchains, true),
    capabilities: names(t.capabilities ?? t.features),
    active_workspaces: count(t.active_workspaces),
    active_browser_sessions: count(t.active_browser_sessions),
  }
}

export async function fleet(core: Core) {
  let message = core ? "No workers have registered yet." : "Connect Blasto Core in Settings to see workers."
  const raw = await core?.workers().catch((e) => {
    if (!missingRoute(e)) throw e
    message = "This Blasto Core version does not report workers."
    return []
  })
  const workers = (raw ?? []).map(normalizeWorker)
  const total = (test: (w: Worker) => boolean) => workers.filter(test).length
  return {
    core_connected: !!core,
    workers,
    summary: {
      total_workers: workers.length,
      online: total((w) => w.status !== "offline"), // Busy workers are online too.
      browser_capable: total((w) => w.capabilities.includes("browser")),
      low_disk_warnings: total((w) => w.low_disk),
    },
    message: workers.length ? "" : message,
  }
}
