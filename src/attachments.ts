import { decide } from "./blasto-runtime.ts"
import { headings, IMAGE_TOKENS, type ContextFile } from "./context-budget.ts"
import { en, translator } from "./i18n/messages.ts"
import type { Context } from "./sharing.ts"
import type { ObjectStore, Pointer } from "./storage.ts"
import type { JobFile } from "./team.ts"

const MB = 1024 * 1024
const dotted = (names: string) => names.split(" ").map(name => "." + name)
const type = (content_type: string, extensions: string, aliases = "") =>
  ({ content_type, extensions: dotted(extensions), aliases: aliases.split(" ").filter(Boolean) })

const executables = dotted("exe dll msi com scr pif cpl elf bin so dylib macho app dmg pkg deb rpm apk ipa wasm jar class")
const scripts = dotted("sh bash zsh fish bat cmd ps1 psm1 vbs vbe js mjs cjs jse wsf wsh hta py rb pl php asp aspx jsp cgi lua")
const markup = dotted("html htm xhtml svg swf")
const risky = dotted("docm xlsm pptm dotm xltm potm lnk url reg inf iso img vhd")

// The canonical policy. GET /api/attachments/policy returns it and the web UI embeds it.
export const ATTACHMENT_POLICY = {
  api_version: "v1",
  max_attachments_per_message: 10,
  max_total_bytes: 50 * MB,
  max_extracted_text_chars: 256 * 1024,
  max_inline_image_bytes: 4 * MB,
  categories: {
    image: { max_bytes: 10 * MB, types: [
      type("image/png", "png"), type("image/jpeg", "jpg jpeg", "image/jpg"), type("image/webp", "webp"), type("image/gif", "gif"),
      type("image/bmp", "bmp", "image/x-ms-bmp image/x-bmp"), type("image/avif", "avif"),
      type("image/heic", "heic heif", "image/heif"),
    ] },
    pdf: { max_bytes: 25 * MB, types: [type("application/pdf", "pdf", "application/x-pdf")] },
    document: { max_bytes: 15 * MB, types: [
      type("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"),
      type("application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"),
      type("application/rtf", "rtf", "text/rtf application/msword"),
      type("application/vnd.oasis.opendocument.text", "odt"),
      type("application/vnd.oasis.opendocument.presentation", "odp"),
      type("application/epub+zip", "epub"),
    ] },
    spreadsheet: { max_bytes: 15 * MB, types: [
      type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"),
      type("application/vnd.oasis.opendocument.spreadsheet", "ods"),
      type("text/csv", "csv", "application/csv application/vnd.ms-excel text/plain"),
      type("text/tab-separated-values", "tsv", "text/plain"),
    ] },
    // Source files are data. They keep a plain type, so nothing renders or runs them.
    text: { max_bytes: 5 * MB, types: [
      type("text/plain", "txt log toml ini cfg conf properties diff patch ts tsx css scss less sql graphql go rs java kt swift " +
        "c h cpp hpp cs dart", "video/mp2t"),
      type("text/markdown", "md markdown"),
      type("application/json", "json"),
      type("application/yaml", "yaml yml"),
    ] },
    audio: { max_bytes: 25 * MB, types: [
      type("audio/mpeg", "mp3", "audio/mp3"), type("audio/wav", "wav", "audio/x-wav audio/wave audio/vnd.wave"),
      type("audio/mp4", "m4a", "audio/x-m4a audio/m4a video/mp4"), type("audio/ogg", "ogg", "application/ogg video/ogg"),
      type("audio/flac", "flac", "audio/x-flac"), type("audio/aac", "aac", "audio/x-aac audio/aacp audio/vnd.dlna.adts"),
      type("audio/webm", "webm"),
    ] },
    video: { max_bytes: 25 * MB, types: [
      type("video/mp4", "mp4"), type("video/quicktime", "mov"), type("video/webm", "webm"),
      type("video/x-matroska", "mkv", "video/matroska"),
    ] },
    archive: { max_bytes: 25 * MB, types: [
      type("application/zip", "zip", "application/x-zip-compressed application/x-zip"),
      type("application/x-tar", "tar"),
      type("application/gzip", "tar.gz tgz gz", "application/x-gzip application/x-tgz application/x-gtar application/x-compressed-tar"),
      type("application/x-bzip2", "tar.bz2 bz2", "application/bzip2 application/x-bzip application/x-bzip-compressed-tar"),
      type("application/x-xz", "tar.xz xz", "application/x-xz-compressed-tar"),
      type("application/x-7z-compressed", "7z"),
    ] },
  },
  archive_limits: {
    max_entries: 100,
    max_uncompressed_bytes: 50 * MB,
    max_compression_ratio: 100,
    /** Tiny files often compress further, so the ratio applies above this size. */
    ratio_min_bytes: MB,
    max_depth: 2,
    /** Office files are packages with many small parts. */
    max_package_entries: 5000,
    /** Other archive types are checked by signature and stored, but not opened. */
    extracted_extensions: dotted("zip tar gz tar.gz tgz"),
  },
  inline_content_types: ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp", "image/avif"],
  blocked_extensions: [...executables, ...scripts, ...markup, ...risky],
  blocked_content_types: [
    "image/svg+xml", "text/html", "application/xhtml+xml", "text/xml", "application/xml", "application/x-shockwave-flash",
    "text/javascript", "application/javascript", "application/x-javascript", "text/x-python", "application/x-httpd-php",
    "application/x-sh", "application/x-msdownload", "application/x-msdos-program", "application/x-executable",
    "application/vnd.microsoft.portable-executable", "application/wasm", "application/java-archive",
    "application/vnd.ms-word.document.macroenabled.12", "application/vnd.ms-excel.sheet.macroenabled.12",
    "application/vnd.ms-powerpoint.presentation.macroenabled.12",
  ],
}
export type AttachmentCategory = keyof typeof ATTACHMENT_POLICY.categories
const categories = Object.entries(ATTACHMENT_POLICY.categories) as [AttachmentCategory, { max_bytes: number; types: ReturnType<typeof type>[] }][]
const largest = Math.max(...categories.map(([, category]) => category.max_bytes))
const limits = ATTACHMENT_POLICY.archive_limits
const MAX_TEXT = ATTACHMENT_POLICY.max_extracted_text_chars
const ENTRY_TEXT = 32 * 1024
// Formats that vision models read directly.
const visionTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"]
const VISION_BYTES = 8 * MB

