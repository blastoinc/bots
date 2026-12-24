// esbuild embeds the release bytes in server.mjs for the single-file image.
import bytes from "../generated/blasto/program.wasm"
export default new WebAssembly.Module(bytes)
