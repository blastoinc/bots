import { randomBytes } from "node:crypto"
import { parseArgs } from "node:util"

export function options(args, env = {}) {
  const { values } = parseArgs({ args, options: {
    "dry-run": { type: "boolean" }, overwrite: { type: "boolean" },
    "core-path": { type: "string" }, "core-url": { type: "string" }, "core-token": { type: "string" },
    "foreman-path": { type: "string" }, "foreman-url": { type: "string" }, "foreman-token": { type: "string" },
  } })
  const url = values["core-url"] || values["foreman-url"] || env.CORE_URL || env.FOREMAN_URL
  const token = values["core-token"] || values["foreman-token"] || env.CORE_API_TOKEN || env.FOREMAN_API_TOKEN
  if (!!url !== !!token) throw Error("Provide both the Blasto Core URL and token.")
  if (url && !/^https:\/\//i.test(url)) throw Error("Use an HTTPS Blasto Core URL.")
  return { url, token, path: values["core-path"] || values["foreman-path"], dry: values["dry-run"], overwrite: values.overwrite }
}

export function coreSecrets(names) {
  return {
    url: names.includes("CORE_URL") || names.includes("FOREMAN_URL"),
    token: names.includes("CORE_API_TOKEN") || names.includes("FOREMAN_API_TOKEN"),
  }
}

export const generateToken = () => randomBytes(32).toString("hex")

export function deployedUrl(output) {
  const url = output.match(/https:\/\/[\w-]+\.[\w-]+\.workers\.dev\b/i)?.[0]
  if (!url) throw Error("No workers.dev URL in Wrangler output. Check that workers.dev is enabled.")
  return url
}

export function backendAction(config, wired, existing) {
  if (wired && !config.overwrite) return "preserve"
  if (config.url || existing) return "connect"
  if (config.path || existing === false) return "deploy"
  return "ask"
}

export function plan(config) {
  const action = backendAction(config, false)
  return [
    "Check npx wrangler whoami and list Worker secrets.",
    config.overwrite ? "Replace existing wiring." : "Preserve existing wiring if present.",
    ...(action === "ask" ? ["Ask whether to connect to an existing Blasto Core instance or deploy one."] : []),
    ...(action === "connect" ? ["Use supplied Blasto Core credentials."] : [
      (config.path ? "Use local Blasto Core" : "Clone blastoinc/core") +
      " if deploying. Install dependencies, save a fresh admin token locally, deploy and set the secret.",
    ]),
    "Deploy Blasto Bots with npx wrangler deploy, supplying backend secrets if needed. Finish setup in the GUI.",
  ]
}
