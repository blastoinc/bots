import { recall } from "./blasto-runtime.ts"
import type { Config } from "./app.ts"
import { personalConnection } from "./ai-keys.ts"
import { callCore, type Settings } from "./core-connection.ts"
import type { Language } from "./i18n/languages.ts"
import { translator } from "./i18n/messages.ts"

export const themePath = "/api/profile/theme"
const preference = (value: unknown) => typeof value === "string" ? recall("theme", [value.slice(0, 16)]) || undefined : undefined

/** Relays the caller's theme to their Core profile. synced is false when only this device keeps it. */
export async function profileTheme(req: Request, saved: Settings, lang: Language, env: Config) {
  const headers = { "Cache-Control": "private, no-store" }
  const { method } = req
  const t = translator(lang)
  if (method !== "GET" && method !== "PUT") return Response.json({ error: t("method") }, { status: 405, headers })
  let chosen
  if (method === "PUT") {
    const body = await req.json<{ theme_preference?: unknown } | null>().catch(() => null)
    chosen = preference(body?.theme_preference)
    if (!chosen) return Response.json({ error: t("themeInvalid") }, { status: 400, headers })
  }
  const settings = personalConnection(req, saved, env)
  if (settings.core_url && settings.core_token) {
    try {
      const raw = await callCore<{ data?: object }>(settings, themePath, chosen && { theme_preference: chosen }, 5000, method)
      const stored = preference(({ ...raw, ...raw?.data } as { theme_preference?: unknown }).theme_preference)
      if (stored) return Response.json({ theme_preference: stored, synced: true }, { headers })
    } catch { /* Core is unreachable or has no theme endpoint yet. */ }
  }
  const cached = req.headers.get("Cookie")?.match(/(?:^|; )blasto_theme_preference=(system|light|dark)(?:;|$)/)?.[1]
  return Response.json({ theme_preference: chosen ?? cached ?? "system", synced: false }, { headers })
}
