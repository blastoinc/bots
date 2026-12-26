import { decide } from "../blasto-runtime.ts"
import en from "./locales/en.json" with { type: "json" }
import es from "./locales/es.json" with { type: "json" }
import type { Language } from "./languages.ts"

export const catalogs = { en, es }
export type Key = keyof typeof en
export function translator(lang: Language) {
  return (key: Key, vars: Record<string, string | number> = {}) =>
    catalogs[lang][key].replace(/{{(\w+)}}/g, (_, name) => String(vars[name]))
}

export { en }

// Existing setup history and system messages store English text, not translation IDs.
const fixed = new Map<string, Key>((Object.keys(en) as Key[]).map(key => [en[key], key]))
fixed.set(en.welcome.replace(" Control Plane", ""), "welcome")
const templates = ["modelKey", "modelKeyChoice", "unknown", "self", "maxHops", "http",
  "attachmentTooLarge", "attachmentCount", "attachmentTotal", "attachmentEntry"] as const

export function localize(text: string, lang: Language) {
  // Only call this on generated messages, never user text or bot responses.
  text = text.replace(/\b(?:Agent )?Foreman\b/g, "Blasto Core")
  // Earlier catalogs used the short product name in generated messages.
  const updated = text.replace(/\bBlasto\b(?! Core)/, "Blasto Core")
  if (fixed.has(updated) || (["http", "modelKey", "modelKeyChoice"] as const).some(id => {
    const [start, end] = en[id].split(/{{\w+}}/)
    return updated.startsWith(start) && updated.endsWith(end)
  })) text = updated
  // Older setup entries may include a generated introductory sentence.
  if (lang === "es") text = text.replace(/^[\w ,’'-]{3,90}[.!] (?=.+)/, (intro) =>
    fixed.has(text.slice(intro.length)) || text.slice(intro.length).startsWith(en.modelKey.split("{{")[0]) ? "" : intro,
  )
  const key = fixed.get(text)
  if (key) return catalogs[lang][key]
  for (const id of templates) {
    const [prefix, name, suffix] = en[id].split(/{{(\w+)}}/)
    if (text.startsWith(prefix) && text.endsWith(suffix))
      return translator(lang)(id, { [name]: text.slice(prefix.length, text.length - suffix.length) })
  }
  const note = decide("chat-note", [text])
  if (note === "auth") return catalogs[lang].noteAuth
  if (note === "failed") return catalogs[lang].noteWorker
  return text
}
