import { address, type EmailConfig } from "../email.ts"
import { builtin, type Settings } from "./storage.ts"

export function email(env: Settings, binding?: EmailConfig["EMAIL"]): EmailConfig["EMAIL"] {
  const host = env.SMTP_HOST
  if (!host) return binding
  return { async send({ from, to, replyTo, subject, text }) {
    if (![from.email, to, replyTo].every(address) || [from.email, to, replyTo].some(v => /[\r\n]/.test(v)))
      throw Error("Invalid SMTP address")
    const secure = env.SMTP_SECURE === "true"
    const port = Number(env.SMTP_PORT || (secure ? 465 : 25))
    const { Buffer } = await builtin("buffer")
    const base64 = (s: string): string => Buffer.from(s).toString("base64")
    const transport = await builtin(secure ? "tls" : "net")
    const socket = transport.connect({ host, port, servername: host })
    socket.setTimeout(15000, () => socket.destroy(Error("SMTP timeout")))
    socket.setEncoding("utf8")
    const chunks = socket[Symbol.asyncIterator]()
    let buffer = ""
    async function expect(code: number, command?: string) {
      if (command) socket.write(command + "\r\n")
      for (;;) {
        while (!buffer.includes("\r\n")) {
          const chunk = await chunks.next()
          if (chunk.done || buffer.length > 65536) throw Error("SMTP disconnected")
          buffer += chunk.value
        }
        const end = buffer.indexOf("\r\n")
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (!line.startsWith(String(code))) throw Error("SMTP command rejected")
        if (line[3] !== "-") return
      }
    }
    try {
      await expect(220)
      await expect(250, "EHLO localhost")
      if (env.SMTP_USER) {
        if (!secure) throw Error("SMTP authentication requires implicit TLS")
        await expect(235, "AUTH PLAIN " + base64("\0" + env.SMTP_USER + "\0" + (env.SMTP_PASS || "")))
      }
      await expect(250, "MAIL FROM:<" + from.email + ">")
      await expect(250, "RCPT TO:<" + to + ">")
      await expect(354, "DATA")
      await expect(250, ["From: " + from.email, "To: " + to, "Reply-To: " + replyTo,
        "Subject: =?UTF-8?B?" + base64(subject) + "?=", "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "",
        ...(base64(text).match(/.{1,76}/g) || []), "."].join("\r\n"))
      socket.write("QUIT\r\n")
    } finally { socket.destroy() }
  } }
}
