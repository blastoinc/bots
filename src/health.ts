import { invoke } from "./blasto-runtime.ts"
import { discover, previewRoute, trustFailure, type ActionContext } from "./trust.ts"
import { callCore, type Settings } from "./core-connection.ts"
import { backends, type StorageConfig } from "./storage.ts"

export const contract = {
  api_version: "1",
  capabilities: { storage: true, storage_backends: backends, snapshots: true, fleet_health: true, worker_recovery: true },
} as const

const statuses = ["healthy", "degraded", "unhealthy", "offline", "recovering"] as const
const stores = [...backends, "d1", "hyperdrive"] as const
type Status = typeof statuses[number]
type Store = typeof stores[number]
interface WorkerHealth {
  id: string
  status: Status
  storage_backend: Store | null
  last_context_sync_at: string | null
}
export interface Fleet {
  status: Status
  storage_backend: Store | null
  last_context_sync_at: string | null
  workers: WorkerHealth[]
}
interface Discovery {
  api_version: string
  capabilities: Record<string, boolean | string[]>
}
interface Recovery {
  ok: boolean
  worker_id: string
  status: Status
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function summary(row: Record<string, unknown>) {
  const time = row.last_context_sync_at ?? row.last_context_sync
  return {
    status: statuses.find(s => s === row.status) ?? "offline" as const,
    storage_backend: stores.find(s => s === row.storage_backend) ?? null,
    last_context_sync_at: typeof time === "string" && Number.isFinite(Date.parse(time)) ? time : null,
  }
}
export function normalizeFleet(value: unknown): Fleet {
  const root = record(value)
  const fleet = record(root.fleet ?? root.data ?? root)
  const workers = Array.isArray(fleet.workers) ? fleet.workers.flatMap(item => {
    const row = record(item)
    const id = row.id ?? row.worker_id
    return typeof id === "string" && /^[\w-][\w.-]*$/.test(id) ? [{ id, ...summary(row) }] : []
  }) : []
  const result = summary(fleet)
  if (!fleet.status && workers.length)
    result.status = invoke("fleet", JSON.stringify([...new Set(workers.map(w => w.status))])) as Status
  return { ...result, workers }
}

export function core(settings: Settings) {
  async function call(path: string, body?: unknown, method?: string) {
    const result = record(await callCore<unknown>(settings, path, body, 5000, method))
    if (result.ok === false || result.error) throw Error("Core request failed")
    return record(result.data ?? result)
  }
  return {
    async capabilities(): Promise<Discovery> {
      try {
        const result = await call("/api/capabilities")
        const capabilities: Discovery["capabilities"] = {}
        for (const [key, value] of Object.entries(record(result.capabilities)))
          if (typeof value === "boolean" || (Array.isArray(value) && value.every(x => typeof x === "string")))
            capabilities[key] = value
        return { api_version: String(result.api_version ?? "0"), capabilities }
      } catch {
        return { api_version: "0", capabilities: {} }
      }
    },
    async fleet(): Promise<Fleet> {
      try {
        return normalizeFleet(await call("/api/health/fleet"))
      } catch {
        return normalizeFleet(null)
      }
    },
    async recover(worker_id: string, context: ActionContext = { surface: "web" }, dryRun = false, approval_id?: string): Promise<Recovery | Record<string, unknown>> {
      if (!/^[\w-][\w.-]*$/.test(worker_id)) throw Error("Invalid worker ID")
      const path = "/api/workers/" + encodeURIComponent(worker_id) + "/recover"
      if (dryRun) return previewRoute(settings, "workers.recover", path, {}, context)
      try {
        const guard = await discover(settings) ? { ...context, risk_tier: "high_risk", approval_id } : {}
        const result = await call(path, guard)
        if (result.ok === true || result.status === "recovering")
          return { ok: true, worker_id, status: "recovering" }
      } catch (e) {
        const failure = trustFailure(e)
        if (failure) throw failure
      }
      return { ok: false, worker_id, status: "offline" }
    },
    async configureStorage(config: StorageConfig): Promise<{ ok: boolean }> {
      try {
        const result = await call("/api/storage/config", config, "PUT")
        return { ok: result.ok === true || result.backend === config.backend }
      } catch {
        return { ok: false }
      }
    },
  }
}