interface Details {
  width?: number
  height?: number
  duration_s?: number
  pages?: number
  /** Files found inside an extracted archive. */
  entry_count?: number
}
export interface AttachmentRef extends Details {
  id: string
  name: string
  content_type: string
  size_bytes: number
  category: AttachmentCategory
  download_url: string
  created_at: string
}
interface ManifestEntry {
  path: string
  size_bytes: number
  category: AttachmentCategory
}
export interface Inspection {
  outline: string[]
  text: string
  text_truncated: boolean
  /** False when the type is stored without reading its content. */
  extracted: boolean
  manifest?: ManifestEntry[]
}
interface Inspected extends Inspection {
  name: string
  content_type: string
  category: AttachmentCategory
  details: Details
}
interface StoredAttachment extends AttachmentRef {
  owner_user_id: string
  workspace_id: string
  /** Storage prefix of the uploader, so space participants read from the right store. */
  prefix: string
  space_id?: string
  thread_id?: string
  /** Spaces where the file was posted. Their participants may download it. */
  shared_spaces: string[]
  object: Pointer
}

const translate = translator("en")
const tooLarge = (max_bytes: number) => Error(translate("attachmentTooLarge", { limit: max_bytes / MB }))
// Compound archive suffixes must win over the last extension.
const extension = (name: string) => name.toLowerCase().match(/\.tar\.(?:gz|bz2|xz)$|\.[^.]*$/)?.[0] ?? ""

export function sanitizeFilename(value: unknown) {
  if (typeof value !== "string") throw Error(en.attachmentInvalid)
  // Format characters include direction overrides that can disguise an extension.
  const name = value.split(/[\\/]/).pop()!.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "").replace(/[<>:"|?*]/g, "_")
    .replace(/\s+/g, " ").trim().replace(/[. ]+$/, "")
  if (!name) throw Error(en.attachmentInvalid)
  const suffix = extension(name)
  const stem = Array.from(name.slice(0, name.length - suffix.length))
  return stem.slice(0, 120).join("") + suffix.slice(0, 20)
}

function starts(data: Uint8Array, signature: string, offset = 0) {
  for (let i = 0; i < signature.length; i++) if (data[offset + i] !== signature.charCodeAt(i)) return false
  return true
}
function find(data: Uint8Array, text: string, from = 0, to = data.length) {
  const part = data.subarray(from, to), first = text.charCodeAt(0)
  for (let i = part.indexOf(first); i >= 0; i = part.indexOf(first, i + 1)) if (starts(part, text, i)) return from + i
  return -1
}
const utf8 = (data: Uint8Array) => new TextDecoder().decode(data)
const decode = (data: Uint8Array, start: number, length: number) => utf8(data.subarray(start, start + length)).split("\0")[0]
function binary(data: Uint8Array) {
  let text = ""
  for (let i = 0; i < data.length; i += 8192) text += String.fromCharCode(...data.subarray(i, i + 8192))
  return text
}
const viewOf = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.length)

// PE, ELF, Mach-O (both byte orders and universal or Java class), WebAssembly and shebang.
const programs = ["MZ", "\x7fELF", "\xfe\xed\xfa\xce", "\xfe\xed\xfa\xcf", "\xce\xfa\xed\xfe", "\xcf\xfa\xed\xfe",
  "\xca\xfe\xba\xbe", "\0asm", "#!"]
const activeContent = /<script|<!doctype\s+html|<html|<svg/i
export function unsafeTextFile(text: string) {
  return programs.some(signature => text.startsWith(signature)) || activeContent.test(text)
}
const zip = (data: Uint8Array) => starts(data, "PK\x03\x04")
const ebml = (data: Uint8Array) => starts(data, "\x1a\x45\xdf\xa3")
const imageBrands = /avif|avis|hei[cxms]|hev[cx]|mif1|msf1/
function brands(data: Uint8Array) {
  return data.length >= 12 && starts(data, "ftyp", 4)
    ? binary(data.subarray(8, Math.min(viewOf(data).getUint32(0), 128))) : ""
}
const media = (data: Uint8Array) => !!brands(data) && !imageBrands.test(brands(data).slice(0, 4))
const octal = (data: Uint8Array, start: number, length: number) => parseInt(decode(data, start, length).trim() || "0", 8)
function tar(data: Uint8Array) {
  if (data.length < 512) return false
  if (starts(data, "ustar", 257)) return true
  let sum = 0
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : data[i]
  return !!data[0] && sum === octal(data, 148, 8)
}
// Types without an entry are text and must be valid UTF-8.
const signatures: Record<string, (data: Uint8Array) => boolean> = {
  "image/png": data => starts(data, "\x89PNG\r\n\x1a\n"),
  "image/jpeg": data => starts(data, "\xff\xd8\xff"),
  "image/webp": data => starts(data, "RIFF") && starts(data, "WEBP", 8),
  "image/gif": data => starts(data, "GIF87a") || starts(data, "GIF89a"),
  "image/bmp": data => starts(data, "BM") && data.length >= 26 && [12, 40, 52, 56, 64, 108, 124].includes(viewOf(data).getUint32(14, true)),
  "image/avif": data => /avif|avis/.test(brands(data)),
  "image/heic": data => /hei[cxms]|hev[cx]|mif1|msf1/.test(brands(data)),
  "application/pdf": data => starts(data, "%PDF-"),
  "application/rtf": data => starts(data, "{\\rtf"),
  "audio/mpeg": data => starts(data, "ID3") || (data[0] === 0xff && (data[1] & 0xe0) === 0xe0 && (data[1] & 6) !== 0),
  "audio/wav": data => starts(data, "RIFF") && starts(data, "WAVE", 8),
  "audio/mp4": media, "video/mp4": media, "video/quicktime": media,
  "audio/ogg": data => starts(data, "OggS"),
  "audio/flac": data => starts(data, "fLaC"),
  "audio/aac": data => starts(data, "ID3") || starts(data, "ADIF") || (data[0] === 0xff && (data[1] & 0xf6) === 0xf0),
  "audio/webm": ebml, "video/webm": ebml, "video/x-matroska": ebml,
  "application/gzip": data => starts(data, "\x1f\x8b"),
  "application/x-tar": tar,
  "application/x-bzip2": data => starts(data, "BZh"),
  "application/x-xz": data => starts(data, "\xfd7zXZ\0"),
  "application/x-7z-compressed": data => starts(data, "7z\xbc\xaf\x27\x1c"),
  "application/zip": zip,
}
const officeFolders: Record<string, string> = { ".docx": "word/", ".pptx": "ppt/", ".xlsx": "xl/" }
const packages = [...Object.keys(officeFolders), ".odt", ".odp", ".ods", ".epub"]

