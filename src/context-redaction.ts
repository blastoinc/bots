import { decide } from "./blasto-runtime.ts"

// Keep the credential patterns in sync with Blasto Core's blasto_node/redaction.py.
const mask = "[REDACTED]"
const key = /(?:api[ _-]?key|access[ _-]?key(?:[ _-]?id)?|secret(?:[ _-]?(?:access[ _-]?)?key)?|password|passwd|passphrase|pwd|authorization|private[ _-]?key|credentials?|token|t?otp|passcode|one[ _-]?time[ _-]?code)/
const assignment = /(?:\b[\w-]{0,64}|_)/.source + key.source + /["']?(?:\s*[:=]\s*|\s+is\s+)/.source
const block = new RegExp(
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/.source +
  "|" + assignment + /(?:"(?:[^"\\]|\\[\s\S])*\\?("|$)|'(?:[^'\\]|\\[\s\S])*\\?('|$))/.source, "gi")
const secret = new RegExp(
  /\b(?:Bearer|Basic)\s+[\w.+/=-]+|(?:AKIA|ASIA)[A-Z0-9]{16,}/.source +
  /|bt_[a-f0-9-]{64,}|(?<![a-z0-9])(?:sk[-_]|rk_(?:live|test)_|gh[pousr]_|github_pat_|xox[a-z]-|AIza)[\w-]{4,}/.source +
  /|eyJ[\w-]+\.[\w-]+\.[\w-]+/.source +
  "|" + assignment + /(?:(?:Bearer|Basic)\s+)?[^\s,;&}]+/.source, "gi")

const connection = /\b[a-z][a-z\d+.-]{0,31}:\/\/[^\s/:@]*:[^\s/@]+@[^\s"'<>;,]*/gi
const ssn = /(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/g
const sensitiveNumber = new RegExp(
  /(?:\b|_)(?:(?:bank[\s_-]*)?(?:account|acct|routing)|bank|aba)/.source +
  /(?:[\s_-]*(?:number|num|no))?\b\.?["']?(?:\s*(?:is\b|[#:=-]+))?\s*["']?\d(?:[ -]?\d){3,}/.source +
  /|(?:\b|_)(?:otp|totp|2fa|mfa|passcode|one[\s_-]*time|verification|authentication|security|login)/.source +
  /(?:[\s_-]*(?:code|passcode|password|pin))?\b["']?(?:\s*(?:is\b|[#:=-]+))?\s*["']?/.source +
  /(?:\d(?:[ -]?\d){3,}\b|(?=[a-z-]*\d)[a-z\d-]{4,12}\b)/.source, "gi")
// Skip numeric fragments of UUIDs and alphanumeric identifiers.
const card = /(?<!\w)(?<![a-f\d]{4}-)\d(?:[ \u00a0-]?\d){12,18}(?!\w|-[a-f\d]{4})/gi
const email = /[\w.%+-]{1,128}@[\w.-]+\.[a-z]{2,}/gi
const phone = /(?<![\w+])(?<![a-fA-F\d]{4}-)(?:\+\d(?:[ .()-]{0,3}\d){6,14}|0\d{1,4}[ .-]\d{3,4}[ .-]\d{3,4}|(?:1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}|\d{3}[.-]\d{4})\b/g

function maskCard(value: string) {
  // Luhn doubles every second digit from the right, starting before the check digit.
  const digits = value.replace(/\D/g, "")
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[i])
    if ((digits.length - i) % 2 === 0) digit *= 2
    sum += digit > 9 ? digit - 9 : digit
  }
  return decide("memory-card", { size: digits.length, sum }) === "yes" ? mask : value
}

// JSON arrays can already be split into lines. An empty closing delimiter
// means the next row continues the same block. Never retain its actual text.
export function scrubPrivateKeyRows() {
  let opener = ""
  return (value: string) => {
    const row = opener + value
    opener = ""
    return row.replace(block, (_, keyEnd, doubleEnd, singleEnd) => {
      if (keyEnd === "") opener = "-----BEGIN PRIVATE KEY-----\n"
      if (doubleEnd === "") opener = 'password="'
      if (singleEnd === "") opener = "password='"
      return mask
    })
  }
}

// Run on the decoded text before splitting lines or sentences. A private key or
// quoted assignment could otherwise leave fragments in several candidates.
export function scrubBlocks(value: string) {
  return value.replace(block, mask).replace(connection, mask).replace(sensitiveNumber, mask)
    .replace(ssn, mask).replace(card, maskCard).replace(secret, mask)
}

// Only expose marker names, never the matching substrings. A previous pass
// (e.g. before splitting a private key block) may have already masked the text.
export function scrubMemory(value: string, company = false) {
  const clean = scrubBlocks(value)
  const content = company ? clean.replace(email, mask).replace(phone, mask) : clean
  const contact = content !== clean
  const redactions: string[] = []
  if (clean.includes(mask)) redactions.push("secret")
  if (contact) redactions.push("contact")
  if (!redactions.length) return { content, redactions, contact, empty: !content.trim() }
  // Labels, punctuation and placeholders alone carry no useful memory.
  const remainder = content.replaceAll(mask, "").replace(
    /\b(?:remember that|my|our|your|the|is|and|or|ssn|social|security|credit|debit|card|number|no|api|access|private|key|password|secret|credentials?|token|authorization|aws|github|slack|google|openai|stripe|jwt|otp|bank|account|routing|email|phone)\b/gi, "")
  return { content, redactions, contact, empty: !/[\p{L}\p{N}]/u.test(remainder) }
}

export function scrubContext(value: string, company = false) {
  return scrubMemory(value, company).content
}
