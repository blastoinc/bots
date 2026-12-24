import program from "./blasto-program.ts";

// A Wasm trap, instantiation failure or nonzero exit is a server fault.
export class BlastoRuntimeError extends Error {
  readonly op: string;
  constructor(op: string, cause: unknown) {
    super("Blasto runtime failed for operation " + op, { cause });
    this.name = "BlastoRuntimeError";
    this.op = op;
  }
}

export function blastoFailure(op: string) {
  console.error(JSON.stringify({ event: "blasto_runtime_failure", op }));
  return Response.json({ ok: false, error: "blasto_unavailable" },
    { status: 503, headers: { "Cache-Control": "no-store" } });
}

// Implement the WASI Preview 1 imports used by generated programs. Give each
// invocation fresh memory, argv and stdout. Never compile code from a request.
export function invoke(op: string, input = "") {
  if (input.includes("\0")) throw new Error("Invalid WASI argument");
  try {
    return run(op, input);
  } catch (error) {
    throw new BlastoRuntimeError(op, error);
  }
}

// JSON.stringify writes a lone surrogate as an escape that Blasto text cannot hold.
const wellFormed = (json: string) => json.replace(/\\(?:ud[89a-f][0-9a-f]{2}|.)/g, m => m.length > 2 ? "\\ufffd" : m)

type Fact = string | number | boolean | string[] | null | undefined
// Named facts are grouped by type for blasto/facts.blasto. Null and undefined are left out. Lists pass through.
function encode(data: Record<string, Fact> | unknown[]) {
  if (Array.isArray(data)) return wellFormed(JSON.stringify(data))
  const facts = { flags: {}, texts: {}, numbers: {}, lists: {} } as Record<string, Record<string, Fact>>
  for (const [key, value] of Object.entries(data)) {
    if (value == null) continue
    const kind = typeof value === "boolean" ? "flags" : typeof value === "string" ? "texts" : typeof value === "number" ? "numbers" : "lists"
    facts[kind][key] = value
  }
  return wellFormed(JSON.stringify(facts))
}

/** Runs a Blasto rule and reads its plain text result. */
export const decide = (op: string, data: Record<string, Fact> | unknown[]) => invoke(op, encode(data))
/** Runs a Blasto rule whose result is JSON. */
export const rule = <T>(op: string, data: Record<string, Fact> | unknown[]): T => JSON.parse(decide(op, data))

const remembered = new Map<string, string>()
/** Remembers small, frequent decisions. The rules are deterministic. Never pass a secret or user content. */
export function recall(op: string, data: Record<string, Fact> | unknown[]): string {
  const input = JSON.stringify(data), key = op + " " + input
  let result = remembered.get(key)
  if (result === undefined) {
    result = decide(op, data)
    if (key.length > 512) return result
    if (remembered.size >= 1000) remembered.delete(remembered.keys().next().value!)
    remembered.set(key, result)
  }
  return result
}

function run(op: string, input: string): string {
  const values = [op, input];
  const maxBytes = 65536;
  const encoder = new TextEncoder();
  const args = ["blasto", ...values].map((s) => encoder.encode(s + "\0"));
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let output = "";
  let remaining = maxBytes + 1; // Include the final newline from println!
  const exit = new Error("normal exit");
  const memory = () =>
    new DataView((instance.exports.memory as WebAssembly.Memory).buffer);
  const instance = new WebAssembly.Instance(program, {
    wasi_snapshot_preview1: {
      args_sizes_get(count: number, size: number) {
        memory().setUint32(count, args.length, true);
        memory().setUint32(
          size,
          args.reduce((n, s) => n + s.length, 0),
          true,
        );
        return 0;
      },
      args_get(argv: number, offset: number) {
        const view = memory();
        for (const arg of args) {
          view.setUint32(argv, offset, true);
          new Uint8Array(view.buffer, offset, arg.length).set(arg);
          argv += 4;
          offset += arg.length;
        }
        return 0;
      },
      environ_sizes_get(count: number, size: number) {
        memory().setUint32(count, 0, true);
        memory().setUint32(size, 0, true);
        return 0;
      },
      environ_get() {
        return 0;
      },
      clock_time_get(clock: number, _precision: bigint, ptr: number) {
        const ms = clock === 1 ? performance.now() : Date.now();
        memory().setBigUint64(ptr, BigInt(Math.floor(ms)) * 1000000n, true);
        return 0;
      },
      fd_write(fd: number, vectors: number, count: number, written: number) {
        if (fd !== 1) return 8; // EBADF
        const view = memory();
        let total = 0;
        for (let i = 0; i < count; i++) {
          const ptr = view.getUint32(vectors + 8 * i, true);
          const size = view.getUint32(vectors + 8 * i + 4, true);
          if (size > remaining)
            throw new RangeError(`Blasto output exceeds ${maxBytes} bytes`);
          remaining -= size;
          output += decoder.decode(new Uint8Array(view.buffer, ptr, size), {
            stream: true,
          });
          total += size;
        }
        view.setUint32(written, total, true);
        return 0;
      },
      proc_exit(code: number) {
        if (code === 0) throw exit;
        throw new Error("WASI command failed");
      },
    },
  });
  try {
    (instance.exports._start as () => void)();
  } catch (error) {
    if (error !== exit) throw error;
  }
  output += decoder.decode();
  if (!output.endsWith("\n")) throw new Error("Missing output");
  return output.slice(0, -1);
}