/** What an upload may still expand to. Nested archives share their parent's allowance. */
interface Allowance { entries: number; bytes: number }
const allowance = (data: Uint8Array): Allowance => ({
  entries: limits.max_entries,
  bytes: Math.min(limits.max_uncompressed_bytes, Math.max(limits.ratio_min_bytes, data.length * limits.max_compression_ratio)),
})

// The size hint avoids holding two full copies. Workers have little memory to spare.
async function inflate(data: Uint8Array, format: "gzip" | "deflate" | "deflate-raw", limit: number, hint = data.length * 4) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream(format)).getReader()
  let result = new Uint8Array(Math.min(hint, limit)), size = 0
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw Error(en.attachmentArchive) })
    if (done) break
    const next = size + value.length
    if (next > limit) {
      // Stop as soon as the limit is passed. The declared size is never trusted.
      await reader.cancel().catch(() => {})
      throw Error(en.attachmentArchiveLimit)
    }
    if (next > result.length) {
      const larger = new Uint8Array(Math.min(limit, Math.max(next, result.length * 2)))
      larger.set(result)
      result = larger
    }
    result.set(value, size)
    size = next
  }
  return result.subarray(0, size)
}
async function expand(data: Uint8Array, format: "gzip" | "deflate-raw", left: Allowance, hint: number) {
  const result = await inflate(data, format, left.bytes, hint)
  left.bytes -= result.length
  return result
}
// A gzip file ends with its uncompressed size.
const gunzip = (data: Uint8Array, left: Allowance) =>
  expand(data, "gzip", left, data.length < 18 ? 0 : viewOf(data).getUint32(data.length - 4, true))

const unsafePath = /^[\\/]|^[a-z]:|(?:^|[\\/])\.\.(?:[\\/]|$)|\0/i
const blockedEntries = new Set([...executables, ...scripts, ...risky])
function blockedEntry(name: string) {
  const folders = name.toLowerCase().split(/[\\/]/)
  const file = folders.pop()!.replace(/[. ]+$/, "")
  return file === "vbaproject.bin" || blockedEntries.has(extension(file)) || folders.some(folder => folder.endsWith(".app"))
}
const entryError = (path: string) => Error(translate("attachmentEntry", { name: path.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 200) }))

interface ZipEntry { path: string; packed: Uint8Array; stored: boolean; size: number }
export function zipEntries(data: Uint8Array, limit: number) {
  const view = viewOf(data)
  const u16 = (at: number) => view.getUint16(at, true), u32 = (at: number) => view.getUint32(at, true)
  let end = data.length - 22
  const lowest = Math.max(0, end - 65535)
  while (end >= lowest && !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === data.length)) end--
  if (end < lowest) throw Error(en.attachmentArchive)
  const count = u16(end + 10), directory = u32(end + 16)
  if (count > limit) throw Error(en.attachmentArchiveLimit)
  const entries: ZipEntry[] = []
  const spans: [number, number][] = []
  let at = directory
  for (let i = 0; i < count; i++) {
    const method = u16(at + 10), packed = u32(at + 20), length = u16(at + 28), local = u32(at + 42)
    const name = data.subarray(at + 46, at + 46 + length), path = utf8(name)
    // Directories (4) and regular files (8) are fine. Links, devices, pipes and sockets are not.
    const kind = u32(at + 38) >>> 28
    const start = local + 30 + length + u16(local + 28)
    if (u32(at) !== 0x02014b50 || u32(local) !== 0x04034b50 || u16(local + 26) !== length ||
        !name.every((byte, j) => byte === data[local + 30 + j]) || start + packed > directory ||
        (u16(at + 8) | u16(local + 6)) & 1 || u16(local + 8) !== method ||
        (method !== 0 && method !== 8) || ![0, 4, 8].includes(kind) || unsafePath.test(path))
      throw Error(en.attachmentArchive)
    spans.push([local, start + packed])
    if (!path.endsWith("/")) entries.push({ path, packed: data.subarray(start, start + packed), stored: method === 0, size: u32(at + 24) })
    at += 46 + length + u16(at + 30) + u16(at + 32)
  }
  // Other tools may read entries that the directory hides or that overlap.
  let cursor = 0
  for (const [start, stop] of [...spans.sort((a, b) => a[0] - b[0]), [directory, directory]]) {
    if (start < cursor || find(data, "PK\x03\x04", cursor, start) >= 0) throw Error(en.attachmentArchive)
    cursor = stop
  }
  if (at !== directory + u32(end + 12) || new Set(entries.map(e => e.path)).size !== entries.length)
    throw Error(en.attachmentArchive)
  return entries
}
export async function unzip(entry: ZipEntry, left: Allowance) {
  if (entry.size > left.bytes) throw Error(en.attachmentArchiveLimit)
  const data = entry.stored ? entry.packed : await expand(entry.packed, "deflate-raw", left, entry.size)
  if (entry.stored) left.bytes -= data.length
  if (data.length !== entry.size) throw Error(en.attachmentArchive)
  return data
}

function tarEntries(data: Uint8Array, left: Allowance) {
  const entries: { path: string; data: Uint8Array }[] = []
  let at = 0, long = ""
  while (at + 512 <= data.length && data[at]) {
    const block = data.subarray(at, at + 512)
    const size = octal(block, 124, 12), kind = String.fromCharCode(block[156] || 48)
    const content = data.subarray(at + 512, at + 512 + size)
    if (!tar(block) || !(size >= 0) || content.length !== size) throw Error(en.attachmentArchive)
    at += 512 + Math.ceil(size / 512) * 512
    // GNU and PAX records carry long names for the next entry.
    if (kind === "L") {
      long = decode(content, 0, size)
      continue
    }
    if (kind === "x" || kind === "g") {
      const record = utf8(content)
      if (/(?:^|\n)\d+ (?:linkpath|size|GNU\.sparse[^=\n]*)=/.test(record) || (kind === "g" && /(?:^|\n)\d+ path=/.test(record)))
        throw Error(en.attachmentArchive)
      long = record.match(/(?:^|\n)\d+ path=([^\n]*)/)?.[1] ?? long
      continue
    }
    const prefix = starts(block, "ustar\0", 257) ? decode(block, 345, 155) : ""
    const path = long || (prefix && prefix + "/") + decode(block, 0, 100)
    long = ""
    // Only regular files and folders. Links and devices could reach outside the archive.
    if (!"057".includes(kind) || unsafePath.test(path)) throw Error(en.attachmentArchive)
    if (--left.entries < 0) throw Error(en.attachmentArchiveLimit)
    if (kind !== "5" && !path.endsWith("/")) entries.push({ path, data: content })
  }
  if (data.subarray(at).some(byte => byte)) throw Error(en.attachmentArchive)
  return entries
}

