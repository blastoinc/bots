import test from "node:test"
import assert from "node:assert/strict"
import { deflateRawSync, deflateSync, gzipSync } from "node:zlib"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { App } = await import("../src/app.ts")
const { ATTACHMENT_POLICY, inspectAttachment } = await import("../src/attachments.ts")
const { ObjectStore } = await import("../src/storage.ts")
const { catalogs } = await import("../src/i18n/messages.ts")

const { en } = catalogs
const MB = 1024 * 1024
const text = value => new TextEncoder().encode(value)
const bytes = value => new Uint8Array(Buffer.from(value, "latin1"))
const pad = (value, size = 64) => bytes(value + "\0".repeat(size))

function zip(files) {
  const locals = [], directory = []
  let offset = 0
  for (const { name, data = "", mode = 0o100644, store = false, size, hidden = false } of files) {
    const raw = Buffer.from(data), packed = store ? raw : deflateRawSync(raw), label = Buffer.from(name)
    const local = Buffer.alloc(30), entry = Buffer.alloc(46)
    local.writeUInt32LE(0x04034b50, 0)
    entry.writeUInt32LE(0x02014b50, 0)
    for (const [header, at] of [[local, 8], [entry, 10]]) {
      header.writeUInt16LE(store ? 0 : 8, at)
      header.writeUInt32LE(packed.length, at + 10)
      header.writeUInt32LE(size ?? raw.length, at + 14)
      header.writeUInt16LE(label.length, at + 18)
    }
    entry.writeUInt32LE(mode * 65536, 38)
    entry.writeUInt32LE(offset, 42)
    locals.push(local, label, packed)
    if (!hidden) directory.push(entry, label)
    offset += 30 + label.length + packed.length
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22), count = files.filter(f => !f.hidden).length
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...locals, central, end]))
}

function tar(files) {
  const blocks = files.flatMap(({ name, data = "", type = "0" }) => {
    const raw = Buffer.from(data), header = Buffer.alloc(512)
    header.write(name, 0)
    header.write("0000644\0", 100)
    header.write(raw.length.toString(8).padStart(11, "0") + "\0", 124)
    header.write("        ", 148)
    header.write(type, 156)
    header.write("ustar\0" + "00", 257)
    header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148)
    return [header, raw, Buffer.alloc((512 - raw.length % 512) % 512)]
  })
  return new Uint8Array(Buffer.concat([...blocks, Buffer.alloc(1024)]))
}

const png = bytes("\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x28\0\0\0\x14\x08\x06\0\0\0")
const docx = zip([
  { name: "[Content_Types].xml", data: "<Types/>" },
  { name: "word/document.xml", data: '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Launch plan</w:t></w:r></w:p>' +
    "<w:p><w:r><w:t>Ship &amp; celebrate</w:t></w:r></w:p></w:body></w:document>" },
])
const xlsx = zip([
  { name: "[Content_Types].xml", data: "<Types/>" },
  { name: "xl/workbook.xml", data: '<workbook><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>' },
  { name: "xl/_rels/workbook.xml.rels", data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
  { name: "xl/sharedStrings.xml", data: "<sst><si><t>Item</t></si><si><t>Cost</t></si></sst>" },
  { name: "xl/worksheets/sheet1.xml", data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>Paper</t></is></c><c r="C2"><v>42</v></c></row></sheetData></worksheet>' },
])
const pdf = content => {
  const stream = deflateSync(content)
  return new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Pages /Count 2 >>\nendobj\n2 0 obj\n<< /Length " + stream.length +
    " /Filter /FlateDecode >>\nstream\n"), stream, Buffer.from("\nendstream\nendobj\n%%EOF")]))
}

