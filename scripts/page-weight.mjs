// Fails when opening the chat page needs more compressed data than allowed. Raise a limit only on purpose, with the reason in the commit.
// Usage: node scripts/page-weight.mjs [first visit in KB] [later visits in KB]
import { register } from "node:module"
import { gzipSync } from "node:zlib"
register("./loader.mjs", import.meta.url)
const { runtime } = await import("../src/runtime.ts")
const { html } = await import("../src/ui.ts")

const [first = 185, later = 4] = process.argv.slice(2).map(Number)
const service = runtime({}, new Map(), {}, async () => {})
const size = (body, type) => (type === "font/woff2" ? body : gzipSync(body)).length / 1000
let failed = false
for (const lang of ["en", "es"]) {
  const page = html(lang), sizes = new Map([["page", size(page)]])
  const visit = async (path) => {
    if (sizes.has(path)) return
    const res = await service.fetch(new Request("https://bots.test" + path))
    if (res.status !== 200) throw Error(path + " answers " + res.status)
    const type = res.headers.get("Content-Type"), body = Buffer.from(await res.arrayBuffer())
    sizes.set(path, size(body, type))
    if (type.startsWith("text/css")) for (const [, name] of body.toString().matchAll(/url\(["']?(?!data:)([^"')]+)/g)) {
      const { pathname, search } = new URL(name, "https://bots.test" + path)
      await visit(pathname + search)
    }
  }
  for (const [, path] of page.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="(\/[^"]+)"/g)) await visit(path)
  const total = [...sizes.values()].reduce((sum, kb) => sum + kb)
  for (const [name, kb] of sizes) console.log(kb.toFixed(1).padStart(7), "KB", name)
  for (const [visit, kb, limit] of [["first visit", total, first], ["later visits", sizes.get("page"), later]]) {
    console.log(kb.toFixed(1).padStart(7), "KB", lang, visit + ", limit", limit, "KB")
    failed ||= !(kb <= limit)
  }
}
if (failed) {
  console.error("The page is heavier than its limit.")
  process.exitCode = 1
}
