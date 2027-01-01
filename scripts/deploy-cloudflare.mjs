import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { backendAction, coreSecrets, databaseAnswer, databaseQuestion, databaseResource, deployedUrl, generateToken,
  hasBinding, options, plan, printable, setupCode, setupCodeNotice } from "./deploy-helpers.mjs"

function run(cmd, args, cwd, input = "", allowFailure = false) {
  const { CORE_API_TOKEN, CORE_URL, FOREMAN_API_TOKEN, FOREMAN_URL, DATABASE_URL, BLASTO_SETUP_CODE, ...env } = process.env
  const result = spawnSync(cmd, args, { cwd, input, env, encoding: "utf8" })
  if (result.error) throw result.error
  if (result.status && !allowFailure) throw Error(cmd + " " + printable(args) + " failed. Check your Wrangler login and project configuration.")
  return result
}
const wrangler = (cwd, ...args) => run("npx", ["wrangler", ...args], cwd).stdout

function secrets(cwd) {
  const result = run("npx", ["wrangler", "secret", "list", "--format", "json"], cwd, "", true)
  if (!result.status) return JSON.parse(result.stdout).map(s => s.name)
  if (/10007\b|worker .*not found/i.test(result.stderr + result.stdout)) return []
  throw Error("Could not inspect existing secrets. Check npx wrangler secret list before retrying.")
}

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try { return await rl.question(question) } finally { rl.close() }
}
// Suppress readline echo for credentials.
async function askHidden(question) {
  const hidden = createInterface({ input: process.stdin, terminal: true })
  process.stdout.write(question)
  try { return (await hidden.question("")).trim() } finally { hidden.close(); console.log() }
}

/** Returns the database to pin, or nothing to keep the current one. */
async function database(config, firstSetup) {
  const bindings = readFileSync("wrangler.jsonc", "utf8")
  let choice = config.database
  if (!choice) {
    if (!firstSetup || !process.stdin.isTTY || ["hyperdrive", "d1"].some(name => hasBinding(bindings, name))) return
    choice = databaseAnswer(await ask(databaseQuestion))
  }
  if (choice === "durable_object" || hasBinding(bindings, choice)) return choice
  let url = config.mysqlUrl
  if (choice === "hyperdrive" && !url && process.stdin.isTTY)
    url = await askHidden("MySQL URL (mysql://user:password@host:3306/database): ")
  const args = databaseResource(choice, url)
  console.log("Creating " + (choice === "d1" ? "D1 database" : "Hyperdrive configuration") + " blasto-bots…")
  try { wrangler(".", ...args) } catch (error) {
    throw Error(error.message + " If blasto-bots already exists, add its ID to wrangler.jsonc and run this again.")
  }
  console.log("Added its binding to wrangler.jsonc. Keep that change for later deployments.")
  return choice
}

async function main() {
  const config = options(process.argv.slice(2), process.env)
  if (config.dry) return console.log(plan(config).join("\n"))
  const login = run("npx", ["wrangler", "whoami"], ".", "", true)
  if (login.status || !/logged in|authenticated with/i.test(login.stdout) || /not (logged in|authenticated)/i.test(login.stdout))
    throw Error("Sign in to Cloudflare with npx wrangler login and try again.")
  const names = secrets(".")
  const wired = coreSecrets(names)
  if (wired.url !== wired.token && !config.overwrite) throw Error("Partial wiring found. Use --overwrite to replace both secrets.")
  let action = backendAction(config, wired.url && wired.token)
  let { url, token } = config
  if (action === "ask") {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      const answer = await rl.question("Do you already have a Blasto Core URL and token? [y/n] ")
      if (!/^(y(es)?|no?)$/i.test(answer)) throw Error("Expected yes or no.")
      action = backendAction(config, false, /^y/i.test(answer))
      if (action === "connect") {
        url = (await rl.question("Blasto Core HTTPS URL: ")).trim()
        rl.close()
        token = await askHidden("Blasto Core admin token: ")
        options([], { CORE_URL: url, CORE_API_TOKEN: token })
        if (!token) throw Error("Missing credentials.")
      }
    } finally { rl.close() }
  }

  if (!existsSync("node_modules/mysql2")) {
    console.log("Installing dependencies…")
    run("npm", ["ci"], ".")
  }
  const provider = await database(config, action !== "preserve")

  const temp = mkdtempSync(join(tmpdir(), "blasto-bots-"))
  let file
  try {
    if (action === "deploy") {
      const repo = config.path ? resolve(config.path) : join(temp, "blasto-core")
      if (!config.path) run("git", ["clone", "--depth", "1", "https://github.com/blastoinc/core.git", repo])
      const cwd = join(repo, "cloudflare")
      console.log("Installing Blasto Core dependencies…")
      run("npm", ["install"], cwd)
      if (coreSecrets(secrets(cwd)).token && !config.overwrite)
        throw Error("Blasto Core already has a token. Supply its URL and token or explicitly use --overwrite.")
      token = generateToken()
      file = resolve(".blasto-bots-deploy" + (config.overwrite ? "-" + Date.now() : "") + ".json")
      writeFileSync(file, JSON.stringify({ CORE_API_TOKEN: token }), { mode: 0o600, flag: "wx" })
      console.log("Saved Blasto Core admin token in", file)
      url = deployedUrl(wrangler(cwd, "deploy", "--minify"))
      run("npx", ["wrangler", "secret", "put", "CORE_API_TOKEN"], cwd, token + "\n")
      writeFileSync(file, JSON.stringify({ CORE_URL: url, CORE_API_TOKEN: token }))
    }
    const args = ["deploy", "--minify", ...(provider ? ["--var", "DATABASE_PROVIDER:" + provider] : [])]
    const supplied = process.env.BLASTO_SETUP_CODE?.trim()
    const code = setupCode(names, supplied)
    // Logs can be shared, so a generated code goes to a private file before it is used.
    let codeFile
    if (code && !supplied) {
      codeFile = resolve(".blasto-bots-deploy-setup-" + Date.now() + ".json")
      writeFileSync(codeFile, JSON.stringify({ BLASTO_SETUP_CODE: code }), { mode: 0o600, flag: "wx" })
    }
    const values = { ...(action !== "preserve" && { CORE_URL: url, CORE_API_TOKEN: token }), ...(code && { BLASTO_SETUP_CODE: code }) }
    if (Object.keys(values).length) {
      const path = join(temp, "secrets.json")
      writeFileSync(path, JSON.stringify(values), { mode: 0o600 })
      args.push("--secrets-file", path)
    }
    if (action === "preserve") url = "existing URL preserved (Cloudflare hides secret values)"
    console.log("Deploying Blasto Bots…")
    const team = deployedUrl(wrangler(".", ...args))
    console.log("Blasto Bots:", team)
    if (code) console.log(setupCodeNotice(codeFile))
    console.log("Blasto Core:", url)
    console.log("Keep the Blasto Core admin token safe.", file || "")
  } finally { rmSync(temp, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
