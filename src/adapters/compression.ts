import { recall } from "../blasto-runtime.ts"
import { builtin } from "./storage.ts"

/** Compresses the answers of the Node server. Cloudflare does this by itself for the Worker. */
export async function compression() {
  const { brotliCompress, gzip, constants } = await builtin("zlib")
  const { promisify } = await builtin("util")
  const brotli = promisify(brotliCompress), zip = promisify(gzip)
  const compress = (body: ArrayBuffer, encoding: string, level: number): Promise<Uint8Array<ArrayBuffer>> => encoding === "br"
    ? brotli(body, { params: { [constants.BROTLI_PARAM_QUALITY]: level, [constants.BROTLI_PARAM_SIZE_HINT]: body.byteLength } })
    : zip(body, { level })
  // Public files by path, content hash and encoding, each compressed once.
  const files = new Map<string, Promise<Uint8Array<ArrayBuffer>>>()
  return async (request: Request, response: Response) => {
    const headers = new Headers(response.headers), etag = headers.get("ETag"), caching = headers.get("Cache-Control") ?? ""
    const isPublic = !!etag && caching.startsWith("public")
    const { vary, encoding, level, least }: { vary: boolean, encoding: string, level: number, least: number } = JSON.parse(recall("compression", {
      public: isPublic, method: request.method, status: response.status, type: headers.get("Content-Type") ?? "",
      fixed: headers.has("Content-Encoding") || caching.includes("no-transform"), cookie: headers.has("Set-Cookie"), bearer: request.headers.has("Authorization"),
      accept: request.headers.get("Accept-Encoding") ?? "", site: request.headers.get("Sec-Fetch-Site") ?? "",
    }))
    if (!vary) return response
    headers.append("Vary", "Accept-Encoding")
    // The tag names the content before compression, so the compressed answer has a weak one.
    if (encoding && etag) headers.set("ETag", "W/" + etag)
    const init = { status: response.status, headers }
    if (!encoding || !response.body) return new Response(response.body, init)
    const body = await response.arrayBuffer()
    if (body.byteLength < least) return new Response(body, init)
    headers.set("Content-Encoding", encoding)
    if (!isPublic) return new Response(await compress(body, encoding, level), init)
    const key = [new URL(request.url).pathname, etag, encoding].join(" ")
    if (!files.has(key)) files.set(key, compress(body, encoding, level))
    return new Response(await files.get(key), init)
  }
}