// macOS adds these records to archives. Accept them only when they really are metadata.
const appleMetadata = (path: string, data: Uint8Array) => /(?:^|\/)\._[^/]*$/.test(path) && starts(data, "\0\x05\x16\x07") ||
  /(?:^|\/)\.DS_Store$/.test(path) && starts(data, "\0\0\0\x01Bud1")

/** Opens an archive in memory and holds every file to the same rules as a direct upload. */
async function readArchive(data: Uint8Array, name: string, left: Allowance, depth: number) {
  const ext = extension(name), stem = name.slice(0, name.length - ext.length)
  if (!limits.extracted_extensions.includes(ext)) {
    if (!ext.startsWith(".tar") && ext !== ".7z" && blockedEntry(stem)) throw entryError(stem)
    return
  }
  if (depth > limits.max_depth) throw Error(en.attachmentArchiveLimit)
  const manifest: ManifestEntry[] = []
  const texts: string[] = []
  let truncated = false, length = 0
  async function add(path: string, bytes: Uint8Array) {
    if (appleMetadata(path, bytes)) return
    if (blockedEntry(path)) throw entryError(path)
    const file = await inspectFile(path, undefined, bytes, left, depth + 1).catch((e: Error) => {
      throw e.message === en.attachmentArchiveLimit || e.message.startsWith(en.attachmentEntry.split("{{")[0]) ? e : entryError(path)
    })
    manifest.push({ path, size_bytes: bytes.length, category: file.category },
      ...(file.manifest ?? []).map(entry => ({ ...entry, path: path + "/" + entry.path })))
    if (!file.text) return
    const text = "## " + path + "\n" + file.text.slice(0, Math.min(ENTRY_TEXT, Math.max(0, MAX_TEXT - length)))
    truncated ||= file.text_truncated || file.text.length > ENTRY_TEXT || length + file.text.length > MAX_TEXT
    length += text.length
    texts.push(text)
  }
  if (ext === ".zip") {
    const entries = zipEntries(data, left.entries)
    left.entries -= entries.length
    // Names are checked first, so a blocked file is never decompressed.
    for (const { path } of entries) if (blockedEntry(path)) throw entryError(path)
    for (const entry of entries) await add(entry.path, await unzip(entry, left))
  } else if (ext === ".gz") {
    if (--left.entries < 0) throw Error(en.attachmentArchiveLimit)
    const named = data[3] & 8 ? decode(data, 10 + (data[3] & 4 ? 2 + (data[10] | data[11] << 8) : 0), 1024) : ""
    for (const path of [stem, named]) if (blockedEntry(path)) throw entryError(path)
    await add(stem, await gunzip(data, left))
  } else {
    const entries = tarEntries(ext === ".tar" ? data : await gunzip(data, left), left)
    for (const { path } of entries) if (blockedEntry(path)) throw entryError(path)
    for (const entry of entries) await add(entry.path, entry.data)
  }
  return { manifest, text: texts.join("\n\n"), truncated }
}

const entities: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'", nbsp: " " }
function plain(xml: string) {
  return xml.replace(/<[^<>]*>/g, "").replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,5}));/gi, (raw, number, hex, name) => {
    if (name) return entities[name] ?? raw
    const code = number ? Number(number) : parseInt(hex, 16)
    return code <= 0x10ffff ? String.fromCodePoint(code) : ""
  })
}
const attribute = (tag: string, name: string) => plain(tag.match(new RegExp("\\s" + name + '="([^"]*)"'))?.[1] ?? "")
const tidy = (text: string) => text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()

function wordText(xml: string) {
  return xml.split("</w:p>").map(part => {
    const level = Number(part.match(/<w:pStyle w:val="\D{0,40}?(\d)"/)?.[1] ?? 0)
    const text = plain(part.replace(/<w:(delText|instrText)\b[^<>]*>[^<]*<\/w:\1>/g, "").replace(/<w:(?:tab|br)\b[^<>]*>/g, "\t")).trim()
    return level && text ? "#".repeat(Math.min(level, 6)) + " " + text : text
  }).join("\n")
}
function sheetText(xml: string, shared: string[]) {
  let text = ""
  for (const row of xml.split("</row>")) {
    const cells: string[] = []
    for (const part of row.split("</c>")) {
      const start = part.lastIndexOf("<c ")
      if (start < 0) continue
      const tag = part.slice(start, part.indexOf(">", start) + 1), content = part.slice(start + tag.length)
      const value = content.indexOf("<v>")
      const raw = plain(value < 0 ? content : content.slice(value))
      // Skipped cells keep their column.
      const column = [...attribute(tag, "r").replace(/\d/g, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)
      while (cells.length < Math.min(column - 1, 256)) cells.push("")
      cells.push(attribute(tag, "t") === "s" ? shared[Number(raw)] ?? "" : raw)
    }
    if (cells.length) text += cells.join("\t") + "\n"
    if (text.length > MAX_TEXT) break
  }
  return text
}
function openDocumentText(xml: string, sheet: boolean) {
  const body = xml.slice(Math.max(0, xml.indexOf("<office:body")))
  return plain(body.replace(/<text:h\b[^<>]*>/g, "\n# ").replace(/<\/text:h>/g, "\n")
    .replace(/<table:table\s[^<>]*>/g, tag => "\n## Sheet: " + attribute(tag, "table:name") + "\n")
    .replace(/<draw:page\s[^<>]*>/g, tag => "\n## Slide: " + attribute(tag, "draw:name") + "\n")
    .replace(/<\/table:table-cell>|<text:tab\/>/g, "\t").replace(/<\/table:table-row>/g, "\n")
    .replace(/<text:s\b[^<>]*>/g, " ").replace(/<\/text:p>/g, sheet ? " " : "\n"))
}
function bookText(html: string) {
  return plain(html.replace(/<(style|script|title)\b[^<>]*>[^<]*<\/\1>/gi, "").replace(/<h([1-6])\b[^<>]*>/gi, "\n# ")
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>|<br\b[^<>]*>/gi, "\n"))
}

