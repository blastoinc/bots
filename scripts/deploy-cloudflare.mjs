import { spawnSync } from "node:child_process"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { backendAction, deployedUrl, generateToken, options, plan } from "./deploy-helpers.mjs"

function run(cmd, args, cwd, input = "", allowFailure = false) {
  const { FOREMAN_API_TOKEN, FOREMAN_URL, ...env } = process.env
  const result = spawnSync(cmd, args, { cwd, input, env, encoding: "utf8" })
  if (result.error) throw result.error
  if (result.status && !allowFailure) throw Error(cmd + " " + args.join(" ") + " failed. Check your Wrangler login and project configuration.")
  return result
}
const wrangler = (cwd, ...args) => run("npx", ["wrangler", ...args], cwd).stdout

function secrets(cwd) {
  const result = run("npx", ["wrangler", "secret", "list", "--format", "json"], cwd, "", true)
  if (!result.status) return JSON.parse(result.stdout).map(s => s.name)
  if (/10007\b|worker .*not found/i.test(result.stderr + result.stdout)) return []
  throw Error("Could not inspect existing secrets. Check npx wrangler secret list before retrying.")
}

async function main() {
  const config = options(process.argv.slice(2), process.env)
  if (config.dry) return console.log(plan(config).join("\n"))
  const login = run("npx", ["wrangler", "whoami"], ".", "", true)
  if (login.status || !/logged in|authenticated with/i.test(login.stdout) || /not (logged in|authenticated)/i.test(login.stdout))
    throw Error("Sign in to Cloudflare with npx wrangler login and try again.")
  const names = secrets(".")
  const wired = ["FOREMAN_URL", "FOREMAN_API_TOKEN"].filter(k => names.includes(k))
  if (wired.length === 1 && !config.overwrite) throw Error("Partial wiring found. Use --overwrite to replace both secrets.")
  let action = backendAction(config, wired.length)
  let { url, token } = config
  if (action === "ask") {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      const answer = await rl.question("Do you already have an Agent Foreman URL and token? [y/n] ")
      if (!/^(y(es)?|no?)$/i.test(answer)) throw Error("Expected yes or no.")
      action = backendAction(config, false, /^y/i.test(answer))
      if (action === "connect") {
        url = (await rl.question("Agent Foreman HTTPS URL: ")).trim()
        // Suppress readline echo for the token.
        rl.close()
        const hidden = createInterface({ input: process.stdin, terminal: true })
        process.stdout.write("Agent Foreman admin token: ")
        try { token = (await hidden.question("")).trim() } finally { hidden.close(); console.log() }
        options([], { FOREMAN_URL: url, FOREMAN_API_TOKEN: token })
        if (!token) throw Error("Missing credentials.")
      }
    } finally { rl.close() }
  }

  const temp = mkdtempSync(join(tmpdir(), "foreman-team-"))
  let file
  try {
    if (action === "deploy") {
      const repo = config.path ? resolve(config.path) : join(temp, "agent-foreman")
      if (!config.path) run("git", ["clone", "--depth", "1", "https://github.com/blasto333/agent-foreman.git", repo])
      const cwd = join(repo, "cloudflare")
      console.log("Installing Agent Foreman dependencies…")
      run("npm", ["install"], cwd)
      if (secrets(cwd).includes("FOREMAN_API_TOKEN") && !config.overwrite)
        throw Error("Agent Foreman already has a token. Supply its URL and token or explicitly use --overwrite.")
      token = generateToken()
      file = resolve(".foreman-team-deploy" + (config.overwrite ? "-" + Date.now() : "") + ".json")
      writeFileSync(file, JSON.stringify({ FOREMAN_API_TOKEN: token }), { mode: 0o600, flag: "wx" })
      console.log("Saved Agent Foreman admin token in", file)
      url = deployedUrl(wrangler(cwd, "deploy"))
      run("npx", ["wrangler", "secret", "put", "FOREMAN_API_TOKEN"], cwd, token + "\n")
      writeFileSync(file, JSON.stringify({ FOREMAN_URL: url, FOREMAN_API_TOKEN: token }))
    }
    const args = ["deploy"]
    if (action !== "preserve") {
      const path = join(temp, "secrets.json")
      writeFileSync(path, JSON.stringify({ FOREMAN_URL: url, FOREMAN_API_TOKEN: token }), { mode: 0o600 })
      args.push("--secrets-file", path)
    } else url = "existing URL preserved (Cloudflare hides secret values)"
    console.log("Deploying foreman-team…")
    const team = deployedUrl(wrangler(".", ...args))
    console.log("Foreman Team:", team, "— open immediately to finish owner setup.")
    console.log("Agent Foreman:", url)
    console.log("Keep the Agent Foreman admin token safe.", file || "")
  } finally { rmSync(temp, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
