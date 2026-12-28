import type { Bot } from "./team.ts"

export interface Icon {
  src: string
  color: string
  source: "auto" | "prompt" | "upload"
  prompt?: string
  seed?: number
}
type Subject = Pick<Bot, "name" | "role" | "system_instructions">

const fallback = "#64748b"
const maxBytes = 256 * 1024
const palette = [
  "#2563eb", "#7c3aed", "#0f766e", "#b45309", "#be123c",
  "#15803d", "#c2410c", "#4338ca", "#a21caf", "#0369a1",
]
const colors: [RegExp, string][] = [
  [/\b(?:red|crimson)\b/i, "#b91c1c"],
  [/\borange\b/i, "#c2410c"],
  [/\b(?:yellow|gold|golden|amber)\b/i, "#a16207"],
  [/\bgreen\b/i, "#15803d"],
  [/\b(?:teal|turquoise|cyan)\b/i, "#0f766e"],
  [/\bblue\b/i, "#2563eb"],
  [/\b(?:purple|violet|indigo)\b/i, "#7c3aed"],
  [/\b(?:pink|magenta)\b/i, "#be185d"],
  [/\b(?:black|gray|grey|silver)\b/i, "#475569"],
]
const motifs: [RegExp, string][] = [
  [/\b(?:rocket|launch|space|startup)/i, "M32 11c9 7 11 17 9 28H23c-2-11 0-21 9-28M23 31l-8 11 8-1M41 31l8 11-8-1M32 45v8"],
  [/\b(?:secur|shield|protect|privacy|legal|complian)/i, "M32 13l17 6v12c0 11-7 17-17 21-10-4-17-10-17-21V19zM25 31l5 5 9-10"],
  [/\b(?:engineer|cod(?:e|ing)|develop|software|program|technical|debug)/i, "M24 22 13 32l11 10M40 22l11 10-11 10"],
  [/\b(?:data|chart|financ|account|sales|analy|metric|budget)/i, "M15 49h34M21 41V31M32 41V17M43 41V25"],
  [/\b(?:writ|edit|copy|content|blog|pen\b|pencil)/i, "M17 47l3-12 22-22 9 9-22 22zM37 18l9 9"],
  [/\b(?:research|search|investigat|discover|magnif)/i, "M28 15a13 13 0 1 0 0 26 13 13 0 0 0 0-26M38 38l12 12"],
  [/\b(?:design|art\b|artist|creativ|brand|star\b|sparkl)/i, "M32 12l6 14 14 6-14 6-6 14-6-14-14-6 14-6z"],
  [/\b(?:support|customer|chat|help|communicat|market)/i, "M14 17h36v24H31l-10 9v-9h-7z"],
  [/\b(?:chief|plan|coordinat|manag|project|organi[sz]|task)/i, "M15 22l4 4 7-8M33 23h17M15 41l4 4 7-8M33 42h17"],
]
const shapes = [
  "M32 13l17 10v18L32 51 15 41V23z",
  "M32 13l19 19-19 19-19-19z",
  "M32 15l19 33H13z",
  "M32 14a18 18 0 1 0 0 36 18 18 0 0 0 0-36M32 26a6 6 0 1 0 0 12 6 6 0 0 0 0-12",
]

export function hash(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

function draw(color: string, path: string, n: number) {
  const accent = '<circle cx="' + (n & 1 ? 56 : 8) + '" cy="' + (n & 2 ? 56 : 8) + '" r="' + (16 + (n % 5) * 3) + '" fill="#fff" fill-opacity=".16"/>'
  return "data:image/svg+xml," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="' + color + '"/>' +
    accent + '<path d="' + path + '" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  )
}

// Earlier texts take priority when choosing the motif. The seed always changes the picture.
function generate(texts: string[], seed: number, color?: string) {
  const n = hash(texts.join("\n"))
  const motif = texts.map((t) => motifs.find(([match]) => match.test(t))?.[1]).find(Boolean)
  const fill = color ?? palette[(n + seed) % palette.length]
  return { src: draw(fill, motif ?? shapes[(n >>> 4) % shapes.length], (n >>> 8) + seed), color: fill, seed }
}

export function autoIcon(bot: Subject, seed = 0): Icon {
  return { ...generate([bot.name + " " + bot.role, bot.system_instructions], seed), source: "auto" }
}

export function promptIcon(prompt: string, seed = 0): Icon {
  const color = colors.find(([match]) => match.test(prompt))?.[1]
  return { ...generate([prompt], seed, color), source: "prompt", prompt }
}

const channels = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))

