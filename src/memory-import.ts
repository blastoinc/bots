import { unsafeTextFile, unzip, zipEntries } from "./attachments.ts"
import { BlastoRuntimeError, decide, recall, rule } from "./blasto-runtime.ts"
import { scrubBlocks, scrubPrivateKeyRows } from "./context-redaction.ts"
import { en } from "./i18n/messages.ts"

export class ImportError extends Error {
  constructor(readonly code: "invalid_request" | "import_too_large" = "invalid_request") { super(code) }
  get status() { return this.code === "import_too_large" ? 413 : 400 }
}

interface Policy {
  upload: number
  paste: number
  unpacked: number
  entries: number
  minimum: number
  length: number
  candidates: number
  ttl: number
  sources: Record<string, string>
  ruleCategory: string
}
export const importPolicy = (): Policy => JSON.parse(recall("import-policy", {}))

export interface ImportItem {
  content: string
  category?: string
  pinned?: boolean
  scope?: string
}

type Row = Record<string, any>
const object = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value)
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const hasSpeaker = (row: Row) => "author" in row || "role" in row || "sender" in row
function role(row: Row) {
  const speaker = row.author?.role ?? row.role ?? row.sender ?? row.author
  return typeof speaker === "string" ? speaker.toLowerCase() : ""
}
const exportRows = (value: Row) => value.entries ?? value.data?.entries
const frontMatter = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

function rowsOf(data: unknown): any[] {
  if (Array.isArray(data)) return data
  if (object(data) && !hasSpeaker(data)) {
    const rows = data.conversations ?? exportRows(data)
    if (Array.isArray(rows)) return rows
  }
  return [data]
}

// Look at structure only. Conversation content is parsed separately after identifying the speaker.
function shapeOf(data: unknown, text: string) {
  if (data === undefined) {
    if (frontMatter.test(text)) return "cursor"
    return /^#{1,6}\s/m.test(text) ? "markdown" : "text"
  }
  const rows = rowsOf(data)
  if (rows.some(row => row?.mapping)) return "chatgpt_export"
  if (rows.some(row => row?.chat_messages || row?.sender || row?.project_instructions || row?.projects ||
      row?.project?.instructions || row?.project?.prompt_template || row?.prompt_template ||
      (row?.instructions && !row.content)) || (object(data) && (data.projects || data.project_instructions ||
        data.project?.instructions || data.project?.prompt_template)))
    return "claude"
  if (rows.some(row => object(row) && (row.messages || hasSpeaker(row)))) return "messages"
  if ((object(data) && Array.isArray(exportRows(data))) || rows.some(row => row?.scope && typeof row.pinned === "boolean")) return "blasto"
  return "json"
}

function messageText(row: Row) {
  if (typeof row.text === "string" && row.text.trim()) return row.text
  if (typeof row.content === "string") return row.content
  return list(row.content?.parts ?? row.content).map(part => typeof part === "string" ? part :
    object(part) && !hasSpeaker(part) && typeof part.text === "string" ? part.text : "").join("\n")
}

