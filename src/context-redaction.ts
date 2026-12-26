import { decide } from "./blasto-runtime.ts"

// Keep the credential patterns in sync with Blasto Core's blasto_node/redaction.py.
const mask = "[REDACTED]"
const privateKey = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi
const key = /(?:api[ _-]?key|access[_-]?key(?:[_-]?id)?|secret(?:[_-]?access[_-]?key)?|password|passwd|authorization|private[_-]?key|credentials?|(?:access[_-]?|refresh[_-]?|lease[_-]?|id[_-]?)?token)/
const secret = new RegExp(
  /\b(?:Bearer|Basic)\s+[\w.+/=-]+|(?:AKIA|ASIA)[A-Z0-9]{16}/.source +
  /|bt_[a-f0-9-]{64,}|(?<![a-z0-9])(?:sk[-_]|rk_(?:live|test)_|gh[pousr]_|github_pat_|xox[baprs]-|AIza)[\w-]{6,}/.source +
  /|eyJ[\w-]+\.[\w-]+\.[\w-]+/.source +
  /|(?:\b|_)/.source + key.source + /["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|(?:Bearer\s+|Basic\s+)?[^\s,;&}]+)/.source, "gi")

const connection = /\b[a-z][a-z\d+.-]*:\/\/[^\s/:@]*:[^\s/@]+@[^\s"'<>;,]*/gi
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
const phone = /(?<![\w+])(?<![a-fA-F\d]{4}-)(?:\+\d(?:[ .()-]{0,3}\d){6,14}|(?:1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}|\d{3}[.-]\d{4})\b/g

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

export function scrubContext(value: string, company = false) {
  // Match entire blocks and spaced numbers before the single-value credential patterns.
  const clean = value.replace(privateKey, mask).replace(connection, mask).replace(sensitiveNumber, mask)
    .replace(ssn, mask).replace(card, maskCard).replace(secret, mask)
  return company ? clean.replace(email, mask).replace(phone, mask) : clean
}
