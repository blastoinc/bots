import test from "node:test"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"

const script = fileURLToPath(new URL("../scripts/page-weight.mjs", import.meta.url))
const weigh = (...limits) => new Promise(resolve => execFile(process.execPath, [script, ...limits], (error, output) => resolve({ code: error?.code ?? 0, output })))

test("the page weight counts every file of the page and fails above either limit", async () => {
  const { code, output } = await weigh()
  assert.equal(code, 0, output)
  for (const name of ["page", "/bots.css", "/bots.js", "/bots.en.js", "/bots.es.js", "/blasto-ui.css", "/blasto-ui.js", "/fonts/geist.woff2"])
    assert.match(output, new RegExp("[1-9][\\d.]* KB " + name.replaceAll(".", "\\.")), name)
  assert.deepEqual((await Promise.all([weigh("100"), weigh("185", "1")])).map(result => result.code), [1, 1])
})