/** Reads Office, OpenDocument and EPUB packages. Only the parts that hold text are decompressed. */
async function readPackage(data: Uint8Array, ext: string, content_type: string, left: Allowance) {
  const entries = zipEntries(data, limits.max_package_entries)
  const names = entries.map(entry => entry.path), folder = officeFolders[ext]
  // OpenDocument and EPUB store their type uncompressed as the first entry.
  const [first] = entries
  if (folder ? !names.includes("[Content_Types].xml") || !names.some(name => name.startsWith(folder))
    : first?.path !== "mimetype" || !first.stored || utf8(first.packed).trim() !== content_type) throw Error(en.attachmentMismatch)
  // Excel saves inert printer settings as .bin files.
  if (names.some(name => blockedEntry(name) && !(folder && /(?:^|\/)printerSettings\/printerSettings\d*\.bin$/.test(name))))
    throw Error(en.attachmentArchive)
  const read = async (path: string) => {
    const entry = entries.find(x => x.path === path)
    return entry ? utf8(await unzip(entry, left)) : ""
  }
  if (ext === ".docx") return wordText(await read("word/document.xml"))
  if (ext === ".odt" || ext === ".odp" || ext === ".ods") return openDocumentText(await read("content.xml"), ext === ".ods")
  let text = ""
  if (ext === ".epub") {
    for (const name of names.filter(name => /\.x?html?$/i.test(name))) {
      if (text.length > MAX_TEXT) break
      text += bookText(await read(name)) + "\n"
    }
  } else if (ext === ".pptx") {
    const number = (name: string) => Number(name.match(/\d+/)![0])
    for (const name of names.filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => number(a) - number(b))) {
      if (text.length > MAX_TEXT) break
      text += "## Slide " + number(name) + "\n" + tidy(plain((await read(name)).replace(/<\/a:p>|<a:br\b[^<>]*>/g, "\n"))) + "\n\n"
    }
  } else {
    const shared = (await read("xl/sharedStrings.xml")).split("</si>").map(part => plain(part).trim())
    const targets = new Map(((await read("xl/_rels/workbook.xml.rels")).match(/<Relationship\s[^<>]*>/g) ?? [])
      .map(tag => [attribute(tag, "Id"), attribute(tag, "Target").replace(/^\/?(?:xl\/)?/, "xl/")]))
    for (const tag of (await read("xl/workbook.xml")).match(/<sheet\s[^<>]*>/g) ?? []) {
      if (text.length > MAX_TEXT) break
      text += "## Sheet: " + attribute(tag, "name") + "\n" + sheetText(await read(targets.get(attribute(tag, "r:id")) ?? ""), shared) + "\n"
    }
  }
  return text
}

const rtfHidden = new Set(["fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "themedata", "datastore",
  "listtable", "listoverridetable", "rsidtbl"])
const rtfBreaks = new Map([["par", "\n"], ["line", "\n"], ["row", "\n"], ["tab", "\t"], ["cell", "\t"]])
// Windows-1252 characters for bytes 0x80 to 0x9f.
const cp1252 = "\u20ac\ufffd\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\ufffd\u017d\ufffd" +
  "\ufffd\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\ufffd\u017e\u0178"

