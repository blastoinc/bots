export const SUPPORTED_LANGUAGES = ["en", "es"] as const
export type Language = typeof SUPPORTED_LANGUAGES[number]
export const DEFAULT_LANGUAGE = "en"

export function normalizeLanguage(tag: unknown): Language | null {
  if (typeof tag !== "string") return null
  const primary = tag.trim().split("-")[0].toLowerCase()
  return SUPPORTED_LANGUAGES.find(lang => lang === primary) ?? null
}

export function languageFromAcceptLanguage(header?: string | null): Language | null {
  let best: Language | null = null
  let weight = 0
  for (const entry of header?.split(",") ?? []) {
    const [tag, ...params] = entry.split(";")
    const lang = normalizeLanguage(tag)
    const quality = params.find(p => /^\s*q\s*=/i.test(p))
    const q = quality ? Number(quality.split("=")[1]) : 1
    if (lang && q > weight && q <= 1) {
      best = lang
      weight = q
    }
  }
  return best
}

export function requestLanguage(req: Request, db: SyncKvStorage, login = false): Language {
  const account = normalizeLanguage(db.get("preferred_language"))
  const cookie = normalizeLanguage(req.headers.get("Cookie")?.match(/(?:^|;\s*)bots_language=([^;]+)/)?.[1])
  return (login ? cookie ?? account : account ?? cookie)
    ?? languageFromAcceptLanguage(req.headers.get("Accept-Language"))
    ?? DEFAULT_LANGUAGE
}
