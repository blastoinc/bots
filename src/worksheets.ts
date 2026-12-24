import { decide } from "./blasto-runtime.ts"
import { learn, object, requireValid } from "./system-context.ts"

interface Fields {
  input_type?: "text" | "select" | "multiselect"
  options?: { value: string; label: string; description?: string; recommended?: boolean }[]
  default_value?: string | string[]
  allow_custom?: boolean
}
export type HumanQuestion = Fields & { question: string }
type Question = Required<Pick<Fields, "input_type">> & Fields & { id: string; prompt: string; note?: string }
type Answer = { value: string | string[]; custom?: string; note?: string }
export interface Worksheet {
  id: string
  kind: "worksheet"
  title: string
  summary?: string
  sections: { id: string; title: string; summary?: string; questions: Question[] }[]
  status: "draft" | "in_progress" | "submitted"
  answers: Record<string, Answer>
  updated_at: string
}

const text = (x: unknown) => typeof x === "string" && !!x.trim()
export function parseAnswer(raw: unknown): Answer {
  const { value = "", custom, note } = object(raw)
    ? { value: raw.value ?? raw.selected, custom: raw.custom, note: raw.note }
    : { value: raw, custom: undefined, note: undefined }
  requireValid((typeof value === "string" || (Array.isArray(value) && value.every(text))) &&
    (custom === undefined || typeof custom === "string") && (note === undefined || typeof note === "string"), "Invalid answer")
  return { value, custom, note }
}
export function decision(a: Answer, q?: Fields) {
  const values = Array.isArray(a.value) ? a.value : [a.value]
  return [...values.map(v => q?.options?.find(o => o.value === v)?.label ?? v), a.custom, a.note]
    .filter(text).join(", ")
}
export function exportWorksheetMarkdown(w: Worksheet) {
  const lines = ["# " + w.title, w.summary]
  for (const s of w.sections) {
    lines.push("## " + s.title, s.summary)
    for (const q of s.questions) {
      const a = w.answers[q.id]
      lines.push("### " + q.prompt, q.note, (a && decision({ ...a, note: undefined }, q)) || "Undecided",
        a?.note && "Note - " + a.note)
    }
  }
  return lines.filter(Boolean).join("\n\n") + "\n"
}

function worksheetAnswer(q: Question, raw: unknown) {
  const answer = parseAnswer(raw)
  const values = Array.isArray(answer.value) ? answer.value : answer.value ? [answer.value] : []
  const error = decide("worksheet-answer", { input_type: q.input_type, allow_custom: !!q.allow_custom, values,
    options: q.options?.map(o => o.value) ?? [] })
  requireValid(!error, error)
  return { ...answer, value: q.input_type === "multiselect" ? values : values[0] ?? "" }
}

function create(d: Record<string, any>): Worksheet {
  const title = d.title ?? d.topic ?? d.goal ?? d.project ?? d.session ?? "Planning Worksheet"
  const sections = d.sections ?? [
    { id: "scope", title: "Scope", questions: [
      { id: "goal", prompt: "What outcome should we achieve?", input_type: "text", default_value: d.goal ?? "" },
      { id: "release", prompt: "What should we deliver first?", input_type: "select", allow_custom: true,
        options: [{ value: "pilot", label: "Small pilot", recommended: true }, { value: "full", label: "Full release" }] },
    ] },
    { id: "review", title: "Review", questions: [
      { id: "checks", prompt: "How should we verify the result?", input_type: "multiselect", allow_custom: true,
        options: [{ value: "test", label: "Automated tests", recommended: true }, { value: "demo", label: "User demo" }] },
    ] },
  ]
  requireValid(text(title) && (d.summary === undefined || typeof d.summary === "string") && Array.isArray(sections) && sections.length)
  const answers: Worksheet["answers"] = {}
  const sectionIds = new Set<string>()
  for (const s of sections) {
    requireValid(text(s.id) && text(s.title) && Array.isArray(s.questions) && s.questions.length &&
      (s.summary === undefined || typeof s.summary === "string") && !sectionIds.has(s.id))
    sectionIds.add(s.id)
    for (const q of s.questions as Question[]) {
      const typed = (q.allow_custom === undefined || typeof q.allow_custom === "boolean") &&
        (q.note === undefined || typeof q.note === "string") &&
        (q.options === undefined || (Array.isArray(q.options) && q.options.every(o => text(o.label) && text(o.value))))
      requireValid(decide("worksheet-question", { named: text(q.id) && text(q.prompt), repeated: q.id in answers, typed,
        input_type: String(q.input_type), has_options: !!q.options?.length }) === "yes", "Invalid worksheet question")
      const defaults = q.options?.filter(o => o.recommended).map(o => o.value) ?? []
      const value = q.default_value ?? (q.input_type === "multiselect" ? defaults : defaults[0] ?? "")
      answers[q.id] = worksheetAnswer(q, value)
    }
  }
  return { id: crypto.randomUUID(), kind: "worksheet", title, summary: d.summary, sections,
    answers, status: "draft", updated_at: new Date().toISOString() }
}

export function worksheetRoute(db: SyncKvStorage, method: string, id: string, submit: boolean, params: URLSearchParams, d: Record<string, any>) {
  const prefix = "worksheet/"
  if (!id && method === "GET") return { worksheets: Array.from(db.list<Worksheet>({ prefix }), x => x[1]) }
  const creating = !id && method === "POST"
  const w = creating ? create(d) : db.get<Worksheet>(prefix + id)
  if (!w) return
  if (!submit && method === "GET")
    return { worksheet: w, ...(params.get("format") === "markdown" && { markdown: exportWorksheetMarkdown(w) }) }
  if (!creating && !(submit && method === "POST") && !(!submit && method === "PATCH")) return
  requireValid(d.answers === undefined || object(d.answers))
  const questions = w.sections.flatMap(s => s.questions)
  for (const [key, raw] of Object.entries(d.answers ?? {})) {
    const question = questions.find(q => q.id === key)
    requireValid(question, "Unknown question")
    w.answers[key] = worksheetAnswer(question, raw)
  }
  if (!creating) w.status = decide("worksheet-status",
    [submit ? "submit" : "", typeof d.status === "string" ? d.status : ""]) as Worksheet["status"]
  w.updated_at = new Date().toISOString()
  if (w.status === "submitted" && d.learn !== false) {
    const entries = questions.flatMap(q => {
      const a = w.answers[q.id]
      if (!decision({ ...a, note: undefined }, q)) return []
      const source_ref = "worksheet/" + w.id + "/" + q.id
      return [{ id: source_ref.replaceAll("/", ":"), source_ref, category: "project_learning" as const,
        content: w.title + " - " + q.prompt + " " + decision(a, q) }]
    })
    learn(db, entries)
  }
  db.put(prefix + w.id, w)
  return { worksheet: w }
}
