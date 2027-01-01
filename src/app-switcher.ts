import { invoke } from "./blasto-runtime.ts"
import type { Config } from "./app.ts"
import type { CoreUser } from "./core-sso.ts"
import commandCenter from "./repo-icons/command-center.svg"
import core from "./repo-icons/core.svg"
import vibe from "./repo-icons/vibe.svg"
import pulse from "./repo-icons/pulse.svg"
import bots from "./repo-icons/bots.svg"

const icons = {
  "command-center": commandCenter,
  core,
  vibe,
  pulse,
  bots,
} as const

const ids = ["command-center", "core", "vibe", "pulse", "bots"] as const

export function switcherIcon(path: string) {
  const id = ids.find(app => path === "/repo-icons/" + app + ".svg")
  if (id) return new Response(icons[id], { headers: {
    "Content-Type": "image/svg+xml", "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=86400", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
  } })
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
  BLASTO_LOCAL_MODE?: string
}

const text = (value: unknown) => typeof value === "string" ? value : ""
const list = (urls?: Record<string, string>) => ids.map(id => text(urls?.[id]))

function envInput(env: SwitcherEnv) {
  return {
    command_center_public: text(env.COMMAND_CENTER_PUBLIC_URL),
    command_center: text(env.COMMAND_CENTER_URL),
    core_public: text(env.CORE_PUBLIC_URL),
    core: text(env.CORE_URL),
    core_sso: text(env.CORE_SSO_URL),
    vibe_public: text(env.VIBE_PUBLIC_URL),
    vibe: text(env.VIBE_URL),
    pulse_public: text(env.PULSE_PUBLIC_URL),
    pulse: text(env.PULSE_URL),
    bots_public: text(env.BOTS_PUBLIC_URL),
    public_url: text(env.PUBLIC_URL),
  }
}

/** The apps with an address, for a signed-in person. product_scopes from Core can narrow the list. */
export function appSwitcher(env: Config, user?: CoreUser) {
  return JSON.parse(invoke("switcher", JSON.stringify({
    has_scopes: !!user?.product_scopes,
    scopes: user?.product_scopes ?? [],
    env: envInput(env),
    local: env.BLASTO_LOCAL_MODE === "true",
    sso: !!env.CORE_SSO_URL,
  })))
}

/** Configured public origins for the top-bar switcher. */
export function configuredSwitcherUrls(env: SwitcherEnv = {}) {
  return JSON.parse(invoke("switcher-urls", JSON.stringify({ env: envInput(env), local: env.BLASTO_LOCAL_MODE === "true" }))) as Record<string, string>
}

export function switcherMenu(hostname: string, urls: Record<string, string> = {}, payload: { id: string, name?: string, icon_key?: string, web_url?: string }[] = []) {
  return JSON.parse(invoke("switcher-menu", JSON.stringify({
    hostname,
    urls: list(urls),
    payload: payload.map(app => ({ id: app.id, name: text(app.name), icon_key: text(app.icon_key), web_url: text(app.web_url) })),
  }))) as { id: string, name: string, icon_key: string, web_url: string }[]
}
