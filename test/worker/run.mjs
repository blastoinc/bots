import test from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { emptyDatabase } from "../support/mysql.mjs"

test("workerd copies and restores through D1 and Hyperdrive bindings", { timeout: 180000 }, async t => {
  const state = await mkdtemp(tmpdir() + "/bots-worker-")
  const url = await emptyDatabase("bots_worker")
  const port = "8799"
  let log = ""
  const child = spawn("npx", ["--yes", "wrangler@4", "dev", "--config", "test/worker/wrangler.jsonc", "--port", port, "--persist-to", state], {
    detached: true, env: { ...process.env, CI: "true", CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: url },
  })
  child.stdout.on("data", data => { log += data })
  child.stderr.on("data", data => { log += data })
  t.after(async () => {
    try { process.kill(-child.pid, "SIGKILL") } catch { /* already stopped */ }
    await rm(state, { recursive: true, force: true })
  })
  while (!log.includes("Ready on")) {
    assert.equal(child.exitCode, null, log)
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  for (const provider of ["d1", "hyperdrive"]) {
    const call = async (instance, body) => {
      const res = await fetch(`http://127.0.0.1:${port}/${provider}-${instance}`, { method: "POST", body: JSON.stringify({ provider, ...body }) })
      const text = await res.text()
      assert.equal(res.status, 200, text + log)
      return JSON.parse(text)
    }
    const team = { name: "Équipo 😀", provider }
    for (const [instance, body] of [["first", { value: team }], ["second", { pinned: true }]]) {
      const result = await call(instance, body)
      assert.deepEqual([result.active, result.error, result.pending_writes], [provider, null, 0], JSON.stringify(result) + log)
      assert.deepEqual([result.team, result.binary, result.ready], [team, true, true])
    }
  }
})