function setup(env = {}) {
  const map = new Map()
  let writes = 0
  const db = {
    get: key => structuredClone(map.get(key)),
    put(key, value) { writes++; map.set(key, structuredClone(value)) },
    delete(key) { writes++; return map.delete(key) },
    list({ prefix, reverse, limit }) {
      const rows = [...map].filter(([key]) => key.startsWith(prefix)).sort()
      return structuredClone((reverse ? rows.reverse() : rows).slice(0, limit))
    },
  }
  const app = new App(db, env, async () => {})
  const fetch = (path, init) => app.fetch(new Request("https://local/api/" + path, init))
  function client(user, workspace = "default") {
    const headers = user ? { "X-Blasto-User-Id": user, "X-Blasto-Workspace-Id": workspace } : {}
    const get = path => fetch(path, { headers })
    async function api(path, body, status = 200) {
      const res = await fetch(path, { method: body ? "POST" : "GET", headers, body: JSON.stringify(body) })
      const value = await res.json()
      assert.equal(res.status, status, path + " " + JSON.stringify(value))
      return value
    }
    async function upload(name, data, type = "", fields = {}, status = 201) {
      const form = new FormData()
      form.append("file", new File([data], name, { type }))
      for (const [key, value] of Object.entries(fields)) form.append(key, value)
      const res = await fetch("attachments", { method: "POST", headers, body: form })
      const value = await res.json()
      assert.equal(res.status, status, name + " " + JSON.stringify(value))
      return status === 201 ? value.attachment : value
    }
    return { api, get, upload }
  }
  return { ...client(), client, db, map, app, writes: () => writes }
}
const rejects = (name, data, message, type) =>
  assert.rejects(inspectAttachment(name, type, data), error => {
    assert.ok(typeof message === "string" ? error.message === message : message.test(error.message), name + ": " + error.message)
    return true
  })

test("the policy endpoint returns the canonical limits without writing", async () => {
  const { api, writes } = setup()
  const policy = await api("attachments/policy")
  assert.deepEqual(policy, ATTACHMENT_POLICY)
  assert.equal(policy.max_attachments_per_message, 10)
  assert.equal(policy.max_total_bytes, 50 * MB)
  assert.deepEqual(Object.fromEntries(Object.entries(policy.categories).map(([key, c]) => [key, c.max_bytes / MB])),
    { image: 10, pdf: 25, document: 15, spreadsheet: 15, text: 5, audio: 25, video: 25, archive: 25 })
  assert.equal(policy.archive_limits.max_entries, 100)
  assert.equal(policy.archive_limits.max_uncompressed_bytes, 50 * MB)
  assert.equal(policy.archive_limits.max_compression_ratio, 100)
  for (const { types } of Object.values(policy.categories))
    for (const { extensions } of types) for (const x of extensions) assert.ok(!policy.blocked_extensions.includes(x), x)
  assert.equal(writes(), 0)
})

