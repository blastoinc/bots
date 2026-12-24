import { recall } from "../blasto-runtime.ts"

export const SUPPORTED_LANGUAGES = ["en", "es"] as const
export type Language = typeof SUPPORTED_LANGUAGES[number]
export const DEFAULT_LANGUAGE = "en"

export function normalizeLanguage(tag: unknown): Language | null {
  if (typeof tag !== "string") return null
  return (recall("language", [tag.trim().slice(0, 64)]) || null) as Language | null
}

export function languageFromAcceptLanguage(header?: string | null): Language | null {
  // Browsers send short headers. The limit bounds the work for any other client.
  return header ? (recall("accept-language", [header.slice(0, 1000)]) || null) as Language | null : null
}

export function requestLanguage(req: Request, db: SyncKvStorage, login = false): Language {
  const account = normalizeLanguage(db.get("preferred_language"))
  const cookie = normalizeLanguage(req.headers.get("Cookie")?.match(/(?:^|;\s*)bots_language=([^;]+)/)?.[1])
  return (login ? cookie ?? account : account ?? cookie)
    ?? languageFromAcceptLanguage(req.headers.get("Accept-Language"))
    ?? DEFAULT_LANGUAGE
}
