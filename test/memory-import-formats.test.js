import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
import { zip } from "./support/zip.mjs"
register("../scripts/loader.mjs", import.meta.url)
const { parseImport, ImportError } = await import("../src/memory-import.ts")

const paste = (text, format = "auto") => parseImport({ format, text })
const upload = (name, data, format = "auto") => parseImport({ format, file: new File([data], name) })
const archive = files => upload("memory.zip", zip(files))
const contents = result => result.items.map(item => item.content)
const invalid = { name: "Error", code: "invalid_request", status: 400 }
const tooBig = { code: "import_too_large", status: 413 }

test("ChatGPT exports use the author's role and only explicit or learnable statements", async () => {
  const message = (role, ...parts) => ({ message: { author: { role }, content: { parts } } })
  const data = JSON.stringify([{ mapping: {
    root: { message: null },
    first: message("user", "I prefer short messages. Is it raining?", "Remember that I have a dog!"),
    second: message("assistant", "I love rain!"),
    third: message("system", "Always use cats"),
    last: message("user", "My goal is to learn Spanish."),
  } }])
  for (const result of [await paste(data), await paste(data, "chatgpt_export"), await upload("conversations.json", data),
    await archive([{ name: "export/conversations.json", data }, { name: "other.json", data }])]) {
    assert.equal(result.format_detected, "chatgpt_export")
    assert.equal(result.source, "chatgpt")
    assert.deepEqual(contents(result), ["I prefer short messages.", "I have a dog!", "My goal is to learn Spanish."])
    assert.equal(result.skipped, 3)
  }
  const messages = Array.from({ length: 2100 }, () => ({ role: "user", content: "hello" }))
  messages.push({ role: "user", content: "I love trains" }, { role: "assistant", content: "I love cars" })
  assert.deepEqual(contents(await paste(JSON.stringify({ messages }))), ["I love trains"])
})

test("a format hint, project metadata or an entries wrapper cannot bypass the speaker filter", async () => {
  const ignored = { role: "assistant", content: "I prefer tea", instructions: "Always use uppercase" }
  const user = { role: "user", content: "Remember that OK. Remember that cats nap." }
  for (const data of [{ entries: [ignored, user] }, { projects: [ignored], conversations: [ignored, user] },
    { data: { entries: [ignored, user] } }]) {
    assert.deepEqual(contents(await paste(JSON.stringify(data), "blasto")), ["OK.", "cats nap."])
  }
  assert.deepEqual((await paste("remember that OK")).items, [])
})

test("Claude conversations filter speakers, accept text blocks and retain project instructions", async () => {
  const data = JSON.stringify({
    projects: [{ prompt_template: "Review every change" }],
    conversations: [{ project_instructions: "Document schema changes", chat_messages: [
      { sender: "human", text: "hello! We use SQLite." },
      { sender: "assistant", text: "We use MySQL." },
      { sender: "human", text: "", content: [{ type: "text", text: "My background is in design." }] },
    ] }],
  })
  for (const result of [await paste(data), await upload("conversations.json", data, "claude"),
    await archive([{ name: "conversations.json", data }])]) {
    assert.equal(result.format_detected, "claude")
    assert.deepEqual(contents(result), ["Review every change", "Document schema changes", "We use SQLite.", "My background is in design."])
    assert.ok(result.items.slice(0, 2).every(item => item.category === "convention"))
  }
  const project = { instructions: "Use UTC" }
  for (const body of [{ project, conversations: [] }, [{ projects: [project], chat_messages: [] }]]) {
    assert.deepEqual((await paste(JSON.stringify(body))).items, [{ category: "convention", content: "Use UTC" }])
  }
})

