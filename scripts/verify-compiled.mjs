// Fails if a customer package (Worker or Docker image) could contain raw source or source maps.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

function verifyDockerfile() {
  const lines = readFileSync("Dockerfile", "utf8").replace(/^\s*#.*\n/gm, "").replace(/\\\n/g, " ")
    .split("\n").map(line => line.trim().replace(/\s+/g, " ")).filter(Boolean)
  const last = lines.findLastIndex(line => /^FROM /i.test(line))
  const build = lines.slice(0, last), runtime = lines.slice(last)
  const stages = build.flatMap(line => line.match(/^FROM .* AS (\S+)$/i)?.[1] ?? [])
  assert(stages.length, "Dockerfile needs a named build stage before the runtime stage.")
  assert(!stages.includes(runtime[0].split(" ")[1]), "The Docker runtime stage must not extend a build stage.")

  const bundle = build.find(line => /^RUN .*\besbuild\b/i.test(line)) ?? ""
  for (const flag of ["--bundle", "--minify", "--outfile=/build/server.mjs"])
    assert(bundle.split(" ").includes(flag), `The Docker esbuild step needs ${flag}.`)
  assert(!bundle.includes("--sourcemap"), "The Docker esbuild step must not emit source maps.")

  const copies = runtime.filter(line => /^(COPY|ADD) /i.test(line))
  assert.deepEqual(copies, [`COPY --from=${stages.at(-1)} /build/server.mjs /app/server.mjs`],
    "The Docker runtime stage must copy only the bundled server.mjs.")
}

function verifyWranglerConfig() {
  // Drop comments but keep strings, which may contain slashes.
  const json = readFileSync("wrangler.jsonc", "utf8")
    .replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, "$1").replace(/,(?=\s*[}\]])/g, "")
  const config = JSON.parse(json)
  assert.equal(config.upload_source_maps, false, "wrangler.jsonc must set upload_source_maps to false.")
  assert.equal(config.minify, true, "wrangler.jsonc must set minify to true.")
}

function verifyWorkerBundle() {
  const out = mkdtempSync(join(tmpdir(), "blasto-bots-bundle-"))
  try {
    const { status, error } = spawnSync("npx", ["--yes", "wrangler@4", "deploy", "--dry-run", "--minify", "--outdir", out],
      { stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } })
    if (error) throw error
    assert.equal(status, 0, "Wrangler dry run failed.")
    const files = readdirSync(out, { recursive: true }).filter(name => statSync(join(out, name)).isFile())
    assert(files.includes("index.js") && statSync(join(out, "index.js")).size, "The bundled Worker index.js is missing.")
    const wasm = files.find(name => name.endsWith("program.wasm"))
    assert(wasm, "The compiled Blasto module is missing.")
    assert.deepEqual(readFileSync(join(out, wasm)), readFileSync("generated/blasto/program.wasm"),
      "The Worker must ship the Blasto release module.")
    for (const name of files) {
      assert(!/\.([cm]?ts|tsx|map)$/i.test(name), `The Worker bundle contains ${name}.`)
      assert(!readFileSync(join(out, name)).includes("sourceMappingURL"), `${name} references a source map.`)
    }
    console.log("Worker bundle:", files.join(", "))
  } finally { rmSync(out, { recursive: true, force: true }) }
}

verifyDockerfile()
verifyWranglerConfig()
verifyWorkerBundle()
console.log("Customer packages are compiled only.")