function rtfText(source: string) {
  let out = "", hidden = false, fallback = false
  const groups: boolean[] = []
  const tokens = source.matchAll(/\\([a-z]+)(-?\d+)? ?|\\'([\da-f]{2})|\\([^a-z])|([{}])|([^\\{}\r\n]+)/gi)
  for (const [, word, value, hex, symbol, brace, text] of tokens) {
    if (brace === "{") groups.push(hidden)
    else if (brace) hidden = groups.pop() ?? false
    else if (symbol === "*" || rtfHidden.has(word)) hidden = true
    else if (hidden) continue
    else if (word === "u") {
      out += String.fromCharCode(Number(value) & 0xffff)
      fallback = true
    } else if (word) out += rtfBreaks.get(word) ?? ""
    else {
      const byte = parseInt(hex, 16)
      const plain = text ?? (hex ? cp1252[byte - 0x80] ?? String.fromCharCode(byte)
        : symbol === "~" ? " " : /[\\{}\n]/.test(symbol) ? symbol : "")
      // One fallback character follows each Unicode escape.
      out += fallback ? plain.slice(1) : plain
      fallback = false
    }
    if (out.length >= MAX_TEXT) break
  }
  return out.trim()
}

const pdfEscapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "", f: "", "\n": "", "\r": "" }
function pdfString(value: string) {
  if (value.startsWith("\xfe\xff")) return value.slice(2).replace(/([\s\S])([\s\S])/g, (_, a, b) => String.fromCharCode(a.charCodeAt(0) << 8 | b.charCodeAt(0)))
  // Glyph numbers of embedded font subsets are not readable text.
  if (/[\0-\x08\x0e-\x1f]/.test(value)) return ""
  return value.replace(/[\x80-\x9f]/g, c => cp1252[c.charCodeAt(0) - 0x80])
}
// Walks a page's drawing operators once and keeps the strings they show.
function pdfOperators(source: string) {
  const token = /-?\d*\.?\d+|[A-Za-z*'"][A-Za-z\d*]*/y
  let out = "", shown = "", y = 0
  let numbers: number[] = []
  const line = () => { if (out && !out.endsWith("\n")) out += "\n" }
  for (let i = 0; i < source.length && out.length < MAX_TEXT;) {
    if (source[i] === "(") {
      let value = "", depth = 1
      for (i++; i < source.length; i++) {
        let c = source[i]
        if (c === "\\") {
          const code = source.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0]
          i += code?.length ?? 1
          c = code ? String.fromCharCode(parseInt(code, 8) & 255) : pdfEscapes[source[i]] ?? source[i] ?? ""
        } else if (c === "(") depth++
        else if (c === ")" && !--depth) break
        value += c
      }
      i++
      shown += pdfString(value)
      continue
    }
    if (source[i] === "<" && source[i + 1] !== "<") {
      const end = source.indexOf(">", i)
      if (end < 0) break
      shown += pdfString((source.slice(i + 1, end).match(/[\da-f]{2}/gi) ?? []).map(x => String.fromCharCode(parseInt(x, 16))).join(""))
      i = end + 1
      continue
    }
    token.lastIndex = i
    const word = token.exec(source)?.[0]
    if (!word) {
      i += source[i] === "<" ? 2 : 1
      continue
    }
    i += word.length
    const number = Number(word)
    if (!Number.isNaN(number)) {
      // A wide gap inside a TJ array separates words.
      if (shown && number < -180) shown += " "
      numbers = [...numbers.slice(-5), number]
      continue
    }
    if (word === "'" || word === '"' || word === "T*") line()
    if (word === "Td" || word === "TD") numbers.at(-1) ? line() : out += " "
    if (word === "Tm" && numbers.at(-1) !== y) {
      line()
      y = numbers.at(-1) ?? 0
    }
    if (word === "Tj" || word === "TJ" || word === "'" || word === '"') out += shown
    if (word === "ET") line()
    shown = ""
    numbers = []
  }
  return out
}
async function readPdf(data: Uint8Array) {
  let pages = 0
  for (let at = find(data, "/Count "); at >= 0; at = find(data, "/Count ", at + 7))
    pages = Math.max(pages, parseInt(decode(data, at + 7, 8)) || 0)
  let text = "", room = 20 * MB
  if (find(data, "/Encrypt") >= 0) return { text, pages }
  for (let at = 0; text.length < MAX_TEXT && room > 0;) {
    const start = find(data, "stream", at)
    if (start < 0) break
    at = start + 6
    if (starts(data, "end", start - 3)) continue
    const before = binary(data.subarray(Math.max(0, start - 2000), start))
    const header = before.slice(Math.max(0, before.lastIndexOf(" obj")))
    const from = at + (data[at] === 13 ? 2 : 1)
    const length = Number(header.match(/\/Length\s+(\d+)(?!\d|\s+\d+\s+R)/)?.[1] ?? NaN)
    let end = from + length
    if (!(length >= 0 && find(data, "endstream", end, end + 12) >= 0)) {
      end = find(data, "endstream", from)
      if (end < 0) break
      at = end
      if (data[end - 1] === 10) end--
      if (data[end - 1] === 13) end--
    } else at = end
    const filters: string[] = header.match(/\/(?:FlateDecode|Fl|LZWDecode|ASCII\w+Decode|RunLengthDecode|DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/g) ?? []
    const packed = filters.length === 1 && filters[0] === "/FlateDecode"
    if ((filters.length && !packed) || /\/Subtype\s*\/Image|\/Type\s*\/(?:XRef|ObjStm|Metadata)|\/Length1|\/FunctionType/.test(header)) continue
    const raw = data.subarray(from, Math.max(from, end))
    // Skip a damaged or oversized stream and keep the rest of the document.
    const content = packed ? await inflate(raw, "deflate", Math.min(room, 5 * MB)).catch(() => null) : raw.subarray(0, 5 * MB)
    room -= content?.length ?? 5 * MB
    if (content && find(content, "BT") >= 0) text += pdfOperators(binary(content)) + "\n"
  }
  return { text: tidy(text), pages }
}

function imageSize(data: Uint8Array, content_type: string): Details {
  const view = viewOf(data)
  const size = (width: number, height: number) => width > 0 && height > 0 ? { width, height } : {}
  try {
    if (content_type === "image/png") return size(view.getUint32(16), view.getUint32(20))
    if (content_type === "image/gif") return size(view.getUint16(6, true), view.getUint16(8, true))
    if (content_type === "image/bmp") return view.getUint32(14, true) === 12 ? size(view.getUint16(18, true), view.getUint16(20, true))
      : size(view.getInt32(18, true), Math.abs(view.getInt32(22, true)))
    if (content_type === "image/webp") {
      if (starts(data, "VP8X", 12)) return size((view.getUint32(24, true) & 0xffffff) + 1, (view.getUint32(26, true) >>> 8) + 1)
      if (starts(data, "VP8L", 12)) {
        const bits = view.getUint32(21, true)
        return size((bits & 0x3fff) + 1, (bits >>> 14 & 0x3fff) + 1)
      }
      return size(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff)
    }
    if (content_type === "image/jpeg") {
      for (let at = 2; data[at] === 0xff;) {
        const marker = data[at + 1]
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return size(view.getUint16(at + 7), view.getUint16(at + 5))
        at += marker === 0xff ? 1 : 2 + view.getUint16(at + 2)
      }
      return {}
    }
    const box = find(data, "ispe", 0, 65536)
    return box < 0 ? {} : size(view.getUint32(box + 8), view.getUint32(box + 12))
  } catch {
    return {}
  }
}
function duration(data: Uint8Array, content_type: string): Details {
  const view = viewOf(data)
  const seconds = (value: number) => value > 0 && Number.isFinite(value) ? { duration_s: Math.round(value * 10) / 10 } : {}
  try {
    if (content_type === "audio/wav") {
      const chunk = find(data, "data", 12, 65536)
      return chunk < 0 ? {} : seconds(view.getUint32(chunk + 4, true) / view.getUint32(28, true))
    }
    if (content_type === "audio/flac") return seconds(((data[21] & 15) * 2 ** 32 + view.getUint32(22)) / (view.getUint32(18) >>> 12))
    const box = brands(data) ? find(data, "mvhd") : -1
    if (box < 0) return {}
    return data[box + 4] === 1 ? seconds((view.getUint32(box + 28) * 2 ** 32 + view.getUint32(box + 32)) / view.getUint32(box + 24))
      : seconds(view.getUint32(box + 20) / view.getUint32(box + 16))
  } catch {
    return {}
  }
}

function outlineOf(text: string, ext: string) {
  if (ext === ".csv" || ext === ".tsv") return ["Columns: " + text.slice(0, 400).split(/\r?\n/)[0]]
  if (ext === ".json") {
    try {
      const value = JSON.parse(text)
      const keys = Object.keys(Array.isArray(value) ? value[0] ?? {} : value ?? {})
      if (keys.length && typeof value === "object") return ["Keys: " + keys.slice(0, 40).join(", ").slice(0, 400)]
    } catch { /* Invalid JSON is still readable text. */ }
  }
  return headings(text)
}

/** Checks the name, declared type, size and content. The stored type always comes from this policy. */
async function inspectFile(filename: unknown, declared: unknown, data: Uint8Array, left: Allowance, depth: number): Promise<Inspected> {
  const name = sanitizeFilename(filename)
  const ext = extension(name)
  if (declared != null && typeof declared !== "string") throw Error(en.attachmentInvalid)
  const sent = (declared ?? "").split(";")[0].trim().toLowerCase()
  const matches = categories.flatMap(([category, { max_bytes, types }]) =>
    types.filter(x => x.extensions.includes(ext)).map(x => ({ category, max_bytes, ...x })))
  // A .webm file is video unless it was sent as audio.
  const match = matches.find(x => x.content_type === sent) ?? matches.at(-1)
  const decision = decide("attachment-check", {
    extension: ext, sent, category: match?.category ?? "", size: data.length, max_bytes: match?.max_bytes, nested: depth > 0,
    accepted: match && [match.content_type, ...match.aliases],
    blocked_extensions: ATTACHMENT_POLICY.blocked_extensions, blocked_types: ATTACHMENT_POLICY.blocked_content_types,
  })
  if (decision === "attachmentTooLarge") throw tooLarge(match!.max_bytes)
  if (!match || (decision && decision !== "empty_entry")) throw Error(en[decision as keyof typeof en])
  const { category, content_type } = match
  const result: Inspected = { name, content_type, category, details: {}, outline: [], text: "", text_truncated: false, extracted: false }
  // An empty file inside an archive is harmless. A direct upload must have content.
  if (decision === "empty_entry") return result

  const body = starts(data, "\xef\xbb\xbf") ? data.subarray(3) : data
  // Rust attributes such as #![no_std] look like a shebang but are not one.
  if (programs.some(signature => starts(body, signature)) && !(ext === ".rs" && starts(body, "#![")))
    throw Error(en.attachmentUnsafe)
  const packaged = packages.includes(ext)
  const signature = signatures[content_type] ?? (packaged ? zip : undefined)
  if (signature && !signature(data)) throw Error(en.attachmentMismatch)

  let text = ""
  try {
    if (category === "archive") {
      const archive = await readArchive(data, name, left, depth)
      if (!archive) return result
      result.manifest = archive.manifest
      result.details.entry_count = archive.manifest.length
      result.text_truncated = archive.truncated
      text = archive.text
    } else if (packaged) text = tidy(await readPackage(data, ext, content_type, left))
    else if (category === "pdf") {
      const pdf = await readPdf(data)
      text = pdf.text
      if (pdf.pages) result.details.pages = pdf.pages
    } else if (category === "image") result.details = imageSize(data, content_type)
    else if (category === "audio" || category === "video") result.details = duration(data, content_type)
    else {
      try {
        text = new TextDecoder("utf-8", { fatal: !signature, ignoreBOM: false }).decode(data)
      } catch {
        throw Error(en.attachmentMismatch)
      }
      if (!signature && text.includes("\0")) throw Error(en.attachmentMismatch)
      if (activeContent.test(text)) throw Error(en.attachmentUnsafe)
      if (ext === ".rtf") text = rtfText(text)
    }
  } catch (e) {
    // Offsets outside the file mean a damaged or forged archive.
    throw e instanceof RangeError ? Error(en.attachmentArchive) : e
  }
  // Storage encodes text as well-formed UTF-8, so never cut through a character.
  result.text = text.slice(0, MAX_TEXT).replace(/[\ud800-\udbff]$/, "")
  result.text_truncated ||= text.length > MAX_TEXT
  result.extracted = !!text || !!result.manifest
  result.outline = text && category !== "archive" ? outlineOf(result.text, ext) : []
  return result
}
export const inspectAttachment = (filename: unknown, declared: unknown, data: Uint8Array) =>
  inspectFile(filename, declared, data, allowance(data), 0)

// Decode in pieces so a large file never exists as a second full-size string.
function decodeBase64(value: unknown) {
  if (typeof value !== "string") throw Error(en.attachmentInvalid)
  const size = Math.floor(value.length * 3 / 4) - (value.match(/={1,2}$/)?.[0].length ?? 0)
  if (size > largest) throw tooLarge(largest)
  const data = new Uint8Array(size)
  let length = 0
  try {
    for (let i = 0; i < value.length; i += 65536) {
      const part = atob(value.slice(i, i + 65536))
      for (let j = 0; j < part.length; j++) data[length++] = part.charCodeAt(j)
    }
  } catch {
    throw Error(en.attachmentInvalid)
  }
  if (length !== size) throw Error(en.attachmentInvalid)
  return data
}

/** Reads multipart form data with a file field, or JSON with data_base64. */
export async function readUpload(req: Request) {
  if (/^multipart\/form-data\b/i.test(req.headers.get("Content-Type") ?? "")) {
    const form = await req.formData().catch(() => null)
    const file = form?.get("file") as File | string | null | undefined
    if (!form || !file || typeof file === "string") throw Error(en.attachmentInvalid)
    if (file.size > largest) throw tooLarge(largest)
    return { name: file.name, content_type: file.type, data: new Uint8Array(await file.arrayBuffer()),
      space_id: form.get("space_id") || undefined, thread_id: form.get("thread_id") || undefined }
  }
  const d = await req.json<Record<string, unknown>>().catch(() => null)
  if (!d || typeof d !== "object") throw Error(en.attachmentInvalid)
  return { name: d.name, content_type: d.content_type, data: decodeBase64(d.data_base64),
    space_id: d.space_id || undefined, thread_id: d.thread_id || undefined }
}

const key = (id: string) => "upload/" + id
const inspectionKey = (id: string) => "extract/" + id
export const attachmentRecord = (db: SyncKvStorage, id: string) => db.get<StoredAttachment>(key(id))
export const ownsAttachment = (record: StoredAttachment, { user, workspace }: Context) =>
  record.owner_user_id === user && record.workspace_id === workspace

export function attachmentRef(record: StoredAttachment): AttachmentRef {
  const { owner_user_id, workspace_id, prefix, space_id, thread_id, shared_spaces, object, ...ref } = record
  return ref
}

export async function saveAttachment(db: SyncKvStorage, store: ObjectStore, { user, workspace, prefix }: Context,
                                     upload: Awaited<ReturnType<typeof readUpload>>, target: { space_id?: string; thread_id?: string }) {
  const { name, content_type, category, details, ...inspection } = await inspectAttachment(upload.name, upload.content_type, upload.data)
  const object = await store.put("attachment", upload.data, content_type)
  const id = crypto.randomUUID()
  // created_at is the anchor for a future retention setting. Nothing expires today.
  const record: StoredAttachment = {
    name, content_type, category, ...details, id, size_bytes: object.size_bytes, download_url: "/api/attachments/" + id,
    created_at: object.created_at, owner_user_id: user, workspace_id: workspace, prefix, ...target, shared_spaces: [], object,
  }
  db.put(inspectionKey(id), inspection)
  db.put(key(id), record)
  return attachmentRef(record)
}

function dataUrl(content_type: string, data: Uint8Array) {
  let text = "data:" + content_type + ";base64,"
  // A multiple of three keeps each piece free of padding.
  for (let i = 0; i < data.length; i += 6144) text += btoa(String.fromCharCode(...data.subarray(i, i + 6144)))
  return text
}
const visible = (record: StoredAttachment) =>
  visionTypes.includes(record.content_type) && record.size_bytes <= ATTACHMENT_POLICY.max_inline_image_bytes

export async function inspection(db: SyncKvStorage, record: StoredAttachment, store: ObjectStore) {
  const saved = db.get<Inspection>(inspectionKey(record.id))
  return {
    attachment: attachmentRef(record), workspace_id: record.workspace_id,
    inspection: {
      ...(saved ?? { outline: [], text: "", text_truncated: false, extracted: false }),
      ...(visible(record) && { image_data_url: dataUrl(record.content_type, await store.get(record.object)) }),
    },
  }
}

/** Files of a conversation, newest first, for the context budget and the job. */
export function conversationFiles(db: SyncKvStorage, messages: { attachments?: AttachmentRef[] }[]) {
  const found: { file: ContextFile; job: JobFile }[] = []
  const seen = new Set<string>()
  let text = 4 * MB, images = 10, bytes = VISION_BYTES
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const { id } of messages[i].attachments ?? []) {
      const record = seen.has(id) || found.length >= 50 ? undefined : attachmentRecord(db, id)
      seen.add(id)
      if (!record) continue
      const { name, category, size_bytes, content_type, width, height, duration_s, pages, workspace_id } = record
      const saved = text > 0 ? db.get<Inspection>(inspectionKey(id)) : undefined
      text -= saved?.text.length ?? 0
      const vision = visible(record) && images > 0 && size_bytes <= bytes
      if (vision) {
        images--
        bytes -= size_bytes
      }
      // Extracted text never replaces the whole PDF or archive.
      const partial = category === "pdf" || category === "archive"
      found.push({
        file: {
          id, name, category, size_bytes, text: saved?.text, outline: saved?.outline, entries: saved?.manifest?.map(entry => entry.path),
          details: { width, height, duration_s, pages }, truncated: saved?.extracted ? partial || saved.text_truncated : !vision,
          current: i === messages.length - 1, ...(vision && { image_tokens: IMAGE_TOKENS }),
        },
        job: {
          source: "attachment", workspace_id, id, name, category, size_bytes, content_type,
          download_path: record.download_url, searchable: true, ...(saved?.manifest && { manifest: saved.manifest }), ...(vision && { vision }),
        },
      })
    }
  }
  return found
}

