import { randomBytes } from "node:crypto"
import { parseArgs } from "node:util"

export function options(args, env = {}) {
  const { values } = parseArgs({ args, options: {
    "dry-run": { type: "boolean" }, overwrite: { type: "boolean" },
    "core-path": { type: "string" }, "core-url": { type: "string" }, "core-token": { type: "string" },
    database: { type: "string" }, "mysql-url": { type: "string" },
    "foreman-path": { type: "string" }, "foreman-url": { type: "string" }, "foreman-token": { type: "string" },
  } })
  const url = values["core-url"] || values["foreman-url"] || env.CORE_URL || env.FOREMAN_URL
  const token = values["core-token"] || values["foreman-token"] || env.CORE_API_TOKEN || env.FOREMAN_API_TOKEN
  if (!!url !== !!token) throw Error("Provide both the Blasto Core URL and token.")
  if (url && !/^https:\/\//i.test(url)) throw Error("Use an HTTPS Blasto Core URL.")
  if (values.database !== undefined && !databases.includes(values.database))
    throw Error("Use --database hyperdrive, d1 or durable_object.")
  return { url, token, path: values["core-path"] || values["foreman-path"], dry: values["dry-run"], overwrite: values.overwrite,
    database: values.database, mysqlUrl: values["mysql-url"] || env.DATABASE_URL }
}

export const databases = ["hyperdrive", "d1", "durable_object"]
export const databaseQuestion = `Choose a database:
  1. Hyperdrive with MySQL (recommended, more reliable than D1)
  2. D1 (fine for many cases)
  3. Built-in storage
Database [1]: `
export function databaseAnswer(answer) {
  const value = answer.trim().toLowerCase() || "1"
  const choice = databases[Number(value) - 1] ?? databases.find(name => name === value)
  if (!choice) throw Error("Expected 1, 2 or 3.")
  return choice
}

// Commented examples do not count.
export const hasBinding = (config, provider) =>
  RegExp(`^[^/\\n]*"${provider === "d1" ? "d1_databases" : provider}"\\s*:`, "m").test(config)

/** Wrangler arguments that create the database and add its binding to wrangler.jsonc. */
export function databaseResource(provider, mysqlUrl) {
  if (provider === "d1") return ["d1", "create", "blasto-bots", "--binding", "DB", "--update-config"]
  if (!/^mysql:\/\/[^/]+\/./.test(mysqlUrl ?? ""))
    throw Error("Provide a MySQL URL such as mysql://user:password@host:3306/bots with --mysql-url or DATABASE_URL.")
  // Restores and ownership checks must read current rows.
  return ["hyperdrive", "create", "blasto-bots", "--connection-string=" + mysqlUrl,
    "--caching-disabled", "--binding", "HYPERDRIVE", "--update-config"]
}
export const printable = args => args.map(arg => arg.replace(/^(--connection-string=).*/s, "$1[hidden]")).join(" ")

export function coreSecrets(names) {
  return {
    url: names.includes("CORE_URL") || names.includes("FOREMAN_URL"),
    token: names.includes("CORE_API_TOKEN") || names.includes("FOREMAN_API_TOKEN"),
  }
}

export const generateToken = (bytes = 32) => randomBytes(bytes).toString("hex")

/** The code that creates the first owner. An existing one stays unless another is supplied. A missing one is always
 *  added, because Core can be connected before there is an owner. */
export const setupCode = (names, supplied) => supplied || (names.includes("BLASTO_SETUP_CODE") ? "" : generateToken(16))
export const setupCodeNotice = file => "Setup code: " + (file ? "saved in " + file : "the one in BLASTO_SETUP_CODE") +
  " - if there is no owner yet, enter it there to create one. If you already have an owner, you do not need it."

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
    config.database ? `Use database ${config.database}. Create it and add its binding to wrangler.jsonc if missing.`
      : "On first setup, ask for a database. Hyperdrive with MySQL is recommended. Otherwise keep the current one.",
    "Deploy Blasto Bots with npx wrangler deploy, supplying backend secrets if needed.",
    "Keep an existing setup code. If there is none, set a new one and print it. It creates the owner in the GUI if there is none yet.",
  ]
}
