import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

test("the BlastoSpec is complete and can be read", () => {
  const spec = JSON.parse(readFileSync(new URL("../spec/service.blastospec", import.meta.url), "utf8"))
  assert.equal(spec.service, "bots")
  assert.ok(spec.consumes.every(item => item.interface && item.fallback_behavior))
})
