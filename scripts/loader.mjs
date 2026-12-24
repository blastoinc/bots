import ts from "typescript"
import { readFile } from "node:fs/promises"

// Use the existing dev compiler in memory on both Node 20 and 22.
export async function load(url, context, next) {
  if (url === new URL("../src/blasto-program.ts", import.meta.url).href)
    return next(new URL("./blasto-node.mjs", import.meta.url).href, context)
  if (url.endsWith(".svg")) return { format: "module", shortCircuit: true,
    source: "export default " + JSON.stringify(await readFile(new URL(url), "utf8")) }
  if (!url.endsWith(".ts")) return next(url, context)
  const source = await readFile(new URL(url), "utf8")
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  })
  return { format: "module", source: outputText, shortCircuit: true }
}