function hex(value: unknown) {
  if (typeof value !== "string") return
  const color = value.toLowerCase()
  if (/^#[0-9a-f]{3}$/.test(color)) return color.replace(/[0-9a-f]/g, "$&$&")
  if (/^#[0-9a-f]{6}$/.test(color)) return color
}

export function dominantColor(svg: string) {
  const counts = new Map<string, number>()
  for (const m of svg.matchAll(/(?:fill|stroke|stop-color)\s*[:=]\s*["']?\s*(#[0-9a-f]{6}|#[0-9a-f]{3})\b/gi)) {
    const color = hex(m[1])!
    counts.set(color, (counts.get(color) ?? 0) + 1)
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1]).map(([color]) => color)
  const vivid = ranked.find((color) => {
    const rgb = channels(color)
    return Math.max(...rgb) - Math.min(...rgb) >= 24
  })
  return vivid ?? ranked[0] ?? fallback
}

const signatures: Record<string, RegExp> = {
  png: /^\x89PNG/,
  jpeg: /^\xff\xd8\xff/,
  gif: /^GIF8/,
  webp: /^RIFF[\s\S]{4}WEBP/,
}

export function uploadIcon(src: unknown, color?: unknown): Icon {
  const invalid = "Upload a PNG, JPEG, WebP, GIF or SVG image up to 256 KB"
  // Base64 adds a third. Check the encoded length before decoding.
  if (typeof src !== "string" || src.length > 360000) throw Error(invalid)
  const match = src.match(/^data:image\/(png|jpeg|webp|gif|svg\+xml)((?:;[\w=-]+)*),([\s\S]+)$/)
  if (!match) throw Error(invalid)
  const [, type, params, body] = match
  const base64 = params.endsWith(";base64")
  const svg = type === "svg+xml"
  let data: string
  try {
    data = base64 ? atob(body) : decodeURIComponent(body)
  } catch {
    throw Error(invalid)
  }
  if (data.length > maxBytes) throw Error(invalid)
  if (svg) {
    // The UI only renders icons in <img>, where scripts never run. Reject active content anyway.
    if (!/<svg[\s>]/i.test(data) || /<script|<foreignObject|\son\w+\s*=|javascript:/i.test(data)) throw Error("Unsafe or invalid SVG")
  } else if (!base64 || !signatures[type].test(data)) throw Error(invalid)
  return { src, color: svg ? dominantColor(data) : hex(color) ?? fallback, source: "upload" }
}

// Accepts an upload ({src, color}), a prompt ({prompt}), or {} for a new automatic variation.
export function makeIcon(d: Record<string, unknown>, bot: Subject, previous?: Icon): Icon {
  if (d.src !== undefined) return uploadIcon(d.src, d.color)
  if (d.prompt !== undefined) {
    const prompt = typeof d.prompt === "string" ? d.prompt.trim() : ""
    if (!prompt || prompt.length > 500) throw Error("Describe the icon in up to 500 characters")
    return promptIcon(prompt, previous?.prompt === prompt ? (previous.seed ?? 0) + 1 : 0)
  }
  return autoIcon(bot, previous?.source === "auto" ? (previous.seed ?? 0) + 1 : 0)
}

function mix(a: string, b: string, amount: number) {
  const other = channels(b)
  return "#" + channels(a).map((c, i) => Math.round(c * amount + other[i] * (1 - amount)).toString(16).padStart(2, "0")).join("")
}

function luminance(color: string) {
  const [r, g, b] = channels(color).map((c) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

function shades(color: string, card: string, tint: number, toward: string) {
  const background = mix(color, card, tint)
  let accent = color
  // Reach WCAG AA for the sender name.
  for (let keep = 0.9; contrast(accent, background) < 4.5 && keep >= 0; keep -= 0.1) accent = mix(color, toward, keep)
  return { background, border: mix(color, card, 0.4), accent }
}

export function bubbleColors(color: string) {
  return { light: shades(color, "#fffefa", 0.1, "#000000"), dark: shades(color, "#282725", 0.16, "#ffffff") }
}
