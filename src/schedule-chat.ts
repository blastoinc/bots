import { ApiError, type Raw } from "./core-client.ts"
import { en, type Key } from "./i18n/messages.ts"
import { rule } from "./blasto-runtime.ts"

// Finds a schedule request in a chat message, in English or Spanish. These patterns only locate the words.
// blasto/schedules.blasto decides what they mean.
const DAY = String.raw`(?:mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|mon|tues?|wed|thurs?|thu|fri|sat|sun|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?|domingos?)(?![\wáéíóú])`
const DAYS = String.raw`${DAY}(?:(?:\s*,\s*(?:and\s+|y\s+)?|\s+(?:and|y|e)\s+|\s*&\s*)(?:los\s+)?${DAY})*`
const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)`
const WORDS = String.raw`an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty[- ]five|un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte|treinta|cuarenta y cinco`
const COUNT = String.raw`\d+|${WORDS}`
const SHORT = String.raw`min(?:ute|uto)?s?|hours?|hrs?|horas?|h`
const LONG = String.raw`days?|weeks?|d[ií]as?|semanas?`
const EVERY = String.raw`(?:every|each|cada)`

const interval = new RegExp(String.raw`\b(?:${EVERY}\s+(?:(half(?:\s+an)?|media)\s+(hour|hora)|(?:(\d+)\s*|(other|${WORDS})\s+)?(${SHORT})|(\d+|other|${WORDS})\s+(days?|weeks?|d[ií]as?|semanas?))|(hourly))\b`, "i")
const monthly = new RegExp(String.raw`\b(?:(?:${EVERY}\s+month|monthly|cada\s+mes|todos\s+los\s+meses|mensualmente),?\s+(?:on\s+the|el)\s+(?:d[ií]a\s+)?(?:(\d{1,2})(?:st|nd|rd|th)?|last|[uú]ltimo)(?:\s+(?:day|d[ií]a))?|(?:on\s+the|el)\s+(?:d[ií]a\s+)?(?:(\d{1,2})(?:st|nd|rd|th)?|last|[uú]ltimo)(?:\s+(?:day|d[ií]a))?\s+(?:of|de)\s+(?:${EVERY}|the)\s+(?:month|mes))(?![\w])`, "i")
const workdays = new RegExp(String.raw`\b(?:${EVERY}\s+(?:weekday|workday|business\s+day|d[ií]a\s+laborable)|(?:on\s+)?weekdays|(?:todos\s+)?los\s+d[ií]as\s+laborables|de\s+lunes\s+a\s+viernes|(?:from\s+)?monday\s+(?:to|through)\s+friday|entre\s+semana)\b`, "i")
const weekend = new RegExp(String.raw`\b(?:${EVERY}\s+(?:weekend|fin\s+de\s+semana)|(?:todos\s+)?los\s+fines\s+de\s+semana)\b`, "i")
const weekly = new RegExp(String.raw`\b(?:${EVERY}|weekly\s+on|(?:todos\s+)?los|on(?=\s+[a-z]+days\b))\s+(${DAYS})`, "i")
const daily = new RegExp(String.raw`\b(?:${EVERY}\s+(?:day|d[ií]a|(morning|afternoon|evening|night|mañana|tarde|noche))(?![\wáéíóú])|daily|diariamente|a\s+diario|todos\s+los\s+d[ií]as|todas\s+las\s+(mañana|tarde|noche)s)`, "i")

const TIME = String.raw`(?:(?:at|a\s+las?)\s+(\d{1,2})(?::(\d\d))?(?:\s*([ap])\.?\s?m\b\.?)?(?![\d:])(?:\s+(?:in\s+the|at|de\s+la|por\s+la)\s+(morning|afternoon|evening|night|mañana|tarde|noche)(?![\wáéíóú]))?|(?:at|al?)\s+(noon|midnight|mediod[ií]a|medianoche)(?![\wáéíóú]))`
const timeAfter = new RegExp(String.raw`^,?\s*${TIME}`, "i")
const timeBefore = new RegExp(String.raw`(?:^|[\s,])${TIME}[\s,]*$`, "i")

const STOP = String.raw`(?:(?:and\s+|y\s+)?(?:(?:that\s+|que\s+)?(?:ends?|ending|stops?|stopping|termin[ae]|terminando|par[ae]|deteni[eé]ndose)\s+)?)`
const UNIT = String.raw`${SHORT}|${LONG}|months?|years?|mes(?:es)?|a[nñ]os?`
const NEXT = String.raw`(?:the\s+next|(?:el|la|los|las)\s+pr[oó]xim[oa]s?)`
const ends: [kind: string, pattern: string][] = [
  ["runs", String.raw`(?:(?:for|after|por|durante|despu[eé]s\s+de|tras)\s+)?(${COUNT})\s+(?:times|runs|veces|ejecuciones)(?!\s+(?:an?|per|each|every|al?|por|cada)\b)`],
  ["length", String.raw`(?:for|during|over|after|in|por|durante|despu[eé]s\s+de|dentro\s+de|en)\s+(?:${NEXT}\s+(?:(${COUNT})\s+)?|(${COUNT})\s+)(${UNIT})`],
  ["period", String.raw`(?:until|till|through|hasta)\s+(?:the\s+end\s+of\s+(?:the|this)|(?:el\s+)?fin(?:al)?\s+de(?:l|\s+este)?)\s+(month|year|mes|a[nñ]o)`],
  ["date", String.raw`(?:until|till|through|on|by|hasta|el)\s+(?:el\s+)?(?:(\d{4})-(\d\d)-(\d\d)|(${MONTH})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?!\d)(?:,?\s+(\d{4}))?|(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+|de\s+)?(${MONTH})(?:(?:,|\s+del?)?\s+(\d{4}))?)`],
  ["weekday", String.raw`(?:until|till|through|hasta)\s+(?:(next)\s+|el\s+(?:(pr[oó]ximo)\s+)?)?(${DAY})`],
]
// "in", "after" and "on" mean an end only after a word such as "ends", except in "after 10 times".
const needsStop = /^(?:after|in|on|by|en|el|dentro|despu[eé]s|tras)\b/i
const upcoming = new RegExp(String.raw`\s${NEXT}\s`, "i")
const edge = String.raw`(?![\wáéíóú])`
const until = /^[\s,]*(?:until|till|hasta)\b/i
// In "how many days until Christmas" and "everything until now" the word belongs to the task.
const counting = /\b(?:days?|weeks?|months?|hours?|minutes?|time|long|left|countdown|d[ií]as?|semanas?|mes(?:es)?|horas?|minutos?|tiempo|faltan?)$/i
const unread = (value: string) => [...value.matchAll(/[\s,](?:until|till|hasta)\s(?!(?:now|ahora)\b)/gi)]
  .some(({ index }) => !counting.test(value.slice(Math.max(0, index - 20), index)))

type Facts = Record<string, string | boolean | string[]>
interface End { facts: Facts, rest: string }
/**
 * Reads an end at the start or the end of the text, and returns the text without it.
 * apart: other words stand between the timing and the end, so "the forecast for the next 3 days" stays part of the task.
 */
function findEnd(value: string, at: "start" | "end", apart = false): End | undefined {
  for (const [kind, pattern] of ends) {
    const found = new RegExp(at === "start" ? String.raw`^[\s,]*(${STOP})(${pattern})${edge}` : String.raw`(?:^|[\s,])(${STOP})(${pattern})[\s.!]*$`, "i").exec(value)
    if (!found) continue
    if (at === "end" && until.test(found[2]) && counting.test(value.slice(Math.max(0, found.index - 20), found.index))) continue
    const [whole, stop, phrase, a = "", b = "", c = "", d = "", e = "", f = "", g = "", h = "", i = ""] = found
    if (!stop.trim() && (kind !== "runs" && needsStop.test(phrase) ||
      apart && (kind === "runs" && !/^(?:for|after|por|durante|despu|tras)/i.test(phrase) || kind === "length" && upcoming.test(phrase)))) continue
    const facts: Facts = { end: kind, end_count: "", end_unit: "", end_day: "", end_month: "", end_year: "" }
    if (kind === "runs") facts.end_count = a
    if (kind === "length") Object.assign(facts, { end_count: a || b, end_unit: c })
    if (kind === "period") facts.end_unit = a
    if (kind === "weekday") Object.assign(facts, { end_next: !!(a || b), end_day: c })
    if (kind === "date") Object.assign(facts, { end_year: a || f || i, end_month: b || d || h, end_day: c || e || g })
    return { facts, rest: at === "start" ? value.slice(whole.length) : value.slice(0, found.index) }
  }
}

function fail(key: Key): never {
  throw new ApiError(400, key, en[key])
}

interface Clock { year: number, month: number, day: number, weekday: number, hour: number, minute: number, second: number }
// Swedish writes plain digits. Nobody sees this text.
function wallClock(at: number, timeZone: string): Clock {
  const parts = new Intl.DateTimeFormat("sv", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(at)
  const [year, month, day, hour, minute, second] = ["year", "month", "day", "hour", "minute", "second"]
    .map(type => Number(parts.find(p => p.type === type)!.value))
  return { year, month, day, hour, minute, second, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() }
}

/** The instant of a local date and time. */
function instant(date: string, { hour, minute, second }: Pick<Clock, "hour" | "minute" | "second">, timezone: string) {
  const [year, month, day] = date.split("-").map(Number)
  const wall = Date.UTC(year, month - 1, day, hour, minute, second)
  let at = wall
  for (let i = 0; i < 2; i++) {
    const now = wallClock(at, timezone)
    at += wall - Date.UTC(now.year, now.month - 1, now.day, now.hour, now.minute, now.second)
  }
  return at
}

interface Reply {
  prompt?: "before" | "after"
  trigger?: Raw
  end?: { error?: Key, max_runs?: number, ends_in?: number, ends_on?: string, same_time?: boolean }
}

// The timing must stand at the beginning or end of a direct instruction.
export function chatSchedule(text: string, timezone = "UTC") {
  const explicit = /^\/schedule\b/i.test(text)
  // "Can you check mail every hour?" and "I want you to check mail every hour" ask for the same thing.
  const said = text.replace(/^\/schedule\b/i, "").trim()
  const asked = said.replace(/^[¿\s]*(?:(?:can|could|would|will)\s+you|(?:me\s+)?(?:puedes?|podr[ií]as?)|i(?:\s+(?:want|need)|['’]d\s+like|\s+would\s+like)\s+you\s+to|(?:quiero|necesito)\s+que)\s+(.*)$/is, (_, task) => task.replace(/\?$/, "").trimEnd())
  const line = asked.replace(/^((?:please|por\s+favor),?\s+)?(?:(?:schedule|set\s+up|create|add|make)\s+an?\s+(?:scheduled\s+)?(?:task|job|schedule)\s+(?:to|that)|(?:programe?|cre[ae]|agregu?[ae])\s+una\s+tarea\s+(?:para|que))\s+/i, "")
  const discussion = /^(?:i|we|it|they|don't|don’t|do not|never|no|stop|cancel|why|how|what|explain|yo|cancelar|explica)\b/i
  const question = /^(?:(?:tell|show|teach)\s+me|explain|dec[ií]rme|mostrarme|ense[nñ]arme|explicar(?:me)?)\s+(?:how|what|why|when|where|if|whether|about|c[oó]mo|qu[eé]|por\s+qu[eé]|cu[aá]ndo|si)\b/i
  if (!explicit && (/[?¿]/.test(line) || discussion.test(line) || asked !== said && question.test(line))) return
  const request = read(line, timezone)
  if (request) return request
  if (explicit) fail("scheduleInvalid")
}

function read(line: string, timezone: string) {
  const patterns = { monthly, workdays, weekend, weekly, interval, daily }
  for (const [cadence, pattern] of Object.entries(patterns)) {
    const found = pattern.exec(line)
    if (!found) continue
    let before = line.slice(0, found.index), after = line.slice(found.index + found[0].length)
    const facts: Facts = { cadence, count: "", unit: "", half: false, month_day: "", days: [],
      hour: "", minute: "", period: "" }
    if (cadence === "interval") {
      const [, half, halfUnit, digits, word, short, longCount, long] = found
      Object.assign(facts, { half: !!half, count: digits ?? word ?? longCount ?? "", unit: halfUnit ?? short ?? long ?? "hour" })
    }
    if (cadence === "monthly") facts.month_day = found[1] ?? found[2] ?? ""
    if (cadence === "weekly") facts.days = [...new Set(found[1].toLowerCase().match(new RegExp(DAY, "gi")))]
    // Minutes and hours have no clock time, so "at 9" after them belongs to the task.
    if (cadence !== "interval" || found[7]) {
      const next = timeAfter.exec(after), time = next ?? timeBefore.exec(before)
      if (next) after = after.slice(next[0].length)
      else if (time) before = before.slice(0, time.index)
      Object.assign(facts, { hour: time?.[1] ?? "", minute: time?.[2] ?? "", period: time?.[3] ?? time?.[4] ?? time?.[5] ?? "" })
      if (cadence === "daily") facts.period ||= found[1] ?? found[2] ?? ""
    }
    const request = finish(facts, before, after, timezone)
    if (request) return request
  }
}

/** Removes the punctuation that joined the task to its timing. */
function trim(value: string) {
  let end = value.length
  while (end && /[\s,;:-]/.test(value[end - 1])) end--
  return value.slice(0, end).replace(/^[\s,.:;!-]+/, "")
}

function finish(facts: Facts, before: string, after: string, timezone: string) {
  const blank = (value: string) => !/[^\s,.:;!-]/.test(value)
  let end = findEnd(after, "start")
  if (end) after = end.rest
  else if (until.test(after)) {
    end = { facts: { end: "unclear" }, rest: "" }
    if (!blank(before)) after = ""
  } else if ((end = findEnd(before, "end"))) before = end.rest
  else if (blank(before) && (end = findEnd(after, "end", true))) after = end.rest
  else if (blank(after) && (end = findEnd(before, "start"))) before = end.rest
  else if (unread(before) || unread(after)) end = { facts: { end: "unclear" }, rest: "" }
  before = trim(before)
  after = trim(after)

  let now: Clock
  try { now = wallClock(Date.now(), timezone) } catch { fail("scheduleInvalid") }
  const { year, month, day, weekday } = now
  const { prompt, trigger, end: found } = rule<Reply>("schedule-chat", { ...facts, before: !!before, after: !!after,
    end: "", end_count: "", end_unit: "", end_day: "", end_month: "", end_year: "", end_next: false, ...end?.facts, year, month, day, weekday })
  if (!prompt || !trigger) return
  if (found?.error) fail(found.error)
  const ending = found?.ends_in ? Date.now() + found.ends_in * 60_000
    : found?.ends_on && instant(found.ends_on, found.same_time ? now : { hour: 23, minute: 59, second: 59 }, timezone)
  return {
    prompt: prompt === "before" ? before : after,
    trigger: { ...trigger, ...(trigger.kind !== "interval" && { timezone }) } as Raw,
    ...(found?.max_runs && { max_runs: found.max_runs }),
    ...(ending && { ends_at: new Date(ending).toISOString() }),
  }
}
