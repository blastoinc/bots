import test from "node:test"
import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { register } from "node:module"
import { tmpdir } from "node:os"
import { server as available, emptyDatabase } from "./support/mysql.mjs"
import { licenseEnv, approval } from "./support/license.mjs"

// CI also runs this against the bundled server in the Docker image.
const bundle = process.env.SERVER_MODULE
if (!bundle) register("../scripts/loader.mjs", import.meta.url)
const { start } = await import(bundle ?? "../src/server.ts")

test("Node keeps its workspace in MySQL and restores it without the local file", { skip: !available && "Set MYSQL_TEST_URL" }, async t => {
  const root = await mkdtemp(tmpdir() + "/bots-")
  t.after(() => rm(root, { recursive: true, force: true }))
  const { fetch } = globalThis
  t.mock.method(globalThis, "fetch", (url, init) =>
    String(url).startsWith("https://admin.blasto.dev/") ? Promise.resolve(approval()) : fetch(url, init))
  const DATABASE_URL = await emptyDatabase(bundle ? "bots_bundle" : "bots_node")
  const account = { username: "owner", password: "a test password" }
  async function open(file) {
    const { server, stop } = await start({
      ...licenseEnv, PORT: "0", BLASTO_LOCAL_MODE: "true", BLASTO_INVITE_CODES: "invite", OBJECT_STORAGE_PATH: root + "/objects",
      STORAGE_BACKEND: "mysql", DATABASE_URL, SQLITE_PATH: root + "/" + file,
    })
    if (!server.listening) await once(server, "listening")
    const url = "http://127.0.0.1:" + server.address().port
    let cookie = ""
    const request = (path, body) => fetch(url + path, {
      method: body ? "POST" : "GET", body: body && JSON.stringify(body),
      headers: { Cookie: cookie, Origin: url, Connection: "close", "Content-Type": "application/json" },
    })
    return {
      request, stop,
      async signIn(path, body) {
        const res = await request(path, body)
        assert.equal(res.status, 200, await res.clone().text())
        cookie = res.headers.get("set-cookie").split(";")[0]
      },
      async status() { return (await (await request("/api/storage/config")).json()).database_status },
    }
  }

  const first = await open("first.sqlite")
  t.after(first.stop)
  await first.signIn("/api/setup", { ...account, invite_code: "invite" })
  assert.equal((await first.request("/api/bots", { name: "Archivist" })).status, 200)
  let status
  for (let i = 0; i < 100; i++) {
    status = await first.status()
    if (!status.pending_writes) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.deepEqual([status.active, status.pinned, status.pending_writes, status.error], ["mysql", true, 0, null])
  first.stop()

  const second = await open("second.sqlite")
  t.after(second.stop)
  await second.signIn("/api/login", account)
  const { bots, onboarding } = await (await second.request("/api/state")).json()
  assert.ok(bots.some(bot => bot.name === "Archivist"))
  assert.equal(onboarding.step, "url")
})
