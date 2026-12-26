import { deflateRawSync } from "node:zlib"

export function zip(files) {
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