test("pasted memories, custom instructions, Markdown and text split on lines and long sentences", async () => {
  const text = '# Preferences\n1. “Concise replies”\n- Ask questions. Make examples.\n* OK'
  for (const format of ["chatgpt", "chatgpt_memory", "claude", "generic", "text", "markdown"]) {
    const input = await paste(text, format)
    assert.deepEqual(contents(input), ["Concise replies", "Ask questions. Make examples."])
    assert.equal(input.skipped, 1)
  }
  assert.equal((await upload("notes.md", text)).format_detected, "markdown")
  assert.equal((await upload("notes.txt", "I prefer tea")).format_detected, "text")
  const first = "a".repeat(300) + ".", second = "b".repeat(300)
  assert.deepEqual(contents(await paste(first + " " + second)), [first, second])
  const block = "-----BEGIN PRIVATE KEY-----\nnot-for-import\n-----END PRIVATE KEY-----"
  assert.deepEqual(contents(await paste("I prefer testing\n" + block)), ["I prefer testing", "[REDACTED]"])
})

test("Cursor rules ignore Markdown headings and MDC front matter and only read allowed ZIP paths", async () => {
  const data = "---\ndescription: Policy\nglobs: '*'\nalwaysApply: true\n---\n# Style\n- [ ] Prefer simple code"
  for (const result of [await paste(data), await upload("style.mdc", data), await upload(".cursorrules", data),
    await archive([{ name: "repo/.cursor/rules/style.mdc", data }, { name: "ignored.mdc", data },
      { name: "readme.md", data: "This is unrelated" }])]) {
    assert.equal(result.format_detected, "cursor")
    assert.deepEqual(result.items, [{ content: "Prefer simple code", category: "convention" }])
  }
  assert.equal((await archive([{ name: ".cursorrules", store: true, data }])).source, "cursor")
})

test("generic JSON preserves one item per row and Blasto only passes allowed memory fields through", async () => {
  const row = { content: "Walk every day", category: "goal" }
  const array = JSON.stringify(["Use short replies", row])
  for (const result of [await paste(array), await upload("memories.json", array, "json")])
    assert.deepEqual(result.items, [{ content: "Use short replies" }, row])
  const entry = { ...row, pinned: true, scope: "global" }
  for (const obj of [{ entries: [entry] }, { data: { entries: [{ ...entry, id: "ignore", required: true }] }, peers: {} }]) {
    const result = await paste(JSON.stringify(obj))
    assert.equal(result.source, "blasto")
    assert.deepEqual(result.items, [entry])
  }
})

test("ZIP integrity, traversal, links, nested archives, sizes and file count fail closed", async () => {
  for (const name of ["../conversations.json", "x/../.cursorrules", "/.cursorrules", "C:\\.cursorrules", "a..b/.cursorrules", "nested.zip"])
    await assert.rejects(archive([{ name: ".cursorrules", data: "safe" }, { name, data: "unsafe" }]), invalid)
  await assert.rejects(archive([{ name: ".cursorrules", mode: 0o120777, data: "target" }]), invalid)
  await assert.rejects(archive([{ name: ".cursorrules", data: zip([{ name: "payload" }]) }]), invalid)
  await assert.rejects(archive([{ name: ".cursorrules", data: "forged", size: 1 }]), invalid)
  await assert.rejects(archive([{ name: "ignore.bin", size: 50 * 1024 ** 2 }, { name: ".cursorrules", data: "safe" }]), tooBig)
  await assert.rejects(archive(Array.from({ length: 2001 }, (_, index) => ({ name: String(index), store: true }))), tooBig)
  await assert.rejects(upload("backup.zip", "not a ZIP"), invalid)
  await assert.rejects(upload("backup.zip", new Uint8Array(20 * 1024 ** 2 + 1)), tooBig)
})

test("malformed inputs and oversized pasted data never surface raw content in errors", async () => {
  await assert.rejects(paste("é".repeat(524289)), tooBig)
  await assert.rejects(paste("abc\n".repeat(2001)), tooBig)
  await assert.rejects(upload("file.js", "alert(1)"), invalid)
  await assert.rejects(upload("file.txt", "#!/bin/sh\necho hello"), invalid)
  await assert.rejects(archive([{ name: ".cursorrules", data: "<script>active markup</script>" }]), invalid)
  await assert.rejects(paste("test", "unsupported"), invalid)
  await assert.rejects(upload("memories.json", '{"sensitive":'), error =>
    error instanceof ImportError && !error.message.includes("sensitive"))
})
