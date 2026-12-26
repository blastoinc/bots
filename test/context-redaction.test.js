import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { scrubContext } = await import("../src/context-redaction.ts")

// The same synthetic fixture runs in Blasto Core's Python and Cloudflare suites.
test("context scrubbing agrees with Core for company and personal data", () => {
  const vectors = JSON.parse(readFileSync(new URL("./support/context_redaction.json", import.meta.url)))
  for (const [kind, values] of Object.entries(vectors)) {
    for (const value of values) {
      assert.equal(scrubContext(value), kind === "secret" ? "[REDACTED]" : value)
      assert.equal(scrubContext(value, true), kind === "safe" ? value : "[REDACTED]")
    }
  }
})

test("context scrubbing removes Core credentials wherever they occur", () => {
  for (const sample of [
    "-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----",
    "-----BEGIN RSA PRIVATE KEY-----\nsecret\n-----END RSA PRIVATE KEY-----",
    "Bearer very-private", "basic ZXhhbXBsZQ==", "AKIA1234567890123456", "ASIA1234567890123456",
    "bt_" + "a".repeat(64), "sk-live-example123", "sk_live_example123", "rk_live_example", "rk_test_example",
    "ghp_example", "gho_example", "ghu_example", "ghs_example", "ghr_example", "github_pat_example",
    "xoxb-example", "xoxa-example", "xoxp-example", "xoxr-example", "xoxs-example", "AIzaexample",
    "eyJxyz.abc.signature", "api_key: abc", "API key = 'not a real key'", 'password="example value"',
    "passwd: example", "refresh-token=example", "credentials: abc", "secret_access_key: example",
    "authorization: Bearer example", "token: abc",
  ]) assert.equal(scrubContext("Before " + sample + " after"), "Before [REDACTED] after")
  assert.equal(scrubContext("note: -----BEGIN PRIVATE KEY-----\nunfinished"), "note: [REDACTED]")
  assert.equal(scrubContext('{"client_secret": "an example"}').includes("an example"), false)
  assert.equal(scrubContext("private_key: -----BEGIN EC PRIVATE KEY-----\nexample\n-----END EC PRIVATE KEY-----"), "[REDACTED]")
})

test("payment card checks cover 13 through 19 digits, separators and invalid checksums", () => {
  for (const number of ["4222222222222", "3782 822463 10005", "4111-1111-1111-1111", "4000000000000000006"])
    assert.equal(scrubContext("ID " + number), "ID [REDACTED]")
  for (const number of ["4111 1111 1111 1112", "123456789012", "00000000000000000000"])
    assert.equal(scrubContext(number), number)
})

test("context scrubbing covers SSNs, labeled accounts and one-time codes, and database credentials", () => {
  for (const sample of [
    "123-45-6789", "bank account number: 12345678", "account # 12345678", "routing number is 123456789",
    "routing_number=123456789", "ABA: 123456789", "TOTP 012345", "acct no. 12345678", "OTP: 012345", "one-time code 123456",
    "one time password: 123 456", "verification code is 123456", "2FA code: 1234",
    "postgres://user:pass@db.example/data", "mongodb+srv://user:p%40ss@cluster.example", "redis://:pass@cache",
  ]) assert.equal(scrubContext(sample), "[REDACTED]")
  assert.equal(scrubContext("postgres://user@db.example"), "postgres://user@db.example")
  const publicText = "Use postgres://db.example for project 123456. Count 123456789 tokens."
  assert.equal(scrubContext(publicText, true), publicText)
  assert.equal(scrubContext("OTP: 123456 and SSN 123-45-6789"), "[REDACTED] and SSN [REDACTED]")
})

test("contact information is screened for company context only", () => {
  for (const contact of ["test+tag@example.org", "+1 (202) 555-0100", "(202) 555-0100", "2025550100",
    "202.555.0100", "555-0100", "+44 20 7946 0999"]) {
    assert.equal(scrubContext(contact), contact)
    assert.equal(scrubContext(contact, true), "[REDACTED]")
  }
})
