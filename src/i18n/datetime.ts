import { localeFor } from "./locale-format.ts"

type Value = Date | number | string
type Options = Intl.DateTimeFormatOptions
export const dateTimeOptions: Options = { dateStyle: "medium", timeStyle: "short" }

function format(value: Value, lang: string, options: Options) {
  if (typeof value === "string") {
    if (/^\d{4}-\d\d-\d\d$/.test(value)) {
      value += "T12:00:00Z"
      options = { ...options, timeZone: "UTC" }
    } else if (/^\d\d:\d\d$/.test(value)) {
      value = "2000-01-01T" + value + ":00Z"
      options = { ...options, timeZone: "UTC" }
    }
  }
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(localeFor(lang), options).format(date) : ""
}

export function formatDate(value: Value, lang: string, style: Options["dateStyle"] = "medium") {
  return format(value, lang, { dateStyle: style })
}
export function formatTime(value: Value, lang: string, timeFormat?: "12h" | "24h") {
  return format(value, lang, { hour: "numeric", minute: "2-digit", hour12: timeFormat === undefined ? undefined : timeFormat === "12h" })
}
export function formatDateTime(value: Value, lang: string, options: Options = dateTimeOptions) {
  return format(value, lang, options)
}
export function formatRelativeTime(value: Value, lang: string, now = Date.now()) {
  if (typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value)) {
    value += "T12:00:00Z"
    const today = new Date(now)
    now = today.setUTCHours(12, 0, 0, 0)
  }
  const seconds = (new Date(value).getTime() - now) / 1000
  if (!Number.isFinite(seconds)) return ""
  const formatter = new Intl.RelativeTimeFormat(localeFor(lang), { numeric: "auto" })
  for (const [unit, size] of [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]] as const)
    if (Math.abs(seconds) >= size) return formatter.format(Math.round(seconds / size), unit)
  return formatter.format(Math.round(seconds), "second")
}
