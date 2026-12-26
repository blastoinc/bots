import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { scrubBlocks, scrubMemory, scrubPrivateKeyRows } = await import("../src/context-redaction.ts")
const vectors = JSON.parse(readFileSync(new URL("./support/context_redaction.json", import.meta.url)))
const mask = "[REDACTED]"

test("preview, re-scrub and commit recognize the same synthetic secrets as export", () => {
  for (const value of [...vectors.secret, "xoxc-synthetic", "clientSecret: synthetic", "userPassword='example value'",
    "remember that my password is synthetic", "My SSN is 123-45-6789", "credit card: 4111 1111 1111 1111",
    "OpenAI API key is synthetic", "OTP: ABCDEF", "One-time code: EWXYZ",
    "AWS_SECRET_ACCESS_KEY=synthetic", 'dbPassword: "a \\"quoted\\" value"', "api_token=synthetic"]) {
    const only = scrubMemory(value)
    assert.equal(only.empty, true)
    assert.ok(only.content.includes(mask))
    assert.deepEqual(only.redactions, ["secret"])
    assert.deepEqual(scrubMemory(only.content), only)
    const mixed = scrubMemory("I prefer dark mode. " + value)
    assert.equal(mixed.content, "I prefer dark mode. " + only.content)
    assert.equal(mixed.empty, false)
    assert.deepEqual(scrubMemory(scrubBlocks("I prefer dark mode. " + value)), mixed)
  }
})

test("contact flags apply only to company previews and reveal no values in metadata", () => {
  for (const value of [...vectors.personal, ...vectors.safe]) {
    const clean = { content: value, redactions: [], contact: false, empty: false }
    assert.deepEqual(scrubMemory(value), clean)
    assert.deepEqual(scrubMemory(value, true), vectors.personal.includes(value)
      ? { content: mask, redactions: ["contact"], contact: true, empty: true } : clean)
  }
  assert.deepEqual(scrubMemory("Use UTC, alice@example.test, 202.555.0137 and token=synthetic", true),
    { content: "Use UTC, [REDACTED], [REDACTED] and [REDACTED]", redactions: ["secret", "contact"],
      contact: true, empty: false })
  assert.equal(scrubMemory("Call 020 7946 0123", true).content, "Call [REDACTED]")
})

test("mask complete blocks and assignments before splitting imported lines", () => {
  for (const block of [
    "-----BEGIN OPENSSH PRIVATE KEY-----\nkey material\n-----END OPENSSH PRIVATE KEY-----",
    "-----BEGIN PGP PRIVATE KEY BLOCK-----\nkey material\n-----END PGP PRIVATE KEY BLOCK-----",
    "password: 'multiple\nlines'", "token:\nsynthetic", "Authorization: Basic\nc3ludGhldGlj",
  ]) {
    const lines = scrubBlocks("I prefer tea\n" + block + "\nAlways use UTC").split("\n")
    assert.deepEqual(lines, ["I prefer tea", mask, "Always use UTC"])
    assert.equal(scrubMemory(lines[1]).empty, true)
  }
  assert.equal(scrubBlocks("-----BEGIN PRIVATE KEY-----\nunfinished\nmore"), mask)
})

test("private keys and quoted credentials spanning rows never leave selectable fragments", () => {
  const rows = [
    "Keep this. -----BEGIN RSA PRIVATE KEY-----",
    "synthetic material",
    "-----END RSA PRIVATE KEY----- Use UTC",
    'token: "one \\"unfinished\\"',
    'two" and password = \'three',
    "four' done",
    "-----BEGIN PRIVATE KEY-----whole-----END PRIVATE KEY-----",
    "Keep this too",
  ]
  assert.deepEqual(rows.map(scrubPrivateKeyRows()), [
    "Keep this. " + mask, mask, mask + " Use UTC", mask, mask + " and " + mask, mask + " done", mask, "Keep this too",
  ])
  const unfinished = scrubPrivateKeyRows()
  assert.equal(unfinished("-----BEGIN OPENSSH PRIVATE KEY-----"), mask)
  assert.equal(unfinished("unclosed material"), mask)
  assert.equal(scrubPrivateKeyRows()("unrelated import"), "unrelated import")
})