/**
 * Adds image data right before a job is sent. The queued copy keeps only references, because storage
 * values are limited to 2 MB. Stored files never change, so an approved retry sends the same request.
 */
export async function withImages<T extends { attachments?: JobFile[] }>(body: T, db: SyncKvStorage, store: (prefix: string) => ObjectStore): Promise<T> {
  if (!body.attachments?.some(file => file.vision)) return body
  const attachments = await Promise.all(body.attachments.map(async file => {
    if (!file.vision) return file
    const record = attachmentRecord(db, file.id)
    if (!record) throw Error(en.attachmentMissing)
    return { ...file, image_data_url: dataUrl(record.content_type, await store(record.prefix).get(record.object)) }
  }))
  return { ...body, attachments }
}

/** Resolves attachment_ids for a new message. Only the uploader can attach a file. */
export function resolveAttachments(db: SyncKvStorage, context: Context, ids: unknown) {
  if (ids == null) return []
  if (!Array.isArray(ids)) throw Error(en.attachmentMissing)
  const { max_attachments_per_message, max_total_bytes } = ATTACHMENT_POLICY
  const check = (count: number, bytes: number) => decide("attachment-total",
    { count, bytes, max_count: max_attachments_per_message, max_bytes: max_total_bytes })
  if (check(ids.length, 0)) throw Error(translate("attachmentCount", { limit: max_attachments_per_message }))
  const records = [...new Set<unknown>(ids)].map(id => {
    const record = typeof id === "string" ? attachmentRecord(db, id) : undefined
    if (!record || !ownsAttachment(record, context)) throw Error(en.attachmentMissing)
    return record
  })
  if (check(records.length, records.reduce((total, record) => total + record.size_bytes, 0)))
    throw Error(translate("attachmentTotal", { limit: max_total_bytes / MB }))
  return records.map(attachmentRef)
}

/** Lets participants of a space download files posted there. */
export function shareAttachments(db: SyncKvStorage, refs: AttachmentRef[], space: string) {
  for (const { id } of refs) {
    const record = attachmentRecord(db, id)
    if (record && !record.shared_spaces.includes(space))
      db.put(key(id), { ...record, shared_spaces: [...record.shared_spaces, space] })
  }
}

/** Messages may omit text only when they carry files. */
export const blank = (value: unknown) => value == null || (typeof value === "string" && !value.trim())

export function attachmentResponse(record: StoredAttachment, data: Uint8Array, inline: boolean) {
  const disposition = decide("attachment-disposition",
    { inline, content_type: record.content_type, inline_types: ATTACHMENT_POLICY.inline_content_types })
  const encoded = encodeURIComponent(record.name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16))
  return new Response(data, { headers: {
    "Content-Type": record.content_type,
    "Content-Disposition": disposition +
      '; filename="' + record.name.replace(/[^\x20-\x7e]|["\\%]/g, "_") + '"; filename*=UTF-8\'\'' + encoded,
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, max-age=3600",
  } })
}