test("every supported family is accepted by its content", async () => {
  const media = "\0\0\0\x18ftyp"
  const cases = [
    ["a.png", png, "image"], ["a.jpg", pad("\xff\xd8\xff\xe0"), "image"], ["a.gif", pad("GIF89a\x02\0\x03\0"), "image"],
    ["a.webp", pad("RIFF\0\0\0\0WEBPVP8 "), "image"], ["a.bmp", pad("BM" + "\0".repeat(12) + "\x28\0\0\0"), "image"],
    ["a.avif", pad(media + "avif"), "image"], ["a.heic", pad(media + "heic"), "image"],
    ["a.pdf", pdf("BT ET"), "pdf"], ["a.docx", docx, "document"], ["a.xlsx", xlsx, "spreadsheet"],
    ["a.csv", text("a,b\n1,2"), "spreadsheet"], ["a.rtf", text("{\\rtf1 Hello\\par World}"), "document"],
    ["a.ts", text("export const a = 1"), "text", "video/mp2t"], ["a.go", text("package main"), "text"],
    ["a.rs", text("#![no_std]\nfn main() {}"), "text"], ["a.sql", text("select 1"), "text"],
    ["a.mp3", pad("ID3\x04"), "audio"], ["a.wav", pad("RIFF\0\0\0\0WAVEfmt "), "audio"], ["a.m4a", pad(media + "M4A "), "audio"],
    ["a.ogg", pad("OggS"), "audio"], ["a.flac", pad("fLaC"), "audio"], ["a.aac", pad("\xff\xf1"), "audio"],
    ["a.mp4", pad(media + "isom"), "video"], ["a.mov", pad(media + "qt  "), "video"], ["a.mkv", pad("\x1a\x45\xdf\xa3"), "video"],
    ["a.webm", pad("\x1a\x45\xdf\xa3"), "video"], ["a.webm", pad("\x1a\x45\xdf\xa3"), "audio", "audio/webm"],
    ["a.7z", pad("7z\xbc\xaf\x27\x1c"), "archive"], ["a.tar.xz", pad("\xfd7zXZ\0"), "archive"], ["a.bz2", pad("BZh9"), "archive"],
  ]
  for (const [name, data, category, type] of cases)
    assert.equal((await inspectAttachment(name, type, data)).category, category, name)
  assert.deepEqual((await inspectAttachment("a.png", "image/png", png)).details, { width: 40, height: 20 })
})

test("blocked types and disguised programs are rejected by name and content", async () => {
  for (const name of ["a.exe", "a.sh", "a.js", "a.py", "a.html", "a.svg", "a.docm", "a.lnk", "photo.png.scr"])
    await rejects(name, text("data"), en.attachmentBlocked)
  await rejects("a.txt", text("data"), en.attachmentBlocked, "text/html")
  await rejects("a.unknown", text("data"), en.attachmentType)
  for (const magic of ["MZ", "\x7fELF", "\xfe\xed\xfa\xce", "\xcf\xfa\xed\xfe", "\xca\xfe\xba\xbe", "\0asm", "#!/bin/sh"])
    for (const name of ["report.pdf", "notes.txt"]) await rejects(name, pad(magic), en.attachmentUnsafe)
  for (const value of ["<!DOCTYPE html>", "x <script>", "<svg onload=1>", "<html>"]) await rejects("a.md", text(value), en.attachmentUnsafe)
  await rejects("a.pdf", png, en.attachmentMismatch)
  await rejects("a.png", pdf(""), en.attachmentMismatch)
  await rejects("a.png", png, en.attachmentMismatch, "application/pdf")
  await rejects("a.txt", bytes("a\0b"), en.attachmentMismatch)
  await rejects("a.txt", bytes("\xff\xfe"), en.attachmentMismatch)
  await rejects("a.docx", zip([{ name: "a.txt", data: "a" }]), en.attachmentMismatch)
})

test("empty and oversized files are rejected with localized errors", async () => {
  const { upload } = setup()
  assert.equal((await upload("a.txt", "", "text/plain", {}, 400)).error, en.attachmentEmpty)
  assert.match((await upload("a.txt", new Uint8Array(5 * MB + 1).fill(65), "text/plain", {}, 400)).error, /limit is 5 MB/)
  await rejects("a.png", new Uint8Array(10 * MB + 1), /10 MB/)
  const { app } = setup()
  const res = await app.fetch(new Request("https://local/api/attachments", {
    method: "POST", headers: { "Accept-Language": "es" }, body: JSON.stringify({ name: "a.exe", data_base64: btoa("MZ") }),
  }))
  assert.equal((await res.json()).error, catalogs.es.attachmentBlocked)
})

