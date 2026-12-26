export type HumanQuestion = {
  question: string
  input_type?: "text" | "select" | "multiselect"
  options?: { value: string; label: string; description?: string; recommended?: boolean }[]
  default_value?: string | string[]
  allow_custom?: boolean
}
type Answer = { value: string | string[]; custom?: string; note?: string }

const text = (x: unknown) => typeof x === "string" && !!x.trim()

export function object(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

export type Entry = {
  id: string
  category: string
  content: string
  source_service: string
  source_ref: string
  confidence: number
  pinned: boolean
  active: boolean
  updated_at: string
  version: number
}

export function parseAnswer(raw: unknown): Answer {
  const { value = "", custom, note } = object(raw)
    ? { value: raw.value ?? raw.selected, custom: raw.custom, note: raw.note }
    : { value: raw, custom: undefined, note: undefined }
  if (!((typeof value === "string" || (Array.isArray(value) && value.every(text))) &&
    (custom === undefined || typeof custom === "string") && (note === undefined || typeof note === "string")))
    throw Error("Invalid answer")
  return { value, custom, note }
}

export function decision(a: Answer) {
  const values = Array.isArray(a.value) ? a.value : [a.value]
  return [...values, a.custom, a.note].filter(text).join(", ")
}
