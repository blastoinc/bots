import type { Config } from "./app.ts"
import type { CoreUser } from "./core-sso.ts"
import type { LicenseConfig, Manifest } from "./licensing.ts"
import commandCenter from "./repo-icons/command-center.svg"
import core from "./repo-icons/core.svg"
import vibe from "./repo-icons/vibe.svg"
import pulse from "./repo-icons/pulse.svg"
import bots from "./repo-icons/bots.svg"
import admin from "./repo-icons/admin.svg"

const apps = [
  ["command-center", "Command Center", "blasto-command-center://", commandCenter],
  ["core", "Blasto Core", null, core],
  ["vibe", "Blasto Vibe", "blasto-vibe://", vibe],
  ["pulse", "Blasto Pulse", "blasto-pulse://", pulse],
  ["bots", "Blasto Bots", "blasto-bots://", bots],
  ["admin", "Blasto Admin", null, admin],
] as const

export function switcherIcon(path: string) {
  const app = apps.find(([id]) => path === "/repo-icons/" + id + ".svg")
  if (app) return new Response(app[3], { headers: {
    "Content-Type": "image/svg+xml", "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=86400", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
  } })
}

function origin(value: unknown, local: boolean) {
  if (typeof value !== "string" || !/^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::\d+)?\/?$/i.test(value)) return
  try {
    const url = new URL(value)
    if (url.protocol === "http:" && !(local && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(value))) return
    const host = url.hostname
    if (!host.startsWith("[") && (host.length > 253 || host.split(".").some(label =>
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))) return
    if (/^(?:0\.0\.0\.0|\[::\]|undefined|null)$/.test(host)) return
    if (/(^|\.)(example(\.(com|net|org))?|invalid)$|(^|[.-])(placeholder|changeme|replace-me|your|yourdomain|example-host)([.-]|$)/i.test(host)) return
    return url.origin
  } catch { return }
}

function operator(user?: CoreUser) {
  return user && (user.core_role === "owner" || user.role === "admin" || user.role === "operator" ||
    user.permissions.some(p => ["admin:read", "admin:operate", "admin:admin"].includes(p)))
}

// Only called with the installation gate's signed, active or grace manifest.
export function appSwitcher(manifest: Manifest, env: Config & LicenseConfig, user?: CoreUser) {
  const urls = manifest.tenant?.instance_urls ?? manifest.instance_urls
  const configured = {
    "command-center": env.COMMAND_CENTER_PUBLIC_URL || env.COMMAND_CENTER_URL,
    core: env.CORE_PUBLIC_URL || env.CORE_URL || env.CORE_SSO_URL,
    vibe: env.VIBE_PUBLIC_URL || env.VIBE_URL,
    pulse: env.PULSE_PUBLIC_URL || env.PULSE_URL,
    bots: env.BOTS_PUBLIC_URL || env.PUBLIC_URL,
    admin: env.ADMIN_PUBLIC_URL,
  }
  const products = manifest.entitlements.products
  const scopes = user?.product_scopes
  const entitled_apps = apps.flatMap(([id, name, uri_scheme]) => {
    if (manifest.access !== "active" || !["active", "grace"].includes(manifest.state)) return []
    if (id === "admin" ? !operator(user) :
      !(products.includes("*") || products.includes(id)) || (scopes && !scopes.includes("*") && !scopes.includes(id))) return []
    const web_url = origin(urls?.[id] ?? configured[id], env.BLASTO_LOCAL_MODE === "true")
    return web_url ? [{ id, name, icon_key: id, web_url, uri_scheme, sso_handoff: !!env.CORE_SSO_URL }] : []
  })
  const current_app = "bots"
  // FNV-1a is a change signal only. The client compares revisions for inequality.
  let revision = 2166136261
  for (const c of JSON.stringify({ current_app, entitled_apps }))
    revision = Math.imul(revision ^ c.charCodeAt(0), 16777619) >>> 0
  return { api_version: "1", switcher: { current_app, revision, entitled_apps } }
}

type SwitcherEnv = {
  COMMAND_CENTER_PUBLIC_URL?: string
  COMMAND_CENTER_URL?: string
  CORE_PUBLIC_URL?: string
  CORE_URL?: string
  CORE_SSO_URL?: string
  VIBE_PUBLIC_URL?: string
  VIBE_URL?: string
  PULSE_PUBLIC_URL?: string
  PULSE_URL?: string
  BOTS_PUBLIC_URL?: string
  PUBLIC_URL?: string
  ADMIN_PUBLIC_URL?: string
  BLASTO_LOCAL_MODE?: string
}

/** Configured public origins for the top-bar switcher. Tenant URLs win when a manifest is present. */
export function configuredSwitcherUrls(env: SwitcherEnv = {}, manifest?: Manifest) {
  const urls = manifest?.tenant?.instance_urls ?? manifest?.instance_urls
  const configured = {
    "command-center": env.COMMAND_CENTER_PUBLIC_URL || env.COMMAND_CENTER_URL,
    core: env.CORE_PUBLIC_URL || env.CORE_URL || env.CORE_SSO_URL,
    vibe: env.VIBE_PUBLIC_URL || env.VIBE_URL,
    pulse: env.PULSE_PUBLIC_URL || env.PULSE_URL,
    bots: env.BOTS_PUBLIC_URL || env.PUBLIC_URL,
    admin: env.ADMIN_PUBLIC_URL,
  }
  const local = env.BLASTO_LOCAL_MODE === "true"
  return Object.fromEntries(apps.flatMap(([id]) => {
    const web_url = origin(urls?.[id] ?? configured[id], local)
    return web_url ? [[id, web_url]] : []
  }))
}