const clean = (s: string) => s.trim()
  .replace(/^(?:(?:[-*+•‣>]|\d+[.)])\s+)+(?:\[[ xX]\]\s+)?/, "")
  .replace(/^["'“‘](.*)["'”’]$/s, "$1").trim()

// Multiline credentials must disappear before bullets, sentences or length limits can separate them.
function* statements(text: string, policy: Policy, conversation: boolean) {
  for (const [line] of scrubBlocks(text).matchAll(/[^\r\n]+/g)) {
    if (/^\s*#{1,6}(?:\s|$)/.test(line)) continue
    if (!conversation && line.length <= policy.length) yield clean(line)
    else {
      let start = 0
      for (const mark of line.matchAll(/(?<=[.!?])\s+/g)) {
        yield clean(line.slice(start, mark.index))
        start = mark.index! + mark[0].length
      }
      yield clean(line.slice(start))
    }
  }
}

export async function parseImport({ format, text, file }: { format: string; text?: string; file?: File }) {
  const policy = importPolicy()
  const items: ImportItem[] = []
  let skipped = 0, format_detected = ""
  const detect = (name: string, nested: boolean, shape: string) => {
    const result = decide("import-format", { name: name.replaceAll("\\", "/").toLowerCase(), nested, format, shape })
    if (result === "invalid_request") throw new ImportError()
    return result
  }
  function add(item: ImportItem) {
    item.content = item.content.replace(/^remember\s+that\s+/i, "")
    if (item.content.length < policy.minimum) { skipped++; return }
    if (items.length >= policy.candidates) throw new ImportError("import_too_large")
    items.push(item)
  }

  // Filter before applying the preview limit so large chats with few useful memories still work.
  function conversation(data: unknown) {
    const messages: Row[] = [], lines: string[] = []
    function flushLines() {
      const keep = rule<boolean[]>("import-statements", lines.map(line => line.slice(0, 64).replace(/\s+/g, " ").toLowerCase()))
      lines.forEach((content, i) => { if (keep[i]) add({ content }); else skipped++ })
      lines.length = 0
    }
    function flushMessages() {
      const keep = rule<boolean[]>("import-speaker", messages.map(role))
      messages.forEach((row, i) => {
        if (!keep[i]) { skipped++; return }
        for (const line of statements(messageText(row), policy, true)) {
          lines.push(line)
          if (lines.length === 256) flushLines()
        }
      })
      messages.length = 0
    }
    function message(value: unknown) {
      if (object(value)) messages.push(value)
      if (messages.length === 256) flushMessages()
    }
    function instructions(value: unknown) {
      if (typeof value === "string") for (const content of statements(value, policy, false))
        add({ content, category: policy.ruleCategory })
    }
    function project(row: unknown) {
      if (!object(row) || hasSpeaker(row)) return
      instructions(row.project_instructions ?? row.instructions ?? row.prompt_template)
    }
    function projects(row: Row) {
      project(row)
      project(row.project)
      for (const child of list(row.projects)) project(child)
    }
    if (object(data) && !hasSpeaker(data) && Array.isArray(data.conversations)) projects(data)
    for (const row of rowsOf(data)) {
      if (!object(row)) continue
      if (hasSpeaker(row)) { message(row); continue }
      projects(row)
      if (object(row.mapping)) for (const node of Object.values(row.mapping)) if (object(node)) message(node.message)
      for (const m of list(row.chat_messages ?? row.messages)) message(m)
    }
    if (messages.length) flushMessages()
    if (lines.length) flushLines()
  }

  function read(name: string, nested: boolean, value: string) {
    const body = value.trim()
    if (!body || body.includes("\0")) throw new ImportError()
    let data: unknown
    if (/^[\[{]/.test(body)) {
      try { data = JSON.parse(body) } catch { /* Pasted text may start with a Markdown checkbox. */ }
    }
    if (name && data === undefined && unsafeTextFile(value)) throw new ImportError()
    const detected = detect(name, nested, shapeOf(data, body))
    format_detected ||= detected
    if (data !== undefined && (detected === "chatgpt_export" || detected === "claude")) return conversation(data)
    if (detected === "json" || detected === "blasto") {
      const scrubRow = scrubPrivateKeyRows()
      for (const row of rowsOf(data)) {
        const value = typeof row === "string" ? row : row?.content
        if (typeof value !== "string") { skipped++; continue }
        const raw = scrubRow(value)
        const props: Omit<ImportItem, "content"> = {}
        if (typeof row.category === "string") props.category = row.category.slice(0, policy.length)
        if (detected === "blasto") {
          if (typeof row.pinned === "boolean") props.pinned = row.pinned
          if (typeof row.scope === "string") props.scope = row.scope
        }
        if (raw.length <= policy.length) add({ content: clean(scrubBlocks(raw)), ...props })
        else for (const content of statements(raw, policy, false)) add({ content, ...props })
      }
      return
    }
    const cursor = detected === "cursor"
    for (const content of statements(cursor ? body.replace(frontMatter, "") : body, policy, false))
      add(cursor ? { content, category: policy.ruleCategory } : { content })
  }

  if (typeof format !== "string") throw new ImportError()
  if (file) {
    if (file.size > policy.upload) throw new ImportError("import_too_large")
    if (!file.name) throw new ImportError()
    const kind = detect(file.name, false, "probe")
    const bytes = new Uint8Array(await file.arrayBuffer())
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false })
    try {
      if (kind === "zip") {
        const entries = zipEntries(bytes, policy.entries)
        if (entries.reduce((total, entry) => total + entry.size, 0) > policy.unpacked)
          throw new ImportError("import_too_large")
        const left = { entries: policy.entries, bytes: policy.unpacked }
        for (const entry of entries) {
          if (detect(entry.path, true, "probe") === "skip") continue
          read(entry.path, true, decoder.decode(await unzip(entry, left)))
        }
      } else read(file.name, false, decoder.decode(bytes))
    } catch (error) {
      if (error instanceof BlastoRuntimeError || error instanceof ImportError) throw error
      if (error instanceof Error && error.message === en.attachmentArchiveLimit) throw new ImportError("import_too_large")
      throw new ImportError()
    }
  } else {
    if (typeof text !== "string") throw new ImportError()
    if (new TextEncoder().encode(text).length > policy.paste) throw new ImportError("import_too_large")
    read("", false, text)
  }
  if (!format_detected) throw new ImportError()
  return { format_detected, source: policy.sources[format_detected], skipped, items }
}
