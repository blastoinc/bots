import { storageConfig, type StorageEnv } from "../storage.ts"
import { builtin, type Settings } from "./storage.ts"

// ObjectStore already handles SigV4, integrity checks and R2 pointers.
export async function objects(env: Settings, bucket?: StorageEnv["R2_BUCKET"]): Promise<StorageEnv> {
  const backend = env.OBJECT_STORAGE_BACKEND || "local"
  if (backend === "s3" || backend === "r2") {
    const config = { ...env, STORAGE_BACKEND: backend, R2_BUCKET: bucket }
    storageConfig(config)
    return config
  }
  if (backend !== "local") throw Error("Unsupported OBJECT_STORAGE_BACKEND")
  const fs = await builtin("fs/promises")
  const root = env.OBJECT_STORAGE_PATH || "objects"
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  function path(key: string) {
    if (!/^[a-z]+\/[\da-f-]{36}$/.test(key)) throw Error("Invalid object key")
    return root + "/" + key.replace("/", "_")
  }
  const disk = {
    async put(key: string, bytes: Uint8Array) {
      await fs.writeFile(path(key), bytes, { flag: "wx", mode: 0o600 })
      return { key }
    },
    async get(key: string) {
      const bytes = new Uint8Array(await fs.readFile(path(key)))
      return { arrayBuffer: async () => bytes.buffer }
    },
  }
  return { OBJECT_STORAGE_BACKEND: "r2", STORAGE_BACKEND: "r2", R2_BUCKET: disk as unknown as R2Bucket }
}