test("documents, sheets and data become bounded readable text with an outline", async () => {
  const word = await inspectAttachment("plan.docx", "", docx)
  assert.equal(word.text, "# Launch plan\nShip & celebrate")
  assert.deepEqual(word.outline, ["Launch plan"])
  const sheet = await inspectAttachment("budget.xlsx", "", xlsx)
  assert.match(sheet.text, /## Sheet: Budget\nItem\t\tCost\nPaper\t\t42/)
  assert.deepEqual((await inspectAttachment("a.csv", "text/csv", text("name,cost\nA,1"))).outline, ["Columns: name,cost"])
  assert.deepEqual((await inspectAttachment("a.json", "", text('{"port":1,"host":"x"}'))).outline, ["Keys: port, host"])
  assert.deepEqual((await inspectAttachment("a.md", "", text("# One\ntext\n## Two"))).outline, ["One", "Two"])
  assert.equal((await inspectAttachment("a.rtf", "", text("{\\rtf1 Hello\\par World}"))).text, "Hello\nWorld")
  const document = await inspectAttachment("a.pdf", "", pdf("BT /F1 12 Tf (Quarterly \\(Q3\\)) Tj 0 -14 Td [(re) -20 (port)] TJ ET"))
  assert.equal(document.text, "Quarterly (Q3)\nreport")
  assert.equal(document.details.pages, 2)
  const long = await inspectAttachment("a.txt", "", new Uint8Array(MB).fill(65))
  assert.equal(long.text.length, ATTACHMENT_POLICY.max_extracted_text_chars)
  assert.equal(long.text_truncated, true)
})

test("archives are extracted into a manifest and excerpts", async () => {
  const files = [{ name: "docs/guide.md", data: "# Guide\nUse the blue key." }, { name: "data/a.csv", data: "a,b" }, { name: "img/a.png", data: png }]
  for (const [name, data] of [["a.zip", zip(files)], ["a.tar", tar(files)], ["a.tar.gz", gzipSync(tar(files))], ["a.tgz", gzipSync(tar(files))]]) {
    const result = await inspectAttachment(name, "", new Uint8Array(data))
    assert.deepEqual(result.manifest.map(x => [x.path, x.category]),
      [["docs/guide.md", "text"], ["data/a.csv", "spreadsheet"], ["img/a.png", "image"]], name)
    assert.match(result.text, /## docs\/guide\.md\n# Guide\nUse the blue key\./)
    assert.equal(result.details.entry_count, 3)
  }
  const single = await inspectAttachment("notes.txt.gz", "", new Uint8Array(gzipSync("hello")))
  assert.deepEqual(single.manifest, [{ path: "notes.txt", size_bytes: 5, category: "text" }])
  const nested = await inspectAttachment("a.zip", "", zip([{ name: "inner.zip", data: zip([{ name: "b.txt", data: "deep" }]) }]))
  assert.deepEqual(nested.manifest.map(x => x.path), ["inner.zip", "inner.zip/b.txt"])
})

test("archives with programs, traversal, links or bombs are rejected", async () => {
  const bad = /cannot be accepted/
  for (const pack of [files => ["a.zip", zip(files)], files => ["a.tar", tar(files)], files => ["a.tar.gz", new Uint8Array(gzipSync(tar(files)))]]) {
    for (const file of [{ name: "run.exe", data: "x" }, { name: "word/vbaProject.bin", data: "x" }, { name: "notes.txt", data: "MZ program" },
      { name: "fake.png", data: "text" }]) await rejects(...pack([file]), bad)
    for (const name of ["../a.txt", "a/../../b.txt", "/etc/a.txt", "C:\\a.txt", "..\\a.txt"])
      await rejects(...pack([{ name, data: "x" }]), en.attachmentArchive)
    await rejects(...pack(Array.from({ length: 101 }, (_, i) => ({ name: i + ".txt", data: "x" }))), en.attachmentArchiveLimit)
  }
  await rejects("a.zip", zip([{ name: "a.txt", data: "/etc/passwd", mode: 0o120777 }]), en.attachmentArchive)
  for (const type of ["1", "2", "3", "6"]) await rejects("a.tar", tar([{ name: "a.txt", type }]), en.attachmentArchive)
  await rejects("a.zip", zip([{ name: "run.exe", data: "x", hidden: true }, { name: "a.txt", data: "x" }]), en.attachmentArchive)
  await rejects("a.zip", zip([{ name: "a.txt", data: "abc", size: 1 }]), en.attachmentArchive)
  await rejects("a.zip", bytes("PK\x03\x04" + "\0".repeat(60)), en.attachmentArchive)
  await rejects("run.exe.gz", new Uint8Array(gzipSync("x")), bad)
  const zeros = Buffer.alloc(4 * MB, 65)
  await rejects("a.zip", zip([{ name: "a.txt", data: zeros }]), en.attachmentArchiveLimit)
  // A false declared size does not help.
  await rejects("a.zip", zip([{ name: "a.txt", data: zeros, size: 10 }]), en.attachmentArchiveLimit)
  await rejects("a.txt.gz", new Uint8Array(gzipSync(zeros)), en.attachmentArchiveLimit)
})

test("uploads accept multipart and JSON, and downloads stay private", async () => {
  const { upload, api, get, client, map } = setup()
  const image = await upload("My \"photo\".png", png, "image/png")
  assert.match(image.name, /\.png$/)
  assert.deepEqual([image.width, image.height, image.category], [40, 20, "image"])
  assert.ok(Number.isFinite(Date.parse(image.created_at)))
  const { attachment } = await api("attachments", { name: "notes.md", content_type: "text/markdown", data_base64: btoa("# Hi") }, 201)
  const res = await get("attachments/" + image.id)
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), png)
  assert.match(res.headers.get("Content-Disposition"), /^attachment; filename="/)
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff")
  assert.equal(res.headers.get("Cache-Control"), "private, max-age=3600")
  assert.match((await get("attachments/" + image.id + "?inline=1")).headers.get("Content-Disposition"), /^inline/)
  assert.match((await get("attachments/" + attachment.id + "?inline=1")).headers.get("Content-Disposition"), /^attachment/)
  const { inspection } = await api("attachments/" + attachment.id + "/inspect")
  assert.deepEqual(inspection.outline, ["Hi"])
  assert.equal(inspection.text, "# Hi")
  assert.match((await api("attachments/" + image.id + "/inspect")).inspection.image_data_url, /^data:image\/png;base64,iVBOR/)
  const other = client("eve")
  for (const path of ["attachments/" + image.id, "attachments/" + image.id + "/inspect", "attachments/missing"])
    assert.equal((await other.get(path)).status, 404)
  await other.api("threads/chief/messages", { text: "x", attachment_ids: [image.id] }, 400)
  assert.equal(map.get("upload/" + image.id).workspace_id, "default")
})

test("large objects round trip in chunks and older single values still read", async () => {
  const { db, map } = setup()
  const store = new ObjectStore(db, {})
  const data = new Uint8Array(25 * MB).map((_, i) => i % 251)
  const pointer = await store.put("attachment", data, "application/zip")
  assert.ok([...map.values()].every(value => value.length <= 100000))
  assert.deepEqual(Buffer.from(await store.get(pointer)), Buffer.from(data))
  const small = await store.put("attachment", text("legacy"), "text/plain")
  map.delete(small.object_key + "/0")
  map.set(small.object_key, text("legacy"))
  assert.deepEqual(await store.get(small), text("legacy"))
})

test("chat messages carry several files, allow empty text and enforce the limits", async () => {
  const { upload, api, db } = setup()
  const files = [await upload("a.png", png, "image/png"), await upload("b.csv", "a,b", "text/csv"), await upload("c.zip", zip([{ name: "d.txt", data: "x" }]))]
  const ids = files.map(f => f.id)
  const sent = await api("threads/chief/messages", { text: "", attachment_ids: ids })
  assert.equal(sent.text, "")
  assert.deepEqual(sent.attachments, files)
  assert.deepEqual((await api("threads/chief/messages")).messages[0].attachments, files)
  assert.equal((await api("threads/chief/voice", { attachment_ids: [ids[0]] })).attachments.length, 1)
  await api("threads/chief/messages", { text: "" }, 400)
  await api("threads/chief/messages", { text: "x", attachment_ids: ["missing"] }, 400)
  const many = await api("threads/chief/messages", { text: "x", attachment_ids: Array(11).fill(ids[0]) }, 400)
  assert.match(many.error, /up to 10/)
  for (const id of ids) db.put("upload/" + id, { ...db.get("upload/" + id), size_bytes: 20 * MB })
  assert.match((await api("threads/chief/messages", { text: "x", attachment_ids: ids }, 400)).error, /50 MB/)
  assert.equal((await api("threads/chief/messages", { text: "plain" })).attachments, undefined)
})

test("space participants can read posted files and lose access when removed", async () => {
  const { client, app } = setup()
  const alice = client("alice"), bob = client("bob"), eve = client("eve")
  const { space } = await alice.api("spaces", { name: "Launch", scope: "shared" })
  await alice.api("spaces/" + space.id + "/participants", { user_id: "bob", role: "viewer" })
  const file = await alice.upload("plan.md", "# Plan", "text/markdown", { space_id: space.id })
  const path = "attachments/" + file.id
  assert.equal((await bob.get(path)).status, 404)
  const { message } = await alice.api("spaces/" + space.id + "/messages", { content: "", attachment_ids: [file.id] })
  assert.deepEqual([message.content, message.attachments], ["", [file]])
  assert.equal(await (await bob.get(path)).text(), "# Plan")
  assert.equal((await bob.api(path + "/inspect")).inspection.text, "# Plan")
  assert.equal((await eve.get(path)).status, 404)
  await bob.upload("x.md", "x", "", { space_id: space.id }, 403)
  await alice.api("spaces/" + space.id + "/messages", { content: "" }, 400)
  assert.equal((await alice.api("spaces/" + space.id + "/messages", { content: "plain" })).message.attachments, undefined)
  await app.fetch(new Request("https://local/api/spaces/" + space.id + "/participants/bob", {
    method: "DELETE", headers: { "X-Blasto-User-Id": "alice", "X-Blasto-Workspace-Id": "default" },
  }))
  assert.equal((await bob.get(path)).status, 404)
})

test("Core jobs include file text and workspace-scoped references, with images only in transit", async t => {
  const { upload, api, app, map } = setup({ CORE_URL: "https://core.test", CORE_API_TOKEN: "test-token" })
  const jobs = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.pathname === "/api/setup/walkthrough/progress") return Response.json({ ok: true })
    if (init.method !== "POST") return new Response(null, { status: 404 })
    jobs.push(JSON.parse(init.body))
    return Response.json({ task_ids: ["job"] })
  })
  const archive = await upload("site.zip", zip([{ name: "docs/keys.md", data: "# Keys\nThe vault code is on the blue card." }]))
  const image = await upload("a.png", png, "image/png")
  await api("threads/chief/messages", { text: "Where is the vault code?", attachment_ids: [archive.id, image.id] })
  await app.alarm()
  const [job] = jobs
  assert.match(job.prompt, /vault code is on the blue card/)
  assert.match(job.prompt, /docs\/keys\.md/)
  assert.equal(job.workspace_id, "default")
  assert.deepEqual(job.attachments.map(a => [a.id, a.workspace_id, a.searchable, a.download_path]).sort(),
    [archive, image].map(a => [a.id, "default", true, "/api/attachments/" + a.id]).sort())
  assert.equal(job.attachments.find(a => a.id === archive.id).manifest[0].path, "docs/keys.md")
  assert.match(job.attachments.find(a => a.id === image.id).image_data_url, /^data:image\/png;base64,/)
  assert.doesNotMatch(JSON.stringify([...map]), /data:image\/png/)
})
