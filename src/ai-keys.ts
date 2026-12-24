import type { Config } from "./app.ts"
import { ApiError, coreClient } from "./core-client.ts"
import { defaults, type Settings } from "./core-connection.ts"
import type { Language } from "./i18n/languages.ts"
import { localize, translator } from "./i18n/messages.ts"

export const aiKeyRoute = /^\/api\/ai\/keys\/(user|global)\/([\w-]+)$/
// Only the authentication gate records the role of a delegated SSO request.
export const aiKeySessions = new WeakMap<Request, "admin" | "user">()
export const canManageGlobalAiKeys = (req: Request, s: Settings) => !s.core_user_id || aiKeySessions.get(req) === "admin"

// SSO viewers cannot configure a workspace connection. Delegate personal settings only
// through a complete installation connection, without tenant URLs or projects.
export function personalConnection(req: Request, settings: Settings, env: Config): Settings {
  if (aiKeySessions.has(req) && settings.core_user_id && !settings.core_url && !settings.core_token) {
    const core_url = env.CORE_URL || env.FOREMAN_URL
    const core_token = env.CORE_API_TOKEN || env.FOREMAN_API_TOKEN
    if (core_url && core_token)
      return { ...defaults, core_url, core_token, core_user_id: settings.core_user_id, core_binding: env.CORE }
  }
  return settings
}

export async function aiKeys(req: Request, settings: Settings, lang: Language, [, scope, provider]: RegExpMatchArray, env: Config) {
  const headers = { "Cache-Control": "no-store" }
  const t = translator(lang)
  const fail = (status: number, code: string, error: string) =>
    Response.json({ ok: false, code, error }, { status, headers })
  const { method } = req
  if (method !== "GET" && method !== "PUT" && method !== "DELETE") return fail(405, "method", t("method"))
  if (scope !== "user" && scope !== "global") return fail(404, "missing", t("missing"))
  if (scope === "global" && !canManageGlobalAiKeys(req, settings))
    return fail(403, "aiKeyDenied", t("aiKeyDenied"))
  if (scope === "user") settings = personalConnection(req, settings, env)
  const core = coreClient(settings)
  if (!core) return fail(503, "aiKeysUnavailable", t("aiKeysUnavailable"))
  const input = method === "PUT" ? await req.json<{ api_key?: unknown }>().catch(() => null) : null
  try {
    const status = await core.aiKey(scope, provider, method, input?.api_key)
    return Response.json(status, { headers })
  } catch (error) {
    if (error instanceof ApiError) return fail(error.status, error.code, localize(error.message, lang))
    return fail(502, "aiKeysUnavailable", t("aiKeysUnavailable"))
  }
}
